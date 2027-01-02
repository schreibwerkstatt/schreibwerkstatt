// Teil von notebookEditMethods (siehe Facade edit.js).
//
// Timer liegen BEWUSST am Host (Root, deklariert im notebookState-Slice von
// app-state.js), nicht an der Karte: `_stopAutosave` wird auch aus Root-Kontext
// gerufen (app-view/page.js#resetPage via Trampoline) und muss dieselben Timer
// treffen.
//
// Die idle+max-Regel selbst liegt in editor/shared/autosave.js, geteilt mit dem
// Bucheditor: die beiden Editoren dürfen nicht mit unterschiedlichem Rhythmus
// speichern. Der Notebook-Editor bearbeitet immer nur EINE Seite, darum ein
// fester Key statt einer pageId — `_stopAutosave` läuft beim Seitenwechsel und
// kennt die alte Seite dann schon nicht mehr.
import { AUTOSAVE_IDLE_MS, AUTOSAVE_KEY, AUTOSAVE_MAX_MS, COEDIT_IDLE_MS, COEDIT_MAX_MS, DRAFT_DEBOUNCE_MS, createAutosaveTimers, createTimerBag, editorHost, isNoChange, stripLektoratMarks, writeDraft, writeNormalSnapshot } from './_shared.js';
import { saveRetryDelay, wantsTimedRetry } from '../save-timing.js';
import { isOffline, onReconnect } from '../../../app/boot/reachability.js';
import { noteOfflineDraft } from '../../../repo/offline-revisions.js';
import { hasCoEditors } from '../../../page-copresence.js';
import { afterImeComposition, isImeComposing } from '../../shared/ime-composing.js';

// Lazy, weil dieses Modul keinen eigenen init-Hook hat und der Host beim ersten
// Tastendruck sicher steht.
function autosaveTimers(app) {
  if (!app._autosaveTimers) app._autosaveTimers = createAutosaveTimers();
  return app._autosaveTimers;
}

function draftTimers(app) {
  if (!app._draftTimers) app._draftTimers = createTimerBag();
  return app._draftTimers;
}

function retryTimers(app) {
  if (!app._saveRetryTimers) app._saveRetryTimers = createTimerBag();
  return app._saveRetryTimers;
}

export const autosaveMethods = {

  _scheduleDraftSave() {
    const app = editorHost();
    if (!app) return;
    draftTimers(app).set(AUTOSAVE_KEY, () => this._flushDraftSaveNow(), DRAFT_DEBOUNCE_MS);
  },


  // Schreibt den aktuellen Editor-Inhalt sofort als Draft – unabhängig vom
  // Debounce-Timer. Aufruf vor jedem Zustandsübergang, der den Editor-Inhalt
  // nicht mehr einfängt (Focus-Mode-Entry) oder ihn riskieren könnte zu
  // verlieren.
  _flushDraftSaveNow() {
    const app = editorHost();
    if (!app) return;
    draftTimers(app).clear(AUTOSAVE_KEY);
    if (!app.editMode || !app.currentPage) return;
    const el = this._getEditEl();
    if (!el) return;
    // Der Draft ist Eingabe eines späteren Merges (startEdit →
    // _reconcileDraftWithServer, Outbox) — doppelte IDs darin verlören dort Text.
    this._ensureLiveBlockIds();
    const html = stripLektoratMarks(el.innerHTML);
    if (isNoChange(html, app.originalHtml)) {
      this._settleCleanEditor(html);
      return;
    }
    const ok = writeDraft(app.currentPage.id, html, app.originalHtml, app.currentPage.updated_at);
    app.draftPersistFailed = !ok;
    if (ok) app.lastDraftSavedAt = Date.now();
    // Reload-Snapshot auffrischen: seine TTL zählt ab der letzten Eingabe, nicht
    // ab dem Betreten des Edit-Modus — sonst landet nach über einer Stunde
    // Schreiben ein F5 in der Leseansicht statt im Editor (notebook/storage.js).
    if (ok) writeNormalSnapshot(app.currentPage.id);
    // Offline-Schreibsitzung: alle 15 min einen Zwischenstand für die
    // Revisionsliste ablegen (repo/offline-revisions.js). Nur Notebook, nur
    // wenn der Save wirklich am fehlenden Netz scheitert.
    if (ok && app.saveOffline && !app.focusActive && isOffline()) noteOfflineDraft(app.currentPage.id, html);
  },


  _startAutosave() {
    const app = editorHost();
    if (!app) return;
    this._clearAutosaveTimers();
    if (app.editDirty) this._scheduleAutosave();
  },


  _stopAutosave() {
    const app = editorHost();
    if (!app) return;
    this._clearAutosaveTimers();
    draftTimers(app).clear(AUTOSAVE_KEY);
    this._clearSaveRetry();
  },


  // Zeitgesteuerter neuer Versuch nach einem gescheiterten Save
  // (../save-timing.js). Aufruf aus `_noteSaveFailure`; jeder weitere
  // Fehlversuch verdoppelt die Wartezeit, `_clearSaveRetry` (Save gelungen,
  // Session-Ende) setzt zurück. Die Seite wird beim Planen festgehalten wie
  // beim Autosave-Timer. Ein Save, der beim Feuern läuft, entscheidet selbst:
  // scheitert er, plant er den nächsten Versuch, gelingt er, räumt er ab.
  _scheduleSaveRetry(kind) {
    const app = editorHost();
    if (!app) return;
    if (!wantsTimedRetry(kind)) { retryTimers(app).clear(AUTOSAVE_KEY); return; }
    const attempt = app._saveRetryAttempt || 0;
    app._saveRetryAttempt = attempt + 1;
    const pageId = app.currentPage?.id ?? null;
    retryTimers(app).set(AUTOSAVE_KEY, () => {
      if (app.editDirty && app.saveOffline && this._canBackgroundSave(pageId, { timed: true })) this.quickSave('retry');
    }, saveRetryDelay(attempt));
  },


  _clearSaveRetry() {
    const app = editorHost();
    if (!app) return;
    retryTimers(app).clear(AUTOSAVE_KEY);
    app._saveRetryAttempt = 0;
  },


  _clearAutosaveTimers() {
    const app = editorHost();
    if (!app) return;
    autosaveTimers(app).clear(AUTOSAVE_KEY);
  },


  // Idle-Timer wird bei jedem Edit zurückgesetzt → speichert erst nach
  // AUTOSAVE_IDLE_MS Tipp-Pause. Max-Timer läuft ab erstem Dirty-Mark
  // weiter und greift bei Dauer-Tippen, sodass spätestens AUTOSAVE_MAX_MS
  // nach der ersten Änderung ein Save ausgelöst wird.
  //
  // Auslöser wird pro Aufruf übergeben statt beim Bau des Bags eingefangen: der
  // Bag lebt am Host und überlebt ein Neu-Mounten der Karte, ein eingefangenes
  // `this` zeigte danach auf eine tote Instanz.
  //
  // Die Seite wird beim Planen festgehalten: feuert der Timer, nachdem die
  // Session auf eine andere Seite gewechselt hat, speichert er nicht dort.
  //
  // Takt: schreibt ein anderer User im selben Abschnitt mit (page-copresence.js),
  // speichert der Autosave nach COEDIT_IDLE_MS Pause bzw. spätestens nach
  // COEDIT_MAX_MS — die Fassungen beider bleiben so nah beieinander, dass der
  // Block-Merge selten auf Kollisionen trifft. Allein gilt der normale Takt.
  _scheduleAutosave() {
    const app = editorHost();
    if (!app) return;
    const pageId = app.currentPage?.id ?? null;
    autosaveTimers(app).schedule(AUTOSAVE_KEY, () => this._fireAutosave(pageId), this._autosaveCadence());
  },


  _autosaveCadence() {
    const app = editorHost();
    return hasCoEditors(app?.currentPage?.id)
      ? { idleMs: COEDIT_IDLE_MS, maxMs: COEDIT_MAX_MS }
      : { idleMs: AUTOSAVE_IDLE_MS, maxMs: AUTOSAVE_MAX_MS };
  },


  // Presence-Tick (app-collab.js#_collabFetchPresence): kommt ein Mitschreiber
  // dazu, während ungespeicherte Änderungen auf den langen Takt warten, rückt
  // der laufende Termin auf den kurzen vor.
  _onCoEditPresenceChanged() {
    const app = editorHost();
    if (!app?.editMode || !app.editDirty) return;
    if (!autosaveTimers(app).pending(AUTOSAVE_KEY)) return;
    this._scheduleAutosave();
  },


  // Nach einer Rückfrage mit «Nein» (Verwerfen, Kürzen, Überschreiben): ein
  // währenddessen fälliger Autosave-Tick ist verfallen — `_fireAutosave` räumt
  // seine Timer und speichert unter der Rückfrage nicht. Ungespeichertes
  // bekommt darum einen neuen Termin.
  _rescheduleAutosave() {
    const app = editorHost();
    if (app?.editMode && app.editDirty) this._scheduleAutosave();
  },


  _fireAutosave(pageId = null) {
    const app = editorHost();
    if (!app) return;
    // Mitten in einer IME-Komposition kein Save (Kandidat ist noch nicht
    // bestätigt) — direkt nach compositionend nachholen.
    if (isImeComposing()) { afterImeComposition('notebook-autosave', () => this._fireAutosave(pageId)); return; }
    this._clearAutosaveTimers();
    if (app.editDirty && this._canBackgroundSave(pageId)) this.quickSave('autosave');
  },


  // Fenster-Listener der Edit-Session: Retry-Anlässe für einen
  // hängengebliebenen Save und der Draft-Flush beim Verstecken des Tabs. Beide
  // leben genau so lange wie die Session — Abbau in `_uninstallOnlineRetry`
  // (Teardown, Pflicht-Invariante #11).
  _installOnlineRetry() {
    const app = editorHost();
    if (!app || app._onlineHandler) return;
    // Retry-Trigger fuer einen haengengebliebenen Offline-Save. Das `online`-Event
    // allein genuegt nicht: es feuert nur bei einem echten Offline→Online-Wechsel,
    // nicht bei einem transienten Server-Blip oder einem faelschlichen
    // navigator.onLine-`false`. Tab-Refokus (visibilitychange/focus) ist der
    // zuverlaessige zweite Anlass, den Netzwerkversuch erneut zu wagen.
    // Gegated über `_canBackgroundSave`: kein Retry unter offenem Konflikt-
    // Modal und keiner nach einem Fehler, den Wiederholen nicht behebt.
    const retry = () => {
      if (app.editDirty && app.saveOffline && this._canBackgroundSave()) {
        this.quickSave('retry');
      }
    };
    app._onlineHandler = retry;
    app._onlineVisHandler = () => { if (document.visibilityState === 'visible') retry(); };
    // Browser-`online` ODER Server wieder erreichbar (boot/reachability.js).
    app._reconnectOff = onReconnect(app._onlineHandler);
    window.addEventListener('focus', app._onlineHandler);
    document.addEventListener('visibilitychange', app._onlineVisHandler);
    // Draft sofort sichern, wenn der Tab verschwindet (Tab-/Fensterwechsel,
    // Schliessen, Mobile-App in den Hintergrund): der 500-ms-Debounce kann
    // dort nicht mehr feuern, das zuletzt Getippte wäre sonst nirgends.
    // `pagehide` deckt das Entladen ab, `visibilitychange` den Fall, dass der
    // Browser den versteckten Tab später ohne weiteres Event verwirft.
    app._hideFlushHandler = () => this._flushDraftSaveNow();
    app._hideFlushVisHandler = () => { if (document.visibilityState === 'hidden') this._flushDraftSaveNow(); };
    window.addEventListener('pagehide', app._hideFlushHandler);
    document.addEventListener('visibilitychange', app._hideFlushVisHandler);
  },


  _uninstallOnlineRetry() {
    const app = editorHost();
    if (!app || !app._onlineHandler) return;
    app._reconnectOff?.();
    app._reconnectOff = null;
    window.removeEventListener('focus', app._onlineHandler);
    if (app._onlineVisHandler) {
      document.removeEventListener('visibilitychange', app._onlineVisHandler);
      app._onlineVisHandler = null;
    }
    if (app._hideFlushHandler) {
      window.removeEventListener('pagehide', app._hideFlushHandler);
      app._hideFlushHandler = null;
    }
    if (app._hideFlushVisHandler) {
      document.removeEventListener('visibilitychange', app._hideFlushVisHandler);
      app._hideFlushVisHandler = null;
    }
    app._onlineHandler = null;
  },
};
