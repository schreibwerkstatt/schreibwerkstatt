// Teil von notebookEditMethods (siehe Facade edit.js): das Speicherziel eines
// Saves (Seite + Edit-Session beim Save-Start), was ein gescheiterter Save als
// Draft sichert und der PUT samt 409-/Fehler-Nachlauf — geteilt von saveEdit
// und quickSave, damit die beiden Fehlerpfade nicht auseinanderdriften.
import { editorHost, isNoChange, isPageConflict, readConflictBody, readDraft, savePage, stripLektoratMarks } from './_shared.js';

export const savePinMethods = {
  // Kennung der laufenden Edit-Session. `startEdit` und `_teardownEditSession`
  // zählen sie hoch: ein Save, der über A→B→A läuft, gehört nicht zur neuen
  // Session auf A, obwohl dieselbe Seite offen ist.
  _bumpEditSession() {
    const app = editorHost();
    if (app) app._editSession = (app._editSession || 0) + 1;
  },


  // Steht die Edit-Session noch auf `pageId` (und, falls genannt, ist es noch
  // dieselbe Session)? Save-Pfade pinnen Seite + Session beim Start und prüfen
  // das nach jedem `await` — ein Seitenwechsel mitten im Save darf HTML von
  // Seite A nicht in Seite B mergen, speichern oder als deren Draft ablegen.
  _stillEditing(pageId, session = null) {
    const app = editorHost();
    if (!app?.editMode || app.currentPage?.id !== pageId) return false;
    return session == null || (app._editSession || 0) === session;
  },


  _stillPinned(pin) {
    return this._stillEditing(pin.pageId, pin.session);
  },


  // Speicherziel beim Save-Start festhalten: Seite, Session, Name, die Basis
  // für einen Draft (originalHtml + updated_at der Seite, auf der editiert
  // wurde) und der Startzeitpunkt (ein danach geschriebener Draft ist neuer).
  _pinSaveTarget(html) {
    const app = editorHost();
    return {
      pageId: app.currentPage.id,
      pageName: app.currentPage.name,
      session: app._editSession || 0,
      baseHtml: app.originalHtml,
      baseUpdatedAt: app.currentPage.updated_at,
      startedAt: Date.now(),
      html,
    };
  },


  // Live-Stand des Editors, solange die Session noch die gepinnte ist, sonst
  // das HTML vom Save-Start. Der Editor bleibt während des PUT beschreibbar.
  // Das Ergebnis wird Draft — Block-IDs darum vorher bereinigen (Pflicht-
  // Invariante #21: doppelte IDs verlören im späteren Merge still Text).
  _liveHtmlFor(pin) {
    if (!this._stillPinned(pin)) return pin.html;
    const el = this._getEditEl();
    if (!el) return pin.html;
    this._ensureLiveBlockIds();
    return stripLektoratMarks(el.innerHTML);
  },


  // Was ein gescheiterter oder abgebrochener Save als Draft sichert.
  //  - Session noch die gepinnte: der Live-Stand auf der AKTUELLEN Basis —
  //    ein stiller Merge hat DOM, `originalHtml` und `updated_at` gemeinsam
  //    vorgerückt (conflict.js#_advanceEditorBase), der Live-Stand baut also
  //    auf ihr auf. Banner/Status/Fehlerklasse wie vom Aufrufer gewünscht.
  //  - Seite gewechselt (oder A→B→A): nur der Draft der gepinnten Seite, mit
  //    dem Save-Start-HTML und dessen Basis — und nur, wenn seit dem Save-Start
  //    kein abweichender Draft geschrieben wurde. Beim Verlassen schreibt
  //    `_teardownEditSession({ keepDraft })` den Live-Stand; der ist neuer als
  //    `pin.html`, und ihn zu überschreiben verlöre das zuletzt Getippte.
  _keepPinnedDraft(pin, { banner = null, statusKey = null, conflict = false } = {}) {
    const app = editorHost();
    if (this._stillPinned(pin)) {
      this._keepAsDraft({
        pageId: pin.pageId, html: this._liveHtmlFor(pin), banner, statusKey, conflict,
        base: app.originalHtml, baseUpdatedAt: app.currentPage.updated_at,
      });
      return;
    }
    const draft = readDraft(pin.pageId);
    if (draft?.html && (draft.savedAt || 0) >= pin.startedAt && !isNoChange(draft.html, pin.html)) return;
    this._keepAsDraft({
      pageId: pin.pageId, html: pin.html, statusKey: null, conflict: false, draftOnly: true,
      base: pin.baseHtml, baseUpdatedAt: pin.baseUpdatedAt,
    });
  },


  // Gescheiterter PUT ohne Konflikt: Draft sichern, Fehlerklasse merken
  // (Netz/5xx → Auto-Retry; 423/403/404 → kein Retry, Hinweis bleibt stehen).
  // Status nur für die Session, die noch offen ist.
  _failPinnedSave(pin, e, { offlineKey }) {
    const app = editorHost();
    this._keepPinnedDraft(pin);
    if (!this._stillPinned(pin)) return;
    const msg = this._noteSaveFailure(e, { offlineKey });
    const short = app.saveFailKind === 'network' && typeof navigator !== 'undefined' && navigator.onLine === false;
    app.setStatus(msg, false, short && offlineKey === 'edit.offlineSavedAt' ? 3000 : 8000);
  },


  // PUT des gepinnten Stands samt Fehler-Nachlauf. SSoT für saveEdit +
  // quickSave. Liefert `{ saved, html, merged }` (gespeichert — direkt oder
  // nach stillem 409-Re-Merge) oder `null` (nicht gespeichert; Draft, Banner,
  // Modal bzw. Fehlerklasse sind dann schon gesetzt).
  //  - 409 → `_retryAfterConflict` gegen den frischen Remote-Stand.
  //    Kollision: Modal (`silent:false`) bzw. Banner; das Modal ist dann der
  //    sichtbare Hinweis, die «Speichere…»-Zeile fällt.
  //    Kein Merge möglich: Draft + Konflikt-Banner.
  //    Re-Save scheitert ohne 409: wie jeder andere Fehler (Fehlerklasse,
  //    Retry) — kein Konflikt-Banner.
  //  - jeder andere Fehler → `_failPinnedSave`.
  async _putPinned(pin, pre, { source, reason, tag, silent, offlineKey }) {
    const app = editorHost();
    try {
      const saved = await savePage(pin.pageId, {
        html: pre.saveHtml, pageName: pin.pageName, source, expectedUpdatedAt: pre.expectedAt, reason,
      });
      return { saved, html: pre.saveHtml, merged: !!pre.merged };
    } catch (e) {
      if (!isPageConflict(e)) {
        console.error(`[${tag}]`, e);
        this._failPinnedSave(pin, e, { offlineKey });
        return null;
      }
      // Race: zwischen Pre-Check und PUT hat jemand anderes geschrieben.
      if (!this._stillPinned(pin)) { this._keepPinnedDraft(pin); return null; }
      const retry = await this._retryAfterConflict({
        localHtml: pin.html, source, pageId: pin.pageId, session: pin.session,
        pageName: pin.pageName, tag, liveLocal: true, silent,
      });
      if (retry?.stale) { this._keepPinnedDraft(pin); return null; }
      if (retry?.conflict) {
        if (!silent) app.setStatus('');
        return null;
      }
      if (retry?.saved) return { saved: retry.saved, html: retry.html, merged: true };
      if (retry?.error && !isPageConflict(retry.error)) {
        this._failPinnedSave(pin, retry.error, { offlineKey });
        return null;
      }
      const banner = readConflictBody(retry?.error || e);
      this._keepPinnedDraft(pin, { banner, statusKey: silent ? null : 'edit.conflict.kept', conflict: true });
      if (silent && this._stillPinned(pin)) app.setStatus(this._conflictHintText(banner), false, 8000);
      return null;
    }
  },
};
