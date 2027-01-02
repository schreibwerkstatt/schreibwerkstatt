# DESIGN.md — UI-Pattern-Katalog

**Verbindlich.** Vor dem Hinzufügen neuer UI-Komponenten zuerst hier nachschlagen, ob das Pattern bereits existiert. Wiederverwenden statt neu erfinden. Neue Patterns werden in dieser Datei dokumentiert; ohne Eintrag hier kein neues UI-Element-Vokabular.

Token-Referenz (Farben, Radien, Spacing, Schriftgrössen): [public/css/tokens.css](public/css/tokens.css).

## Inhalt

**Grundlagen**
- [Doku-Template](#doku-template-pflicht-für-neue-sections) — Pflicht-Aufbau pro Section
- [Ein Muster, ein Ort](#ein-muster-ein-ort) — **Prinzip**: geteilte Interaktion = ein Kern (JS) + eine Optik (CSS), Karten liefern nur Daten, Geometrie, Farbe; gegated
- [Werkstatt-Bedienvertrag](#werkstatt-bedienvertrag) — dieselbe Absicht, derselbe Weg: Bearbeiten, Aktionsmenü, Löschen, Rückgängig, Zusammenführen, Auswahl, KI-Vorschlag; gegated
- [Ungespeicherte Eingaben](#ungespeicherte-eingaben) — **Prinzip**: niemand verliert, was er eingegeben hat; `x-unsaved` an jedem Formular, gegated
- [Token-Pflicht](#token-pflicht-keine-ad-hoc-werte) — Schatten, Padding, Spacing, Transition, Opacity, Z-Index
- [Motion-Patterns](#motion-patterns) — cardFadeIn, `@starting-style`-Eintritt, View Transition beim Kartenwechsel, Hover-Mechaniken
- [Alpine-Plugins](#alpine-plugins-inventar) — was geladen ist (`x-anchor`/`x-trap`/`x-collapse`/`x-resize`), was mit Absicht nicht
- [Mikro-Typografie](#mikro-typografie-memory-regeln) — Doppelpunkt, Zahlen, Icons, Konsistenz
- [Feature-Text (Landing)](#feature-text-landing) — Titel- und Längenrahmen für `landing.feat<N>Title/Desc`
- [Feature-Screenshot (Landing)](#feature-screenshot-landing) — Produktbild je Feature-Kachel (3:2, Ausschnitt aus der echten App)
- [Hilfetext (Hilfe-Katalog)](#hilfetext-hilfe-katalog) — `help.feat.<key>` / `help.extra.<key>` im Reiter „Funktionen"
- [Mobile-Breakpoints + Darkmode](#mobile-breakpoints--darkmode) — 480/600/768/1024 + Token-Pflicht für Farben
- [Container-Queries vs. Media-Queries](#container-queries-vs-media-queries)
- [Print-Styles](#print-styles) — nicht supported

**Komponenten**
- [Karten](#karten-card) — `.card` + Akzentfarben
- [Karten-Innenraum](#karten-innenraum) — Rhythmus + geteilte Bloecke IM Kartenkoerper
- [Buttons](#buttons) — Hierarchie, Counter
- [Action-Icon-Library](#action-icon-library-verbindlich) — **verbindlich**: Vokabular für alle Aktions-Buttons (icon-only vs. Label), Guard-Test
- [Icon-System](#icon-system-lucide-sprite) — `<svg class="icon"><use href="/icons.svg#name"/></svg>` (Lucide-Sprite)
- [Icon-Button](#icon-button-icon-btn) — generischer Icon-only Button (`.icon-btn` outlined + `--ghost`), SSoT für Canvas-/Header-/Board-Cluster
- [Panel schliessen](#panel-schliessen) — wegklickbares Panel/Banner schliesst per ×-Icon oben rechts, nie per Text-Knopf
- [Hover-Reveal](#hover-reveal-item-aktionen-auf-zuwendung) — Item-Aktionen (Board-Karte, Kommentar-Thread) erst auf Hover/Fokus, auf Touch immer
- [Drag-Griff](#drag-griff-sortierbare-kartezeile) — einzige Greiffläche sortierbarer Karten/Zeilen, einheitlich positioniert (`.drag-grip`)
- [Board-Drag](#board-drag-karten-zwischen-zellen-ziehen) — Karten zwischen Board-Zellen ziehen: eine Mechanik, eine Optik (`boardSortableOpts`, `.board-dnd-*`)
- [Spalten-Sortierung](#spalten-sortierung-board-col-sort) — Reihenfolge je Board-Spalte: von Hand oder nach Kriterium (`.board-col-sort`)
- [Toolbar-Action-Group](#toolbar-action-group-segmentierter-icon-cluster-neben-form-feldern) — segmentierte Icon-Reihe bündig mit Search/Combobox
- [Icon-Button-Count-Badge](#icon-button-count-badge-icon-btn-badge) — Counter oben rechts auf Icon-Button
- [Badges & Tags](#badges--tags) — eckig, Severity, Hue-Palette
- [Entitäts-Referenz](#entitäts-referenz) — `x-entity-ref`: ein Verweis auf Kapitel/Seite/Figur/Ort/… sieht überall gleich aus
- [URL als Link-Text](#url-als-link-text-url-short) — `linkText`/`shortUrl` + `.url-short`: Host + letztes Pfadstück, einzeilig mit Ellipse
- [Combobox](#combobox-auswahlfeld) — ersetzt `<select>`
- [Setting-Field](#setting-field-settingfield) — ein Admin-Settings-Feld deklarativ
- [Tabs / Modus-Toggle](#tabs--modus-toggle) — `.tabs` + `.tabs-btn`
- [Form-Patterns](#form-patterns-settings--und-export-karten) — `.card-form-grid` + Wertspalten
- [Welcher Baustein für welchen Wert](#welcher-baustein-für-welchen-wert) — Schalter / Checkbox / Radio / Segment / Combobox / Tabs: Entscheidungstabelle der Form-Bibliothek
- [Schlagwort-Eingabe](#schlagwort-eingabe-taginput) — `tagInput`: freie Schlagworte als Chips mit Vorschlägen (Quellen, Recherche)
- [Progress-Bar](#progress-bar) — `--progress` Custom-Prop
- [Sequenz-Band](#sequenz-band-stil-rhythm-band) — lange Zahlenfolge in ihrer Reihenfolge (Satzrhythmus)
- [Rangliste mit Balken](#rangliste-mit-balken-stil-opener-list) — Top-N ohne Tabelle
- [Wortwolke](#wortwolke-wortschatz-cloud) — gewichtete Wortliste als Fläche (d3-cloud, lazy)
- [Entity-List](#entity-list-listendarstellung) — Listen mit Detail-Drawer
- [Listenzeile: Titel und Inhalt](#listenzeile-titel-und-inhalt) — Abstand statt Linie, Sans statt Serife
- [Gekappter Lesetext](#gekappter-lesetext) — «Ganzen Text anzeigen» nur, wenn gemessen etwas verdeckt ist
- [Listen-Anriss + aufgeklappte Zeile](#listen-anriss--aufgeklappte-zeile) — Zeilen-Cap in der Liste, Volltext in der aufgeklappten Zeile
- [Status-Board (Kanban einer Listen-Karte)](#status-board-kanban-einer-listen-karte) — zweite Ansicht auf denselben Bestand: Spalten = Stufen, Drag setzt Stufe und Platz
- [Karten-Toolbar](#karten-toolbar-card-toolbar) — Aktionszeile im Karten-Body
- [Filter-Bar](#filter-bar-listenfilter) — Such-/Sort-Eingaben
- [Heatmap-Visualisierung](#heatmap-visualisierung) — Daten-Intensität
- [Jahr×Monat-Heatmap](#jahrmonat-heatmap) — Jahre × 12 Monate, Dichte-Raster
- [History-Item-List](#history-item-list-versionierung-job-verlauf) — Versionen + Job-Verlauf; [Lauf-Verlauf](#lauf-verlauf) — Liste früherer Läufe: eine Zeile, ein Datumsformat, gegated
- [Tree](#tree-seitenbaum-navigation) — Buch/Kapitel/Seiten-Navigation
- [Skeleton-Loader](#skeleton-loader) — Shimmer beim Laden
- [Klappbarer Section-Toggle](#klappbarer-section-toggle-accordion) — Accordion via `.collapsible-toggle`
- [Card-Status](#card-status--loading--empty--error) — Loading/Empty/Error
- [Sortierbare Tabelle](#sortierbare-tabelle-sortabletable) — Client-Side-Sort via `sortableTable` Alpine-Komponente
- [Aktions-Spalte in Tabellen](#aktions-spalte-in-tabellen) — letzte Spalte mit Icon-Buttons; die Zelle bleibt Zelle
- [Chevron-Konventionen](#chevron-konventionen) — `›` 90°, `▾` 180°

**Layout & Navigation**
- [Layout](#layout) — die drei Bereiche, Seitenbaum + Hauptbereich, Row-Utility
- [Layout-Pattern: List-Header](#layout-pattern-list-header-list-header)
- [Heading-Hierarchie](#heading-hierarchie-in-karten) — `.card-title`/`.section-heading*`
- [Save-Indicator](#save-indicator)
- [Header-Actions](#header-actions)
- [Avatar-Menu](#avatar-menu)
- [Command-Palette](#command-palette) — Cmd/Ctrl+K
- [Routing / Deep-Links](#routing--deep-links-url-pflicht) — Hash-URL pro Feature Pflicht
- [Book-Overview-Tiles](#book-overview-tiles) — Default-Home-Grid

**Editor**
- [Editor](#editor) — Findings, Page-View, Focus, Edit-Bubble, Find-Replace, Lookup

**Overlays**
- [Chef-Taste / Boss-Key (`.boss-screen`)](#chef-taste--boss-key-boss-screen)
- [Confirm-Dialog](#confirm-dialog-modal)
- [Danger-Zone](#danger-zone-danger-zone) — abgesetzter Block für unwiderrufliche Aktionen
- [Overlay-Focus-Trap](#overlay-focus-trap-x-trap) — `x-trap` für Overlays ohne natives `<dialog>`
- [Sofort-Tooltip (`data-tip`)](#sofort-tooltip-data-tip--default-variante) — inkl. [Tastenkürzel im Tooltip](#tastenkürzel-im-tooltip)
- [Graph-Tooltip (vis-network)](#graph-tooltip-vis-network)
- [Graph-Steuerung (`.graph-controls`)](#graph-steuerung-graph-controls) — Zoom, Einpassen, Vollbild am Graphen
- [Keyboard-Shortcut (`<kbd>`)](#keyboard-shortcut-anzeige-kbd)
- [Loading-Overlay](#loading-overlay) — Status: kein generisches Pattern
- [Rückmeldungen: ein Ort je Kontext](#rückmeldungen-ein-ort-je-kontext) — Formular / Karten-Vorgang / `.status-banner`
- [Stufen-Plakette](#stufen-plakette-stage-badge) — `.stage--<stufe>` + `.stage-badge`, eine Zuordnung für Ideen und Recherche
- [Farbpunkt](#farbpunkt-dot) — `.dot` eckig, Farbe nur über `--dot-color`
- [Chips](#chips-chip-filter-chip) — `.chip` (Wert mit Entfernen) / `.filter-chip` (Umschalter)
- [Leerzustand](#leerzustand) — `.card-empty` (Einstieg mit Knopf/Erklärung) oder `.muted-msg` (reiner Text)
- [Feature-Tipp](#feature-tipp) — `.feature-tip`: einmaliger, wegklickbarer Hinweis auf eine passende Funktion
- [Inline-Action-Group](#inline-action-group) — Status: kein Standard
- [Drawer / Side-Panel](#drawer--side-panel) — noch kein generisches Pattern
- [Toast/Snackbar](#toastsnackbar) — noch kein generisches Pattern

**Querschnitt**
- [Z-Index-Stack](#z-index-stack)
- [Relative z-index](#relative-z-index-lokal-stack-werte) — lokal-stack-Werte
- [Reduced-Motion (Pflicht)](#reduced-motion-pflicht)
- [Severity-Vokabular](#severity-vokabular-mapping)
- [Accessibility (A11y)](#accessibility-a11y)
- [Naming-Konventionen](#naming-konventionen)
- [CSS-File-Inventar](#css-file-inventar)
- [Pattern-Matrix](#pattern-matrix-karte--pattern)
- [Tooling: stylelint-Skizze](#tooling-stylelint-skizze)
- [Wartung](#wartung) — Checkliste für neue Patterns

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
- **Jedes Muster hat drei Einträge**, damit es auffindbar ist: einen Abschnitt hier (Use, Mechanik, Optik, was die Karte liefert, Gegated), einen Gate-Test `tests/unit/<muster>-single-place.test.mjs` und einen Eintrag in [public/CLAUDE.md](public/CLAUDE.md) (Pflicht-Komponente oder Zeile in der Tabelle „Ein Muster, ein Ort: Kurzregeln"; reine CSS-Regeln in [public/css/CLAUDE.md](public/css/CLAUDE.md)).
- **Ein Gate prüft Eigenbau-Signale, nicht Verhalten:** (1) jeder Konsument läuft über den Kern (z. B. jede `new Sortable` über `boardSortableOpts`), (2) die Klassen der Optik haben nur in deren Datei Regeln, (3) das Pflicht-Markup steht (z. B. `board-dnd-zone` an jeder Zelle), (4) der naheliegende Umweg ist zu (z. B. natives HTML5-Drag). Bewusste Ausnahmen stehen als Allowlist **mit Begründung** im Test. Ein neuer Gate wird einmal mutationsgeprüft (Muster absichtlich brechen → rot). Verhalten und Geometrie prüft daneben ein Spec in `tests/e2e-app/`.
- **Die Gates selbst driften nicht:** [single-place-registry.test.mjs](tests/unit/single-place-registry.test.mjs) verlangt, dass jeder `*-single-place`-Test in einer Kontextdatei (CLAUDE.md, DESIGN.md, docs/) verlinkt ist, und dass jeder dort verlinkte Test existiert.

**Beispiele:** [Board-Drag](#board-drag-karten-zwischen-zellen-ziehen), [Drag-Griff](#drag-griff-sortierbare-kartezeile), [Picker-Popover](#picker-popover-picker-popover), [Wort-Popover](#wort-popover-word-popover), [Auswahl-Leiste](#auswahl-leiste-selection-bar), [Ansichts-Menü](#ansichts-menü-filterleiste), [Leerzustand](#leerzustand), [Chat-Vorschlagskarte](#chat-vorschlagskarte-chat-vorschlag). Vollständige Liste: „Pflicht-Komponenten statt Eigenbau" und „Ein Muster, ein Ort: Kurzregeln" in [public/CLAUDE.md](public/CLAUDE.md).

## Werkstatt-Bedienvertrag

**Use:** jede Karte, deren Einträge der User anlegt, bearbeitet, ordnet oder löscht — Boards (Plot, Ideen, Recherche, Motiv), Kataloge (Figuren, Orte, Szenen, Ereignisse, Weltfakten, Quellen) und Formular-Werkstätten (Figur-, Titel-Werkstatt, Autorenprofil). «Ein Muster, ein Ort» vereinheitlicht die Bausteine; dieser Vertrag vereinheitlicht die **Absicht**: wer in einer Werkstatt gelernt hat, wie man bearbeitet, löscht oder einen KI-Vorschlag übernimmt, kann es in jeder anderen.

| Absicht | Weg | Abkürzungen (erlaubt, nie der einzige Weg) |
|---|---|---|
| **Bearbeiten öffnen** | Klick auf den Titel/Namen des Eintrags (`<button class="… text-link">`) öffnet das Bearbeiten; bei Zeilen mit Aufklappen öffnet er die Zeile direkt im Formular, Aufklappen ohne Bearbeiten über den Chevron-Knopf bzw. den übrigen Zeilenkörper | Stift-Icon, Doppelklick |
| **Aktionen am Eintrag** | [Aktionsmenü](#aktionsmenü-teleportiert--rechtsklick-long-press): ⋯-Knopf, Rechtsklick, Long-Press — Reihenfolge «Bearbeiten», Fachaktionen, Trenner, «Löschen» | sichtbare oder [Hover-Reveal](#hover-reveal-item-aktionen-auf-zuwendung)-Icons für die häufigste Aktion |
| **Speichern / Verwerfen** | Formular mit Knopf: [Edit-Tastatur](public/CLAUDE.md) (`$editKeys`: Cmd/Ctrl+S, Esc); Inline-Edit committet zusätzlich beim Klick daneben. Weggehen verliert nichts: [Ungespeicherte Eingaben](#ungespeicherte-eingaben) | Enter im einzeiligen Namensfeld |
| **Löschen** | im Aktionsmenü, mit `appConfirm({ danger: true })` — auf Boards mit Historie stattdessen rückgängig machbar | Hover-Icon |
| **Rückgängig** | Boards mit Historie (Plot, Organizer, Ideen, Recherche, Motiv): Knöpfe im Kartenkopf + Cmd/Ctrl+Z, Umschalt+Cmd/Ctrl+Z; Kern [board-history.js](public/js/cards/board-history.js), Tasten [board-history-keys.js](public/js/cards/board-history-keys.js). Löschen ist ein Record mit Snapshot (Undo legt neu an, `_remapHistory` schreibt die neue ID um), es leert die Historie nicht. Wer nach einem `await` aufzeichnet, fragt davor `bookStill()` ([book-guard.js](public/js/cards/book-guard.js)): ein Schritt gehört nur in das Buch, in dem er entstand; gegated: [undo-book-bound.test.mjs](tests/unit/undo-book-bound.test.mjs) | — |
| **Zusammenführen** | Menüeintrag «Zusammenführen mit …» → Merge-Picker, für aktive wie veraltete Einträge | — |
| **Mehrfachauswahl** | Kontrollkästchen dauerhaft sichtbar, [Auswahl-Leiste](#auswahl-leiste-selection-bar) erscheint ab der ersten Markierung — kein Auswahl-Modus-Knopf | — |
| **KI-Lauf verfolgen** | `<div x-job-progress="{ active, progress, status }"></div>` ([job-progress.js](public/js/job-progress.js)): Balken an der Oberkante der Karte, Status und «Abbrechen» in der Job-Leiste unten; ein Jobstart verschiebt nichts, darum beim Start auch nichts ausblenden, was über dem Inhalt steht («Stand», Hinweise, Werkzeugzeile). Ein abgebrochener Lauf zeigt keinen Fehler, sondern neutral «Abgebrochen» (`isCancelledJob` im `onError`) | Fortschrittsblock im Inhalt, eigener Abbrechen-Knopf |
| **KI-Ergebnis übernehmen** | [Vorschlagskarte](#chat-vorschlagskarte-chat-vorschlag) mit Übernehmen **und** Verwerfen je Eintrag; ein KI-Lauf überschreibt nie selbst ein Feld. Ausnahme ist ein Fachmodell, das Varianten sammelt (Titel-Werkstatt) | — |

**Regeln:**
- **Ausnahmen mit Grund:** read-only Kataloge (Szenen, Songs) haben kein Bearbeiten — dort klappt der Titel auf. Recherche-Fundstücke werden vor allem nachgeschlagen und tragen oft Volltexte: dort klappt der Titel zum Lesen auf, «Bearbeiten» steht als Knopf in der offenen Zeile und im Aktionsmenü. Autosave-Formulare ohne Knopf (Titel-Werkstatt, Umbenennen im Organizer) speichern beim Verlassen des Felds.
- **Neue Werkstatt:** erfüllt jede Zeile der Tabelle oder begründet die Abweichung im Partial-Kommentar.
- Gegated: [werkstatt-bedienvertrag.test.mjs](tests/unit/werkstatt-bedienvertrag.test.mjs) (Aktionsmenü je Werkstatt-Eintrag, keine Vorschlags-Eigenoptik, kein Auswahl-Modus-Knopf, Historien-Konsumenten über den Kern).

## Ungespeicherte Eingaben

**Prinzip: Niemand verliert, was er eingegeben hat.** Kein Weg aus einem Formular verwirft still — weder Browser-Zurück noch eine andere Karte, ein anderer Abschnitt, ein anderes Buch, Neuladen, Tab schliessen oder das automatische App-Update. Verworfen wird nur, wenn der User es sagt: Esc oder «Abbrechen» im Formular, «Verwerfen» in der Rückfrage.

**Use:** jedes Element, in das jemand etwas eingibt, das nicht sofort gespeichert wird — Inline-Edit, «Neu»-Zeile, Seitenpanel, Einstellungen, Dialog, Chat-Eingabe.

**Was passiert beim Weggehen:**

| Art der Eingabe | Wechsel innerhalb der App | Option |
|---|---|---|
| **Inline-Edit** eines bestehenden Eintrags (Beat, Idee, Figur, Ereignis) | speichert still, wie der Klick daneben | — |
| **Neuanlage, Einstellungen, Formular mit weitreichender Wirkung** | Rückfrage «Speichern» / «Verwerfen»; Esc bleibt | `ask: true` |
| **Kein Speichern möglich** (Dialog des Editors, Passwort, bearbeiteter KI-Vorschlag) | Rückfrage «Verwerfen» / «Hier bleiben» | ohne `save` |
| **Eingabe übersteht den Wechsel** (Chat-Eingabe, Notiz im Board) | nichts; gefragt wird erst, wenn ein Buchwechsel sie löschte | `keep: true` |
| **Karte regelt es selbst** (Bucheditor speichert beim Schliessen, Kommentar-Entwurf bleibt je Thread) | nichts | `own: true`, mit Begründung |

Scheitert das Speichern (offline, Pflichtfeld leer), entscheidet der User: «Verwerfen» oder «Hier bleiben». Wer bleibt, behält Eingabe, Karte, Buch **und** URL. Neuladen und Tab-Schliessen warnt in allen fünf Fällen der Browser selbst (ein eigener Dialog ist dort technisch nicht möglich), und das App-Update wartet.

**Markup** — am selben Container wie `$editKeys`:
```html
<div x-unsaved="{ key: () => editingId, draft: () => draft, save: () => save(item), cancel: () => cancelEdit(), busy: () => busy }"
     @keydown="$editKeys($event, { save: () => save(item), cancel: () => cancelEdit() })">
```

- **`draft` + `key`** vergleicht den Entwurf mit dem Stand beim Öffnen; hat die Karte schon eine eigene Prüfung, `dirty: () => …`. Beides zusammen zählt, wenn eines davon zutrifft (gewählte Datei neben den Feldern).
- **`save` muss bei Erfolg den Entwurf schliessen oder den Ausgangsstand nachziehen** — «gespeichert» erkennt der Kern nur daran, dass nichts mehr offen ist.
- **`busy`** verhindert das doppelte Speichern, wenn der Klick, der wegführt, das Inline-Edit schon gespeichert hat.
- **Ein Formular ersetzt ein anderes in derselben Karte** («Neu» bei offenem Edit, andere Zeile, anderes Profil): die Methode läuft in `afterUnsaved(() => { … })`.
- **Ein neuer Weg aus einer Karte** (Root-Methode, die Karte, Abschnitt oder Buch wechselt) beginnt mit `if (unsavedBlocks() && !(await settleUnsaved())) return;` — bei Buchwechsel mit `{ reset: true }` und **bevor** `selectedBookId` umgestellt wird: die Speicherwege hängen am gewählten Buch. Das Buch wechselt darum nur `chooseBook(id)` oder ein Hash-Sprung.
- **Esc ist nie «Verwerfen».** `appConfirm` liefert `null` bei Esc oder Klick daneben, `false` nur beim Abbrechen-Knopf. Trägt dieser Knopf «Verwerfen», unterscheidet der Aufrufer beides.

**Eigene Wege haben nur** Notebook- und Fokus-Editor (Entwurf im Browser, `cancelEdit`) und die Offline-Warteschlange.

**Kern:** [unsaved.js](public/js/unsaved.js) — das eine Verzeichnis offener Eingaben, der eine `beforeunload`, die Meldung an die [Update-Politik](docs/caching.md).

**Gegated:** [unsaved-single-place.test.mjs](tests/unit/unsaved-single-place.test.mjs) (jeder `$editKeys`-Container und jedes `<textarea x-model>` liegt in einem `x-unsaved`, kein eigener `beforeunload` in einer Karte, `cancel` ist Pflicht); Verhalten: [unsaved.test.mjs](tests/unit/unsaved.test.mjs) und in der echten App [unsaved-forms.spec.js](tests/e2e-app/unsaved-forms.spec.js). Einzeilige Namensfelder ohne `$editKeys` sieht das Gate nicht — sie bekommen `x-unsaved` von Hand.

## Token-Pflicht (keine ad-hoc-Werte)

Wiederkehrende Werte gehen über Tokens. Ad-hoc-Werte (`box-shadow: 0 4px 12px ...`, `padding: 7px 10px`) nur, wenn keine Token-Variante passt. **Schriftfamilie, Schriftstärke, Opacity, positiver Zeichenabstand und Dauer stehen nie als Rohwert** — gegated: [css-token-literals.test.mjs](tests/unit/css-token-literals.test.mjs) (Share-Reader: eigene `--share-fw-*` und `--share-space-*` in `share/theme.css`).

| Bereich | Tokens | Verwendung |
|---------|--------|------------|
| **Schatten** | `--shadow-sm` (Sheet-Lift: Seitenblatt, Overlay-Controls), `--shadow-md` (Popover/Dropdown), `--shadow-lg` (Modal), `--shadow-drag` (Karte am Zeiger beim Board-Drag), `--shadow-inset-top` (Job-Queue-Footer) | Drei Erhebungs-Stufen + Inset. Dark-Theme erbt automatisch dunklere Schatten. `.card` ist bewusst **flach** (kein Baseline-/Hover-Schatten — Border + Akzentband tragen die Kante, siehe „Karten"). |
| **Padding** | `--pad-option` (sm/10 = 8px 10px), `--pad-field-compact` (sm/10 = 8px 10px), `--pad-badge` (xs/sm = 4px 8px), `--pad-detail` (sm/md = 8px 12px) | Dropdown-Zeile (Combobox-Option/-Suchfeld/-Leerzeile) · kompaktes Eingabefeld (Seitensuche, Kommentar-/Share-Textarea) · Badges/Tags · Detail-Boxen/Drawer-Inhalt. Gleicher Wert, zwei Bedeutungen: `option` und `field-compact` dürfen auseinanderlaufen. Nur aus `--space-*` zusammengesetzt, nie mit rohem Wert (gegated, s. Spacing). |
| **Spacing** | Hauptstufen `--space-2xs` (2px), `--space-xs` (4px), `--space-sm` (8px), `--space-md` (12px), `--space-lg` (16px), `--space-xl` (24px), `--space-2xl` (32px); Zwischenstufen mit Pixel-Namen `--space-1`/`-3`/`-5`/`-6`/`-10`/`-14`/`-18`/`-20`; Karten-Rhythmus `--card-gap-section` (16px) / `--card-gap-tight` (8px) | Margins, Paddings, Gaps. Ein Pixel-Name ist eine Zwischenstufe neben dem 4-px-Raster (rund ein Viertel aller Verwendungen) — für dichte UI-Reihen, nicht als Erstwahl. Im Kartenkörper und unter Toolbars `--card-gap-*` statt der rohen Stufe. Die Stufenliste ist fest: eine neue Stufe ist eine Entscheidung, kein Nachtrag. Roher `px`/`rem`-Wert in Margin/Padding/Gap nur mit Allowlist-Eintrag; `--pad-*`, `--card-gap-*`, `--size-*-padding` in `tokens/` nur aus `--space-*` zusammengesetzt ([spacing-scale.test.mjs](tests/unit/spacing-scale.test.mjs), Ratsche); ein Fallback auf einen Token muss dessen Wert tragen ([css-token-fallback.test.mjs](tests/unit/css-token-fallback.test.mjs)). |
| **Transition** | `--transition-fast` (0.1s), `--transition-base` (0.12s), `--transition-slow` (0.15s), `--transition-emphasized` (0.3s) | Standard-Cadence. Emphasized für Modal/Drawer-Slides, Card-Eingang, längere Fades. **NIE als `--x: var(--x)` definieren** — zirkuläre Custom-Property ist invalid → ganze `transition`/`animation`-Property kippt auf Default `0s` → Chevron-Rotationen, `cardFadeIn`, Hover-Tints sind tot, Erweiterungen „wackeln" weil Section snappt ohne Chevron-Maskierung. Definitionen müssen Literalwerte tragen, [public/css/tokens/motion.css](public/css/tokens/motion.css). `prefers-reduced-motion: reduce` flippt alle Transition-Tokens auf `0s` (globaler Override in derselben Datei). **Easing:** `--ease-out` (Quint, `cubic-bezier(0.22, 1, 0.36, 1)`) für Eingänge — `--transition-emphasized` nutzt es bereits; Hover-Tints/Zustandswechsel bleiben auf `ease`. |
| **Dauer** | `--duration-fast` (0.1s), `--duration-base` (0.12s), `--duration-slow` (0.15s), `--duration-medium` (0.2s), `--duration-emphasized` (0.3s); Schleifen/Hinweise: `--duration-spin` (0.8s), `--duration-pulse` (1.4s), `--duration-flash` (1.6s, einmaliges Aufleuchten nach Sprung), `--duration-breathe` (2.4s) | Reine Dauer ohne Easing — für Kurzschreibweisen mit mehreren Properties (`width var(--duration-medium) ease, left var(--duration-medium) ease`) und Animationen. Die kurzen Stufen fallen bei `prefers-reduced-motion` auf 0s. |
| **Opacity** | `--opacity-soft` (0.85), `--opacity-strong` (0.75), `--opacity-disabled` (0.6), `--opacity-muted` (0.5), `--opacity-hint` (0.4), `--opacity-faint` (0.35), `--opacity-ghost` (0.2) | Semantische Stufen. `:disabled` immer `--opacity-disabled`. Nur `0` und `1` stehen literal. |
| **Muster** | `--hatch-empty` | Schraffur fuer die leere Raster-Zelle (45°, 2px Strich / 6px Periode, liest `--color-border`). Konsument: `.heatmap-cell--empty`, zusaetzlich `opacity: var(--opacity-disabled)`. Eine Deklaration, damit „nichts da“ ueberall gleich aussieht; keine zweite Schraffur in einer Feature-Datei. |
| **Focus-Ring** | `--focus-ring` (2px solid `--focus-ring-color` = `--color-primary`), `--focus-ring-offset` (2px), `--focus-ring-offset-inset` (-2px); Eingabefelder: `--color-border-focus` | Kein globaler Wildcard-Ring — der Browser-Default bleibt, wo eine Komponente nichts setzt. Wer `outline: none` setzt, liefert im selben Block Ersatz. Siehe „Focus-Visible". |
| **Font-Size** | `--font-size-xs` (12px), `--font-size-mini` (12px), `--font-size-sm` (13px), `--font-size-base` (15px), `--font-size-md` (16px), `--font-size-reading` (16px), `--font-size-lg` (18px), `--font-size-xl` (22px), `--font-size-2xl` (26px), `--font-size-3xl` (30px), `--font-size-4xl` (38px) | xs/sm/base/md = UI-Stufen, xs/mini = dichte UI (Caption, Token-Stats); lesbarer Text nie unter 12px. reading = Long-Form (Editor, Seitenansicht) und iOS-Zoom-Schutz (≥ 16px in Eingabefeldern). lg = Sub-Heading. xl = Card-Title-Standard. 2xl = Hero/H1, 3xl/4xl = Hero-Kennzahlen. Roher `px`/`rem`-Wert nur mit Allowlist-Eintrag ([font-size-scale.test.mjs](tests/unit/font-size-scale.test.mjs), Ratsche). |
| **Font-Family** | `--font-sans` (Inter), `--font-serif` (Source Serif 4), `--font-mono` (System-Monospace) | UI immer `--font-sans`, Reading-Frame + Headings `--font-serif`. `--font-mono` nur für Code, Logs, Tokens, Pfade, URLs, Tastenkürzel — **nie für Wörter aus dem Text** (Wörterbuch, Befund-Wort): die stehen in `--font-sans`. Kein ausgeschriebener Stack, kein nacktes `monospace` (Browser verkleinert es). |
| **Font-Weight** | `--fw-regular` (400), `--fw-medium` (500), `--fw-semibold` (600), `--fw-bold` (700) | `font-weight: 600` → `var(--fw-semibold)`. |
| **Line-Height** | `--lh-tight` (1.2), `--lh-base` (1.45), `--lh-relaxed` (1.6) | Headings/UI tight, Standard base, Reading-Frame relaxed. Rohwert ausser 0/1 nur im Bestand ([line-height-scale.test.mjs](tests/unit/line-height-scale.test.mjs), Ratsche). |
| **Letter-Spacing** | `--tracking-caps` (0.04em), `--tracking-caps-wide` (0.06em) | Nur zu `text-transform: uppercase`: caps für Labels, Badges, Tabellenköpfe; wide für Abschnitts-Titel (`.card-section-title`) und überschriftartige Gruppen-Köpfe. Negatives Tracking der Headings bleibt literal. |
| **Border-Width** | `--border-thin` (0.5px), `--border-thick` (2px) | Nur die **Abweichungen** vom Standard sind tokenisiert: dezenter Trenner bzw. Akzentband. Der Regelfall 1px steht literal (`border: 1px solid var(--color-border)`) — die Farbe ist das Token, die Breite nicht. Die 0.5px-Haarlinie zeichnet nur WebKit auf HiDPI (Safari, macOS-Client); Chromium und Firefox runden auf 1px, auch im Layout. Controls, die nebeneinander gleich hoch sein müssen, tragen darum dieselbe Randstufe: Default-`button` 1px wie Input/Select/Combobox-Trigger, `.btn-compact` `--border-thin` wie Compact-Combobox und Filter-Suchfeld ([control-border-parity.test.mjs](tests/unit/control-border-parity.test.mjs)). |
| **Radius** | `--radius-none` (0 — Badges/Tags/Pills, Listen-Elemente), `--radius-md` (3px — Inputs, Buttons), `--radius-lg` (6px — Cards, Popover-Menüs, Status-Banner), `--radius-xl` (10px — Modal, Confirm-Dialog, Shortcuts-Panel) | Editorial-Eckig bleibt Leitmotiv (Listen-Elemente hart auf 0), grössere Flächen leicht weichgespült. Nicht zu ad-hoc Pixel-Radius greifen; `calc()` auf `--radius-none` ist sinnlos (0 bleibt 0). |
| **Text-Farben** | `--color-text`, `--color-muted`, `--color-subtle`, `--color-faint` | Body / sekundär / tertiär (alle ≥ 4.5:1) / dekorativ. `--color-faint` ist **nie** lesbarer Text (Skeleton, Fokus-Dim) — tertiärer Text ist `--color-subtle`. **Vollton vs. Schrift:** `--color-success`, `--color-accent`, `--color-pending` und die Severity-Volltöne (`--color-stark/-mittel/-schwach`) sind Flächen-/Rand-/Dot-Farben; als `color:` gilt das `-text`-Pendant (`--color-ok-text`, `--color-accent-text`, `--color-warn-text`, `--color-stark-text`/`-mittel-text`/`-schwach-text`). **Auf `--color-tag-bg`** (Badge, Chip, Zähler) ist Sekundärschrift `--color-tag-text`, nie `--color-muted`/`--color-subtle` — die Tag-Fläche hellt im Dark-Theme auf und drückt muted unter 4.5:1. Gegated: [css-contrast.test.mjs](tests/unit/css-contrast.test.mjs) (Token-Paare), [css-rule-contrast.test.mjs](tests/unit/css-rule-contrast.test.mjs) (jede Regel mit Schrift und Fläche). |
| **Z-Index** | `--z-base` (1), `--z-sticky` (100), `--z-header` (200), `--z-spellcheck` (400), `--z-dock` (500), `--z-popover` (1000), `--z-overlay` (2000), `--z-popover-top` (2050), `--z-toolbar` (2100), `--z-modal` (9500), `--z-banner` (10000), `--z-modal-front` (11000), `--z-toast` (12000), `--z-tooltip` (12500), `--z-boss-screen` (13000) | Stapel-Reihenfolge — siehe Section „Z-Index-Stack" unten. |

---

## Motion-Patterns

**Use:** Ein-/Austritte von Karten, Popovers und Menüs. Fünf sanktionierte Mechaniken — keine weiteren Motion-Vokabeln erfinden.

1. **Karten-Eintritt: `cardFadeIn`** (CSS-Keyframe in [card-form.css](public/css/components/card-form/card-shell.css), `--transition-emphasized` = 0.3s `--ease-out`, `translateY(8px)` → 0). Kommt automatisch mit `.card`; kein `x-transition` zusätzlich (siehe „Karten").
2. **Popover-/Menü-Eintritt: `@starting-style`** — display-getriebene Elemente (Alpine `x-show`, selbst gerenderte Dropdowns) faden rein per `transition: opacity var(--transition-base)` + `@starting-style { .x { opacity: 0; } }`. **Nur Opacity** — kein Transform, damit Flip-/Anchor-Messungen (`offsetHeight` im `$nextTick`) unbeeinflusst bleiben. Austritt bleibt instant: ein Menü, das noch ausblendet, steht der nächsten Handlung im Weg. Eigener Eintritt: `.context-menu` ([context-menu.css](public/css/components/context-menu.css)), `.combobox-dropdown` ([combobox.css](public/css/components/combobox.css)), `.picker-popover`, Kopf-Popovers. **Jede andere Fläche trägt sich in [enter-fade.css](public/css/components/enter-fade.css) ein** (Palette, Fassungs-Reader, Popovers am Text, Slash-Menü, Reiter-Inhalt, neue Chat-Nachricht, Hinweisbalken), in beide Listen. Der Focus-Editor ist dort ausgenommen (`body:not(.focus-mode)`): über dem Schreibtext bewegt sich nichts. Gegated: [enter-fade.test.mjs](tests/unit/enter-fade.test.mjs).
3. **Kartenwechsel: View Transition** — der generische Karten-Toggle (`_toggleCardGeneric` + Helper `_withCardTransition` in [_shared.js](public/js/app/app-view/_shared.js)) wickelt Flag-Wechsel in `document.startViewTransition` (die alte Hauptansicht blendet in `--duration-slow` aus, die neue darunter per `cardFadeIn` ein). Aufgenommen wird nur die alte Ansicht, nie die Wurzel (`:root { view-transition-name: none }`, [layout/view-switch.css](public/css/layout/view-switch.css)) und nie die neue Karte: was aufgenommen ist, nimmt bis zum Ende der Blende keinen Klick an. Progressive Enhancement: ohne Support läuft der Callback direkt. Regeln: Netzwerk (`_ensurePartial`) **vor** der Transition; DOM-Endzustand (inkl. `$nextTick`) **im** Callback. Reduced-Motion wird in [tokens/motion.css](public/css/tokens/motion.css) via `::view-transition-*`-Override gekappt. Bespoke-Toggles, die den Cross-Fade wollen, nutzen denselben Helper (`toggleKapitelReviewCard`, `selectPage` aus einer anderen Karte). Vor dem neuen Snapshot wartet der Helper höchstens 250 ms auf die Lade-Hooks der eben eingeblendeten Karten (`settleShowLoads` in [card-lifecycle.js](public/js/cards/card-lifecycle.js)): die Karte blendet geladen ein statt leer mit nachspringenden Kacheln. Ein `onShow`, das seinen Load per Microtask anstösst, gibt dafür das Promise zurück (Muster: `scheduleLoad` in [book-overview-card.js](public/js/cards/book-overview-card.js)). Abschnitt → Abschnitt läuft ohne Transition: die Editor-Karte bleibt stehen, der alte Text bleibt bis zum neuen sichtbar (`resetPage({ keepView })`, gedimmt via `.page-content-view--swapping`). Solange der Callback läuft, rendert der Browser nicht und `requestAnimationFrame` feuert nicht — Alpine wendet `x-show` aber genau dort an. Kippt ein Flag in diesem Fenster hin und her, lief ohne Gegenmittel ein verspätetes Einblenden nach dem letzten Ausblenden (Flag `false`, Karte sichtbar). Abgefangen app-weit in [x-show-guard.js](public/js/app/boot/x-show-guard.js) (im `alpine:init`, verspätete Rückrufe laufen nur, wenn sie noch zum zuletzt gewünschten Zustand passen); bei einem Alpine-Update dort prüfen, ob die Interna noch so heissen. Gegated: [view-switch-no-gap.spec.js](tests/e2e-app/view-switch-no-gap.spec.js), [notebook-page-skeleton.spec.js](tests/e2e-app/notebook-page-skeleton.spec.js), [x-show-guard.spec.js](tests/e2e-app/x-show-guard.spec.js). **Kartenwechsel-Indikator:** solange ein Wechsel der Hauptansicht läuft, steht die alte Ansicht deutlich gedimmt (`--opacity-muted`) und klick-gesperrt, mittig im Hauptbereich dreht ein Spinner (`::before`, sticky), oben läuft ein Balken in Akzentfarbe (`::after`, fixed), `.layout-main` trägt `aria-busy` (Klasse `.layout-main.is-view-switching` in [layout/view-switch.css](public/css/layout/view-switch.css), Zustand `$store.shell.viewSwitching`, Mechanik ausschliesslich [app/view-switch.js](public/js/app/view-switch.js)). Ziel: wer in der Palette Enter drückt, sieht innerhalb ~100 ms, dass etwas geht — gemessen am Prod-Buch (Dark-Theme, CPU 4×): erstes Signal nach ~100 ms, Spinner/Balken laufen ohne Standbild bis zur Karte; ein leichtes Dimmen (0.75) war im Dark-Theme nicht wahrnehmbar. Jeder Pfad, der eine Hauptansicht wechselt, klammert seine Awaits mit `const sw = await startViewSwitch([partials])` … `finally { endViewSwitch(sw) }` und reicht `{ switchToken: sw }` an `_withCardTransition`. Kalt (Partial noch nicht gemountet): Indikator sofort und ein gemalter Frame, **bevor** der blockierende Mount beginnt; warm: erst nach 150 ms, schnelle Wechsel flackern nicht. **Steht der Indikator, läuft kein Cross-Fade:** im Transition-Callback malt der Browser gar nicht, auch Compositor-Animationen frieren ein — das Rendern der neuen Karte sähe wieder tot aus (gemessen ~1 s Standbild); die Karte blendet dann über `cardFadeIn` ein. Der Indikator endet im selben Schritt, der die neue Ansicht einschaltet (beim Cross-Fade im Callback, vor dem neuen Snapshot) — die neue Karte erscheint nie gedimmt. Ein jüngerer Wechsel überholt den älteren (Token), ein hängender geht nach 15 s aus. Kein Opacity-Übergang beim Einblenden (der Frame vor dem Mount zeigte nur den Startwert); Spinner und Balken animieren nur `transform`, damit sie während des Mounts im Compositor weiterlaufen. Ist das Partial nicht ladbar, schaltet der Wechsel nicht um (keine leere Karten-Hülle). Konsumenten: `_toggleCardGeneric`, `closeCard`, `_jumpToMainCard` (Indikator-Sprünge in Recherche/Plot), `toggleKapitelReviewCard`, `selectPage` (`deferClose`). Gegated: [view-switch-indicator.spec.js](tests/e2e-app/view-switch-indicator.spec.js), [view-switch.test.mjs](tests/unit/view-switch.test.mjs).
4. **Leisten, Seitenbaum, Ablage: `moveLayout(apply)`** ([layout-move.js](public/js/app/layout-move.js)) — der Zustand kippt sofort, das Raster steht sofort in der Endlage, danach laufen die Spalten aus ihrer alten Lage dorthin (Web Animations: `transform`, `clip-path`, `opacity`): Leisten fahren von rechts herein, der Baum von links, die Abschnitts-Karte gleitet und wächst über den frei gewordenen Platz. Bricht der Lesetext um («kurz gross», schmales Fenster), blendet die Karte ein; löst eine Leiste eine andere ab, blendet sie an deren Platz ein. Was zugeht, blendet in 150 ms zum Rand hin aus (`data-leaving`: aus dem Fluss, ohne Klicks; beim Ablösen an Ort und Stelle), während der Text schon nachrückt. Ab 1280 px, sonst und bei `prefers-reduced-motion` ohne Bewegung. **Keine Transition auf `grid-template-columns`/`width`** (bricht einen langen Abschnitt in jedem Frame neu um) und **keine View Transition** (hält das Bild vorher an). Aufrufer: `_openAside`, `closeAside`, `toggleAsideZoom`, `toggleSidebar`, Ablage, `toggle<L>` der Board-Chats. Gegated: [aside-pair.spec.js](tests/e2e-app/aside-pair.spec.js).
5. **Dialoge:** jedes native `<dialog>` blendet samt Hintergrund ein und aus (Regel auf `dialog` in [dialog-shell.css](public/css/components/dialog-shell.css), `allow-discrete`) — nichts pro Dialog nötig.

**Hover hat zwei sanktionierte Mechaniken** (nicht mischen, nicht neu erfinden): **(A) Alpha-Wash** — `background: var(--color-hover)` bzw. `color-mix`-Tint (Buttons, Listen-Rows, Options, Ghost-Icon-Buttons); **(B) Fill-Flip/Kanten-Signal** — Hintergrund-/Border-Wechsel auf einen benachbarten Flächen-Token (outlined `.icon-btn` → `--color-surface`, Tabs → Textfarbe, `.card` → Akzent-Border). Neue Komponenten wählen A, ausser sie sind outlined-Chips auf Papier-Ton.

---

## Alpine-Plugins (Inventar)

**Use:** Vier offizielle Plugins sind geladen — vendored unter `public/vendor/alpine-<name>-3.15.12.min.js`, als `<script defer>` **vor** dem Alpine-Core in [index.html](public/index.html). Kein Lazy-Load: der Core registriert für jede nicht geladene Plugin-Direktive einen Stub, der beim Antreffen nur warnt.

| Direktive | Plugin | Wofür — und wo die Regel steht |
|---|---|---|
| `x-anchor` | anchor | Popover am Trigger verankern (Floating UI). Siehe „Combobox". |
| `x-trap` | focus | Focus-Trap in Overlays, die kein natives `<dialog>` sind. Siehe „Overlay-Focus-Trap". |
| `x-collapse` | collapse | Animierte Panel-Höhe. Kommt automatisch über `collapsible` — siehe „Klappbarer Section-Toggle". |
| `x-resize` | resize | ResizeObserver als Direktive. **Nur für neuen Code**, siehe unten. |

**`x-resize` — Regel:** neue Grössen-Beobachtung im Template deklarieren (`x-resize="_bandWidth = $width"`), statt in der Karte einen `ResizeObserver` samt Teardown zu bauen. Die **bestehenden** sechs handgerollten Observer bleiben, wie sie sind ([ereignisse-card.js](public/js/cards/ereignisse-card.js), [comment-rail-layout.js](public/js/editor/comment-rail-layout.js), [format-marks.js](public/js/editor/notebook/format-marks.js), [editor-spellcheck/controller.js](public/js/cards/editor-spellcheck/controller.js), [share-reader/layout.js](public/js/share-reader/layout.js)) — sie brauchen eigenes rAF-/Doppel-rAF-Scheduling und beobachten teils Elemente, die es zur Init-Zeit noch nicht gibt; `x-resize` kann beides nicht. Kein Retrofit „weil man eh in der Datei ist".

**Nicht geladen, mit Absicht:** `sort` (2D-DnD + Nesting → SortableJS, siehe [sortable-dnd.js](public/js/sortable-dnd.js)), `persist` (Keys sind pro User **und** Buch skopiert und stehen erst nach `/config` fest → [local-prefs.js](public/js/local-prefs.js)), `intersect` (die vorhandenen IntersectionObserver brauchen `root`/`rootMargin` und dynamische Element-Sets), `mask` (Zahlen-Formatierung gehört in `numInput`, sonst zwei Wahrheiten im selben Feld), `morph` (kein HTML-over-the-wire; Partials werden frisch gemountet). Neues Plugin ⇒ erst hier begründen, dann laden.

---

## Klappbarer Section-Toggle (Accordion)

**Use:** Sekundärer Inhalt in einer Karte, der per Default zu sein soll (Legenden, Zusammenfassungen, Details).

Eine eigenständige, per-Boolean klappbare Sektion nutzt **`Alpine.data('collapsible')`** aus [public/js/collapsible.js](public/js/collapsible.js). Die Komponente besitzt den Open-State (`open`), die Toggle-Logik, die ARIA-Kopplung und die Chevron-Rotation; Konsumenten verdrahten nichts mehr von Hand, sondern spreaden drei `x-bind`-Objekte (`trigger`/`chevron`/`panel`).

**Markup (Pflicht):**
```html
<div class="collapsible-wrap" x-data="collapsible()">   <!-- collapsible(true) für initial offen -->
  <button type="button" class="collapsible-toggle" x-bind="trigger">
    <span class="history-chevron" x-bind="chevron" aria-hidden="true"></span>
    <span x-text="$app.t('bereich.toggle')"></span>
  </button>
  <div x-bind="panel" x-cloak class="collapsible-section">…Inhalt…</div>
</div>
```

- `x-data="collapsible()"` auf ein Element, das **Trigger und Panel umschliesst** (oft die bereits vorhandene `.collapsible-wrap`/`section`). `collapsible(true)` für per Default offen.
- `x-bind="trigger"` (setzt `type`, `@click`→toggle, `:aria-expanded`), `x-bind="chevron"` (rotiert via `.open`), `x-bind="panel"` (`x-show` + `x-collapse`). Der `.history-chevron`-Span braucht **keinen** Inhalt (CSS-Mask-Icon) — kein `›`, kein `<svg>`.
- In `x-for`-Schleifen pro Item eine eigene `x-data="collapsible()"`-Instanz (Default-Wert darf die Loop-Variable lesen, z.B. `collapsible(role === 'body')`).

**Parent-gesteuerter State** (persistiert, oder vom Parent zurückgesetzt — z.B. Reset bei Buchwechsel): zusätzlich `x-modelable="open" x-model="parentVar"` koppeln (analog combobox/numInput). Beispiel: [public/partials/plot-beat-edit.html](public/partials/plot-beat-edit.html).

`.collapsible-wrap` (block-Container, Spacing pro Section) + `.collapsible-section` (Linie links, Innenabstand) + `.collapse-panel` (setzt der `panel`-Spread automatisch: `display: flow-root`) leben in [public/css/components/primitives.css](public/css/components/primitives.css).

**Öffnen/Schliessen animiert die Panel-Höhe** — `x-collapse` (@alpinejs/collapse) reist im `panel`-Spread mit, Konsumenten-Markup bleibt unverändert. Drei Folgen:
- **Das Panel trägt selbst kein Styling.** Das Plugin animiert ausschliesslich `height`; vertikales Padding, Margin oder ein Border **am Panel** bleibt als Boden der Animation stehen, die Höhe hält dort bis zum Ende der Transition und springt dann per `display: none` weg — sichtbares Ruckeln beim Zu- und Aufklappen. Ebenso kein `display: flex/grid` und kein `max-height`/Scrollen am Panel. Abstände, Rahmen, Layout und Scroll-Deckel gehören an ein **Kind**:
  ```html
  <div x-bind="panel" x-cloak>
    <ul class="feature-liste">…</ul>   <!-- Klasse, Abstand, Grid hier -->
  </div>
  ```
  Kind-Margins bleiben in der gemessenen Höhe, weil der Spread dem Panel `.collapse-panel` (`flow-root`) gibt — nichts selbst deklarieren. Einzige Ausnahme ist `.collapsible-section`: sie hält ihre Abstände als Spacer-Pseudoelemente in der animierten Höhe und zeichnet die Linie als Hintergrund; Zusatzklassen daneben nur für Text-Stil (Schrift, Farbe), nie für Box-Geometrie. Gegated statisch durch [tests/unit/collapsible-panel-style.test.mjs](tests/unit/collapsible-panel-style.test.mjs) (jede Klasse direkt am Panel wird gegen das CSS geprüft), am Verlauf durch [tests/e2e-app/collapsible-section-collapse.spec.js](tests/e2e-app/collapsible-section-collapse.spec.js).
- Das Plugin setzt **`overflow: hidden`** auf das Panel, solange es zu ist und während es auf- oder zuklappt; nach dem Aufklappen nimmt es das Inline-`overflow` wieder weg (`after`-Callback von `in()` in [alpine-collapse](public/vendor/alpine-collapse-3.17.6.min.js): `t.style.overflow=null`, sobald die Endhöhe erreicht ist). Absolut positionierte Kinder (Kebab-Menü, Popover) wären also mindestens während der Animation abgeschnitten — die gehören ohnehin per `x-teleport` in den Top-Layer (siehe „Context-Menu"), nicht ins Panel. Eine `combobox` darf ins Panel: ihr Dropdown sitzt per `x-anchor:….fixed` ([combobox.js](public/js/combobox.js)) `position: fixed` und entkommt dem `overflow` jedes Vorfahren — Grenze ist nur ein Vorfahr mit `container-type`/`transform` (siehe css/CLAUDE.md „`container-type` nie über einem Popover").
- **Kein `x-transition` zusätzlich** aufs Panel (analog `.card`/`cardFadeIn`): zwei konkurrierende Mechaniken auf demselben Element wirken wabbelig. Reduced-Motion braucht keinen Sonderfall — der globale `transition-duration: 0s !important`-Override in [tokens/motion.css](public/css/tokens/motion.css) greift, und Alpines Transition-Helper liest die berechnete Dauer.

**Regeln:**
- Chevron rotiert via `.history-chevron.open` (90°). CSS in [public/css/components/primitives.css](public/css/components/primitives.css). Nur die Klasse `.open` dreht — **nicht** `.is-open` o.ä.
- Button-Stil `.collapsible-toggle` (uppercase, kleinere Schrift, `inline-flex`). CSS in [public/css/components/primitives.css](public/css/components/primitives.css).
- **Plakette im Toggle** steht als direktes Kind hinter dem Label-`<span>`: Anzahl als `.count-badge`, Status/Wert als `.badge.badge--sm` (die normale `.badge` ist grösser als das 11-px-Label). Den Abstand trägt der Gap des Toggles, nie die Karte. Gegated: [badge-single-place.test.mjs](tests/unit/badge-single-place.test.mjs), Geometrie in [collapsible-section-collapse.spec.js](tests/e2e-app/collapsible-section-collapse.spec.js).
- Kein `<details>`/`<summary>` — nicht stylebar genug, andere optische Sprache.
- **Nicht** für Listen-/Tree-Row-Chevrons verwenden, die per `selectedXId === item.id` oder einer Per-Item-Map (`chapterOpen[id]`, Tree-`item.open`) gesteuert werden — das ist Single-Select-/Tree-Expansion, kein eigenständiger Boolean-Toggle. Dort bleibt die `.history-chevron`-Rotation, der State aber im Selektionsmodell. Ebenso Sonderfälle mit eigener Persistenz (localStorage) oder State, der in eine Berechnung einfliesst.
- **Toggle-Button NICHT lokal auf `display: flex; width: 100%` umstellen.** Hat in der Vergangenheit horizontalen Wackel-Shift beim Öffnen verursacht (PDF-Export-Karte). Block-Stapelung kommt vom `.collapsible-wrap`-Container, nicht vom Button selbst.
- **„Wackelt beim Öffnen"-Symptom** = Chevron-Rotation läuft nicht ODER Toggle ist auf full-width gestreckt. Ursache 1 (vertikal): `--transition-slow` ist invalid (z.B. zirkuläre Definition) → in DevTools auf `0.15s ease` prüfen; Token reparieren reicht für die ganze Karte. Ursache 2 (horizontal nach rechts): Toggle ist `display: flex; width: 100%` und ändert beim Klick die Layout-Box → Default `inline-flex` zurücksetzen, in `.collapsible-wrap` einwickeln. Springt die **Höhe** statt zu gleiten, fehlt das collapse-Plugin (Core-Stub warnt in der Konsole) oder das Panel trägt eine eigene `height`/`max-height`-Regel, gegen die das Plugin anschreibt. **Ruckelt es am Ende des Zuklappens** (bzw. am Anfang des Aufklappens), trägt das Panel Padding/Margin/Border — Styling ans Kind verlegen (siehe oben).

**Beispiele:** Kontinuitäts-Zusammenfassung [public/partials/kontinuitaet.html](public/partials/kontinuitaet.html), Figuren-Legende [public/partials/figuren.html](public/partials/figuren.html), PDF-Export-Sektionen [public/partials/pdf-export.html](public/partials/pdf-export.html).

---

## Karten (`.card`)

**Use:** Hauptansicht im Buchscope (Figuren, Orte, Szenen, …).

**Regeln:**
- Wurzel `<div class="card card--<key>" x-data="xxxCard" x-show="$app.showXxxCard" x-cloak>`. **`card--<key>` Pflicht** — auch wenn die Karte den Akzent (noch) nicht visuell nutzt, hängt die `--card-accent`-Custom-Property dran und steht für künftige Anchor-Bar/Title-Underline/Severity-Marker bereit.
- **Animation: nur CSS (`cardFadeIn` aus [public/css/components/card-form.css](public/css/components/card-form/card-shell.css), 0.3s `--ease-out`).** Kein `x-transition` auf `.card` — translateY × scale konkurriert sichtbar bei grossen Karten (Szenen, Figuren), wirkt wabbelig. Neues Karten-Element nur `x-show="…" x-cloak`.
- **Fläche: flach + Akzent-Wash.** Kein Baseline-/Hover-Schatten auf `.card` — die Kante tragen Border (`--border-thin`) + 2px-Akzentband. Der Hintergrund ist ein hauchdünner Verlauf aus dem Karten-Akzent (`color-mix` 4% in `--color-surface`, läuft nach ~110px in die Surface aus). Hover verstärkt die Seiten-/Unterkanten Richtung Akzent (`border-inline-color`/`border-bottom-color` — nie der `border-color`-Shorthand, der würde das Akzentband umfärben).
- **Titel-Tintung:** `.card-title` zieht via `color-mix` 30% Richtung `--card-accent` (Fallback neutral). Kommt automatisch mit — pro Karte nichts deklarieren.
- Header: `.card-header` mit `.card-header--subline` für Buchtitel + Timestamp.
- Status-Hinweis: `.card-status` (Loading/Empty), `.card-status--error` für Fehler.
- Empty-State: `<div x-show="…" class="card-status" x-text="$app.t('common.noDataYet')"></div>`.

**Akzentfarbe pro Karte (Single-Source-of-Truth):**
- Hue-SSoT in [tokens/colors.css](public/css/tokens/colors.css): pro Karte **eine** Zeile `--card-accent-<key>: oklab(from #<light-hue> …)`. Dieselbe Formel gilt in beiden Themes; das Theme setzt nur die Regler `--accent-lift`/`--accent-chroma`/`--accent-floor` (Light neutral, Dark aufhellen + leicht entsättigen). OKLab statt OKLCH, weil fast graue Akzente dort keinen Farbton haben und ins Rötliche kippen.
- Mapping `.card--<key> { --card-accent: var(--card-accent-<key>); }` zentral in [public/css/card-accents.css](public/css/card-accents.css).
- Akzent als Schrift auf seiner eigenen Tönung: `color-mix(in srgb, var(--card-accent) var(--figpal-text-mix), var(--color-text))`, nie der blanke Akzent (hell bis 3:1 hinunter). Gegated: [css-rule-contrast.test.mjs](tests/unit/css-rule-contrast.test.mjs).
- `.card` rendert `--card-accent` automatisch als 2px Top-Border, Hintergrund-Wash und Titel-Tintung (Fallback neutral). Pro-Karten-CSS muss davon nichts selbst deklarieren — nur ergänzende Anwendungen (Anchor-Bar, Title-Underline) brauchen `var(--card-accent)`.
- Neue Karte: Nachbarzeile in `tokens/colors.css` kopieren und den Hex-Wert setzen, Mapping in `card-accents.css`, Klasse `card--<key>` am Wurzel-Div setzen.

**Eyebrow (optional, Editorial-Pattern):**
- Kleine, gesperrte Caps-Zeile über dem `.card-title` für Kontext-Label (Buchname, Sektion, Rubrik), wenn der Titel selbst die Funktion benennt.
- Markup: `.card-eyebrow` als erstes Element in `.card-header-titlebar`, danach `.card-title`. Column-Flex sorgt für visuelle Order.
- Use-Case: Titel = Funktion ("Übersicht", "Statistik", "Lektorat"), Eyebrow = Subjekt (Buchname). Vermeidet redundante Titel-Strings vom Typ "Übersicht: {name}".
- CSS in [public/css/components/card-form.css](public/css/components/card-form/card-shell.css), Konsumenten setzen nur Markup.

```html
<div class="card-header">
  <div class="card-header-titlebar">
    <span class="card-eyebrow" x-text="$app.selectedBookName"></span>
    <span class="card-title" x-text="$app.t('overview.title')"></span>
  </div>
  <div class="card-actions">…</div>
</div>
```

**Header-Action-Buttons — Vorbild ist die Notebook-Seitenansicht-Toolbar (SSoT):** Die Aktions-Icons im Karten-Header folgen exakt dem Cluster der Einzelseiten-Ansicht ([public/partials/editor-notebook.html](public/partials/editor-notebook.html), `.card-actions--grouped`). Konkret:
- **Container:** `.card-actions` (Gap `--space-6`), bei ≥2 semantischen Bündeln `.card-actions--grouped` + `.action-sep`. **Nie** Buttons direkt in `.card-header-aside` setzen — dessen Gap (`--space-14`) ist für Status-/Token-Cluster gedacht und reisst die Icons sichtbar weiter auseinander als auf allen anderen Karten.
- **Button-Klasse:** `icon-btn icon-btn--ghost` (transparent bis Hover, einheitliche 28×28-Chips). **Nicht** der umrandete `.icon-btn` (default/outlined) für Header-Cluster.
- **Aktiver Toggle** (Panel offen, Fullscreen ein): `:class="{ 'is-active': … }"` + `:aria-pressed` — nicht eine eigene `.primary`/`.active`-Klasse.
- **Reihenfolge im Board-Kopf** (Plot, Ideen, Recherche, Motiv): Rückgängig/Wiederholen · Fachaktionen · Chat · Vollbild zuletzt. Gegated: [view-menu-consistency.test.mjs](tests/unit/view-menu-consistency.test.mjs).
- **Schliessen im Cluster:** liegt der Close-Button mit weiteren Aktionen in derselben `.card-actions`-Reihe, ist er ebenfalls `icon-btn icon-btn--ghost` mit `#x`-Sprite (nicht der abgesetzte `.btn-card-close`, der nur für den Header-Close hinter der `.card-actions`-Reihe gilt — siehe [Action-Icon-Library](#action-icon-library-verbindlich) „Schliessen"). `.btn-card-close` trägt dieselbe Ghost-Optik (28×28, `--icon-ghost-fill`, `--color-text`), damit er neben den Aktions-Icons gleich gross und gleich gewichtet steht; eigen sind nur Abstand und Position.
- **Schliessen-× nur an Neben-Karten.** Eine Karte, die als `aside-split-aside` mit eigenem Offen-Zustand **neben** einem Hauptinhalt steht (Abschnitts-Chat, Ideen, Referenz neben dem Editor; Plot-, Ideen-, Recherche-Chat neben ihrem Board), trägt `.btn-card-close` hinter `.card-actions`. **Hauptkarten tragen kein ×** — sie schliessen über ihren Eintrag in der Navigation bzw. die Kachel (dort ist das Öffnen, dort das Schliessen). Ausnahmen mit Grund (Teilen-Karte: × kehrt zum Ausgangs-Abschnitt zurück; Onboarding: × blendet dauerhaft aus) stehen in [card-head-single-place.test.mjs](tests/unit/card-head-single-place.test.mjs). Die drei Leisten neben dem Editor schliessen über `$app.closeAside()`. Der Close-Handler ruft nie `$app.toggleXxxCard()`: bei Karten mit `onReclick: 'refresh'` deutet der Toggle den zweiten Aufruf als Neuladen, das × liesse die Karte offen.
- **Untertitel** unter dem Titel ist immer `.card-subline` in der `.card-header-titlebar` (keine `.card-subtitle`, kein Untertitel neben dem Titel im flachen Kopf). **Eyebrow** = Buchname bei jeder buchbezogenen Karte. Die Leisten neben dem Editor nennen dort ihren Ort: Abschnitt (Chat, Ideen, Referenz, Kontinuität), Kapitel (Kapitel-Ideen) oder Buch (Ablage, Abschnitt daneben); gegated in [card-head-single-place.test.mjs](tests/unit/card-head-single-place.test.mjs).
- **Mobile (`≤700px`):** Header mit `.card-header-titlebar` bleibt eine **Zeile** — die Aktionen (`.card-actions` / `.card-header-aside`) bleiben oben rechts verankert, die Titelspalte schrumpft und der Titel bricht bei Bedarf um (nicht die Icons in eine eigene Zeile drücken). Geregelt zentral über `.card-header:has(.card-header-titlebar)` in [card-form.css](public/css/components/card-form/card-shell.css) — pro Karte nichts deklarieren. Reine Text-Button-Leisten **ohne** Titelspalte (`.card-header > .card-actions`, z.B. Export/Admin) sind ausgenommen und behalten den Full-Width-Stack.

Referenz-Cluster: [public/partials/recherche.html](public/partials/recherche.html) (Chat / Vollbild als Ghost-Paar).

---

## Karten-Innenraum

**Use:** alles, was INNERHALB einer `.card` liegt. `.card` selbst regelt Rahmen, Akzent und Kopfzeile ([Karten](#karten-card)) — hier steht, wie der Inhalt darunter organisiert ist. CSS: [components/card-form/card-blocks.css](public/css/components/card-form/card-blocks.css).

**Warum das ein Pattern ist und keine Geschmacksfrage:** Tokens allein erzeugen keine gleiche Organisation. Sie garantieren nur, dass ein *willkürlicher* Abstand aus einer Liste von 16 gewählt wird. Solange jeder Block seinen Abstand selbst mitbringt, ist der sichtbare Abstand zwischen zwei Blöcken die Summe zufällig kollidierender Eigenmargins — und er ändert sich, sobald ein Block dazwischenrutscht. Genau daran driftete es: 62 Hinweis-Klassen mit demselben Aussehen, 25 identische Kopfzeilen mit fünf verschiedenen Gaps, vier Toolbars mit vier verschiedenen Höhen unter demselben Header.

### Rhythmus: zwei Stufen, mehr nicht

| Token | Wert | Wofür |
|---|---|---|
| `--card-gap-section` | 16px (`--space-lg`) | zwischen zwei eigenständigen Blöcken |
| `--card-gap-tight` | 8px (`--space-sm`) | innerhalb eines Blocks (Titel → Inhalt, Balken → Statuszeile) |

Blöcke im Kartenkörper bekommen `.card-section`; den Abstand setzt der **Nachbar-Selektor**, nicht der Block:

```html
<div class="card card--motiv" x-data="motivCard">
  <div class="card-header">…</div>

  <div class="card-section">
    <div class="card-section-head">
      <h3 class="card-section-title">Motive</h3>
      <button class="btn-compact">Neu</button>
    </div>
    <p class="card-hint">Was hier steht und warum.</p>
  </div>

  <div class="card-section">…</div>
</div>
```

**Nachbar-Selektor (`+`), nicht `margin-bottom` + `:last-child`.** Die Blöcke hängen fast alle an `x-show`. Ein `display:none`-Element zählt für `:last-child` mit — der sichtbare Block davor behielte also seinen Abstand und die Karte bekäme einen Leerraum am Fuss. Beim Nachbar-Selektor trägt immer der **folgende sichtbare** Block den Abstand; ein ausgeblendeter Nachbar erzeugt keinen.

Dieselbe Mechanik gilt fuer Bausteine, die kein `.card-section` sind, aber aufeinander folgen: `.card-hint + .filter-bar` traegt `--card-gap-section`. Ein Hinweis bringt selbst keinen Abstand mit (`margin: 0`) — ohne diese Regel klebte das Suchfeld am Erklaertext und beide laesen sich als ein Block statt als zwei Zeilen.

### Die Bausteine

| Klasse | Rolle | Modifier |
|---|---|---|
| `.card-section` | Block im Kartenkörper | — |
| `.card-section-head` | Titel links, Aktionen/Zähler rechts | `--baseline` (Text gegen Text), `--intro` (Reiterkopf: Satz als `.card-hint` links, Stand und Lauf-Knöpfe in `.card-section-head__actions` rechts) |
| `.card-section-title` | gesperrte Caps-Zeile über dem Abschnitt — auch in Leseansichten (Review, Lektorat, Figuren-Detail) | `--inline` (Label vor dem Wert im Fliesstext) |
| `.card-hint` | grauer Erklärsatz | `--sm` (12px), `--right`, `--warn`, `--lead` (Einleitung, 60ch) |
| `.card-status` | Lade-/Leer-/Fehlerzeile | `--error` |
| `.muted-msg` | gedämpfte Zustandsmeldung | `--sm`, `--block`, `--spaced` |
| `.progress-bar-wrap` + `.progress-bar` | Fortschritt ohne Job (Ziel, Meilenstein, Lineal); Job-Fortschritt baut die Direktive `x-job-progress` | — |
| `x-job-progress` (Element leer) | laufender Job in einer `.card`: 3 px hoher Balken an ihrer Oberkante, als Hintergrund gemalt (`--job-progress`, `data-job-running`, [card-shell.css](public/css/components/card-form/card-shell.css)); das Element selbst zeigt erst nach dem Lauf die Statuszeile. Ausserhalb einer Karte (Status-Panel der Komplettanalyse) Balken, Status und der umrandete Knopf «Abbrechen» mit Stopp-Quadrat (`square`, gefüllt: leer neben Text liest es sich als Checkbox; nicht Ghost: auf Touch fehlt der Hover) als Block. Gegated: [job-progress-single-place.test.mjs](tests/unit/job-progress-single-place.test.mjs), [job-progress-cancel.spec.js](tests/e2e-app/job-progress-cancel.spec.js) | — |
| `.filter-bar` | Listenfilter (siehe [Filter-Bar](#filter-bar-listenfilter)) | `--inline` |
| `.card-edit-panel` | gerahmter Anlegen-/Bearbeiten-Block über einer Katalog-Liste (Akzentleiste links) — Schauplätze, Quellen, Weltfakten | — |

**`.card-hint` vs. `.muted-msg`:** der Hinweis **erklärt** und steht dauerhaft unter seinem Element; die Meldung **berichtet einen Zustand** („keine Einträge", „zuletzt geprüft am …") und erscheint an der Stelle des fehlenden Inhalts.

**`.card-section-title` vs. `.section-heading`:** die Caps-Zeile ordnet ein (Rubrik, gesperrt, `--font-size-xs`), `.section-heading` ([analysis/analysis.css](public/css/analysis/analysis.css)) ist ein Serif-Zwischentitel im Fliesstext. Zwei Dinge, beide legitim — nicht zusammenlegen.

### Regeln

1. **Ein Hinweistext bringt keinen Abstand mit** (`margin: 0`). Der Abstand kommt aus dem Fluss. Wer einen `margin-bottom` an einen Hinweis schreibt, baut die Drift neu. Den Fluss regelt `card-blocks.css`: Einleitung direkt in der Karte (`.card > .card-hint`) hat `--card-gap-section` zum nächsten Block, eine Notiz im Formular (`.card-form-field-note`/`.card-form-hint`) `--card-gap-tight` zur nächsten Zeile und zum Knopf darüber.
2. **Kein feature-eigener Nachbau.** `.motiv-hint`, `.xyz-section-head`, `.abc-intro` sind der Anti-Pattern-Name. Braucht die Karte eine Abweichung, trägt die Feature-Klasse **nur die Abweichung** neben der generischen — Muster: `.settings-section > .card-section-title { margin-bottom: var(--card-gap-section); }`, `.card-empty-hint { max-width: 32em; }`.
3. **Toolbars: eigene horizontale Geometrie ja, eigener vertikaler Abstand nein.** `.card-toolbar` ist der Regelfall; `.organizer-toolbar` (nowrap) und `.motiv-toolbar` (Gruppen) weichen horizontal ab, tragen aber dieselbe `--card-gap-section` nach unten und **keinen** Abstand nach oben — den liefert die Kopfzeile.
4. **Abstände kommen aus der Token-Skala**, nie als roher `rem`-/`px`-Wert. Gegated durch [tests/unit/spacing-scale.test.mjs](tests/unit/spacing-scale.test.mjs) (Ratsche mit Allowlist, Muster von `loc-limits`). `em` ist ausgenommen — es ist schriftgrössen-relativ und damit eine andere, bewusste Aussage.
   **Mindestabstand 4 px** zwischen umrandeten Bedienelementen, Beschriftung und Feld, Hinweis und nächstem Block (Regelfall zwischen Bedienelementen: `--space-sm`). Ausgenommen sind Segment-Gruppen. Gegated am gerenderten Bild: Karten-Rundgang in [smoke.spec.js](tests/e2e-app/smoke.spec.js) mit [_helpers/element-spacing.js](tests/e2e-app/_helpers/element-spacing.js), jede Karte samt Reitern.
5. **Ein globaler Klassenname hat einen eindeutigen Besitzer.** `.card-status`, `.muted-msg`, `.progress-bar*`, `.filter-bar*` und `.stale-cleanup-row` leben in `card-blocks.css` — nicht in der Feature-Datei, die sie zufällig zuerst brauchte. Sonst hängt die Darstellung an der Ladereihenfolge zweier unbeteiligter Dateien (gleiche Begründung wie [status-msg.css](public/css/components/status-msg.css)).

---

## Combobox (Auswahlfeld)

**Use:** Jedes Auswahlfeld. Ersetzt natives `<select>`.

**Markup + Pflicht-Attribute** stehen in [CLAUDE.md](CLAUDE.md) (harte Regel „Combobox statt `<select>`"), weil Architektur (`x-data="combobox(...)"`, `x-modelable`, `x-effect`-Datenfluss) primär Alpine-Verhalten ist.

**Hier (visuelles):**

**Grösse muss mit umliegenden Form-Elementen matchen** — Combobox in Zeile mit `<input>`/`<button>` MUSS dieselbe Geometrie haben. Helper ist per Default **compact**; neben default-Input/Button → Object-Form `combobox({ placeholder, compact: false })`. Details + Compact-/Default-Sets siehe [Regel: Gleiche Höhe pro Form-Zeile](#regel-gleiche-höhe-pro-form-zeile). **Innerhalb `.card-form-row`** rendert auch eine compact-Combobox automatisch in Feldgrösse (volle Höhe + Surface-Hintergrund), damit sie zu den `<input>`-Feldern derselben Form passt — CSS-Override in `combobox.css`, kein Per-Call-Flag nötig.

**Mobile = am Trigger verankert wie Desktop** — das Dropdown öffnet auf allen Geräten direkt unter dem Trigger (x-anchor, Flip nach oben wenn unten kein Platz). Kein Bottom-Sheet, kein Backdrop — das Popup bleibt im Kontext des angetippten Felds. Auf Touch (`innerWidth <= 600` **oder** `(hover: none) and (pointer: coarse)` — letzteres erfasst Tablets/breite Phones) wird **nicht** auto-fokussiert: der Fokus würde die Bildschirm-Tastatur öffnen, deren `resize` das verankerte Popup verschöbe; die Liste ist auch ohne Fokus voll bedienbar (`_isMobile()` in `combobox.js` steuert diesen Auto-Fokus-Skip). Tippt der User auf Touch selbst ins Suchfeld, schliesst ein Scroll ausserhalb die Liste nicht — das ist der Browser, der das Feld über die Tastatur schiebt; x-anchor führt nach. Touch-Verhalten allgemein: [Touch](#touch-ipad-tablets-phones). Lange Labels wrappen auf `max-width: 600px` statt zu ellipsen, und das Suchfeld nutzt dort `font-size: 16px` (verhindert iOS-Zoom).

**Positionierung via x-anchor (Floating UI)** — das Popup wird über `x-anchor:bottom-start.fixed="$refs.cbTrigger"` am Trigger verankert (Desktop wie Mobile). `.fixed` = `position: fixed`-Strategie (entkommt overflow-clippenden Vorfahren), Flip nach oben passiert automatisch wenn unten kein Platz ist, und Floating UIs `autoUpdate` zieht das Popup bei Scroll **nach** (kein Close-on-Scroll mehr). Nur die Mindestbreite wird selbst gesetzt (`ddWidth` als `min-width`, = Trigger-Breite, min. 180px compact); längere Labels (Kapitel-Satztitel) verbreitern die Liste bis `max-width: min(28rem, 100vw − Rand)` ([combobox.css](public/css/components/combobox.css)); am Viewport-Rand rückt Floating UI (shift) sie ein. Plugin: `vendor/alpine-anchor-3.17.6.min.js`, geladen vor dem Alpine-Core. **`.fixed` gibt es erst ab anchor 3.15.x** — ältere Builds hardcoden `position: absolute`. **Voraussetzung:** kein Vorfahr darf `transform`/`will-change`/`contain` tragen — das etabliert einen Containing-Block für das `position: fixed`-Popup, dessen viewport-relative Koordinaten dann falsch liegen (landet in der Karte statt am Trigger); `.card` nutzt darum `animation-fill-mode: backwards`, nicht `both`.

**Geometrie via `_rootEl`, nicht `this.$el`** — Combobox-Methoden, die zur Laufzeit aus dem `@click` des (selbst-gerenderten) Triggers laufen, dürfen NICHT `this.$el` benutzen: Alpine löst `$el` dort auf den Trigger-Button auf, nicht auf den Wrap. `init()` cacht `this._rootEl = this.$el` (init-Kontext = Wrap), alle Laufzeit-Methoden nutzen `_rootEl`. Siehe Memory „Alpine $el vs Root".

**Klassen** ([public/css/components/combobox.css](public/css/components/combobox.css)):
- `.combobox-wrap` — Wrapper, vom Helper auto-gesetzt (mit `--compact` per Default).
- `.combobox-trigger` — Button-Look (gleiche Höhe wie `<input>` über `--size-default-padding-y`).
- `.combobox-chevron` — Disclosure-Marker `▾`, rotiert via `.combobox-chevron--open` 0°→180°.
- `.combobox-dropdown` — Popover-Liste (`--sheet`-Modifier für Mobile-Bottom-Sheet; Flip nach oben macht x-anchor automatisch, keine eigene Klasse mehr).
- `.combobox-backdrop` — verdunkelter Hintergrund hinter dem Mobile-Sheet (Tap schliesst).
- `.combobox-search` — Input innerhalb Dropdown.
- `.combobox-option` / `.combobox-option--active` / `.combobox-empty`.
- `.combobox-option__label` / `.combobox-option__sub` — Label-Zeile + optionale gedämpfte Zweitzeile.

**Regel:** Wrapper-Div leer lassen (Helper überschreibt `innerHTML`). Pflicht-Pattern: `x-data="combobox(placeholder, emptyLabel?)" x-modelable="value" x-model="ref" x-effect="options = …"`.

**Optionale Zweitzeile:** Eine Option darf neben `{ value, label }` ein `sublabel` tragen (`{ value, label, sublabel }`). Die Combobox rendert es als gedämpfte zweite Zeile unter dem Label und bezieht es in die Such-Filterung mit ein. Fehlt `sublabel`, bleibt die Option einzeilig (rein additiv, alle bestehenden Comboboxen unverändert). Use-Case: Kontext zur Auswahl (z. B. Figuren-Import-Picker zeigt Hauptkapitel · Beruf · Jahrgang).

**Optionale Gruppen-Header:** Eine Option darf ein `group` tragen (`{ value, label, group }`). Die Combobox fügt vor dem ersten Element jeder Gruppe einen nicht auswählbaren Header (`.combobox-group`, `role="presentation"`) ein — die Optionen müssen dafür bereits **nach Gruppe sortiert** geliefert werden (gleiche Gruppe = zusammenhängend). Tastatur-Nav überspringt Header automatisch (`highlighted` indexiert weiter nur die Optionen). Eine Option darf in mehreren Gruppen erscheinen (gleicher `value`, unterschiedliche `group`) — Auswahl togglet den Wert überall. Fehlt `group` auf allen Optionen, rendert die Liste byte-gleich ohne Header (rein additiv). Kombinierbar mit `multiple: true` + `sublabel`. Use-Case: Beat-Edit-Figurenwahl gruppiert nach Kapitel (Kapitel → Figur A, Figur B).

### Catalog-Filter-Spezialisierung

Filter-Comboboxen in Katalog-Karten (Figuren/Orte/Szenen/Ereignisse/Songs/Weltfakten/Kontinuität/Plot) nutzen den dünnen Wrapper `catalogFilter(kind)` aus [public/js/catalog-filter.js](public/js/catalog-filter.js). Erbt die volle Combobox-Mechanik via `comboboxData`-Factory und reicht nur Placeholder + Empty-Label per Filter-Typ rein. Spart pro Aufruf vier i18n-Lookups und zentralisiert die Label-Konvention.

`kind`-Werte: `figur`, `chapter`, `page`, `ort`, `szene`. Erweiterung (z. B. `tag`, `datum`): `FILTER_KINDS` in `catalog-filter.js` ergänzen + i18n-Keys `filter.<kind>` / `filter.all<Kind>s` in beiden Locales anlegen.

Pflicht-Pattern (gleiche 3 Attribute wie `combobox`, nur `x-data` schrumpft):

```html
<div x-data="catalogFilter('figur')"
     x-modelable="value" x-model="$store.catalogUi.szenenFilters.figurId"
     x-effect="options = $store.catalog.figuren.filter(...).map(...)"></div>
```

`@combobox-change`, `:class="{'combobox-wrap--disabled': _disabled}"` und alle weiteren Combobox-APIs funktionieren unverändert.

**Kapitel-/Abschnitts-Filter (`chapter`/`page`) arbeiten auf IDs:** Feld `kapitelId`/`seiteId`, Optionen aus `$app._kapitelOptionen(ids)`/`_seitenOptionen(ids)`, wirksam nur über `activeFilterId` — nie `{ value: name, label: name }`. Regel und Begründung: [docs/chapter-hierarchy.md](docs/chapter-hierarchy.md#kapitel-und-abschnitte-per-id-nie-per-name).

### Entity-Picker-Spezialisierung

Auswahl-Comboboxen für **Buch-Entitäten** (Figur/Kapitel/Werkstatt-Figur wählen, cascading Kategorie→Ziel) nutzen `entityPicker(spec)` aus [public/js/cards/entity-picker.js](public/js/cards/entity-picker.js). Im Unterschied zu `combobox`/`catalogFilter` baut die Komponente die Optionen **selbst** aus der Quelle — `options` ist ein reaktiver Getter, deshalb **kein `x-effect` im Konsumenten** (weniger Verdrahtung, eine SSoT für die Optionsbildung). Erbt die volle Combobox-Mechanik via `comboboxData`-Factory; ein interner Memo verhindert teure Rebuilds.

Use-Cases: Plot-Beat-/Strang-Editor (Figur/Werkstatt/Kapitel), Recherche-Link-Picker + -Filter (cascading Ziel), Figuren-Werkstatt-Import.

`entity`-Werte:
- `chapter` — Kapitel aus `$store.nav.tree` (global, keine weitere Config)
- `figur` — Katalog-Figuren aus `$store.catalog` (flach; `grouped: true` → nach Kapitel gruppiert, `noGroupLabel` für die „ohne Kapitel"-Gruppe)
- `werkstatt` — Werkstatt-/Draft-Figuren aus `items`-Thunk (karten-lokal)
- `target` — cascading: `items`-Map `[kind]` → `{id,label}` (Ziel-Optionen hängen reaktiv am Kategorie-Picker)
- `custom` — beliebige fertige Option-Liste aus `items`-Thunk (Mapping bleibt im Karten-Scope, z. B. encodierte `c:`/`w:`-Werte oder Sublabel)

Pflicht-Pattern (2 Attribute statt 3 — `x-effect` entfällt):

```html
<div x-data="entityPicker({ entity: 'chapter', placeholder: $app.t('…'), emptyLabel: $app.t('…') })"
     x-modelable="value" x-model="beatDraft.chapter_id"></div>

<div x-data="entityPicker({ entity: 'target', placeholder: $app.t('…'),
                            items: () => linkTargets, kind: () => linkPickerKind })"
     x-modelable="value" x-model="linkPickerTargetId"></div>
```

Karten-lokale Quellen (`werkstatt`/`target`/`custom`) bekommen Thunks (`items`/`kind`); deren Reads werden im Getter reaktiv getrackt — der Picker reagiert auf Änderungen ohne `x-effect`. Erweiterung (neue Entity-Quelle): `BUILDERS` in `entity-picker.js` ergänzen (Funktion liefert `{ deps, build }`). `@combobox-change`, `multiple`, `emptyLabel` und alle weiteren Combobox-APIs funktionieren unverändert. **Abgrenzung:** Enum-/Tag-/Sortier-Selektoren (feste Wertelisten) bleiben auf `combobox`, Katalog-Listen-Filter auf `catalogFilter` — `entityPicker` ist nur für die Auswahl konkreter Buch-Entitäten.

### Dropdown darf nicht geclippt werden

`.combobox-dropdown` ist via x-anchor `position: fixed` — entkommt damit overflow-clippenden Vorfahren (`overflow: hidden`/`clip`/`auto`/`scroll`), die ein normal positioniertes Popup abschneiden würden. Der frühere „kein `overflow` auf umschliessenden Containern"-Zwang ist damit weg.

**Verbleibende Regel:** Kein Vorfahr bis zur nächsten Card/Modal darf `transform`/`filter`/`will-change`/`contain`/`perspective`/`backdrop-filter` tragen — die etablieren einen Containing-Block, in dem `position: fixed` wie `absolute` wirkt und **doch wieder** vom Container geclippt wird. Das ist die einzige Falle, die bleibt (gilt auch für das Mobile-Sheet — siehe `.card`-`animation-fill-mode: backwards` oben).

Checkliste bei neuer Combobox-Platzierung:
- Vorfahren auf die o.g. Containing-Block-Properties prüfen (DevTools: Computed → Filter „transform"/„contain"/„will-change"). Reines `overflow` ist unkritisch.
- Trifft ein solcher Vorfahr zu und lässt sich die Property nicht entfernen: Combobox **ausserhalb** davon platzieren.

### Mobile + lange Labels (Viewport-Overflow)

`.combobox-wrap--compact .combobox-dropdown` setzt `right: auto; min-width: 180px;` (Desktop-Default, damit kleine Trigger trotzdem brauchbares Popover bekommen) und `.combobox-option { white-space: nowrap }`. Auf Mobile mit langen Option-Labels (Kapitel-/Figur-/Ort-/Szenen-Namen) bläst die Liste sich auf Content-Breite auf und schiebt den Dropdown über den rechten Viewport-Rand → Horizontal-Scroll.

**Global gelöst** in [public/css/components/combobox.css](public/css/components/combobox.css) (`@media (max-width: 600px)`):

- `.combobox-dropdown { max-width: calc(100vw - 16px) }` — Hard Cap gegen Viewport.
- `.combobox-wrap--compact .combobox-dropdown { left:0; right:0; min-width:0; max-width:100% }` — Dropdown bindet an Wrap-Breite, kein 180px-Minimum mehr.
- `.combobox-option { white-space: normal; overflow-wrap: anywhere }` — lange Labels wrappen statt zu überlaufen.

**Regel:** Keine per-Karte Mobile-Override mehr für Dropdown-Breite / Option-Wrap. Wer eine compact-Combobox in einer schmalen Mobile-Spalte nutzt, bekommt das Verhalten geschenkt. Falls eine Karte _absichtlich_ ein anderes Layout will (z. B. fixe Breite), das pro-Karte begründen und im Karten-CSS überschreiben — nicht im Combobox-Default.

### Reaktivität bei Datenquelle aus Karten-Scope (häufiger „Liste leer"-Bug)

`<div x-data="combobox(...)">` ist eine **nested x-data** innerhalb der Karten-x-data. Methods am Karten-Scope, die in `x-effect` der Combobox aufgerufen werden und **reaktive Karten-Daten via `this.xxx` lesen**, werden nicht zuverlässig getrackt — Combobox bleibt leer, auch nachdem die Daten nachgeladen wurden. Bestätigt durch Werkstattkommentar bei [`ideenMovePickerOptions` in public/js/app.js](public/js/app.js) („x-effect der Combobox-Sub-x-data nur `$app`/Magics, nicht Karten-Methoden sieht").

**Symptom-Beispiel (PDF-Export, vor Fix):**
- Schriftart-Combobox leer (`fontFamilyOptions()` liest `this.fontList`)
- Schriftstärke-Combobox leer (`fontWeightOptions(role)` liest `this.activeProfile`/`this.fontList`)
- Clone-From-Combobox leer (`cloneOptions()` liest `this.profiles`)
- Statische Listen (Seitengröße, Spalten, Kapitelumbruch) funktionieren — keine reaktive Datenquelle.

**Etablierter Workaround in der Codebase:** [`figurenKapitelOptionen`](public/js/cards/figuren-card.js), [`ereignisseKapitelOptionen`](public/js/cards/ereignisse-card.js), [`kontinuitaetKapitelOptionen`](public/js/book/kontinuitaet.js) — Datenzugriff explizit über `window.__app.xxx`, nie über `this.xxx`.

**Fix-Optionen für neuen Combobox mit reaktiver Karten-Datenquelle:**

1. **Inline-Expression in `x-effect`** (minimal-invasiv) — keine Method-Indirektion, Alpine trackt die Reads direkt im Effect-Body:
   ```html
   x-effect="options = fontList.map(f => ({ value: f.family, label: f.family }))"
   ```
   `fontList` resolved über merged-Scope an die Karte; reaktiver Read im Effect-Body wird getrackt.

2. **State an Root verschieben** — Daten + Option-Builder in einen State-Slice/Method-Spread am Root, Karte liest via `$app.xxx` / `window.__app.xxx`. Konsistent zum bestehenden Pattern (figuren, orte, ereignisse), aber invasiver.

3. **Method auf Karte, Datenzugriff via `window.__app`** — funktioniert nur, wenn die Daten am Root liegen. Nicht anwendbar, wenn der State karten-lokal sein muss.

**Default-Empfehlung:** Variante 1 für karten-lokalen State, Variante 2 wenn die Daten ohnehin global geteilt werden.

**Anti-Pattern (vermeiden):**
```html
<!-- Combobox ist nested x-data; this.xxx aus Card-Method wird nicht zuverlässig reaktiv -->
<div x-data="combobox(...)" x-effect="options = myCardOptions()"></div>
```
mit `myCardOptions() { return this.cardData.map(...); }` am Karten-Scope.

**Status PDF-Export:** Alle 12 Comboboxes in [public/partials/pdf-export.html](public/partials/pdf-export.html) verwenden Variante 1 (Inline-Expression im `x-effect`). Karten-lokaler State (`fontList`, `profiles`, `activeProfile`) wird direkt im Effect-Body gelesen; die früher vorhandenen Option-Builder-Methods sind ersatzlos entfernt.

---

## Tabs / Modus-Toggle

**Use:** Tab-Reihen mit Panels (PDF-Export), Ansichts-Umschalter (Liste / Grid) **und** Filter mit wenigen Optionen (Fehler-Heatmap: offen / angewendet / alle). Eine Optik, ein Kern.

**`.tabs` oder `segToggle` — die Regel:** `.tabs` steuert, **was die Ansicht zeigt** — ein anderes Panel, einen anderen Modus derselben Liste (Volltext/semantisch, Häufigkeit/Schlüsselwörter), einen Filter oder Umfang der Treffer, einen Schwellwert der Anzeige. `segToggle` **setzt einen Wert** in einer dichten Zeile — Formularfeld, Zuordnungsliste, Editor-Panel, Canvas-Toolbar über einer Grafik, Sortierung im Spaltenkopf, Theme-Wahl. Prüffrage: ändert der Klick, was ich sehe (→ `.tabs`), oder stelle ich etwas ein, das gespeichert oder auf ein Objekt angewendet wird (→ `segToggle`)? Kein drittes Umschalter-Muster daneben (keine `*-mode-btn`, kein eigenes Segmented).

**Pattern: `.tabs` / `.tabs-btn` / `.tabs-btn--active`** ([public/css/components/tabs.css](public/css/components/tabs.css)). Aktiv = Akzentfarbe + 2px-Band an der Unterkante, ohne Flächenton; eckig. In der `.filter-bar` übernimmt die Reihe Höhe und Radius der Nachbarn.

**Horizontal scrollbar ist Basis-Verhalten** (nicht Modifier, nicht viewport-gegated): eine Reihe, die breiter ist als ihr Platz, scrollt statt zu clippen — auf **jeder** Breite. Der Scrollbalken selbst ist ausgeblendet (`scrollbar-width: none`), weil ein Gutter in einer ~27–34px hohen Reihe die Höhen-Invariante der `.filter-bar` bricht; die Scrollbarkeit zeigt stattdessen ein Rand-Schatten, der nur an der jeweils weggescrollten Seite erscheint (`background-attachment: local, scroll`-Trick). **Nicht** stattdessen einen Viewport-Breakpoint bauen: der Platzmangel entsteht an der Komponente (schmale Karte, Header-Flex-Item), nicht am Viewport.

**Komponente `Alpine.data('tabs')` (Pflicht für Tab+Panel-Sets)** ([public/js/tabs.js](public/js/tabs.js)) — hält den aktiven Tab und verknüpft Tab und Panel; die Reihe selbst läuft über `x-tab-row` (unten). Die Komponente rendert die Buttons **nicht** selbst (Labels sind pro Karte unterschiedlich i18n-präfixiert, einzelne Tabs bedingt sichtbar) — sie liefert State + drei x-bind-Spreads. Wrapper umschliesst Button-Reihe **und** Panels:
```html
<div x-data="tabs(['layout','font','cover'])" x-modelable="value" x-model="activeTab">
  <div class="tabs tabs--scrollable" x-bind="tablist" :aria-label="$app.t('xxx.title')">
    <template x-for="tab in tabs" :key="tab">
      <button class="tabs-btn" x-bind="tabBtn(tab)" x-text="$app.t('xxx.tab.' + tab)"></button>
    </template>
  </div>
  <div class="xxx-tab-panel" x-bind="panel('layout')"> … </div>
  <div class="xxx-tab-panel" x-bind="panel('font')"> … </div>
</div>
```
- `x-modelable="value" x-model="ref"` koppelt den aktiven Tab ans Karten-Feld (bleibt SSoT für programmatisches Reset, z. B. `this.activeTab = 'layout'` auf `view:reset`). Default = Initialwert des Feldes.
- Tab und Panel verweisen per ID aufeinander (`aria-controls` am Tab, `aria-labelledby` am Panel); die IDs bildet die Komponente je Instanz selbst — Panels darum immer über `panel(key)` derselben Instanz, nie als eigenes `x-show`.
- Nebenwirkung eines Reiterwechsels (Nachladen) hängt die Karte an einen `$watch` auf ihr Feld, nicht an den Klick — so greift sie auch beim Permalink-/Palette-Sprung (Muster: `adminSettingsTab` → API-Tokens).
- Liegen die Panels ausserhalb des Wrappers (Referenz-Slot): `tabs([...], { panels: false })`, sonst zeigt `aria-controls` ins Leere.
- Bedingte Tabs: Button behält eigenes `x-show`; `tabBtn(key)` daneben spreaden (Beispiel: book-settings sync-Tab nur für Buchtyp `blog`).
- Referenz: [public/partials/pdf-export.html](public/partials/pdf-export.html), [public/partials/epub-export.html](public/partials/epub-export.html), [public/partials/book-settings.html](public/partials/book-settings.html), Admin-Einstellungen (Reiterliste aus [admin-settings-tabs.js](public/js/admin/admin-settings-tabs.js), Provider-Unterreiter) und Admin-Benutzer.

**Direktive `x-tab-row` (Pflicht für jede Reihe ohne `tabs()`)** ([public/js/tab-row.js](public/js/tab-row.js)) — ein Kern für aktiven Zustand, ARIA, Klick, Tastatur, Mausrad und Mitscrollen: der aktive Reiter ist immer zu sehen, auch nach Permalink oder Palettensprung. Am Knopf steht nur der Schlüssel (`data-tab`), kein `:class`, `@click`, `role` oder `aria-*`. Eine Direktive statt `x-data`, weil ein eigener Scope `$root` für ein Board oder einen Graphen darin verböge.
```html
<!-- Ansicht: anderer Inhalt darunter → role=tablist, Pfeiltasten, ein Tab-Stopp -->
<div class="tabs entity-view-toggle" :aria-label="$app.t('orte.viewLabel')"
     x-tab-row="{ value: viewMode, set: m => viewMode = m }">
  <template x-for="m in ['list','grid']" :key="m">
    <button type="button" class="tabs-btn" :data-tab="m" x-text="$app.t('orte.view.' + m)"></button>
  </template>
</div>
<!-- Filter/Umfang derselben Ansicht → role=group, aria-pressed -->
<div class="tabs" :aria-label="$app.t('szenen.ratingLabel')"
     x-tab-row.filter="{ value: wertung, set: v => wertung = v, toggle: true }"> … </div>
```
- Filter «Alle» ist `data-tab=""`; `value: null` heisst «keiner aktiv». `toggle: true`: Klick auf den aktiven Knopf wählt ab.
- **Jede Reihe hat einen Namen** (`:aria-label` oder `aria-labelledby`), der sagt, was umgeschaltet wird.
- **Ein einzelner An/Aus-Filter ist keine Reihe**, sondern ein [`.filter-chip`](#chips-chip-filter-chip) (Kontinuität «Nicht mehr gemeldet», Weltfakten «Real widerlegt»).
- Gegated: [tabs-single-place.test.mjs](tests/unit/tabs-single-place.test.mjs), Verhalten: [tab-row.spec.js](tests/e2e-app/tab-row.spec.js).

**Count-Badge** (optional, z.B. für Filter-Tabs): `.count-badge.tabs-btn-count` als zweites Span-Kind im Button (Optik aus [Zähler-Plakette](#zähler-plakette-count-badge)). Aktiver Tab tönt das Badge primary-getintet, disabled-Tabs dimmen es.
```html
<button class="tabs-btn" :disabled="count === 0">
  <span x-text="label"></span>
  <span class="count-badge tabs-btn-count" x-text="count"></span>
</button>
```

**Disabled-Tabs:** native `:disabled` (oder `aria-disabled="true"`) → ausgegraut, kein Hover, `cursor: not-allowed`. Pflicht-Pattern für Filter-Tabs mit leerem Bucket (kein Click ins Nichts). Beispiele: [public/partials/kontinuitaet.html](public/partials/kontinuitaet.html), [public/partials/szenen.html](public/partials/szenen.html).

**Modifier `.tabs--scrollable`** macht die Reihe block-level, sodass sie die Container-Breite füllt statt auf Content-Breite zu schrumpfen (nützlich für Tab+Panel-Sets, damit die Reihe so breit wie das Panel darunter ist). Das Scrollen kommt aus der Basis — der Modifier entscheidet nur die Breite. Beispiel: PDF-Export-Tabs ([public/partials/pdf-export.html](public/partials/pdf-export.html)).

**Modifier `.tabs--fullwidth`** für Reihen, bei denen Buttons gleichberechtigt die volle Container-Breite teilen sollen (statt inline-flex zu Content-Breite). Beispiel: Ansichten der Figuren-Karte ([public/partials/figuren.html](public/partials/figuren.html)).

**Tab-Reihe im `.card-header`:** eine `.tabs` in der `.card-actions` bekommt auf Touch (≤700px) die **eigene, volle Zeile** ([card-form/card-shell.css](public/css/components/card-form/card-shell.css)) statt neben dem 55%-Floor der Titelspalte zu stehen. Als Scroll-Container ist ihre automatische Minimalbreite 0 — ohne die Ausnahme bleibt ein ~120px-Splitter, in dem ein halber Tab steht. Beispiele: Fehler-Heatmap, Redundanz.

**Tab-Panels brauchen eigenes Padding (Pflicht).** `.tabs` rendert nur die Button-Reihe — **kein** umschliessender Container/Box um die Panels. Der zugehörige Panel-Container sitzt deshalb sonst bündig an Tab-Reihe und Kartenrand. Der Panel-Container bekommt darum `padding: 1rem 0.875rem 0.75rem` (Top-Abstand zur Tab-Reihe + horizontaler Innenabstand). Die drei Export-Karten teilen sich dafür `.export-tab-panel` ([public/css/book/export-shared.css](public/css/book/export-shared.css)); Karten mit content-abhängigem Padding definieren weiterhin eine eigene `*-tab-panel`-Klasse in der Karten-CSS, nicht generisch in `tabs.css`.

---

## Badges & Tags

**Eckig** (`border-radius: var(--radius-none)` oder `0`), nie pill-förmig oder rund.

**Generische Badges** [public/css/components/buttons-badges.css](public/css/components/buttons-badges.css) — **jede** Status-Plakette ist `.badge` + Variante, keine Feature-Klasse mit eigener Farbzuordnung (Kontinuität, Redundanz, Titelwerkstatt, Logs, JS-Fehler, Lauf-Status, Umfang, Zeitleiste laufen alle darüber):
- `.badge-ok` — grün, positive Info
- `.badge-warn` — amber, Warnung
- `.badge-err` — rot, Fehler
- `.badge-info` — Akzent, Hinweis-Art, die sich von Status abheben soll (Ursache statt Folgefehler)
- `.badge-neutral` — grau, wertfreie Einordnung ohne Status-Aussage (Art/Kategorie eines Eintrags, z.B. Rechteumfang eines Geräte-Tokens). Nicht für Zustände — dafür sind die Status-Varianten da.
- `.badge--sm` — dichte Grösse (Tabellenzeile, Kennzahl-Reihe); Farben unverändert
- `.badge--dashed` — offener/fehlender Zustand ohne Fläche (Befund vom letzten Lauf nicht mehr gemeldet)
- Wählt der Code die Variante, liefert er die Klasse direkt (`'badge-err'`). Eine Zustands-Abbildung als Modifier (`.badge--status-active`, `.badge--sync-conflict`) ist erlaubt, wenn sie auf `.badge` sitzt und genau eines der Standard-Farbpaare setzt — eigene Geometrie (Polster, Schriftgrösse, Rundung) bringt eine Feature-Klasse nie mit.
- Gegated: [badge-single-place.test.mjs](tests/unit/badge-single-place.test.mjs) (Geometrie, Zähler, Stufen-Töne; eigenständige Muster wie `.palette-badge`-Kategorien, Spellcheck-Zähler, Icon-Benachrichtigung mit Grund auf der Ausnahmeliste).

### Zähler-Plakette (`.count-badge`)

Eine Anzahl neben einem Label — im Knopf, im Reiter (`.count-badge.tabs-btn-count`), am Board-Spaltenkopf, im Menüeintrag, am zugeklappten Toggle — ist **immer** `.count-badge` (Tag-Fläche, halbfett, `tabular-nums`, `min-width`). Auf `button.primary` leitet sie die Deckung aus `--color-on-primary` ab. **Outline** (`.count-badge--outline`, Farbe über `--count-accent`/`--count-accent-text`) für Marker, die keine weitere Kennzahl sein sollen (Ideen/Recherche je Abschnitt im Baum). Feature-Klassen daneben sind nur Hook (Layout, Test-Selektor).

**Ausrichtung:** mittig zum Text, 6 px dahinter; im Menüeintrag und im Board-Spaltenkopf rechts. Knopf und Reiter mit `.count-badge` werden dadurch von selbst Flex mit Gap ([buttons-badges.css](public/css/components/buttons-badges.css)); eigene Ränder oder Zeilenhöhen an der Plakette sind unnötig. Die Höhe ist ganzzahlig (16 px), weil der Browser sonst die Grundlinie rundet und die Ziffer 1 px zu hoch sitzt. Gegated: [collapsible-section-collapse.spec.js](tests/e2e-app/collapsible-section-collapse.spec.js).

### Stufen-Plakette (`.stage-badge`)

Workflow-Stufen von Ideen, Recherche-Fundstücken und Plot-Beats (offen/geplant, in Arbeit, erledigt/eingearbeitet/im Buch, verworfen) haben **eine** Zuordnung Stufe → Ton in [components/stage.css](public/css/components/stage.css): `.stage--<stufe>` setzt `--stage-accent` (Rand, Kante, Tönung), `--stage-text` und für `verworfen` `--stage-fill` (Schraffur) — an der Plakette, an der Board-Spalte und -Zelle, an der Beat-Karte (Kante), am Status-Reiter und an Verteilungsbalken (Plot-Board, Buchübersicht). `.stage-badge` ist die Plakette (Caps, getönt; `offen` gestrichelt ohne Fläche; als `<button>` mit Hover) — auch als Stufe in Tabellenzeilen (Listenansicht des Ideen-Boards). `.stage-fill` ist die Fläche eines Balken-Segments oder Legenden-Kästchens. Feature-CSS liest `var(--stage-accent|-text|-fill, …)`, definiert die Stufen-Töne aber nie selbst; ein Stufen-Modifier an einer Feature-Klasse (`.plot-beat--im_buch`) setzt nur Deckkraft oder Durchstreichung.

```html
<span class="stage-badge" :class="'stage--' + status" x-text="statusLabel(status)"></span>
<div class="research-status-column" :class="'stage--' + st">…</div>
<div class="plot-dist-seg stage-fill" :class="'stage--' + s"></div>
```

### Farbpunkt (`.dot`)

Jede Farb-Markierung **neben einem Text** — Lektorats-Status im Baum, Figurentyp, Kategorie, Befund-Art, Szenenwertung, Speicherzustand im Bucheditor-Outline, Legende — ist `.dot` aus [components/dot.css](public/css/components/dot.css): **eckig**, 8 px; `--sm` 6 px (Zeilen-Marker in dichten Listen), `--lg` 10 px (Legende, Kategorie). `--outline` = Kontur + getönte Fläche (Legende des Figurengraphen, wie dessen Knoten; `--dot-mix`, `--dot-border`), `--empty` = nur Rand (kein Wert, z. B. Abschnitt ohne Lektorat).

```html
<span class="dot figur-typ-dot" :class="'figur-typ-dot--' + f.typ"></span>
<span class="dot dot--lg" :style="{ '--dot-color': c.color }" aria-hidden="true"></span>
```

- Die Karte liefert **nur** `--dot-color` (Modifier-Klasse oder `:style`), nie Grösse, Rundung oder `background`.
- Rund bleiben ausschliesslich Datenpunkte **in** einem Diagramm und Karten-Pins.
- Gegated: [dot-single-place.test.mjs](tests/unit/dot-single-place.test.mjs).

### Chips (`.chip`, `.filter-chip`)

CSS: [components/chip.css](public/css/components/chip.css). Zwei Arten, je eine Optik:

| Art | Markup | Use |
|---|---|---|
| gesetzter Wert mit Entfernen | `.chip-row` > `.chip` (> `.chip-text`) + `<button class="chip-remove">` mit `icons.svg#x` | Schlagworte (`tagInput`), gewählte Kapitel/Abschnitte/Bücher im Export, Nutzer-Filter, Trigger-Begriffe, Wiederholungen |
| Umschalter in einer Reihe | `<button class="filter-chip" :aria-pressed="…">` (oder `.filter-chip--active`) | Treffer-Arten und Umfang der Suche, Kontext des Recherche-Chats, Stichworte im Rückblick, [Auswahl-Chip-Reihe](#auswahl-chip-reihe-mehrfachauswahl-vor-einer-vergleichsansicht) |

- Aktiv sieht aus wie das gewählte Segment im `.seg-toggle`; `:disabled` dimmt (Deckel einer Mehrfachauswahl).
- Verweise auf Buch-Objekte sind **keine** Chips, sondern `x-entity-ref`.
- Eine Feature-Klasse daneben trägt nur Layout oder einen Zustand (`.chip.figur-schule-rep--ungueltig`), nie die Chip-Optik.
- Gegated: [chip-single-place.test.mjs](tests/unit/chip-single-place.test.mjs).

**Severity-Tags** [public/css/entities/entity-list.css:143](public/css/entities/entity-list.css#L143):
- `.severity-tag--kritisch` / `--stark` / `--mittel` / `--schwach` / `--niedrig`
- Verwendet für Lektorats-/Kontinuitäts-Schweregrade.
- **Weiche Tönung** derselben Zuordnung für Plaketten, die inline in einer Karte sitzen: `.severity-soft--kritisch` / `--mittel` / `--niedrig` (getönte Fläche + Rand, Schrift im `-text`-Ton; Konsument: Zeit-Befund am Plot-Beat). Kein Feature definiert die Stufen-Farben selbst.
- **Szenenwertung stark/mittel/schwach** (Punkte, Balken-Segmente, Legenden) liest immer `--color-stark` / `--color-mittel` / `--color-schwach` — nie `--color-success`/`-warn`/`-err`: das sind Status-Töne, keine Wertungs-Skala.

**Bearbeitungsstand-Plakette** (`.badge--redaktion-<stufe>`, `.badge--edit-none`, `.badge--edit-stale` in [public/css/components/edit-status-badge.css](public/css/components/edit-status-badge.css)):
- Zeigt die Stufe eines Abschnitts (Buchorganizer, Notebook-Kopf, Kapitelbewertung, Bucheditor); Klasse aus `editStatusBadgeClass` ([edit-status.js](public/js/book/tree/edit-status.js)).
- **Feste Palette-Farbe je Rang**, beide Ketten gleich: 0 grau → 1 amber → 2 blau → 3 grün (Rang 2/3 halbfett). Nicht `--card-accent` — dieselbe Stufe sieht in jeder Karte gleich aus. Bauform wie `.palette-badge`, Schrift mit 55 % Hue (≥ 4.5:1 Light + Dark).
- `--edit-none` gestrichelt und gedämpft (keine Stufe), `--edit-stale` additiver gestrichelter Warn-Rahmen (Stufe bleibt ablesbar).

**Umfangsangabe** (`.size-text`, `--warn`/`--err` nach Token-Schwelle; Leer-Zustand `.tok-empty` in [public/css/tokens-est.css](public/css/tokens-est.css)):
- Jeder Umfang eines Abschnitts oder Kapitels (Zeichen, Wörter, Normseiten, Tokens, Zahl der Abschnitte/Unterkapitel) ist gedämpfter Text ohne Fläche, mehrere trennt ein Komma aus dem CSS: Seitenbaum, Notebook-Kopf, Kapitelbewertung, Buchorganizer, Revisionsansicht.
- **Why:** der Name führt. Eine Fläche oder ein Rahmen heisst Zustand oder klickbar (Kommentare, Ideen, Recherche), nie blosse Grösse.
- **Beschriftung ausschliesslich ueber `charBadge(chars)`** (Root-Methode, [public/js/app/app-ui.js](public/js/app/app-ui.js), pure Funktion `charBadgeLabel` in [public/js/utils/format.js](public/js/utils/format.js)). Unter 1000 die genaue Zahl, darueber auf Tausender gerundet mit Tilde.
- **Die Einheit kommt aus der i18n** (`bookstats.unit.z` — de „Z", en „c"), nie als Literal im Template. Sonst steht in der englischen UI die Σ-Zeile auf „c" und die Angaben darunter auf „Z".

**Hue-getriebener Badge** (`.palette-badge` in [public/css/layout/utilities.css](public/css/layout/utilities.css)):
- Basis-Pattern für alle farb-codierten Badges (Sozialschicht, Präsenz, Figurentyp).
- Konsumenten setzen lokal `--badge-hue: var(--palette-xxx);` — Hintergrund und Text werden via `color-mix()` aus Hue + Surface/Text abgeleitet (Theme-aware).
- Beispiel: `<span class="palette-badge" style="--badge-hue: var(--palette-green)">Mittelschicht</span>` oder eigene Modifier-Klassen wie `.figur-schicht-mittelschicht { --badge-hue: var(--palette-green); }`.

---

## Entitäts-Referenz

**Jeder Verweis auf ein Buch-Objekt** — Kapitel, Seite, Figur, Werkstatt-Figur (Entwurf), Schauplatz, Szene, Ereignis, Motiv, Beat, Handlungsstrang, Recherche-Fundstück, Idee, Quelle — ist **eine** Komponente: `x-entity-ref` ([public/js/entity-ref.js](public/js/entity-ref.js), CSS [public/css/components/entity-ref.css](public/css/components/entity-ref.css)). Kein `.tag`, keine `.kapitel-badge`, kein karteneigener `*-chip` für Verweise.

```html
<!-- klickbar: springt zum Objekt -->
<button type="button" class="entity-ref" x-entity-ref="{ type: 'figur', id: f.id }"></button>
<!-- nur Name bekannt (Analyse-Listen) -->
<button type="button" class="entity-ref" x-entity-ref="{ type: 'kapitel', name: k }"></button>
<!-- Reihe -->
<span class="entity-refs entity-refs--collapse-mobile">… <span class="entity-ref-more">+3</span></span>
<!-- mit Entfernen (Editierfeld, Verknüpfung lösen) -->
<span class="entity-ref-group">
  <button type="button" class="entity-ref" x-entity-ref="{ type: 'ort', id: o.id, label: o.name }"></button>
  <button type="button" class="entity-ref-remove" @click="…" :data-tip="$app.t('…')" :aria-label="$app.t('…')"><svg class="icon" aria-hidden="true"><use href="/icons.svg#x"/></svg></button>
</span>
```

- **Element leer lassen.** Die Direktive schreibt Typ-Präfix (`entityRef.kind.<typ>`) + Label hinein und setzt `entity-ref--<typ>` (Farbakzent am linken Rand + Präfix, aus den `--card-accent-*`-Hues). Typ ist an Text **und** Farbe erkennbar.
- **Label-Regeln liegen in `TYPES`**, nicht im Template: Figur = Kurzname nur bei mehrteiligem Namen, sonst Name (SSoT `figurAnzeigeName` in [book/figur-name.js](public/js/book/figur-name.js), gilt für jede kurze Figurenanzeige; voller Name als Tooltip), Abschnitt mit Tooltip „Kapitel › Abschnitt", Ort/Szene aus dem Katalog. Typen ohne Frontend-Katalog (Werkstatt-Figur, Motiv, Beat, Recherche, Idee, Quelle) bekommen `label` vom Aufrufer.
- **Sprungziel liegt in `TYPES`**: Kapitel → **immer Kapitelbewertung** (`openChapterById`; erste Seite nur, wo das Buch keine Kapitelbewertung hat), Seite → Editor, Figur/Ort/Szene/Ereignis/Song → Katalog-Karte, Werkstatt-Figur → Figuren-Werkstatt, Motiv → Motiv-Werkstatt, Beat/Strang → Plot, Recherche/Quelle/Idee → Hash-Router. Kein `@click` am Element; ein Klick stoppt die Propagation (Referenzen sitzen oft in klickbaren Zeilen).
- **Hover-Vorschau** für Typen mit Frontend-Katalog — Kapitel, Seite, Figur, Ort, Szene: Überfahren (ca. 450 ms) oder Tastatur-Fokus öffnet ein Popover mit Kontext aus den geladenen Katalogen, ohne Fetch. Inhalt je Typ in [public/js/entity-ref-preview.js](public/js/entity-ref-preview.js) (`PREVIEW_BUILDERS`): Figur = voller Name, Typ/Beruf, Beschreibung, Rolle, Kapitel, Erste Erwähnung, Eigenschaften; Ort = Typ/Land, Beschreibung, Stimmung, Kapitel, Figuren; Szene = Kapitel › Seite + Wertung, Kommentar, Figuren, Orte; Kapitel = Elternkapitel, Textanfang, Umfang, Seiten, Szenen, Figuren nach Häufigkeit dort; Seite = Kapitel, Textauszug (`preview_text`), Umfang, Lektorat-Stand, Szenen und deren Figuren. Leere Felder fallen weg. Layer: [public/js/entity-ref-popover.js](public/js/entity-ref-popover.js) — **ein** geteiltes Element, reine Anzeige (`pointer-events: none`, Klick bleibt der Sprung), kein Popover auf Touch, Ebene per `mountInTopLayer`, Position per `computePopoverPos` mit gemessener Grösse. Wo eine Vorschau existiert, entfällt der `data-tip`-Tooltip. Neuer Typ mit Vorschau → Builder in `PREVIEW_BUILDERS`, sonst nichts.
- **Optionen:** `static: true` (nur Anzeige), `preview: false` (keine Hover-Vorschau, z.B. wo die Zeile das Objekt schon ausbreitet), `inherited: true` (abgeleitet, Plot-Vererbung → Zusatz „· Strang“ im Badge + gestrichelter Rand; `title` nennt die Herkunft und steht bei Typen mit Vorschau als erste Meta-Zeile im Popover), `count: n` (Zusatz „×n" ab 2), `title` (Tooltip übersteuern), `onOpen: () => …` (eigene Aktion statt Navigation — nur, wenn der Klick bewusst etwas anderes tut, z.B. einen Filter setzen), `kapitel` (bei `seite` ohne ID: Kapitelname zur Auflösung), `snippet` (bei `seite`: Textstelle, an die der Sprung im Abschnitt scrollt und die er hervorhebt — `gotoPageById(id, { snippet })`, [book/passage-highlight.js](public/js/book/passage-highlight.js); wo ein Verweis aus einer Fundstelle stammt, gehört sie mit), `loose: true` (bei `snippet`: aus Token gebaut statt aus dem Text ausgeschnitten — Satzzeichen zwischen den Wörtern, „ss" für „ß", Apostroph-/Bindestrich-Varianten werden toleriert; nur die Wortschatz-Karte, [docs/wortschatz.md](docs/wortschatz.md#anzeigeform)).
- **Lange Titel:** ein Chip ist einzeilig mit Ellipsis; der volle Titel steht im Popover bzw. `title`-Tooltip, und wo beides fehlt (Typen ohne Katalog), setzt die Direktive beim Überfahren einen Tooltip mit dem Label — nur, wenn es tatsächlich abgeschnitten ist. Reihen mit frei getexteten Titeln beliebiger Länge (Beats in den Plot-Rückverweisen) tragen `entity-refs--wrap` — dort bricht der Chip um. Die Reihe selbst hat `min-width: 0`, darf also in jeder Flex-Zeile schrumpfen; nie eine Referenz-Reihe in einen Container setzen, der das wieder aufhebt.
- **Nicht auflösbar** (Name ohne Treffer, gelöschtes Objekt) → `entity-ref--unresolved`, abgeschaltet, Rohtext als Label. Ein Klick endet nie im Nichts.
- **Englische Verknüpfungs-Kinds** (`figure`, `chapter`, `location`, `thread` … aus `research_links`/`idea_links`) direkt als `type` durchreichen — `KIND_ALIASES` bildet sie ab.
- **Typ-Präfix weglassen** (`entity-refs--labeled` an Reihe oder Tabellenzelle), wo der Typ schon danebensteht: Zeilen-Label «Figuren:», Tabellenspalte «Kapitel». Der Farbrand bleibt.
- **Keine Referenz** ist ein Wert ohne Objekt dahinter (erzählte Zeit, Tag, Status, Typ-Badge eines Eintrags) — der bleibt `.tag`/`.badge`. Manuskript-Marker (`span.cite`, `span.xref`) und Editor-Hervorhebungen sind eigene SSoTs, keine `entity-ref`.

---

## Personen-Chip

**Jede Anzeige einer Person** (Initialen-Bubble + Name, z.B. «wer hat diese Version gespeichert») ist `<span x-user-chip="email"></span>` ([public/js/user-chip.js](public/js/user-chip.js), CSS [components/user-chip.css](public/css/components/user-chip.css)). Element leer lassen; die Direktive setzt `.user-chip`, `--self` für den angemeldeten User, die E-Mail als Tooltip, die Avatar-Farbe (`userAvatarHue`) und den Namen («Du»/«You» für sich selbst, sonst `userDisplayName`). Ohne E-Mail bleibt das Element verborgen. Der Name erscheint nur in geteilten Büchern: der Konsument setzt `x-show="$app.bookSharedFlags?.[$store.nav.selectedBookId]"` am Chip oder am Elternelement (gegated). Feature-CSS darf den Chip in seiner Zeile anordnen (`flex`, Abstand), nie seine Innenteile stylen.

Konsumenten: Revisionszeile, Revisions-Viewer, Fassungen-Tabelle, Ablage. Präsenz-Pips (`.presence-pip`), Kommentar-Avatare und das Teilen-Menü sind eigene Bausteine ohne Namen und gehören nicht dazu. Gegated: [user-chip-single-place.test.mjs](tests/unit/user-chip-single-place.test.mjs).

---

## Stand der Analyse

**Jeder «Stand» einer Karte aus der Komplettanalyse** ist `<div x-analysis-stand="!cardLoading && $store.jobs.analysisStand.orte"></div>` ([public/js/analysis-stand.js](public/js/analysis-stand.js)), Element leer, in der `.card-header-titlebar` unter dem Titel; in einem Abschnittskopf innerhalb der Karte `x-analysis-stand.inline`. Die Direktive setzt `.card-subline`, den Text («Stand: heute, 14:41», ab einer Woche mit vollem Datum) und den Tooltip (genaue Zeit, Modell, «nur Änderungen»). Ohne Stand bleibt das Element verborgen.

Gezeigt wird, wann die KI den Bereich zuletzt vollständig ausgewertet hat, nie das `updated_at` der Einträge: das setzt jede Handänderung. Quelle: [docs/komplett.md](docs/komplett.md#stand-je-bereich). Kopfzeile und Status-Panel zeigen den letzten **Lauf** und gehören nicht dazu. Gegated: [analysis-stand-single-place.test.mjs](tests/unit/analysis-stand-single-place.test.mjs).

---

## Mitschreibende im Abschnitt

**Jede Anzeige «wer ausser mir bearbeitet gerade diesen Abschnitt»** ist `<span x-page-copresence="pageId"></span>` ([public/js/page-copresence.js](public/js/page-copresence.js), CSS [components/page-copresence.css](public/css/components/page-copresence.css)). Element leer lassen; die Direktive liest `$store.collab.livePresenceByPage`, zählt andere User je Konto einmal (eigene Zweitgeräte meldet der Multi-Device-Banner des Notebooks) und schreibt bis zu drei `.presence-pip` (Optik der Abschnittsliste) plus «Anna schreibt hier mit» / «Anna und Ben schreiben hier mit» / «3 Personen schreiben hier mit» (`presence.coedit.*`, Anzahl über `tn`). Ohne Mitschreibende bleibt das Element verborgen. Wer nur wissen muss, ob jemand mitschreibt, fragt `hasCoEditors(pageId)` (Co-Edit-Takt des Notebook-Autosaves) statt die Presence-Rows selbst zu filtern.

Konsumenten: Notebook-Kopf (`editor-notebook.html`), Bucheditor-Abschnittskopf (`book-editor.html`). Die Ankunft eines Mitschreibenden meldet weiter der Collab-Toast. Gegated: [page-copresence-single-place.test.mjs](tests/unit/page-copresence-single-place.test.mjs).

---

## Semantisches Treffer-Feedback

**Jede explizite Relevanz-/Belegbewertung eines semantischen Kandidaten** ist `<span x-semantic-feedback="hit.feedback"></span>` ([public/js/semantic-feedback.js](public/js/semantic-feedback.js), CSS [components/semantic-feedback.css](public/css/components/semantic-feedback.css)). Element leer lassen; die Direktive erzeugt die beiden `.icon-btn icon-btn--ghost` mit `thumbs-up`/`thumbs-down`, `aria-pressed`, Fehlerzustand und markiert lernwertige unsichere Treffer. In dichten Listen zusätzlich `.hover-reveal` am Element (Zeile = `.hover-reveal-host`): Bewertetes, Bewertungs-Wunsch und Fehler bleiben dann sichtbar. Erneuter Klick nimmt das Label zurück (`1` relevant / `-1` irrelevant / `0` gelöscht). Buch und Metadaten kommen aus dem Treffer, nicht aus separat gepflegtem Karten-State. Das Event `semantic-feedback-changed` steht für fachliche Folgeaktionen (z. B. Ignorieren eines Redundanzpaars) zur Verfügung. Konsumenten: semantische Suche, Beat-/Motiv-Fundstellen, Redundanz-Radar. Beat-Popover und Motiv-Detail rendern ihre Zeile als Fragment (`@include plot-occ-row` / `motiv-occ-row`), einmal für Belege und einmal in der eingeklappten Liste «vom Lernmodell ausgeblendet» (`collapsible`, unter den Belegen). Chat-Antworten behalten ihr eigenes `chat-feedback`, weil sie keine Kandidatenmetadaten haben. Gegated: [semantic-feedback-single-place.test.mjs](tests/unit/semantic-feedback-single-place.test.mjs).

---

## URL als Link-Text (`.url-short`)

**Use:** Jeder Link, dessen sichtbarer Text eine URL ist (kein Label vorhanden): Recherche-Fundstücke, Speicher-Vorschläge und Quellenliste im Recherche-Chat, Werkzeug-Verlauf der agentischen Chats, nackte URLs in Chat-Antworten (Markdown-Linkify).

**Markup:**
```html
<a :href="u.url" target="_blank" rel="noopener noreferrer" :data-tip="u.url">
  <span class="url-short" x-text="urlText(u)"></span>
</a>
```

**Klassen** [components/url-short.css](public/css/components/url-short.css):
- `.url-short` — einzeilig, `max-width: 100%`, Ellipse; am Element, das den Text trägt.

**Regeln:**
- **Zwei Kürzungen, zwei Orte.** Inhaltlich kürzt [utils/url-display.js](public/js/utils/url-display.js): `shortUrl(url)` → `host/…/letztes-stück` (ohne Schema, `www.`, Query, Fragment; überlanges Endstück mittig gekürzt), `linkText(label, url)` → Label oder Kurzform, `urlHost(url)`. Geometrisch kürzt `.url-short` auf die verfügbare Breite (schmale Leiste, Mobile). Kein Viewport-Sonderfall im JS.
- **Volle URL bleibt erreichbar:** immer im `href`, und als `data-tip` am Link.
- **Kein `word-break: break-all`** an URLs — es reisst den Link an beliebiger Stelle in einen mehrzeiligen Block. In einer Flex-Zeile neben Aktionen braucht der Link `min-width: 0` (bringt `.url-short` mit), damit er statt der Aktionen schrumpft.
- Benannte Markdown-Links `[Text](url)` bleiben, wie das Modell sie schrieb.

**Beispiele:** [recherche-item-urls.html](public/partials/recherche-item-urls.html), [recherche-chat.html](public/partials/recherche-chat.html), [chat/tool-log.js](public/js/chat/tool-log.js), [utils/markdown.js](public/js/utils/markdown.js)#`_shortenBareLinks`

---

## Buttons

**Hierarchie:**
- `<button class="primary">` — Haupt-CTA pro Karte (max. einer)
- `<button class="success">` — Bestätigungsaktion
- `<button>` (default) — sekundär, transparent
- `.btn-compact` — kompakte Grösse (synchron mit `.combobox-wrap--compact`); kombinierbar mit `primary`
- `.btn-compact--ghost` — Nebenaktion neben einem `.btn-compact` (Abbrechen, „Später"): randlos, gedämpft bis Hover — Text-Pendant zu `.icon-btn--ghost`
- `:disabled` — Opacity 0.4, cursor not-allowed

**KI-/Analyse-Lauf starten:** die Form folgt dem Ort, nicht der Wichtigkeit.
- Lauf der **ganzen Karte** → `icon-btn icon-btn--ghost` im Karten-Kopf.
- Lauf mit **Text** in einem Reiter oder Abschnitt → immer `.btn-compact`, im Reiter rechts im Kopf (`.card-section-head`), auch für «Neu …».
- Gefüllt (`primary`) nur im Leerzustand (`.card-empty-cta`) und als Absenden/Speichern eines Formulars.

Gegated: [ki-run-button-single-place.test.mjs](tests/unit/ki-run-button-single-place.test.mjs) (neuer Lauf mit Textknopf ⇒ Handler dort eintragen).

**Counter in Button:** `<span class="count-badge">N</span>` rechts vom Label (siehe [Zähler-Plakette](#zähler-plakette-count-badge)).

**Hinzufügen an Ort und Stelle:** `.btn-add` (gestrichelt, gedämpft, Akzent beim Hover; `--block` füllt die Breite eines Spalten-/Zellen-Fusses) — neuer Beat, neuer Strang. Kein feature-eigener gestrichelter Knopf daneben.

**Kapitel/Abschnitt anlegen:** an jeder Stelle dasselbe Icon (`folder-plus` für Kapitel und Unterkapitel, `file-plus` für Abschnitte) und derselbe Wortlaut («Kapitel anlegen»). Die Form folgt dem Ort: Icon + Text im Karteninhalt und im Menü, Icon-only nur im Karten-Kopf (dort Wortlaut im `data-tip`). Gegated: [chapter-create-button.test.mjs](tests/unit/chapter-create-button.test.mjs).

**Suchen/Ersetzen-Leiste:** Knöpfe sind `.find-btn` (+ `--toggle`, `--active`, `--text`) aus [components/find-btn.css](public/css/components/find-btn.css) — dieselbe Optik in Notebook-Editor und Bucheditor; das Leisten-Layout bleibt je Editor.

**Dialog-Fuss:** Abbrechen/Bestätigen jedes Dialogs ist `.confirm-dialog-actions` > `.confirm-dialog-btn` (+ `--primary`/`--danger`/`--cancel`); auf schmalen Schirmen untereinander, Hauptaktion oben. In einer [Dialog-Hülle](#dialog-hülle-dialog-shell) steht die Leiste als `.dialog-shell__actions confirm-dialog-actions` (gegated).

**Absolut positionierter Button braucht eine eigene `:active`-Regel.** `button:active { transform: scale(0.98) }` ([components/buttons-badges.css](public/css/components/buttons-badges.css)) gilt global und **ersetzt** — nicht ergänzt — jeden eigenen `transform`. Ein mit `top: 50%; transform: translateY(-50%)` zentrierter Knopf verliert seine Zentrierung also genau im Moment des Drückens und springt um die halbe Höhe weg. Chromium hält den Klick dabei oft noch, Gecko liefert `mouseup` auf dem darunterliegenden Element ab: der `click` entsteht erst am gemeinsamen Vorfahren und der `@click`-Handler feuert **nie**.

```css
/* zentriert positionierter Button */
.mein-knopf        { position: absolute; top: 50%; transform: translateY(-50%); }
.mein-knopf:active { transform: translateY(-50%) scale(0.98); }   /* Pflicht */
```

Betrifft jeden Knopf mit eigenem `transform`. Wer den Druck-Effekt gar nicht will, setzt `:active { transform: none; }` (so lösen es `.combobox-trigger`, `.palette-item`, `.palette-hero`, `.figur-lookup-link`).

---

## Action-Icon-Library (verbindlich)

**Use:** Das **verbindliche** Vokabular für Aktions-Buttons der ganzen App. Jedes neue Frontend-Feature nutzt es — keine parallelen Button-Erfindungen. Ziel: eine einheitliche, „echte App"-Frontend-Erfahrung. Gegated durch [tests/unit/button-icons.test.mjs](tests/unit/button-icons.test.mjs) (läuft in `npm run test:unit`).

**Die Bausteine** (alle weiter unten im Detail dokumentiert):
- [Icon-System](#icon-system-lucide-sprite) — Lucide-Sprite `<svg class="icon"><use href="/icons.svg#name"/></svg>`. **Einzige** Icon-Quelle.
- [Icon-Button](#icon-button-icon-btn) — `.icon-btn` (outlined) / `.icon-btn--ghost` (transparent bis Hover) für Icon-only-Aktionen. `.icon-btn--success` (grüner Bestätigungs-Akzent).
- [Icon-Button-Count-Badge](#icon-button-count-badge-icon-btn-badge) — Zähler oben rechts (`.icon-btn-badge`); Achtungs-Punkt ohne Zahl via `.icon-btn--attention`.
- [Hover-Reveal](#hover-reveal-item-aktionen-auf-zuwendung) — Item-Aktionen erst auf Zuwendung (`.hover-reveal-host` / `.hover-reveal`).
- [Toolbar-Action-Group](#toolbar-action-group-segmentierter-icon-cluster-neben-form-feldern) — segmentierte Icon-Reihe.
- [Context-Menu](#context-menu-aktionsmenü) — `⋯`-Menü am Knopf (`menu()`) oder teleportiert mit Rechtsklick + Long-Press (`actionMenu`), Einträge mit `.context-menu-item--icon`.
- [Picker-Popover](#picker-popover-picker-popover) — am Knopf verankerte Auswahl an einem Element (verknüpfen, verschieben, zuordnen), Kopf nennt das Element.
- [Auswahl-Leiste](#auswahl-leiste-selection-bar) — Sammelaktionen für mehrere markierte Zeilen einer Liste/Tabelle (`.selection-bar`, `selection-bar.js`).
- [Sofort-Tooltip](#sofort-tooltip-data-tip--default-variante) — `data-tip` (Pflicht bei Icon-only) + `aria-label`.

**Regeln (verbindlich):**
- **Icon-only** für: Toolbars, Header-Action-Cluster (`.card-actions`), Editoren, Close, Inline-Item-Aktionen (Löschen/Entfernen), Toasts. Pflicht: `data-tip` **und** `aria-label` (Label lebt im Tooltip).
- **Zeilen- und Detail-Aktionen sind icon-only**, auch tief in Aufklappern: Bearbeiten, Löschen, Entfernen, Zusammenführen, Ähnliche Stellen, Wiederherstellen, Kopieren, einzelnen Vorschlag übernehmen/verwerfen, Aktionen der [Auswahl-Leiste](#auswahl-leiste-selection-bar). Sagt der Tooltip-Text allein nicht, was der Knopf tut, steht die Aktion davor (`t('…action') + ': ' + t('…tip')`). **Text behält:** was erst der Wortlaut erklärt («So gewollt», «Doch ein Fehler», «Auf Anna umhängen»), zwei ähnliche Aktionen nebeneinander («Wiederherstellen» / «Stand davor»), folgenschwere seltene Schritte (Buch übergeben, alle löschen), der erste Schritt einer leeren Ansicht. Ein Knopf, der nur «Löschen», «Entfernen» oder «Bearbeiten» heisst, ist gegated, auch im Admin.
- **Icon + Label** behalten: primäre Formular-Aktionen im Footer/Settings (z.B. „Speichern"), prominente nav-Buttons mit Text (Revisions Vor/Zurück). Label = Klarheit + A11y. Konsistenz kommt hier aus dem [Button-System](#buttons), nicht aus Icon-only.
- **Schliessen = immer `x`** (Sprite), nie `×`/`&#x2715;`/Text-„Schliessen". Siehe Icon-Liste unten.
- **Destruktiv** (Löschen) = `trash`; **Entfernen/Chip/Dismiss** = `x`. Andere Semantik als Schliessen.
- **Bündel-Trenner = `.action-sep`** (siehe [Aktions-Trennstrich](#aktions-trennstrich-action-sep--ssot-für-gebündelte-aktionsreihen)). Zerfällt eine Icon-Aktionsreihe semantisch (z.B. „Form bestätigen/abbrechen" ↔ „Datensatz verwerfen/löschen"), trennt **ausschliesslich** `<span class="action-sep" aria-hidden="true">` die Bündel — nie ein `border`-Hack oder `<hr>` pro Feature.
- **Einheitliche Glyph-Grösse** für Icon-only Action-/Close-Buttons: `<svg.icon>` ist per Default `1em`, würde also mit der font-size jedes Buttons driften (Card-Close 18px, Toast 16px, Find 15px …). Darum normalisiert [components/icon-btn.css](public/css/components/icon-btn.css) die Glyph-Grösse aller Icon-only Action-/Close-Buttons auf `var(--icon-size-action)` (Token in [tokens/typography.css](public/css/tokens/typography.css)) — auf Desktop und Touch gleich, die Knöpfe wachsen auf Touch nicht ([Touch](#touch-ipad-tablets-phones)). Neuer Icon-only Close-/Action-Button → in die Selektor-Liste dort aufnehmen. Gegatet durch [tests/unit/icon-size-consistency.test.mjs](tests/unit/icon-size-consistency.test.mjs).
- **Reaktive Icons** via `<use :href="…">`, nie `x-text` (killt das SVG).
- **Verboten:** Unicode-Glyphen als Icon-Inhalt eines Buttons (`× ✕ ↑ ↓ ← → ⤢ ⛶ …`). Ausnahme nur als visuell versteckter Fallback in `.history-chevron`-SPANs (kein Button).
- **Neue Aktion** → erst Icon-Map (Icon-System + Icon-Button) prüfen/erweitern, Sprite-Symbol in [public/icons.svg](public/icons.svg) ergänzen, `SHELL_CACHE` bumpen.

**Guard-Test** ([tests/unit/button-icons.test.mjs](tests/unit/button-icons.test.mjs)) prüft über alle `public/partials/*.html` + `index.html`: (1) kein Button hat eine Unicode-Glyphe als Icon-Inhalt; (2) jeder `.icon-btn` enthält ein `<svg class="icon"><use…>`; (3) jeder Button in einer `.card-actions`-Leiste ist ein Icon-Button **oder** trägt `data-label-ok` (= bewusst beschriftete primäre Aktion wie Speichern/Export/Abbrechen). `.tabs-btn` (Modus-Toggle) und `admin-*`-Partials (internes Tooling, label-lastige Konvention) sind von (3) ausgenommen. (4) Im `.card-header` (auch `.card-header-aside`) ist jeder Button ein reiner `.icon-btn` mit `data-tip` und `aria-label`; Icon mit Text daneben zählt nicht, und `data-label-ok` reicht dort nicht. Beschriftet bleibt nur Speichern/Export/Abbrechen in den Partials aus `HEAD_LABEL_ALLOW` (mit Grund). Neuer „klassischer" Button → CI rot.

---

## Icon-System (Lucide-Sprite)

**Use:** Single Source of Truth für alle UI-Icons. Lucide-Icon-Set (ISC, [lucide.dev](https://lucide.dev)) als statischer SVG-Sprite. Keine Unicode-Glyphen als Icons mehr.

**Sprite:** [public/icons.svg](public/icons.svg) — `<symbol id="…" viewBox="0 0 24 24">` pro Icon. Stroke/Fill werden NICHT auf den Pfaden gesetzt; sie erben über die `.icon`-CSS-Klasse (Shadow-DOM-Cascade).

**CSS:** [public/css/components/icons.css](public/css/components/icons.css). Klasse `.icon` setzt `width/height: 1em`, `fill: none`, `stroke: currentColor`, `stroke-width: 2`, `stroke-linecap/linejoin: round`, `vertical-align: -0.125em`, `pointer-events: none`. Skaliert automatisch über `font-size` des Parents.

**Markup (statisches Icon):**
```html
<svg class="icon" aria-hidden="true">
  <use href="/icons.svg#chevron-right"/>
</svg>
```

**Markup (reaktives Icon mit Alpine):**
```html
<svg class="icon" aria-hidden="true">
  <use :href="isOpen ? '/icons.svg#chevron-up' : '/icons.svg#chevron-down'"/>
</svg>
```

Niemals `x-text` für Icon-Buttons mit zwei Zuständen — `x-text` setzt `textContent` und killt das SVG. Stattdessen `<use :href="…">` reaktiv binden, oder zwei `<template x-if>`-Branches.

**Verfügbare Icons (Stand v1, Lucide-Namen):**
- Chevrons / Arrows: `chevron-left/right/up/down`, `arrow-left/right/up/down`
- Aktionen: `check`, `x`, `plus`, `minus`, `pencil`, `trash`, `search`, `play`, `undo`, `redo`, `rotate-cw` (Analysieren/Neu-Ausführen), `more-horizontal` (⋯-Overflow-/Status-Menü), `pin` (Anheften), `archive` (Archivieren), `image` (Bild)
- Status: `circle`, `alert-triangle`, `loader`
- Viewport: `maximize`, `maximize-2`, `minimize-2`, `scan`
- Editor: `separator-horizontal` (Trennlinie), `move-horizontal` (Fit-Width), `pilcrow` (Steuerzeichen), `heading` (Titel-Kopf des Beitrags ein-/ausblenden — nur publizistische Bücher)
- Feedback: `thumbs-up` / `thumbs-down` (Daumen unter einer Chat-Antwort, `.icon-btn--ghost` mit `:aria-pressed` — [chat-feedback.html](public/partials/chat-feedback.html))
- Seiten-Actions: `spell-check` (Lektorat/Prüfen), `pencil` (Bearbeiten), `maximize` (Fokus-Editor), `message-square` (Abschnitts-Chat), `lightbulb` (Ideen), `share-2` (Seite teilen)
- Seitenbaum / Navigation: `rotate-cw` (Seiten neu laden), `list-tree` (Buch organisieren), `download` (Export), `book-open` (Seite öffnen)
- Clients: `laptop-minimal` (macOS-App), `smartphone` (Android-App), `puzzle` (Chrome-Erweiterung) — je einmal pro Client und Oberfläche: im CTA-Button der Landing-Client-Sektion und im Zeilen-Kopf der Profil-Download-Zeile. Die Landing lädt dafür `css/components/icons.css` mit (pre-auth erlaubt über den `/css/`-Prefix, Sprite über `/icons.svg` in `PUBLIC_ASSETS`).
- **Schliessen: immer `x`** (Lucide) — alle Karten-/Panel-/Overlay-Close-Buttons rendern das `x`-Sprite-Icon, nie ein `×`/`&#x2715;`-Glyph oder ein Text-„Schliessen". Basis ist das Primitive **`.btn-close`** ([components/btn-close.css](public/css/components/btn-close.css)): es trägt den invarianten Kern (randlose Fläche, `inline-flex`-Zentrierung, Ruhefarbe, Hover), die Varianz läuft über `--close-size` / `--close-pad` / `--close-color`. Adoptiert: `.figur-lookup-close`, `.synonym-picker-close`, `.heatmap-detail-close`. `.btn-card-close` gehört nicht zur Familie: er steht im Kartenkopf neben den Aktions-Icons und trägt deren Ghost-Optik (siehe „Header-Action-Buttons"). Noch mit eigener Vollkopie und **bei Berührung nachzuziehen**: `.edit-find-close`, `.book-editor-find-close`, `.entity-popover-close`, `.job-toast-close`, `.revision-viewer__close`, `.shortcuts-close` — beim Umstellen den dort bestehenden `font-size`/`padding`-Wert als `--close-size`/`--close-pad` mitnehmen, nicht auf den Default vereinheitlichen. Destruktives Entfernen (Chips, Session/Seite/Kapitel löschen) ist **kein** Schliessen — eigene Semantik.

Neuer Bedarf → Lucide-SVG von [lucide.dev](https://lucide.dev) als `<symbol>` in `public/icons.svg` ergänzen. Der Shell-Cache zieht über den Content-Hash automatisch nach (`npm run sw:manifest`, siehe CLAUDE.md „Shell-Cache: kein manueller Bump") — nichts hochzuzählen.

**Mask-Variante für CSS-Pseudo-Elements:** Wo Icons aus CSS-Pseudo gerendert werden (rotierende Disclosure-Marker, `.history-chevron`, `.card-form-saved::before`), gibt es vorgehaltene `--icon-…`-Custom-Properties in `:root` (siehe `icons.css`). Konsumiert via:
```css
.my-thing::before {
  content: '';
  display: inline-block;
  width: 1em; height: 1em;
  background-color: currentColor;
  -webkit-mask: var(--icon-chevron-right) center / contain no-repeat;
          mask: var(--icon-chevron-right) center / contain no-repeat;
}
```
Mehr Masken in `:root` ergänzen, sobald sie ein zweites Mal gebraucht werden (Lucide-Pfad als URL-encoded SVG data-URL eintragen).

**Erlaubte Unicode-Ausnahmen (keine Icons im engeren Sinn):**
- Repetitions-Indikatoren (z.B. `↑↑↑` als Intensität-Skala für Machtverhältnis in Figuren-Beziehungen) — Icons als Sequenz wären visuell muddled.
- Mathematische / typografische Zeichen im Fliesstext (`∑`, `·`, `–`) — kein Icon-Charakter.
- Fallback-Glyphen in Chevron-Spans (`›`) bleiben markup-seitig als Fallback bei CSS-disabled (visuell ausgeblendet via `text-indent: 100%`).

**Regeln:**
- **Keine Icon-Bibliothek per `<script>`** (Lucide-JS oder Heroicons via NPM-Build) — Sprite-Approach reicht, kein JS-Overhead, kein Build-Step.
- **`fill="none"` / `stroke="currentColor"` nicht auf `<symbol>` setzen** — Shadow-DOM-Vererbung greift nur, wenn die Properties am konsumierenden `<svg>` (via `.icon`-Klasse) liegen. Pfade bleiben attributfrei.
- **`aria-hidden="true"` an jedem dekorativen Icon-SVG** — bei Icon-only-Buttons immer auch `aria-label` am Button (nicht am SVG).
- **Hex-Farbe / inline-stroke**: nicht setzen. Farbe steuert das CSS-Parent über `color: …`.
- **`width: 1em`**-Default heisst: Icon-Grösse folgt Parent-`font-size`. Will man fixe 18px: `style="font-size:18px"` am SVG oder `.icon--md`.

---

## Icon-Button (`.icon-btn`)

**Use:** Generischer quadratischer Button für ein einzelnes Sprite-Icon — **SSoT für alle Icon-only Buttons der App**, nicht pro Feature neu erfinden. Zwei Varianten:
- **Default (`.icon-btn`)** — *outlined*: sichtbarer Rahmen + Flächenfüllung. Erste Wahl für Werkzeugleisten neben einer Zeichenfläche (Figur-Werkstatt-Mindmap via jsMind) und für die Action-Group-Variante (Buchorganizer/Seitenbaum, siehe unten).
- **Ghost (`.icon-btn icon-btn--ghost`)** — transparent bis Hover. Für dichte Cluster ohne Rahmen-Rauschen: [Graph-Steuerung](#graph-steuerung-graph-controls), Header-Action-Cluster (Status-`⋯`-Trigger) und Plot-Board-Spaltenaktionen. Aktiver Zustand via `.is-active` oder `:aria-pressed`.

Kontext-Anpassungen (feste Grösse, Segment-Look, kompaktere Variante) laufen über eine Scoping-Klasse `.<feature>-icon-btn` bzw. `.<wrapper> .icon-btn` — nicht über eine parallele Basis-Klasse. Icons kommen aus dem [Lucide-Sprite](#icon-system-lucide-sprite).

Zoom, Einpassen und Vollbild an einem Graphen: [Graph-Steuerung](#graph-steuerung-graph-controls).

**Icon-Map (Pflicht-Vokabular pro Aktion):**

| Aktion | Lucide-Icon | Hinweis |
|--------|-------------|---------|
| Zoom in | `plus` | — |
| Zoom out | `minus` | — |
| Reset / Fit-to-View | `scan` | Vier Ecken-Klammern, viewport-semantisch |
| Fullscreen öffnen | `maximize-2` | Diagonale Pfeile auswärts |
| Fullscreen schliessen | `minimize-2` | Diagonale Pfeile einwärts |
| Undo / Redo | `undo` / `redo` | Action-Group-Variante (siehe unten) |
| Expand-all / Collapse-all | `chevron-down` / `chevron-up` | Action-Group-Variante |
| Neu anlegen (Abschnitt, Eintrag) | `file-plus` / `plus` | `file-plus` nur für Anlegen, nie für Import |
| Importieren / Datei hochladen | `upload` | Gegenstück zu `download` (Export, Herunterladen) |
| Löschen | `trash` | Chip/Verweis entfernen bleibt `x` (`chip-remove`, `entity-ref-remove`) |
| Umbenennen / Bearbeiten | `pencil` | `heading` nur für Titel-Kopf und Namen angleichen |
| Zusammenführen | `git-merge` | Abschnitte, Katalog-Einträge |
| Wiederherstellen (Papierkorb, Fassung, Analyse-Wert) | `rotate-ccw` | `undo` ist nur Rückgängig |
| Kopieren in die Zwischenablage | `copy` | nach dem Klick kurz `check` |
| Statistik auf-/zuklappen | `chart-column` | — |
| Ähnliche Stellen / Suchen | `search` | — |
| Auf der Karte platzieren | `map-pin` | `:aria-pressed` während des Platzierens |
| Verschieben / Zuordnen | `arrow-right-left` | `move-horizontal` ist nur Lesebreite |
| Verknüpfen / Link einfügen | `link` | Lösen: `unlink`; extern öffnen: `external-link` |
| In die Ablage | `package` (Leiste), `package-plus` (kopieren), `package-minus` (verschieben; einfügen und löschen) | `archive` ist nur Archivieren |
| Als Idee festhalten, Ideen zum Abschnitt | `lightbulb` | an Befunden über `x-idee-capture`, an markiertem KI-Text in der Leiste (`x-ai-text`) |
| Im Chat besprechen / entwickeln (neues Gespräch mit vorbereiteter Frage) | `message-square-plus` | rechts in der Kopf- oder Textzeile, nie eigene Zeile; `message-square` öffnet den Chat oder ein bestehendes Gespräch |
| KI-Vorschlag / Brainstorm | `zap` | `lightbulb` ist nur die Ideen-Funktion |
| Kommentare (Share-Leser) | `messages-square` | `message-square` ist nur der Chat |
| Quelle einfügen / als Quelle übernehmen | `quote` | `book-open` ist Öffnen und Referenz |
| Prüfen (Lektorat, Konsistenz, Struktur) | `spell-check` | Prüflauf mit KI nie als `rotate-cw` |
| Gegeneinander halten («Plan gegen Text», Kontinuität am Abschnitt) | `git-compare` | `git-merge` ist Zusammenführen |
| Stilmarkierungen | `highlighter` | `spell-check` ist nur Lektorat/Prüfen |

Neue Aktionen erweitern diese Tabelle und das Sprite (siehe [Icon-System](#icon-system-lucide-sprite)).

**Klassen** (Basis in [public/css/components/icon-btn.css](public/css/components/icon-btn.css)):
- `.icon-btn` — quadratischer Icon-Button (28px min, `--radius-none`, `--border-thin` solid `--color-border`, `--color-muted` Text, Hover-Tint via `--color-surface`). Innenliegendes `<svg.icon>` zentriert sich automatisch (`line-height: 1`).
- `.icon-btn--ghost` — Ghost-Variante: `display: inline-flex` zentriert, 28×28 fix, transparent (Rahmen + Fläche), `font-size-base`. Hover/`.is-active`/`[aria-pressed="true"]` blenden `--color-surface`-Fläche + `--color-border`-Rahmen ein; `:disabled` → `opacity: 0.3`. Feature-Marker (`.plot-icon-btn` o.ä.) setzen darauf nur ihre Deltas (Grösse, Hover-Tint, Icon-Grösse).
- `.icon-btn[aria-pressed="true"]` — aktiver Toggle (Fullscreen ein): `--color-history-active-bg` Hintergrund, `--color-primary` Border + Text. Greift automatisch — Konsument setzt nur `:aria-pressed`.
- `.stt-dock-btn.is-recording[aria-pressed="true"]` — Recording-State der STT-Diktat-Taste (Notebook-Editor): roter Akzent aus den Fehler-Tokens (`--color-err-border` für Rand/Füllung, `--color-err-text` für die Schrift) + pulsierender `box-shadow` via `@keyframes sttRecPulse` (1.4s; das Abschalten bei `prefers-reduced-motion` kommt aus [components/floating-dock.css](public/css/components/floating-dock.css)). `.is-pending` = `opacity: 0.6` während getUserMedia läuft. Übersteuert den generischen `aria-pressed`-Highlight. Grundform der Taste: `.dock-btn`; CSS des Zustands in [public/css/page/stt-dock.css](public/css/page/stt-dock.css). Verwendung nur Notebook-STT.
- `.tts-dock` / `.tts-dock-btn` / `.tts-status` — Proof-Listening-Vorlese-Dock (Notebook-Editor), schwebend unten **links** im Edit-Feld (Schwester zum `.stt-dock` unten rechts; gleiche sticky/floating-Mechanik, gespiegelte Ecke → nie kollidierend). `.tts-dock-btn` ist der runde Haupttaster (Kopfhörer→Pause→Play), `.tts-dock-btn--sub` die kleineren Skip/Stop-Taster, `.tts-status` die Fortschritts-Pille. `.tts-dock-btn.is-reading[aria-pressed="true"]` = akzentfarbener Puls via `@keyframes ttsReadPulse` (1.8s, `prefers-reduced-motion` aus). CSS in [public/css/page/tts-dock.css](public/css/page/tts-dock.css). Der gerade vorgelesene Satz wird via `::highlight(tts-sentence)` (CSS Custom Highlight, keine DOM-Mutation) akzentfarben markiert.

**Regeln:**
- **Kein eigenes Button-Vokabular pro Feature.** Neuer Icon-only Button (Viewer, Header, Board, Toolbar) → `.icon-btn` (+ ggf. `--ghost`) wiederverwenden, kontext-spezifisches via Scoping-Klasse `.<feature>-icon-btn`. Kein paralleles `.figuren-zoom-btn` / `.header-icon-btn` / `.btn-icon` o.ä. neu anlegen.
- **Icons aus Sprite, nicht Unicode.** `<svg class="icon"><use href="/icons.svg#name"/></svg>` ist Pflicht. Unicode-Glyphen (`+`, `−`, `⤢`, `⛶`, `✕`) im Button-Markup sind seit Lucide-Migration verboten — Icon-Map oben ist der Index.
- **Toggle-Icons via `<use :href="…">`** (reaktiv), nicht via `x-text` — `x-text` ersetzt den SVG-Inhalt.
- **Tooltip Pflicht** über `data-tip` (sofort-Hover, siehe [Sofort-Tooltip](#sofort-tooltip-data-tip--default-variante)), `aria-label` zusätzlich für Screen-Reader.
- **Klassen-Präfix** `icon-btn` — das Pattern teilt sich Vokabular über alle Features (Graph, Header, Board, Toolbar). Nicht in `toolbar-btn`/`*-icon-btn`-Basis o.ä. umbenennen oder forken.

**Beispiele:** [public/partials/graph-controls.html](public/partials/graph-controls.html), [public/partials/figur-werkstatt.html](public/partials/figur-werkstatt.html).

---

## Panel schliessen

**Use:** Ein Panel, eine Box oder ein Banner, das der User wegklicken kann (KI-Vorschläge, Export-Befunde, Hinweis-Banner, ausblendbare Karte), schliesst über **ein ×-Icon oben rechts** — nie über einen Text-Knopf («Ausblenden», «Vorschläge schliessen») irgendwo im Panel.

**Markup (Panel im Kartenkörper):**
```html
<div class="…-suggestions">
  <div class="card-section-head">
    <div class="card-section-title" x-text="$app.t('….heading')"></div>
    <button type="button" class="icon-btn icon-btn--ghost" @click="dismiss…()"
            :data-tip="$app.t('….dismiss')" :aria-label="$app.t('….dismiss')">
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#x"/></svg>
    </button>
  </div>
  …
</div>
```
Ausblendbare **Karte**: `btn-card-close` im `.card-header` (gleiches Icon, gleiche Tooltip-Regel). Banner ohne Titelzeile: das `icon-btn icon-btn--ghost` als letztes Kind der Flex-Zeile, oben ausgerichtet.

**Klassen:** keine eigenen — [`.icon-btn--ghost`](#icon-button-icon-btn), `.card-section-head` ([card-blocks.css](public/css/components/card-form/card-blocks.css)), `.btn-card-close`.

**Regeln:**
- Der bisherige Knopf-Text bleibt als i18n-Key und wandert in `data-tip` + `aria-label`; kein `x-text` am Schliessen-Knopf, keine eigene `…-dismiss`-Klasse mit Knopf-Reset.
- **Kein ×** für: Entscheidungen je Eintrag («Ignorieren», «Noch offen», «Verwerfen»), Umschalter, die dasselbe Panel öffnen/schliessen («Zuklappen»), Fusszeilen von Dialogen (Abbrechen/Schliessen neben OK), dauerhaftes Abbestellen neben einer Aktion («Nicht mehr anzeigen» im Willkommens-Banner) und die Einmal-Anzeige eines Geheimnisses (Token: «Ausblenden» ausgeschrieben).
- Gegated: [panel-close-single-place.test.mjs](tests/unit/panel-close-single-place.test.mjs) — ein `<button>` mit `x-text` auf einem Schliessen-Key (`….dismiss`/`.close`/`.closePanel`/`.hide`) ist rot, ausser er steht mit Begründung in der Allowlist.

**Beispiele:** [recherche-item-relations.html](public/partials/recherche-item-relations.html) (KI-Verknüpfungsvorschläge), [motiv.html](public/partials/motiv.html) (Brainstorm), [pdf-export-status.html](public/partials/pdf-export-status.html) (Befunde), [onboarding.html](public/partials/onboarding.html) (Karte).

---

## Hover-Reveal (Item-Aktionen auf Zuwendung)

**Use:** Aktionen an einem **Item in einer Sammlung** — Karte auf einem Board, Thread in einer Kommentarleiste —, die im Ruhezustand verborgen sind und erscheinen, sobald man sich dem Item zuwendet. Viele Items mit je drei dauerhaft sichtbaren Knöpfen lesen sich als Werkzeugleiste statt als Inhalt. Einzige sanktionierte Mechanik dafür; kein feature-eigenes `opacity: 0` + `:hover`.

**Markup:**
```html
<div class="research-status-card hover-reveal-host">
  <div class="research-status-card-actions hover-reveal">
    <button type="button" class="icon-btn icon-btn--ghost" :data-tip="…" :aria-label="…">…</button>
  </div>
  …
</div>
```

**Klassen** [components/hover-reveal.css](public/css/components/hover-reveal.css): `.hover-reveal-host` am Item, `.hover-reveal` an jeder Aktionsgruppe darin (mehrere pro Host erlaubt, auch einzelne Buttons).

**Regeln:**
- **Nur Opacity, nie `visibility`/`display`.** Verborgene Knöpfe bleiben per Tab erreichbar, `:focus-within` blendet sie dann ein, und sie halten ihren Platz — das Einblenden verschiebt kein Layout.
- **Nur auf Hover-Geräten** (`@media (hover: hover)`). Touch zeigt die Aktionen immer — sonst wären sie unsichtbar und trotzdem antippbar. Liegen sie schwebend über dem Inhalt, braucht das Feature unter `@media (hover: none)` einen Platz im Fluss.
- **Auf Board-Karten genügt das ⋯.** Eine Reihe Einzel-Icons je Karte lässt ein dichtes Board beim Überfahren flackern und frisst in schmalen Spalten die Textzeile; das Aktionsmenü trägt alle Aktionen (auch per Rechtsklick/Long-Press), der Text selbst öffnet das Bearbeiten. Das ⋯ steht im Fluss der Textzeile (Ideen-Board: rechts gegenüber dem Griff, `.idee-board-card-menu`).
- **Schwebende Aktionen dürfen nichts Interaktives verdecken.** Liegt die Gruppe absolut über dem Item, darf sie keine Badges, Chips oder Knöpfe des Items überdecken — der Klick aufs Ziel ginge sonst an das Action-Icon (in der Plot-Beat-Karte lag das Löschen-Icon auf dem Textstellen-Chip). Solche Gruppen stehen im Fluss der Zeile und belegen ihren Platz selbst. Deckt eine Karte mehrere Ziele ab (Beat-Karte: Titel + Badges), gehören die Aktionen in eine eigene Fläche — bei der Plot-Beat-Karte in den Beat-Edit.
- **Eigener Auswahl-Zustand = Delta beim Konsumenten**, nicht im Kern: `.comment-rail__thread--selected .hover-reveal { opacity: 1; }` (in `@media (hover: hover)`). Ebenso eine Zeile im Bearbeiten-Modus (`.sources-row--active`).
- **Offenes Menü hält die Gruppe sichtbar** — der Kern blendet `.hover-reveal:has([aria-expanded="true"])` ein. Ein Menü-Trigger in der Gruppe trägt darum `aria-haspopup="menu"` + `:aria-expanded` (Muster [recherche-item-menu.html](public/partials/recherche-item-menu.html)); sonst verschwindet das Dropdown, sobald der Zeiger die Zeile verlässt.
- **Kein eigenes `opacity` auf dem Ziel.** Eine Feature-Regel mit `opacity` auf demselben Element überschreibt den Kern (gleiche Spezifität, spätere Datei) — das Ziel bleibt dann dauerhaft sichtbar oder gedimmt. Gedimmt-bis-Hover am Knopf selbst ist keine zweite Variante dieses Musters.
- **Zustands-Umschalter bleiben sichtbar, solange sie aktiv sind.** Ein Knopf, der einen Zustand anzeigt (Anheften, Archivieren, Fertig in „Meine Bücher"), ist Information, keine Aktion — versteckt wäre der Zustand unsichtbar. Solche Zeilen bekommen kein Hover-Reveal, oder der aktive Knopf liegt ausserhalb der `.hover-reveal`-Gruppe.
- **Inhalt aus der [Action-Icon-Library](#action-icon-library-verbindlich):** `icon-btn icon-btn--ghost` mit `data-tip` + `aria-label`; Text-Knöpfe nur, wo die Fläche sie schon führt (Self-Service im Share-Reader).
- **Nicht für:** Header-Cluster einer Karte (`.card-actions` bleibt sichtbar), Editor-Toolbars, die einzige oder primäre Aktion einer Fläche — was man tun *soll*, sucht man nicht.

- **Nicht für Werkzeug-Zeilen**, in denen jede Zeile bearbeitet wird (Buchorganizer, Admin-Tabellen, Formular-Wiederholfelder), und nicht für Entfernen-Kreuze an Chips (`entity-ref-remove`, `export-chip-remove`) — dort ist die Entfernbarkeit selbst die Aussage.

**Konsumenten:**
- Boards: Ideen-Board (⋯-Menü in der Textzeile, [ideen-board-grid.html](public/partials/ideen-board-grid.html)), Recherche-Status-Board ([recherche-status-board.html](public/partials/recherche-status-board.html)).
- Listen: Recherche-Liste ([recherche-item.html](public/partials/recherche-item.html)), Quellen-Tabelle ([sources.html](public/partials/sources.html)), Motiv-Themen ([motiv-panel.html](public/partials/motiv-panel.html)), Titel-Varianten ([titelwerkstatt.html](public/partials/titelwerkstatt.html)).
- Verläufe (`.history-item` + `.history-item-delete`): Prüf-Verlauf der Seite, Tagebuch-Rückblick, Motiv-Brainstorm/-Befunde, Plot-KI-Läufe, Figur-Werkstatt-Läufe, Buch-/Kapitelbewertung, Fine-Tuning-Sets ([Lauf-Verlauf](#lauf-verlauf)).
- Sitzungslisten (`.chat-session-item` + `.chat-session-delete`) aller fünf Chats: Abschnitts-, Buch-, Plot-, Recherche- und Ideen-Chat.
- Kommentar-Threads: Notebook-Leseansicht + Bucheditor ([comment-thread-body.html](public/partials/comment-thread-body.html)) und Share-Reader ([share-reader/thread-render.js](public/js/share-reader/thread-render.js)).

---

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

**Klassen** [components/drag-grip.css](public/css/components/drag-grip.css): `.drag-grip` am Griff, `.drag-grip-host` an der Zeile, die ihn beim Überfahren hervorhebt (eine `.hover-reveal-host` tut das bereits). Die Feature-Klasse daneben ist nur der `handle`-Anker für SortableJS und trägt keine Optik.

**Regeln:**
- **Immer `grip-vertical`, 14px** — kein Textzeichen (`⋮⋮`), keine zweite Grösse, keine Akzentfarbe.
- **Position:** erstes Kind der Zeile, bündig an deren Inhaltskante (keine negative Marge in den Kartenrand). Abstand zum nächsten Element immer `--space-6`: die Wirtszeile legt ihren Spaltenabstand als `--drag-grip-host-gap` ab und benutzt ihn als `gap` (`--drag-grip-host-gap: var(--space-xs); gap: var(--drag-grip-host-gap);`), der Griff gleicht die Differenz über `margin-inline-end` aus.
- **Vertikal auf der ersten Textzeile:** der Griff ist `1lh` hoch. In einer `align-items: flex-start`-Zeile mit mehrzeiligem Text steht er so auf der ersten Zeile; weicht die Schriftgrösse des Textes von der Zeile ab, setzt die Feature-Klasse nur `font-size` am Griff (`.idee-board-grip { font-size: var(--font-size-xs); }`).
- **Drei Farbstufen:** Ruhe `--color-border`, Wirt überfahren `--color-muted`, Griff überfahren `--color-text`; ohne Hover-Gerät (`hover: none`) dauerhaft `--color-muted`.
- **Beschriftet, nicht versteckt:** `role="img"` + `aria-label` + `data-tip` mit dem Hinweis (inkl. Tastatur-Alternative, wo es eine gibt) — nie `aria-hidden`.

**Gegated:** [drag-grip-single-place.test.mjs](tests/unit/drag-grip-single-place.test.mjs) — jede `handle:`-Klasse aus `public/js` muss im Markup `drag-grip` + Icon + `aria-label` tragen, Feature-CSS darf sie nur mit `font-size` stylen.

**Konsumenten:** Plot-Beat ([plot-beat-cell.html](public/partials/plot-beat-cell.html)), Recherche-Status-Board ([recherche-status-board.html](public/partials/recherche-status-board.html)), Ideen-Board ([ideen-board-grid.html](public/partials/ideen-board-grid.html)), Motiv-Themen ([motiv-panel.html](public/partials/motiv-panel.html)), Buchorganizer ([organizer-page-row.html](public/partials/organizer-page-row.html), [organizer-chapter-body.html](public/partials/organizer-chapter-body.html)).

---

## Board-Drag (Karten zwischen Zellen ziehen)

**Use:** jedes Board, auf dem Karten per Griff zwischen Zellen wandern — Plot-Werkstatt (Akt × Strang), Ideen-Board (Bahn × Stufe), Recherche-Status (Stufe). Alle ziehen gleich: gleicher Trefferradius, gleiche Drop-Zone, gleicher Platzhalter, gleicher Klon am Zeiger. **Nicht** für Baum-/Listen-Sortierer (Buchorganizer, Motiv-Baum): die sortieren verschachtelte Listen, keine Zellen.

**Mechanik** [sortable-dnd.js](public/js/sortable-dnd.js)#`boardSortableOpts(Sortable, { draggable, handle, group, onStart?, onEnd })`: Präzisions-Tuning des Kerns, `invertSwap: false` (Zellen sind flach), `emptyInsertThreshold: 24`, Autoscroll, Zustandsklassen, `x-ignore` am Item. Drag-Start (`startBoardDrag`) setzt `board-dnd-active` + `--sortable-drag-h` (Höhe der gezogenen Karte) an `<body>`, fixiert den Platzhalter auf diese Höhe und hängt den Klon im Vollbild ins Fullscreen-Element; `endBoardDrag` räumt auf (auch beim Teardown ohne Event aufrufen). Abweichungen gehen per Spread durch und brauchen eine Begründung am Aufrufer (Ideen-Board: `emptyInsertThreshold: 0`, weil offene Ideen quer zur Bahn ziehen und ein Saum sonst die leere Zelle der Bahn darüber griffe; `sort` je Spalte).

**Optik** [components/board-dnd.css](public/css/components/board-dnd.css) (Layer `utilities`, überschreibt die Karten-Optik nur während des Drags):
- `.board-dnd-zone` am Sortable-Container jeder Zelle — im Drag Mindesthöhe = Kartenhöhe (gedeckelt auf 6rem, sonst bliese eine lange Notiz jede leere Zelle auf) + gestrichelter Rahmen.
- `.board-dnd-ghost` — Platzhalter an der Landeposition, getönt + gestrichelt, Inhalt unsichtbar, behält die Kartenhöhe (bricht in einer schmaleren Zielspalte nicht um).
- `.board-dnd-chosen` — Pickup-Highlight; `.board-dnd-dragging` — Klon am Zeiger (`--shadow-drag`, `transition: none`).

**Drop optimistisch:** `onEnd` nimmt den DOM-Zug per `revertSortable` zurück und setzt das Modell **vor dem ersten `await`** aufs Ziel; scheitert das Speichern, geht es auf den alten Stand zurück. Wartet das Board erst auf die Antwort, steht die Karte bis dahin wieder in der Quellzelle — sie flackert zurück und springt dann. Gilt für jeden SortableJS-Drop, auch Buchorganizer und Motiv-Baum. Muster: Plot `_dropBeat`, Ideen-Board `_patchIdee`, Recherche `setItemStatus`/`_saveStatusOrder`, Motiv-Baum `onMotifSortEnd`. Gegated: [dnd-optimistic-drop.test.mjs](tests/unit/dnd-optimistic-drop.test.mjs).

**Nachladen wartet auf den Griff:** `dragHoldOpts` (steckt in `boardSortableOpts`, der Motiv-Baum nutzt es direkt) hält vom Greifen, bis abgelegt und gespeichert ist; `onEnd` gibt dafür das Promise seines Speicherns zurück. Jedes stille Laden (`silent`) einer Karte mit Ziehen wartet vor dem Übernehmen auf `dragIdle()` und holt danach frisch, ebenso das Laden nach einem fertigen Job und die Bahnen-Reihenfolge aus dem Baum (Ideen-Board). **Why:** neue Daten rendern `x-for` neu und binden die Sortables neu, beides bricht einen Zug ab, auch in den ersten 5 px vor `onStart`. Laden im Drop-Pfad selbst wartet nie darauf, sonst wartete es auf sich. Gegated: [sortable-drag-hold.test.mjs](tests/unit/sortable-drag-hold.test.mjs), [board-drag-silent-reload.spec.js](tests/e2e-app/board-drag-silent-reload.spec.js).

**Das Board liefert nur Farben:** `--board-dnd-accent` an der Zelle (Rahmen von Zone und Platzhalter; der Platzhalter erbt die Farbe der Zielzelle) und `--board-dnd-clone-accent` an der Karte (der Klon hängt im `<body>` ohne Zell-Kontext — darum ein globales Token wie `--card-accent-plot`).

**Gegated:** [board-dnd-single-place.test.mjs](tests/unit/board-dnd-single-place.test.mjs) — jede `new Sortable` ausserhalb der Baum-Sortierer läuft über `boardSortableOpts`, keine eigenen Zustandsklassen, `.board-dnd-*` nur in board-dnd.css, jede Board-Zelle trägt `board-dnd-zone`, kein natives HTML5-Drag (`draggable`, `dragstart`) als Umweg. Ausnahme Ablage: sie zieht zwischen Leiste und Caret-Stelle im Text, nicht zwischen Zellen ([docs/ablage.md](docs/ablage.md#kopieren-und-ziehen)). Geometrie: [ideen-board-drag-height.spec.js](tests/e2e-app/ideen-board-drag-height.spec.js).

---

## Spalten-Sortierung (`.board-col-sort`)

**Use:** Boards, deren Spalten Karten von Hand ordnen **und** nach einem Kriterium sortieren lassen — Ideen-Board, Recherche-Status-Board. Ein Klick wählt das Kriterium, ein zweiter kehrt die Richtung um, der Reset-Knopf holt die per Drag gesetzte Position zurück. Sichtbar beim Überfahren des Spaltenkopfs, bei sortierter Spalte dauerhaft.

**Mechanik** [board-column-sort.js](public/js/cards/board-column-sort.js)#`columnSortMethods(keys)`, Markup `<!-- @include board-col-sort -->` im Spaltenkopf (`.board-col-head.hover-reveal-host`, Loop-Variable `st`), Labels `boardSort.<key>`. **Optik** [components/board-column.css](public/css/components/board-column.css).

**Die Karte liefert:** `columnSort: {}` (State und Filter-Scope), ihren Vergleicher je Kriterium, die gespeicherte `sort_order` samt Schreibweg und einen Watcher, der die Sortable-Option `sort` je Zelle umschaltet: in einer sortierten Spalte ordnete das Kriterium die gezogene Karte gleich wieder um.

---

## Toolbar-Action-Group (segmentierter Icon-Cluster neben Form-Feldern)

**Use:** Reihe von 2–5 Icon-Aktionen, **vertikal exakt mit Suchfeld + Combobox in derselben Toolbar bündig**. Eingesetzt im Buchorganizer (Undo/Redo/Expand-all/Collapse-all neben Such-Input + Sprung-Combobox) und im Seitenbaum (Expand-all/Collapse-all neben Page-Search). Unterscheidet sich vom Canvas-Pattern oben dadurch, dass die Buttons **als Segment** zusammenstehen (geteilte Border, gerundete Aussenseiten) und an die Höhe ihrer Toolbar-Nachbarn gekoppelt sind.

**Markup:** (Icons aus [Lucide-Sprite](#icon-system-lucide-sprite))
```html
<div class="<feature>-toolbar">
  <input type="text" class="page-search" x-model="search" :placeholder="…">
  <div class="btn-group <feature>-action-group">
    <button type="button" class="icon-btn"
            @click="undo()" :data-tip="…" :aria-label="…">
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#undo"/></svg>
    </button>
    <button type="button" class="icon-btn"
            @click="redo()" :data-tip="…" :aria-label="…">
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#redo"/></svg>
    </button>
    <button type="button" class="icon-btn"
            @click="expandAll()" :data-tip="…" :aria-label="…">
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#chevron-down"/></svg>
    </button>
    <button type="button" class="icon-btn"
            @click="collapseAll()" :data-tip="…" :aria-label="…">
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#chevron-up"/></svg>
    </button>
  </div>
  <div class="<feature>-jump"
       x-data="combobox($app.t('…'))" x-modelable="value" x-model="jumpId"
       x-effect="options = …" @combobox-change="…"></div>
</div>
```

**CSS (Beispiel aus [public/css/book/buchorganizer.css](public/css/book/buchorganizer.css)):**
```css
.<feature>-toolbar {
  display: flex;
  align-items: stretch;          /* Pflicht — sonst stretcht Action-Group nicht */
  gap: var(--space-sm);
  flex-wrap: nowrap;
}
.<feature>-toolbar .page-search {
  flex: 1 1 0; min-width: 120px;
  height: 34px; padding: 0 10px; box-sizing: border-box;
}
.<feature>-jump { flex: 0 1 220px; min-width: 140px; }
.<feature>-jump .combobox-trigger {
  height: 34px; padding-block: 0; box-sizing: border-box;
}
.<feature>-action-group {
  display: inline-flex;
  align-items: stretch;
  gap: 0;                        /* Segment-Look: keine Lücke zwischen Buttons */
  flex-shrink: 0;
}
.<feature>-action-group .icon-btn {
  width: 34px; height: 34px;
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 0; padding: 0;
  font-size: var(--font-size-base); /* steuert SVG-Grösse (1em im .icon) */
  line-height: 1; box-sizing: border-box;
  border-radius: 0;
}
.<feature>-action-group .icon-btn:first-child {
  border-top-left-radius: var(--radius-md);
  border-bottom-left-radius: var(--radius-md);
}
.<feature>-action-group .icon-btn:last-child {
  border-top-right-radius: var(--radius-md);
  border-bottom-right-radius: var(--radius-md);
}
.<feature>-action-group .icon-btn + .icon-btn {
  border-left-width: 0;          /* doppelte Border vermeiden */
}
```

**Regeln:**
- **Vertikal-Alignment Pflicht:** Toolbar IMMER `align-items: stretch` und Nachbar-Elemente (Input, Combobox-Trigger, Buttons) auf **gleiche fixe Höhe** (`34px`-Standard). Ohne stretch + fixe Höhe ergeben Padding-Differenzen schräge Auslinierungen — der häufigste Bug bei diesem Pattern.
- **Combobox-Trigger anpassen:** `.combobox-trigger` hat Eigenpadding via `--size-compact-padding`. In der Toolbar mit `height: 34px; padding-block: 0;` override, sonst überragt der Trigger die Action-Group. Wrapper-Div bleibt leer (Helper überschreibt `innerHTML`).
- **Segment-Style statt Gap:** Buttons rücken aneinander (`gap: 0` auf Action-Group, `border-left-width: 0` auf Folge-Buttons). Aussenseiten gerundet via `:first-child` / `:last-child`. Liest sich als zusammengehörige Gruppe. Wer Lücke statt Segment will: anderes Pattern verwenden (z.B. `card-actions`).
- **Scoping über den Wrapper, kein Per-Button-Marker.** Buttons tragen nur `class="icon-btn"`; die Kontext-Overrides hängen an `.<feature>-action-group .icon-btn` (siehe CSS oben). **Kein** zusätzliches `.<feature>-icon-btn` am Button — eine inerte Marker-Klasse ohne eigene Regel führt nur in die Irre.
- **Icons aus Sprite, kein Glyph-Wrapper mehr.** `<svg class="icon"><use href="/icons.svg#name"/></svg>` direkt im Button. `.icon` (1em-Quadrat) zentriert sich via Button-Flex automatisch — keine `font-size: 0`-Tricks, kein `<span class="…-icon">`-Wrapper, keine Font-Metrik-Wackelei. Icon-Map siehe [Icon-Button](#icon-button-icon-btn).
- **Disabled-State** via `:disabled` (z.B. Undo bei leerem Stack). Greift automatisch durch `.icon-btn`-Default-Styling.
- **Mobile:** Im `@media (max-width: 600px)`-Block Toolbar zu `flex-direction: column; align-items: stretch` drehen; Search + Combobox auf `width: 100%`. Action-Group bleibt horizontal (segmentierte Reihe), nimmt eigene Zeile ein.

**Beispiele:** [public/partials/buchorganizer.html:16-50](public/partials/buchorganizer.html#L16) (4 Buttons + Search + Combobox), [public/partials/sidebar.html:11-22](public/partials/sidebar.html#L11) (2 Buttons neben Search, kein Combobox).

---

## Form-Patterns (Settings- und Export-Karten)

**Use:** Karten mit Eingabefeldern in Label-Wert-Anordnung (book-settings, user-settings, finetune-export, …). Eine **gemeinsame** Geometrie über alle Karten — kein paralleles Klassen-Vokabular pro Karte.

### Welcher Baustein für welchen Wert

Die Form-Bibliothek hat für jede Wertart **genau einen** Baustein. Der Typ folgt aus dem Wert, nicht aus der Karte oder dem Platz — wer in einem Formular gelernt hat, dass ein Schalter eine Eigenschaft an- und ausmacht und Radios alle Möglichkeiten zeigen, liest jedes andere Formular gleich. Alle Bausteine sind selbst-rendernd (Wrapper leer, nur Attribute) und koppeln per `x-modelable="value" x-model="…"`.

| Wert | Baustein | Wann nicht |
|---|---|---|
| Ein An/Aus einer Sache (Einstellung, Export-Option, Flag, Ansichts-Option) | [`toggleSwitch`](#toggle-switch-toggleswitch) — mit `desc` für eine Erklärzeile | — |
| Mehrere Dinge auswählen: «welche Teile kommen mit» (Finetune-Datentypen, Migrations-Teile, Titelei-Teile) | Checkbox-Gruppe, je Option `<label class="form-check">` in `.form-stack` | einzelne Option → `toggleSwitch` |
| Zeilen/Elemente für eine Sammelaktion markieren | Checkbox in der Zeile + [Auswahl-Leiste](#auswahl-leiste-selection-bar) | — |
| Einer aus 2–4 festen Werten mit kurzen Beschriftungen (≤ 24 Zeichen), im Formular | [`radioGroup`](#radio-gruppe-radiogroup) | Beschriftung länger, ≥ 5 Werte oder dynamische Liste → `combobox` |
| Einer aus 2–4 festen, sehr kurzen Werten (ein Wort) in einer **dichten** Zeile (Tabellenzelle, Einladungszeile, Repeater, Toolbar über Grafik) | [`segToggle`](#segment-umschalter-segtoggle) | längere Beschriftungen → `combobox` |
| Einer aus vielen, aus einer dynamischen Liste, oder durchsuchbar | [`combobox`](#combobox-auswahlfeld) (Buch-Entitäten: `entityPicker`, Katalog-Filter: `catalogFilter`) | 2–4 kurze feste Werte → `radioGroup`/`segToggle` |
| Was die **Ansicht** zeigt (Panel, Modus, Filter mit 2–4 Werten) | [`.tabs`](#tabs--modus-toggle) (Tab+Panel: `Alpine.data('tabs')`) | gespeicherter Wert → `radioGroup`/`segToggle` |
| Zahl | `numInput` ([public/CLAUDE.md](public/CLAUDE.md), [num-input.js](public/js/num-input.js)), nie `type="number"` | — |
| Freie Schlagworte an einem Objekt | [`tagInput`](#schlagwort-eingabe-taginput) | Filter → `combobox` |
| Farbe aus der Ordnungs-Palette (Akt, Strang, Thema) | `colorPicker` ([color-picker.js](public/js/color-picker.js)) | freier Hex-Wert (PDF-Satz) → natives `<input type="color" class="pdfx-color-picker">` |
| Datum / Datum + Uhrzeit | natives `<input type="date">` / `type="datetime-local"` (Mobile-Picker, kein Locale-Problem wie bei Zahlen) mit Klasse `.date-input` (so breit wie das Datum; in Filterleisten und Zeitraum-Wählern dazu `.date-input--compact`, Höhe wie `.btn-compact`). Volle Breite in schmalen Popovern setzt die Karte über ihren Wrapper | Anzeige von Daten → `tzOpts()` |
| Datei | [`fileDrop`](#datei-auswahl-filedrop) | — |
| Einzeiliger / mehrzeiliger Text | `<input type="text">` / `.card-form-textarea`, Prosa mit `data-spellcheck="spelling"` | — |
| Admin-Setting | [`settingField`](#setting-field-settingfield) — wählt intern denselben Baustein nach `type`; `select` mit 2–4 kurzen Optionen wird von selbst zur `radioGroup` | — |
| Auswahl an **einem** Listen-/Board-Element (zuordnen, verschieben) | [`.picker-popover`](#picker-popover-picker-popover) | — |

**Ausnahmen mit Grund** (bleiben Combobox): eine Einheit direkt hinter einer Zahl («erste [3] [Kapitel ▾]» der Leseprobe); die Umfangswahl in der Aktionsleiste der Export-Karten, an der weitere Comboboxen (Kapitel, Abschnitt, Fassung) hängen; Sortierung in einer Filter-Leiste (Höhe der `.filter-bar`); die Budget-Art je User in der Admin-Nutzungstabelle (drei Werte à 14 Zeichen sind als Segment-Reihe zu breit); Filter-Leisten aus mehreren Comboboxen (Katalog-Filter, Log-Stufe in der Admin-Konsole, Figuren-Sortierung), damit die Leiste eine Höhe und ein Vokabular behält; Sammelaktionen in der [Auswahl-Leiste](#auswahl-leiste-selection-bar) (Recherche: «Status setzen ▾»), weil die Wahl dort eine Aktion auslöst und keinen Wert anzeigt. «Nicht gesetzt» zählt als Wert: vier Werte plus «nicht gesetzt» (Präsenz einer Figur) sind fünf → Combobox.

**Prüffragen in dieser Reihenfolge:** Ändert der Klick nur, was ich sehe? → `.tabs`. Ist es ein Ja/Nein einer Sache? → `toggleSwitch`. Wähle ich Dinge aus, mehrere zugleich? → Checkbox. Genau einer aus wenigen, kurz beschrifteten Werten? → `radioGroup` (Formular) bzw. `segToggle` (dichte Zeile). Sonst → `combobox`.

Gegated: [form-control-choice.test.mjs](tests/unit/form-control-choice.test.mjs) — Checkboxen nur für Auswahl (Mehrfachauswahl-Gruppen mit Grund in einer Ratsche), kein paralleles Checkbox-Vokabular, keine Literal-Combobox mit 2–4 kurzen Werten, Segment-Reihen nur über `segToggle`, Datumsfelder nur mit `.date-input`.

### Grid (Label links, Wert rechts)

`.card-form-grid` / `.card-form-row` / `.card-form-label` (CSS in [public/css/components/card-form.css](public/css/components/card-form/form-elements.css), 170 px-Label-Spalte). Modifier `.card-form-row--top` für oben-ausgerichtete Rows mit Textareas, `.card-form-row--full` für labellose Voll-Breite-Blöcke (Danger-Zone, Fusszeilen-Notiz) — ohne ihn landet der Inhalt in der 170 px-Label-Spalte und läuft über deren Rand hinaus. Eine labellose **Options-Zeile** — Schalter, Checkbox oder `.card-form-field`-Stapel mit Schaltern als erstes Kind — steht ohne Modifier in der Wertspalte, bündig mit Radios und Eingabefeldern darüber; kein leeres `&nbsp;`-Label als Platzhalter. Eine Notiz unter dem Feld (`.card-form-hint`, `.card-form-error`, `.muted-msg`) ist das **dritte Kind** der Row, steht automatisch in der Wertspalte und rückt mit dem engen Zeilenabstand (`--space-xs`) ans Feld; Einleitungen über einem Abschnitt sind dagegen `.card-hint`, nie `.card-form-hint` (der ist rechtsbündig).

```html
<div class="card-form-grid">
  <div class="card-form-row" x-id="['fld']">
    <label class="card-form-label" :for="$id('fld')" x-text="…"></label>
    <input type="text" class="card-form-input" :id="$id('fld')" x-model="…">
  </div>
  <div class="card-form-row" x-id="['fld']">
    <label class="card-form-label" :id="$id('fld')" x-text="…"></label>
    <div x-data="combobox(…)" :aria-labelledby="$id('fld')" x-modelable="value" x-model="…"></div>
  </div>
  <div class="card-form-row card-form-row--top" x-id="['fld']">
    <span class="card-form-label" :id="$id('fld')" x-text="…"></span>
    <div class="card-form-field" role="group" :aria-labelledby="$id('fld')">…mehrere Checkboxen…</div>
  </div>
</div>
```

**Label-Zuordnung (Pflicht, A11y):** jedes `<label class="card-form-label">` ist mit seinem Feld verbunden — die Zeile trägt `x-id="['fld']"` (weitere Paare in derselben Zeile: `'fld2'` …):
- natives Feld (`input`/`textarea`, auch `numInput`, das selbst ein `<input>` ist): `:for="$id('fld')"` am Label, `:id="$id('fld')"` am Feld (hat das Feld eine feste `id`, zeigt `for` darauf);
- `combobox` / `radioGroup` (Wrapper-`div`, nicht labelbar): `:id="$id('fld')"` am Label, `:aria-labelledby="$id('fld')"` am Wrapper — die Combobox reicht das an ihren Trigger weiter (Name «Feld Wert»);
- mehrere Felder unter einem Titel (Checkbox-Gruppe, Breite/Höhe-Paar, Repeater): Titel als `<span class="card-form-label" :id>`, Wertspalte `role="group" :aria-labelledby`;
- Zeile ohne Feld (reine Anzeige) oder leerer Platzhalter: `<span class="card-form-label">` (Platzhalter `aria-hidden="true"`), nie ein `<label>` ins Leere.
Gegated: [tests/unit/a11y-markup.test.mjs](tests/unit/a11y-markup.test.mjs).

### Wertspalten-Bausteine (CSS in [public/css/components/card-form.css](public/css/components/card-form/form-elements.css))

| Klasse | Verwendung |
|--------|------------|
| `.form-stack` | flex-column gap 10 — vertikale Liste (mehrere Checks oder Sub-Gruppen) |
| `.form-inline` | flex-row gap 20 wrap — Inline-Felder nebeneinander (z.B. Min/Max) |
| `.form-radio-group` / `.form-radio-option` | horizontale, umbrechende Radio-Gruppe — selbst-gerendert via `radioGroup` (siehe „Radio-Gruppe" unten), nicht handgeschrieben |
| `.form-inline-field` | Wrapper aus Label + Input (`<label><span/><input/></label>`) |
| `.form-num` | numerischer Input, 90 px breit, kompakt — paart mit `.form-inline-field` |
| `.form-check` | Grid 18 px-Checkbox + Title-Desc-Stack |
| `.form-check-title` | bold Titel der Check-Option |
| `.form-check-desc` | mittlerer Erklaerungstext (12 px, muted) |
| `.form-lead` | Intro-Paragraph unter `.card-header`, oberhalb der Form |
| `.form-section` | Wrapper unter dem Form-Output (Trennstrich + 14 px Abstand) |
| `.form-stats` | flex-wrap gap 8 — Reihe aus `.tok-badge`-Stats |
| `.form-size-hint` | sekundärer Inline-Hinweis im Button (z.B. Dateigröße) |
| `.card-form-input` | explizite Basisklasse für Text-Felder — teilt die Geometrie der `input[type=…]`-Elementregel (1px-Border, `--radius-md`). Nutzen, wenn ein Feld die Optik per Klasse statt über den Element-Selektor tragen soll |
| `.card-form-textarea` | volle Breite, vertikal resizable; gleiche 1px-Feldborder + `--radius-md` wie Inputs |

**Feld-Geometrie:** volle Form-Felder (Text-Inputs, default-Combobox, Textarea) und der Default-`button` daneben tragen **1px**-Border (`--color-border-input`) + `--radius-md`. **Compact**-Controls (Filter-Bars, dichte Toolbars, `.combobox-wrap--compact`) bleiben auf **0.5px**-Hairline — innerhalb `.card-form-row` zieht ein Override compact-Comboboxen aber wieder auf 1px (Feldgrösse). Neben vollen Feldern (Settings-Form) Comboboxen mit `compact: false` rendern. Disabled-State (`--opacity-hint` + `not-allowed`) ist global über alle Feldtypen gesetzt. **Kein natives `<select>`** — Combobox-Pflicht.

### Section-Trenner innerhalb des Forms

`.card-form-section-divider` — `<p>`-Tag mit Border-Top + Gruppen-Titel (Schrift wie `.card-section-title`), trennt logische Form-Sektionen (Beispiel: Gruppen in den Export-Tabs, „Editor"/„Schreiben" im Profil). Steht statt eines Titels ein erklärender Satz zur folgenden Gruppe, zusätzlich `.card-form-section-divider--note` (kleiner, normale Schrift; Beispiel: AI-Augmentierung in finetune-export). Gegated: [tests/unit/section-divider-single-place.test.mjs](tests/unit/section-divider-single-place.test.mjs).

### Einstellungs-Reiter

Einstellungs-Karten mit Reitern (Bucheinstellungen, «Profil & Einstellungen») tragen `.card--settings-tabs` an der Karte (Abstand Reiterleiste ↔ Kopf/Inhalt, Panel-Einrückung) und gliedern **jeden** Reiter in `<section class="settings-section">` mit `<h3 class="card-section-title">` als erstem Kind — auch ein Reiter mit nur einem Abschnitt. Die erste Section eines Panels verliert ihre Oberlinie, jede weitere ist durch Linie abgesetzt. Erklärsatz zum Abschnitt: `.card-hint` direkt nach dem Titel. Speichern-Knopf im Kartenkopf nur auf Reitern mit Formular. CSS: [components/settings-tabs.css](public/css/components/settings-tabs.css).

**Senkrechte Reiterleiste ab 1200 px:** Einstellungs-Karten (Bucheinstellungen, App-Einstellungen, «Profil & Einstellungen») legen um Leiste + Panels `.tabs-rail-layout` und geben der Leiste `.tabs--rail`: ab 1200 px steht sie als klebende Spalte links (Indikator senkrecht), darunter bleibt die waagrechte, scrollbare Leiste. Pfeil hoch/runter wechseln dort wie links/rechts ([tabs.js](public/js/tabs.js)). Massgeblich ist der Kartentyp, nicht die Zahl der Reiter: Inhaltskarten behalten die waagrechte Leiste. **Why:** Formularbreite und linke Kante bleiben beim Wechsel zwischen den Einstellungs-Karten gleich. CSS: [components/tabs.css](public/css/components/tabs.css).

### Radio-Gruppe (`radioGroup`)

**Regel:** Radio-Auswahlen nutzen ausschliesslich `Alpine.data('radioGroup')` aus [public/js/radio-group.js](public/js/radio-group.js). **Kein handgeschriebenes `<label><input type="radio">…`-Markup** mehr (kein paralleles `.book-settings-option`-Vokabular pro Karte) — sonst driftet die Geometrie auseinander und Felder werden inkonsistent. Bei Berührung einer bestehenden handgeschriebenen Radio-Gruppe: mitziehen, nicht „später".

**Use:** einer aus 2–4 gleichrangigen, kurz beschrifteten Werten (≤ 24 Zeichen), die alle sichtbar bleiben sollen (Sprache, Region, Tabellenbreite, Legende oben/unten). Für längere Beschriftungen, mehr Werte oder dynamische Listen `combobox`; für ein einzelnes An/Aus `toggleSwitch`; in dichten Zeilen `segToggle` (siehe [Welcher Baustein für welchen Wert](#welcher-baustein-für-welchen-wert)). Selbst-rendernde Komponente analog `combobox`/`numInput` — Markup wird aus `options` generiert, ist also überall identisch. CSS: `.form-radio-group` / `.form-radio-option` in [card-form.css](public/css/components/card-form/form-elements.css).

Pflicht-Pattern (Wrapper-Div leer lassen, nur Attribute setzen):

```html
<div x-data="radioGroup()"
     x-modelable="value" x-model="bookSettingsRegion"
     x-effect="options = bookSettingsRegionOptions()"></div>
```

- `options`: Array `[{ value, label, disabled? }]` (`value` darf `''` sein, z.B. „nicht gesetzt"; `disabled: true` graut eine Option aus + macht sie unwählbar). **Bei reaktiver Datenquelle aus dem Karten-Scope (`this.xxx`/`$app.xxx`) die Options-Liste inline im `x-effect` bauen, nicht über eine Card-Methode** — Method-Indirection trackt nicht zuverlässig (siehe „Reaktivität bei Datenquelle aus Karten-Scope"). Beispiel: die sprachabhängige Region-Liste und das `disabled`-Flag (`!$app.selectedBookId`) stehen inline.
- `x-modelable="value" x-model="ref"` koppelt an das äussere Feld. Optional `@radio-change="…"` für Side-Effects (Detail = neuer Wert).
- Felder, die nicht per `x-model` schreiben (z.B. UI-Sprache via `changeLocale`): `value` per `x-effect` seeden und nur `@radio-change` konsumieren.
- **Variante `card`** ist der Default: umrandete Radio-Karten mit Akzent-Tint bei Auswahl (`.form-radio-group--card`, `--card-accent` aus dem Karten-Scope) — alle Formulare nutzen sie, damit eine Radio-Gruppe überall gleich aussieht. `radioGroup({ variant: 'plain' })` rendert eine schlichte Reihe ohne Rahmen; derzeit ohne Konsumenten.
- **«Nicht gesetzt»** ist eine eigene Option mit `value: ''` an erster Stelle (`options = [{ value: '', label: $app.t('….none') }, ...xxxOptions()]`) — das Gegenstück zum `emptyLabel` der Combobox.

Referenz: [user-settings.html](public/partials/user-settings.html), [book-settings.html](public/partials/book-settings.html) (plain), [folder-import.html](public/partials/folder-import.html) (Variante `card` + `disabled`).

### Schlagwort-Eingabe (`tagInput`)

**Use:** ein Formular setzt freie Schlagworte an **einem** Objekt (Quelle, Recherche-Fundstück). Gesetzte Schlagworte stehen als entfernbare Chips über dem Feld, darunter Vorschläge aus dem Pool des Objekts (Bibliothek bzw. Buch), gefiltert nach der laufenden Eingabe. **Nicht** für Filter (Combobox) und nicht für Sammelaktionen (Auswahl-Leiste).

**Mechanik:** `Alpine.data('tagInput')` aus [public/js/tag-input.js](public/js/tag-input.js), selbst-rendernd wie `combobox` — Wrapper leer lassen, nur Attribute. Enter oder Komma übernimmt (IME-sicher), Backspace im leeren Feld nimmt das letzte weg; getippter, nicht bestätigter Text geht beim Verlassen des Felds und bei Cmd/Ctrl+S mit, damit Speichern nichts still verwirft. Normalisierung (`normalizeTags`: getrimmt, ohne Dubletten unabhängig von Gross-/Kleinschreibung, gedeckelt) ist dieselbe, die die Karte vor dem Speichern anwendet.

```html
<div x-id="['fld']" class="card-form-row card-form-row--top">
  <span :id="$id('fld')" class="card-form-label" x-text="$app.t('…tags')"></span>
  <div class="card-form-field">
    <div :aria-labelledby="$id('fld')"
         x-data="tagInput({ max: 20, maxLen: 40, placeholder: $app.t('…'), label: $app.t('…') })"
         x-modelable="tags" x-model="draft.tags"
         x-effect="pool = tagPool.map(r => r.tag)"></div>
    <p class="card-form-field-note" x-text="$app.t('…hint')"></p>
  </div>
</div>
```

**Karte liefert:** das Draft-Feld (Array), den Pool (Strings, per `x-effect`), die Deckel ihres Servers (`max`, `maxLen`). **Optik:** [components/tag-input.css](public/css/components/tag-input.css) (`.tag-input`, `-chips`, `-chip`, `-chip-remove`, `-field`, `-suggest`, `-suggestion`). Konsumenten: Quellen-Formular ([sources-form.html](public/partials/sources-form.html)), Recherche-Formular ([recherche-form-fields.html](public/partials/recherche-form-fields.html)), Reviewer eines Review-Links ([share-links.html](public/partials/share-links.html)). Gegated: [tag-input-single-place.test.mjs](tests/unit/tag-input-single-place.test.mjs).

### Toggle-Switch (`toggleSwitch`)

**Regel:** Boolean-Einstellungen (An/Aus-Schalter) nutzen ausschliesslich `Alpine.data('toggleSwitch')` aus [public/js/toggle-switch.js](public/js/toggle-switch.js). **Kein handgeschriebenes `<label class="checkbox-row"><input type="checkbox" :checked=… @change=…><span>…</label>`** mehr — sonst driften Coercion (`=== true || === 'true'`), Geometrie und a11y pro Karte auseinander. Bei Berührung einer bestehenden Checkbox-Zeile: mitziehen.

**Use:** jeder einzelne An/Aus-Wert einer Sache (Feature-Kill-Switch, Export-Option, Buch-/Profil-Einstellung, Ansichts-Option). Checkboxen bleiben der Auswahl vorbehalten (mehrere Teile aus einer Liste, Zeilenauswahl) — siehe [Welcher Baustein für welchen Wert](#welcher-baustein-für-welchen-wert). Für einen aus mehreren Werten `radioGroup`/`combobox`. Selbst-rendernde Komponente analog `radioGroup`: `init()` rendert `role="switch"`-Button + Track + Thumb + optionales Label und setzt die `.toggle-switch`-Klasse aufs Wrapper-Element.

Pflicht-Pattern (Wrapper-Div leer lassen, nur Attribute setzen):

```html
<div x-data="toggleSwitch({ label: () => $app.t('admin.settings.stt.enabled.label') })"
     x-modelable="value" x-model="adminSettingsForm['stt.enabled']"></div>
```

**Klassen** [public/css/components/toggle-switch.css](public/css/components/toggle-switch.css):
- `.toggle-switch` — Wrapper (von `init()` gesetzt)
- `.toggle-switch__btn` — Button (Track + Label), trägt den nativen Fokus-Ring
- `.toggle-switch__track` / `.toggle-switch__track.is-on` — Schalter-Bahn (runde Pille, `border-radius: 999px` — die vertraute An/Aus-Schalter-Affordance; die eckige-Badges-Regel gilt für Badges/Tags, nicht für dieses Control)
- `.toggle-switch__thumb` — gleitender runder Knopf (`border-radius: 50%`)
- `.toggle-switch__label` — sichtbares Label rechts vom Switch, `--font-size-sm` wie Zeilen-Label, Radio-Option und `.form-check-title` (Beschriftung `sm`, Wert in Input/Combobox `base`; gegated: [font-size-scale.test.mjs](tests/unit/font-size-scale.test.mjs))

**Regeln:**
- `value` ist intern immer ein echtes Boolean. Beim Seed werden truthy-Strings (`'true'`/`'1'`) und `1` als an interpretiert; beim Toggle wird **immer** ein Boolean zurückgeschrieben.
- `label` (Funktion/String) erzeugt das sichtbare Label; weglassen für einen reinen Switch — dann `ariaLabel` setzen (a11y-Name; wird ignoriert, sobald ein sichtbares Label da ist, um Doppel-Labeling zu vermeiden).
- `desc` (Funktion/String): Erklärzeile unter dem Label (Typo wie `.form-check-desc`, per `aria-describedby` am Schalter; der Name bleibt das Label). Ersetzt das Titel-+-Beschreibung-Paar der Checkbox-Zeile.
- `id` (Funktion/String): id des Schalter-Buttons — für ein `<label class="card-form-label" for=…>` der Zeile und für Tests, die das Feld per id greifen.
- `disabled`: `true` oder eine Funktion (`disabled: () => !canEditPublication()`), die reaktiv ausgewertet wird. Optional `@toggle-change="…"` für Side-Effects (Detail = neuer Boolean).
- **Wert, der nicht per `x-model` geschrieben wird** (abgeleitet, z. B. Schnittmarken nur bei Beschnitt > 0, Schulsystem an/aus): `x-effect="value = …"` seedet, `@toggle-change` schreibt.
- **Layout:** im Formular (`.card-form-field`, `.form-stack`, `.export-tab-panel`) stapeln sich Schalter untereinander; steht ein Schalter ohne Zeilen-Label als erstes Kind der `.card-form-row`, spannt er über beide Spalten. CSS: [toggle-switch.css](public/css/components/toggle-switch.css), [form-elements.css](public/css/components/card-form/form-elements.css).

**Beispiele:** direkt genutzt als Boolean-Primitive innerhalb von `settingField` ([public/js/setting-field.js](public/js/setting-field.js), `type: 'toggle'`); in den Admin-Settings-Partials erscheint der Switch daher über `settingField`, nicht als eigenes `x-data="toggleSwitch"`. Für einen freistehenden Switch ausserhalb der Settings-Karte gilt weiter das Pflicht-Pattern oben.

### Setting-Field (`settingField`)

**Regel:** Ein einzelnes Feld in einer **Admin-Settings-Karte** (Label + Control + optionaler Help-Text, gebunden an `adminSettingsForm[key]`/`adminSettingsMap[key]`) nutzt `Alpine.data('settingField')` aus [public/js/setting-field.js](public/js/setting-field.js). **Kein handgeschriebenes `<label><span x-text=…><input …><small …help></label>`** mehr pro Feld — die fünf Archetypen (Text/URL/E-Mail, Passwort/Secret mit Masked-Hint, Zahl via `numInput`, Auswahl via `combobox`, Boolean via `toggleSwitch`) waren über die Settings-Tabs vielfach dupliziert. Selbst-rendernde Komponente analog `combobox`/`toggleSwitch`: `init()` rendert die komplette `<label>`-Struktur und ruft `Alpine.initTree`; der interne `x-model` löst über die Alpine-Scope-Kette auf die `adminSettingsCard`-Form auf.

**Use:** die Felder aller Admin-Settings-Reiter (auch die Provider-Unterreiter). Sonderfälle mit eigener Logik (Budget-Widget, Token-Verwaltung im `api`-Reiter) bleiben von Hand. Wrapper-Div leer lassen, nur Attribute setzen:

```html
<!-- i18n-Konvention: Label/Placeholder/Help via base + `.label`/`.placeholder`/`.help` -->
<div x-data="settingField({ k: 'image.host', type: 'url', base: 'image.host', help: true })"></div>
<!-- Roh-Key als Label (keine i18n) + expliziter Help-Key -->
<div x-data="settingField({ k: 'app.timezone', help: 'admin.settings.help.appTimezone' })"></div>
<!-- Zahl / Auswahl / Boolean -->
<div x-data="settingField({ k: 'editor.lock_ttl_min', type: 'num', num: { step: 1, min: 1, max: 1440 } })"></div>
<div x-data="settingField({ k: 'pdfa.flavour', type: 'select', opts: [{ value: '2b', label: '2b' }, { value: '3b', label: '3b' }] })"></div>
<div x-data="settingField({ k: 'tts.enabled', type: 'toggle', base: 'tts.enabled' })"></div>
<!-- Modell-Feld: Freitext + Combobox mit der Modell-Liste des Hosts -->
<div x-data="settingField({ k: 'embed.model', base: 'embed.model', help: true, models: { target: 'embed', hostKey: 'embed.host' } })"></div>
```

**Modell-Picker (`models`):** Jedes Feld, in dem eine **Modell-ID** steht, bietet die Liste des zugehörigen Hosts an, statt Abtippen zu verlangen — `models` nennt das Ziel (`'claude'` als Kurzform oder `{ target, hostKey }`). `target` ist eines der in [lib/model-list.js](lib/model-list.js) deklarierten Ziele (`claude`, `ollama`, `openai-compat`, `embed`, `rerank`, `stt`, `tts`, `image`); welcher Endpunkt dahinter liegt (Anthropic `/v1/models`, Ollama `/api/tags`, sonst OpenAI-kompatibles `/v1/models`) weiss ausschliesslich der Server. Drei Eigenschaften sind Absicht:

- **Das Textfeld bleibt die Wahrheit**, die Combobox schreibt nur hinein (`transient`). Ein Modell, das der Host nicht meldet (noch nicht gezogen, Host gerade aus, nicht-konformer Server), bleibt damit eintippbar — die Liste ist eine Hilfe, kein Gate.
- **Geladen wird erst auf Klick** („Modelle laden"), nicht beim Rendern: das Öffnen der Settings-Karte initialisiert alle Tabs und würde sonst acht fremde Hosts anpingen. Danach teilen sich alle Felder desselben Ziels die Liste (Prozess-Cache + Window-Event `admin-settings:models-loaded`) — die vier Claude-Modellfelder laden gemeinsam. Combobox-Footer „Liste neu laden" erzwingt einen frischen Abruf.
- **`hostKey`** ist der Form-Key des zugehörigen Hosts. Er wird als Override mitgeschickt, damit ein gerade eingetippter, **noch nicht gespeicherter** Host schon abgefragt werden kann. Der API-Schlüssel kommt immer aus `app_settings` — Secrets verlassen den Server nicht und gehen daher auch nicht durch das Formular zurück.

Ein nicht erreichbarer Host ist kein Fehler: `POST /admin/settings/models` antwortet mit `200 { ok: false, error_code }`, das Feld zeigt den Hinweis unter dem Input und behält das Textfeld.

**Zustandszeile + «Auf Standard zurücksetzen»:** jedes Feld rendert unter dem Control (ausserhalb des `<label>`, damit der Knopf dem Eingabefeld nicht die Beschriftung nimmt) eine kleine Zeile `.setting-field__meta`: «geändert» (gespeicherter Wert weicht vom Registry-Standard ab; Tooltip: wer/wann aus `updated_by`/`updated_at`), «ungespeichert» bzw. «wird auf Standard zurückgesetzt», dazu der Ghost-Knopf «Auf Standard zurücksetzen» (bei Secrets «Gespeicherten Wert löschen»). Ein Feld auf dem Standard zeigt nichts — der Normalfall bleibt still. Zustände und Aktionen liefert die Karte (`adminSettingsFieldState`/`adminSettingsCanReset`/`adminSettingsResetField`), gespeichert wird über das Sammel-`PUT /admin/settings` (`values` + `reset`). Ein leeres Zahlenfeld heisst «Standard», nicht 0.

**Config:** `k` (Pflicht, Setting-Key); `type` (`text` Default | `url` | `email` | `password` | `num` | `select` | `toggle`); `models` (Modell-Picker, siehe unten); `base` (i18n-Basis unter `admin.settings.` → Label `.label`, Placeholder `.placeholder`, Help `.help` nur bei `help: true`); `label`/`phKey`/`help` (volle i18n-Key-Overrides, wenn die Keys nicht der `.label`/`.placeholder`/`.help`-Konvention folgen); `ph` (Literal-Placeholder-String); `secret` (Masked-Placeholder + Masked-Hint; bei `type: 'password'` implizit); `num` (numInput-Config); `opts` (Auswahl-Options; statt `label` ein i18n-Key als `labelKey`). Ein `select` mit 2–4 Optionen, deren Beschriftung höchstens `RADIO_MAX_LABEL` (24) Zeichen hat, rendert als `radioGroup` (Gruppe statt `<label>`, Beschriftung per `aria-labelledby`), sonst als Combobox; mit `models` immer Combobox. Entschieden wird beim Rendern aus den Optionen — dieselbe Regel wie in [Welcher Baustein für welchen Wert](#welcher-baustein-für-welchen-wert), ohne dass das Partial sie kennt.

**Klassen:** `.setting-field` ([public/css/admin/admin-settings.css](public/css/admin/admin-settings.css)) — Grid-Item der Sektion (`min-width: 0` hält die Shrink-Kette; internes Grid stapelt Toggle + Help). `.setting-field__model-row` legt Input + Lade-Button/Combobox in eine umbrechende Flex-Zeile. Label/Input/Small erben die bestehenden `.admin-settings-section`-Descendant-Styles.

**Beispiele:** [admin-settings-image.html](public/partials/admin-settings-image.html), [admin-settings-auth.html](public/partials/admin-settings-auth.html), [admin-settings-tts.html](public/partials/admin-settings-tts.html).

### Copy-Button (`copyButton`)

**Regel:** Buttons, die einen Wert in die Zwischenablage kopieren und kurz „Kopiert" flashen, nutzen ausschliesslich `Alpine.data('copyButton')` aus [public/js/copy-button.js](public/js/copy-button.js). **Kein handgeschriebenes `@click`-Copy + `x-text`-Toggle + lokaler `copiedXxx`-State** mehr pro Karte — sonst driften Flash-Dauer, Clipboard-Fallback und Label-Logik auseinander. Selbst-rendernde Komponente analog `combobox`/`numInput`/`radioGroup`: `init()` setzt `type=button`, hängt den Click-Handler an und rendert das Label selbst.

**Use:** „Link/Token kopieren"-Buttons (Share-URLs, API-Tokens, Invite-URLs, Device-Tokens). Pflicht-Pattern (Button-Inhalt leer lassen):

```html
<button x-data="copyButton({ text: () => someUrl })"></button>
```

- `text`: **Pflicht**, Funktion (Getter) oder String → der kopierte Wert. Getter, damit der aktuelle Wert zur Klick-Zeit gelesen wird (reaktive Quelle aus dem Karten-Scope).
- `label` / `copied`: Default-Label und Flash-Label, je Funktion oder String. Default `t('common.copy')` / `t('common.copied')`. Override z.B. für „Link kopieren" (`label: () => window.__app.t('admin.users.invites.copyUrl')`). In Getter-Closures `window.__app.t` statt `$app.t` verwenden (Magic überlebt nicht zuverlässig im später aufgerufenen Closure).
- `duration`: Flash-Dauer in ms, Default 2000.
- Pure Helper `copyText(text)` (gleiches Modul) für Auto-Copy ohne Button (z.B. direkt nach Link-Erstellung) — enthält den `execCommand`-Fallback für non-secure-context.

**Kopierfeld (`.copy-field`):** Wert sichtbar daneben (einmal gezeigter Geräte-Token, Einladungs- oder Passwort-Link) — der Wert bricht um und markiert sich mit einem Klick ganz. CSS in [card-blocks.css](public/css/components/card-form/card-blocks.css); eine Karte setzt daneben höchstens eine eigene Klasse für den Abstand (`.admin-users-invite-url`).

```html
<div class="copy-field">
  <code class="copy-field-value" x-text="someUrl"></code>
  <button x-data="copyButton({ text: () => someUrl })"></button>
</div>
```

Referenz: [admin-users.html](public/partials/admin-users.html), [admin-settings.html](public/partials/admin-settings.html), [user-settings.html](public/partials/user-settings.html). Ausnahme [share-links.html](public/partials/share-links.html): dort teilt der Button den Flash-State mit dem Auto-Copy bei Link-Erstellung und bleibt manuell (nutzt aber `copyText`).

### Kommentar-Thread (Beta-Leser-Feedback)

**Use:** verankerte + allgemeine Leser-Anmerkungen als Threads (Root + Antworten) — im **Reader** (Share-Link, standalone) und in der **Owner-Karte** „Geteilte Links".

- **Reader (standalone, kein Alpine):** [public/css/share.css](public/css/share.css) + [public/js/share-reader.js](public/js/share-reader.js). Inline-Verankerung via **CSS Custom Highlight API** (`::highlight(share-anchor)` / `::highlight(share-anchor-active)`) — kein DOM-Eingriff am Content, kein `innerHTML`-Sink (Inhalt nur über `textContent`). Selektion → schwebender `.share-sel-btn` → `.share-composer`-Overlay. Thread-Liste `.share-thread` (Root + `.share-thread__replies` + Reader-`.share-thread__reply`-Form), Resolved-/Stale-/Autor-Marker.
- **Owner-Karte:** [public/css/components/share-links.css](public/css/components/share-links.css) — `.share-thread-owner` (Quote-Zeile `__anchor`, Owner-`__reply`-Form), erweitert das bestehende `.share-comment` um `__actions` (Resolve/Reopen + Delete im Flow), `--reply`/`--author`-Modifier, `__resolved`-Badge. Threads via `threadsFor(token)` (Root+Replies gruppiert, verankerte zuerst). Klick auf die `__anchor`-Zeile springt via `gotoComment` → `gotoPageById` in den Notebook-Editor und markiert die Stelle transient (`::highlight(share-comment-jump)`, 6 s).
- **Bidirektional:** Owner-Antwort trägt `author_email` (Display via JOIN), Reader-Identität ist ein opaker localStorage-`reader_token`. Unread zählt nur Reader-Kommentare. Details: [docs/share-link.md](docs/share-link.md).

### Datei-Auswahl (`fileDrop`)

**Regel:** Flächen, über die der User eine Datei auswählt — Drop-Zonen wie auch reine Klick-Upload-Buttons — nutzen ausschliesslich `Alpine.data('fileDrop')` aus [public/js/file-drop.js](public/js/file-drop.js). **Kein handgeschriebenes `<input type="file">` + `@change` + Drag-State (`dragOver` + `@dragover/@dragleave/@drop`)** mehr pro Karte — sonst driften Drag-Feedback, Picker-Reset und Accept-Filter auseinander. Behaviorales Primitive analog `copyButton`: `init()` legt das versteckte Input an, verdrahtet Klick + (optional) Drag&Drop und resettet das Input nach jeder Auswahl.

**Use:** Folder-/Buch-Import (Drop-Zone) und Bild-Upload-Buttons (Cover/Autorfoto/Rückseite). Pflicht-Pattern — Slot-Inhalt (Drop-Text, Dateiname, Button-Label) bleibt erhalten, die Komponente überschreibt ihn **nicht**:

```html
<div class="folder-import-drop" :class="{ 'has-file': !!file }"
     x-data="fileDrop({ accept: () => importKind === 'swbook' ? '.swbook,.zip' : '.zip' })"
     @file-drop="setFile($event.detail.file)">
  <!-- Drop-Text / Dateiname als Slot -->
</div>
```

- `@file-drop`: liefert `$event.detail.file` (erste Datei) + `$event.detail.files` (alle). Feuert nur, wenn mind. eine Datei kam. Der Konsument entscheidet, was passiert (lokal in State legen ODER direkt POSTen) — die Komponente lädt **nichts** hoch.
- `accept`: String **oder Funktion** (für reaktiven Filter, z.B. abhängig vom Import-Typ). Setzt nur den `accept`-Attr des nativen Pickers; **Drag&Drop filtert der Browser nicht** → gedroppte Dateien validiert der Konsument im Handler (Endungs-Check + Fehlertext).
- `drag`: Default `true`. `false` = reiner Klick-Button (kein Drop, keine Drag-Klasse) — so für die Bild-Upload-Buttons.
- `multiple` (Default false), `disabled` (Boolean oder Funktion).
- CSS-Hook: während Drag liegt `is-drag` auf dem Element (Konsument stylt die Drag-Tönung selbst, z.B. `.folder-import-drop.is-drag`). Generischer Baseline-Style (`cursor: pointer`) in [public/css/components/file-drop.css](public/css/components/file-drop.css).
- Ein „Entfernen"-Button **innerhalb** der Drop-Fläche fängt seinen Klick selbst ab (die Komponente ignoriert Klicks auf `button/a/input/label`), öffnet also nicht den Picker.

Referenz: [folder-import.html](public/partials/folder-import.html) (Drop-Modus), [book-settings.html](public/partials/book-settings.html) + [pdf-export.html](public/partials/pdf-export.html) (Klick-Modus, `drag: false`).

### In-Form-Repeater (`.pub-repeater`)

**Use:** lokal editierbare Liste variabler Länge innerhalb eines Forms, die als Ganzes über den normalen Karten-Save persistiert (kein eigener Server-CRUD-Roundtrip pro Zeile). Eingesetzt im Publikation-Tab (Co-Autoren als Zeilen, freie Vor-/Nachsatz-Seiten als Sub-Karten). CSS: [public/css/book/book-settings.css](public/css/book/book-settings.css).

- `.pub-repeater` — flex-column-Container, am Ende ein `.btn-compact`-„Hinzufügen"-Button.
- `.pub-repeater-row` — flache Zeile (Inputs + `.btn-compact.danger`-Entfernen), Inputs `flex: 1`.
- `.pub-matter-card` — eckige Sub-Karte für reichere Einträge (Kopf + mehrere Felder).
- Mutation per Alpine `x-for="(s, i) in arr"` + `x-model="s.feld"` (Loop-Var ist reaktive Referenz ins Array) + `arr.push(...)` / `arr.splice(i, 1)`. `:key="i"`. Kein Server-Call beim Add/Remove — der Karten-Save schreibt das volle Array.

### Segment-Umschalter (`segToggle`)

**Use:** einer aus 2–4 sehr kurzen (ein Wort), sich gegenseitig ausschliessenden Werten direkt in einer **dichten** Zeile — Repeater, Tabellenzelle, Einladungszeile mit E-Mail + Rolle + Knopf, Zuordnungsliste (Admin → «Zuordnung Job → Stufe»), Editor-Panel, Toolbar über einer Grafik, Theme-Wahl. In einer normalen Formularzeile: `radioGroup`. Ab fünf Werten oder bei langen Beschriftungen: Combobox. Aussehen: aneinanderliegende, eckige Buttons, aktiver Zustand getintet via `--color-tag-bg` + `--color-accent`.

`Alpine.data('segToggle')` ([public/js/seg-toggle.js](public/js/seg-toggle.js)) rendert die Segmente selbst — Wrapper leer lassen, nur Attribute; die Komponente setzt `.seg-toggle` und `role="radiogroup"`, je Segment `role="radio"` + `aria-checked`, Roving-Tabindex und Pfeiltasten (WAI-ARIA Radio Group). Eine eigene Klasse am Wrapper (`book-share-role`, `edit-cite-kind`, `theme-segmented`) trägt nur Geometrie.

```html
<!-- Wert direkt binden -->
<div x-data="segToggle({ label: () => $app.t('sprint.mode') })"
     x-modelable="value" x-model="$store.sprint.mode"
     x-effect="options = [{ value: 'time', label: $app.t('sprint.mode.time') }, { value: 'chars', label: $app.t('sprint.mode.chars') }]"></div>
<!-- Klick schreibt sofort (Server, Setter): controlled -->
<div x-data="segToggle({ label: () => $app.t('book.share.roleLabel'), controlled: true })"
     x-effect="value = entry.role; options = bookAccessRoleOptions()"
     @seg-change="$event.detail !== entry.role && changeBookAccessRole(entry.user_email, $event.detail)"></div>
```

**Optionen** `[{ value, label, tip?, disabled?, icon? }]`: `tip` → `data-tip`; `icon` (Sprite-Id) macht ein Nur-Icon-Segment, `label` wird dann a11y-Name und Tooltip (Tabellen-Ausrichtung). Ein Wert, der im aktuellen Kontext nicht setzbar ist, bekommt `disabled: true` plus ein `tip`, das den Grund nennt — **sichtbar bleiben statt verschwinden**, sonst springt die Reihe in der Breite und der User erfährt nie, dass es die Option gibt («Blockzitat» im Quellen-Picker des Notebook-Editors, wenn der Caret in einer Liste steht). Die ganze Reihe sperren: `disabled` an jeder Option.

**Config:** `label` (Funktion/String → `aria-label`; sonst `aria-labelledby` am Wrapper), `controlled` (Klick ändert `value` nicht selbst, meldet nur `seg-change` mit dem Wert; `value` kommt per `x-effect` aus dem gespeicherten Stand — für Klicks, die sofort schreiben oder einen Setter brauchen: ein abgelehnter Write lässt die Auswahl dann von selbst stehen), `btnClass` (Klasse je Segment). Ohne `controlled` meldet ein Klick ebenfalls `seg-change`.

**Einzige handgeschriebene Reihe:** die [Spalten-Sortierung](#spalten-sortierung-board-col-sort) der Boards — ein Klick aufs aktive Segment dreht die Richtung, das Segment trägt ein Richtungs-Icon; das ist eine Sortier-Taste, kein Wert. Gegated in [form-control-choice.test.mjs](tests/unit/form-control-choice.test.mjs) (`SEG_HANDWRITTEN`).

### Hint / Error / Saved unterhalb der Form

`.card-form-hint` (12 px, muted, italic), `.card-form-error` (rot), `.card-form-saved` (success — ✓-Prefix via `::before`, fade via `x-transition.opacity.duration.250ms`, Auto-Dismiss 2500 ms via `_savedAtTimer` in der Karte).

`.card-form-warn` (amber, getönter Hintergrund + linker 3 px-Border) ist die dritte Stufe: die Aktion **lief durch**, hat aber eine Folge, die der User kennen muss. Kein Auto-Dismiss (ein Hinweis, der verschwindet, bevor er gelesen ist, ist keiner) und `role="status"`. Getönte Box statt bloss farbigem Text, weil solche Hinweise mehrzeilig sind und als reiner Farbtext neben `.card-form-saved` untergehen. CSS in [card-form/form-elements.css](public/css/components/card-form/form-elements.css).

```html
<p class="card-form-warn" x-show="blogCiteWarning" x-cloak role="status" x-text="blogCiteWarning"></p>
```

**Use:** Teil-Erfolg mit Datenfolge — Beispiel: der WordPress-Pull lief, aber WordPress hat die Quellen-Verweise entfernt (KSES ohne `unfiltered_html`), die Belege im Text sind zu Klartext degradiert. **Nicht** für Validation (→ `.card-form-error` + `aria-invalid`) und nicht für abgeleitete Vorschau-Konsequenzen einer Einstellung (→ `.admin-settings-budget`).

### Abgeleiteter Severity-Hinweis (`.admin-settings-budget`)

Inline-Box unterhalb von Form-Feldern, die aus den eingegebenen Werten **live** eine Konsequenz ableitet und je nach Schwere einfärbt — Use-Case: Kontextfenster → Auswirkung auf die Komplettanalyse-Pässe. Neutral (Info, `--color-tag-bg`), `.is-warn` (amber, `--color-warn-bg/-text`), `.is-bad` (rot, `--color-err-bg/-text`), linker 3 px-Border in der jeweiligen Akzentfarbe. Schwellen + abgeleitete Zahlen kommen aus einer Karten-Methode (`adminSettingsBudget(provider)`), nicht aus CSS. Markup: `<strong>`-Titel + `.muted-msg.muted-msg--sm`-Ableitung + optionaler Warn-Absatz (nur bei `level !== 'ok'`). CSS in [admin/admin-settings.css](public/css/admin/admin-settings.css). Use, wenn eine Einstellung eine nicht-offensichtliche Folgewirkung auf ein anderes Feature hat, die der Admin beim Setzen kennen soll.

### Validation-State auf Inputs (Pflicht bei Fehler)

Inputs mit Fehler bekommen `aria-invalid="true"` + `aria-describedby="<error-id>"`. Visuell rote Border via `[aria-invalid="true"]`-Selektor in [card-form.css](public/css/components/card-form/form-elements.css). Kein eigener `.form-input--invalid`-State daneben — `aria-invalid` ist Pflicht-Attribut, der Selektor leitet daraus die Optik ab.

```html
<input id="bs-foo" :aria-invalid="!!fooError" aria-describedby="bs-foo-err">
<p class="card-form-error" id="bs-foo-err" x-show="fooError" x-text="fooError"></p>
```

Pure-CSS-Border ohne `aria-invalid` ist Anti-Pattern — Screen-Reader liest sonst nichts, nur die Sehenden bekommen Feedback.

### Textarea / Field-Note

`.card-form-textarea` (volle Breite, vertikal resizable) für mehrzeilige Inputs. `.card-form-field` ist Spalten-Stack (Input + Note darunter), `.card-form-field-note` ist 12 px-Erklärtext unter dem Input.

### Spellcheck-Badge auf Form-Feldern (`.lt-field-wrap`)

`<input type="text">` und `<textarea>`, die Prosatext aufnehmen (Titel, Notizen, Einleitungen, Beschreibungen, Ideen), bekommen `data-spellcheck="spelling"`. Der Form-Controller ([public/js/cards/editor-spellcheck/form-controller.js](public/js/cards/editor-spellcheck/form-controller.js)) wickelt das Feld beim Focus einmalig in `<span class="lt-field-wrap">` und hängt dort den Badge absolut positioniert rechts ins Feld. Klick öffnet ein Popover mit Tippfehler-Liste + Vorschlägen.

- **Markup-Pflicht** im Partial: nur das Attribut, sonst nichts. Wrap + Badge erzeugt der Controller, keine Hand-Markup-Anpassung nötig.
  ```html
  <input type="text" data-spellcheck="spelling" x-model="…">
  <textarea data-spellcheck="spelling" x-model="…" rows="4"></textarea>
  ```
- **Position:** überall 6 px vom rechten Feldrand und senkrecht mittig auf der Textzeile; mehrzeilige Textarea → auf der letzten Zeile (oben bleibt der Text frei). Gemessen am Feld (`badgePlace` im Form-Controller), nicht am Wrap, und bei Fokus und Grössenänderung nachgeführt; keine Lage-Regel je Karte. Geprüft über alle Felder: [spellcheck-field-geometry.spec.js](tests/e2e-app/spellcheck-field-geometry.spec.js).
- **Padding-Reservation:** Der Controller setzt das nicht selbst — CSS macht es: `.lt-field-wrap > input[data-spellcheck], .lt-field-wrap > textarea[data-spellcheck] { padding-inline-end: 32px !important }`. Eigenes Padding-Shorthand am Feld bleibt sonst voll wirksam (top/bottom/left), nur rechts wird reserviert.
- **Flex/Grid-Parents:** `.lt-field-wrap { flex: 1; min-width: 0; display: block; }` greift transparent — in flex-Parents (`.organizer-page`, `.ideen-input-row`, `.kapitel-new-page`) übernimmt der Wrap die `flex: 1`-Rolle des Inputs; in grid/block bleibt es block-level.
- **Anti-Pattern:** Badge per Hand-Markup neben den Input setzen (war früher Sibling-Layout, sah unterschiedlich aus je nach Parent — vermeidet das jetzt absichtlich).

**Wann NICHT** `data-spellcheck` setzen: Such-/Filterfelder (`.filter-search-input`, Seitenbaum-Suche, Palette-Suche), `numInput`-Zahlenfelder, Admin-/technische Settings (Model-IDs, URLs, Tokens), Find/Replace (User sucht ggf. nach Tippfehlern), Readonly-Felder (Share-URLs), Passwortfelder. Im Zweifel: Prosatext → ja, sonst → nein. Hard-Rule-Begründung steht in CLAUDE.md.

### Mobile (≤ 600 px)

Grid kollabiert auf 1 Spalte (in card-form.css). `.form-inline` reflowed auf 50/50 (`flex 1 1 calc(50% - 16px)`); `.form-num` wird flex-fluid.

### Regel: Gleiche Höhe pro Form-Zeile

In einer Form-Zeile (Inputs, Comboboxes, Buttons nebeneinander in Flex/Grid mit `align-items: center`/`stretch`) müssen alle Elemente dieselbe Geometrie haben — **entweder alle default oder alle compact**, kein Mix.

- Default-Set: `<input>`, `<button>` (ohne `.btn-compact`), `combobox({ compact: false })` → alle nutzen `--size-default-padding-y` (8px) + `--font-size-base` (15px).
- Compact-Set: `.btn-compact`, default-`combobox(...)` (Helper setzt `--compact` auto), Compact-Input (eigene Klasse mit `--size-compact-padding`/`--size-compact-font-size`) → alle nutzen `--size-compact-padding` (4px y) + `--size-compact-font-size` (12px).

Stolperfalle: `combobox(placeholder)` ist **default compact**. Steht der combobox neben einem nackten `<input>` oder `<button>` ohne `.btn-compact`, sieht das ungleich aus → Object-Form `combobox({ placeholder, compact: false })` verwenden. Umgekehrt: wenn die Zeile sonst nur Compact-Elemente hat (Filter-Bars, Table-Row-Controls), bleibt der Default-Compact-Combobox richtig.

**Spezifitäts-Falle bei nativen typed-Inputs (`<input type=date|number|month|datetime-local|…>`, `<select>`):** Diese werden von der generischen Form-Liste in [card-form/form-elements.css](public/css/components/card-form/form-elements.css) (`input[type=date], …, select { … }`, Spezifität **0,1,1**, volle Feldgrösse: `--font-size-base`, `--size-default-padding-y`, 1px Border, `width:100%`) getroffen. Eine eigene Compact-Klasse als **nackter** Selektor (`.xxx-date-input`, 0,1,0) **verliert** dagegen → das Feld rendert voll-gross und sitzt höher als die `.btn-compact`/Compact-Combobox daneben. Fix: Compact-Selektor höher scopen (`.parent .xxx-date-input`, 0,2,0) **und** `width: auto` setzen. Bei iOS-Zoom-Override (≥16px auf Mobile) die Mobile-Regel mit gleicher Spezifität + gleichem Breakpoint (768px) nachziehen, sonst überstimmt die neue Desktop-Regel sie. Datumsfelder brauchen das nicht selbst: `input.date-input` / `input.date-input.date-input--compact` (form-elements.css) stehen nach der generischen Liste mit mindestens gleicher Spezifität und ziehen die Mobile-Regel mit. Referenz für andere Felder: [recherche/board.css](public/css/entities/recherche/board.css) `.filter-search-input`. (Gleiche Falle ist in der Filter-Bar-Sektion unten dokumentiert.)

Filter-Bars (`.filter-bar`, `.admin-usage-filter`, `.admin-users-requests-filter`) sind bewusst rein compact (Search-Input + Compact-Combobox + Compact-Buttons) — kein Mix zulässig.

### Regel: Forms folgen der UI-Locale

Alle Form-Inputs (Datums-/Zeit-Picker, Zahlen, Auswahllisten, Platzhalter, Hint-/Error-/Saved-Texte, Validation-Messages, Format-Beispiele) richten sich nach der aktiven UI-Locale (`this.uiLocale`), **nicht** nach Browser-Default oder Buchsprache.

- **Labels, Placeholder, Hints, Optionen:** ausschliesslich via `t('bereich.feld')` / `tRaw()` (siehe Harte Regel „UI-Strings nur in `public/js/i18n/{de,en}.json`"). Kein hartcodiertes DE/EN-Markup in Partials.
- **Zahlen, Datum, Zeit:** `Intl.NumberFormat` / `Intl.DateTimeFormat` mit Locale-Tag aus `this.uiLocale` (DE → `de-CH`, EN → `en-CH`/`en-US` je nach `defaultRegion`). DE-CH: Dezimal `.`, Tausender `’`; EN-US: Dezimal `.`, Tausender `,`. Nie statisch `'de-DE'` o.ä. setzen.
- **Inputs mit nativer Lokalisierung** (`<input type="number|date|time">`): erben das `lang`-Attribut vom `<html lang>`-Sync (gesetzt in [public/js/i18n.js](public/js/i18n.js) bei Locale-Wechsel). **Kein** eigenes `lang=`-Override am Input.
- **Combobox-Optionen / Sortierung:** Labels via `t()`; String-Sort `localeCompare(b, this.uiLocale)`.
- **Format-Helper** (`formatLastRun`, Schweizer-Zahlen-Util, …) bekommen `this.uiLocale` als Parameter, lesen ihn nicht aus globaler Konstante.
- **Buchsprache ≠ UI-Locale:** Buchinhalt kann DE sein, während UI auf EN läuft. Form-Chrome folgt UI, nicht Inhalt.

Reaktivität: `t()` referenziert `this.uiLocale` (siehe [public/js/i18n.js](public/js/i18n.js)), Alpine re-rendert bei Locale-Wechsel automatisch. Eigene Format-Methoden müssen `void this.uiLocale;` als Reaktivitäts-Anker enthalten, sonst frieren formatierte Werte bei Sprachwechsel ein.

### Regel: Keine parallele Reinvention

Wer eine neue Settings-/Export-Karte baut, nutzt diese Klassen direkt (siehe [public/partials/user-settings.html](public/partials/user-settings.html), [public/partials/finetune-export.html](public/partials/finetune-export.html)). Kein eigenes `.xxx-form` / `.xxx-row` / `.xxx-check` mehr. Verstößt gegen die Style-Konsistenz-Regel oben.

---

## Progress-Bar

**Markup:**
```html
<div class="progress-bar-wrap">
  <div class="progress-bar" :style="{ '--progress': xProgress + '%' }"></div>
</div>
```

**Regel (CLAUDE.md):** Breite kommt aus CSS-Custom-Prop `--progress`. Niemals `:style="'width:' + … + '%'"`.

---

## Sequenz-Band (`.stil-rhythm-band`)

**Use:** eine lange Zahlenfolge in ihrer **Reihenfolge** zeigen, wo ein Aggregat sie plattdrückt. Eingesetzt für den Satzrhythmus pro Kapitel in der Stil-Karte: derselbe Mittelwert entsteht aus lauter gleich langen Sätzen wie aus dem Wechsel kurz/lang, und genau dieser Unterschied ist die Aussage. **Nicht** für Zeitreihen mit Achsenbezug (→ Chart.js) und nicht für Anteile (→ Proportions-Balken).

**Markup:**
```html
<div class="stil-rhythm-row">
  <div class="stil-rhythm-label">…Name + Kennzahlen…</div>
  <svg class="stil-rhythm-band" :viewBox="…" preserveAspectRatio="none" role="img" :aria-label="…">
    <polygon class="stil-rhythm-area" :points="r.points"></polygon>
  </svg>
  <div class="stil-rhythm-stats">…</div>
</div>
```

CSS: [public/css/analysis/heatmap.css](public/css/analysis/heatmap.css). Regeln:

- **Ein Knoten pro Zeile, nicht einer pro Wert.** Der Verlauf ist ein einzelnes `<polygon>` mit vorberechnetem `points`-String; bei 40 Kapiteln × 120 Spalten wären Einzel-Rects 4800 DOM-Knoten pro Render.
- **Fläche, keine Linie.** `preserveAspectRatio="none"` streckt das SVG auf die Spaltenbreite — eine Strichstärke würde mitverzerrt, eine Fläche nicht.
- **Downsampling per Bucket-Mittel**, nicht per Sampling: ein herausgegriffener Einzelwert würfelt das Band bei jedem Zuwachs neu.
- **Skala buchweit, nicht pro Zeile** (sonst sind die Zeilen nicht vergleichbar) und über ein **Perzentil**, nicht das Maximum — ein einzelner Ausreisser drückt sonst alles an den Boden. Gekappte Werte sind als Vollausschlag lesbar.
- Farbe aus `var(--card-accent)`, Hintergrund als getönte Fläche derselben Farbe.

---

## Rangliste mit Balken (`.stil-opener-list`)

**Use:** Top-N einer Häufigkeitsverteilung als kompakte Liste mit Balken, Zahl und Anteil — wenn eine `sortableTable` zu schwer wäre (feste Sortierung, keine Interaktion). Eingesetzt für die Satzanfänge in der Stil-Karte.

**Markup:**
```html
<li class="stil-opener-row">
  <span class="stil-opener-word" x-text="o.word"></span>
  <span class="stil-opener-bar"><span class="stil-opener-fill" :style="{ '--opener-bar': (o.bar * 100) + '%' }"></span></span>
  <span class="stil-opener-count"></span><span class="stil-opener-share"></span>
</li>
```

Breite über die Custom-Property `--opener-bar` (wie `.progress-bar` über `--progress`), **nie** über `:style="'width:'+…"`. Balkenlänge relativ zum **häufigsten** Eintrag, nicht zum Gesamtanteil — sonst sind alle Balken kurz.

---

## Wortwolke (`.wortschatz-cloud`)

**Use:** eine gewichtete Wortliste als Fläche statt als Tabelle. Eingesetzt im vierten Reiter der Wortschatz-Karte. Ergänzt die Ranglisten, ersetzt sie nicht — die Wolke beantwortet „wie sieht mein Wortschatz aus", die Tabelle „welches Wort steht auf Platz 7".

**Markup:** ein `<svg>` mit fester `viewBox` (Layout-Fläche) und `<text>`-Knoten aus dem d3-cloud-Ergebnis; Transform und Schriftgrösse kommen aus dem Layout, die Farbe aus einer Custom-Property.

```html
<svg class="wortschatz-cloud" :viewBox="wsCloudViewBox()" role="img" :aria-label="…">
  <template x-for="w in wsCloudLayout" :key="w.text">
    <text class="wortschatz-cloud-word" :style="wsCloudVars(w)" :transform="wsCloudTransform(w)"
          :font-size="w.size" text-anchor="middle" @click="…" x-text="w.text"></text>
  </template>
</svg>
```

CSS: [public/css/analysis/wortschatz.css](public/css/analysis/wortschatz.css). Regeln:

- **Feste Zeichenfläche, per `viewBox` skaliert** (`aspect-ratio`). Ein Neulauf des Layouts bei jedem Resize würde die Wolke jedes Mal neu anordnen.
- **Farbe über `color-mix` mit `var(--card-accent)` und einer Gewichts-Property** — die Wolke muss in Light und Dark tragen, feste Hex-Werte scheiden aus.
- **Deterministisch** (fixer `random()`, indexbasierte Rotation): dieselbe Analyse muss dasselbe Bild ergeben, sonst sind zwei Läufe nicht vergleichbar.
- Schmal (≤ 640 px) scrollt der Kasten horizontal, statt die Wörter auf Unlesbarkeit zu schrumpfen.
- Die Lib lädt lazy (`loadWordCloud()` in [lazy-libs.js](public/js/lazy-libs.js)) und **nur**, wenn der Reiter offen ist — der Layout-Lauf misst jedes Wort einzeln auf einem Canvas.

---

## Proportions-Balken (zweigeteilt, `.mystats-effort-bar`)

**Use:** Anteil zweier Grössen als gefüllter Balken + Legende (z.B. Schreiben vs. Überarbeiten in „Meine Statistik"). Für **count-getriebene N-Segment**-Verteilungen (mehr als zwei, flex-grow nach Anzahl) stattdessen `.plot-dist-bar`/`.plot-dist-seg` (siehe Plot-Sektion).

**Markup:**
```html
<div class="mystats-effort-bar" role="img" :aria-label="…">
  <div class="mystats-effort-seg mystats-effort-seg--write" :style="{ width: pctA + '%' }"></div>
  <div class="mystats-effort-seg mystats-effort-seg--edit"  :style="{ width: pctB + '%' }"></div>
</div>
<div class="mystats-effort-legend">
  <span class="mystats-effort-key"><span class="mystats-effort-dot mystats-effort-dot--write"></span>…</span>
  <span class="mystats-effort-key"><span class="mystats-effort-dot mystats-effort-dot--edit"></span>…</span>
</div>
```

CSS: [public/css/components/my-stats.css](public/css/components/my-stats.css). Segment 1 = `var(--color-accent)`, Segment 2 = `color-mix(accent 35% bg)`; Prozente sind die einzige Datenquelle (Frontend clamped auf Summe 100).

---

## Entity-List (Listendarstellung)

**Use:** Tabellarische Listen mit Klick → Detail (Figuren, Orte, Szenen, Findings, …).

**Klassen:**
- `.entity-list` — Container
- `.entity-list--accented` — mit linkem Akzentstreifen
- `.entity-row` / `.entity-row--selected` / `.entity-row--stale` — Zeile
- `.entity-row-title` / `.entity-row-meta`; Titel mit Unterzeile → beide in `.entity-row-main`
- `.entity-row-action` — Aktion in der Zeile (Löschen, «zusammenführen mit…»); bleibt auf gedämpften Zeilen voll sichtbar
- `.entity-row--stale` / `.entity-row--resolved` — gedämpft (nicht mehr im Text / erledigt): nur der Inhalt, nie die Aktionen
- `.entity-meta-row` / `.entity-meta-label` / `.entity-meta-value` — Detail-Box

- `.entity-group-head` — Zwischenkopf (Verweis + `.count-badge`), wenn die Liste nach einem Merkmal geordnet ist. Die Zeilen nennen das Merkmal dann nicht mehr. Markup nur über das Partial, siehe „Nach Kapitel gruppieren“
- `.entity-detail-actions` — Knopfreihe am Ende des Details
- `.tag--curated` — von Hand angelegt oder geändert (Figur, Schauplatz, Buchfakt)
- `.severity-tag--alt` — Wertung älter als der Text: Kontur statt Fläche, Wortlaut im Detail

**Nichts wiederholen, was für den ganzen Block gilt.** Gleiches Kapitel → Zwischenkopf; gleiches Subjekt (Buchfakten) → nur die erste Zeile nennt es, die Folgezeilen zeigen es bei Hover und Auswahl. Nebensächliches (Land, Stimmung) steht als `.entity-row-meta`, nicht als Plakette.

**Nach Kapitel gruppieren.** Eine Regel für Figuren, Szenen, Schauplätze, Kontinuität, Musik und Buchfakten: [chapter-groups.js](public/js/chapter-groups.js) ordnet (`chapterRef` + `groupByChapter`), [chapter-group-head.html](public/partials/chapter-group-head.html) ist der Kopf, `groupByChapterItem` der Schalter im Ansichts-Menü (pro Buch gemerkt; Grundansicht: Szenen gruppiert, die übrigen nicht). Buchfakten behalten ihre klappbaren Gruppen und wechseln zwischen Kategorie und Kapitel. Jeder Eintrag steht genau einmal: unter seinem Kapitel, unter «Mehrere Kapitel» oder «Ohne Kapitel». Eine Karte mit `kapitel`-Liste je Eintrag (Figuren, Schauplätze, Musik) spreadet dafür `chapterGroupViewMethods` ([cards/chapter-group-view.js](public/js/cards/chapter-group-view.js)). Schauplätze rücken gruppiert nur unter Elternorten derselben Gruppe ein. **Nicht** für Ereignisse (Ordnung ist die Zeit) und nicht für `sortableTable`: der Spaltenkopf sortiert über die Gruppen hinweg. Gegated: [chapter-groups-single-place.test.mjs](tests/unit/chapter-groups-single-place.test.mjs).

**Stelle eines Eintrags.** Wo ein Eintrag der Komplettanalyse im Buch steht, sagt jede Zeile gleich: der **erste Abschnitt** in Leseordnung, dahinter `+N` für weitere. Das Kapitel steht nur ersatzweise da, wenn kein Abschnitt bekannt ist; gruppiert nennt es der Zwischenkopf. Alle Stellen stehen im Detail; Ereignisse haben keines und zeigen alle in der Zeile (`all: true`). Regel: [passage-links.js](public/js/passage-links.js)#`entryPlaces`, Markup nur über [entry-places.html](public/partials/entry-places.html):
```html
<span class="entity-refs entity-refs--collapse-mobile"
      x-data="entryPlaces(() => ({ pages: o.vorkommen, chapters: o.kapitel, name: o.name, grouped: kapitelGruppiert() }))">
  <!-- @include entry-places -->
</span>
```
Nicht für Tabellen mit eigenen Spalten «Kapitel» und «Abschnitt» und nicht für die Kontinuität (dort ist die Stelle der Beleg des Befunds). Gegated: [entry-places-single-place.test.mjs](tests/unit/entry-places-single-place.test.mjs).

CSS: [public/css/entities/entity-list.css](public/css/entities/entity-list.css). Wiederverwendbar für jede neue Listen-Karte; nicht selbst neu bauen.

**Hover:** Tönung `--color-hover` + voller Akzentstreifen, nur mit Zeiger (`@media (hover: hover)`); die gewählte Zeile sieht gleich aus. Der Zeitstrahl der Ereignisse-Karte ist keine `.entity-row` (Zeitachse mit Markern statt Tabelle), zeigt Hover und Auswahl aber in derselben Optik: [analysis/zeitleiste.css](public/css/analysis/zeitleiste.css), `.global-zeitstrahl-body--card .gz-content::before`.

**Zusammenführen an stale-Zeilen:** Figuren, Schauplätze und Szenen tragen in der Zeile den Knopf «zusammenführen mit…» (`openMergePick($event, kind, entry)`), der ein `.picker-popover` mit den aktiven Einträgen derselben Gattung öffnet. Methods [book/entity-merge-picker.js](public/js/book/entity-merge-picker.js), Markup [partials/entity-merge-picker.html](public/partials/entity-merge-picker.html) (einmal je Karte, ausserhalb der Zeilen-Schleife), Merge-Kern [book/entity-merge.js](public/js/book/entity-merge.js) — denselben ruft die Danger-Zone der Bucheinstellungen.

**Umbruch:** Der Titel (bzw. `.entity-row-main`) behält mindestens 10rem; was daneben nicht passt (stale-Badge, Zusammenführen, Löschen …), bricht in eine zweite Zeile um. Ein direktes Kind `.history-chevron` sitzt absolut oben rechts und wandert nie mit. **Mobil (≤600px)** steht der Titel allein auf Zeile 1, alles andere darunter. Darum Titel und Chevron immer als **direkte** Kinder der Zeile setzen, nie in eigene Wrapper.

**Verteilung als Filter-Umschalter** (Szenen-Karte, [szenen-uebersicht.html](public/partials/szenen-uebersicht.html)): Eine Zählübersicht über der Liste (pro Kapitel / Figur / Seite) ist kein reiner Schmuck, sondern der schnellste Weg in den Filter. Jeder Eintrag ist ein `<button>` mit `:aria-pressed` + `.is-active`; ein Klick setzt den passenden Filter der Filterleiste, ein zweiter hebt ihn auf. Der Filterstand selbst lebt nur in der Filterleiste (Combobox zeigt ihn an) — die Übersicht liest ihn, hält ihn nicht doppelt. Kapitel als Zeile *Name | gestapelter Balken | Anzahl*: Balkenlänge = Anteil am grössten Kapitel (`--bar-share`), Segmente nach Anzahl (`--seg-grow`, wie `.plot-dist-bar`). Gezählt wird nur, was im Text steht (keine stale-Einträge). Plaketten-Reihen zeigen 24 Einträge (Figuren: häufigste zuerst), der Rest kommt über «Weitere anzeigen»; unter einem Kapitelfilter stehen nur dessen Abschnitte. CSS: [entities/szenen.css](public/css/entities/szenen.css).

---

## Zeilen-Zustände (geöffnet, markiert, gedämpft)

Drei Zustände, je **eine** Optik — egal ob Katalogzeile, Recherche-Fundstück, Quellen-Tabelle oder Ideen-Liste:

| Zustand | Bedeutung | Optik |
|---|---|---|
| geöffnet | die Zeile, deren Detail/Formular gerade offen ist | `background: var(--color-hover)`; in akzentuierten Listen bzw. Tabellen zusätzlich die 3-px-Kante in `--card-accent` |
| markiert | per Kontrollkästchen für eine Sammelaktion gewählt ([Auswahl-Leiste](#auswahl-leiste-selection-bar)) | `background: var(--color-hover-strong)` |
| gedämpft | veraltet, archiviert, erledigt | Inhalt auf `opacity: var(--opacity-disabled)`; Aktionen der Zeile bleiben voll sichtbar |

Kein Umriss, kein Ring und keine eigene Opacity-Stufe für einen dieser Zustände.

## Listenzeile: Titel und Inhalt

**Use:** Jede Listenzeile, deren Titel Unterzeile oder Beschreibung trägt. Welche Trennung zwischen Titel und Inhalt gilt, hängt nur daran, ob der Inhalt immer sichtbar ist:

| Fall | Trennung | Beispiele |
|---|---|---|
| Titel + Inhalt **immer sichtbar** | **Abstand**, keine Linie; die einzige Linie trennt Einträge voneinander | Referenz-Slot (alle Reiter), Recherche-Liste |
| Zeile **klappt ein Detail auf** | Linie + abgesetzter Hintergrund am Detail | Entity-List (`.entity-detail`) |

**Regeln:**
- Zeilentitel in **fetter Sans** (`--fw-semibold`/`--fw-bold`), nie in der Serife — die Serife gehört den Überschriften auf Karten-Ebene (`.card-title`, Abschnittskopf, Werkstatt-Detailname). Ein Listentitel in Serife sähe aus wie eine Kartenüberschrift.
- Keine Linie zwischen Titel und eigenem Inhalt: Titel und Text gehören zusammen; eine zweite Linie pro Eintrag streift die Liste.
- Rhythmus aus Tokens: Zeile `--space-md` oben/unten, Titelzeile → Inhalt `--space-6` + `--space-xs`, zwischen Unterzeilen `--space-xs`.

CSS: [editor/reference-slot.css](public/css/editor/reference-slot.css) (`.reference-row*`).

---

## Gekappter Lesetext

**Use:** langer Lesetext, der gekürzt steht und per «Ganzen Text anzeigen» aufklappt: Recherche-Fundstück (10 Zeilen), Vorschlag im Recherche-Chat (4), Beitrag in den zwei Owner-Kommentarleisten (6), Passage in den Doppelungen der Buchlandkarte (5), Passage in der Ablage (4; dort auch, wenn der Server den Anriss gekürzt hat). **Nie nach Zeichenzahl schätzen:** der Umschalter erscheint nur, wenn mindestens drei Zeilen verdeckt wären, gemessen an der echten Höhe ([utils/text-clamp.js](public/js/utils/text-clamp.js), Optik [components/text-clamp.css](public/css/components/text-clamp.css)).

```html
<div x-data="{ long: false }">
  <div class="mein-text" :class="{ 'text-clamp': long && !offen }"><div x-text="…" x-resize="long = $clampNeeded($height, long)"></div></div>
  <button type="button" class="text-link" x-show="long" :aria-expanded="offen" @click="…">…</button>
</div>
```

`--clamp-lines` steht an der Feldklasse. Gemessen wird das **innere** Element, gekappt das äussere: sonst ändert die Kappung die gemessene Höhe und der Observer löst sich selbst aus. Der `x-data`-Block umfasst nur Text und Knopf, weil `$root` darin auf ihn zeigt. Gegated: [text-clamp.test.mjs](tests/unit/text-clamp.test.mjs), [recherche-row-click.spec.js](tests/e2e-app/recherche-row-click.spec.js), [recherche-chat.spec.js](tests/e2e-app/recherche-chat.spec.js), [comment-rails-owner.spec.js](tests/e2e-app/comment-rails-owner.spec.js).

## Listen-Anriss + aufgeklappte Zeile

**Use:** Einträge einer Übersichtsliste, die aufgeklappt mehr zeigen (Recherche-Fundstück mit Freitext beliebiger Länge, Figur, Schauplatz, Welt-Fakt). Zugeklappt zeigt die Zeile einen Anriss; aufgeklappt stehen Volltext, grosses Bild, Anhänge und das Bearbeiten in der Zeile selbst, **kein** Dialog. Offen ist höchstens eine Zeile. Der Titel öffnet die Zeile direkt im Bearbeiten ([Werkstatt-Bedienvertrag](#werkstatt-bedienvertrag); Ausnahme Recherche: er klappt zum Lesen auf); zum Lesen klappt der Aufklapp-Knopf `.row-expand` bzw. der übrige Zeilenkörper auf.

**Markup** (Liste, [recherche-item.html](public/partials/recherche-item.html)):
```html
<div class="research-item-head research-item-body--clickable" @click="onItemBodyClick(item, $event)">
  <button type="button" class="research-item-title text-link"
          @click="toggleDetail(item)" :aria-expanded="detailItemId === item.id" x-text="item.title || kindLabel(item.kind)"></button>
  …
  <span class="row-end">
    <span class="research-item-actions hover-reveal"><!-- ⋯ --></span>
    <button type="button" class="row-expand" @click="toggleDetail(item)" :aria-expanded="detailItemId === item.id" :aria-label="…">
      <span class="history-chevron" :class="{ open: detailItemId === item.id }" aria-hidden="true"></span>
    </button>
  </span>
</div>
<template x-if="detailItemId !== item.id"><div class="research-item-preview …">…Anriss + Fusszeile…</div></template>
<template x-if="detailItemId === item.id"><!-- @include recherche-item-detail --></template>
```

**Klassen** [entities/recherche/board.css](public/css/entities/recherche/board.css) + [entities/recherche/detail.css](public/css/entities/recherche/detail.css):
- `.research-item-text` — der Anriss: `--font-size-base`, fester `-webkit-line-clamp` (2) + `overflow: hidden`; Inhalt über `itemBodyHtml` (Markdown escaped, Zitat wörtlich) — dieselbe Quelle wie die Status-Board-Karte und die aufgeklappte Zeile
- `.research-item-foot` — Fusszeile der zugeklappten Zeile ([recherche-item-foot.html](public/partials/recherche-item-foot.html)): ein Link als Domain, mehrere als Anzahl, Verknüpfungen, höchstens vier Schlagwörter; die Link-Liste mit ihren Aktionen und die Quellenangabe stehen nur aufgeklappt
- `.research-item-body--clickable` — Kopf und Anriss klappen per Maus auf/zu, sind aber **kein** `.internal-link`: sie tragen Knöpfe und Links, die unter `role=button` für Screenreader verschwänden. Tastaturweg ist der Aufklapp-Knopf
- `.row-expand` — der Aufklapp-Knopf (leerer `.history-chevron`-Span, `aria-expanded`), steht im [Zeilen-Ende](#zeilen-ende-row-end) `.row-end`
- `.research-item-thumb` / `.research-item-image` — Vorschaubild, klein (`max-height: 6rem`), klappt auf
- `.research-item--open` — die offene Zeile als EIN Block: eigene Fläche, Rahmen ringsum, volle Akzentkante (zugeklappte Zeilen tragen sie zurückgenommen), Abstand zu den Nachbarn; der Kopf ist darin der Titelbalken, keine Trennlinie zwischen Kopf und Detail
- `.research-detail` — der aufgeklappte Teil ([recherche-item-detail.html](public/partials/recherche-item-detail.html)); `__links` oben: «Bearbeiten» (`__edit`), «Verknüpfen»/KI-Vorschlag (`__link-actions`), bestehende Verknüpfungen, Tags und Vorschläge — oben statt am Textende, damit sie bei langem Fund ohne Scrollen sichtbar sind
- `.research-detail__text` — Lesesatz: `--font-size-reading`, `--lh-relaxed`, Zeilenlänge begrenzt (rund 75 Zeichen)
- `.research-detail__bar` — Speichern/Abbrechen unter dem Formular, Aktionszeile wie im Anlegen- und Quellen-Formular

**Regeln:**
- **Der Cap ist eine feste CSS-Zahl, kein gemessener Toggle.** „Mehr anzeigen" ist das Aufklappen der Zeile; die Zeilen-Messung (`scrollHeight > clientHeight`, rAF, `resize`-Listener) entfällt komplett.
- **Volltext braucht Lesetypografie, nicht bloss mehr Platz:** Lesegrösse (`--font-size-reading`), ruhige Zeilenhöhe (`--lh-relaxed`), begrenzte Zeilenlänge.
- **Der tastaturerreichbare Weg zum Aufklappen ist ein `<button>`** (`.row-expand`), der zum Bearbeiten der Titel (Recherche: der Knopf in der offenen Zeile). Der Klick auf Kopf oder Anriss ist nur Maus-Komfort und prüft ausschliesslich [row-click.js](public/js/row-click.js)#`isRowBodyClick` (nimmt interaktive Kinder und aktive Textselektion aus); der `@click.outside`-Commit eines Zeilen-Formulars ignoriert Klicks in schwebende Ebenen über `isFloatingLayerClick` (LanguageTool-Popover, Picker, Menü, Dialog). Der aufgeklappte Teil selbst klappt per Klick **nicht** zu — dort wird gelesen und markiert.
- **Lesen und Bearbeiten teilen die aufgeklappte Zeile, verdrängen sich aber nicht gegenseitig:** ein Modus-Flag (`detailEditing`) tauscht nur die Textfelder. Verknüpfungen, Tags und Anhänge bleiben in beiden Modi bedienbar — zwei exklusive `x-if`-Zweige (Anzeigen ODER Formular) nehmen dem User genau die Funktionen weg, die er beim Redigieren braucht.
- **Bearbeiten ist Inline-Edit** (public/CLAUDE.md «Edit-Formulare»): `$editKeys` mit Speichern + Verwerfen am Formular, `@click.outside="$editOutside($event, () => commitEdit())"` committet, und der Wechsel auf eine andere Zeile speichert das offene Formular zuerst (`openDetail`) — nie still verwerfen. Eine Zeile im Bearbeiten-Modus klappt per Kopf-Klick nicht zu.
- **Eine Ansicht ohne Zeilen (Status-Board) klappt in der Liste auf:** `openDetail` schaltet `viewMode` auf die Liste, wie ein Sprung in die Orte-Karte.
- **Anlegen ist ein Inline-Formular über der Liste** (`.recherche-create`, Rahmen wie das Quellen-Formular, zwischen Toolbar und Liste, sichtbar über `creating`). Die Felder kommen aus EINEM Fragment (`recherche-form-fields.html`) mit EINEM Draft (`draft`); `startCreate` und `openDetail` schliessen sich gegenseitig, und gefüllt wird der Draft **nur** von den Öffnern (`startCreate`/`startEdit`).
- Kein `<details>`/`<summary>`: das Aufklappen ist Single-Select über `detailItemId` (wie `selectedOrtId`), keine eigenständige klappbare Section.

**Beispiele:** Katalog-Zeilen [figuren.html](public/partials/figuren.html), [orte-list.html](public/partials/orte-list.html), [world-facts.html](public/partials/world-facts.html); [recherche-item.html](public/partials/recherche-item.html) + [recherche-item-detail.html](public/partials/recherche-item-detail.html) + [recherche-create.html](public/partials/recherche-create.html) (geteilte Felder: [recherche-form-fields.html](public/partials/recherche-form-fields.html)), E2E: [tests/e2e-app/recherche-overview.spec.js](tests/e2e-app/recherche-overview.spec.js).


---

## Zeilen-Ende (`.row-end`)

**Use:** jede aufklappbare Listenzeile mit Chevron am rechten Rand — Figuren, Schauplätze, Szenen, Welt-Fakten, Recherche (mit ⋯-Menü und Aufklapp-Knopf), Songs, Kontinuitäts-Befunde, Namens-Varianten (Zeile selbst ist der Klapp-Knopf, Chevron nur als Marker). Ziel: ⋯ und › sehen in jeder Karte gleich aus, sind gleich gross und liegen auf derselben Mittellinie wie Titel, Tags und Badges der Zeile.

**Markup:**
```html
<div class="entity-row hover-reveal-host" …>   <!-- Kopf: align-items: center -->
  …Titel, Tags, Badges…
  <span class="row-end">
    <button type="button" class="icon-btn icon-btn--ghost hover-reveal" aria-haspopup="menu" …>
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#more-horizontal"/></svg>
    </button>
    <button type="button" class="row-expand" :aria-expanded="…" @click="…ToggleOpen(x)" :aria-label="$app.t('common.details')">
      <span class="history-chevron" :class="{ open: … }" aria-hidden="true"></span>
    </button>
  </span>
</div>

<!-- Zeile ist selbst der Klapp-Knopf (role="button"): Chevron als Marker -->
<span class="row-end"><span class="row-expand row-expand--marker" aria-hidden="true"><span class="history-chevron" :class="{ open: … }"></span></span></span>
```

**CSS:** ausschliesslich [components/row-expand.css](public/css/components/row-expand.css).

**Regeln:**
- **⋯ und › nur im `.row-end`**, Reihenfolge fest: ⋯ zuerst, `.row-expand` als letztes Kind. Kein Chevron als nacktes Kind einer Zeile, keine karteneigene Positionierung (`position: absolute`, `top`-Korrekturen) — die Gruppe sitzt im Fluss mit `margin-left: auto`.
- **Gleiche Kachel:** ⋯ ist immer `.icon-btn--ghost` (28×28, 16px-Icon, Ruhe-Füllung), `.row-expand` dieselben 28×28 mit 16px-Chevron in Textfarbe, ohne Ruhe-Füllung (Klapp-Marker, keine Aktion); Hover bei beiden Füllung + Rahmen.
- **Vertikal mittig:** der Zeilenkopf, der das `.row-end` trägt, richtet mit `align-items: center` aus — nie `baseline` (ein Icon-Knopf ohne Text hat keine Grundlinie und rutscht dann nach oben).
- **Kein Stift neben ⋯**, wo der Titel schon das Bearbeiten öffnet ([Werkstatt-Bedienvertrag](#werkstatt-bedienvertrag)); «Bearbeiten» steht als erster Menü-Eintrag.

Gegatet durch [tests/unit/row-end-single-place.test.mjs](tests/unit/row-end-single-place.test.mjs).
---

## Status-Board (Kanban einer Listen-Karte)

**Use:** Eine Listen-Karte bekommt eine **zweite Ansicht** auf denselben Bestand, wenn neben der Frage „was habe ich?" eine zweite, gleich wichtige Frage steht: „wo steht jedes Stück?" (Recherche-Board: Einarbeitungs-Stufen offen → in Arbeit → eingearbeitet, dazu verworfen). Spalten sind die Stufen, Karten die Einträge.

**Markup** (Umschalter in [recherche.html](public/partials/recherche.html), Board in [recherche-status-board.html](public/partials/recherche-status-board.html)):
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

**Klassen** [entities/recherche/status-board.css](public/css/entities/recherche/status-board.css): `.research-status-board` (Flex-Spalten, horizontal scrollend, `.is-refreshing` wie die Liste) · `.research-status-column--<stufe>` (setzt `--status-accent` aus den semantischen Tokens) · `.research-status-column-head` (sticky, Titel + Zähler) · `.research-status-cell` (SortableJS-Container, wächst über die Karten hinaus) · `.research-status-card` + `.research-status-grip` (Griff-Optik: [Drag-Griff](#drag-griff-sortierbare-kartezeile)) · `.research-status-badge` (die Stufe in Liste + Detailansicht).

**Regeln:**
- **Umschalter, nicht zweite Karte.** Der Toggle ist die `.tabs.entity-view-toggle`-Reihe über der Toolbar (Muster der Orte-Karte); die Wahl liegt global im `localStorage`, nicht pro Buch — es ist eine Arbeitsweise, keine Eigenschaft des Buchs.
- **Ein Bestand, eine Filterleiste.** Beide Ansichten rendern dieselbe geladene Liste; der Umschalter steht **über** der Filterleiste, damit sichtbar ist, dass die Filter für beide gelten. Sortiert wird getrennt: die Liste über ihre Combobox (im Board ausgeblendet), das Board je Spalte ([Spalten-Sortierung](#spalten-sortierung-board-col-sort)). Ein eigener Request pro Ansicht zeigt bei aktivem Filter zwei verschiedene Bestände.
- **Eine abgelegte Karte bleibt, wo sie liegt.** Die Entität trägt eine `sort_order`, ein Drop schreibt Stufe und Platz in einem Request. Wo eine Position nicht gespeichert werden kann (sortierte Spalte, Grenze der Angehefteten), nimmt die Spalte den Zug gar nicht erst an (Sortable `sort`, `onMove`), statt die Karte zurückspringen zu lassen.
- **`x-if` ums Board, `x-show` darin.** Die Spalten laufen je einmal über den ganzen Bestand; das soll in der Listenansicht nicht mitlaufen (`x-if` am Umschalter-Zustand). Innen bleibt `x-show`, sonst verschwinden beim Leeren der Liste die Drag-Container und die gebundenen Sortable-Instanzen zeigen ins Leere. Neu binden am `viewMode`-Watcher, nicht bei jeder Datenänderung.
- **Zwei Ansichten, zwei Attribute.** Beide stehen im Markup — ein gemeinsames `data-…-id` träfe beim Deep-Link/Scroll die versteckte Ansicht (und ein Scroll dorthin ist ein No-op). Die Liste behält ihr Attribut, das Board bekommt ein eigenes.
- **Der Status braucht einen tastaturerreichbaren Weg.** Drag ist Maus-Komfort; gesetzt wird die Stufe zusätzlich im vorhandenen Aktionsmenü (`.context-menu-header--inline` + `role="menuitemradio"`, aktiv = `.context-menu-item--on`). Ein Schreibpfad, alle Oberflächen — kein zweites Widget daneben.
- **Die Stufe erscheint auch in der Liste** (`.research-status-badge`), sonst sehen dieselben Daten je Ansicht anders aus. Auf der Board-Karte wäre sie eine Doppelung der Spalte und steht dort nicht.

**Beispiel:** [recherche-status-board.html](public/partials/recherche-status-board.html) + [recherche/status.js](public/js/book/recherche/status.js), Unit: [tests/unit/research-status.test.mjs](tests/unit/research-status.test.mjs).

---

## Detail-Gruppen + Steckbrief-Raster (Figuren-Detail)

**Use:** Reich annotierte Entity-Details (viele heterogene Felder) in benannte Gruppen bündeln und kurze Fakten als ausgerichtetes Label/Wert-Raster zeigen, statt einer langen flachen Spalte gleichrangiger Sektionstitel.

**Markup:**
```html
<section class="figur-group" x-show="…">
  <h4 class="figur-group-title" x-text="t('…group…')"></h4>
  <dl class="figur-steckbrief-grid">
    <template x-if="f.rolle">
      <div class="figur-fact"><dt x-text="t('…rolle')"></dt><dd x-text="f.rolle"></dd></div>
    </template>
    <!-- weitere kurze Fakten … -->
  </dl>
  <!-- längere Prosa-Felder als volle Breite: .figur-detail-row mit inline-Label -->
  <!-- Untersektionen (Listen/Tags/Zeitstrahl) mit .card-section-title -->
</section>
```

**Klassen** [public/css/entities/figuren.css](public/css/entities/figuren.css):
- `.figur-group` — Gruppe mit Top-Trenner; `:first-of-type` ohne Trenner.
- `.figur-group-title` — fetter Uppercase-Gruppentitel mit `--card-accent`-Tick (Hierarchie-Ebene über `.card-section-title`).
- `.figur-steckbrief-grid` — `grid` mit `max-content 1fr`, ab 720px `max-content 1fr max-content 1fr` (zwei Label/Wert-Paare pro Zeile → nutzt Kartenbreite).
- `.figur-fact` — `display: contents`, damit `dt`/`dd` direkt im Grid fluchten (nötig als `x-if`-Wurzelelement).

**Regeln:**
- Nur **kurze** Werte ins Raster (Rolle, Beruf, Badges, Adresse). Prosa-Felder (Beschreibungen, Motivation) als volle Breite per `.figur-detail-row` mit inline-Label — sonst zerbricht der lange Text in halbe Zellen.
- Sub-Sektionstitel innerhalb einer Gruppe sind `.card-section-title` (in `.figur-detail` mit zartem Tick auf der Schiene); nur die **erste** unter dem Gruppentitel verliert ihren oberen Abstand. Labels im Fliesstext tragen `--inline` und keinen Tick.
- Drei Gruppen für Figuren: Steckbrief (Fakten) · Charakter (Innenleben/Entwicklung) · Im Buch (Auftritte/Beziehungen/Zeitstrahl).

**Beispiele:** [public/partials/figuren.html](public/partials/figuren.html)

---

## Aufklappbare Tabellenzeile (Drilldown im `sortableTable`)

**Use:** Tabellenzeile, die ihre Belege/Detailzeilen unter sich aufklappt (Job-Statistik → Läufe, Alterstabelle → Fundstellen). **Ein** offener Block pro Tabelle, gehalten als `xxxOpenId === row.id` in der Karte — kein `Alpine.data('collapsible')` (das ist für eigenständige Sektionen; siehe CLAUDE.md „Klappbare Section via `collapsible`" → „Nicht für Listen-/Tree-Row-Chevrons").

**Markup-Pflicht:** ein `<tbody>` **pro Zeile** aus dem `x-for`, direkt unter `<table>` nach `</thead>`. Mehrere `tbody` sind gültiges HTML, ein `tbody` im `tbody` nicht — der Parser hebt es sonst heraus und die Tabelle zerfällt. Zwei `<tr>` aus einem `x-for` gehen nur so, weil `<template x-for>` genau ein Wurzelelement erlaubt.

```html
<table x-data="sortableTable({ rows: () => xxxRows(), … })">
  <thead>…</thead>
  <template x-for="row in sorted" :key="row.id">
    <tbody>
      <tr :class="{ 'xxx-row--open': openId === row.id }"
          :role="row.belege.length ? 'button' : null"
          :tabindex="row.belege.length ? 0 : null"
          :aria-expanded="row.belege.length ? (openId === row.id) : null"
          @click="row.belege.length && toggle(row)"
          @keydown.enter.prevent="row.belege.length && toggle(row)"
          @keydown.space.prevent="row.belege.length && toggle(row)">
        <td><span class="history-chevron" :class="{ open: openId === row.id }" aria-hidden="true">›</span> …</td>
      </tr>
      <tr x-show="openId === row.id"><td :colspan="N">…Detail…</td></tr>
    </tbody>
  </template>
</table>
```

**Regeln:**
- `role="button"` / `tabindex` / `aria-expanded` nur setzen, wenn es wirklich etwas aufzuklappen gibt — eine Zeile ohne Details, die sich als Button ausgibt, ist ein Tastatur-Stop ins Nichts.
- Ein Link **innerhalb** der Zeile (Sprung zur Figur/Seite) braucht `@click.stop`, sonst klappt derselbe Klick auch die Zeile um.
- `colspan` von Hand mit der Spaltenzahl des `<thead>` gleichhalten.

**Beispiele:** [public/partials/my-stats-jobs.html](public/partials/my-stats-jobs.html) (Job-Läufe), [public/partials/figuren-alter.html](public/partials/figuren-alter.html) (Alters-Belege)

---

## Auswahl-Chip-Reihe (Mehrfachauswahl vor einer Vergleichsansicht)

**Use:** Der Leser stellt sich selbst zusammen, was verglichen wird — mehrere Entitäten gleichzeitig, mit hartem Deckel (Lebenslauf-Reiter der Figuren-Karte: welche Figuren als Spalten der Phasen-Matrix stehen). **Nicht** für Einfachauswahl oder Filtern — dort bleibt die `combobox` zuständig; ein Chip pro Option wäre eine ausgeklappte Liste, die nie zugeht.

**Warum ein Chip und keine Multi-Combobox:** die Auswahl bleibt sichtbar, während man die Vergleichsansicht darunter liest. Eine geschlossene Combobox verbirgt genau die Angabe, die man beim Deuten der Tabelle braucht.

```html
<!-- Wrapper traegt den Aussenabstand des Auswahl-Schritts, nicht der bedingte Hinweis -->
<div class="xxx-pick">
  <p class="xxx-hint" x-show="ausgeschlossen() > 0" x-text="…"></p>
  <div class="chip-row xxx-chips" role="group" :aria-label="$app.t('…pickLabel')">
    <template x-for="k in kandidaten()" :key="k.id">
      <button type="button" class="filter-chip"
              :aria-pressed="istGewaehlt(k.id)"
              :disabled="!istGewaehlt(k.id) && istVoll()"
              @click="toggle(k.id)">…</button>
    </template>
  </div>
</div>
```

**Regeln:**
- **`<button>` + `:aria-pressed`**, kein `div` mit `.internal-link` — es ist ein Umschalter, kein Sprung.
- **Am Deckel wird gesperrt, nicht ignoriert** (`:disabled` auf den nicht gewählten Chips): ein Klick, der wortlos nichts tut, liest sich als Defekt. Die Zählung („3 von max. 6") steht daneben in der `.filter-count`.
- **Der Deckel kommt aus einer Konstante im Modul**, nicht als Zahl ins Template — zwei Zahlen laufen auseinander.
- **Optik aus `.filter-chip`** ([Chips](#chips-chip-filter-chip)): eckig, Aktiv-Zustand über `aria-pressed`, `:disabled` gedimmt. Die Feature-Klasse an der Reihe trägt nur den Gap.
- **Wer nicht in Frage kommt, erscheint gar nicht** — und wie viele das sind, wird als Hinweis ausgewiesen. Eine stumm gekürzte Liste liest sich als „mehr gibt es nicht".
- Erste Öffnung wählt selbst vor (die stärksten Kandidaten), statt eine leere Ansicht mit Aufforderung zu zeigen.
- **Der Abstand hängt am Wrapper, nicht an einem bedingten Kind.** Die Reihe ist ein eigener Arbeitsschritt zwischen Filterleiste und Vergleichsansicht und braucht oben wie unten Luft (`margin: var(--space-md) 0 var(--space-lg)`); der Hinweis darüber ist `x-show`-bedingt, und säße der untere Abstand an ihm, rückten Chips und Tabelle zusammen, sobald er verschwindet. Nach oben **kollabiert** die Wrapper-Margin mit der `margin-bottom` der `.filter-bar` (normaler Fluss) — sie addiert sich nicht.
- **Chips sind Klickziele, keine Inline-Tags:** `.filter-chip` polstert mit `--pad-badge` (4/8); die Reihe bekommt einen Gap ab `--space-6`, Zeilen-Gap grösser als der Spalten-Gap (`gap: var(--space-sm) var(--space-6)`). Mit dem 2-px-Gap der dichten Tag-Reihen verschmilzt die Auswahl zu einem Block, in dem man die einzelne Schaltfläche nicht mehr sieht.

**Beispiele:** [public/partials/figuren-lebenslauf.html](public/partials/figuren-lebenslauf.html)

---

## Table-Scroll (`.table-scroll`)

**Use:** Wrapper um breite Tabellen, damit sie auf engen Viewports horizontal scrollen statt aus der Karte zu ragen. Pflicht für mehrspaltige Admin-/Listen-Tables.

**Markup:**
```html
<div class="table-scroll" x-show="rows.length">
  <table class="admin-users-table">…</table>
</div>
```

CSS: [public/css/layout/utilities.css](public/css/layout/utilities.css). `overflow-x: auto` + `max-width: 100%` am Wrapper; `min-width: 100%` an der Table.

---

## Sortierbare Tabelle (`sortableTable`)

**Pflicht** für jede `<table>` mit >3 Datenzeilen. Kein natives `<table>` ohne `sortableTable`-Wrapper, ausser die Ausnahmebedingung („Wann nicht") greift. Gilt rückwirkend: bestehende Tabellen werden bei Berührung mitgezogen.

**Use:** Reines Client-Side-Sort über eine reaktive Datenquelle. Default-Tabelle für Admin-, Listen-, Verwaltungs-Views.

**Markup:**
```html
<table class="admin-users-table"
       x-data="sortableTable({
         rows: () => adminUsersList,
         defaultKey: 'email',
         defaultDir: 'asc',
         persistKey: 'admin.users',
         types: { last_seen_at: 'date' },
       })">
  <thead><tr>
    <th x-bind="sortTh('email')" x-text="$app.t('admin.users.email')"></th>
    <th x-bind="sortTh('last_seen_at')" x-text="$app.t('admin.users.lastLogin')"></th>
  </tr></thead>
  <tbody>
    <template x-for="u in sorted" :key="u.email">…</template>
  </tbody>
</table>
```

**Pflicht-Pattern:**
- `<table>` ist die `x-data`-Wurzel — `sorted` und `sortTh` werden direkt im `<thead>`/`<tbody>` adressiert. Aussere Scope (Karten-State, Methoden) bleibt via Alpine-Scope-Chain erreichbar.
- `rows` ist eine **Funktion** (Getter), keine Array-Referenz. Reagiert dadurch reaktiv auf Aenderungen der Quelle (z.B. nach `loadAll()`-Refresh oder Filter-Anpassung). Methoden des Karten-Scopes (`ownerlessBooks()`) sind erlaubt.
- `defaultKey` / `defaultDir` (`asc` | `desc`): Initial-Sort, falls kein persistierter State.
- `persistKey` (optional): Schluessel unter `localStorage["sortableTable.<persistKey>"]`. Ohne Key wird der Sort-Zustand nicht persistiert.
- `query` (optional): Funktion mit dem Suchtext über der Tabelle. Mit Suchtext gilt die Reihenfolge von `rows` (bester Treffer zuerst, «Filter-Bar»); ein Klick auf einen Kopf sortiert dann nur diese Treffer und wird nicht gemerkt.
- `types` (optional): pro Spalte `number` | `date` | `string`. Ohne Eintrag wird der Typ aus dem ersten Non-Null-Sample-Wert geraten (ISO-Datum, Number, sonst String mit Locale-Compare). `null`/`undefined` sinkt immer ans Ende, unabhaengig von `dir`.
- Jede sortierbare `<th>` nimmt genau einen Spread: `x-bind="sortTh('key')"`. Er setzt `sortable-th` (+ `--asc`/`--desc`, Cursor + Chevron-Platz), `aria-sort` (Screen-Reader), `tabindex="0"` und loest `sortBy('key')` per Klick, **Enter** und **Leertaste** aus (Toggle asc→desc, oder neuer Key → asc). Kein handverdrahtetes `@click`/`:class`/`:aria-sort` daneben — sonst fehlt die Tastatur-Bedienung. Weitere Klassen (z.B. Zahlen-Spalte) und Attribute (`data-tip`) bleiben normal am `<th>`.
- Spalten ohne Sortier-Sinn (Action-Buttons, ungeordnete Render-Spalten wie „Status mit Badge" wenn Sort darueber nichts bringt): `<th>` ohne `sortTh` lassen.
- **Schrittweise gerendert, ohne Zutun:** sortiert wird die ganze Liste (`sortedAll`), `sorted` liefert nur das Fenster vom Anfang her (150 Zeilen, `LIST_WINDOW_STEP` aus [list-window.js](public/js/list-window.js)); den Knopf «Weitere anzeigen» hängt die Komponente selbst als `<tfoot class="sortable-table-more">` an, er lädt beim Heranscrollen nach. Kein `listWindowed(sorted)` und kein eigener Knopf im Template. `window: false` nur für eine Tabelle, die nie gross wird und alle Zeilen zugleich braucht. **Why:** eine Zeile mit Entitäts-Referenzen kostet Alpine Millisekunden; das Schauplatz-Grid eines Buchs mit 441 Orten blockierte beim Öffnen Sekunden den Main-Thread.

**CSS:** [public/css/components/sortable-table.css](public/css/components/sortable-table.css). Chevron-Pfeile via CSS-Triangles (currentColor → theme-faehig). Inaktive Spalte zeigt doppeltes Pfeil-Paar gedimmt, aktive Richtung voll opaque.

**Grundform der Tabelle:** `.data-table` ([components/data-table.css](public/css/components/data-table.css)) — **jede** `<table>` trägt sie: volle Breite, Zeilen-Trennlinie (letzte Zeile ohne), Caps-Kopfzeile, Zeilen-Hover, Chevron-Platz an `th.sortable-th`, schmales Polster auf Mobile. Die Feature-Klasse daneben trägt nur ihre Abweichung (Spaltenbreiten, `vertical-align`, `nowrap`, Zustands-Tönung) — nie `padding`, `font-size` oder Kopfzeilen-Stil.

| Baustein | Wofür |
|---|---|
| `.data-table` | Verwaltung, Admin, wenige Zeilen: luftig (12 px Zeilenpolster) |
| `.data-table--dense` | Auswertung, Werkstatt, Kataloge: viele Zeilen zugleich lesbar (6 px) |
| `.data-table--sticky-head` | Tabelle in eigenem Scrollfeld (`max-height` + `overflow` am Wrapper): Kopfzeile bleibt stehen |
| `th.num` / `td.num` | Zahlen-Spalte: rechtsbündig, `tabular-nums`, kein Umbruch — keine Feature-`*-num`-Klasse |

Ausgenommen (Klasse + Grund in `EXCEPTIONS` des Gates): Heatmaps und Präsenz-Matrix (Farbzellen), Autorenprofil und Lebenslauf (Spaltenköpfe sind Buchtitel bzw. Figurennamen, feste Spalten), Titelwerkstatt (Datenzeile = eine colspan-Zelle mit Grid), Job-Statistik (verschachtelte Lauf-Tabelle), Tabellen-Dialog-Raster. Gegated: [data-table-single-place.test.mjs](tests/unit/data-table-single-place.test.mjs).

**JS:** [public/js/sortable-table.js](public/js/sortable-table.js). Reine Pure-Funktion `sortRows(rows, key, dir, typeHint)` ist exportiert fuer Unit-Tests (siehe [tests/unit/sortable-table.test.mjs](tests/unit/sortable-table.test.mjs)).

**Wann nicht:** Server-Pagination oder Server-Sort noetig (z.B. Admin-Logs mit > 10k Rows) → eigene Route + Cursor-Pagination; `sortableTable` kann den Server-Result-Slice nicht ueber alle Seiten sortieren. Presence-Matrizen ([bookoverview-figpresence.html](public/partials/bookoverview-figpresence.html), [bookoverview-ortpresence.html](public/partials/bookoverview-ortpresence.html)) und Heatmap-Tabellen (`.heatmap-table`) sind ebenfalls ausgenommen — feste Spalten/Zeilen-Semantik, kein Row-Sort sinnvoll. **Ebenfalls ausgenommen: Tabellen, deren Achse eine Chronologie IST** — der Figuren-Lebenslauf (Zeilen = Lebensphasen) und das Autorenprofil ([autorenprofil.html](public/partials/autorenprofil.html), Spalten = Bücher in Werk-Reihenfolge). Nach einer Kennzahl umsortiert ist die Entwicklung zerschnitten, und genau sie ist die Aussage der Tabelle.

---

**Falle: Padding-Shorthand auf `th` frisst den Chevron-Platz.** `.sortable-th`
reserviert ihn mit `padding-right: calc(var(--space-md) + 14px)` — die Regel liegt
aber in `@layer components`, und eine ungelayerte Feature-Datei (`public/css/entities/…`)
gewinnt unabhängig von der Ladereihenfolge. Wer im eigenen Stylesheet
`.xxx-table th { padding: … 0; }` setzt, überschreibt sie und das Sortier-Chevron
sitzt im Spaltentitel. Dann den Platz für sortierbare Köpfe explizit zurückholen:
`.xxx-table th.sortable-th { padding-right: calc(var(--space-md) + 14px); }`.

---

## Aktions-Spalte in Tabellen

**Use:** Die letzte Spalte einer Listen-/Verwaltungstabelle mit Zeilen-Aktionen (Anheften, Archivieren, Loeschen, Oeffnen). Icon-Buttons nach der [Action-Icon-Library](#action-icon-library-verbindlich).

**Markup — die Knoepfe liegen in einem Kasten IN der Zelle, nicht direkt in ihr:**
```html
<td class="mybooks-actions">
  <div class="mybooks-actions-row">
    <button type="button" class="icon-btn icon-btn--ghost" …>…</button>
    <button type="button" class="icon-btn icon-btn--ghost" …>…</button>
  </div>
</td>
```

**CSS:**
```css
.mybooks-actions-row {         /* Wrapper traegt das Layout */
  display: flex;
  gap: var(--space-2xs);
  justify-content: flex-end;
}
```
Die Zelle selbst bekommt **kein** `display`. Braucht sie nur Ausrichtung und keinen Abstand zwischen den Knoepfen, reicht die schlanke Form ganz ohne Wrapper: `.xxx-actions { text-align: right; white-space: nowrap; }` (so in [admin-users.css](public/css/admin/admin-users.css), [admin-settings.css](public/css/admin/admin-settings.css)).

**Harte Regel: kein `display: flex|grid|block` auf einer `<td>`/`<th>`-Klasse.** Damit verliert die Zelle ihre Tabellenzellen-Rolle — der Browser schiebt eine anonyme Zelle darum, und ab da laufen Rahmen, Hintergrund, Zeilenhoehe und `vertical-align` der Spalte nicht mehr mit der Zeile mit, sondern nur noch mit dem Inhalt. Die Aktions-Spalte sitzt dann sichtbar versetzt neben ihrer eigenen Zeile. Der Fehler ist im Code unsichtbar: HTML und CSS sind je fuer sich korrekt, erst ihre Kombination bricht das Layout. Gegated durch [tests/unit/table-cell-display.test.mjs](tests/unit/table-cell-display.test.mjs) — neue Zellen-Klasse mit `display:*` → CI rot. Erlaubt bleiben `display: none` (Spalte ausblenden) und `display: table-cell` (Rueckkehr zur Rolle).

**Am rechten Rand mitlaufen lassen** (breite Tabelle in `.table-scroll`): `position: sticky; right: 0;` plus eigener `background` und `border-left` gehoeren an die **Zelle** — sticky funktioniert auf `<td>`/`<th>`, und nur dort deckt die Flaeche die volle Zeilenhoehe ab. Beispiel: `.mybooks-table th:last-child, .mybooks-actions` in [my-books.css](public/css/components/my-books.css).

**Kein `sortTh`** auf dem Kopf der Aktions-Spalte — sie hat keine Sortier-Semantik (siehe [Sortierbare Tabelle](#sortierbare-tabelle-sortabletable)).

## Card-Status / Loading / Empty / Error

| Zustand        | Klasse               | Inhalt |
|----------------|----------------------|--------|
| Laufender Vorgang (KI-Job, Suche, Upload) | `.card-status` | i18n-Status mit eigenem Verb + optional `.progress-bar-wrap` darüber |
| Daten laden    | `x-skeleton`         | kein Text — siehe [Skeleton-Loader](#skeleton-loader) |
| Vorgang fertig / nichts gefunden nach einem Lauf | `.card-status` | z. B. „alle Vorschläge übernommen", „keine Konflikte" |
| Leer           | `.card-empty` / `.muted-msg` | siehe [Leerzustand](#leerzustand) |
| Error          | `.card-status--error`| Fehlermeldung als i18n-Key |

`.card-status` berichtet einen **Vorgang** (lädt, fertig, Fehler); eine leere Liste ist kein Vorgang und läuft über den Leerzustand. Niemals reine `<div>`s mit Inline-Text dafür.

---

## Rückmeldungen: ein Ort je Kontext

**Prinzip:** Ob etwas geklappt hat, schiefging oder beachtet werden muss, sieht in jedem Feature gleich aus. Der **Kontext** bestimmt die Klasse, nicht das Feature:

| Kontext | Fehler | Erfolg | Hinweis |
|---|---|---|---|
| Formular, Dialog-Eingabe, Knopfreihe | `.card-form-error` | `.card-form-saved` (✓, Auto-Dismiss) | `.card-form-warn` |
| Vorgang einer Karte (Laden, Suche, Lauf) | `.card-status.card-status--error` | `.card-status` | — |
| Streifen über einem Inhalt | `.status-banner--err` | `.status-banner--ok` | `--warn` / `--info` / `--neutral` |
| Fragment in einem JS-erzeugten Status-String | `<span class="error-msg">` | `<span class="success-msg">` | — |

`.error-msg`/`.success-msg` stehen nie im Markup — nur in Strings, die ein Methoden-Rückgabewert per `x-html` rendert (Lektorat, Chat, Job-Fehler). Gegated: [feedback-single-place.test.mjs](tests/unit/feedback-single-place.test.mjs).

### Status-Banner (`.status-banner`)

**Use:** Hinweisstreifen über einem Inhalt — Konflikt, wiederherstellbarer Entwurf, Fremd-Lock und eigenes zweites Gerät im Notebook-Editor, LanguageTool-Erweiterung, Ladefehler der Buch-Übersicht, «Ähnlich wie …» in der Suche, Speichern/Fehler und frisch erzeugte Token in den Einstellungen, Fehler im Ordner-Import.

```html
<div class="status-banner status-banner--warn editor-draft-banner" role="status">
  <span class="status-banner__text" x-text="…"></span>
  <button type="button" class="btn-compact" …></button>
</div>
```

- **Ton = Bedeutung:** `--ok` geklappt, `--warn` lief, aber beachten, `--err` Fehler/Konflikt, `--info` Hinweis/Vorschlag, `--neutral` beiläufig. Fläche aus den kontrastgeprüften `-bg`-Tokens, Rand = Schriftton mit 40 % Deckung, eckig.
- Kinder: `__text` (wächst und schiebt Knöpfe nach rechts), `__title` (fett, eigene Zeile); ein `> .icon` schrumpft nicht.
- Die Feature-Klasse trägt **nur** Abstand nach aussen und eigene Kinder (Icon). Keine eigene Fläche, kein eigener Rahmen.
- **Nicht** für das App-Chrom am Fensterrand (Session-/Offline-Leiste, Dev-Leiste) und nicht für den Willkommens-Kopf der Onboarding-Karte.
- CSS: [components/status-banner.css](public/css/components/status-banner.css). Gegated: [feedback-single-place.test.mjs](tests/unit/feedback-single-place.test.mjs).

---

## Chevron-Konventionen

| Pattern | Glyph (Fallback) | Lucide-Icon | Rotation |
|---------|------------------|-------------|----------|
| Collapsible-Toggle (`.history-chevron`) | `›` | `chevron-right` (gerendert via `mask: var(--icon-chevron-right)`) | 0° → 90° (Klasse `.open`) |
| Combobox-Trigger (`.combobox-chevron`) | `▾` | (noch Unicode-Glyph; auf `chevron-down`-Mask migrieren, sobald Touch) | 0° → 180° (Klasse `--open`) |
| Disclosure (sonstig) | nicht erfinden — vorhandenes Muster nehmen |

Markup-Fallback-Glyph (`›`) bleibt im DOM, wird per `text-indent: 100%; overflow: hidden` versteckt. Schadlos bei deaktiviertem CSS, kein Screen-Reader-Lärm (Konsumenten setzen `aria-hidden="true"` am Chevron-Span).

Kein neuer Marker ohne Eintrag hier.

---

## Feature-Text (Landing)

**Use:** Die Kurzbeschreibung eines Features als Kachel auf der öffentlichen Landing-Page, i18n-Keys `landing.feat<N>Title` / `landing.feat<N>Desc`. Werbetext für Unbekannte — die In-App-Hilfe hat ihren eigenen Textsatz ([Hilfetext](#hilfetext-hilfe-katalog)).

**Markup:** Kachel in einem Raster — [landing.html](public/landing.html) `li.public-feature`, `<h3>` + `<p>`, kein Markdown, keine Links, keine Icons. Jede vorhandene Nummer steht auf der Landing-Page — kein Vorrat unbenutzter Keys, der ungesehen veraltet. Die Auswahl ist kuratiert und klein: die Kacheln tragen die Kernfunktionen (Lektorat, Manuskript-Überblick, Testleser), weitere Funktionen stehen darunter im bildlosen Textraster «Und ausserdem» (`landing.more<N>Title/Desc`, ein Satz, `.public-more-grid`, je Eintrag eine feine Akzentlinie links, keine Icons); was es sonst noch gibt, beschreibt die Hilfe. Links zu den Themenseiten stehen unter dem Raster (`.public-topic-links`), nicht in der Kachel.

**Regeln:**
- **Titel: 1–3 Wörter, höchstens 26 Zeichen.** Der Name des Features, nicht seine Erklärung — kein „und", kein Klammerzusatz, kein Doppelpunkt-Anhang. Steht auf einer Zeile, auch mobil.
- **Beschreibung: 160–200 Zeichen, ein bis zwei Sätze.** Das ist der harte Rahmen; **Why:** die Kacheln liegen im selben Raster nebeneinander, und ein 700-Zeichen-Block neben einem 80-Zeichen-Block lässt das Raster zerfallen und die kurzen Features nebensächlich wirken. Der Rahmen gilt **für alle Features gleich** — ein neues, komplexes Feature bekommt keinen längeren Text als „Export", es bekommt einen schärferen.
- **Inhalt: was es tut, dann der eine Unterschied.** Satz 1 nennt die Sache in der Sprache des Autors (nicht der Architektur). Satz 2 nennt genau **eine** Eigenschaft, die das Feature von der naheliegenden Erwartung abhebt. Kein dritter Gedanke — der gehört in die Deep-Doc unter [docs/](docs/).
- **Nicht hineinschreiben:** Tabellen-/Spalten-/Routen-/Job-Namen, Dateipfade, Konfigurations-Keys, Begründungen im **Why:**-Stil, Aufzählungen mit mehr als vier Gliedern, Zukunftsversprechen.
- **Beide Locales im selben Commit**, in derselben Länge — `de` ist nicht die Langfassung von `en`.
- **Reihenfolge = Erscheinungsreihenfolge**: `<N>` hängt hinten an, das neueste Feature steht unten. Umnummeriert wird nur, wenn eine Kachel bewusst nach vorn rückt — dann Landing-Block (trägt die Nummern hartcodiert), `LANDING_TEXT_KEYS` in [routes/public.js](routes/public.js) und beide Locales im selben Zug.
- **Das Prinzip steht über dem Raster.** Der Kasten «Die KI schreibt nicht für dich» (`landing.principleTitle` / `landing.principleText`) ist die Kernaussage der Seite: die KI prüft, sie schreibt nicht. Kein Feature-Text beschreibt die KI als Autorin.

**Gate:** [tests/unit/landing-feature-text.test.mjs](tests/unit/landing-feature-text.test.mjs) — Titel-/Beschreibungslänge in beiden Locales, Lückenlosigkeit der Nummern, Landing rendert genau diese Nummern.

**Beispiele:** `landing.feat2Desc` (Lektorat — Satz 1 was geprüft wird, Satz 2 dass der Autor entscheidet), `landing.feat4Desc` (Testleser — Satz 1 sagt was es tut, Satz 2 wo es sich von einem Mail-Anhang unterscheidet).

---

## Feature-Screenshot (Landing)

**Use:** Das Produktbild in einer Feature-Kachel der öffentlichen Landing-Page — eine Aufnahme je Kachel, je ein Ausschnitt aus der echten App mit dem Beispielbuch.

**Markup:** `<img class="public-feature-shot" src="/img/landing/<name>.webp" alt="" width="920" height="614" loading="lazy" decoding="async">` vor dem Textblock der Kachel. `alt=""`, weil das Bild illustrativ neben dem Kacheltitel (`<h3>`) steht — ein Alt-Text mit dem Titel liesse den Screenreader jeden Titel zweimal vorlesen.

**Regeln:**
- **Ein Screenshot je Kachel, in Reihenfolge der Nummern, kein Feature ohne Bild.** Der Pfad ist im HTML hart kodiert (Assets, keine Inhalte) — es gibt keinen i18n-Key dafür. Kein Bild von Hand nachbauen.
- **Exakt 920 × 614 Pixel (460 × 307 CSS px, 2× gerendert, 3:2).** Auf der Landing-Page erscheint das Bild in Originalgrösse, die Oberflächenschrift bleibt lesbar. Ein heruntergerechnetes Bild der ganzen Karte wäre Schrift in 5 px. Das Raster hat darum zwei Spalten: die Kachel muss so breit sein wie das Bild. Ist das Ziel-Element schmaler als der Ausschnitt, nimmt das Skript den nächsten Vorfahren auf, der den Ausschnitt ganz enthält; enthält keiner ihn, bricht der Lauf ab statt ein schmaleres Bild zu schreiben.
- **Pre-auth nur `/img/landing/`.** Die Landing wird ohne Session ausgeliefert; [server.js](server.js) gibt dafür genau diesen Unterordner frei (`PUBLIC_ASSET_PREFIXES`), nicht ganz `/img/`.
- **Ausschnitt statt Vollkarte.** Der Screenshot zeigt den Ausschnitt, auf dem die Funktion erkennbar ist (die Befundliste, die Vorschläge, das Beat-Board) — nie die halbe App in Miniatur.
- **Kein Satz mitten im Wort abschneiden.** Der Aufnahme-Modus begrenzt die Inhaltsspalten der Karten auf Kachelbreite (scripts/landing-shots/shots.js, `CAPTURE_CSS`), sonst laufen die Zeilen über den Ausschnitt hinaus.
- **Herkunft:** echte Oberfläche, echtes Beispielbuch („Beispiel: Die Verwandlung", [lib/demo-book.js](lib/demo-book.js)). Die KI-Antworten kommen aus einem Stub — ohne API-Key gäbe es keine Befunde, keine Bewertung und keinen Chat.
- **Neu erzeugen:** `npm run shots:landing` ([scripts/landing-shots.js](scripts/landing-shots.js)). Der Lauf bootet die echte App auf einer Wegwerf-DB, seedet das Beispielbuch samt geteilten Abschnitten, fährt das Lektorat gegen den Stub und legt die Bilder unter [public/img/landing/](public/img/landing/) ab: `lektorat`, `ueberblick` (Stil-Heatmap), `testleser` für die Kacheln; je Bereich eines für `/funktionen` (`FEATURE_GROUPS`); für die Themenseiten zusätzlich `lektorat-text` (Befunde im Text), `teilen` (Liste der geteilten Links) und `kommentare` (Kommentar-Leiste des Autors) — welche Seite welches Bild zeigt, steht in `TOPICS` ([routes/public-pages.js](routes/public-pages.js)); `schreiben` auch fürs README. Er scheitert bei einem Browser-Fehler (`pageerror`/`console.error`) und wenn der Seed keinen geteilten Abschnitt für die Testleser-Aufnahme liefert.
- **Gezeigt wird der Normalzustand, nicht ein Zwischenzustand.** Aufgenommen wird erst nach geladenen Schriften und abgeschlossenen Animationen; Lektorat-Befunde stehen angehakt (abgewählte sind auf 0.55 abgeblendet und sähen deaktiviert aus); Bedienknöpfe, die nur Platz kosten («Antworten» im Reader), blendet der Aufnahme-Modus aus. Jede neue Aufnahme einmal ansehen, bevor sie die alte ersetzt.

**Gate:** [tests/unit/landing-screenshots.test.mjs](tests/unit/landing-screenshots.test.mjs) — je Kachel genau ein Screenshot, jede referenzierte Datei existiert, `alt=""`, Markup-Verhältnis 3:2, und die Datei selbst misst 920 × 614 (gelesen mit `sharp`). Pre-Auth-Freigabe und Pfad-Traversal: [tests/integration/public-assets-pre-auth.test.js](tests/integration/public-assets-pre-auth.test.js).

---

## Hilfetext (Hilfe-Katalog)

**Use:** Der Eintrag einer Funktion im Reiter „Funktionen" der Hilfe-Karte. Katalog: [help-catalog.js](public/js/cards/help-catalog.js)#`buildHelpSections` — jede Karte aus `FEATURES` (Titel = `labelKey`, Text = `help.feat.<key>`), die Aktionen aus `HELP_ACTION_KEYS` und die Funktionen ohne eigene Karte aus `HELP_EXTRAS` (`help.extra.<key>.title`/`.desc`), gruppiert nach `HELP_GROUPS`. Bei offenem Buch gefiltert nach Buchtyp und Rolle wie die Palette; Voraussetzungen (Buchtyp, Komplettanalyse, Cloud-Modell, Semantik-Index, Admin-Dienst, Claude) stehen als `badge-neutral`-Plaketten am Kachelfuss.

**Regeln:**
- **Text: 60–320 Zeichen, ein bis drei Sätze.** Was die Funktion tut und — wo sie nicht offensichtlich ist — **wo** man sie findet („Rechtsklick auf ein Wort", „im Avatar-Menü"). Hilfe erklärt, sie wirbt nicht.
- **Voraussetzungen nicht in den Text**, sondern in die Registry (`requiresBuchtyp`, `hiddenForBuchtyp`, `dependsOnKomplett`, `requiresCloudModel`) bzw. `EXTRA_NEEDS`/`needs` im Katalog — dann erscheinen sie als Plakette und bleiben mit dem Gate synchron.
- **Nicht hineinschreiben:** Tabellen-/Routen-/Job-Namen, Dateipfade, Konfigurations-Keys.
- **Beide Locales im selben Commit.**

**Gate:** [tests/unit/help-catalog.test.mjs](tests/unit/help-catalog.test.mjs) — jede Registry-Karte hat einen Eintrag, alle Keys in de + en, keine verwaisten `help.feat.*`/`help.extra.*`-Keys, Längenrahmen, Buchtyp-/Rollen-Filter.

---

## Mikro-Typografie (Memory-Regeln)

- **Doppelpunkt als Funktion-Separator:** `Funktion: Target` mit `:`. Nicht `·` (das ist Listen-Trenner für gleichwertige Items).
- **Schweizer Zahlen:** Dezimal `.`, Tausender `’` (Apostroph). Locale-Tag `de-CH`.
- **Keine Icons/Emojis** ohne ausdrückliche Aufforderung. Disclosure-Marker (Chevron) zählen nicht als Icons.
- **Style-Konsistenz:** Eine Style-Entscheidung gilt für alle vergleichbaren Elemente. Wer eine Komponente neu macht, prüft, ob ähnliche bereits existieren — und passt entweder die existierenden mit an oder übernimmt deren Stil.

---

## Mobile-Breakpoints + Darkmode

**Pflicht:** Jede neue CSS-Klasse / UI-Komponente bekommt im selben Commit **beides**: Mobile-Breakpoint + Darkmode-Verhalten. Nie auf später verschieben.

### Mobile

`@media (max-width: 600px)` ist der Pflicht-Default. CSS-Custom-Properties funktionieren in `@media` nicht — die Werte stehen also als Zahlen im Code und driften ohne Disziplin sofort auseinander.

**Kanonische Leiter — neue Regeln wählen ausschliesslich hieraus:**

| Wert | Rolle | Nutzung |
|---|---|---|
| `480px` | Phone-Small (sehr enge Devices, harter Reflow) | 26 |
| `600px` | Phone-Large — **Default-Mobile-Breakpoint** (Paar-Gegenstück `min-width: 600.02px`) | 56 |
| `768px` | Tablet — auch die Mobil-Schwelle des Karten-Gerüsts (`card-shell.css`/`card-actions.css`/`form-elements.css`: Kopf stapelt, Aktionen rechtsbündig, Felder auf 16px), damit Kopf und Formular derselben Karte gemeinsam umschalten | 16 |
| `960px` | Desktop — hier schaltet [layout/twocolumn.css](public/css/layout/twocolumn.css) von einspaltig auf Seitenbaum + Hauptbereich (`min-width: 960px` / `max-width: 959.98px`) | 7 |

**Dokumentierte Abweichungen** (bestehend, nicht ausbauen — neue Komponenten nehmen die Leiter oben):

| Wert | Warum | Nutzung |
|---|---|---|
| `700px` | dichte Karten-Raster, die schon vor Tablet-Breite umbrechen müssen (Recherche-Dialog, Szenen, Figur-Werkstatt, Kapitel-Übersicht) | 22 |
| `640px` | schmales Band für Leisten mit fixer Mindestbreite (Share-Reader-Vorlese-Dock + Leseoptionen, Revisions-Viewer, Folder-Import) | 20 |
| `720px` | Tabellen, die eine Spalte früher als das Tablet-Raster fallen lassen; `min-width: 720px` für die 2er-Spans in Kapitel-Dashboard und „Meine Statistik" | 9 |
| `860px` | Satzbreite des Body (`max-width: 860px` in [layout/base.css](public/css/layout/base.css)) — die Dialoge spiegeln sie | 2 |
| `1100px` / `1700px` | Kommentar-Schiene (Share-Reader, Notebook-Leseansicht, Lektorat-Split): ab hier ist Platz für die Margin-Rail bzw. für eine zweite Spalte daneben (`min-width: 1100px` / `max-width: 1099.98px`) | 7 |
| `1280px` | Split mit Leiste: ab hier steht die Leiste neben dem Hauptinhalt ([layout/aside-split.css](public/css/layout/aside-split.css); die Board-Chat-Hülle in [chat.css](public/css/chat.css) folgt ihr) | 2 |
| `1080px` | Ablage allein neben dem Notebook-Editor, bis `1279.98px` (`.aside-split--solo`, [layout/aside-split.css](public/css/layout/aside-split.css)) | 1 |
| `800px` | Bucheditor-Stream | 1 |
| `900px` | Landing-Seite ([landing.css](public/css/landing.css)) — Feature-Raster ausserhalb der App-Shell | 1 |

**Container-Queries** (`@container`, messen den Slot statt den Viewport) stehen ausserhalb dieser Leiter, weil ihre Schwelle die Breite der Kachel/Spalte ist: `320px`, `380px`, `480px`, `640px`, `720px`, `40rem` (Ideen-Board-Spalten). Neue Container-Schwellen nach der Breite wählen, ab der der Inhalt nicht mehr passt — nicht nach der Viewport-Leiter.

**Grenzziehung bei einem Paar:** Die zwei Hälften liegen **0.02px** auseinander, nie 1px und nie auf demselben Wert.
- Derselbe Wert überlappt: `max-width: 600px` und `min-width: 600px` greifen bei exakt 600 px **beide**.
- Ein ganzer Pixel lässt eine Lücke: zwischen `max-width: 600px` und `min-width: 601px` greift bei fraktionaler Viewport-Breite (Browser-Zoom, 1.5×-DPI, z. B. 600.5 px) **keine** der beiden Regeln.
- Darum: Gegenstück zur kanonischen `max-width: N` ist `min-width: N.02px` (Share-Reader: [share/layout.css](public/css/share/layout.css) + [share/dialogs.css](public/css/share/dialogs.css) zu `max-width: 600px` in [share/comments.css](public/css/share/comments.css)); Gegenstück zu `min-width: N` ist `max-width: (N−1).98px` (`959.98px` neben `960px`, `1099.98px` neben `1100px`). Die Nachkommastellen sind Absicht, nicht „aufräumen".
- Die mobile-first-Leiter ohne Gegenstück (`body`-Padding in [layout/base.css](public/css/layout/base.css)) bildet kein Paar und braucht das nicht.

`1024px` gibt es nicht — der Wert stand hier lange als Soll, kam im Code aber nie vor; die Desktop-Grenze ist `960px`.

### Darkmode

Toggle via `:root[data-theme="dark"]`. **Regel:** Farben/Backgrounds/Borders/Shadows nur über Tokens (`--color-text`, `--color-muted`, `--color-subtle`, `--color-faint`, `--color-bg`, `--color-surface`, `--color-border`, `--shadow-*`, `--card-accent-*`) — kein hartcoded `#hex`/`rgb()`. Tokens spiegeln Light/Dark automatisch in [tokens/colors.css](public/css/tokens/colors.css).

Pflicht-Check pro neuer Klasse:
1. Im Dark-Theme öffnen — Kontrast lesbar? (`--color-text` auf `--color-surface` ≥ 4.5:1)
2. Borders sichtbar? (`--color-border`, für Eingaben `--color-border-input`, nicht statisches `#ddd`)
3. Akzentfarben aus `--card-accent-*` (eine Zeile je Akzent, Dark per Formel)?
4. Image/SVG-Assets: hellem Theme-Hintergrund nicht unsichtbar (z. B. dunkles SVG-Icon auf dunklem Surface → `currentColor` oder Theme-spezifischer Filter)?

Neuer Hue / Surface / Border: Token in beiden Theme-Blöcken (`:root` + `:root[data-theme="dark"]`) in [tokens/colors.css](public/css/tokens/colors.css) ergänzen. Kein Pro-Karten-`[data-theme="dark"]`-Override — alles über Tokens.

**Browser-Untergrenze: Safari 18 / Chrome 119 / Firefox 128.** Grund ist die OKLCH Relative Color Syntax (`oklch(from …)`), mit der [tokens/colors.css](public/css/tokens/colors.css) die Dark-Akzente der Karten ableitet; `color-mix()`, `:has()` und Container-Queries liegen darunter und sind damit ohne Fallback nutzbar. Keine `@supports not (…)`-Ersatzregeln für ältere Browser.

---

## Layout-Pattern: List-Header (`.list-header`)

**Use:** Header-Zeile innerhalb einer Karte oder Sektion, die Titel + Aktionen horizontal anordnet und auf Mobile auf Spalte umbricht.

**Markup:**
```html
<div class="list-header list-header--between list-header--wrap">
  <h3 class="history-heading" x-text="$app.t('bereich.title')"></h3>
  <div class="card-actions">…</div>
</div>
```

**Modifier:**
- `.list-header--between` — `justify-content: space-between`
- `.list-header--wrap` — `flex-wrap: wrap`

CSS in [public/css/layout/utilities.css](public/css/layout/utilities.css). Mobile (≤600 px) bricht automatisch auf Spalte (`flex-direction: column; align-items: flex-start`).

**Wichtig:** Bestehende Sub-Header-Klassen (`.figur-list-header`, `.figur-szene-header` etc.) haben kontextspezifische Sonderlogik (Margins, Borders, Padding) und bleiben unverändert; die Util-Klasse ist Default für **neue** Header-Zeilen.

---

## Layout

### Regel: Karten-Inhalt nutzt die volle Breite

Listen, Zeilen und Card-Inhalte spannen **immer** die volle verfügbare Card-Breite. Keine `max-width`-Klammer und keine künstliche Lese-Breite, die auf breiten Screens (1440 px+) eine leere Spalte rechts hinterlässt — das wirkt wie ein Bug, nicht wie Absicht. Gestreckte Zeilen (Name links, Aktion/Badge rechts) sind erwünscht; sie werden über Flex/Grid-Spaltenstruktur sauber ausgerichtet, **nicht** über eine Breitenbegrenzung gebändigt. Gilt insbesondere für Katalog-Listen (`.entity-row`) und Buchorganizer (`.organizer-page`).

**Ausnahme Formularfelder:** Eingabe + Hilfetext eines Formulars sind Lesetext, keine Zeile. `.card-form-grid` deckelt auf Label-Spalte + 640 px ([form-elements.css](public/css/components/card-form/form-elements.css)), das gestapelte `.setting-field` der App-Einstellungen auf 720 px ([admin-settings.css](public/css/admin/admin-settings.css)) — sonst läuft ein Hilfetext auf 1440 px über 120 Zeichen und ein Titelfeld wird breiter als jeder Titel. Tabellen und Listen in denselben Karten behalten die volle Breite.

### Die drei Bereiche

Ein Wort je Bereich, in Code, Kommentaren, Tests und Doku:

| Bereich | Code | Element | Was darin steht |
|---|---|---|---|
| **Seitenbaum** | `sidebar` | `.layout-sidebar` | Navigation im Buch: Baum, im Tagebuch der Kalender |
| **Hauptbereich** | `main` | `.layout-main` (`#main-content`) | die offene Karte bzw. der Editor |
| **Leiste** | `aside` | `.aside-split-aside` | was neben dem Hauptinhalt mitläuft: Chat, Ideen, Referenz, Kontinuität |

- Die Leiste liegt im DOM **im** Hauptbereich. Was dort links von ihr steht, heisst **Hauptinhalt**.
- «Leiste» allein meint immer diesen Bereich; jede andere trägt einen Zusatz (Job-Leiste, Buchwahl-Leiste, Kommentarleiste).
- `sidebar` ist nur der Code-Name; im Text steht immer «Seitenbaum». Der Baum als Datenstruktur ist `nav.tree`.
- Spalten innerhalb einer Karte sind keine Bereiche und heissen nach ihrem Inhalt (Seitenpanel der Motiv-Werkstatt, Inhaltsverzeichnis des Bucheditors).

Gegated: [aside-split-single-place.test.mjs](tests/unit/aside-split-single-place.test.mjs).

### Zwei-Spalten (Seitenbaum + Hauptbereich)

**Use:** App-Gerüst ab 960 px: Seitenbaum links, Hauptbereich rechts.

**Klassen** — Raster und gemeinsame Oberkante in [layout/twocolumn.css](public/css/layout/twocolumn.css), der Seitenbaum selbst (klebende Spalte, Griff, Schublade, Rand-Streifen) in [layout/sidebar.css](public/css/layout/sidebar.css):
- `.layout` — Grid-Container (`--no-sidebar`, wenn der Root-Getter `hasSidebar` falsch ist — dieselbe Bedingung steuert das `x-show` der Spalte)
- `.layout-sidebar` — Seitenbaum, klebt im Rahmen `--sticky-top` / `--sticky-bottom`, so hoch wie sein Inhalt, höchstens bis zur Unterkante der Leiste; ganz oben auf der Seite zieht [aside-drop.js](public/js/aside-drop.js) wie bei der Leiste den App-Kopf ab
- `.layout-main` — Hauptbereich
- `.sidebar-resize-handle` — Griff (`role="separator"` mit `aria-valuenow/-min/-max`; Pfeile, Umschalt+Pfeile, Home/End; Doppelklick oder Entf = Default). Schreibt `--sidebar-w` auf `<html>`

Breite: `--sidebar-col` = `clamp(--sidebar-w-min, --sidebar-w, min(--sidebar-w-max, 40vw))` — Formel in [layout/twocolumn.css](public/css/layout/twocolumn.css), Grenzen und Default nur in [tokens/spacing.css](public/css/tokens/spacing.css), der Griff liest sie von dort. Dieselbe Variable bemisst die Buchwahl im [App-Kopf](#app-kopf-site-header-row).

<a id="aufteilung-merken"></a>**Aufteilung merken:** Breite von Seitenbaum, Leisten und Motiv-Seitenpanel, Höhenteilung zweier Leisten und «Seitenbaum ausgeblendet» gelten je Konto auf allen Geräten (`app_users.layout_json`, Felder in [shared/layout-fields.js](public/js/shared/layout-fields.js)). Gelesen und geschrieben wird nur über [app/layout-prefs.js](public/js/app/layout-prefs.js) (`layoutPref`, `setLayoutPref`), nie direkt im localStorage: dort liegt bloss die Kopie, mit der das Fenster beim Start gleich richtig steht. Ein neuer Griff bekommt ein Feld an beiden Orten. Auf einem schmaleren Bildschirm deckelt das CSS, der gespeicherte Wert bleibt. Andere offene Geräte ziehen beim nächsten Laden nach.

**Schublade (Drawer):** unter 960 px (`$store.shell.narrowLayout`, [layout-mq.js](public/js/app/layout-mq.js)), solange der Bucheditor offen ist, solange die Ablage in einem Fenster unter 1280 px neben dem Notebook-Editor steht, solange Befundliste und Leiste zusammen nur ohne ihn Platz haben ([docs/lektorat.md](docs/lektorat.md)), und wenn der User sie ausgeblendet hat (`$store.shell.sidebarHidden`, `toggleSidebar`: Knopf im Baum-Kopf, ⌘/Strg+Shift+Komma, Enter auf dem Griff; am Konto gemerkt), wird der Seitenbaum zur Schublade von links. Welcher Zustand gilt (`'none' | 'drawer' | 'hidden' | 'column'`), sagt `sidebarState()` (`treeMode` in [window-layout.js](public/js/app/window-layout.js)); `sidebarIsDrawer()` setzt `.layout--sidebar-drawer`, der Knopf `.sidebar-drawer-toggle` ganz links im App-Kopf öffnet sie. **Selbst ausgeblendet** geht keine Schublade auf und der Kopf-Knopf fehlt: der Streifen `.sidebar-edge` am linken Fensterrand (auch gescrollt erreichbar, der Cursor bleibt im Text; Symbol oben auf der Höhe des Ausblenden-Knopfs, der im Baumkopf links steht) stellt den Baum mit einem Klick wieder als Spalte hin (`toggleSidebar`). Zustand der Schublade (`$store.shell.sidebarDrawerOpen`, dazu `html.sidebar-drawer-open` für das CSS). Schliessen: Backdrop `.sidebar-drawer-backdrop`, Esc, Abschnittswahl (`selectPage`) und jede Navigation (`_writeHash`). Die Schublade ist ein blockierendes Overlay ohne `<dialog>` und trägt deshalb `x-trap.inert.noscroll` (siehe [Overlay-Focus-Trap](#overlay-focus-trap-x-trap)). **Why Bucheditor:** der Manuskript-Stream braucht die volle Breite, der Seitenbaum (mit dem Bucheditor-Umschalter) muss aber erreichbar bleiben.

### App-Kopf (`.site-header-row`)

Zwei Zeilen als `<header>`. Oben: Schubladen-Knopf (nur im Drawer-Modus), Logo + Name (`.site-title`), `.header-actions` rechts. Darunter die Buchwahl-Leiste `.book-selector-bar` über die volle Breite: schmale weisse Leiste, links die Buchwahl, rechts der Palette-Trigger bis zum Rand (kein Breitendeckel, der Platzhalter kürzt mit «…» statt umzubrechen). Steht der Seitenbaum als Spalte, trägt der Kopf `.site-header-row--grid`: die Buchwahl ist dann so breit wie `--sidebar-col` (abzüglich Polster und Rand der Leiste), die Lücke ist `--layout-gap`, und die Befehlszeile beginnt bündig über dem Hauptbereich, auch beim Ziehen am Seitenbaum-Griff. Im Drawer-Modus behält die Buchwahl ihre eigene Breite. ≤ 600 px teilen sich Buchwahl und Suche die Leiste 45/55, der App-Name ist nur noch für Screenreader da und die Komplettanalyse steht nur im Kopf, solange sie läuft oder ihr Status offen ist (`.header-action-cluster--idle`; Start über Palette und Buchübersicht). ≤ 768 px zeigt «Komplettanalyse starten» nur sein Icon (Name bleibt für Screenreader), unter 960 px steht der Stand des letzten Laufs nur im Status-Panel. Die Aktionen bleiben so auf jeder Breite in einer Zeile ([header-mobile.spec.js](tests/e2e-app/header-mobile.spec.js)). **Why volle Breite:** die Befehlszeile ist der Haupteinstieg in alle Werkzeuge; zwischen Buchwahl und Aktionen eingeklemmt bliebe ihr auf Laptop-Breite kaum Platz. CSS: [layout/layout-base.css](public/css/layout/layout-base.css), [search.css](public/css/search.css).

Nur einmal verwendet — nicht neu erfinden für andere Kontexte (Karten haben eigene Modal-Logik via `_closeOtherMainCards`). Eine Spalte **neben** einem Hauptinhalt ist der „Split mit Leiste".

### Split mit Leiste (`.aside-split`)

**Use:** Hauptinhalt links, schmalere klebende Spalte rechts, ab 1280 px. Sechs Konsumenten: Editor | Seiten-Chat/Ideen/Referenz und Kapitelbewertung | Kapitel-Ideen (Hauptebene, [index.html](public/index.html)), Board | Chat in Plot-Werkstatt, Ideen-Board und Recherche, Zeitraum | Kalender im Tagebuch-Rückblick ([tagebuch-rueckblick.html](public/partials/tagebuch-rueckblick.html)).

```html
<div class="aside-split main-aside-split aside-split--aside-first plot-split fullscreen-shell"
     x-data="plotCard" x-aside-resize :class="{ 'aside-split--beside': $app.layoutNow().beside === 'plot' }">
  <div class="card card--plot">…Board…</div>
  <div class="card card--chat plot-chat-card aside-split-aside" x-show="$store.shell.boardChats.plot.open">
    … <div class="chat-messages aside-split-scroll">…</div> …
  </div>
</div>
```

CSS: [public/css/layout/aside-split.css](public/css/layout/aside-split.css).
- `.aside-split--beside` heisst «die Leiste steht daneben» und schaltet das Raster ein (`minmax(0, 1fr) var(--aside-w)`, Abstand `--layout-gap`). Gesetzt wird sie aus `layoutNow().beside` ([window-layout.js](public/js/app/window-layout.js)), das offene Leiste und Fensterbreite schon verrechnet; das CSS braucht dafür keine Media Query. Ohne die Klasse fliesst alles untereinander. `.aside-split--solo` (Ablage allein unter 1280 px) ändert nur die Breite der Spalte.
- **Breite per Griff:** jedes Split-Element trägt `x-aside-resize` ([aside-resize.js](public/js/aside-resize.js)). Die Direktive hängt `.aside-split-handle` in die Mitte des Spaltenabstands (sichtbar nur mit `--beside`); Ziehen, Pfeiltasten, Home/End, Doppelklick oder Entf = zurücksetzen — dieselbe Mechanik wie beim Seitenbaum ([column-resize.js](public/js/column-resize.js)). Während des Ziehens schreibt ein Griff nur `--col-live` (nicht vererbt) an die Elemente mit der Spur (`liveColumn`) und misst nichts; erst beim Loslassen geht der Wert nach `<html>`. **Why:** eine vererbte Variable dort rechnet bei jeder Bewegung die Stile der ganzen Seite neu. Die gewählte Breite gilt für **alle** Leisten (`--aside-w-user` auf `<html>`, gespeichert als `asideWidth`, siehe [Aufteilung merken](#aufteilung-merken)) und schlägt `--aside-w`; Grenzen `--aside-w-min/-max` in tokens/spacing.css, zusätzlich auf 50vw gedeckelt. Ein neuer Split bekommt das Attribut mit. Optik aller Spaltengriffe (Seitenbaum, Leiste, Motiv-Seitenpanel): `.col-resize-handle` ([components/col-resize.css](public/css/components/col-resize.css)), von `bindColumnResize` gesetzt — in Ruhe ein kurzer, feiner Strich (halbe Breite, `--opacity-faint`) im Spaltenabstand, bei Zuwendung in voller Breite und voll deckend in Akzentfarbe (die Trefferfläche selbst bleibt ungefärbt), dazu der Tooltip `colResize.tip`. Die Fundstelle legt nur die Position fest.
- **Zwei Leisten übereinander** (im Notebook-Editor zwei beliebige, sonst die Ablage mit einer anderen Leiste, [app-view/aside.js](public/js/app/app-view/aside.js)): der Wrapper um die Leisten-Hosts trägt dann `.aside-split-stack` statt `.display-contents`, klebt in voller Höhe, und `.aside-split-aside--top` steht oben: das zuletzt Geöffnete (`asideTop`), in den Werkstätten die Ablage. Der Griff dazwischen (`.aside-stack-handle`, `x-aside-stack-resize`) ist derselbe `bindColumnResize` mit `axis: 'y'`. Dazu drei feste Stufen (`setStackLevel`): ⌘/Strg+F6 schaltet reihum oben grösser → gleich gross → unten grösser, im Notebook-Editor stehen sie auch im Menü am Titel (`@include aside-picker` in `.aside-title-row`, `asideHere` per `x-data`): es wählt auch, welche Leiste in dieser Hälfte steht, und verschiebt nach oben/unten. Eine neue Leiste neben dem Notebook-Editor trägt dieses Menü und steht im Verzeichnis [aside-modules.js](public/js/app/aside-modules.js).
- **Kurz gross:** `.aside-split--zoom` gibt der Leiste 64 % (⌘/Strg+Shift+Punkt; Notebook-Editor `asideZoom`, dort auch im Menü am Titel; Board-Chats `$store.shell.boardChats.<board>.zoom`).
- `.aside-split--aside-first`: unter 1280 px steht die Leiste **über** dem Hauptinhalt (Board-Chats — sie werden gezielt geöffnet und sollen nicht unter einer langen Liste liegen). Ohne Modifier folgt sie darunter (Hauptebene: Chat unter dem Editor).
- `.aside-split-aside` klebt (`--sticky-top`), deckelt sich auf `100dvh − --sticky-top − --sticky-bottom` und **scrollt als Ganzes**. Der Deckel gehört an die Leiste, nicht nur an ihren Verlauf: Kopf, Eingabe und Historie kämen sonst obendrauf, und auf einem niedrigen Bildschirm wäre das Eingabefeld erst am Seitenende erreichbar.
- **Höhe einheitlich:** die Leiste ist eine Flex-Spalte; `.aside-split-scroll` (optional, **direktes Kind** der Leisten-Karte) füllt den Rest bis zum Deckel der Leiste und scrollt selbst. In `.main-aside-split` hat die Leiste immer die volle Höhe, auch mit wenig Inhalt: schliesst eine von zweien, nimmt die andere ihren Platz. Kein eigener Deckel am Verlauf und keine Höhen-Regel je Karte — Seiten-Chat, Ideen, Referenz und die Board-Chats enden alle auf derselben Höhe. Die Gesprächsliste der Chats (`.chat-history`) steht unter dem Eingabefeld und wächst nur auf Klick («Weitere anzeigen»); das Gespräch behält daneben seine Höhe, zur Liste scrollt die Leiste (geprüft in [aside-split.spec.js](tests/e2e-app/aside-split.spec.js) und [chat-history-search.spec.js](tests/e2e-app/chat-history-search.spec.js)).
- Leiste und Scroll-Bereich dürfen in einem `display: contents`-Partial-Host sitzen — die Selektoren sind Nachfahren-, nicht Kind-Selektoren. Splits werden nicht verschachtelt.

**Stellschrauben** — am Split-Element, Default in [tokens/spacing.css](public/css/tokens/spacing.css): `--aside-w` (Standard `clamp(380px, 30vw, 560px)`; `--aside-w-wide` = `clamp(420px, 32vw, 620px)` für die Board-Chats Recherche, Plot und Ideen, deren Antworten und Vorschläge Zeilenbreite brauchen).

**Klebe-Rahmen:** `--sticky-top` (24 px) und `--sticky-bottom` gelten für Leiste **und** Seitenbaum. `--sticky-bottom` liegt über der festen Job-Leiste: die schreibt ihre Höhe per `x-resize` als `--job-queue-h` auf `<html>` ([components/job-queue.css](public/css/components/job-queue.css)), geschlossen ist sie 0. Einzeilig ist die Leiste am Desktop nicht höher als `--sticky-top`, ein Jobstart verschiebt also nichts; gegated: [job-queue-mobile.spec.js](tests/e2e-app/job-queue-mobile.spec.js).

**Gemeinsame Oberkante:** die Karte des Hauptbereichs scrollt mit dem Fenster, beginnt sichtbar aber ebenfalls bei `--sticky-top`: ein fixer Streifen im Seitengrund (`.layout::before`, [layout/twocolumn.css](public/css/layout/twocolumn.css)) deckt den Rand darüber ab, beim Notebook-Editor klebt die Oberlinie der Karte mit. Gilt ab 960 px ausser im Bucheditor, auch bei ausgeblendetem Seitenbaum (`html.has-top-edge`, gesetzt in [app-chrome.js](public/js/app/app-chrome.js)). Was im Hauptbereich am Fenster klebt, setzt `top: var(--edge-top, 0px)`, nicht `top: 0` (es läge unter dem Streifen); in einem eigenen Scrollbereich bleibt es bei `top: 0`. Gegated: [ablage-panel.spec.js](tests/e2e-app/ablage-panel.spec.js).

#### Spalten je Ansicht

| Stufe | Ansichten |
|---|---|
| **Zwei Spalten, zweite halbierbar** | Notebook-Editor (zwei beliebige Leisten, oder Ablage + eine Leiste); Plot-Werkstatt, Ideen-Board, Recherche (Chat + Ablage); Kapitelbewertung (Kapitel-Ideen + Ablage) |
| **Eigene Spalten, nicht halbierbar** | Bucheditor (Gliederung, Text, Kommentare), Motiv-Werkstatt, Figuren-Werkstatt, Tagebuch-Rückblick |
| **Eine Spalte** | alle übrigen Karten |

- **Halbierbar** ist eine Spalte nur, wenn beide Hälften beim selben Arbeitsschritt gebraucht werden, und nur ab 1280 × 720 px. Mehr als zwei Abschnitte gibt es nicht.
- **Ablage:** zweiter Abschnitt einer offenen, halbierbaren Spalte, neben dem Notebook-Editor ohne offene Leiste auch allein (ab 1080 px, unter 1280 px wird der Seitenbaum solange zur Schublade), neben Abschnitts-Chat und Ideen zusammen an der Stelle der Ideen, die danach zurückkommen, sonst oben rechts (`.ablage-hang`) ([docs/ablage.md](docs/ablage.md#wo-sie-steht)).
- **Was zurücktritt:** wird es dem Text neben einer Leiste zu eng, weicht für die Lektorat-Befunde zuerst der Seitenbaum; genügt das nicht, treten sie zurück wie die Leser-Kommentare und bleiben über einen Knopf am Text erreichbar ([lektorat-tuck.js](public/js/editor/lektorat-tuck.js)).
- **Neue Karte:** eine Spalte. Eine Leiste braucht einen Grund, warum man beides zugleich sehen muss.

**Ableitung an einem Ort:** wo Seitenbaum, Leisten und Ablage stehen, rechnet allein [window-layout.js](public/js/app/window-layout.js) aus (`asideLayout`, `treeMode`, rein und ohne DOM); Templates und Module lesen `layoutNow()` bzw. `sidebarState()` und setzen keine Bedingung selbst zusammen. Die Fensterbreiten dazu stehen in JS nur in [layout-mq.js](public/js/app/layout-mq.js) und gespiegelt in `$store.shell`. Alle Zustände: [aside-states.test.mjs](tests/unit/aside-states.test.mjs).

**Leiste der Hauptebene = ein Zustand:** Seiten-Chat, Ideen, Referenz, Kontinuität und «Abschnitt daneben» teilen sich die Leiste über das Root-Feld `asideSlot` (`'chat' | 'ideen' | 'reference' | 'kontinuitaet' | 'peek' | null`). `showChatCard`/`showIdeenCard`/`showReferenceCard` sind davon abgeleitete Getter/Setter ([app-root-getters.js](public/js/app/app-root-getters.js)); geöffnet wird über `_setAside(slot)` ([app-view/aside.js](public/js/app/app-view/aside.js)). Ob die Spalte steht, sagen `editorAsideOpen` / `kapitelAsideOpen`. Neue Leistenkarte: Eintrag in `ASIDE_MODULES` ([aside-modules.js](public/js/app/aside-modules.js): Karte, Partial, Menü, Kürzel, Fokus, Verhalten beim Abschnittswechsel, Rang gegenüber der Ablage) + Flag in `asideFlagDescriptors` + Partial-Host in index.html + `PANELS` in [usage-events.js](lib/usage-events.js) (gegated) + `.aside-split-aside` an der Karte — **keine** Karten-ID in einer Layout-Datei.

**Board-Chats = eigene Karte:** Plot-, Ideen- und Recherche-Chat sind je eine `.card.card--chat` neben ihrer Board-Karte; der Split ist die Scope-Wurzel (`x-data`, Sichtbarkeit) und das Vollbild-Element (`fullscreen-shell`, Board + Chat zusammen). Offen und «kurz gross» stehen je Board in `$store.shell.boardChats`, geschrieben nur über [board-chat.js](public/js/chat/board-chat.js). Die Feature-Klasse (`.plot-chat-card`, `.ideen-chat-card`, `.research-chat-card`) trägt nur Abweichungen.

Gegated: [tests/unit/aside-split-single-place.test.mjs](tests/unit/aside-split-single-place.test.mjs) — klebende Spalte mit Viewport-Deckel nur hier oder im Seitenbaum, `.aside-split*`-Geometrie nur in aside-split.css, keine Karten-IDs in `layout/`, Fensterbreiten und Leisten-Listen nur in ihrem Modul. Ausnahme mit Begründung: das Inhaltsverzeichnis des Bucheditors (eigenes Dreispalten-Raster).

### Row-Utility

**Use:** Flexbox-Wrapper für Button-Gruppen, Input-Reihen mit responsive Stacking.

```html
<div class="row">…</div>
```

CSS: [public/css/layout/utilities.css](public/css/layout/utilities.css). Auf Mobile (`max-width: 480px`) stapelt sich der Inhalt automatisch.

---

## Confirm-Dialog (Modal)

**Use:** Destruktive Aktionen bestätigen (Löschen, Reset, Trennen, Widerrufen) **und** „Verwerfen ungespeicherter Änderungen" (Editor-Cancel, Reload einer Card mit dirty State, Page-Wechsel mit ausstehenden Edits); dazu Hinweis mit nur OK und Texteingabe im Modal.

**Eine Instanz für die ganze App** — das `<dialog id="app-confirm-dialog">` in [index.html](public/index.html), gesteuert über drei Root-Methoden aus [app-chrome.js](public/js/app/app-chrome.js). Kein eigenes Bestätigungs-Markup pro Karte.

```js
if (!await $app.appConfirm({ message: t('x.confirmDelete', { name }), danger: true })) return;
await $app.appAlert({ message: t('x.done') });                         // nur OK
const name = await $app.appPrompt({ message, defaultValue, placeholder }); // null = Abbruch oder leer
const reason = await $app.appPrompt({ message, allowEmpty: true });        // '' = leer bestätigt, null = Abbruch
```

- `danger: true` bei allem, was Daten entfernt oder eine Verbindung trennt (roter Bestätigen-Knopf); ohne bei umkehrbaren Aktionen (Wiederherstellen, Abgleich starten).
- `confirmLabel`/`cancelLabel` optional (Default `common.confirm`/`common.cancel`); `message` immer als i18n-Key, **ohne** hart codierten Ersatztext dahinter.
- Aufrufende Methode ist `async`; aus Karten-Modulen `window.__app.appConfirm(…)` bzw. `$app.appConfirm(…)` im Template.

CSS: [public/css/components/confirm-dialog.css](public/css/components/confirm-dialog.css). Varianten `--primary` und `--danger`.

**Nie natives `confirm()`/`alert()`/`prompt()`:** es reisst Chrome auf macOS aus dem Vollbild-Space, blockiert den Event-Loop und sieht anders aus als jede andere Rückfrage. Einzige Ausnahme ist der Share-Reader (eigene SSR-Seite ohne Alpine und ohne diesen Dialog). Gegated: [tests/unit/app-confirm-single-place.test.mjs](tests/unit/app-confirm-single-place.test.mjs).

**Ergebnis:** `true` = bestätigt, `false` = Abbrechen-Knopf, `null` = Esc oder Klick daneben.

**Ausdrückliches Verwerfen im Formular** (Esc, Neu-Laden der Karte) — das Weggehen regelt [Ungespeicherte Eingaben](#ungespeicherte-eingaben) — läuft einheitlich über `appConfirm({ message, confirmLabel: t('edit.discardEdit'), danger: true })`. Beispiele: [editor/notebook/edit/lifecycle.js#cancelEdit](public/js/editor/notebook/edit/lifecycle.js), [figur-werkstatt/crud.js#discardDraftEdits](public/js/figur-werkstatt/crud.js) (Esc im Formular und Karten-Refresh). Pro Feature einen i18n-Key für die Frage (z. B. `edit.cancelConfirm`, `app.switchPageConfirm`, `werkstatt.confirmReload`); der Confirm-Button-Text bleibt der gemeinsame `edit.discardEdit` („Verwerfen" / „Discard").

---

## Danger-Zone (`.danger-zone`)

**Use:** unwiderrufliche Aktionen am Ende einer Karte sichtbar absetzen (Konto löschen, Buch löschen, Verlauf zurücksetzen, Restore). Nicht für „normale" Löschungen einzelner Listeneinträge — dort genügt der `--danger`-Icon-Button plus `appConfirm`.

**Markup:**
```html
<div class="danger-zone">
  <div class="danger-zone-title">
    <svg class="icon" aria-hidden="true"><use href="/icons.svg#alert-triangle"/></svg>
    <span x-text="$app.t('…')"></span>
  </div>
  <!-- mehrere Aktionen: je eine .danger-zone-section (Trennlinie kommt automatisch) -->
  <div class="danger-zone-row">
    <div class="danger-zone-text" x-text="$app.t('…')"></div>
    <div class="danger-zone-actions">
      <button type="button" class="danger-zone-btn" @click="…" :disabled="busy">…</button>
    </div>
  </div>
  <p class="card-form-error" x-show="err" x-text="err"></p>
</div>
```

CSS: [public/css/components/danger-zone.css](public/css/components/danger-zone.css). Farben aus den Fehler-Tokens (`--color-err-*`), **nicht** aus `--card-accent` — die Aussage ist „Achtung", nicht „gehört zu dieser Karte".

**Im Form-Grid einer Karte braucht der Block die volle Breite:** Wrapper `<div class="card-form-row card-form-row--full">`. Ohne den Modifier landet die labellose Zone in der 170px-Label-Spalte des `.card-form-row`-Rasters und läuft über deren Rand hinaus. Gilt genauso für jeden anderen labellosen Voll-Breite-Inhalt (z.B. die Versions-Fusszeile im Profil).

**Bestätigung ist Pflicht** und läuft über `appConfirm`/`appPrompt`, nie über native `confirm()`. Bei Aktionen, die nicht nur Daten einer Ansicht, sondern ein ganzes Konto oder Buch treffen, zwei Stufen: Warnung bestätigen, dann ein Wort tippen (`appPrompt`). Beispiel: [user-settings.js#deleteAccount](public/js/user-settings.js).

Konsumenten: Profil (Konto löschen, [user-settings.html](public/partials/user-settings.html)), Bucheinstellungen-Reiter «Gefahrenzone» ([book-settings-danger.html](public/partials/book-settings-danger.html) + [book-settings-merge.html](public/partials/book-settings-merge.html), mehrere `.danger-zone-section`), Admin-Backup (Restore, [admin-backup.html](public/partials/admin-backup.html)). Jedes Vorkommen nutzt ausschliesslich die generischen Klassen — keine feature-eigene Kopie.

---

## Modal-Shell (`modal`)

**Use:** ein selbst-tragendes Overlay-Panel (Tastenkürzel-Hilfe, Info-/Detail-Dialog), das nicht der geteilte Confirm-Dialog (`appConfirm`/`appPrompt`) und keine generische Bestätigung ist. Kapselt das überall gleiche `<dialog>`-Boilerplate: `showModal()`/`close()` an einen Boolean koppeln, ESC-Routing, Backdrop-Klick und Fokus-Restore. **Alle App-Modals nutzen das native `<dialog>` + `showModal()`** — Focus-Trap, Inert-Hintergrund und ESC kommen vom Browser (kein eigener Overlay-Div, kein selbstgebauter Focus-Trap; `window.confirm()` reisst Chrome auf macOS aus dem Vollbild-Space).

**Markup** ([public/js/modal.js](public/js/modal.js) — `x-data` liegt direkt auf dem `<dialog>`):
```html
<!-- A: Event-getriggert (Pattern wie book-create:open) -->
<dialog class="shortcuts-panel" x-data="modal({ openOn: 'shortcuts:open' })">
  <button @click="close()" …>×</button>
  …Inhalt (bare t() löst über die Scope-Vererbung zum Root auf)…
</dialog>

<!-- B: Flag-gesteuert (Parent koppelt seinen Boolean) -->
<dialog x-data="modal()" x-modelable="open" x-model="shortcutsOpen">…</dialog>
```

**Regeln:**
- Panel-CSS bleibt beim Konsumenten (eigene `.*-panel`-Klasse + `::backdrop`). Das Primitiv liefert nur Verhalten, kein Styling.
- **`margin: auto` ist Pflicht in jeder Panel-Klasse** — der globale Reset ([layout/base.css](public/css/layout/base.css), `* { margin: 0 }`) schlägt die UA-Regel `dialog { margin: auto }`, und ein `showModal()`-Dialog mit `margin: 0` klebt bei `inset: 0` in der linken oberen Ecke statt in der Bildmitte. Nicht per `dialog { … }`-Regel global reparieren (das Primitiv liefert kein Styling); die Zeile gehört in jede `.*-dialog`/`.*-panel`-Klasse — so wie in `.confirm-dialog`, `.book-create-dialog` und `.dialog-shell` (Dialog-Hülle, deckt alle dreiteiligen Dialoge ab).
- Öffnen: entweder `openOn`-Event (`window.dispatchEvent(new CustomEvent('…'))`) **oder** den per `x-model` gekoppelten Boolean auf `true` setzen. Schliessen: `close()` (oder Flag `false`). ESC/Backdrop schliessen automatisch (per `dismissable: false` abschaltbar, z. B. während eines Submits via `setDismissable(false)`).
- Backdrop-Klick erkennt `event.target === <dialog>` — der Panel-Inhalt sollte ein Kind sein, nicht das `<dialog>` selbst stylen.
- Für Dialoge mit **eigener Karten-Logik** (book-create) bleibt die Karten-`x-data` auf dem `<dialog>`; sie steuern `showModal()/close()` weiter selbst — das Primitiv ist für **präsentative** Modals.
- **Dialog INNERHALB eines Karten-Scopes** (Revisions-Viewer): kein `modal()`, sondern `x-ref` + `showModal()` aus einer Karten-Methode, `@close` als **einziger** Aufräum-Punkt (ESC, Backdrop und Button laufen alle über `dlg.close()`). So bleibt ein einzelnes Feld die SSoT dafür, welcher Eintrag offen ist, statt Boolean + ID parallel zu führen. Referenz: [page-revisions-viewer.html](public/partials/page-revisions-viewer.html) (+ [page-revisions/viewer.js](public/js/cards/page-revisions/viewer.js)). Pflicht dabei: den Dialog schliessen, wenn die Karte zugeht (`$watch` auf den Show-Flag) — ein offenes Dialog hält das Dokument inert, auch wenn die Karte darunter `display:none` ist.
- **Verschachtelte Dialoge sind erlaubt und funktionieren:** `appConfirm` ist selbst ein `<dialog>` und landet im Top-Layer **über** einem bereits offenen — Löschen/Entfernen darf also aus einer Detailansicht heraus bestätigt werden. Ein z-index-basiertes Overlay dagegen läge hinter dem `::backdrop`.
- Nicht für Bestätigungen/Prompts: dort `appConfirm`/`appPrompt`/`appAlert` (siehe „Confirm-Dialog").

**Schliess-Gesten: ein Kern für jedes `<dialog>`.** Esc und Klick daneben laufen bei **jedem** nativen Dialog über `bindDialogDismiss` ([modal.js](public/js/modal.js)): Esc unterdrückt den Browser-Default und meldet sich beim Aufrufer; Klick daneben zählt nur, wenn der Zeiger auf dem Backdrop **gedrückt und losgelassen** wurde — eine Textauswahl im Dialog, die neben ihm endet, verwirft nichts. Zwei Zugänge:
- präsentativ: `x-data="modal(…)"` (bringt den Kern mit),
- eigene Karten-Logik (Confirm, Buch anlegen, Editor-Dialoge, Revisions-Viewer): `<dialog x-ref="…" x-dialog-dismiss="requestClose()">`. Der Ausdruck entscheidet selbst, ob geschlossen wird (Busy-Guard `cancelCreateBook`, Dirty-Rückfrage `requestDialogClose(kind)`) und schliesst per `dlg.close()`.

Kein `@cancel`, kein `@keydown.escape`, keine `$event.target === $el`-Prüfung am `<dialog>`, kein eigener `cancel`-Listener im JS. Das × im Dialogkopf ist `icon-btn icon-btn--ghost` wie bei jedem Panel (siehe „Panel schliessen"). Overlays, die kein `<dialog>` sein können (Palette, Konflikt-Dialoge, Fassungs-Leser), nehmen `x-trap` (siehe „Overlay-Focus-Trap"). Gegated: [dialog-dismiss-single-place.test.mjs](tests/unit/dialog-dismiss-single-place.test.mjs) (Ausnahme mit Grund: Offline-Rettung, stabilisiertes Modul).

**Beispiele:** [shortcuts.html](public/partials/shortcuts.html) (Variante A/B kombiniert: `x-model="shortcutsOpen"`, `?`-Hotkey togglet den Root-Flag).

---

## Dialog-Hülle (`.dialog-shell`)

**Use:** jedes native `<dialog>` mit Kopfzeile, Inhalt und Aktionsleiste (Blog-Push, Blog-Konflikt, Blog-Daten, Diagramm, Tabelle, Bild, Revisions-Viewer, Anschreiben). Eine Optik für alle: Fläche `--color-surface`, Ecken `--radius-md`, Kopf und Fuss mit Trennlinie und gleichen Abständen, Titel `.card-title` (optional mit `.card-eyebrow` darüber), × als `icon-btn icon-btn--ghost`, Knöpfe `.confirm-dialog-btn`. Auf schmalen Schirmen randlos in voller Breite. Das Verhalten (Öffnen, Esc, Klick daneben) kommt weiter aus `modal()` bzw. `x-dialog-dismiss` (siehe „Modal-Shell").

```html
<dialog class="dialog-shell xyz-dialog" x-data="modal()" …>
  <div class="dialog-shell__inner">
    <div class="dialog-shell__head">
      <div class="dialog-shell__titles">                 <!-- nur mit Eyebrow -->
        <span class="card-eyebrow" x-text="…"></span>
        <span class="card-title" x-text="…"></span>
      </div>
      <button type="button" class="icon-btn icon-btn--ghost" @click="close()" …><svg class="icon"><use href="/icons.svg#x"/></svg></button>
    </div>
    <div class="dialog-shell__body">…</div>              <!-- oder eigener Werkzeug-Rumpf -->
    <div class="dialog-shell__actions confirm-dialog-actions">
      <button class="confirm-dialog-btn confirm-dialog-btn--danger">…</button>
      <span class="dialog-shell__spacer"></span>
      <button class="confirm-dialog-btn confirm-dialog-btn--cancel">…</button>
      <button class="confirm-dialog-btn confirm-dialog-btn--primary">…</button>
    </div>
  </div>
</dialog>
```

**Regeln:**
- Der Konsument setzt nur die Breite (`.xyz-dialog { --dlg-width: min(1100px, …); }`, optional `--dlg-max-width`) und gestaltet den Inhalt seines Rumpfs. Hintergrund, Rahmen, Ecken, Schatten, `margin` und `::backdrop` auf der Dialog-Klasse stehen nur in [components/dialog-shell.css](public/css/components/dialog-shell.css).
- `.dialog-shell__body` ist der Rumpf für Formular- und Text-Dialoge (scrollt, Abstand `--space-lg`, erster `.card-form-section-divider` ohne Oberlinie). Werkzeug-Dialoge (Diagramm, Tabelle, Bild, Konflikt-Diff, Revisions-Viewer) bringen einen eigenen Rumpf mit.
- Ein Fuss mit Gruppen (Revisions-Viewer: Blättern links, Aktionen rechts) trägt `dialog-shell__actions` ohne `confirm-dialog-actions` und legt die Gruppen selbst an; die Knöpfe bleiben `.confirm-dialog-btn`.
- **Ohne Hülle** und begründet in der Allowlist des Gates: Confirm-Dialog und Buch-anlegen (kompakt, ohne Kopf-/Fusslinie), Tastenkürzel-Overlay, Komplett-Umfang und Offline-Rettung (stabilisierte Module).

Gegated: [dialog-shell-single-place.test.mjs](tests/unit/dialog-shell-single-place.test.mjs).

---

## Overlay-Focus-Trap (`x-trap`)

**Use:** Ein Overlay, das **kein** natives `<dialog>` sein kann (weil es in eine Vollbild-Karte teleportiert wird oder im Top-Layer mit `showModal()` kollidieren würde), aber den Bildschirm blockiert. Erste Wahl bleibt `<dialog>` + `showModal()` — Trap, Inert-Hintergrund und ESC kommen dort vom Browser (siehe „Modal-Shell"). `x-trap` ist der Ersatz für die Fälle, in denen das nicht geht.

```html
<div class="palette-overlay" x-show="paletteOpen" x-cloak
     x-trap.inert="paletteOpen">…</div>
```

**Modifier-Wahl:**
- **`.inert` immer** — blendet alle Geschwister bis zum Body per `aria-hidden` aus. Ohne das liest ein Screenreader die Seite hinter dem Overlay weiter vor. (Setzt **kein** `inert`-Attribut, blockiert also keine Klicks.)
- **`.noscroll` nur, wenn die Komponente den Hintergrund nicht schon selbst festhält.** Palette und Fassungs-Reader nutzen die Projekt-Konvention `body.<name>-open { overflow: hidden; overscroll-behavior: contain }` — dort **kein** `.noscroll`, sonst zwei Mechanismen für dieselbe Sache. Wo es genutzt wird, ist es sprungfrei: `html` trägt `scrollbar-gutter: stable` ([base.css](public/css/layout/base.css)), deshalb setzt das Plugin nur `overflow: hidden` und kompensiert keine Scrollbar-Breite.
- **`.noautofocus.noreturn`**, wenn die Komponente Fokus und Restore selbst fährt (Palette: sie merkt sich das Rückkehr-Ziel **vor** dem Fokussieren ihres Suchfelds; der Trap aktiviert 15 ms später und würde als Ziel das Suchfeld selbst sehen). Sonst weglassen — dann erledigt der Trap beides.

**Nicht auf nicht-blockierende Leisten.** Die Find-Leisten in Notebook- und Bucheditor liegen über dem Text, aber man klickt aus ihnen heraus ins Manuskript. focus-trap holt den Fokus in seinem `focusin`-Handler bedingungslos zurück (`allowOutsideClick` erlaubt nur den Klick, nicht den Fokuswechsel) — der Cursor käme nie im Text an. Dort bleibt der reine Tab-Zyklus `trapFocus($event, $el)` aus [editor/shortcuts.js](public/js/editor/shortcuts.js).

**Beispiele:** [palette.html](public/partials/palette.html), [conflict-resolution.html](public/partials/conflict-resolution.html) (`.inert.noscroll`, Trap fährt auch Autofokus + Restore), [snapshots-reader.html](public/partials/snapshots-reader.html), Seitenbaum-Schublade in [index.html](public/index.html) (`.inert.noscroll`, siehe „Zwei-Spalten").

---

## Skeleton-Loader

**Use:** Während Daten laden — verhindert CLS (Layout-Shift), zeigt Strukturhinweis.

**Listen und Kachel-Raster** — ausschliesslich über die Direktive `x-skeleton` ([skeleton.js](public/js/skeleton.js)); sie rendert Zeilen bzw. Kacheln selbst, das Element bleibt leer:
```html
<!-- Liste: n Zeilen (Anker/Titel/Meta), Karten-Akzent optional -->
<div x-show="cardLoading && items.length === 0" x-skeleton="6" class="entity-list--accented" x-cloak></div>
<!-- Kachel-Raster: n .overview-tile-Platzhalter als Grid-Items des umgebenden .overview-grid -->
<div x-show="cardLoading && !kdHeat" x-skeleton.tiles="3"></div>
```
- **Wann:** solange der erste Datensatz unterwegs ist (`… && liste leer`), nicht bei jedem Nachladen über vorhandenem Inhalt.
- **Flag:** immer `cardLoading` aus `setupCardLifecycle` (vom Helper gesetzt, solange Einblenden/Buchwechsel/Refresh laden — [docs/state-modell.md](docs/state-modell.md)); kein eigenes `xxxLoading` fürs Laden der Liste daneben. Job-Flags (`figurenLoading`, `kontinuitaetLoading`: ein KI-Lauf ist aktiv) sind etwas anderes und bleiben — das Skelett darf sie zusätzlich lesen, wenn ein Lauf ohne Ergebnis Platzhalter zeigen soll.
- **Leerzustand wartet:** der `.card-empty` daneben trägt `&& !cardLoading && !cardLoadFailed` (bzw. das Fetch-Flag), sonst blitzt „noch nichts da" samt CTA auf, solange der Fetch läuft.
- **Mehrere Antworten, ein Inhalt:** hängen Spalten oder Werte an mehreren Requests, wartet der Inhalt auf alle (Bereit-Methode der Karte, ein `<template x-if>` um Hinweise und Tabelle; Muster `figurenAlterBereit` in [figuren-tab-daten.js](public/js/book/figuren-tab-daten.js)). Ein gescheiterter Request zählt als beantwortet. **Why:** eine Spalte, die nach dem ersten Bild dazukommt, verteilt die ganze Tabelle neu.
- **Jedes Daten-Laden, nicht nur Listen:** Formulare (Einstellungen, Admin-Reiter), Popover-Listen (Querverweis-/Zitat-Suche, Verknüpfen-Picker), Detail-Listen (Fundstellen), Bucheditor-Stream — das Skelett steht an der Stelle des Inhalts. **Kein Lade-Text** („Wird geladen …", „X wird geladen …"); die Anzahl Zeilen folgt grob dem erwarteten Inhalt (Popover 3, Liste 4–6, Stream 8). `role="status"` + `aria-label` (`common.loading`) setzt die Direktive.
- **Verzögert sichtbar:** Zeilen und Kacheln blenden erst nach 150 ms ein (`skeleton-appear` in [entity-list.css](public/css/entities/entity-list.css)); der Platz steht ab dem ersten Frame. Ein schneller Ladevorgang (lokal, Cache) ist fertig, bevor das Skelett erscheint, statt es für ein, zwei Frames aufblitzen zu lassen. Keine eigene Verzögerung je Karte daneben.
- **«Mehr laden»-Knopf:** festes Label + `<span class="spinner" x-show="loadingMore">` davor, `:disabled`/`:aria-busy` — das Label wechselt nicht auf „Lädt …".
- **Kein Daten-Laden** und deshalb Text mit eigenem Verb: laufende Vorgänge (KI-Job-Status, „Suche läuft …", „KI sucht …", Uploads, Vergleich berechnen).
- Gegated: [skeleton-single-place.test.mjs](tests/unit/skeleton-single-place.test.mjs) — kein handgeschriebenes `.entity-skeleton-row`/`.skeleton-tile` in Partials, kein `x-text` mit `common.loading`/`*.loading`-Key ausserhalb der benannten Vorgänge.

**Chat** (mehrzeiliges Schimmer-Pattern):
- `.chat-skeleton-wrapper` + `.chat-skeleton-line`
- Animation `@keyframes skeleton-shimmer` in [public/css/chat.css](public/css/chat.css).

**Seiteninhalt** (Notebook-Editor Read-Modus, Prosa-Schimmer): `.page-content-skeleton` + n× `.page-content-skeleton__line` (`x-for="i in 8"`). Sitzt anstelle der `.page-content-view`, solange `pageContentLoading && !renderedPageHtml` — verhindert die blanke Fläche bei langsamem Netz / kaltem SW-Cache (ein langsamer Seiten-Load liest sonst wie „Inhalt weg"). An dieselbe Lesebreite ausgerichtet. CSS: [page/page-content-skeleton.css](public/css/page/page-content-skeleton.css).

Kein Skeleton ohne Shimmer-Animation. CSS-File-Referenzen: [entity-list.css](public/css/entities/entity-list.css) (Zeilen + Kacheln), [chat.css](public/css/chat.css), [page-content-skeleton.css](public/css/page/page-content-skeleton.css).

---

## Karten-Toolbar (`.card-toolbar`)

**Use:** Aktionszeile im Karten-**Body** (nicht im Header): Anlege-/Import-Buttons, danach optional eine eingebettete Filterleiste. Abgrenzung: `.card-actions` ist die Icon-Leiste im Header.

**Markup:**
```html
<div class="card-toolbar">
  <button type="button" class="btn-compact">
    <svg class="icon" aria-hidden="true"><use href="/icons.svg#plus"/></svg>
    <span x-text="$app.t('xxx.new')"></span>
  </button>
  <div class="filter-bar filter-bar--inline">…</div>
</div>
```

`.card-toolbar` ([card-form/card-shell.css](public/css/components/card-form/card-shell.css)) setzt Flex + `flex-wrap` + `gap: --space-sm` + `align-items: center` + `margin-bottom: --card-gap-section` und richtet enthaltene `.btn-compact` inkl. `1em`-Icon aus. **Kein Nachbau pro Karte** — die Zeile mischt Buttons mit Compact-Controls, deren gemeinsame Mittellinie an genau diesen Werten hängt.

**Nicht darauf umstellen:** Toolbars mit bewusst eigener Geometrie — `.organizer-toolbar` (`nowrap`), `.figuren-graph-toolbar` (`space-between`), `.motiv-toolbar` (`padding` statt `margin`), `.page-editor-toolbar`/`.edit-bubble-toolbar` (Editor-Chrome).

**Mobile:** karten-eigene Abweichungen über die Akzent-Klasse der Karte scopen (`.card--sources .card-toolbar .btn-compact { width: 100% }`), nicht durch eine zweite Toolbar-Klasse.

**Konsumenten:** [sources.html](public/partials/sources.html), [recherche.html](public/partials/recherche.html).

---

## Filter-Bar (Listenfilter)

**Use:** Such-/Filtereingaben oberhalb von `.entity-list`-Listen.

**Markup:**
```html
<div class="filter-bar">
  <span class="filter-search-wrap">
    <input data-hotkey="filterSearch" class="filter-search-input" type="text" :placeholder="$app.t('common.search')" :aria-label="$app.t('common.search')" x-model="filterText">
    <button type="button" class="search-clear--icon" x-show="filterText" @click="filterText=''"
            :aria-label="$app.t('search.clear')" :data-tip="$app.t('search.clear')">
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#x"/></svg>
    </button>
  </span>
  <span class="filter-count" x-text="filteredItems.length + ' / ' + items.length"></span>
</div>
```

Das Suchfeld sitzt in einem `.filter-search-wrap` (position:relative) zusammen mit dem
Clear-X. `.search-clear--icon` ist der wiederverwendbare X-Button (aus [search.css](public/css/search.css),
geteilt mit der Seitenbaum-Page-Suche) — nur sichtbar (`x-show`), wenn das Suchfeld befüllt ist.

**Jedes Suchfeld, das eine Liste filtert, ist dieses Markup** — auch ein einzelnes Feld ohne
weitere Filter (Hilfe, Wörterbuch, O-Töne, Chat-Verlauf). Steht die Suche in einer Kopfzeile
neben Titel/Knöpfen, ist sie eine eingebettete `.filter-bar--inline` (Muster: Bibliotheks-Picker
der Quellen). Immer `type="text"`, nie `type="search"` (der Browser zeichnete ein zweites X);
Feature-CSS setzt am Feld höchstens Breite/Flex. Die globale Suche (`.search-q`) und die
Navigationssuche (`.search-affix` + `.page-search`, Seitenbaum, Buchorganizer) sind eigene
Muster. Gegated: [filter-search-single-place.test.mjs](tests/unit/filter-search-single-place.test.mjs).

**Mit Suchtext steht der beste Treffer zuerst** ([search-rank.js](public/js/search-rank.js)#`rankByQuery`): erst Treffer
im Namen, dann in den Nebenfeldern; darin ganzes Feld vor ganzem Wort, Wortanfang und Wortmitte. Die Karte
nennt nur ihre Feldgruppen. Die gewählte Sortierung ordnet gleich gute Treffer und gilt allein, sobald das
Feld leer ist; gemerkt wird nichts. Gruppen (Kapitel, Kategorie, Thema) folgen ihrem besten Treffer, ein
Schauplatz-Ast ebenso. Eine `sortableTable` bekommt dafür `query: () => <suchtext>`. **Nicht**, wo die
Reihenfolge selbst die Aussage ist: Ereignisse, O-Töne, Rückblicke, Chat-Verlauf, Ablage (Zeit),
Seitenbaum und Buchorganizer (Buchfolge), Boards (Spalten von Hand). Gegated: [search-rank.test.mjs](tests/unit/search-rank.test.mjs).

**⌘/Strg+F springt ins Suchfeld der offenen Karte** ([filter-search-hotkey.js](public/js/filter-search-hotkey.js)):
das Feld trägt `data-hotkey="filterSearch"`, mehr braucht eine neue Karte nicht. Genommen wird das
sichtbare Feld, das dem Fokus am nächsten liegt, sonst das erste. Steht der Fokus schon darin, ist
keines sichtbar oder ein `<dialog>` offen, öffnet die Suche des Browsers. In Notebook-, Focus- und
Bucheditor gehört das Kürzel deren Suchleiste, auch für die Panels daneben (Ablage, Referenz).
**Esc leert das gefüllte Suchfeld** (dieselbe Datei, auch in diesen Panels) über dessen Lösch-X, der
Fokus bleibt im Feld; erst im leeren Feld wirkt Esc auf die Umgebung. Kein eigener Esc-Handler am Feld.
Gegated: [filter-search-hotkey.test.mjs](tests/unit/filter-search-hotkey.test.mjs).

**Bausteine** (CSS in [card-blocks.css](public/css/components/card-form/card-blocks.css), frei kombinierbar):

| Klasse | Wirkung | Wann |
|---|---|---|
| `.filter-bar` | Eigenständige Filterzeile über der Liste, mit Unterrand als Abschluss | Default — direktes Kind der Karte |
| `.filter-bar--inline` | Nimmt das Standalone-Chrome zurück (kein Unterrand/`padding-bottom`/`margin-bottom`) + `flex: 1 1 auto` — passt die Leiste nicht neben die Knöpfe, bricht sie als ganze Zeile darunter um und füllt sie | Leiste sitzt in einer `.card-toolbar` neben Buttons |
| `.filter-search-input--wide` | In `.filter-bar--inline`: Suchfeld nimmt den freien Platz der Leiste, Mindestbreite 12rem am `.filter-search-wrap` (bricht unter die Toolbar-Knöpfe statt sich daneben zu quetschen) | Nur in `--inline` nötig — in der eigenständigen `.filter-bar` nimmt das Suchfeld **immer** den freien Platz der Zeile, Basis 12rem, umbrechend |
| `<!-- @include view-menu -->` | Knopf «Ansicht» mit Zahl der Abweichungen, Schalter im Dropdown (siehe „Ansichts-Menü") | Schalter des Arbeitsmodus (Archiv einblenden, Erledigtes ausblenden, Dichte) — nie als Checkbox in der Leiste |
| `.filter-count` | Trefferzähler, per `margin-left: auto` ans rechte Ende | Optional, immer letztes Kind |

**`.filter-bar--inline` ist Pflicht in einer Toolbar-Zeile.** Ohne den Modifier zählen die 10 px `padding-bottom` + 1 px Unterrand der Standalone-Variante bei `align-items: center` zur Box-Höhe: alle Controls sitzen ~5,5 px über der Mittellinie der Buttons daneben, und die Trennlinie läuft nur unter dem Filter-Teil der Zeile. Konsumenten: [sources.html](public/partials/sources.html), [recherche.html](public/partials/recherche.html).

**Severity-/Wertungs-Filter:** generisches `.tabs` / `.tabs-btn` (siehe Tabs-Sektion oben). Kein eigenes Filter-Pattern. Beispiele: [public/partials/kontinuitaet.html](public/partials/kontinuitaet.html), [public/partials/szenen.html](public/partials/szenen.html).

**Kapitel-/Kategorie-Filter:** Compact-Combobox (`x-data="combobox(...)"`, rendert `.combobox-wrap--compact`). Beispiele: [public/partials/world-facts.html](public/partials/world-facts.html), [public/partials/songs.html](public/partials/songs.html).

**Höhen-Invariante (Pflicht):** Alle Controls in einer `.filter-bar` — Suchfeld (`.filter-search-input`), Compact-Combobox (`.combobox-wrap--compact`), Tabs (`.tabs` / `.tabs-btn`) und Filter-Chip (`.filter-chip`) — rendern auf **identischer Höhe** (~26.8px). Sie teilen font-size 12px (`--font-size-mini` / `--size-compact-font-size`), vertikales Padding 4px (`--space-xs` / `--size-compact-padding`), 0.5px-Border **und** `line-height: 1.4`. Die Angleichung lebt in [public/css/entities/entity-list.css](public/css/entities/entity-list.css) und greift automatisch für alle Filter-Bars. **Spezifitäts-Falle:** Das Suchfeld ist ein `<input type="text">` und wird daher von der generischen Form-Regel `input[type=text]` (card-form.css, Spezifität 0,1,1) getroffen — eine nackte `.filter-search-input`-Klasse (0,1,0) verliert dagegen und das Feld käme in Default-Grösse (14px/8px → höher als die Combobox). Darum ist die Compact-Regel als `.filter-bar .filter-search-input` (0,2,0) gescoped. Combobox-Trigger und Tabs-Button sind `<button>`, von der Input-Regel nicht betroffen, brauchen aber explizites `line-height: 1.4` (sonst geerbtes `normal` ~1.2 → niedriger). **Neuer Control-Typ in einer Filter-Bar** → dieselben 4 Werte (Font/Padding/Border/line-height) treffen und auf genügend Spezifität achten, sonst sitzt er höher/tiefer als die Nachbarn.

**Mittellinien-Invariante (Pflicht, gilt für jede zentrierte Zeile):** Ein Control in einer Zeile mit `align-items: center` darf **keine einseitige vertikale Margin** tragen. Flex zentriert die **Aussen**box; eine Margin nur unten (oder nur oben) kippt die sichtbare Box um die halbe Margin gegen die Mittellinie der Nachbarn — bei 6px also 3px, genug um als „nicht zentriert" aufzufallen, und ohne Messen nicht als Margin erkennbar. Betrifft vor allem `<label>`: die globale `label`-Regel ([card-form/form-elements.css](public/css/components/card-form/form-elements.css)) trägt deshalb **bewusst kein `margin-bottom`** — vertikale Abstände zwischen Label und Feld kommen ausschliesslich aus dem `gap` des Containers (`.form-stack`, `.card-form-row`, `.form-inline`, `.setting-field`, `.admin-logs-filter`). Braucht ein Label als Block-Überschrift Abstand nach unten (Container ohne `gap`), setzt das seine eigene Klasse lokal — Muster: `.book-export-migration > .book-export-scope-label`. Gegated: [tests/unit/label-margin-drift.test.mjs](tests/unit/label-margin-drift.test.mjs). Dieselbe Falle bei `padding`: `.card-form-label` trägt `padding-top` für das zweispaltige `.card-form-row`-Raster (`align-items: start`); wird dieselbe Klasse in einer zentrierten Zeile wiederverwendet, bekommt das Label den Modifier `.card-form-label--inline` (setzt `padding-top: 0`) — keine eigene Feature-Regel dafür.

---

## Heatmap-Visualisierung

**Use:** Tabellarische Datenintensitäts-Darstellung (Stil-Heatmap, Fehler-Heatmap, Motiv-Kapitel-Verlaufsband).

**Klassen** [public/css/analysis/heatmap.css](public/css/analysis/heatmap.css):
- `.heatmap-wrap` — Container
- `.heatmap-legend` — Skala oberhalb
- `.heatmap-scroll` — horizontaler Scroll-Container
- `.heatmap-table` — Tabelle mit sticky `thead`
- `.heatmap-rowhead` — sticky linke Spalte
- `.heatmap-cell--tinted` (grün→rot über `--heatmap-t`, Teilabdeckung blasst über `--heatmap-opacity` nur den Hintergrund ab, nie die Zahl) / `--primary` (richtungslose Metrik); beide gedeckelt über `--heatmap-fill-*` je Theme, damit die Zahl ≥ 4.5:1 bleibt — `--heatmap-t` läuft immer 0–100 %, kein eigener Deckel in Karte oder JS / `--neutral` / `--lowdata` (zu wenig Text für einen Vergleich: graue Zahl, keine Farbe) / `--empty` (ungeprüft, schraffiert)
- `.heatmap-cell--clickable` / `--active` — interaktiv
- `.heatmap-total-row` — Summenzeile im `<tfoot>` (Fehler-Heatmap: ganzes Buch)

**Zellen werden vorberechnet, nicht im Template gerechnet:** eine pure `build…Rows`-Funktion ([fehler-heatmap.js](public/js/book/fehler-heatmap.js)#`buildFehlerRows`, [stil-heatmap.js](public/js/book/stil-heatmap.js)#`buildStilRows`) liefert pro Zelle Text, Klasse, CSS-Variablen und Klickbarkeit; die Karte memoisiert sie über Datenstand + Locale. Die Min/Max-Skala ist eine Eigenschaft der ganzen Spalte — pro Zelle gerechnet wird ein Render O(Kapitel²). Kapitel unter `HEATMAP_MIN_WORDS` bleiben aus der Skala (`--lowdata`), ausser weniger als zwei Kapitel erreichen die Schwelle.

**Cluster-Header** (Fehler-Heatmap, > 10 Spalten): zweistufiger `<thead>`. Erste Zeile `.heatmap-cluster-row` rendert pro Cluster ein `<th class="heatmap-cluster-head" :colspan="N">` mit Cluster-Label (uppercase, klein, getrackt). Zweite Zeile rendert pro Typ ein `<th>` mit Typ-Label. Spalten an Cluster-Grenzen tragen `.heatmap-cluster-start` (linker Border in Typen-Reihe, Body **und** Summenzeile) — Trennlinie zwischen Clustern. SSoT: `FEHLER_CLUSTERS`-Array in [public/js/book/fehler-heatmap.js](public/js/book/fehler-heatmap.js); Reihenfolge der Spalten = Reihenfolge im Cluster-Array. `fehlerHeatmapIsClusterStart(idx)` liefert die Trennlinien-Klasse.

**Detail-Drawer** unter Tabelle: `.heatmap-detail` mit `.heatmap-detail-list`/`-page`/`-token-groups`. Klick auf eine Zelle klappt ihn auf; die Zelle trägt dann `.heatmap-cell--active`. **`--clickable` und der Klick-Handler hängen am selben Prädikat** — eine Zelle ohne auflösbaren Inhalt bekommt weder Klick-Cursor noch Tab-Stopp, sonst verspricht die Optik mehr, als der Klick einlöst. Für die Tastatur reicht `.internal-link` (globale Delegation), kein eigenes `tabindex`/`keydown` pro Zelle. Nutzer: Fehler-Heatmap (Befunde je Kapitel × Fehlertyp), Motiv-Verlaufsband (Fundstellen je Motiv × Kapitel).

**Mode-Toggle innerhalb Heatmaps:** `.tabs` + `.tabs-btn` + `--active`. Identisch zur generischen Tabs-Sektion oben — kein eigenes Heatmap-Pattern, einfach `.tabs` wiederverwenden.

---

## Jahr×Monat-Heatmap

**Use:** Jahre als Zeilen × 12 Monate + Jahres-Spalte, Dichte nach einer Monats-Kennzahl (Tagebuch-Eintragszahl) und darüber ein Status je Zeitraum (Rückblick vorhanden/veraltet). Zwei Konsumenten: **Rückblick-Karte** (Kalender der Leiste, interaktiv) und **Buch-Übersicht** (Rückblick-Abdeckungs-Tile); die Verlauf-Matrix der Rückblick-Karte nutzt nur die Stufen-Zellen.

**Zwei Aussagen, zwei Farbsysteme:** Dichte in einer neutralen Stufenfarbe (`--ymheat-level`, Default Textfarbe → Grau; Level 0 = hohle Zelle), der Status als volle Akzentfläche mit Häkchen (`--has`) bzw. «!» und gestricheltem Warnrahmen (`--stale`). Der Status schlägt die Stufe. **Why:** liegen Dichte und Status in derselben Farbe, verschwindet der Status auf dichten Zellen; im Darkmode liegen aufgehellter Karten-Akzent, Warnfarbe und eine dichte Akzent-Stufe zudem so nah, dass nur die Form (Fläche, Häkchen, «!», Strichelung) trennt.

**Klassen** [public/css/components/year-month-heatmap.css](public/css/components/year-month-heatmap.css) (`@layer components`):
- `.ymheat` — Wrapper, `container-type: inline-size` (self-containing → `@container`-Breakpoints greifen in jedem Slot). Akzent über `--ymheat-accent` (Default `var(--color-accent)`; Konsument setzt ggf. die Karten-Hue). Höhe via `--ymheat-max` (Default `320px`).
- `.ymheat-scroll` / `.ymheat-grid` / `.ymheat-row` / `.ymheat-row--head` (sticky Monats-Kopf) / `.ymheat-corner` / `.ymheat-month-label`
- `.ymheat-summary` — Zählzeile über dem Raster («18 von 203 Monaten mit Rückblick», `monthsWithRueckblick`/`monthsWithEntries` aus `buildYmHeatRows`).
- `.ymheat-gap` — eine Zeile für eine leere Spanne von mehr als drei Jahren («keine Einträge»; Zeile mit `gap: { from, to }` und leeren `cells`). **Why:** ein vertipptes Jahr im Namen eines Abschnitts zöge das Raster sonst auf Hunderte leerer Zeilen.
- `.ymheat-year` (+ `--active`) — Jahres-Label links, reiner Text; gewählt wird das Jahr über seine Zelle.
- `.ymheat-cell` — Zelle (Monat, mit `--year` die Jahres-Spalte; Kopf `.ymheat-month-label--year`). `--lvl0..4` (Dichte, neutrale Stufen), `--has` (Akzentfläche + Häkchen), `--stale` (dazu «!» + gestrichelter Warnrahmen — `stale` aus der Coverage), `--current` (Strich unter der Zelle = aktueller Monat, TZ-aware), `--active` (Auswahl-Ring rundum), `:disabled` (leere Zellen — nur der interaktive Konsument setzt es). Klassen ausschliesslich über `ymHeatCellClass(cell, activeKey?)`.
- `.ymheat-legend` / `.ymheat-legend-label` — Skala + Marker-Legende (kleine `.ymheat-cell`-Swatches).

**Math:** [public/js/book/ymheatmap.js](public/js/book/ymheatmap.js) — `buildYmHeatRows(coverage)` baut die Zeilen aus der serverseitigen Rückblick-Coverage (`GET /history/rueckblick-coverage`), je Zeile `cells` = 12 Monate + `yearCell` in derselben Form (`:key` ist `yearKey`); darunter `quartileLevelFor(counts)` (Quartil-Bucketing der positiven Monatswerte → Level 0..4, analog `overviewStreakHeatmap`) + `currentMonthKey()` (aktueller Monat `YYYY-MM`, TZ-aware). Beide Konsumenten (`rueckblickCalendar` in [rueckblick-calendar.js](public/js/book/rueckblick-calendar.js), `_computeRueckblickHeatmap` in [book-overview/diary.js](public/js/book-overview/diary.js)) rufen `buildYmHeatRows` auf derselben Coverage — sie zählen und färben darum identisch. Test: [tests/unit/ymheatmap.test.mjs](tests/unit/ymheatmap.test.mjs), [tests/unit/rueckblick-heatmap.test.mjs](tests/unit/rueckblick-heatmap.test.mjs).

**A11y:** Jede Zell- und Jahres-`<button>` trägt neben `:data-tip` ein `:aria-label` mit derselben beschreibenden Zeichenkette — sonst haben die textlosen Monatszellen keinen zugänglichen Namen.

---

## Tree (Seitenbaum-Navigation)

**Use:** Hierarchische Buch-/Kapitel-/Seiten-Navigation im Seitenbaum.

**Klassen** [public/css/page/tree-history.css](public/css/page/tree-history.css):
- `.tree-chapter` / `.tree-chapter-header` / `.tree-chapter-header--active`
- `.tree-chapter-meta` — Counter rechts
- `.history-chevron` / `.history-chevron.open` — wiederverwendetes Rotations-Pattern (0° → 90°)
- `.tree-chapter-pages::before` — visuelle Guide-Linie zu Children

Nur im Seitenbaum verwendet. Bei neuer hierarchischer Liste: erst prüfen, ob die Tree-Klassen passen.

---

## Zeitgrafik (Ereignisse)

**Use:** die datierten Ereignisse eines Buchs als Übersicht über der Ereignis-Liste, in zwei Ansichten desselben gefilterten Bestands (Umschalter `.tabs`, gemerkt je Gerät). Ein Punkt wählt aus und lässt die Grafik stehen; der separate Knopf «In Liste zeigen» führt zum Listeneintrag. Die Liste bleibt der Detail-Leser.

| Ansicht | Waagrecht | Senkrecht | Beantwortet |
|---|---|---|---|
| **Figurenspuren** ([spuren.js](public/js/cards/ereignisse/spuren.js)) | Reihenfolge der Ereignisse, eine Spalte je Ereignis | Figuren, unter dem Kapitel ihres ersten Auftritts | Wer erlebt was gemeinsam, wer verschwindet wann |
| **Ereigniszeit und Textstellen** ([erzaehlt.js](public/js/cards/ereignisse/erzaehlt.js)) | Verknüpfte Textstelle, Breite nach Umfang | Zeit des Ereignisses, später = oben | Wo Ereignisse belegt sind; Hinweise auf mögliche Rückblenden und Wiederholungen |

**Aufbau:** beide Module sind reine Geometrie in px und liefern **dieselbe Form** (`bands`, `labels`, `lines`, `grid`, `items` mit `dots`/`link`/`links`/`bars`); [pack.js](public/js/cards/ereignisse/pack.js) stapelt dichte Punkte ohne Überlappung, [zeichnen.js](public/js/cards/ereignisse/zeichnen.js) zeichnet in einem Zug direkt ins DOM, [grafik.js](public/js/cards/ereignisse/grafik.js) trägt Zustand und Bedienung, [zeit.js](public/js/cards/ereignisse/zeit.js) die zeitliche Ordnung. Rein DOM/CSS, kein Vendor-Lib.

**Regeln:**
- **Kein Ereignis fällt weg.** Jedes hat seine eigene Spalte, auch ohne Datum (Gruppe «ohne Datum») und ohne gezeigte Figur (Zeile «übrige»). Was eine Ansicht nicht zeigen kann (keine Textstelle), nennt sie als Zahl darunter.
- **Figuren nach Kapitel:** Gruppen aus [chapter-groups.js](public/js/chapter-groups.js), aber nach dem ersten Auftritt statt mit «Mehrere Kapitel» (dort stünde fast jede Figur). Das Kapitel kommt aus dem Figuren-Katalog, nicht aus den gefilterten Ereignissen. Zwischenköpfe nur bei mindestens zwei Gruppen; im Kapitel führt, wer die meisten Ereignisse hat.
- **Jeder Punkt ist eindeutig treffbar:** x bleibt die fachliche Position, dichte Punkte werden vertikal innerhalb ihrer Spur bzw. Zeitgruppe auf Unterzeilen gelegt; Jahreslinien der zweiten Ansicht folgen monoton der gestapelten Abbildung. Jeder Punkt hat eine unsichtbare, sich nicht überlappende 24-px-Trefferfläche. Neuzeichnen erhält den Tastaturfokus.
- **Unsicherheit ist sichtbar:** geschätztes Datum = hohler Punkt; nur das Jahr bekannt = gestrichelter Rand und Balken über das Jahr, sobald ein Jahr hoch genug ist. Fehlt der Monat, ist der Platz im Jahr geschätzt (Jahreszeit im Wortlaut, sonst letzter Monat davor im selben Kapitel).
- **Ausreisser und volle Achse:** liegen 90 % der Ereignisse in höchstens einem Drittel der Zeitspanne, zeigt die Standardansicht diesen Teil, der Rest steht in «vor …» / «nach …». «Volle Zeitachse anzeigen» löst diese Sammelzeilen auf.
- **Belegstelle ≠ Vorkommen:** `page_ids` sind Beleganker und trennen Geschehen nicht von Erwähnung oder Erinnerung. Darum lautet die Ansicht «Ereigniszeit und Textstellen», und die Hinweise nennen Rückblenden nur als Möglichkeit.
- **Farbe = sechs Gruppen** (`eventGruppe` in [subtyp.js](public/js/cards/ereignisse/subtyp.js), Token `--event-group-*`, hell und dunkel getrennt geprüft auf Farbfehlsichtigkeit), nie die 25 Kategorien; die genaue Kategorie tragen Badge und Filter. Immer mit Legende.
- **Ein Ereignis = ein Knopf** (`.gz-ev`) mit allen seinen Punkten. Zeiger nur an den Punkten, sonst verdeckte die Hülle die Nachbarn. Ein Tab-Stopp für die Grafik, Pfeiltasten gehen weiter.
- Die Auswahl ist ein stabiler Schlüssel (`_selKey`: DB-ID, im Figuren-Fallback der Vergleichsschlüssel), nie der Listen-Index, sonst leuchtete nach einem Filterwechsel ein anderes Ereignis.
- Klick auf eine Jahreszahl schränkt Grafik und Liste auf das Jahr ein (Filter `jahrVon`/`jahrBis`, Chip mit × in der Filterleiste). Erstes und letztes Kalenderjahr behalten ihre Beschriftung, wenn sie in den sichtbaren Bereich passt; breite Jahresbänder beschriften am Bandanfang, Zeitspannen bis zwei Jahre zusätzlich monatsweise.

**Tests:** Geometrie [ereignisse-grafik.test.mjs](tests/unit/ereignisse-grafik.test.mjs), Bedienung [ereignisse-zoom.spec.js](tests/e2e-app/ereignisse-zoom.spec.js).

**Beispiele:** [public/partials/ereignisse.html](public/partials/ereignisse.html), [public/js/cards/ereignisse-card.js](public/js/cards/ereignisse-card.js)

---

## Context-Menu (Aktionsmenü)

**Use:** sekundäre Aktionen eines Elements bzw. einer Ansicht — ein Klick auf einen Eintrag löst aus. **Ein** Markup-Vokabular ([context-menu.css](public/css/components/context-menu.css)), **zwei** Mechaniken, sonst keine:

| Mechanik | Wann | Geöffnet per | Code |
|---|---|---|---|
| **Am Knopf verankert** — `Alpine.data('menu')` | Kopfbereich einer Karte/Ansicht, **nicht** in einem klippenden Container; es gibt kein Element, auf das man rechtsklicken würde (Seiten-Aktionen, Kapitelbewertung, Figur-Werkstatt-Kopf, Notebook-Toolbar) | ⋯-Knopf | [menu.js](public/js/menu.js) |
| **Teleportiert** — `actionMenuState()`/`actionMenuMethods` | Aktionen **eines Listen-/Board-/Graph-Elements** (Idee, Fundstück, Plot-Strang, Baum-Eintrag, Mindmap- und Motiv-Knoten) — die Liste scrollt/klippt, und dasselbe Element soll per Rechtsklick und Long-Press dasselbe Menü zeigen | ⋯-Knopf **und** Rechtsklick **und** Long-Press | [action-menu.js](public/js/action-menu.js) |

### Markup-Vokabular (Pflicht für jedes Menü)
- **Trigger** ist ein Icon-Button `more-horizontal` (`.icon-btn icon-btn--ghost`), nie ein `⋯`/`≡`/`▾`-Glyph. `aria-haspopup="menu"` + `aria-expanded` + `data-tip`/`aria-label` Pflicht.
- **Jeder Eintrag** ist `.context-menu-item.context-menu-item--icon` mit **führendem** `<svg class="icon"><use…></svg>` + `<span>`-Label (Reihenfolge: Icon, Label, optional `.count-badge` oder das Tastenkürzel als `.context-menu-kbd` rechts), `role="menuitem"` (Stufen-Auswahl: `menuitemradio` + `aria-checked`). Kein nackter Text-Eintrag.
- **Neben-Aktion einer Zeile** (z.B. Auge «in diesem Abschnitt ausblenden»): `<div class="context-menu-row" role="none">` mit dem Eintrag und rechts einem `.icon-btn.icon-btn--ghost` (`role="menuitem"`, `data-tip` + `aria-label`, `@click.stop` lässt das Menü offen). Nie ein Knopf im Knopf. Beispiel: [editor-page-toolbar-style.html](public/partials/editor-page-toolbar-style.html).
- **Kategorien** trennt `<div class="context-menu-sep" role="separator">` (z. B. Inhalt ↔ Status ↔ Dateien ↔ Löschen; „Teilen" ist eine eigene Kategorie). Ein `x-show` am Trenner trägt dieselbe Bedingung wie der Eintrag, den er einleitet.
- **Titel — wann einer steht:**
  - *Menü an einem Element* (teleportiert): **immer** zuoberst `.context-menu-header` mit dem Namen des Elements (Titel, Name, Ideentext; «Zeile 3» im Tabellen-Dialog), auf zwei Zeilen gekürzt. **Why:** bei Rechtsklick und Long-Press sagt nur er, worauf die Einträge wirken. Ohne Element (leere Fläche im Motiv-Graph) keiner.
  - *Menü am Knopf* (`menu()`): **keiner** — er wiederholte nur den Knopf.
  - *Wert-Menü* (der Auslöser zeigt einen Wert statt seiner Funktion: Bearbeitungsstand, Inhalt einer Leiste am Titel, Recherche-Status, Beziehungstyp): der Titel nennt, **was** gewählt wird.
  - *Gruppen-Köpfe:* trägt eine Gruppe eine Beschriftung, dann alle, ausser reinen Aktionsblöcken («Bearbeiten», «Löschen»). Mitten im Menü mit `.context-menu-header--inline`, nach einem Trenner.
  - Gegated: [context-menu-title.test.mjs](tests/unit/context-menu-title.test.mjs).
- **Destruktiv** = zusätzlich `.context-menu-item--danger` (Icon `trash`). **Aktiv** (zugehörige Karte offen, aktuelle Stufe) = `.context-menu-item--on`.
- Lange Menüs scrollen intern (`max-height` an `.context-menu`) statt aus dem Viewport zu ragen.
- Konsumenten-Marker-Klasse neben `.context-menu` erlaubt (`.pagetree-context-menu`, `.research-item-menu`) — **ohne** eigenes Styling.
- Gegated: [context-menu-icons.test.mjs](tests/unit/context-menu-icons.test.mjs) (Icon je Eintrag, Icon-Button als Trigger).

### Dropdown-/Aktions-Menü am Knopf (`menu()`)

Das Primitiv besitzt den Open-State und kapselt Toggle, Klick daneben, Esc und das Schliessen nach einem Eintrag. Kein handverdrahtetes `menuOpen`-Boolean, kein `@click.outside`/`@keydown.escape.window`, kein `; menuOpen = false` je Eintrag.

```html
<span class="action-overflow" x-data="menu()">
  <button type="button" class="icon-btn icon-btn--ghost" x-bind="trigger" :class="{ 'is-active': open }"
          aria-haspopup="menu" :data-tip="t('…')" :aria-label="t('…')">
    <svg class="icon" aria-hidden="true"><use href="/icons.svg#more-horizontal"/></svg>
  </button>
  <div class="context-menu context-menu--dropdown" x-bind="panel" x-cloak>
    <button type="button" class="context-menu-item context-menu-item--icon" role="menuitem" @click="action()">
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#pencil"/></svg>
      <span x-text="t('…')"></span>
    </button>
  </div>
</span>
```
- `x-bind="trigger"` am Knopf, `x-bind="panel"` am Popover (`x-cloak` selbst setzen). `init()` setzt `.menu-anchor` (`position: relative`); `.action-overflow` darf bleiben.
- Ein Eintrag, der einen Picker am Knopf öffnet, hält den Klick an und schliesst selbst: `@click.stop="startX($el.closest('.action-overflow').querySelector('button')); close()"` — sonst schlösse derselbe Klick den frischen Picker per `click.outside`.
- Schalter-Einträge (`role="menuitemcheckbox"` + `aria-checked`, Icon `check`/`square`) halten den Klick an (`@click.stop`): das Menü bleibt für den nächsten Schalter offen. Referenz: [view-menu.html](public/partials/view-menu.html). Nennt der Text, was der Klick tut («Archivieren» / «Aus dem Archiv holen»), ist es ein gewöhnliches `menuitem` ohne Häkchen: beides zusammen widerspräche sich.
- **Tastatur beider Mechaniken** kommt aus [menu-keys.js](public/js/menu-keys.js): Pfeile, Pos1/Ende, Esc, Tab; danach steht der Fokus (und im Editor der Cursor) wieder dort, wo er vor dem Öffnen war, ausser der Eintrag hat ihn selbst weitergegeben. Ein Menü ohne Eintrag schliesst sofort. In Textfeldern bleibt das native Kontextmenü.
- Voraussetzung: kein `transform`/`contain`/`will-change`/`overflow` bis zur Karte (sonst Containing-Block-/Clip-Falle → teleportierte Mechanik).
- Referenz: [kapitelreview.html](public/partials/kapitelreview.html), [editor-page-actions.html](public/partials/editor-page-actions.html).

### Ansichts-Menü (Filterleiste)

Schalter des **Arbeitsmodus** einer Liste/eines Boards — Archiv einblenden, Erledigtes oder Verworfenes ein-/ausblenden, kompakte Dichte — stehen gesammelt hinter dem Knopf **«Ansicht»** am Ende der `.filter-bar`, vor `.filter-count`. Die Leiste bleibt den häufig benutzten Filtern (Suche, Kapitel, Figur …); die Zahl am Knopf sagt, wie viele Schalter von der Grundansicht abweichen — ein ausgeblendeter Zustand wäre im geschlossenen Menü sonst unsichtbar.

**Ein Markup, die Karte liefert nur Daten.** Partial [view-menu.html](public/partials/view-menu.html) (per `<!-- @include view-menu -->` in die Leiste), Verhalten [view-menu.js](public/js/view-menu.js) (`viewMenu()` = `menu()` + Zählung), CSS [components/view-menu.css](public/css/components/view-menu.css). Die Karte implementiert `viewMenuSpec()`:

```js
viewMenuSpec() {
  const t = (k, p) => window.__app.t(k, p);
  return {
    tip: t('recherche.view.tip'),            // was drinsteckt, ggf. «pro Buch gemerkt»
    items: [
      { kind: 'toggle', key: 'archived', on: this.showArchived, label: t('recherche.filter.showArchived', { n }),
        toggle: () => { this.showArchived = !this.showArchived; this.applyFilters(); } },
    ],
  };
}
```

- **Eintragsarten:** `toggle` (`on`, `toggle()`, optional `base`, `disabled`, `tip`, `counts`), `header` (Gruppen-Kopf mitten im Menü), `sep`, `hint` (Erklärsatz unter einer Gruppe). Jeder Eintrag trägt einen stabilen `key`.
- **Zählung:** ein Schalter zählt, wenn `on` vom Grundzustand `base` (Standard `false`) abweicht. Was von Haus aus an ist (z.B. «Erledigte ausblenden»), trägt `base: true`. Ein Schalter, der nicht zählen soll, trägt `counts: false`.
- **Keine Einstellungen im Ansichts-Menü der Filterleiste:** was für alle im Buch gilt oder KI-Läufe auslöst, steht in den Bucheinstellungen bzw. in «Profil & Einstellungen» (Ideen-Board: Stufen und Auto-Erledigt-Check).
- **Nur Angebotenes listen:** ein Schalter, der gerade nichts bewirkt (Archiv ohne Archiviertes), fehlt in `items`; ein eingeschalteter bleibt stehen, sonst liesse er sich nicht abschalten. Ohne Einträge fällt der Knopf ganz weg.
- **Wortlaut:** «<Was> einblenden ({n})» bzw. «<Was> ausblenden» (EN «Show …»/«Hide …»), nie «zeigen»/«anzeigen»; `n` = wie viele Einträge der Schalter zurückholt. Der `tip` sagt, wo die Wahl gemerkt wird.
- **Icon `eye`** am Knopf, gleich wie im «Ansicht»-Menü der Notebook-Seiten-Toolbar ([editor-page-toolbar-view.html](public/partials/editor-page-toolbar-view.html)). `list-filter` steht für einen Filter, nicht für die Ansicht. Die Einträge des Notebook-Menüs (Zoom, Breite, Steuerzeichen, Figuren und Orte) wirken auf Fliesstext und gehören in kein Board-Menü.
- **Labels über `window.__app.t`** (reaktiv auf die UI-Sprache), nicht `tRaw`.
- Schalter halten das Menü offen (`.stop` im Partial).

Konsumenten: Plot-Werkstatt ([board-ui.js](public/js/book/plot/board-ui.js)), Ideen-Board ([ideen-board/view-menu.js](public/js/book/ideen-board/view-menu.js)), Recherche ([recherche/board.js](public/js/book/recherche/board.js)), Quellen ([sources/manage.js](public/js/sources/manage.js)), Kontinuität ([kontinuitaet-view.js](public/js/book/kontinuitaet-view.js)), Fehler-Heatmap ([fehler-heatmap.js](public/js/book/fehler-heatmap.js)), Szenen, Musik und Buchfakten («Nach Kapitel gruppieren»). **Nicht** hierher: Filter, die die Liste auf einen Wert einschränken (Status-Tabs, Combobox) — die bleiben sichtbar in der Leiste; ebenso ein Umschalter zwischen zwei Darstellungen (Raster/Liste, `.seg-toggle`). Gegated: [view-menu-single-place.test.mjs](tests/unit/view-menu-single-place.test.mjs), [view-menu-consistency.test.mjs](tests/unit/view-menu-consistency.test.mjs).

### Aktionsmenü teleportiert (⋯, Rechtsklick, Long-Press)

**Eine Instanz je Karte** ausserhalb der Liste. Der Knopf toggelt (mit Doppelklick-Frist), Rechtsklick und Long-Press öffnen an Maus bzw. Finger; Tastatur (Kontextmenü-Taste, Umschalt+F10) verankert am Element. Geschätzt im ersten Frame, danach gemessen (Flip nach oben am Knopf, Klemmen am Viewport an der Maus). Schliesst bei Klick daneben, Esc (Fokus zurück; ein nativer `<dialog>` darunter bleibt offen), Tab, Resize, einem Scroll, der den Anker bewegt, nach einem Eintrag und bei `closeOn`-Events. Lädt die Liste darunter neu, bestimmt `recheck: { on, target }` das Ziel neu: es gibt es noch → das Menü bleibt mit frischem Stand stehen, sonst schliesst es. Im Native-Vollbild bzw. offenen `<dialog>` hängt es sich zur Anzeigezeit in den sichtbaren Host — und von dort zurück, wenn es das nächste Mal ausserhalb aufgeht.

```js
// Karte
...actionMenuState(),            // actionMenuKey, actionMenuTarget, actionMenuPos
...actionMenuMethods,            // openActionMenu, closeActionMenu, isActionMenuOpen, actionMenuAnchor, actionMenuPanel
destroy() { this.closeActionMenu(); … }
// Feature-Wrapper (Ziel = ID, nicht das Objekt — das Menü löst es live auf)
openMenu(ev, idee) { this.openActionMenu(ev, `idee:${idee.id}`, idee.id); },
menuOpenIdee() { return this.ideen.find(i => i.id === this.actionMenuTarget) || null; },
```
```html
<div class="idee-item" @contextmenu="openMenu($event, idee)" x-long-press>
  <button type="button" class="icon-btn icon-btn--ghost" @click="openMenu($event, idee)"
          aria-haspopup="menu" :aria-expanded="isActionMenuOpen('idee:' + idee.id)" …>…more-horizontal…</button>
</div>
<template x-teleport="body">   <!-- Vollbild-Karte: x-teleport=".card--plot" usw. -->
  <div class="context-menu" x-ref="actionMenu" x-bind="actionMenuPanel()" x-cloak>
    <template x-if="menuOpenIdee()"><div>
      <button type="button" role="menuitem" class="context-menu-item context-menu-item--icon"
              @click="startEditIdee(menuOpenIdee())">…</button>
    </div></template>
  </div>
</template>
```
- **Ein Weg, drei Auslöser:** jedes Element mit `@contextmenu` trägt `x-long-press` daneben. Die Direktive löst nach dem Halten am Element unter dem Finger ein `contextmenu`-Event aus — derselbe Handler bedient Maus und Touch (auch per `addEventListener` gebundene wie Mindmap und vis-network). Hat das Element zusätzlich einen ⋯-Knopf, öffnet der dasselbe Menü mit demselben Schlüssel.
- **Einträge brauchen weder `.stop` noch ein eigenes Schliessen** — `actionMenuPanel()` schliesst nach dem Eintrag und hält den Klick am Menü an (ein Eintrag, der ein Inline-Formular oder einen Picker mit `@click.outside` öffnet, bliebe sonst nicht offen). Ein Datei-Upload ist ein gewöhnlicher Eintrag, der ein verstecktes `<input type="file">` **ausserhalb** des Menüs auslöst ([recherche-item-menu.html](public/partials/recherche-item-menu.html)#`pickMenuFile`).
- **Menü-Ziel sichtbar:** per Rechtsklick/Long-Press trägt das Element mit `@contextmenu`, solange das Menü offen ist, `data-menu-target` (Fokus-Ring + Hover-Tönung, [context-menu.css](public/css/components/context-menu.css)) — wie in jedem Datei-/Baum-Kontextmenü sieht man, worauf die Einträge wirken; die Auswahl bleibt, wo sie ist. Zeichenflächen (Graph, Mindmap, Karte) öffnen mit `{ mark: false }`: der Handler hängt dort am ganzen Canvas. Am ⋯-Knopf zeigt `aria-expanded`.
- **Picker aus dem Menü** verankern an `actionMenuAnchor()` (Knopf bzw. Zeile, auf einer Zeichenfläche der Klickpunkt) — der Eintrag verschwindet mit dem Menü.
- **Ziel als ID bzw. `{ ctx, id }`**, aufgelöst über eine Methode (`menuOpenIdee()`, `threadMenuLane()`, `itemMenuItems()`); ein Menü für mehrere Kontexte derselben Karte (Recherche: Listenzeile, Board-Karte) unterscheidet über den Schlüssel `ctx:id`.
- Das Element mit `@contextmenu` filtert selbst, wann kein Menü kommt (`if (!busy && editingId !== idee.id) …`) — im Bearbeiten-Modus bleibt der native Rechtsklick des Textfelds.
- Konsumenten: Seitenbaum ([tree-context-menu.js](public/js/book/tree-context-menu.js), im Root), Ideen-Karte, Ideen-Board (Raster + Liste, [ideen-board-menu.html](public/partials/ideen-board-menu.html)), Recherche ([recherche-item-menu.html](public/partials/recherche-item-menu.html)), Plot-Werkstatt (Beat, Akt, Strang: [plot-actions-menu.html](public/partials/plot-actions-menu.html)), Motiv-Werkstatt (Graph + Baum), Figur-Mindmap, Titel-Werkstatt-Varianten, die Kataloge Figuren, Schauplätze, Szenen, Ereignisse, Welt-Fakten, Quellen (`<karte>-menu.html`), Einreichungen, Fassungen, Meine Bücher, Buchorganizer (Kapitel- und Abschnittszeile, [organizer-menu.html](public/partials/organizer-menu.html)), Freigabe-Links. **Zweite Ansicht derselben Entität öffnet dasselbe Menü, kein eigenes:** Seitenbaum-Menü auch an «Zuletzt bearbeitet» der Buchübersicht und an Kapitel-/Abschnittsköpfen des Bucheditors (`openPageContextMenu`/`openChapterContextMenu`), Figuren-Menü am Graph-Knoten, Schauplatz-Menü am Karten-Marker. Reihenfolge der Einträge: [Werkstatt-Bedienvertrag](#werkstatt-bedienvertrag).

### Regeln
- Neues **Aktions**-Menü erfindet kein eigenes Popover-CSS, keine eigene Item-/Sep-Klasse und keine eigene Öffnen/Schliessen-Mechanik. Fehlt ein Icon im Sprite, erst [public/icons.svg](public/icons.svg) ergänzen (Lucide).
- **Kein Rechtsklick ohne Long-Press** — Touch-Geräte haben keinen Rechtsklick. Ausnahme: der Rechtsklick im Notebook-/Focus-Editor (`_onEditContextMenu`), der Rechtschreib-/Synonym-Vorschläge zum markierten Text zeigt, kein Element-Menü.
- **Wann nicht:** selten genutzte Aktionen ohne räumlichen Kontext → Command-Palette; Bulk-Operationen → [Auswahl-Leiste](#auswahl-leiste-selection-bar); **Wählen statt Auslösen** → [Picker-Popover](#picker-popover-picker-popover).
- **Content-Popover-Ausnahme:** ein Popover, das reichen Inhalt statt Aktionen listet (mehrzeilige Zeilen mit Titel + Metadaten/Snippet), darf die `.context-menu`-Hülle mit eigener Zeilenklasse und eigener Positionierung nutzen. Einziger Konsument: Plot-Fundstellen-Popover ([plot-anchor-popover.html](public/partials/plot-anchor-popover.html), `openBeatOccPopover` in [plot/ai.js](public/js/book/plot/ai.js)).
- **Menü an der Textmarkierung:** erscheint von selbst, solange Text markiert ist, und hat keinen Auslöser. Es nutzt die `.context-menu`-Optik ohne `actionMenuPanel()`, weil beide Mechaniken den Fokus auf den ersten Eintrag setzen und blosses Markieren ihn nicht wegnehmen darf; dazu `@mousedown.prevent`, damit die Markierung beim Klick stehen bleibt. Einziger Konsument: markierter Chat-Text → Idee ([chat-idee-selection.html](public/partials/chat-idee-selection.html)).
- Gegated: [action-menu-single-place.test.mjs](tests/unit/action-menu-single-place.test.mjs) — jedes `.context-menu` bindet `menu()` oder `actionMenuPanel()`, jeder ⋯-Knopf hängt an einem der beiden, jedes `@contextmenu` hat `x-long-press`, keine eigene Outside-Click-Mechanik daneben. Verhalten in der echten App: [tests/e2e-app/action-menu.spec.js](tests/e2e-app/action-menu.spec.js).

---

## Picker-Popover (`.picker-popover`)

**Use:** An **einem** Element etwas wählen — verknüpfen, verschieben, zuordnen —, ausgelöst von einem Knopf an diesem Element, oft weit unten in einer langen Liste oder einem Board. Das Popover geht direkt am Knopf auf und nennt im Kopf das Element, damit sichtbar bleibt, woran gerade gewählt wird.

**Abgrenzung:**
- [Context-Menu](#context-menu-aktionsmenü) — Aktionen, ein Klick löst aus. Picker-Popover — Eingabefelder + Übernehmen/Abbrechen.
- Content-Popover (Fundstellen) — listet Inhalt zum Anspringen, wählt nichts.
- [Lookup-Popover](#lookup-popover-figur-lookup) / Entitäts-Hover-Vorschau — reine Anzeige.
- Kein Inline-Panel über der Liste und kein Block im Kartenkopf für dieselbe Aufgabe: bei einem Element weit unten stünde er ausserhalb des Sichtfelds, der Klick sähe wirkungslos aus.

**Markup** (eine Instanz **ausserhalb** der Liste, nicht je `x-for`-Zeile — eine Combobox je Zeile initialisiert nicht sauber, in einer SortableJS-Liste läge sie im Drag-Container):
```html
<template x-teleport="body"> <!-- Vollbild-Karte: die Karten-Wurzel, siehe public/CLAUDE.md -->
  <div class="picker-popover xyz-picker"
       x-ref="xyzPopover"
       x-show="xyzId !== null" x-cloak
       :style="{ top: pickerPopoverPos.top + 'px', left: pickerPopoverPos.left + 'px' }"
       @keydown.escape.window="cancelXyz()"
       role="dialog" :aria-label="$app.t('…')">
    <div class="picker-popover__head">
      <span class="picker-popover__title" x-text="$app.t('…')"></span>    <!-- was gewählt wird -->
      <span class="picker-popover__subject" x-text="xyzItem()?.name"></span> <!-- woran -->
    </div>
    <div x-data="combobox(…)" x-modelable="value" x-model="xyzTarget" x-effect="…"></div>
    <div class="picker-popover__actions">
      <button type="button" class="btn-compact" @click="applyXyz()">…</button>
      <button type="button" class="btn-compact" @click="cancelXyz()">…</button>
    </div>
  </div>
</template>
```

**JS** [public/js/picker-popover.js](public/js/picker-popover.js) — `pickerPopoverState()` in den State, `pickerPopoverMethods` in die Methoden spreaden:
```js
openXyz(ev, item) { this.xyzId = item.id; this._openPickerPopover(ev, 'xyzPopover', () => this.cancelXyz()); }
cancelXyz()       { this.xyzId = null; this._releasePickerPopover(); }
```
`_openPickerPopover` blendet den Trigger-Tooltip aus, hängt das Popover im Native-Vollbild in den Top-Layer (`mountInTopLayer`), positioniert in zwei Pässen über [popover-anchor.js](public/js/popover-anchor.js) (Schätzung, dann `$nextTick`-Messung) und schliesst bei Resize und bei Klick daneben. Mehrere Picker einer Karte teilen sich die Mechanik: offen ist höchstens einer, das Öffnen des nächsten bricht den vorigen ab.

**Regeln:**
- **Kein `@click.outside` im Markup** — Klick daneben schliesst die Mechanik über `mousedown` am Dokument. Alpines Outside-Check verwirft Klicks auf Elemente, die der Klick selbst aus dem DOM nimmt (ein per `x-if` getauschter Platzhalter-Trigger), und der Picker bliebe offen.
- **Kein Scroll-Close** — bewusst nur Resize: ein Capture-Scroll-Listener feuert auch beim Rollen in der Options-Liste der Combobox und schlösse den Picker mitten in der Auswahl.
- **`:style` in Objekt-Form** (`{ top: …+'px', left: …+'px' }`), nie als String: die String-Form ersetzt das ganze `style`-Attribut samt dem `display:none` von `x-show` — mehrere Picker einer Karte teilen sich `pickerPopoverPos`, und die geschlossenen Geschwister würden beim Positionieren sichtbar.
- **Esc im Dialog:** liegt der Picker in einem nativen `<dialog>`, trägt er zusätzlich `@keydown.escape.stop.prevent` — sonst schliesst Esc den Dialog statt nur den Picker.
- **Kopf ist Pflicht**, `__subject` zweizeilig abgeschnitten — der Kopf soll das Popover nicht länger machen als seine Felder.
- **Folge der Wahl als `__hint`** (Ladezustand, Leer-Hinweis, Warnung vor einem nicht umkehrbaren Schritt) im Popover, nicht als zweiter Bestätigungs-Dialog danach.
- **Inhalt ändert sich nach dem Öffnen** (Optionen nachgeladen) → `_refinePickerPopover(refName)` aufrufen; sonst löst sich ein hochgeklapptes Popover vom Trigger.
- **Breite** über `--picker-popover-w` (Default 320px) an der Konsumenten-Klasse; wer sie ändert, gibt `_openPickerPopover(…, { w })` dieselbe Schätzung mit, sonst springt das Popover beim Nachmessen.
- Konsumenten-Klasse (`.xyz-picker`) nur als Test-/JS-Haken und für die Breite (`--picker-popover-w`), kein eigenes Box-Styling; Felder im Picker stylt ihre eigene Klasse.

**CSS:** [components/picker-popover.css](public/css/components/picker-popover.css). Gegated: [picker-popover-single-place.test.mjs](tests/unit/picker-popover-single-place.test.mjs) — Markup-Rahmen, Ref-Paarung `_openPickerPopover` ↔ `x-ref`, Mechanik nur aus `picker-popover.js`, Optik nur aus `picker-popover.css`.

**Konsumenten:** Recherche — Verknüpfen eines Fundstücks ([recherche-link-picker.html](public/partials/recherche-link-picker.html), aus Listenzeile — auch aufgeklappt — und Board-Karte). Ideen — Verknüpfen ([ideen-link-picker.html](public/partials/ideen-link-picker.html), Ideen-Karte + Ideen-Board), Verschieben ([ideen.html](public/partials/ideen.html)), Zuordnen ([ideen-board-add.html](public/partials/ideen-board-add.html)); die drei teilen sich `pickerPopoverPos`. Buchorganizer — Abschnitt in anderes Buch ([organizer-book-move.html](public/partials/organizer-book-move.html), Warnung als `__hint` statt Rückfrage-Dialog). Figur-Werkstatt — mit Katalogfigur verknüpfen ([werkstatt-link-picker.html](public/partials/werkstatt-link-picker.html), lädt nach dem Öffnen und misst über `_refinePickerPopover` neu). Admin-Bücher — Owner eines Buchs ohne Owner zuweisen ([admin-books.html](public/partials/admin-books.html), Folge der Wahl als `__hint` statt Rückfrage-Dialog).


## Wort-Popover (`.word-popover`)

**Use:** jedes Popover an einer **markierten Textstelle im Editor**, das den Befund erklärt und Abhilfe anbietet: LanguageTool-Befund (alle drei Editoren, `.lt-popover`) und Live-Stilmarkierung (Notebook-Editor, `.style-popover`). Gleiches Wort, gleiche Geste, gleiches Aussehen — egal, welche Prüfung angeschlagen hat.

**Abgrenzung:** [Picker-Popover](#picker-popover-picker-popover) — Auswahl an einem Listen-Element mit Übernehmen/Abbrechen. [Lookup-Popover](#lookup-popover-figur-lookup) und Synonym-Picker — eigene Werkzeuge an einem Wort, keine Befunde. Listen-Popover der Formularfelder (`.lt-popover--form`) — alle Befunde eines Feldes; nimmt Optik, Knöpfe, Mount und Schliessen aus dem Kern, aber nicht den Wort-Rahmen.

**Auslöser** (ein Verhalten für beide):
- **Klick** auf die Markierung öffnet; ein **zweiter Klick ins selbe Wort** setzt nur den Caret (sonst liesse sich das Wort kaum von Hand korrigieren); Doppelklick bleibt Wortauswahl. Kein Hover.
- **Alt+Enter** mit dem Caret in der Markierung öffnet im Tastatur-Modus: der Fokus bleibt im Editor, der Popover führt eine aktive Wahl (Pfeile/Tab, Enter/Leertaste, Esc; jede andere Taste schliesst und geht in den Text).
- **Vorrang:** liegen beide Markierungen auf derselben Stelle, gewinnt LanguageTool — sein Controller stoppt den Klick am Editor-Root und verbraucht Alt+Enter (Capture, `preventDefault`), bevor die Stilmarkierung in der Notebook-Tastenkette (`_kbStyleMarkPopover`, vor Tabelle/Bild) gefragt wird.
- Zu: ×, Esc, Klick daneben, Tippen. Scrollen schliesst nicht — der Popover scrollt mit.

**Aufbau** (der Konsument liefert Inhalt, der Kern baut das DOM):
```
.word-popover.<konsument>.<konsument>--<kategorie>   role="dialog" contenteditable="false" data-editor
  .word-popover__header   → .word-popover__badge (Kategorie) · .word-popover__close (×) · .word-popover__title
  .word-popover__message  (Meldung)
  .word-popover__choices  → .word-popover__choice  (was das Wort ändert: Ersetzung, «Entfernen», «Synonyme»)
  .word-popover__actions  → .word-popover__action  (was die Markierung betrifft: Ignorieren, Wörterbuch, Regel, Kategorie ausblenden)
```

**Kern** [public/js/word-popover/](public/js/word-popover/): `createWordPopover({ editorKind, i18n, getScrollEl, className })` → `open(range, { badge, title?, message?, choices?, actions?, variant, label? }, { keyboard?, onClose? })`, `close`, `remount`, `contains`, `isOpen`; `caretInRange` für den Folgeklick; `WORD_POPOVER_SEL` für alle Leser des Editor-Inhalts. Mount ins Scroll-Layer ([position.js](public/js/word-popover/position.js): Scroll-Container bzw. `<body>`, im offenen Dialog/Vollbild das Top-Layer-Element; unter, sonst über dem Wort, nie darauf), Knöpfe und Schliessen in [parts.js](public/js/word-popover/parts.js).

**Regeln:**
- **Der Popover ist eine Insel im contenteditable** (Notebook/Focus): wer Editor-Inhalt liest, überspringt `WORD_POPOVER_SEL` — Save-Filter und Dirty-Vergleich ([editor/shared/html-clean.js](public/js/editor/shared/html-clean.js)#`stripLektoratMarks`, Server [lib/html-clean.js](lib/html-clean.js)#`stripEditorUiArtefacts`), LanguageTool-Textstrom und -Mutation-Filter ([editor-spellcheck/mapping.js](public/js/cards/editor-spellcheck/mapping.js), [controller.js](public/js/cards/editor-spellcheck/controller.js)), Stilmarkierungen ([editor/notebook/style-marks.js](public/js/editor/notebook/style-marks.js)). Ein neuer Leser des Editor-DOM nimmt den Selektor mit.
- **Farbe nur als Custom Property an der eigenen Klasse:** `--word-popover-accent` (Fläche des Chips), `--word-popover-accent-text` (Schrift darauf, Vorgabe `--color-text`). LanguageTool setzt beide je Kategorie (`lt-squiggle--*`), die Stilmarkierung nur die Fläche — Markenfarben sind Linienfarben, keine Schriftfarben.
- **`lt-popover` bleibt** am LanguageTool-Popover: der macOS-Client spricht die Klasse an ([contract/editor-surface.json](contract/editor-surface.json)), ebenso Focus-Cursor und Zeilen-Klick. Die `lt-popover__*`-Klassen an den Knöpfen sind Haken (Tests, Clients) ohne Stil.

**CSS:** [components/word-popover.css](public/css/components/word-popover.css) (steht im OTA-Editor-Bundle vor `spellcheck.css`, [lib/editor-bundle.js](lib/editor-bundle.js)). Gegated: [word-popover-single-place.test.mjs](tests/unit/word-popover-single-place.test.mjs) — Konsumenten über `createWordPopover`, Mechanik nur aus dem Kern, Optik nur in der CSS-Datei, keine `lt-popover__*`-Stile, kein eigener Tooltip an Stilmarkierungen; Leser des Editor-Inhalts: [word-popover-strip.test.mjs](tests/unit/word-popover-strip.test.mjs), [word-popover-skip.test.mjs](tests/unit/word-popover-skip.test.mjs); Verhalten: [notebook-style-marks.spec.js](tests/e2e-app/notebook-style-marks.spec.js), [spellcheck-*.spec.js](tests/e2e/).

---

## Chat-Vorschlagskarte (`.chat-vorschlag`)

**Use:** jeder KI-Vorschlag zum einzelnen Übernehmen/Verwerfen — aus einem Chat (Abschnitts-Chat-Textersetzung, Ideen-Vorschläge aus Abschnitts-, Buch- und Recherche-Chat, Plot-, Ideen-, Recherche-Chat) **und** aus einem Werkstatt-Lauf (Plot-Brainstorm, Motiv-Vorschläge, Figur-Werkstatt-Brainstorm und -Konsistenz, Berufs-/Hobby-Stationen, Autorenprofil, Stilprofil). Ein Werkstatt-Lauf überschreibt kein Feld selbst; eine Text-Neufassung zeigt den Wort-Diff alt → neu ([Werkstatt-Bedienvertrag](#werkstatt-bedienvertrag)).

**Optik:** ausschliesslich [components/chat-vorschlag.css](public/css/components/chat-vorschlag.css). Die Karte liefert nur Daten; Feature-CSS trägt höchstens Teile, die es nirgends sonst gibt (Merge-Liste, URL-Spalte, Ziel-Kopf).

```html
<div class="chat-vorschlaege chat-vorschlaege--wide">          <!-- --wide: Board-Chats, volle Bubble-Breite -->
  <div class="chat-vorschlag" :class="{ 'chat-vorschlag--applied': …, 'chat-vorschlag--discarded': …, 'chat-vorschlag--stale': … }">
    <div class="chat-vorschlag-header">
      <span class="chat-vorschlag-label">Idee ändern</span>      <!-- Art bzw. Zustand -->
      <span class="chat-vorschlag-actions"><button class="icon-btn icon-btn--ghost icon-btn--success" …>check</button><button class="icon-btn icon-btn--ghost" …>x</button></span>
    </div>
    <div class="chat-vorschlag-diff">
      <div class="chat-vorschlag-title">Betroffenes Objekt</div>
      <div class="chat-vorschlag-row">
        <span class="chat-vorschlag-field">Stufe</span>
        <span class="chat-vorschlag-change"><span class="chat-vorschlag-before">Offen</span><svg class="icon chat-vorschlag-arrow" aria-hidden="true"><use href="/icons.svg#arrow-right"/></svg><span class="chat-vorschlag-after">Erledigt</span></span>
      </div>
      <div class="chat-vorschlag-row"><span class="chat-vorschlag-field">Text</span><span class="chat-word-diff">…</span></div>
      <div class="chat-vorschlag-row"><span class="chat-vorschlag-field">Beleg</span><span><q class="chat-vorschlag-quote">…</q> <button class="entity-ref" …></button></span></div>
    </div>
    <div class="chat-vorschlag-begruendung">…</div>
    <div class="chat-vorschlag-note">Warum (noch) nicht übernehmbar</div>
    <div class="chat-vorschlag-error">…</div>
  </div>
</div>
```

**Regeln:**
- **Aktionen je Karte sind Icon-Buttons** mit `data-tip` + `aria-label`: Übernehmen/Speichern `check` (`icon-btn--success`), Als Idee festhalten `lightbulb`, Bearbeiten `pencil` (offen: `is-active` + `:aria-expanded`), Verwerfen `x`, Wiederherstellen `rotate-ccw`, Rückgängig `undo`, im Board zeigen `book-open`, Gespräch öffnen `message-square`. Läuft die Aktion, ersetzt der Spinner das Icon. Text (`.chat-vorschlag-btn`) tragen nur Sammelaktionen («Alle 5 übernehmen») und was erst der Wortlaut erklärt («Trotzdem speichern», «Anpassen» an Stil-Vorschlägen und Ergänzungen des Abschnitts-Chats).
- **Wechsel eines Werts** (Stufe, Status, Ort, Name, Spannung, Position) ist `.chat-vorschlag-change`: alt gedämpft, Pfeil, neu. **Nie** das Lektorat-Pillenpaar `.finding-original`/`.finding-korrektur` — rot/grün gestapelt liest sich «Offen → Erledigt» wie ein Korrekturbefund. Ausnahme ist der Abschnitts-Chat, dessen Vorschlag eine Textkorrektur ist.
- **Text-Änderung** (Beschreibung, Ideentext) ist der Wort-Diff (`.chat-word-diff` + `diff-parts.js`).
- **Feldzeilen** haben eine feste Label-Spalte (`--chat-vorschlag-field-w`), damit die Werte einer Karte bündig stehen; Labels bleiben kurz («Beleg», Erklärung als `data-tip`). Sind die Werte lange Texte (Recherche-Fundstück: Quellenangabe, Link-Titel), trägt die Karte `.chat-vorschlag--stacked` — Label über dem Wert, der Wert bekommt die volle Breite.
- Neuer Eintrag: Fliesstext als `.chat-vorschlag-text`, Zusatzangaben (Ort, Kapitel, Figuren) als `.chat-vorschlag-meta` darunter.

**Gegated:** [chat-vorschlag-single-place.test.mjs](tests/unit/chat-vorschlag-single-place.test.mjs).

## Auswahl-Leiste (`.selection-bar`)

**Use:** Mehrere Zeilen einer Liste oder Tabelle markieren und **eine** Aktion auf alle anwenden (Status setzen, taggen, verknüpfen, archivieren, löschen).

**Abgrenzung:** Aktion an **einem** Element → [Context-Menu](#context-menu-aktionsmenü) bzw. [Picker-Popover](#picker-popover-picker-popover). Auswahl als Eingabe einer Ansicht (Figuren vergleichen) → [Auswahl-Chip-Reihe](#auswahl-chip-reihe-mehrfachauswahl-vor-einer-vergleichsansicht). Vorschläge annehmen/ablehnen (Lektorat-Befunde, Zeit-Vorschläge) ist keine Sammelmutation über Buch-Objekte und bleibt bei seinem Review-Muster.

**Markup** — eigene Zeile direkt **über** der Liste, nie in der `.card-toolbar`:
```html
<div class="selection-bar" x-show="…" x-cloak role="toolbar" :aria-label="$app.t('…')">
  <!-- Liste: Haken „alle sichtbaren" + Zähler. Tabelle: nur Zähler (Haken im <thead>). -->
  <label class="selection-bar__all">
    <input type="checkbox" :checked="allVisibleSelected()" @change="toggleSelectAllVisible()" :aria-label="$app.t('selection.selectAll')">
    <span x-text="$app.tn('selection.count', selectionCount())"></span>
  </label>
  <div class="selection-bar__actions" :class="{ 'is-disabled': !selectionCount() }">
    <!-- icon-btn icon-btn--ghost (data-tip + aria-label), Compact-Combobox, input.filter-search-input -->
  </div>
  <button type="button" class="icon-btn icon-btn--ghost selection-bar__close" @click="…"
          :data-tip="…" :aria-label="…"><svg class="icon" aria-hidden="true"><use href="/icons.svg#x"/></svg></button>
</div>
```

**JS** [public/js/selection-bar.js](public/js/selection-bar.js) — `selectionState()` in den State, `selectionMethods` in die Methoden; die Karte liefert nur `selectionVisibleIds()` (Ids der Zeilen, die der Filter gerade zeigt). Zeile: `:checked="isSelected(id)" @change="toggleSelect(id)"`. Die Aktion liest `selectedVisibleIds()`.

**Regeln:**
- **Gezählt und geschrieben wird nur, was sichtbar ist** (`selectedVisibleIds`) — ein Filterwechsel darf keine unsichtbare Auswahl mitschleppen, die dann mitgelöscht würde.
- **Ein Einstieg überall:** die Haken stehen immer an der Zeile, die Leiste erscheint ab der ersten Markierung, × hebt die Auswahl auf. Kein Auswahl-Modus-Knopf in der Toolbar — der Haken ist ein eigenes Klickziel neben Titel und Zeilenkörper.
- **Aktionen bleiben stehen**, auch ohne Markierung (`:disabled` bzw. `is-disabled`) — sonst springt die Leiste beim ersten Haken.
- **Nur Compact-Controls** in `__actions`; ein Textfeld ist `input.filter-search-input` (teilt die Compact-Regel der Filterleiste) — ein nacktes `<input>` käme in Formular-Grösse.
- Zähltext über `tn('selection.count', n)`; „Alle sichtbaren auswählen"/„Auswahl aufheben" aus `selection.*`, nicht je Karte.

**CSS:** [components/selection-bar.css](public/css/components/selection-bar.css), Compact-Textfeld in [card-form/card-blocks.css](public/css/components/card-form/card-blocks.css) (`.selection-bar .filter-search-input`). Klebt beim Rollen oben (`position: sticky`); unter 600px rutschen die Aktionen in eine eigene Zeile. Gegated: [selection-bar-single-place.test.mjs](tests/unit/selection-bar-single-place.test.mjs).

**Konsumenten:** Recherche-Liste ([recherche-bulk-bar.html](public/partials/recherche-bulk-bar.html), Aktionen [recherche/bulk.js](public/js/book/recherche/bulk.js)), Ideen-Board-Liste ([ideen-board-list.html](public/partials/ideen-board-list.html), Aktionen [ideen-board/list.js](public/js/book/ideen-board/list.js)).

---

## Icon-Button-Count-Badge (`.icon-btn-badge`)

**Use:** Kleines Counter-Badge oben rechts auf einem Icon-Button (offene Chat-Verläufe, offene Ideen) — das Icon-only-Pendant zum `.count-badge` in Text-Buttons.

**Markup:**
```html
<span class="icon-btn-badge-wrap" x-show="…">
  <button type="button" class="icon-btn icon-btn--ghost" :aria-label="…" :data-tip="…">
    <svg class="icon" aria-hidden="true"><use href="/icons.svg#message-square"/></svg>
  </button>
  <span class="icon-btn-badge" x-show="count > 0" x-text="count"></span>
</span>
```

**Klassen** [public/css/components/icon-btn.css](public/css/components/icon-btn.css):
- `.icon-btn-badge-wrap` — `position: relative; display: inline-flex`; übernimmt ein eventuelles `x-show` des Buttons.
- `.icon-btn-badge` — absolut oben-rechts, primary-Fläche, `--color-on-primary`, `pointer-events: none`.
- `.icon-btn--success` — grüner Akzent für Bestätigungs-Icon-Buttons (Speichern, Korrekturen übernehmen).
- `.icon-btn--attention` — kleiner Achtungs-Punkt oben rechts (kein Counter, keine Zahl) für **Aktions**-Buttons, die auf einen erledigenswerten Zustand hinweisen (z.B. veralteter Ist-Index → „Lauf neu starten"). Toggle-artiges `.is-active` wäre hier semantisch falsch (kein Umschalt-Zustand) und als Dauer-Highlight irritierend, wenn der Zustand der Normalfall ist. Markup: `:class="{ 'icon-btn--attention': istVeraltet }"` direkt am Button — kein Wrap nötig, der Punkt liegt als `::after` auf. Beispiel: Verankerungs-Button in der Plot-Werkstatt-Kopfzeile.

---

## History-Item-List (Versionierung, Job-Verlauf)

**Use:** Liste vergangener Job-Läufe / Page-Revisions, klappbar mit Detail-Drawer.

**Markup:**
```html
<div class="history-item hover-reveal-host" :class="{ 'history-item--active': active, 'history-item--open': open }" @click="toggle()">
  <button type="button" class="history-date history-item-open" @click.stop="toggle()"
          :aria-expanded="open" :aria-label="$app.t('…openLabel', { when: date })" x-text="date"></button>
  <span class="history-chevron" :class="{ open }" aria-hidden="true"></span>
  <button type="button" class="history-item-delete hover-reveal" @click.stop="del()" :aria-label="$app.t('common.deleteEntry')">…</button>
</div>
<div x-show="open" class="history-detail">…</div>
```

**Kein Knopf im Knopf:** die Zeile ist nur Maus-Abkürzung und trägt **keine** Rolle (kein `.internal-link`, kein `role`/`tabindex`) — als `role=button` läse der Screenreader Löschen, Erledigt-Schalter und Verweise als Teil eines Knopfs, und `<button>` in `<button>` ist ungültiges HTML. Tastatur und Screenreader gehen über genau einen inneren Öffnen-Knopf `.history-item-open` (das Datum bzw. der Zeitraum; Reset + Fokusring in primitives.css, Schrift von der Feldklasse) mit `@click.stop`, sonst schaltet ein Klick darauf doppelt. Er trägt den Zustand: `aria-expanded`, wenn das Detail direkt unter der Zeile aufklappt; `aria-pressed`, wenn er den Lauf in ein Panel der Karte lädt oder einen Eintrag auswählt (Prüf-Verlauf, Rückblick); gesperrt per `aria-disabled` statt `disabled`, damit eine Begründung auch per Tastatur ankommt. Name per `aria-label` mit Datum («Eintrag vom … öffnen»). Weitere Knöpfe stehen als Geschwister daneben. Gegated: [run-history-single-place.test.mjs](tests/unit/run-history-single-place.test.mjs) (keine Rolle an der Zeile, genau ein Öffnen-Knopf) + [clickable-a11y.test.mjs](tests/unit/clickable-a11y.test.mjs) (Zeile mit `.history-item-open` gilt als tastaturerreichbar); Verhalten: [history-row-a11y.spec.js](tests/e2e-app/history-row-a11y.spec.js).

CSS: `.history-item*` + `.history-chevron` in [public/css/components/primitives.css](public/css/components/primitives.css), `.history-detail` in [public/css/page/tree-history.css](public/css/page/tree-history.css). `.history-detail` hat einen gestrichelten Top-Border, der visuell anschliesst. Chevron + State (`open`) wiederverwenden — nicht neu definieren.

**Löschen-Symbol** (`.history-item-delete`, letztes Kind der Zeile): sitzt in jeder Zeile am selben Ort — rechts aussen, vertikal mittig, ausserhalb des Inhaltsflusses; die Zeile reserviert seinen Platz als Innenabstand. Umbrechender Inhalt nimmt es nicht mit, und es löst keinen Überlauf aus. Unter 600 px scrollt die Zeile seitlich statt umzubrechen; das Symbol klebt dann rechts (`position: sticky`) und deckt den darunter laufenden Inhalt bis an die Zeilenkanten; die Zustands-Tönung der Zeile liegt dafür in `--history-tint`. Eine Karte, deren Zeile in einer schmalen Spalte einzeilig bleiben soll, setzt `flex-wrap: nowrap` und lässt eine Nebenangabe schrumpfen (`min-width: 0` + Ellipse, voller Text im Tooltip) — Muster: Liste der Rückblick-Karte ([tagebuch-rueckblick-history-row.html](public/partials/tagebuch-rueckblick-history-row.html)).

### Lauf-Verlauf

**Use:** jede Liste früherer Läufe einer Karte, deren Zeile einen Lauf öffnet bzw. aufklappt: KI-Läufe (Plot-Brainstorm/-Konsistenz, Motiv-Brainstorm/-Prüfung, Figur-Werkstatt), Buch- und Kapitelbewertung, Fine-Tuning-Sets.

**Kern:** [run-history.js](public/js/run-history.js) — `formatRunDate` (das eine Datumsformat, App-Zeitzone), `runRowAdapter(this, spec)` (Zeilen-Adapter) und `makeRunHistoryMethods(cfg)` (Laden, Öffnen als Toggle, Löschen mit `appConfirm` — Endpunkte, Panel-Füllen und Fehler-Keys liefert die Karte im `cfg`). **Zeile:** [run-history-row.html](public/partials/run-history-row.html) per `<!-- @include run-history-row -->` im `x-for="r in …"`, Adapter am umschliessenden Element: `x-data="{ runRow: plotConsistencyRunRow() }"`.

**Zeile, immer gleich:** Datum (der Öffnen-Knopf, `runRow.openAria(r)` + `runRow.openLabel(r)`; eine Karte, die ins Panel lädt statt unter der Zeile aufzuklappen, setzt im Adapter `expands: false` → `aria-pressed`) · Zusatzangaben (`badges`: Tag, Sterne-Note oder Entitäts-Verweis; leere entfallen; Zähl-Texte über `tn()`) · Modell (nur wenn vorhanden) · Chevron · Löschen-Symbol in der Zeile (hover-reveal). Offen = `history-item--open`; nicht reaktivierbar = `disabled` (gedämpft, ohne Chevron). Der aufgeklappte Inhalt (`.history-detail`) gehört der Karte und trägt keinen eigenen Löschknopf.

**Nicht hierher:** Prüf-Verlauf der Seite (Auswahl lädt in den Editor, Erledigt-Schalter), Rückblick-Liste (Auswahl mit festen Spalten), Abschnitts-Revisionen. Gegated: [run-history-single-place.test.mjs](tests/unit/run-history-single-place.test.mjs).

---

## Editor

Editor-spezifische Patterns. Greifen nur in der Editor-Card und im Fokus-Modus; andere Karten verwenden sie nicht.

**Sub-Sections:**
- [Findings-Cards](#findings-cards-lektorat-ergebnisse) (Lektorat-Output, Severity, Marginalia-Stripe)
- [Page-Content-View](#page-content-view-reading-frame) (Reading-Frame, Buchsatz, Callouts)
- [Focus-Mode](#focus-mode) (Vollbild + Typewriter-Dimming)
- [Edit-Bubble-Toolbar](#edit-bubble-toolbar-inline-formatierung) (Inline-Format + Slash-Menu)
- [Beleg-Chip + Beleg-Picker](#beleg-chip--beleg-picker-quellenverzeichnis) (Quellennachweis im Text)
- [Querverweis + Ziel-Picker](#querverweis--ziel-picker) („siehe Kapitel 3“, „vgl. Abb. 3.2“)
- [Find-and-Replace](#find-and-replace) (Cmd+F-Panel)
- [Lookup-Popover](#lookup-popover-figur-lookup) (Figuren-Detail bei Ctrl+Click)

### Findings-Cards (Lektorat-Ergebnisse)

**Use:** Einzelne Lektorats-/Review-Findings mit Original/Korrektur und Apply-Action.

**Klassen** (CSS in [public/css/editor/notebook/findings.css](public/css/editor/notebook/findings.css), Render-Logik im Frontend):
- `.finding` / `.finding--flash` (Highlight-Animation) / `.finding--applied` (nach Übernahme)
- Severity-Variante: `.finding.error` / `.ok` / `.style` (siehe Section „Severity-Vokabular" für Mapping)
- Children: `.finding-header`, `.finding-checkbox`, `.finding-content`, `.finding-original`, `.finding-korrektur`, `.finding-explanation`, `.finding-toggle-group`
- **Eigener Korrekturvorschlag (inline-Edit):** jeder Befund kann den KI-Vorschlag überschreiben oder — bei reinem Stil-Befund ohne `korrektur` — einen eigenen ergänzen. Affordance `.finding-edit-btn` (Textlink „anpassen"/„Eigener Vorschlag") → Inline-Editor `.finding-korrektur-edit` mit `.finding-korrektur-input` (`data-spellcheck="spelling"`, Enter=übernehmen, Esc=abbrechen). Eigener Vorschlag: `.finding-korrektur.finding-korrektur--user` (Akzent-Tint statt KI-Grün) + `.tag` „dein Vorschlag" + Reset-Link. Apply-Pipeline unverändert — sie liest `f.korrektur`. Edit-Controls in der `<label>` brauchen `@click.stop`/`@pointerdown.stop`, sonst togglet der Klick die Checkbox.

**Stilbox** (`.stilbox`, `.stilbox--review-summary`, `.stilbox--spaced`) — bordered Container für Analyse-Sektionen, in Reviews und Findings wiederverwendet.

**Analyse-Warnhinweis** (`.analysis-notice`, [analysis/analysis.css](public/css/analysis/analysis.css)) — Warn-Zeile über einem Analyse-Ergebnis, das **unvollständig** ist. Gleiches Pattern wie `.overview-notice` (amber Warn-Tokens + linker 3 px-Border), zweiter Fundort. Use-Case: ein Fremd-Write während der Analyse hat einen Teil der Befunde hinfällig gemacht — ohne den Hinweis liest der User die gerettete Teilmenge als vollständiges Ergebnis. Kein Retry-Button (im Gegensatz zu `.overview-notice`), der Hinweis ist rein informativ.

#### Marginalia-Stripe (Reading-Frame)

**Use:** Visueller Rotstift-Akzent rechts an Absätzen, die Lektorats-Markierungen enthalten. Editorial-Manuskript-Anmutung.

**Mechanik:** `.page-content-view p:has(.lektorat-mark)` setzt `padding-right` + Pseudo-`::after`-Stripe in severity-Farbe. Hartes Finding (`.lektorat-mark--selected`) → roter Stripe, weiches → amber. Modern-Browser-Only via `:has()`; ältere Engines fallen auf Default zurück (kein Stripe, Marks sind weiterhin sichtbar).

CSS: [public/css/page/page-view.css](public/css/page/page-view.css).

### Page-Content-View (Reading-Frame)

**Use:** Seiteninhalt im Lese-/Fokus-Modus (Serifenfont, lange Zeilen, Callouts).

**Klassen** [public/css/page/page-view.css](public/css/page/page-view.css):
- `.page-content-view` — Container mit max-width, Serif-Font, Paper-Sheet-Shadow
- `.page-content-view--editing` — Variante während Bearbeitung (Rail + Tint + hyphens off); erbt sonst alles
- Innerhalb: native `h1`–`h6`, `blockquote` werden auto-gestylt
- `.callout.info` / `.success` / `.warning` / `.danger` — links eingerückte Callout-Boxen
- `.callout.pullquote` — zentrierte, gross gesetzte Hervorhebung zwischen Absätzen. Kein Border, kein Background — Typografie trägt allein. Auto-Anführungszeichen via `::before`/`::after` in Akzentfarbe.
- `.poem` — Sonderlayout für Verse (preserve whitespace)
- `.lektorat-mark` / `.lektorat-mark--selected` — Inline-Annotationen
- `.feature-tip.page-aha` — einmaliger Erstkontakt-Nudge **über** dem Lese-Inhalt, der das KI-Lektorat sichtbar macht: ein [Feature-Tipp](#feature-tipp), `.page-aha` trägt nur die Ausrichtung an der Lesebreite. Operational-status-Achse (Hinweis, kein Content-Callout). Dismiss persistiert in `localStorage['sw:ahaLektorat']` (Source of Truth), Markup als self-contained nested `x-data` in [editor-body-view.html](public/partials/editor-body-view.html) — kein Root-State; gegated auf Lese-Modus + `canReview()` + Seite hat Inhalt + kein laufendes/offenes Lektorat + Abschnitt noch nie lektoriert (`pageLastChecked`).

**Tagebuch-/Notebook-Optik:**
- Gemeinsamer Style-Scope für Read + Edit — kein Layout-Sprung beim Toggle. `--editing`-Modifier nur additiv. Edit-only-Properties immer über `--editing`-Selektor hängen.
- `box-shadow: var(--shadow-sm)` — Paper-Sheet-Lift.
- `p + p { text-indent: 1.4em; margin-top: 0; }` — Buchsatz-Erstzeilen-Einzug ab zweitem Absatz. Adjacency-Selector greift automatisch nicht nach Headings, blockquote, poem, hr.
- `padding: 36px clamp(18px, 4vw, 40px)`, `line-height: 1.75`, `<p>`-Margin 0.6em (Desktop) / 0.8em (Mobile).
- Caption-Slot via Partial-Sibling (nicht via `::before`, sonst Caret-Probleme im contenteditable).

**Buchsatz-Mikrotypografie** (am Container `.page-content-view`):
- `hanging-punctuation: first allow-end last` — Anführungszeichen ragen aus Satzkante.
- `font-feature-settings: "kern", "liga", "dlig", "calt", "onum"` — Ligaturen + alte Ziffern (Source Serif 4 hat OldStyle-Numerals).
- `text-rendering: auto` (Begründung in page/page-view.css).
- `text-wrap: pretty` auf `<p>`, `text-wrap: balance` auf Headings (verhindert Witwen/Waisen). Im Edit-Modus deaktiviert (`wrap: wrap`) gegen Caret-Wackeln.

Nicht selbst Reading-Typografie definieren; immer diesen Frame verwenden.

### Focus-Mode

**Use:** Vollbild-Editor mit Typewriter-Dimming (Cmd+Shift+F).

**State-Selektor:** `body.focus-mode` (gesetzt durch JS-Toggle).

**Klassen** [public/css/editor/focus/focus-mode.css](public/css/editor/focus/focus-mode.css):
- `.focus-paragraph-active` — voll sichtbarer Paragraph
- `.focus-paragraph-near` — leicht gedimmt (opacity 0.6)
- nicht-aktive Paragraphen: opacity 0.35
- `.focus-live-counter` / `.focus-live-counter--today` — Live-Wortzähler

Granularität (paragraph/sentence) und Timings sind über Tests abgesichert ([tests/unit/focus-granularity.test.mjs](tests/unit/focus-granularity.test.mjs)). Bei Änderungen Tests laufen lassen.

### Edit-Bubble-Toolbar (Inline-Formatierung)

**Use:** Schwebender Format-Button-Bar bei Editor-Selection (Bold/Italic/Heading).

**Klassen** [public/css/editor/notebook/edit-toolbar.css](public/css/editor/notebook/edit-toolbar.css):
- `.edit-bubble-toolbar` — fixed-position Container
- `.edit-bubble-btn` / `.edit-bubble-btn--bold` / `--italic` — Variante pro Format
- Slash-Menu: `.edit-slash-menu`, `.edit-slash-hint`, `.edit-slash-item`, `.edit-slash-item--active`, rechte Spalte `.edit-slash-meta` (Vorschau `.edit-slash-prev`, Kürzel `<kbd class="edit-slash-kbd">`)

- `.read-bubble-toolbar` — dieselbe Leiste in der Leseansicht (Aktionen zur Markierung statt Formate, [editor-read-bubble.html](public/partials/editor-read-bubble.html)), und an markiertem KI-Text der Karten ([ai-text-bubble.html](public/partials/ai-text-bubble.html), Anmeldung per `x-ai-text`, Kern [selection-bubble.js](public/js/cards/selection-bubble.js)), Knöpfe ebenfalls `.edit-bubble-btn`; kurzes Wort neben dem Icon, wo zwei Knöpfe dasselbe Icon tragen

Spezifisch für Editor — bei neuer Inline-Toolbar erst prüfen, ob die Edit-Klassen passen.

### Beleg-Chip + Beleg-Picker (Quellenverzeichnis)

**Use:** Quellennachweis mitten im Satz. Der **Chip** ist der Beleg im gespeicherten Seiten-HTML, der **Picker** das Panel zum Einfügen **und Bearbeiten** (Quelle wählen/wechseln + Stellenangabe + Zitat-Art + Entfernen). Kein Slash-Menü-Eintrag: der Beleg ist inline und gehört an den Caret, das Slash-Menü ersetzt dagegen einen leeren Block.

**Drei Einstiege, ein Panel:** Button in der Seiten-Toolbar (am blossen Caret — der Weg für den laufenden Satz), Button in der Bubble-Toolbar (bei markiertem Text) und **Klick auf einen bestehenden Chip** (`openCiteForChip`, Pendant zum Link-Input, der einen bestehenden `<a>` vorbefüllt). `citeEditing` unterscheidet die beiden Zustände im Template.

**Markup Chip** — SSoT [public/js/sources/cite-html.js](public/js/sources/cite-html.js), nie von Hand schreiben:
```html
<span class="cite" data-src="7" data-loc="44">(Müller, 2020, S. 44)</span>
```

**Klassen Chip** [components/manuscript-content.css](public/css/components/manuscript-content.css):
- `span.cite` — Akzentfarbe + gepunktete Grundlinie, `white-space: nowrap`. Gilt in allen drei Oberflächen (`.page-content-view`, `.book-editor-page-body`, `.share-content`).
- `span.cite[contenteditable="false"]` — nur im Editor: `cursor: default` + `user-select: none` (atomarer Chip).
- `.page-content-view--editing span.cite[contenteditable="false"]` — im Notebook-Edit-Modus `cursor: pointer`: dort ist der Chip ein Klickziel (öffnet den Picker auf sich selbst).

**Klassen Picker** [editor/notebook/edit-toolbar.css](public/css/editor/notebook/edit-toolbar.css):
- `.edit-cite-panel` — teleportiertes fixed-Panel über dem Caret (Aufbau wie `.edit-link-bar`, aber mit Trefferliste)
- `.edit-cite-row`, `.edit-cite-input--filter`, `.edit-cite-input--loc` — Filter- und Stellenangabe-Feld
- `.edit-cite-list`, `.edit-cite-item`, `.edit-cite-item.is-active` — Trefferliste mit Tastatur-Auswahl
- `.edit-cite-remove` — „Beleg entfernen", nur im Bearbeiten-Zustand (zurückhaltend wie `.edit-link-btn`; Hauptaktion bleibt die Quellenauswahl)
- `.edit-bubble-btn--cite` — Auslöser in der Bubble-Toolbar (Icon `#book-open`, wie die Quellen-Karte; `#quote` steht in der Seiten-Toolbar für die Anführungszeichen-Normalisierung)

**Regeln:**
- **Eine Selektion wird belegt, nicht ersetzt.** Der Kurzbeleg landet am Ende der Selektion; er weist die Stelle nach, statt an ihre Stelle zu treten. Unterschied zum Link-Input, wo die Selektion der Linktext ist.
- **`data-src` ist die Wahrheit, der Chip-Text ist Cache.** Jeder Ausgabeweg setzt ihn beim Rendern frisch (`resolveCitesInHtml`, im Anmerkungsmodus `lib/endnotes.js`). In der App bleibt der gespeicherte Text stehen — nach einem Stilwechsel zeigt der Editor bis zum nächsten Einfügen die alte Form; es gibt bewusst keinen Pass, der Seiten hinter dem Rücken des Autors umschreibt. Keine Schicht darf den Text als Quelle lesen.
- **`contenteditable` nie in der Persistenz.** Setzt der Editor beim Mount (`markCitesAtomic`); [lib/html-clean.js](lib/html-clean.js) strippt es beim Speichern und die Dirty-Vergleichsform ignoriert es. Ohne beides gilt jede Seite mit Beleg beim Öffnen als geändert.
- **Zurückhaltend stylen.** Kein Hintergrund, keine Border, kein eigener Font — der Kurzbeleg ist Lesetext, kein Badge. Sonst zerhackt jeder Nachweis den Absatz optisch.
- **Nur Notebook-Editor hat den Einfügepfad.** Focus-Editor und Bucheditor stellen Chips dar und zerstören sie nicht (`.edit-cite-panel` ist im Fokus-Modus strukturell gesperrt).

**Beispiele:** [editor-toolbar.html](public/partials/editor-toolbar.html)

### Querverweis + Ziel-Picker

**Use:** „siehe Kapitel 3", „vgl. Abb. 3.2" — ein Zeiger auf eine Stelle im eigenen Buch, der beim Umbauen automatisch mitnummeriert. Derselbe Bauplan wie der Beleg-Chip (Marker mit Zeiger, aufgelöst beim Rendern), nur zeigt er ins Buch statt in die Bibliothek. Kein Slash-Menü-Eintrag: der Verweis ist inline und gehört an den Caret.

**Markup** — SSoT [public/js/xrefs/xref-html.js](public/js/xrefs/xref-html.js), nie von Hand schreiben:
```html
<span class="xref" data-xref="chapter" data-xref-id="42">Kapitel 3</span>
<span class="xref" data-xref="figure" data-xref-id="a1b2c3d4e5f6a7b8" data-xref-fmt="number">3.2</span>
```

**Klassen Verweis** [components/manuscript-content.css](public/css/components/manuscript-content.css):
- `span.xref` — gepunktete Grundlinie in `--mc-muted`, `white-space: nowrap`. Gilt in allen drei Oberflächen (`.page-content-view`, `.book-editor-page-body`, `.share-content`).
- `span.xref[contenteditable="false"]` — nur im Editor: `cursor: default` + `user-select: none` (atomar).

**Klassen Picker** [editor/notebook/edit-toolbar.css](public/css/editor/notebook/edit-toolbar.css) — teilt Panel, Liste und Aktiv-Zustand mit dem Beleg-Picker (`.edit-cite-*`), es ist dieselbe Interaktion:
- `.edit-xref-panel` — Variante des `.edit-cite-panel` (breiter)
- `.edit-xref-item`, `.edit-xref-preview`, `.edit-xref-title` — zweispaltige Trefferzeile (Vorschau + Titel)
- `.edit-xref-item[data-depth="2|3"]` — Einrückung nach Kapiteltiefe
- `.edit-bubble-btn--xref` — Auslöser in der Bubble-Toolbar (Icon `#list-tree`)

**Regeln:**
- **Der Zeiger ist die Wahrheit, der Verweistext ist Cache.** Wie beim Beleg-Chip — nur schärfer: **Nummern folgen der gerenderten Einheit, nicht dem Ziel.** Dasselbe Kapitel heisst im PDF-Profil mit römischer Nummerierung „Kapitel III", bei `numbering: 'none'` gar nicht (dann fällt der Verweis auf den Kapiteltitel zurück), und im Kapitel-Scope-Export zählt es ab 1. Jeder Ausgabeweg ruft darum [lib/xref-render.js](lib/xref-render.js)#`applyXrefsInHtml`, bevor sein Walker läuft.
- **Kein zweiter Zählautomat.** Der PDF-Renderer reicht seine bereits berechneten Kapitel-Labels herein ([lib/pdf-render/numbering.js](lib/pdf-render/numbering.js) bleibt SSoT); sonst nennte der Verweis eine andere Nummer als die Überschrift.
- **Verwaiste Verweise werden nie überschrieben.** Zeigt ein Marker auf ein gelöschtes Kapitel, bleibt der Text des Autors stehen und der Fund wird gemeldet (`meta.xrefUnresolved`) — nie ein „???" im Manuskript.
- **Die Nummer im Editor ist eine Vorschau** (nested-arabisch). Was im Dokument steht, entscheidet der Export.
- **`contenteditable` nie in der Persistenz** — identisch zum Beleg-Chip (`markXrefsAtomic` beim Mount, Server strippt beim Speichern).
- **Zurückhaltender stylen als den Beleg.** Ein Querverweis ist Teil des Satzes, kein Apparat: nur Grundlinie, keine Akzentfarbe. Sonst leuchtet ein Fachtext mit vielen Verweisen wie ein Weihnachtsbaum.
- **Nur Notebook-Editor hat den Einfügepfad** — wie beim Beleg.

**Beispiele:** [editor-toolbar.html](public/partials/editor-toolbar.html)

### Find-and-Replace

**Use:** Suchen/Ersetzen-Panel im Editor (Cmd/Ctrl+F).

**Klassen** [public/css/editor/notebook/find-replace.css](public/css/editor/notebook/find-replace.css):
- `.edit-find` (fixed Container), `.edit-find-row`
- `.edit-find-input` (Such-/Ersetzen-Input)
- `.edit-find-count` (Treffer-Anzeige)
- `.edit-find-btn` / `.edit-find-btn--toggle` / `--active`
- `.edit-find-close`

Nur einmal verwendet (Editor). Doku hier zur Auffindbarkeit für künftige Such-Features.

**Anker:** `.edit-find` ist `position: fixed` (teleportiert nach `<body>`), die Position wird in [public/js/editor/find.js](public/js/editor/find.js) aus der Box der Editor-Karte berechnet und per ResizeObserver nachgeführt — die Leiste wandert mit, wenn neben dem Editor eine Leiste aufgeht (Abschnitts-Chat, Ideen) oder geschlossen wird.

### Lookup-Popover (Figur-Lookup)

**Use:** Hover-/Click-Popover mit Detail-Info (z.B. Figuren-Lookup im Editor bei Ctrl+Click).

**Klassen** [public/css/editor/figur-lookup.css](public/css/editor/figur-lookup.css):
- `.figur-lookup`, `.figur-lookup-header`, `.figur-lookup-body`, `.figur-lookup-row`, `.figur-lookup-footer`, `.figur-lookup-link`
- Position: fixed, JS setzt Top/Left aus Cursor-Position

Bei neuen Popover-Komponenten dieses Markup-Schema übernehmen (Header/Body/Footer), Custom-Klassen-Präfix pro Use-Case (`.xxx-lookup`).

---

## Heading-Hierarchie in Karten

- `.card-title` — Karten-Titel (Header, h2-Niveau)
- `.card-subline` / `.card-subline-link` — Untertitel mit Timestamp/Save-Indicator
- `.section-heading` — Sub-Sektion innerhalb generierter Outputs (h3-Niveau)
- `.section-heading-top` — erste Section ohne oberen Abstand
- `.section-heading-sub` — Sub-Section innerhalb `.section-heading` (h4-Niveau, kleiner, weniger Abstand). Anlegen, sobald gebraucht — kein eigenes `.xxx-subheading` pro Karte.

Kein `<h3>`/`<h4>` innerhalb von Karten ohne diese Klassen — sonst kollidiert es mit globaler Heading-Cascade.

---

## Save-Indicator

**Use:** Karten mit auto-saving State (Editor, User-Settings, Book-Settings).

```html
<span class="save-indicator save-indicator--draft" x-text="$app.t('common.draft')"></span>
<span class="save-indicator save-indicator--offline" x-text="$app.t('common.offline')"></span>
```

CSS: [public/css/editor/focus/focus-mode.css](public/css/editor/focus/focus-mode.css). Inline in `.card-subline`.

---

## Presence-Pip (Live-Co-Editing-Marker)

**Use:** Initialen-Bubble neben einem Seitennamen (Seitenbaum) oder im Editor-Header, sobald ein anderer User dieselbe Seite gerade editiert (Heartbeat <90s). Multi-Device: derselbe User auf einem anderen Geräten erscheint mit Modifier `--self` (gestrichelte Border, leicht muted) statt mit fremder Akzentfarbe.

**Klassen** (CSS in [public/css/page/page-list.css](public/css/page/page-list.css)):
- `.presence-pip` — Basis-Initialen-Bubble, 16px hoch und mindestens so breit; wächst mit zwei Initialen, die nie umbrechen. Pro-User-Hue via `--avatar-hue`-Custom-Prop (Setter im Konsumenten-Markup).
- `.presence-pips` — Gruppe aller Pips einer Zeile (ein Pip je Gerät). Bricht um, Breite auf vier quadratische Pips begrenzt (mit zwei Initialen sind es zwei bis drei je Zeile): viele Geräte dürfen die Zeile nie über den Seitenbaum bzw. das Fenster hinausschieben, und der Name behält seinen Platz. Pips nie einzeln als direkte Kinder der Namenszeile.
- Farbe aller Initialen-Pips (`.presence-pip`, `.user-chip__avatar`, `.comment-rail__avatar`, `.book-share-avatar`): `hsl(var(--avatar-hue, 220) var(--avatar-bg-sl))` / `--avatar-fg-sl` / `--avatar-border-sl` — Sättigung+Helligkeit je Theme aus [tokens/colors.css](public/css/tokens/colors.css) (Share-Reader: [share/theme.css](public/css/share/theme.css)). Kein eigener Dark-Block im Konsumenten: das Theme hängt an `data-theme`, nicht an `prefers-color-scheme`.
- `.presence-pip--self` — Eigener User, anderes Gerät. Gestrichelte Border + opacity 0.85.

**Markup:**
```html
<span class="presence-pips" x-show="presenceFor(page.id).length">
  <template x-for="p in presenceFor(page.id)" :key="p.device_id || p.user_email">
    <span class="presence-pip"
          :class="{ 'presence-pip--self': p.is_self }"
          :style="`--avatar-hue: ${userAvatarHue(p.user_email)}`"
          :data-tip="p.is_self
            ? t('presence.self.editing', { device: p.device_label })
            : t('collab.presence.editing', { user: p.user_display_name })"
          x-text="userInitials(p.user_email)"></span>
  </template>
</span>
```

**Banner-Variante (Editor-Header):** `.editor-presence-banner` mit Modifier `--self` (muted-Hue, in [public/css/editor/shared/editor-chrome.css](public/css/editor/shared/editor-chrome.css)).

**Daten-Quelle:** `presenceFor(pageId)` ([public/js/app/app-collab.js](public/js/app/app-collab.js)). Server-Filter dropt nur die eigene aktuelle Session — eigene andere Geräte bleiben mit `is_self: true` in der Liste.

---

## Avatar-Menu

**Use:** User-Menü oben rechts (Profil, Logout, Sprache).

**Klassen** (CSS in [public/css/components/buttons-badges.css](public/css/components/buttons-badges.css) + erweitert):
- `.avatar-btn` / `.avatar-btn--active` — Trigger
- `.avatar-btn-img` (Foto) oder `.avatar-btn-initials` (Fallback)
- `.avatar-menu-panel` — Dropdown
- `.avatar-menu-header` (mit `-avatar`/`-text`/`-img`)
- `.avatar-menu-section`, `.avatar-menu-item`, `.avatar-menu-item--logout`
- `.avatar-menu-divider`, `.avatar-menu-label`
- `.avatar-menu-provider` + `-dot` (Provider-Indikator)

Markup: [public/partials/avatar-menu.html](public/partials/avatar-menu.html). Bei neuen Header-Dropdowns dieses Pattern wiederverwenden statt eigenes Menu zu bauen.

---

## Sofort-Tooltip (`data-tip`) — **Default-Variante**

**Harte Regel:** `data-tip` ist die bevorzugte Tooltip-Variante. Natives `title=` hat ~500ms Delay, der nicht abstellbar ist — zu langsam für jedes Hover-Feedback. Neue Tooltips werden grundsätzlich als `data-tip` gesetzt.

**Markup:** `data-tip="Mo: +1234"` (oder Alpine `:data-tip="..."`) auf beliebigem Element. Das Attribut bleibt — gerendert wird via geteiltem Layer.

**Implementation:** Ein einziges `.tip-layer`-Element wird beim ersten Hover via [public/js/tooltip.js](public/js/tooltip.js) in den Body gehängt und auf das jeweilige Target positioniert (fixed). Pseudo-Slots (`::before`/`::after`) auf den Targets bleiben so frei für eigene Decorations.

**Klassen** [public/css/components/tooltip.css](public/css/components/tooltip.css):
- `.tip-layer` (Wrapper, `position: fixed`), `.tip-bubble` (Inhalt), `.tip-arrow` (Dreieck).
- `data-placement="top|bottom"` schaltet die Pfeilseite. Auto-Flip nach unten, wenn oben kein Platz.
- `data-tip-at="pointer"` neben `data-tip`: der Tooltip steht auf Höhe des Mauszeigers und folgt ihm. Nur für hohe Ziele, die aus dem Fenster ragen können (Lesbarkeits-Streifen, Textvergleich eines Vorschlags im Abschnitts-Chat); ohne das Attribut ist die Oberkante des Ziels der Anker.
- `data-tip-side="bottom"` am Ziel oder einem Vorfahren: der Tooltip steht unten, solange dort Platz ist. Nur wo er oben genau das verdeckte, worauf sich der Knopf bezieht (Bubble-Toolbar unter einer Markierung).

**Wann `title=` ausnahmsweise erlaubt:**
- Reine Form-Inputs / Icon-Buttons, wo a11y-Screenreader-Hint wichtiger ist als Geschwindigkeit (`<button title="Schliessen">` etc.).
- In Konflikt-Fällen darf beides parallel gesetzt werden (`data-tip` für Sicht, `title` für Screenreader).

**Nicht erlaubt:**
- Neue Wert- oder Erklärungs-Tooltips als `:title=` ohne `data-tip` daneben — User-Präferenz, weil 500ms-Delay als störend empfunden wird.
- **Keine** `[data-tip]:hover::before` / `::after`-Selektoren — Pseudos auf dem Target gehören dem Element.

Gegated: [tooltip-data-tip.test.mjs](tests/unit/tooltip-data-tip.test.mjs) (`title=` im Markup nur neben `data-tip` am selben Element).

### Tastenkürzel im Tooltip

Hat eine Aktion ein Tastenkürzel, nennt ihr Tooltip es mit: `Bearbeiten (⌘E)` / `Bearbeiten (Strg+E)`. **Nie von Hand in den i18n-String schreiben** — sonst steht dort beides parallel („(⌘K / Strg+K)"), und die Übersetzung driftet gegen das Binding.

**Markup:** `:data-tip="withHotkey(t('editor.btn.editTitle'), 'edit')"` (aus einer Karte `$app.withHotkey(…)`). Das `aria-label` bleibt das reine Label — die Taste ist Sichthilfe, kein Teil des zugänglichen Namens.

**SSoT der IDs + Formatierung:** [public/js/hotkeys.js](public/js/hotkeys.js) (`HOTKEYS`). Plattform-Weiche über `$store.shell.isMac`: Mac zeigt Modifier-Glyphen in der dortigen Reihenfolge ⌃⌥⇧⌘ direkt am Key (`⌘⇧E`), sonst lokalisierte Namen mit `+` (`Strg+Shift+E`).

Die Tabelle listet **nur Kürzel, die an einem Element hängen** — die vollständige Dokumentation ist das Kürzel-Overlay ([partials/shortcuts.html](public/partials/shortcuts.html) mit dem nachgeladenen zweiten Teil [shortcuts-more.html](public/partials/shortcuts-more.html), `?`). Neues Kürzel an einem Icon: Eintrag in `HOTKEYS` **und** Zeile im Overlay; beides gegated durch [tests/unit/hotkey-tips.test.mjs](tests/unit/hotkey-tips.test.mjs) (Kürzel identisch in beiden Quellen, keine unbekannte oder unbenutzte ID).

### Kürzel-Hinweis nach dem Mausklick (`data-hotkey`)

Klickt der User eine Aktion mit der Maus an, die auch ein Tastenkürzel hat, erscheint es kurz unten mittig: `Speichern: ⌘S`. Der Tooltip nennt das Kürzel vor dem Klick, der Hinweis im Moment danach, wo es hängen bleibt.

**Markup:** `data-hotkey="<id>"` am Knopf, ID aus `HOTKEYS`; bedingt als `:data-hotkey="läuft ? 'ttsToggle' : null"`. Speichern-Knopf eines `$editKeys`-Formulars = `save`, Abbrechen/Schliessen mit Esc = `cancel`. Das × einer Leiste trägt das Kürzel, das sie auch öffnet (`chatOpen`, `pageIdeen`, `pageAblage` …), ebenso die Einträge im Menü am Titel (`hotkey` in [aside-modules.js](public/js/app/aside-modules.js)); der Breitengriff neben dem Notebook-Editor nennt «Leiste kurz gross» (`asideZoom`). Der Name kommt aus `data-hotkey-label` (wenn das Kürzel anders heisst als der Knopf), sonst aus `aria-label`, sonst aus dem ersten sichtbaren Text.

**Verhalten** ([public/js/shortcut-hint.js](public/js/shortcut-hint.js), [components/shortcut-hint.css](public/css/components/shortcut-hint.css)): ein globales Element, reine Anzeige, 4 s, in der obersten Ebene (offener `<dialog>`, Vollbild). Nicht bei Auslösung per Tastatur, nicht auf Touch/Stift, nicht im Fokus-Editor. Abschaltbar im Profil («Tastenkürzel nach dem Klick einblenden», je Gerät).

Gegated im selben Test: jeder `withHotkey`-Knopf und jeder Knopf, dessen Methode im selben Partial an `$editKeys` oder Esc hängt, trägt `data-hotkey`, ebenso jeder Knopf, der eine Leiste öffnet, schliesst oder darin blättert. Verhalten: [shortcut-hint.spec.js](tests/e2e-app/shortcut-hint.spec.js).

---

## Graph-Tooltip (vis-network)

**Use:** Hover-Detailkarte über einem Graph-Canvas — Figuren-Graph (Figur/Beziehung) und Motiv-Konstellation (Motiv/Thema). **Nicht** `data-tip`: dort hängt der Tooltip an einem DOM-Element, hier an einem Knoten im Canvas, den nur vis-network kennt.

**Markup:** ein leeres `<div id="…-tooltip" class="graph-tooltip"></div>` im Graph-Wrapper. Der Wrapper braucht `position: relative` — er ist der Bezugsrahmen.

**Klassen** [components/graph-tooltip.css](public/css/components/graph-tooltip.css): `.graph-tooltip` (versteckt), `.visible` (eingeblendet), plus die Inhaltszeilen `strong` (Titel), `em` (Untertitel, muted), `p` (Fliesstext). Karten-eigene Zusatzzeilen bleiben in der Karten-CSS (z.B. `.motiv-tip-stats`).

**Verhalten:** `createGraphTooltip(container, tipEl)` aus [public/js/graph-kit.js](public/js/graph-kit.js) liefert `{ show(html, clientX, clientY), hide() }`. Die Klemmung an den Container-Rändern (inkl. Umklappen auf die andere Cursor-Seite) steckt in der reinen `clampTipPos` — **nicht pro Graph nachbauen**.

**Pflicht:** `html` ist bereits escapt (`escHtml()`-Atome). Der Tooltip ist eine `innerHTML`-Sink wie jedes `x-html`.

---

## Graph-Steuerung (`.graph-controls`)

**Use:** Zoom, Einpassen und — wo nur der Graph ins Vollbild geht — Vollbild an einem vis-network-Graphen: Figurengraph, Familie, Soziogramm, Motiv-Konstellation. Die Knöpfe liegen **in** der Zeichenfläche, oben links, nie in einer Zeile darüber: sie verstellen den Ausschnitt, den man dabei ansieht, und bleiben im Vollbild am Bild.

**Markup:** direkt nach der Zeichenfläche, im selben `position: relative`-Rahmen, dessen Ecke mit der Zeichenfläche zusammenfällt:
```html
<div class="graph-controls" role="group" :aria-label="$app.t('graph.controls')">
  <!-- @include graph-controls -->
  <!-- eigene Knöpfe (Vollbild) danach: icon-btn icon-btn--ghost -->
</div>
```

**Mechanik:** die Karte liefert `zoomGraph(faktor)` und `fitGraph()`; Zoom-Schritt `zoomNetwork` und Einpassen `fitNetwork` stehen in [graph-kit/viewport.js](public/js/graph-kit/viewport.js). `fitNetwork` hält oben `CONTROLS_STRIP` frei, damit nach dem Einpassen kein Knoten unter den Knöpfen liegt; was der Graph selbst am oberen Rand zeichnet (Kapitel-Kopfzeile), beginnt darunter.

**Vollbild:** geht die ganze Karte ins Vollbild (Motiv, Plot, Ideen), steht der Knopf im Kartenkopf, weil er für alle Ansichten der Karte gilt. Geht nur der Graph ins Vollbild (Figuren), steht er in der Graph-Steuerung.

**Nicht hierher:** die Mindmap der Figur-Werkstatt (jsMind). Sie reicht eingepasst bis an den Rand, darum steht ihre längere Werkzeugleiste in der Kopfzeile des Abschnitts.

**Optik:** nur [components/graph-controls.css](public/css/components/graph-controls.css). Gegated: [graph-controls-single-place.test.mjs](tests/unit/graph-controls-single-place.test.mjs).

---

## Header-Actions

**Use:** Rechts-ausgerichtete Button-Cluster im Karten-Header (z.B. „Aktualisieren"-Button, Token-Stats).

**Klassen** [public/css/book/header-actions.css](public/css/book/header-actions.css):
- `.header-actions` — flex-Container
- `.header-action-cluster` — Sub-Gruppe mit reduziertem Gap
- Innerhalb: `.tok-stats` für Token-Counter

Nicht eigene Toolbar-Layouts pro Karte erfinden.

### Aktions-Trennstrich (`.action-sep`) — SSoT für gebündelte Aktionsreihen

**Use:** Der **einzige** Trenner zwischen semantischen Bündeln in einer horizontalen Aktionsreihe — egal ob Karten-Header (`.card-actions`), Editor-Toolbar oder eine Inline-Edit-Form-Aktionsleiste (z.B. Beat-Karte der Plot-Werkstatt). Trennstrich macht die Aktionstypen visuell unterscheidbar (commit-Paar ↔ Lifecycle-/State-Aktionen). **Kein** eigener Trenner pro Feature (kein `border-left`-Hack, kein `<hr>`, kein zweites Margin-Cluster).

**Markup (Karten-Header mit `.action-group`-Bündeln):**
```html
<div class="card-actions card-actions--grouped">
  <span class="action-group">
    <button>Prüfen</button>
    <button>Speichern</button>
  </span>
  <span class="action-sep" aria-hidden="true"></span>
  <span class="action-group">
    <button>Bearbeiten</button>
    <button>Fokus</button>
  </span>
</div>
```

**Markup (Inline-Icon-Aktionsleiste, direkt zwischen zwei Icon-Buttons):**
```html
<div class="plot-beat-edit-actions">
  <button class="icon-btn icon-btn--ghost ..."><!-- Speichern (check) --></button>
  <button class="icon-btn icon-btn--ghost ..."><!-- Abbrechen (x) --></button>
  <span class="action-sep" aria-hidden="true"></span>
  <button class="icon-btn icon-btn--ghost ..."><!-- Verwerfen (minus/rotate-cw) --></button>
  <button class="icon-btn icon-btn--ghost ... --danger"><!-- Löschen (trash) --></button>
</div>
```

**Klassen** ([public/css/components/card-form.css](public/css/components/card-form/card-actions.css)):
- `.action-group` — `display: contents` — semantischer Wrapper, kein Layout-Bruch zum Flex-Parent (nur nötig, wenn Bündel als Einheit angesprochen werden; bei direkten Geschwister-Buttons reicht der nackte `.action-sep`)
- `.action-sep` — 1 px Trennstrich (`var(--color-border)`), full-height via `align-self: stretch`; der umschliessende Container muss `display: flex` sein

**Mobile (≤700 px):** in `.card-actions--grouped` wird `.action-sep` ausgeblendet (Buttons stapeln ohnehin auf 100% Breite via Flex-Reflow). In kompakten Icon-only-Reihen, die nicht stapeln (z.B. Beat-Karte), bleibt er sichtbar.

**Wann nicht:** Reihen mit ≤3 Aktionen ohne semantische Bündel — bleiben flach, ohne Trenner. Trenner nur, wenn die Sektionen wirklich unterschiedliche Aktionstypen sind (z.B. „Form bestätigen/verwerfen" vs. „Datensatz-Lifecycle").

**Referenz:** [public/partials/editor-page-actions.html](public/partials/editor-page-actions.html) (View-Mode: 3 Gruppen × run/mode/side; Edit-Mode: 2 Gruppen × commit/mode), [public/partials/plot-beat-cell.html](public/partials/plot-beat-cell.html) (Beat-Edit: commit-Paar ↔ verwerfen/löschen).

---

## Command-Palette

**Use:** Globaler Power-User-Eintritt zu allen Features (Cmd/Ctrl+K bzw. `/`). Gruppierte Liste aus Karten, globalen Aktionen und Such-Providern (Seiten, Kapitel, Figuren, Orte, Szenen).

**Hero-Trigger** (auf Buch-Übersicht oben):
```html
<button type="button" class="palette-hero" @click="openPalette()">
  <span class="palette-hero-icon" aria-hidden="true">⌘</span>
  <span class="palette-hero-text" x-text="t('palette.hero.text')"></span>
  <kbd class="palette-hero-kbd">⌘K</kbd>
</button>
```

**Modal-Markup:** siehe [public/partials/palette.html](public/partials/palette.html) (per `x-teleport="body"` — fixed-Overlay aus transformiertem Eltern-Container befreit).

**Klassen** ([public/css/components/feature-tiles.css](public/css/components/feature-tiles.css)):
- `.palette-hero` / `-icon` / `-text` / `-kbd` — Hero-Trigger im Home
- `.palette-overlay` — Fullscreen-Overlay mit Backdrop-Blur
- `.palette-panel` — zentriertes Modal, feste Höhe (unabhängig von der Trefferzahl) am sichtbaren Band (`--palette-band-*`, Bildschirmtastatur)
- `.palette-head` — Kopfzeile: Such-Input + `.palette-close` (×, nur ≤ 600 px)
- `.palette-input` — Such-Input (mit `role="combobox"`, `aria-controls`)
- `.palette-list` (`role="listbox"`) + `.palette-section` + `.palette-section-label`
- `.palette-item` / `--active` / `--disabled` (`role="option"`)
- `.palette-item-label` / `.palette-item-desc`
- `.palette-mode` + `.palette-mode-pill` — aktive Prefix-Mode-Anzeige (`>` Befehle, `#` Seiten, `!` Kapitel, `@` Figuren, `$` Orte, `%` Szenen)
- `.palette-legend` + `-grid` + `-row` — Prefix-Legende bei leerem Input
- `.palette-mark` — Fuzzy-Match-Highlight im Item-Label
- `.palette-empty` / `.palette-toast`

**SSoT:** Karten/Aktionen/Provider stehen in [public/js/cards/feature-registry.js](public/js/cards/feature-registry.js), nicht im Template. Neuer Eintrag → dort, nicht hier.

**Kein zweiter Such-Trigger:** Jede neue „Spotlight"-/„Quick-Switcher"-Idee zuerst in Palette-Provider einbauen, kein paralleles Modal.

---

## Routing / Deep-Links (URL-Pflicht)

**Use:** Jedes Feature mit eigener Hauptansicht (Karte, Detail, Editor-Modus, Modal mit dauerhaftem Zustand) braucht eine eigene URL. State, der nicht in der URL steht, ist nicht teilbar, nicht bookmarkbar, geht beim Reload verloren und ist im Plausible nicht messbar. Single-Source-of-Truth für Sichtbarkeit ist die URL — nicht der Show-Flag.

**Schema** (siehe [public/js/app/app-hash-router.js](public/js/app/app-hash-router.js)):
```
#profil[/:reiter]                                 ← Profil & Einstellungen (general · devices · ai · dict · danger)
#book/:bookId                                     ← Buch-Übersicht
#book/:bookId/<view>                              ← Buchebenen-Karte ohne Selektion
#book/:bookId/page/:pageId                        ← Seite im Editor
#book/:bookId/figur/:figId | ort/:ortId | szene/:szId
#book/:bookId/bewertung[/:reviewId]               ← Buchbewertung, optional mit geöffneter Bewertung
#book/:bookId/kapitel[/:chapterId[/:reviewId]]     ← Kapitelbewertung, optional mit geöffneter Bewertung
```

Bekannte Views: `figuren`, `orte`, `szenen`, `ereignisse`, `kontinuitaet`, `bewertung`, `kapitel`, `chat`, `uebersicht`, `stats`, `stil`, `fehler`, `einstellungen`, `finetune`, `export`, `pdf`.

**Regeln:**
- **Neue Karte → eigener View-Slug** in `_computeHash()` ([app-hash-router/build.js](public/js/app/app-hash-router/build.js)) **und** Apply-Zweig in `_applyHash()`. Slug kurz, deutsch, Kleinbuchstaben (passt zu bestehenden: `bewertung`, `einstellungen`).
- **Selektion (`selectedFigurId` etc.) muss in der URL** stehen, sonst Reload verliert die Auswahl. Pattern: eigene Sub-Route `#book/:bookId/<entity>/:id`.
- **Push vs. Replace:** gleiche Kategorie (z.B. Figur ↔ Figur) = Replace, Wechsel = Push. Liefert `_hashCategory()` automatisch — neue Aliase (`figur` → `figuren`) dort eintragen.
- **Watcher auf neue State-Felder, die in der URL landen** ([app-hash-router/setup.js](public/js/app/app-hash-router/setup.js)#`_setupHashRouting`; Karten-Flags aus `EXCLUSIVE_CARDS` kommen automatisch). Ohne Watcher kein Auto-Sync; Hash-Stand driftet.
- **Feature-Registry** ([public/js/cards/feature-registry.js](public/js/cards/feature-registry.js)): jeder neue Toggle bekommt einen Eintrag mit Show-Flag-Key, der in `ALLOWED_KEYS` von [routes/usage.js](routes/usage.js) gespiegelt ist. Recency-Tracking (Palette „Zuletzt") triggert auf rising-edge des Show-Flags und braucht den exakten Key.
- **Exklusivität / Home-Klick / View-Reset** sind Registry-driven ([public/js/cards/feature-registry.js](public/js/cards/feature-registry.js)#`EXCLUSIVE_CARDS`). `_closeOtherMainCards`, `resetView` und `_maybeOpenBookOverview` ([public/js/app/app-view/](public/js/app/app-view/)) iterieren ausschliesslich über diese Liste — neue Hauptkarte braucht **nur** einen `{ key, flag }`-Eintrag dort, keine zusätzliche Stelle in app-view.js. `key` matcht das Argument von `_closeOtherMainCards(keep)`. Auch nicht-Palette-Karten (`kapitelReview`, `userSettings`) gehören rein, sobald sie sich gegenseitig ausschliessen. Test: [tests/unit/card-exclusivity.test.mjs](tests/unit/card-exclusivity.test.mjs) deckt Home-Klick-Regression ab.
- **Plausible-Tracking:** `_writeHash` triggert nach jedem Push/Replace `plausible('pageview')`. Eigene URL = eigene Metrik, ohne Code-Änderung an Analytics.
- **Test:** [tests/unit/hash-router.test.mjs](tests/unit/hash-router.test.mjs) ergänzen für jede neue View/Selektion (Push/Replace + Apply-Roundtrip).

**Anti-Pattern:**
- Karte zeigen via reinem Show-Flag ohne URL-Pendant → Reload verliert Ansicht, „Link mir mal X" geht nicht.
- Selektion nur in lokalem Sub-State (Karte hält `selectedXxxId` selbst) → Hash kann nicht synchronisieren.
- Modal/Drawer mit dauerhaftem Inhalt (z.B. eigener Settings-Bereich) ohne URL — gleiche Regel wie Karten.

**Ausnahmen** (kein eigener Hash):
- Kurzlebige Overlays ohne Inhalts-State: Confirm-Dialog, Toast, Sofort-Tooltip, Avatar-Menu, Edit-Bubble-Toolbar.
- Editor-Sub-Modi (Edit, Fokus, Findings) — sie hängen am Page-Hash; Modus selbst wird nicht gehashed (würde sonst Back-Button-Verhalten zerschiessen).
- Command-Palette (öffnet via Shortcut, schliesst sofort wieder; kein Inhalts-State).

---

## Book-Overview-Tiles

**Use:** Default-Home beim Buchwechsel ([public/partials/bookoverview.html](public/partials/bookoverview.html)) — und, mit denselben Klassen, das Kapitel-Dashboard der Kapitel-Bewertung ([public/partials/kapitelreview-dashboard.html](public/partials/kapitelreview-dashboard.html)) sowie die „Meine Statistik"-Karte. Die Formatierer dahinter (`_fmtNum`, `_fmtNormseiten`, `tileFehlerLabel`, `tileInitials`) liegen darum geteilt in [public/js/cards/tile-format.js](public/js/cards/tile-format.js), nicht in `book-overview/`. Tile-Grid mit Inline-SVG-Visualisierungen (Sparkline, Donut, 7-Tage-Bars, Stacked-Bar, Sterne) — bewusst **kein Chart.js-Lazy-Load** (Tiles laden sofort, wenig Daten).

**Klassen** ([public/css/book-overview/base.css](public/css/book-overview/base.css)):
- `.book-overview .overview-grid` — `repeat(auto-fit, minmax(220px, 1fr))` + `grid-auto-flow: row dense` (verhindert Whitespace-Inseln bei `--hero`/`--medium`/`--wide`-Spans)
- `.overview-tile` — Basis-Tile, optional `.internal-link` für klickbar. Fläche ohne sichtbaren Rahmen (Rand transparent, Radius `lg`): die Übersicht ist ein Raster von Flächen, keine Kästen in der Karte; nur `--cta` zeigt die Kante.
- Spans: `.overview-tile--hero` (span 2), `.overview-tile--medium` (span 2), `.overview-tile--wide` (full-width). In der Buch-Übersicht hängt der 2er-Span an der **Grid-Breite** (`.overview-grid--cq`, Container-Query `overview-grid` ab 460 px, dort sind zwei Spuren sicher) — mit sichtbarem Seitenbaum kann das Grid einspaltig sein, und ein viewport-gesteuerter Span erzeugte dann eine implizite zweite Spur (horizontaler Scroll). Kapitel-Dashboard und „Meine Statistik" behalten den Viewport-Breakpoint (≥720px): in „Meine Statistik" sitzt eine Combobox im Grid, deren Dropdown ein Query-Container falsch positionieren würde.
- Tile-Innenleben: `.overview-tile-label` (Header), `.overview-hero-row`/`-num`/`-value`/`-unit`, `.overview-substats`/`-substat`, `.overview-sparkline`, `.overview-trend-meta`/`-pct` (`--up`/`--down`)
- 7-Tage-Bars: `.overview-bars7` + `-col`/`-track`/`-fill` (`--pos`/`--neg`)/`-label`, `.overview-bars7-total`
- **Sparkline** (Zeichen-Verlauf, Kapitel-Entwicklung): `@include tile-sparkline` in einem `x-data="{ spark: () => … }"`, Geometrie + Hover-Spalten nur aus [cards/sparkline.js](public/js/cards/sparkline.js) (Kalenderachse), die Karte liefert Punkte, Label und Farbe. Zuwachs-Text nur über `_fmtDeltaChars`/`_fmtDeltaPct` (tile-format.js): ohne Änderung «unverändert», unter 1 % eine Nachkommastelle. Gegated: [sparkline-single-place.test.mjs](tests/unit/sparkline-single-place.test.mjs).
- **Gestapelter Balken mit Legende** (Szenen-Wertung, Plot-/Ideen-Stufen, Bearbeitungsstand): `@include tile-stacked-bar` in einem `x-data="{ segs: () => … }"`, Segmente nur aus [cards/stacked-bar.js](public/js/cards/stacked-bar.js); Legende «Zahl Label», Tooltip je Segment. Gegated: [stacked-bar-single-place.test.mjs](tests/unit/stacked-bar-single-place.test.mjs).
- **Balken um den Median** (`.overview-chapter-bar-track--diverge`: Verteilung, Befunde, Lektoratszeit, Längenverteilung im Buchorganizer): Zeilen nur aus `divergingRows` ([cards/diverging.js](public/js/cards/diverging.js), Log-Skala). Ohne aussagekräftigen Median (`showMedian`) weder Balken noch Prozent. Gegated: [diverging-single-place.test.mjs](tests/unit/diverging-single-place.test.mjs).
- Donut: `.overview-donut-row` + `.overview-donut` + `-text`/`-meta`
- Heute-Ring: `.overview-today-ring` (Modifier `--reached` flippt Stroke auf success-Farbe und pulsiert beim Übergang dreimal per `overviewTodayPulse`; **kein Dauerpuls** — eine endlose `stroke-opacity`-Animation zeichnet jeden Frame das ganze Dokument neu und verdoppelte die Tipp-Latenz im Notebook-Editor auf grossen Abschnitten). Respektiert `prefers-reduced-motion`. Bei 0 % bleibt der Bogen weg (`x-show`, alle Donuts): mit runder Kappe malt auch eine Strichlänge 0 einen Punkt. Liegt der Vergleichsstand vor gestern, steht „≈ seit …" darunter (wie im Kopf). Math via `overviewTodayRing()` in [public/js/book-overview.js](public/js/book-overview.js).
- Streak-Heatmap: `.overview-streak-grid` (53 Spalten × 7 Reihen, GitHub-Stil) + `.overview-streak-week` (`display: contents` als logische Wochen-Gruppe) + `.overview-streak-cell--lvl0..4` (`color-mix(--color-accent, --color-bg)`-Stufen), `--empty` (visibility hidden für Future-Cells), `--future` (opacity-Reduce). Plus `.overview-streak-meta` (Stats-Reihe), `.overview-streak-legend` (kleine Cells als Skala). Markup nur über `<!-- @include streak-heatmap -->` ([streak-heatmap.html](public/partials/streak-heatmap.html)), Raster und Achsen (`monthLabels`, `dayLabels`) aus [streak-grid.js](public/js/streak-grid.js)#`buildStreakGrid`; Konsumenten: Buch-Übersicht und Meine Statistik, je mit eigener Zellfarbe und eigenem Tooltip. Gegated: [streak-heatmap-single-place.test.mjs](tests/unit/streak-heatmap-single-place.test.mjs). Math via `overviewStreakHeatmap()` — Quartil-Bucketing der positiven Tagesdeltas, Streak bricht bei null/negativem Delta (heutiges Null-Delta zählt nicht als Bruch).
- Fehler-Bars: `.overview-error-bars` + `-bar-item`/`-head`/`-typ`/`-count`/`-track`/`-fill`
- Bewertung: `.overview-stars` mit `renderStars` (`.stars-rating`, wie auf den Bewertungs-Karten), `.overview-review-meta`/`-date`/`-trend`
- Figuren-Chips: `.overview-fig-row` + `-count`/`-count-unit`/`-chips`/`-chip`/`-name`/`-avatar` (Avatar-Farbe via `[data-idx="0|1|2"]`)
- Soundtrack-Liste: `.overview-song-list` + `-item`/`-dot` (Akzent-Punkt via `--card-accent`)/`-titel`/`-interpret`/`-count` (Top-Songs nach Häufigkeit, Math via `overviewTopSongs()`/`overviewSongsCount()` in [public/js/book-overview/songs.js](public/js/book-overview/songs.js))
- Fehler-Hinweis: `.status-banner--warn.overview-notice` (über dem Grid, `role="status"`) mit Retry-Button. Sichtbar via `overviewLoadErrors.length > 0`, wenn ein Endpoint auch nach Retry ausfiel. Verhindert, dass ein leeres Tile als „keine Daten" fehlgedeutet wird. Ein **403** ist kein Ladefehler (Leser ohne Editor-Recht sehen Figuren/Schauplätze/Szenen/Songs nicht): der Endpoint landet in `overviewForbidden`, das Tile bleibt aus, kein Banner. Die Fehlerliste wird bei jedem Load-Start geleert; ein ausgefallener Teil behält beim selben Buch seinen letzten Stand ([apply-bundle.js](public/js/book-overview/apply-bundle.js)).
- Kennzahl mit Trendpfeil (`.overview-consistency-value` + `.mystats-trend`, «Meine Statistik»): Zahl und Pfeil sind eine Einheit, der Pfeil steht immer rechts neben der Zahl auf ihrer Grundlinie (`nowrap`). Fehlt der Platz, rückt die ganze Kennzahl in die nächste Rasterzeile (Mindestspalte 96px statt 72px) — nie nur der Pfeil. Regel in [components/my-stats.css](public/css/components/my-stats.css).
- Bezugs-Label: `.overview-tile-scope` im Tile-Header, wenn ein Tile andere Daten zählt als seine Nachbarn (Lektorat-Abdeckung „alle Benutzer", Lektoratszeit/Letzte Bewertung „nur deine").
- Stand-Hinweis: `.card-hint` unter der Hero-Zahl (`overviewSnapshotAsOf()`), solange der Live-Stand unvollständig ist und die Zahlen aus dem letzten Snapshot kommen. Live gilt nur, wenn **jeder** Abschnitt des Buchs einen Schätzwert hat (`completeLiveBookStats`).
- Werkzeug-Kachel ([bookoverview-tools.html](public/partials/bookoverview-tools.html), [book-overview/tools.js](public/js/book-overview/tools.js), CSS [book-overview/tools.css](public/css/book-overview/tools.css)): erstes Tile, `--wide`, zeigt **dieselben** Karten wie die Command-Palette (`featureCtx()` + `visiblePaletteFeatures`, ohne Übersicht/Hilfe/Einstieg) nach Registry-Gruppen im Spaltensatz (`.overview-tools-groups`, `break-inside: avoid`), darüber «Zuletzt» (`recentFeatures`). Klappt über `collapsible` (x-model `overviewToolsOpen`); eingeklappt bleibt nur «Zuletzt» + «Alle N zeigen». Der Zustand ist persönlich und gespeichert (`app_users.overview_tools_collapsed`, über `pending-prefs.js`). Einträge `.overview-tool` eckig, die Markierung «braucht eine Komplettanalyse» ist `.dot` (`dependsOnKomplett` und `overviewNeedsAnalysis()`), Zahlen rechts nur aus schon geladenen Übersichtsdaten. Klicks darin zählen als Quelle `tools`.
- Leerzustand-CTA: `.overview-tile--cta` (gestrichelter Rahmen, erbt den Hover des klickbaren Tiles) + `.overview-cta-body`/`-text` (muted)/`-action` (Primary-Akzent). Ein **kombiniertes** Tile, wenn das Buch Seiten hat, aber Figuren/Schauplätze/Szenen noch fehlen (`overviewNeedsAnalysis()`), Klick startet die Komplettanalyse. Statt drei leerer Zählkacheln kommentarlos auszublenden. Entfällt, wenn diese Endpoints mit 403 antworteten (Leser) — ein CTA ohne ausführbare Aktion ist kein Leerzustand. Dasselbe gilt für das Wortschatz-Tile ohne Scan, wenn die Wortschatz-Karte nicht geöffnet werden darf.

**Ausgeschlossene Kapitel** (`excluded` im Baum, samt Unterkapiteln; Kaskade nur über [book/chapter-excluded.js](public/js/book/chapter-excluded.js), gegated: [chapter-excluded-single-place.test.mjs](tests/unit/chapter-excluded-single-place.test.mjs)) fehlen in Kapitel-Verteilung, Präsenz-Matrizen, Befund- und Lektoratszeit-Balken und in allen Medianen; die Kapitelzahl im Hero zählt sie mit. **Median 0:** die Divergenz-Balken skalieren dann nach Wert/Maximum und blenden das Δ%-Label aus.

**Präsenz-Matrizen:** Kopfzeile und Namensspalte bleiben beim Scrollen stehen. Je Matrix ein Tabstopp, Pfeiltasten, Home und End bewegen den Fokus ([grid-keys.js](public/js/cards/grid-keys.js)).

**Recht vor Klick:** führt ein Tile in eine andere Karte, ist es nur klickbar, wenn `overviewCanOpen(key)` die Karte zulässt; sonst bleibt es reine Anzeige. Enthält das Tile weitere Klickziele oder eine Liste, ist es kein `.internal-link`, sondern `--area-click` mit dem Titel-Knopf aus [tile-open-title.html](public/partials/tile-open-title.html).

**Klick-Verhalten:** klickbar ist ein Tile als `div.overview-tile.internal-link` (Tastatur über die globale Delegation, nicht selbst verdrahten) oder als `button.overview-tile` (Admin-Startseite). Beide zeigen Hover über Border, Hintergrund und Shadow.

**Neuer Tile-Typ:** Bestehende Tile-Klassen wiederverwenden, SVG inline ins Markup, keine externe Vis-Lib für Overview einführen.

### Tile-Size-Policy

Verbindlich pro Tile-Typ. `grid-auto-flow: row dense` füllt mittlere Lücken, Tail-Lücken in der letzten Zeile sind erlaubt. Tiles werden **nie zwischen** anderen Tiles leer gelassen — Span entweder fix grossgenug oder klein genug, dass Dense-Packing die Lücke schliesst.

| Tile | Span | Begründung |
|------|------|-----------|
| Werkzeuge | `--wide` (full) | Immer zuoberst; alle Karten des Buchs in Gruppen-Spalten |
| Snapshot (Hero) | `--hero` (2) | Hero-Zahl + 5 Sub-Stats brauchen Zeile |
| Trend (Sparkline) | small (1) | SVG skaliert, Trend-% darunter. Ausgeblendet, sobald das Ziel-Tile steht (das zeigt den Fortschritt bereits) |
| 7-Tage-Bars | small (1) | 7 schmale Bars |
| Heute-Ring | small (1) | Donut + kurze Meta |
| Streak-Heatmap | `--wide` (full) | 53 Wochen × 7 Tage Grid, eigene Zeile |
| Coverage (Donut) | small (1) | Donut + Meta |
| Top-Fehlertypen | small (1) | Bars vertikal gestapelt |
| Letzte Bewertung | small (1) | Sterne + Datum |
| Figuren / Szenen / Schauplätze (Chips) | small (1) | Count + 3-6 Chips, max 2 Zeilen |
| Figuren-Präsenz-Matrix | `--medium` (2) | Spalten-Header (vertikal rotiert) braucht Höhe; mehrere Top-Figuren brauchen Cell-Reihe |
| Schauplatz-Präsenz-Matrix | `--medium` (2) | analog zur Figuren-Matrix |
| Kapitel-Verteilung (Bar+Meta-Liste) | `--medium` (2) | Bar + 5 Meta-Zellen (Δ%, Z, NS, W, S) brauchen horizontalen Platz, sonst wrap |
| Lektorat-Findings pro Kapitel | `--medium` (2) | analog: Bar + Δ% + Count |
| Lektoratszeit pro Kapitel | `--medium` (2) | analog: Bar + Δ% + Dauer |
| Zuletzt bearbeitet (Page-Liste) | `--medium` (2) | Direkt nach den Werkzeugen, mit Knopf «Weiterschreiben»; Name + Z + NS + Kapitel-Tag pro Zeile |
| Soundtrack (Top-Songs) | small (1) | Count + 6 Songs (Titel + Interpret + Häufigkeit) als kompakte Liste |
| Wortschatz (MTLD/MATTR + Peer-Median) | small (1) | Zahl + Vergleichszeile + 2 Sub-Stats, vertikal; ohne Scan Hinweis-Tile (`--cta`) |
| Kapitel-Umfang (Hero, Kapitel-Dashboard) | `--hero` (2) | Hero-Zahl + 5 Sub-Stats + Fusszeile mit längster Seite |
| Kapitel: letzte Bewertung / Lektorat / Top-Befunde / Schauplätze / Szenen | small (1) | Sterne bzw. Donut, Bars und Chip-Cluster — vertikale Struktur |
| Kapitel: Figuren-Rangliste | `--medium` (2) | Avatar + Name + Balken + Zahl pro Zeile brauchen horizontalen Platz |
| Kapitel: Stil & Lesbarkeit | `--medium` (2) | 3-Spalten-Raster Metrik / Kapitelwert / Buchwert, 7 Zeilen |

**Regel:** Wer einen neuen Tile-Typ hinzufügt, ergänzt diese Tabelle und wählt Span nach demselben Prinzip — Content mit horizontaler Struktur (Bars/Liste/Matrix) → medium; Content mit vertikaler Struktur (Donut, Sparkline, Chip-Cluster) → small. Hero und full-width nur für die im Header dokumentierten Sonderfälle (Snapshot, Streak).

**Container-Query:** `.overview-tile` hat `container-type: inline-size`. Chapter-Row-Reflow (`@container (max-width: 380px)` in [public/css/book-overview/base.css](public/css/book-overview/base.css)) greift, falls ein Listen-Tile doch auf small fällt (Mobile/2-Spalten-Viewport), und bricht das 3-Spalten-Grid in einen Stack — keine zerquetschten Meta-Zellen.

---

## Container-Queries vs. Media-Queries

**Wann was:** Komponente in **fixem Layout-Slot** (Seitenbaum 280 px breit, Modal 600 px max) → `@media (max-width: …px)`. Komponente in **variablem Slot** (Tile-Grid mit `--hero`/`--medium`/small-Spans, Drawer-Content das je nach Höhe scrollt) → `@container (max-width: …px)`.

**Bestehender Stand:**
- [public/css/book-overview/base.css](public/css/book-overview/base.css) — `.overview-tile` hat `container-type: inline-size`. Chapter-Row-Reflow (`@container (max-width: 380px)`) bricht 3-Spalten-Grid in Stack, falls Tile auf small fällt.

**Pflicht-Pattern:**
```css
.foo-container {
  container-type: inline-size;
  container-name: foo;
}
@container foo (max-width: 380px) {
  .foo-child { … }
}
```

**Regeln:**
- Kein Mix in derselben Regel — entweder Media- oder Container-Query, nicht beide gleichzeitig.
- Mobile-Regel mit Viewport-Bezug (Phone-Layout, Touch-Targets) → Media. Mobile-Regel mit Slot-Bezug (Tile schmal weil 2-Spalten-Grid auf Tablet) → Container.
- Container-Name setzen, sobald mehr als ein Container im Komponenten-Baum nistet.

### Touch (iPad, Tablets, Phones)

**Touch ändert das Verhalten, nicht die Grösse.** Die App sieht auf dem iPad aus wie auf dem Desktop: gleiche Schrift, gleiche Knopf- und Zeilenhöhen, gleiche Dichte. Keine `@media (pointer: coarse)`-Regel vergrössert Knöpfe, Felder, Comboboxen, Menü- und Baumzeilen oder Symbol-Knöpfe ([icon-btn.css](public/css/components/icon-btn.css)). **Why:** die App ist eine dichte Arbeitsoberfläche für wenige, geübte Nutzer; fingergrosse Controls kosten auf dem iPad sichtbar Zeilen und Übersicht, und der Wunsch ist ausdrücklich dasselbe Bild auf allen Geräten. Gegated: [compact-control-height.spec.js](tests/e2e-app/compact-control-height.spec.js) (Touch-Höhe = Desktop-Höhe).

Was Touch braucht, ist Verhalten. Bezug ist der **Zeiger**, nicht die Breite — ein iPad im Querformat ist so breit wie ein Laptop: Hover-Ersatz an `@media (hover: none)`, Erkennung in JS über `(hover: none) and (pointer: coarse)`.

- **Kein Tap-Tooltip:** nach einer Touch-Berührung zeigt [tooltip.js](public/js/tooltip.js) keinen `data-tip` (emulierte mouseover/focus) — er bliebe sonst über dem angetippten Knopf stehen. `aria-label` bleibt der Name.
- **Long-Press ohne Textauswahl:** Elemente mit `x-long-press` sperren auf Touch Auswahl und iOS-Callout ([context-menu.css](public/css/components/context-menu.css)), Eingabefelder darin bleiben markierbar.
- **Kein Fokus-Zoom auf iOS/iPadOS:** [ios-viewport.js](public/js/ios-viewport.js) ergänzt dort `maximum-scale=1` (Safari ignoriert es fürs Pinch-Zoom, unterdrückt aber den Auto-Zoom auf Felder < 16px). Die 16px-Regeln je Feld (`max-width: 768px`) bleiben für das Phone-Layout.
- **Prüfen:** iPad-Emulation mit `isMobile: true, hasTouch: true` (Chromium matcht dann `pointer: coarse`/`hover: none`).

---

## Print-Styles

**Status:** Nicht supported. Browser-Print für Karten/Editor ist undefiniert. Wer ein Buch oder einen Bericht als PDF braucht, nutzt den Custom-PDF-Export ([routes/jobs/pdf-export.js](routes/jobs/pdf-export.js)).

Kein eigenes `@media print {}` pro Karte einführen — der Aufwand für sauberes Print-Layout wäre erheblich (Page-Breaks, Header/Footer, Schwarzweiss-Fallbacks) und nicht im Scope.

---

## Drawer / Side-Panel

**Status:** Aktuell **kein generisches Drawer-Pattern**. Drawer-artige Inhalte existieren nur als `.heatmap-detail` ([heatmap.css](public/css/analysis/heatmap.css)) — Detail-Box unter der Heatmap-Tabelle, nicht als Slide-In-Side-Panel.

**Wann anlegen:** Sobald ein zweiter Konsument auftaucht (Findings-Detail-Drawer, Figuren-Detail-Drawer, Chat-Side-Panel im Editor). Dann hier dokumentieren, nicht ad-hoc daneben bauen.

**Vorbedingungen für globales Drawer-Pattern:**
- `--z-overlay` (2000) als Layer; Backdrop optional (Modal-Charakter ja → Backdrop, persistenter Begleitpanel → kein Backdrop).
- Slide-In-Animation via `--transition-emphasized`, mit `prefers-reduced-motion`-Fallback (kein Slide, nur Fade).
- Focus-Trap analog `.confirm-overlay` wenn Modal-Charakter.
- `aria-labelledby` + `role="dialog"` (Modal) bzw. `role="complementary"` (persistent).
- Geometrie: feste Breite (z.B. 360 px) mit `min(360px, 100vw - 32px)`-Cap für Mobile.

**Bis dahin:** Detail-Inhalt unter der Liste rendern (analog `.heatmap-detail`) oder als Karte mit `_closeOtherMainCards` (analog Editor + Chat).

---

## Chef-Taste / Boss-Key (`.boss-screen`)

**Use:** Ein-Tasten-Privacy-Vorhang. Im Seiten-Editor (Notebook-Edit-Modus oder Fokus-Modus) blendet `F9` sofort einen reinschwarzen Vollbild-Vorhang über die gesamte App; beliebige Taste oder Klick blendet ihn wieder aus. Reines Schwarz, kein Inhalt, `cursor: none` — maximal unauffällig.

**Markup** (Top-Level in [public/index.html](public/index.html), Geschwister der Session-Banner):
```html
<div class="boss-screen" x-show="bossScreenActive" x-cloak
     @click.prevent.stop="bossScreenActive = false"
     aria-hidden="true"></div>
```

**CSS** ([public/css/layout/layout-base.css](public/css/layout/layout-base.css)): `position: fixed; inset: 0; z-index: var(--z-boss-screen)` (13000 — über allem inkl. Toast/Modal/Banner), `background: #000`, `cursor: none`.

**Logik:** State-Flag `bossScreenActive` in `shellState` ([app-state.js](public/js/app/app-state.js)). Trigger + Dismiss in `handleBossKey` ([editor/shortcuts.js](public/js/editor/shortcuts.js)), via Capture-Listener `@keydown.capture.window` am `<body>` — läuft vor der regulären Hotkey-Kette und schluckt bei aktivem Vorhang jeden Tastendruck (`stopImmediatePropagation`), damit nichts ins Dokument getippt wird. Gate: `this.editMode` (Notebook-Edit; Fokus-Modus hat editMode ebenfalls true).

---

## Z-Index-Stack

**Pflicht-Tokens** ([public/css/tokens/scale.css](public/css/tokens/scale.css)). Die Tabelle spiegelt die Datei 1:1 (gegated: [design-token-tables.test.mjs](tests/unit/design-token-tables.test.mjs)). Hartcoded `z-index: 9999` o.ä. nur, wenn der Layer wirklich neu ist — dann Token ergänzen, nicht ad-hoc setzen.

| Token | Wert | Verwendung |
|-------|------|-----------|
| `--z-base` | 1 | In-flow Standard, `position: relative`-Sticky-Anker (z.B. Heatmap-Body-Cells, Book-Overview-Tile-SVG-Layer) |
| `--z-sticky` | 100 | Sticky Inhalts-Header in Listen/Heatmaps (`.heatmap-table thead`, sticky Filter-Bars) |
| `--z-header` | 200 | Sticky Card-Header, Toolbar-Header (Avatar-/Komplettstatus-Popover-Panels) |
| `--z-spellcheck` | 400 | LanguageTool-Overlay (Unterstreichungen über dem Text) — über Inhalt, unter Docks/Popovern |
| `--z-dock` | 500 | Schwebende Docks über dem Seitentext: Vorlesen (`.tts-dock`), Diktat (`.stt-dock`) — über dem LT-Overlay, unter Popovern |
| `--z-popover` | 1000 | Synonym-Picker, Figur-Lookup, Combobox-Dropdown, Focus-Counter, Token-Setup-Inline-Hint, Ideen-Move-Picker, Graph-Tooltip |
| `--z-overlay` | 2000 | Palette-Overlay, Fokus-Modus-Karte, künftige Fullscreen-Trigger ohne Modal-Charakter |
| `--z-popover-top` | 2050 | Nach `<body>` teleportierte Popover: `.context-menu`, `.picker-popover`, `.entity-ref-preview`, `.lektorat-tip` — über Overlay-/Fokus-Modus-Ebene, sonst lägen sie unsichtbar unter der Karte, aus der sie geöffnet wurden; unter Toolbars und Tooltip |
| `--z-toolbar` | 2100 | Edit-Bubble-Toolbar, Slash-Menü, Find-and-Replace — über der Vollbild-/Fokus-Karte, weil sie auf Selektion reagieren |
| `--z-modal` | 9500 | Confirm-Dialog Overlay-Backdrop |
| `--z-banner` | 10000 | Session-Banner, Dev-Banner (oben fixed, über Karten und Palette, unter Modal-Panel) |
| `--z-modal-front` | 11000 | Confirm-Dialog Panel — über Banner und Palette, weil Dialog aus jedem Kontext getriggert werden kann |
| `--z-toast` | 12000 | Reserviert für künftige Toasts/Snackbars (siehe Section „Toast/Snackbar") |
| `--z-tooltip` | 12500 | Geteilter `[data-tip]`-Layer (`.tip-layer`) — über jeder Ebene, deren Knöpfe ihn auslösen (Vollbild-Karte, Toolbars, Palette, Toasts) |
| `--z-boss-screen` | 13000 | Chef-Taste-Privacy-Vorhang (`.boss-screen`) — muss alles inkl. Toast/Modal/Banner verdecken |

**Regeln:**
- Stapel-Verletzung (Layer X muss über Layer Y liegen, ist aber numerisch darunter) → Token-Tabelle hier korrigieren, nicht lokal patchen.
- Zwei Modals gleichzeitig sind verboten (`_closeOtherMainCards` + Confirm-Dialog ist Single-Modal-Garant). Wenn doch → `--z-modal-front` belegt der zuletzt geöffnete.
- `position: fixed` ohne z-index erbt nicht den Stack-Kontext der Eltern — Token ist Pflicht.

---

## Reduced-Motion (Pflicht)

**Globale Regel:** [base.css](public/css/layout/base.css) enthält einen globalen `@media (prefers-reduced-motion: reduce)`-Block, der **alle** Animationen und Transitions auf 0.01ms setzt:

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

Das deckt 100 % der Karten-Eingangs-Animationen, Skeleton-Shimmer, Hover-Transitions und Slide-Effekte ab. **Keine pro-Komponente-Override nötig** für die Standard-Cases.

**Pro-Komponente-Override sinnvoll, wenn:**
- Animation hat Funktionssemantik, die ohne Bewegung nicht greift (z.B. Loading-Spinner) → ggf. statisches Icon-Fallback statt einfach ausgeschaltet.
- JS-getriebene Animation (smooth-scroll, manuelle setInterval-Animationen) — die globale CSS-Regel greift hier nicht. JS muss `window.matchMedia('(prefers-reduced-motion: reduce)').matches` prüfen ([public/js/editor/focus.js](public/js/editor/focus.js) als Referenz).

**Bestehende JS-Reduktion:** [editor/focus.js](public/js/editor/focus.js), [book-overview/stats.css](public/css/book-overview/stats.css) (Today-Ring-Puls bei `--reached` explizit auf `none` gesetzt, statt sich auf die globale `0.01ms`-Reduktion zu verlassen).

**Nicht-betroffen:**
- Hover-Color-Tints (kein Layout-Shift, < 0.15s)
- Chevron-Rotation `›` 0°→90° (semantischer Marker für Zustand)

Wer eine neue Animation einführt: nichts tun, ausser sie ist `infinite` (dann explizit `animation: none` im Reduced-Motion-Block setzen) oder JS-getrieben (dann `matchMedia`-Check).

---

## Severity-Vokabular (Mapping)

Drei parallele Skalen sind vorhanden — bewusst, weil Use-Cases unterschiedlich sind. Pflicht: das passende Vokabular pro Kontext, nicht querkreuzen.

**Zwei Farb-Achsen in tokens/colors.css:**
- **content-severity** (`--color-stark/-mittel/-schwach` mit `-bg`/`-text`) — Findings, Continuity, Lektorats-Output. Semantisch reicher als ok/warn/err und visuell getrennt, damit Findings nicht wie System-Banner aussehen.
- **operational-status** (`--color-ok-*`, `--color-warn-*`, `--color-err-*`) — Banner, Validation-Border, Job-Status, Sync-Status, System-Hinweise.

Eigene Shades bewusst nicht aliased — Achsen optisch trennen. Regel: Lektorats-/Continuity-Output greift content-severity, Banner/Job/Validation greifen operational-status. Querkreuzen nur, wenn ein Element semantisch beides ist (rar).

| Skala | Klassen | Use-Case | CSS |
|-------|---------|---------|-----|
| **Findings** (Lektorat-Ergebnisse) | `.finding.error` / `.ok` / `.style` | Output von `runCheck` — Border-Color am Findings-Container | [findings.css](public/css/editor/notebook/findings.css) |
| **Severity-Tag** (Listen-Anker, Sortier-Marker) | `.severity-tag--kritisch` / `--stark` / `--mittel` / `--schwach` / `--niedrig` | Inline-Tag in `.entity-list` (Lektorats-Findings, Kontinuitäts-Issues, Fehler-Heatmap, Szenen-Wertung) | [entity-list.css](public/css/entities/entity-list.css) |
| **Status-Badge** (Job-/Sync-Status) | `.badge-ok` / `.badge-warn` / `.badge-err` | Job-Queue, Sync-Status, allgemeine Inline-Indikatoren | [buttons-badges.css](public/css/components/buttons-badges.css) |

**Mapping Lektorat-Schweregrad → Severity-Tag → Findings-Klasse:**

| Schweregrad (KI-Output) | `.severity-tag--*` | `.finding.*` | Token |
|-------------------------|--------------------|--------------|-------|
| `kritisch` | `--kritisch` | `.error` | `--color-err-border` |
| `stark` | `--stark` | `.error` | `--color-stark` |
| `mittel` | `--mittel` | `.style` | `--color-mittel` / `--color-style-border` |
| `schwach` | `--schwach` | `.style` | `--color-mittel` / `--color-schwach-bg` |
| `niedrig` | `--niedrig` | `.ok` | `--color-tag-bg` / `--color-ok-border` |

**Regel:** Severity-Tag ist visueller Anker in Listen, Findings-Klasse trägt Border am Output-Container. Beide Skalen werden parallel gesetzt — ein Tag im Listenitem, eine Container-Klasse beim Detail-Render. Wer eine neue Severity-Karte baut: dieselben fünf Stufen + diese Mapping-Zeile, nichts Neues erfinden.

**Befund-Skala (KI-/Mess-Befunde: Plot-Konsistenz + Zeit-Messung, Motiv-Messung, Figuren-Werkstatt-Konflikte + Bogen-Messung):** `kritisch > stark > mittel > schwach > niedrig` heisst dort *Schwere*, nicht *Stärke* — roh als `severity-tag--stark` wäre der zweitschwerste Befund grün. Pflicht: Klasse über `befundSeverityClass(schwere)` aus [public/js/utils/befund-severity.js](public/js/utils/befund-severity.js) (kritisch/stark → `--kritisch` rot, mittel → `--mittel` amber, schwach/niedrig → `--niedrig` neutral; `befundSeverityTone` für eigene Marker wie `.plot-beat-warn--*`). Roh `'severity-tag--' + schwere` nur für die Szenen-/Stärke-Skala.

**Anti-Pattern:** `.finding.kritisch` (Kreuzung der Skalen), eigene Klassen wie `.warn-tag` neben `.severity-tag--mittel` (Reinvention).

---

## Toast/Snackbar

**Status:** Ein generischer Job-Done-Toast ist umgesetzt (`.job-toast` in [job-toast.css](public/css/components/job-toast.css), Markup [partials/job-toast.html](public/partials/job-toast.html), State `jobToast` + `_showJobToast()`/`_dismissJobToast()` am Root). Daneben weiterhin lokal: `.palette-toast` ([feature-tiles.css:151](public/css/components/feature-tiles.css#L151)) als Statuszeile innerhalb des Palette-Modals — kein Floating-Snackbar, deshalb keine Migration nötig.

**Markup:**
```html
<div class="job-toast job-toast--ok" role="status" aria-live="polite">
  <span class="job-toast-msg">Komplettanalyse fertig</span>
  <button class="job-toast-close" aria-label="Schliessen">×</button>
</div>
```
- Severity-Modifier: `.job-toast--ok` (Success) / `.job-toast--err` (Error). Mappt auf `--color-ok-*` bzw. `--color-err-*` aus operational-status (siehe Severity-Achsen).
- Position: fixed bottom-right (`--z-toast` = 12000). Mobile (<600px): full-width unten.
- Animation: 160 ms Fade+Slide; bei `prefers-reduced-motion: reduce` nur Fade.

**Trigger:** Root-Handler `_onJobFinished` ([app-jobs-core.js](public/js/app/app-jobs-core.js)) ruft `_maybeShowJobToast(detail)` für eine Whitelist langlaufender Job-Typen (`komplett-analyse`, `kontinuitaet`, `review`, `kapitel-review`, `figuren`, `book-chat`, `finetune-export`, `pdf-export`, `batch-check`, `werkstatt-brainstorm`, `werkstatt-consistency`). `type === 'check'` (Abschnitts-Lektorat) ist absichtlich ausgenommen — feuert pro Seitenklick und hat sein eigenes Seitenbaum-Signal. `status === 'cancelled'` erzeugt keinen Toast.

Toter Link (Eintrag oder Abschnitt der Adresse gelöscht): `_notifyGone(key)` ([app-hash-router/build.js](public/js/app/app-hash-router/build.js)), Severity `warn`. Nicht über `setStatus`: dessen Zeile steht nur im Notebook-Editor.

**Auto-Dismiss:** 4500 ms (`ok`) bzw. 9000 ms (`warn`, `err`) via `_jobToastTimer`. Close-Button setzt Toast sofort auf `null`.

**Regeln für neue Konsumenten:**
- `aria-live="polite"` für Info/Success, `aria-live="assertive"` für Error (Markup oben → `polite`; bei Pflicht-Error im Markup overriden).
- Niemals modal/blockierend. Für Bestätigungen ist `.confirm-overlay` da.
- Toast-Text immer i18n-Key (Severity-Suffix `toast.job.done` / `toast.job.failed` separat, damit Job-Labels wiederverwendbar bleiben).
- Bei zusätzlichen Use-Cases (Save-Success, Network-Recovery): zweiten State `appToast` o.ä. *nicht* anlegen — `jobToast` umbenennen in `appToast` und Severity/Source-Felder erweitern.

**Card-interne Status-Hinweise** (Save-Bestätigung in einer Form, Validation-Fehler innerhalb einer Karte) bleiben bei `.card-status` / `.book-settings-saved` / `.book-settings-error` — Toast nur für globale, kartenübergreifende Events.

---

## Accessibility (A11y)

Pflicht-Patterns. Verstreute aria-Verwendungen werden hier zentralisiert; neue Komponenten orientieren sich daran statt eigene Lösungen zu finden.

### Klickbare Nicht-Buttons

`.internal-link` (siehe public/CLAUDE.md) wird global per MutationObserver tastatur-erreichbar gemacht (`role="button"`, `tabindex="0"`, Enter/Space → click). Keine eigene Verdrahtung pro Element. Die Klasse trägt **kein Aussehen** ausser `cursor: pointer` und dem Fokus-Ring ([components/buttons-badges.css](public/css/components/buttons-badges.css)) — das Hover gehört dem Element:

| Element | Hover | Klassen |
|---|---|---|
| Klickbarer Text im Fluss (Kapitel-/Figurenname, „in den Einstellungen ändern", Quellen-Titel, Zeilen-/Spaltenkopf einer Matrix) | Unterstreichung, keine Farb- oder Deckkraft-Änderung | `internal-link text-link` (span — im Matrixkopf am `<span>` **im** `<th>`) bzw. nur `text-link` (button) |
| Zeile, Kachel, Akkordeon, Block | eigene Tönung über `--color-hover` bzw. Rahmen/Shadow | `internal-link` + Feature-Klasse mit `:hover` |
| Badge, Tag | eigene Tönung/Outline der Feature-Klasse | `internal-link` + Feature-Klasse |
| Heatmap-/Matrix-Zelle | Outline/Tönung an der Zelle (`.heatmap-cell:hover`) | `<button type="button" class="heatmap-cell-btn">` **in** der Zelle, nur wenn sie klickbar ist; `:aria-expanded`, wenn sie ein Detail aufklappt ([analysis/heatmap.css](public/css/analysis/heatmap.css)) |
| App-Titel, Überschrift | keins, der Cursor genügt | `internal-link` |

Ein `<button>` trägt nie `.internal-link` — er ist schon bedienbar; Link-Aussehen bekommt er über `.text-link`, das am Knopf auch Kasten, Innenabstand und Grundschrift zurücknimmt (kein eigener Reset in der Feature-Klasse nötig). Ein `<td>`/`<th>` trägt es ebenfalls nie: `role="button"` ersetzt die Zellen-Rolle, und der Screenreader verliert die Tabellen-Navigation (Zeile, Spalte, Kopf). Deckkraft ist kein Hover-Signal: sie senkt den Kontrast und liest sich als deaktiviert. Gegated: [clickable-a11y.test.mjs](tests/unit/clickable-a11y.test.mjs).

### Toggle-Sections (Accordion)

`.collapsible-toggle` braucht `:aria-expanded="open"`. Der Chevron-Marker `›` ist optisch redundant, daher `aria-hidden="true"` am `<span class="history-chevron">` setzen, sonst liest Screen-Reader „›" als „chevron right".

### Combobox

`Alpine.data('combobox')` setzt `role="combobox"` + `aria-controls` + `aria-expanded` automatisch. Liste hat `role="listbox"`, Items `role="option"` mit `aria-selected`. Kein eigenes ARIA-Setup im Konsumenten-Markup — ausser dem Namen: der Trigger heisst «Feld Wert», nie nur der Wert. Mit sichtbarem Label `:aria-labelledby` am Wrapper (siehe „Label-Zuordnung" unter Form-Patterns), ohne sichtbares Label die Option `label` (`combobox({ placeholder, label: $app.t('…') })` → «Feld: Wert»).

### Dialoge / Modale

`.confirm-overlay` → `role="dialog"` + `aria-modal="true"` + `aria-labelledby`/`aria-describedby` auf den Message-Container. Focus-Trap: erstes fokussierbares Element bekommt Fokus beim Open, Esc schliesst, Tab/Shift+Tab bleibt im Modal. Beim Close: Fokus zurück auf den auslösenden Trigger.

Bei nativem `<dialog>` + `showModal()` liefert der Browser das (siehe „Modal-Shell"). Overlays, die kein `<dialog>` sein können, holen es sich per `x-trap.inert` — Pattern + Modifier-Wahl in „[Overlay-Focus-Trap](#overlay-focus-trap-x-trap)". Ein `aria-modal="true"` ohne eine der beiden Mechaniken ist eine Behauptung ohne Deckung.

Gilt analog für Palette-Overlay, Token-Setup-Modal, Avatar-Menu (letzteres als `role="menu"`, Items `role="menuitem"`).

### Live-Regions (Status-Updates ohne Visual-Refocus)

| Use-Case | Region |
|---------|--------|
| Job-Status (Lektorat läuft, Findings X/Y) | `aria-live="polite"`, `aria-busy="true"` während Loading |
| Save-Indicator (`.save-indicator--draft/--offline`) | `aria-live="polite"` |
| Fehler-Banner (Session-Expired, Network) | `aria-live="assertive"` |
| Toast (künftig) | `polite` für Info, `assertive` für Error |

Card-Loading-States setzen am `.card-status`-Element `aria-busy="true"` solange `loading` truthy ist.

### Form-Validation

Inputs mit Fehler: `aria-invalid="true"` + `aria-describedby="<id-of-error>"` auf den Input. Fehler-Element bekommt eigene ID. Kein Fehler nur visuell via Roter Border — Screen-Reader liest sonst nichts.

### Focus-Visible

Kein globaler Wildcard-Ring: wo eine Komponente nichts setzt, bleibt die Browser-Default-Outline. Per-Element-Fokus für Tab-Navigation (Skip-Link, `.page-item`, `.tree-chapter-header`, `.lektorat-split-findings .finding`) steht in [base.css](public/css/layout/base.css).

**Flächen und Zeilen in der Tab-Reihenfolge** (Scroll- und Ablageflächen, klickbare Zeilen, `tabindex="0"` ausser an Knopf, Link, Feld) bekommen immer den Ring: Klasse in die Sammelregel «Fokussierbare Flächen» in [base.css](public/css/layout/base.css) aufnehmen. Gegated für `tabindex` in den Partials: [css-focus-ring.test.mjs](tests/unit/css-focus-ring.test.mjs).

**Wer `outline: none` setzt, liefert im selben Regelblock Ersatz** — eine Hover-Tönung allein ist kein Fokus-Signal (Tastatur-Nutzer sehen sie nicht von der Auswahl getrennt):

| Element | Fokus-Signal |
|---|---|
| Knopf, Menü-Eintrag, Listenzeile, Griff | `:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-ring-offset); }` — innen liegend (Zeile am Container-Rand, Menü-Eintrag) mit `var(--focus-ring-offset-inset)`. Hover bleibt eine eigene Regel mit Tönung. |
| Eingabefeld (Input, Textarea, Combobox-Trigger/-Suche) | `:focus { outline: none; border-color: var(--color-border-focus); }` — Rahmen ≥ 3:1 gegen Fläche. Kein Akzent-/Karten-Akzent-Rahmen. |
| Scroll-Bereich einer Leiste (`.aside-split-scroll`, `.ablage-scroll`) | Ring um die ganze Leiste per `:has(> …:focus-visible)` ([aside-split.css](public/css/layout/aside-split.css)), nicht um den Bereich selbst. |
| Schreibfläche (contenteditable, Titel im Satzspiegel) | Caret + Tönung; nur mit begründetem Allowlist-Eintrag. |

Tokens: `--focus-ring`, `--focus-ring-color` ([tokens/colors.css](public/css/tokens/colors.css), folgt `--color-primary` in beiden Themes), `--focus-ring-offset`/`-inset` ([tokens/spacing.css](public/css/tokens/spacing.css)). Kein `!important` beim Abschalten. Gegated: [css-focus-ring.test.mjs](tests/unit/css-focus-ring.test.mjs).

### Tastatur-Navigation in Listen

`.entity-list` mit klickbaren Zeilen → Pfeil-Up/Down navigiert, Enter aktiviert (analog Palette). Roving-Tabindex statt Tab durch alle 200 Items. Pattern: ein Item `tabindex="0"`, alle anderen `tabindex="-1"`, Pfeile verschieben den Tabindex.

### Reduzierte Bewegung

Siehe Section „Reduced-Motion" oben.

### Lang-Attribut

Inhalte in einer Locale, die vom `<html lang="...">`-Default abweicht, bekommen `lang="de"` / `lang="en"` am Container. Relevant für Chat-Antworten und Seiten-HTML (User-Sprache pro Buch).

### Geo-Karte (Leaflet)

Geografische Karte mit Markern (aktuell: Orte-Karte View-Mode `map`, nur bei `book_settings.orte_real`). Leaflet lädt lazy via `loadLeaflet()` aus [public/js/lazy-libs.js](public/js/lazy-libs.js) (vendored `public/vendor/leaflet-1.9.4/`, CSS wird per `<link>` injiziert). Karten-Logik als Methods-Modul (z.B. [public/js/book/orte-map.js](public/js/book/orte-map.js)) in die Card gespreadet; Map-Instanz als transienter Runtime-Handle (`_map`/`_markers`), Teardown via `map.remove()` in `destroy` + auf `book:changed`/`view:reset`.

```html
<div x-ref="orteMapEl" class="ort-map" role="application" :aria-label="$app.t('orte.map.tab')"></div>
```

- Container nutzt `x-show` (nicht `x-if`) → `$refs` bleibt verfügbar; nach Sichtbarwerden `map.invalidateSize()` (Container hatte 0px in `display:none`).
- Tiles: OSM Public (`tile.openstreetmap.org`) — Browser-Requests, Betreiber-Sache. Attribution via `tileLayer`-Option Pflicht.
- Mehrere Marker an derselben Stelle nie übereinander stapeln: Zahl-Pin `.ort-marker-stack` (aufgefächert `--open`), die einzelnen Pins per `iconAnchor`-Versatz in Pixeln (zoomfest). Ungefährer Treffer: Standard-Pin mit `.ort-marker--approx` (blass).
- Marker-Popup-HTML mit `escHtml()` escapen (KI-/User-Felder).
- Manuelles Setzen: Marker ziehbar mit `autoPan`, Platzier-Modus (`.ort-map--placing` = Fadenkreuz, Leiste `.ort-map-placing-bar` mit Abbrechen), Ortssuche `.ort-map-search` links in `.ort-map-actions`, Hintergrund-Knopf Karte/Luftbild. Verhalten: [docs/geocode.md](docs/geocode.md#frontend).
- CSS: [public/css/entities/orte-map.css](public/css/entities/orte-map.css).

---

## CSS-File-Inventar

Welche Datei besitzt welche Klassen. Bei neuer Klasse: erst hier prüfen, ob ein File thematisch passt — sonst neue Datei anlegen + in [public/index.html](public/index.html) **und** [tests/fixtures/focus-harness.html](tests/fixtures/focus-harness.html) einhängen (gleiche Reihenfolge!).

### Zwei Regeln, die jede Datei betreffen

**1. `@layer components` ist Pflicht.** [tokens.css](public/css/tokens.css) etabliert `@layer base, components, utilities` — **unlayerte Regeln schlagen jeden Layer**, unabhängig von Spezifität. Eine Datei ohne Layer gewinnt also still gegen jede layered Komponentenregel, und der Fehler fällt erst auf, wenn ein gezielter Override nicht greift. Neue Datei ⇒ Inhalt in `@layer components { … }` fassen (Datei-Kopfkommentar davor); **alle** Regeln stehen in diesem Block — eine Regel hinter der schliessenden Klammer ist wieder unlayered. Die Ausnahmen, jede mit Grund (gegated: [css-layer.test.mjs](tests/unit/css-layer.test.mjs)):

| Unlayered | Warum |
|---|---|
| [tokens/](public/css/tokens/)`*.css` | Custom-Properties sind global; sie konkurrieren nicht über die Kaskade. |
| [share.css](public/css/share.css) + [share/](public/css/share/)`*.css` | Der Reader überschreibt bewusst die geteilten `components/`-Module (`manuscript-*`, `comment-rail`, `floating-dock`) und gewinnt über den Layer-Rang statt über Spezifitäts-Wettrüsten. |
| [entities/orte-map.css](public/css/entities/orte-map.css) | `lazy-libs.js` hängt `vendor/leaflet-*/leaflet.css` **zur Laufzeit** an den `<head>` — unlayered und nach allem anderen. Läge unsere Datei in `components`, gewänne Leaflet gegen jeden unserer Overrides. |
| [entities/figur-werkstatt.css](public/css/entities/figur-werkstatt.css) (nur der jsMind-Teil am Dateiende) | Die Overrides auf jsMinds Elemente (`.jsmind-inner`, `jmnode`, `jmexpander`, Knoten-Editor) überschreiben `vendor/jsmind-*.css`, das selbst unlayered lädt — gleicher Grund wie Leaflet. Die Karten-Regeln derselben Datei liegen in `@layer components`. |
| [landing.css](public/css/landing.css) | Standalone-Seiten (Landing, Register, Datenschutz) ausserhalb der SPA-Shell; dort lädt keine Komponentenregel, gegen die ein Layer-Rang zählen könnte. |
| [landing-sections.css](public/css/landing-sections.css) | Abschnitte derselben Standalone-Seiten; muss wie landing.css unlayered bleiben, sonst verlöre jede ihrer Regeln gegen landing.css. |
| [landing-features.css](public/css/landing-features.css) | Funktionsübersicht `/funktionen`, Standalone-Seite wie die Landing; unlayered aus demselben Grund. |

**2. Der Share-Reader lädt `tokens.css` nicht.** [share.html](public/share.html) verlinkt nur `share.css` + die geteilten `components/`-Module. `share.css` importiert von den Token-Modulen nur [tokens/fonts.css](public/css/tokens/fonts.css) (Schriftdateien) und [tokens/spacing.css](public/css/tokens/spacing.css) — `--space-*`, `--pad-*`, `--radius-*`, `--focus-ring-offset*` sind dort also **definiert**; `--font-size-*`, `--fw-*`, `--z-*`, `--color-*`, `--shadow-*` bleiben **undefiniert**. Daraus folgt für alle Dateien im share-erreichbaren Satz (`share.css`, `share/*`, sowie `components/{icons,manuscript-stream,manuscript-content,comment-rail,floating-dock}.css`):
- rohe `px`-, `z-index`- und `font-weight`-Werte sind dort **richtig**, nicht nachlässig — sie sind der einzige Weg;
- geteilte Module, die von beiden Seiten benutzt werden, brauchen entweder einen Fallback (`var(--fw-semibold, 600)`) oder eine neutrale Variable, die der Reader auf sein `--share-*`-Pendant mappt (Muster: `--cr-*` in `comment-rail.css`, `--ms-*` in `manuscript-stream.css`, `--dock-*` in `floating-dock.css`);
- ein neues geteiltes Modul gehört in **beide** Shells: [public/index.html](public/index.html) und [public/share.html](public/share.html) (plus [tests/fixtures/share-reader-harness.html](tests/fixtures/share-reader-harness.html)).

Struktur: 8 thematische Subfolder unter [public/css/](public/css/) + Root-Solitäre. Cascade-Order = Lade-Order in [public/index.html](public/index.html).

### Root (Facade + Solitäre)
| File | Inhalt |
|------|--------|
| [tokens.css](public/css/tokens.css) | Cascade-Layer-Order, `@import` der Token-Module aus `tokens/`. Slim Facade — keine Tokens direkt drin. Unlayered. |
| [card-accents.css](public/css/card-accents.css) | `.card--<key> { --card-accent: var(--card-accent-<key>); }` — SSoT für Karten-Akzentfarben (alle Karten). |
| [chat.css](public/css/chat.css) | Abschnitts-/Buch-Chat; `.chat-panel*` als gemeinsame Hülle der drei Board-Chats (Plot, Ideen, Recherche). |
| [components/chat-history-search.css](public/css/components/chat-history-search.css) | «Frühere Gespräche» aller fünf Chats: Überschrift, Suche, Treffer, angesprungene Nachricht. |
| [components/chat-vorschlag.css](public/css/components/chat-vorschlag.css) | Vorschlagskarte aller Chats (`.chat-vorschlag*`): Kopf mit Art/Zustand und Knöpfen, Feldzeilen mit fester Label-Spalte, Wechsel alt → neu (`.chat-vorschlag-change`), Beleg-Zitat, Hinweis, Begründung. Siehe „Chat-Vorschlagskarte". |
| [components/idee-capture.css](public/css/components/idee-capture.css) | Knopf «Als Idee festhalten» an Analyse-Befunden (`.idee-capture-btn`, Direktive `x-idee-capture` in book/idee-capture.js): erledigt-Farbe, Platz neben Text ohne eigene Icon-Gruppe (Erzählprofil). Platz-Regel: in die Icon-Gruppe des Eintrags (`.row-end`, `.chat-vorschlag-actions`), sonst oben rechts neben den Text, nie in eine eigene Zeile. Siehe docs/ideen-board.md. |
| [components/chat-tool-log.css](public/css/components/chat-tool-log.css) | Werkzeug-Verlauf der vier agentischen Chats (Buch-, Recherche-, Plot-, Ideen-Chat; Fragmente `chat-tool-log` + `chat-tool-log-row`): Rundenköpfe mit Modell-Notiz, Zeilen (Tätigkeit · Gegenstand · Ergebnis), Sammelzeile gleicher Aufrufe als Klapp-Knopf ohne Versalien, Live-Variante unter dem Antwort-Skelett. |
| [search.css](public/css/search.css) | Volltext-Suche, Buchwahl. |
| [tokens-est.css](public/css/tokens-est.css) | Token-Schätzung Inline-Badges + Tooltip. Nur das — der Figuren-Bestand, den die Datei entgegen ihrem Namen lange mittrug, liegt in `entities/figuren*.css`. |
| [landing.css](public/css/landing.css) | Landing-/Register-/Login-Seiten (kein SPA-Bundle). Landing: `.public-principle` (Prinzip-Kasten „Die KI schreibt nicht für dich"), `.public-feature-grid` (2 Spalten — die Kachel ist so breit wie der Screenshot), `.public-feature-shot` (Produktbild, 3:2); die Kachelzahl bleibt gerade, sonst klafft im Raster eine Lücke. |
| [landing-sections.css](public/css/landing-sections.css) | Weitere Abschnitte der öffentlichen Seiten: Rhythmus der Landing (`.public-landing`: grosser Abstand zwischen Hauptabschnitten, kleiner darin), Hero (`.public-hero-block`, `.public-hero*`), Abschnittstitel in Serifenschrift (`.public-heading`), `.public-topic-links`, `.public-more-grid` (Textraster «Und ausserdem» und Vertrauen), `.public-faq-grid` (zweispaltig, mobil einspaltig), Abschluss-Kasten `.public-cta` (Themenseiten, `/funktionen`), Marke im gemeinsamen Kopf (`.public-brand-link`) und Datenschutz-Layout `.public-legal` (klebendes Verzeichnis + Text). Kopf und Fuss aller öffentlichen Inhaltsseiten (Landing, Themenseiten, `/funktionen`, Datenschutz) baut [lib/public-render.js](lib/public-render.js) (`publicHeaderHtml`, `publicFooterHtml`) — nicht je Template. |
| [landing-features.css](public/css/landing-features.css) | Funktionsübersicht `/funktionen` ([routes/public-features.js](routes/public-features.js)) und die Bild-Text-Zeilen der Themenseiten (`.public-topic-rows` + `.public-fgroup--topic`: dieselbe Zeile ohne Trennlinie): Inhaltsverzeichnis `.public-ftoc`, je Bereich ein `.public-fgroup` (Kopf mit Screenshot 460 px + Einleitung, abwechselnd links/rechts; darunter `.public-fgroup-items` als dreispaltiges Textraster), Farbakzent über `.public-fgroup--<kartenakzent>`. Bereiche und Screenshots: `FEATURE_GROUPS` in der Route. |
| [share.css](public/css/share.css) | Facade des Share-Reader-Stylesheets (kein SPA-Bundle; nur via `share.html`/`share.gone.html`/E2E-Harness verlinkt). `@import` der `share/`-Module in Quell-Reihenfolge (= Kaskade). |

### share/ (Reader-View, contiguous Module der `share.css`-Facade)
| File | Inhalt |
|------|--------|
| [share/theme.css](public/css/share/theme.css) | `--share-*`/`--cr-*`/`--ms-*`-Custom-Properties (Light/Dark), explizite Theme-Wahl, `prefers-color-scheme`. |
| [share/layout.css](public/css/share/layout.css) | Reset, `body.share-page`, Skip-Link, Lese-Progress, Sticky-Header, Optionen-Menü (Meatball), Theme-Switcher, Main, Intro. |
| [share/content.css](public/css/share/content.css) | Lese-Inhalt: `.share-content`-Typografie, Prosa-Absatzmodell, Szenentrenner, `.ms-*`-Stream-Blöcke, `.share-toc`, Editor-Mark-Neutralisierung. |
| [share/comments.css](public/css/share/comments.css) | Leser-Kommentare: `.share-comments*`-Rail (Desktop-Spalte + Mobile-Sektion), `.share-thread*`, `::highlight(share-anchor*)`, Selektions-Button + `.share-composer`-Overlay. |
| [share/reading.css](public/css/share/reading.css) | Leseoptionen des Readers: Schriftgrad-/Satzbreiten-Regler (`.share-prefs*`, Segment-Tasten), angewandt über `--share-reader-font-scale` / `--share-reader-measure`. |
| [share/review-progress.css](public/css/share/review-progress.css) | Lesestand am Review-Link: Streifen über dem Text (`.share-review-progress`: Marker, offene Entwürfe, Hinweis für den Reviewer) und die Linie «Bis hier geprüft» unter dem markierten Block (`[data-review-mark]::after`, kein Eingriff in den Text). |
| [share/tts.css](public/css/share/tts.css) | Vorlese-Dock des Readers: Verankerung (`fixed` unten links), Mapping der neutralen `--dock-*` aus [components/floating-dock.css](public/css/components/floating-dock.css) auf die `--share-*`-Tokens, Wiedergabe-/Fehler-Zustände, `::highlight(tts-sentence)`. |

### tokens/ (Custom-Properties)
| File | Inhalt |
|------|--------|
| [tokens/colors.css](public/css/tokens/colors.css) | Farb-Tokens Light (`:root`) + Dark (`:root[data-theme="dark"]`). Inkl. `--color-text` + `--color-muted` + `--color-subtle` + `--color-faint`, Status-Achsen (content-severity + operational) samt `-text`-Varianten, `--focus-ring`/`--focus-ring-color`, `--color-badge-inverse-*`, Entitäts-Akzente (`--color-accent-figure*`/`-location*`), `--card-accent-*`-Hues. **Einziger Ort** für Theme-abhängige Werte — kein `[data-theme]`-Selektor in Feature-Dateien (gegated: [css-token-scope.test.mjs](tests/unit/css-token-scope.test.mjs)). |
| [tokens/fonts.css](public/css/tokens/fonts.css) | `@font-face` der selbst gehosteten Schriften (Inter, Source Serif 4; je Schnitt Latin- und Griechisch/Kyrillisch-Datei). Importiert von `tokens.css` und `share.css`. |
| [tokens/typography.css](public/css/tokens/typography.css) | `--font-sans` / `--font-serif` / `--font-mono`, `--font-size-xs/mini/sm/base/md/reading/lg/xl/2xl/3xl/4xl`, `--font-em-*`, `--fw-*`, `--lh-*`, Control-Sizes. |
| [tokens/spacing.css](public/css/tokens/spacing.css) | `--space-*` (4px-Raster), `--card-gap-*`, `--layout-gap`, `--pad-*`, `--border-*`, `--focus-ring-offset`/`-inset`, `--radius-none/-md/-lg/-xl` (0/3/6/10px). |
| [tokens/motion.css](public/css/tokens/motion.css) | `--transition-*`, `--shadow-*`, `--opacity-*` + `prefers-reduced-motion`-Override. |
| [tokens/scale.css](public/css/tokens/scale.css) | `--z-*` Stack (siehe „Z-Index-Stack"). |
| [tokens/stylemarks.css](public/css/tokens/stylemarks.css) | `--color-stylemark-*` (Light + Dark) der Live-Stilmarkierungen im Notebook-Editor; eigene Datei, weil `colors.css` am LOC-Deckel steht. |

### layout/ (Foundation)
| File | Inhalt |
|------|--------|
| [layout/base.css](public/css/layout/base.css) | Reset, `html`-Tischfläche, `body`-Satzbreite, `h1`, `kbd`, `code`, `.site-title*`, `.skip-link` und der Tab-Fokus für Baum + Befunde. |
| [layout/layout-base.css](public/css/layout/layout-base.css) | `.boss-screen`, `.dev-banner`, `.session-banner*` (oben fixed), Offline-Dimmung `:root.is-offline`, App-Kopf `.site-header-row` (siehe „App-Kopf"). |
| [layout/twocolumn.css](public/css/layout/twocolumn.css) | `.layout` / `-main`: Raster Seitenbaum + Hauptbereich, `--sidebar-col`, gemeinsame Oberkante. |
| [layout/sidebar.css](public/css/layout/sidebar.css) | Seitenbaum: klebende Spalte `.layout-sidebar`, `.sidebar-resize-handle`, Schublade `.layout--sidebar-drawer` + Backdrop, Rand-Streifen `.sidebar-edge`. |
| [layout/view-switch.css](public/css/layout/view-switch.css) | Kartenwechsel: View Transition der Hauptansicht und Indikator `.layout-main.is-view-switching`. |
| [layout/aside-split.css](public/css/layout/aside-split.css) | **Split mit Leiste** — `.aside-split` / `--beside` / `--aside-first`, `.aside-split-aside`, `.aside-split-scroll`; einzige Quelle für Hauptinhalt + klebende Leiste (siehe „Split mit Leiste"). |
| [layout/utilities.css](public/css/layout/utilities.css) | Layer `utilities`: `.list-header`, Tabular-Nums-Gruppe, `.display-contents`, `.truncate` (einzeilig mit Ellipse), `.list-reset` (Liste ohne Marker/Einzug). Weil `utilities` jede Komponentenregel schlägt, kommen die beiden nur an Elemente, deren Regeln diese Eigenschaften nirgends (Mobile, Modifier, Zustand) zurücksetzen — sonst bleibt der Dreizeiler in der Feature-Regel. Layer `components` (Grundgerüst, das Karten überschreiben): `.palette-badge` (Grau nur als `var()`-Fallback — eine `--badge-hue`-Deklaration an der Basis überstimmte die Varianten), `.row`, `.table-scroll`, `.batch-status`. |

### components/ (geteilt)
| File | Inhalt |
|------|--------|
| [components/card-form/card-shell.css](public/css/components/card-form/card-shell.css) | `.card`, `.card-header*`, `.card-title*`, `.card-eyebrow`, `.card-subline*`, `.card-toolbar`, `cardFadeIn`. Die Karte selbst — was DARIN liegt, steht in `card-blocks.css`. |
| [components/card-form/card-blocks.css](public/css/components/card-form/card-blocks.css) | **Geteiltes Vokabular des Kartenkörpers** (siehe „Karten-Innenraum“): Vertikalrhythmus (`.card-section`), `.card-section-head` (+ `--baseline`), `.card-section-title`, `.card-hint` (+ `--sm`/`--warn`/`--lead`), `.card-status` (+ `--error`), `.muted-msg*`, `.progress-bar*`, `.filter-bar*`/`.filter-count`/`.filter-search-*`, `.stale-cleanup-row`, `.card-edit-panel`. Besitzer-Datei für Klassen, die quer durch alle Karten laufen. |
| [components/card-form/form-elements.css](public/css/components/card-form/form-elements.css) | Form-Felder (`input`/`select`/`textarea`), `.card-form-*` Grid + Wertspalten-Bausteine (`.form-stack`/`-inline`/`-check`/`-radio-group`), `.card-empty*`. Die **Erscheinung** von `.card-form-hint`/`.card-form-field-note`/`.card-empty-hint` kommt aus `card-blocks.css` (`.card-hint`-Gruppe); hier steht nur noch deren Position im Raster. |
| [components/card-form/card-actions.css](public/css/components/card-form/card-actions.css) | `.card-actions*`, `.action-group`/`.action-sep`, `.btn-card-close`. |
| [components/combobox.css](public/css/components/combobox.css) | `.combobox-*` — Searchable-Select-Komponente (Trigger, Dropdown, Optionen, Gruppen-Header, Compact-Variante, Footer-Button). |
| [components/buttons-badges.css](public/css/components/buttons-badges.css) | `<button>` Hierarchie, `.badge-*`, `.avatar-*`, `.btn-group`, `.btn-compact`. |
| [components/edit-status-badge.css](public/css/components/edit-status-badge.css) | Bearbeitungsstand-Plakette `.badge--redaktion-<stufe>` (feste Palette-Farbe je Rang), `.badge--edit-none`, `.badge--edit-stale` (+ `.organizer-redaktion-badge--stale`). Siehe „Badges & Tags". |
| [components/hover-reveal.css](public/css/components/hover-reveal.css) | `.hover-reveal-host` + `.hover-reveal` — Item-Aktionen erst auf Hover/Fokus/offenes Menü, auf Touch immer (Boards, Listen, Verläufe, Chat-Sitzungen, Kommentar-Threads). |
| [components/board-dnd.css](public/css/components/board-dnd.css) | `.board-dnd-zone`, `.board-dnd-ghost`, `.board-dnd-chosen`, `.board-dnd-dragging` — einzige Optik für das Ziehen von Karten zwischen Board-Zellen (Plot-Werkstatt, Ideen-Board, Recherche-Status); Layer `utilities`. |
| [components/col-resize.css](public/css/components/col-resize.css) | `.col-resize-handle` — einzige Optik der Spaltengriffe aus `column-resize.js` (Strich in Ruhe sichtbar, Breite `--col-resize-w`). |
| [components/drag-grip.css](public/css/components/drag-grip.css) | `.drag-grip` (+ `.drag-grip-host`) — einziger Drag-Griff-Stil für SortableJS-Karten/-Zeilen: `grip-vertical` 14px, Position über `--drag-grip-host-gap`, `1lh` hoch, drei Farbstufen (Plot-Beat, Recherche-Status, Ideen-Board, Motiv-Themen, Buchorganizer). |
| [components/icon-btn.css](public/css/components/icon-btn.css) | `.icon-btn` (outlined) + `.icon-btn--ghost` — SSoT für alle Icon-only Buttons (Graph/Map/Mindmap-Toolbars, Header-Cluster, Plot-Board, Action-Groups). Feature-Marker setzen nur Deltas darauf. |
| [components/tabs.css](public/css/components/tabs.css) | `.tabs` / `.tabs-btn` + `--active`/`--scrollable`/`--fullwidth`. Basis scrollt horizontal (Scrollbalken versteckt, Rand-Schatten als Signal). |
| [components/device-tokens.css](public/css/components/device-tokens.css) | `.device-tokens-*` — Token-Verwaltung in User-Settings (Reveal-Block für Klartext-Token einmalig nach Create, Row-List statt Table). |
| [components/ai-access.css](public/css/components/ai-access.css) | `.ai-access-*` — Abschnitt „Eigener KI-Zugang" in User-Settings (Body-Raster unter dem Klapp-Toggle, Aktionszeile, Hinweis bei abgeschaltetem Feature). |
| [components/autorenprofil.css](public/css/components/autorenprofil.css) | „Autorenprofil"-Karte (stilistische Kennzahlen der eigenen Bücher nebeneinander, user-skopiert wie „Meine Statistik"). Eine Vergleichstabelle `.ap-table`: Zeilen = Kennzahl, Spalten = Buch in **Werk-Reihenfolge**, dazu Median- und Richtungs-Spalte. `.ap-metric-th`/`.ap-metric-td` fix, Buch-Spalten teilen den Rest (`table-layout` frei, aber feste Kennzahl-Breite — sonst hängt die Spaltenbreite am längsten Buchnamen). Kopfzelle zweizeilig über `.ap-book-name` + `.ap-book-meta` (beide `display:block`; Flex gehört nie auf die Zelle selbst — siehe figuren-lebenslauf.css). `.ap-group-row` trennt Satzbau/Wortschatz/Lesbarkeit in `var(--card-accent)`. `.ap-dev` (Abstand zum Median) und `.ap-trend--up/--down/--flat` sind bewusst **ohne Ampelfarbe**: die Abweichung ist eine Messung, keine Note. Tabular-Nums. |
| [components/my-stats.css](public/css/components/my-stats.css) | „Meine Statistik"-Karte (aggregierte Schreib-Werte über alle eigenen Bücher). Teilt **das Tile-Grid + die Tile-Atome der Buch-Übersicht** (`.overview-grid` + `.overview-tile`/`--hero`/`--medium`/`--wide`, `.overview-hero-*`, `.overview-substat*`, `.overview-streak-*`, `.overview-weekday-*`, `.overview-consistency-*` — siehe „Book-Overview-Tiles" + `book-overview/`); Akzent = globaler `var(--color-accent)`, nicht die Karten-Hue. Tiles: Umfang-Hero (Zeichen gross + inline Sub-Stats), Schreibrhythmus (Kennzahlen-Grid + Streak-Heatmap), Wochentags-Muster (Balken), Meilensteine, Entwicklung (Chart). Eigene Reste: `.mystats-controls` / `.mystats-chart-wrap` (240px) für den Entwicklungs-Chart (Chart.js lazy; Modus-`.btn-group` Gesamt/Pro Buch + Metrik-Combobox + Zeitraum-`.btn-group`, mirror von `.book-stats-chart-wrap`); `.mystats-badges` / `.mystats-badge` (eckig, `var(--color-accent)`) + `.mystats-milestone-next(-head)` für die Meilensteine. Pro-Buch-Modus: eine Linie je Buch aus fester JS-Farbpalette, Legende unten. Eckig, Tabular-Nums. |
| [components/my-books.css](public/css/components/my-books.css) | „Meine Bücher"-Karte (Bücherregal: Anheften/Archivieren/Fertig + Kennzahlen je Buch). Fast alles kommt aus bestehenden Patterns — `.card-toolbar`, `.tabs`/`.tabs-btn` + `.tabs-btn-count` (Reiter In Arbeit/Fertig/Archiviert/Alle), `.filter-bar filter-bar--inline`, `.table-scroll`, `.sortable-th` (`sortableTable`), `.icon-btn icon-btn--ghost` (Pin/Archiv/Fertig/Öffnen), `.badge-ok`/`.badge-warn`/`.badge-neutral`, und die Summenzeile nutzt die Kennzahl-Atome der Buch-Übersicht (`.overview-substats`/`.overview-substat*`). Eigen sind nur: `.mybooks-summary` (Rahmen der Summenzeile, Akzentkante links), die Tabellen-Typografie (`.mybooks-table` mit **schmalem `--space-sm`-Zellenpadding**, damit zehn Spalten ohne Horizontal-Scroll lesbar bleiben — `.sortable-th` braucht deshalb seine Chevron-Reserve explizit zurück; `.mybooks-num` rechts + Tabular-Nums, `.mybooks-sub` als Zweitzeile in der Zelle, `.mybooks-book*`, `.mybooks-chip`), die **sticky Aktions-Spalte** (`th:last-child` + `.mybooks-actions`, `position: sticky; right: 0` mit `--color-surface` — die Schalter sind der Grund, das Regal zu öffnen, und dürfen beim Scrollen nicht als erstes verschwinden) und die zwei Zeilen-Zustände `.mybooks-row--archived` (gedämpfter Text, **ohne** `opacity` auf der Zeile — das dimmte auch die Knöpfe, mit denen man sie zurückholt) und `.mybooks-row--pinned` (Akzent-Kante via `inset box-shadow` an der ersten Zelle). Es gibt **keine Status-Spalte**: fertig/archiviert stehen als Badges neben dem Buchnamen (`.mybooks-book-meta`), wo auch Kategorie und Fremd-Rolle sitzen. Akzent = `--card-accent-mybooks`. |
| [components/help.css](public/css/components/help.css) | „Hilfe & Funktionen"-Karte (`.card--help`) — statischer Funktionsüberblick für den Einstieg, buch-unabhängig. `.help-intro` (Lede), `.help-features` (2-Spalten-Grid, mobil 1-spaltig) mit `.help-feature`/`-title`/`-desc` (Accent-Border-Left = globaler `var(--color-accent)`), `.help-palette-hint` (muted Fusszeile). Inhalt = Landing-Feature-Texte (`landing.featNTitle/Desc`, SSoT). Dazu der globale Header-`?`-Button (`.header-help-btn[aria-pressed=true]`) und der Welcome-Empty-State: drei Einstiege (`.welcome-paths`/`.welcome-path`, Subgrid aus Knopf + Erklärsatz, mobil gestapelt; Manuskript importieren · Beispielbuch · leeres Buch), Textlink (`.welcome-help-link`) plus 3-Schritt-Ablauf (`.welcome-steps`/`.welcome-step`/`.welcome-step-num` eckig/`.welcome-step-body`/`-title`/`-desc`, Schreiben→Lektorieren→Überarbeiten) und Philosophie-Zeile (`.welcome-philosophy`, muted) — vermittelt früh die rückwärtsgewandte KI. |
| [components/feature-tip.css](public/css/components/feature-tip.css) | [Feature-Tipp](#feature-tipp) `.feature-tip` (`__text`/`__action`/`__close`): einmaliger, wegklickbarer Hinweis auf eine passende Funktion — Akzent-Tönung + linke Kante, mobil Text über voller Breite. Konsumenten: Ideen-Board, Buchorganizer, Übersicht («Nächste Schritte»), Leseansicht (`.page-aha`). |
| [components/onboarding.css](public/css/components/onboarding.css) | „Erste Schritte"-Karte (`.card--onboarding`, Accent `--card-accent-onboarding`) — Fortschritts-Checkliste für den Einstieg, buch-unabhängig. `.onboarding-intro` (Lede), `.onboarding-progress` (Zeile: globaler `.progress-bar` + `.onboarding-progress-count`), `.onboarding-steps`/`.onboarding-step` (Accent-Border-Left; `.is-done` = gedimmt + gefüllter `.onboarding-step-num` eckig; `.onboarding-step-state` „Erledigt"-Badge eckig vs. `.onboarding-step-cta` Button), `.onboarding-demo` (gestrichelte Beispielbuch-Box), `.onboarding-alldone`/`-error`/`-palette-hint`. Der First-Login-Hinweis ist ein Feature-Tipp in der Übersicht (`.overview-welcome-tip`, siehe „Feature-Tipp"). Mobil (≤640px): Steps umbrechen, Demo-Box stapelt. |
| [components/confirm-dialog.css](public/css/components/confirm-dialog.css) | `.confirm-overlay` / `-dialog`, Shortcuts-Overlay. |
| [components/offline-rescue.css](public/css/components/offline-rescue.css) | Dialog „Nicht gespeichert“ (`.offline-rescue-*`): abgewiesene Offline-Inhalte + Entwurfs-Sicherungen, Buttons aus confirm-dialog.css. |
| [components/diff-marks.css](public/css/components/diff-marks.css) | `.diff-add` / `.diff-del` / `.diff-mark--punct` — **einzige** Wort-Diff-Markierung (Klassen aus `public/js/diff/diff-parts.js`): Abschnitts-Historie, Fassungsvergleich und -Leseansicht, Kommentar-Leisten, Konflikt-Auflösung aller drei Editoren, Vorschlagskarten von Abschnitts-, Plot- und Ideen-Chat. Konsumenten-CSS regelt nur Container und Zellen, nie die Markierung. |
| [components/danger-zone.css](public/css/components/danger-zone.css) | `.danger-zone` + `-title`/`-row`/`-text`/`-actions`/`-section`/`-btn` — abgesetzter Block für unwiderrufliche Aktionen (Konto löschen, Buch löschen, Restore). Fehler-Tokens statt Karten-Akzent. Siehe „Danger-Zone". |
| [components/settings-tabs.css](public/css/components/settings-tabs.css) | `.card--settings-tabs` (Reiter-Abstand + Panel-Einrückung) und `.settings-section`-Abschnitte — gemeinsame Optik von Bucheinstellungen und «Profil & Einstellungen». Siehe „Einstellungs-Reiter". |
| [components/snapshot-reader.css](public/css/components/snapshot-reader.css) | `.snapshot-reader*` — Vollbild-Overlay (Modal-Charakter) zum nur-lesenden Öffnen einer Fassung (`book_snapshots`) im **Bucheditor-Look** (reuse `.book-editor-*` aus `editor/book/book-editor.css`, read-only): Backdrop/Panel/Header, Export-Leiste (Schnell-Formate + PDF-Profil), Status-Badges (`--changed`/`--removed`), Inline-Wort-Diff gegen den aktuellen Buchstand (`.snapshot-reader__diff .diff-line`; Markierung aus `components/diff-marks.css`). |
| [components/manuscript-stream.css](public/css/components/manuscript-stream.css) | `.ms-chapter` / `.ms-page` / `.ms-page__title` / `.ms-page__body` sowie der **Titel-Kopf eines Beitrags** (`.ms-page--article`, `.ms-page__title--headline`, `.ms-head__kicker`, `.ms-head__lead`; Markup-SSoT [lib/headline-render.js](lib/headline-render.js) — der Abschnittstitel hat sonst die Grösse des Texts, als Schlagzeile wäre das falsch, darum Variantenklassen statt zweitem Renderer) — geteilter **read-only Manuskript-Stream-Look** (Kapitel + Seiten als Fluss), gespiegelt vom Bucheditor (`editor/book/book-editor.css` = editierbare Master-Variante). Markup aus [public/js/manuscript-render.js](public/js/manuscript-render.js). Neutrale `--ms-*`-Variablen, jeder Kontext bridged sie auf seine Tokens (Share: `--share-*` in `share.css`). Nur Stream-Rahmung; Body-Typografie bleibt kontext-spezifisch. Konsument: Share-Reader-SSR. |
| [components/manuscript-content.css](public/css/components/manuscript-content.css) | **SSoT der Block-Typografie des gespeicherten Seiten-HTML** — jeder Block, den der Notebook-Editor schreiben kann (Überschriften h1–h6, Inline-Auszeichnung `u`/`s`/`sup`/`sub`, Listen, Checkbox-Listen `ul.todo`, Tabellen, Bilder + `figure`/`figcaption`, Trenner inkl. `hr.pagebreak`/`hr.blankpage`, `pre`/`code`, Gedichte `div.poem`) plus die Import-Artefakte (`.callout` + `.pullquote`, orphan `<br>` nach `</blockquote>`). Pendant zu `manuscript-stream.css`: das stylt die *Rahmung*, hier steht der *Inhalt*. Drei Konsumenten rendern dasselbe HTML und teilen die Regeln: `.page-content-view` (Notebook), `.book-editor-page-body` (Bucheditor + Fassungs-Reader), `.share-content` (Share-Reader-SSR). Neutrale `--mc-*`-Variablen, je Kontext auf `--color-*` bzw. `--share-*` gemappt. Kontext-Abweichungen (Absatzmodell, Zitat-Einzug, Reader-Überschriftengrössen, Edit-Modus-Zustände) bleiben beim Konsumenten und überschreiben von dort — in `index.html` **vor** `page-view.css`/`book-editor.css` laden (gleicher `@layer`), Share-Regeln sind unlayered und gewinnen ohnehin. |
| [components/img-placeholder.css](public/css/components/img-placeholder.css) | Bildplatzhalter `p.img-placeholder` (Slash `/bildplatzhalter`, nur journalismus/blog; Markup-SSoT `public/js/figure/img-placeholder-html.js`): gestrichelter Kasten mit Bild-Symbol (`--icon-image`) in Notebook und Bucheditor, Klick-Affordanz im Notebook-Edit-Modus. Eigene Datei wegen des LOC-Deckels von `manuscript-content.css`, gleiche `--mc-*`-Brücke; in `index.html` direkt danach geladen. |
| [components/figure-layout.css](public/css/components/figure-layout.css) | Darstellung einer Abbildung (Bild-Dialog des Notebook-Editors; Markup-SSoT `public/js/figure/figure-html.js`): Grössen `figure--large|medium|small` (75/50/33 % der Textbreite), Ausrichtung `figure--left|right` mit Textumfluss, ohne Klasse volle Breite zentriert. Dieselben drei Leseflächen wie `manuscript-content.css`; unter 600 px Viewport kein Umfluss. Eigene Datei wegen des LOC-Deckels; in `index.html` und `share.html` nach `manuscript-content.css` geladen. |
| [components/comment-rail.css](public/css/components/comment-rail.css) | Geteilte **Kommentar-Karten-Optik** (`.comment-rail__thread` + Quote-Snippet, Meta/Avatar-Pip, Body, Antwort-Box, `.comment-rail-diff`) für alle drei Leisten: Notebook-Leseansicht + Bucheditor (SPA-Tokens) und Share-Reader (`--share-*`). Neutrale `--cr-*`-Schnittstelle (Fallback auf SPA-Tokens → die zwei SPA-Leisten brauchen kein Mapping; Share mappt alle `--cr-*` in `share.css` auf `body.share-page`). Kontext-spezifisch bleiben Layout, Aktions-Buttons und die `::highlight()`-Regeln. |
| [components/text-clamp.css](public/css/components/text-clamp.css) | `.text-clamp`: gekappter Lesetext mit Ausblendung, Zeilenzahl über `--clamp-lines`. Siehe „Gekappter Lesetext“. |
| [components/icons.css](public/css/components/icons.css) | `.icon`-Klasse, SVG-Sprite-Konsumenten. |
| [components/job-toast.css](public/css/components/job-toast.css) | `.job-toast` (Job-Done-Floater). |
| [components/user-chip.css](public/css/components/user-chip.css) | Personen-Chip; Markup setzt `x-user-chip`. Siehe „Personen-Chip". |
| [components/page-copresence.css](public/css/components/page-copresence.css) | Mitschreibende im Abschnitt; Markup setzt `x-page-copresence`. Siehe „Mitschreibende im Abschnitt". |
| [components/semantic-feedback.css](public/css/components/semantic-feedback.css) | Treffer-Feedback für semantische Lernaufgaben; Markup + Mechanik setzt `x-semantic-feedback`. Siehe „Semantisches Treffer-Feedback". |
| [components/feature-tiles.css](public/css/components/feature-tiles.css) | Palette (Hero/Overlay/Panel/Item), Quick-Pills. |
| [components/tooltip.css](public/css/components/tooltip.css) | `.tip-layer` / `.tip-bubble` / `.tip-arrow` für `[data-tip]`. |
| [components/shortcut-hint.css](public/css/components/shortcut-hint.css) | `.shortcut-hint` (Kürzel-Hinweis nach dem Mausklick). |
| [components/url-short.css](public/css/components/url-short.css) | `.url-short` — URL als Link-Text einzeilig mit Ellipse; Text-Kürzung aus `utils/url-display.js`. Siehe „URL als Link-Text". |
| [components/entity-ref.css](public/css/components/entity-ref.css) | `.entity-ref` (+ `--<typ>`, `--static`, `--unresolved`, `--inherited`), `.entity-refs`, `.entity-ref-group`/`-remove`, `.entity-ref-more` — die eine Darstellung jedes Verweises auf ein Buch-Objekt; Inhalt + Klick setzt die Direktive `x-entity-ref`. Siehe „Entitäts-Referenz". |
| [components/graph-controls.css](public/css/components/graph-controls.css) | `.graph-controls` — Zoom/Einpassen/Vollbild als Auflage oben links auf einem vis-network-Graphen; Knöpfe aus dem Fragment `graph-controls`. Siehe „Graph-Steuerung". |
| [components/graph-tooltip.css](public/css/components/graph-tooltip.css) | `.graph-tooltip` (+ `.visible`, `strong`/`em`/`p`-Zeilen) — Hover-Detailkarte über einem vis-network-Canvas. Geteilt von Figuren-Graph (`#figur-tooltip`) und Motiv-Konstellation (`#motiv-tooltip`); positioniert wird in [public/js/graph-kit/tooltip.js](public/js/graph-kit/tooltip.js). Nicht `[data-tip]` — die Karte hängt an einem Canvas-Knoten, nicht an einem DOM-Element. Siehe „Graph-Tooltip (vis-network)". |
| [components/sortable-table.css](public/css/components/sortable-table.css) | `.sortable-th` + `--asc`/`--desc`-Modifier für die `sortableTable`-Alpine-Komponente. |
| [components/data-table.css](public/css/components/data-table.css) | `.data-table` — Grundform der Listen-/Verwaltungs-Tabelle (volle Breite, Zeilen-Trennlinie, Caps-Kopfzeile, `th.sortable-th`-Platz für den Chevron). Konsumenten: Admin-Karten (Nutzung, User, Bücher/Kategorien/Geräte, KI-Profile); die Feature-Klasse daneben trägt nur Abweichungen. Siehe „Sortierbare Tabelle“. |
| [components/board-column.css](public/css/components/board-column.css) | `.board-col-title` + `.board-col-count` — Titel und Zähler-Plakette im Kopf einer Board-Spalte, `.board-col-sort` deren Sortierung. Geteilt von Plot-Beat-Board, Ideen-Board und Recherche-Status-Board; die Spalten selbst bleiben feature-eigen. |
| [components/fullscreen-shell.css](public/css/components/fullscreen-shell.css) | `.fullscreen-shell:fullscreen` — Vollbild-Hülle (Viewport, deckende Fläche, eigener Scroll) für Elemente, die `fullscreen.js` auf Native-Vollbild setzt: `.card--plot`, `.recherche-split` (Recherche-Karte + Chat-Karte), `.card--bookeditor`, `.card--motiv`, `.werkstatt-detail`. Die Feature-Datei ergänzt nur, was sich am Inhalt ändert. |
| [components/year-month-heatmap.css](public/css/components/year-month-heatmap.css) | `.ymheat-*` — geteiltes Jahr×Monat-Raster (Jahre als Zeilen, 12 Monate als Spalten), Zell-Level 0..4 aus `var(--ymheat-accent)`, `--has`-Eckmarker, `--stale`-Warnmarker, `--current`-Innenring, `--active`-Auswahlring. Self-containing (`container-type`). Konsumenten: Rückblick-Karte + Buch-Übersicht. Siehe „Jahr×Monat-Heatmap". |
| [components/view-menu.css](public/css/components/view-menu.css) | `.view-menu*` — Ansichts-Menü der Filterleiste (Zeilen-Wrapper, Hinweiszeile); Knopf und Panel kommen aus `.btn-compact`/`.context-menu--dropdown`. Siehe „Ansichts-Menü". |
| [components/toggle-switch.css](public/css/components/toggle-switch.css) | `.toggle-switch` (Track/Thumb/Label) für das `toggleSwitch`-Primitive — eckiger Boolean-Schalter, Ersatz für `.checkbox-row`. |
| [components/file-drop.css](public/css/components/file-drop.css) | Generischer Baseline-Style (`cursor: pointer`) für das `fileDrop`-Primitive; Visuals + `is-drag`-Tönung beim Konsumenten. |
| [components/file-btn.css](public/css/components/file-btn.css) | `.file-btn` — `fileDrop` im Klick-Modus im Look eines kompakten Buttons (Bucheinstellungen «Publikation», PDF-Export «Umschlag»). Siehe „Bild-Upload mit Vorschau + Entfernen". |
| [components/seg-toggle.css](public/css/components/seg-toggle.css) | `.seg-toggle` (+ `--active`, `:disabled`) — Optik des Segment-Umschalters; Markup rendert `segToggle` ([seg-toggle.js](public/js/seg-toggle.js)). Siehe „Segment-Umschalter (`segToggle`)". |
| [components/folder-import.css](public/css/components/folder-import.css) | Folder-Import-Karte (Drop-Zone, Mode-Toggle, Progress, Result). |
| [components/btn-close.css](public/css/components/btn-close.css) | `.btn-close` — Primitive der Schliessen-Taste (randlose Fläche, `inline-flex`-Zentrierung des `x`-Icons). Varianz über `--close-size`/`--close-pad`/`--close-color`. Siehe „Icon-Sprache" → Schliessen; acht Altbestände ziehen bei Berührung nach. |
| [components/job-queue.css](public/css/components/job-queue.css) | `.job-queue-bar` / `-pill*` / `-cancel-btn` / `-toggle-btn` — feste Job-Leiste unten; bis 600 px eine Zeile (`.job-queue-summary`: Anzahl, laufender Job, Fortschritt), Antippen klappt die Liste auf (`.job-queue-bar--open`); schreibt ihre Höhe als `--job-queue-h` auf `<html>` (Grundlage von `--sticky-bottom`). |
| [components/find-btn.css](public/css/components/find-btn.css) | `.find-btn` — Knöpfe der Suchen/Ersetzen-Leiste in Notebook-Editor und Bucheditor. |
| [components/stage.css](public/css/components/stage.css) | `.stage--<stufe>` (Töne der Workflow-Stufen) + `.stage-badge` — siehe „Stufen-Plakette“. |
| [components/dot.css](public/css/components/dot.css) | `.dot` (+ `--sm/--lg/--outline/--empty`) — einziger Farbpunkt, siehe „Farbpunkt“. |
| [components/chip.css](public/css/components/chip.css) | `.chip`/`.chip-row`/`.chip-remove` (gesetzter Wert) und `.filter-chip` (Umschalter) — siehe „Chips“. |
| [components/status-banner.css](public/css/components/status-banner.css) | `.status-banner` + `--ok/--warn/--err/--info/--neutral` — einziger Hinweisstreifen über einem Inhalt (siehe „Rückmeldungen: ein Ort je Kontext“). |
| [components/status-msg.css](public/css/components/status-msg.css) | `.success-msg` / `.error-msg` — Inline-Fragmente in JS-erzeugten Status-Strings, aus den Status-Tokens. **Eindeutiger Besitzer für zwei generische Klassennamen**, die vorher in `admin/admin-settings.css`, `chat.css` und `page/page-list.css` verteilt lagen; die Darstellung hing dadurch an der Ladereihenfolge unbeteiligter Dateien. Konsumenten: Chat-, Lektorat- und Job-Statusstrings. |
| [components/floating-dock.css](public/css/components/floating-dock.css) | `.dock` / `.dock-btn` (+ `--sub`) / `.dock-status` — schwebender Werkzeug-Dock am Rand der Lesefläche (runde Icon-Taste + Status-Pille mit Punkt-Indikator). Geteilte SSoT für **drei** Konsumenten: `.stt-dock` (Diktat, sticky rechts), `.tts-dock` im Notebook (Vorlesen, sticky links) und `.tts-dock` im Share-Reader (fixed links). Neutrale `--dock-*`-Variablen mit Fallback auf die SPA-Tokens → die zwei SPA-Docks brauchen kein Mapping, der Reader mappt sie in `share/tts.css` auf `--share-*`. `.dock--away` (bis 600 px, gesetzt von `js/dock-autohide.js`) blendet den Vorlese-Dock beim Runterscrollen aus, `.dock--pinned` hält ihn. Verankerung, Zustandsfarben und Puls-Animationen bleiben beim Konsumenten. |
| [components/color-picker.css](public/css/components/color-picker.css) | `.color-picker` / `__swatch` / `__popover` / `__opt` (+ `--on`, `--none`) — Farbwähler-Popover für Ordnungsfarben. Geteilt zwischen Motiv-Werkstatt (Themen) und Plot-Werkstatt (Akte, Handlungsstränge). Markup nur über das Fragment `<!-- @include color-picker -->` ([color-picker.html](public/partials/color-picker.html)), Mechanik nur `Alpine.data('colorPicker')` ([color-picker.js](public/js/color-picker.js)) — keine Swatch-Kopie je Karte. Die Farbe liefert der Konsument per `--col-accent`; das Modul kennt keine Palette, nur die Form. |
| [components/relation-conflicts.css](public/css/components/relation-conflicts.css) | `.relcheck-group` / `.relcheck-item` / `.relcheck-edge` / `.relcheck-evidence` — gerahmte Konfliktliste, gruppiert nach Hauptfigur ja/nein, je Konflikt Beziehung → Regel → Beleg: die Liste der Beziehungsprüfung (Fragment [relation-conflicts-list.html](public/partials/relation-conflicts-list.html)). Konsumenten: Fine-Tuning-Export (Prüfung vor dem Export) und Figuren-Karte (Hinweis über der Liste). |
| [components/enter-fade.css](public/css/components/enter-fade.css) | Sanfter Eintritt (nur Opacity) für Flächen ohne eigenen: Palette, Reader, Popovers am Text, Reiter-Inhalt, neue Chat-Nachricht, Hinweisbalken. Siehe „Motion-Patterns“. |
| [components/picker-popover.css](public/css/components/picker-popover.css) | `.picker-popover` / `__head` / `__title` / `__subject` / `__actions` — am Trigger verankertes Auswahl-Popover an einem Element (Kopf nennt das Element, darunter Felder, unten Aktionen). Mechanik in [picker-popover.js](public/js/picker-popover.js), Breite über `--picker-popover-w`. Siehe „Picker-Popover". |
| [components/word-popover.css](public/css/components/word-popover.css) | `.word-popover` / `__header` / `__badge` / `__title` / `__close` / `__message` / `__empty` / `__choices` / `__choice` / `__actions` / `__action` — Popover an einer markierten Textstelle im Editor (LanguageTool-Befund, Stilmarkierung). Kern in [js/word-popover/](public/js/word-popover/), Farbe über `--word-popover-accent`/`-text`. Siehe „Wort-Popover". |
| [components/selection-bar.css](public/css/components/selection-bar.css) | `.selection-bar` / `__all` / `__count` / `__actions` / `__close` — Sammelaktionen für markierte Zeilen einer Liste/Tabelle, klebt oben. Mechanik in [selection-bar.js](public/js/selection-bar.js). Siehe „Auswahl-Leiste". |
| [components/tag-input.css](public/css/components/tag-input.css) | `.tag-input` / `-chips` / `-chip` / `-chip-remove` / `-field` / `-suggest` / `-suggestion` — Schlagwort-Eingabe mit Chips und Vorschlägen. Mechanik in [tag-input.js](public/js/tag-input.js). Siehe „Schlagwort-Eingabe“. |
| [components/dialog-shell.css](public/css/components/dialog-shell.css) | `.dialog-shell` / `__inner` / `__head` / `__titles` / `__body` / `__actions` / `__spacer` — Hülle jedes dreiteiligen nativen `<dialog>` (Blog-Sync, Notebook-Editor-Dialoge, Revisions-Viewer, Anschreiben). Breite pro Dialog über `--dlg-width`/`--dlg-max-width`; siehe „Dialog-Hülle". |
| [components/snapshots.css](public/css/components/snapshots.css) | Fassungen-Karte (`snapshotsCard`): Capture-Leiste + Drift-Hinweis (`.snapshots-drift` „lohnt sich eine neue Fassung?", operational-status-Achse, `--worth`-Modifier amber-getönt + `.snapshots-drift__head`/`__tags`) + Fassungs-Liste + Buch-Level-Diff zweier Fassungen. Tabelle reuse `.entity-grid-table`; Diff-Zellen reuse `revision-diff-*` aus `page/page-revision-viewer.css` — hier nur snapshot-spezifische Zell-Tweaks. |

### page/
| File | Inhalt |
|------|--------|
| [components/primitives.css](public/css/components/primitives.css) | Geteilte Primitive ohne Feature-Besitzer: `.tag`, `.spinner` (+ `@keyframes spin`, Variante `--icon` anstelle eines Icons im Icon-Knopf), History-Zeile `.history-item*` + `.history-item-delete`, Klapp-Marker `.history-chevron`, klappbarer Abschnitt `.collapsible-toggle`/`-wrap`/`-section` + `.collapse-panel`, `.list-window-more`. Lädt direkt vor `page/page-list.css` (früheste frühere Besitzer-Datei) — Feature-Overrides stehen später oder spezifischer. |
| [page/page-list.css](public/css/page/page-list.css) | Seiten-Liste im Seitenbaum, `.tok-stats`, `.tok-totals`. |
| [page/page-view.css](public/css/page/page-view.css) | `.page-content-view` Reading-Frame, Callouts, Marginalia-Stripe, Mention-/Channel-Chips. |
| [page/stt-dock.css](public/css/page/stt-dock.css) | `.stt-dock` — STT-Diktat-Dock (Notebook-Edit), schwebend unten rechts im Edit-Feld. |
| [page/tts-dock.css](public/css/page/tts-dock.css) | `.tts-dock` — TTS-/Proof-Listening-Dock (Notebook-Read), schwebend unten links + `::highlight(tts-sentence)`. |
| [page/page-content-skeleton.css](public/css/page/page-content-skeleton.css) | `.page-content-skeleton` — Prosa-Schimmer-Lade-Skelett anstelle der `.page-content-view` (Notebook Read-Modus). |
| [page/sidebar-calendar.css](public/css/page/sidebar-calendar.css) | `.sidebar-calendar` — Monats-Grid + Stepper für den Kalender im Seitenbaum (Tagebuch). |
| [page/diary-anniversary.css](public/css/page/diary-anniversary.css) | `.diary-anniversary` / `.diary-range` — Rückblick „An diesem Tag" + Zeitraum-Suche unter dem Kalender im Seitenbaum. |
| [page/page-revision-viewer.css](public/css/page/page-revision-viewer.css) | Page-Revision-Diff-Viewer (Hülle aus `dialog-shell.css`): Tab-Leiste, zweigeteilter Fuss, Spalten, Zellen (geändert = farbiger Rand, Fläche gehört der Markierung aus `components/diff-marks.css`). |
| [page/tree-history.css](public/css/page/tree-history.css) | Seitenbaum, `.history-heading`/`-bar`/`-date`/`-detail`, `.btn-toggle-saved`, Revisionsliste. |
| [page/tagebuch-rueckblick.css](public/css/page/tagebuch-rueckblick.css) | `.card--tagebuchRueckblick` — Rückblick-Karte: `.rb-period` (Zeitraum-Leiste: ‹ Serif-Zeitraum ›, Meta-Zeile, Aktionen, Aktualitäts-Hinweis), `.rb-essay` (Betrachtung als Serif-Lesetext, max 68ch), `.rb-tage` (bemerkenswerte Tage chronologisch, Datum als Sprungmarke mit Karten-Hue-Kante), `.rb-facets`/`.rb-chip` (worüber/wer/wo, Klick → `.rb-belege-strip` mit `.rb-timeline` — Eintragstage als Striche, Belegtage hervorgehoben, Position via `--pos`), `.rb-facet-more` («+N weitere» Einzelnennungen), `.rb-overview` (Kalender/Liste/Verlauf; Liste je Zeitraum gruppiert mit `.rb-history-older`), `.rb-verlauf*` (Namen × Monate, Zellen als `.ymheat-cell`, Spaltenzahl via `--rb-verlauf-cols`). Kalender = geteiltes `.ymheat-*`-Pattern (`.rb-ymheat` setzt nur die Karten-Hue). |

### editor/
Drei Editoren leben in eigenen Subfoldern (`book/`, `focus/`, `notebook/`); editor-übergreifende Chrome-Komponenten unter `shared/`. Kein Editor importiert CSS aus einem anderen Editor.

| File | Inhalt |
|------|--------|
| [editor/shared/editor-chrome.css](public/css/editor/shared/editor-chrome.css) | `.save-indicator`, `.editor-conflict-banner`, `.editor-presence-banner`, `.editor-draft-banner` — von Notebook + Focus + Figur-Werkstatt konsumiert. |
| [editor/shared/conflict-resolution.css](public/css/editor/shared/conflict-resolution.css) | Block-Level-Merge-Konflikt-Modal: `.conflict-overlay`, `.conflict-modal`, `.conflict-block`, Block-Previews. Notebook + Focus + Bucheditor (gemeinsamer Dialog-Inhalt `partials/conflict-blocks.html`). |
| [editor/book/book-editor.css](public/css/editor/book/book-editor.css) | Bucheditor (`.book-editor-*`): Outline + Manuskript-Stream. |
| [editor/book/book-editor-structure.css](public/css/editor/book/book-editor-structure.css) | Gliederung im Bucheditor-Stream und Fassungs-Reader: Kapitelköpfe (`.book-editor-row--chapter`, `--d0`/`--d1`, im Bucheditor stehend beim Scrollen), Abschnittstitel, Zwischentitel und alle Abstände dazwischen (davor mehr als danach, je höher die Ebene desto mehr). |
| [editor/book/book-editor-scope.css](public/css/editor/book/book-editor-scope.css) | Leiste über dem Bucheditor-Stream (Kapitelwahl, Lesefortschritt `.book-editor-scope`) und der Markier-Knopf am Abschnittsende (`.book-editor-page-foot`). |
| [editor/book/book-editor-head.css](public/css/editor/book/book-editor-head.css) | Bucheditor-Titel-Kopf (`.book-editor-head*`): Dachzeile/Titel/Lead je Beitrag in publizistischen Büchern als randlose Textareas in Ergebnis-Typografie, zwischen Caption und Body. Logik [book-editor/head.js](public/js/cards/book-editor/head.js). |
| [editor/book/book-editor-replace.css](public/css/editor/book/book-editor-replace.css) | Vorschau vor «Alle ersetzen» in der Bucheditor-Find-Leiste (`.book-editor-replace*`): nur Breite, Liste und Zeilen; Auswahl-Leiste und alt → neu aus `components/selection-bar.css` bzw. `components/diff-marks.css`. Markup [book-editor-find.html](public/partials/book-editor-find.html), Logik [book-editor/replace-preview.js](public/js/cards/book-editor/replace-preview.js). |
| [editor/book/book-editor-render.css](public/css/editor/book/book-editor-render.css) | Render-Budget des Bucheditor-Streams: `content-visibility: auto` je `.book-editor-row`, damit Layout/Malen ausserhalb des Sichtfelds entfällt (Inhalt bleibt im DOM für Suchen, Kommentar-Anker, Block-Merge). |
| [editor/focus/focus-mode.css](public/css/editor/focus/focus-mode.css) | Fokus-Modus, Geometrie + Zustände: `.focus-editor`, `.focus-editor__content`, Höhenkette/Schreiblinie, Spotlight, Auto-Hide-Cursor, Live-Counter. |
| [editor/focus/focus-content.css](public/css/editor/focus/focus-content.css) | Fokus-Modus, Inhalts-Blöcke der Schreibfläche: geplättete Formatierungen, Block-Margins, Checkbox-Zeilen, Bild-Marker. **Lädt nach focus-mode.css** (gleicher `@layer`, Quell-Reihenfolge entscheidet). |
| [editor/notebook/edit-toolbar.css](public/css/editor/notebook/edit-toolbar.css) | `.edit-bubble-toolbar`, `.edit-slash-menu`. |
| [editor/notebook/diagram-dialog.css](public/css/editor/notebook/diagram-dialog.css) | Diagramm-Dialog des Notebook-Editors (`.diagram-dialog*`, `.diagram-source-input`, `.diagram-preview-host`): natives `<dialog>`, Quelltext links / Live-Vorschau rechts. Enthält zusätzlich die Klick-Affordanz auf `pre.mermaid` im Edit-Modus. Die Block-Typografie des Diagramms selbst steht in [components/manuscript-content.css](public/css/components/manuscript-content.css). |
| [editor/notebook/table-dialog.css](public/css/editor/notebook/table-dialog.css) | Tabellen-Dialog des Notebook-Editors (`.table-dialog*`, `.table-dialog-grid`, `.table-grid-input`, `.table-align-btn`): natives `<dialog>`, Gitter aus Zellenfeldern mit stickigen Zeilen-/Spaltenköpfen. Enthält zusätzlich die Klick-Affordanz auf `table` im Edit-Modus. Die Tabellen-Typografie im Manuskript selbst steht in [components/manuscript-content.css](public/css/components/manuscript-content.css) — sie gilt für alle drei Leseflächen. |
| [editor/notebook/image-dialog.css](public/css/editor/notebook/image-dialog.css) | Bild-Dialog des Notebook-Editors (`.image-dialog*`, `.image-dialog-thumb`, `.image-dialog-field`): natives `<dialog>`, Vorschau links / Ersatztext und Bildnachweis rechts. Die Bildunterschrift steht bewusst nicht darin — sie ist Manuskripttext und wird in der `<figcaption>` getippt. Die Abbildungs-Typografie im Manuskript selbst (inklusive `.figure-credit`) steht in [components/manuscript-content.css](public/css/components/manuscript-content.css) — sie gilt für alle drei Leseflächen; die Klick-Affordanz auf das Bild und der Platzhalter der leeren Legende liegen in [page/page-view.css](public/css/page/page-view.css). |
| [editor/notebook/find-replace.css](public/css/editor/notebook/find-replace.css) | Notebook-Find/Replace (`.edit-find*`). |
| [editor/notebook/findings.css](public/css/editor/notebook/findings.css) | `.finding` / `.stilbox`. Dazu der **Belegvorschlag** unter einem `unbelegt`-Befund (`.finding-evidence*`): aufklappbare Trefferliste aus der Quellen-Bibliothek, Score + Quellenzeile + scrollbarer Beleg-Ausschnitt. Alles `span` statt `div` — der Befund ist ein `<label>`. |
| [editor/notebook/lektorat.css](public/css/editor/notebook/lektorat.css) | `.lektorat-mark`, Findings-Flash, Hover-Sync. |
| [editor/notebook/comments-rail.css](public/css/editor/notebook/comments-rail.css) | Kommentar-Leiste der Leseansicht — **nur Layout + Notebook-Chrome**: `.editor-body-wrap.comments-split` (Grid-Split wie Lektorat), `.comment-rail` Container, `.comment-rail__head`/`__section`, die Icon-Aktions-Buttons (`__thread-actions`/`__del`) und `::highlight(comment-rail-anchor)` / `…-active`. Die Karten-Optik selbst kommt aus [components/comment-rail.css](public/css/components/comment-rail.css). |
| [editor/notebook/entities.css](public/css/editor/notebook/entities.css) | Entity-Linking: `::highlight(entity-figure)` / `::highlight(entity-location)` Inline-Highlights + `.entity-popover` (Klick auf ein Highlight). Die Kontext-Listen leben im Referenz-Slot. |
| [editor/notebook/style-marks.css](public/css/editor/notebook/style-marks.css) | Live-Stilmarkierungen: `::highlight(style-filler\|weak\|repeat\|long)` (Farbfläche ohne Linie, Farben `--color-stylemark-*`, Deckkraft `--stylemark-strength`/`-far`/`-long`) + Farbpunkt je Kategorie im «Ansicht»-Menü (`.style-mark-dot--*` → `--dot-color`) + Akzentfarbe des Popovers an einer Marke je Kategorie (`.style-popover--*` → `--word-popover-accent`; Rahmen: „Wort-Popover"). |
| [editor/notebook/name-complete.css](public/css/editor/notebook/name-complete.css) | Namens-Autovervollständigung: `.name-complete-ghost` (Geister-Text am Caret, Schrift/Position aus JS) + `.name-complete-live` (Screenreader-Ansage, visuell versteckt). |
| [editor/notebook/readability-gutter.css](public/css/editor/notebook/readability-gutter.css) | Lesbarkeit je Absatz: `.page-editor-readability-layer` (Read-only-Schicht über dem Notebook-Editor) + `.readability-stripe--warn/--bad` (Ampel-Streifen am linken Rand, Farben aus den Content-Severity-Tokens). |
| [editor/notebook/page-head.css](public/css/editor/notebook/page-head.css) | Titel-Kopf des Beitrags im Notebook-Editor (`.page-head*`), nur publizistische Bücher. **Die Eingabe sieht aus wie das Ergebnis:** beide Modi teilen die Typografie über `--ph-*`, die Felder sind randlos und ohne Padding, die Platzhalter tragen die Feldnamen (keine Labels) — beim Moduswechsel bewegt sich nichts. Bedienung erscheint erst auf Anforderung: Zeichenzahl und Lineal (`progress-bar-wrap`/`progress-bar`) bei Fokus bzw. dauerhaft sobald ein Kanal reisst, der Werkstatt-Sprung beim Überfahren. **Zwei Fallen:** `input[type="text"]` aus `components/card-form/form-elements.css` (0,1,1) schlägt eine blosse Klasse — der Reset braucht den Vorfahr-Selektor; und `editor/spellcheck.css` nimmt `.page-head__input` von der Badge-Padding-Reservierung aus (wie `.card-title--input`), sonst verschiebt sich der Satz gegen die Leseansicht. Der Kopf im **Ausgabeweg** steht dagegen in `components/manuscript-stream.css` — er gehört zum server-gerenderten HTML, nicht zum Editor-Chrome. |
| [editor/reference-slot.css](public/css/editor/reference-slot.css) | Referenz-Slot neben dem Notebook-Editor (Companion, Mutex mit Chat/Ideen): Listenzeilen in jedem Reiter derselben Abfolge Kopf (`.reference-row-head`, Titel + Chips in einem Chip-Mass) → Meta (`.reference-row-sub`) → Beschreibung (`.reference-row-desc`) → Verweise + «in Abschnitten» (`.reference-row-refs`, Fragment `reference-row-tail.html`, Zuordnung je Objektart in [cards/reference-rows.js](public/js/cards/reference-rows.js)), Scope-Hinweis, O-Töne. |
| [editor/section-peek.css](public/css/editor/section-peek.css) | Leiste «Abschnitt daneben» neben dem Notebook-Editor: Lesetext eines zweiten Abschnitts (`.section-peek__body`, `.section-peek__text` auf `.book-editor-page-body`). |
| [editor/ablage.css](public/css/editor/ablage.css) | Ablage ([docs/ablage.md](docs/ablage.md)): Liste der Passagen (`.ablage-list`/`.ablage-item*`, Kopf mit Herkunft und Knöpfen → Vorschaubilder → Legende → Anriss → Notiz) und der Platz oben rechts (`.ablage-hang`, `.ablage-popover`); als zweiter Abschnitt einer Leiste kommt die Geometrie aus layout/aside-split.css. |
| [editor/synonym-menu.css](public/css/editor/synonym-menu.css) | Synonym-Picker (Web-App und Bundle der nativen Clients). |
| [editor/figur-lookup.css](public/css/editor/figur-lookup.css) | `.figur-lookup` Popover. |
| [editor/spellcheck.css](public/css/editor/spellcheck.css) | LanguageTool-Squiggles, geteilt über Notebook-, Focus- und Bucheditor: `::highlight()`-Pseudos (Custom Highlight API), Akzentfarbe des Befund-Popovers je Kategorie (Rahmen: `components/word-popover.css`), `.lt-field-wrap`-Badge und Befund-Zeilen des Listen-Popovers auf Form-Feldern. |

### entities/
| File | Inhalt |
|------|--------|
| [entities/figuren.css](public/css/entities/figuren.css) | Figuren-Karte, **Liste + Detail**: Listenpunkt `.figur-typ-dot` (die Zeile selbst ist die geteilte `.entity-row`), die drei Detail-Gruppen (Steckbrief/Charakter/Im Buch), Beziehungszeile (`.figur-bz-*`), Schicht-/Präsenz-Plakette, Entwicklungsbogen, Schlüsselzitate. Hier steht auch die **Farbton-Zuordnung je Figurentyp** (`--fig-hue`), die sich Listenpunkt und Legendenpunkt teilen. |
| [entities/figuren-graph.css](public/css/entities/figuren-graph.css) | Figuren-Karte, **Netz-Ansicht**: Rahmen + Vollbild (`.figuren-graph-wrap`, native `:fullscreen` und `.is-fullscreen`-Rückfall), Werkzeugleiste, Kapitel-Filter, Knoten- und Kanten-Legende inkl. Sozialschicht-Bändern. Getrennt von `figuren.css`, weil beides zusammen über dem CSS-Limit liegt und die zwei Bereiche nur die Karte teilen. |
| [entities/figuren-alter.css](public/css/entities/figuren-alter.css) | Alterstabelle der Figuren (5. Reiter): Kopfzeile mit Analyse-Knopf, Tabelle mit aufklappbarer Beleg-Zeile, Konfidenz-/Widerspruch-Tags. Akzent via `var(--card-accent)` von `.card--figuren`. |
| [entities/figuren-lebenslauf.css](public/css/entities/figuren-lebenslauf.css) | Lebenslauf der Figuren (6. Reiter): Auswahl-Chip-Reihe, Phasen-x-Figuren-Matrix mit `table-layout: fixed`, Jahr-/Alter-Marke pro Ereignis. Akzent via `var(--card-accent)` von `.card--figuren`. |
| [entities/figur-werkstatt.css](public/css/entities/figur-werkstatt.css) | Figuren-Werkstatt (Mindmap, Entwurfsliste, Read-only-Tree). |
| [entities/szenen.css](public/css/entities/szenen.css) | Szenen-Karte: Verteilung als Filter-Umschalter (`.szenen-kapitel-bar-row` gestapelter Kapitel-Balken, `.szenen-count-badge` Figur/Seite), Zeilen-Anriss des Kommentars (`.szenen-row-main`/`-snippet`). Stale-Sammelzeile: `.stale-cleanup-row` (geteiltes Vokabular, `card-blocks.css`). |
| [entities/orte.css](public/css/entities/orte.css) | Schauplatz-Karte (ohne Geo-Karte, die in `orte-map.css`): Einrückung der Unterorte über `--ort-depth` (`.ort-list-item--child`), Pflegeformular-Rahmen (`.ort-edit-panel`, Inhalt im `card-form-*`-Vokabular), Detail-Aktionen + Zusammenführen (`.ort-detail-actions`, `.ort-merge`), Präsenz-Streifen (`.ort-presence-*`, Zellen mit `.heatmap-cell--primary`) und Begegnungen (`.ort-encounter*`). |
| [entities/world-facts.css](public/css/entities/world-facts.css) | Welt-Fakten-Karte: Kategorie-Gruppierung (`.weltfakten-*`), Fakt-Zeile mit Akzent-Leiste, Pflege-Knöpfe + «gepflegt»-Tag, Pflegeformular (`.weltfakten-edit-*`). |
| [entities/entity-grid.css](public/css/entities/entity-grid.css) | Entity-Grid (Matrix-Ansicht für Szenen + Schauplätze): sortierbare Tabelle, View-Toggle (`.entity-view-toggle`, `.entity-grid-*`). |
| [entities/ideen.css](public/css/entities/ideen.css) | Ideen-Karte. |
| [entities/ideen-board.css](public/css/entities/ideen-board.css) | Ideen-Board (Raster Bahn × Stufe) + das geteilte Chip-Vokabular der Ideen-Verknüpfungen. |
| [entities/ideen-chat.css](public/css/entities/ideen-chat.css) | Ideen-Board: Ideen-Chat — Nachrichtenhöhe und Panel-Innenteile `.ideen-chat*` (Spalten-Layout: `.aside-split`, Hülle: `.chat-panel`) samt Merge-Liste der Vorschläge; Vorschlagskarten aus components/chat-vorschlag.css. |
| [entities/entity-list.css](public/css/entities/entity-list.css) | `.entity-list` / `-row`, `.severity-tag*`, Skeleton, `.ort-*` Schauplätze. |
| [entities/orte-map.css](public/css/entities/orte-map.css) | Orte-Karte View-Mode `map` (Geo-Karte via Leaflet): `.ort-map*` Container + Geocode-Liste, Marker-Varianten (`.ort-marker-pin--*`, `.ort-marker-stack`, `.ort-marker--approx`), Elternort-Vorschläge (`.ort-map-parent*`). Nur bei `book_settings.orte_real`. |
| [entities/recherche/board.css](public/css/entities/recherche/board.css) | Recherche-/Wissensboard (Board-Teil): Toolbar/Filter, Anlege-/Edit-Formular, einspaltige Schnipsel-Liste (`.recherche-list` + `.research-item`), Kind-Badges, Verknüpfungs-/Tag-Chips, KI-Vorschläge, Link-Picker, Link-Zeile (`.research-item-url-row`: Link + „Seite lesen"/„als Quelle übernehmen" als `.icon-btn--ghost`, auf 22px kontext-verkleinert über `.research-url-action`, weil 28px die Zeilenhöhe einer `font-size-sm`-Liste bestimmen würde). Native-Vollbild (`.recherche-split:fullscreen`, Recherche- samt Chat-Karte, Toggle via `fullscreen.js` wie Plot-Board) → Liste zentriert mit Lese-Maximalbreite. |
| [entities/recherche/status-board.css](public/css/entities/recherche/status-board.css) | Recherche-Board, Ansicht „Status": Kanban ueber die Einarbeitungs-Stufen (`.research-status-board` mit vier gleich breiten Spalten, `.research-status-column--<status>` traegt die semantische Stufen-Farbe als `--status-accent`), Karte (`.research-status-card` + Drag-Griff `.research-status-grip`, SortableJS-Zustaende), Stelle-im-Buch-Chips, „eingearbeitet ohne Stelle"-Befund und die Status-Plakette (`.research-status-badge`) fuer Liste + Detailansicht. Laedt NACH board.css und benutzt dessen Vokabular (Kind-Badge, Titel-Button, Link-Chip) weiter. Mobile (≤700px) stapelt die Spalten. |
| [entities/recherche/detail.css](public/css/entities/recherche/detail.css) | Aufgeklappte Zeile der Recherche-Liste (`.research-detail*`): Verknüpfungs-Leiste oben, grosses Bild, Anhang-Zeile, Lesesatz (`__text`), Aktionszeile des Bearbeitens (`__bar`), grosses Textfeld des geteilten Formulars; dazu Interview-Transkription und Befunde des Recherche-Abgleichs. |
| [entities/recherche/chat.css](public/css/entities/recherche/chat.css) | Recherche-Chat als eigene Karte neben der Recherche-Karte: breite Leistenstufe (`--aside-w-wide` am `.recherche-split`, weil Web-Such-Antworten und Fundstück-Vorschläge mehr Zeilenbreite brauchen; Spalten-Layout: `.main-aside-split`, Hülle: `.card--chat` wie der Abschnitts-Chat; Vollbild ohne Sticky-Versatz) plus die Innenteile (`.research-chat*`: Quellenliste, Suchbegriffe `.research-chat-queries`, Link-Zeilen und Bearbeiten-Formular der Fundstück-Vorschläge (Karte selbst: components/chat-vorschlag.css), Kontext-Chip `.research-chat-context-chip`). |
| [entities/sources.css](public/css/entities/sources.css) | Quellenverzeichnis-Karte: Toolbar/Filter-Bar (Compact-Höhen-Scope für `.filter-search-input`), Quellen-Tabelle (`.sources-table` via `sortableTable`), Zitier-Badge (`.sources-cite-badge`, Hue aus `--card-accent`), Detail-Formular, Fundstellen-Panel, Zitat-Kennzahlen-Reihe (`.sources-quote-stats` / `-stat` / `-stat-value` / `-stat-label` / `-stats-hint`: Zitat-Anteil + wörtlich/Paraphrase/belegte Quellen — schlichte Wert/Label-Reihe am Tabellenfuss, bewusst kein Tile-Grid). Enthält ausserdem `.sources-preview` (hängend eingerückte Formatter-Vorschau) — **geteilt** mit dem Quellen-Tab der Bucheinstellungen. |
| [entities/ereignisse-subtyp.css](public/css/entities/ereignisse-subtyp.css) | Event-Subtyp-Badges + Marker-Farbe im Zeitstrahl: Mapping `.gz-item--subtyp-<typ>` auf die gemeinsame `--gz-subtyp-color`-Prop (SSoT der Hues = `--card-accent-event-*` in `tokens/colors.css`), konsumiert von Marker (`.gz-marker`) und Badge. |
| [entities/ereignisse-span.css](public/css/entities/ereignisse-span.css) | Spannen-Events im Zeitstrahl: `.gz-item--span` verlängert den Marker vertikal proportional zur Jahr-Differenz (CSS-Custom-Prop `--span-years`); reine Punkt-Events unverändert. |

### analysis/
| File | Inhalt |
|------|--------|
| [analysis/analysis.css](public/css/analysis/analysis.css) | `.section-heading*`, JS-generated Output-Stile. |
| [analysis/heatmap.css](public/css/analysis/heatmap.css) | `.heatmap-*` Tabelle + Detail-Drawer. |
| [analysis/kontinuitaet.css](public/css/analysis/kontinuitaet.css) | Kontinuitätsprüfung (Karte + Leiste `.kont-aside-*`) + Buch-Einstellungen-Spezifika. |
| [analysis/erzaehlprofil.css](public/css/analysis/erzaehlprofil.css) | Erzählprofil: Zeile der Erzählform mit Ausnahmen, Raster je Abschnitt (auf `.heatmap-table`), gedämpfte Hauptfigur. |
| [analysis/komplett-status.css](public/css/analysis/komplett-status.css) | Komplettanalyse-Status-Header. |
| [analysis/komplett-scope.css](public/css/analysis/komplett-scope.css) | Lauf-Umfang-Dialog der Komplettanalyse (Schritt-Auswahl vor dem Start). |
| [analysis/zeitleiste.css](public/css/analysis/zeitleiste.css) | Globaler Zeitstrahl: Ereignis-Liste + Chronologie. |
| [analysis/zeitgrafik.css](public/css/analysis/zeitgrafik.css) | Zeitgrafik der Ereignisse-Karte (`.gz-plot`, `.gz-ev`): Figurenspuren + Ereigniszeit und Textstellen. |
| [analysis/kapitel-review.css](public/css/analysis/kapitel-review.css) | Kapitel-Review: Seitenliste, Sub-Kapitel-Section, Quick-Add. Die Seitenzeile traegt zusaetzlich den Laengenbalken (`.kapitel-page-bar`/`-bar-fill`, Spur mit fester Breite, damit zwei Zeilen vergleichbar sind) und die Befund-Plakette (`.kapitel-page-findings--open`/`--clean`) — Letztere erscheint **nur** bei geprueften Seiten, ungeprueft traegt keine Null. |
| [analysis/kapitel-dashboard.css](public/css/analysis/kapitel-dashboard.css) | Kapitel-Dashboard (Kennzahlen-Kopf der Kapitel-Bewertung). **Wiederverwendet** `.overview-grid`/`.overview-tile` samt Hero-, Substat-, Donut- und Error-Bar-Atomen aus `book-overview/` (siehe „Book-Overview-Tiles") — eigen sind nur der Tile-Fuss `.kapitel-dash-foot*` (laengste Seite, Ø je Seite), die Kennzahl-Zeilen `.kapitel-dash-kv*` neben dem Abdeckungs-Ring inkl. `.kapitel-dash-better`/`-worse` (weniger Befunde = gruen — die Aussage faerbt, nicht die Richtung der Zahl), die Figuren-Rangliste `.kapitel-dash-rank*`, die Szenen-Kurzliste `.kapitel-dash-scene*` und das Stil-Raster `.kapitel-dash-stil*` (Metrik / Kapitelwert / Buchwert; Abweichung im Kartenakzent mit ▲/▼ — eine Richtung, kein Urteil, darum nicht gruen/rot). Akzent ueber `var(--card-accent)`. Container-Query bei 380 px klappt die Rangliste auf zwei Spalten. |
| [analysis/redundanz.css](public/css/analysis/redundanz.css) | Redundanz-Radar: Seiten-Paar-Liste mit Score-Badge + zwei Snippet-Spalten. |
| [analysis/buchlandkarte.css](public/css/analysis/buchlandkarte.css) | Buchlandkarte: `.buchlandkarte-canvas-wrap` (Chart.js-Scatter, **`aspect-ratio: 1`** — beide Achsen sind mit demselben Faktor skaliert, ein gestreckter Rahmen verzerrte die Abstände und damit die einzige Aussage der Karte), `.buchlandkarte-variance` (Aussagekraft der Projektion; nur die schwache Lage wird eingefärbt), `.buchlandkarte-table` + `.buchlandkarte-num` (Tabular-Nums, Prozente rechts) für die Kennzahl-Tabellen; `.buchlandkarte-options`/`-view`/`-poles` (Lauf-Optionen, Anzeige-Zeile, Pol-Editor), `.buchlandkarte-axis*` (Achsen-Enden), `.buchlandkarte-matrix-wrap` (Matrix-Canvas, ebenfalls quadratisch — Zeile und Spalte sind dieselbe Achse), `.buchlandkarte-scale-bar--order`/`--matrix` (Legenden-Verläufe in denselben Farben wie das Canvas), `.buchlandkarte-novelty-wrap`. |
| [analysis/struktur.css](public/css/analysis/struktur.css) | Struktur-Werkstatt (Textsorte je Beitrag + Formbefund, nur Buchtyp `journalismus`): Tabelle `.struktur-table` (`sortableTable`) mit Textsorten-Combobox je Zeile, Urteil-Badges `.struktur-urteil--traegt/--lueckenhaft/--verfehlt` (Tag-Variante der Status-Achse ok/warn/err), und der Befund-Block `.struktur-detail` UNTER der Tabelle (linker Rand in `var(--card-accent)`) mit `.struktur-regel--erfuellt/--teilweise/--fehlt/--nicht_anwendbar` als farbige Randmarke je Formregel. |
| [analysis/wortschatz.css](public/css/analysis/wortschatz.css) | Wortschatz-Analyse (quantitative Stilistik pro Buch): Kennzahlen-Grid **wiederverwendet** `.overview-grid`/`.overview-tile` + Hero-/Substat-Atome aus `book-overview/` (siehe „Book-Overview-Tiles") — eigen sind nur `.wortschatz-kpi-note` (was die Zahl bedeutet), `.wortschatz-kpi-peer` (Vergleich gegen die übrigen Bücher, trägt `var(--card-accent)`), `.wortschatz-kpi-warn` (Kennzahl **nicht** belastbar: Text kürzer als das MATTR-Fenster bzw. unter der MTLD-/Heaps-Mindestlänge), die Ranglisten-Tabelle `.wortschatz-table` (`sortableTable`, `.wortschatz-num` tabular-nums, `.wortschatz-term`/`-phrase`) und die Keyness-Bänder `.wortschatz-keyness--high/--mid/--neg`. |

### admin/
| File | Inhalt |
|------|--------|
| [admin/admin-home.css](public/css/admin/admin-home.css) | Admin-Übersicht. |
| [admin/admin-backup.css](public/css/admin/admin-backup.css) | Admin-Backup: Meta-Kennzahlen, Download-Sektion, Restore-Danger-Zone. |
| [admin/admin-settings.css](public/css/admin/admin-settings.css) | Admin-Settings-Form. |
| [admin/admin-usage.css](public/css/admin/admin-usage.css) | Admin-Usage-Dashboard. |
| [admin/admin-users.css](public/css/admin/admin-users.css) | Admin-Users-Tabelle. |
| [admin/logs.css](public/css/admin/logs.css) | Admin-Logs: Filter-Toolbar, Log-Liste, Stack-Trace-Toggle. |
| [admin/parse-fails.css](public/css/admin/parse-fails.css) | Admin-KI-Parse-Fehler: Dump-Liste mit aufklappbarem Rohtext. |
| [admin/js-errors.css](public/css/admin/js-errors.css) | Admin-Client-JS-Fehler (`.card--admin-js-errors`): gemeldete Browser-Fehler mit aufklappbarem Detail (Stack, Quelle, User-Agent), Mobile via Container-Query. |

### book/
| File | Inhalt |
|------|--------|
| [book/book-create-modal.css](public/css/book/book-create-modal.css) | Buch-Anlage-Modal. |
| [book/book-settings.css](public/css/book/book-settings.css) | Bucheinstellungen-Karte (`.card--book-settings`): Job-Stats-Tabellen, Sharing-Liste (`.book-share-*`), Sync-Status-Panel (`.sync-status-*`, `--hubspot`), Publikation (Bildvorschau, `.pub-repeater`, `.pub-matter-*`), Kontext-/Stilprofil-/Preset-Zeilen, Merge-Gattungen, Reihe (`.series-*`). Ganze Datei in `@layer components`. |
| [book/expose.css](public/css/book/expose.css) | Exposé-Reiter der Buch-Einstellungen: Eckdaten als Definitionsliste `.expose-facts` (live aus Formular/Publikation), Figuren-/Gliederungsliste `.expose-list` (Verweis + Text), Laufhistorie `.expose-history`, Hinweise `.expose-warnings`. |
| [book/finetune-export.css](public/css/book/finetune-export.css) | Fine-Tuning-Export-Karte: nummerierte Liste der häufigsten Antworten `.finetune-top-answers` (Ziffern in der Box, Zählbadge als eigene Spalte `.finetune-top-answer`, umbrechender Text hängt am Text ein). |
| [book/header-actions.css](public/css/book/header-actions.css) | `.header-actions`-Cluster, Update-All-Panel. |
| [book/header-sprint.css](public/css/book/header-sprint.css) | Schreibsprint im App-Kopf (`.header-sprint-*`): Stoppuhr-Knopf mit laufender Uhr, Popover mit Einrichtung (Zeit-/Zeichenziel), laufendem Sprint (Uhr, Fortschrittsbalken) und Bilanz. Slot `.header-sprint-slot` ist `display: contents`. |
| [book/submissions.css](public/css/book/submissions.css) | Einreichungen-Karte (`.card--submissions`): Empfänger-Stapel in der Tabelle, Nachfass-Markierung `.submissions-cell--due`, Unterlagen-Chips und Datumsfelder im Formular. Rahmen, Tabelle, Plaketten aus den geteilten Bausteinen. |
| [book/submissions-cover-letter.css](public/css/book/submissions-cover-letter.css) | Anschreiben-Dialog der Einreichungen-Karte (`.cover-letter-dialog`, Hülle aus `dialog-shell.css`): Textfeld `.cover-letter-text`, Fuss-Knöpfe mit Icon. Fortschritt, Fehler aus den geteilten Bausteinen. |
| [book/submissions-history.css](public/css/book/submissions-history.css) | Verlaufs-Dialog der Einreichungen-Karte (`.submissions-history-dialog`, Hülle aus `dialog-shell.css`): Liste der Schritte `.submissions-history-list`. Formularzeilen aus dem Karten-Vokabular. |
| [book/druckreife.css](public/css/book/druckreife.css) | Druckreife-Karte (`.card--druckreife`): Kennzahl-Kanten blockierend/Hinweis, Punktezeilen mit Fundstellen-Sprung, Abstand des Streifens `.druckreife-strip` in den Export-Karten. Kacheln, Plaketten, Streifen, Leerzustand aus den geteilten Bausteinen. |
| [book/buchorganizer.css](public/css/book/buchorganizer.css) | Buch-Organisations-Karte. |
| [book/sync-dialogs.css](public/css/book/sync-dialogs.css) | Rumpf-Inhalte der Blog-Sync-Dialoge (Push-Vorschau, Konflikt-Diff, Beitragsbild-Auswahl); Hülle aus `dialog-shell.css`. |
| [book/titelwerkstatt.css](public/css/book/titelwerkstatt.css) | Titel-Werkstatt (Dachzeile/Titel/Lead/Teaser als Metadata des Beitrags, publizistische Buchtypen): Übersichtszeile `.tw-row` als Grid-Button in einer `colspan`-Zelle (Sortierung über `sortableTable` bleibt, der Detail-Block bekommt die volle Breite), Feld-Block `.tw-field` mit Zeichenzähler, Kanal-Lineal `.tw-ruler-track` + `.tw-channel--fits/--over` (Print/Web/Suche/Social) und Varianten-Liste `.tw-variant` mit Herkunfts-Marke `--user`/`--ki`. Akzent via `var(--card-accent)` (`.card--titelwerkstatt`). |
| [book/plot/board.css](public/css/book/plot/board.css) | Plot-Werkstatt (Beat-Board / Kanban): Board-Layout, Spalten, Beat-Karten, Beat-Edit, Add-Beat/Akt, Vollbild + Mobile. |
| [book/plot/widgets.css](public/css/book/plot/widgets.css) | Plot-Werkstatt-Widgets: KI-Brainstorm, Klappkasten `.plot-fold`, Status-Verteilungsbalken, Akt-Farbpalette, Beat-Intensität. Ergänzt plot/board.css. |
| [book/plot/swimlane.css](public/css/book/plot/swimlane.css) | Plot-Werkstatt: Swimlane-Grid (Akte × Stränge) + Strang-Leiste. Ergänzt plot/board.css + plot/widgets.css. |
| [book/plot/chat.css](public/css/book/plot/chat.css) | Plot-Werkstatt: Plot-Chat als eigene Karte neben der Plot-Karte — breite Leistenstufe (`--aside-w-wide` am `.plot-split`; Spalten-Layout: `.main-aside-split`, Hülle: `.card--chat`; Vollbild ohne Sticky-Versatz) plus Innenteile `.plot-chat*`; die Vorschlagskarten kommen aus components/chat-vorschlag.css. Ergänzt plot/board.css. |
| [book/plot/relations.css](public/css/book/plot/relations.css) | Plot-Werkstatt: Beat-zu-Beat-Beziehungen (Kausalität + Setup/Payoff) — read-only Badges auf der Beat-Karte + Beziehungs-Editor (Typ-/Ziel-Combobox + Chips). Ergänzt plot/board.css. |
| [book/plot/links.css](public/css/book/plot/links.css) | Plot-Werkstatt: Reiter «Verknüpfungen» — Beats als schmale Karten im Raster Akte × Stränge, Beziehungen als SVG-Pfeile (`.plot-link--<typ>`: Farbe = Familie, Strichart = Typ; `--warn` = zu prüfen), Griff zum Ziehen, Legende. |
| [book/plot/tools.css](public/css/book/plot/tools.css) | Plot-Werkstatt: Board-Werkzeuge — Beat verschieben ohne Drag (Akt/Strang-Combobox + oben/unten im Beat-Edit), Dichte „nur Titel“ (`.plot--compact`), einklappbare Akte (`.plot-column--collapsed` / `.plot-swim-*--collapsed`). Lädt nach relations.css. |
| [book/plot/zeit.css](public/css/book/plot/zeit.css) | Plot-Werkstatt: erzählte Zeit am Beat — Befund-Plakette der Zeit-Messung `.plot-beat-timecheck--{kritisch,mittel,niedrig}` (Variante von `.plot-beat-anchor`), gestrichelter Zeit-Tag für unverstandene Angaben (`.tag--zeit-unklar`), „verstanden als“-Hinweis und Zeitvorschlag im Beat-Edit Alters-Chip `.tag--alter`, (`.plot-zeit-hint`, `.plot-zeit-vorschlag`, Herleitung `.plot-zeit-vorschlag-beleg`), Durchsicht der Zeitvorschläge (`.plot-zeit-review*`). Lädt nach tools.css. |
| [book/plot/checks.css](public/css/book/plot/checks.css) | Plot-Werkstatt, Reiter «Prüfen»: eine Bauform für alle Prüfungen — Kopf `.plot-check-head` (Name, Stand `.plot-check-status`, Startknopf), `.plot-check-body`, `.plot-check-section`, Zeile `.plot-check-row`; dazu die Inhalte der Zeilen (`.plot-konflikt-*`, `.plot-abgleich-*`, `.plot-strang-*`). Kasten ist `.plot-fold` (widgets.css). Lädt nach zeit.css. |
| [book/motiv.css](public/css/book/motiv.css) | Motiv-Werkstatt (Themen & Motive als Konstellation): Anlege-/Layer-Leiste, Zwei-Spalten-Layout (Graph + Seitenpanel), Motiv-Editor, Fundstellen-Liste, Beziehungs-Editor (Soll-Verknüpfungen als `entity-ref`). Akzent via `var(--card-accent)` (`.card--motiv`). Layer-Toggle-Buttons (`.motiv-layer-btn`) sind feature-skopiert. |
| [book/motiv/outline.css](public/css/book/motiv/outline.css) | Motiv-Werkstatt, Ergänzung zu `motiv.css`: Baum Thema → Motiv im Seitenpanel (`.motiv-tree*`, Drag-Griffe, Mini-Verlauf `.motiv-spark`), Gliederungs-Ansicht (`.motiv-outline-table`, Themen-Kopfzeilen, aufklappbare Detailzeile) und der geteilte Detail-Editor (Reiter-Panels, Trigger-Chips, nach Kapitel gruppierte Fundstellen, Beziehungstyp-Knopf). |
| [book/export.css](public/css/book/export.css) | Buch-Export (Standard-Format-Tiles + .swbook-Migration). |
| [book/export-shared.css](public/css/book/export-shared.css) | Geteilte Grammatik der drei Export-Karten (PDF/Word/EPUB): Scope-Picker, einzeilige Profil-Leiste + Anlege-Zeile, Tabs/Tab-Panels, Chips, Progress, Mobile. |
| [book/pdf-export.css](public/css/book/pdf-export.css) | PDF-Export-Spezifika (Inputs, Num-Grids, Schrift-Akkordeon, Farbpicker, Cover-Vorschau). Aufbau aus export-shared.css. |
| [book/docx-export.css](public/css/book/docx-export.css) | Word-Export-Spezifika (schmales Zahlenfeld). Aufbau aus export-shared.css. |

### book-overview/ (dichtes Tile-Grid)
[coverage.css](public/css/book-overview/coverage.css), [domain.css](public/css/book-overview/domain.css), [kapitel.css](public/css/book-overview/kapitel.css), [presence.css](public/css/book-overview/presence.css), [recent-actions.css](public/css/book-overview/recent-actions.css), [stats.css](public/css/book-overview/stats.css), [base.css](public/css/book-overview/base.css), [review.css](public/css/book-overview/review.css), [diary.css](public/css/book-overview/diary.css) (Tagebuch-Tiles: Lücken/Konsistenz-Kennzahlen + Wochentag-Rhythmus-Balken) — pro Tile-Familie ein File. Die Rückblick-Abdeckungs-Heatmap im Overview-Tile nutzt das geteilte `.ymheat-*`-Pattern ([components/year-month-heatmap.css](public/css/components/year-month-heatmap.css)), kein eigenes Tile-File mehr.

---

## Naming-Konventionen

Project mixt zwei Schemata. Beide sind erlaubt, aber pro Komponente konsistent.

**BEM-light** für Komponenten mit Modifiern: `.block`, `.block-element`, `.block--modifier`. Beispiele: `.card`, `.card-header`, `.card-form-row--top`, `.tabs-btn--active`.

**Flat** für kleine Utility-Klassen ohne Modifier-Bedarf: `.row`, `.muted-msg`, `.spinner`. Beispiele: `.list-header`, `.form-stack`.

**Anti-Patterns:**
- `.tabs-btn-count-active` ❌ — Modifier per `--active`-Suffix nicht durch Konkatenation. Richtig: `.tabs-btn--active .tabs-btn-count`.
- Camel-Case-Klassen (`.cardForm`) ❌ — kebab-case Pflicht.
- Doppel-Element (`.card-header-title-text`) ❌ — bei mehr als zwei Element-Stufen Refactor zu Sub-Komponente erwägen.

**Präfix-Konventionen pro Domain:**
- `card-`, `card-form-` — Karten-Form-Geometrie (geteilt)
- `tabs-`, `entity-`, `palette-`, `tree-`, `history-`, `heatmap-`, `finding-` — geteilte Komponenten
- `editor-`, `edit-`, `lektorat-`, `figur-`, `chat-` — Editor-Slices
- `overview-` — Book-Overview-Tiles
- `pdfx-` — PDF-Export-spezifisch (kurz, weil viele Sub-Klassen)
- `book-settings-` — Buch-Einstellungs-spezifische Klassen (Danger-Zone, Locale, Options) — generische Form-Klassen heissen `card-form-*`.

---

## Loading-Overlay

**Status:** Kein generisches Pattern. Loading-Indikatoren existieren als:
- Inline-`.spinner` neben Button-Label (Standard für Buttons während async-Action)
- `.card-status` mit Text + `.progress-bar-wrap`
- Skeleton-Loader (`.entity-skeleton*` / `.chat-skeleton-*`)

**Wann anlegen:** Sobald jemand „kompletter Kartenüberlay während Refresh" braucht (aktuell behandelt jede Karte das via `x-show`-Toggling auf Inhalt + `.card-status` daneben).

**Soll-Pattern (wenn nötig):**
```html
<div class="card-loading-overlay" x-show="loading" aria-busy="true">
  <span class="spinner" aria-hidden="true"></span>
</div>
```
Position: absolute innerhalb `.card`, `background: var(--color-surface) / 0.7` mit Backdrop-Blur. `aria-busy="true"` auf Karte oder Overlay.

---

## Feature-Tipp

**Use:** einmaliger, wegklickbarer Hinweis auf eine Funktion, die zur gerade sichtbaren Arbeit passt und sonst unentdeckt bliebe: Ideen-Board → Erledigt-Check des Ideen-Chats, Buchorganizer → Bedienung und Reihenfolge im Buch-Chat, Übersicht → «Nächste Schritte», Leseansicht → erstes Lektorat (`.page-aha`). **Nicht** für Status, Fehler oder Leerzustand ([Leerzustand](#leerzustand), [Card-Status](#card-status--loading--empty--error)).

```html
<template x-if="$store.hints.isOpen('ideenBoard.erledigtCheck') && ideenCheckTipDue()">
  <div class="feature-tip ideen-board-tip" role="note">
    <span class="feature-tip__text" x-text="$app.t('hint.ideenErledigt.text')"></span>
    <button type="button" class="feature-tip__action" @click="$store.hints.dismiss('ideenBoard.erledigtCheck'); startIdeenErledigtCheck()" x-text="$app.t('hint.ideenErledigt.action')"></button>
    <button type="button" class="icon-btn icon-btn--ghost feature-tip__close" @click="$store.hints.dismiss('ideenBoard.erledigtCheck')" :data-tip="$app.t('hint.dismiss')" :aria-label="$app.t('hint.dismiss')"><svg class="icon" aria-hidden="true"><use href="/icons.svg#x"/></svg></button>
  </div>
</template>
```
- Optik ausschliesslich aus [components/feature-tip.css](public/css/components/feature-tip.css): Akzent-Tönung, linke Kante, Text + **eine** Aktion + Schliessen. Die Feature-Klasse daneben trägt nur den Abstand im Fluss (`.ideen-board-tip`, `.organizer-tip`).
- **Wegklicken serverseitig:** `Alpine.store('hints')` ([hints-store.js](public/js/cards/hints-store.js)) hält die weggeklickten Keys aus `app_users.onboarding_state.hints` (`PATCH /me/onboarding { dismissHint }`), damit ein Tipp auf jedem Gerät weg bleibt. Bis die Liste geladen ist, ist kein Tipp offen. Die Aktion klickt den Tipp mit weg — er hat seinen Zweck erfüllt.
- **Key:** `<karte>.<thema>` (`ideenBoard.erledigtCheck`), buchbezogene Tipps mit Buch-ID (`overview.<kind>.<bookId>`). Format und Deckel prüft der Server.
- **Bedingung im Ausdruck**, nicht nur der Key: ein Tipp erscheint erst, wenn er passt (genug offene Ideen, genug Abschnitte) — sonst lernt der User, ihn ungelesen wegzuklicken.
- **Nie für schon Genutztes:** `$store.hints.cardUsed(featureKey)` (Karte je geöffnet) bzw. `chatUsed(kind, bookId?)` (eigenes Gespräch) in die Bedingung nehmen; Quelle ist `used` aus `GET /me/onboarding`, in der Sitzung nachgeführt.
- Ausnahme `.page-aha`: merkt sich das Wegklicken in `localStorage['sw:ahaLektorat']` (älter als der Store).
- Ausnahme Willkommens-Tipp (`.overview-welcome-tip` in [bookoverview.html](public/partials/bookoverview.html)): beim ersten Login über der Übersicht, Zustand aus `$app.onboardingWelcome` (Onboarding-State, nicht der Hints-Store); Aktion öffnet «Erste Schritte».

## Leerzustand

**Use:** überall, wo an Stelle von Inhalt „hier ist (noch) nichts" steht. Zwei Bausteine, sonst keiner — die Wahl hängt daran, ob der Leerzustand einen Einstieg anbietet:

| Fall | Baustein | Beispiel |
|---|---|---|
| Karte/Panel/Abschnitt ist leer **und** bietet einen Knopf oder erklärt, wie Inhalt entsteht | `.card-empty` | Katalogkarte vor der ersten Analyse, leerer Abschnitt in der Leseansicht, leeres Buch im Seitenbaum, Ideen-Chat mit Schnellstart |
| reiner Text an der Stelle einer leeren Liste, Spalte, Tabelle, eines leeren Popovers oder Chat-Verlaufs | `.muted-msg` + `--sm` (+ `--block` für zentriert mit Luft) | leeres Kapitel im Buchorganizer, leere Status-Spalte, leerer Referenz-Reiter, Chat ohne Nachrichten |

**`.card-empty`** ([card-form/form-elements.css](public/css/components/card-form/form-elements.css)):
```html
<div x-show="…leer & nicht-loading…" class="card-empty">
  <p class="card-empty-text" x-text="$app.t('common.noAnalysisYet')"></p>
  <p class="card-empty-hint" x-text="$app.t('…')"></p>            <!-- optional -->
  <button type="button" class="primary card-empty-cta" @click="…" :disabled="…">
    <svg class="icon" aria-hidden="true"><use href="/icons.svg#rotate-cw"/></svg>
    <span x-text="$app.t('header.updateAll')"></span>
  </button>
</div>
```
- `.card-empty` — flex-column, zentriert, Padding `--space-2xl --space-lg` (Mobile: `--space-xl --space-md`).
- `.card-empty--compact` — schmale Flächen (Seitenbaum, Seitenpanel, Chat): weniger Luft.
- `.card-empty-text` — Hauptsatz, `--font-size-md`, `--fw-medium`. Entfällt nur, wenn der Leerzustand bloss erklärt (dann allein `-hint`, z. B. Ideen-Chat).
- `.card-empty-hint` — Erklärung, Erscheinung aus der `.card-hint`-Gruppe, `max-width: 32em`.
- `.card-empty-cta` — ein Knopf (`.primary`-Basis), Icon + Label bündig. Mehrere Knöpfe → `.card-empty-actions` (Zeile, umbrechend).
- CTA muss zur **tatsächlichen** Datenquelle der Karte passen: Komplettanalyse-Outputs → `<!-- @include update-all-cta -->` ([update-all-cta.html](public/partials/update-all-cta.html), ruft `$app.alleAktualisieren()`, `:disabled`, solange die Analyse läuft oder kein Buch gewählt ist); Lektorat-getriebene Karten (Fehler-/Stil-Heatmap) bekommen diesen CTA nicht. Ein eigener CTA ist ebenso `:disabled`, solange sein Vorgang läuft.
- Braucht der Einstieg ein Eingabefeld (Figuren-Werkstatt: „Neue Figur — Name eingeben"), Input + Knopfzeile mit `.row` im `.card-empty`.

**`.muted-msg`** ([card-form/card-blocks.css](public/css/components/card-form/card-blocks.css)): `<p class="muted-msg muted-msg--sm" x-show="!items.length" x-text="$app.t('….empty')"></p>`. `--block` zentriert mit Polster für eine ganze leere Fläche (Chat-Verlauf, Referenz-Reiter, Palette).

**Regeln:**
- **Keine Leer-Optik in Feature-CSS.** Eine Feature-Klasse daneben (`organizer-empty`, `page-empty-state`, `sidebar-empty-book`) trägt nur die Abweichung — Abstand, Ausrichtung, Rahmen, Position —, nie `color`/`font-size`/`font-style`/`font-weight`. Ohne Abweichung keine Feature-Klasse.
- **Nach einem Ladefehler nie «noch nichts da».** Der Leerzustand trägt `&& !cardLoadFailed`, und neben ihm steht `<!-- @include card-load-failed -->` ([card-load-failed.html](public/partials/card-load-failed.html), Meldung + «Erneut versuchen»). Der Lader liefert bei Fehlschlag `false`, das Flag setzt `setupCardLifecycle`. Gegated: [card-load-failed-single-place.test.mjs](tests/unit/card-load-failed-single-place.test.mjs).
- **Kein `.card-status` für leere Listen** — `.card-status` meldet einen Vorgang (siehe [Card-Status](#card-status--loading--empty--error)).
- Ausnahmen, die ihre Leerzeile selbst stylen: das Innenleben der `combobox`, das Spellcheck-Popover (OTA-Editor-Bundle ohne `card-blocks.css`) und der Share-Reader (eigenes Theme).

Gegated: [tests/unit/empty-state-single-place.test.mjs](tests/unit/empty-state-single-place.test.mjs) — jede `…-empty`-Klasse im Markup steht neben `card-empty` oder `muted-msg`, Feature-CSS darauf trägt keine Schrift-/Farb-Optik, `card-empty-*`-Teile nur mit Container.

---

## Lange Listen (schrittweise rendern)

Eine Karten-Liste, die bei grossen Büchern ~1000 Zeilen erreicht (Figuren, Szenen, Schauplätze, Ereignisse, Weltfakten je Kategorie), rendert ein Fenster vom Anfang her und wächst beim Scrollen nach: [list-window.js](public/js/list-window.js) (`listWindowState`/`listWindowMethods`, Direktive `x-list-more`). Am Listenende steht ein `.btn-compact.list-window-more` «Weitere N anzeigen» (`common.showMore`), den die Direktive auslöst, sobald er in die Nähe des Sichtfelds kommt — er bleibt als Tastatur-Weg und Rückfall sichtbar. Gruppierte Listen bekommen ein Fenster je Gruppe (Schlüssel als zweites Argument). Jeder Sprung in eine Zeile (Deep-Link, Auswahl, Band-Klick) ruft vorher `listWindowReveal(index)`, sonst steht die Zeile nicht im DOM. **Why:** tausend Zeilen mit Referenzen und Badges blockierten beim Öffnen der Karte mehrere Sekunden den Main-Thread. **Nicht** für sortierbare Tabellen (`sortableTable` sortiert über alle Zeilen) und nicht für Reiter/Ansichten, die nur ausgeblendet sind — die hängen per `x-if` statt `x-show`, damit Unsichtbares gar nicht erst rendert.

---

## Inline-Action-Group

**Status:** Kein Standard. Patterns wie „Mehr anzeigen / Alle ausklappen / Filter zurücksetzen" als Link-Reihe nach Listen werden ad-hoc gebaut.

**Soll-Pattern (wenn jemand Bedarf hat):**
```html
<div class="inline-actions">
  <button type="button" class="link-btn" @click="…">Alle ausklappen</button>
  <span class="inline-actions-sep">·</span>
  <button type="button" class="link-btn" @click="…">Filter zurücksetzen</button>
</div>
```
- `.inline-actions` — flex row, `gap: var(--space-sm)`, `font-size: var(--font-size-sm)`
- `.link-btn` — Button-Reset auf Text-Link (color: var(--color-primary), Hover: underline)
- `.inline-actions-sep` — `·` als Separator (entspricht Mikro-Typografie-Regel: gleichwertige Items mit `·`, nicht `:`)

---

## Bild-Upload mit Vorschau + Entfernen

**Status:** Etabliert. Zwei Konsumenten: PDF-Export-Karte (Cover/Autorfoto/Rückseite) und BookSettings-Publikation-Tab (Cover/Autorfoto). Der Upload-Knopf ist geteilt (`.file-btn`, [components/file-btn.css](public/css/components/file-btn.css)); die Vorschau-Box bleibt je Konsument eigen, weil Grösse und Abstand zum Layout-Slot gehören (PDF 200×280 mit Aussenabstand, Publikation 150×200 mit Innenpolster).

**Pattern:** Vorschau-Box (zeigt Bild oder Leer-Hinweis) + Aktionsreihe mit `fileDrop`-Button (Klick-Modus, im Button-Look) + `<button>` „Entfernen" (nur bei vorhandenem Bild). Der File-Picker läuft über das `fileDrop`-Primitive (siehe „Datei-Auswahl (`fileDrop`)") — kein eigenes `<input type="file">` + `@change`.
```html
<div class="pub-image-block">
  <div class="pub-image-preview">
    <template x-if="bookPublication.has_cover"><img :src="publicationCoverUrl()" alt=""></template>
    <template x-if="!bookPublication.has_cover"><span x-text="$app.t('publication.noImage')"></span></template>
  </div>
  <div class="pub-image-actions">
    <div class="file-btn"
         x-data="fileDrop({ accept: 'image/jpeg,image/png,image/webp', drag: false })"
         @file-drop="uploadPublicationCover($event.detail.file)">
      <span x-text="…uploading ? t('uploading') : (has_cover ? t('replace') : t('upload'))"></span>
    </div>
    <button type="button" x-show="bookPublication.has_cover" @click="removePublicationCover()" x-text="t('remove')"></button>
  </div>
</div>
```
- Upload-Handler nimmt die Datei direkt entgegen (`uploadPublicationCover(file)`), nicht das DOM-Event — `fileDrop` resettet sein Input selbst.
- Vorschau-URL trägt `?v=${previewVersion}`-Counter → Cache-Bust nach Upload/Remove (kein veraltetes Bild).
- Upload via `fetch(POST, body: file)` mit `Content-Type: file.type`; Server härtet durch `prepareCover` (sharp, Magic-Bytes, sRGB-JPEG).
- CSS: Knopf `.file-btn` ([components/file-btn.css](public/css/components/file-btn.css)); Vorschau PDF-Export `.pdfx-cover-preview` ([public/css/book/pdf-export.css](public/css/book/pdf-export.css)), BookSettings `.pub-image-preview` ([public/css/book/book-settings.css](public/css/book/book-settings.css)).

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

- **CSS:** [public/css/book/plot/board.css](public/css/book/plot/board.css) (Kern-Board) + [plot/widgets.css](public/css/book/plot/widgets.css) (Brainstorm/Klappkasten/Verteilungsbalken/Farbpalette/Intensität) + [plot/swimlane.css](public/css/book/plot/swimlane.css) (Grid) + [plot/relations.css](public/css/book/plot/relations.css) (Beat-zu-Beat-Beziehungen) + [plot/tools.css](public/css/book/plot/tools.css) (Verschieben ohne Drag, Dichte, Akt-Einklappen) + [plot/zeit.css](public/css/book/plot/zeit.css) (erzählte Zeit am Beat: Befund-Plakette, verstanden als, Zeitvorschläge) + [plot/checks.css](public/css/book/plot/checks.css) (Reiter «Prüfen»); Lade-/Cascade-Order board → widgets → swimlane → relations → tools → zeit → checks. Konflikt-Schwere über `befundSeverityClass`/`befundSeverityTone` ([utils/befund-severity.js](public/js/utils/befund-severity.js)) — Befund-Skala, **nicht** roh `severity-tag--<schwere>` (dort ist `stark` grün = Szenen-Stärke). Akzent via `var(--card-accent)` (Mapping `.card--plot` in [card-accents.css](public/css/card-accents.css) → `--card-accent-plot`).
- **DnD:** SortableJS (geteilt mit dem Buchorganizer, lazy via `loadSortable()`). Pro Beat-Zelle (Akt × Strang) ein Container `.plot-beats[data-plot-cell]` mit nur dem x-for-Anker + den Beat-Karten (Add-/Toggle-/Brainstorm-Elemente liegen ausserhalb, damit Drop-Index + Revert sauber rechnen); alle Container teilen die `plot-beats`-Gruppe → Beats wandern per Drag zwischen Zellen. Optionen, Drag-Zustand und Optik sind die der Karten-Boards ([Board-Drag](#board-drag-karten-zwischen-zellen-ziehen)): ein **Platzhalter** (`.board-dnd-ghost`, gestrichelter Akzentrahmen) zeigt vor dem Loslassen die Landeposition. `onEnd` nimmt SortableJS' physischen DOM-Move zurück (`_revertSortable`, gegen Alpine-x-for-Doppelbesitz) und mutiert dann das Modell über die geprüfte `_dropBeat`-Mechanik → `PUT /plot/beats/order`. Drag startet **ausschliesslich am Griff** (`handle: '.plot-beat-grip'`, das `grip-vertical`-Icon oben links, nur im Ansichtsmodus gerendert) — so bleibt die restliche Karte voll klickbar (Titel→Edit, Tags→Figur springen) ohne Drag/Klick-Konflikt; eine Karte im Edit-Modus hat keinen Griff und ist nie ziehbar (ein `filter` erübrigt sich). Akte werden per Pfeil-Buttons verschoben (a11y), nicht per Drag. Code: [public/js/book/plot/dnd.js](public/js/book/plot/dnd.js).
- **Status:** binäre Realisierungsachse `geplant` (neutral) · `im_buch` (ok, gedämpft via `opacity`) als **linke Border-Farbe** auf `.plot-beat` — **kein** Status-Badge in der Ansicht; gesetzt über den Status-Umschalter (`segToggle`, `.plot-status-seg`) im Edit-Modus, gefiltert über die Status-Combobox der Filter-Leiste. `verworfen` ist eine **orthogonale Flag-Achse** (kein Status-Wert): durchgestrichen + gedimmt, pro Spalte einklappbar (`.plot-verworfen-toggle`). Eigene Klassen, NICHT `severity-tag--*`. Konflikt-Severity im Consistency-Panel nutzt dagegen die bestehenden `severity-tag--*`.
- **Icon-Buttons:** generische [`.icon-btn icon-btn--ghost`](#icon-button-icon-btn)-Basis; `.plot-icon-btn` (+ `--danger`) ist nur der board-lokale Scoping-Marker für die Deltas (24px, randlos, Hover-Tint, 15px-Icon). Kein eigener Icon-Button-Stil.
- **Akt-Farbe (`--col-accent`):** jede Spalte trägt eine optionale Farb-Identität (`plot_acts.farbe` = Palette-Key). Frontend bindet sie als Custom-Prop am Spalten-Div: `:style="{ '--col-accent': actAccent(act) }"`; `actAccent` liefert `var(--palette-<key>)` (theme-aware, geteilt mit der Figuren-Palette) oder fällt auf den Karten-Akzent zurück (Whitelist `ACT_PALETTE` gegen CSS-Injection). Spalten-Header-Border, Drag-Platzhalter und Drop-Zone (über `--board-dnd-accent` an `.plot-beats`), Titel-Input, Beat-Intensität und Intensitäts-Editor lesen `var(--col-accent)`; `.plot-column` setzt den Default (`var(--card-accent)`), damit die „Neuer Akt"-Spalte ohne Binding funktioniert. Swatch + Palette-Popover: `.plot-color-swatch` → `.plot-color-popover` (`.plot-color-opt` je Hue, `--none` für Zurücksetzen). **Re-assert-Pflicht:** das globale `button:hover { background }` (gleiche `@layer`) muss bei farbtragenden Buttons (`.plot-color-opt`, `.plot-intensity-step--on`) im `:hover` explizit re-asserted werden.
- **Status-Verteilungsbalken (`.plot-dist-bar`):** segmentierter Stacked-Bar über drei Segmente (`DIST_SEGMENTS = geplant · im_buch · verworfen`), je Segment ein `.plot-dist-seg.plot-dist-seg--<seg>` (Farben = `--color-muted` / `--color-ok-border` / Schraffur aus `--color-border` für `verworfen`). Breite über `flex-grow: var(--seg-grow)` (Count, **kein** Width-String), `flex-basis:0`, `min-width:3px`. Board-weit (`.plot-progress` + Legende) und als `--mini`-Variante (4px) im Spaltenkopf. Counts kommen aus `boardStats().by[s]` / `actStats(actId).by[s]`.
- **Klappbereiche (`.plot-fold`):** «Zeit», Figuren-Abdeckung und «Plan gegen Text» (Reiter Prüfen) sowie «Zu prüfen» (Reiter Verknüpfungen) teilen einen Kasten (Rahmen, Fläche, Abstand, Toggle über die volle Breite, Anzahl als `.count-badge` im Kopf) in [plot/widgets.css](public/css/book/plot/widgets.css); die Bereichs-Klasse daneben trägt nur den Inhalt.
- **Beat-Intensität:** Anzeige als 5-stufiges Signal-Meter (`.plot-beat-intensity-pip`, aufsteigende Höhe) in der Kopfzeile; Editor als 1–5-Stufenwahl (`.plot-intensity-step`, erneuter Klick auf aktiven Wert = zurücksetzen).
- **Verworfen-Collapse:** verworfene Beats werden pro Spalte über `.plot-verworfen-toggle` (`.collapsible-toggle`) ein-/ausgeblendet (`visibleBeatsForAct` vs. `filteredBeatsForAct`); Drag/Reorder bleiben auf der vollen Liste.
- **Scroll/Sticky:** Board `scroll-snap-type: x proximity` + Spalten `scroll-snap-align: start`; Spaltenköpfe `position: sticky; top: 0` (Desktop) für Trello-artiges Mitlaufen beim Seiten-Scroll (Mobile: `static`).
- **Swimlane-Grid (Akte × Stränge), [book/plot/swimlane.css](public/css/book/plot/swimlane.css):** optionale zweite Ordnungsachse (Handlungsstränge / POV). **Render-Weiche:** ohne Strang das flache Board (`.plot-board`, unverändert), ab ≥1 Strang das Grid (`.plot-swimlane`). Beide Boards liegen als Geschwister im Card-Root (je `x-show`), `plot.html` ist nur der Rahmen + verschachtelte Partials (`plot-board-flat`, `plot-board-grid`, `plot-thread-bar` via `_loadPartials`-Cascade). Layout: Flex-Zeilen (`.plot-swim-row`), erste Spalte (`.plot-swim-lane` / `.plot-swim-corner`) `position: sticky; left: 0` → Strang-Label bleibt beim horizontalen Akt-Scroll stehen; Zellen (`.plot-swim-cell`) `flex: 0 0 var(--cell-w)`. Zeilenbreite via `min-width: max-content` erzwingt H-Scroll. Letzte Zeile ist die „ohne Strang"-Lane (`thread_id` NULL, `.plot-swim-row--default`). Beat-Karte + Add-/Farb-/Brainstorm-/Intensitäts-Styles werden 1:1 aus `plot/board.css` + `plot/widgets.css` wiederverwendet (Markup in beiden Boards synchron halten). **Bahn-Kopf wie im Ideen-Board:** erste Zeile Klapp-Griff ganz links (`.board-lane-fold`, nackter `.history-chevron`, [components/board-column.css](public/css/components/board-column.css)) · Farbe · Name · ⋯ ganz rechts, alle auf der Mitte der ersten Titelzeile; Referenzen darunter ab der linken Kante. Der Akt-Kopf beider Boards ist gleich gebaut ([plot-act-head.html](public/partials/plot-act-head.html)); alle Akt-Aktionen stehen im ⋯-Menü. Strang-Akzent `--col-accent` via `threadAccent()` (gleiche Palette-Whitelist wie `actAccent`). DnD: pro Zelle ein `.plot-beats[data-plot-cell]`-SortableJS-Container (`data-act-id` + `data-thread-id`), Drop setzt `act_id` **+** `thread_id` → `PUT /plot/beats/order` mit `{actId, threadId, beatIds}`-Gruppen. **Opt-in-Einstieg:** `.plot-thread-bar` (sichtbar sobald Akte existieren) mit „+ Strang". Strang-Brainstorm zell-granular (nur echte Stränge, `#zap`-Icon).

---

## Keyboard-Shortcut-Anzeige (`<kbd>`)

**Use:** Tasten anzeigen (Hotkeys, Help-Overlay, Palette-Hero).

**Markup:** Native `<kbd>` mit globalem Reset in [base.css](public/css/layout/base.css):
```html
Shortcut: <kbd>⌘</kbd>+<kbd>K</kbd>
```

**Klasse-Stil** existiert pro Konsument: `.palette-hero-kbd`, `.palette-mode-pill kbd`. Globaler Reset ist gesetzt — neue Konsumenten erben automatisch und überschreiben nur, wenn nötig.

**Im Tooltip eines Action-Icons** gibt es kein `<kbd>` (der Tooltip-Layer rendert `textContent`) — dort läuft die Anzeige über `withHotkey()`, siehe [Tastenkürzel im Tooltip](#tastenkürzel-im-tooltip).

---

## Pattern-Matrix (Karte → Pattern)

Welche Karte verwendet welche Patterns. Drift-Erkennung: wer auf der gleichen Zeile fehlt obwohl er sollte, verwendet wahrscheinlich Reinvention.

| Karte | `.card` | Form | Tabs | Combobox | Entity-List | Heatmap | Findings | Filter-Bar |
|-------|:------:|:----:|:----:|:--------:|:-----------:|:-------:|:--------:|:----------:|
| BookOverview | ✓ | — | — | — | — | — | — | — |
| BookReview | ✓ | — | — | — | — | — | — | — |
| KapitelReview | ✓ | — | — | — | — | — | — | — |
| Figuren | ✓ | — | ✓ | — | ✓ | — | — | ✓ |
| FigurWerkstatt | ✓ | ✓ | — | ✓ | — | — | — | — |
| Orte | ✓ | — | — | — | ✓ | — | — | ✓ |
| Szenen | ✓ | — | ✓ | ✓ | ✓ | — | — | ✓ |
| Ereignisse | ✓ | — | — | ✓ | ✓ | — | — | ✓ |
| Kontinuität | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — |
| BookStats | ✓ | — | — | — | — | — | — | — |
| Stil | ✓ | — | ✓ | — | — | ✓ | — | — |
| FehlerHeatmap | ✓ | — | ✓ | — | — | ✓ | — | — |
| BookSettings | ✓ | ✓ | — | ✓ | — | — | — | — |
| UserSettings | ✓ | ✓ | — | ✓ | — | — | — | — |
| FinetuneExport | ✓ | ✓ | — | ✓ | — | — | — | — |
| PdfExport | ✓ | ✓ | ✓ | ✓ | — | — | — | — |
| Ideen | ✓ | — | — | ✓ | ✓ | — | — | ✓ |
| Chat (Seite) | ✓ | — | — | — | — | — | — | — |
| BuchChat | ✓ | — | — | — | — | — | — | — |
| Editor (Findings) | ✓ | — | — | — | ✓ | — | ✓ | — |
| PageHistory | ✓ | — | — | — | — | — | — | — |
| Palette | (Modal) | — | — | — | ✓ | — | — | ✓ |

**Audit-Hinweis:** Wer eine neue Karte oder ein neues Pattern einführt, fügt hier Spalte/Zeile + Häkchen hinzu. Nicht nur Existenz prüfen — auch ob die Karte die geteilte Klasse benutzt oder eigenes Vokabular pflegt.

---

## Relative z-index (lokal-stack-Werte)

Werte 1, 2, 5, 10, 20, 50 in [heatmap.css](public/css/analysis/heatmap.css), [lektorat.css](public/css/editor/notebook/lektorat.css), [search.css](public/css/search.css), [book-overview/](public/css/book-overview/) sind **lokal-relativ** und gehören NICHT in den globalen Stack:
- Heatmap: sticky-thead (1) und sticky-rowhead (2) innerhalb der Tabelle
- Lektorat-Marks: Findings-Flash (50) über In-Place-Markierungen
- Twocolumn: Resize-Handle (5) über Seitenbaum-Content
- Book-Overview-Tiles: SVG-Layering innerhalb Tile

Diese Werte bleiben hartcoded mit Kommentar `/* lokal-relativ, kein globaler Stack-Tier */` in der Nähe. Wer sie migriert, durchbricht die lokale Stack-Logik.

Im globalen Stack (siehe [Z-Index-Stack](#z-index-stack)) steht alles, was per `position: fixed` oder gegen andere Komponenten konkurriert.

---

## Tooling: stylelint-Skizze

**Status:** Aktuell nicht eingerichtet. Skizze für späteren Setup:

```json
{
  "rules": {
    "declaration-property-value-disallowed-list": {
      "z-index": ["/^[0-9]+$/"],
      "/^font-weight$/": ["/^[0-9]+$/"],
      "/^transition-duration$/": ["/^[0-9.]+m?s$/"]
    },
    "declaration-property-value-allowed-list": {
      "/^z-index$/": ["/^var\\(--z-/", "/^[1-5]$/"]
    },
    "color-no-hex": true,
    "color-named": "never",
    "custom-property-pattern": "^[a-z][a-z0-9-]+$"
  }
}
```

Was es prüft:
- z-index muss `var(--z-*)` oder lokal-relative 1-5 sein
- font-weight muss Token sein, nicht Zahl
- transition-duration muss Token sein, nicht Literal
- Hex-Farben verboten, immer Token
- Custom-Property-Naming einheitlich kebab-case

Setup-Aufwand: ~1 Stunde (`npm i -D stylelint stylelint-config-standard` + `.stylelintrc.json` + npm-Script). Aktuelle Codebase würde initial ~50-100 Verstöße melden — die meisten Migrationskandidaten, einzelne Ausnahmen via `/* stylelint-disable-next-line */`.

Nicht in scope für DESIGN.md-Refactor — separater Task wenn gewünscht.

---

## Wartung

Wer ein neues Pattern einführt:
1. Gibt es schon eines, das passt? → wiederverwenden.
2. Wirklich neu? → hier dokumentieren (Markup-Snippet + CSS-Datei + Use-Case) und im **Inhalt**-Abschnitt oben verlinken.
3. Doku-Template (oben) eingehalten? Use → Markup → Klassen → Regeln → Beispiele.
4. SHELL_CACHE in [public/sw.js](public/sw.js) bumpen (CSS/JS-Änderung).
5. i18n-Strings in beide Locales eintragen (CLAUDE.md-Regel).
6. Mobile-Breakpoints **und** Darkmode-Verhalten im selben Commit (siehe [Mobile-Breakpoints + Darkmode](#mobile-breakpoints--darkmode)) — Farben/Borders/Shadows nur via Tokens, kein hartcoded `#hex`.
7. Spacing/Padding/Schatten/Transition aus Tokens (`--space-*`, `--pad-*`, `--shadow-*`, `--transition-*`) — keine ad-hoc Pixel-Werte ohne Begründung.
8. `prefers-reduced-motion`-Override gesetzt (sofern Animation/Transition mit Bewegung)?
9. A11y-Attribute (`aria-*`, `role`, Focus-Trap bei Modal, `aria-invalid` bei Inputs) gesetzt?
10. Z-Index über Token aus tokens.css gesetzt (kein hartcoded Wert)?
11. Container-Query vs. Media-Query bewusst gewählt (siehe Section)?
12. Eigene URL für die neue Hauptansicht im [Hash-Router](#routing--deep-links-url-pflicht) (View-Slug + Apply-Zweig + Selektion + Watcher + Test)?
