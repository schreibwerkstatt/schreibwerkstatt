// Teil von notebookEditMethods (siehe Facade edit.js): «Abschnitt hier teilen».
// Nur Notebook-Editor (Edit-Modus, nicht im Fokus-Modus). Schnittregel und
// Block-ID-Verhalten: ../split-html.js; Server: POST /content/pages/:id/split.
//
// Ablauf: Schnittpunkt sofort festhalten (der Namensdialog nimmt den Fokus und
// damit die Selection) und Kopf/Schwanz auf einer Kopie berechnen → Namen
// erfragen → Ausstehendes speichern (quickSave) → prüfen, dass der Editor seit
// dem Festhalten unverändert ist → Route mit dem Stempel der gespeicherten
// Fassung. Danach bleibt der Editor auf der Ausgangsseite (jetzt der Kopf) im
// Edit-Modus — wer ein langes Kapitel zerlegt, teilt meist gleich weiter; der
// neue Abschnitt steht direkt darunter im Baum.
import { contentRepo, editorHost, isNoChange, isPageConflict, stripLektoratMarks } from './_shared.js';
import { splitEditorAt } from '../split-html.js';
import { restoreEditorRange } from '../toolbar/caret-panel.js';
import { caretRangeIn } from '../../utils.js';
import { loadBookWritingAids } from '../../../writing-aids.js';
import { claimSaveOwner, ownsSave } from '../save-owner.js';
import { EVT } from '../../../events.js';

const BID_ATTR_RE = /\sdata-bid="[^"]*"/gi;
const withoutBlockIds = (html) => (html || '').replace(BID_ATTR_RE, '');
// So lange wartet das Teilen auf einen schon laufenden Save (Autosave während
// des Namensdialogs), bevor es «erst speichern» meldet.
const SAVE_WAIT_MS = 15000;
const SAVE_POLL_MS = 50;

export const splitMethods = {
  // `block`: Schnitt vor diesem Block (Slash-Menü, der leere Trigger-Absatz).
  // Ohne `block` gilt der Caret der aktuellen Selection (Toolbar-Knopf).
  async splitSectionHere({ block = null } = {}) {
    const app = editorHost();
    if (!app?.editMode || !app.currentPage || app.focusActive) return;
    if (!app.canEdit?.()) return;
    const t = (k, p) => app.t(k, p);
    if (this._splitBusy || app.editSaving || app.editConflict || app.conflictResolution) {
      app.setStatus(t('editor.split.busy'), false, 4000);
      return;
    }
    const el = this._getEditEl();
    if (!el) return;

    let container = null;
    let offset = 0;
    if (block && el.contains(block)) {
      container = block;
    } else {
      const sel = document.getSelection();
      const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
      if (range && (range.startContainer === el || el.contains(range.startContainer))) {
        container = range.startContainer;
        offset = range.startOffset;
      }
    }
    if (!container) { app.setStatus(t('editor.split.noCaret'), false, 5000); return; }
    // Block-IDs vor Schnitt und Schnappschuss bereinigen, wie es der quickSave
    // unten ohnehin tut: setzte erst er die fehlenden `data-bid`, wiche der
    // Editor vom Schnappschuss ab und die Teilung meldete «geändert».
    this._ensureLiveBlockIds();
    const parts = splitEditorAt(el, container, offset);
    if (parts.error) {
      app.setStatus(t(parts.error === 'edge' ? 'editor.split.edge' : 'editor.split.noCaret'), false, 5000);
      return;
    }
    const pageId = app.currentPage.id;
    const snapshot = stripLektoratMarks(el.innerHTML);

    const range = caretRangeIn(el)?.cloneRange() || null;
    const raw = await app.appPrompt({
      message: t('editor.split.prompt'),
      placeholder: t('editor.split.placeholder'),
      defaultValue: t('editor.split.defaultName', { name: app.currentPage.name || '' }),
      confirmLabel: t('editor.split.confirm'),
    });
    // Der Dialog hat Fokus und Selection übernommen; ohne Zurücksetzen stünde der
    // Caret nach Abbrechen am Abschnittsanfang.
    if (this._stillEditing(pageId)) restoreEditorRange(range, { force: true });
    const name = (raw || '').trim();
    if (!name || !this._stillEditing(pageId)) return;

    this._splitBusy = true;
    let lockOwner = null;
    let lockedEl = null;
    try {
      if (!(await this._splitFlushSave(pageId))) return;
      if (app.editDirty || app.editConflict || app.conflictResolution || app.saveOffline) {
        app.setStatus(t('editor.split.saveFirst'), false, 6000);
        return;
      }
      // Ohne `data-bid` verglichen: der Save überträgt die Block-IDs der
      // Server-Antwort per Attribut ins Live-DOM — das ist keine Änderung.
      if (!isNoChange(withoutBlockIds(stripLektoratMarks(el.innerHTML)), withoutBlockIds(snapshot))) {
        app.setStatus(t('editor.split.changed'), false, 6000);
        return;
      }
      app.setStatus(t('editor.split.running'), true);
      // Editor während der Teilung sperren: danach überschreibt der Kopf das
      // DOM und die Undo-Baseline — dazwischen Getipptes ginge still verloren.
      // `editSaving` hält zugleich Autosave, Ctrl+S und weitere Saves fern.
      app.editSaving = true;
      lockOwner = claimSaveOwner();
      lockedEl = el;
      el.contentEditable = 'false';
      const res = await contentRepo.splitPage(pageId, {
        head_html: stripLektoratMarks(parts.headHtml),
        tail_html: stripLektoratMarks(parts.tailHtml),
        new_name: name,
        expected_updated_at: app.currentPage.updated_at || null,
      }, { bookId: app.$store?.nav?.selectedBookId ?? null });
      if (!res?.head || !res?.tail) throw new Error('split: empty response');
      // Kopf in den Editor (Server-Fassung inkl. data-bid), Undo-Baseline neu:
      // ein Undo über die Teilung hinweg schriebe den Schwanz sonst doppelt.
      if (this._stillEditing(pageId)) {
        this._applySaveSuccess(res.head, res.head.html || '', { pageId, applyToEditor: true });
      }
      // Neuer Abschnitt startet bei 0 (wie jede Abschnitts-Anlage): so zählt
      // der Schwanz für den Schreibsprint als Zuwachs, der Kopf als Abgang —
      // eine Teilung bleibt netto null.
      if (!app.tokEsts?.[res.tail.id]) app.tokEsts = { ...app.tokEsts, [res.tail.id]: { tok: 0, words: 0, chars: 0 } };
      app._syncPageStatsAfterSave?.(res.tail, res.tail.html || '');
      await app.loadPages?.({ fresh: true });
      // Der neue Abschnitt erbt die ausgeblendeten Stilprüfungen (Server).
      loadBookWritingAids(app.$store?.nav?.selectedBookId);
      // Leser-Kommentare der zweiten Hälfte gehören jetzt zum neuen Abschnitt.
      window.dispatchEvent(new CustomEvent(EVT.SHARE_COMMENTS_CHANGED));
      app.setStatus(t('editor.split.done', { name: res.tail.name || name }), false, 5000);
    } catch (e) {
      console.error('[splitSectionHere]', e);
      // SPLIT_EMPTY_PART: der Server sieht in einer Hälfte keinen Text — dieselbe
      // Aussage wie die Client-Prüfung in split-html.js.
      const key = isPageConflict(e) ? 'editor.split.conflict'
        : e?.code === 'SPLIT_EMPTY_PART' ? 'editor.split.edge'
          : 'editor.split.failed';
      app.setStatus(t(key), false, 8000);
    } finally {
      if (lockedEl) lockedEl.contentEditable = 'true';
      if (lockOwner && ownsSave(lockOwner)) app.editSaving = false;
      this._splitBusy = false;
      // Während der Teilung gesperrter Remote-Pull (edit/conflict.js).
      this._runPendingPull();
    }
  },

  // Ausstehendes sichern, bevor geteilt wird. Läuft schon ein Save (Autosave
  // während des Namensdialogs), kehrte `quickSave` sofort zurück — darum erst
  // dessen Ende abwarten (`editSaving`, Besitz: save-owner.js) und danach
  // erneut prüfen, ob noch etwas offen ist. false = Session auf dieser Seite
  // vorbei (nichts melden).
  async _splitFlushSave(pageId) {
    const app = editorHost();
    const deadline = Date.now() + SAVE_WAIT_MS;
    for (;;) {
      if (!this._stillEditing(pageId)) return false;
      if (app.editSaving) {
        if (Date.now() >= deadline) return true; // Aufrufer meldet «erst speichern»
        await new Promise(r => setTimeout(r, SAVE_POLL_MS));
        continue;
      }
      if (!app.editDirty) return true;
      await this.quickSave();
      // Ein Save, der durchlief, räumt `editDirty`; einer, der nicht startete
      // (Konflikt, offline, Vorbedingung), lässt es stehen — kein zweiter Versuch.
      if (!app.editSaving) return this._stillEditing(pageId);
    }
  },
};
