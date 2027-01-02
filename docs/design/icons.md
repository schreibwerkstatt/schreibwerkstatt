# Icon-Vokabular und Icon-System

Teil von [DESIGN.md](../../DESIGN.md).

## Action-Icon-Library (verbindlich)

**Use:** Das **verbindliche** Vokabular für Aktions-Buttons der ganzen App. Jedes neue Frontend-Feature nutzt es — keine parallelen Button-Erfindungen. Ziel: eine einheitliche, „echte App"-Frontend-Erfahrung. Gegated durch [tests/unit/button-icons.test.mjs](../../tests/unit/button-icons.test.mjs) (läuft in `npm run test:unit`).

**Die Bausteine** (alle weiter unten im Detail dokumentiert):
- [Icon-System](#icon-system-lucide-sprite) — Lucide-Sprite `<svg class="icon"><use href="/icons.svg#name"/></svg>`. **Einzige** Icon-Quelle.
- [Icon-Button](aktionen.md#icon-button-icon-btn) — `.icon-btn` (outlined) / `.icon-btn--ghost` (transparent bis Hover) für Icon-only-Aktionen. `.icon-btn--success` (grüner Bestätigungs-Akzent).
- [Icon-Button-Count-Badge](aktionen.md#icon-button-count-badge-icon-btn-badge) — Zähler oben rechts (`.icon-btn-badge`); Achtungs-Punkt ohne Zahl via `.icon-btn--attention`.
- [Hover-Reveal](aktionen.md#hover-reveal-item-aktionen-auf-zuwendung) — Item-Aktionen erst auf Zuwendung (`.hover-reveal-host` / `.hover-reveal`).
- [Toolbar-Action-Group](aktionen.md#toolbar-action-group-segmentierter-icon-cluster-neben-form-feldern) — segmentierte Icon-Reihe.
- [Context-Menu](menues-popover.md#context-menu-aktionsmenü) — `⋯`-Menü am Knopf (`menu()`) oder teleportiert mit Rechtsklick + Long-Press (`actionMenu`), Einträge mit `.context-menu-item--icon`.
- [Picker-Popover](menues-popover.md#picker-popover-picker-popover) — am Knopf verankerte Auswahl an einem Element (verknüpfen, verschieben, zuordnen), Kopf nennt das Element.
- [Auswahl-Leiste](listen-tabellen.md#auswahl-leiste-selection-bar) — Sammelaktionen für mehrere markierte Zeilen einer Liste/Tabelle (`.selection-bar`, `selection-bar.js`).
- [Sofort-Tooltip](rueckmeldungen.md#sofort-tooltip-data-tip--default-variante) — `data-tip` (Pflicht bei Icon-only) + `aria-label`.

**Regeln (verbindlich):**
- **Icon-only** für: Toolbars, Header-Action-Cluster (`.card-actions`), Editoren, Close, Inline-Item-Aktionen (Löschen/Entfernen), Toasts. Pflicht: `data-tip` **und** `aria-label` (Label lebt im Tooltip).
- **Zeilen- und Detail-Aktionen sind icon-only**, auch tief in Aufklappern: Bearbeiten, Löschen, Entfernen, Zusammenführen, Ähnliche Stellen, Wiederherstellen, Kopieren, einzelnen Vorschlag übernehmen/verwerfen, Aktionen der [Auswahl-Leiste](listen-tabellen.md#auswahl-leiste-selection-bar). Sagt der Tooltip-Text allein nicht, was der Knopf tut, steht die Aktion davor (`t('…action') + ': ' + t('…tip')`). **Text behält:** was erst der Wortlaut erklärt («So gewollt», «Doch ein Fehler», «Auf Anna umhängen»), zwei ähnliche Aktionen nebeneinander («Wiederherstellen» / «Stand davor»), folgenschwere seltene Schritte (Buch übergeben, alle löschen), der erste Schritt einer leeren Ansicht. Ein Knopf, der nur «Löschen», «Entfernen» oder «Bearbeiten» heisst, ist gegated, auch im Admin.
- **Icon + Label** behalten: primäre Formular-Aktionen im Footer/Settings (z.B. „Speichern"), prominente nav-Buttons mit Text (Revisions Vor/Zurück). Label = Klarheit + A11y. Konsistenz kommt hier aus dem [Button-System](aktionen.md#buttons), nicht aus Icon-only.
- **Schliessen = immer `x`** (Sprite), nie `×`/`&#x2715;`/Text-„Schliessen". Siehe Icon-Liste unten.
- **Destruktiv** (Löschen) = `trash`; **Entfernen/Chip/Dismiss** = `x`. Andere Semantik als Schliessen.
- **Bündel-Trenner = `.action-sep`** (siehe [Aktions-Trennstrich](bereiche.md#aktions-trennstrich-action-sep--ssot-für-gebündelte-aktionsreihen)). Zerfällt eine Icon-Aktionsreihe semantisch (z.B. „Form bestätigen/abbrechen" ↔ „Datensatz verwerfen/löschen"), trennt **ausschliesslich** `<span class="action-sep" aria-hidden="true">` die Bündel — nie ein `border`-Hack oder `<hr>` pro Feature.
- **Einheitliche Glyph-Grösse** für Icon-only Action-/Close-Buttons: `<svg.icon>` ist per Default `1em`, würde also mit der font-size jedes Buttons driften (Card-Close 18px, Toast 16px, Find 15px …). Darum normalisiert [components/icon-btn.css](../../public/css/components/icon-btn.css) die Glyph-Grösse aller Icon-only Action-/Close-Buttons auf `var(--icon-size-action)` (Token in [tokens/typography.css](../../public/css/tokens/typography.css)) — auf Desktop und Touch gleich, die Knöpfe wachsen auf Touch nicht ([Touch](grundlagen.md#touch-ipad-tablets-phones)). Neuer Icon-only Close-/Action-Button → in die Selektor-Liste dort aufnehmen.
- **Reaktive Icons** via `<use :href="…">`, nie `x-text` (killt das SVG).
- **Verboten:** Unicode-Glyphen als Icon-Inhalt eines Buttons (`× ✕ ↑ ↓ ← → ⤢ ⛶ …`). Ausnahme nur als visuell versteckter Fallback in `.history-chevron`-SPANs (kein Button).
- **Neue Aktion** → erst Icon-Map (Icon-System + Icon-Button) prüfen/erweitern, Sprite-Symbol in [public/icons.svg](../../public/icons.svg) ergänzen, `SHELL_CACHE` bumpen.

**Guard-Test** ([tests/unit/button-icons.test.mjs](../../tests/unit/button-icons.test.mjs)) prüft über alle `public/partials/*.html` + `index.html`: (1) kein Button hat eine Unicode-Glyphe als Icon-Inhalt; (2) jeder `.icon-btn` enthält ein `<svg class="icon"><use…>`; (3) jeder Button in einer `.card-actions`-Leiste ist ein Icon-Button **oder** trägt `data-label-ok` (= bewusst beschriftete primäre Aktion wie Speichern/Export/Abbrechen). `.tabs-btn` (Modus-Toggle) und `admin-*`-Partials (internes Tooling, label-lastige Konvention) sind von (3) ausgenommen. (4) Im `.card-header` (auch `.card-header-aside`) ist jeder Button ein reiner `.icon-btn` mit `data-tip` und `aria-label`; Icon mit Text daneben zählt nicht, und `data-label-ok` reicht dort nicht. Beschriftet bleibt nur Speichern/Export/Abbrechen in den Partials aus `HEAD_LABEL_ALLOW` (mit Grund). Neuer „klassischer" Button → CI rot.

---

## Icon-System (Lucide-Sprite)

**Use:** Single Source of Truth für alle UI-Icons. Lucide-Icon-Set (ISC, [lucide.dev](https://lucide.dev)) als statischer SVG-Sprite. Keine Unicode-Glyphen als Icons mehr.

**Sprite:** [public/icons.svg](../../public/icons.svg) — `<symbol id="…" viewBox="0 0 24 24">` pro Icon. Stroke/Fill werden NICHT auf den Pfaden gesetzt; sie erben über die `.icon`-CSS-Klasse (Shadow-DOM-Cascade).

**CSS:** [public/css/components/icons.css](../../public/css/components/icons.css). Klasse `.icon` setzt `width/height: 1em`, `fill: none`, `stroke: currentColor`, `stroke-width: 2`, `stroke-linecap/linejoin: round`, `vertical-align: -0.125em`, `pointer-events: none`. Skaliert automatisch über `font-size` des Parents.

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
- Feedback: `thumbs-up` / `thumbs-down` (Daumen unter einer Chat-Antwort, `.icon-btn--ghost` mit `:aria-pressed` — [chat-feedback.html](../../public/partials/chat-feedback.html))
- Seiten-Actions: `spell-check` (Lektorat/Prüfen), `pencil` (Bearbeiten), `maximize` (Fokus-Editor), `message-square` (Abschnitts-Chat), `lightbulb` (Ideen), `share-2` (Seite teilen)
- Seitenbaum / Navigation: `rotate-cw` (Seiten neu laden), `list-tree` (Buch organisieren), `download` (Export), `book-open` (Seite öffnen)
- Clients: `laptop-minimal` (macOS-App), `smartphone` (Android-App), `puzzle` (Chrome-Erweiterung) — je einmal pro Client und Oberfläche: im CTA-Button der Landing-Client-Sektion und im Zeilen-Kopf der Profil-Download-Zeile. Die Landing lädt dafür `css/components/icons.css` mit (pre-auth erlaubt über den `/css/`-Prefix, Sprite über `/icons.svg` in `PUBLIC_ASSETS`).
- **Schliessen: immer `x`** (Lucide) — alle Karten-/Panel-/Overlay-Close-Buttons rendern das `x`-Sprite-Icon, nie ein `×`/`&#x2715;`-Glyph oder ein Text-„Schliessen". Basis ist das Primitive **`.btn-close`** ([components/btn-close.css](../../public/css/components/btn-close.css)): es trägt den invarianten Kern (randlose Fläche, `inline-flex`-Zentrierung, Ruhefarbe, Hover), die Varianz läuft über `--close-size` / `--close-pad` / `--close-color`. Adoptiert: `.figur-lookup-close`, `.synonym-picker-close`, `.heatmap-detail-close`. `.btn-card-close` gehört nicht zur Familie: er steht im Kartenkopf neben den Aktions-Icons und trägt deren Ghost-Optik (siehe „Header-Action-Buttons"). Noch mit eigener Vollkopie und **bei Berührung nachzuziehen**: `.edit-find-close`, `.book-editor-find-close`, `.entity-popover-close`, `.job-toast-close`, `.revision-viewer__close`, `.shortcuts-close` — beim Umstellen den dort bestehenden `font-size`/`padding`-Wert als `--close-size`/`--close-pad` mitnehmen, nicht auf den Default vereinheitlichen. Destruktives Entfernen (Chips, Session/Seite/Kapitel löschen) ist **kein** Schliessen — eigene Semantik.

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
- **`width: 1em`**-Default heisst: Icon-Grösse folgt Parent-`font-size`. Eine andere Grösse setzt der Parent über `font-size`; `.icon--sm` (14 px, dickerer Strich) ist die einzige Variante.

---
