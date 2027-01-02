# Grafiken

Teil des UI-Pattern-Katalogs; Verzeichnis und Grundregeln: [DESIGN.md](../../DESIGN.md).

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

CSS: [public/css/analysis/heatmap.css](../../public/css/analysis/heatmap.css). Regeln:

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

CSS: [public/css/analysis/wortschatz.css](../../public/css/analysis/wortschatz.css). Regeln:

- **Feste Zeichenfläche, per `viewBox` skaliert** (`aspect-ratio`). Ein Neulauf des Layouts bei jedem Resize würde die Wolke jedes Mal neu anordnen.
- **Farbe über `color-mix` mit `var(--card-accent)` und einer Gewichts-Property** — die Wolke muss in Light und Dark tragen, feste Hex-Werte scheiden aus.
- **Deterministisch** (fixer `random()`, indexbasierte Rotation): dieselbe Analyse muss dasselbe Bild ergeben, sonst sind zwei Läufe nicht vergleichbar.
- Schmal (≤ 640 px) scrollt der Kasten horizontal, statt die Wörter auf Unlesbarkeit zu schrumpfen.
- Die Lib lädt lazy (`loadWordCloud()` in [lazy-libs.js](../../public/js/lazy-libs.js)) und **nur**, wenn der Reiter offen ist — der Layout-Lauf misst jedes Wort einzeln auf einem Canvas.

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

CSS: [public/css/components/my-stats.css](../../public/css/components/my-stats.css). Segment 1 = `var(--color-accent)`, Segment 2 = `color-mix(accent 35% bg)`; Prozente sind die einzige Datenquelle (Frontend clamped auf Summe 100).

---

## Heatmap-Visualisierung

**Use:** Tabellarische Datenintensitäts-Darstellung (Stil-Heatmap, Fehler-Heatmap, Motiv-Kapitel-Verlaufsband).

**Klassen** [public/css/analysis/heatmap.css](../../public/css/analysis/heatmap.css):
- `.heatmap-wrap` — Container
- `.heatmap-legend` — Skala oberhalb
- `.heatmap-scroll` — horizontaler Scroll-Container
- `.heatmap-table` — Tabelle mit sticky `thead`
- `.heatmap-rowhead` — sticky linke Spalte
- `.heatmap-cell--tinted` (grün→rot über `--heatmap-t`, Teilabdeckung blasst über `--heatmap-opacity` nur den Hintergrund ab, nie die Zahl) / `--primary` (richtungslose Metrik); beide gedeckelt über `--heatmap-fill-*` je Theme, damit die Zahl ≥ 4.5:1 bleibt — `--heatmap-t` läuft immer 0–100 %, kein eigener Deckel in Karte oder JS / `--neutral` / `--lowdata` (zu wenig Text für einen Vergleich: graue Zahl, keine Farbe) / `--empty` (ungeprüft, schraffiert)
- `.heatmap-cell--clickable` / `--active` — interaktiv
- `.heatmap-total-row` — Summenzeile im `<tfoot>` (Fehler-Heatmap: ganzes Buch)

**Zellen werden vorberechnet, nicht im Template gerechnet:** eine pure `build…Rows`-Funktion ([fehler-heatmap.js](../../public/js/book/fehler-heatmap.js)#`buildFehlerRows`, [stil-heatmap.js](../../public/js/book/stil-heatmap.js)#`buildStilRows`) liefert pro Zelle Text, Klasse, CSS-Variablen und Klickbarkeit; die Karte memoisiert sie über Datenstand + Locale. Die Min/Max-Skala ist eine Eigenschaft der ganzen Spalte — pro Zelle gerechnet wird ein Render O(Kapitel²). Kapitel unter `HEATMAP_MIN_WORDS` bleiben aus der Skala (`--lowdata`), ausser weniger als zwei Kapitel erreichen die Schwelle.

**Cluster-Header** (Fehler-Heatmap, > 10 Spalten): zweistufiger `<thead>`. Erste Zeile `.heatmap-cluster-row` rendert pro Cluster ein `<th class="heatmap-cluster-head" :colspan="N">` mit Cluster-Label (uppercase, klein, getrackt). Zweite Zeile rendert pro Typ ein `<th>` mit Typ-Label. Spalten an Cluster-Grenzen tragen `.heatmap-cluster-start` (linker Border in Typen-Reihe, Body **und** Summenzeile) — Trennlinie zwischen Clustern. SSoT: `FEHLER_CLUSTERS`-Array in [public/js/book/fehler-heatmap.js](../../public/js/book/fehler-heatmap.js); Reihenfolge der Spalten = Reihenfolge im Cluster-Array. `fehlerHeatmapIsClusterStart(idx)` liefert die Trennlinien-Klasse.

**Detail-Drawer** unter Tabelle: `.heatmap-detail` mit `.heatmap-detail-list`/`-page`/`-token-groups`. Klick auf eine Zelle klappt ihn auf; die Zelle trägt dann `.heatmap-cell--active`. **`--clickable` und der Klick-Handler hängen am selben Prädikat** — eine Zelle ohne auflösbaren Inhalt bekommt weder Klick-Cursor noch Tab-Stopp, sonst verspricht die Optik mehr, als der Klick einlöst. Für die Tastatur reicht `.internal-link` (globale Delegation), kein eigenes `tabindex`/`keydown` pro Zelle. Nutzer: Fehler-Heatmap (Befunde je Kapitel × Fehlertyp), Motiv-Verlaufsband (Fundstellen je Motiv × Kapitel).

**Mode-Toggle innerhalb Heatmaps:** `.tabs` + `.tabs-btn` + `--active`. Identisch zur generischen Tabs-Sektion oben — kein eigenes Heatmap-Pattern, einfach `.tabs` wiederverwenden.

---

## Jahr×Monat-Heatmap

**Use:** Jahre als Zeilen × 12 Monate + Jahres-Spalte, Dichte nach einer Monats-Kennzahl (Tagebuch-Eintragszahl) und darüber ein Status je Zeitraum (Rückblick vorhanden/veraltet). Zwei Konsumenten: **Rückblick-Karte** (Kalender der Leiste, interaktiv) und **Buch-Übersicht** (Rückblick-Abdeckungs-Tile); die Verlauf-Matrix der Rückblick-Karte nutzt nur die Stufen-Zellen.

**Zwei Aussagen, zwei Farbsysteme:** Dichte in einer neutralen Stufenfarbe (`--ymheat-level`, Default Textfarbe → Grau; Level 0 = hohle Zelle), der Status als volle Akzentfläche mit Häkchen (`--has`) bzw. «!» und gestricheltem Warnrahmen (`--stale`). Der Status schlägt die Stufe. **Why:** liegen Dichte und Status in derselben Farbe, verschwindet der Status auf dichten Zellen; im Darkmode liegen aufgehellter Karten-Akzent, Warnfarbe und eine dichte Akzent-Stufe zudem so nah, dass nur die Form (Fläche, Häkchen, «!», Strichelung) trennt.

**Klassen** [public/css/components/year-month-heatmap.css](../../public/css/components/year-month-heatmap.css) (`@layer components`):
- `.ymheat` — Wrapper, `container-type: inline-size` (self-containing → `@container`-Breakpoints greifen in jedem Slot). Akzent über `--ymheat-accent` (Default `var(--color-accent)`; Konsument setzt ggf. die Karten-Hue). Höhe via `--ymheat-max` (Default `320px`).
- `.ymheat-scroll` / `.ymheat-grid` / `.ymheat-row` / `.ymheat-row--head` (sticky Monats-Kopf) / `.ymheat-corner` / `.ymheat-month-label`
- `.ymheat-summary` — Zählzeile über dem Raster («18 von 203 Monaten mit Rückblick», `monthsWithRueckblick`/`monthsWithEntries` aus `buildYmHeatRows`).
- `.ymheat-gap` — eine Zeile für eine leere Spanne von mehr als drei Jahren («keine Einträge»; Zeile mit `gap: { from, to }` und leeren `cells`). **Why:** ein vertipptes Jahr im Namen eines Abschnitts zöge das Raster sonst auf Hunderte leerer Zeilen.
- `.ymheat-year` (+ `--active`) — Jahres-Label links, reiner Text; gewählt wird das Jahr über seine Zelle.
- `.ymheat-cell` — Zelle (Monat, mit `--year` die Jahres-Spalte; Kopf `.ymheat-month-label--year`). `--lvl0..4` (Dichte, neutrale Stufen), `--has` (Akzentfläche + Häkchen), `--stale` (dazu «!» + gestrichelter Warnrahmen — `stale` aus der Coverage), `--current` (Strich unter der Zelle = aktueller Monat, TZ-aware), `--active` (Auswahl-Ring rundum), `:disabled` (leere Zellen — nur der interaktive Konsument setzt es). Klassen ausschliesslich über `ymHeatCellClass(cell, activeKey?)`.
- `.ymheat-legend` / `.ymheat-legend-label` — Skala + Marker-Legende (kleine `.ymheat-cell`-Swatches).

**Math:** [public/js/book/ymheatmap.js](../../public/js/book/ymheatmap.js) — `buildYmHeatRows(coverage)` baut die Zeilen aus der serverseitigen Rückblick-Coverage (`GET /history/rueckblick-coverage`), je Zeile `cells` = 12 Monate + `yearCell` in derselben Form (`:key` ist `yearKey`); darunter `quartileLevelFor(counts)` (Quartil-Bucketing der positiven Monatswerte → Level 0..4, analog `overviewStreakHeatmap`) + `currentMonthKey()` (aktueller Monat `YYYY-MM`, TZ-aware). Beide Konsumenten (`rueckblickCalendar` in [rueckblick-calendar.js](../../public/js/book/rueckblick-calendar.js), `_computeRueckblickHeatmap` in [book-overview/diary.js](../../public/js/book-overview/diary.js)) rufen `buildYmHeatRows` auf derselben Coverage — sie zählen und färben darum identisch. Test: [tests/unit/ymheatmap.test.mjs](../../tests/unit/ymheatmap.test.mjs), [tests/unit/rueckblick-heatmap.test.mjs](../../tests/unit/rueckblick-heatmap.test.mjs).

**A11y:** Jede Zell- und Jahres-`<button>` trägt neben `:data-tip` ein `:aria-label` mit derselben beschreibenden Zeichenkette — sonst haben die textlosen Monatszellen keinen zugänglichen Namen.

---

## Zeitgrafik (Ereignisse)

**Use:** die datierten Ereignisse eines Buchs als Übersicht über der Ereignis-Liste, in zwei Ansichten desselben gefilterten Bestands (Umschalter `.tabs`, gemerkt je Gerät). Ein Punkt wählt aus und lässt die Grafik stehen; der separate Knopf «In Liste zeigen» führt zum Listeneintrag. Die Liste bleibt der Detail-Leser.

| Ansicht | Waagrecht | Senkrecht | Beantwortet |
|---|---|---|---|
| **Figurenspuren** ([spuren.js](../../public/js/cards/ereignisse/spuren.js)) | Reihenfolge der Ereignisse, eine Spalte je Ereignis | Figuren, unter dem Kapitel ihres ersten Auftritts | Wer erlebt was gemeinsam, wer verschwindet wann |
| **Ereigniszeit und Textstellen** ([erzaehlt.js](../../public/js/cards/ereignisse/erzaehlt.js)) | Verknüpfte Textstelle, Breite nach Umfang | Zeit des Ereignisses, später = oben | Wo Ereignisse belegt sind; Hinweise auf mögliche Rückblenden und Wiederholungen |

**Aufbau:** beide Module sind reine Geometrie in px und liefern **dieselbe Form** (`bands`, `labels`, `lines`, `grid`, `items` mit `dots`/`link`/`links`/`bars`); [pack.js](../../public/js/cards/ereignisse/pack.js) stapelt dichte Punkte ohne Überlappung, [zeichnen.js](../../public/js/cards/ereignisse/zeichnen.js) zeichnet in einem Zug direkt ins DOM, [grafik.js](../../public/js/cards/ereignisse/grafik.js) trägt Zustand und Bedienung, [zeit.js](../../public/js/cards/ereignisse/zeit.js) die zeitliche Ordnung. Rein DOM/CSS, kein Vendor-Lib.

**Regeln:**
- **Kein Ereignis fällt weg.** Jedes hat seine eigene Spalte, auch ohne Datum (Gruppe «ohne Datum») und ohne gezeigte Figur (Zeile «übrige»). Was eine Ansicht nicht zeigen kann (keine Textstelle), nennt sie als Zahl darunter.
- **Figuren nach Kapitel:** Gruppen aus [chapter-groups.js](../../public/js/chapter-groups.js), aber nach dem ersten Auftritt statt mit «Mehrere Kapitel» (dort stünde fast jede Figur). Das Kapitel kommt aus dem Figuren-Katalog, nicht aus den gefilterten Ereignissen. Zwischenköpfe nur bei mindestens zwei Gruppen; im Kapitel führt, wer die meisten Ereignisse hat.
- **Jeder Punkt ist eindeutig treffbar:** x bleibt die fachliche Position, dichte Punkte werden vertikal innerhalb ihrer Spur bzw. Zeitgruppe auf Unterzeilen gelegt; Jahreslinien der zweiten Ansicht folgen monoton der gestapelten Abbildung. Jeder Punkt hat eine unsichtbare, sich nicht überlappende 24-px-Trefferfläche. Neuzeichnen erhält den Tastaturfokus.
- **Unsicherheit ist sichtbar:** geschätztes Datum = hohler Punkt; nur das Jahr bekannt = gestrichelter Rand und Balken über das Jahr, sobald ein Jahr hoch genug ist. Fehlt der Monat, ist der Platz im Jahr geschätzt (Jahreszeit im Wortlaut, sonst letzter Monat davor im selben Kapitel).
- **Ausreisser und volle Achse:** liegen 90 % der Ereignisse in höchstens einem Drittel der Zeitspanne, zeigt die Standardansicht diesen Teil, der Rest steht in «vor …» / «nach …». «Volle Zeitachse anzeigen» löst diese Sammelzeilen auf.
- **Belegstelle ≠ Vorkommen:** `page_ids` sind Beleganker und trennen Geschehen nicht von Erwähnung oder Erinnerung. Darum lautet die Ansicht «Ereigniszeit und Textstellen», und die Hinweise nennen Rückblenden nur als Möglichkeit.
- **Farbe = sechs Gruppen** (`eventGruppe` in [subtyp.js](../../public/js/cards/ereignisse/subtyp.js), Token `--event-group-*`, hell und dunkel getrennt geprüft auf Farbfehlsichtigkeit), nie die 25 Kategorien; die genaue Kategorie tragen Badge und Filter. Immer mit Legende.
- **Ein Ereignis = ein Knopf** (`.gz-ev`) mit allen seinen Punkten. Zeiger nur an den Punkten, sonst verdeckte die Hülle die Nachbarn. Ein Tab-Stopp für die Grafik, Pfeiltasten gehen weiter.
- Die Auswahl ist ein stabiler Schlüssel (`_selKey`: DB-ID, im Figuren-Fallback der Vergleichsschlüssel), nie der Listen-Index, sonst leuchtete nach einem Filterwechsel ein anderes Ereignis.
- Klick auf eine Jahreszahl schränkt Grafik und Liste auf das Jahr ein (Filter `jahrVon`/`jahrBis`, Chip mit × in der Filterleiste). Erstes und letztes Kalenderjahr behalten ihre Beschriftung, wenn sie in den sichtbaren Bereich passt; breite Jahresbänder beschriften am Bandanfang, Zeitspannen bis zwei Jahre zusätzlich monatsweise.

**Tests:** Geometrie [ereignisse-grafik.test.mjs](../../tests/unit/ereignisse-grafik.test.mjs), Bedienung [ereignisse-zoom.spec.js](../../tests/e2e-app/ereignisse-zoom.spec.js).

**Beispiele:** [public/partials/ereignisse.html](../../public/partials/ereignisse.html), [public/js/cards/ereignisse-card.js](../../public/js/cards/ereignisse-card.js)

---

## Graph-Tooltip (vis-network)

**Use:** Hover-Detailkarte über einem Graph-Canvas — Figuren-Graph (Figur/Beziehung) und Motiv-Konstellation (Motiv/Thema). **Nicht** `data-tip`: dort hängt der Tooltip an einem DOM-Element, hier an einem Knoten im Canvas, den nur vis-network kennt.

**Markup:** ein leeres `<div id="…-tooltip" class="graph-tooltip"></div>` im Graph-Wrapper. Der Wrapper braucht `position: relative` — er ist der Bezugsrahmen.

**Klassen** [components/graph-tooltip.css](../../public/css/components/graph-tooltip.css): `.graph-tooltip` (versteckt), `.visible` (eingeblendet), plus die Inhaltszeilen `strong` (Titel), `em` (Untertitel, muted), `p` (Fliesstext). Karten-eigene Zusatzzeilen bleiben in der Karten-CSS (z.B. `.motiv-tip-stats`).

**Verhalten:** `createGraphTooltip(container, tipEl)` aus [public/js/graph-kit.js](../../public/js/graph-kit.js) liefert `{ show(html, clientX, clientY), hide() }`. Die Klemmung an den Container-Rändern (inkl. Umklappen auf die andere Cursor-Seite) steckt in der reinen `clampTipPos` — **nicht pro Graph nachbauen**.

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

**Mechanik:** die Karte liefert `zoomGraph(faktor)` und `fitGraph()`; Zoom-Schritt `zoomNetwork` und Einpassen `fitNetwork` stehen in [graph-kit/viewport.js](../../public/js/graph-kit/viewport.js). `fitNetwork` hält oben `CONTROLS_STRIP` frei, damit nach dem Einpassen kein Knoten unter den Knöpfen liegt; was der Graph selbst am oberen Rand zeichnet (Kapitel-Kopfzeile), beginnt darunter.

**Vollbild:** geht die ganze Karte ins Vollbild (Motiv, Plot, Ideen), steht der Knopf im Kartenkopf, weil er für alle Ansichten der Karte gilt. Geht nur der Graph ins Vollbild (Figuren), steht er in der Graph-Steuerung.

**Nicht hierher:** die Mindmap der Figur-Werkstatt (jsMind). Sie reicht eingepasst bis an den Rand, darum steht ihre längere Werkzeugleiste in der Kopfzeile des Abschnitts.

**Optik:** nur [components/graph-controls.css](../../public/css/components/graph-controls.css).

---
