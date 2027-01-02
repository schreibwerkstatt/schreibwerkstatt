# Editor

Teil des UI-Pattern-Katalogs; Verzeichnis und Grundregeln: [DESIGN.md](../../DESIGN.md).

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

**Klassen** (CSS in [public/css/editor/notebook/findings.css](../../public/css/editor/notebook/findings.css), Render-Logik im Frontend):
- `.finding` / `.finding--active` (im Edit-Modus hervorgehoben: Hover in der Liste oder Caret in der Stelle) / `.finding--applied` (nach Übernahme) / `.finding--rewritten` (selbst umgeschrieben) / `.finding--deselected` (abgewählt)
- Severity-Variante: `.finding.error` / `.ok` / `.style` (siehe Section [„Severity-Vokabular"](grundlagen.md#severity-vokabular-mapping) für Mapping)
- Children: `.finding-header`, `.finding-checkbox`, `.finding-content`, `.finding-original`, `.finding-korrektur`, `.finding-explanation`, `.finding-toggle-group`
- **Eigener Korrekturvorschlag (inline-Edit):** jeder Befund kann den KI-Vorschlag überschreiben oder — bei reinem Stil-Befund ohne `korrektur` — einen eigenen ergänzen. Affordance `.finding-edit-btn` (Textlink „anpassen"/„Eigener Vorschlag") → Inline-Editor `.finding-korrektur-edit` mit `.finding-korrektur-input` (`data-spellcheck="spelling"`, Enter=übernehmen, Esc=abbrechen). Eigener Vorschlag: `.finding-korrektur.finding-korrektur--user` (Akzent-Tint statt KI-Grün) + `.tag` „dein Vorschlag" + Reset-Link. Apply-Pipeline unverändert — sie liest `f.korrektur`. Edit-Controls in der `<label>` brauchen `@click.stop`/`@pointerdown.stop`, sonst togglet der Klick die Checkbox.

**Stilbox** (`.stilbox`, `.stilbox--review-summary`, `.stilbox--spaced`) — bordered Container für Analyse-Sektionen, in Reviews und Findings wiederverwendet.

**Analyse-Warnhinweis** (`.analysis-notice`, [analysis/analysis.css](../../public/css/analysis/analysis.css)) — Warn-Zeile über einem Analyse-Ergebnis, das **unvollständig** ist. Gleiches Pattern wie `.overview-notice` (amber Warn-Tokens + linker 3 px-Border), zweiter Fundort. Use-Case: ein Fremd-Write während der Analyse hat einen Teil der Befunde hinfällig gemacht — ohne den Hinweis liest der User die gerettete Teilmenge als vollständiges Ergebnis. Kein Retry-Button (im Gegensatz zu `.overview-notice`), der Hinweis ist rein informativ.

#### Marginalia-Stripe (Reading-Frame)

**Use:** Visueller Rotstift-Akzent rechts an Absätzen, die Lektorats-Markierungen enthalten. Editorial-Manuskript-Anmutung.

**Mechanik:** `.page-content-view p:has(.lektorat-mark)` setzt `padding-right` + Pseudo-`::after`-Stripe in severity-Farbe. Hartes Finding (`.lektorat-mark--selected`) → roter Stripe, weiches → amber. Modern-Browser-Only via `:has()`; ältere Engines fallen auf Default zurück (kein Stripe, Marks sind weiterhin sichtbar).

CSS: [public/css/page/page-view.css](../../public/css/page/page-view.css).

### Page-Content-View (Reading-Frame)

**Use:** Seiteninhalt im Lese-/Fokus-Modus (Serifenfont, lange Zeilen, Callouts).

**Klassen** [public/css/page/page-view.css](../../public/css/page/page-view.css):
- `.page-content-view` — Container mit max-width, Serif-Font, Paper-Sheet-Shadow
- `.page-content-view--editing` — Variante während Bearbeitung (Rail + Tint + hyphens off); erbt sonst alles
- Innerhalb: native `h1`–`h6`, `blockquote` werden auto-gestylt
- `.callout.info` / `.success` / `.warning` / `.danger` — links eingerückte Callout-Boxen
- `.callout.pullquote` — zentrierte, gross gesetzte Hervorhebung zwischen Absätzen. Kein Border, kein Background — Typografie trägt allein. Auto-Anführungszeichen via `::before`/`::after` in Akzentfarbe.
- `.poem` — Sonderlayout für Verse (preserve whitespace)
- `.lektorat-mark` / `.lektorat-mark--selected` — Inline-Annotationen
- `.feature-tip.page-aha` — einmaliger Erstkontakt-Nudge **über** dem Lese-Inhalt, der das KI-Lektorat sichtbar macht: ein [Feature-Tipp](rueckmeldungen.md#feature-tipp), `.page-aha` trägt nur die Ausrichtung an der Lesebreite. Operational-status-Achse (Hinweis, kein Content-Callout). Dismiss persistiert in `localStorage['sw:ahaLektorat']` (Source of Truth), Markup als self-contained nested `x-data` in [editor-body-view.html](../../public/partials/editor-body-view.html) — kein Root-State; gegated auf Lese-Modus + `canReview()` + Seite hat Inhalt + kein laufendes/offenes Lektorat + Abschnitt noch nie lektoriert (`pageLastChecked`).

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

**Klassen** [public/css/editor/focus/focus-mode.css](../../public/css/editor/focus/focus-mode.css):
- `.focus-paragraph-active` — voll sichtbarer Paragraph
- `.focus-paragraph-near` — leicht gedimmt (opacity 0.6)
- nicht-aktive Paragraphen: opacity 0.35
- `.focus-live-counter` / `.focus-live-counter--today` — Live-Wortzähler

Granularität (paragraph/sentence) und Timings sind über Tests abgesichert ([tests/unit/focus-granularity.test.mjs](../../tests/unit/focus-granularity.test.mjs)). Bei Änderungen Tests laufen lassen.

### Edit-Bubble-Toolbar (Inline-Formatierung)

**Use:** Schwebender Format-Button-Bar bei Editor-Selection (Bold/Italic/Heading).

**Klassen** [public/css/editor/notebook/edit-toolbar.css](../../public/css/editor/notebook/edit-toolbar.css):
- `.edit-bubble-toolbar` — fixed-position Container
- `.edit-bubble-btn` / `.edit-bubble-btn--bold` / `--italic` — Variante pro Format
- Slash-Menu: `.edit-slash-menu`, `.edit-slash-hint`, `.edit-slash-item`, `.edit-slash-item--active`, rechte Spalte `.edit-slash-meta` (Vorschau `.edit-slash-prev`, Kürzel `<kbd class="edit-slash-kbd">`)

- `.read-bubble-toolbar` — dieselbe Leiste in der Leseansicht (Aktionen zur Markierung statt Formate, [editor-read-bubble.html](../../public/partials/editor-read-bubble.html)), und an markiertem KI-Text der Karten ([ai-text-bubble.html](../../public/partials/ai-text-bubble.html), Anmeldung per `x-ai-text`, Kern [selection-bubble.js](../../public/js/cards/selection-bubble.js)), Knöpfe ebenfalls `.edit-bubble-btn`; kurzes Wort neben dem Icon, wo zwei Knöpfe dasselbe Icon tragen

Spezifisch für Editor — bei neuer Inline-Toolbar erst prüfen, ob die Edit-Klassen passen.

### Beleg-Chip + Beleg-Picker (Quellenverzeichnis)

**Use:** Quellennachweis mitten im Satz. Der **Chip** ist der Beleg im gespeicherten Seiten-HTML, der **Picker** das Panel zum Einfügen **und Bearbeiten** (Quelle wählen/wechseln + Stellenangabe + Zitat-Art + Entfernen). Kein Slash-Menü-Eintrag: der Beleg ist inline und gehört an den Caret, das Slash-Menü ersetzt dagegen einen leeren Block.

**Drei Einstiege, ein Panel:** Button in der Seiten-Toolbar (am blossen Caret — der Weg für den laufenden Satz), Button in der Bubble-Toolbar (bei markiertem Text) und **Klick auf einen bestehenden Chip** (`openCiteForChip`, Pendant zum Link-Input, der einen bestehenden `<a>` vorbefüllt). `citeEditing` unterscheidet die beiden Zustände im Template.

**Markup Chip** — SSoT [public/js/sources/cite-html.js](../../public/js/sources/cite-html.js), nie von Hand schreiben:
```html
<span class="cite" data-src="7" data-loc="44">(Müller, 2020, S. 44)</span>
```

**Klassen Chip** [components/manuscript-content.css](../../public/css/components/manuscript-content.css):
- `span.cite` — Akzentfarbe + gepunktete Grundlinie, `white-space: nowrap`. Gilt in allen drei Oberflächen (`.page-content-view`, `.book-editor-page-body`, `.share-content`).
- `span.cite[contenteditable="false"]` — nur im Editor: `cursor: default` + `user-select: none` (atomarer Chip).
- `.page-content-view--editing span.cite[contenteditable="false"]` — im Notebook-Edit-Modus `cursor: pointer`: dort ist der Chip ein Klickziel (öffnet den Picker auf sich selbst).

**Klassen Picker** [editor/notebook/edit-toolbar.css](../../public/css/editor/notebook/edit-toolbar.css):
- `.edit-cite-panel` — teleportiertes fixed-Panel über dem Caret (Aufbau wie `.edit-link-bar`, aber mit Trefferliste)
- `.edit-cite-row`, `.edit-cite-input--filter`, `.edit-cite-input--loc` — Filter- und Stellenangabe-Feld
- `.edit-cite-list`, `.edit-cite-item`, `.edit-cite-item.is-active` — Trefferliste mit Tastatur-Auswahl
- `.edit-cite-remove` — „Beleg entfernen", nur im Bearbeiten-Zustand (zurückhaltend wie `.edit-link-btn`; Hauptaktion bleibt die Quellenauswahl)
- `.edit-bubble-btn--cite` — Auslöser in der Bubble-Toolbar (Icon `#book-open`, wie die Quellen-Karte; `#quote` steht in der Seiten-Toolbar für die Anführungszeichen-Normalisierung)

**Regeln:**
- **Eine Selektion wird belegt, nicht ersetzt.** Der Kurzbeleg landet am Ende der Selektion; er weist die Stelle nach, statt an ihre Stelle zu treten. Unterschied zum Link-Input, wo die Selektion der Linktext ist.
- **`data-src` ist die Wahrheit, der Chip-Text ist Cache.** Jeder Ausgabeweg setzt ihn beim Rendern frisch (`resolveCitesInHtml`, im Anmerkungsmodus `lib/endnotes.js`). In der App bleibt der gespeicherte Text stehen — nach einem Stilwechsel zeigt der Editor bis zum nächsten Einfügen die alte Form; es gibt bewusst keinen Pass, der Seiten hinter dem Rücken des Autors umschreibt. Keine Schicht darf den Text als Quelle lesen.
- **`contenteditable` nie in der Persistenz.** Setzt der Editor beim Mount (`markCitesAtomic`); [lib/html-clean.js](../../lib/html-clean.js) strippt es beim Speichern und die Dirty-Vergleichsform ignoriert es. Ohne beides gilt jede Seite mit Beleg beim Öffnen als geändert.
- **Zurückhaltend stylen.** Kein Hintergrund, keine Border, kein eigener Font — der Kurzbeleg ist Lesetext, kein Badge. Sonst zerhackt jeder Nachweis den Absatz optisch.
- **Nur Notebook-Editor hat den Einfügepfad.** Focus-Editor und Bucheditor stellen Chips dar und zerstören sie nicht (`.edit-cite-panel` ist im Fokus-Modus strukturell gesperrt).

**Beispiele:** [editor-toolbar.html](../../public/partials/editor-toolbar.html)

### Querverweis + Ziel-Picker

**Use:** „siehe Kapitel 3", „vgl. Abb. 3.2" — ein Zeiger auf eine Stelle im eigenen Buch, der beim Umbauen automatisch mitnummeriert. Derselbe Bauplan wie der Beleg-Chip (Marker mit Zeiger, aufgelöst beim Rendern), nur zeigt er ins Buch statt in die Bibliothek. Kein Slash-Menü-Eintrag: der Verweis ist inline und gehört an den Caret.

**Markup** — SSoT [public/js/xrefs/xref-html.js](../../public/js/xrefs/xref-html.js), nie von Hand schreiben:
```html
<span class="xref" data-xref="chapter" data-xref-id="42">Kapitel 3</span>
<span class="xref" data-xref="figure" data-xref-id="a1b2c3d4e5f6a7b8" data-xref-fmt="number">3.2</span>
```

**Klassen Verweis** [components/manuscript-content.css](../../public/css/components/manuscript-content.css):
- `span.xref` — gepunktete Grundlinie in `--mc-muted`, `white-space: nowrap`. Gilt in allen drei Oberflächen (`.page-content-view`, `.book-editor-page-body`, `.share-content`).
- `span.xref[contenteditable="false"]` — nur im Editor: `cursor: default` + `user-select: none` (atomar).

**Klassen Picker** [editor/notebook/edit-toolbar.css](../../public/css/editor/notebook/edit-toolbar.css) — teilt Panel, Liste und Aktiv-Zustand mit dem Beleg-Picker (`.edit-cite-*`), es ist dieselbe Interaktion:
- `.edit-xref-panel` — Variante des `.edit-cite-panel` (breiter)
- `.edit-xref-item`, `.edit-xref-preview`, `.edit-xref-title` — zweispaltige Trefferzeile (Vorschau + Titel)
- `.edit-xref-item[data-depth="2|3"]` — Einrückung nach Kapiteltiefe
- `.edit-bubble-btn--xref` — Auslöser in der Bubble-Toolbar (Icon `#list-tree`)

**Regeln:**
- **Der Zeiger ist die Wahrheit, der Verweistext ist Cache.** Wie beim Beleg-Chip — nur schärfer: **Nummern folgen der gerenderten Einheit, nicht dem Ziel.** Dasselbe Kapitel heisst im PDF-Profil mit römischer Nummerierung „Kapitel III", bei `numbering: 'none'` gar nicht (dann fällt der Verweis auf den Kapiteltitel zurück), und im Kapitel-Scope-Export zählt es ab 1. Jeder Ausgabeweg ruft darum [lib/xref-render.js](../../lib/xref-render.js)#`applyXrefsInHtml`, bevor sein Walker läuft.
- **Kein zweiter Zählautomat.** Der PDF-Renderer reicht seine bereits berechneten Kapitel-Labels herein ([lib/pdf-render/numbering.js](../../lib/pdf-render/numbering.js) bleibt SSoT); sonst nennte der Verweis eine andere Nummer als die Überschrift.
- **Verwaiste Verweise werden nie überschrieben.** Zeigt ein Marker auf ein gelöschtes Kapitel, bleibt der Text des Autors stehen und der Fund wird gemeldet (`meta.xrefUnresolved`) — nie ein „???" im Manuskript.
- **Die Nummer im Editor ist eine Vorschau** (nested-arabisch). Was im Dokument steht, entscheidet der Export.
- **`contenteditable` nie in der Persistenz** — identisch zum Beleg-Chip (`markXrefsAtomic` beim Mount, Server strippt beim Speichern).
- **Zurückhaltender stylen als den Beleg.** Ein Querverweis ist Teil des Satzes, kein Apparat: nur Grundlinie, keine Akzentfarbe. Sonst leuchtet ein Fachtext mit vielen Verweisen wie ein Weihnachtsbaum.
- **Nur Notebook-Editor hat den Einfügepfad** — wie beim Beleg.

**Beispiele:** [editor-toolbar.html](../../public/partials/editor-toolbar.html)

### Find-and-Replace

**Use:** Suchen/Ersetzen-Panel im Editor (Cmd/Ctrl+F).

**Klassen** [public/css/editor/notebook/find-replace.css](../../public/css/editor/notebook/find-replace.css):
- `.edit-find` (fixed Container), `.edit-find-row`
- `.edit-find-input` (Such-/Ersetzen-Input)
- `.edit-find-count` (Treffer-Anzeige)
- `.find-btn` ([components/find-btn.css](../../public/css/components/find-btn.css)) / `.find-btn--toggle` / `.find-btn--active`
- `.edit-find-close`

Nur einmal verwendet (Editor). Doku hier zur Auffindbarkeit für künftige Such-Features.

**Anker:** `.edit-find` ist `position: fixed` (teleportiert nach `<body>`), die Position wird in [public/js/editor/find.js](../../public/js/editor/find.js) aus der Box der Editor-Karte berechnet und per ResizeObserver nachgeführt — die Leiste wandert mit, wenn neben dem Editor eine Leiste aufgeht (Abschnitts-Chat, Ideen) oder geschlossen wird.

### Lookup-Popover (Figur-Lookup)

**Use:** Hover-/Click-Popover mit Detail-Info (z.B. Figuren-Lookup im Editor bei Ctrl+Click).

**Klassen** [public/css/editor/figur-lookup.css](../../public/css/editor/figur-lookup.css):
- `.figur-lookup`, `.figur-lookup-header`, `.figur-lookup-body`, `.figur-lookup-row`, `.figur-lookup-footer`, `.figur-lookup-link`
- Position: fixed, JS setzt Top/Left aus Cursor-Position

Bei neuen Popover-Komponenten dieses Markup-Schema übernehmen (Header/Body/Footer), Custom-Klassen-Präfix pro Use-Case (`.xxx-lookup`).

---
