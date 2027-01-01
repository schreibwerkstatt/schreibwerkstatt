# State-Modell (Frontend)

Verbindlicher Aufbau des Alpine-State. Vor jeder UI-Änderung die richtige Ebene wählen — Root vs. Sub-Komponente vs. Store entscheidet über Reaktivität, Lifecycle und Speicherlecks.

## Drei Ebenen

1. **Root `Alpine.data('lektorat')`** ([public/js/app.js](../public/js/app.js)) — `x-data="lektorat"` am `<body>`. SSoT für: Navigation, Session/Shell, i18n-Locale, **alle `showXxxCard`-Flags** (Hash-Router + Exklusivität), Job-Queue, Editor-Edit-Mode, Auto-Save, Selection. Cross-Cutting-Methoden: `t/tRaw`, `bsGet/bsGetAll`, `loadFiguren/loadOrte/loadSzenen`, `selectPage`, `gotoStelle`, `_closeOtherMainCards`.
2. **Sub-Komponenten `Alpine.data('xxxCard')`** in [public/js/cards/](../public/js/cards/) — eine pro UI-Card. Eigener fachlicher State + `init()`/`destroy()`. Karten haben **keine** eigenen `showXxxCard`-Flags (Root ist SSoT); sie hören via `$watch(() => window.__app.showXxxCard)` auf Öffnen/Schliessen.
3. **`Alpine.store(...)`** — geteilte, benannte State-Inseln. Zugriff ausschliesslich **direkt** via `$store.<name>` (Templates) / `this.$store.<name>` (Komponenten + in den Root gespreadete Module) / `Alpine.store('<name>')` (pure Helper) — sichtbare Abhängigkeit statt ambient `window.__app`. **Kein Root-Proxy mehr:** der frühere Getter/Setter-Shim in app.js, der Store-Felder unter den alten Namen (`this.x` / `$app.x`) spiegelte, ist für **alle** Stores abgebaut (`catalog`, `catalogUi`, `nav`, `session`, `shell`, `tts`, `stt`, `config`, `collab`, `jobs`, `badges`, `progress`, `sprint`, `hints`, `pageChat`, `druckreife` — Inventar = `cards/*-store.js`). Neue geteilte State-Insel → neuer Store, nie ein Root-Proxy. **Gegated:** [tests/unit/architecture-tripwire.test.mjs](../tests/unit/architecture-tripwire.test.mjs) zieht die Store-Liste dynamisch aus `cards/*-store.js` und macht CI rot, sobald app.js einen `Alpine.store('<name>')`-Forwarder (Root-Proxy) für irgendeinen Store enthält — Root liest geteilten State ausschliesslich via `this.$store.<name>`.
   - **`catalog`** ([catalog-store.js](../public/js/cards/catalog-store.js)) — Fach-Daten `figuren / orte / songs / szenen / globalZeitstrahl / zeitstrahlChronology`. **Kein Root-Proxy** (wie `tts`/`stt`/`config`): Root-Computeds/-Slices + in den Root gespreadete Fachmodule lesen `this.$store.catalog.*`, Karten/Helper `Alpine.store('catalog').*`, Templates `$store.catalog.*`. Die Lookup-Maps `figurenById`/`orteById`/`szenenById` (Root-Computeds) lesen ebenfalls hier; `loadFiguren` etc. **reassignen** die Arrays (nie pushen), damit der Map-Cache rebuildet.
   - **`catalogUi`** ([catalog-ui-store.js](../public/js/cards/catalog-ui-store.js)) — UI-Begleitstate der Katalog-Daten: Filter (`figuren/ereignisse/szenen/orte/songs/kontinuitaetFilters`, dazu die Ansichten `figurenView`/`szenenView`/`orteView`/`songsView`/`kontinuitaetView`), Selektion (`selectedFigurId/SzeneId/OrtId/SongId/EreignisId` — Hash-Router-SSoT, analog `nav.selectedBookId`), Reiter-Spiegel `figurenTab` (geschrieben nur von der figurenCard aus `figurenGraphModus`, gelesen vom Hash-Router für `#…/figuren/<reiter>`), Lade-Flags (`figurenLoading/Progress/Status`). **Kein Root-Proxy:** in den Root gespreadete Module (app-navigation, app-hash-router, app-jobs-core, app-view/bookscope, app-init, book/szenen·orte·songs·kontinuitaet·tree) via `this.$store.catalogUi.*`, Karten/Helper via `Alpine.store('catalogUi').*`, Templates via `$store.catalogUi.*`. Die `selectedXxxId` werden vom Hash-Router per Getter gewatcht (`() => this.$store.catalogUi.selectedFigurId`); die Filter persistiert `FILTER_SCOPES` (app-view/_shared.js) pro Buch im localStorage, ebenfalls über Getter-Watch (`app-init.js`) — Mechanik siehe „Filter-Persistenz". **Bewusst am Root:** `_figuresPollTimer` (reconnect-relevant, in `figurenState`). Gegated wie `nav`: [tests/unit/architecture-tripwire.test.mjs](../tests/unit/architecture-tripwire.test.mjs) prüft Store-Definition + Abwesenheit in app-state.js.
   - **`nav`** ([nav-store.js](../public/js/cards/nav-store.js)) — Navigations-State `books / selectedBookId / pages / tree` (von ~29 Modulen gelesen) + die Permalink-Spiegel der Werkstatt-/Plot-/Rückblick-Karten (`werkstattDraftId / werkstattDrafts / plotBeatId / rueckblickEntryId / motivId / pendingRueckblickZeitraum`). **Kein Root-Proxy:** Root-Computeds/-Slices + gespreadete Module via `this.$store.nav.*`, Karten/Helper via `Alpine.store('nav').*`, Templates via `$store.nav.*`. Der Buchorganizer mutiert `tree`/`pages` in-place (push/splice/sort) direkt auf dem reaktiven Store-Array; der Hash-Router watcht `selectedBookId / werkstattDraftId / plotBeatId / rueckblickEntryId` per Getter (`() => this.$store.nav.<feld>`), nicht per String-Pfad. **Warum die Permalink-Spiegel im Store statt in der Karte:** die jeweilige Karte hält ihren SSoT (`selectedDraftId/editingBeatId/selectedRueckblickId`) und spiegelt per `$watch` hierher; der Hash-Router (Root-Singleton) muss sie beim Cold-Open eines Permalinks lesen/schreiben, **bevor** die Karte gemountet ist — eine Karten-lokale Heimat wäre dann unsichtbar. `werkstattDrafts` spiegelt zusätzlich die Draft-Liste, damit die Command-Palette sie indizieren kann, ohne dass die Werkstatt je geöffnet wurde.
   - **`session`** ([session-store.js](../public/js/cards/session-store.js)) — Auth/Session `currentUser / sessionExpired / serverOffline / isOffline / devMode` plus Offline-Zustand `pendingSyncCount / offlineCapable / offlinePinned / offlineBooks / offlineProgress / storagePersisted` (von ~33 Modulen + Root-Chrome gelesen). **Kein Root-Proxy:** Root-Slices/-Methoden + gespreadete Module via `this.$store.session.*`, Karten/Helper via `Alpine.store('session').*`, Templates via `$store.session.*`. Methoden (`logout`, Session-Banner, Online/Offline-Handler) bleiben am Root.
   - **`shell`** ([shell-store.js](../public/js/cards/shell-store.js)) — App-Meta/Shell `appReady / updateAvailable / viewSwitching / bossScreenActive / narrowLayout / sidebarDrawerOpen / themePref / uiLocale / defaultRegion / defaultBuchtyp / defaultBookLanguage / appTimezone / appName / appVersion / helpTabRequest / isMac / promptConfig / styleMarks` (`styleMarks` = normalisierte Stilmarkierungs-Einstellung aus `/config`, geschrieben von Einstellungen und Toolbar-Menü über `saveStyleMarkPrefs`; sehr breit gelesen, allen voran `uiLocale` für `t()` + Date-Locale). **Kein Root-Proxy:** `this.$store.shell.*` / `$store.shell.*` / `Alpine.store('shell').*`. Methoden (`setTheme`, `changeLocale`, `t`/`tRaw`) bleiben am Root; `t()` trackt Reaktivität via `void this?.$store?.shell?.uiLocale`. **Bewusst NICHT migriert:** `focusGranularity`/`typewriterAnchor` bleiben am Root, weil der Editor-Kern sie über den editor-host-Vertrag ([shared/editor-host.js](../public/js/editor/shared/editor-host.js)) direkt von `window.__app` bzw. dem injizierten Standalone-Host (Mac-Client) liest — dort gäbe es keinen Store.
   - **`collab`** ([collab-store.js](../public/js/cards/collab-store.js)) — Collaboration/Presence/Soft-Lock. **Kein Root-Proxy:** direkt via `$store.collab` / `this.$store.collab` (Owner: app/app-collab.js + app/app-collab-lock.js).
   - **`jobs`** ([jobs-store.js](../public/js/cards/jobs-store.js)) — Job-Infrastruktur: Queue-Footer (`jobQueueItems`/`jobQueueExpanded`/`jobQueueOpen`/`_jobQueueTimer`), Job-Done-Toast (`jobToast`/`_jobToastTimer`/`_toastedJobIds`), Komplettanalyse-Status (`alleAktualisieren*`). **Kein Root-Proxy:** gespreadete Methoden (app/app-jobs-core.js, app/app-komplett.js) via `this.$store.jobs.*`, Templates via `$store.jobs.*`, pure Helper via `Alpine.store('jobs')`. Methoden (`alleAktualisieren`, `cancelJob`, `_maybeShowJobToast`, …) bleiben am Root.
   - **`tts`** ([tts-store.js](../public/js/cards/tts-store.js)) — TTS/Proof-Listening `enabled / pause / playing / paused / loading / index / total / rate / continueReading`. **Kein Root-Proxy** (Referenzfall fürs „direkt, eine-Wahrheit"-Endbild): Konsumenten greifen direkt zu — tts-proof.js (in den Root gespreadet) via `this.$store.tts.*`, app-init.js setzt `this.$store.tts.enabled/pause`, das Template bindet `$store.tts.*`.
   - **`stt`** ([stt-store.js](../public/js/cards/stt-store.js)) — STT-Diktat `enabled / vad / recording / pending / transcribing / busy / caretUserSet`. **Kein Root-Proxy** (wie `tts`): direkt via `this.$store.stt.*` (stt-dictation.js/stt-time.js/figur-lookup.js), `app.$store.stt.*` (Edit-Lifecycle), `$store.stt.*` (Template). stt-time.js watcht `() => this.$store.stt.recording` (Getter-Watch statt String-Pfad).
   - **`config`** ([config-store.js](../public/js/cards/config-store.js)) — read-only /config-Settings `mapTiles / languagetoolEnabled / languagetoolDebounceMs / researchChatEnabled / apiProvider / claudeModel / claudeMaxTokens / ollamaModel / openaiCompatModel`, einmalig in app-init.js via `this.$store.config.*` gesetzt. **Kein Root-Proxy** (wie `tts`/`stt`): Templates binden `$store.config.*` (avatar-menu.html Provider-Label), Karten lesen `this.$store.config.*` (orte-map.js, user-settings) bzw. `ctx.$store.config.*` (research-chat.js), der Spellcheck-Dispatcher watcht `() => app.$store.config.languagetoolEnabled`.
   - **`badges`** ([badges-store.js](../public/js/cards/badges-store.js)) — buchweite Badge-Count-Maps `ideenCounts / chapterIdeenCounts / rechercheCounts / chapterRechercheCounts / plotBeatCounts / chapterPlotBeatCounts / shareCommentCounts / shareLinkCounts` (Sidebar-Indikatoren + Kapitel-/Editor-Badges). **Kein Root-Proxy:** Root-gespreadete Module (tree.js, app-view/badges.js, app-view/bookscope.js) schreiben via `this.$store.badges.*`, Helper-Module (ideen.js, recherche.js) via `Alpine.store('badges').*`, Templates lesen `$store.badges.*`. Schreibpfad immer Map-Reassignment (nie In-Place-Index-Assign), damit Alpine feuert. Die abgeleiteten `currentPage*Count`-Skalare bleiben am Root (currentPage-gebunden, nicht buchweit).
   - **`progress`** ([progress-store.js](../public/js/cards/progress-store.js)) — Tages-Schreibziel-State des Header-Donuts `dailyProgressBookId / dailyProgressStats / dailyProgressIsFinished / dailyProgressDailyGoalChars / _dailyProgressLoadingBookId`. Im Store statt in einer Karte, weil der Donut direkt im Root-Header-`<template>` rendert (es gibt keine Karte, die ihn hosten könnte). **Kein Root-Proxy:** Loader/Reset/`headerTodayRing()` (app-view/bookscope.js) via `this.$store.progress.*`, book-settings/settings.js spiegelt is_finished/daily_goal via `Alpine.store('progress').*`, das Header-Template liest `$store.progress.*`.
   - **`sprint`** ([sprint-store.js](../public/js/cards/sprint-store.js)) — Schreibsprint im App-Kopf: `running` (laufender Sprint `{ bookId, user, startedAt, plannedSeconds, goalChars, charsStart, ownChars }`, gespiegelt in `localStorage` `sw_sprint`, damit ein Reload ihn nicht verliert; ein globaler `storage`-Listener gleicht ihn zwischen Tabs ab; `ownChars` schreibt `noteOwnSprintChars` aus `_syncPageStatsAfterSave` gut), `popoverOpen`, Einrichtung `mode / minutes / goalChars`, Bilanz `result`, ungespeicherter Body `pending`, `saving / error`. Im Store, weil der Knopf im Root-Header sitzt und der Sprint über Buchwechsel und Kartenwechsel weiterläuft; Bedienung über `Alpine.data('headerSprint')` ([header-sprint.js](../public/js/cards/header-sprint.js)), Rechnung in [sprint.js](../public/js/sprint.js). **Kein Root-Proxy.**
   - **`hints`** ([hints-store.js](../public/js/cards/hints-store.js)) — weggeklickte Feature-Tipps (`dismissed`: Key → true, `loaded`) und schon Genutztes (`usedCards`, `usedChats`), dazu `isOpen(key)`/`dismiss(key)`/`cardUsed(key)`/`chatUsed(kind, bookId?)`. Befüllt aus derselben `/me/onboarding`-Antwort wie der Welcome-Banner (`_loadOnboardingWelcome`), geschrieben per `PATCH /me/onboarding { dismissHint }` — serverseitig pro User, nicht im `localStorage`. Leser: die `.feature-tip`-Templates (Ideen-Board, Buchorganizer, Übersicht) und `overviewNextSteps`. **Kein Root-Proxy.**
   - **`pageChat`** ([page-chat-store.js](../public/js/cards/page-chat-store.js)) — `proposals`: offene Abschnitts-Chat-Vorschläge der letzten Antwort als Inline-Marken der Leseansicht. Schreiber ausschliesslich `chatCard` ([chat/page-chat-marks.js](../public/js/chat/page-chat-marks.js)#`_publishChatMarks`, reassign statt push), Leser `updatePageView` ([book/page-view.js](../public/js/book/page-view.js), Root-gespreadet, via `this.$store.pageChat`). Im Store, weil die Nachrichten in der Sub-Karte leben und der Root sie sonst nicht sieht. **Kein Root-Proxy.**
   - **`druckreife`** ([druckreife-store.js](../public/js/cards/druckreife-store.js)) — Ergebnis des Druckreife-Checks `bookId / target / data / loadedAt / loading / error`, geladen über `loadDruckreife(bookId, { maxAgeMs, target })` (Prüfziel `export`/`submission`; laufender Request je Buch und Ziel wird geteilt, Antwort eines alten Buchs oder Ziels verworfen). Im Store statt in der Karte, weil der Hinweisstreifen in PDF-/EPUB-/Word-Export und Einreichungen dieselben Zahlen zeigt, ohne dass die Druckreife-Karte gemountet ist. Doku: [druckreife.md](druckreife.md).

## Root-State-Slices ([public/js/app/app-state.js](../public/js/app/app-state.js))

`initialLektoratState()` spreadet **18 Slice-Funktionen** in ein flaches Root-Objekt. Neues Feld → in den passenden Slice:

Slice-Anzahl, Slice-Namen-Set **und Feld-Inventar** sind gegen [app-state.js](../public/js/app/app-state.js) gegated ([tests/unit/state-modell-drift.test.mjs](../tests/unit/state-modell-drift.test.mjs)): neuer Slice ohne Zeile, gelöschter Slice mit lebender Zeile, ein als migriert durchgestrichener Slice, der weiter gespreadet wird, oder ein Feld, dessen **voller Name** nicht in der Zeile seines Slices steht → CI rot. Kurzformen wie `checkDone/Loading` zählen nicht; Gruppierung und Begründung bleiben Prosa. Einzige Ausnahme: die `showXxxCard`-Flags in `cardsState` (Inventar = `EXCLUSIVE_CARDS`).

Kein Key darf aus zwei Quellen ins Root-Objekt kommen (Slice-Feld, gespreadetes Methoden-Modul, eigener Eintrag in app.js, `rootGetterDescriptors`) — der spätere überschriebe still den früheren. Gegated statisch über den AST: [tests/unit/root-spread-collision.test.mjs](../tests/unit/root-spread-collision.test.mjs). (Das Pendant auf der Code-Seite ist [architecture-tripwire.test.mjs](../tests/unit/architecture-tripwire.test.mjs): Event-Bus-Registry + Abwesenheit von Store-Root-Proxys.)

| Slice | Inhalt |
|-------|--------|
| `shellState` | **Residual-Root-State** (Auth/Session → `$store.session`, App-Meta → `$store.shell`): nur noch der **editor-host-Vertrag** `focusGranularity`, `typewriterAnchor`, `contentLocale` (von `window.__app`/Standalone-Host gelesen **und gesetzt**) + `_abortCtrl`, `_usersByEmail`/`_usersByEmailLoading` (interne Lazy-Caches). `contentLocale` ist die Locale des bearbeiteten **Textes** und speist die Satz-Segmentierung im Focus-Sentence-Modus (`Intl.Segmenter` kennt pro Sprache eigene Abkürzungsregeln); sie spiegelt `$store.shell.uiLocale`, weil der Editor-Kern laut Invariante 0 keine Alpine-Stores lesen darf und der Mac-Client das Feld selbst füllt |
| `navigationState` | Lade-Mechanik rund um `$store.nav` (books/selectedBookId/pages/tree selbst liegen dort): `booksLoaded`, `bookFilterCategoryPool`, bookRoles/currentBookRole/bookSharedFlags (ACL), Hash-Router-Internals (`_applyingHash`, `_navOvertaken`, `_hashInitialized`, `_ownHash`, `_hashUpdatePending`), Navigations-Nummern (`_navSeq`, `_asideSeq`, `_navPageId`, `_enteredBookId`; [nav-intent.js](../public/js/app/nav-intent.js)), Order-Maps (`_chapterOrderMap`, `_chapterIdOrderMap`, `_pageOrderMap`, `_pageIdOrderMap`), Baum-Ladezustand (`treeLoading`, `treeSwitching`, `_treeBookId`, `_wakeTreeRetries`), Roving-Tabstopp des Seitenbaums (`_treeTabStop`), Baum-Memos (`_treeRev`, `_chapterReviewEligibleMemo`, `_tokTotalsCache`), pageSearch/`pageSearchActiveIndex`/`_pageSearchActiveId`, `newChapterTitle`/`newChapterCreating`/`newChapterError`, Tagebuch-Sidebar (`sidebarMode`, `_sidebarModeBuchtyp`, `diaryCalendarYearMonth`, `diaryTodayIso` («heute», Minuten-Uhr), `_diaryCalendarJumpModel`, `diaryAnniversaryOpen`, `diaryRangeFrom`/`diaryRangeTo`), Kontextmenü des Seitenbaums (`...actionMenuState()`) |
| `pageState` | Mode-agnostischer Seiten-Inhalt: currentPage, `pageLastEditor` (Schnappschuss, angezeigt über den Getter `pageLastEditorHint`), currentPageEmpty, Ladezustand (`pageLoadError`, `pageContentLoading`, `_retryingPageLoad`), Badge-Skalare der offenen Seite (`currentPageIdeenOpenCount`, `currentPageIdeenHintCount`, `currentPageRechercheCount`, `currentPagePlotBeatCount`, `currentPageShareLinkCount`, `currentPageChatSessionCount`), Kommentar-Leiste (`pageCommentRailOpen`, `pageCommentCount`, `pageCommentTotal`), renderedPageHtml, originalHtml, chapterFigures/chapterFiguresFallback, `newPageTitle`/`newPageCreating`/`newPageError`. Notebook, Focus und View lesen alle hier |
| `notebookState` | Notebook-Editor-Lifecycle: editMode, editDirty, editSaving, saveOffline, `saveFailKind` (Fehlerklasse des letzten Saves), editConflict, conflictResolution, pendingDraft, lastAutosaveAt/lastDraftSavedAt, draftPersistFailed, Timer-Bags der geteilten Primitive aus `editor/shared/{autosave,timers}.js` (`_autosaveTimers`, `_draftTimers`, `_saveRetryTimers` + `_saveRetryAttempt` für den Retry-Backoff), `_pullPending` (vorgemerkter Remote-Pull, nachgeholt nach Save/Auflösung/IME-Komposition), Online-Retry-Handles (`_onlineHandler` für window `online`/`focus`, `_onlineVisHandler` für document `visibilitychange`), `quotesNormalizedFlash`/`_quotesFlashTimer`, Editor-Ansicht `pageEditorFullscreen`, `pageEditorZoom`, `pageEditorFitWidth`, `pageEditorShowMarks`, `pageEditorShowHead`, `imageUploads` (Zähler laufender Bild-Uploads, Spinner am Bild-Knopf) |
| `focusState` | Focus-Editor: focusActive (SSoT „Fokusmodus an"), Live-Counter im Fokus-Header (`focusCountWords`, `focusCountChars`, `focusCountWordsDelta`, `focusCountCharsDelta`). Dirty-/Saving-Zustand kommt aus `notebookState` — der Focus-Editor läuft auf der Notebook-Save-Pipeline |
| `editorPopupState` | Spiegel-Flags `_figurLookupOpen`, `_synonymPickerOpen` (für Escape-Routing in `editor-focus-onKey`) + `_figurLookupIndex` (Lookup-Cache); `_synonymMenuOpen` bleibt immer `false` (es gibt kein Synonym-Zwischenmenü), der stabilisierte Focus-Editor liest das Feld noch |
| `cardsState` | **Alle `showXxxCard`-Flags** inkl. Admin-Karten — exklusiv via `_closeOtherMainCards(keep)` (siehe Exklusivität über `await`-Grenzen). Dazu **`asideSlot`** (`'chat' \| 'ideen' \| 'reference' \| 'ablage' \| 'kontinuitaet' \| null`): die Leiste neben Editor/Kapitelbewertung; `showChatCard`/`showIdeenCard`/`showReferenceCard`/`showAblageCard`/`showKontinuitaetAsideCard` sind davon abgeleitete Getter/Setter ([app-root-getters.js](../public/js/app/app-root-getters.js)), also kein eigenes Feld — der Mutex ist Eigenschaft des Zustands. `showGlobalZeitstrahl` (Ansicht in der Ereignisse-Karte). **`ablagePanelOpen`**: die schwebende Ablage ([ablage-panel.js](../public/js/ablage/ablage-panel.js)), überlebt Kartenwechsel; sichtbar nur, solange kein Editor seine eigene Ablage zeigt. Ausserdem karten-nahe UI-Flags, die Hash-Router oder Root setzen: `buchlandkarteTab`, `adminUsageTab`, `showKomplettStatus`/`komplettStatusByHover`, Komplett-Umfangs-Modal (`komplettScopeOpen`/`komplettScopeLoading`, `komplettScope`, `komplettScopeForce`, `komplettDelta`/`komplettDeltaState`, `komplettRun`), `onboardingWelcome`/`demoBookBusy`, `showAvatarMenu`, `shortcutsOpen` |
| `statusState` | status, statusSpinner, `_statusTimer` |
| `confirmDialogState` | Native-`<dialog>`-Modal-Ersatz für `window.confirm`/prompt (verhindert macOS-Vollbild-Bug): `confirmDialogMessage`, `confirmDialogConfirmLabel`, `confirmDialogCancelLabel`, `confirmDialogDanger`, Input-Mode (`confirmDialogInput`, `confirmDialogInputValue`, `confirmDialogInputPlaceholder`, `confirmDialogAllowEmpty`) + Resolver `_confirmDialogResolve` |
| `lektoratState` | Abschnitts-Lektorat: analysisOut, hasErrors, lektoratFindings, selectedFindings, appliedOriginals, appliedHistoricCorrections, lektoratProgress, lektoratLiveActiveIdx, lektoratUndo, Prüflauf (`checkDone`, `checkLoading`, `checkProgress`, `checkStatus`, `_checkPollTimers` — pageId → Poll-Handle, damit ein Seitenwechsel den Poll der Ursprungsseite nicht abreisst), saveApplying, Sammel-Lauf (`batchLoading`, `batchProgress`, `batchStatus`), lastCheckId, pageHistory, activeHistoryEntryId, Token-Estimates (`tokEsts`, `_tokenEstGen`), pageLastChecked, Tooltips (showTokLegend/tokLegendPos/tokTooltipData, showPageStatusTip/pageStatusTipPos/pageStatusTipLines), Lazy-Load-Observer der Token-Estimates (`_statsObserver`, `_statsObserverMutation`, `_statsObserverState`) |
| `treeState` | Seitenbaum-Pflege jenseits der Navigation: Stand-Filter `treeEditFilter` ([tree/edit-status.js](../public/js/book/tree/edit-status.js)) und der leise Nachzug nach fremden Struktur-Änderungen ([tree/catchup.js](../public/js/book/tree/catchup.js): `_treeCatchUpTimer`, `_treeCatchUpInflight`, `_treeStructureAt`, `_treeCursor`, `_treeCursorBook`, `_driftSeen`, `_structureOwnWrite`, `_structureCatchUpFor`) und die Inhaltsangaben je Abschnitt (`...treeSummariesState()` aus [tree/summaries.js](../public/js/book/tree/summaries.js): `pageSummaries`, `_pageSummariesBook`, `_pageSummariesAt`, `_pageSummariesLoading`, `treeShowSummaries`) |
| `ideenAsideState` | Ideen-Leiste (`asideSlot === 'ideen'`): `ideenScope` (`'page'` neben dem Editor, `'chapter'` neben der Kapitelbewertung), `ideenChapterId` (nur im Kapitel-Scope), `currentChapterIdeenOpenCount` (Badge des Kapitel-Toggles) |
| `bookReviewState` | bookReviewHistory (von tree.js geschrieben, von user-settings beim Reset gelesen → Root) |
| `kapitelReviewState` | kapitelReviewChapterId (Hash-Router-SSoT) |
| ~~`tagebuchRueckblickNavState` / `figurWerkstattState` / `plotNavState`~~ | **migriert → `$store.nav`** (Permalink-Spiegel `pendingRueckblickZeitraum/rueckblickEntryId/werkstattDraftId/werkstattDrafts/plotBeatId`, Hash-Router-SSoT); kein Root-Slice mehr |
| `figurenState` | nur noch `_figuresPollTimer` (Reconnect-relevant → Root). Filter/Selektion/Lade-Flags (`figurenLoading/Progress/Status`, `selectedFigurId`, `figurenFilters`) → `$store.catalogUi` |
| ~~`ereignisseState` / `szenenState` / `orteState` / `songsState` / `kontinuitaetState`~~ | **migriert → `$store.catalogUi`** (Filter + `selectedXxxId` + `UpdatedAt`); kein Root-Slice mehr |
| `chatsState` | `_checkDoneBeforeChat` |
| `featuresUsageState` | recentFeatureKeys (Top-3 Quick-Pills), recentPageIds (Palette), _recentPagesSeq (Buchwechsel-Guard von loadRecentPages) |
| ~~`bookCreateState`~~ | **migriert → Karte `bookCreateCard`** ([book-create-card.js](../public/js/cards/book-create-card.js) auf dem `<dialog>`); Root-Trigger `openCreateBook()` dispatcht `book-create:open` |
| ~~`collabState`~~ | **migriert → `$store.collab`** ([collab-store.js](../public/js/cards/collab-store.js), siehe Ebene 3): `_collabSince`, `_collabPollTimer`, recentRemoteEdits (`Map<page_id, { isSelf, device }>` — `isSelf` trennt eigenes Zweit-Gerät von fremdem User, Tooltip via `remoteEditTip()`), collabToast/`_collabToastTimer`, livePresenceByPage, Heartbeat-Timer (`_presencePingTimer`/`_presencePingPageId`), Geräte-Ping (`_bookDevicePingTimer`/`_bookDevicePingBookId`/`_selfPageDeviceCount` — page-scoped Multi-Device-Erkennung), Lock-State (`_currentEditLock`, `_lockHeartbeatTimer`, foreignEditLock), Event-Stream-Glue (`_streamOff`, `_lastSent` — Tick-Stempel, gegen die [app-collab-stream.js](../public/js/app/app-collab-stream.js) bei offenem Buch-Stream die Timer-Ticks ausdünnt). Kein Root-Slice mehr; Owner bleibt [app-collab.js](../public/js/app/app-collab.js) und schreibt via `this.$store.collab.*` |
| ~~`dailyProgressState`~~ | **migriert → `$store.progress`** ([progress-store.js](../public/js/cards/progress-store.js); Header-Donut neben Avatar). Loader/Reset/`headerTodayRing()` bleiben Root-Methoden (app-view/bookscope.js) |
| `entitiesState` | entitiesEnabledForCurrentBook, entityPanelOpen (localStorage-persistiert `sw:entityPanelOpen`), `_entitiesBusy` (Inline-Entitäten-Panel im Editor) + die Buch-Spiegel `citationStyleForCurrentBook`/`citationLangForCurrentBook` (aus `book_settings.citation_style`/`.language`, gesetzt vom selben Fetch `_loadBookFlagsForCurrentBook`) — der Beleg-Chip im Notebook-Editor formatiert seinen Kurzbeleg damit, ohne pro Einfügen die Buch-Settings nachzuladen. **Einziger Slice mit Factory-Body** (`() => { … return {…} }` statt `() => ({…})`), weil `entityPanelOpen` initial aus dem localStorage gelesen wird |

**Regel:** Slices sind Funktionen (nicht Konstanten), damit jede Komponenten-Instanz frische Arrays/Objekte erhält. Sonst geteilte Referenzen.

## Computed-Maps am Root (Performance)

`figurenById / orteById / szenenById` (Getter am Root in [public/js/app.js](../public/js/app.js)) sind getter-basierte O(1)-Lookups, die nur bei Referenzwechsel der Quell-Arrays neu gebaut werden. **`loadFiguren` etc. müssen die Arrays reassignen, nie pushen** — sonst rebuildet der Cache nicht. Render-Loops in figuren.html/orte.html/szenen.html nutzen diese Maps statt `.find()`.

Weitere Root-Computeds: `orteFiltered`, `filteredTree`, `selectedBookName`, `statusHtml`, `ideenMovePickerOptions()`. Die Szenen-Ableitungen (Filter, Buchreihenfolge, Verteilungen) sind memoisierte Getter der `szenenCard` über reine Funktionen in [book/szenen-stats.js](../public/js/book/szenen-stats.js); sie lesen die Sortier-Indexe des Roots (`_chapterIdOrderMap`/`_pageIdOrderMap` aus `tree/build.js`).

## Lifecycle

Root-`init()`/`destroy()` leben als Methoden-Modul in [public/js/app/app-init.js](../public/js/app/app-init.js) und werden in die Root gespreadet (nicht inline in app.js).
- **Root `init()`** ([app-init.js](../public/js/app/app-init.js)): setzt `window.__app = this` (für `$app`-Magic), erzeugt `_abortCtrl = new AbortController()`, registriert globale Listener mit `{ signal }`.
- **Root `destroy()`** ([app-init.js](../public/js/app/app-init.js)): `_abortCtrl.abort()` → alle Listener weg in einem Schlag. Plus `clearInterval($store.jobs._jobQueueTimer)`, `clearTimeout(_statusTimer)`, `clearTimeout(_treeCatchUpTimer)`, alle `_checkPollTimers`, `_teardownStatsObserver()`. **Pflicht für jede neue globale Subscription:** `{ signal: this._abortCtrl.signal }` an `addEventListener` — sonst Leak bei HMR/Re-Init.
- **Sub-`init()`/`destroy()`**: Karten managen ihre Window-Listener selbst — der Soll-Pattern dafür ist [`setupCardLifecycle`](../public/js/cards/card-lifecycle.js) (siehe nächste Section). vis-network/Chart-Instanzen explizit `.destroy()` callen + Refs nullen (sonst halten DataSets das alte Buch im Speicher).

## Soll-Pattern für Buch-scoped Karten: `setupCardLifecycle`

Karten, die auf `book:changed` / `view:reset` / `card:refresh` reagieren und beim Öffnen Daten laden, nutzen [`setupCardLifecycle`](../public/js/cards/card-lifecycle.js). Der Helper kapselt die drei Window-Listener + Timer-Cleanup hinter einem `init()`-Aufruf und einem `destroy()`-Aufruf.

**Default-Soll:**

```js
import { setupCardLifecycle } from './card-lifecycle.js';

window.Alpine.data('orteCard', () => ({
  orteProgress: 0,
  orteStatus: '',
  _ortePollTimer: null,
  _lifecycle: null,

  init() {
    this._lifecycle = setupCardLifecycle(this, {
      name: 'orte',                                // matcht event.detail.name auf card:refresh
      showFlag: 'showOrteCard',                    // Root-Flag, das per $watch beobachtet wird
      timerKeys: ['_ortePollTimer'],               // Poll-Timer auf ctx, automatisch geclearet
      resetState: { orteProgress: 0, orteStatus: '' },
      load: (root) => root.loadOrte(Alpine.store('nav').selectedBookId),  // selectedBookId lebt im Store, nicht am Root
    });
  },
  destroy() { this._lifecycle?.destroy(); },
}));
```

Der Helper macht:
- `$watch(showFlag)` → bei `true` + `selectedBookId` → `cfg.onShow ?? cfg.load`; bei `false` → `cfg.onHide`. Der Show-Hook meldet sein Promise an `settleShowLoads` (Cross-Fade wartet auf den Inhalt) und setzt `cardLoading`. Darum reagiert eine Karte auf Ein-/Ausblenden **nur** über `showFlag` + `onShow`/`load`/`onHide`, nie über einen eigenen `$watch(() => window.__app.showXxxCard)` daneben — der sähe weder Cross-Fade noch Skelett. Ein eigener Watcher bleibt nur, wenn er an mehr als dem Flag hängt (Bucheditor: Schreibzeit = sichtbar **und** Abschnitt aktiv).
- `book:changed` → Timer clear + `resetState` + (sichtbar + Buch vorhanden) → `cfg.load`, ohne `load` bei Buchkarten (`showNeedsBookId` nicht `false`) `cfg.onShow` — sonst bliebe eine offene Karte nach Job-Sprung/Zurück leer.
- `view:reset` → Timer clear + `resetState` (KEIN Reload).
- `card:refresh` → wenn `event.detail.name === cfg.name` und Buch vorhanden → `cfg.onCardRefresh` bzw. `cfg.load`. Trägt das Event `source: 'wake'` (Tab-Rückkehr nach >30 s, [bookscope.js](../public/js/app/app-view/bookscope.js)#`_refreshAfterWake`), gilt stattdessen `cfg.wake` — und `cardLoading` bleibt aus.
- `destroy()` → `clearTimers` + `AbortController.abort()` (alle internen Listener weg).
- `ctx.cardLoading` → `true`, solange einer dieser Lade-Hooks (Einblenden, Buchwechsel inkl. `onBookChanged`, `card:refresh`) läuft; parallele Hooks zählen mit. Vom Helper gesetzt, **nicht** im Karten-State deklarieren und nicht selbst schreiben. Lesen fürs Lade-Skelett (`x-skeleton`, [skeleton.js](../public/js/skeleton.js)) und als `!cardLoading` im Leerzustand — sonst zeigt die Karte „noch nichts da", während der erste Fetch läuft.
- `ctx.cardLoadFailed` / `ctx.retryCardLoad()` → der letzte Lade-Hook hat `false` geliefert (Lader melden so einen Fehlschlag, statt zu werfen). Ebenfalls vom Helper gesetzt. Der Leerzustand wartet auf `!cardLoadFailed`, daneben steht `<!-- @include card-load-failed -->` ([DESIGN.md](../DESIGN.md#leerzustand)). Gate: [card-load-failed-single-place.test.mjs](../tests/unit/card-load-failed-single-place.test.mjs).

**Optional cfg-Felder:**
| Feld | Zweck |
|------|-------|
| `onShow(root)` | Override für `$watch(showFlag)`-Body (z.B. zusätzliche Side-Effects wie Textarea-Fokus, oder Mehrfach-Load). |
| `onHide(root)` | Läuft, wenn `showFlag` auf `false` geht. Die Komponente lebt weiter und hält ihren State — Ort zum Aufräumen (Medien stoppen, Klartext löschen). Offene Eingaben klärt schon der Weg dorthin ([DESIGN.md](../DESIGN.md#ungespeicherte-eingaben)). |
| `beforeBookChanged(e, ctx, root)` | Wird bei `book:changed` **vor** dem Default-`reset+load` abgewartet; die Karte hält noch den State des alten Buchs (Bucheinstellungen: Rückfrage + Speichern auf das alte Buch). |
| `onBookChanged(e, ctx, root)` | Override; skipt das Default-`reset+load` (die `timerKeys` räumt der Helper trotzdem vorher ab). Nutzen für Karten mit Coalesce-Logik (Microtask, debounce). |
| `onViewReset(e, ctx, root)` | Override fürs `view:reset`-Verhalten (die `timerKeys` räumt der Helper trotzdem vorher ab). Nutzen, wenn `view:reset` mehr räumt als `book:changed` (z.B. user-scoped Profile-Liste in PDF-Export). |
| `resetStateView` | Eigenes Reset-Objekt nur fürs `view:reset` (wenn book vs. view unterschiedlich resetten). |
| `wake` | Verhalten bei der Tab-Rückkehr (`card:refresh` mit `source: 'wake'`). Default: derselbe Hook wie beim Re-Klick, ohne `cardLoading`. `'skip'`: gar nicht laden (Karte hält Arbeitsstand, den ein Neuaufbau verwirft: Bucheditor, Figur-Werkstatt, Fassungen). Funktion `(e, ctx, root)`: eigener stiller Abgleich, Konvention `loadXxx({ silent: true })`. **Regel:** die Tab-Rückkehr ist kein User-Wunsch — nichts dimmen, kein Skelett/Spinner, keine Auswahl, kein Auf-/Zuklappzustand, kein Undo-Verlauf zurücksetzen, Fehler lassen den alten Stand stehen, unveränderte Antworten werden nicht zugewiesen ([utils/same-data.js](../public/js/utils/same-data.js)#`sameData`). Der Re-Klick bleibt sichtbar. Karten mit eigenem `card:refresh`-Listener prüfen `isWakeRefresh(e)` aus dem Helper. Der Seitenbaum hält sich ebenso daran (`_buildTreeFromResponse` lässt Baum und Indexe stehen), und ein `wake`-Hook setzt `_memos` nicht zurück. |
| `refreshNeedsBookId: false` | Default: `card:refresh` ignoriert wenn kein Buch aktiv. False für Karten mit eigener Buch-Prüfung. |
| `showNeedsBookId: false` | Analog für `$watch(showFlag)`: `onShow`/`load` laufen auch ohne gewähltes Buch. Pflicht für buchunabhängige Karten (Admin-Karten, Meine Bücher, Meine Statistik, Export-Karten mit user-scoped Profilen) — dort lädt `book:changed` ohne eigenes `onBookChanged` auch nichts nach. |
| `extraListeners: [{ type, handler }]` | Zusätzliche Window-Events (z.B. `EVT.BOOK_CHAT_RESET`, `EVT.JOB_RECONNECT` — immer als `EVT.*`-Konstante, siehe Event-Bus). Werden über denselben AbortController automatisch wieder abgemeldet. |
| `jobRuns: [{ type, timer, idle, scope?, attach? }]` | KI-Läufe der Karte ([card-job-runs.js](../public/js/cards/card-job-runs.js)): Poller und Laufanzeige enden zusammen beim Buchwechsel; die Startseite lässt einen laufenden Lauf weiterlaufen und räumt nur Restmeldungen; beim Einblenden hängt sich die Karte an einen noch laufenden Job aus der Warteschlange. `scope: 'user'` überlebt den Buchwechsel (Autorenprofil). |
| `filterScopes: [{ scope, key?, defaults }]` | Filterleisten der Karte, pro Buch im localStorage — siehe „Filter-Persistenz" unten. |

**Rückgabewert:** `{ signal, destroy }`. `signal` ist der `AbortController.signal` der internen Listener — Karten können eigene `addEventListener(..., { signal })` damit registrieren und sparen sich das `removeEventListener`.

**Wann nicht nutzen:** Karten ohne `book:changed`/`view:reset`/`card:refresh`-Trio (Editor-Slices wie [editor-find-card](../public/js/cards/editor-find-card.js), [editor-figur-lookup-card](../public/js/cards/editor-figur-lookup-card.js)) verwenden direkt `AbortController` ohne Helper. Karten mit komplett-anderer Reset-Semantik (Coalesce + microtask wie [book-overview-card](../public/js/cards/book-overview-card.js)) bleiben manuell — der Helper ist Convenience, nicht Pflicht.

## Filter-Persistenz (pro Buch, localStorage)

**Jede Filterleiste der App überlebt Reload und Buchwechsel — und zwar pro Buch getrennt.** Mechanik, Spec-Form und die drei Vorgänge (restore / reset / persist) liegen einmal in [public/js/filter-persist.js](../public/js/filter-persist.js), der Speicher darunter in [local-prefs.js](../public/js/local-prefs.js) (`sw:filters:<email>:<bookId>:<scope>`).

Ein Scope beschreibt eine Filterleiste:

```js
{ scope: 'plotFilters', key: 'plotFilters', defaults: { kapitel: '', status: '', text: '' } }  // Filter-OBJEKT auf dem Host
{ scope: 'recherche',                       defaults: { filterKind: '', sortBy: 'updated' } }  // Felder FLACH auf dem Host
```

- `scope` ist eine **Persistenz-Konstante** (localStorage-Schlüsselteil) — ergänzen ja, umbenennen nein, sonst verlieren gespeicherte Filter ihren Anker.
- `defaults` ist zugleich die **SSoT der Feldliste**: nur genannte Keys werden gespeichert, restauriert und zurückgesetzt. Ein Feld, das hier fehlt, ist stillschweigend nicht persistent (genau so fiel `ereignisseFilters.subtyp` durch).
- `reset` (`view:reset`) setzt Defaults; der Watcher schreibt sie zurück — ein Reset räumt also auch den gespeicherten Stand.

**Zwei Hosts, eine Mechanik:**

| Host | Scopes | Verdrahtung |
|------|--------|-------------|
| `Alpine.store('catalogUi')` — Figuren, Ereignisse, Szenen, Orte, Songs, Kontinuität | `FILTER_SCOPES` in [app-view/_shared.js](../public/js/app/app-view/_shared.js) | restore in `_restoreBookPrefs`, reset in `resetView` (beide [bookscope.js](../public/js/app/app-view/bookscope.js)), persist via `watchFilterScopes` in [app-init.js](../public/js/app/app-init.js) |
| Karten-State — Plot, Weltfakten, Recherche, Quellen, Titel-Werkstatt, Suche (Kapitel) | `*_FILTER_SCOPES`-Konstante in der jeweiligen Karte | `filterScopes` an `setupCardLifecycle` (restore beim Mount **und** bei `book:changed`, reset bei `view:reset`, persist via `$watch`) |

**Pflicht-Invarianten:**
1. **Die Karte fasst ihre Filterfelder in eigenen Reset-Pfaden nicht an.** `setupCardLifecycle` streicht die Scope-Felder aus `resetState`/`resetStateView`; eigene Reset-Methoden (`resetPlot`, `resetRecherche`) dürfen sie nicht setzen — sonst gewinnt der Default gegen den gerade restaurierten Stand. Deklariert bleiben sie im Initial-State (Regel „State explizit deklariert").
2. **Restore läuft vor dem Nachladen.** Der Filter-Listener wird in `setupCardLifecycle` **vor** den Karten-Handlern angehängt (Listener feuern in Registrierungsreihenfolge). Karten, die serverseitig filtern (Recherche schickt `kind`/`tag`/`linked`/`q`/`sort` als Query-Parameter), holten sonst beim Buchwechsel die ungefilterte Liste, während die Leiste den restaurierten Filter zeigt.
3. **Ein Sprung-Filter wird nicht gespeichert.** Setzt ein Sprung den Filter (Recherche-Plakette am Abschnitt/Kapitel `filterToLinked`, Präsenz-Raster `openFigurMitKapitel`/`openOrtMitKapitel`, Figur → Ereignisse `_setEreignisseFilter`, Werkstatt-Figur → Plot `applyDraftFigureFilter`, aufgedeckter Beat `_revealBeat`, Sprung auf einen Eintrag, der die Leiste leert: Figur, Ort, Szene, Song, Quelle, Recherche-Permalink), ruft er danach `markJumpFilter(scope, host)`. Solange der Filter unverändert so steht, schreibt persist nichts; beim Ausblenden der Karte **und** beim erneuten Anklicken der offenen Karte (Kachel, Pill, Palette → `_toggleCardGeneric`, Zweig `onReclick: 'refresh'`) holt `dropJumpFiltersOf(flag)` den gespeicherten Stand zurück. Die Zuordnung Leiste → Karte trägt die Registrierung in `watchFilterScopes` (Karten-State: `cfg.showFlag` aus `setupCardLifecycle`, Katalog: `flag` am Scope in `FILTER_SCOPES`). Neuladen ohne Klick (Tab-Rückkehr, Live-Abgleich, Job-Ende) lässt den Sprung-Filter stehen. Scheitert ein Sprung nach dem Setzen, räumt er über sein eigenes `markJumpFilter`-Token nur den noch aktuellen eigenen Marker zurück — ein inzwischen neuerer Sprung behält seinen Filter. Ändert der User den Filter in der Leiste, fällt die Marke und es wird normal gespeichert. `clearFilters()` aus der Leiste ist Nutzerabsicht und wird gespeichert. **Why:** ein gespeicherter Sprung-Filter stand beim nächsten normalen Öffnen der Karte wieder da — unsichtbar gesetzt, oft mit leerer Liste. Gegated: [filter-persist.test.mjs](../tests/unit/filter-persist.test.mjs), [jump-filter-not-persisted.spec.js](../tests/e2e-app/jump-filter-not-persisted.spec.js).
4. **Nur die Filterleiste gehört in einen Scope.** Panel-Eingaben (`srcPoolFilter` im Bibliotheks-Picker, `srcLibQuery` der semantischen Suche, `refIvQuery` im Transkript) sind Zustand eines offenen Panels und starten leer. Buch-**un**abhängige Arbeitsgewohnheiten (`bookStatsMetric`, `plotHideImBuch`) laufen stattdessen über `getUserPref`/`setUserPref` (`sw:userpref:`) — im Filter-Scope lägen sie pro Buch und `view:reset` räumte sie ab.

**Home behält den Filter ⇒** `keepOnViewReset: true` in der Spec: `view:reset` fasst Filter und gespeicherten Stand nicht an (Kapitel-Filter der Suche — der User erwartet ihn beim nächsten Öffnen wieder).

**Filter ohne Speicherung ⇒** an `filterUsage` von `setupCardLifecycle` hängen (gleiche Spec-Form), damit das Nutzungs-Event `filter.use` sie zählt; gemerkte Leisten zählen automatisch ([usage-events.md](usage-events.md)). Setzt Code statt User ein Feld, danach `syncFilterUsage(scope)`.

**Neue Filterleiste ⇒** Scope-Konstante neben der Karte anlegen, an `filterScopes` hängen, Filterfelder aus den Reset-Pfaden der Karte nehmen (Katalog-Scope: `flag` der Karte mitgeben). Kein zweiter Speicherpfad. **Neuer Sprung, der filtert ⇒** nach dem Setzen `markJumpFilter`. Gegated: [tests/unit/filter-persist.test.mjs](../tests/unit/filter-persist.test.mjs).

## `$app` / `window.__app` (Root-Zugriff aus Subs)

Alpine's `$root` zeigt auf das nächste `x-data` (= Sub selbst), nicht auf die `lektorat`-Root.
- **In Templates** (Alpine-Expressions): `$app.t('key')`, `$app.selectedBookName`, `$app.figurenById` — nur Root-Felder/-Methoden, Store-Felder via `$store.<name>.*` ([tests/unit/store-proxy-tripwire.test.mjs](../tests/unit/store-proxy-tripwire.test.mjs)) — via `Alpine.magic('app', …)` in [public/js/app/register-cards.js](../public/js/app/register-cards.js) (`registerAppMagics`).
- **In JS-Methoden/Gettern** (Subs): `window.__app.xxx`. Magics sind in JS-Getter-Ausführungen nicht zuverlässig; `window.__app` ist robust und ein reaktiver Alpine-Proxy.

## Event-Bus (Root → Subs)

Custom-Events am `window`. **SSoT ist die Registry [public/js/events.js](../public/js/events.js)** (`EVT.*`, Payload-Form je Konstante im Kommentar; rund 70 Events). Kein String-Literal in `dispatchEvent`/`addEventListener` — gegated durch [architecture-tripwire.test.mjs](../tests/unit/architecture-tripwire.test.mjs). Die Tabelle nennt nur die Events, die das State-Modell tragen (Lifecycle, Jobs, Karten-Wünsche):

| Event | Dispatcher | Hörer | Zweck |
|-------|-----------|-------|-------|
| `book:changed` | `_resetBookScopedState()` | alle Subs mit Buchscope | State resetten + bei offener Karte neu laden |
| `view:reset` | `resetView()` | alle Subs | Lokalen State komplett nullen |
| `card:refresh` `{ name, source? }` | erneuter Klick auf offene Karte; `source: 'wake'` bei Tab-Rückkehr nach >30 s | passende Sub | Daten neu laden (Wake: still, `cfg.wake`) |
| `job:reconnect` `{ type, jobId, job, extra? }` | `checkPendingJobs()` | review/kapitel-review/figuren/komplett | Loading-State übernehmen + Polling starten |
| `job:finished` `{ type, jobId, job, dedupId, bookId }` | `_detectFinishedJobs()` (Diff aus `/jobs/queue`) | Root + Subs | Sidebar/History idempotent updaten, auch wenn kein per-Card-Poller mehr läuft (Reload-Lücke). Konsumenten müssen idempotent sein — fired auch parallel zu per-Card-onDone. |
| `chat:reset` / `book-chat:reset` | Seitenwechsel / User-Settings-Reset | chat-card, book-chat-card | Session leeren |
| `card:request` `{ key }` | [card-request.js](../public/js/cards/card-request.js)#`openCardWith` (Palette, Querverweise, Job-Queue-Sprung) | Reiter (`*_TAB`): book-settings-card, figuren-card, pdf-/epub-/docx-export-card, wortschatz-card, motiv-card, my-books-card, admin-users-card, admin-settings-card über `tabRequest` in [card-lifecycle.js](../public/js/cards/card-lifecycle.js); sonst chat-card, book-chat-card, user-settings-card | Wert liegt im Modul, damit eine erst durch den Sprung gemountete Karte ihn findet. Reiter-Wünsche holt der Lifecycle beim Mount, synchron beim Einblenden und auf das Event ab (sonst blitzt der gemerkte Reiter auf); übrige Wünsche holt die Karte nach dem Laden in `onShow` und im Listener per `takeCardRequest(key)`. Reiter mit Permalink (`URL_TABS` in card-request.js) melden zusätzlich `tabRequest.current` an: der Lifecycle spiegelt den aktiven Reiter nach `$store.nav.cardTab[key]`, der Hash-Router hängt ihn an die Karten-URL (Grund-Reiter ohne Suffix) und öffnet einen Deep-Link über denselben Wunsch |
| `palette:open` | global | palette-card | Command-Palette öffnen |
| `app:update-available` | Service-Worker-Listener | Root-Banner | Update-Hinweis |
| `session-expired` | `fetch`-Wrapper | Root | Banner zeigen |

## Karten-Inventar (Alpine.data-Names)

**SSoT: [public/js/app/register-cards.js](../public/js/app/register-cards.js)** — `registerAllCards()` ruft jede `registerXxxCard()` auf; die Import-Liste oben in der Datei ist die vollständige, drift-freie Quelle. `registerAppMagics()` registriert daneben `$app`/`$blog`/`$hubspot`/`$syncProviders` + die Stores. Beide werden im `alpine:init`-Handler in [app.js](../public/js/app.js) aufgerufen, bevor `Alpine.data('lektorat')` definiert wird. Grobe Gruppierung (Stand kann minimal nachhängen — bei Zweifel register-cards.js lesen):

- **Buchebene:** `bookOverviewCard`, `bookCreateCard`, `bookReviewCard`, `kapitelReviewCard`, `figurenCard`, `figurWerkstattCard`, `orteCard`, `songsCard`, `szenenCard`, `ereignisseCard`, `kontinuitaetCard`, `plotCard`, `worldFactsCard`, `tagebuchRueckblickCard`, `bookStatsCard`, `myStatsCard`, `stilCard`, `fehlerHeatmapCard`, `chatCard`, `bookChatCard`, `rechercheCard`, `sourcesCard`, `ideenCard`, `finetuneExportCard`, `exportCard`, `pdfExportCard`, `epubExportCard`, `docxExportCard`, `bookSettingsCard`, `userSettingsCard`, `bookOrganizerCard`, `bookEditorCard`, `searchCard`, `folderImportCard`, `shareLinksCard`, `snapshotsCard`, `blogSyncCard`, `hubspotSyncCard`, `helpCard`, `paletteCard`.
- **Admin-Karten:** `adminUsersCard`, `adminSettingsCard`, `adminUsageCard`, `adminCategoriesCard`, `adminBooksCard`, `adminLogsCard`, `adminParseFailsCard`, `adminJsErrorsCard`, `adminDevicesCard`.
- **Editor-Slices:** `editorFindCard`, `editorSynonymeCard`, `editorFigurLookupCard`, `editorToolbarCard`, `editorFocusCard`, `editorNotebookCard`, `editorEntitiesCard`, `editorStyleMarksCard`, `editorNameCompleteCard`, `editorSpellcheckCard`, `lektoratFindingsCard`, `editorCommentsCard`, `pageHistoryCard`, `pageRevisionsCard`.

**Jedes Feld, das eine Karten-Methode setzt, steht im `Alpine.data`-Objekt der Karte.** Ein nicht deklariertes Feld landet beim Zuweisen am Root und gilt dann für alle Karten. Gate: [card-state-declared.test.mjs](../tests/unit/card-state-declared.test.mjs).

## Was bleibt im Root (nicht in Subs auslagern)

- Alle Show-Flags (Exklusivität!), Hash-Router, Auto-Save, Selection-Management, Editor-Edit-Mode, Job-Queue, Cross-Cutting-Loader (`loadFiguren` etc.), `_abortCtrl`-basiertes globales Listener-Setup.
- Editor-Module: `page-view`, `editor/edit`, `editor/utils`, `tree`, `history`, `api-ai`, `i18n`, `shortcuts` — gespreaded in den Root, nicht in eigene Subs.

## Drei Editoren

Die App hat **drei unabhängige Editoren**. Bei Änderungen muss der User benennen, welcher gemeint ist — siehe Harte Regel „Editor-Spezifikation" in [CLAUDE.md](../CLAUDE.md).

| Editor | Scope | Aktivierung | State | Doku |
|---|---|---|---|---|
| **Notebook-Editor** | eine Seite (Edit-Modus auf der `editor`-Karte) | `startEdit()` Button | `notebookState` + `editMode`-Flag | [notebook-editor.md](notebook-editor.md) |
| **Focus-Editor** | eine Seite (Vollbild-Schreibmodus, läuft auf Notebook) | `enterFocusMode()` / Cmd+Shift+E | `focusState` + `focusActive`-Flag | [focus-editor.md](focus-editor.md) |
| **Bucheditor** | ganzes Buch (eigene Karte `bookEditor`) | `toggleBookEditorCard()` aus Palette/Quick-Pills | Card-lokal in [`bookEditorCard`](../public/js/cards/book-editor-card.js); Root-Flag `showBookEditorCard` (`cardsState`) | [book-editor.md](book-editor.md) |

Bucheditor ist **kein Modus** auf einer Einzelseite — er ist eine eigenständige Karte mit eigener Save-Pipeline (`saveQueue`, pro Block) und keiner Verbindung zu `editMode`/`focusActive`. Exklusivität zum Notebook/Focus läuft über `_closeOtherMainCards` (`EXCLUSIVE_CARDS`-Eintrag in [feature-registry.js](../public/js/cards/feature-registry.js)), nicht über die Modus-Flags.

## Exklusivität über `await`-Grenzen (Pflicht)

Buchkarte und Editor schliessen sich aus — geprüft wird das in Methoden, die vor dem Setzen ihres Flags **awaiten** (Partial-Load = Netz-Fetch). Eine Prüfung vor dem `await` ist deshalb wertlos, sobald das Netz langsam ist oder abbricht: mehrere Pfade laufen dann gleichzeitig durch und öffnen zwei Ansichten übereinander.

Regel für jede Methode, die eine Hauptansicht öffnet:

1. **Vor dem `await`** prüfen (Fast-Path, spart den Fetch).
2. **Nach dem letzten `await`, unmittelbar vor dem Flag-Set**, erneut prüfen: `selectedBookId` unverändert, `showEditorCard` false, kein `EXCLUSIVE_CARDS`-Flag gesetzt. Trifft eines nicht mehr zu → abbrechen, nicht öffnen.
3. Umgekehrt gilt dasselbe für `selectPage`: nach den Editor-Partial-Awaits re-assertet es via `_closeOtherMainCards(null, { resetPage: false })` (Flags ohne Seiten-Teardown), weil während des Ladens eine Buchkarte aufgegangen sein kann.
4. Landing-Pfade werden zusätzlich dedupliziert: `_maybeOpenBookOverview` hält einen buch-skopierten Re-Entry-Guard (`_bookOverviewLandingBookId`), weil ein Buchwechsel **zwei** Pfade triggert — `resetView()` aus der Buchwahl-Combobox (`restoreLastPage: false`) und den `selectedBookId`-`$watch` (`restoreLastPage: true`). Ohne Guard entscheidet die Netz-Latenz, ob die Übersicht oder die zuletzt offene Seite gewinnt — oder beide.

Gegated: [tests/unit/card-exclusivity.test.mjs](../tests/unit/card-exclusivity.test.mjs) (hängender Partial-Load, Seitenöffnung während des Awaits, Buchwechsel während des Awaits, fehlgeschlagener Partial-Load).

## Editor-Modi des Notebook-Editors (4 Stück, **Konsistenz kritisch**)

Vier orthogonale Modi am **Notebook-Editor** (nicht am Bucheditor) — kein Single-Enum, sondern Boolean-Flags am Root. Reihenfolge der Mutations und Invarianten sind **harte Regeln**: jede Änderung am Modus-Setup muss diese Tabelle aktuell halten.

| Modus | Flag | Slice / Datei | Enter | Exit |
|-------|------|---------------|-------|------|
| **Viewmodus** (Lesen) | _kein_ (= alle anderen `false`) | — | Default | — |
| **Prüfmodus** | `checkDone: true` | `lektoratState` ([app-state.js](../public/js/app/app-state.js)) | `runCheck()` ([editor/lektorat.js](../public/js/editor/lektorat.js)) → Polling → Setzen bei Done (ebd.) oder `loadHistoryEntry` ([history.js](../public/js/book/history.js)) | `closeFindings()` ([editor/lektorat.js](../public/js/editor/lektorat.js)) |
| **Editmodus** | `editMode: true` | `notebookState` ([app-state.js](../public/js/app/app-state.js)) | `startEdit()` ([editor/notebook/edit/lifecycle.js](../public/js/editor/notebook/edit/lifecycle.js)) | `cancelEdit()` / `saveEdit()` (ebd.) |
| **Fokusmodus** | `focusActive: true` | `focusState` ([app-state.js](../public/js/app/app-state.js)) | `enterFocusMode()` / `startFocusEdit()` / Cmd+Shift+E | `exitFocusMode()` / Esc / Cmd+Shift+E |

**Begleit-State pro Modus:**
- Prüfmodus: `lektoratFindings`, `selectedFindings`, `hasErrors`, `analysisOut`, `appliedOriginals`, `appliedHistoricCorrections`, `lektoratProgress`, `lektoratLiveActiveIdx`, `lektoratUndo`, `lastCheckId`, `activeHistoryEntryId`, `checkProgress`, `checkStatus`, `_checkPollTimers[pageId]` (Map, ein Poll pro Seite).
- Editmodus: `editDirty`, `editSaving`, `saveOffline`, `saveFailKind`, `lastAutosaveAt`, `lastDraftSavedAt`, `_autosaveTimers`, `_draftTimers`, `_saveRetryTimers`/`_saveRetryAttempt`, `_onlineHandler`, `_onlineVisHandler` (`notebookState`) + `originalHtml` (`pageState`, da Mode-agnostisch).
- Fokusmodus: `focusCountWords/Chars/*Delta` (`focusState`) + `focusGranularity` (`shellState`) + Sub-Maschine `_focusState` (`idle`/`entering`/`active`/`exiting`) + `_focusGen` (Re-Entry-Guard) in [editorFocusCard](../public/js/cards/editor-focus-card.js).

**Erlaubte Kombinationen** (8 Bool-Tripel, 6 erlaubt):

| Edit | Focus | Check | Erlaubt? | Bemerkung |
|------|-------|-------|----------|-----------|
| 0 | 0 | 0 | ✓ | Viewmodus |
| 0 | 0 | 1 | ✓ | View + Findings (Split-View) |
| 1 | 0 | 0 | ✓ | Edit |
| 1 | 1 | 0 | ✓ | Edit + Fokus |
| 1 | 0 | 1 | ✓ | Edit + Befunde (Split-View, Fundstellen als Highlights im Live-Editor — [lektorat.md](lektorat.md#befunde-im-edit-modus)) |
| 1 | 1 | 1 | ✓ | Edit + Fokus bei offenem Prüfmodus: Befunde und Markierung ruhen, bis der Fokus endet |
| 0 | 1 | * | ✗ | **Invariante: `focusActive → editMode`** |

**Invarianten (Pflicht — bei Änderungen prüfen):**

1. `focusActive === true` ⇒ `editMode === true`. Enforced in [editor/focus/card.js](../public/js/editor/focus/card.js) (`enterFocusMode` bricht bei `!app.editMode` ab) und [editor/notebook/edit/lifecycle.js](../public/js/editor/notebook/edit/lifecycle.js) (`cancelEdit` ruft `exitFocusMode` zuerst).
2. `runCheck` startet im Editmodus erst nach einem Save (`_saveBeforeLiveCheck` in [editor/lektorat-live.js](../public/js/editor/lektorat-live.js)); bleibt die Session ungespeichert, blockt der Guard in `runCheck`. Im Fokusmodus kein Lauf (Knopf ausgeblendet, Ctrl+Enter-Guard in [index.html](../public/index.html)).
3. `editMode && checkDone`: Findings stehen **nie** als Markup im contenteditable — die Fundstellen sind CSS-Custom-Highlights ([editor/lektorat-live.js](../public/js/editor/lektorat-live.js)), Übernehmen läuft über `_applyLektoratInEditor` im Live-DOM (Undo-Schritt, Autosave), nicht über `saveCorrections` (Verzweigung in `applyFindings`). Die Read-View-Marken (`renderedPageHtml`) betreffen nur die Leseansicht.
4. **Chat-Modus** (`asideSlot === 'chat'`, gelesen als showChatCard) snapshotet `checkDone` in `_checkDoneBeforeChat` und setzt `checkDone=false` ([cards/chat-card.js](../public/js/cards/chat-card.js) `onShow` — nur Abschnitts-Chat, die geteilte `chat-base.js` fasst `checkDone` nicht an); verlässt die Leiste den Chat — Schliessen oder Ablösung durch Ideen/Referenz —, stellt `_setAside` den Stand wieder her ([app-view/cards.js](../public/js/app/app-view/cards.js)). Ohne diesen Snapshot würde der Chat Findings doppelt rendern.
5. **Reset-Reihenfolge in `resetPage()`** ([app-view/page.js](../public/js/app/app-view/page.js)): `exitFocusMode` → `_stopAutosave` → Chat-Reset → Card-Flags → Editor-State (`editMode/editDirty/editSaving`) → Lektorat-State (`checkDone/findings/...`). Diese Reihenfolge ist Pflicht — Fokus zuerst, weil `exitFocusMode` `editMode/editDirty` liest.
6. `saveEdit` im Fokus bleibt im Fokus+Edit ([editor/notebook/edit/lifecycle.js](../public/js/editor/notebook/edit/lifecycle.js)) — User möchte weiter schreiben. Erst sauberer Exit räumt Edit-Mode auf, dann flusht `exitFocusMode` per `quickSave` ([editor/focus/card.js](../public/js/editor/focus/card.js)).
7. Hotkey Cmd+Shift+E ([editor/focus/trampoline.js](../public/js/editor/focus/trampoline.js) → `onKey`-Routing in [editor/focus/card.js](../public/js/editor/focus/card.js)) wirkt nur bei `showEditorCard` und routet zustandsabhängig: in Fokus → exit, in Edit → enter, sonst → startFocusEdit (Edit + Fokus in einem Schritt).

**Bei Modus-Erweiterung (z.B. „Diff-Modus", „Annotations-Modus")** dieser Section folgen:
1. Flag in passenden Slice von `app-state.js`.
2. Begleit-State + Timer-Refs daneben (gleicher Slice).
3. Invarianten-Tabelle hier ergänzen (Kombinations-Matrix).
4. `resetPage()` und `_resetBookScopedState()` um neuen Reset erweitern (gleiche Reihenfolge: neuer Modus zuerst aussen, sonst nach Lifecycle-Abhängigkeit).
5. Template-Guards setzen (analog `x-show="!editMode"` für Prüfen-Button).
6. Hotkey-Routing in handleFocusHotkey-Stil prüfen.
