# DESIGN.md — UI-Pattern-Katalog

**Verbindlich.** Vor dem Hinzufügen neuer UI-Komponenten zuerst hier nachschlagen, ob das Pattern bereits existiert. Wiederverwenden statt neu erfinden. Neue Patterns werden in der passenden Datei unter [docs/design/](docs/design/) dokumentiert und unten im Inhalt verlinkt; ohne Eintrag kein neues UI-Element-Vokabular.

Token-Referenz (Farben, Radien, Spacing, Schriftgrössen): [public/css/tokens.css](public/css/tokens.css).

## Inhalt

Die Muster stehen nach Themen in [docs/design/](docs/design/). Ein Verweis «DESIGN.md «Filter-Bar»» meint den Abschnitt dieses Namens: hier nachsehen, in welcher Datei er steht, und **nur diese** öffnen.

**In dieser Datei**
- [Doku-Template](#doku-template-pflicht-für-neue-sections) — Pflicht-Aufbau pro Section
- [Ein Muster, ein Ort](#ein-muster-ein-ort) — **Prinzip**: geteilte Interaktion = ein Kern (JS) + eine Optik (CSS), Karten liefern nur Daten, Geometrie, Farbe; gegated
- [Werkstatt-Bedienvertrag](#werkstatt-bedienvertrag) — dieselbe Absicht, derselbe Weg: Bearbeiten, Aktionsmenü, Löschen, Rückgängig, Zusammenführen, Auswahl, KI-Vorschlag; gegated
- [Wartung](#wartung) — Checkliste für neue Patterns

**[Grundlagen und Querschnitt](docs/design/grundlagen.md)** — Token, Bewegung, Breakpoints, Z-Index, Severity, A11y, Benennung
- [Token-Pflicht](docs/design/grundlagen.md#token-pflicht-keine-ad-hoc-werte) — Schatten, Padding, Spacing, Transition, Opacity, Z-Index
- [Motion-Patterns](docs/design/grundlagen.md#motion-patterns) — cardFadeIn, `@starting-style`-Eintritt, View Transition beim Kartenwechsel, Hover-Mechaniken
- [Alpine-Plugins](docs/design/grundlagen.md#alpine-plugins-inventar) — was geladen ist (`x-anchor`/`x-trap`/`x-collapse`/`x-resize`), was mit Absicht nicht
- [Mikro-Typografie](docs/design/grundlagen.md#mikro-typografie-memory-regeln) — Doppelpunkt, Zahlen, Icons, Konsistenz
- [Mobile-Breakpoints + Darkmode](docs/design/grundlagen.md#mobile-breakpoints--darkmode) — 480/600/768/1024 + Token-Pflicht für Farben
- [Container-Queries vs. Media-Queries](docs/design/grundlagen.md#container-queries-vs-media-queries)
- [Print-Styles](docs/design/grundlagen.md#print-styles) — nicht supported
- [Z-Index-Stack](docs/design/grundlagen.md#z-index-stack)
- [Relative z-index](docs/design/grundlagen.md#relative-z-index-lokal-stack-werte) — lokal-stack-Werte
- [Reduced-Motion (Pflicht)](docs/design/grundlagen.md#reduced-motion-pflicht)
- [Severity-Vokabular](docs/design/grundlagen.md#severity-vokabular-mapping)
- [Accessibility (A11y)](docs/design/grundlagen.md#accessibility-a11y)
- [Naming-Konventionen](docs/design/grundlagen.md#naming-konventionen)
- [Tooling](docs/design/grundlagen.md#tooling) — Gates für die Grundlagen-Regeln

**[Karten](docs/design/karten-layout.md)** — Karte, Innenraum, Toolbar, Kopf, Skeleton, Pattern-Matrix
- [Karten](docs/design/karten-layout.md#karten-card) — `.card` + Akzentfarben
- [Karten-Innenraum](docs/design/karten-layout.md#karten-innenraum) — Rhythmus + geteilte Bloecke IM Kartenkoerper
- [Karten-Toolbar](docs/design/karten-layout.md#karten-toolbar-card-toolbar) — Aktionszeile im Karten-Body
- [Layout-Pattern: List-Header](docs/design/karten-layout.md#layout-pattern-list-header-list-header)
- [Heading-Hierarchie](docs/design/karten-layout.md#heading-hierarchie-in-karten) — `.card-title`/`.section-heading*`
- [Skeleton-Loader](docs/design/karten-layout.md#skeleton-loader) — Shimmer beim Laden
- [Card-Status](docs/design/karten-layout.md#card-status--loading--empty--error) — Loading/Empty/Error
- [Pattern-Matrix](docs/design/karten-layout.md#pattern-matrix-karte--pattern)

**[Reiter und klappbare Sektionen](docs/design/tabs-klappen.md)** — `.tabs`, `collapsible`
- [Klappbarer Section-Toggle](docs/design/tabs-klappen.md#klappbarer-section-toggle-accordion) — Accordion via `.collapsible-toggle`
- [Tabs / Modus-Toggle](docs/design/tabs-klappen.md#tabs--modus-toggle) — `.tabs` + `.tabs-btn`

**[Seitenaufbau und Navigation](docs/design/bereiche.md)** — die drei Bereiche, Leisten, Kopf, Seitenbaum, Palette, Routing
- [Layout](docs/design/bereiche.md#layout) — die drei Bereiche, Seitenbaum + Hauptbereich, Row-Utility
- [Header-Actions](docs/design/bereiche.md#header-actions)
- [Avatar-Menu](docs/design/bereiche.md#avatar-menu)
- [Command-Palette](docs/design/bereiche.md#command-palette) — Cmd/Ctrl+K
- [Routing / Deep-Links](docs/design/bereiche.md#routing--deep-links-url-pflicht) — Hash-URL pro Feature Pflicht
- [Tree](docs/design/bereiche.md#tree-seitenbaum-navigation) — Buch/Kapitel/Seiten-Navigation

**[Kacheln der Buchübersicht](docs/design/buchuebersicht.md)** — Aufbau, Grössen, Grafiken
- [Book-Overview-Tiles](docs/design/buchuebersicht.md#book-overview-tiles) — Default-Home-Grid

**[Bedien-Mechanik](docs/design/bedien-mechanik.md)** — Pflicht-Markup und Begründung der Kurzregeln aus public/CLAUDE.md
- [Katalog-Listen](docs/design/bedien-mechanik.md#katalog-listen)
- [Combobox](docs/design/bedien-mechanik.md#combobox)
- [Zahlenfelder](docs/design/bedien-mechanik.md#zahlenfelder)
- [LanguageTool auf Prosatextfeldern](docs/design/bedien-mechanik.md#languagetool-auf-prosatextfeldern)
- [Tastatur in Edit-Formularen](docs/design/bedien-mechanik.md#tastatur-in-edit-formularen)
- [Enter in Textfeldern](docs/design/bedien-mechanik.md#enter-in-textfeldern)
- [Klickbare Nicht-Buttons](docs/design/bedien-mechanik.md#klickbare-nicht-buttons)
- [Popover messen](docs/design/bedien-mechanik.md#popover-messen)
- [Top-Layer und Vollbild](docs/design/bedien-mechanik.md#top-layer-und-vollbild)

**[Formulare und Eingaben](docs/design/formulare.md)** — ungespeicherte Eingaben, Baustein-Wahl, Raster, Hinweise
- [Ungespeicherte Eingaben](docs/design/formulare.md#ungespeicherte-eingaben) — **Prinzip**: niemand verliert, was er eingegeben hat; `x-unsaved` an jedem Formular, gegated
- [Form-Patterns](docs/design/formulare.md#form-patterns-settings--und-export-karten) — `.card-form-grid` + Wertspalten
  - [Welcher Baustein für welchen Wert](docs/design/formulare.md#welcher-baustein-für-welchen-wert) — Schalter / Checkbox / Radio / Segment / Combobox / Tabs: Entscheidungstabelle der Form-Bibliothek

**[Form-Bausteine](docs/design/form-bausteine.md)** — Schalter, Segmente, Schlagworte, Setting-Field, Datei, Bild, Danger-Zone
- [Setting-Field](docs/design/form-bausteine.md#setting-field-settingfield) — ein Admin-Settings-Feld deklarativ
- [Schlagwort-Eingabe](docs/design/form-bausteine.md#schlagwort-eingabe-taginput) — `tagInput`: freie Schlagworte als Chips mit Vorschlägen (Quellen, Recherche)
- [Bild-Upload mit Vorschau + Entfernen](docs/design/form-bausteine.md#bild-upload-mit-vorschau--entfernen)
- [Save-Indicator](docs/design/form-bausteine.md#save-indicator)
- [Danger-Zone](docs/design/form-bausteine.md#danger-zone-danger-zone) — abgesetzter Block für unwiderrufliche Aktionen

**[Combobox (Auswahlfeld)](docs/design/combobox.md)** — Markup, Spezialisierungen, Reaktivität
- [Combobox](docs/design/combobox.md#combobox-auswahlfeld) — ersetzt `<select>`

**[Knöpfe und Icon-Buttons](docs/design/aktionen.md)** — Buttons, Icon-Button, Schliessen, Hover-Reveal, Aktionsgruppen
- [Buttons](docs/design/aktionen.md#buttons) — Hierarchie, Counter
- [Icon-Button](docs/design/aktionen.md#icon-button-icon-btn) — generischer Icon-only Button (`.icon-btn` outlined + `--ghost`), SSoT für Canvas-/Header-/Board-Cluster
- [Icon-Button-Count-Badge](docs/design/aktionen.md#icon-button-count-badge-icon-btn-badge) — Counter oben rechts auf Icon-Button
- [Panel schliessen](docs/design/aktionen.md#panel-schliessen) — wegklickbares Panel/Banner schliesst per ×-Icon oben rechts, nie per Text-Knopf
- [Hover-Reveal](docs/design/aktionen.md#hover-reveal-item-aktionen-auf-zuwendung) — Item-Aktionen (Board-Karte, Kommentar-Thread) erst auf Hover/Fokus, auf Touch immer
- [Toolbar-Action-Group](docs/design/aktionen.md#toolbar-action-group-segmentierter-icon-cluster-neben-form-feldern) — segmentierte Icon-Reihe bündig mit Search/Combobox
- [Inline-Action-Group](docs/design/aktionen.md#inline-action-group) — Status: kein Standard
- [Chevron-Konventionen](docs/design/aktionen.md#chevron-konventionen) — `›` 90°, `▾` 180°
- [Keyboard-Shortcut (`<kbd>`)](docs/design/aktionen.md#keyboard-shortcut-anzeige-kbd)

**[Icon-Vokabular und Icon-System](docs/design/icons.md)** — Welche Aktion welches Icon trägt, Lucide-Sprite
- [Action-Icon-Library](docs/design/icons.md#action-icon-library-verbindlich) — **verbindlich**: Vokabular für alle Aktions-Buttons (icon-only vs. Label), Guard-Test
- [Icon-System](docs/design/icons.md#icon-system-lucide-sprite) — `<svg class="icon"><use href="/icons.svg#name"/></svg>` (Lucide-Sprite)

**[Plaketten, Chips, Verweise](docs/design/plaketten.md)** — Badges, Stufen, Chips, Entitäts-Referenz, Personen, Presence
- [Badges & Tags](docs/design/plaketten.md#badges--tags) — eckig, Severity, Hue-Palette
- [Stufen-Plakette](docs/design/plaketten.md#stufen-plakette-stage-badge) — `.stage--<stufe>` + `.stage-badge`, eine Zuordnung für Ideen und Recherche
- [Farbpunkt](docs/design/plaketten.md#farbpunkt-dot) — `.dot` eckig, Farbe nur über `--dot-color`
- [Chips](docs/design/plaketten.md#chips-chip-filter-chip) — `.chip` (Wert mit Entfernen) / `.filter-chip` (Umschalter)
- [Entitäts-Referenz](docs/design/plaketten.md#entitäts-referenz) — `x-entity-ref`: ein Verweis auf Kapitel/Seite/Figur/Ort/… sieht überall gleich aus
- [Personen-Chip](docs/design/plaketten.md#personen-chip)
- [URL als Link-Text](docs/design/plaketten.md#url-als-link-text-url-short) — `linkText`/`shortUrl` + `.url-short`: Host + letztes Pfadstück, einzeilig mit Ellipse
- [Stand der Analyse](docs/design/plaketten.md#stand-der-analyse)
- [Mitschreibende im Abschnitt](docs/design/plaketten.md#mitschreibende-im-abschnitt)
- [Presence-Pip (Live-Co-Editing-Marker)](docs/design/plaketten.md#presence-pip-live-co-editing-marker)

**[Listen und Tabellen](docs/design/listen-tabellen.md)** — Listenzeile, Filterleiste, Auswahl, sortierbare Tabelle, Verläufe
- [Entity-List](docs/design/listen-tabellen.md#entity-list-listendarstellung) — Listen mit Detail-Drawer
- [Zeilen-Zustände (geöffnet, markiert, gedämpft)](docs/design/listen-tabellen.md#zeilen-zustände-geöffnet-markiert-gedämpft)
- [Listenzeile: Titel und Inhalt](docs/design/listen-tabellen.md#listenzeile-titel-und-inhalt) — Abstand statt Linie, Sans statt Serife
- [Gekappter Lesetext](docs/design/listen-tabellen.md#gekappter-lesetext) — «Ganzen Text anzeigen» nur, wenn gemessen etwas verdeckt ist
- [Listen-Anriss + aufgeklappte Zeile](docs/design/listen-tabellen.md#listen-anriss--aufgeklappte-zeile) — Zeilen-Cap in der Liste, Volltext in der aufgeklappten Zeile
- [Zeilen-Ende (`.row-end`)](docs/design/listen-tabellen.md#zeilen-ende-row-end)
- [Detail-Gruppen + Steckbrief-Raster (Figuren-Detail)](docs/design/listen-tabellen.md#detail-gruppen--steckbrief-raster-figuren-detail)
- [Aufklappbare Tabellenzeile (Drilldown im `sortableTable`)](docs/design/listen-tabellen.md#aufklappbare-tabellenzeile-drilldown-im-sortabletable)
- [Auswahl-Chip-Reihe (Mehrfachauswahl vor einer Vergleichsansicht)](docs/design/listen-tabellen.md#auswahl-chip-reihe-mehrfachauswahl-vor-einer-vergleichsansicht)
- [Table-Scroll (`.table-scroll`)](docs/design/listen-tabellen.md#table-scroll-table-scroll)
- [Sortierbare Tabelle](docs/design/listen-tabellen.md#sortierbare-tabelle-sortabletable) — Client-Side-Sort via `sortableTable` Alpine-Komponente
- [Aktions-Spalte in Tabellen](docs/design/listen-tabellen.md#aktions-spalte-in-tabellen) — letzte Spalte mit Icon-Buttons; die Zelle bleibt Zelle
- [Filter-Bar](docs/design/listen-tabellen.md#filter-bar-listenfilter) — Such-/Sort-Eingaben
- [Auswahl-Leiste (`.selection-bar`)](docs/design/listen-tabellen.md#auswahl-leiste-selection-bar)
- [History-Item-List](docs/design/listen-tabellen.md#history-item-list-versionierung-job-verlauf) — Versionen + Job-Verlauf; [Lauf-Verlauf](docs/design/listen-tabellen.md#lauf-verlauf) — Liste früherer Läufe: eine Zeile, ein Datumsformat, gegated
- [Lange Listen (schrittweise rendern)](docs/design/listen-tabellen.md#lange-listen-schrittweise-rendern)
- [Semantisches Treffer-Feedback](docs/design/listen-tabellen.md#semantisches-treffer-feedback)

**[Boards und Ziehen](docs/design/boards.md)** — Drag-Griff, Board-Drag, Status-Board, Plot-Board
- [Drag-Griff](docs/design/boards.md#drag-griff-sortierbare-kartezeile) — einzige Greiffläche sortierbarer Karten/Zeilen, einheitlich positioniert (`.drag-grip`)
- [Board-Drag](docs/design/boards.md#board-drag-karten-zwischen-zellen-ziehen) — Karten zwischen Board-Zellen ziehen: eine Mechanik, eine Optik (`boardSortableOpts`, `.board-dnd-*`)
- [Spalten-Sortierung](docs/design/boards.md#spalten-sortierung-board-col-sort) — Reihenfolge je Board-Spalte: von Hand oder nach Kriterium (`.board-col-sort`)
- [Status-Board (Kanban einer Listen-Karte)](docs/design/boards.md#status-board-kanban-einer-listen-karte) — zweite Ansicht auf denselben Bestand: Spalten = Stufen, Drag setzt Stufe und Platz
- [Plot-Beat-Board (Kanban)](docs/design/boards.md#plot-beat-board-kanban)

**[Dialoge und Overlays](docs/design/overlays.md)** — Confirm, Modal, Dialog-Hülle, Focus-Trap, Chat-Vorschlagskarte
- [Chat-Vorschlagskarte (`.chat-vorschlag`)](docs/design/overlays.md#chat-vorschlagskarte-chat-vorschlag)
- [Confirm-Dialog](docs/design/overlays.md#confirm-dialog-modal)
- [Modal-Shell (`modal`)](docs/design/overlays.md#modal-shell-modal)
- [Dialog-Hülle (`.dialog-shell`)](docs/design/overlays.md#dialog-hülle-dialog-shell)
- [Overlay-Focus-Trap](docs/design/overlays.md#overlay-focus-trap-x-trap) — `x-trap` für Overlays ohne natives `<dialog>`
- [Drawer / Side-Panel](docs/design/overlays.md#drawer--side-panel) — noch kein generisches Pattern
- [Chef-Taste / Boss-Key (`.boss-screen`)](docs/design/overlays.md#chef-taste--boss-key-boss-screen)

**[Aktionsmenü, Picker, Wort-Popover](docs/design/menues-popover.md)** — alles Schwebende am Element
- [Context-Menu (Aktionsmenü)](docs/design/menues-popover.md#context-menu-aktionsmenü)
- [Picker-Popover (`.picker-popover`)](docs/design/menues-popover.md#picker-popover-picker-popover)
- [Wort-Popover (`.word-popover`)](docs/design/menues-popover.md#wort-popover-word-popover)

**[Rückmeldungen](docs/design/rueckmeldungen.md)** — Status-Banner, Leerzustand, Tooltip, Toast, Feature-Tipp
- [Sofort-Tooltip (`data-tip`)](docs/design/rueckmeldungen.md#sofort-tooltip-data-tip--default-variante) — inkl. [Tastenkürzel im Tooltip](docs/design/rueckmeldungen.md#tastenkürzel-im-tooltip)
- [Rückmeldungen: ein Ort je Kontext](docs/design/rueckmeldungen.md#rückmeldungen-ein-ort-je-kontext) — Formular / Karten-Vorgang / `.status-banner`
- [Leerzustand](docs/design/rueckmeldungen.md#leerzustand) — `.card-empty` (Einstieg mit Knopf/Erklärung) oder `.muted-msg` (reiner Text)
- [Feature-Tipp](docs/design/rueckmeldungen.md#feature-tipp) — `.feature-tip`: einmaliger, wegklickbarer Hinweis auf eine passende Funktion
- [Toast/Snackbar](docs/design/rueckmeldungen.md#toastsnackbar) — noch kein generisches Pattern
- [Loading-Overlay](docs/design/rueckmeldungen.md#loading-overlay) — Status: kein generisches Pattern

**[Grafiken](docs/design/grafiken.md)** — Balken, Wortwolke, Heatmaps, Zeitgrafik, Graph
- [Progress-Bar](docs/design/grafiken.md#progress-bar) — `--progress` Custom-Prop
- [Sequenz-Band](docs/design/grafiken.md#sequenz-band-stil-rhythm-band) — lange Zahlenfolge in ihrer Reihenfolge (Satzrhythmus)
- [Rangliste mit Balken](docs/design/grafiken.md#rangliste-mit-balken-stil-opener-list) — Top-N ohne Tabelle
- [Wortwolke](docs/design/grafiken.md#wortwolke-wortschatz-cloud) — gewichtete Wortliste als Fläche (d3-cloud, lazy)
- [Proportions-Balken (zweigeteilt, `.mystats-effort-bar`)](docs/design/grafiken.md#proportions-balken-zweigeteilt-mystats-effort-bar)
- [Heatmap-Visualisierung](docs/design/grafiken.md#heatmap-visualisierung) — Daten-Intensität
- [Jahr×Monat-Heatmap](docs/design/grafiken.md#jahrmonat-heatmap) — Jahre × 12 Monate, Dichte-Raster
- [Zeitgrafik (Ereignisse)](docs/design/grafiken.md#zeitgrafik-ereignisse)
- [Graph-Tooltip (vis-network)](docs/design/grafiken.md#graph-tooltip-vis-network)
- [Graph-Steuerung (`.graph-controls`)](docs/design/grafiken.md#graph-steuerung-graph-controls) — Zoom, Einpassen, Vollbild am Graphen

**[Editor](docs/design/editor.md)** — Befunde, Abschnittsansicht, Focus, Bubble, Suchen/Ersetzen
- [Editor](docs/design/editor.md#editor) — Findings, Page-View, Focus, Edit-Bubble, Find-Replace, Lookup

**[Hilfe- und Landing-Texte](docs/design/texte-landing.md)** — Feature-Kacheln, Produktbilder, Hilfetexte
- [Feature-Text (Landing)](docs/design/texte-landing.md#feature-text-landing) — Titel- und Längenrahmen für `landing.feat<N>Title/Desc`
- [Feature-Screenshot (Landing)](docs/design/texte-landing.md#feature-screenshot-landing) — Produktbild je Feature-Kachel (3:2, Ausschnitt aus der echten App)
- [Hilfetext (Hilfe-Katalog)](docs/design/texte-landing.md#hilfetext-hilfe-katalog) — `help.feat.<key>` / `help.extra.<key>` im Reiter „Funktionen"

**[CSS-Regeln](docs/design/css-regeln.md)** — Volltext zu public/css/CLAUDE.md: Ort und Layer, Token-Skala, Mobile, Selektoren

**[CSS-Dateien](docs/design/css-inventar.md)** — Layer-Pflicht und Token im Share-Reader

---

## Doku-Template (Pflicht für neue Sections)

Jede Pattern-Section folgt diesem Aufbau. Sub-Items sind optional, aber Reihenfolge ist fix — sonst sind ähnliche Sections nicht querlesbar.

```markdown
## <Pattern-Name>

**Use:** Ein Satz, was es ist und wann es greift.

**Markup:** (optional, wenn nicht-trivial)
\`\`\`html
<div class="…">…</div>
\`\`\`

**Klassen** [link/zur/css.css](path):
- `.foo` — Zweck
- `.foo--variant` — Modifier-Zweck

**Regeln:** (optional, wenn Anti-Patterns oder harte Constraints)
- …

**Beispiele:** [partial.html](path), [andere-partial.html](path)
```

Pflicht-Reihenfolge: **Use → Markup → Klassen → Regeln → Beispiele**. Wer eine Section anlegt ohne `**Use:**`-Zeile, lässt einen Pattern-Eintrag ohne Daseinsberechtigung im Katalog.

## Ein Muster, ein Ort

**Prinzip:** Zeigen zwei Karten dieselbe Interaktion oder dasselbe Element — Karten zwischen Zellen ziehen, ein Aktionsmenü, ein Picker am Element, eine Auswahl-Leiste, ein Leerzustand, ein Listen-Suchfeld —, dann gibt es dafür **genau einen Kern und genau eine Optik**, und die Karten bedienen sich daraus. Gleiches soll sich überall gleich anfühlen; eine Kopie je Karte driftet, sobald eine von ihnen verbessert wird, und die anderen behalten den alten Fehler.

**Auslöser ist das zweite Vorkommen**, nicht das dritte: wer ein Verhalten baut, das eine andere Karte schon hat, zieht beide auf den gemeinsamen Ort, statt die zweite Kopie anzulegen. Das bessere der bestehenden Verhalten wird dabei der Standard (Board-Drag: das der Plot-Werkstatt), nicht der kleinste gemeinsame Nenner.

**Aufteilung:**

| Ort | Trägt | Beispiel Board-Drag |
|---|---|---|
| **Kern** — ein JS-Modul (Optionsfabrik, `…State()`/`…Methods`, Magic, Include) | die Mechanik: Ereignisse, Zustände, Aufräumen, Sonderfälle (Vollbild, IME, Touch) | [sortable-dnd.js](public/js/sortable-dnd.js)#`boardSortableOpts`, `startBoardDrag`/`endBoardDrag` |
| **Optik** — eine Datei in `components/` | jedes Aussehen der Zustände und Teile | [components/board-dnd.css](public/css/components/board-dnd.css) |
| **Karte** | nur, was sie wirklich unterscheidet: Daten und Callbacks (`onEnd`, `put`), ihre Geometrie (eigene Container-Klassen, die Pflicht-Klasse am Container), Farben als Custom Property (`--board-dnd-accent`) | `.plot-beats` + `.board-dnd-zone`, `--board-dnd-accent: var(--col-accent)` |

**Regeln:**
- **Abweichen per Override mit Begründung am Aufrufer**, nie per Kopie: der Kern nimmt Overrides an (Spread, Optionsobjekt, Variante), und die Zeile darüber sagt, warum diese Karte anders sein muss (Ideen-Board: `emptyInsertThreshold: 0` wegen Zügen quer zur Bahn). Ohne Begründung gilt der Standard.
- **Die Karte stylt den Zustand des Musters nicht** — keine Regel auf die Klassen des Kerns ausserhalb seiner Optik-Datei, keine eigene `<body>`-/Zustandsklasse daneben. Was die Karte farblich beiträgt, geht über die dokumentierte Custom Property.
- **Auffindbar über eine Zeile:** jedes Muster hat einen Eintrag in [public/CLAUDE.md](public/CLAUDE.md) (reine CSS-Regeln in [public/css/CLAUDE.md](public/css/CLAUDE.md)) mit Link auf den Kern; wie man es benutzt, steht im Kopfkommentar des Kerns. Einen Abschnitt hier bekommt nur, was der Code nicht zeigt (Entscheid, Abgrenzung zu einem ähnlichen Muster). Ein Gate-Test entsteht, sobald eine Regel messbar ist, möglichst als Fall in einem bestehenden Gate. **Design-Gates werden nie gelöscht, nur verbessert:** ist einer zu schwach oder prüft Entferntes, wird er umgebaut.
- **Ein Gate prüft Eigenbau-Signale, nicht Verhalten:** (1) jeder Konsument läuft über den Kern (z. B. jede `new Sortable` über `boardSortableOpts`), (2) die Klassen der Optik haben nur in deren Datei Regeln, (3) das Pflicht-Markup steht (z. B. `board-dnd-zone` an jeder Zelle), (4) der naheliegende Umweg ist zu (z. B. natives HTML5-Drag). Bewusste Ausnahmen stehen als Allowlist **mit Begründung** im Test. Ein neuer Gate wird einmal mutationsgeprüft (Muster absichtlich brechen → rot). Verhalten und Geometrie prüft daneben ein Spec in `tests/e2e-app/`.
- **Die Gates selbst driften nicht:** [single-place-registry.test.mjs](tests/unit/single-place-registry.test.mjs) verlangt, dass jeder `*-single-place`-Test in einer Kontextdatei (CLAUDE.md, DESIGN.md, docs/) verlinkt ist, und dass jeder dort verlinkte Test existiert.

**Beispiele:** [Board-Drag](docs/design/boards.md#board-drag-karten-zwischen-zellen-ziehen), [Drag-Griff](docs/design/boards.md#drag-griff-sortierbare-kartezeile), [Picker-Popover](docs/design/menues-popover.md#picker-popover-picker-popover), [Wort-Popover](docs/design/menues-popover.md#wort-popover-word-popover), [Auswahl-Leiste](docs/design/listen-tabellen.md#auswahl-leiste-selection-bar), [Ansichts-Menü](docs/design/menues-popover.md#ansichts-menü-filterleiste), [Leerzustand](docs/design/rueckmeldungen.md#leerzustand), [Chat-Vorschlagskarte](docs/design/overlays.md#chat-vorschlagskarte-chat-vorschlag). Vollständige Liste: „Pflicht-Komponenten statt Eigenbau" und „Ein Muster, ein Ort: Kurzregeln" in [public/CLAUDE.md](public/CLAUDE.md).

## Werkstatt-Bedienvertrag

**Use:** jede Karte, deren Einträge der User anlegt, bearbeitet, ordnet oder löscht — Boards (Plot, Ideen, Recherche, Motiv), Kataloge (Figuren, Orte, Szenen, Ereignisse, Weltfakten, Quellen) und Formular-Werkstätten (Figur-, Titel-Werkstatt, Autorenprofil). «Ein Muster, ein Ort» vereinheitlicht die Bausteine; dieser Vertrag vereinheitlicht die **Absicht**: wer in einer Werkstatt gelernt hat, wie man bearbeitet, löscht oder einen KI-Vorschlag übernimmt, kann es in jeder anderen.

| Absicht | Weg | Abkürzungen (erlaubt, nie der einzige Weg) |
|---|---|---|
| **Bearbeiten öffnen** | Klick auf den Titel/Namen des Eintrags (`<button class="… text-link">`) öffnet das Bearbeiten; bei Zeilen mit Aufklappen öffnet er die Zeile direkt im Formular, Aufklappen ohne Bearbeiten über den Chevron-Knopf bzw. den übrigen Zeilenkörper | Stift-Icon, Doppelklick |
| **Aktionen am Eintrag** | [Aktionsmenü](docs/design/menues-popover.md#aktionsmenü-teleportiert--rechtsklick-long-press): ⋯-Knopf, Rechtsklick, Long-Press — Reihenfolge «Bearbeiten», Fachaktionen, Trenner, «Löschen» | sichtbare oder [Hover-Reveal](docs/design/aktionen.md#hover-reveal-item-aktionen-auf-zuwendung)-Icons für die häufigste Aktion |
| **Speichern / Verwerfen** | Formular mit Knopf: [Edit-Tastatur](public/CLAUDE.md) (`$editKeys`: Cmd/Ctrl+S, Esc); Inline-Edit committet zusätzlich beim Klick daneben. Weggehen verliert nichts: [Ungespeicherte Eingaben](docs/design/formulare.md#ungespeicherte-eingaben) | Enter im einzeiligen Namensfeld |
| **Löschen** | im Aktionsmenü, mit `appConfirm({ danger: true })` — auf Boards mit Historie stattdessen rückgängig machbar | Hover-Icon |
| **Rückgängig** | Boards mit Historie (Plot, Organizer, Ideen, Recherche, Motiv): Knöpfe im Kartenkopf + Cmd/Ctrl+Z, Umschalt+Cmd/Ctrl+Z; Kern [board-history.js](public/js/cards/board-history.js), Tasten [board-history-keys.js](public/js/cards/board-history-keys.js). Löschen ist ein Record mit Snapshot (Undo legt neu an, `_remapHistory` schreibt die neue ID um), es leert die Historie nicht. Wer nach einem `await` aufzeichnet, fragt davor `bookStill()` ([book-guard.js](public/js/cards/book-guard.js)): ein Schritt gehört nur in das Buch, in dem er entstand; gegated: [undo-book-bound.test.mjs](tests/unit/undo-book-bound.test.mjs) | — |
| **Zusammenführen** | Menüeintrag «Zusammenführen mit …» → Merge-Picker, für aktive wie veraltete Einträge | — |
| **Mehrfachauswahl** | Kontrollkästchen dauerhaft sichtbar, [Auswahl-Leiste](docs/design/listen-tabellen.md#auswahl-leiste-selection-bar) erscheint ab der ersten Markierung — kein Auswahl-Modus-Knopf | — |
| **KI-Lauf verfolgen** | `<div x-job-progress="{ active, progress, status }"></div>` ([job-progress.js](public/js/job-progress.js)): Balken an der Oberkante der Karte, Status und «Abbrechen» in der Job-Leiste unten; ein Jobstart verschiebt nichts, darum beim Start auch nichts ausblenden, was über dem Inhalt steht («Stand», Hinweise, Werkzeugzeile). Ein abgebrochener Lauf zeigt keinen Fehler, sondern neutral «Abgebrochen» (`isCancelledJob` im `onError`) | Fortschrittsblock im Inhalt, eigener Abbrechen-Knopf |
| **KI-Ergebnis übernehmen** | [Vorschlagskarte](docs/design/overlays.md#chat-vorschlagskarte-chat-vorschlag) mit Übernehmen **und** Verwerfen je Eintrag; ein KI-Lauf überschreibt nie selbst ein Feld. Ausnahme ist ein Fachmodell, das Varianten sammelt (Titel-Werkstatt) | — |

**Regeln:**
- **Ausnahmen mit Grund:** read-only Kataloge (Szenen, Songs) haben kein Bearbeiten — dort klappt der Titel auf. Recherche-Fundstücke werden vor allem nachgeschlagen und tragen oft Volltexte: dort klappt der Titel zum Lesen auf, «Bearbeiten» steht als Knopf in der offenen Zeile und im Aktionsmenü. Autosave-Formulare ohne Knopf (Titel-Werkstatt, Umbenennen im Organizer) speichern beim Verlassen des Felds.
- **Neue Werkstatt:** erfüllt jede Zeile der Tabelle oder begründet die Abweichung im Partial-Kommentar.
- Gegated: [werkstatt-bedienvertrag.test.mjs](tests/unit/werkstatt-bedienvertrag.test.mjs) (Aktionsmenü je Werkstatt-Eintrag, keine Vorschlags-Eigenoptik, kein Auswahl-Modus-Knopf, Historien-Konsumenten über den Kern).

## Wartung

Wer ein neues Pattern einführt:
1. Gibt es schon eines, das passt? → wiederverwenden.
2. Wirklich neu? → Zeile in [public/CLAUDE.md](public/CLAUDE.md) und Kopfkommentar im Kern; ein Abschnitt hier nur nach [Ein Muster, ein Ort](#ein-muster-ein-ort).
3. Falls ein Abschnitt nötig ist: kurz, nach dem Doku-Template (oben).
4. SHELL_CACHE in [public/sw.js](public/sw.js) bumpen (CSS/JS-Änderung).
5. i18n-Strings in beide Locales eintragen (CLAUDE.md-Regel).
6. Mobile-Breakpoints **und** Darkmode-Verhalten im selben Commit (siehe [Mobile-Breakpoints + Darkmode](docs/design/grundlagen.md#mobile-breakpoints--darkmode)) — Farben/Borders/Shadows nur via Tokens, kein hartcoded `#hex`.
7. Spacing/Padding/Schatten/Transition aus Tokens (`--space-*`, `--pad-*`, `--shadow-*`, `--transition-*`) — keine ad-hoc Pixel-Werte ohne Begründung.
8. `prefers-reduced-motion`-Override gesetzt (sofern Animation/Transition mit Bewegung)?
9. A11y-Attribute (`aria-*`, `role`, Focus-Trap bei Modal, `aria-invalid` bei Inputs) gesetzt?
10. Z-Index über Token aus tokens.css gesetzt (kein hartcoded Wert)?
11. Container-Query vs. Media-Query bewusst gewählt (siehe Section)?
12. Eigene URL für die neue Hauptansicht im [Hash-Router](docs/design/bereiche.md#routing--deep-links-url-pflicht) (View-Slug + Apply-Zweig + Selektion + Watcher + Test)?
