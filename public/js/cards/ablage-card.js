// Alpine.data('ablageList') — Leiste «Ablage» (docs/ablage.md): Passagen, die
// aus dem Text genommen und für später aufgehoben wurden, je Buch und für alle
// Mitautoren. Eine Komponente, drei Einbettungen:
//   host 'notebook'   — Leisten-Slot neben dem Notebook-Editor
//                       (partials/ablage.html, asideSlot === 'ablage')
//   host 'bookEditor' — Panel in der Bucheditor-Karte (partials/book-editor.html,
//                       `ablageOpen` der Karte, rechte Spalte statt Kommentaren)
//   host 'header'     — schwebendes Panel von jeder Karte aus (partials/ablage-panel.html,
//                       ablage/ablage-panel.js); fügt dort ein, wo zuletzt geschrieben wurde
// Liste, Laden, Suche, Notiz, Live-Abgleich, Löschen: ablage/ablage-list.js.
// Kopieren, Einfügen in die Leiste und Ziehen: ablage/ablage-dnd.js.
// Hier nur der Adapter auf den jeweiligen Editor — ob und wie an der
// Cursor-Position eingefügt wird. Einfügen: HTML holen (die Liste trägt keins),
// über den Host einfügen, danach den Vermerk «eingefügt» setzen. Der Focus-Editor hat keine Ablage (stabilisiert; im
// Fokusmodus ist die Leiste ausgeblendet).

import { ablageListState, ablageListMethods, stashToast } from '../ablage/ablage-list.js';
import { ablageBookCopyState, ablageBookCopyMethods } from '../ablage/ablage-book-copy.js';
import { ablageDndState, ablageDndMethods } from '../ablage/ablage-dnd.js';
import { installPassageTransfer } from '../ablage/ablage-transfer.js';
import { insertField, insertFieldId, insertIntoField, installInsertField } from '../ablage/ablage-field.js';
import { ablagePanelHostMethods } from '../ablage/ablage-panel.js';
import { selectedBookId } from './book-guard.js';
import { stashNeedsNotebook } from '../ablage/ablage-text.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { tRaw } from '../i18n.js';
import { EVT } from '../events.js';
import { watchFilterUsage } from '../filter-usage.js';

// Läuft gerade ein Speichern, trägt es die Einfügung noch nicht: abwarten.
async function _idle(isBusy) {
  for (let i = 0; i < 150 && isBusy(); i++) await new Promise((r) => setTimeout(r, 100));
  return !isBusy();
}

const HOSTS = {
  notebook: {
    canInsert() {
      const app = window.__app;
      if (!app?.editMode || app.focusActive || !app.currentPage) return { ok: false, reason: 'ablage.insertNeedsEdit' };
      if (!app.canEdit?.()) return { ok: false, reason: 'ablage.insertNoRight' };
      return { ok: true };
    },
    insert: (entry) => window.__app?.insertStashPassage(entry),
    // Einfüge-Ziel: Buch + offener Abschnitt.
    target: () => `${selectedBookId()}|${window.__app?.currentPage?.id ?? ''}`,
    pageId: () => window.__app?.currentPage?.id,
    // Speichert den Abschnitt; true = der Server hat den Stand mit der Einfügung.
    async save(pageId) {
      const app = window.__app;
      const here = () => app.editMode && app.currentPage?.id === pageId;
      if (!await _idle(() => app.editSaving) || !here()) return false;
      return (await app.quickSave()) === true;
    },
  },
  bookEditor: {
    canInsert(entry) {
      const card = window.__bookEditorCard;
      if (!card?._canEdit?.()) return { ok: false, reason: 'ablage.insertNoRight' };
      if (card.activePageId == null) return { ok: false, reason: 'ablage.insertNeedsBlock' };
      const needsNotebook = typeof entry?.html === 'string' ? stashNeedsNotebook(entry.html) : !!entry?.needs_notebook;
      if (needsNotebook) return { ok: false, reason: 'ablage.insertNeedsNotebook' };
      return { ok: true };
    },
    insert: (entry) => window.__bookEditorCard?.ablageInsertPassage(entry),
    // Einfüge-Ziel: das Buch (der aktive Beitrag darf wechseln, die Passage
    // landet dann an dessen Cursor — im selben Buch).
    target: () => String(selectedBookId()),
    pageId: () => window.__bookEditorCard?.activePageId,
    async save(pageId) {
      const card = window.__bookEditorCard;
      const block = card?._blockById(pageId);
      if (!block || !await _idle(() => block.saving)) return false;
      return (await card._saveBlock(block)) === true;
    },
  },
  // Eingabefeld (Chat, Notiz): nur Klartext. Kein `save` — im Feld steht ein Entwurf,
  // die Ablage bleibt die sichere Kopie — und kein Vermerk «eingefügt», der meint den Text.
  field: {
    canInsert(entry) {
      const field = insertField();
      if (!field || field.disabled || field.readOnly) return { ok: false, reason: 'ablage.insertNeedsField' };
      if (entry && !entry.preview) return { ok: false, reason: 'ablage.insertNeedsNotebook' };
      return { ok: true };
    },
    insert: (entry) => insertIntoField(insertField(), entry.html),
    target: () => `${selectedBookId()}|${insertFieldId()}`,
  },
};

// Ziel des schwebenden Panels: das zuletzt benutzte Eingabefeld, sonst der offene Editor.
function headerHost() {
  const app = window.__app;
  if (insertField()) return HOSTS.field;
  if (app?.showBookEditorCard) return HOSTS.bookEditor;
  if (app?.showEditorCard && app.editMode) return HOSTS.notebook;
  return HOSTS.field;
}

export function registerAblageCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  installPassageTransfer();
  installInsertField();
  window.Alpine.data('ablageList', ({ host = 'notebook' } = {}) => ({
    host,
    ...ablageListState(),
    ...ablageDndState(),
    ...ablageBookCopyState(),
    ...actionMenuState(),
    // Ziel von «Einfügen» im Panel neu bestimmen (Fokuswechsel ist nicht reaktiv).
    ablageTargetTick: 0,
    _abortCtrl: null,

    init() {
      this._abortCtrl = new AbortController();
      watchFilterUsage(this, this, [{ scope: 'ablage', defaults: { ablageQuery: '' } }]);
      this._ablageListen(this._abortCtrl.signal);
      window.addEventListener(EVT.BOOK_CHANGED, () => this.cancelBookCopy(), { signal: this._abortCtrl.signal });
      if (this.host !== 'bookEditor') this._ablageListenPaste(this.$el, this._abortCtrl.signal);
      if (this.host === 'header') this._ablagePanelListen(this._abortCtrl.signal);
    },
    destroy() {
      this._abortCtrl?.abort();
      this._ablageAbort?.abort();
      this.closeActionMenu();
      this._releasePickerPopover();
    },

    ...ablageListMethods,
    ...ablageDndMethods,
    ...ablagePanelHostMethods,
    ...ablageBookCopyMethods,
    ...actionMenuMethods,

    ablageCanEdit() {
      return !!window.__app?.canEdit?.();
    },
    ablageCanInsert(entry) {
      return this._ablageHost().canInsert(entry);
    },
    ablageCanInsertAndDelete(entry) {
      return !!this._ablageHost().save && this.ablageCanInsert(entry).ok;
    },
    _ablageHost() {
      if (this.host !== 'header') return HOSTS[this.host] || HOSTS.notebook;
      void this.ablageTargetTick;
      return headerHost();
    },
    async ablageInsert(entry) {
      return (await this._ablageInsertHtml(entry)) != null;
    },

    // Einfügen, den Abschnitt speichern, danach löschen: scheitert das Speichern, ist
    // die Ablage die einzige sichere Kopie und der Eintrag bleibt. Trägt die Passage Bilder, gehen sie an den
    // Abschnitt über; den gibt es auf dem Server noch nicht (offline angelegt) →
    // Eintrag behalten.
    async ablageInsertAndDelete(entry) {
      const hostImpl = this._ablageHost();
      if (!hostImpl.save) return;
      const html = await this._ablageInsertHtml(entry);
      if (html == null) return;
      // Erst jetzt: im Bucheditor darf der Abschnitt während des Ladens wechseln.
      const pageId = hostImpl.pageId();
      const bookId = selectedBookId();
      const hasImages = html.includes('/content/page-image/');
      if (hasImages && !Number.isInteger(pageId)) {
        stashToast(tRaw('ablage.insertedKept'), 'warn');
        return;
      }
      this.ablageBusyId = entry.id;
      let saved = false;
      try { saved = await hostImpl.save(pageId); } catch (e) { console.warn('[ablage] Speichern vor dem Löschen fehlgeschlagen', e); } finally { this.ablageBusyId = null; }
      if (!saved) {
        stashToast(tRaw('ablage.insertedUnsaved'), 'warn');
        return;
      }
      // Buch inzwischen gewechselt: die Liste gehört dem neuen, der Eintrag bleibt.
      if (String(selectedBookId()) !== String(bookId)) return;
      if (await this._ablageRemove(entry, { toPageId: hasImages ? pageId : null, bookId })) {
        stashToast(tRaw('ablage.insertedDeleted'), 'ok');
      }
    },

    // Rückgabe: das eingefügte HTML, null = nichts eingefügt.
    async _ablageInsertHtml(entry) {
      if (!entry || this.ablageBusyId || !this.ablageCanInsert(entry).ok) return null;
      this.ablageBusyId = entry.id;
      const hostImpl = this._ablageHost();
      // Ziel vor dem Fetch merken: wechselt währenddessen das Buch (bzw. im
      // Notebook der Abschnitt), gehört die Passage nicht ins neue Ziel.
      const target = hostImpl.target();
      try {
        const html = await this.ablageHtml(entry);
        if (html == null || hostImpl.target() !== target || !hostImpl.canInsert({ ...entry, html }).ok) return null;
        const done = hostImpl.insert({ ...entry, html });
        if (!done) return null;
        if (hostImpl.save) this.ablageMarkInserted(entry);
        return html;
      } finally {
        this.ablageBusyId = null;
      }
    },
    openAblageMenu(event, entry) {
      this.ablagePrefetch(entry);
      this.openActionMenu(event, 'ablage:' + entry.id, entry, { closeOn: [EVT.BOOK_CHANGED] });
    },
  }));
}
