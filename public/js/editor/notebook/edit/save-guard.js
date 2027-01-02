// Teil von notebookEditMethods (siehe Facade edit.js).
//
// Querschnitt der Save-Pfade: ob ein Hintergrund-Save überhaupt laufen darf,
// Block-IDs vor Merge/Save, der Draft nach einem Save, der über einen
// Seitenwechsel lief, und die Fehlerklassen eines gescheiterten PUT.
import { clearDraft, editorHost, isNoChange, localeTag, readDraft, tzOpts, writeDraft } from './_shared.js';
import { syncLiveBlockIds } from '../../shared/block-ids.js';
import { classifySaveError, isRetryableSaveError } from '../save-errors.js';
import { noteSaveOutage } from '../save-outage.js';
import { wantsTimedRetry } from '../save-timing.js';
import { isForeignDraft } from '../../draft-storage.js';
import { trackUsageEvent } from '../../../usage-event.js';

// Läuft die Verwerfen-Rückfrage von cancelEdit? Solange speichert nichts im
// Hintergrund: ein Autosave darunter schriebe genau den Stand auf den Server,
// den der User gerade verwerfen will — danach gäbe es nichts mehr zu verwerfen.
let _discardAsking = false;
export function setDiscardAsking(on) { _discardAsking = !!on; }
// Auch der ausdrückliche Save (Cmd/Ctrl+S, ✓) wartet die Rückfrage ab: der
// globale Tastengriff läuft unter dem Dialog weiter, und «Verwerfen» danach
// liesse den eben gespeicherten Text auf dem Server stehen.
export function isDiscardAsking() { return _discardAsking; }

export const saveGuardMethods = {
  // Riegel für jeden Save, den der User nicht selbst ausgelöst hat (Autosave-
  // Timer, Online-/Fokus-Retry). Kein Hintergrund-Save
  //  - ohne offene Session oder während ein Save läuft,
  //  - solange das Konflikt-Modal offen ist: es entscheidet, welche Fassung
  //    gilt — ein stiller Save darunter liefe in den Merge, öffnete das Modal
  //    neu und setzte die getroffenen Entscheidungen zurück,
  //  - auf einer anderen Seite als der, für die er geplant wurde (`pageId`),
  //  - nach einem Fehler, den Wiederholen nicht behebt (403/404/4xx) — nur der
  //    ausdrückliche Save versucht es dann erneut; bei einer Sperre (423) auch
  //    der Retry-Timer (`timed`),
  //  - solange die Verwerfen-Rückfrage (cancelEdit) offen ist.
  _canBackgroundSave(pageId = null, { timed = false } = {}) {
    const app = editorHost();
    if (!app?.editMode || app.editSaving || app.conflictResolution || !app.currentPage) return false;
    if (_discardAsking) return false;
    if (pageId != null && app.currentPage.id !== pageId) return false;
    return isRetryableSaveError(app.saveFailKind) || (timed && wantsTimedRetry(app.saveFailKind));
  },


  // Block-IDs im Live-Editor vor jedem Merge/Save/Draft in Ordnung bringen
  // (doppelte nach Enter, fehlende bei neuen Blöcken) — siehe ../block-ids.js.
  // `referenceHtml` ist die zuletzt bekannte Server-Fassung.
  _ensureLiveBlockIds(referenceHtml) {
    const app = editorHost();
    if (!app?.editMode) return 0;
    return syncLiveBlockIds(this._getEditEl(), referenceHtml ?? app.originalHtml);
  },


  // Draft nach einem Save (bzw. wenn der Editor dem Server-Stand gleicht)
  // räumen — aber nur den gesendeten Stand (Pendant zu draft-storage.js#
  // clearDraftIfSame für Save-Pfade, die HTML statt `savedAt` kennen). Ein
  // Draft, den ein anderer Tab mit abweichendem Inhalt geschrieben hat, bleibt
  // liegen; ein eigener ist im Live-Editor enthalten und damit überholt.
  // Liefert true, wenn geräumt wurde.
  _clearDraftIfSent(pageId, html) {
    if (pageId == null) return false;
    const draft = readDraft(pageId);
    if (isForeignDraft(draft) && !isNoChange(draft.html, html)) return false;
    clearDraft(pageId);
    return true;
  },


  // Editor gleicht dem Server-Stand (`html` = seine Save-Form): Draft (nur der
  // gesendete Stand) und ein früher gescheiterter Save sind erledigt — sonst
  // bliebe der Indikator auf «Offline»/«Konflikt». Gemeinsamer No-Change-Zweig
  // von quickSave und `_flushDraftSaveNow`.
  _settleCleanEditor(html) {
    const app = editorHost();
    this._clearDraftIfSent(app.currentPage?.id, html);
    app.lastDraftSavedAt = null;
    app.draftPersistFailed = false;
    this._clearSaveFailureState();
  },


  // Editor gleicht dem Server-Stand: ein vorher gescheiterter Save (Offline,
  // Fehlerklasse, Konflikt-Banner, geplanter Retry) ist gegenstandslos — sonst
  // bliebe der Save-Indikator auf «Offline»/«Konflikt» stehen. Nicht während
  // ein Save läuft (der entscheidet selbst) und nicht unter offenem
  // Auflösungs-Modal (das gehört der Entscheidung des Users).
  _clearSaveFailureState() {
    const app = editorHost();
    if (!app || app.editSaving || app.conflictResolution) return;
    app.saveOffline = false;
    app.saveFailKind = null;
    app.editConflict = null;
    this._clearSaveRetry();
  },


  // Save ist durch, die Session steht aber nicht mehr auf der Seite (Wechsel
  // während des PUT). Der Draft wurde beim Verlassen womöglich NACH dem
  // Save-Start geschrieben und trägt dann mehr als das Gespeicherte — ihn zu
  // löschen, verlöre genau diese Arbeit. Gelöscht wird nur, was dem
  // gespeicherten Stand entspricht; ein neuerer Draft rückt auf die
  // gespeicherte Fassung als Basis vor (sonst liefe er beim nächsten Öffnen
  // gegen den eigenen Save in einen Merge) — aber nur ein Draft dieses Tabs:
  // der abweichende Draft eines anderen Tabs baut nicht auf diesem Save auf
  // und bleibt unberührt (wie in `_clearDraftIfSent`).
  _releaseDraftAfterSave(pageId, html, saved) {
    // Im Editor übernommene Lektorat-Korrekturen dieses Abschnitts am Lauf buchen
    // (editor/lektorat-live.js) — der Save kam erst nach dem Wechsel an.
    editorHost()?._flushLektoratLiveApplied?.(typeof saved?.html === 'string' ? saved.html : html, pageId);
    const draft = readDraft(pageId);
    if (!draft?.html || isNoChange(draft.html, html)) { clearDraft(pageId); return; }
    if (isForeignDraft(draft)) return;
    const base = typeof saved?.html === 'string' ? saved.html : html;
    writeDraft(pageId, draft.html, base, saved?.updated_at || draft.originalUpdatedAt);
  },


  // Gescheiterter PUT ohne Konflikt: Fehlerklasse merken (steuert Retry und
  // Statuszeile) und Text für die Statuszeile liefern. Der Draft liegt zu
  // diesem Zeitpunkt schon (Pflicht-Invariante #5). `offlineKey` ist der
  // Wortlaut für „wirklich offline" — saveEdit meldet ausführlich, quickSave
  // knapp mit Uhrzeit.
  _noteSaveFailure(e, { offlineKey = 'edit.offlineSavedAt' } = {}) {
    const app = editorHost();
    const kind = classifySaveError(e);
    // Nutzungs-Event nur beim ersten Fehler eines Ausfalls: die Retries
    // desselben Ausfalls (alle paar Sekunden offline) zählen nicht neu.
    if (!app.saveOffline || app.saveFailKind !== kind) {
      trackUsageEvent('save.failed', { editor: app.focusActive ? 'focus' : 'notebook', reason: kind });
    }
    app.saveOffline = true;
    app.saveFailKind = kind;
    noteSaveOutage(app.currentPage?.id, { kind, status: e?.status, editor: app.focusActive ? 'focus' : 'notebook', baseHtml: app.originalHtml });
    this._scheduleSaveRetry(kind);
    return this._saveFailureText(kind, e, { offlineKey });
  },


  _saveFailureText(kind, e, { offlineKey = 'edit.offlineSavedAt' } = {}) {
    const app = editorHost();
    if (kind === 'network') {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const tag = localeTag(app.$store?.shell?.uiLocale);
        return app.t(offlineKey, { time: new Date().toLocaleTimeString(tag, tzOpts()) });
      }
      return app.t('edit.saveFailedRetry');
    }
    if (kind === 'locked') {
      const email = e?.body?.locked_by_email || null;
      const user = email ? (app.userDisplayName?.(email) || email) : null;
      return user ? app.t('edit.saveError.lockedBy', { user }) : app.t('edit.saveError.locked');
    }
    if (kind === 'rejected') return app.t('edit.saveError.rejected', { status: e?.status ?? '' });
    return app.t(`edit.saveError.${kind}`);
  },
};
