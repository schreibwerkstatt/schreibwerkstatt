# Buchorganizer

Karte zum Reordern/Verschieben/Umbenennen/Anlegen/Löschen von Kapiteln und Seiten. Direkter Storage-Zugriff via `contentRepo` (kein KI, keine Job-Queue). DnD via SortableJS (lazy). Undo/Redo bis 10 Aktionen. Erneuter Toggle bei offener Karte (Seitenbaum-Kopf, Palette) schliesst sie und zeigt die Buchübersicht (`onReclick: 'close'` → `closeCard`) — jede Aktion ist sofort gespeichert, beim Schliessen geht nichts verloren.

Code: [public/js/cards/book-organizer-card.js](../public/js/cards/book-organizer-card.js) (Card-Definition) + [public/js/book-organizer.js](../public/js/book-organizer.js) (Facade) + [public/js/book-organizer/](../public/js/book-organizer/) (Slices).

## Modul-Layout

| Slice | Verantwortung |
|-------|---------------|
| `book-organizer/constants.js` | `MAX_CHAPTER_DEPTH` (Frontend-Spiegel von db/book-order.js), `COLLAPSE_THRESHOLD`. |
| `book-organizer/tree-walk.js` | `eachChapter` — Pre-Order-Durchlauf des Workstates (= Depth-First-Rang des Seitenbaums). |
| `book-organizer/dnd.js` | Sortable-Setup, `_onChapterDrop`/`_onPageDrop`, `_reattachSortables`, `_setSubtreeDepth` + die Struktur-Moves `movePageToChapter` (Combobox), `promoteChapter`/`demoteChapter`. |
| `book-organizer/persist.js` | `_rerender`, `_snapshotFromNav`, `_snapshotWorkstate`, `_runMutation`, `_persistOrder`, `_applyMirror`, `_buildTreeFromWorkstate`. |
| `book-organizer/mirror.js` | In-Place-Spiegelung `workTree`/`soloPages` → `nav.tree`/`nav.pages` + Depth-First-Reordering + Chapter-Stats. Order-Maps baut der Root (`_rebuildOrderMaps` → [tree/build.js](../public/js/book/tree/build.js)#`_rebuildTreeOrderMaps`). |
| `book-organizer/crud.js` | Create/Rename/Delete für Kapitel + Seiten + `movePageToBook`, jeweils Server-Call + Mirror + History-Push; Rename-Tracking (`_trackRename`). |
| `book-organizer/view-menu.js` | Menü «Ansicht» der Toolbar (`viewMenuSpec`): Inhaltsangaben unter den Abschnitten ausblenden, im Browser gemerkt. |
| `book-organizer/history.js` | Undo/Redo-Stacks (FIFO max 10), Record-Typen, `_applyInverse`/`_applyForward`, Stale-Prüfung, Lösch-Undo über den Papierkorb. |
| `book-organizer/view.js` | Collapse-State pro Kapitel, Suchfilter (`filteredWorkTree`/`filteredSoloPages`), Combobox-Optionen, Lazy-Zeilen-Comboboxen (`isRowCombo`/`openRowCombo`/`closeRowCombo`), Jump-to-Chapter, `_findChapter`, Kapitel-Längenverteilung, Zahlen-Formatter (`_fmtNum`/`_fmtDec1` über `numberFormat`). |
| `book-organizer/menu.js` | Aktionsmenü einer Kapitel- bzw. Abschnittszeile (⋯, Rechtsklick, Long-Press; Mechanik [action-menu.js](../public/js/action-menu.js)): `orgOpenMenu`, Ziel-Auflösung `orgMenuChapter`/`orgMenuPage`. Im Namensfeld bleibt der native Rechtsklick. |
| `book-organizer/redaktion.js` | Bearbeitungsstand pro Abschnitt (Kette je Buchtyp): laden, setzen, Plakette + Stale-Hinweis. Der Stand liegt in `$store.badges.editStatus`, nicht in der Karte. Siehe [bearbeitungsstand.md](bearbeitungsstand.md). |

Spread-Reihenfolge in der Facade: dnd → persist → mirror → crud → history → view → redaktion → menu. Slices teilen `this`-State, kein Cross-Import zwischen Slices — Geteiltes kommt aus `constants.js` und `tree-walk.js` (einzige Ausnahme: die reinen Funktionen `singleSectionOf` und `nameFieldSel` aus `view.js`).

## Markup-Layout

[buchorganizer.html](../public/partials/buchorganizer.html) enthält nur noch Toolbar, Solo-Liste, die drei Level-Wrapper und die Längenverteilungs-Tile. Darüber höchstens ein [Feature-Tipp](../DESIGN.md#feature-tipp): zuerst die Bedienung (`organizer.usage`, Kürzel-Teil nur auf breiten Bildschirmen), nach dessen Wegklicken und ab acht Abschnitten «Reihenfolge im Buch-Chat besprechen», der eine vorformulierte Frage ins Eingabefeld des Buch-Chats legt (`openBookChatDraft`). Der Zeileninhalt ist SSoT in zwei string-seitigen Fragment-Includes (`<!-- @include … -->`, [app-ui.js](../public/js/app/app-ui.js)#`_resolveIncludes`):

- [organizer-chapter-body.html](../public/partials/organizer-chapter-body.html) — Kapitel-Kopfzeile + Seitenliste, 3× geklont (eine pro Tiefe).
- [organizer-page-row.html](../public/partials/organizer-page-row.html) — eine Seitenzeile, 4× geklont (Solo-Liste + 3 Tiefen); enthält selbst `organizer-page-actions`.

Das Aktionsmenü ([organizer-menu.html](../public/partials/organizer-menu.html)) ist eine teleportierte Instanz ausserhalb der Zeilen. Kapitel: Umbenennen, Abschnitt anlegen, Unterkapitel anlegen, Höher-/Tieferstufen, Löschen (ein Ein-Abschnitt-Kapitel zuoberst auch «Abschnitt öffnen»); Abschnitt: Öffnen, Umbenennen, In anderes Buch, Löschen. Umbenennen setzt den Fokus ins Namensfeld (`orgStartRename`) und geht auch per Klick auf den Namen; alle übrigen Aktionen stehen **nur** im Menü, nicht zusätzlich in der Zeile. Die Zeile trägt Name, Plaketten (auch den Umfang, gleicher Text wie im Seitenbaum) und den ⋯-Knopf, die Abschnittszeile zusätzlich Bearbeitungsstand und «Verschieben nach». Höher-/Tieferstufen gehen ausserdem per Alt+Shift+←/→ im Namensfeld. Neue kapitellose Abschnitte entstehen über den Knopf im Kartenkopf. Auf schmalen Bildschirmen bleibt die Zeile vollständig (die Comboboxen kürzen ihren Text, statt zu verschwinden).

**Klebende Köpfe** ([buchorganizer.css](../public/css/book/buchorganizer.css)): die Toolbar klebt oben, darunter stapeln sich die Kopfzeilen der Kapitel, in denen man gerade steht (`top` aus `--organizer-bar-h`, `--organizer-head-h` und `--depth`); auf schmalen Bildschirmen ohne Stapel, der innerste Kopf überdeckt die äusseren. Die Hintergründe sind deckend, `scroll-margin-top` hält Sprungziele unter den Köpfen. Das Namensfeld zeigt Rahmen und Fläche erst bei Hover/Fokus.

**Alle drei Kapitel-Tiefen nutzen denselben `x-for`-Alias `ch`** (Level 2/3 iterieren `ch in (ch.subchapters || [])`; Alpine shadowed den äusseren Alias im Kind-Scope). Nur dadurch ist der Include tiefenunabhängig. Tiefenabhängiges kommt aus `ch.depth` bzw. `maxChapterDepth` (Card-Feld aus `constants.js`), nicht aus dem Markup — im Wrapper stehen ausschliesslich `data-organizer-depth` + `data-parent-chapter-id` für die Sortable-Drop-Validierung. Gegated: [tests/e2e/organizer-hierarchy.spec.js](../tests/e2e/organizer-hierarchy.spec.js) (echtes Partial + Include-Auflösung gegen echte Alpine-Runtime).

## State auf der Card

```js
workTree         // [{ id, name, depth, parent_id, pages: [{ id, name, chapter_id }], subchapters: [...] }]  — Kapitelbaum (3 Tiefen) + Seiten
soloPages        // [{ id, name, chapter_id: 0 }]                      — Seiten ohne Kapitel
chapterOpen      // { [chapter_id]: bool }                             — Per-Kapitel-Collapse-State
organizerSearch  // String — Filter (UI-only, kein Server-Call)
jumpToChapterId  // String — Wert der Jump-Combobox
activeRowCombo   // '<pageId>:<kind>' der montierten Zeilen-Combobox oder null
bookMovePageId   // Abschnitt im „In anderes Buch"-Picker oder null
bookMoveTarget   // gewaehltes Zielbuch im Picker
redaktionEnabled // Bearbeitungsstand-Spalte sichtbar (Kette des Buchs geladen)
redaktionSaving  // { [page_id]: true } waehrend des Stufen-PUT
_renamesInFlight // Promise laufender Umbenennungen (Undo/Redo warten darauf)
_rerenderPending // Neuaufbau von aussen vorgemerkt (waehrend Zug/Speicherung)
_redaktionPending// Bearbeitungsstand mit dem vorgemerkten Neuaufbau nachladen
_dragActive      // SortableJS-Zug laeuft
_cardEl          // Karten-Wurzel fuer DOM-Abfragen (nicht $root, siehe dnd.js#_cardRoot)
_sortables       // Sortable-Instanzen (DnD-Lebenszyklus)
_undoStack       // Record[]
_redoStack       // Record[]
_inHistoryFlight // Boolean — verhindert Re-Entry während Undo/Redo
_historyEpoch    // Zaehler, den _clearHistory hochsetzt (Kern board-history.js)
_lifecycle       // setupCardLifecycle-Handle (AbortController, $watch-Setup)
_onHistoryKeydown// window-Listener-Ref (Cmd/Ctrl+Z/Y)
_memos           // Memo-Cache (view.js#_memo)
maxChapterDepth  // Number — MAX_CHAPTER_DEPTH für Template-Guards
organizerSaving  // Boolean — Mutation läuft
organizerStatus  // String — i18n-Label während Persist
```

`workTree`/`soloPages` sind die **Edit-Repräsentation** des Buchorganizers; `Alpine.store('nav').tree`/`.pages` ist der App-weite Tree (Seitenbaum). Mutationen passieren zuerst lokal, dann werden Server + Store in-place gespiegelt.

Der buch-skopierte Teil des States kommt aus **einer** Factory `freshState()` in [book-organizer-card.js](../public/js/cards/book-organizer-card.js) — Initialwert, `book:changed` und `view:reset` lesen dieselbe SSoT. Factory statt Konstante, weil `Object.assign` sonst dieselben Array-Referenzen über mehrere Resets teilen würde. `resetState` im Lifecycle-Cfg wird bewusst **nicht** gesetzt: beide Reset-Pfade sind überschrieben (sie müssen zusätzlich Sortable destroyen), der Helper-Default käme nie zum Zug.

## Lifecycle

`setupCardLifecycle` mit folgenden Hooks:

- **`onShow`** — `loadSortable()` (lazy), dann `_rerender()` (Snapshot + Sortable-Init) und `loadRedaktion()`.
- **`onBookChanged`** — Sortable destroyen, gesamten Card-State leeren. **Vor `loadPages`** — der nachfolgende `pages:loaded`-Listener triggert dann den neuen Snapshot.
- **`onCardRefresh`** — `_rerender()` und `loadRedaktion()`. **Kein `loadPages`** — Drag/Rename/CRUD mutieren `nav.tree` in-place, Server-Stand und Card-State sind synchron. `loadPages` würde den Seitenbaum leeren und neu fetchen → Flicker.
- **`onViewReset`** — Sortable destroyen + State leeren.
- **`chapter:added`-Listener** (`EVT.CHAPTER_ADDED`) — ein Kapitel wurde ausserhalb der Karte angelegt (Seitenbaum-Kontextmenü, Leeres-Buch-CTA; [tree/load.js](../public/js/book/tree/load.js)#`createChapter` hängt es in-place in `nav.tree`, kein Reload). Bei sichtbarer Karte → `_rerender()`. Ohne das fehlte das Kapitel im Workstate, und der nächste Order-PUT scheiterte am Server mit `MISSING_CHAPTER`.
- **`page:added`-Listener** (`EVT.PAGE_ADDED`) — Pendant für Abschnitte: Seitenbaum-Kontextmenü „Abschnitt anlegen", erster Abschnitt eines neuen Kapitels ([tree/structure.js](../public/js/book/tree/structure.js)#`_insertCreatedPageIntoTree`), Offline-Overlay und die echte ID nach dem Abspielen ([app-outbox.js](../public/js/app/app-outbox.js)). Bei sichtbarer Karte → `_rerender()`, sonst `MISSING_PAGE` beim nächsten Order-PUT. Offline angelegte Abschnitte (temporäre, negative ID) lässt `_buildTreeFromWorkstate` aus dem PUT heraus. Remote-Anlagen kommen über den Catch-up als `pages:loaded`.
- **`pages:loaded`- + `page:removed`-Listener** — separat über `extraListeners`. Beide greifen nur, wenn die Karte sichtbar ist: `pages:loaded` nach echten Server-Reloads (Buchwechsel, `loadPages`) → `_rerender()`; `page:removed` immer dann, wenn eine Seite aus dem Store verschwindet — **lokales Löschen (`deletePageById`), Remote-Delete aus dem Collab-Feed, Move in ein anderes Buch**. In allen drei Fällen hat `tree/build.js#_removePageFromTree` `nav.tree`/`nav.pages`, die Order-Maps und (über eine neue `nav.pages`-Identität) den Tagebuch-Kalender-Cache bereits nachgezogen — unabhängig davon, ob der Organizer offen ist. Der Listener holt nur noch den Workstate der Karte nach (`_rerender()`). **Kein `$watch(nav.tree)`** — eigene Reassignments im Tree würden Selbst-Reentry erzeugen.

Tastatur (`bindBoardHistoryKeys` aus [board-history-keys.js](../public/js/cards/board-history-keys.js), geteilt mit dem Plot-Board, window-Listener via Lifecycle-Signal): Cmd/Ctrl+Z → `historyUndo`, Cmd/Ctrl+Shift+Z bzw. Cmd/Ctrl+Y → `historyRedo`. **Greift nicht** in INPUT/TEXTAREA/contenteditable (native Edit-Undo der Rename-Felder und Editoren soll funktionieren), nicht bei offenem `<dialog>` und nur bei sichtbarer Karte.

`$watch('organizerSearch')` → `_reattachSortables()`: der Such-Toggle erzeugt/entfernt `x-if`-gatete Page-ULs, also müssen die Instanzen neu binden — und `_reattachSortables` zieht `_refreshSortableDisabled()` mit, das bei aktiver Suche alle Instanzen disabled (Reorder über gefiltertem DOM würde die Reihenfolge brechen). Ebenso während einer Speicherung (`$watch('organizerSaving')` → `_refreshSortableDisabled()`): ein Zug, der dann startet, endete im Neuaufbau der laufenden Mutation.

**Neuaufbau von aussen nur über `_requestRerender`** (persist.js). Alle Fremd-Listener (`pages:loaded`, `page:removed`, `page:added`, `chapter:added`, `chapter:removed`, `tree:renamed`) rufen ihn; läuft gerade ein Zug (`_dragActive`, gesetzt in `onStart`/`onEnd`) oder eine eigene Speicherung (`organizerSaving`), merkt er den Neuaufbau nur vor, `_flushRerender` holt ihn am Zug-Ende bzw. am Ende von `_runMutation`/`_deletePageRaw` nach. **Why:** `Sortable.destroy()` ruft intern `_onDrop()` und löst bei laufendem Zug `onEnd` aus — ein Neuaufbau mitten im Ziehen beendete den Zug an zufälliger Stelle; und ein Snapshot während einer Speicherung ersetzte den optimistisch mutierten Workstate durch den Store-Stand von vorher, den der Mirror dann zurück in den Seitenbaum schrieb. Eigene Mutationen rufen `_rerender()` direkt. `_rerender` setzt einen im fokussierten Namensfeld getippten, noch nicht übernommenen Namen nach dem Render wieder ein (`_captureTypedName`/`_restoreTypedName`).

## Mutationspfad (Pflicht-Sequenz)

```
User-Action  (Drag, Click, Rename-Blur, Combobox-Pick)
  ↓
_snapshotWorkstate()         — Vor-State für History-Record cloneen (Reorder)
  ↓
Lokal mutieren              — workTree/soloPages in-place
  ↓
_persistOrder({ mirror })   — bzw. _runMutation(...) bei CRUD
  contentRepo.saveOrder()    — Single-PUT mit gesamtem Tree (atomic)
       /createChapter/createPage/updateChapter/updatePage/deleteChapter/deletePage
  _applyMirror(mirror)       — nav.tree + nav.pages in-place patchen
  ↓
History-Push (nur bei ok)
```

`_runMutation` setzt `organizerSaving=true`, fängt Errors via `setStatus`, ruft bei Fehler **einmal `root.loadPages()`** (defensiver Resync — Server-State könnte partiell mutiert sein), resettet Status-Flags im `finally` und holt danach einen vorgemerkten Neuaufbau nach (`_flushRerender`) — **in jedem Ausgang**, auch nach Konflikt und Fehler. Ein `return` in einem `catch`-Zweig übersprange das, und die Karte zeigte weiter den abgelehnten Stand.

**Buchwechsel während einer Mutation.** `_runMutation` merkt sich die Buch-ID und reicht `fn` den Prädikat-Werfer `assertBook()`; jede Mutation ruft ihn nach jedem Server-Await **vor** dem Spiegeln. Hat der User inzwischen das Buch gewechselt, bricht sie still ab (keine Meldung, kein Reload, kein History-Eintrag) — `book:changed` hat den Workstate schon geleert, ein Mirror liefe damit gegen den Store des neuen Buchs. Den `organizerSaving`-Flag fasst das `finally` dann nicht mehr an, er gehört der neuen Karte. Umbenennungen (ohne `_runMutation`) prüfen dasselbe über `isSelectedBook` und liefern `false`.

`_persistOrder` ist Single-Tree-PUT an `/content/books/:id/order` (Reihenfolge je Kapitel: eigene Abschnitte vor Unterkapiteln, wie der Server sie kanonisiert): Server materialisiert `chapters.position`, `chapters.parent_chapter_id`, `pages.position`, `pages.chapter_id` in einer Transaction. Kein Per-Item-Update.

### Mirror-Modi

`_persistOrder({ mirror, affectedChapters })` wählt, wie der Seitenbaum-Store nachgezogen wird — SSoT der Verzweigung ist `_applyMirror`:

| Modus | Wann | Wirkung |
|-------|------|---------|
| `'chapters'` | Kapitel-Struktur geändert (DnD auf jeder Tiefe, promote/demote, Kapitel-Delete) | `_mirrorChapterOrderInRoot()` |
| `'pages'` | Seiten-Zugehörigkeit/-Reihenfolge (Page-DnD, Move-Combobox) | `_mirrorPageMembershipInRoot(affectedChapters)` |
| `'both'` | History-Replay — ein Snapshot kann beides enthalten | Chapter-Struktur zuerst, dann Page-Membership über alle Kapitel |
| `'reload'` | volles `loadPages()` | Lösch-Undo (Papierkorb-Restore) und der Rückfall in `createSubchapter`, wenn der Parent während des Namens-Dialogs aus dem Workstate verschwunden ist |

`'reload'` ist bewusst der Ausnahmefall. Eine aus dem Papierkorb wiederhergestellte Seite bringt Inhalt und Stats mit, die nur der Server-Tree kennt (gleich wie die Papierkorb-Sektion der Fassungen-Karte). Ein neues Sub-Kapitel braucht dagegen keinen Reload: es wird in `parent.subchapters` angehängt (der Server hängt es ebenfalls ans Ende der Geschwister) und in `nav.tree` gepusht; `_mirrorChapterOrderInRoot` sortiert es über den Depth-First-Rang an die richtige Stelle. Alle übrigen Pfade spiegeln granular und flackern deshalb nicht.

## In-Place-Mirror

Pflichtprinzip: **kein `loadPages()` nach erfolgreicher Mutation**. `loadPages` würde `nav.pages`/`nav.tree` neu zuweisen → ganze App-UI rendert neu (sichtbarer Flicker, Seitenbaum-Scroll springt). Stattdessen mutiert die Card `nav.tree`/`nav.pages` in-place. Alpine-Deep-Reactivity erkennt nur die geänderten Items.

### Ordnungs-Invariante (drift-kritisch)

`nav.tree` ist **flach, aber depth-first**: Solo-Seiten zuerst, dann Kapitel in Lese-Reihenfolge, Sub-Kapitel direkt hinter ihrem Parent ([tree/build.js](../public/js/book/tree/build.js)#`_buildTreeFromResponse`, aufgerufen aus [tree/load.js](../public/js/book/tree/load.js)#`loadPages`). Der Seitenbaum ([app.js](../public/js/app.js)#`filteredTree`) **filtert nur** und rendert in Array-Reihenfolge.

Daraus folgt: **`nav.tree` nie global nach `priority` sortieren.** `priority` ist die Position *innerhalb des Parents*; ein globaler Sort mischt Sub-Kapitel zwischen fremde Top-Level-Kapitel. Massgeblich ist stattdessen die Depth-First-Reihenfolge des Workstates:

- **`_chapterDfsRank()`** — chapter-id → Depth-First-Rang aus `workTree`. Basis für beide Sortierungen.
- **`_reorderNavTree()`** — ordnet `nav.tree`: Solo-Items (in `soloPages`-Reihenfolge) zuerst, dann Kapitel nach DFS-Rang. Stabiler Sort, unbekannte Items behalten ihre relative Position am Ende.
- Neu angelegte Items werden **eingefügt**, nicht einsortiert: ein neues Top-Level-Kapitel gehört ans Ende (`push`), ein neuer Solo-Entry direkt hinter die bestehenden Solo-Items (`splice`).

Ausserhalb des Organizers gilt dasselbe: die Kapitel-Anlage im Seitenbaum und die Tagebuch-Jahreskapitel nutzen `insertChapterItem(tree, item, { afterChapterId, beforeChapterId })` aus [tree/load.js](../public/js/book/tree/load.js) — `afterChapterId` überspringt den **kompletten Subtree** des Ankers.

### Mirror-Helper

- **`_mirrorChapterOrderInRoot()`** — Kapitel-Struktur. Schreibt `priority` (Position im Parent), `depth`, `parent_id` und `hasChildren` auf **alle** Kapitel-Items in `nav.tree`, ruft `_reorderNavTree`, resortiert `nav.pages`, baut die Order-Maps neu (`_rebuildOrderMaps`), ruft `_refreshChapterStats()`. Deckt damit auch Cross-Level-Moves ab; ein umgehängtes Kapitel bekommt seine neue Eltern-Kette im Seitenbaum aufgeklappt (`_expandSidebarChain`), sonst verschwände es unter einem zugeklappten Parent.
- **`_mirrorPageMembershipInRoot(affectedChapterIds)`** — Page-Zugehörigkeit (kapitellos = `chapter_id: null` wie im Server-Shape). Sammelt `chapter_id`/`priority` **rekursiv** über alle Tiefen (Seiten in Sub-Kapiteln müssen mit) und spiegelt sie auf `nav.pages`; rebuildt die `pages`-Arrays der betroffenen Tree-Einträge (`null` = alle Kapitel), dann Solo-Entries, Reorder, Resort, Maps, Stats. **Keine Namen**: ein Move ändert keinen Namen, und ein History-Snapshot trägt die Namen von damals.
- **`_rebuildOrderMaps()`** — delegiert an den Root-Builder `_rebuildTreeOrderMaps` (SSoT). Die Namens-Indexe behalten das **erste** Vorkommen eines Namens (gleichnamige Kapitel sortieren dort ein, wo der Name zuerst auftaucht).
- **`_rebuildSoloEntries()`** — Solo-Tree-Items löschen + frisch nach `soloPages`-Reihenfolge anlegen (`_buildSoloEntry`, Shape muss zu `tree/load.js` passen); `_reorderNavTree` schiebt sie anschliessend vor die Kapitel.
- **`_resortRootPages()`** — `nav.pages` nach Kapitel-DFS-Rang + Page-Position. Kapitellose Seiten zuerst (Rang `-1`).

`_mirrorCreatedChapter`/`_mirrorCreatedPage` (CRUD-Slice) übernehmen die Spiegelung für neu angelegte Items; das Tree-Item eines neuen Kapitels baut `_buildChapterEntry` (Shape wie tree/build.js, `priority` aus dem Server-Feld `position`). Eine Seite in einem Kapitel spiegelt derselbe Root-Helper wie der Seitenbaum ([tree/structure.js](../public/js/book/tree/structure.js)#`_insertCreatedPageIntoTree`: Einsortieren in `nav.pages`, `priority`-Alias, Vorfahren aufklappen, `page:added`); nur die kapitellose legt der Organizer selbst als Solo-Entry an. Neue Kapitel (Top-Level wie Sub-Kapitel) starten **aufgeklappt** — ein zugeklapptes leeres Kapitel hätte keine Seitenliste im DOM und damit kein Drop-Ziel. Ausnahme Buch aus lauter Ein-Abschnitt-Kapiteln (`root._bookUsesSingleSectionChapters()`, gemessen vor dem Anlegen): dort entsteht — für Top-Level- wie Sub-Kapitel, wie im Seitenbaum ([tree/load.js](../public/js/book/tree/load.js)#`createChapter`) — der gleichnamige erste Abschnitt mit (`crud.js#_createTwinSection`), das Kapitel steht zugeklappt als eine Zeile, und der `create-chapter`-Record trägt die `pageId`, damit ein Undo beides zurücknimmt.

## Snapshot-Quelle

`_snapshotFromNav()` baut `workTree`/`soloPages` **aus dem Seitenbaum-Store**, ohne eigenen Server-Fetch: `nav.tree` enthält alle Kapitel jeder Tiefe mit `depth` + `parent_id`, das Nesting ist daraus verlustfrei rekonstruierbar (zwei Pässe — Knoten sammeln, dann über `parent_id` verlinken; die Array-Reihenfolge liefert die Geschwister-Reihenfolge). `depth` wird aus dem rekonstruierten Nesting neu abgeleitet statt dem Store geglaubt.

Ein Erst-Render vor abgeschlossenem `loadPages` liefert einen leeren Snapshot; das anschliessende `pages:loaded` triggert den echten. Echter Server-Resync läuft über `loadPages()` → `pages:loaded` → `_rerender()` (Fehlerpfad von `_runMutation`, `createSubchapter`, Buchwechsel).

## DnD (SortableJS)

Zwei Sortable-Gruppen:

- **`chapter-list`** (Kapitel reordern, eine Liste pro Tiefe): `group: { name: 'chapters', pull: true, put: ['chapters'] }`. Erlaubt Kapitel-Wandern zwischen Levels; Ziel-Validierung (max-depth, kein-eigener-Subtree, kein-self) im `onMove`-Hook `_validateChapterMove`.
- **`page-list`** (eine pro Kapitel + eine für Solo-Seiten): `group: { name: 'pages', pull: true, put: ['pages'] }`. Erlaubt Page-Drops aus jeder anderen page-list.

Der drift-anfällige SortableJS-Kern (Prototype-Patch, Revert, Präzisions-Tuning, x-ignore) liegt geteilt mit der Plot-Werkstatt in [public/js/sortable-dnd.js](../public/js/sortable-dnd.js) — beim Sortable-Versionssprung dort verifizieren. Feature-Spezifisches (Gruppen, Handles, `onMove`-Validierung, Drop-Logik, nested-Tiefen) bleibt im Organizer-`dnd.js`.

`onChoose`/`onUnchoose`: setzen via `markDragIgnore`/`unmarkDragIgnore` (aus dem geteilten Modul) `x-ignore` auf das Drag-Item. Sortable klont das Item als Fallback-Ghost (`cloneNode(true)`) in `<body>`. Ohne `x-ignore` würde Alpines MutationObserver `:value="page.name"` ausserhalb des `x-for`-Scopes evaluieren und „page is not defined" werfen.

**Revert-vor-Mutation (Pflicht).** SortableJS und Alpine `x-for` besitzen dieselben `<li>`/`<div>`-Nodes. Drop-Handler rufen darum **als Erstes** — vor jeder Abbruch-Prüfung (`organizerSaving`, ungültige ID) — `revertSortable(evt)` (geteiltes Modul) — der schiebt den von Sortable physisch verschobenen Node zurück an seinen Ursprungsplatz (Quell-Container, `oldIndex`). Erst danach mutieren sie das Modell (`workTree`/`soloPages`); Alpine rendert die finale Position aus dem Modell. Ohne Revert zeigt nach einem Cross-Container-Move Alpines `key→el`-Map einer anderen `x-for`-Scope weiter auf den verschobenen Node → Orphan/Duplikat-Nodes, driftender DOM, kumulativ falsche Positionen.

`_onChapterDrop`: liest `movedId`/`toParentId`/`targetDepth`/`newIndex` aus dem `evt` (nicht aus dem DOM), revertet, entfernt den Node via `_findChapter` aus seiner Quell-Liste, setzt `parent_id` + rekursiv `depth` (`_setSubtreeDepth`) und splice't ihn an `newIndex` in die Ziel-Liste (`workTree` bei Top-Level, sonst `parent.subchapters`). Persistiert mit `mirror: 'chapters'` — auch bei Cross-Level; bei Container-Wechsel folgt `_reattachSortables()` (die `x-if`-gateten Subchapter-Divs erscheinen/verschwinden).

`_onPageDrop` liest `fromChapId`/`toChapId` aus `dataset.chapterId` der `<ul>`-Wrapper und den Ziel-Index aus `evt.newIndex`, revertet, entfernt Page aus Source-Bucket, setzt neue `chapter_id`, fügt am Ziel-Index ein. Persistiert mit `mirror: 'pages'` + `affectedChapters: [toChapId, fromChapId]` — der Mirror rebuildt nur diese beiden Buckets, greift aber auf jeder Tiefe.

**Zug-Ende** (`_onSortableEnd`, gemeinsames `onEnd` beider Gruppen): ohne `evt.originalEvent` kam das Ende nicht vom Loslassen, sondern aus `destroy()` — dann nur revertieren, nichts speichern.

**Sortable-Options (Präzisions-Tuning):** `_initSortables` spreadet `BASE_SORTABLE_OPTS` aus dem geteilten Modul — `forceFallback: true` (konsistenter Klon-Ghost via `<body>`, umgeht HTML5-DnD-Quirks), `swapThreshold: 0.65` (Swap erst bei 65% Cursor-im-Ziel — Default 1.0 swappt schon bei minimaler Überlappung → Nachbar-Flackern), `invertSwap: true` (stabile Backward-Drops in nested Listen), `fallbackTolerance: 5` (5px-Move bevor Drag startet), `revertOnSpill: true` (Drop ausserhalb gültiger Liste springt zurück), `direction: 'vertical'`. Organizer-Overrides: `emptyInsertThreshold: 8`, `scroll: true` (`scrollSensitivity: 60`, `scrollSpeed: 14`, `bubbleScroll` — Zug über den sichtbaren Ausschnitt hinaus in langen Büchern), Drag-Visuals via eigene Klassen `organizer-ghost`/`organizer-chosen`/`organizer-drag-active` (CSS in `book/buchorganizer.css`).

`patchSortableOnce` (geteiltes Modul) patcht `Sortable.prototype._onDragOver` (v1.15.7): bei `this.el === null` (destroyte Instanz, Alpine `x-for`-Reconciliation läuft parallel) wird no-op statt zu crashen.

`movePageToChapter` (Combobox-Pfad) nutzt dieselbe Mutations-/Persist-Sequenz wie `_onPageDrop`, inkl. History-Push; das Ziel-Kapitel wird samt Vorfahren aufgeklappt (`_openChapterChain`, dieselbe Kette wie `jumpToChapter`) und die Zeile in den sichtbaren Bereich gerollt — in einem zugeklappten Kapitel verschwände der Abschnitt sonst kommentarlos. `promoteChapter`/`demoteChapter` (Icons in der Kopfzeile, Aktionsmenü + Alt+Shift+←/→ im Kapitel-Input) sind die button-getriebenen Pendants zum Chapter-Drop: gleiche Splice-Mutation, `_setSubtreeDepth`, `mirror: 'chapters'`, Reorder-Record, danach `_reattachSortables()`. Bei aktiver Suche sind sie gesperrt (`canPromoteChapter`/`canDemoteChapter` → `false`, Knöpfe disabled): Parent bzw. Vor-Geschwister können herausgefiltert sein. `moveChapterBy`/`movePageBy` (Alt+Shift+↑/↓ im Namensfeld) verschieben ein Kapitel unter seinen Geschwistern bzw. einen Abschnitt innerhalb seines Kapitels um eine Position — dieselbe Sequenz wie der Drop in derselben Liste; am Listenrand no-op, bei aktiver Suche gesperrt.

**Tastatur im Namensfeld** (`view.js#onChapterKey`/`onPageKey`, Alt+Shift+Pfeile wie Listen in Textprogrammen): Tab bleibt Fokuswechsel. Vor dem Umbau übernimmt ein Blur den getippten Namen (die Zeile wandert in eine andere `x-for`-Liste und wird neu erzeugt; ein entferntes Feld feuert kein `blur` mehr), danach steht der Fokus wieder im Namensfeld der verschobenen Zeile.

**Re-Init nur über `_reattachSortables()`.** Jedes `_initSortables()` braucht ein nachfolgendes `_refreshSortableDisabled()`, sonst sind die Instanzen nach einem Re-Init bei aktiver Suche wieder aktiv und Reorder läuft über gefiltertem DOM. `_reattachSortables` bündelt destroy → `$nextTick` → init → disabled und ist der einzige zugelassene Weg (Delete, Move-to-Book, History-Replay, Collapse-Toggle, Such-Toggle nutzen ihn alle).

## Seite in anderes Buch verschieben (`movePageToBook`)

Der Menüeintrag „In anderes Buch" einer Abschnittszeile öffnet ein [Picker-Popover](../DESIGN.md#picker-popover-picker-popover) ausserhalb der Zeilen ([organizer-book-move.html](../public/partials/organizer-book-move.html), `crud.js#openBookMove`; `bookMoveOptions()` = alle zugänglichen Bücher ausser dem aktuellen). Re-Parent unter Beibehaltung der `page_id` über `POST /content/pages/:id/move` (Facade `contentStore.movePage` → `localdb.movePage`, eine Transaction): `pages.book_id`/`chapter_id` umgehängt, seiten-intrinsische Daten ziehen mit (Revisionen/Stats/Lektorat-Befunde/Schreibzeit/Abschnitts-Chat/Page-Share — `book_id` nachgeführt), **buchwelt-bezogene Analyse der Quelle wird gekappt** (Figuren-Erwähnungen/Zeitstrahl-Links/Erst-Erwähnungen/Szenen-+Event-Anker/Figuren-Belege zu Alter, Beruf, Hobby/Erledigt-Hinweise der Ideen/Recherche-Links/Lektorat-Cache; im Zielbuch via Komplettanalyse neu aufgebaut), Integrations-Spiegel (Blog/HubSpot) + Locks/Presence gelöscht. `book_order` beider Bücher heilt der Facade-Wrapper via `ensureTree`/`reconcile` (gleiche Konvention wie create/delete). Editor-Recht auf **beiden** Büchern + fremder Page-Lock blockiert (423). UI: Zielbuch und Bestätigung im selben Popover, die Kappen-Warnung steht darin — keine zweite Rückfrage; danach lokales `_forgetPageLocally` → Root-`_removePageFromTree` (SSoT, dispatcht `page:removed`) — die Seite verlässt dieses Buch, landet im Zielbuch top-level. **Nicht** via Undo/Redo reversibel → History-Clear. Als Ziele bietet `bookMoveOptions()` nur Bücher an, in die der User schreiben darf (`role` owner/editor aus `/content/books`), ohne archivierte — sonst scheiterte der Move erst nach der Bestätigung mit 403. Die geteilte Aktions-Spalte (Sync-Badges + Redaktions-Stufe + Kapitel-Combobox + ⋯-Menü-Knopf) ist SSoT in [public/partials/organizer-page-actions.html](../public/partials/organizer-page-actions.html) (string-Include `<!-- @include organizer-page-actions -->`, 4× geklont über Solo-Liste + 3 Kapitel-Tiefen; aktuelles Kapitel aus `page.chapter_id`).

### Zeilen-Comboboxen (lazy)

Die beiden Comboboxen einer Seitenzeile („Verschieben nach", Redaktions-Stufe) sind **nicht** dauerhaft montiert. Sichtbar ist ein gleich aussehender Platzhalter-Trigger (`.combobox-wrap > .combobox-trigger`, `data-row-combo="<pageId>:<kind>"`); der Klick setzt `activeRowCombo`, ein `x-if` montiert die echte Combobox mit `autoOpen: true`, und ihr `combobox-close`-Event baut sie über `closeRowCombo` wieder ab (Fokus zurück auf den Platzhalter, wenn er in der Combobox lag). Es ist höchstens eine Zeilen-Combobox gleichzeitig montiert. **Why:** jede Combobox ist eine Alpine-Komponente mit zwei globalen Listenern (document-`mousedown`, window-`scroll`) und einem Options-`x-effect`; mehrere pro Zeile hiessen bei mehreren hundert Seiten über tausend Instanzen, und jede Kapitel-Umbenennung liesse alle Options-Effekte neu laufen.

## Undo/Redo

Records (siehe `history.js`):

```
{ kind: 'reorder',         before, after }                  // workstate-Snapshots
{ kind: 'rename-chapter',  id, oldName, newName }
{ kind: 'rename-page',     id, oldName, newName }
{ kind: 'create-chapter',  id, name, pageId }              // pageId: gleichnamiger Erst-Abschnitt im Ein-Abschnitt-Buch, sonst null
{ kind: 'create-page',     id, chapterId, name }
{ kind: 'delete-page',     pageId, name, chapterId, index }
```

`HISTORY_MAX = 10` pro Stack, FIFO-Drop bei Überlauf.

**Reorder-Undo** (`_applyReorderSnapshot`) rebuildet workstate aus dem `before`-Snapshot, ruft `_reattachSortables()` und persistiert dann über den normalen `_persistOrder({ mirror: 'both' })`-Pfad — kein eigener `saveOrder`-Aufruf. Die **Namen** übernimmt er aus dem aktuellen Workstate (`_currentNames`), nicht aus dem Snapshot: eine Umbenennung anderswo (Seitenbaum, Editor, Collab) läuft nicht durch die History und würde sonst lokal zurückgedreht, während der Server den neuen Namen hat. `'both'` läuft beide Mirror-Pfade nacheinander (Chapter-Struktur zuerst, dann Page-Membership über **alle** Kapitel mit aktualisierten Prios), weil ein Snapshot beides enthalten kann. Snapshot-Deep-Clone via `JSON.parse(JSON.stringify(…))` — `structuredClone` wirft auf Alpine-Proxys.

**Create-Undo** löscht das frisch erstellte Kapitel/Seite via `_deleteChapterRaw`/`_deletePageRaw` — **nur solange es leer ist**: die History überlebt das Schliessen der Karte, und ein Strg+Z Stunden später löschte sonst kommentarlos geschriebenen Text. Hat die Seite inzwischen Zeichen (`tokEsts[id].chars`) bzw. das Kapitel Seiten oder Sub-Kapitel, verwirft `_historyStaleReason` die History mit `bookOrganizer.historyHasContent`. **Redo-Stack wird nach einem Create-Undo komplett invalidiert** — beim erneuten Anlegen würde der Server eine neue ID vergeben, andere Records im Redo-Stack referenzieren aber die alten IDs.

**Seiten-Delete ist umkehrbar.** Der Server sichert gelöschte Seiten im Papierkorb (`page_deletions`, [localdb-delete.js](../lib/content-store/backends/localdb-delete.js)). `deletePage` fragt zuerst (Root-`confirmDeletePage`, derselbe Wortlaut wie Seitenbaum und Editor) und setzt erst danach `organizerSaving` — ein offener Dialog sperrt die Karte nicht. Kapitel + Index merkt es **vor** dem Löschen und pusht einen `delete-page`-Record. Undo (`_restoreDeletedPage`) sucht den Papierkorb-Eintrag über die `page_id`, stellt die Seite wieder her (**neue** `page_id`), setzt sie an die alte Stelle, speichert die Reihenfolge und lädt den Store neu (`'reload'`). `_remapPageId` schreibt die alte ID in beiden Stacks auf die neue um (Reorder-Snapshots, Rename/Create, weitere Deletes, `pageId` eines `create-chapter`), sonst würden ältere Records beim Einspielen als veraltet verworfen. Redo (`_redoDeletePage`) löscht erneut ohne Rückfrage und merkt die Position neu.

**Kapitel-Delete und Cross-Book-Move sind nicht reversibel** und rufen `_clearHistory()`. `deleteChapter` verweigert nicht-leere Kapitel (Server: harter DELETE, Seiten/Sub-Kapitel verlören nur die Zuordnung). Das Löschen selbst läuft wie beim Abschnitt über den Root: `_deleteChapterRaw` ruft [tree/structure.js](../public/js/book/tree/structure.js)#`deleteChapterById` (Server-Call, Fehlermeldung, Eltern-`hasChildren`, Indexe, Aufklapp-Zustand, Kapitel-Review-Auswahl, `chapter:removed`) und hält nur `organizerSaving`; den Workstate zieht der `chapter:removed`-Listener nach (vorgemerkt, am Ende nachgeholt).

**Stale-Schutz.** Fremd-Änderungen (Seitenbaum, Collab-Feed, Catch-up) ändern den Bestand an Kapiteln/Seiten, ohne durch die History zu laufen. Vor jedem Einspielen liefert `_historyStaleReason(rec, dir)` `null` oder die Meldung, mit der verworfen wird: Reorder-Snapshot muss exakt dieselben Kapitel-/Seiten-IDs wie der aktuelle Workstate enthalten, Rename/Create-Ziel muss noch existieren (Create zusätzlich leer sein), Delete-Undo verlangt eine fehlende, Delete-Redo eine vorhandene Seite. Passt er nicht, leert der History-Kern ([board-history.js](../public/js/cards/board-history.js)#`_historyStep`) beide Stacks und meldet `reason` über `_historyOnDropped` — statt einen Tree mit fehlenden/toten IDs zu schicken, den der Server ablehnt (Fehlerpfad = voller `loadPages`).

Stack, Deckel (`HISTORY_MAX`), Flight-Schutz und Requeue liegen in diesem geteilten Kern; `history.js` liefert nur Records, Applier und Hooks.

**Scheiternder Record** (`_requeueFailed`, Kern): einmal zurück auf den Stack (Netz-Wackler), beim zweiten Fehlschlag wird die Historie verworfen — ein Record, dessen Ziel serverseitig weg ist (Papierkorb-Eintrag anderswo wiederhergestellt), versperrte sonst bei jedem Strg+Z alle älteren Schritte.

`_inHistoryFlight` blockt parallele Undo/Redo-Calls. `_pushUndo` während eines Replay-Schritts ist no-op (sonst würde der Replay sich selbst in den Stack pushen). Undo/Redo warten zuerst auf laufende Umbenennungen (`_renamesInFlight`, gesetzt von `_trackRename`): ein Klick auf „Rückgängig" blurt das Namensfeld und startet die Umbenennung asynchron — ohne Warten nähme der Undo den vorherigen Record, und der später gepushte Rename-Record leerte den Redo-Stack. Umbenennen setzt bewusst **nicht** `organizerSaving`: der Flag disabled alle Namensfelder, ein Blur durch Klick ins nächste Feld verlöre sofort den Fokus.

`_applyForward` für Reorder spielt das `after`-Snapshot ein. Für Rename ruft es `_doRenameChapter/_doRenamePage` mit `newName`, für Delete `_redoDeletePage`. Create-Forward gibt es nicht — `_pushRedo` wird in `historyUndo` für Create-Records explizit übersprungen.

## View-State

`_recomputeInitialOpenState` (in `view.js`): beim allerersten Snapshot wird `COLLAPSE_THRESHOLD` (8, aus `constants.js`) geprüft. Mehr als 8 Kapitel → alles zu, sonst alles auf. Bei späteren Re-Snapshots bleibt der User-Zustand erhalten, entfernte Kapitel-IDs fallen weg, neue starten **offen** (ein zugeklapptes leeres Kapitel hätte keine Seitenliste und damit kein Drop-Ziel). Ein-Abschnitt-Kapitel starten immer zu.

Ein-Abschnitt-Regel (`isSingleSectionChapter`, `singleSectionName`, `canDeleteChapter`/`deleteChapterTipKey`) misst **am ganzen Kapitel** (`_wholeChapter`), auch wenn das Template bei aktiver Suche die gefilterte Kopie hereinreicht — sonst sähe ein Kapitel, von dessen Abschnitten genau einer trifft, wie ein Ein-Abschnitt-Kapitel aus (ohne Zähler, mit aktivem Löschknopf).

`toggleChapter`/`expandAll`/`collapseAll`/`jumpToChapter` weisen `chapterOpen` jeweils ein **neues Objekt** zu (Alpine-Reaktivität für Object-Props) und rufen `_reattachSortables()` — Aufklappen erzeugt `x-if`-gatete Seiten-/Sub-Kapitel-Listen, die sonst kein Sortable hätten; `expandAll`/`collapseAll` teilen `_setAllChaptersOpen(bool)`.

Suche: Vergleich wie die Seitenbaum-Suche (`searchFold` aus [tree/search.js](../public/js/book/tree/search.js): ohne Gross-/Kleinschreibung, Akzente, ß). Ein Kapitel mit Namens-Treffer bleibt komplett sichtbar (alle Seiten und Sub-Kapitel, als Kontext); ohne Namens-Treffer zeigt es nur passende Seiten und die Sub-Kapitel, in denen etwas passt.

`filteredWorkTree`/`filteredSoloPages` sind **Methoden, keine Getter**. Beim `{...viewMethods}`-Spread in der Facade würden Getter-Definitionen aufgerufen (`this` = POJO, `workTree` = undefined) und das Ergebnis als statisches Property eingefroren. Methoden bleiben durch Spread reaktiv.

`chapterMoveOptions(currentChId)` (Move-Combobox, mit „ohne Kapitel"-Option) und `jumpChapterOptions()` (Sprung-Combobox) sind zwei Aufrufe desselben `_chapterOptions({ exclude })`-Walks. Aufruf im `x-effect` der Combobox — die gelesenen Reactive-Felder (`workTree`, `ch.name`) sind Alpine-getrackt.

## Pflicht-Invarianten

- **Kein `loadPages()` nach erfolgreicher Mutation.** Nur im Error-Path von `_runMutation`.
- **Fremd-Neuaufbau nur über `_requestRerender`** (vorgemerkt während Zug/Speicherung), eigene Mutationen über `_rerender`. Sortables sind während `organizerSaving` gesperrt.
- **Zug-Ende ohne `originalEvent` speichert nicht** (kam aus `destroy()`), revertiert nur.
- **Kein `$watch(nav.tree)`.** Re-Snapshots von aussen kommen nur aus den Fremd-Listenern über `_requestRerender` (siehe Lifecycle).
- **Verlaufsschritte nur fürs Buch, in dem die Mutation begann.** Wer nach einem `await` noch einen Record pusht oder Store-Maps beschreibt, prüft vorher `isSelectedBook(bookId)` (`_finishCreatedChapter`, `deletePage`, `setRedaktion`) — sonst landet der Schritt im frisch geleerten Verlauf des neuen Buchs.
- **`nav.tree` nie global nach `priority` sortieren.** Reihenfolge kommt aus `_reorderNavTree()` (Depth-First aus dem Workstate), neue Items werden an berechneter Position eingefügt. Gilt auch für Nachbar-Features: `insertChapterItem` in [tree/load.js](../public/js/book/tree/load.js).
- **Sortable-Re-Init ausschliesslich über `_reattachSortables()`** — nie `_destroySortables()` + `_initSortables()` von Hand (sonst fehlt `_refreshSortableDisabled`).
- **Page-Membership-Mirror rekursiert über alle Tiefen.** Seiten in Sub-Kapiteln dürfen nicht durchs Raster fallen.
- **Drop-Handler revertieren Sortables DOM-Move zuerst** (`revertSortable(evt)`, geteiltes Modul) — vor jedem Abbruch-`return` —, dann mutieren sie das Modell. Indizes/Parent/Tiefe kommen aus dem `evt`, nicht aus dem DOM — Modell-Indizes aus `old/newDraggableIndex` (zählt nur `draggable`-Treffer; `old/newIndex` zählte die ausgeblendete Leer-Zeile mit), `revertSortable` im DOM-Raum aus `oldIndex`. Alpine bleibt alleiniger DOM-Besitzer.
- **Snapshots via `JSON.parse(JSON.stringify(…))`**, nicht `structuredClone`.
- **Seiten-Delete ist ein History-Record** (Undo über den Papierkorb, neue ID → `_remapPageId`). Kapitel-Delete und Cross-Book-Move clearen die History. Create-Undo nur auf leere Ziele und invalidiert den Redo-Stack. Record, der nicht mehr zum Bestand passt, leert die History vor dem Einspielen (`_historyStaleReason`).
- **Reorder-Replay übernimmt aktuelle Namen**, der Page-Membership-Mirror schreibt keine Namen.
- **Zeilen-Comboboxen nur lazy** (Platzhalter-Trigger + `activeRowCombo`), nie eine echte Combobox pro Zeile dauerhaft montieren.
- **Suche disabled Sortable**, nicht das Suchfeld.
- **`x-ignore` aufs Drag-Item** während des Drags (Alpine-MutationObserver-Schutz).
- **Move-Combobox via `movePageToChapter`** — gleiche Persist-Sequenz wie DnD, kein Direct-Mutate.
- **Nach jedem Server-Await vor dem Spiegeln `assertBook()`** (bzw. `isSelectedBook` in den Rename-Pfaden) — ein Buchwechsel bricht die Mutation still ab.
- **Löschen von Abschnitt und Kapitel nur über die Root-Helfer** (`deletePageById`, `deleteChapterById`), kein eigener Nachbau der Store-Pflege.

## Error-Pfad

`_runMutation`-`catch`:
0. `409 ORDER_CONFLICT` (Order-PUT mit veraltetem `expected_updated_at`, siehe [chapter-hierarchy.md](chapter-hierarchy.md#frontend-buchorganizer)): Hinweis `bookOrganizer.orderConflict`, History leeren, `loadPages({ fresh: true })` — kein Überschreiben. Den Order-PUT schickt ausschliesslich `_saveOrder` (Persist + Papierkorb-Restore), der den Strukturstand mitgibt und aus der Antwort übernimmt. `_saveOrder` wartet vorher laufende Umbenennungen ab (`_renamesInFlight`): ein Kapitel-Rename ist selbst ein Struktur-Write, und der Blur vor einem Ein-/Ausrücken startet ihn parallel zum Order-PUT — ohne Warten liefe dieser in den Konflikt.
0b. Buchwechsel (`assertBook()` wirft): still abbrechen, siehe „Mutationspfad".
1. `setStatus` mit i18n-Key (`bookOrganizer.saveFailed` etc.) + `error.message`.
2. `root.loadPages()` — defensiver Resync, weil Server möglicherweise partiell mutiert ist (z.B. Atomic-PUT fehlgeschlagen, aber DB-Trigger lief schon teilweise).
3. `organizerSaving=false`, `organizerStatus=''` im `finally` (nicht nach Buchwechsel), danach `_flushRerender()` — auch nach 0.

Rename-Pfad ist anders: kein `_runMutation`-Wrapper, sondern direkter `try/catch` in `_doRenameChapter`/`_doRenamePage`. Bei Fehler wird das `<input>`-Element auf den alten Namen zurückgesetzt (`inputEl.value = ch.name`). Den Store spiegelt eine Kapitel-Umbenennung über den Root-Helper `_mirrorChapterRename` ([tree/structure.js](../public/js/book/tree/structure.js)) — derselbe wie der Seitenbaum: Baum-Item, `chapterName` der Abschnitte, Sortier-Indexe; ohne `tree:renamed`-Event, sonst renderte sich die Karte unter dem Fokus neu. Bei Erfolg feuert der Rename selbst `_signalXrefsChanged()` (sonst Aufgabe von `_runMutation`) — der Querverweis-Picker zeigt sonst den alten Titel. Escape im Namensfeld setzt den Wert zurück und blurt; der Blur-Handler sieht dann keinen geänderten Namen.

## Neue Mutation hinzufügen

1. Methode in passenden Slice. Struktur-/Drag-Mutation → `dnd.js`, sonst `crud.js` oder `persist.js`.
2. `_snapshotWorkstate()` vor lokaler Mutation aufrufen (für History-Record).
3. Lokal mutieren (workTree/soloPages in-place).
4. Reorder/Move: `_persistOrder({ mirror, affectedChapters })` — Modus-Tabelle oben. CRUD: `_runMutation(async (assertBook) => { await contentRepo.xxx(); assertBook(); _mirrorXxx(); })`.
5. Bei Erfolg: passenden `_recordXxx`-Helper in `history.js` rufen. Wenn Operation nicht reversibel ist (Kapitel-Delete, Cross-Book-Move): `_clearHistory()`. Vergibt die Umkehrung neue IDs (wie der Papierkorb-Restore), die alten in den Stacks nachziehen (`_remapPageId`).
6. Ändert die Operation Page-Membership → `mirror: 'pages'` + `affectedChapters`; ändert sie Kapitel-Struktur → `mirror: 'chapters'`. `'reload'` nur, wenn der Client den neuen Stand nicht kennt (Inhalt/Stats einer wiederhergestellten Seite).
7. Wenn die Operation DOM-Container umbaut (Kapitel wechselt Ebene, Item verschwindet): `await this._reattachSortables()` am Ende.
8. Bei UI-Pfaden mit nestedem Reassignment (Page in neues Kapitel pushen): `treeCh.pages = [...treeCh.pages, p]` statt `push` — Alpine-Reaktivität.
