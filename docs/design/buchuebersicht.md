# Kacheln der Buchübersicht

Teil von [DESIGN.md](../../DESIGN.md).

## Book-Overview-Tiles

**Use:** Default-Home beim Buchwechsel ([public/partials/bookoverview.html](../../public/partials/bookoverview.html)) — und, mit denselben Klassen, das Kapitel-Dashboard der Kapitel-Bewertung ([public/partials/kapitelreview-dashboard.html](../../public/partials/kapitelreview-dashboard.html)) sowie die „Meine Statistik"-Karte. Die Formatierer dahinter (`_fmtNum`, `_fmtNormseiten`, `tileFehlerLabel`, `tileInitials`) liegen darum geteilt in [public/js/cards/tile-format.js](../../public/js/cards/tile-format.js), nicht in `book-overview/`. Tile-Grid mit Inline-SVG-Visualisierungen (Sparkline, Donut, 7-Tage-Bars, Stacked-Bar, Sterne) — bewusst **kein Chart.js-Lazy-Load** (Tiles laden sofort, wenig Daten).

**Klassen** ([public/css/book-overview/base.css](../../public/css/book-overview/base.css)):
- `.book-overview .overview-grid` — `repeat(auto-fit, minmax(220px, 1fr))` + `grid-auto-flow: row dense` (verhindert Whitespace-Inseln bei `--hero`/`--medium`/`--wide`-Spans)
- `.overview-tile` — Basis-Tile, optional `.internal-link` für klickbar. Fläche ohne sichtbaren Rahmen (Rand transparent, Radius `lg`): die Übersicht ist ein Raster von Flächen, keine Kästen in der Karte; nur `--cta` zeigt die Kante.
- Spans: `.overview-tile--hero` (span 2), `.overview-tile--medium` (span 2), `.overview-tile--wide` (full-width). In der Buch-Übersicht hängt der 2er-Span an der **Grid-Breite** (`.overview-grid--cq`, Container-Query `overview-grid` ab 460 px, dort sind zwei Spuren sicher) — mit sichtbarem Seitenbaum kann das Grid einspaltig sein, und ein viewport-gesteuerter Span erzeugte dann eine implizite zweite Spur (horizontaler Scroll). Kapitel-Dashboard und „Meine Statistik" behalten den Viewport-Breakpoint (≥720px): in „Meine Statistik" sitzt eine Combobox im Grid, deren Dropdown ein Query-Container falsch positionieren würde.
- Tile-Innenleben: `.overview-tile-label` (Header), `.overview-hero-row`/`-num`/`-value`/`-unit`, `.overview-substats`/`-substat`, `.overview-sparkline`, `.overview-trend-meta`/`-pct` (`--up`/`--down`)
- 7-Tage-Bars: `.overview-bars7` + `-col`/`-track`/`-fill` (`--pos`/`--neg`)/`-label`, `.overview-bars7-total`
- **Sparkline** (Zeichen-Verlauf, Kapitel-Entwicklung): `@include tile-sparkline` in einem `x-data="{ spark: () => … }"`, Geometrie + Hover-Spalten nur aus [cards/sparkline.js](../../public/js/cards/sparkline.js) (Kalenderachse), die Karte liefert Punkte, Label und Farbe. Zuwachs-Text nur über `_fmtDeltaChars`/`_fmtDeltaPct` (tile-format.js): ohne Änderung «unverändert», unter 1 % eine Nachkommastelle. Gegated: [sparkline-single-place.test.mjs](../../tests/unit/sparkline-single-place.test.mjs).
- **Gestapelter Balken mit Legende** (Szenen-Wertung, Plot-/Ideen-Stufen, Bearbeitungsstand): `@include tile-stacked-bar` in einem `x-data="{ segs: () => … }"`, Segmente nur aus [cards/stacked-bar.js](../../public/js/cards/stacked-bar.js); Legende «Zahl Label», Tooltip je Segment.
- **Balken um den Median** (`.overview-chapter-bar-track--diverge`: Verteilung, Befunde, Lektoratszeit, Längenverteilung im Buchorganizer): Zeilen nur aus `divergingRows` ([cards/diverging.js](../../public/js/cards/diverging.js), Log-Skala). Ohne aussagekräftigen Median (`showMedian`) weder Balken noch Prozent.
- Donut: `.overview-donut-row` + `.overview-donut` + `-text`/`-meta`
- Heute-Ring: `.overview-today-ring` (Modifier `--reached` flippt Stroke auf success-Farbe und pulsiert beim Übergang dreimal per `overviewTodayPulse`; **kein Dauerpuls** — eine endlose `stroke-opacity`-Animation zeichnet jeden Frame das ganze Dokument neu und verdoppelte die Tipp-Latenz im Notebook-Editor auf grossen Abschnitten). Respektiert `prefers-reduced-motion`. Bei 0 % bleibt der Bogen weg (`x-show`, alle Donuts): mit runder Kappe malt auch eine Strichlänge 0 einen Punkt. Liegt der Vergleichsstand vor gestern, steht „≈ seit …" darunter (wie im Kopf). Math via `overviewTodayRing()` in [public/js/book-overview.js](../../public/js/book-overview.js).
- Streak-Heatmap: `.overview-streak-grid` (53 Spalten × 7 Reihen, GitHub-Stil) + `.overview-streak-week` (`display: contents` als logische Wochen-Gruppe) + `.overview-streak-cell--lvl0..4` (`color-mix(--color-accent, --color-bg)`-Stufen), `--empty` (visibility hidden für Future-Cells), `--future` (opacity-Reduce). Plus `.overview-streak-meta` (Stats-Reihe), `.overview-streak-legend` (kleine Cells als Skala). Markup nur über `<!-- @include streak-heatmap -->` ([streak-heatmap.html](../../public/partials/streak-heatmap.html)), Raster und Achsen (`monthLabels`, `dayLabels`) aus [streak-grid.js](../../public/js/streak-grid.js)#`buildStreakGrid`; Konsumenten: Buch-Übersicht und Meine Statistik, je mit eigener Zellfarbe und eigenem Tooltip. Math via `overviewStreakHeatmap()` — Quartil-Bucketing der positiven Tagesdeltas, Streak bricht bei null/negativem Delta (heutiges Null-Delta zählt nicht als Bruch).
- Fehler-Bars: `.overview-error-bars` + `-bar-item`/`-head`/`-typ`/`-count`/`-track`/`-fill`
- Bewertung: `.overview-stars` mit `renderStars` (`.stars-rating`, wie auf den Bewertungs-Karten), `.overview-review-meta`/`-date`/`-trend`
- Figuren-Chips: `.overview-fig-row` + `-count`/`-count-unit`/`-chips`/`-chip`/`-name`/`-avatar` (Avatar-Farbe via `[data-idx="0|1|2"]`)
- Soundtrack-Liste: `.overview-song-list` + `-item`/`-dot` (Akzent-Punkt via `--card-accent`)/`-titel`/`-interpret`/`-count` (Top-Songs nach Häufigkeit, Math via `overviewTopSongs()`/`overviewSongsCount()` in [public/js/book-overview/songs.js](../../public/js/book-overview/songs.js))
- Fehler-Hinweis: `.status-banner--warn.overview-notice` (über dem Grid, `role="status"`) mit Retry-Button. Sichtbar via `overviewLoadErrors.length > 0`, wenn ein Endpoint auch nach Retry ausfiel. Verhindert, dass ein leeres Tile als „keine Daten" fehlgedeutet wird. Ein **403** ist kein Ladefehler (Leser ohne Editor-Recht sehen Figuren/Schauplätze/Szenen/Songs nicht): der Endpoint landet in `overviewForbidden`, das Tile bleibt aus, kein Banner. Die Fehlerliste wird bei jedem Load-Start geleert; ein ausgefallener Teil behält beim selben Buch seinen letzten Stand ([apply-bundle.js](../../public/js/book-overview/apply-bundle.js)).
- Kennzahl mit Trendpfeil (`.overview-consistency-value` + `.mystats-trend`, «Meine Statistik»): Zahl und Pfeil sind eine Einheit, der Pfeil steht immer rechts neben der Zahl auf ihrer Grundlinie (`nowrap`). Fehlt der Platz, rückt die ganze Kennzahl in die nächste Rasterzeile (Mindestspalte 96px statt 72px) — nie nur der Pfeil. Regel in [components/my-stats.css](../../public/css/components/my-stats.css).
- Bezugs-Label: `.overview-tile-scope` im Tile-Header, wenn ein Tile andere Daten zählt als seine Nachbarn (Lektorat-Abdeckung „alle Benutzer", Lektoratszeit/Letzte Bewertung „nur deine").
- Stand-Hinweis: `.card-hint` unter der Hero-Zahl (`overviewSnapshotAsOf()`), solange der Live-Stand unvollständig ist und die Zahlen aus dem letzten Snapshot kommen. Live gilt nur, wenn **jeder** Abschnitt des Buchs einen Schätzwert hat (`completeLiveBookStats`).
- Werkzeug-Kachel ([bookoverview-tools.html](../../public/partials/bookoverview-tools.html), [book-overview/tools.js](../../public/js/book-overview/tools.js), CSS [book-overview/tools.css](../../public/css/book-overview/tools.css)): erstes Tile, `--wide`, zeigt **dieselben** Karten wie die Command-Palette (`featureCtx()` + `visiblePaletteFeatures`, ohne Übersicht/Hilfe/Einstieg) nach Registry-Gruppen im Spaltensatz (`.overview-tools-groups`, `break-inside: avoid`), darüber «Zuletzt» (`recentFeatures`). Klappt über `collapsible` (x-model `overviewToolsOpen`); eingeklappt bleibt nur «Zuletzt» + «Alle N zeigen». Der Zustand ist persönlich und gespeichert (`app_users.overview_tools_collapsed`, über `pending-prefs.js`). Einträge `.overview-tool` eckig, die Markierung «braucht eine Komplettanalyse» ist `.dot` (`dependsOnKomplett` und `overviewNeedsAnalysis()`), Zahlen rechts nur aus schon geladenen Übersichtsdaten. Klicks darin zählen als Quelle `tools`.
- Leerzustand-CTA: `.overview-tile--cta` (gestrichelter Rahmen, erbt den Hover des klickbaren Tiles) + `.overview-cta-body`/`-text` (muted)/`-action` (Primary-Akzent). Ein **kombiniertes** Tile, wenn das Buch Seiten hat, aber Figuren/Schauplätze/Szenen noch fehlen (`overviewNeedsAnalysis()`), Klick startet die Komplettanalyse. Statt drei leerer Zählkacheln kommentarlos auszublenden. Entfällt, wenn diese Endpoints mit 403 antworteten (Leser) — ein CTA ohne ausführbare Aktion ist kein Leerzustand. Dasselbe gilt für das Wortschatz-Tile ohne Scan, wenn die Wortschatz-Karte nicht geöffnet werden darf.

**Ausgeschlossene Kapitel** (`excluded` im Baum, samt Unterkapiteln; Kaskade nur über [book/chapter-excluded.js](../../public/js/book/chapter-excluded.js), gegated: [chapter-excluded-single-place.test.mjs](../../tests/unit/chapter-excluded-single-place.test.mjs)) fehlen in Kapitel-Verteilung, Präsenz-Matrizen, Befund- und Lektoratszeit-Balken und in allen Medianen; die Kapitelzahl im Hero zählt sie mit. **Median 0:** die Divergenz-Balken skalieren dann nach Wert/Maximum und blenden das Δ%-Label aus.

**Präsenz-Matrizen:** Kopfzeile und Namensspalte bleiben beim Scrollen stehen. Je Matrix ein Tabstopp, Pfeiltasten, Home und End bewegen den Fokus ([grid-keys.js](../../public/js/cards/grid-keys.js)).

**Recht vor Klick:** führt ein Tile in eine andere Karte, ist es nur klickbar, wenn `overviewCanOpen(key)` die Karte zulässt; sonst bleibt es reine Anzeige. Enthält das Tile weitere Klickziele oder eine Liste, ist es kein `.internal-link`, sondern `--area-click` mit dem Titel-Knopf aus [tile-open-title.html](../../public/partials/tile-open-title.html).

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

**Container-Query:** `.overview-tile` hat `container-type: inline-size`. Chapter-Row-Reflow (`@container (max-width: 380px)` in [public/css/book-overview/base.css](../../public/css/book-overview/base.css)) greift, falls ein Listen-Tile doch auf small fällt (Mobile/2-Spalten-Viewport), und bricht das 3-Spalten-Grid in einen Stack — keine zerquetschten Meta-Zellen.

---
