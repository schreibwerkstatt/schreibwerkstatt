# Focus-Editor

Vollbild-Schreibmodus **für eine Seite** mit Absatz-/Satz-Spotlight, Typewriter-Scroll und Live-Word-/Char-Counter. Einer von drei unabhängigen Editoren der App; die anderen beiden sind der [Notebook-Editor](notebook-editor.md) (klassischer Einzelseiten-Edit-Modus, auf dem der Focus-Editor als Vollbild-Aufsatz läuft) und der [Bucheditor](book-editor.md) (eigenständige Karte mit Manuskript-Stream über das ganze Buch). Bei Änderungswünschen muss der User immer nennen, welcher Editor gemeint ist (Harte Regel in [CLAUDE.md](../CLAUDE.md)).

Heilige Kuh: jede Änderung an diesem Modul muss dieses Dokument konsultieren. Drift in den Invarianten = sichtbares „Flattern", verlorene Edits oder Phantom-Revisionen im Storage-Backend.

**Stale-Write-Konflikt:** Der Focus-Editor läuft auf der Notebook-Save-Pipeline (`saveEdit`/`quickSave` mit `source: 'focus'`) und erbt damit den **Block-Level-Merge** — kollisionsfreie Edits zweier Geräte mergen still (auch im selben Absatz, solange sie sich auf Wort-Ebene nicht überlappen), echte Kollisionen öffnen das Auflösungs-Modal. Details + Invarianten in [notebook-editor.md → Block-Level-Merge](notebook-editor/konflikte.md#block-level-merge-bei-stale-write-sharedblock-mergejs).

**Remote-Save auf die offene Seite** (anderes Gerät, Collab-Treffer oder Aufwachen des Tabs) geht ebenfalls durch den Notebook-Pfad `_pullRemoteIntoEditor` und landet **im Focus-Container**: unverändert → Remote-Stand übernommen, mit ungespeicherten Änderungen → Block-Merge, eingehängt nur in die geänderten Blöcke (Caret, Auswahl und Knoten unberührter Blöcke bleiben), Kollision → stiller Konflikt-Banner (das Modal öffnet erst der User). Ein Pull während eines Saves oder einer IME-Komposition wird vorgemerkt und danach nachgeholt. Der Autosave-Takt ist der des Notebooks, also auch der kurze Co-Edit-Takt (3 s / 10 s), solange ein anderer User im Abschnitt mitschreibt. Nie nur `originalHtml`/`updated_at` vorrücken lassen — der nächste Autosave schriebe sonst den alten Container-Text unter frischem Stempel und die Remote-Änderung wäre still weg. Details: [notebook-editor.md → Remote-Stand in den offenen Edit holen](notebook-editor/konflikte.md#remote-stand-in-den-offenen-edit-holen-_pullremoteintoeditor-editconflictjs). Gegated: [tests/e2e-app/focus-remote-edit.spec.js](../tests/e2e-app/focus-remote-edit.spec.js).

Code: [public/js/editor/focus.js](../public/js/editor/focus.js) (Facade) → [public/js/editor/focus/](../public/js/editor/focus) (Submodule), [public/js/cards/editor-focus-card.js](../public/js/cards/editor-focus-card.js) (Alpine.data-Sub), [public/css/editor/focus/focus-mode.css](../public/css/editor/focus/focus-mode.css). Tests: vollständige Liste in der [Tests-Tabelle](focus-editor/module-tests.md#tests) unten — `npm run test:focus` fährt davon `focus-editor.spec.js` + die beiden App-Specs (`focus-editor-app.spec.js`, `focus-acceptance-app.spec.js`).

Trigger: Hotkey `Cmd/Ctrl+Shift+E` (überall im Editor; aus Lesemodus → startet Edit + Fokus in einem). Body-Listener in [public/index.html](../public/index.html) routet via `handleFocusHotkey`. Verlassen: **Escape, derselbe Hotkey oder der Verlassen-Knopf im Fokus-Header — alle speichern** (Invariante 16).

Tastengriffe **innerhalb** des Fokusmodus ([listeners.js](../public/js/editor/focus/listeners.js)#`onKey`) — die Liste ist vollständig, ein neuer Griff gehört hierher:

| Griff | Wirkung |
|---|---|
| `Escape` | Speichern + verlassen. Vorrang: laufende Composition (IME, Tote Taste — `e.isComposing`, Escape bricht dort nur die Eingabe ab), offene Popover (Synonym-Picker → schliesst sich selbst und stoppt Escape in der Capture-Phase, das Flag blockt zusätzlich; Figur-Lookup → schliessen), laufender Save → Exit vormerken (Invariante 16) |
| `Cmd/Ctrl+Shift+E` | Speichern + verlassen, dieselbe Vorrang-Regel (laufender Save → vormerken). Erreicht den Exit über **zwei** Listener (Invariante 16) |
| `Cmd/Ctrl+L` | Schreibzeile auf den Anker zurückholen (`_focusUpdateActive(true)`). Vim/emacs-Konvention; der Browser-Default (Adressleiste) wird unterdrückt, weil der User ohnehin im Editor bleiben wollte |
| `Cmd/Ctrl+Z` | Undo — **ein Schritt der eigenen Historie**, nicht der des Browsers (Invariante 19). Hängt am Container (`onHistoryKey`), nicht am Window |
| `Cmd/Ctrl+Shift+Z` · `Cmd/Ctrl+Y` | Redo, gleicher Weg |

Im **Nachrichtenverlauf** (`div.msg-thread`) gelten zusätzlich Enter (Doppel-Enter verlässt bzw. teilt den Verlauf) und Backspace/Delete an Zeilen- und Verlaufsgrenzen — dieselben Handler wie im Notebook; eine Auswahl mit einem Ende im Verlauf löscht `_kbFocusMsgRange` selbst (Backspace/Delete, Überschreiben, Enter), Tab bleibt dort ohne Wirkung ([nachrichtenverlauf.md](nachrichtenverlauf.md#2--eingabe-notebook)).

Backspace/Delete an Blockgrenzen übernimmt der Dispatcher ([notebook/toolbar/keydown.js](../public/js/editor/notebook/toolbar/keydown.js), Focus-Zweig) **an jeder Blockgrenze** selbst — der Browser-Default ist hier schlechter als im Notebook: der aktive Block trägt eine eigene Spotlight-Farbe (`--color-focus-active-text`), Chromium bäckt diesen Unterschied bei jedem Merge als Inline-`style` (Farbe + Schrift) in den angehängten Text, und im `.poem` (`display: contents`, siehe unten) verwirft er beim Zeilen-Merge ganze Verse. Ergebnis ist überall dasselbe wie im Notebook:
- **Wrapper-Grenzen** (Zitat, Gedicht, Liste, Code, Nachrichtenverlauf) und **Checkbox-Liste**: dieselben Handler wie im Notebook (`_kbBlockBoundary`, `_kbTodoDelete`, `_kbMsgThread`).
- **Geschwisterblöcke** — Absatz an Absatz, Zeile an Zeile in Zitat/Gedicht/Liste (`focusMerge`): der Editor hängt den Inhalt selbst an (`mergeBlocksManually`), Caret an der Naht. Trägt die Listenzeile darüber eine Unterliste, landet der Text an deren tiefster letzter Zeile (`deepestLastLine`), nicht hinter der Unterliste. Im Notebook bleibt dieser Fall beim Default, der dort sauber ist.
- **Geschützte Nachbarn** (`protectNeighbour`): eine Tabelle (in beiden Editoren, [tabellen.md](tabellen.md)), dazu **nur hier** Bild und Trennlinie — das Bild steht als gedimmtes Symbol da, die Trennlinie gar nicht, ein Löschen fiele nicht auf. Aus demselben Grund löscht Backspace in einer leeren Bildlegende das Bild nicht (`_kbFigureCaption`). Entfernen geht im Notebook.

Jeder dieser Handler mutiert das DOM von Hand und feuert danach ein `input`, sonst blieben Absatz-Markierung und Undo-Historie stehen (Invarianten 18 + 19). Gegated: [tests/e2e-app/focus-blocks-app.spec.js](../tests/e2e-app/focus-blocks-app.spec.js).

**Geschwister-Merge und geschützte Nachbarn liegen framework-frei in [shared/block-edge.js](../public/js/editor/shared/block-edge.js)** — zwei Konsumenten: die Toolbar ([notebook/toolbar/block-edge.js](../public/js/editor/notebook/toolbar/block-edge.js), Notebook + SPA-Fokusmodus) und der Standalone-Mount ([standalone.js](../public/js/editor/focus/standalone.js)) der nativen Clients, die keine Toolbar laden. Dort macht der Mount Tabellen zusätzlich atomar (`markTablesAtomic` bei Mount, `setPage` und Undo-Restore) und schützt **nur die Tabelle** — Bild und Trennlinie bleiben beim Default, weil die Schalen sie selbst anlegen und zeigen (Android: `insertHr`), Backspace dort also der einzige Löschweg ist. Der Merge lässt Checkbox-Liste und Nachrichtenverlauf beim Browser-Default — deren eigene Handler (`_kbTodoDelete`, `_kbMsgThread`) gibt es nur in der SPA. Gegated in Chromium und WebKit: [tests/e2e/_helpers/focus-standalone-blocks.js](../tests/e2e/_helpers/focus-standalone-blocks.js).

**Darstellung:** `focus-content.css` plättet Formatierungen auf Fliesstext (Überschriften, Zitate, Listen-Einzug, Callouts). Strukturträger bleiben erkennbar: Checkbox-Listen mit Kästchen, Tabellen als schlichte Texttabelle (nie ausgeblendet — sonst löscht eine Auswahl sie unsichtbar), Bilder als gedimmtes Bild-Symbol mit Legende.

Inline-Formatierung (`Cmd/Ctrl+B/I/U`) kommt aus [shared/shortcuts.js](../public/js/editor/shared/shortcuts.js) und ist mit dem Notebook-Editor geteilt — ebenso die Undo/Redo-Griffe (`matchHistoryCommand`, dieselbe SSoT wie `_kbUndoRedo` im Notebook).

## Inhalt

Aufgeteilt nach Themen; nur die Datei öffnen, um die es geht. **Vor jeder Änderung am Modul die Pflicht-Invarianten lesen**; «Invariante N» meint deren Nummern.

- **[Pflicht-Invarianten](focus-editor/invarianten.md)** — gelten zusätzlich zu CLAUDE.md
- **[Zustände, Recenter-Pipeline, Lifecycle](focus-editor/ablauf.md)** — State-Machine · Granularitäten · Recenter-Pipeline · Lifecycle-Sequenzen (Pflichtreihenfolge) · Schreibstelle pro Abschnitt · Auto-`<p>`-Slot · Snapshot-Wiederaufnahme · Counter (Wörter/Zeichen + Tagesdelta) · IME / Mobile-Tastatur / Resize
- **[Submodule und Tests](focus-editor/module-tests.md)** — Submodul-Karte · Tests

## Root vs. Sub: Trampoline-Pattern

Root hält **sichtbare** Flags + Anzeigewerte, Sub hält **Lifecycle-State**. Trennung, weil Templates/CSS/andere Subs nur die Flag brauchen — Listener-Setup, Generation-Counter und RAF gehören zur Card-Lifecycle.

| Wohnt im Root (`focusState` + `shellState`) | Wohnt in Sub (`editorFocusCard`) |
|---|---|
| `focusActive` (bool, Template-Guard, body-class) | `_focusState` (`idle`/`entering`/`active`/`exiting`) |
| `focusGranularity` (`paragraph`/`sentence`/`window-3`/`typewriter-only`) | `_focusGen` (Re-Entry-Guard für async Nachzügler) |
| `focusCountWords` / `focusCountChars` (Live-Anzeige) | `_focusListeners` (ctx mit AbortController, Timer, Pointer-Flag, IO/MO, `visibleBlocks`, `progScroll`, `_marks`, …) |
| `focusCountWordsDelta` / `focusCountCharsDelta` (Tages-Delta) | `_focusRaf` (cancellable RAF-Handle für Recenter) |
| `contentLocale` (Sprache des Textes → Satz-Segmentierung) | `_focusAutoAddedP` (Auto-`<p>`-Slot — Referenz auf Exit-Cleanup) |
|  | `_restoreSnapshot` (Reload-Wiederaufnahme) |

Dirty-/Saving-Zustand hat **kein** Fokus-Pendant: der Focus-Editor läuft auf der Notebook-Save-Pipeline und liest/schreibt `editDirty`/`editSaving` aus `notebookState`. Die IO-getrackten Block-Refs leben ausschliesslich im ctx (`_focusListeners.visibleBlocks`) — ein zweites Feld auf der Karte wäre eine Referenz auf dasselbe Set, die beim Teardown getrennt genullt werden müsste.

Root-Methoden ([editor/focus/trampoline.js](../public/js/editor/focus/trampoline.js)) sind **reine Event-Dispatcher** — sie feuern `editor:focus:{toggle|enter|exit|start-edit}` aufs Window. Sub abonniert in `init()` mit `AbortController`-Signal. Root-Spread (`focusMethods`) bleibt minimal, damit Hot-Reload/HMR keine doppelten Listener anhängt.

## Bewusst nicht aufgeräumt

Damit die Entscheidung nicht jede Session neu diskutiert wird — diese Punkte sind bekannt und bleiben, weil die Regel der stabilisierten Module ([stabilisiert.md](stabilisiert.md)) Änderungen ohne beobachtbares Verhalten ausschliesst und jeder Umbau hier Regressionsrisiko ohne Gegenwert bedeutet:

- Toter Re-Export `isEmptyParagraph` in [dom-blocks.js](../public/js/editor/focus/dom-blocks.js) (Quelle ist `shared/auto-slot.js`).
- `overlapsBand` und `SENTENCE_HL` sind exportiert, aber nur modul-intern genutzt.
- Die Facade [focus.js](../public/js/editor/focus.js) re-exportiert `shouldRecenterOnViewport`, `measureBoxGeometry` und `jumpToTrailingParagraph` nicht — die Unit-Tests importieren sie darum direkt aus dem Submodul.
- Das Invariante-5-Cleanup (`classList.remove` + `removeAttribute('class')` wenn leer) steht handkopiert an vier Stellen.
- Die Buchführung „Block auflösen → reparieren → `_lastBlock` nachziehen" existiert dreifach ([card.js](../public/js/editor/focus/card.js) imeSafe- und Normal-Zweig, [listeners.js](../public/js/editor/focus/listeners.js)#`repairMarksNow`) mit leicht unterschiedlicher null-Behandlung.

## Erweitern (Checkliste)

Neuer Granularitätsmodus, neue Hotkey, neuer Listener-Pfad:
1. Konstante in [constants.js](../public/js/editor/focus/constants.js) oder neues Sub-File anlegen — Submodule sind nach Verantwortung geschnitten (dom/sentence/typewriter/chrome/mirror/storage), nicht nach Reihenfolge.
2. **Neuer Granularitätsmodus:** Wert in `GRANULARITIES` ([chrome.js](../public/js/editor/focus/chrome.js)) ergänzen, CSS-Regel für `.focus-mode--<wert>` in [focus-mode.css](../public/css/editor/focus/focus-mode.css), Verhalten in `applyBlockMarks` ([recenter.js](../public/js/editor/focus/recenter.js)). Eintritt, SPA-`$watch` und `standalone.js#setGranularity` gehen alle über `applyGranularity` und ziehen automatisch mit. Sonstiger neuer Body-Class-Marker: in `markFocusChrome` add, in `unmarkFocusChrome` remove.
    - **Bringt der Modus eine neue Mark-Klasse mit, muss sie `focus-paragraph-`-präfigiert sein.** `stripFocusArtefacts` ([utils/html.js](../public/js/utils/html.js)) räumt am Persistenz-Chokepoint präfix-basiert ab; eine anders benannte Klasse landet im gespeicherten HTML und erzeugt Phantom-Revisionen. `clearAllFocusMarks` ([dom-blocks.js](../public/js/editor/focus/dom-blocks.js)) zählt die Klassen dagegen einzeln auf — dort mit ergänzen.
3. Wenn neuer Listener: ausschliesslich am `ctx.container` oder `window` registrieren mit `{ signal }` in [listeners.js](../public/js/editor/focus/listeners.js). KEIN globaler `window.addEventListener` ohne AbortController.
    - **Neuer Tastengriff:** in die Hotkey-Tabelle oben aufnehmen (sie ist als vollständig deklariert). Griffe, die den Modus **verlassen**, prüfen `isFocusExitBlocked` ([constants.js](../public/js/editor/focus/constants.js)) — und zwar in jedem Pfad, über den sie ankommen (Invariante 16).
4. State-Machine berühren? Generation-Check im async-Body Pflicht (`if (gen !== this._focusGen) return`).
5. CSS für neue Markierungs-Klasse in [focus-mode.css](../public/css/editor/focus/focus-mode.css) — selber `@layer components`, Container-Selektor ist `.focus-editor__content` (entkoppelt von Notebook-Editor / `.page-content-view`).
6. Tests in [tests/unit/editor-focus.test.mjs](../tests/unit/editor-focus.test.mjs) ergänzen (pure Helpers) und ggf. E2E-Case in [tests/e2e/focus-editor.spec.js](../tests/e2e/focus-editor.spec.js).
7. CLAUDE.md „Editor-Modi"-Tabelle prüfen — bei strukturellen Änderungen am Modus-Set Invarianten-Liste updaten.
