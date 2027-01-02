# Karten und Layout

Teil des UI-Pattern-Katalogs; Verzeichnis und Grundregeln: [DESIGN.md](../../DESIGN.md).

## Karten (`.card`)

**Use:** Hauptansicht im Buchscope (Figuren, Orte, Szenen, …).

**Regeln:**
- Wurzel `<div class="card card--<key>" x-data="xxxCard" x-show="$app.showXxxCard" x-cloak>`. **`card--<key>` Pflicht** — auch wenn die Karte den Akzent (noch) nicht visuell nutzt, hängt die `--card-accent`-Custom-Property dran und steht für künftige Anchor-Bar/Title-Underline/Severity-Marker bereit.
- **Animation: nur CSS (`cardFadeIn` aus [public/css/components/card-form.css](../../public/css/components/card-form/card-shell.css), 0.3s `--ease-out`).** Kein `x-transition` auf `.card` — translateY × scale konkurriert sichtbar bei grossen Karten (Szenen, Figuren), wirkt wabbelig. Neues Karten-Element nur `x-show="…" x-cloak`.
- **Fläche: flach + Akzent-Wash.** Kein Baseline-/Hover-Schatten auf `.card` — die Kante tragen Border (`--border-thin`) + 2px-Akzentband. Der Hintergrund ist ein hauchdünner Verlauf aus dem Karten-Akzent (`color-mix` 4% in `--color-surface`, läuft nach ~110px in die Surface aus). Hover verstärkt die Seiten-/Unterkanten Richtung Akzent (`border-inline-color`/`border-bottom-color` — nie der `border-color`-Shorthand, der würde das Akzentband umfärben).
- **Titel-Tintung:** `.card-title` zieht via `color-mix` 30% Richtung `--card-accent` (Fallback neutral). Kommt automatisch mit — pro Karte nichts deklarieren.
- Header: `.card-header` mit `.card-header--subline` für Buchtitel + Timestamp.
- Status-Hinweis: `.card-status` (Loading/Empty), `.card-status--error` für Fehler.
- Empty-State: `<div x-show="…" class="card-status" x-text="$app.t('common.noDataYet')"></div>`.

**Akzentfarbe pro Karte (Single-Source-of-Truth):**
- Hue-SSoT in [tokens/colors.css](../../public/css/tokens/colors.css): pro Karte **eine** Zeile `--card-accent-<key>: oklab(from #<light-hue> …)`. Dieselbe Formel gilt in beiden Themes; das Theme setzt nur die Regler `--accent-lift`/`--accent-chroma`/`--accent-floor` (Light neutral, Dark aufhellen + leicht entsättigen). OKLab statt OKLCH, weil fast graue Akzente dort keinen Farbton haben und ins Rötliche kippen.
- Mapping `.card--<key> { --card-accent: var(--card-accent-<key>); }` zentral in [public/css/card-accents.css](../../public/css/card-accents.css).
- Akzent als Schrift auf seiner eigenen Tönung: `color-mix(in srgb, var(--card-accent) var(--figpal-text-mix), var(--color-text))`, nie der blanke Akzent (hell bis 3:1 hinunter). Gegated: [css-rule-contrast.test.mjs](../../tests/unit/css-rule-contrast.test.mjs).
- `.card` rendert `--card-accent` automatisch als 2px Top-Border, Hintergrund-Wash und Titel-Tintung (Fallback neutral). Pro-Karten-CSS muss davon nichts selbst deklarieren — nur ergänzende Anwendungen (Anchor-Bar, Title-Underline) brauchen `var(--card-accent)`.
- Neue Karte: Nachbarzeile in `tokens/colors.css` kopieren und den Hex-Wert setzen, Mapping in `card-accents.css`, Klasse `card--<key>` am Wurzel-Div setzen.

**Eyebrow (optional, Editorial-Pattern):**
- Kleine, gesperrte Caps-Zeile über dem `.card-title` für Kontext-Label (Buchname, Sektion, Rubrik), wenn der Titel selbst die Funktion benennt.
- Markup: `.card-eyebrow` als erstes Element in `.card-header-titlebar`, danach `.card-title`. Column-Flex sorgt für visuelle Order.
- Use-Case: Titel = Funktion ("Übersicht", "Statistik", "Lektorat"), Eyebrow = Subjekt (Buchname). Vermeidet redundante Titel-Strings vom Typ "Übersicht: {name}".
- CSS in [public/css/components/card-form.css](../../public/css/components/card-form/card-shell.css), Konsumenten setzen nur Markup.

```html
<div class="card-header">
  <div class="card-header-titlebar">
    <span class="card-eyebrow" x-text="$app.selectedBookName"></span>
    <span class="card-title" x-text="$app.t('overview.title')"></span>
  </div>
  <div class="card-actions">…</div>
</div>
```

**Header-Action-Buttons — Vorbild ist die Notebook-Seitenansicht-Toolbar (SSoT):** Die Aktions-Icons im Karten-Header folgen exakt dem Cluster der Einzelseiten-Ansicht ([public/partials/editor-notebook.html](../../public/partials/editor-notebook.html), `.card-actions--grouped`). Konkret:
- **Container:** `.card-actions` (Gap `--space-6`), bei ≥2 semantischen Bündeln `.card-actions--grouped` + `.action-sep`. **Nie** Buttons direkt in `.card-header-aside` setzen — dessen Gap (`--space-14`) ist für Status-/Token-Cluster gedacht und reisst die Icons sichtbar weiter auseinander als auf allen anderen Karten.
- **Button-Klasse:** `icon-btn icon-btn--ghost` (transparent bis Hover, einheitliche 28×28-Chips). **Nicht** der umrandete `.icon-btn` (default/outlined) für Header-Cluster.
- **Aktiver Toggle** (Panel offen, Fullscreen ein): `:class="{ 'is-active': … }"` + `:aria-pressed` — nicht eine eigene `.primary`/`.active`-Klasse.
- **Reihenfolge im Board-Kopf** (Plot, Ideen, Recherche, Motiv): Rückgängig/Wiederholen · Fachaktionen · Chat · Vollbild zuletzt. Gegated: [view-menu-consistency.test.mjs](../../tests/unit/view-menu-consistency.test.mjs).
- **Schliessen im Cluster:** liegt der Close-Button mit weiteren Aktionen in derselben `.card-actions`-Reihe, ist er ebenfalls `icon-btn icon-btn--ghost` mit `#x`-Sprite (nicht der abgesetzte `.btn-card-close`, der nur für den Header-Close hinter der `.card-actions`-Reihe gilt — siehe [Action-Icon-Library](icons.md#action-icon-library-verbindlich) „Schliessen"). `.btn-card-close` trägt dieselbe Ghost-Optik (28×28, `--icon-ghost-fill`, `--color-text`), damit er neben den Aktions-Icons gleich gross und gleich gewichtet steht; eigen sind nur Abstand und Position.
- **Schliessen-× nur an Neben-Karten.** Eine Karte, die als `aside-split-aside` mit eigenem Offen-Zustand **neben** einem Hauptinhalt steht (Abschnitts-Chat, Ideen, Referenz neben dem Editor; Plot-, Ideen-, Recherche-Chat neben ihrem Board), trägt `.btn-card-close` hinter `.card-actions`. **Hauptkarten tragen kein ×** — sie schliessen über ihren Eintrag in der Navigation bzw. die Kachel (dort ist das Öffnen, dort das Schliessen). Ausnahmen mit Grund (Teilen-Karte: × kehrt zum Ausgangs-Abschnitt zurück; Onboarding: × blendet dauerhaft aus) stehen in [card-head-single-place.test.mjs](../../tests/unit/card-head-single-place.test.mjs). Die drei Leisten neben dem Editor schliessen über `$app.closeAside()`. Der Close-Handler ruft nie `$app.toggleXxxCard()`: bei Karten mit `onReclick: 'refresh'` deutet der Toggle den zweiten Aufruf als Neuladen, das × liesse die Karte offen.
- **Untertitel** unter dem Titel ist immer `.card-subline` in der `.card-header-titlebar` (keine `.card-subtitle`, kein Untertitel neben dem Titel im flachen Kopf). **Eyebrow** = Buchname bei jeder buchbezogenen Karte. Die Leisten neben dem Editor nennen dort ihren Ort: Abschnitt (Chat, Ideen, Referenz, Kontinuität), Kapitel (Kapitel-Ideen) oder Buch (Ablage, Abschnitt daneben); gegated in [card-head-single-place.test.mjs](../../tests/unit/card-head-single-place.test.mjs).
- **Mobile (`≤700px`):** Header mit `.card-header-titlebar` bleibt eine **Zeile** — die Aktionen (`.card-actions` / `.card-header-aside`) bleiben oben rechts verankert, die Titelspalte schrumpft und der Titel bricht bei Bedarf um (nicht die Icons in eine eigene Zeile drücken). Geregelt zentral über `.card-header:has(.card-header-titlebar)` in [card-form.css](../../public/css/components/card-form/card-shell.css) — pro Karte nichts deklarieren. Reine Text-Button-Leisten **ohne** Titelspalte (`.card-header > .card-actions`, z.B. Admin) sind ausgenommen und behalten den Full-Width-Stack.

Referenz-Cluster: [public/partials/recherche.html](../../public/partials/recherche.html) (Chat / Vollbild als Ghost-Paar).

---

## Karten-Innenraum

**Use:** alles, was INNERHALB einer `.card` liegt. `.card` selbst regelt Rahmen, Akzent und Kopfzeile ([Karten](#karten-card)) — hier steht, wie der Inhalt darunter organisiert ist. CSS: [components/card-form/card-blocks.css](../../public/css/components/card-form/card-blocks.css).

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
| `x-job-progress` (Element leer) | laufender Job in einer `.card`: 3 px hoher Balken an ihrer Oberkante, als Hintergrund gemalt (`--job-progress`, `data-job-running`, [card-shell.css](../../public/css/components/card-form/card-shell.css)); das Element selbst zeigt erst nach dem Lauf die Statuszeile. Ausserhalb einer Karte (Status-Panel der Komplettanalyse) Balken, Status und der umrandete Knopf «Abbrechen» mit Stopp-Quadrat (`square`, gefüllt: leer neben Text liest es sich als Checkbox; nicht Ghost: auf Touch fehlt der Hover) als Block. Gegated: [job-progress-single-place.test.mjs](../../tests/unit/job-progress-single-place.test.mjs), [job-progress-cancel.spec.js](../../tests/e2e-app/job-progress-cancel.spec.js) | — |
| `.filter-bar` | Listenfilter (siehe [Filter-Bar](listen-tabellen.md#filter-bar-listenfilter)) | `--inline` |
| `.card-edit-panel` | gerahmter Anlegen-/Bearbeiten-Block über einer Katalog-Liste (Akzentleiste links) — Schauplätze, Quellen, Weltfakten | — |

**`.card-hint` vs. `.muted-msg`:** der Hinweis **erklärt** und steht dauerhaft unter seinem Element; die Meldung **berichtet einen Zustand** („keine Einträge", „zuletzt geprüft am …") und erscheint an der Stelle des fehlenden Inhalts.

**`.card-section-title` vs. `.section-heading`:** die Caps-Zeile ordnet ein (Rubrik, gesperrt, `--font-size-xs`), `.section-heading` ([analysis/analysis.css](../../public/css/analysis/analysis.css)) ist ein Serif-Zwischentitel im Fliesstext. Zwei Dinge, beide legitim — nicht zusammenlegen.

### Regeln

1. **Ein Hinweistext bringt keinen Abstand mit** (`margin: 0`). Der Abstand kommt aus dem Fluss. Wer einen `margin-bottom` an einen Hinweis schreibt, baut die Drift neu. Den Fluss regelt `card-blocks.css`: Einleitung direkt in der Karte (`.card > .card-hint`) hat `--card-gap-section` zum nächsten Block, eine Notiz im Formular (`.card-form-field-note`/`.card-form-hint`) `--card-gap-tight` zur nächsten Zeile und zum Knopf darüber.
2. **Kein feature-eigener Nachbau.** `.motiv-hint`, `.xyz-section-head`, `.abc-intro` sind der Anti-Pattern-Name. Braucht die Karte eine Abweichung, trägt die Feature-Klasse **nur die Abweichung** neben der generischen — Muster: `.settings-section > .card-section-title { margin-bottom: var(--card-gap-section); }`, `.card-empty-hint { max-width: 32em; }`.
3. **Toolbars: eigene horizontale Geometrie ja, eigener vertikaler Abstand nein.** `.card-toolbar` ist der Regelfall; `.organizer-toolbar` (nowrap) und `.motiv-toolbar` (Gruppen) weichen horizontal ab, tragen aber dieselbe `--card-gap-section` nach unten und **keinen** Abstand nach oben — den liefert die Kopfzeile.
4. **Abstände kommen aus der Token-Skala**, nie als roher `rem`-/`px`-Wert. Gegated durch [tests/unit/spacing-scale.test.mjs](../../tests/unit/spacing-scale.test.mjs) (Ratsche mit Allowlist, Muster von `loc-limits`). `em` ist ausgenommen — es ist schriftgrössen-relativ und damit eine andere, bewusste Aussage.
   **Mindestabstand 4 px** zwischen umrandeten Bedienelementen, Beschriftung und Feld, Hinweis und nächstem Block (Regelfall zwischen Bedienelementen: `--space-sm`). Ausgenommen sind Segment-Gruppen. Gegated am gerenderten Bild: Karten-Rundgang in [smoke.spec.js](../../tests/e2e-app/smoke.spec.js) mit [_helpers/element-spacing.js](../../tests/e2e-app/_helpers/element-spacing.js), jede Karte samt Reitern.
5. **Ein globaler Klassenname hat einen eindeutigen Besitzer.** `.card-status`, `.muted-msg`, `.progress-bar*`, `.filter-bar*` und `.stale-cleanup-row` leben in `card-blocks.css` — nicht in der Feature-Datei, die sie zufällig zuerst brauchte. Sonst hängt die Darstellung an der Ladereihenfolge zweier unbeteiligter Dateien (gleiche Begründung wie [status-msg.css](../../public/css/components/status-msg.css)).

---

## Card-Status / Loading / Empty / Error

| Zustand        | Klasse               | Inhalt |
|----------------|----------------------|--------|
| Laufender Vorgang (KI-Job, Suche, Upload) | `.card-status` | i18n-Status mit eigenem Verb + optional `.progress-bar-wrap` darüber |
| Daten laden    | `x-skeleton`         | kein Text — siehe [Skeleton-Loader](#skeleton-loader) |
| Vorgang fertig / nichts gefunden nach einem Lauf | `.card-status` | z. B. „alle Vorschläge übernommen", „keine Konflikte" |
| Leer           | `.card-empty` / `.muted-msg` | siehe [Leerzustand](rueckmeldungen.md#leerzustand) |
| Error          | `.card-status--error`| Fehlermeldung als i18n-Key |

`.card-status` berichtet einen **Vorgang** (lädt, fertig, Fehler); eine leere Liste ist kein Vorgang und läuft über den Leerzustand. Niemals reine `<div>`s mit Inline-Text dafür.

---

## Layout-Pattern: List-Header (`.list-header`)

**Use:** Header-Zeile innerhalb einer Karte oder Sektion, die Titel + Aktionen horizontal anordnet und auf Mobile auf Spalte umbricht.

**Markup:**
```html
<div class="list-header">
  <h3 class="history-heading" x-text="$app.t('bereich.title')"></h3>
  <div class="card-actions">…</div>
</div>
```

Flex-Zeile mit `align-items: center` und `gap: var(--space-sm)`; CSS in [public/css/layout/utilities.css](../../public/css/layout/utilities.css). Mobile (≤600 px) bricht automatisch auf Spalte (`flex-direction: column; align-items: flex-start`).

**Wichtig:** Bestehende Sub-Header-Klassen (z. B. `.figur-lookup-header`) haben kontextspezifische Sonderlogik (Margins, Borders, Padding) und bleiben unverändert; die Util-Klasse ist Default für **neue** Header-Zeilen.

---

## Skeleton-Loader

**Use:** Während Daten laden — verhindert CLS (Layout-Shift), zeigt Strukturhinweis.

**Listen und Kachel-Raster** — ausschliesslich über die Direktive `x-skeleton` ([skeleton.js](../../public/js/skeleton.js)); sie rendert Zeilen bzw. Kacheln selbst, das Element bleibt leer:
```html
<!-- Liste: n Zeilen (Anker/Titel/Meta), Karten-Akzent optional -->
<div x-show="cardLoading && items.length === 0" x-skeleton="6" class="entity-list--accented" x-cloak></div>
<!-- Kachel-Raster: n .overview-tile-Platzhalter als Grid-Items des umgebenden .overview-grid -->
<div x-show="cardLoading && !kdHeat" x-skeleton.tiles="3"></div>
```
- **Wann:** solange der erste Datensatz unterwegs ist (`… && liste leer`), nicht bei jedem Nachladen über vorhandenem Inhalt.
- **Flag:** immer `cardLoading` aus `setupCardLifecycle` (vom Helper gesetzt, solange Einblenden/Buchwechsel/Refresh laden — [docs/state-modell.md](../state-modell.md)); kein eigenes `xxxLoading` fürs Laden der Liste daneben. Job-Flags (`figurenLoading`, `kontinuitaetLoading`: ein KI-Lauf ist aktiv) sind etwas anderes und bleiben — das Skelett darf sie zusätzlich lesen, wenn ein Lauf ohne Ergebnis Platzhalter zeigen soll.
- **Leerzustand wartet:** der `.card-empty` daneben trägt `&& !cardLoading && !cardLoadFailed` (bzw. das Fetch-Flag), sonst blitzt „noch nichts da" samt CTA auf, solange der Fetch läuft.
- **Mehrere Antworten, ein Inhalt:** hängen Spalten oder Werte an mehreren Requests, wartet der Inhalt auf alle (Bereit-Methode der Karte, ein `<template x-if>` um Hinweise und Tabelle; Muster `figurenAlterBereit` in [figuren-tab-daten.js](../../public/js/book/figuren-tab-daten.js)). Ein gescheiterter Request zählt als beantwortet. **Why:** eine Spalte, die nach dem ersten Bild dazukommt, verteilt die ganze Tabelle neu.
- **Jedes Daten-Laden, nicht nur Listen:** Formulare (Einstellungen, Admin-Reiter), Popover-Listen (Querverweis-/Zitat-Suche, Verknüpfen-Picker), Detail-Listen (Fundstellen), Bucheditor-Stream — das Skelett steht an der Stelle des Inhalts. **Kein Lade-Text** („Wird geladen …", „X wird geladen …"); die Anzahl Zeilen folgt grob dem erwarteten Inhalt (Popover 3, Liste 4–6, Stream 8). `role="status"` + `aria-label` (`common.loading`) setzt die Direktive.
- **Verzögert sichtbar:** Zeilen und Kacheln blenden erst nach 150 ms ein (`skeleton-appear` in [entity-list.css](../../public/css/entities/entity-list.css)); der Platz steht ab dem ersten Frame. Ein schneller Ladevorgang (lokal, Cache) ist fertig, bevor das Skelett erscheint, statt es für ein, zwei Frames aufblitzen zu lassen. Keine eigene Verzögerung je Karte daneben.
- **«Mehr laden»-Knopf:** festes Label + `<span class="spinner" x-show="loadingMore">` davor, `:disabled`/`:aria-busy` — das Label wechselt nicht auf „Lädt …".
- **Kein Daten-Laden** und deshalb Text mit eigenem Verb: laufende Vorgänge (KI-Job-Status, „Suche läuft …", „KI sucht …", Uploads, Vergleich berechnen).
- Gegated: [skeleton-single-place.test.mjs](../../tests/unit/skeleton-single-place.test.mjs) — kein handgeschriebenes `.entity-skeleton-row`/`.skeleton-tile` in Partials, kein `x-text` mit `common.loading`/`*.loading`-Key ausserhalb der benannten Vorgänge.

**Chat** (mehrzeiliges Schimmer-Pattern):
- `.chat-skeleton-wrapper` + `.chat-skeleton-line`
- Animation `@keyframes skeleton-shimmer` in [public/css/chat.css](../../public/css/chat.css).

**Seiteninhalt** (Notebook-Editor Read-Modus, Prosa-Schimmer): `.page-content-skeleton` + n× `.page-content-skeleton__line` (`x-for="i in 8"`). Sitzt anstelle der `.page-content-view`, solange `pageContentLoading && !renderedPageHtml` — verhindert die blanke Fläche bei langsamem Netz / kaltem SW-Cache (ein langsamer Seiten-Load liest sonst wie „Inhalt weg"). An dieselbe Lesebreite ausgerichtet. CSS: [page/page-content-skeleton.css](../../public/css/page/page-content-skeleton.css).

Kein Skeleton ohne Shimmer-Animation. CSS-File-Referenzen: [entity-list.css](../../public/css/entities/entity-list.css) (Zeilen + Kacheln), [chat.css](../../public/css/chat.css), [page-content-skeleton.css](../../public/css/page/page-content-skeleton.css).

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

`.card-toolbar` ([card-form/card-shell.css](../../public/css/components/card-form/card-shell.css)) setzt Flex + `flex-wrap` + `gap: --space-sm` + `align-items: center` + `margin-bottom: --card-gap-section` und richtet enthaltene `.btn-compact` inkl. `1em`-Icon aus. **Kein Nachbau pro Karte** — die Zeile mischt Buttons mit Compact-Controls, deren gemeinsame Mittellinie an genau diesen Werten hängt.

**Nicht darauf umstellen:** Toolbars mit bewusst eigener Geometrie — `.organizer-toolbar` (`nowrap`), `.figuren-graph-toolbar` (`space-between`), `.motiv-toolbar` (`padding` statt `margin`), `.page-editor-toolbar`/`.edit-bubble-toolbar` (Editor-Chrome).

**Mobile:** karten-eigene Abweichungen über die Akzent-Klasse der Karte scopen (`.card--sources .card-toolbar .btn-compact { width: 100% }`), nicht durch eine zweite Toolbar-Klasse.

**Konsumenten:** [sources.html](../../public/partials/sources.html), [recherche.html](../../public/partials/recherche.html).

---

## Heading-Hierarchie in Karten

- `.card-title` — Karten-Titel (Header, h2-Niveau)
- `.card-subline` — Untertitel mit Timestamp/Save-Indicator
- `.section-heading` — Sub-Sektion innerhalb generierter Outputs (h3-Niveau)
- `.section-heading-sub` — Sub-Section innerhalb `.section-heading` (h4-Niveau, kleiner, weniger Abstand). Anlegen, sobald gebraucht — kein eigenes `.xxx-subheading` pro Karte.

Kein `<h3>`/`<h4>` innerhalb von Karten ohne diese Klassen — sonst kollidiert es mit globaler Heading-Cascade.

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
