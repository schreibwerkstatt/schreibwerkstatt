# Focus-Editor: Zustände, Recenter-Pipeline, Lifecycle

Teil von [Focus-Editor](../focus-editor.md).

«Invariante N» meint die Nummern in den [Pflicht-Invarianten](invarianten.md).

## State-Machine

```
idle ──enterFocusMode──▶ entering ──$nextTick──▶ active ──exitFocusMode──▶ exiting ──await save──▶ idle
                            │                       │                          │
                            └───install fails───▶ idle                         └── Re-Entry blockt (Generation-Check)
```

- **Re-Entry-Guard:** Jeder `enter`/`exit`-Aufruf erhöht `_focusGen`. Async-Nachzügler (RAFs, `await quickSave`) prüfen `gen !== this._focusGen` → no-op. Schneller exit→enter→exit-Cycle hinterlässt keinen Geisterstand.
- **Doppel-Trigger im `entering`/`exiting`:** `enterFocusMode` und `exitFocusMode` ignorieren beide Übergänge (`_focusState` ≠ `idle` bzw. ≠ `active`) — kein Double-Enter, kein Halt-im-Halbgang.
- **`enterFocusMode` Pflicht-Sequenz** ([card.js](../../public/js/editor/focus/card.js)): `_flushDraftSaveNow` → body-class + `.is-active` → `mirrorToFocus` + `collapseSoftNewlines` → `focusActive=true` → `$nextTick` → `_focusInstall` → `_focusUpdateActive(true)` → `writeFocusSnapshot`. Fehler im Install → `_focusTeardown` + Snapshot-clear + Flag zurück, State zurück auf `idle`.
- **`exitFocusMode` Pflicht-Sequenz** ([card.js](../../public/js/editor/focus/card.js)): Auto-`<p>` abräumen → `await quickSave` (wenn dirty) → `_focusTeardown` → Snapshot-clear → `mirrorToNormal` → body-classes weg → `--focus-vh*` zurück → restliche `.focus-paragraph-*`-Klassen + Custom-Highlight aufräumen → wenn clean: `editMode=false` + Autosave/Counter/OnlineRetry abreissen → `_syncPageStatsAfterSave` + `updatePageView` (idempotent zu Save-Pfad) → im `finally`, nach `unmarkFocusChrome`: Fokus-Container leeren, **nur** wenn `mirrorToNormal` tatsächlich zurückgespiegelt hat (ohne Normal-Container — Harness, Standalone-Schale — bleibt er stehen, sonst wäre er die einzige Kopie). Reihenfolge ist Pflicht: Cleanup VOR `editMode=false`, sonst rufen Autosave-Teardown auf bereits genullten Refs.
- **Kein Fenster mit veraltetem Fokus-Container.** Der Spiegel läuft synchron VOR `focusActive=true`, im selben Task wie das Umschalten: sobald `.is-active` + `focusActive` stehen, liefert der Smart-Switch ([shared/active-editor.js](../../public/js/editor/shared/active-editor.js)) den Fokus-Container an jeden Leser (Autosave-Timer, `quickSave`, Pull-Antwort, Tab-Bus). Läge der Spiegel erst im `$nextTick`, läse ein Save in diesem Fenster einen leeren Container oder den der letzten Sitzung (womöglich eines anderen Abschnitts) und schriebe ihn in den aktuellen. Das Leeren beim Exit ist die zweite Hälfte: kein Klon einer alten Sitzung bleibt liegen. Gegated: [tests/e2e-app/focus-editor-app.spec.js](../../tests/e2e-app/focus-editor-app.spec.js) („Eintritt: der aktive Container …", „Austritt: der Fokus-Container wird geleert …"; Eintritt mutationsgeprüft: Spiegel zurück in den `$nextTick` → rot).
- **Der Exit hat ein `finally`-Sicherheitsnetz** (Invariante 15). Ohne es sperrt ein geworfener Cleanup-Schritt den Editor bis zum Reload.

## Granularitäten

`focusGranularity` lebt im Root (`shellState`) und ist **live umschaltbar** ohne exit/enter. Der `$watch` der SPA-Karte ([editor-focus-card.js](../../public/js/cards/editor-focus-card.js)) ist nur der Alpine-Trigger; die Umschaltung selbst macht `applyFocusGranularity` ([card.js](../../public/js/editor/focus/card.js)) → `applyGranularity` ([chrome.js](../../public/js/editor/focus/chrome.js)) + Re-Render. Fremde Schalen gehen über denselben Weg (`standalone.js#setGranularity`).

| Wert | Was passiert |
|---|---|
| `paragraph` (default) | Aktiver Block hell, alle anderen via `:not(.focus-paragraph-active)` opacity 0.5 |
| `sentence` | Plus: aktiver Satz im aktiven Block hell, restliche Sätze via `::highlight(focus-sentence-dim)` (CSS Custom Highlight, kein DOM-Diff). **Teurer Pfad** — Range-Iteration via TreeWalker; nur bei Block/Granularity-Wechsel oder bei `sentence`-Live-Update. Segmentiert in der Sprache aus `contentLocale` (editor-host-Vertrag) — `Intl.Segmenter` kennt pro Sprache eigene Abkürzungsregeln |

**Satz-Zuordnung am Caret** ([sentence.js](../../public/js/editor/focus/sentence.js) `findSentenceAtCaret`) — zwei Regeln, beide aus dem Löschen-Verhalten hergeleitet:
- **Caret-Offset auch aus Element-Containern.** Der Caret-Container ist nicht immer ein Textknoten: nach dem Leeren eines Absatzes, direkt nach einem `<br>` und unmittelbar nach einem Merge setzt Chromium ihn aufs Element, `startOffset` ist dann ein **Kindknoten-Index**. Eine reine Textknoten-Suche findet den Container nie und fiele auf Offset 0 zurück → aktiv wäre der erste Satz, obwohl der Caret im letzten steht (Spotlight sprang beim Löschen an den Absatzanfang).
- **Satz-Intervalle sind halboffen `[start, end)`.** Sitzt der Caret exakt auf einer Grenze, gewinnt der Satz, der dort **beginnt**. Der Segmenter schlägt den Trennraum dem Vorgänger zu — mit `<= end` galt nach jedem getippten Punkt-plus-Leerzeichen noch der abgeschlossene Satz als aktiv, und beim Rückwärtslöschen über eine Grenze sprang das Spotlight einen Satz zurück. Nur hinter dem letzten Satz (Blockende, Trailing-Whitespace) greift weiterhin der Last-Range-Fallback.
| `window-3` | Aktiver + direkter Vorgänger + direkter Nachfolger (`.focus-paragraph-near`) hell |
| `typewriter-only` | Keine Block-Markierung, alle Blöcke hell. Nur Caret-Scroll bleibt |

`_focusUpdateActive` ([card.js](../../public/js/editor/focus/card.js)) hat einen **Short-Circuit-Cache** (`ctx._lastBlock` / `ctx._lastGranularity`): bleibt der aktive Block beim Tippen gleich, entfällt die Neuberechnung des Sentence-Highlights (ausser bei `opts.force`, siehe `compositionend`). Die Block-Marks (`applyBlockMarks`) laufen trotzdem jeden Tick — die Setter sind idempotent und der unbedingte Aufruf ist die Ghost-Klassen-Defense.

**Struktur-Repair synchron im `input`-Handler** ([listeners.js](../../public/js/editor/focus/listeners.js) `onInput` → `repairMarksNow`): jedes `input`-Event prüft **im selben Task, vor dem Paint**, ob die Block-Markierung noch stimmt (`blockMarksIntact`), und korrigiert sie nur dann (`repairBlockMarks` + `ctx._lastBlock` nachziehen) — NICHT erst im RAF einen Frame später. Zwei Strukturwechsel brauchen das:

- **Split** (`insertParagraph`/`insertLineBreak`): Chromium kopiert die `.focus-paragraph-active`-Klasse auf beide `<p>` → kurz leuchten zwei Absätze.
- **Merge/Löschen** (`deleteContentBackward` & Co., auch `insertCompositionText` beim Wort-Ersatz): Backspace am Absatzanfang zieht den markierten `<p>` aus dem DOM → **kein** Element trägt die Klasse mehr → die Dim-Regel greift für den ganzen Text.

**Why repair-only statt unbedingt setzen:** der Ist-Soll-Vergleich macht den Aufruf im Normalfall (Tippen im selben Block) zum reinen Lesevorgang — keine Klassen-Mutation, kein Style-Recalc pro Keystroke — und erlaubt denselben Pfad **während einer Composition** (siehe IME-Abschnitt). **Why nicht auf inputTypes gefiltert:** Android-IMEs ersetzen ganze Wörter über `insertCompositionText`, Undo/Redo und Paste bauen ebenfalls Blöcke um; eine Whitelist wäre systematisch unvollständig. **Why nicht im `beforeinput` clearen:** das vermied zwar den Doppelflash, erzeugte aber einen **Dim-Flash** — für einen Frame ist nichts aktiv → der ganze sichtbare Text snappt auf `opacity 0.35` und zurück (die Dim-Regel snappt bewusst ohne Transition).

## Recenter-Pipeline

### Zielverhalten (Typewriter)

**Die Schreibzeile ruht auf dem Anker.** Schreibzeile = die visuelle Zeile, in der der Caret sitzt. Anker = `typewriterAnchor` × Höhe des **sichtbaren** Bereichs (Default `0.5` → Bildschirmmitte). Die Position ist über die ganze Seite konstant — erster Absatz, Mitte, letzter Absatz gleich. Beim Schreiben wandert der Text unter der Zeile nach oben, nicht die Zeile im Bild.

- **Anker-Knopf `typewriterAnchor`**: Root-`shellState` ([app-state.js](../../public/js/app/app-state.js), Default `0.5`) und Teil des editor-host-Vertrags ([shared/editor-host.js](../../public/js/editor/shared/editor-host.js)) — eine fremde Schale (Mac-Client via [standalone.js](../../public/js/editor/focus/standalone.js)) setzt ihn beim Bootstrap. Kein SPA-UI-Setting. `0` = oberer Rand, `0.5` = Mitte, `0.33` = oberes Drittel; ungültig/fehlend → `0.5` (`normAnchorRatio` in [typewriter.js](../../public/js/editor/focus/typewriter.js)). **Der Anker ist auch eine Layout-Grösse:** `markFocusChrome` publiziert ihn beim Eintritt als `--focus-anchor` auf `:root`, die Kopf-/Tail-Puffer in [focus-mode.css](../../public/css/editor/focus/focus-mode.css) rechnen damit (Invariante 9). Ein in CSS hartcodierter Puffer klemmte jeden Anker ≠ 0.5 an Seitenanfang/-ende.
- **Seitenanfang und Seitenende sind keine Ausnahme**: die Puffer-Formeln (Invariante 9) sind so gesetzt, dass auch die erste und die letzte Zeile den Anker erreichen — auf jeder Viewport-Breite und für jeden Anker. Klemmt es dort, ist der Puffer falsch, nicht der Typewriter. Wer mobil weniger Leerraum über dem ersten Absatz will, senkt den **Anker**, nicht den Puffer.
- **Der Eintritt positioniert mit derselben Geometrie**: `_focusInstall` holt den Schreib-Slot per `scrollEntryTargetToAnchor` (= `typewriterScroll` mit Schwelle 0) auf den Anker. `jumpToTrailingParagraph` scrollt selbst **nicht** — ein `scrollIntoView({block:'center'})` dort wäre eine zweite Definition von „Zeile in die Mitte" (Box-Mitte statt Bildschirm-Anker) und beim ersten Tastendruck als Sprung sichtbar.

**Abschliessende Liste der Fälle, in denen die Zeile bewusst nicht auf den Anker gezogen wird** — alles andere ist ein Bug:

1. **Unter der Schwelle** `max(16px, line-height × 0.5)`: Tippen innerhalb derselben Zeile scrollt nicht (Jitter-Filter, Details unten).
2. **Klick-Schonfrist** `POINTER_GRACE_MS`: der Caret sitzt, wo der User hingeklickt hat.
3. **Aktive Textmarkierung**: kein Recenter, solange eine Auswahl offen ist.
4. **Lese-Scroll** (`preferCenter`): Spotlight folgt dem Viewport-Center, Typewriter-Scroll läuft gar nicht.
5. **Kein Caret-Rect ermittelbar**: Scroll bleibt aus statt auf die Block-Mitte auszuweichen (Invariante 14).
6. **Laufende IME-Composition**, solange die Caret-Zeile sichtbar bleibt (`imeSafe`, Details unten).

### Ablauf

Trigger feuern `_focusUpdateActive(scroll: boolean)`. Recenter passiert in einem **gecancelten RAF** — Burst-Inputs (Paste, Auto-Korrektur, IME) kollabieren auf einen Frame.

```
selectionchange / input / scroll / focus → _focusUpdateActive(…)
                                              │
                                       cancelAnimationFrame(_focusRaf)
                                              │
                                              ▼
                              ┌──── RAF-Body (try/catch) ────┐
                              │ 1. Generation-Check          │
                              │ 2. Block aus Caret-Anchor    │
                              │    (Fallback: Viewport-Center│
                              │    via IO-Set / QSA;         │
                              │    preferCenter → direkt     │
                              │    Viewport-Center)          │
                              │ 3. setActiveBlock + nearBlocks│
                              │    (Cache-Short-Circuit)     │
                              │ 4. Sentence-Highlight        │
                              │ 5. Typewriter-Scroll wenn:   │
                              │    scroll && block && !sel   │
                              └──────────────────────────────┘
```

- **Hervorhebung übersteht Löschen, Merge und transiente `block === null`-Ticks** — vier Schutzschichten gegen das „Hervorhebung verschwindet"-Phänomen (Caret sitzt nach Merge/Voll-Löschen kurz direkt auf dem Container → `findBlockFromNode` = null; oder der markierte Block ist mit der Löschung ganz aus dem DOM geflogen):
  1. **QSA-Fallback in [findBlockAtViewportCenter](../../public/js/editor/focus/dom-blocks.js)**: liefert der bevorzugte IO-Pool (`visibleBlocks`) `null` (alle getrackten Blöcke transient Höhe 0 / abgehängt), wird auf den vollständigen `querySelectorAll`-Scan zurückgefallen, statt aufzugeben.
  2. **`_lastBlock`-Beibehaltung in [resolveActiveBlock](../../public/js/editor/focus/recenter.js)**: ist `block` trotz Fallback `null` (paragraph/window-3/sentence), wird der vorige aktive Block beibehalten, solange er noch im Container hängt (`container.contains`). Der nächste echte Tick reconciliiert. **Greift nicht bei `typewriter-only`** (dort ist nie ein Block aktiv) und **nicht nach Blur** — `onBlur` setzt `ctx._lastBlock=null` und clear't bewusst, der absichtliche Blur-Clear bleibt also erhalten.
  3. **Synchroner Repair im `input`-Handler** (siehe „Struktur-Repair" oben): fängt den Fall, in dem der markierte Block mit der Löschung verschwunden ist — noch vor dem Paint, also ohne sichtbaren Frame ohne Hervorhebung.
  4. **Repair auch während laufender Composition** (siehe IME-Abschnitt): sonst bliebe die Hervorhebung auf Android bis zum `compositionend` weg — Gboard hält die Composition über ganze Wörter/Sätze offen.
- **Ein Lese-Scroll-Tick verwirft keinen ausstehenden Caret-Tick** ([card.js](../../public/js/editor/focus/card.js) `_focusUpdateActive`, `_focusPending`): hat ein Tastendruck schon einen Tick mit Typewriter-Scroll geplant und kommt vor dessen Frame ein `preferCenter`-Aufruf aus `onScroll`, wird der Caret-Tick unverändert übernommen statt gecancelt. **Why:** WebKit scrollt nach einem Tastendruck nahe am Rand (Strg+Pos1, Strg+Ende, Klick am Rand) selbst, um den Caret sichtbar zu machen — ohne prog-Marke, also als vermeintlicher Lese-Scroll. Ohne die Regel blieb der erste Buchstabe am Rand stehen, erst der zweite holte die Zeile. Ein echter Lese-Scroll im selben Frame wie ein Tastendruck verliert nur diesen Frame. Gegated: [focus-reveal-scroll.spec.js](../../tests/e2e/focus-reveal-scroll.spec.js).
- **Abgehängter Selection-Anchor blockt den Tick nicht** ([listeners.js](../../public/js/editor/focus/listeners.js) `onSelection`): der Guard „Selection ausserhalb des Editors ignorieren" prüft zusätzlich `isConnected`. Ein Anchor, der gerade weggelöscht wurde, ist weder im Container noch anderswo — er darf nicht wie eine Fremd-Selection (Seitenbaum-Input, Modal) behandelt werden, sonst bleibt die Markierung auf dem verschwundenen Block stehen.
- **Center-Pick nimmt den sichtbaren Bildschirm als Bezug, nicht die Scroll-Box** ([dom-blocks.js](../../public/js/editor/focus/dom-blocks.js) `visibleBoxRect` → Überschneidung Box ∩ `visibleViewportRect()`) — derselbe Bezug wie beim Typewriter-Anker. Die Box läuft mobil hinter der Tastatur weiter (Tail-Puffer ~100vh, Invariante 9), ihre geometrische Mitte liegt bei offener Tastatur also weit unter dem, was der User sieht: der Pick landete auf einem Absatz hinter der Tastatur, und alles Sichtbare war gedimmt — vom „Hervorhebung weg"-Fall nicht zu unterscheiden. Betrifft beide Pfade, die den Center-Pick nutzen (`preferCenter`-Lese-Scroll **und** den Caret-Fallback). Kein Überlapp / kein `visualViewport` → Box-Bezug, damit der Pick nie leer ausgeht.
- **Manueller Scroll verschiebt das Spotlight** ([listeners.js](../../public/js/editor/focus/listeners.js) `onScroll` → `_focusUpdateActive(false, { preferCenter: true })`): beim Lese-/Scroll-Durchlauf bestimmt nicht der (unsichtbare) Caret den aktiven Block, sondern der Absatz in der Viewport-Mitte. Die Granularitäts-Regel (paragraph/sentence/window-3) greift unverändert auf diesen Block. `preferCenter` gilt **ausschliesslich** für den User-Scroll-Pfad — `applyViewport` (Mobile-Tastatur/Resize) bleibt caret-basiert (ohne `preferCenter`), sonst springt das Spotlight bei jedem KB-Frame. Programmatischer Typewriter-Scroll wird über die prog-Scroll-Marke verschluckt und löst kein Center-Pick aus.
- **Der Center-Pick prüft die Sichtbarkeit seines Treffers nach** ([dom-blocks.js](../../public/js/editor/focus/dom-blocks.js) `findBlockAtViewportCenter` → `overlapsBand`): IntersectionObserver-Callbacks laufen asynchron, der Recenter-Tick im RAF sieht also ein Set, das einen Frame alt ist. Beim laufenden Scroll ist das harmlos (die Sets zweier Frames überlappen fast vollständig), nach einem **Sprung** (Page-Down, Scrollbar-Zug, programmatischer Sprung) liegt es komplett off-screen — der Pick landete weit ausserhalb des Bildes und der ganze sichtbare Text blieb gedimmt, und weil ein IO-Callback selbst keinen Tick auslöst, bis zum nächsten Event. Schneidet der Treffer das Bezugsband nicht mehr, übernimmt der QSA-Vollscan. Kostet im Normalfall nichts (der Treffer liegt im Band) und nur im Sprung-Fall einen Scan.
- **Aktive Textmarkierung blockt Recenter** — User zieht Auswahl auf, Viewport darf nicht springen.
- **Klick markiert `pointerIntent`** ([listeners.js](../../public/js/editor/focus/listeners.js) `markPointer`) — folgender `selectionchange` recentert NICHT (Klick ist absichtliche Positionsänderung). Flag fällt automatisch zurück (Klick in leeren Margin erzeugt keinen selectionchange): nach `POINTER_GRACE_MS=300` ms, bei `pointerType === 'touch'` nach `POINTER_GRACE_TOUCH_MS=700` ms.
- **Cursor-Auto-Hide zählt Klicks als Aktivität** ([listeners.js](../../public/js/editor/focus/listeners.js) `onPointerActivity` → [cursor-hide.js](../../public/js/editor/focus/cursor-hide.js)): nach `CURSOR_HIDE_MS=2000` ms ohne Zeiger-Aktivität setzt `.focus-cursor-hidden` (`cursor: none`) den Mauszeiger unsichtbar; zurück holt ihn **`pointermove` und `pointerdown`/`pointerup`**. **Why:** hing das Aufdecken nur an der Bewegung, blieb der Zeiger über den ganzen Klick unsichtbar, wenn er zuvor auf einer Stelle geruht hatte — die Selektion entstand korrekt, aber Markieren wurde zum Blindflug (Doppelklick aufs Wort, Auswahl aufziehen). Gegated: [tests/e2e/focus-editor.spec.js](../../tests/e2e/focus-editor.spec.js) („Cursor-Auto-Hide: Klick ohne Mausbewegung …", „Doppelklick markiert ein einzelnes Wort …").
- **Klick in die leere Seitenfläche landet auf der Zeile, nicht am Buchrand** ([listeners.js](../../public/js/editor/focus/listeners.js) `onGutterMousedown` + [dom-blocks.js](../../public/js/editor/focus/dom-blocks.js) `resolveGutterCaretPoint`). Das mousedown-Target ist genau dann der Container selbst, wenn kein Block getroffen wurde — also im Padding. Dann gilt: **seitlich neben einer Zeile** → Caret an deren erstes (links) bzw. letztes (rechts) Zeichen (y bleibt, x wird an den Rand der Textspalte geclamped, `caretRangeFromPoint` liefert die Position); **im Kopf-/Tail-Puffer** (über dem ersten, unter dem letzten Block) → nichts. Shift-Klick erweitert die Auswahl bis zum Zeilenrand. Der Browser-Default (`preventDefault` in **beiden** Fällen) würde stattdessen an Buchanfang/-ende springen, weil der Container der nächste Treffer ist. Gegated: [tests/unit/editor-focus.test.mjs](../../tests/unit/editor-focus.test.mjs) (`resolveGutterCaretPoint`-Block) + [tests/e2e/focus-editor.spec.js](../../tests/e2e/focus-editor.spec.js) („Klick in die Seitenfläche …", „Klick in den Kopf-Puffer …").
- **Typewriter-Schwelle dynamisch** ([typewriter.js:18-25](../../public/js/editor/focus/typewriter.js#L18-L25)): `max(16, line-height * 0.5)`. Statisches 16 px scrollte schon bei subpixel-Jitter — halbe Zeilenhöhe ist die natürliche „echte Zeilenwechsel"-Grenze. Die Schwelle ist der **einzige** Jitter-Filter: die Ruheposition der Schreibzeile bleibt exakt der Anker.
- **Anker-Bezug ist der sichtbare Bildschirm, nicht die Scroll-Box** (`visibleViewportRect()` → `computeTypewriterDelta(…, viewportRect)`): die Box `.focus-editor__content` beginnt unter der Focus-Topbar und läuft mobil hinter der Tastatur weiter, ihre Mitte liegt also unter der Bildschirmmitte. Bezug ist `visualViewport` (`offsetTop` + `height`, Android Chrome schiebt den fixed Container nach oben), Fallback `window.innerHeight`. Der Anker wird in die Box geclampt, sonst wäre er für den Caret unerreichbar und der Scroll liefe ins Leere.
- **Prog-Scroll-Marke statt Zähler** ([typewriter.js](../../public/js/editor/focus/typewriter.js)): `typewriterScroll` merkt die selbst geschriebene Zielposition samt Box in `ctx.progScroll`, `consumeProgrammaticScroll` (aus `onScroll`) vergleicht Box-Identität + ±1 px gegen den aktuellen `scrollTop` und **löscht die Marke bei jedem Event**. Damit kostet ein verlorenes oder zusätzliches `scroll`-Event höchstens einen Tick; ein Zähler bliebe im Fehlerfall dauerhaft desynchron und liesse `onScroll` danach jeden echten User-Scroll verschlucken (Spotlight bleibt beim Blättern stehen). Gesetzt wird die Marke **erst nach dem Scroll und nur bei echter Bewegung** (`behavior: 'instant'` schreibt `scrollTop` synchron, die Strecke ist sofort messbar) — ein am Anschlag geklemmter Scroll feuert kein Event und darf keine Marke hinterlassen.
- **`getCaretRect`-Dreistufenpfad** ([typewriter.js](../../public/js/editor/focus/typewriter.js)):
  1. `range.getClientRects()[0]` — Standardfall, deckt 95 %.
  2. `range.getBoundingClientRect()` — Fallback bei leerer Rect-Liste.
  3. **Probe-Range-Expansion**: Range um 1 Position erweitern (`setEnd(off+1)`, sonst `setStart(off-1)`), Rect lesen, Probe verwerfen. Fängt den collapsed-Range-Bug am Soft-Wrap-Bruch und direkt nach `<br>`, wo Browser sonst Höhe 0 / leere Rects liefern. Non-collapsed Ranges liefern deterministisch das Rect der angrenzenden Glyphe → korrekte visuelle Zeile.
- **Kein Block-BBox-Fallback im Recenter** ([recenter.js](../../public/js/editor/focus/recenter.js) `runTypewriter`): Wenn `getCaretRect` `null` liefert, bleibt der Scroll aus — kein Rückfall auf `block.getBoundingClientRect()`. Begründung: bei langen Absätzen ohne neue Absatzmarken (User schreibt Riesensatz mit Soft-Wraps und shift-enter-Brüchen) bewegt sich die Block-Mitte nicht mit dem Caret. Block-BBox als Ziel hätte den Typewriter stehenbleiben lassen, obwohl der Cursor visuell mehrere Zeilen tiefer sitzt. Wenn das Caret-Rect wirklich nicht ermittelbar ist (leerer Absatz ohne Text-Kind, kein Fokus), liefert der nächste echte Input bereits valides Rect.

## Lifecycle-Sequenzen (Pflichtreihenfolge)

### Enter
1. Guards: nur aus `idle` heraus, nur wenn `showEditorCard && editMode`.
2. `_flushDraftSaveNow` — offene Debounce-Drafts ins Backend, damit kein getippter Inhalt verloren geht, falls späterer Cancel im Fokus.
3. `_focusGen++` → `focusActive=true`, body-class `focus-mode` setzen; die `focus-mode--<granularity>`-Klasse sitzt auf `.focus-editor` (nicht am Body — der Dim-Selektor scoped via `.focus-editor.is-active:not(.focus-mode--typewriter-only)`).
4. `$nextTick(_focusInstall)`: erst nach Alpine-Render → `--editing`-Container existiert.
5. `_focusInstall`: Container holen, `AbortController` aufmachen, IO/MO setzen, alle Listener mit `{ signal }` registrieren, `applyViewport` direkt (ohne Debounce), Cursor zeigen, `--editing`-Container fokussieren, `jumpToTrailingParagraph` (legt Auto-`<p>` an oder recycelt leeren letzten Absatz).
6. `_focusState='active'` → erstes `_focusUpdateActive(true)` → `writeFocusSnapshot(pageId)`.

### Exit
1. `_focusState='exiting'`, `_focusGen++` (RAFs werden no-op).
2. Auto-`<p>`-Slot prüfen: wenn unverändert leer → entfernen. Sonst bleibt er stehen (User hat darin getippt).
3. `await quickSave` wenn `editMode && editDirty && !editSaving`. Offline/Fehler → `editDirty` bleibt true, Draft lokal gesichert ([draft-storage.js](../../public/js/editor/draft-storage.js)), User bleibt im Edit-Modus (Banner zeigt Status, kein erzwungener Exit).
4. Race-Check: wer in der Zwischenzeit `enter` gerufen hat → abbrechen, kein Cleanup.
5. `_focusTeardown`: AbortController killt alle Listener auf einen Schlag, IO/MO disconnect, Timer clear, RAF cancel.
6. `clearFocusSnapshot`, body-classes weg, `--focus-vh*` löschen, Restklassen + `::highlight(focus-sentence-dim)` defensiv aufräumen.
7. Wenn `editMode && !editDirty` (sauberer Save): Session-Abbau über `_teardownEditSession()` des Notebooks ([notebook-editor.md](../notebook-editor.md) → «`_teardownEditSession`», Reihenfolge = dortige Pflicht-Invariante #11) — gibt auch Edit-Lock, Presence-Heartbeat, Live-Edit-Marker, Reload-Snapshot, Undo-Verlauf und Konflikt-State frei und schliesst Synonym-Picker und Figur-Lookup.
8. Idempotent: `_syncPageStatsAfterSave` + `updatePageView` — garantiert dass Stats-Badges + View-HTML den aktuellen `originalHtml` reflektieren.
9. `_focusState='idle'`.

## Schreibstelle pro Abschnitt

[caret-memory.js](../../public/js/editor/focus/caret-memory.js): beim Exit merkt sich der Fokusmodus die Caret-Stelle (`data-bid` des Top-Level-Blocks + Zeichen-Offset, `localStorage` `focus.caret.<pageId>`) — **nur wenn sie vor dem letzten Block liegt**. Der nächste Enter setzt den Caret dorthin und holt den Block auf den Anker (`scrollEntryTargetToAnchor`), ohne Auto-Slot. Steht der Caret beim Exit am Ende (letzter Block, oder vorletzter mit leerem Slot dahinter), wird der Eintrag gelöscht und der Enter bleibt der Sprung ans Ende unten. **Why:** ein Kapitel aus einem einzigen langen Abschnitt wurde bei jeder Überarbeitung in der Mitte erst wieder von Hand angescrollt; wer am Ende weiterschreibt, merkt von der Regel nichts. Block ohne `data-bid` (noch nie gespeichert) → nichts gemerkt.

## Auto-`<p>`-Slot

Beim Enter ohne gemerkte Schreibstelle springt der Caret an Buchende. `jumpToTrailingParagraph` ([dom-blocks.js:23-56](../../public/js/editor/focus/dom-blocks.js#L23-L56)):
- Letzter Block ist leerer `<p>` → recyceln, `added = null`.
- Sonst neuen `<p><br></p>` anhängen, `added = p`.

**Pflicht-Eigenschaften:**
- NICHT als dirty markieren (kein `_markEditDirty`). Der Slot ist nur Schreibanker; tippt der User, greift `@input`-Handler regulär.
- Exit räumt den Slot ab, falls noch leer — sonst Phantom-Revision (Backend-agnostisch via Content-Store) bei jedem Open-Close-Cycle.
- Nur `<p>` recyceln, keine leeren Headings/Listen — sonst zerstört Recycling User-Struktur.

## Snapshot-Wiederaufnahme

`writeFocusSnapshot(pageId)` schreibt `{ pageId, ts }` in sessionStorage. Überlebt F5 + OIDC-Roundtrip, nicht Tab-Close. TTL 1 h **ab der letzten Speicher-Aktivität**, nicht ab dem Eintritt: die SPA-Karte frischt `ts` per `$watch` auf `lastAutosaveAt` und `lastDraftSavedAt` über `refreshFocusSnapshot` ([card.js](../../public/js/editor/focus/card.js)) auf, nur im Zustand `active`. **Why:** der Snapshot ist für den Reload nach abgelaufener Sitzung da, und der kommt typischerweise erst nach langem Schreiben — eine TTL ab Eintritt war genau dann verfallen. Gegated: [focus-editor.spec.js](../../tests/e2e/focus-editor.spec.js) („Speichern im Fokus frischt den Wiederaufnahme-Snapshot auf …") + Verdrahtungs-Guard in [focus-counter.test.mjs](../../tests/unit/focus-counter.test.mjs). Sub-`init` ([editor-focus-card.js](../../public/js/cards/editor-focus-card.js)) liest und wartet via `$watch` auf `currentPage.id` + `renderedPageHtml` + `showEditorCard` — wenn alle drei matchen (`_tryRestoreFocus`) und ein ungespeicherter Entwurf vom Seiteninhalt abweicht → `enterFocusFromPageview`. Snapshot wird **vor** dem Restore-Versuch konsumiert (`_restoreSnapshot=null` + `clearFocusSnapshot`), sonst Loop bei kaputter Seite.

## Counter (Wörter/Zeichen + Tagesdelta)

`installEditCounter` ([shared/edit-counter.js:63-102](../../public/js/editor/shared/edit-counter.js#L63-L102)) wird **im Edit-Mode** gestartet, nicht erst beim Focus-Enter. Damit zählen Edits ausserhalb des Fokusmodus zum „heute"-Delta.

- `compute()` liest `container.textContent`, debounced (`COUNTER_DEBOUNCE_MS=220`).
- Tagesbaseline pro `pageId` in localStorage. Erste Messung des Tages = Baseline; spätere Messungen liefern Delta. Stale Einträge (andere Tage) werden lazy bei jedem Read entfernt.
- `fmtSigned`: `+12` / `−5` (Unicode-Minus für Tabulator-Look) / `±0`.
- Idempotent: zweiter Install-Aufruf liefert dieselbe Teardown-Funktion ohne Listener-Doppelung. Teardown nullt `_editCounterCtx`.

## IME / Mobile-Tastatur / Resize

- **IME-Composition**: `compositionstart` setzt `ctx.composing=true`, `onSelection`/`onInput` laufen ab da im **`imeSafe`-Modus** (`_focusUpdateActive(scroll, { imeSafe: true })`): das DOM wird **nicht** angefasst (keine Block-Klassen, kein Satz-Highlight), damit weder das Kandidatenfenster wandert noch composition-empfindliche IMEs abbrechen. Der Typewriter bleibt als **Notnagel** scharf, greift aber nur, wenn die Caret-Zeile den sichtbaren Bereich verlassen hat (`caretWithinViewport(rect, visibleViewportRect(), threshold * 2)` — ein Zeilenumbruch bleibt also unbeantwortet). **Why:** ein harter Block wäre nur für CJK richtig — Android-Soft-Keyboards halten auch für gewöhnliche lateinische Wörter eine Composition offen, teils über ganze Sätze; die Schreibzeile liefe dort unter die Tastatur weg.
  - **Einzige Ausnahme: der Repair-Pfad** (`repairBlockMarks` in [card.js](../../public/js/editor/focus/card.js) `_focusUpdateActive` + `repairMarksNow` in [listeners.js](../../public/js/editor/focus/listeners.js)). Ist die Markierung nachweislich kaputt — der markierte Block wurde weggelöscht oder gemerged —, wird sie wiederhergestellt und Satz-Highlight/Cache nachgezogen. **Why:** genau derselbe Grund, aus dem der Typewriter-Notnagel existiert. Gboard hält die Composition über ganze Wörter/Sätze offen; ohne Repair bliebe der Text nach einer Merge-Löschung **bis zum `compositionend`** komplett gedimmt (der User-Report „Fokushervorhebung verschwindet beim Löschen auf Mobile"). Der Eingriff ist ein reiner Attribut-Toggle auf Block-Elementen, kein Struktur-Eingriff; das Kandidatenfenster hängt am Caret und bleibt stehen. Im intakten Zustand (Normalfall) mutiert der Pfad nichts.
  - `compositionend` triggert das volle Reconcile mit **`{ force: true }`** — das erzwingt das Recompute des Satz-Highlights auch dann, wenn der Repair `_lastBlock` zwischenzeitlich schon korrekt gesetzt hat und der Short-Circuit-Cache sonst „nichts geändert" meldete.
- **visualViewport** (Mobile-Tastatur): `applyViewport` setzt `--focus-vh` (Höhe) und `--focus-vh-top` (offsetTop — Android Chrome schiebt den sichtbaren Ausschnitt gegen den Layout-Viewport, WKWebView beim Pinch-Pan). `--focus-vh-top` wandert als `top` auf **`.focus-editor.is-active`** — das tatsächlich sichtbare Overlay; an `#editor-card.focus-host` allein erreichte die Kompensation die nativen Schalen nie ([standalone.js](../../public/js/editor/focus/standalone.js) baut nur `.focus-editor`) und der eigene Focus-Header wanderte über den oberen Bildschirmrand hinaus. Debounced via `VV_DEBOUNCE_MS=100`. Ohne Änderung wird nur der aktive Block re-validiert (`_focusUpdateActive(false)`) — ein Recenter pro Viewport-Tick liesse den Editor bei jedem KB-Frame, URL-Leisten-Scroll und Pinch-Zoom flattern. **Ändert sich Höhe ODER Versatz** um mehr als 1 px (`shouldRecenterOnViewport(prev, next, isWriting)` mit `{ h, top }`; beide gehen in den Anker `offsetTop + height × ratio` ein, ein reiner Versatz driftete sonst unbeantwortet weg) und sitzt der Fokus im Editor (`document.activeElement`), wird **einmal** recentert: der Anker liegt in der Mitte des sichtbaren Bereichs und springt mit. Sass der Caret exakt auf dem Anker, kompensiert die Puffer-Formel (Invariante 9) das ohnehin; ist er vorher weggedriftet (Lese-Scroll, lange Composition), stünde er sonst hinter der Tastatur.
- **Touch** (`markPointer`): Fingertipp bekommt `POINTER_GRACE_TOUCH_MS=700` statt `POINTER_GRACE_MS=300`. Tippen ist mobil die einzige Art, den Caret zu setzen, und das `selectionchange` kommt dort spät (Soft-Keyboard-Animation, langsame Geräte) — mit der Maus-Karenz wäre das Flag abgelaufen und der Recenter risse die getippte Stelle weg.
- **Resize/Orientation/DevTools-Spalte**: `window.resize` deckt den Desktop-Fall ab, wenn visualViewport-Event nicht feuert. Beide Pfade abonniert.
