# Combobox (Auswahlfeld)

Teil von [DESIGN.md](../../DESIGN.md).

## Combobox (Auswahlfeld)

**Use:** Jedes Auswahlfeld. Ersetzt natives `<select>`.

**Markup + Pflicht-Attribute** stehen in [CLAUDE.md](../../CLAUDE.md) (harte Regel „Combobox statt `<select>`"), weil Architektur (`x-data="combobox(...)"`, `x-modelable`, `x-effect`-Datenfluss) primär Alpine-Verhalten ist.

**Hier (visuelles):**

**Grösse muss mit umliegenden Form-Elementen matchen** — Combobox in Zeile mit `<input>`/`<button>` MUSS dieselbe Geometrie haben. Helper ist per Default **compact**; neben default-Input/Button → Object-Form `combobox({ placeholder, compact: false })`. Details + Compact-/Default-Sets siehe [Regel: Gleiche Höhe pro Form-Zeile](formulare.md#regel-gleiche-höhe-pro-form-zeile). **Innerhalb `.card-form-row`** rendert auch eine compact-Combobox automatisch in Feldgrösse (volle Höhe + Surface-Hintergrund), damit sie zu den `<input>`-Feldern derselben Form passt — CSS-Override in `combobox.css`, kein Per-Call-Flag nötig.

**Mobile = am Trigger verankert wie Desktop** — das Dropdown öffnet auf allen Geräten direkt unter dem Trigger (x-anchor, Flip nach oben wenn unten kein Platz). Kein Bottom-Sheet, kein Backdrop — das Popup bleibt im Kontext des angetippten Felds. Auf Touch (`innerWidth <= 600` **oder** `(hover: none) and (pointer: coarse)` — letzteres erfasst Tablets/breite Phones) wird **nicht** auto-fokussiert: der Fokus würde die Bildschirm-Tastatur öffnen, deren `resize` das verankerte Popup verschöbe; die Liste ist auch ohne Fokus voll bedienbar (`_isMobile()` in `combobox.js` steuert diesen Auto-Fokus-Skip). Tippt der User auf Touch selbst ins Suchfeld, schliesst ein Scroll ausserhalb die Liste nicht — das ist der Browser, der das Feld über die Tastatur schiebt; x-anchor führt nach. Touch-Verhalten allgemein: [Touch](grundlagen.md#touch-ipad-tablets-phones). Lange Labels wrappen auf `max-width: 600px` statt zu ellipsen, und das Suchfeld nutzt dort `font-size: 16px` (verhindert iOS-Zoom).

**Positionierung via x-anchor (Floating UI)** — das Popup wird über `x-anchor:bottom-start.fixed="$refs.cbTrigger"` am Trigger verankert (Desktop wie Mobile). `.fixed` = `position: fixed`-Strategie (entkommt overflow-clippenden Vorfahren), Flip nach oben passiert automatisch wenn unten kein Platz ist, und Floating UIs `autoUpdate` zieht das Popup bei Scroll **nach** (kein Close-on-Scroll mehr). Nur die Mindestbreite wird selbst gesetzt (`ddWidth` als `min-width`, = Trigger-Breite, min. 180px compact); längere Labels (Kapitel-Satztitel) verbreitern die Liste bis `max-width: min(28rem, 100vw − Rand)` ([combobox.css](../../public/css/components/combobox.css)); am Viewport-Rand rückt Floating UI (shift) sie ein. Plugin: `vendor/alpine-anchor-3.17.6.min.js`, geladen vor dem Alpine-Core. **`.fixed` gibt es erst ab anchor 3.15.x** — ältere Builds hardcoden `position: absolute`. **Voraussetzung:** kein Vorfahr darf `transform`/`will-change`/`contain` tragen — das etabliert einen Containing-Block für das `position: fixed`-Popup, dessen viewport-relative Koordinaten dann falsch liegen (landet in der Karte statt am Trigger); `.card` nutzt darum `animation-fill-mode: backwards`, nicht `both`.

**Geometrie via `_rootEl`, nicht `this.$el`** — Combobox-Methoden, die zur Laufzeit aus dem `@click` des (selbst-gerenderten) Triggers laufen, dürfen NICHT `this.$el` benutzen: Alpine löst `$el` dort auf den Trigger-Button auf, nicht auf den Wrap. `init()` cacht `this._rootEl = this.$el` (init-Kontext = Wrap), alle Laufzeit-Methoden nutzen `_rootEl`. Siehe Memory „Alpine $el vs Root".

**Klassen** ([public/css/components/combobox.css](../../public/css/components/combobox.css)):
- `.combobox-wrap` — Wrapper, vom Helper auto-gesetzt (mit `--compact` per Default).
- `.combobox-trigger` — Button-Look (gleiche Höhe wie `<input>` über `--size-default-padding-y`).
- `.combobox-chevron` — Disclosure-Marker `▾`, rotiert via `.combobox-chevron--open` 0°→180°.
- `.combobox-dropdown` — Popover-Liste (Flip nach oben macht x-anchor automatisch, keine eigene Klasse).
- `.combobox-search` — Input innerhalb Dropdown.
- `.combobox-option` / `.combobox-option--hl` (Tastatur-/Hover-Markierung) / `.combobox-option--selected` / `.combobox-empty`.
- `.combobox-option__label` / `.combobox-option__sub` — Label-Zeile + optionale gedämpfte Zweitzeile.

**Regel:** Wrapper-Div leer lassen (Helper überschreibt `innerHTML`). Pflicht-Pattern: `x-data="combobox(placeholder, emptyLabel?)" x-modelable="value" x-model="ref" x-effect="options = …"`.

**Optionale Zweitzeile:** Eine Option darf neben `{ value, label }` ein `sublabel` tragen (`{ value, label, sublabel }`). Die Combobox rendert es als gedämpfte zweite Zeile unter dem Label und bezieht es in die Such-Filterung mit ein. Fehlt `sublabel`, bleibt die Option einzeilig (rein additiv, alle bestehenden Comboboxen unverändert). Use-Case: Kontext zur Auswahl (z. B. Figuren-Import-Picker zeigt Hauptkapitel · Beruf · Jahrgang).

**Optionale Gruppen-Header:** Eine Option darf ein `group` tragen (`{ value, label, group }`). Die Combobox fügt vor dem ersten Element jeder Gruppe einen nicht auswählbaren Header (`.combobox-group`, `role="presentation"`) ein — die Optionen müssen dafür bereits **nach Gruppe sortiert** geliefert werden (gleiche Gruppe = zusammenhängend). Tastatur-Nav überspringt Header automatisch (`highlighted` indexiert weiter nur die Optionen). Eine Option darf in mehreren Gruppen erscheinen (gleicher `value`, unterschiedliche `group`) — Auswahl togglet den Wert überall. Fehlt `group` auf allen Optionen, rendert die Liste byte-gleich ohne Header (rein additiv). Kombinierbar mit `multiple: true` + `sublabel`. Use-Case: Beat-Edit-Figurenwahl gruppiert nach Kapitel (Kapitel → Figur A, Figur B).

### Catalog-Filter-Spezialisierung

Filter-Comboboxen in Katalog-Karten (Figuren/Orte/Szenen/Ereignisse/Songs/Weltfakten/Kontinuität/Plot) nutzen den dünnen Wrapper `catalogFilter(kind)` aus [public/js/catalog-filter.js](../../public/js/catalog-filter.js). Erbt die volle Combobox-Mechanik via `comboboxData`-Factory und reicht nur Placeholder + Empty-Label per Filter-Typ rein. Spart pro Aufruf vier i18n-Lookups und zentralisiert die Label-Konvention.

`kind`-Werte: `figur`, `chapter`, `page`, `ort`, `szene`. Erweiterung (z. B. `tag`, `datum`): `FILTER_KINDS` in `catalog-filter.js` ergänzen + i18n-Keys `filter.<kind>` / `filter.all<Kind>s` in beiden Locales anlegen.

Pflicht-Pattern (gleiche 3 Attribute wie `combobox`, nur `x-data` schrumpft):

```html
<div x-data="catalogFilter('figur')"
     x-modelable="value" x-model="$store.catalogUi.szenenFilters.figurId"
     x-effect="options = $store.catalog.figuren.filter(...).map(...)"></div>
```

`@combobox-change`, `:class="{'combobox-wrap--disabled': _disabled}"` und alle weiteren Combobox-APIs funktionieren unverändert.

**Kapitel-/Abschnitts-Filter (`chapter`/`page`) arbeiten auf IDs:** Feld `kapitelId`/`seiteId`, Optionen aus `$app._kapitelOptionen(ids)`/`_seitenOptionen(ids)`, wirksam nur über `activeFilterId` — nie `{ value: name, label: name }`. Regel und Begründung: [docs/chapter-hierarchy.md](../chapter-hierarchy.md#kapitel-und-abschnitte-per-id-nie-per-name).

### Entity-Picker-Spezialisierung

Auswahl-Comboboxen für **Buch-Entitäten** (Figur/Kapitel/Werkstatt-Figur wählen, cascading Kategorie→Ziel) nutzen `entityPicker(spec)` aus [public/js/cards/entity-picker.js](../../public/js/cards/entity-picker.js). Im Unterschied zu `combobox`/`catalogFilter` baut die Komponente die Optionen **selbst** aus der Quelle — `options` ist ein reaktiver Getter, deshalb **kein `x-effect` im Konsumenten** (weniger Verdrahtung, eine SSoT für die Optionsbildung). Erbt die volle Combobox-Mechanik via `comboboxData`-Factory; ein interner Memo verhindert teure Rebuilds.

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

**Global gelöst** in [public/css/components/combobox.css](../../public/css/components/combobox.css) (`@media (max-width: 600px)`):

- `.combobox-dropdown { max-width: calc(100vw - 16px) }` — Hard Cap gegen Viewport.
- `.combobox-wrap--compact .combobox-dropdown { left:0; right:0; min-width:0; max-width:100% }` — Dropdown bindet an Wrap-Breite, kein 180px-Minimum mehr.
- `.combobox-option { white-space: normal; overflow-wrap: anywhere }` — lange Labels wrappen statt zu überlaufen.

**Regel:** Keine per-Karte Mobile-Override mehr für Dropdown-Breite / Option-Wrap. Wer eine compact-Combobox in einer schmalen Mobile-Spalte nutzt, bekommt das Verhalten geschenkt. Falls eine Karte _absichtlich_ ein anderes Layout will (z. B. fixe Breite), das pro-Karte begründen und im Karten-CSS überschreiben — nicht im Combobox-Default.

### Reaktivität bei Datenquelle aus Karten-Scope (häufiger „Liste leer"-Bug)

`<div x-data="combobox(...)">` ist eine **nested x-data** innerhalb der Karten-x-data. Methods am Karten-Scope, die in `x-effect` der Combobox aufgerufen werden und **reaktive Karten-Daten via `this.xxx` lesen**, werden nicht zuverlässig getrackt — Combobox bleibt leer, auch nachdem die Daten nachgeladen wurden. Bestätigt durch Werkstattkommentar bei [`ideenMovePickerOptions` in public/js/app.js](../../public/js/app.js) („x-effect der Combobox-Sub-x-data nur `$app`/Magics, nicht Karten-Methoden sieht").

**Symptom:** eine Combobox, deren Optionen-Methode reaktive Karten-Daten liest (z. B. eine Schriftliste aus `this.fontList`), bleibt leer. Statische Listen (Seitengröße, Spalten, Kapitelumbruch) funktionieren — keine reaktive Datenquelle.

**Etablierter Workaround in der Codebase:** [`figurenKapitelOptionen`](../../public/js/cards/figuren-card.js), [`ereignisseKapitelOptionen`](../../public/js/cards/ereignisse-card.js), [`kontinuitaetKapitelOptionen`](../../public/js/book/kontinuitaet.js) — Datenzugriff explizit über `window.__app.xxx`, nie über `this.xxx`.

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

**Status PDF-Export:** Alle 12 Comboboxes in [public/partials/pdf-export.html](../../public/partials/pdf-export.html) verwenden Variante 1 (Inline-Expression im `x-effect`). Karten-lokaler State (`fontList`, `profiles`, `activeProfile`) wird direkt im Effect-Body gelesen; die früher vorhandenen Option-Builder-Methods sind ersatzlos entfernt.

---
