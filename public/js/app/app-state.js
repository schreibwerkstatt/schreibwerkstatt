import { actionMenuState } from '../action-menu.js';
import { normalizeKomplettScope, normalizeDeltaScope } from '../komplett-scope.js';
import { treeSummariesState } from '../book/tree/summaries.js';

// Feature-Flag für den Block-Level-Merge bei Stale-Write-Konflikten (Notebook +
// Focus-Editor). Off → klassischer Überschreiben/Übernehmen-Banner. Client-Konstante
// (keine Per-User-Differenzierung nötig); bei Bug einfach auf false → alter Pfad.
export const FEATURE_BLOCK_MERGE = true;

// Initialer State der `lektorat`-Alpine-Komponente.
// Als Funktion, damit jede Komponenten-Instanz eigene Arrays/Objekte erhält
// (sonst teilen sich alle Instanzen dieselben Referenzen).
//
// Der Export `initialLektoratState()` bleibt ein flaches Objekt — Alpine
// spreadet das direkt in die Komponente. Die internen Slice-Funktionen sind
// rein organisatorisch und machen sichtbar, welche Felder fachlich
// zusammengehören. Neue Felder kommen in den passenden Slice.


// Residual-Root-State, der NICHT in einen benannten Store gewandert ist:
//   - Auth/Session (currentUser, sessionExpired, serverOffline, isOffline,
//     devMode) leben in Alpine.store('session') (cards/session-store.js) und
//     werden direkt via $store.session / this.$store.session gelesen (kein
//     Root-Proxy).
//   - App-Meta/Shell (appReady, updateAvailable, bossScreenActive, themePref,
//     uiLocale, defaultRegion, appTimezone, appName, appVersion, isMac,
//     promptConfig) leben in Alpine.store('shell') (cards/shell-store.js),
//     ebenfalls direkt via $store.shell (kein Root-Proxy).
//   - Read-only /config-Settings (mapTiles, languagetoolEnabled, apiProvider +
//     Modell-IDs, …) → Alpine.store('config'); STT → $store.stt; TTS → $store.tts;
//     Collab → $store.collab; Jobs → $store.jobs.
//
// Hier bleiben nur die Felder, die der Editor-Kern über den editor-host-Vertrag
// (shared/editor-host.js) direkt von `window.__app` liest und die der
// Standalone-Host (Mac-Client) als eigene Felder spiegelt — ein Store-Zugriff
// stünde dort nicht zur Verfügung — plus die internen Root-Lazy-Caches.
const shellState = () => ({
  focusGranularity: 'paragraph',
  // Vertikale Anker-Position des Typewriter-Scrollings im Focus-Editor
  // (0 = oben, 0.5 = Mitte, 0.33 = oberes Drittel). Default 0.5 = unveraendertes
  // Verhalten. Primaer fuer fremde Schalen (macOS-Client via Bridge) gedacht.
  typewriterAnchor: 0.5,
  // Locale des bearbeiteten Textes — Teil des editor-host-Vertrags. Speist die
  // Satz-Segmentierung im Focus-Sentence-Modus (Intl.Segmenter kennt pro
  // Sprache eigene Abkuerzungsregeln). Spiegelt `$store.shell.uiLocale`, weil
  // der Editor-Kern nicht auf Alpine-Stores zugreifen darf (Invariante 0) und
  // der Standalone-Host (Mac-Client) das Feld selbst setzt.
  contentLocale: 'de',
  _abortCtrl: null,
  // Email → Display-Name-Map fuer Revision-Listen, Tree-Toasts, Konflikt-Hinweise.
  // Lazy gefuellt via `/me/users-light` beim ersten Zugriff in `userDisplayName`.
  // Map-Form (statt POJO) damit Lookups O(1) bleiben und Alpine den Reactor
  // nicht bei jeder Property-Zugriffsfolge feuert.
  _usersByEmail: null,
  _usersByEmailLoading: false,
});

const navigationState = () => ({
  // books / selectedBookId / pages / tree leben in Alpine.store('nav') (geteilt
  // mit ~29 Reader-Modulen) und werden direkt via $store.nav / this.$store.nav
  // gelesen (kein Root-Proxy — wie catalog/tts/jobs). Siehe cards/nav-store.js.
  // Erst nach dem ersten loadBooks() true. Gate fuer den Welcome-Empty-State
  // (books.length === 0), damit der nicht waehrend des initialen Ladens blitzt.
  booksLoaded: false,
  // Kategorie-Pool (global, beim Login einmal geladen): Gruppen-Namen der Buchwahl-
  // Combobox (tree.js#bookComboOptions). Nur befuellt, wenn Bücher Kategorien haben.
  bookFilterCategoryPool: [],
  // Per-Buch ACL-Rolle aus /books/:id/access; `currentBookRole` = Rolle fuer
  // selectedBookId (Getter `canEdit`/`canReview`). null = nicht ermittelbar →
  // Legacy-Verhalten (canEdit=true). `bookRoles` cached pro Buch.
  bookRoles: {},
  currentBookRole: null,
  // Per-Buch: true ab 2 ACL-Eintraegen → erst dann Collab-Poll + Presence (`_loadBookRole`).
  bookSharedFlags: {},
  // `treeLoading`: irgendein Voll-Load des Baums laeuft (auch Wake/Job/manuell).
  // `treeSwitching`: davon der Buchwechsel — nur dann wird der alte Baum via CSS
  // gedimmt + Klicks blockiert (er gehoert zu einem anderen Buch). Ein Reload
  // desselben Buchs laesst den Baum bedienbar.
  treeLoading: false,
  treeSwitching: false,
  // Buch, dessen Baum gerade in nav.tree steht (tree/load.js#loadPages). Der
  // Vergleich mit selectedBookId unterscheidet Buchwechsel von Reload.
  _treeBookId: null,
  // Roving-Tabstop des Seitenbaums ('c<id>' Kapitel, 'p<id>' Seite), siehe
  // book/tree/keyboard.js.
  _treeTabStop: null,
  // Gedeckelte Wiederholungen eines gescheiterten Baum-Reloads nach dem
  // Aufwachen (app-view/bookscope.js#_refreshAfterWake).
  _wakeTreeRetries: 0,
  // Navigation: jüngster Wechsel (Ansicht, Leiste) und URL-Sperre, app/nav-intent.js.
  _navSeq: 0,
  _asideSeq: 0,
  _applyingHash: 0,
  _navOvertaken: 0, // unter der URL-Sperre überholt: Adresse danach abgleichen
  _navPageId: null, // Abschnitt, den ein laufendes `selectPage` öffnet
  // Zuletzt betretenes Buch (app-navigation.js#_enterSelectedBook).
  _enteredBookId: null,
  _hashInitialized: false,
  _ownHash: null, // zuletzt beim Abgleich selbst geschriebene Adresse (Start)
  _hashUpdatePending: false,
  _chapterOrderMap: null,
  _chapterIdOrderMap: null,
  _pageOrderMap: null,
  _pageIdOrderMap: null,
  pageSearch: '',
  pageSearchActiveIndex: 0,
  _pageSearchActiveId: null,
  _treeRev: 0, // In-Place-Revision von nav.tree fuer die Baum-Memos (tree/build.js#_bumpTreeRev)
  // Memo von `_bookQualifiesForChapterReview()` (book/kapitel-review.js): der Seitenbaum
  // liest es zweimal pro Kapitelzeile — ungecacht liefe jede Zeile ueber den Baum.
  _chapterReviewEligibleMemo: null,
  // Memo des `tokTotals`-Getters (app/app-root-getters.js). Schluessel ist
  // Identitaet + Eintragszahl von `tokEsts`.
  _tokTotalsCache: null,
  newChapterTitle: '',
  newChapterCreating: false,
  newChapterError: '',
  // Diary-Calendar (Tagebuch): Seitenbaum-Mode, aktiver Monat, «heute» (reaktiv,
  // Minuten-Uhr in diary-calendar.js#_diaryStartTodayClock). `sidebarMode` setzt
  // tree/load.js#loadPages bei Buch-/Buchtyp-Wechsel (`_sidebarModeBuchtyp`).
  sidebarMode: 'tree',
  _sidebarModeBuchtyp: null,
  diaryCalendarYearMonth: null,
  _diaryCalendarJumpModel: '',
  diaryTodayIso: '',
  // Diary-Rückblick „An diesem Tag" + Zeitraum-Suche (rein lesend, kein KI-Call).
  diaryAnniversaryOpen: true,
  diaryRangeFrom: '',
  diaryRangeTo: '',
  // Pagetree-Kontextmenü: Zustand aus action-menu.js (`actionMenuKey`/
  // `actionMenuTarget`/`actionMenuPos`); Ziel-Form { kind: 'page'|'chapter', id, name, … }.
  ...actionMenuState(),
});

// Page-Slice: Inhalt der aktuell geöffneten Seite. Mode-agnostisch — Notebook,
// Focus und View lesen alle aus diesem Slice. `originalHtml` ist die zuletzt
// gespeicherte Server-Fassung (Quelle für Diff/Dirty-Check), `renderedPageHtml`
// die sanitierte Read-Mode-HTML-Fassung. Page-Lifecycle (selectPage, loadPages)
// schreibt hier.
const pageState = () => ({
  currentPage: null,
  // Push-getriebener „Zuletzt bearbeitet auf <Gerät>"-Hint der offenen Seite.
  // Vom Server (loadPage → last_editor) befüllt, in selectPage/_refetchCurrentPage
  // gegen das aktuelle Gerät gefiltert (nur fremde EIGENE Geräte, nicht live).
  // null = kein Hint (eigener Browser, fehlende Daten oder fremder User).
  // Reiner SCHNAPPSCHUSS des letzten Seiten-Loads — kein Save-Pfad schreibt hier;
  // ob er noch gilt, entscheidet der abgeleitete Getter `pageLastEditorHint`
  // (app-root-getters.js) gegen `currentPage.updated_at`. Die Anzeige liest den
  // Getter, nicht dieses Feld.
  pageLastEditor: null,
  currentPageEmpty: false,
  // true, wenn der Seiteninhalt nicht geladen werden konnte (Netz-/SW-Cache-
  // Fehler beim Öffnen). Zeigt im View-Modus einen Retry-Block statt einer
  // stillen leeren Seite. Wird bei jedem Ladeversuch (selectPage/Retry) genullt.
  pageLoadError: false,
  // true, solange der Seiteninhalt beim Öffnen lädt — zeigt im View-Modus ein
  // Lade-Skelett statt einer blanken Fläche (langsames Netz / kalter SW-Cache).
  pageContentLoading: false,
  // Re-Entry-Guard für den manuellen Retry-Button (deaktiviert ihn während des
  // Ladens). Im Template gebunden → muss explizit deklariert sein.
  _retryingPageLoad: false,
  currentPageIdeenOpenCount: 0,
  // Offene Ideen mit Hinweis des Erledigt-Checks (Plakette am ⋯-Knopf, Menüeintrag «Ideen»).
  currentPageIdeenHintCount: 0,
  // Textstellen offener Ideen + die nicht mehr auffindbaren (cards/idee-marks-card.js).
  currentPageIdeePassages: [], lostIdeePassageIds: [],
  currentPageRechercheCount: 0,
  // Anzahl nicht-verworfener Plot-Beats im Kapitel der offenen Seite. Speist den
  // Plot-Verknüpfungs-Eintrag im Page-Action-Menü (Beats hängen am Kapitel).
  currentPagePlotBeatCount: 0,
  // Anzahl aktiver Share-Links, die die offene Seite enthalten (Page-/Kapitel-/
  // Buch-Share). Speist den Badge am „Teilen"-Eintrag des Page-Action-Menüs.
  currentPageShareLinkCount: 0,
  currentPageChatSessionCount: 0,
  // Kommentar-Leiste (Leseansicht): die editorCommentsCard spiegelt hierhin,
  // ob sie für die offene Seite Threads zeigt → Grid-Klasse `comments-split`
  // an .editor-body-wrap (analog checkDone → lektorat-split). Beide Zähler
  // ungefiltert (Triage-Filter ändert sie nicht): pageCommentTotal = Threads der
  // Seite (Sichtbarkeit des Toggle-Buttons), pageCommentCount = davon offene (Badge).
  pageCommentRailOpen: false,
  pageCommentCount: 0,
  pageCommentTotal: 0,
  renderedPageHtml: '',
  chapterFigures: [],
  chapterFiguresFallback: false, // Kapitel ohne Auftritts-Index → Liste = ganze Besetzung
  originalHtml: null,
  newPageTitle: '',
  newPageCreating: false,
  newPageError: '',
});

// Notebook-Slice: Lifecycle des Normal-Editors (Edit-Mode, Autosave, Draft,
// Zoom, Fullscreen, Konflikt). Der Focus-Editor läuft auf derselben
// Save-Pipeline und liest/schreibt dieselben Felder (`editMode`, `editDirty`,
// `editSaving`) — `focusState` hält nur, was ausschliesslich den Fokusmodus
// betrifft.
const notebookState = () => ({
  editMode: false,
  editDirty: false,
  editSaving: false,
  saveOffline: false,
  // Fehlerklasse des letzten gescheiterten Saves (editor/notebook/save-errors.js:
  // 'network'|'server'|'auth'|'locked'|'forbidden'|'notFound'|'rejected'),
  // null nach Erfolg. Steuert Auto-Retry und Wortlaut der Statuszeile.
  saveFailKind: null,
  imageUploads: 0, // laufende Bild-Uploads (toolbar/image.js) → Spinner am Bild-Knopf
  pageEditorFullscreen: false,
  pageEditorZoom: 1,
  pageEditorFitWidth: false,
  // Steuerzeichen anzeigen (Absatzmarken ¶ + Zeilenumbruch ↵). Reine
  // CSS-Pseudo-Element-Dekoration auf dem contenteditable (page-view.css),
  // kein Markup im gespeicherten HTML. User-Wahl, in editorPrefs persistiert.
  pageEditorShowMarks: false,
  // Titel-Kopf des Beitrags anzeigen (Dachzeile/Titel/Lead, nur publizistische
  // Bücher — siehe editor-page-head-card.js). ANZEIGE-Wahl im Notebook-Editor,
  // gilt für Lese- UND Bearbeitungsmodus: sie blendet den Kopf aus, wenn jemand
  // am Fliesstext arbeitet, und ändert nichts an den gespeicherten Feldern und
  // nichts an Share-Reader oder Export. Default AN, in editorPrefs persistiert.
  pageEditorShowHead: true,
  // Cross-User-Konflikt aus _checkPageConflict. quickSave (Auto-Save / Exit-
  // Fokus) zeigt keinen Modal — der Banner ist im Fokus-Header sichtbar und
  // bleibt bis zum nächsten erfolgreichen Save oder bis User explizit
  // entscheidet. Form: `{ remoteUserName, remoteUpdatedAt }`.
  editConflict: null,
  // Block-Level-Merge-Auflösung (Notebook + Focus). Gesetzt, wenn ein
  // Stale-Write-Konflikt blockweise gemerged wurde und einzelne Blöcke in
  // beiden Versionen kollidieren — die Auflösungs-UI braucht User-Entscheidung.
  // Form: `{ pageId, source, merged, conflicts:[{bid,tag,local_html,remote_html}],
  // remoteUpdatedAt, decisions:{[bid]:'local'|'remote'|'both'} }`. null = kein
  // offener Konflikt. Auto-gemergte (kollisionsfreie) Edits setzen das nie.
  conflictResolution: null,
  // Local-Draft-Hinweis für nicht-editMode: localStorage hat ungespeicherten
  // Entwurf für aktuell geöffnete Seite (z. B. nach Server-Crash mid-write,
  // Tab geschlossen + wieder geöffnet). Form `{ savedAt }`. Banner bietet
  // Resume (öffnet Edit-Mode + Draft-Restore via startEdit) oder Discard.
  pendingDraft: null,
  // Transient-Feedback nach Anführungszeichen-Normalisierung (Toolbar-Button):
  // `null` = kein Flash, sonst `{ count }`. Timer-gesteuert (~1.8 s) — Button
  // swappt Quote-Icon gegen Check + Success-Tönung als Abschluss-Indikator.
  quotesNormalizedFlash: null,
  _quotesFlashTimer: null,
  lastAutosaveAt: null,
  lastDraftSavedAt: null,
  // true, wenn der letzte lokale Draft-Write fehlschlug (localStorage voll) —
  // der Inhalt liegt dann NICHT lokal gesichert vor (Datenverlust-Risiko im
  // Offline-Fall). Speist den höchstprioren `unsaved`-Zustand des Save-
  // Indicators (app-ui.js#_saveStatus). Wird bei erfolgreichem Write/Save
  // wieder genullt.
  draftPersistFailed: false,
  // Auto-Save (idle+max) und Draft-Debounce laufen ueber die geteilten
  // Timer-Primitive aus editor/shared/{autosave,timers}.js — dieselben, die der
  // Bucheditor pro Block benutzt. Beide Bags leben am Root (nicht an der Card),
  // weil `_stopAutosave` auch aus Root-Kontext gerufen wird
  // (app-view/page.js#resetPage) und dieselben Timer treffen muss. Lazy in
  // edit/autosave.js gebaut; Key ist `AUTOSAVE_KEY` (eine Seite zur Zeit).
  _autosaveTimers: null, _pullPending: null, // + vorgemerkter Remote-Pull (edit/conflict.js#_runPendingPull)
  _draftTimers: null, _saveRetryTimers: null, _saveRetryAttempt: 0, // + Retry-Backoff (#_scheduleSaveRetry)
  // Retry-Trigger für einen haengengebliebenen Offline-Save (edit/autosave.js).
  // Zwei Handles, weil zwei Anlaesse: `_onlineHandler` haengt an window
  // `online`+`focus`, `_onlineVisHandler` an document `visibilitychange`.
  // Beide leben am Root (nicht an der Card), weil `_uninstallOnlineRetry` auch
  // aus Root-Kontext gerufen wird (app-view/page.js#resetPage) und dieselben
  // Handles treffen muss.
  _onlineHandler: null,
  _onlineVisHandler: null,
});

// Fokus-State-Slice. Eigener Slice, damit alle vier Editor-Modi-Flags
// (editMode, checkDone, focusActive, plus „Viewmodus" als none-of-above) in
// app-state.js sichtbar sind. Sub-Komponenten-Maschine `_focusState`/`_focusGen`
// lebt in editorFocusCard.
//
// `focusActive` ist Single Source of Truth für „Fokusmodus an" (Templates, CSS,
// Body-Class). Dirty-/Saving-Zustand kommt aus `notebookState` (`editDirty`/
// `editSaving`) — der Focus-Editor läuft auf der Notebook-Save-Pipeline und
// braucht keine eigenen Spiegel-Flags.
const focusState = () => ({
  focusActive: false,
  focusCountWords: 0,
  focusCountChars: 0,
  focusCountWordsDelta: '±0',
  focusCountCharsDelta: '±0',
});

// Restliche Editor-Popup-Felder am Root:
//   - `_figurLookupIndex`: Lookup-Cache für den synchronen Hit-Test in
//     `_tryOpenFigurLookupAt` (wird aus `_onEditContextMenu` aufgerufen).
//   - `_figurLookupOpen`, `_synonymPickerOpen`: Spiegel-Flags, die die Subs
//     setzen, damit editor-focus-onKey (Escape) weiss, welches Popover offen
//     ist, ohne in die Sub zu greifen. `_synonymMenuOpen` bleibt false (kein
//     Synonym-Zwischenmenü); der stabilisierte Focus-Editor liest es noch.
// Der Rest des Synonym-/Figur-Lookup-States lebt in den jeweiligen
// Alpine.data-Subs (editorSynonymeCard, editorFigurLookupCard).
const editorPopupState = () => ({
  _figurLookupIndex: null,
  _figurLookupOpen: false,
  _synonymMenuOpen: false,
  _synonymPickerOpen: false,
});

// Sichtbarkeit der Hauptkarten. Exklusiv: `_closeOtherMainCards(keep)`
// schliesst alle anderen und den Editor.
const cardsState = () => ({
  showBookCard: false,
  showEditorCard: false,
  showBookOverviewCard: false,
  showBookReviewCard: false,
  showKapitelReviewCard: false,
  showFiguresCard: false,
  showFigurWerkstattCard: false,
  showGlobalZeitstrahl: false,
  showEreignisseCard: false,
  showPlotCard: false,
  showMotivCard: false,
  showSzenenCard: false,
  showOrteCard: false,
  showSongsCard: false,
  showWorldFactsCard: false,
  showRechercheCard: false,
  showIdeenBoardCard: false,
  showSourcesCard: false,
  showKontinuitaetCard: false,
  showErzaehlprofilCard: false,
  showTagebuchRueckblickCard: false,
  showBookStatsCard: false,
  showStilCard: false,
  showFehlerHeatmapCard: false,
  showBuchlandkarteCard: false,
  // Tab der Buchlandkarte ('map' | 'matrix' | 'redundanz'). Im Root, weil Hash-
  // Router (#landkarte/#buchverlauf/#redundanz) und Job-Sprung ihn setzen.
  buchlandkarteTab: 'map',
  showWortschatzCard: false,
  showStrukturCard: false,
  showTitelwerkstattCard: false,
  // Leiste neben dem Editor bzw. der Kapitelbewertung, zuletzt geoeffnet:
  // 'chat' | 'ideen' | 'reference' | 'kontinuitaet' | 'peek' | null.
  // showChatCard/showIdeenCard/showReferenceCard/showKontinuitaetAsideCard/showSectionPeekCard
  // sind davon abgeleitete Getter/Setter (app-root-getters.js).
  // Bei genug Platz stehen zwei zusammen: `asideSecond` (app-view/aside.js).
  asideSlot: null, asideSecond: null, asideRecent: [], // zuletzt benutzte Leisten, neueste zuerst (editor/aside-hotkeys.js)
  asideZoom: false, // Leiste kurz gross
  ablagePanelOpen: false, ablageOnTop: false, // Ablage offen, nach der Leiste daneben geöffnet (`asideTop`); wo sie steht: ablage/ablage-panel.js#ablageDock
  showBookChatCard: false,
  showBookSettingsCard: false,
  showUserSettingsCard: false,
  showMyStatsCard: false,
  showMyBooksCard: false,
  showAutorenprofilCard: false,
  showHelpCard: false,
  showOnboardingCard: false,
  // Willkommens-Banner (welcomeDismissed) + Beispielbuch-Import: app-onboarding.js.
  onboardingWelcome: false,
  demoBookBusy: false,
  showAdminUsersCard: false,
  showAdminSettingsCard: false,
  showAdminUsageCard: false,
  showAdminCategoriesCard: false,
  showAdminBooksCard: false,
  showAdminLogsCard: false,
  showAdminParseFailsCard: false,
  showAdminJsErrorsCard: false,
  showAdminDevicesCard: false,
  showAdminBackupCard: false,
  adminUsageTab: 'users',
  showFinetuneExportCard: false,
  showSnapshotsCard: false,
  showExportCard: false,
  showPdfExportCard: false,
  showEpubExportCard: false,
  showDocxExportCard: false,
  showFolderImportCard: false,
  showBookOrganizerCard: false,
  showBookEditorCard: false,
  showSearchCard: false,
  showShareLinksCard: false,
  showSubmissionsCard: false,
  showDruckreifeCard: false,
  showKomplettStatus: false,
  // Panel per Hover aufgegangen (nicht per Klick): nur dann schliesst es beim Verlassen
  // wieder — ein bewusst geöffnetes Panel bleibt stehen, bis daneben geklickt wird.
  komplettStatusByHover: false,
  // Lauf-Umfang der Komplettanalyse (Modal vor dem Start): welche Schritte der Lauf
  // neu berechnet. Katalog + Normalisierung in ../komplett-scope.js; der zuletzt
  // gestartete Umfang liegt serverseitig und ist die Vorbelegung des nächsten Laufs.
  // `komplettScope` hier vollständig zu seeden, damit das Modal auch dann rendert,
  // wenn der Fetch der Vorbelegung noch läuft oder scheitert.
  komplettScopeOpen: false,
  komplettScopeLoading: false,
  komplettScope: normalizeKomplettScope(null),
  // «Von Grund auf neu erstellen»: leert vor dem Lauf Delta-Cache + Konsolidierungs-
  // Checkpoint. Bewusst NICHT Teil des gespeicherten Umfangs — eine Neu-Erstellung ist
  // eine Entscheidung für DIESEN Lauf und darf sich nicht stillschweigend wiederholen.
  komplettScopeForce: false,
  komplettRun: { mode: 'full', deltaScope: normalizeDeltaScope(null) }, // mode: full | delta (app-komplett.js)
  komplettDelta: null, // Indikation im selben Modal (GET /jobs/komplett-delta)
  komplettDeltaState: 'idle', // idle | loading | ready | error
  showAvatarMenu: false,
  // Tastenkürzel-Overlay (natives <dialog> via Alpine.data('modal'), an dieses
  // Flag gekoppelt). Toggle via toggleShortcutsOverlay() / `?`-Hotkey.
  shortcutsOpen: false,
});

const statusState = () => ({
  status: '',
  statusSpinner: false,
  _statusTimer: null,
});

// Confirm-Dialog (Ersatz für window.confirm). Native confirm() lässt Chrome
// auf macOS aus dem nativen Vollbild-Space rausspringen — bricht u.a. den
// Focus-Mode-Cancel-Flow. Wir nutzen stattdessen natives <dialog> +
// showModal() (DOM-Modal, kein OS-Modal); Markup in index.html, Helper
// `appConfirm`/`appPrompt` in app-chrome.js. Buttons rufen
// `_resolveConfirmDialog(bool)`.
const confirmDialogState = () => ({
  confirmDialogMessage: '',
  confirmDialogConfirmLabel: '',
  confirmDialogCancelLabel: '',
  confirmDialogDanger: false,
  // Input-Mode (Prompt-Variante via appPrompt): zeigt Textfeld; Resolver
  // liefert getrimmten Input-String (oder null bei Cancel).
  confirmDialogInput: false,
  confirmDialogInputValue: '',
  confirmDialogInputPlaceholder: '',
  // appPrompt({ allowEmpty: true }): leer bestätigt liefert '' statt null.
  confirmDialogAllowEmpty: false,
  _confirmDialogResolve: null,
});

// Seiten-Lektorat (Finding-Liste, Apply-Flow, Token-Estimates). Markierungen und
// Vorschau der angehakten Korrekturen baut page-view.js#updatePageView in
// `renderedPageHtml`; `hasErrors` flaggt, ob der Lauf harte Befunde hat. Im
// Notebook-Edit-Modus markiert editor/lektorat-live.js (Highlights).
const lektoratState = () => ({
  analysisOut: '',
  hasErrors: false,
  lektoratFindings: [],
  selectedFindings: [],
  appliedOriginals: [],
  appliedHistoricCorrections: [],
  // Vergleich mit dem Vorlauf derselben Seite (lib/lektorat-progress.js), nur
  // direkt nach einem Abschnitts-Lektorat gesetzt, sonst null.
  lektoratProgress: null,
  lektoratLiveActiveIdx: -1, // Edit-Modus: hervorgehobener Befund (lektorat-live.js)
  // «Korrekturen rückgängig» nach dem Speichern (editor/lektorat-undo.js), sonst null.
  lektoratUndo: null,
  checkDone: false,
  findingsNarrow: false, commentsNarrow: false, // Textkörper zu schmal für Text + Befunde bzw. Kommentare neben der Leiste (editor/lektorat-tuck.js)
  checkLoading: false,
  checkProgress: 0,
  checkStatus: '',
  saveApplying: null,
  batchLoading: false,
  batchProgress: 0,
  batchStatus: '',
  lastCheckId: null,
  pageHistory: [],
  activeHistoryEntryId: null,
  tokEsts: {},
  _tokenEstGen: 0,
  pageLastChecked: null, // null = (noch) nicht geladen
  // Lektorat-Check-Polls pro Abschnitt: pageId → Interval-Handle (startPoll mit
  // `timerTarget`), damit ein Seitenwechsel den Poll der Ursprungsseite nicht
  // abreisst. Ein abgeschlossener Poll setzt seinen Eintrag auf null.
  _checkPollTimers: {},
  // Buchweite Badge-Count-Maps (ideenCounts, chapterIdeenCounts, rechercheCounts,
  // chapterRechercheCounts, plotBeatCounts, chapterPlotBeatCounts,
  // shareCommentCounts, shareLinkCounts) leben in Alpine.store('badges')
  // (cards/badges-store.js) und werden direkt via $store.badges / this.$store.badges
  // bzw. Alpine.store('badges') gelesen (kein Root-Proxy). Die abgeleiteten
  // currentPage*Count-Skalare der offenen Seite bleiben hier (page-/currentPage-gebunden).
  showTokLegend: false,
  tokLegendPos: { x: 0, y: 0 },
  tokTooltipData: null,
  showPageStatusTip: false,
  pageStatusTipPos: { x: 0, y: 0 },
  pageStatusTipLines: [],
  // IntersectionObserver-basiertes Lazy-Loading der Token-Estimates für den
  // Seitenbaum (Server-Endpoint `/sync/page-stats/:bookId`). Refs hier, damit
  // _resetBookScopedState() / destroy() sauber aufräumen können.
  _statsObserver: null,
  _statsObserverMutation: null,
  _statsObserverState: null,
});

// Seitenbaum-Pflege, die nicht Navigation ist: der Stand-Filter des Seitenbaums und
// der leise Nachzug des Baums nach fremden Struktur-Änderungen.
const treeState = () => ({
  treeEditFilter: false, // Seitenbaum: nur unfertige Abschnitte (tree/edit-status.js)
  // Leiser Nachzug des Seitenbaums (book/tree/catchup.js): Entprell-Timer, Re-Entry-
  // Guard, Strukturstand des Baums (undefined = unbekannt), eigener Struktur-Write
  // seither, zuletzt nachgezogener Stand (Schleifenschutz).
  _treeCatchUpTimer: null,
  _treeCatchUpInflight: false,
  _treeStructureAt: undefined, _treeCursor: null, _treeCursorBook: null, _driftSeen: null, // Drift-Probe (tree/catchup.js)
  _structureOwnWrite: false,
  _structureCatchUpFor: null,
  ...treeSummariesState(), // Inhaltsangaben in der Gliederung (book/tree/summaries.js)
});

// Ideen-Leiste neben Editor bzw. Kapitelbewertung (asideSlot === 'ideen').
const ideenAsideState = () => ({
  // Scope der aktuell offenen Ideen-Karte: 'page' (neben Editor) oder
  // 'chapter' (neben Kapitelreview). ideenChapterId nur in 'chapter'-Modus
  // gesetzt. currentPageIdeenOpenCount/currentChapterIdeenOpenCount halten die
  // Badge-Counts fuer den jeweiligen Toggle-Button.
  ideenScope: 'page',
  ideenChapterId: null,
  currentChapterIdeenOpenCount: 0,
});

// bookReviewHistory wird von tree.js/loadPages geschrieben und von
// user-settings beim Danger-Reset gelesen; deshalb am Root.
const bookReviewState = () => ({
  bookReviewHistory: [],
});

// Hash-Router und Seitenbaum brauchen kapitelReviewChapterId als Single Source
// of Truth (analog zu selectedFigurId/selectedOrtId).
const kapitelReviewState = () => ({
  kapitelReviewChapterId: '',
});

// Katalog-UI-State (Filter/Selektion/Lade-Stempel für figuren/ereignisse/szenen/
// orte/songs/kontinuitaet, deren Daten in Alpine.store('catalog') liegen) lebt in
// Alpine.store('catalogUi') (cards/catalog-ui-store.js) und wird direkt via
// $store.catalogUi / this.$store.catalogUi gelesen (kein Root-Proxy).
// Owner-Schreibpfade: app-navigation (Filter/Selektion bei Deep-Link-Sprüngen),
// app-hash-router (selectedXxxId als Hash-Router-SSoT), app-jobs-core + tree
// (figurenLoading/Progress/Status), app-view/bookscope + app-init
// (FILTER_SCOPES-Persist/Restore/Reset). Hier bleibt nur der reconnect-relevante
// Figuren-Poll-Timer am Root.
const figurenState = () => ({
  _figuresPollTimer: null,
});

// _checkDoneBeforeChat wird von toggleChatCard + resetPage verwendet (Editor-nah).
const chatsState = () => ({
  _checkDoneBeforeChat: false,
});

// Feature-Usage: getrackte Karten nach Recency, gespeist aus /usage/recent
// (features-usage.js#loadRecentFeatures). Ohne Tracking-Daten leer — die
// «Zuletzt»-Sektion der Palette füllt mit DEFAULT_RECENT_KEYS auf.
// recentPageIds: pro Buch die letzten N geöffneten Seiten-IDs (Command-Palette).
const featuresUsageState = () => ({
  recentFeatureKeys: [],
  recentPageIds: [],
  _recentPagesSeq: 0, // loadToken-Zähler von loadRecentPages (Buchwechsel-Guard)
});

// Entity-Linking pro Buch (Figuren-/Orte-Highlights + Szenen-/Ereignisse-Panel
// im Notebook-Editor). Source-of-Truth ist book_settings.entities_enabled —
// hier nur Spiegel, gesetzt von _loadBookFlagsForCurrentBook (beim Buchwechsel)
// und vom Toolbar-Toggle (toggleEntitiesEnabledForCurrentBook).
// entityPanelOpen kontrolliert die Klappschiene neben dem Editor-Body. Initial
// aus localStorage (`sw:entityPanelOpen`); Persistenz via $watch in app.js#init.
// Toolbar-Toggle "Entities aktivieren" oeffnet die Leiste einmalig beim
// Aktivieren (siehe editor-notebook.html).
const entitiesState = () => {
  let entityPanelOpen = false;
  try { entityPanelOpen = localStorage.getItem('sw:entityPanelOpen') === '1'; } catch (_) {}
  return {
    entitiesEnabledForCurrentBook: false,
    entityPanelOpen,
    _entitiesBusy: false,
    // Zitierstil + Buchsprache des aktuellen Buchs — Spiegel von
    // book_settings.citation_style bzw. .language, gesetzt vom selben Fetch wie
    // entitiesEnabledForCurrentBook (_loadBookFlagsForCurrentBook). Der
    // Beleg-Chip im Notebook-Editor formatiert seinen Kurzbeleg damit; ohne
    // Spiegel muesste jedes Einfuegen erst die Buch-Settings nachladen.
    citationStyleForCurrentBook: 'apa7',
    citationLangForCurrentBook: 'de',
  };
};

// Geteilter State in Alpine.store(...) (nav, catalogUi, collab, jobs, progress, …):
// Inventar und Zugriffsregeln in docs/state-modell.md, Ebene 3.
export function initialLektoratState() {
  return {
    ...shellState(),
    ...navigationState(),
    ...pageState(),
    ...notebookState(),
    ...focusState(),
    ...editorPopupState(),
    ...cardsState(),
    ...statusState(),
    ...confirmDialogState(),
    ...lektoratState(),
    ...treeState(),
    ...ideenAsideState(),
    ...bookReviewState(),
    ...kapitelReviewState(),
    ...figurenState(),
    ...chatsState(),
    ...featuresUsageState(),
    ...entitiesState(),
  };
}
