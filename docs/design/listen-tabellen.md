# Listen und Tabellen

Teil des UI-Pattern-Katalogs; Verzeichnis und Grundregeln: [DESIGN.md](../../DESIGN.md).

## Semantisches Treffer-Feedback

**Jede explizite Relevanz-/Belegbewertung eines semantischen Kandidaten** ([Gate](../../tests/unit/semantic-feedback-single-place.test.mjs)) ist `<span x-semantic-feedback="hit.feedback"></span>` ([public/js/semantic-feedback.js](../../public/js/semantic-feedback.js), CSS [components/semantic-feedback.css](../../public/css/components/semantic-feedback.css)). Element leer lassen; die Direktive erzeugt die beiden `.icon-btn icon-btn--ghost` mit `thumbs-up`/`thumbs-down`, `aria-pressed`, Fehlerzustand und markiert lernwertige unsichere Treffer. In dichten Listen zusätzlich `.hover-reveal` am Element (Zeile = `.hover-reveal-host`): Bewertetes, Bewertungs-Wunsch und Fehler bleiben dann sichtbar. Erneuter Klick nimmt das Label zurück (`1` relevant / `-1` irrelevant / `0` gelöscht). Buch und Metadaten kommen aus dem Treffer, nicht aus separat gepflegtem Karten-State. Das Event `semantic-feedback-changed` steht für fachliche Folgeaktionen (z. B. Ignorieren eines Redundanzpaars) zur Verfügung. Konsumenten: semantische Suche, Beat-/Motiv-Fundstellen, Redundanz-Radar. Beat-Popover und Motiv-Detail rendern ihre Zeile als Fragment (`@include plot-occ-row` / `motiv-occ-row`), einmal für Belege und einmal in der eingeklappten Liste «vom Lernmodell ausgeblendet» (`collapsible`, unter den Belegen). Chat-Antworten behalten ihr eigenes `chat-feedback`, weil sie keine Kandidatenmetadaten haben.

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

**Nach Kapitel gruppieren.** Eine Regel für Figuren, Szenen, Schauplätze, Kontinuität, Musik und Buchfakten: [chapter-groups.js](../../public/js/chapter-groups.js) ordnet (`chapterRef` + `groupByChapter`), [chapter-group-head.html](../../public/partials/chapter-group-head.html) ist der Kopf, `groupByChapterItem` der Schalter im Ansichts-Menü (pro Buch gemerkt; Grundansicht: Szenen gruppiert, die übrigen nicht). Buchfakten behalten ihre klappbaren Gruppen und wechseln zwischen Kategorie und Kapitel. Jeder Eintrag steht genau einmal: unter seinem Kapitel, unter «Mehrere Kapitel» oder «Ohne Kapitel». Eine Karte mit `kapitel`-Liste je Eintrag (Figuren, Schauplätze, Musik) spreadet dafür `chapterGroupViewMethods` ([cards/chapter-group-view.js](../../public/js/cards/chapter-group-view.js)). Schauplätze rücken gruppiert nur unter Elternorten derselben Gruppe ein. **Nicht** für Ereignisse (Ordnung ist die Zeit) und nicht für `sortableTable`: der Spaltenkopf sortiert über die Gruppen hinweg. Gegated: [chapter-groups-single-place.test.mjs](../../tests/unit/chapter-groups-single-place.test.mjs).

**Stelle eines Eintrags.** Wo ein Eintrag der Komplettanalyse im Buch steht, sagt jede Zeile gleich: der **erste Abschnitt** in Leseordnung, dahinter `+N` für weitere. Das Kapitel steht nur ersatzweise da, wenn kein Abschnitt bekannt ist; gruppiert nennt es der Zwischenkopf. Alle Stellen stehen im Detail; Ereignisse haben keines und zeigen alle in der Zeile (`all: true`). Regel: [passage-links.js](../../public/js/passage-links.js)#`entryPlaces`, Markup nur über [entry-places.html](../../public/partials/entry-places.html):
```html
<span class="entity-refs entity-refs--collapse-mobile"
      x-data="entryPlaces(() => ({ pages: o.vorkommen, chapters: o.kapitel, name: o.name, grouped: kapitelGruppiert() }))">
  <!-- @include entry-places -->
</span>
```
Nicht für Tabellen mit eigenen Spalten «Kapitel» und «Abschnitt» und nicht für die Kontinuität (dort ist die Stelle der Beleg des Befunds). Gegated: [entry-places-single-place.test.mjs](../../tests/unit/entry-places-single-place.test.mjs).

CSS: [public/css/entities/entity-list.css](../../public/css/entities/entity-list.css). Wiederverwendbar für jede neue Listen-Karte; nicht selbst neu bauen.

**Hover:** Tönung `--color-hover` + voller Akzentstreifen, nur mit Zeiger (`@media (hover: hover)`); die gewählte Zeile sieht gleich aus. Der Zeitstrahl der Ereignisse-Karte ist keine `.entity-row` (Zeitachse mit Markern statt Tabelle), zeigt Hover und Auswahl aber in derselben Optik: [analysis/zeitleiste.css](../../public/css/analysis/zeitleiste.css), `.global-zeitstrahl-body--card .gz-content::before`.

**Zusammenführen an stale-Zeilen:** Figuren, Schauplätze und Szenen tragen in der Zeile den Knopf «zusammenführen mit…» (`openMergePick($event, kind, entry)`), der ein `.picker-popover` mit den aktiven Einträgen derselben Gattung öffnet. Methods [book/entity-merge-picker.js](../../public/js/book/entity-merge-picker.js), Markup [partials/entity-merge-picker.html](../../public/partials/entity-merge-picker.html) (einmal je Karte, ausserhalb der Zeilen-Schleife), Merge-Kern [book/entity-merge.js](../../public/js/book/entity-merge.js) — denselben ruft die Danger-Zone der Bucheinstellungen.

**Umbruch:** Der Titel (bzw. `.entity-row-main`) behält mindestens 10rem; was daneben nicht passt (stale-Badge, Zusammenführen, Löschen …), bricht in eine zweite Zeile um. Ein direktes Kind `.history-chevron` sitzt absolut oben rechts und wandert nie mit. **Mobil (≤600px)** steht der Titel allein auf Zeile 1, alles andere darunter. Darum Titel und Chevron immer als **direkte** Kinder der Zeile setzen, nie in eigene Wrapper.

**Verteilung als Filter-Umschalter** (Szenen-Karte, [szenen-uebersicht.html](../../public/partials/szenen-uebersicht.html)): Eine Zählübersicht über der Liste (pro Kapitel / Figur / Seite) ist kein reiner Schmuck, sondern der schnellste Weg in den Filter. Jeder Eintrag ist ein `<button>` mit `:aria-pressed` + `.is-active`; ein Klick setzt den passenden Filter der Filterleiste, ein zweiter hebt ihn auf. Der Filterstand selbst lebt nur in der Filterleiste (Combobox zeigt ihn an) — die Übersicht liest ihn, hält ihn nicht doppelt. Kapitel als Zeile *Name | gestapelter Balken | Anzahl*: Balkenlänge = Anteil am grössten Kapitel (`--bar-share`), Segmente nach Anzahl (`--seg-grow`, wie `.plot-dist-bar`). Gezählt wird nur, was im Text steht (keine stale-Einträge). Plaketten-Reihen zeigen 24 Einträge (Figuren: häufigste zuerst), der Rest kommt über «Weitere anzeigen»; unter einem Kapitelfilter stehen nur dessen Abschnitte. CSS: [entities/szenen.css](../../public/css/entities/szenen.css).

---

## Zeilen-Zustände (geöffnet, markiert, gedämpft)

Drei Zustände, je **eine** Optik — egal ob Katalogzeile, Recherche-Fundstück, Quellen-Tabelle oder Ideen-Liste:

| Zustand | Bedeutung | Optik |
|---|---|---|
| geöffnet | die Zeile, deren Detail/Formular gerade offen ist | `background: var(--color-hover)`; in akzentuierten Listen bzw. Tabellen zusätzlich die 3-px-Kante in `--card-accent` |
| markiert | per Kontrollkästchen für eine Sammelaktion gewählt ([Auswahl-Leiste](#auswahl-leiste-selection-bar)) | `background: var(--color-hover-strong)` |
| gedämpft | veraltet, archiviert, erledigt | Inhalt auf `opacity: var(--opacity-dimmed)`; Aktionen der Zeile bleiben voll sichtbar |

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

CSS: [editor/reference-slot.css](../../public/css/editor/reference-slot.css) (`.reference-row*`).

---

## Gekappter Lesetext

**Use:** langer Lesetext, der gekürzt steht und per «Ganzen Text anzeigen» aufklappt: Recherche-Fundstück (10 Zeilen), Vorschlag im Recherche-Chat (4), Beitrag in den zwei Owner-Kommentarleisten (6), Passage in den Doppelungen der Buchlandkarte (5), Passage in der Ablage (4; dort auch, wenn der Server den Anriss gekürzt hat). **Nie nach Zeichenzahl schätzen:** der Umschalter erscheint nur, wenn mindestens drei Zeilen verdeckt wären, gemessen an der echten Höhe ([utils/text-clamp.js](../../public/js/utils/text-clamp.js), Optik [components/text-clamp.css](../../public/css/components/text-clamp.css)).

```html
<div x-data="{ long: false }">
  <div class="mein-text" :class="{ 'text-clamp': long && !offen }"><div x-text="…" x-resize="long = $clampNeeded($height, long)"></div></div>
  <button type="button" class="text-link" x-show="long" :aria-expanded="offen" @click="…">…</button>
</div>
```

`--clamp-lines` steht an der Feldklasse. Gemessen wird das **innere** Element, gekappt das äussere: sonst ändert die Kappung die gemessene Höhe und der Observer löst sich selbst aus. Der `x-data`-Block umfasst nur Text und Knopf, weil `$root` darin auf ihn zeigt. Gegated: [text-clamp.test.mjs](../../tests/unit/text-clamp.test.mjs), [recherche-row-click.spec.js](../../tests/e2e-app/recherche-row-click.spec.js), [recherche-chat.spec.js](../../tests/e2e-app/recherche-chat.spec.js), [comment-rails-owner.spec.js](../../tests/e2e-app/comment-rails-owner.spec.js).

## Listen-Anriss + aufgeklappte Zeile

**Use:** Einträge einer Übersichtsliste, die aufgeklappt mehr zeigen (Recherche-Fundstück mit Freitext beliebiger Länge, Figur, Schauplatz, Welt-Fakt). Zugeklappt zeigt die Zeile einen Anriss; aufgeklappt stehen Volltext, grosses Bild, Anhänge und das Bearbeiten in der Zeile selbst, **kein** Dialog. Offen ist höchstens eine Zeile. Der Titel öffnet die Zeile direkt im Bearbeiten ([Werkstatt-Bedienvertrag](../../DESIGN.md#werkstatt-bedienvertrag); Ausnahme Recherche: er klappt zum Lesen auf); zum Lesen klappt der Aufklapp-Knopf `.row-expand` bzw. der übrige Zeilenkörper auf.

**Markup** (Liste, [recherche-item.html](../../public/partials/recherche-item.html)):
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

**Klassen** [entities/recherche/board.css](../../public/css/entities/recherche/board.css) + [entities/recherche/detail.css](../../public/css/entities/recherche/detail.css):
- `.research-item-text` — der Anriss: `--font-size-base`, fester `-webkit-line-clamp` (2) + `overflow: hidden`; Inhalt über `itemBodyHtml` (Markdown escaped, Zitat wörtlich) — dieselbe Quelle wie die Status-Board-Karte und die aufgeklappte Zeile
- `.research-item-foot` — Fusszeile der zugeklappten Zeile ([recherche-item-foot.html](../../public/partials/recherche-item-foot.html)): ein Link als Domain, mehrere als Anzahl, Verknüpfungen, höchstens vier Schlagwörter; die Link-Liste mit ihren Aktionen und die Quellenangabe stehen nur aufgeklappt
- `.research-item-body--clickable` — Kopf und Anriss klappen per Maus auf/zu, sind aber **kein** `.internal-link`: sie tragen Knöpfe und Links, die unter `role=button` für Screenreader verschwänden. Tastaturweg ist der Aufklapp-Knopf
- `.row-expand` — der Aufklapp-Knopf (leerer `.history-chevron`-Span, `aria-expanded`), steht im [Zeilen-Ende](#zeilen-ende-row-end) `.row-end`
- `.research-item-thumb` / `.research-item-image` — Vorschaubild, klein (`max-height: 6rem`), klappt auf
- `.research-item--open` — die offene Zeile als EIN Block: eigene Fläche, Rahmen ringsum, volle Akzentkante (zugeklappte Zeilen tragen sie zurückgenommen), Abstand zu den Nachbarn; der Kopf ist darin der Titelbalken, keine Trennlinie zwischen Kopf und Detail
- `.research-detail` — der aufgeklappte Teil ([recherche-item-detail.html](../../public/partials/recherche-item-detail.html)); `__links` oben: «Bearbeiten» (`__edit`), «Verknüpfen»/KI-Vorschlag (`__link-actions`), bestehende Verknüpfungen, Tags und Vorschläge — oben statt am Textende, damit sie bei langem Fund ohne Scrollen sichtbar sind
- `.research-detail__text` — Lesesatz: `--font-size-reading`, `--lh-relaxed`, Zeilenlänge begrenzt (rund 75 Zeichen)
- `.research-detail__bar` — Speichern/Abbrechen unter dem Formular, Aktionszeile wie im Anlegen- und Quellen-Formular

**Regeln:**
- **Der Cap ist eine feste CSS-Zahl, kein gemessener Toggle.** „Mehr anzeigen" ist das Aufklappen der Zeile; die Zeilen-Messung (`scrollHeight > clientHeight`, rAF, `resize`-Listener) entfällt komplett.
- **Volltext braucht Lesetypografie, nicht bloss mehr Platz:** Lesegrösse (`--font-size-reading`), ruhige Zeilenhöhe (`--lh-relaxed`), begrenzte Zeilenlänge.
- **Der tastaturerreichbare Weg zum Aufklappen ist ein `<button>`** (`.row-expand`), der zum Bearbeiten der Titel (Recherche: der Knopf in der offenen Zeile). Der Klick auf Kopf oder Anriss ist nur Maus-Komfort und prüft ausschliesslich [row-click.js](../../public/js/row-click.js)#`isRowBodyClick` (nimmt interaktive Kinder und aktive Textselektion aus); der `@click.outside`-Commit eines Zeilen-Formulars ignoriert Klicks in schwebende Ebenen über `isFloatingLayerClick` (LanguageTool-Popover, Picker, Menü, Dialog). Der aufgeklappte Teil selbst klappt per Klick **nicht** zu — dort wird gelesen und markiert.
- **Lesen und Bearbeiten teilen die aufgeklappte Zeile, verdrängen sich aber nicht gegenseitig:** ein Modus-Flag (`detailEditing`) tauscht nur die Textfelder. Verknüpfungen, Tags und Anhänge bleiben in beiden Modi bedienbar — zwei exklusive `x-if`-Zweige (Anzeigen ODER Formular) nehmen dem User genau die Funktionen weg, die er beim Redigieren braucht.
- **Bearbeiten ist Inline-Edit** (public/CLAUDE.md «Edit-Formulare»): `$editKeys` mit Speichern + Verwerfen am Formular, `@click.outside="$editOutside($event, () => commitEdit())"` committet, und der Wechsel auf eine andere Zeile speichert das offene Formular zuerst (`openDetail`) — nie still verwerfen. Eine Zeile im Bearbeiten-Modus klappt per Kopf-Klick nicht zu.
- **Eine Ansicht ohne Zeilen (Status-Board) klappt in der Liste auf:** `openDetail` schaltet `viewMode` auf die Liste, wie ein Sprung in die Orte-Karte.
- **Anlegen ist ein Inline-Formular über der Liste** (`.recherche-create`, Rahmen wie das Quellen-Formular, zwischen Toolbar und Liste, sichtbar über `creating`). Die Felder kommen aus EINEM Fragment (`recherche-form-fields.html`) mit EINEM Draft (`draft`); `startCreate` und `openDetail` schliessen sich gegenseitig, und gefüllt wird der Draft **nur** von den Öffnern (`startCreate`/`startEdit`).
- Kein `<details>`/`<summary>`: das Aufklappen ist Single-Select über `detailItemId` (wie `selectedOrtId`), keine eigenständige klappbare Section.

**Beispiele:** Katalog-Zeilen [figuren.html](../../public/partials/figuren.html), [orte-list.html](../../public/partials/orte-list.html), [world-facts.html](../../public/partials/world-facts.html); [recherche-item.html](../../public/partials/recherche-item.html) + [recherche-item-detail.html](../../public/partials/recherche-item-detail.html) + [recherche-create.html](../../public/partials/recherche-create.html) (geteilte Felder: [recherche-form-fields.html](../../public/partials/recherche-form-fields.html)), E2E: [tests/e2e-app/recherche-overview.spec.js](../../tests/e2e-app/recherche-overview.spec.js).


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

**CSS:** ausschliesslich [components/row-expand.css](../../public/css/components/row-expand.css).

**Regeln:**
- **⋯ und › nur im `.row-end`**, Reihenfolge fest: ⋯ zuerst, `.row-expand` als letztes Kind. Kein Chevron als nacktes Kind einer Zeile, keine karteneigene Positionierung (`position: absolute`, `top`-Korrekturen) — die Gruppe sitzt im Fluss mit `margin-left: auto`.
- **Gleiche Kachel:** ⋯ ist immer `.icon-btn--ghost` (28×28, 16px-Icon, Ruhe-Füllung), `.row-expand` dieselben 28×28 mit 16px-Chevron in Textfarbe, ohne Ruhe-Füllung (Klapp-Marker, keine Aktion); Hover bei beiden Füllung + Rahmen.
- **Vertikal mittig:** der Zeilenkopf, der das `.row-end` trägt, richtet mit `align-items: center` aus — nie `baseline` (ein Icon-Knopf ohne Text hat keine Grundlinie und rutscht dann nach oben).
- **Kein Stift neben ⋯**, wo der Titel schon das Bearbeiten öffnet ([Werkstatt-Bedienvertrag](../../DESIGN.md#werkstatt-bedienvertrag)); «Bearbeiten» steht als erster Menü-Eintrag.

Gegatet durch [tests/unit/row-end-single-place.test.mjs](../../tests/unit/row-end-single-place.test.mjs).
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

**Klassen** [public/css/entities/figuren.css](../../public/css/entities/figuren.css):
- `.figur-group` — Gruppe mit Top-Trenner; `:first-of-type` ohne Trenner.
- `.figur-group-title` — fetter Uppercase-Gruppentitel mit `--card-accent`-Tick (Hierarchie-Ebene über `.card-section-title`).
- `.figur-steckbrief-grid` — `grid` mit `max-content 1fr`, ab 720px `max-content 1fr max-content 1fr` (zwei Label/Wert-Paare pro Zeile → nutzt Kartenbreite).
- `.figur-fact` — `display: contents`, damit `dt`/`dd` direkt im Grid fluchten (nötig als `x-if`-Wurzelelement).

**Regeln:**
- Nur **kurze** Werte ins Raster (Rolle, Beruf, Badges, Adresse). Prosa-Felder (Beschreibungen, Motivation) als volle Breite per `.figur-detail-row` mit inline-Label — sonst zerbricht der lange Text in halbe Zellen.
- Sub-Sektionstitel innerhalb einer Gruppe sind `.card-section-title` (in `.figur-detail` mit zartem Tick auf der Schiene); nur die **erste** unter dem Gruppentitel verliert ihren oberen Abstand. Labels im Fliesstext tragen `--inline` und keinen Tick.
- Drei Gruppen für Figuren: Steckbrief (Fakten) · Charakter (Innenleben/Entwicklung) · Im Buch (Auftritte/Beziehungen/Zeitstrahl).

**Beispiele:** [public/partials/figuren.html](../../public/partials/figuren.html)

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

**Beispiele:** [public/partials/my-stats-jobs.html](../../public/partials/my-stats-jobs.html) (Job-Läufe), [public/partials/figuren-alter.html](../../public/partials/figuren-alter.html) (Alters-Belege)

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
- **Optik aus `.filter-chip`** ([Chips](plaketten.md#chips-chip-filter-chip)): eckig, Aktiv-Zustand über `aria-pressed`, `:disabled` gedimmt. Die Feature-Klasse an der Reihe trägt nur den Gap.
- **Wer nicht in Frage kommt, erscheint gar nicht** — und wie viele das sind, wird als Hinweis ausgewiesen. Eine stumm gekürzte Liste liest sich als „mehr gibt es nicht".
- Erste Öffnung wählt selbst vor (die stärksten Kandidaten), statt eine leere Ansicht mit Aufforderung zu zeigen.
- **Der Abstand hängt am Wrapper, nicht an einem bedingten Kind.** Die Reihe ist ein eigener Arbeitsschritt zwischen Filterleiste und Vergleichsansicht und braucht oben wie unten Luft (`margin: var(--space-md) 0 var(--space-lg)`); der Hinweis darüber ist `x-show`-bedingt, und säße der untere Abstand an ihm, rückten Chips und Tabelle zusammen, sobald er verschwindet. Nach oben **kollabiert** die Wrapper-Margin mit der `margin-bottom` der `.filter-bar` (normaler Fluss) — sie addiert sich nicht.
- **Chips sind Klickziele, keine Inline-Tags:** `.filter-chip` polstert mit `--pad-badge` (4/8); die Reihe bekommt einen Gap ab `--space-6`, Zeilen-Gap grösser als der Spalten-Gap (`gap: var(--space-sm) var(--space-6)`). Mit dem 2-px-Gap der dichten Tag-Reihen verschmilzt die Auswahl zu einem Block, in dem man die einzelne Schaltfläche nicht mehr sieht.

**Beispiele:** [public/partials/figuren-lebenslauf.html](../../public/partials/figuren-lebenslauf.html)

---

## Table-Scroll (`.table-scroll`)

**Use:** Wrapper um breite Tabellen, damit sie auf engen Viewports horizontal scrollen statt aus der Karte zu ragen. Pflicht für mehrspaltige Admin-/Listen-Tables.

**Markup:**
```html
<div class="table-scroll" x-show="rows.length">
  <table class="admin-users-table">…</table>
</div>
```

CSS: [public/css/layout/utilities.css](../../public/css/layout/utilities.css). `overflow-x: auto` + `max-width: 100%` am Wrapper; `min-width: 100%` an der Table.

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
- **Schrittweise gerendert, ohne Zutun:** sortiert wird die ganze Liste (`sortedAll`), `sorted` liefert nur das Fenster vom Anfang her (150 Zeilen, `LIST_WINDOW_STEP` aus [list-window.js](../../public/js/list-window.js)); den Knopf «Weitere anzeigen» hängt die Komponente selbst als `<tfoot class="sortable-table-more">` an, er lädt beim Heranscrollen nach. Kein `listWindowed(sorted)` und kein eigener Knopf im Template. `window: false` nur für eine Tabelle, die nie gross wird und alle Zeilen zugleich braucht. **Why:** eine Zeile mit Entitäts-Referenzen kostet Alpine Millisekunden; das Schauplatz-Grid eines Buchs mit 441 Orten blockierte beim Öffnen Sekunden den Main-Thread.

**CSS:** [public/css/components/sortable-table.css](../../public/css/components/sortable-table.css). Chevron-Pfeile via CSS-Triangles (currentColor → theme-faehig). Inaktive Spalte zeigt doppeltes Pfeil-Paar gedimmt, aktive Richtung voll opaque.

**Grundform der Tabelle:** `.data-table` ([components/data-table.css](../../public/css/components/data-table.css)) — **jede** `<table>` trägt sie: volle Breite, Zeilen-Trennlinie (letzte Zeile ohne), Caps-Kopfzeile, Zeilen-Hover, Chevron-Platz an `th.sortable-th`, schmales Polster auf Mobile. Die Feature-Klasse daneben trägt nur ihre Abweichung (Spaltenbreiten, `vertical-align`, `nowrap`, Zustands-Tönung) — nie `padding`, `font-size` oder Kopfzeilen-Stil.

| Baustein | Wofür |
|---|---|
| `.data-table` | Verwaltung, Admin, wenige Zeilen: luftig (12 px Zeilenpolster) |
| `.data-table--dense` | Auswertung, Werkstatt, Kataloge: viele Zeilen zugleich lesbar (6 px) |
| `.data-table--sticky-head` | Tabelle in eigenem Scrollfeld (`max-height` + `overflow` am Wrapper): Kopfzeile bleibt stehen |
| `th.num` / `td.num` | Zahlen-Spalte: rechtsbündig, `tabular-nums`, kein Umbruch — keine Feature-`*-num`-Klasse |

Ausgenommen (Klasse + Grund in `EXCEPTIONS` des Gates): Heatmaps und Präsenz-Matrix (Farbzellen), Autorenprofil und Lebenslauf (Spaltenköpfe sind Buchtitel bzw. Figurennamen, feste Spalten), Titelwerkstatt (Datenzeile = eine colspan-Zelle mit Grid), Job-Statistik (verschachtelte Lauf-Tabelle), Tabellen-Dialog-Raster. Gegated: [data-table-single-place.test.mjs](../../tests/unit/data-table-single-place.test.mjs).

**JS:** [public/js/sortable-table.js](../../public/js/sortable-table.js). Reine Pure-Funktion `sortRows(rows, key, dir, typeHint)` ist exportiert fuer Unit-Tests (siehe [tests/unit/sortable-table.test.mjs](../../tests/unit/sortable-table.test.mjs)).

**Wann nicht:** Server-Pagination oder Server-Sort noetig (z.B. Admin-Logs mit > 10k Rows) → eigene Route + Cursor-Pagination; `sortableTable` kann den Server-Result-Slice nicht ueber alle Seiten sortieren. Presence-Matrizen ([bookoverview-figpresence.html](../../public/partials/bookoverview-figpresence.html), [bookoverview-ortpresence.html](../../public/partials/bookoverview-ortpresence.html)) und Heatmap-Tabellen (`.heatmap-table`) sind ebenfalls ausgenommen — feste Spalten/Zeilen-Semantik, kein Row-Sort sinnvoll. **Ebenfalls ausgenommen: Tabellen, deren Achse eine Chronologie IST** — der Figuren-Lebenslauf (Zeilen = Lebensphasen) und das Autorenprofil ([autorenprofil.html](../../public/partials/autorenprofil.html), Spalten = Bücher in Werk-Reihenfolge). Nach einer Kennzahl umsortiert ist die Entwicklung zerschnitten, und genau sie ist die Aussage der Tabelle.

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

**Use:** Die letzte Spalte einer Listen-/Verwaltungstabelle mit Zeilen-Aktionen (Anheften, Archivieren, Loeschen, Oeffnen). Icon-Buttons nach der [Action-Icon-Library](icons.md#action-icon-library-verbindlich).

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
Die Zelle selbst bekommt **kein** `display`. Braucht sie nur Ausrichtung und keinen Abstand zwischen den Knoepfen, reicht die schlanke Form ganz ohne Wrapper: `.xxx-actions { text-align: right; white-space: nowrap; }` (so in [admin-users.css](../../public/css/admin/admin-users.css), [admin-settings.css](../../public/css/admin/admin-settings.css)).

**Harte Regel: kein `display: flex|grid|block` auf einer `<td>`/`<th>`-Klasse.** Damit verliert die Zelle ihre Tabellenzellen-Rolle — der Browser schiebt eine anonyme Zelle darum, und ab da laufen Rahmen, Hintergrund, Zeilenhoehe und `vertical-align` der Spalte nicht mehr mit der Zeile mit, sondern nur noch mit dem Inhalt. Die Aktions-Spalte sitzt dann sichtbar versetzt neben ihrer eigenen Zeile. Der Fehler ist im Code unsichtbar: HTML und CSS sind je fuer sich korrekt, erst ihre Kombination bricht das Layout. Gegated durch [tests/unit/table-cell-display.test.mjs](../../tests/unit/table-cell-display.test.mjs) — neue Zellen-Klasse mit `display:*` → CI rot. Erlaubt bleiben `display: none` (Spalte ausblenden) und `display: table-cell` (Rueckkehr zur Rolle).

**Am rechten Rand mitlaufen lassen** (breite Tabelle in `.table-scroll`): `position: sticky; right: 0;` plus eigener `background` und `border-left` gehoeren an die **Zelle** — sticky funktioniert auf `<td>`/`<th>`, und nur dort deckt die Flaeche die volle Zeilenhoehe ab. Beispiel: `.mybooks-table th:last-child, .mybooks-actions` in [my-books.css](../../public/css/components/my-books.css).

**Kein `sortTh`** auf dem Kopf der Aktions-Spalte — sie hat keine Sortier-Semantik (siehe [Sortierbare Tabelle](#sortierbare-tabelle-sortabletable)).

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
Clear-X. `.search-clear--icon` ist der wiederverwendbare X-Button (aus [search.css](../../public/css/search.css),
geteilt mit der Seitenbaum-Page-Suche) — nur sichtbar (`x-show`), wenn das Suchfeld befüllt ist.

**Jedes Suchfeld, das eine Liste filtert, ist dieses Markup** — auch ein einzelnes Feld ohne
weitere Filter (Hilfe, Wörterbuch, O-Töne, Chat-Verlauf). Steht die Suche in einer Kopfzeile
neben Titel/Knöpfen, ist sie eine eingebettete `.filter-bar--inline` (Muster: Bibliotheks-Picker
der Quellen). Immer `type="text"`, nie `type="search"` (der Browser zeichnete ein zweites X);
Feature-CSS setzt am Feld höchstens Breite/Flex. Die globale Suche (`.search-q`) und die
Navigationssuche (`.search-affix` + `.page-search`, Seitenbaum, Buchorganizer) sind eigene
Muster. Gegated: [filter-search-single-place.test.mjs](../../tests/unit/filter-search-single-place.test.mjs).

**Mit Suchtext steht der beste Treffer zuerst** ([search-rank.js](../../public/js/search-rank.js)#`rankByQuery`): erst Treffer
im Namen, dann in den Nebenfeldern; darin ganzes Feld vor ganzem Wort, Wortanfang und Wortmitte. Die Karte
nennt nur ihre Feldgruppen. Die gewählte Sortierung ordnet gleich gute Treffer und gilt allein, sobald das
Feld leer ist; gemerkt wird nichts. Gruppen (Kapitel, Kategorie, Thema) folgen ihrem besten Treffer, ein
Schauplatz-Ast ebenso. Eine `sortableTable` bekommt dafür `query: () => <suchtext>`. **Nicht**, wo die
Reihenfolge selbst die Aussage ist: Ereignisse, O-Töne, Rückblicke, Chat-Verlauf, Ablage (Zeit),
Seitenbaum und Buchorganizer (Buchfolge), Boards (Spalten von Hand). Gegated: [search-rank.test.mjs](../../tests/unit/search-rank.test.mjs).

**⌘/Strg+F springt ins Suchfeld der offenen Karte** ([filter-search-hotkey.js](../../public/js/filter-search-hotkey.js)):
das Feld trägt `data-hotkey="filterSearch"`, mehr braucht eine neue Karte nicht. Genommen wird das
sichtbare Feld, das dem Fokus am nächsten liegt, sonst das erste. Steht der Fokus schon darin, ist
keines sichtbar oder ein `<dialog>` offen, öffnet die Suche des Browsers. In Notebook-, Focus- und
Bucheditor gehört das Kürzel deren Suchleiste, auch für die Panels daneben (Ablage, Referenz).
**Esc leert das gefüllte Suchfeld** (dieselbe Datei, auch in diesen Panels) über dessen Lösch-X, der
Fokus bleibt im Feld; erst im leeren Feld wirkt Esc auf die Umgebung. Kein eigener Esc-Handler am Feld.
Gegated: [filter-search-hotkey.test.mjs](../../tests/unit/filter-search-hotkey.test.mjs).

**Bausteine** (CSS in [card-blocks.css](../../public/css/components/card-form/card-blocks.css), frei kombinierbar):

| Klasse | Wirkung | Wann |
|---|---|---|
| `.filter-bar` | Eigenständige Filterzeile über der Liste, mit Unterrand als Abschluss | Default — direktes Kind der Karte |
| `.filter-bar--inline` | Nimmt das Standalone-Chrome zurück (kein Unterrand/`padding-bottom`/`margin-bottom`) + `flex: 1 1 auto` — passt die Leiste nicht neben die Knöpfe, bricht sie als ganze Zeile darunter um und füllt sie | Leiste sitzt in einer `.card-toolbar` neben Buttons |
| `.filter-search-input--wide` | In `.filter-bar--inline`: Suchfeld nimmt den freien Platz der Leiste, Mindestbreite 12rem am `.filter-search-wrap` (bricht unter die Toolbar-Knöpfe statt sich daneben zu quetschen) | Nur in `--inline` nötig — in der eigenständigen `.filter-bar` nimmt das Suchfeld **immer** den freien Platz der Zeile, Basis 12rem, umbrechend |
| `<!-- @include view-menu -->` | Knopf «Ansicht» mit Zahl der Abweichungen, Schalter im Dropdown (siehe [„Ansichts-Menü"](menues-popover.md#ansichts-menü-filterleiste)) | Schalter des Arbeitsmodus (Archiv einblenden, Erledigtes ausblenden, Dichte) — nie als Checkbox in der Leiste |
| `.filter-count` | Trefferzähler, per `margin-left: auto` ans rechte Ende | Optional, immer letztes Kind |

**`.filter-bar--inline` ist Pflicht in einer Toolbar-Zeile.** Ohne den Modifier zählen die 10 px `padding-bottom` + 1 px Unterrand der Standalone-Variante bei `align-items: center` zur Box-Höhe: alle Controls sitzen ~5,5 px über der Mittellinie der Buttons daneben, und die Trennlinie läuft nur unter dem Filter-Teil der Zeile. Konsumenten: [sources.html](../../public/partials/sources.html), [recherche.html](../../public/partials/recherche.html).

**Severity-/Wertungs-Filter:** generisches `.tabs` / `.tabs-btn` (siehe [Tabs](tabs-klappen.md#tabs--modus-toggle)). Kein eigenes Filter-Pattern. Beispiele: [public/partials/kontinuitaet.html](../../public/partials/kontinuitaet.html), [public/partials/szenen.html](../../public/partials/szenen.html).

**Kapitel-/Kategorie-Filter:** Compact-Combobox (`x-data="combobox(...)"`, rendert `.combobox-wrap--compact`). Beispiele: [public/partials/world-facts.html](../../public/partials/world-facts.html), [public/partials/songs.html](../../public/partials/songs.html).

**Höhen-Invariante (Pflicht):** Alle Controls in einer `.filter-bar` — Suchfeld (`.filter-search-input`), Compact-Combobox (`.combobox-wrap--compact`), Tabs (`.tabs` / `.tabs-btn`) und Filter-Chip (`.filter-chip`) — rendern auf **identischer Höhe** (~26.8px). Sie teilen font-size 12px (`--font-size-mini` / `--size-compact-font-size`), vertikales Padding 4px (`--space-xs` / `--size-compact-padding`), 0.5px-Border **und** `line-height: 1.4`. Die Angleichung lebt in [public/css/entities/entity-list.css](../../public/css/entities/entity-list.css) und greift automatisch für alle Filter-Bars. **Spezifitäts-Falle:** Das Suchfeld ist ein `<input type="text">` und wird daher von der generischen Form-Regel `input[type=text]` (card-form.css, Spezifität 0,1,1) getroffen — eine nackte `.filter-search-input`-Klasse (0,1,0) verliert dagegen und das Feld käme in Default-Grösse (14px/8px → höher als die Combobox). Darum ist die Compact-Regel als `.filter-bar .filter-search-input` (0,2,0) gescoped. Combobox-Trigger und Tabs-Button sind `<button>`, von der Input-Regel nicht betroffen, brauchen aber explizites `line-height: 1.4` (sonst geerbtes `normal` ~1.2 → niedriger). **Neuer Control-Typ in einer Filter-Bar** → dieselben 4 Werte (Font/Padding/Border/line-height) treffen und auf genügend Spezifität achten, sonst sitzt er höher/tiefer als die Nachbarn.

**Mittellinien-Invariante (Pflicht, gilt für jede zentrierte Zeile):** Ein Control in einer Zeile mit `align-items: center` darf **keine einseitige vertikale Margin** tragen. Flex zentriert die **Aussen**box; eine Margin nur unten (oder nur oben) kippt die sichtbare Box um die halbe Margin gegen die Mittellinie der Nachbarn — bei 6px also 3px, genug um als „nicht zentriert" aufzufallen, und ohne Messen nicht als Margin erkennbar. Betrifft vor allem `<label>`: die globale `label`-Regel ([card-form/form-elements.css](../../public/css/components/card-form/form-elements.css)) trägt deshalb **bewusst kein `margin-bottom`** — vertikale Abstände zwischen Label und Feld kommen ausschliesslich aus dem `gap` des Containers (`.form-stack`, `.card-form-row`, `.form-inline`, `.setting-field`, `.admin-logs-filter`). Braucht ein Label als Block-Überschrift Abstand nach unten (Container ohne `gap`), setzt das seine eigene Klasse lokal — Muster: `.book-export-migration > .book-export-scope-label`. Gegated: [tests/unit/label-margin-drift.test.mjs](../../tests/unit/label-margin-drift.test.mjs). Dieselbe Falle bei `padding`: `.card-form-label` trägt `padding-top` für das zweispaltige `.card-form-row`-Raster (`align-items: start`); wird dieselbe Klasse in einer zentrierten Zeile wiederverwendet, bekommt das Label den Modifier `.card-form-label--inline` (setzt `padding-top: 0`) — keine eigene Feature-Regel dafür.

---

## Auswahl-Leiste (`.selection-bar`)

**Use:** Mehrere Zeilen einer Liste oder Tabelle markieren und **eine** Aktion auf alle anwenden (Status setzen, taggen, verknüpfen, archivieren, löschen).

**Abgrenzung:** Aktion an **einem** Element → [Context-Menu](menues-popover.md#context-menu-aktionsmenü) bzw. [Picker-Popover](menues-popover.md#picker-popover-picker-popover). Auswahl als Eingabe einer Ansicht (Figuren vergleichen) → [Auswahl-Chip-Reihe](#auswahl-chip-reihe-mehrfachauswahl-vor-einer-vergleichsansicht). Vorschläge annehmen/ablehnen (Lektorat-Befunde, Zeit-Vorschläge) ist keine Sammelmutation über Buch-Objekte und bleibt bei seinem Review-Muster.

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

**JS** [public/js/selection-bar.js](../../public/js/selection-bar.js) — `selectionState()` in den State, `selectionMethods` in die Methoden; die Karte liefert nur `selectionVisibleIds()` (Ids der Zeilen, die der Filter gerade zeigt). Zeile: `:checked="isSelected(id)" @change="toggleSelect(id)"`. Die Aktion liest `selectedVisibleIds()`.

**Regeln:**
- **Gezählt und geschrieben wird nur, was sichtbar ist** (`selectedVisibleIds`) — ein Filterwechsel darf keine unsichtbare Auswahl mitschleppen, die dann mitgelöscht würde.
- **Ein Einstieg überall:** die Haken stehen immer an der Zeile, die Leiste erscheint ab der ersten Markierung, × hebt die Auswahl auf. Kein Auswahl-Modus-Knopf in der Toolbar — der Haken ist ein eigenes Klickziel neben Titel und Zeilenkörper.
- **Aktionen bleiben stehen**, auch ohne Markierung (`:disabled` bzw. `is-disabled`) — sonst springt die Leiste beim ersten Haken.
- **Nur Compact-Controls** in `__actions`; ein Textfeld ist `input.filter-search-input` (teilt die Compact-Regel der Filterleiste) — ein nacktes `<input>` käme in Formular-Grösse.
- Zähltext über `tn('selection.count', n)`; „Alle sichtbaren auswählen"/„Auswahl aufheben" aus `selection.*`, nicht je Karte.

**CSS:** [components/selection-bar.css](../../public/css/components/selection-bar.css), Compact-Textfeld in [card-form/card-blocks.css](../../public/css/components/card-form/card-blocks.css) (`.selection-bar .filter-search-input`). Klebt beim Rollen oben (`position: sticky`); unter 600px rutschen die Aktionen in eine eigene Zeile. Gegated: [selection-bar-single-place.test.mjs](../../tests/unit/selection-bar-single-place.test.mjs).

**Konsumenten:** Recherche-Liste ([recherche-bulk-bar.html](../../public/partials/recherche-bulk-bar.html), Aktionen [recherche/bulk.js](../../public/js/book/recherche/bulk.js)), Ideen-Board-Liste ([ideen-board-list.html](../../public/partials/ideen-board-list.html), Aktionen [ideen-board/list.js](../../public/js/book/ideen-board/list.js)).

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

**Kein Knopf im Knopf:** die Zeile ist nur Maus-Abkürzung und trägt **keine** Rolle (kein `.internal-link`, kein `role`/`tabindex`) — als `role=button` läse der Screenreader Löschen, Erledigt-Schalter und Verweise als Teil eines Knopfs, und `<button>` in `<button>` ist ungültiges HTML. Tastatur und Screenreader gehen über genau einen inneren Öffnen-Knopf `.history-item-open` (das Datum bzw. der Zeitraum; Reset + Fokusring in primitives.css, Schrift von der Feldklasse) mit `@click.stop`, sonst schaltet ein Klick darauf doppelt. Er trägt den Zustand: `aria-expanded`, wenn das Detail direkt unter der Zeile aufklappt; `aria-pressed`, wenn er den Lauf in ein Panel der Karte lädt oder einen Eintrag auswählt (Prüf-Verlauf, Rückblick); gesperrt per `aria-disabled` statt `disabled`, damit eine Begründung auch per Tastatur ankommt. Name per `aria-label` mit Datum («Eintrag vom … öffnen»). Weitere Knöpfe stehen als Geschwister daneben. Gegated: [run-history-single-place.test.mjs](../../tests/unit/run-history-single-place.test.mjs) (keine Rolle an der Zeile, genau ein Öffnen-Knopf) + [clickable-a11y.test.mjs](../../tests/unit/clickable-a11y.test.mjs) (Zeile mit `.history-item-open` gilt als tastaturerreichbar); Verhalten: [history-row-a11y.spec.js](../../tests/e2e-app/history-row-a11y.spec.js).

CSS: `.history-item*` + `.history-chevron` in [public/css/components/primitives.css](../../public/css/components/primitives.css), `.history-detail` in [public/css/page/tree-history.css](../../public/css/page/tree-history.css). `.history-detail` hat einen gestrichelten Top-Border, der visuell anschliesst. Chevron + State (`open`) wiederverwenden — nicht neu definieren.

**Löschen-Symbol** (`.history-item-delete`, letztes Kind der Zeile): sitzt in jeder Zeile am selben Ort — rechts aussen, vertikal mittig, ausserhalb des Inhaltsflusses; die Zeile reserviert seinen Platz als Innenabstand. Umbrechender Inhalt nimmt es nicht mit, und es löst keinen Überlauf aus. Unter 600 px scrollt die Zeile seitlich statt umzubrechen; das Symbol klebt dann rechts (`position: sticky`) und deckt den darunter laufenden Inhalt bis an die Zeilenkanten; die Zustands-Tönung der Zeile liegt dafür in `--history-tint`. Eine Karte, deren Zeile in einer schmalen Spalte einzeilig bleiben soll, setzt `flex-wrap: nowrap` und lässt eine Nebenangabe schrumpfen (`min-width: 0` + Ellipse, voller Text im Tooltip) — Muster: Liste der Rückblick-Karte ([tagebuch-rueckblick-history-row.html](../../public/partials/tagebuch-rueckblick-history-row.html)).

### Lauf-Verlauf

**Use:** jede Liste früherer Läufe einer Karte, deren Zeile einen Lauf öffnet bzw. aufklappt: KI-Läufe (Plot-Brainstorm/-Konsistenz, Motiv-Brainstorm/-Prüfung, Figur-Werkstatt), Buch- und Kapitelbewertung, Fine-Tuning-Sets.

**Kern:** [run-history.js](../../public/js/run-history.js) — `formatRunDate` (das eine Datumsformat, App-Zeitzone), `runRowAdapter(this, spec)` (Zeilen-Adapter) und `makeRunHistoryMethods(cfg)` (Laden, Öffnen als Toggle, Löschen mit `appConfirm` — Endpunkte, Panel-Füllen und Fehler-Keys liefert die Karte im `cfg`). **Zeile:** [run-history-row.html](../../public/partials/run-history-row.html) per `<!-- @include run-history-row -->` im `x-for="r in …"`, Adapter am umschliessenden Element: `x-data="{ runRow: plotConsistencyRunRow() }"`.

**Zeile, immer gleich:** Datum (der Öffnen-Knopf, `runRow.openAria(r)` + `runRow.openLabel(r)`; eine Karte, die ins Panel lädt statt unter der Zeile aufzuklappen, setzt im Adapter `expands: false` → `aria-pressed`) · Zusatzangaben (`badges`: Tag, Sterne-Note oder Entitäts-Verweis; leere entfallen; Zähl-Texte über `tn()`) · Modell (nur wenn vorhanden) · Chevron · Löschen-Symbol in der Zeile (hover-reveal). Offen = `history-item--open`; nicht reaktivierbar = `disabled` (gedämpft, ohne Chevron). Der aufgeklappte Inhalt (`.history-detail`) gehört der Karte und trägt keinen eigenen Löschknopf.

**Nicht hierher:** Prüf-Verlauf der Seite (Auswahl lädt in den Editor, Erledigt-Schalter), Rückblick-Liste (Auswahl mit festen Spalten), Abschnitts-Revisionen. Gegated: [run-history-single-place.test.mjs](../../tests/unit/run-history-single-place.test.mjs).

---

## Lange Listen (schrittweise rendern)

Eine Karten-Liste, die bei grossen Büchern ~1000 Zeilen erreicht (Figuren, Szenen, Schauplätze, Ereignisse, Weltfakten je Kategorie), rendert ein Fenster vom Anfang her und wächst beim Scrollen nach: [list-window.js](../../public/js/list-window.js) (`listWindowState`/`listWindowMethods`, Direktive `x-list-more`). Am Listenende steht ein `.btn-compact.list-window-more` «Weitere N anzeigen» (`common.showMore`), den die Direktive auslöst, sobald er in die Nähe des Sichtfelds kommt — er bleibt als Tastatur-Weg und Rückfall sichtbar. Gruppierte Listen bekommen ein Fenster je Gruppe (Schlüssel als zweites Argument). Jeder Sprung in eine Zeile (Deep-Link, Auswahl, Band-Klick) ruft vorher `listWindowReveal(index)`, sonst steht die Zeile nicht im DOM. **Why:** tausend Zeilen mit Referenzen und Badges blockierten beim Öffnen der Karte mehrere Sekunden den Main-Thread. **Nicht** für sortierbare Tabellen (`sortableTable` sortiert über alle Zeilen) und nicht für Reiter/Ansichten, die nur ausgeblendet sind — die hängen per `x-if` statt `x-show`, damit Unsichtbares gar nicht erst rendert.

---
