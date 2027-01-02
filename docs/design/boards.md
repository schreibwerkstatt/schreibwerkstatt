# Boards und Ziehen

Teil des UI-Pattern-Katalogs; Verzeichnis und Grundregeln: [DESIGN.md](../../DESIGN.md).

## Drag-Griff (sortierbare Karte/Zeile)

**Use:** die einzige Greiffläche jeder per SortableJS sortierbaren Karte oder Zeile (und der Ablage-Einträge, die in den Text gezogen werden). Der Rest der Karte bleibt voll klickbar (Titel → Bearbeiten, Chips → Sprung), ohne Drag/Klick-Konflikt.

**Markup:**
```html
<div class="<feature>-card hover-reveal-host">          <!-- oder .drag-grip-host, wenn die Zeile kein Hover-Reveal hat -->
  <div class="<feature>-card-head">                     <!-- Flex-Zeile, Griff = erstes Kind -->
    <span class="drag-grip <feature>-grip" role="img" :data-tip="$app.t('…dragHint')" :aria-label="$app.t('…dragHint')">
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#grip-vertical"/></svg>
    </span>
    …
```

**Klassen** [components/drag-grip.css](../../public/css/components/drag-grip.css): `.drag-grip` am Griff, `.drag-grip-host` an der Zeile, die ihn beim Überfahren hervorhebt (eine `.hover-reveal-host` tut das bereits). Die Feature-Klasse daneben ist nur der `handle`-Anker für SortableJS und trägt keine Optik.

**Regeln:**
- **Immer `grip-vertical`, 14px** — kein Textzeichen (`⋮⋮`), keine zweite Grösse, keine Akzentfarbe.
- **Position:** erstes Kind der Zeile, bündig an deren Inhaltskante (keine negative Marge in den Kartenrand). Abstand zum nächsten Element immer `--space-6`: die Wirtszeile legt ihren Spaltenabstand als `--drag-grip-host-gap` ab und benutzt ihn als `gap` (`--drag-grip-host-gap: var(--space-xs); gap: var(--drag-grip-host-gap);`), der Griff gleicht die Differenz über `margin-inline-end` aus.
- **Vertikal auf der ersten Textzeile:** der Griff ist `1lh` hoch. In einer `align-items: flex-start`-Zeile mit mehrzeiligem Text steht er so auf der ersten Zeile; weicht die Schriftgrösse des Textes von der Zeile ab, setzt die Feature-Klasse nur `font-size` am Griff (`.idee-board-grip { font-size: var(--font-size-xs); }`).
- **Drei Farbstufen:** Ruhe `--color-border`, Wirt überfahren `--color-muted`, Griff überfahren `--color-text`; ohne Hover-Gerät (`hover: none`) dauerhaft `--color-muted`.
- **Griff-Spalte (`.drag-gutter`)** für schmale Textlisten (Ideen-Leiste): an jeder Zeile, auch ohne Griff, damit mehrzeiliger Text überall auf einer linken Kante steht. Ein Zustands-Punkt (`.drag-gutter__mark`) teilt die Spalte: in Ruhe der Punkt, beim Überfahren der Griff (dessen Tooltip nennt den Zustand mit), auf Touch beide nebeneinander. Nie in den Text setzen, sonst beginnt die erste Zeile weiter rechts als die übrigen.
- **Beschriftet, nicht versteckt:** `role="img"` + `aria-label` + `data-tip` mit dem Hinweis (inkl. Tastatur-Alternative, wo es eine gibt) — nie `aria-hidden`.

**Gegated:** [drag-grip-single-place.test.mjs](../../tests/unit/drag-grip-single-place.test.mjs) — jede `handle:`-Klasse aus `public/js` muss im Markup `drag-grip` + Icon + `aria-label` tragen, Feature-CSS darf sie nur mit `font-size` stylen.

**Konsumenten:** Plot-Beat ([plot-beat-cell.html](../../public/partials/plot-beat-cell.html)), Recherche-Status-Board ([recherche-status-board.html](../../public/partials/recherche-status-board.html)), Ideen-Board ([ideen-board-grid.html](../../public/partials/ideen-board-grid.html)), Motiv-Themen ([motiv-panel.html](../../public/partials/motiv-panel.html)), Buchorganizer ([organizer-page-row.html](../../public/partials/organizer-page-row.html), [organizer-chapter-body.html](../../public/partials/organizer-chapter-body.html)).

---

## Board-Drag (Karten zwischen Zellen ziehen)

**Use:** jedes Board, auf dem Karten per Griff zwischen Zellen wandern — Plot-Werkstatt (Akt × Strang), Ideen-Board (Bahn × Stufe), Recherche-Status (Stufe). Alle ziehen gleich: gleicher Trefferradius, gleiche Drop-Zone, gleicher Platzhalter, gleicher Klon am Zeiger. **Nicht** für Baum-/Listen-Sortierer (Buchorganizer, Motiv-Baum): die sortieren verschachtelte Listen, keine Zellen.

**Mechanik** [sortable-dnd.js](../../public/js/sortable-dnd.js)#`boardSortableOpts(Sortable, { draggable, handle, group, onStart?, onEnd })`: Präzisions-Tuning des Kerns, `invertSwap: false` (Zellen sind flach), `emptyInsertThreshold: 24`, Autoscroll, Zustandsklassen, `x-ignore` am Item. Drag-Start (`startBoardDrag`) setzt `board-dnd-active` + `--sortable-drag-h` (Höhe der gezogenen Karte) an `<body>`, fixiert den Platzhalter auf diese Höhe und hängt den Klon im Vollbild ins Fullscreen-Element; `endBoardDrag` räumt auf (auch beim Teardown ohne Event aufrufen). Abweichungen gehen per Spread durch und brauchen eine Begründung am Aufrufer (Ideen-Board: `emptyInsertThreshold: 0`, weil offene Ideen quer zur Bahn ziehen und ein Saum sonst die leere Zelle der Bahn darüber griffe; `sort` je Spalte).

**Optik** [components/board-dnd.css](../../public/css/components/board-dnd.css) (Layer `utilities`, überschreibt die Karten-Optik nur während des Drags):
- `.board-dnd-zone` am Sortable-Container jeder Zelle — im Drag Mindesthöhe = Kartenhöhe (gedeckelt auf 6rem, sonst bliese eine lange Notiz jede leere Zelle auf) + gestrichelter Rahmen.
- `.board-dnd-ghost` — Platzhalter an der Landeposition, getönt + gestrichelt, Inhalt unsichtbar, behält die Kartenhöhe (bricht in einer schmaleren Zielspalte nicht um).
- `.board-dnd-chosen` — Pickup-Highlight; `.board-dnd-dragging` — Klon am Zeiger (`--shadow-drag`, `transition: none`).
- `.board-dnd-slim` an der Karte — der Klon ist eine einzeilige Marke neben dem Zeiger (Text = `data-dnd-label`), für schmale Leisten und Ziele, die der Klon sonst verdeckte; über dem Seitenbaum gilt sie für jede Karte.

**Drop optimistisch:** `onEnd` nimmt den DOM-Zug per `revertSortable` zurück und setzt das Modell **vor dem ersten `await`** aufs Ziel; scheitert das Speichern, geht es auf den alten Stand zurück. Wartet das Board erst auf die Antwort, steht die Karte bis dahin wieder in der Quellzelle — sie flackert zurück und springt dann. Gilt für jeden SortableJS-Drop, auch Buchorganizer und Motiv-Baum. Muster: Plot `_dropBeat`, Ideen-Board `_patchIdee`, Recherche `setItemStatus`/`_saveStatusOrder`, Motiv-Baum `onMotifSortEnd`. Gegated: [dnd-optimistic-drop.test.mjs](../../tests/unit/dnd-optimistic-drop.test.mjs).

**Nachladen wartet auf den Griff:** `dragHoldOpts` (steckt in `boardSortableOpts`, der Motiv-Baum nutzt es direkt) hält vom Greifen, bis abgelegt und gespeichert ist; `onEnd` gibt dafür das Promise seines Speicherns zurück. Jedes stille Laden (`silent`) einer Karte mit Ziehen wartet vor dem Übernehmen auf `dragIdle()` und holt danach frisch, ebenso das Laden nach einem fertigen Job und die Bahnen-Reihenfolge aus dem Baum (Ideen-Board). **Why:** neue Daten rendern `x-for` neu und binden die Sortables neu, beides bricht einen Zug ab, auch in den ersten 5 px vor `onStart`. Laden im Drop-Pfad selbst wartet nie darauf, sonst wartete es auf sich. Gegated: [sortable-drag-hold.test.mjs](../../tests/unit/sortable-drag-hold.test.mjs), [board-drag-silent-reload.spec.js](../../tests/e2e-app/board-drag-silent-reload.spec.js).

**Das Board liefert nur Farben:** `--board-dnd-accent` an der Zelle (Rahmen von Zone und Platzhalter; der Platzhalter erbt die Farbe der Zielzelle) und `--board-dnd-clone-accent` an der Karte (der Klon hängt im `<body>` ohne Zell-Kontext — darum ein globales Token wie `--card-accent-plot`).

**Gegated:** [board-dnd-single-place.test.mjs](../../tests/unit/board-dnd-single-place.test.mjs) — jede `new Sortable` ausserhalb der Baum-Sortierer läuft über `boardSortableOpts`, keine eigenen Zustandsklassen, `.board-dnd-*` nur in board-dnd.css, jede Board-Zelle trägt `board-dnd-zone`, kein natives HTML5-Drag (`draggable`, `dragstart`) als Umweg. Ausnahme Ablage: sie zieht zwischen Leiste und Caret-Stelle im Text, nicht zwischen Zellen ([docs/ablage.md](../ablage.md#kopieren-und-ziehen)). Geometrie: [ideen-board-drag-height.spec.js](../../tests/e2e-app/ideen-board-drag-height.spec.js).

---

## Spalten-Sortierung (`.board-col-sort`)

**Use:** Boards, deren Spalten Karten von Hand ordnen **und** nach einem Kriterium sortieren lassen — Ideen-Board, Recherche-Status-Board. Ein Klick wählt das Kriterium, ein zweiter kehrt die Richtung um, der Reset-Knopf holt die per Drag gesetzte Position zurück. Sichtbar beim Überfahren des Spaltenkopfs, bei sortierter Spalte dauerhaft.

**Mechanik** [board-column-sort.js](../../public/js/cards/board-column-sort.js)#`columnSortMethods(keys)`, Markup `<!-- @include board-col-sort -->` im Spaltenkopf (`.board-col-head.hover-reveal-host`, Loop-Variable `st`), Labels `boardSort.<key>`. **Optik** [components/board-column.css](../../public/css/components/board-column.css).

**Die Karte liefert:** `columnSort: {}` (State und Filter-Scope), ihren Vergleicher je Kriterium, die gespeicherte `sort_order` samt Schreibweg und einen Watcher, der die Sortable-Option `sort` je Zelle umschaltet: in einer sortierten Spalte ordnete das Kriterium die gezogene Karte gleich wieder um.

---

## Status-Board (Kanban einer Listen-Karte)

**Use:** Eine Listen-Karte bekommt eine **zweite Ansicht** auf denselben Bestand, wenn neben der Frage „was habe ich?" eine zweite, gleich wichtige Frage steht: „wo steht jedes Stück?" (Recherche-Board: Einarbeitungs-Stufen offen → in Arbeit → eingearbeitet, dazu verworfen). Spalten sind die Stufen, Karten die Einträge.

**Markup** (Umschalter in [recherche.html](../../public/partials/recherche.html), Board in [recherche-status-board.html](../../public/partials/recherche-status-board.html)):
```html
<div class="tabs entity-view-toggle" :aria-label="t('…viewLabel')"
     x-tab-row="{ value: viewMode, set: m => viewMode = m }">
  <template x-for="m in ['list','status']" :key="m">
    <button type="button" class="tabs-btn" :data-tab="m"
            x-text="t('…view.' + m)"></button>
  </template>
</div>
…
<div class="research-status-cell" :data-research-status-cell="st">…</div>
```

**Klassen** [entities/recherche/status-board.css](../../public/css/entities/recherche/status-board.css): `.research-status-board` (Flex-Spalten, horizontal scrollend, `.is-refreshing` wie die Liste) · `.research-status-column--<stufe>` (setzt `--status-accent` aus den semantischen Tokens) · `.research-status-column-head` (sticky, Titel + Zähler) · `.research-status-cell` (SortableJS-Container, wächst über die Karten hinaus) · `.research-status-card` + `.research-status-grip` (Griff-Optik: [Drag-Griff](#drag-griff-sortierbare-kartezeile)) · `.research-status-badge` (die Stufe in Liste + Detailansicht).

**Regeln:**
- **Umschalter, nicht zweite Karte.** Der Toggle ist die `.tabs.entity-view-toggle`-Reihe über der Toolbar (Muster der Orte-Karte); die Wahl liegt global im `localStorage`, nicht pro Buch — es ist eine Arbeitsweise, keine Eigenschaft des Buchs.
- **Ein Bestand, eine Filterleiste.** Beide Ansichten rendern dieselbe geladene Liste; der Umschalter steht **über** der Filterleiste, damit sichtbar ist, dass die Filter für beide gelten. Sortiert wird getrennt: die Liste über ihre Combobox (im Board ausgeblendet), das Board je Spalte ([Spalten-Sortierung](#spalten-sortierung-board-col-sort)). Ein eigener Request pro Ansicht zeigt bei aktivem Filter zwei verschiedene Bestände.
- **Eine abgelegte Karte bleibt, wo sie liegt.** Die Entität trägt eine `sort_order`, ein Drop schreibt Stufe und Platz in einem Request. Wo eine Position nicht gespeichert werden kann (sortierte Spalte, Grenze der Angehefteten), nimmt die Spalte den Zug gar nicht erst an (Sortable `sort`, `onMove`), statt die Karte zurückspringen zu lassen.
- **`x-if` ums Board, `x-show` darin.** Die Spalten laufen je einmal über den ganzen Bestand; das soll in der Listenansicht nicht mitlaufen (`x-if` am Umschalter-Zustand). Innen bleibt `x-show`, sonst verschwinden beim Leeren der Liste die Drag-Container und die gebundenen Sortable-Instanzen zeigen ins Leere. Neu binden am `viewMode`-Watcher, nicht bei jeder Datenänderung.
- **Zwei Ansichten, zwei Attribute.** Beide stehen im Markup — ein gemeinsames `data-…-id` träfe beim Deep-Link/Scroll die versteckte Ansicht (und ein Scroll dorthin ist ein No-op). Die Liste behält ihr Attribut, das Board bekommt ein eigenes.
- **Der Status braucht einen tastaturerreichbaren Weg.** Drag ist Maus-Komfort; gesetzt wird die Stufe zusätzlich im vorhandenen Aktionsmenü (`.context-menu-header--inline` + `role="menuitemradio"`, aktiv = `.context-menu-item--on`). Ein Schreibpfad, alle Oberflächen — kein zweites Widget daneben.
- **Die Stufe erscheint auch in der Liste** (`.research-status-badge`), sonst sehen dieselben Daten je Ansicht anders aus. Auf der Board-Karte wäre sie eine Doppelung der Spalte und steht dort nicht.

**Beispiel:** [recherche-status-board.html](../../public/partials/recherche-status-board.html) + [recherche/status.js](../../public/js/book/recherche/status.js), Unit: [tests/unit/research-status.test.mjs](../../tests/unit/research-status.test.mjs).

---

## Plot-Beat-Board (Kanban)

**Use:** Planendes Spalten-Board — Akte als Spalten (`.plot-column`), Handlungspunkte als ziehbare Karten (`.plot-beat`). Einzige Kanban-Komponente der App; nur für die Plot-Werkstatt. Kein generisches Board-Framework — wer ein zweites Board braucht, abstrahiert vorher.

**Struktur:**
```html
<div class="plot-board">                         <!-- flex, horizontal scroll; Mobile: column-stack -->
  <div class="plot-column" :style="{ '--col-accent': actAccent(act) }">
    <div class="plot-column-header">…@include plot-act-head: .board-lane-fold + Swatch + Titel (.board-col-title) + .board-col-count + ⋯ (.plot-head-menu)…</div>
    <div class="plot-dist-bar plot-dist-bar--mini">…Status-Verteilung dieses Akts…</div>
    <div class="plot-column-body">
      <!-- SortableJS-Container: NUR x-for-Anker + Beat-Karten (data-plot-cell). -->
      <div class="plot-beats" data-plot-cell :data-act-id="act.id">
        <div class="plot-beat plot-beat--im_buch" :data-beat-id="beat.id">
          <div class="plot-beat-head">
            <span class="drag-grip plot-beat-grip">…grip-vertical-Icon…</span>  <!-- einzige Drag-Greiffläche (handle), nur Ansichtsmodus -->
            <span class="plot-beat-title">…</span>                    <!-- Klick = Edit-Modus -->
            <span class="plot-beat-intensity">…Pips 1–5…</span>
            <span class="plot-beat-anchor">…Fundstellen-Zahl…</span>   <!-- Textstellen-Chip, Klick = Fundstellen-Popover -->
          </div>
          <!-- Verwerfen/Löschen stehen im Beat-Edit (plot-beat-edit.html), nicht in der Karte. -->
          <!-- Status erscheint NICHT als Badge — nur die linke Border-Farbe signalisiert ihn. -->
        </div>
      </div>
      <button class="plot-add-beat-btn">+ Beat</button>      <!-- ausserhalb .plot-beats -->
      <button class="plot-brainstorm-btn">KI: Beats vorschlagen</button>
    </div>
  </div>
  <div class="plot-column plot-column--add">…neuer Akt…</div>
</div>
<!-- Ab ≥1 Handlungsstrang schaltet die Render-Weiche aufs Akte×Stränge-Grid (.plot-swimlane). -->
```

- **CSS:** [public/css/book/plot/board.css](../../public/css/book/plot/board.css) (Kern-Board) + [plot/widgets.css](../../public/css/book/plot/widgets.css) (Brainstorm/Klappkasten/Verteilungsbalken/Farbpalette/Intensität) + [plot/swimlane.css](../../public/css/book/plot/swimlane.css) (Grid) + [plot/relations.css](../../public/css/book/plot/relations.css) (Beat-zu-Beat-Beziehungen) + [plot/tools.css](../../public/css/book/plot/tools.css) (Verschieben ohne Drag, Dichte, Akt-Einklappen) + [plot/zeit.css](../../public/css/book/plot/zeit.css) (erzählte Zeit am Beat: Befund-Plakette, verstanden als, Zeitvorschläge) + [plot/checks.css](../../public/css/book/plot/checks.css) (Reiter «Prüfen»); Lade-/Cascade-Order board → widgets → swimlane → relations → tools → zeit → checks. Konflikt-Schwere über `befundSeverityClass`/`befundSeverityTone` ([utils/befund-severity.js](../../public/js/utils/befund-severity.js)) — Befund-Skala, **nicht** roh `severity-tag--<schwere>` (dort ist `stark` grün = Szenen-Stärke). Akzent via `var(--card-accent)` (Mapping `.card--plot` in [card-accents.css](../../public/css/card-accents.css) → `--card-accent-plot`).
- **DnD:** SortableJS (geteilt mit dem Buchorganizer, lazy via `loadSortable()`). Pro Beat-Zelle (Akt × Strang) ein Container `.plot-beats[data-plot-cell]` mit nur dem x-for-Anker + den Beat-Karten (Add-/Toggle-/Brainstorm-Elemente liegen ausserhalb, damit Drop-Index + Revert sauber rechnen); alle Container teilen die `plot-beats`-Gruppe → Beats wandern per Drag zwischen Zellen. Optionen, Drag-Zustand und Optik sind die der Karten-Boards ([Board-Drag](#board-drag-karten-zwischen-zellen-ziehen)): ein **Platzhalter** (`.board-dnd-ghost`, gestrichelter Akzentrahmen) zeigt vor dem Loslassen die Landeposition. `onEnd` nimmt SortableJS' physischen DOM-Move zurück (`revertSortable` aus `sortable-dnd.js`, gegen Alpine-x-for-Doppelbesitz) und mutiert dann das Modell über die geprüfte `_dropBeat`-Mechanik → `PUT /plot/beats/order`. Drag startet **ausschliesslich am Griff** (`handle: '.plot-beat-grip'`, das `grip-vertical`-Icon oben links, nur im Ansichtsmodus gerendert) — so bleibt die restliche Karte voll klickbar (Titel→Edit, Tags→Figur springen) ohne Drag/Klick-Konflikt; eine Karte im Edit-Modus hat keinen Griff und ist nie ziehbar (ein `filter` erübrigt sich). Akte werden per Pfeil-Buttons verschoben (a11y), nicht per Drag. Code: [public/js/book/plot/dnd.js](../../public/js/book/plot/dnd.js).
- **Status:** binäre Realisierungsachse `geplant` (neutral) · `im_buch` (ok, gedämpft via `opacity`) als **linke Border-Farbe** auf `.plot-beat` — **kein** Status-Badge in der Ansicht; gesetzt über den Status-Umschalter (`segToggle`, `.plot-status-seg`) im Edit-Modus, gefiltert über die Status-Combobox der Filter-Leiste. `verworfen` ist eine **orthogonale Flag-Achse** (kein Status-Wert): durchgestrichen + gedimmt, pro Spalte einklappbar (`.plot-verworfen-toggle`). Eigene Klassen, NICHT `severity-tag--*`. Konflikt-Severity im Consistency-Panel nutzt dagegen die bestehenden `severity-tag--*`.
- **Icon-Buttons:** generische [`.icon-btn icon-btn--ghost`](aktionen.md#icon-button-icon-btn)-Basis; `.plot-icon-btn` (+ `--danger`) ist nur der board-lokale Scoping-Marker für die Deltas (24px, randlos, Hover-Tint, 15px-Icon). Kein eigener Icon-Button-Stil.
- **Akt-Farbe (`--col-accent`):** jede Spalte trägt eine optionale Farb-Identität (`plot_acts.farbe` = Palette-Key). Frontend bindet sie als Custom-Prop am Spalten-Div: `:style="{ '--col-accent': actAccent(act) }"`; `actAccent` liefert `var(--palette-<key>)` (theme-aware, geteilt mit der Figuren-Palette) oder fällt auf den Karten-Akzent zurück (Whitelist `ACT_PALETTE` gegen CSS-Injection). Spalten-Header-Border, Drag-Platzhalter und Drop-Zone (über `--board-dnd-accent` an `.plot-beats`), Titel-Input, Beat-Intensität und Intensitäts-Editor lesen `var(--col-accent)`; `.plot-column` setzt den Default (`var(--card-accent)`), damit die „Neuer Akt"-Spalte ohne Binding funktioniert. Swatch + Palette-Popover: der geteilte `colorPicker` (`.color-picker__swatch` → `.color-picker__popover`, `.color-picker__opt` je Hue, `--none` für Zurücksetzen). **Re-assert-Pflicht:** das globale `button:hover { background }` (gleiche `@layer`) muss bei farbtragenden Buttons (`.color-picker__opt`, `.plot-intensity-step--on`) im `:hover` explizit re-asserted werden.
- **Status-Verteilungsbalken (`.plot-dist-bar`):** segmentierter Stacked-Bar über drei Segmente (`DIST_SEGMENTS = geplant · im_buch · verworfen`), je Segment ein `.plot-dist-seg.plot-dist-seg--<seg>` (Farben = `--color-muted` / `--color-ok-border` / Schraffur aus `--color-border` für `verworfen`). Breite über `flex-grow: var(--seg-grow)` (Count, **kein** Width-String), `flex-basis:0`, `min-width:3px`. Board-weit (`.plot-progress` + Legende) und als `--mini`-Variante (4px) im Spaltenkopf. Counts kommen aus `boardStats().by[s]` / `actStats(actId).by[s]`.
- **Klappbereiche (`.plot-fold`):** «Zeit», Figuren-Abdeckung und «Plan gegen Text» (Reiter Prüfen) sowie «Zu prüfen» (Reiter Verknüpfungen) teilen einen Kasten (Rahmen, Fläche, Abstand, Toggle über die volle Breite, Anzahl als `.count-badge` im Kopf) in [plot/widgets.css](../../public/css/book/plot/widgets.css); die Bereichs-Klasse daneben trägt nur den Inhalt.
- **Beat-Intensität:** Anzeige als 5-stufiges Signal-Meter (`.plot-beat-intensity-pip`, aufsteigende Höhe) in der Kopfzeile; Editor als 1–5-Stufenwahl (`.plot-intensity-step`, erneuter Klick auf aktiven Wert = zurücksetzen).
- **Verworfen-Collapse:** verworfene Beats werden pro Spalte über `.plot-verworfen-toggle` (`.collapsible-toggle`) ein-/ausgeblendet (`visibleBeatsForAct` vs. `filteredBeatsForAct`); Drag/Reorder bleiben auf der vollen Liste.
- **Scroll/Sticky:** kein `scroll-snap-type` ([css-regeln.md](css-regeln.md)); Spaltenköpfe `position: sticky; top: 0` (Desktop) für Trello-artiges Mitlaufen beim Seiten-Scroll (Mobile: `static`).
- **Swimlane-Grid (Akte × Stränge), [book/plot/swimlane.css](../../public/css/book/plot/swimlane.css):** optionale zweite Ordnungsachse (Handlungsstränge / POV). **Render-Weiche:** ohne Strang das flache Board (`.plot-board`, unverändert), ab ≥1 Strang das Grid (`.plot-swimlane`). Beide Boards liegen als Geschwister im Card-Root (je `x-show`), `plot.html` ist nur der Rahmen + verschachtelte Partials (`plot-board-flat`, `plot-board-grid`, `plot-thread-bar` via `_loadPartials`-Cascade). Layout: Flex-Zeilen (`.plot-swim-row`), erste Spalte (`.plot-swim-lane` / `.plot-swim-corner`) `position: sticky; left: 0` → Strang-Label bleibt beim horizontalen Akt-Scroll stehen; Zellen (`.plot-swim-cell`) `flex: 0 0 var(--cell-w)`. Zeilenbreite via `min-width: max-content` erzwingt H-Scroll. Letzte Zeile ist die „ohne Strang"-Lane (`thread_id` NULL, `.plot-swim-row--default`). Beat-Karte + Add-/Farb-/Brainstorm-/Intensitäts-Styles werden 1:1 aus `plot/board.css` + `plot/widgets.css` wiederverwendet (Markup in beiden Boards synchron halten). **Bahn-Kopf wie im Ideen-Board:** erste Zeile Klapp-Griff ganz links (`.board-lane-fold`, nackter `.history-chevron`, [components/board-column.css](../../public/css/components/board-column.css)) · Farbe · Name · ⋯ ganz rechts, alle auf der Mitte der ersten Titelzeile; Referenzen darunter ab der linken Kante. Der Akt-Kopf beider Boards ist gleich gebaut ([plot-act-head.html](../../public/partials/plot-act-head.html)); alle Akt-Aktionen stehen im ⋯-Menü. Strang-Akzent `--col-accent` via `threadAccent()` (gleiche Palette-Whitelist wie `actAccent`). DnD: pro Zelle ein `.plot-beats[data-plot-cell]`-SortableJS-Container (`data-act-id` + `data-thread-id`), Drop setzt `act_id` **+** `thread_id` → `PUT /plot/beats/order` mit `{actId, threadId, beatIds}`-Gruppen. **Opt-in-Einstieg:** `.plot-thread-bar` (sichtbar sobald Akte existieren) mit „+ Strang". Strang-Brainstorm zell-granular (nur echte Stränge, `#zap`-Icon).

---
