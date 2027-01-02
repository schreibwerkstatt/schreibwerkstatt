# Bucheditor

Eigenständiger Editor (kein Modus auf einer Einzelseite): rendert **alle Kapitel + Seiten eines Buchs in Lesereihenfolge** als durchgehenden Manuskript-Stream. Jede Seite ist ein separater `contenteditable`-Block mit eigenem Save-State. Klick aktiviert den Block, Verlassen flusht den Save. Schwesterdokus für die anderen beiden Editoren: [notebook-editor.md](notebook-editor.md) (Einzelseiten-Editor), [focus-editor.md](focus-editor.md) (Vollbild-Schreibmodus). Die drei Editoren sind unabhängige Features — bei Änderungswünschen muss der User immer nennen, welcher Editor gemeint ist (siehe Harte Regel in [CLAUDE.md](../CLAUDE.md)).

Code: [public/js/cards/book-editor-card.js](../public/js/cards/book-editor-card.js) (Alpine.data-Sub, Facade über [cards/book-editor/](../public/js/cards/book-editor)), [public/partials/book-editor.html](../public/partials/book-editor.html), [public/css/editor/book/book-editor.css](../public/css/editor/book/book-editor.css). Server: [routes/book-editor.js](../routes/book-editor.js) (`/book-editor/:book_id/contents` — Server-Side-Aggregation, Batch-Loader; zweiter Konsument ist der Fassungen-Reader als Diff-Basis). Tests: siehe unten.

Trigger: Karten-Toggle aus Palette/Quick-Pills/Seitenbaum-Kopf (`showBookEditorCard`, Feature-Key `bookEditor` in [feature-registry.js](../public/js/cards/feature-registry.js)). Erneuter Toggle bei offener Karte schliesst sie (`onReclick: 'close'` → `closeCard`: Dirty-Blöcke sichert `onHide`, danach Buchübersicht). **Wieder geöffnet auf demselben Buch bleibt sie warm** (`structure.js#_open`): kein Neuaufbau — Blockliste, Scrollposition, Undo-Verläufe und aktiver Abschnitt bleiben; Abschnitte mit neuerem Stempel im Seitenbaum ziehen über `_pullRemoteBlock` nach (`_pullStaleBlocks`, nacheinander). Neu geladen wird bei anderem Buch, nach einem Ladefehler und nach einer Offline-Kopie. Cmd/Ctrl+F im sichtbaren Bucheditor öffnet die Find-Leiste **innerhalb** der Karte (Routing via `book-editor:open-find`-Event aus `editor-find-card`).

**Kommentar-Leiste:** Der Bucheditor zeigt verankerte Share-Link-Leser-Kommentare des ganzen Buchs als rechte Margin-Rail (dritte Layout-Spalte, `.book-editor-layout--comments`); ist das Editor-Pane dafür zu schmal, weicht erst die Outline, dann rückt die Leiste unter den Stream (`commentPaneMode`). Methoden in [public/js/editor/book-editor-comments.js](../public/js/editor/book-editor-comments.js) (in `bookEditorCard` gespreadet), Detail-Doku in [share-link.md](share-link/threads.md#kommentar-leiste-im-bucheditor). Owner springt aus der „Geteilte Links"-Karte für Buch-/Kapitel-Shares hierher (`book-editor:goto-comment`).

## Inhalt

Aufgeteilt nach Themen; nur die Datei öffnen, um die es geht.

- **[Laden, Bearbeiten, Speichern, Konflikte, Offline](book-editor/speichern.md)** — Lifecycle
- **[Gliederung, Suchen/Ersetzen, Undo, Durchlesen, Outline](book-editor/werkzeuge.md)** — Gliederung und Wiederöffnen (book-editor/structure.js) · Find/Replace (innerhalb der Karte) · Undo/Redo · Durchlesen Kapitel für Kapitel · Outline (Sticky-TOC)

## Abgrenzung gegen Notebook-Editor und Focus-Editor

| Eigenschaft | Bucheditor | Notebook-Editor | Focus-Editor |
|---|---|---|---|
| Scope | ganzes Buch (alle Pages sequenziell) | eine Seite | eine Seite (Modus auf Notebook) |
| State-Slot | Card-lokal (kein `editMode`) | `notebookState` ([app-state.js](../public/js/app/app-state.js)) | `focusState` ([app-state.js](../public/js/app/app-state.js)) |
| Aktivierung | Karten-Toggle (`showBookEditorCard`) | `startEdit()` (Edit-Button im Karten-Header) | `enterFocusMode()` (Hotkey Cmd+Shift+E) |
| Container | `[data-book-editor-page]` pro Block | `#editor-card .page-content-view--editing` | `.focus-editor.is-active .page-content-view--editing` |
| Body-Klasse | `.book-editor-page-body` | `.page-content-view` | `.focus-editor__content` |
| Paper-Tokens | `--color-book-editor-bg/-text` | `--color-page-view-bg/-text` | (eigene Paper-Tokens) |
| Save-Trigger | Block-Wechsel / Autosave / Cmd+S (Save-All) | Save-Button / Ctrl+S / Autosave | (vererbt Notebook-Save aus `focusMode ⇒ editMode`) |
| Concurrency | Save-Queue, eine Page parallel | eine Page | eine Page |
| Find/Replace | eigene Find-Bar in der Karte (CSS Custom Highlight, Range-Replace über alle Blöcke) | Finder der Editor-Karte ([editor/find.js](../public/js/editor/find.js), Ersetzen per `insertText`); Kern geteilt: [shared/text-find.js](../public/js/editor/shared/text-find.js) | — |
| Undo/Redo | eigener Verlauf **pro Seite** (`book-editor/history.js`) + Buttons im Kopf | eigener Verlauf pro Edit-Session | derselbe Verlauf wie Notebook |
| Toolbar / Bubble | nein | ja ([editorToolbarCard](../public/js/cards/editor-toolbar-card.js)) | nein (im Fokus deaktiviert) |
| Lektorat-Marks | nein (`stripLektoratMarks` entfernt sie defensiv) | ja (Findings im View, Apply via `applyFindings`) | nein (im Fokus deaktiviert) |

**Keine Modus-Invariante** zwischen Bucheditor und den anderen — er kann nicht parallel zu Notebook/Focus offen sein (Exklusivität via `_closeOtherMainCards`, Eintrag in `EXCLUSIVE_CARDS` der feature-registry).

## Modul-Aufteilung

[book-editor-card.js](../public/js/cards/book-editor-card.js) ist die **Facade** (State, Lifecycle, Laden, Block-Interaktion) und spreadet die Fachteile:

Geteilt mit dem Notebook-Editor: [shared/text-find.js](../public/js/editor/shared/text-find.js) (Match-Suche + Highlight-Paar), [shared/autosave.js](../public/js/editor/shared/autosave.js) (`AUTOSAVE_IDLE_MS`/`AUTOSAVE_MAX_MS` + `createAutosaveTimers`), [shared/html-clean.js](../public/js/editor/shared/html-clean.js) (`stripLektoratMarks`), [shared/save-pipeline.js](../public/js/editor/shared/save-pipeline.js) (`isNoChange`), [shared/page-api.js](../public/js/editor/shared/page-api.js) (`savePage`).

## State (Card-lokal)

| Feld | Bedeutung |
|---|---|
| `blocks: Array` | Render-Liste, gebaut via `buildBlocksFromPages(pages)` aus Server-Response. `kind: 'chapter' \| 'page'`. Page-Block hält `html`/`originalHtml`/`originalUpdatedAt`/`dirty`/`saving`/`saveError`/`conflict`/`savedAt`/`offline`/`draftFailed`/`_rev` |
| `offlineSource` | Stream kam ohne Netz aus dem Content-Cache (`fetchBookContents` → `offline: true`) |
| `activePageId` | Klick-aktivierter Block (nur dieser hat `contenteditable=true`) |
| `saveQueue: number[]` | FIFO, Concurrency 1 |
| `_queueRun` | Promise des laufenden Queue-Durchlaufs — Re-Entry-Guard **und** Await-Punkt für Save-All |
| `saveAllRunning` / `saveAllIds` | Save-All-Lauf + seine Page-IDs; `saveAllTotal`/`saveAllDone` sind daraus abgeleitete Getter |
| `dirtyCount` / `savingCount` | **Getter** über `blocks` (nicht handgepflegt) — Header-Badge und `beforeunload`-Schutz |
| `_autosave` / `_savedFlash` | `createAutosaveTimers` (Idle 60 s / Max 120 s pro pageId) bzw. `createTimerBag` (nullt `savedAt` nach 4 s) |
| `_loadToken` | Re-Entry-Guard: verwirft Responses überholter `_load`-Läufe |
| `_switching` / `_switchRuns` | Buch-/Ansichtswechsel sichert gerade (`_resetSession`) — `_canEdit()` ist dann `false`, kein Block aktivierbar, kein Replace. Die Sperre fällt, wenn der letzte laufende Wechsel fertig ist (Zähler `_switchRuns`), nicht am Lade-Token: ein `_load` dazwischen (Karte wieder geöffnet, `card:refresh`) überholt den Token, ist aber kein Wechsel |
| `_loadedBookId` / `_chapters` / `_structureComparable` / `structureStale` | Gliederung des geladenen Streams (Buch, Kapitel-Liste der Lade-Antwort), ob sie mit dem Seitenbaum vergleichbar ist (nicht bei Offline-Kopie oder fehlenden Abschnitten) und ob der Baum inzwischen abweicht |
| `_lastInputAt` / `_conflictDeferTimer` | letzte Eingabe im aktiven Block bzw. Timer des wartenden Konflikt-Modals (siehe Block-Level-Merge, `collision`) |
| `_diagramObserver` | `IntersectionObserver`, der Diagramme inaktiver Blöcke erst nahe dem Sichtbereich rendert |
| `_findAnchor` | Caret beim Öffnen der Suche — Startpunkt für den ersten Treffer |
| `_findRefreshTimer` | Treffer nach Änderungen von aussen nachziehen (`_scheduleFindRefresh`, siehe Find/Replace) |
| `_memos` | Memo-Cache (`_memo(key, deps, fn)` aus [card-memo.js](../public/js/cards/card-memo.js)) für `outlineNodes` + Block-Index |
| `findOpen/Term/Replace/CaseSensitive/WholeWord/NameForms/Matches/Index` | Find/Replace-State |
| `replacePreview`, `selectedIds`, `listWindowSizes`, `_pendingReplacePreview` | Vorschau vor «Alle ersetzen» samt Auswahl und Fenster (`replacePreviewState`, im Session-State) |
| `visiblePageId` / `collapsedChapters` / `outlineOpen` | Outline / TOC (klebende Spalte) |
| `outlinePinnedPageId` | per Klick im Inhaltsverzeichnis angesprungener Abschnitt: bleibt markiert bis zur nächsten eigenen Eingabe (Rad, Touch, Taste, Maustaste) — ein kurzer letzter Abschnitt erreicht die Oberkante nie, der Vorgänger gewänne sonst die Markierung |
| `_outlineObserver` | `IntersectionObserver` für Active-Outline-Item |
| `_histories` / `_histTick` | Undo-Verläufe `Map<pageId, createEditHistory>` bzw. Reaktivitäts-Zähler für `bookEditorCanUndo/-Redo` (der Kern ist framework-frei). Verworfen bei `_load`, `_resetSession`, `destroy`; pro Seite bei „Server-Fassung übernehmen" |

Reset-Quelle: `sessionState()` ist **eine** Deklaration für Initial-State **und** `resetState` des Lifecycles ([card-lifecycle.js](../public/js/cards/card-lifecycle.js) akzeptiert dafür eine Factory) — `book:changed`/`view:reset` resetten den State und laden neu. Nicht im Reset: Präferenzen, die über den Buchwechsel gelten (`outlineOpen`, `findCaseSensitive`/`-WholeWord`, `bookEditorFullscreen`).

## Schreibzeit

Die Karte meldet dem Root `bookEditorWriting` = Karte offen **und** ein Abschnitt aktiviert (`activePageId`). Der Schreibzeit-Zähler ([book/writing-time.js](../public/js/book/writing-time.js)) zählt damit wie im Notebook- und Focus-Editor, mit einem Unterschied: im Bucheditor gilt nur Taste/Klick/Eingabe als Aktivität, kein Scrollen — der ganze Manuskript-Stream ist offen, Durchscrollen ist Lesen. `destroy()` setzt das Flag zurück.

## Pflicht-Invarianten

1. **Bucheditor ist **kein** Modus auf einer Seite.** `editMode`/`focusActive` werden **nie** vom Bucheditor gesetzt. Wer eine Cross-Editor-Funktion einbaut, prüft das per Feature-Flag explizit, statt am Modus-State zu hängen.
2. **`activeBlock` ist exklusiv.** Nur der Block mit `activePageId` ist `contenteditable=true`. Andere `contenteditable=false` — sonst Caret-Jumps + Multi-Block-Selections beim Drag.
3. **`_maybeRehydrate` darf nicht auf den aktiven Block schreiben.** DOM gehört dort dem User; ein Re-Render mit `block.html` würde Caret + Selektion killen.
4. **`_rev` nur bei externen Mutationen inkrementieren** (Conflict-Take-Remote, künftige Reload-Patches). Eigene Input-Events updaten `block.html`, aber **nicht** `_rev` — sonst Re-Hydrate-Schleife gegen den eigenen Tipp-Stream.
5. **`stripLektoratMarks` Pflicht vor jedem PUT** — der geteilte Save-Cleaner aus [shared/html-clean.js](../public/js/editor/shared/html-clean.js), keine editor-eigene Variante. Lektorat-/Chat-Marks und LanguageTool-UI haben im gespeicherten HTML nichts zu suchen; im Bucheditor ist der Cleaner defensiv (normalerweise no-op), aber eine schwächere Kopie driftet garantiert gegen den Notebook-Pfad.
6. **Pre-Conflict-Check mit `checkPageConflict` aus [editor/shared/page-conflict.js](../public/js/editor/shared/page-conflict.js)** — keine eigene Conflict-Logik. Stale-Write-Schutz ist app-weit eine Quelle. Die Pruefung liegt unter `shared/`, weil „hat jemand anderes seit meinem Snapshot geschrieben?" eine Eigenschaft der SEITE ist, nicht eines Editors; sie **nicht** wieder ueber die Root-Trampoline aus der Notebook-Karte holen — dann haenge der Stale-Schutz des Bucheditors daran, dass eine fremde Karte gemountet ist. Denselben Weg geht der Konflikt-Wortlaut (Geraet vs. User): [editor/shared/conflict-text.js](../public/js/editor/shared/conflict-text.js), Varianten `bookHint`/`bookBanner`/`bookStatus`. Ebenso der Merge: Engine, Block-IDs, Caret-Erhalt und Diff-Ansicht kommen aus `editor/shared/` (block-merge, block-ids, block-caret, conflict-diff); nur die Glue (welcher Block, welches Modal) liegt in [book-editor/conflict.js](../public/js/cards/book-editor/conflict.js).
7. **`isEmptyManuscript(...)` blockt den Save** (kein Text und kein Bild/Tabelle/Trenner). Leer-Block beim Verlassen darf die Seite nicht löschen; User sieht `bookEditor.emptyAbort`, Dirty-Flag bleibt. Leer gespeichert wird nur nach ausdrücklicher Bestätigung am Block («Leer speichern»), und nur für den bestätigten Stand.
8. **Save-Queue ist sequenziell.** Concurrency > 1 würde gegen das Stale-Schutz-Modell (`checkPageConflict` pro Save) laufen — der zweite Save weiss nicht, dass der erste das `updated_at` schon bewegt hat.
9. **Dirty-Flag überlebt den laufenden Save.** `applySaveOutcome` setzt `dirty` nur zurück, wenn `block.html` noch dem Snapshot vom Save-Start entspricht. Wer während des PUT weitertippt, würde sonst sein Dirty-Flag verlieren: der nachlaufende Autosave prallt an `_enqueueSave`s `!block.dirty` ab, der Block-Wechsel speichert ebenfalls nicht — die Zeichen sind still weg.
10. **`dirtyCount`/`savingCount` sind abgeleitete Getter**, keine handgepflegten Zähler. Inkrement/Dekrement über sechs Pfade driftet; `Math.max(0, …)`-Pflaster sind das Symptom, nicht die Lösung.
11. **Warnung beim Neuladen nur bei `_hasUnsaved()`**, gemeldet über `registerUnsaved` ([unsaved.js](../public/js/unsaved.js)), kein eigener `beforeunload`. Sonst Browser-Spam.
12. **Eigene Body-Tokens** (`--color-book-editor-bg/-text`) — kein Reuse der Notebook-Tokens (`--color-page-view-bg/-text`). Visuell entkoppelt vom Tagebuch-Sheet.
13. **Body-Styling ist eigenständig** — kein `--notebook-line`-Liniengitter, kein `repeating-linear-gradient` mit `--color-notebook-rule`. Bucheditor ist Manuskript-Stream, nicht Notebook-Sheet.
14. **Cross-Karten-Aufrufer respektieren** `window.__app` — der Bucheditor liest `app._syncPageStatsAfterSave`/`app.t`/`app.setStatus`. Diese Methoden gehören dem Root. Keine eigenen Duplikate. Was editor-agnostisch ist (Konflikt-Pruefung, Konflikt-Wortlaut, Autosave-Timing), wird dagegen aus `editor/shared/` **importiert** statt am Root abgegriffen.
15. **DOM-Lookups über `$root`, nie `$el`.** In einer aus einem Template-Handler gerufenen Methode ist `$el` das auslösende Element — ein Lookup findet dann nichts, ohne einen Fehler zu werfen (Block bekommt keinen Fokus, Find findet keine Blöcke). Wo kein `this` greifbar ist (Kommentar-Glue), beginnt der Selektor mit `.card--bookeditor`: `.book-editor-stream` trägt auch der Fassungen-Reader.
16. **Undo-Snapshots nur vom aktiven Block oder aus `block.html`.** `getRoot` des Verlaufs liefert für inaktive Seiten `null`; nur `_historyRecordInactive` legt kurz einen losgelösten Container aus `block.html` vor. Inaktive Blöcke tragen Anzeige-Artefakte (Mermaid-SVG, Nummern-Badges), die ein Restore sonst ins Manuskript trüge. Aus demselben Grund übernimmt `_onBlockInput` nur Events des aktiven Blocks.
17. **Der Titel-Kopf steht ausserhalb von `.book-editor-page-body`** und trägt weder `data-book-editor-page` noch `data-bid`. Er ist Metadata (`page_headline`), kein Text: im Body landete er in `block.html`, im Dirty-Vergleich, im Undo-Verlauf und in Find/Replace — und über den Seiten-Save in `pages.content`, wo er als Prosa zählte. Sein Speicherweg bewegt `pages.updated_at` nicht, Save-Queue und Konflikt-Schutz sehen ihn nicht. Leere Felder stehen nur am aktiven Beitrag. **Zwei Stände je Feld:** `heads` ist der vom Server bestätigte, `headInputs` (`'pageId|feld'`) die eigene Eingabe, solange sie nicht bestätigt ist (getippt, Save läuft oder scheiterte); das Feld bindet `headFieldValue` (Eingabe vor Server-Stand). Ohne sie setzte jede Antwort, die `heads` neu zuweist, alle Felder auf den Server-Stand zurück — auch das, in dem nach einem Tab gerade getippt wird. Scheitert der Save, bleibt die Eingabe offen: sichtbar auch am inaktiven Beitrag, für `beforeunload` gemeldet; das nächste Verlassen, Cmd+S und der Buchwechsel versuchen es erneut. Was auch der Wechsel nicht loswird, wartet je Buch und steht beim nächsten Öffnen wieder im Feld (`_headKeep`/`_headRestore`).
18. **Ungespeichert heisst lokal gesichert.** Jeder Weg, der `dirty` setzt oder räumt oder die Basis eines Blocks verschiebt, endet im Entwurf ([book-editor/drafts.js](../public/js/cards/book-editor/drafts.js)): `_markBlockDirty` plant ihn, Save-Erfolg und «Server-Version übernehmen» räumen ihn über `_writeBlockDraft`, stiller Merge (`_mergeStaleBlock`), Auflösung im Modal (`conflictUiSubmit`) und Überschreiben (`resolveConflictOverwrite`) schreiben ihn auf der neuen Basis nach. Ein Entwurf wird nur **mit seiner Basis** wiederhergestellt, nie als neuer Stand auf die Server-Basis gesetzt. Geräumt wird nur der eigene oder übernommene Entwurf (`clearDraftIfWriter`); beim Teil-Save trägt er den Stempel vor der Kollision.

## Erweitern (Checkliste)

Neue Aktion / neuer Block-Typ / neuer Find-Modus:
1. Aktion am Block-Header (Save/Conflict-Buttons) → in [public/partials/book-editor.html](../public/partials/book-editor.html); Handler ins passende Submodul (Save-nah → [book-editor/save.js](../public/js/cards/book-editor/save.js)), sonst in die Facade. Keine Toolbar-Bubble — die gehört zum Notebook-Editor.
2. Neuer Block-Typ (z.B. Trennlinie zwischen Büchern): `buildBlocksFromPages` ergänzen + Unit-Test in [book-editor-blocks.test.mjs](../tests/unit/book-editor-blocks.test.mjs).
3. Find-Modus (Regex, Akzent-Faltung; vorhanden: `nameForms` nur im Bucheditor): `collectMatches` in [shared/text-find.js](../public/js/editor/shared/text-find.js) erweitern — **das trifft beide Editoren**, Notebook-Finder mitdenken und [text-find.test.mjs](../tests/unit/text-find.test.mjs) ergänzen. Highlight bleibt über `_refreshFindHighlights`.
4. Save-Pfad anfassen: Pflicht `stripLektoratMarks` + `isNoChange` + `checkPageConflict` (shared/page-conflict) + `savePage` (shared/page-api). Niemals direkt `fetch('/content/pages/...')`.
5. Neuer Block-Zustand: **nur** `blockStatus` erweitern — `blockStatusLine`, die CSS-Klasse am Block und `outlinePageStatus` hängen daran. Keine parallele Ableitung aufmachen.
6. CSS für neue Marker-Klasse: in [public/css/editor/book/book-editor.css](../public/css/editor/book/book-editor.css), Layer `components`. Karten-Akzent ist Sepia (`--card-accent`), Body-Tokens `--color-book-editor-bg/-text`.
7. CSS für **Inhalts**-Blöcke des Seiten-HTML (Listen, Checkbox-Listen, Bilder/Figuren, Tabellen, Trenner inkl. `hr.pagebreak`, Code, Gedichte, Callouts): **nicht** hier, sondern in der geteilten SSoT [public/css/components/manuscript-content.css](../public/css/components/manuscript-content.css). Der Bucheditor rendert dasselbe gespeicherte HTML wie Notebook-Leseansicht und Share-Reader — was nur hier landet, fehlt den beiden anderen. `book-editor.css` behält nur die Stream-Abweichungen (Zitat-Einzug, Absatzmodell), `book-editor-structure.css` die der Überschriften (nie grösser als der Abschnittstitel).
8. CLAUDE.md „Vertiefende Dokus" zeigt auf diese Datei — bei strukturellen Änderungen (neuer Modus, neue Invariante) hier ergänzen.
