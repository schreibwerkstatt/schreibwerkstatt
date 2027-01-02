// Teil von notebookEditMethods (siehe Facade edit.js).
import { clearNormalSnapshot, editorHost, findInHtml, getActiveEditorContainer, htmlToText, installEditCounter, isEmptyManuscript, isNoChange, localeTag, mountEditorHtml, readDraft, readEditorPrefs, stripLektoratMarks, tzOpts, writeDraft, writeNormalSnapshot } from './_shared.js';
import { isLiveEditedElsewhere, startLiveEdit, stopLiveEdit } from '../../live-edit.js';
import { isForeignLiveDraft } from '../../draft-storage.js';
import { mayStartEdit } from '../edit-gate.js';
import { noteEditStartDuringOutage } from '../save-outage.js';
import { claimSaveOwner, ownsSave } from '../save-owner.js';
import { isDiscardAsking, setDiscardAsking } from './save-guard.js';
import { localIsoDate } from '../../../utils.js';
import { trackUsageEvent } from '../../../usage-event.js';
import { placeCaretAtEditorEnd, whenEditorVisible } from './caret-end.js';
import { captureReadSelection, restoreReadSelection } from './carry-selection.js';

// Wie oft ✓ (saveEdit) das während des PUT Getippte direkt nachspeichert,
// bevor es dem Autosave überlassen bleibt (Dauer-Tippen über jeden PUT). Der
// Zähler der laufenden Runden liegt am Host (`app._saveEditResaves`) wie die
// übrigen Save-Zustände.
const MAX_SAVE_EDIT_RESAVES = 3;

export const lifecycleMethods = {
  // Container-Lookup: einziger Eintrittspunkt für beide Modi.
  _getEditEl() {
    return getActiveEditorContainer();
  },


  // Vollständiges Teardown einer Edit-Session: stoppt Autosave/Draft/Retry/
  // Marks/Counter/Presence/Lock, verwirft Snapshot (+ optional Draft) und setzt
  // die Session-Flags zurück. Reihenfolge = Pflicht-Invariante #11 (Draft →
  // Snapshot → Autosave → OnlineRetry → Marks → Counter → Presence → Lock →
  // History → editMode=false); frühes editMode=false liesse Teardowns auf
  // bereits genullten Refs laufen.
  //
  // SSoT für den Session-Abbau — Aufrufer: cancelEdit, saveEdit (Non-Focus-Pfad),
  // `exitFocusMode` (sauberer Fokus-Exit, via Trampoline) und `resetPage`
  // (Seitenwechsel/Karten-Schliessen, via Trampoline). Ohne den
  // resetPage-Aufruf blieben Edit-Lock-Heartbeat und Presence-Ping der
  // verlassenen Seite laufen — andere User sähen dort dauerhaft „wird bearbeitet".
  //
  // `keepDraft: true` behält den localStorage-Entwurf: beim Seitenwechsel mit
  // ungespeicherten Änderungen ist der Draft die einzige Kopie der Arbeit, und
  // der `pendingDraft`-Banner bietet sie beim nächsten Besuch wieder an.
  // Ohne `keepDraft` (cancelEdit, ✓, sauberer Fokus-Exit) fällt nur der Draft
  // dieses Tabs bzw. einer, der dem Editor-Inhalt gleicht.
  _teardownEditSession({ keepDraft = false } = {}) {
    const app = editorHost();
    if (!app) return;
    if (keepDraft) {
      // Offenen 500-ms-Debounce einlösen, bevor `_stopAutosave` ihn verwirft:
      // sonst fehlte dem behaltenen Draft das zuletzt Getippte.
      this._flushDraftSaveNow();
    } else {
      // Nur den eigenen Stand räumen (`_clearDraftIfSent` gegen den Editor-
      // Inhalt): ein abweichender Draft eines anderen Tabs bleibt — nach ✓
      // ebenso wie nach dem Verwerfen, das nur die eigene Fassung betrifft.
      if (app.currentPage) {
        const el = this._getEditEl();
        this._clearDraftIfSent(app.currentPage.id, el ? stripLektoratMarks(el.innerHTML) : app.originalHtml);
      }
      app.pendingDraft = null;
    }
    clearNormalSnapshot();
    this._stopAutosave();
    this._uninstallOnlineRetry();
    this._uninstallFormatMarks();
    app._editCounterCtx?.teardown?.();
    app._stopPresenceHeartbeat?.();
    stopLiveEdit();
    app._releaseEditLock?.(app.currentPage?.id);
    this._historyClear?.();
    // Ein Save, der noch läuft, gehört ab hier zu keiner Session mehr.
    this._bumpEditSession();
    app.editMode = false;
    app.editDirty = false;
    app.editSaving = false;
    app.saveOffline = false;
    app.saveFailKind = null;
    app.draftPersistFailed = false;
    app.lastDraftSavedAt = null;
    // Konflikt-State gehört zur Session: der Banner (`x-show="editConflict"` in
    // editor-notebook.html) ist nicht an editMode gekoppelt und würde sonst im
    // Lesemodus stehen bleiben — mit einem Button, der `saveEdit()` auf dem noch
    // im DOM hängenden (nur display:none) contenteditable auslöst und damit
    // gerade verworfenen Text zurückschreibt.
    app.editConflict = null;
    app.conflictResolution = null;
    app.pageEditorFullscreen = false;
    app.pageEditorFitWidth = false;
    app.closeSynonymPicker?.();
    app.closeFigurLookup?.();
  },


  // Nach jedem erfolgreichen Save (und nach Refetch/Abbrechen): Findings, deren
  // `original`-Text nicht mehr im neuen HTML vorkommt, tragen `umgeschrieben`
  // (grau, nicht mehr auswählbar) und bleiben in der Liste — angenommen ist nur,
  // was übernommen wurde. Gilt für saveEdit, quickSave/Autosave und Fokus-Saves.
  // Überlebens-Check via `findInHtml` (tolerant gegen Tag-/Entity-/Whitespace-
  // Differenzen), identisch zu `sortByPosition` — reines indexOf auf rohem HTML
  // würde ein noch gültiges Finding verwerfen, sobald sich Markup (z.B.
  // data-bid) um den Textausschnitt herum ändert.
  // Im Notebook-Edit-Modus mit offener Befundliste entscheidet allein der
  // Live-Text (editor/lektorat-live.js): wer während des Saves weitertippt, hat
  // im Editor schon einen neueren Stand als das gespeicherte HTML.
  _filterFindingsAfterSave(newHtml) {
    const app = editorHost();
    if (!app?.lektoratFindings || app.lektoratFindings.length === 0) return;
    if (app._lektoratLiveOn?.()) return;
    app.lektoratFindings.forEach((f, i) => {
      const present = app.appliedOriginals.includes(f.original) || !!(f.original && findInHtml(newHtml, f.original));
      app._setFindingPresence(i, present);
    });
    app._refreshLektoratPreview?.();
  },


  startEdit() {
    const app = editorHost();
    if (!app) return;
    // Re-Entry würde `el.innerHTML` überschreiben und die Undo-Baseline neu
    // setzen. Aktuell hält kein Aufrufer den Button im Edit-Modus sichtbar
    // (`<template x-if="!editMode">`), aber ein zweiter Aufruf darf niemals
    // laufende Arbeit anfassen.
    if (app.editMode) return;
    // Defense-in-depth zu den gesperrten bzw. versteckten Knöpfen.
    if (!mayStartEdit(app)) return;
    // Ein Haken aus der Leseansicht wird gerade gespeichert: erst danach
    // öffnen, sonst mountet der Editor den Stand ohne ihn, und der nächste
    // Save nähme ihn still zurück (book/page-view.js#_todoIdle). Nur auf
    // derselben Seite — wer inzwischen weitergeklickt hat, wollte nicht mehr.
    if (app._todoSaving) {
      const pageId = app.currentPage.id;
      app._todoIdle().then(() => {
        if (app.currentPage?.id === pageId) this.startEdit();
      });
      return;
    }
    // Prüfmodus darf offen bleiben: die Befunde stehen dann neben dem Editor und
    // sind im Live-Text als Highlights markiert (editor/lektorat-live.js) — nie
    // als Markup im contenteditable.
    // Neue Session (save-pin.js): ein Save der vorigen Session auf derselben
    // Seite (A→B→A) fasst diese nicht an.
    this._bumpEditSession();
    // Vor `editMode`: danach ist die Leseansicht ausgeblendet.
    const readSelection = captureReadSelection();
    app.editMode = true;
    app.editDirty = false;
    app.editSaving = false;
    app.saveOffline = false;
    app.saveFailKind = null;
    app.pendingDraft = null;
    // Auto-Fokus-Caret (setTimeout focus() weiter unten) ist KEIN bewusster
    // Anker — erst ein Klick ins Feld setzt sttCaretUserSet (STT haengt sonst
    // ans Editorende an).
    app.$store.stt.caretUserSet = false;

    // Chromium/Safari-Default ist 'div' → Enter an bare Text oder am
    // Editor-Root erzeugt <div> statt <p>, damit fehlt der Absatz-Abstand
    // und der Fokus-Mode erkennt den Block nicht (BLOCK_TAGS ohne DIV).
    // Einmal pro Edit-Session genügt, der Flag ist dokumentweit.
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch {}

    let initialHtml = app.originalHtml;

    // Draft-Wiederherstellung: lokalen Entwurf immer übernehmen, wenn vorhanden
    // und abweichend. Kein Dialog – der User hat den Entwurf bewusst getippt,
    // ihn beim Wiedereintritt zu verwerfen wäre destruktiv.
    // Ist die Seite seit dem Draft weitergeschrieben worden, wird er gegen den
    // Server-Stand gemergt (edit/draft-reconcile.js#_reconcileDraftWithServer) — sonst
    // stünde alter Text unter frischem Stempel, und der nächste Save nähme die
    // Remote-Änderung still zurück.
    // Ausnahme: ein anderer Tab schreibt gerade daran. Seinen Zwischenstand
    // übernommen, speicherte dieser Tab ihn sofort auf den Server, und der
    // andere liefe in einen Konflikt mit dem eigenen Text.
    const stored = readDraft(app.currentPage.id);
    const draft = isForeignLiveDraft(app.currentPage.id, stored) ? null : stored;
    let draftConflict = null;
    let pullAfterRebase = false;
    if (draft && draft.html && !isNoChange(draft.html, app.originalHtml)) {
      const restored = this._reconcileDraftWithServer(draft);
      initialHtml = restored.html;
      draftConflict = restored.conflict || null;
      if (restored.rebase) {
        // Ansicht älter als die Draft-Basis: Basis + Stempel gemeinsam auf die
        // Draft-Basis, danach frisch gegen den Server nachziehen.
        app.originalHtml = restored.rebase.html;
        app.currentPage.updated_at = restored.rebase.updatedAt;
        pullAfterRebase = true;
      }
      app.editDirty = true;
      app.lastDraftSavedAt = draft.savedAt || Date.now();
    }

    const el = this._getEditEl();
    if (el) {
      // Einhängen inkl. Block-Normalisierung + Caret-Slot über die geteilte
      // Pipeline (shared/mount-html.js) — dieselbe, die Undo/Redo-Restore und
      // das Spiegeln eines gemergten Stands nutzen.
      //
      // `repaired` heisst: der Normalizer hat Legacy-HTML reparieren müssen
      // (orphan Text-/Inline-Nodes direkt unter dem Editor-Root). Ohne
      // Persistenz kehrt der Defekt nach jedem Reload zurück und bricht die
      // Focus-Mode-Absatz-Hervorhebung erneut — `editDirty=true` sorgt dafür,
      // dass der nächste Auto- oder Manual-Save die bereinigte Fassung schreibt.
      const { repaired } = mountEditorHtml(el, initialHtml);
      if (repaired) {
        app.editDirty = true;
        this._scheduleDraftSave();
      }
      // Platzhalter der leeren Bildunterschrift. Als CSS-Custom-Property am
      // Editier-Container, nicht als Attribut im Inhalt: die Attribute dieses
      // Elements sind nicht Teil des gespeicherten `innerHTML`, es kann also
      // nichts davon in die Persistenz laufen. Den Text zieht die Regel in
      // page-view.css über `content: var(--figcaption-ph)`; CSS kann die
      // i18n-Registry nicht selbst lesen.
      el.style.setProperty('--figcaption-ph', JSON.stringify(app.t('editor.image.captionPlaceholder')));
    }
    // Caret ans Ende des letzten Blocks und dorthin scrollen — wer den Edit-
    // Modus öffnet, schreibt meist am Ende weiter (wie der Fokusmodus, aber
    // ohne Auto-Slot: kein neuer leerer Absatz). Im Fokusmodus setzt dessen
    // Install den Caret selbst. Mit offener Lektorat-Befundliste (checkDone)
    // kein Sprung: dort arbeitet man die Befunde ab, der Caret bleibt am Anfang.
    // War in der Leseansicht etwas markiert, geht das vor: dieselbe Stelle ist
    // markiert und bleibt im Bild (carry-selection.js).
    const placeDefault = (ed) => (app.checkDone ? ed.focus() : placeCaretAtEditorEnd(ed));
    if (app.checkDone && !readSelection) setTimeout(() => this._getEditEl()?.focus(), 0);
    else whenEditorVisible(() => this._getEditEl(), () => app.editMode && !app.focusActive, (ed) => {
      // Bewusst gewählte Stelle: ein Diktat gehört dorthin, nicht ans Ende.
      if (restoreReadSelection(ed, readSelection)) app.$store.stt.caretUserSet = true;
      else placeDefault(ed);
    });

    this._startAutosave();
    this._installOnlineRetry();
    // Presence-Heartbeat: anderen Usern signalisieren „hier editiert wer".
    // Stopp im cancelEdit/saveEdit (Non-Focus-Pfad).
    app._startPresenceHeartbeat?.(app.currentPage.id);
    // Ein anderer Tab bearbeitet denselben Abschnitt: sagen (vor dem eigenen
    // Marker — danach sähe der Check nur noch diesen Tab). Überschrieben wird
    // dessen Entwurf nicht, er wandert in die Sicherung (draft-storage.js).
    if (isLiveEditedElsewhere(app.currentPage.id)) app.setStatus?.(app.t('edit.openElsewhere'), true, 8000);
    // Live-Edit-Marker: die Outbox anderer Tabs lässt den Draft dieses
    // Abschnitts in Ruhe, solange dieser Tab ihn bearbeitet (../../live-edit.js).
    startLiveEdit(app.currentPage.id);
    // Offener Save-Ausfall dieses Tabs (z.B. Reload mitten im Ausfall).
    noteEditStartDuringOutage(app.currentPage.id);
    // Soft-Edit-Lock: zusaetzliches UI-Signal mit Ablaufzeit; OCC-Pfad bleibt
    // das echte Safety-Net. Fremder Lock → foreignEditLock-Banner.
    app._acquireEditLock?.(app.currentPage.id);
    // Live-Counter rechnet in beiden Modi (für korrektes Tagesdelta beim
    // Wiedereintritt in den Focus), sichtbar aber nur im Focus-Header
    // (x-show=focusActive in editor.html). Setup nach Alpine-x-show-Flush —
    // contenteditable existiert vorher nicht im DOM.
    setTimeout(() => { if (app.editMode) installEditCounter(app); }, 0);
    // Snapshot für Reload-Wiederaufnahme. Pendant zu focus/storage.js —
    // beim regulären Exit (cancelEdit/saveEdit) wird er wieder gelöscht.
    writeNormalSnapshot(app.currentPage.id);

    // Undo/Redo: Session-Baseline mit dem initialen Edit-Stand. Stack
    // wird bei cancel/save (non-focus) wieder geclear't.
    if (el) this._historyReset?.(el.innerHTML);

    // Draft kollidiert blockweise mit dem Server-Stand: Auflösung sofort statt
    // erst beim ersten Save. Der Draft bleibt bis zur Entscheidung liegen.
    if (draftConflict) {
      this._openConflictResolution({ ...draftConflict, source: app.focusActive ? 'focus' : 'main' });
    }
    if (pullAfterRebase) this._pullRemoteIntoEditor?.();

    // Layout-Prefs (Fullscreen, Seitenbreite, Steuerzeichen, Zoom) aus
    // localStorage restoren. Fit-Width skaliert die Schrift per CSS
    // Container-Query (cqi); der Zoom-Faktor multipliziert sich orthogonal dazu.
    const prefs = readEditorPrefs();
    app.pageEditorFullscreen = prefs.fullscreen;
    app.pageEditorFitWidth = prefs.fitWidth;
    app.pageEditorShowMarks = prefs.showMarks;
    app.pageEditorShowHead = prefs.showHead;
    app.pageEditorZoom = prefs.zoom;
    // Marks-Layer erst nach dem Alpine-x-show-Flush vermessen: der
    // Editor-Wrapper ist in diesem Tick noch display:none, alle Rects wären 0.
    if (app.pageEditorShowMarks) setTimeout(() => { if (app.editMode) this._installFormatMarks(); }, 0);
  },


  // Text der Verwerfen-Rückfrage: nennt den Stand, auf dem der Abschnitt
  // bleibt — Uhrzeit des letzten Server-Stands, an einem anderen Tag mit Datum.
  _discardConfirmText() {
    const app = editorHost();
    const at = app.currentPage?.updated_at ? new Date(app.currentPage.updated_at) : null;
    if (!at || Number.isNaN(at.getTime())) return app.t('edit.cancelConfirmNoTime');
    const time = localIsoDate(at) === localIsoDate()
      ? at.toLocaleTimeString(localeTag(app.$store?.shell?.uiLocale), tzOpts({ hour: '2-digit', minute: '2-digit' }))
      : app.formatDate(app.currentPage.updated_at);
    return app.t('edit.cancelConfirm', { time });
  },


  async cancelEdit() {
    const app = editorHost();
    if (!app) return;
    if (app.editDirty) {
      // Während der Rückfrage kein Autosave/Retry (save-guard.js): er speicherte
      // genau den Stand, den der User gerade verwerfen will.
      setDiscardAsking(true);
      let ok = false;
      try {
        ok = await app.appConfirm({
          message: this._discardConfirmText(),
          confirmLabel: app.t('edit.discardEdit'),
          danger: true,
        });
      } finally {
        setDiscardAsking(false);
      }
      trackUsageEvent('discard.prompt', { editor: app.focusActive ? 'focus' : 'notebook', answer: ok ? 'discard' : 'keep' });
      // «Nein»: ein währenddessen fälliger Autosave ist verfallen — neu planen.
      if (!ok) { this._rescheduleAutosave(); return; }
    }
    // Im Editor übernommene, ungespeicherte Lektorat-Korrekturen sind mit dem
    // Text verworfen; Befunde gegen den gespeicherten Stand neu bewerten.
    app._discardLektoratLivePending?.();
    this._teardownEditSession();
    if (app.checkDone) this._filterFindingsAfterSave(app.originalHtml || '');
    app.updatePageView?.();
    if (app.focusActive) app.exitFocusMode?.();
  },


  async saveEdit() {
    const app = editorHost();
    if (!app || !app.currentPage) return;
    // Ohne offene Edit-Session gibt es nichts zu speichern. Das contenteditable
    // hängt nach dem Teardown weiter im DOM (nur `display:none`) und trägt noch
    // den letzten Stand — ein Aufruf von aussen (z. B. der Konflikt-Banner)
    // würde sonst verworfenen Text zurückschreiben. Spiegelt den quickSave-Guard.
    if (!app.editMode || isDiscardAsking()) return;
    // Offenes Konflikt-Modal entscheidet, welche Fassung gilt — ein Save daneben
    // liefe in denselben Merge und setzte die Auflösung zurück.
    if (app.conflictResolution) return;
    if (!app.canEdit?.()) { app.setStatus(app.t('edit.saveError.forbidden'), true, 8000); return; }
    const el = this._getEditEl();
    if (!el) return;
    if (!app.focusActive && window.__editorPageHeadCard?.headPending() && !(await this._saveHeadBeforeClose())) return;
    this._ensureLiveBlockIds();
    const newHtml = stripLektoratMarks(el.innerHTML);
    if (isNoChange(newHtml, app.originalHtml)) {
      // Im Fokusmodus nicht aus Edit-/Fokusmodus herausfallen, wenn
      // der User ein zweites Mal Speichern klickt (nichts geändert).
      if (app.focusActive) {
        app.setStatus(app.t('edit.changesSaved'), false, 2000);
        return;
      }
      // editDirty kann durch startEdit-Normalize gesetzt sein, obwohl der
      // tatsächliche Inhalt sich nicht von normalizeForCompare(original)
      // unterscheidet. cancelEdit darf hier NICHT den Verwerfen-Dialog
      // zeigen — wir sind im Save-Flow, nicht im Cancel-Flow.
      app.editDirty = false;
      await this.cancelEdit();
      return;
    }

    // Leer = weder Text noch Bild/Tabelle/Trenner (shared/empty-content.js) —
    // ein Abschnitt nur mit Abbildung ist Inhalt.
    if (isEmptyManuscript(newHtml)) {
      app.setStatus(app.t('edit.emptyTextAbort'), false, 5000);
      return;
    }
    const newText = htmlToText(newHtml).trim();

    // Pflicht-Invariante #6: `editSaving` VOR dem ersten `await` setzen. Der
    // Kürzungs-Dialog und der Pre-Save-Conflict-Read sind Wartezeiten, in denen
    // sonst der Autosave-Tick (`_fireAutosave` prüft nur `!editSaving`) einen
    // parallelen PUT absetzt — dessen Save verschiebt `updated_at`, und der
    // hier schon gefangene Stempel läuft garantiert in einen 409 gegen den
    // eigenen Schreibvorgang.
    app.editSaving = true;
    const saveOwner = claimSaveOwner();
    const source = app.focusActive ? 'focus' : 'main';
    // Seite beim Save-Start pinnen (siehe _stillEditing): nach jedem `await`
    // kann ein Seitenwechsel `app.currentPage` bereits auf die nächste Seite
    // gesetzt haben.
    const pin = this._pinSaveTarget(newHtml);
    let resaveAfter = false;
    try {
      const origText = htmlToText(app.originalHtml || '').trim();
      if (origText.length > 50 && newText.length < origText.length * 0.2) {
        const okShort = await app.appConfirm({
          message: app.t('edit.shorterConfirm', { newLen: newText.length, oldLen: origText.length }),
        });
        if (!this._stillPinned(pin)) { this._keepPinnedDraft(pin); return; }
        // «Nein»: der Autosave-Tick unter der Rückfrage ist verfallen.
        if (!okShort) { this._rescheduleAutosave(); return; }
      }

      const pre = await this._resolveConflictBeforeSave({
        localHtml: newHtml, source, silent: false, pageId: pin.pageId, expectedAt: pin.baseUpdatedAt, session: pin.session,
      });
      if (pre.stale) { this._keepPinnedDraft(pin); return; }
      if (!pre.proceed) return;

      app.setStatus(app.t('edit.saving'), true);
      const res = await this._putPinned(pin, pre, { source, reason: 'save', tag: 'saveEdit', silent: false, offlineKey: 'edit.offlineSaved' });
      const done = res ? this._finishSaveEdit(pin, res) : null;
      // Im Fokus bleibt die Session offen (User schreibt weiter), ebenso wenn
      // während des PUT weitergetippt wurde — der Teardown verwürfe das; ✓
      // heisst «speichern und schliessen», das Getippte wird darum gleich
      // nachgespeichert (unten, über denselben Weg mit allen Guards, sobald
      // `editSaving` frei ist). Scheitert der zweite Save, bleibt der Editor
      // mit der normalen Fehlermeldung offen.
      let stillTyping = false;
      if (done === 'saved') {
        if (!app.focusActive) this._teardownEditSession();
      } else if (done === 'typed' && !app.focusActive) {
        if ((app._saveEditResaves || 0) < MAX_SAVE_EDIT_RESAVES) resaveAfter = true;
        // Runden aufgebraucht: der Editor bleibt offen — sagen, warum, statt
        // die Statuszeile zu leeren (der Autosave speichert den Rest).
        else stillTyping = true;
      }
      if (stillTyping) app.setStatus(app.t('edit.typedDuringSave'), false, 8000);
      else if (done) this._saveEditStatus(res.merged);
    } finally {
      if (ownsSave(saveOwner)) app.editSaving = false;
      // Während des Saves (auch unter Kürzungs-/Überschreib-Rückfrage)
      // gesperrter Remote-Pull: jetzt nachholen (edit/conflict.js).
      this._runPendingPull();
    }
    if (resaveAfter && this._stillPinned(pin) && !app.editSaving) {
      app._saveEditResaves = (app._saveEditResaves || 0) + 1;
      try { await this.saveEdit(); } finally { app._saveEditResaves--; }
    }
  },


  // ✓ schliesst den Editor und entfernt damit die Felder des Titel-Kopfs, ohne
  // dass deren `@blur` noch läuft (Alpine baut die Listener vorher ab). Offene
  // Eingaben darum vorher speichern. `editSaving` steht währenddessen wie beim
  // Text-Save (Pflicht-Invariante #6). Scheitert es, wird der Text trotzdem
  // gespeichert, und der Editor bleibt mit der Eingabe offen.
  // Rückgabe false: nicht schliessen.
  async _saveHeadBeforeClose() {
    const app = editorHost();
    if (app.editSaving) return false;
    const pageId = app.currentPage.id;
    const session = app._editSession || 0;
    app.editSaving = true;
    const saveOwner = claimSaveOwner();
    let ok = false;
    try { ok = await window.__editorPageHeadCard.headFlush(); }
    finally {
      if (ownsSave(saveOwner)) app.editSaving = false;
      this._runPendingPull();
    }
    if (!this._stillEditing(pageId, session)) return false;
    if (!ok) {
      await this.quickSave('save');
      if (this._stillEditing(pageId, session)) app.setStatus(app.t('headline.saveError'), true, 8000);
    }
    return ok;
  },


  // Nachbereitung eines gelungenen ✓-Saves — direkt oder nach stillem
  // 409-Re-Merge, beide Wege gleich. Session gewechselt → nur den Draft der
  // gepinnten Seite räumen ('released'); sonst Erfolg übernehmen: 'typed',
  // wenn während des PUT weitergetippt wurde, sonst 'saved'.
  _finishSaveEdit(pin, { saved, html }) {
    if (!this._stillPinned(pin)) { this._releaseDraftAfterSave(pin.pageId, html, saved); return null; }
    return this._applySaveSuccess(saved, html) ? 'typed' : 'saved';
  },


  // Auto-Merge-Hinweis NACH dem Save melden: vor dem PUT gesetzt, überschreibt
  // ihn die „speichere…"-Zeile sofort wieder. Sonst kein Text — der
  // Save-Indicator in der Subline zeigt schon "gespeichert HH:MM".
  _saveEditStatus(merged) {
    const app = editorHost();
    if (merged) app.setStatus(app.t('edit.conflict.merged.silent'), false, 3000);
    else app.setStatus('');
  },


  // Stilles Speichern (Ctrl+S / Auto-Save): bleibt im Editor. `reason` nennt
  // den Auslöser nur fürs PAGE_CONFLICT-Log (autosave, retry, lektorat; sonst 'quick').
  // Rückgabe `true`: der Server hat den Stand des Editors (cards/ablage-card.js
  // löscht erst dann die einzige andere Kopie).
  async quickSave(reason = 'quick') {
    const app = editorHost();
    if (!app || !app.editMode || !app.currentPage || app.editSaving) return;
    if (isDiscardAsking()) return;
    // Offenes Konflikt-Modal: es entscheidet. Ein stiller Save liefe in den
    // Merge, öffnete das Modal neu und setzte die Entscheidungen zurück
    // (Ctrl+S, Fokus-Exit, Abschnitts-Chat — die Timer-/Retry-Wege sperrt
    // schon `_canBackgroundSave`). Der Draft liegt seit dem Konflikt.
    if (app.conflictResolution) return;
    // Ohne Edit-Recht kein Auto-Save (Defense; startEdit blockt
    // ohnehin den Eintritt — aber Race mit Role-Refresh waehrend Edit-Session).
    if (!app.canEdit?.()) {
      if (reason === 'quick') app.setStatus(app.t('edit.saveError.forbidden'), true, 8000);
      return;
    }
    const el = this._getEditEl();
    if (!el) return;
    this._ensureLiveBlockIds();
    const newHtml = stripLektoratMarks(el.innerHTML);
    if (isNoChange(newHtml, app.originalHtml)) {
      // Nichts zu speichern: auch ein früher gescheiterter Save ist erledigt
      // (Indikator nicht auf «Offline»/«Konflikt» stehen lassen).
      app.editDirty = false;
      this._settleCleanEditor(newHtml);
      return true;
    }
    if (isEmptyManuscript(newHtml)) return;

    // Immer zuerst lokal sichern, dann erst Netzwerkversuch. Schlägt die lokale
    // Sicherung fehl (localStorage voll), sichtbar machen — der Offline-Fall
    // hätte sonst stillen Datenverlust (Save-Indicator zeigt `unsaved`).
    const draftOk = writeDraft(app.currentPage.id, newHtml, app.originalHtml, app.currentPage.updated_at);
    app.draftPersistFailed = !draftOk;
    if (draftOk) app.lastDraftSavedAt = Date.now();

    // Bewusst KEIN navigator.onLine-Gate vor dem PUT: der Flag meldet (Sleep/Wake,
    // VPN-Wechsel, Netzwerk-Interface-Flap) faelschlich `false` und feuert danach
    // kein `online`-Event — ein Vorab-Abbruch wuerde den Editor dauerhaft auf
    // "offline" nageln (Recovery haengt am `online`-Event). Stattdessen den Fetch
    // immer wagen; sein echter Ausgang entscheidet ueber saveOffline (Catch unten).

    // editSaving früh setzen — verhindert, dass parallele Auto-Save-Tick + Ctrl+S
    // (oder exitFocusMode-quickSave + Auto-Save-Timer) den gleichen PUT zweimal
    // absetzen.
    app.editSaving = true;
    const saveOwner = claimSaveOwner();
    const source = app.focusActive ? 'focus' : 'main';
    // Seite pinnen (siehe saveEdit). Der Draft oben ist schon geschrieben —
    // ein Abbruch nach Seitenwechsel lässt ihn einfach stehen.
    const pin = this._pinSaveTarget(newHtml);
    try {
      // Silent-Path: ein Hintergrund-Save öffnet kein Modal (Pflicht-Invariante
      // #9). Bei Cross-User-Konflikt versucht der Block-Merge still
      // zusammenzuführen; eine echte Block-Kollision wie ein nicht mergebarer
      // Konflikt setzen nur den editConflict-Banner (auch im Fokusmodus
      // sichtbar) und sichern den Draft. Das Auflösungs-Modal öffnet erst der
      // Banner-Knopf bzw. ✓ (saveEdit).
      const pre = await this._resolveConflictBeforeSave({
        localHtml: newHtml, source, silent: true, pageId: pin.pageId, expectedAt: pin.baseUpdatedAt, session: pin.session,
      });
      if (!pre.proceed) return;
      // Fehlerklasse entscheidet über Retry und Wortlaut (_putPinned →
      // _noteSaveFailure): Netz/5xx wartet auf den nächsten Anlass, 423/403/404
      // nicht. navigator.onLine ist nur Hinweis für die Wortwahl, kein Gate.
      const res = await this._putPinned(pin, pre, { source, reason, tag: 'quickSave', silent: true, offlineKey: 'edit.offlineSavedAt' });
      if (!res) return;
      if (!this._stillPinned(pin)) { this._releaseDraftAfterSave(pin.pageId, res.html, res.saved); return true; }
      this._applySaveSuccess(res.saved, res.html);
      // Kein Hinweis — Save-Indicator in der Subline zeigt schon
      // "gespeichert HH:MM"; doppelte Notification wäre redundant.
      app.setStatus('');
      return true;
    } finally {
      if (ownsSave(saveOwner)) app.editSaving = false;
      this._runPendingPull();
    }
  },
};
