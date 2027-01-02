# Reiter und klappbare Sektionen

Teil von [DESIGN.md](../../DESIGN.md).

## Klappbarer Section-Toggle (Accordion)

**Use:** Sekundärer Inhalt in einer Karte, der per Default zu sein soll (Legenden, Zusammenfassungen, Details).

Eine eigenständige, per-Boolean klappbare Sektion nutzt **`Alpine.data('collapsible')`** aus [public/js/collapsible.js](../../public/js/collapsible.js). Die Komponente besitzt den Open-State (`open`), die Toggle-Logik, die ARIA-Kopplung und die Chevron-Rotation; Konsumenten verdrahten nichts mehr von Hand, sondern spreaden drei `x-bind`-Objekte (`trigger`/`chevron`/`panel`).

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

**Parent-gesteuerter State** (persistiert, oder vom Parent zurückgesetzt — z.B. Reset bei Buchwechsel): zusätzlich `x-modelable="open" x-model="parentVar"` koppeln (analog combobox/numInput). Beispiel: [public/partials/plot-beat-edit.html](../../public/partials/plot-beat-edit.html).

`.collapsible-wrap` (block-Container, Spacing pro Section) + `.collapsible-section` (Linie links, Innenabstand) + `.collapse-panel` (setzt der `panel`-Spread automatisch: `display: flow-root`) leben in [public/css/components/primitives.css](../../public/css/components/primitives.css).

**Öffnen/Schliessen animiert die Panel-Höhe** — `x-collapse` (@alpinejs/collapse) reist im `panel`-Spread mit, Konsumenten-Markup bleibt unverändert. Drei Folgen:
- **Das Panel trägt selbst kein Styling.** Das Plugin animiert ausschliesslich `height`; vertikales Padding, Margin oder ein Border **am Panel** bleibt als Boden der Animation stehen, die Höhe hält dort bis zum Ende der Transition und springt dann per `display: none` weg — sichtbares Ruckeln beim Zu- und Aufklappen. Ebenso kein `display: flex/grid` und kein `max-height`/Scrollen am Panel. Abstände, Rahmen, Layout und Scroll-Deckel gehören an ein **Kind**:
  ```html
  <div x-bind="panel" x-cloak>
    <ul class="feature-liste">…</ul>   <!-- Klasse, Abstand, Grid hier -->
  </div>
  ```
  Kind-Margins bleiben in der gemessenen Höhe, weil der Spread dem Panel `.collapse-panel` (`flow-root`) gibt — nichts selbst deklarieren. Einzige Ausnahme ist `.collapsible-section`: sie hält ihre Abstände als Spacer-Pseudoelemente in der animierten Höhe und zeichnet die Linie als Hintergrund; Zusatzklassen daneben nur für Text-Stil (Schrift, Farbe), nie für Box-Geometrie. Gegated statisch durch [tests/unit/collapsible-panel-style.test.mjs](../../tests/unit/collapsible-panel-style.test.mjs) (jede Klasse direkt am Panel wird gegen das CSS geprüft), am Verlauf durch [tests/e2e-app/collapsible-section-collapse.spec.js](../../tests/e2e-app/collapsible-section-collapse.spec.js).
- Das Plugin setzt **`overflow: hidden`** auf das Panel, solange es zu ist und während es auf- oder zuklappt; nach dem Aufklappen nimmt es das Inline-`overflow` wieder weg (`after`-Callback von `in()` in [alpine-collapse](../../public/vendor/alpine-collapse-3.17.6.min.js): `t.style.overflow=null`, sobald die Endhöhe erreicht ist). Absolut positionierte Kinder (Kebab-Menü, Popover) wären also mindestens während der Animation abgeschnitten — die gehören ohnehin per `x-teleport` in den Top-Layer (siehe [„Context-Menu"](menues-popover.md#context-menu-aktionsmenü)), nicht ins Panel. Eine `combobox` darf ins Panel: ihr Dropdown sitzt per `x-anchor:….fixed` ([combobox.js](../../public/js/combobox.js)) `position: fixed` und entkommt dem `overflow` jedes Vorfahren — Grenze ist nur ein Vorfahr mit `container-type`/`transform` (siehe css/CLAUDE.md „`container-type` nie über einem Popover").
- **Kein `x-transition` zusätzlich** aufs Panel (analog `.card`/`cardFadeIn`): zwei konkurrierende Mechaniken auf demselben Element wirken wabbelig. Reduced-Motion braucht keinen Sonderfall — der globale `transition-duration: 0s !important`-Override in [tokens/motion.css](../../public/css/tokens/motion.css) greift, und Alpines Transition-Helper liest die berechnete Dauer.

**Regeln:**
- Chevron rotiert via `.history-chevron.open` (90°). CSS in [public/css/components/primitives.css](../../public/css/components/primitives.css). Nur die Klasse `.open` dreht — **nicht** `.is-open` o.ä.
- Button-Stil `.collapsible-toggle` (uppercase, kleinere Schrift, `inline-flex`). CSS in [public/css/components/primitives.css](../../public/css/components/primitives.css).
- **Plakette im Toggle** steht als direktes Kind hinter dem Label-`<span>`: Anzahl als `.count-badge`, Status/Wert als `.badge.badge--sm` (die normale `.badge` ist grösser als das 11-px-Label). Den Abstand trägt der Gap des Toggles, nie die Karte. Gegated: [badge-single-place.test.mjs](../../tests/unit/badge-single-place.test.mjs), Geometrie in [collapsible-section-collapse.spec.js](../../tests/e2e-app/collapsible-section-collapse.spec.js).
- Kein `<details>`/`<summary>` — nicht stylebar genug, andere optische Sprache.
- **Nicht** für Listen-/Tree-Row-Chevrons verwenden, die per `selectedXId === item.id` oder einer Per-Item-Map (`chapterOpen[id]`, Tree-`item.open`) gesteuert werden — das ist Single-Select-/Tree-Expansion, kein eigenständiger Boolean-Toggle. Dort bleibt die `.history-chevron`-Rotation, der State aber im Selektionsmodell. Ebenso Sonderfälle mit eigener Persistenz (localStorage) oder State, der in eine Berechnung einfliesst.
- **Toggle-Button NICHT lokal auf `display: flex; width: 100%` umstellen.** Hat in der Vergangenheit horizontalen Wackel-Shift beim Öffnen verursacht (PDF-Export-Karte). Block-Stapelung kommt vom `.collapsible-wrap`-Container, nicht vom Button selbst.
- **„Wackelt beim Öffnen"-Symptom** = Chevron-Rotation läuft nicht ODER Toggle ist auf full-width gestreckt. Ursache 1 (vertikal): `--transition-slow` ist invalid (z.B. zirkuläre Definition) → in DevTools auf `0.15s ease` prüfen; Token reparieren reicht für die ganze Karte. Ursache 2 (horizontal nach rechts): Toggle ist `display: flex; width: 100%` und ändert beim Klick die Layout-Box → Default `inline-flex` zurücksetzen, in `.collapsible-wrap` einwickeln. Springt die **Höhe** statt zu gleiten, fehlt das collapse-Plugin (Core-Stub warnt in der Konsole) oder das Panel trägt eine eigene `height`/`max-height`-Regel, gegen die das Plugin anschreibt. **Ruckelt es am Ende des Zuklappens** (bzw. am Anfang des Aufklappens), trägt das Panel Padding/Margin/Border — Styling ans Kind verlegen (siehe oben).

**Beispiele:** Kontinuitäts-Zusammenfassung [public/partials/kontinuitaet.html](../../public/partials/kontinuitaet.html), Figuren-Legende [public/partials/figuren.html](../../public/partials/figuren.html), PDF-Export-Sektionen [public/partials/pdf-export.html](../../public/partials/pdf-export.html).

---

## Tabs / Modus-Toggle

**Use:** Tab-Reihen mit Panels (PDF-Export), Ansichts-Umschalter (Liste / Grid) **und** Filter mit wenigen Optionen (Fehler-Heatmap: offen / angewendet / alle). Eine Optik, ein Kern.

**`.tabs` oder `segToggle` — die Regel:** `.tabs` steuert, **was die Ansicht zeigt** — ein anderes Panel, einen anderen Modus derselben Liste (Volltext/semantisch, Häufigkeit/Schlüsselwörter), einen Filter oder Umfang der Treffer, einen Schwellwert der Anzeige. `segToggle` **setzt einen Wert** in einer dichten Zeile — Formularfeld, Zuordnungsliste, Editor-Panel, Canvas-Toolbar über einer Grafik, Sortierung im Spaltenkopf, Theme-Wahl. Prüffrage: ändert der Klick, was ich sehe (→ `.tabs`), oder stelle ich etwas ein, das gespeichert oder auf ein Objekt angewendet wird (→ `segToggle`)? Kein drittes Umschalter-Muster daneben (keine `*-mode-btn`, kein eigenes Segmented).

**Pattern: `.tabs` / `.tabs-btn` / `.tabs-btn--active`** ([public/css/components/tabs.css](../../public/css/components/tabs.css)). Aktiv = Akzentfarbe + 2px-Band an der Unterkante, ohne Flächenton; eckig. In der `.filter-bar` übernimmt die Reihe Höhe und Radius der Nachbarn.

**Horizontal scrollbar ist Basis-Verhalten** (nicht Modifier, nicht viewport-gegated): eine Reihe, die breiter ist als ihr Platz, scrollt statt zu clippen — auf **jeder** Breite. Der Scrollbalken selbst ist ausgeblendet (`scrollbar-width: none`), weil ein Gutter in einer ~27–34px hohen Reihe die Höhen-Invariante der `.filter-bar` bricht; die Scrollbarkeit zeigt stattdessen ein Rand-Schatten, der nur an der jeweils weggescrollten Seite erscheint (`background-attachment: local, scroll`-Trick). **Nicht** stattdessen einen Viewport-Breakpoint bauen: der Platzmangel entsteht an der Komponente (schmale Karte, Header-Flex-Item), nicht am Viewport.

**Komponente `Alpine.data('tabs')` (Pflicht für Tab+Panel-Sets)** ([public/js/tabs.js](../../public/js/tabs.js)) — hält den aktiven Tab und verknüpft Tab und Panel; die Reihe selbst läuft über `x-tab-row` (unten). Die Komponente rendert die Buttons **nicht** selbst (Labels sind pro Karte unterschiedlich i18n-präfixiert, einzelne Tabs bedingt sichtbar) — sie liefert State + drei x-bind-Spreads. Wrapper umschliesst Button-Reihe **und** Panels:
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
- Referenz: [public/partials/pdf-export.html](../../public/partials/pdf-export.html), [public/partials/epub-export.html](../../public/partials/epub-export.html), [public/partials/book-settings.html](../../public/partials/book-settings.html), Admin-Einstellungen (Reiterliste aus [admin-settings-tabs.js](../../public/js/admin/admin-settings-tabs.js), Provider-Unterreiter) und Admin-Benutzer.

**Direktive `x-tab-row` (Pflicht für jede Reihe ohne `tabs()`)** ([public/js/tab-row.js](../../public/js/tab-row.js)) — ein Kern für aktiven Zustand, ARIA, Klick, Tastatur, Mausrad und Mitscrollen: der aktive Reiter ist immer zu sehen, auch nach Permalink oder Palettensprung. Am Knopf steht nur der Schlüssel (`data-tab`), kein `:class`, `@click`, `role` oder `aria-*`. Eine Direktive statt `x-data`, weil ein eigener Scope `$root` für ein Board oder einen Graphen darin verböge.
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
- **Ein einzelner An/Aus-Filter ist keine Reihe**, sondern ein [`.filter-chip`](plaketten.md#chips-chip-filter-chip) (Kontinuität «Nicht mehr gemeldet», Weltfakten «Real widerlegt»).
- Gegated: [tabs-single-place.test.mjs](../../tests/unit/tabs-single-place.test.mjs), Verhalten: [tab-row.spec.js](../../tests/e2e-app/tab-row.spec.js).

**Count-Badge** (optional, z.B. für Filter-Tabs): `.count-badge.tabs-btn-count` als zweites Span-Kind im Button (Optik aus [Zähler-Plakette](plaketten.md#zähler-plakette-count-badge)). Aktiver Tab tönt das Badge primary-getintet, disabled-Tabs dimmen es.
```html
<button class="tabs-btn" :disabled="count === 0">
  <span x-text="label"></span>
  <span class="count-badge tabs-btn-count" x-text="count"></span>
</button>
```

**Disabled-Tabs:** native `:disabled` (oder `aria-disabled="true"`) → ausgegraut, kein Hover, `cursor: not-allowed`. Pflicht-Pattern für Filter-Tabs mit leerem Bucket (kein Click ins Nichts). Beispiele: [public/partials/kontinuitaet.html](../../public/partials/kontinuitaet.html), [public/partials/szenen.html](../../public/partials/szenen.html).

**Modifier `.tabs--scrollable`** macht die Reihe block-level, sodass sie die Container-Breite füllt statt auf Content-Breite zu schrumpfen (nützlich für Tab+Panel-Sets, damit die Reihe so breit wie das Panel darunter ist). Das Scrollen kommt aus der Basis — der Modifier entscheidet nur die Breite. Beispiel: PDF-Export-Tabs ([public/partials/pdf-export.html](../../public/partials/pdf-export.html)).

**Modifier `.tabs--fullwidth`** für Reihen, bei denen Buttons gleichberechtigt die volle Container-Breite teilen sollen (statt inline-flex zu Content-Breite). Beispiel: Ansichten der Figuren-Karte ([public/partials/figuren.html](../../public/partials/figuren.html)).

**Tab-Reihe im `.card-header`:** eine `.tabs` in der `.card-actions` bekommt auf Touch (≤700px) die **eigene, volle Zeile** ([card-form/card-shell.css](../../public/css/components/card-form/card-shell.css)) statt neben dem 55%-Floor der Titelspalte zu stehen. Als Scroll-Container ist ihre automatische Minimalbreite 0 — ohne die Ausnahme bleibt ein ~120px-Splitter, in dem ein halber Tab steht. Beispiele: Fehler-Heatmap, Redundanz.

**Tab-Panels brauchen eigenes Padding (Pflicht).** `.tabs` rendert nur die Button-Reihe — **kein** umschliessender Container/Box um die Panels. Der zugehörige Panel-Container sitzt deshalb sonst bündig an Tab-Reihe und Kartenrand. Der Panel-Container bekommt darum `padding: 1rem 0.875rem 0.75rem` (Top-Abstand zur Tab-Reihe + horizontaler Innenabstand). Die drei Export-Karten teilen sich dafür `.export-tab-panel` ([public/css/book/export-shared.css](../../public/css/book/export-shared.css)); Karten mit content-abhängigem Padding definieren weiterhin eine eigene `*-tab-panel`-Klasse in der Karten-CSS, nicht generisch in `tabs.css`.

---
