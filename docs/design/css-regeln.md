# CSS-Regeln: Volltext

Volltext zu [public/css/CLAUDE.md](../../public/css/CLAUDE.md): Datei-Aufteilung, Karten-Innenraum, Begründungen und Muster. Die Kurzregeln dort gelten immer. Token-Pflicht: [grundlagen.md](grundlagen.md#token-pflicht-keine-ad-hoc-werte).

## Styles nur in `public/css/`: Aufteilung, neue Dateien, Tokens, Karten-Akzent

- **Styles nur in `public/css/`** — keine Inline-`style`-Attribute, keine `<style>`-Blöcke im HTML. CSS in 8 thematische Subfolder aufgeteilt: [layout/](../../public/css/layout/), [components/](../../public/css/components/), [page/](../../public/css/page/), [editor/](../../public/css/editor/), [entities/](../../public/css/entities/), [analysis/](../../public/css/analysis/), [admin/](../../public/css/admin/), [book/](../../public/css/book/). Plus [book-overview/](../../public/css/book-overview/) (dichtes Tile-Grid) und [tokens/](../../public/css/tokens/) (Custom-Properties). Root behält nur Facade ([tokens.css](../../public/css/tokens.css), [card-accents.css](../../public/css/card-accents.css)) + Solitäre ohne Geschwister ([chat.css](../../public/css/chat.css), [search.css](../../public/css/search.css), [tokens-est.css](../../public/css/tokens-est.css), [landing.css](../../public/css/landing.css)). Cascade-Reihenfolge via `@layer base, components, utilities;` in [public/css/tokens.css](../../public/css/tokens.css) (Facade — `@import` der Token-Module aus [public/css/tokens/](../../public/css/tokens/); tokens unlayered, Custom-Props global). Neue Datei → in passenden Subfolder einsortieren oder neue Datei anlegen + in [public/index.html](../../public/index.html) als `<link>` ergänzen, mit `@layer` ([CSS-Dateien](css-inventar.md)) (der Shell-Cache aktualisiert sich automatisch über den Content-Hash, siehe „Shell-Cache: kein manueller Bump"). [tests/fixtures/focus-harness.html](../../tests/fixtures/focus-harness.html) lädt absichtlich nur Minimal-CSS für Focus-Editor-E2E-Tests (tokens, editor/focus-mode, components/job-toast, page/page-revision-viewer, components/user-chip) — neue Datei dort **nur** ergänzen, wenn der Focus-Editor-DOM-Pfad sie konsumiert; Reihenfolge dann analog index.html. **Neues Token (Farbe, Spacing, Motion, Z-Index, Scale): in passende Datei in `public/css/tokens/` ergänzen — der Facade-`<link>` reicht (kein zusätzlicher Link nötig).** **Karten-Akzentfarbe: eine Zeile `--card-accent-<key>: oklab(from #<light-hue> …)` nach dem Muster der Nachbarzeilen in [public/css/tokens/colors.css](../../public/css/tokens/colors.css); das Dark-Theme rechnet über die Regler `--accent-*`, kein eigener Dark-Wert. Dazu Mapping `.card--<key> { --card-accent: var(--card-accent-<key>); }` in [public/css/card-accents.css](../../public/css/card-accents.css) (SSoT). Pro-Karten-CSS konsumiert `var(--card-accent)`, deklariert nicht selbst.**

## UI-Patterns nur aus DESIGN.md

- **UI-Patterns nur aus [DESIGN.md](../../DESIGN.md)** — vor jeder neuen UI-Komponente (Karte, Toggle, Badge, Liste, Status, …) den Pattern-Katalog prüfen. Wiederverwenden statt parallel neu erfinden. Existiert das Pattern nicht: erst dokumentieren in `DESIGN.md` (Markup-Snippet + CSS-Datei + Use-Case), dann verwenden. Klappbare Sections nutzen ausschliesslich das `.collapsible-toggle` + `.history-chevron`-Pattern (kein `<details>`/`<summary>`, kein neuer Marker). Akzentfarben pro Karte über `--card-accent-xxx` aus `tokens.css`.

## Karten-Innenraum

- **Karten-Innenraum: der Abstand gehört dem Fluss, nicht dem Block** ([DESIGN.md](../../DESIGN.md) „Karten-Innenraum", CSS-SSoT [components/card-form/card-blocks.css](../../public/css/components/card-form/card-blocks.css)). `.card` regelt die Karte, `card-blocks.css` das Vokabular DARIN: `.card-section` (+ Nachbar-Selektor-Rhythmus über `--card-gap-section`/`--card-gap-tight`), `.card-section-head`, `.card-section-title`, `.card-hint`, `.card-status`, `.muted-msg`, `.progress-bar*`, `.filter-bar*`.
- **Kein feature-eigener Nachbau** eines dieser Bausteine. Braucht eine Karte eine Abweichung, trägt die Feature-Klasse **nur die Abweichung** neben der generischen (Muster: `.settings-section > .card-section-title { margin-bottom: var(--card-gap-section); }`). Ein zweiter Name für dieselbe Erscheinung ist die Drift, gegen die die Regel steht.
- **Ein Hinweistext bringt keinen eigenen Abstand mit** (`margin: 0`) — sonst ist der sichtbare Abstand wieder die Summe kollidierender Eigenmargins.
- **Toolbars:** eigene horizontale Geometrie ja (`.organizer-toolbar` nowrap, `.motiv-toolbar` Gruppen), eigener vertikaler Abstand nein — alle tragen `--card-gap-section` nach unten und nichts nach oben (den liefert `.card-header`).
- **Abstände kommen aus der Token-Skala** (`--space-*` / `--pad-*` / `--card-gap-*`), nie als roher `rem`-/`px`-Wert; `em` ist ausgenommen (schriftgrössen-relativ = andere, bewusste Aussage). Gegated durch [tests/unit/spacing-scale.test.mjs](../../tests/unit/spacing-scale.test.mjs) — Ratsche mit Allowlist nach dem Muster von `loc-limits`: neue Datei mit rohem Wert ⇒ CI rot, Altlast darf nur schrumpfen.
- **Why:** Tokens allein erzeugen keine gleiche Organisation — sie garantieren nur, dass ein *willkürlicher* Abstand aus einer Liste von 16 gewählt wird. Ohne benanntes Vokabular für den Kartenkörper standen 62 Hinweis-Klassen, 53 Abschnitts-Titel und 25 identische Kopfzeilen mit je eigenen Abständen nebeneinander.
- **Besitzer-Regel:** ein Klassenname, den mehrere Karten benutzen, gehört in `card-blocks.css` bzw. `status-msg.css` — nicht in die Feature-Datei, die ihn zufällig zuerst brauchte. Sonst hängt die Darstellung an der Ladereihenfolge zweier unbeteiligter Dateien.

## Fokus

- **Fokus: wer `outline: none` setzt, liefert Ersatz im selben Block** — kein globaler Wildcard-Ring (Browser-Default bleibt, wo nichts gesetzt ist; Tab-Navigations-Fokus für Skip-Link, `.page-item`, `.tree-chapter-header`, `.lektorat-split-findings .finding` in [layout/base.css](../../public/css/layout/base.css)). Knopf/Menü-Eintrag/Zeile: `:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-ring-offset[-inset]); }`, Hover bleibt eigene Tönungs-Regel. Eingabefeld: `border-color: var(--color-border-focus)`. Kein `!important`. Tabelle + Schreibflächen-Ausnahmen: [DESIGN.md](../../DESIGN.md) [„Focus-Visible"](grundlagen.md#focus-visible). Gegated: [tests/unit/css-focus-ring.test.mjs](../../tests/unit/css-focus-ring.test.mjs).

## Farbe und Token-Scope

- **Farbe: Vollton ist Fläche, `-text` ist Schrift; Theme-Werte nur in `tokens/`** — `--color-success`/`--color-accent`/`--color-pending`/`--color-faint`/Severity-Volltöne nie als `color:`; dafür `--color-ok-text`, `--color-accent-text`, `--color-warn-text`, `--color-subtle`, `--color-*-text`. Kein `[data-theme]`-Selektor und keine rohe Schattenfarbe ausserhalb von [tokens/](../../public/css/tokens/) (bzw. `share/`) — Theme-abhängiges als Token-Paar in [tokens/colors.css](../../public/css/tokens/colors.css), Schatten über `--shadow-*`. Gegated: [css-contrast.test.mjs](../../tests/unit/css-contrast.test.mjs) (WCAG-Paarungen Light+Dark), [css-rule-contrast.test.mjs](../../tests/unit/css-rule-contrast.test.mjs) (jede Regel mit Schrift + Fläche), [css-token-scope.test.mjs](../../tests/unit/css-token-scope.test.mjs). Schriftgrössen aus `--font-size-*` (Ratsche [font-size-scale.test.mjs](../../tests/unit/font-size-scale.test.mjs)); jede Datei in `@layer` ([css-layer.test.mjs](../../tests/unit/css-layer.test.mjs), Ausnahmen in DESIGN.md).

## Progress-Bars

- **Progress-Bars** — `.progress-bar` liest die Breite aus CSS-Custom-Prop `--progress`. Binding: `:style="{ '--progress': xProgress + '%' }"`, nicht `:style="'width:' + ... + '%'"`.

## Card-Animationen

- **Card-Animationen nur via CSS** — `.card` fadet via `cardFadeIn` (in [public/css/components/card-form.css](../../public/css/components/card-form/card-shell.css)) ein. Kein `x-transition` zusätzlich auf `.card`-Elementen, sonst doppelt (CSS translateY + Alpine scale konkurrieren, wirkt wabbelig). Neue Karte: nur `x-show="..." x-cloak`, keine Alpine-Transition.

## Horizontal scrollende Boards

- **Horizontal scrollende Boards ruckelfrei** — kein `scroll-snap-type` (der Snap springt nach dem Trackpad-Scroll sichtbar auf den Spaltenanfang nach). Karten zeigen Hover **nur per Schatten** (`box-shadow: var(--shadow-sm)`, ohne Transition), nie per Bewegung (`translateY`-Lift) — eine Board-Karte ist kein einzelnes Klickziel, und auf einem dichten Board liest sich Bewegung als Unruhe. Eine Karte mit Hover-Schatten bekommt in derselben Datei die Gegenregel `.<container>.is-scrolling .<karte>:hover { box-shadow: none; }`, und der Container setzt den Scroll-Zustand per `x-init="$app._bindScrollFade($el, { idleMs: 200 })"` ([scroll-fade.js](../../public/js/scroll-fade.js)). **Nicht** `pointer-events: none` während des Scrollens: SortableJS' Autoscroll beim Ziehen scrollt dasselbe Board und braucht die Karten als Drop-Ziel. **Why:** sonst blitzt an jeder Karte, die unter dem stehenden Cursor durchgleitet, der Hover-Zustand auf. Muster: [plot/board.css](../../public/css/book/plot/board.css), [recherche/status-board.css](../../public/css/entities/recherche/status-board.css). Gegated: [tests/unit/hscroll-smooth.test.mjs](../../tests/unit/hscroll-smooth.test.mjs).

## Sticky deckt

- **Was beim Scrollen stehen bleibt, deckt** — `position: sticky` braucht eine deckende Fläche bis an die Kante des Scrollfelds (kein Innenabstand daneben); Tönungs-Token sind durchscheinend und liegen über `--color-surface`: `linear-gradient(var(--color-hover) 0 0), var(--color-surface)`. Gegated: [css-sticky-opaque.test.mjs](../../tests/unit/css-sticky-opaque.test.mjs).

## Kein `:has()` an der Dokumentwurzel

- **Kein `:has()` an der Dokumentwurzel** — weder `:root:has(…)` noch `html:has(…)`/`body:has(…)`. Braucht eine Regel einen globalen Zustand (Fokus-Modus aktiv, Dialog offen), setzt der Code eine Klasse an `<html>`/`<body>` (`body.focus-mode`, `html.revision-viewer-open`) und die Regel hängt daran. **Why:** ein globaler Zustand gehört dem Code, der ihn schaltet — als Klasse ist er dort sichtbar und per Suche auffindbar, und die nativen Schalen können dieselbe Klasse setzen; ein Wurzel-`:has()` koppelt eine globale Regel still an ein DOM-Detail irgendwo im Baum. Performance ist **kein** Grund: gemessen (Notebook-Editor, 34K-Zeichen-Abschnitt, CPU 4× gedrosselt) kosteten vier Wurzel-`:has()` unter 0,5 ms Stil-Arbeit je Taste. `:has()` sonst bleibt erlaubt, auch am Editor-Container. Gegated: [tests/unit/css-root-has.test.mjs](../../tests/unit/css-root-has.test.mjs).

## Selektor unique pro Datei

- **CSS: Selektor unique pro Datei** — keine Doppel-Definition desselben Selektors im selben File. Bewusste Variation läuft über klar abgegrenzte Variant-Klasse, nicht über Re-Definition. Selektor-Duplikate erzeugen toten Code: zweite Deklaration überschreibt nur ihre eigenen Properties, erste bleibt für nicht-überschriebene Properties aktiv — schwer durchschaubar. Gleicher Selektor in unterschiedlichem `@media`/`@layer`-Scope ist erlaubt (bewusste Variation). Gegated: [tests/unit/dedup-tripwire.test.mjs](../../tests/unit/dedup-tripwire.test.mjs).

## `x-for`: `:first-of-type`

- **Erste Zeile einer `x-for`-Liste: `:first-of-type`, nie `:first-child`** — erstes Kind ist das stehenbleibende `<template x-for>`, die Regel griffe still nie. Gegated: [css-first-child-x-for.test.mjs](../../tests/unit/css-first-child-x-for.test.mjs).

## Mobile-Strategie und `container-type`

- **Mobile-Strategie pro Komponente** — entweder Media-Query (Viewport-bezogen) ODER Container-Query (Tile-bezogen) für dieselbe Regel, nicht beide. Container-Query bevorzugt, wenn Komponente in variablem Layout-Slot lebt (z.B. dichtes Grid mit Tile-Span). Mobile-Regeln stehen im selben File wie die zugehörige Komponente — kein zentrales `mobile.css`.
- **`container-type` nie über einem Popover** — ein `container-type != normal` ist für Floating UI (x-anchor) ein Containing Block, für den Browser aber keiner. Jedes am Trigger verankerte `position: fixed`-Popover darunter (Combobox/`entityPicker`-Dropdown, alles mit `x-anchor:….fixed`) bekommt darum Koordinaten relativ zu diesem Vorfahren und klappt um dessen Offset verschoben auf — sichtbar links oben statt am Trigger, während jeder Zustand korrekt „offen" sagt. Deshalb: `container-type` auf den **Wrapper um den gequerten Bereich** setzen, nicht auf die Karten-Wurzel ([entities/ideen-board.css](../../public/css/entities/ideen-board.css) `.ideen-board-wrap`, [admin/logs.css](../../public/css/admin/logs.css) `.log-list-wrap`). Trägt ein Tile den Container nur geerbt und nutzt selbst keine Query, löst `container-type: normal` das Containment ([components/my-stats.css](../../public/css/components/my-stats.css)). Gegated: Karten-Rundgang in [tests/e2e-app/smoke.spec.js](../../tests/e2e-app/smoke.spec.js) mit [_helpers/combobox-anchoring.js](../../tests/e2e-app/_helpers/combobox-anchoring.js) — klappt in jeder Karte aus `EXCLUSIVE_CARDS` jede sichtbare Combobox auf, eine neue Karte ist automatisch dabei.

## Abschnitts-Titel

- Abschnitts-Titel (Caps-Zeile, auch in Leseansichten) nur als `.card-section-title` (Label im Fliesstext: `--inline`). Gegated: [section-title-single-place.test.mjs](../../tests/unit/section-title-single-place.test.mjs).

## Geteilte Bausteine mit Share-Reader

- **Geteilte Bausteine, die auch der Share-Reader lädt** (`manuscript-*`, `comment-rail`, `floating-dock`, `hover-reveal`): Tokens ausser `--space-*`/`--radius-*` nur mit literalem Rückfall (`var(--fw-bold, 700)`) — der Reader lädt `tokens/typography.css` und `motion.css` nicht. Gegated: [css-page-tokens.test.mjs](../../tests/unit/css-page-tokens.test.mjs); die gespiegelte Palette in `share/theme.css`: [share-theme-mirror.test.mjs](../../tests/unit/share-theme-mirror.test.mjs).

## Tokens statt Literale

- Schriftfamilie, Schriftstärke, Opacity, positiver Zeichenabstand und Dauer nur über Tokens (`--font-sans|serif|mono`, `--fw-*`, `--opacity-*`, `--tracking-caps*`, `--duration-*`); Share-Reader über `--share-fw-*`/`--share-space-*`. Gegated: [css-token-literals.test.mjs](../../tests/unit/css-token-literals.test.mjs); Zeilenhöhe `--lh-*` ([line-height-scale.test.mjs](../../tests/unit/line-height-scale.test.mjs), Ratsche). Volltext: [DESIGN.md](grundlagen.md#token-pflicht-keine-ad-hoc-werte).
