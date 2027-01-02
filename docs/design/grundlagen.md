# Grundlagen und Querschnitt

Teil des UI-Pattern-Katalogs; Verzeichnis und Grundregeln: [DESIGN.md](../../DESIGN.md).

## Token-Pflicht (keine ad-hoc-Werte)

Wiederkehrende Werte gehen über Tokens. Ad-hoc-Werte (`box-shadow: 0 4px 12px ...`, `padding: 7px 10px`) nur, wenn keine Token-Variante passt. **Schriftfamilie, Schriftstärke, Opacity, positiver Zeichenabstand und Dauer stehen nie als Rohwert** — gegated: [css-token-literals.test.mjs](../../tests/unit/css-token-literals.test.mjs) (Share-Reader: eigene `--share-fw-*` und `--share-space-*` in `share/theme.css`).

| Bereich | Tokens | Verwendung |
|---------|--------|------------|
| **Schatten** | `--shadow-sm` (Sheet-Lift: Seitenblatt, Overlay-Controls), `--shadow-md` (Popover/Dropdown), `--shadow-lg` (Modal), `--shadow-drag` (Karte am Zeiger beim Board-Drag), `--shadow-inset-top` (Job-Queue-Footer) | Drei Erhebungs-Stufen + Inset. Dark-Theme erbt automatisch dunklere Schatten. `.card` ist bewusst **flach** (kein Baseline-/Hover-Schatten — Border + Akzentband tragen die Kante, siehe [„Karten"](karten-layout.md#karten-card)). |
| **Padding** | `--pad-option` (sm/10 = 8px 10px), `--pad-field-compact` (sm/10 = 8px 10px), `--pad-badge` (xs/sm = 4px 8px), `--pad-detail` (sm/md = 8px 12px) | Dropdown-Zeile (Combobox-Option/-Suchfeld/-Leerzeile) · kompaktes Eingabefeld (Seitensuche, Kommentar-/Share-Textarea) · Badges/Tags · Detail-Boxen/Drawer-Inhalt. Gleicher Wert, zwei Bedeutungen: `option` und `field-compact` dürfen auseinanderlaufen. Nur aus `--space-*` zusammengesetzt, nie mit rohem Wert (gegated, s. Spacing). |
| **Spacing** | Hauptstufen `--space-2xs` (2px), `--space-xs` (4px), `--space-sm` (8px), `--space-md` (12px), `--space-lg` (16px), `--space-xl` (24px), `--space-2xl` (32px); Zwischenstufen mit Pixel-Namen `--space-1`/`-3`/`-5`/`-6`/`-10`/`-14`/`-18`/`-20`; Karten-Rhythmus `--card-gap-section` (16px) / `--card-gap-tight` (8px) | Margins, Paddings, Gaps. Ein Pixel-Name ist eine Zwischenstufe neben dem 4-px-Raster (rund ein Viertel aller Verwendungen) — für dichte UI-Reihen, nicht als Erstwahl. Im Kartenkörper und unter Toolbars `--card-gap-*` statt der rohen Stufe. Die Stufenliste ist fest: eine neue Stufe ist eine Entscheidung, kein Nachtrag. Roher `px`/`rem`-Wert in Margin/Padding/Gap nur mit Allowlist-Eintrag; `--pad-*`, `--card-gap-*`, `--size-*-padding` in `tokens/` nur aus `--space-*` zusammengesetzt ([spacing-scale.test.mjs](../../tests/unit/spacing-scale.test.mjs), Ratsche); ein Fallback auf einen Token muss dessen Wert tragen ([css-token-fallback.test.mjs](../../tests/unit/css-token-fallback.test.mjs)). |
| **Transition** | `--transition-fast` (0.1s), `--transition-base` (0.12s), `--transition-slow` (0.15s), `--transition-emphasized` (0.3s) | Standard-Cadence. Emphasized für Modal/Drawer-Slides, Card-Eingang, längere Fades. **NIE als `--x: var(--x)` definieren** — zirkuläre Custom-Property ist invalid → ganze `transition`/`animation`-Property kippt auf Default `0s` → Chevron-Rotationen, `cardFadeIn`, Hover-Tints sind tot, Erweiterungen „wackeln" weil Section snappt ohne Chevron-Maskierung. Definitionen müssen Literalwerte tragen, [public/css/tokens/motion.css](../../public/css/tokens/motion.css). `prefers-reduced-motion: reduce` flippt alle Transition-Tokens auf `0s` (globaler Override in derselben Datei). **Easing:** `--ease-out` (Quint, `cubic-bezier(0.22, 1, 0.36, 1)`) für Eingänge — `--transition-emphasized` nutzt es bereits; Hover-Tints/Zustandswechsel bleiben auf `ease`. |
| **Dauer** | `--duration-fast` (0.1s), `--duration-base` (0.12s), `--duration-slow` (0.15s), `--duration-medium` (0.2s), `--duration-emphasized` (0.3s); Schleifen/Hinweise: `--duration-spin` (0.8s), `--duration-pulse` (1.4s), `--duration-flash` (1.6s, einmaliges Aufleuchten nach Sprung), `--duration-breathe` (2.4s) | Reine Dauer ohne Easing — für Kurzschreibweisen mit mehreren Properties (`width var(--duration-medium) ease, left var(--duration-medium) ease`) und Animationen. Die kurzen Stufen fallen bei `prefers-reduced-motion` auf 0s. |
| **Opacity** | `--opacity-soft` (0.85), `--opacity-strong` (0.75), `--opacity-dimmed` (0.6), `--opacity-muted` (0.5), `--opacity-disabled` (0.4), `--opacity-hint` (0.4), `--opacity-faint` (0.35), `--opacity-ghost` (0.2) | Semantische Stufen. `:disabled` immer und nur `--opacity-disabled`; gedämpfter, lesbarer Inhalt `--opacity-dimmed`. Nur `0` und `1` stehen literal. |
| **Muster** | `--hatch-empty` | Schraffur fuer die leere Raster-Zelle (45°, 2px Strich / 6px Periode, liest `--color-border`). Konsument: `.heatmap-cell--empty`, zusaetzlich `opacity: var(--opacity-dimmed)`. Eine Deklaration, damit „nichts da“ ueberall gleich aussieht; keine zweite Schraffur in einer Feature-Datei. |
| **Focus-Ring** | `--focus-ring` (2px solid `--focus-ring-color` = `--color-primary`), `--focus-ring-offset` (2px), `--focus-ring-offset-inset` (-2px); Eingabefelder: `--color-border-focus` | Kein globaler Wildcard-Ring — der Browser-Default bleibt, wo eine Komponente nichts setzt. Wer `outline: none` setzt, liefert im selben Block Ersatz. Siehe „Focus-Visible". |
| **Font-Size** | `--font-size-xs`, `--font-size-mini`, `--font-size-sm`, `--font-size-base`, `--font-size-md`, `--font-size-reading`, `--font-size-lg`, `--font-size-xl`, `--font-size-2xl`, `--font-size-3xl`, `--font-size-4xl` | xs/sm/base/md = UI-Stufen, xs/mini = dichte UI (Caption, Token-Stats); lesbarer Text nie unter 12px. reading = Long-Form (Editor, Seitenansicht) und iOS-Zoom-Schutz (≥ 16px in Eingabefeldern). lg = Sub-Heading. xl = Card-Title-Standard. 2xl = Hero/H1, 3xl/4xl = Hero-Kennzahlen. Roher `px`/`rem`-Wert nur mit Allowlist-Eintrag ([font-size-scale.test.mjs](../../tests/unit/font-size-scale.test.mjs), Ratsche). |
| **Font-Family** | `--font-sans` (Inter), `--font-serif` (Source Serif 4), `--font-mono` (System-Monospace) | UI immer `--font-sans`, Reading-Frame + Headings `--font-serif`. `--font-mono` nur für Code, Logs, Tokens, Pfade, URLs, Tastenkürzel — **nie für Wörter aus dem Text** (Wörterbuch, Befund-Wort): die stehen in `--font-sans`. Kein ausgeschriebener Stack, kein nacktes `monospace` (Browser verkleinert es). |
| **Font-Weight** | `--fw-regular` (400), `--fw-medium` (500), `--fw-semibold` (600), `--fw-bold` (700) | `font-weight: 600` → `var(--fw-semibold)`. |
| **Line-Height** | `--lh-tight` (1.2), `--lh-base` (1.45), `--lh-relaxed` (1.6) | Headings/UI tight, Standard base, Reading-Frame relaxed. Rohwert ausser 0/1 nur im Bestand ([line-height-scale.test.mjs](../../tests/unit/line-height-scale.test.mjs), Ratsche). |
| **Letter-Spacing** | `--tracking-caps` (0.04em), `--tracking-caps-wide` (0.06em) | Nur zu `text-transform: uppercase`: caps für Labels, Badges, Tabellenköpfe; wide für Abschnitts-Titel (`.card-section-title`) und überschriftartige Gruppen-Köpfe. Negatives Tracking der Headings bleibt literal. |
| **Border-Width** | `--border-thin` (0.5px), `--border-thick` (2px), `--border-accent` (3px) | Nur die **Abweichungen** vom Standard sind tokenisiert: dezenter Trenner, kräftige Linie bzw. Akzentkante einer Fläche. Der Regelfall 1px steht literal (`border: 1px solid var(--color-border)`) — die Farbe ist das Token, die Breite nicht. Die 0.5px-Haarlinie zeichnet nur WebKit auf HiDPI (Safari, macOS-Client); Chromium und Firefox runden auf 1px, auch im Layout. Controls, die nebeneinander gleich hoch sein müssen, tragen darum dieselbe Randstufe: Default-`button` 1px wie Input/Select/Combobox-Trigger, `.btn-compact` `--border-thin` wie Compact-Combobox und Filter-Suchfeld ([control-border-parity.test.mjs](../../tests/unit/control-border-parity.test.mjs)). |
| **Radius** | `--radius-none` (Badges/Tags/Pills, Listen-Elemente), `--radius-md` (Inputs, Buttons), `--radius-lg` (Cards, Popover-Menüs, Status-Banner), `--radius-xl` (Modal, Confirm-Dialog, Shortcuts-Panel) | Editorial-Eckig bleibt Leitmotiv (Listen-Elemente hart auf 0), grössere Flächen leicht weichgespült. Nicht zu ad-hoc Pixel-Radius greifen; `calc()` auf `--radius-none` ist sinnlos (0 bleibt 0). |
| **Text-Farben** | `--color-text`, `--color-muted`, `--color-subtle`, `--color-faint` | Body / sekundär / tertiär (alle ≥ 4.5:1) / dekorativ. `--color-faint` ist **nie** lesbarer Text (Skeleton, Fokus-Dim) — tertiärer Text ist `--color-subtle`. **Vollton vs. Schrift:** `--color-success`, `--color-accent`, `--color-pending` und die Severity-Volltöne (`--color-stark/-mittel/-schwach`) sind Flächen-/Rand-/Dot-Farben; als `color:` gilt das `-text`-Pendant (`--color-ok-text`, `--color-accent-text`, `--color-warn-text`, `--color-stark-text`/`-mittel-text`/`-schwach-text`). **Auf `--color-tag-bg`** (Badge, Chip, Zähler) ist Sekundärschrift `--color-tag-text`, nie `--color-muted`/`--color-subtle` — die Tag-Fläche hellt im Dark-Theme auf und drückt muted unter 4.5:1. Gegated: [css-contrast.test.mjs](../../tests/unit/css-contrast.test.mjs) (Token-Paare), [css-rule-contrast.test.mjs](../../tests/unit/css-rule-contrast.test.mjs) (jede Regel mit Schrift und Fläche). |
| **Z-Index** | `--z-base`, `--z-sticky`, `--z-header`, `--z-spellcheck`, `--z-dock`, `--z-popover`, `--z-overlay`, `--z-popover-top`, `--z-toolbar`, `--z-modal`, `--z-banner`, `--z-modal-front`, `--z-toast`, `--z-tooltip`, `--z-boss-screen` | Stapel-Reihenfolge — siehe Section „Z-Index-Stack" unten. |

---

## Motion-Patterns

**Use:** Ein-/Austritte von Karten, Popovers und Menüs. Fünf sanktionierte Mechaniken — keine weiteren Motion-Vokabeln erfinden.

1. **Karten-Eintritt: `cardFadeIn`** (CSS-Keyframe in [card-form.css](../../public/css/components/card-form/card-shell.css), `--transition-emphasized` = 0.3s `--ease-out`, `translateY(8px)` → 0). Kommt automatisch mit `.card`; kein `x-transition` zusätzlich (siehe [„Karten"](karten-layout.md#karten-card)).
2. **Popover-/Menü-Eintritt: `@starting-style`** — display-getriebene Elemente (Alpine `x-show`, selbst gerenderte Dropdowns) faden rein per `transition: opacity var(--transition-base)` + `@starting-style { .x { opacity: 0; } }`. **Nur Opacity** — kein Transform, damit Flip-/Anchor-Messungen (`offsetHeight` im `$nextTick`) unbeeinflusst bleiben. Austritt bleibt instant: ein Menü, das noch ausblendet, steht der nächsten Handlung im Weg. Eigener Eintritt: `.context-menu` ([context-menu.css](../../public/css/components/context-menu.css)), `.combobox-dropdown` ([combobox.css](../../public/css/components/combobox.css)), `.picker-popover`, Kopf-Popovers. **Jede andere Fläche trägt sich in [enter-fade.css](../../public/css/components/enter-fade.css) ein** (Palette, Fassungs-Reader, Popovers am Text, Slash-Menü, Reiter-Inhalt, neue Chat-Nachricht, Hinweisbalken), in beide Listen. Der Focus-Editor ist dort ausgenommen (`body:not(.focus-mode)`): über dem Schreibtext bewegt sich nichts. Gegated: [enter-fade.test.mjs](../../tests/unit/enter-fade.test.mjs).
3. **Kartenwechsel: View Transition** — der generische Karten-Toggle (`_toggleCardGeneric` + Helper `_withCardTransition` in [_shared.js](../../public/js/app/app-view/_shared.js)) wickelt Flag-Wechsel in `document.startViewTransition` (die alte Hauptansicht blendet in `--duration-slow` aus, die neue darunter per `cardFadeIn` ein). Aufgenommen wird nur die alte Ansicht, nie die Wurzel (`:root { view-transition-name: none }`, [layout/view-switch.css](../../public/css/layout/view-switch.css)) und nie die neue Karte: was aufgenommen ist, nimmt bis zum Ende der Blende keinen Klick an. Progressive Enhancement: ohne Support läuft der Callback direkt. Regeln: Netzwerk (`_ensurePartial`) **vor** der Transition; DOM-Endzustand (inkl. `$nextTick`) **im** Callback. Reduced-Motion wird in [tokens/motion.css](../../public/css/tokens/motion.css) via `::view-transition-*`-Override gekappt. Bespoke-Toggles, die den Cross-Fade wollen, nutzen denselben Helper (`toggleKapitelReviewCard`, `selectPage` aus einer anderen Karte). Vor dem neuen Snapshot wartet der Helper höchstens 250 ms auf die Lade-Hooks der eben eingeblendeten Karten (`settleShowLoads` in [card-lifecycle.js](../../public/js/cards/card-lifecycle.js)): die Karte blendet geladen ein statt leer mit nachspringenden Kacheln. Ein `onShow`, das seinen Load per Microtask anstösst, gibt dafür das Promise zurück (Muster: `scheduleLoad` in [book-overview-card.js](../../public/js/cards/book-overview-card.js)). Abschnitt → Abschnitt läuft ohne Transition: die Editor-Karte bleibt stehen, der alte Text bleibt bis zum neuen sichtbar (`resetPage({ keepView })`, gedimmt via `.page-content-view--swapping`). Solange der Callback läuft, rendert der Browser nicht und `requestAnimationFrame` feuert nicht — Alpine wendet `x-show` aber genau dort an. Kippt ein Flag in diesem Fenster hin und her, lief ohne Gegenmittel ein verspätetes Einblenden nach dem letzten Ausblenden (Flag `false`, Karte sichtbar). Abgefangen app-weit in [x-show-guard.js](../../public/js/app/boot/x-show-guard.js) (im `alpine:init`, verspätete Rückrufe laufen nur, wenn sie noch zum zuletzt gewünschten Zustand passen); bei einem Alpine-Update dort prüfen, ob die Interna noch so heissen. Gegated: [view-switch-no-gap.spec.js](../../tests/e2e-app/view-switch-no-gap.spec.js), [notebook-page-skeleton.spec.js](../../tests/e2e-app/notebook-page-skeleton.spec.js), [x-show-guard.spec.js](../../tests/e2e-app/x-show-guard.spec.js). **Kartenwechsel-Indikator:** solange ein Wechsel der Hauptansicht läuft, steht die alte Ansicht deutlich gedimmt (`--opacity-muted`) und klick-gesperrt, mittig im Hauptbereich dreht ein Spinner (`::before`, sticky), oben läuft ein Balken in Akzentfarbe (`::after`, fixed), `.layout-main` trägt `aria-busy` (Klasse `.layout-main.is-view-switching` in [layout/view-switch.css](../../public/css/layout/view-switch.css), Zustand `$store.shell.viewSwitching`, Mechanik ausschliesslich [app/view-switch.js](../../public/js/app/view-switch.js)). Ziel: wer in der Palette Enter drückt, sieht innerhalb ~100 ms, dass etwas geht — gemessen am Prod-Buch (Dark-Theme, CPU 4×): erstes Signal nach ~100 ms, Spinner/Balken laufen ohne Standbild bis zur Karte; ein leichtes Dimmen (0.75) war im Dark-Theme nicht wahrnehmbar. Jeder Pfad, der eine Hauptansicht wechselt, klammert seine Awaits mit `const sw = await startViewSwitch([partials])` … `finally { endViewSwitch(sw) }` und reicht `{ switchToken: sw }` an `_withCardTransition`. Kalt (Partial noch nicht gemountet): Indikator sofort und ein gemalter Frame, **bevor** der blockierende Mount beginnt; warm: erst nach 150 ms, schnelle Wechsel flackern nicht. **Steht der Indikator, läuft kein Cross-Fade:** im Transition-Callback malt der Browser gar nicht, auch Compositor-Animationen frieren ein — das Rendern der neuen Karte sähe wieder tot aus (gemessen ~1 s Standbild); die Karte blendet dann über `cardFadeIn` ein. Der Indikator endet im selben Schritt, der die neue Ansicht einschaltet (beim Cross-Fade im Callback, vor dem neuen Snapshot) — die neue Karte erscheint nie gedimmt. Ein jüngerer Wechsel überholt den älteren (Token), ein hängender geht nach 15 s aus. Kein Opacity-Übergang beim Einblenden (der Frame vor dem Mount zeigte nur den Startwert); Spinner und Balken animieren nur `transform`, damit sie während des Mounts im Compositor weiterlaufen. Ist das Partial nicht ladbar, schaltet der Wechsel nicht um (keine leere Karten-Hülle). Konsumenten: `_toggleCardGeneric`, `closeCard`, `_jumpToMainCard` (Indikator-Sprünge in Recherche/Plot), `toggleKapitelReviewCard`, `selectPage` (`deferClose`). Gegated: [view-switch-indicator.spec.js](../../tests/e2e-app/view-switch-indicator.spec.js), [view-switch.test.mjs](../../tests/unit/view-switch.test.mjs).
4. **Leisten, Seitenbaum, Ablage: `moveLayout(apply)`** ([layout-move.js](../../public/js/app/layout-move.js)) — der Zustand kippt sofort, das Raster steht sofort in der Endlage, danach laufen die Spalten aus ihrer alten Lage dorthin (Web Animations, **nur `transform` und `opacity`**: sie laufen ohne Hauptthread, ein bewegtes `clip-path` zeichnet die Karte in jedem Bild neu): Leisten fahren von rechts herein, der Baum von links, die Karte gleitet dazwischen. Eine ihrer Kanten bleibt dabei stehen (beim Baum die rechte, bei einer Leiste die linke), dort sitzt ein fester Zuschnitt (`data-moving`, [twocolumn.css](../../public/css/layout/twocolumn.css)). Bricht der Lesetext um («kurz gross», schmales Fenster), blendet die Karte ein; löst eine Leiste eine andere ab, blendet sie an deren Platz ein. Wechselt nur der **Seitenbaum** (`moveLayout(apply, { tree: true })`), gleitet die Karte jeder Ansicht, ab 960 px, und der App-Kopf bewegt sich nicht. Der Baum bleibt dabei Spalte und wird neben dem Fenster geparkt (`.layout--sidebar-parked`, `content-visibility`). **Nie `position`, `visibility` oder `pointer-events` am Baum umschalten und keine `[attr] *`-Regel auf ihn:** jedes davon rechnet die Stile aller Zeilen neu, ein Standbild je Wechsel. Was zugeht, blendet in 150 ms zum Rand hin aus (Leiste `data-leaving`: aus dem Fluss, ohne Klicks, schon vor dem Umschalten gesetzt, sonst würde sie ab- und wieder aufgebaut; Baum `data-parking`; beim Ablösen an Ort und Stelle), während der Text schon nachrückt. Leisten ab 1280 px, die Ablage allein ab 1080 px; darunter und bei `prefers-reduced-motion` ohne Bewegung. **Keine Transition auf `grid-template-columns`/`width`** (bricht einen langen Abschnitt in jedem Frame neu um) und **keine View Transition** (hält das Bild vorher an). Leisten und Ablage gehen über `moveAsides` ([aside-change.js](../../public/js/app/aside-change.js)), der Seitenbaum über `toggleSidebar`, die Board-Chats über `toggle<L>`. Gegated: [aside-pair.spec.js](../../tests/e2e-app/aside-pair.spec.js).
5. **Dialoge:** jedes native `<dialog>` blendet samt Hintergrund ein und aus (Regel auf `dialog` in [dialog-shell.css](../../public/css/components/dialog-shell.css), `allow-discrete`) — nichts pro Dialog nötig.

**Hover hat zwei sanktionierte Mechaniken** (nicht mischen, nicht neu erfinden): **(A) Alpha-Wash** — `background: var(--color-hover)` bzw. `color-mix`-Tint (Buttons, Listen-Rows, Options, Ghost-Icon-Buttons); **(B) Fill-Flip/Kanten-Signal** — Hintergrund-/Border-Wechsel auf einen benachbarten Flächen-Token (outlined `.icon-btn` → `--color-surface`, Tabs → Textfarbe, `.card` → Akzent-Border). Neue Komponenten wählen A, ausser sie sind outlined-Chips auf Papier-Ton.

---

## Alpine-Plugins (Inventar)

**Use:** Vier offizielle Plugins sind geladen — vendored unter `public/vendor/alpine-<name>-3.15.12.min.js`, als `<script defer>` **vor** dem Alpine-Core in [index.html](../../public/index.html). Kein Lazy-Load: der Core registriert für jede nicht geladene Plugin-Direktive einen Stub, der beim Antreffen nur warnt.

| Direktive | Plugin | Wofür — und wo die Regel steht |
|---|---|---|
| `x-anchor` | anchor | Popover am Trigger verankern (Floating UI). Siehe „Combobox". |
| `x-trap` | focus | Focus-Trap in Overlays, die kein natives `<dialog>` sind. Siehe „Overlay-Focus-Trap". |
| `x-collapse` | collapse | Animierte Panel-Höhe. Kommt automatisch über `collapsible` — siehe [„Klappbarer Section-Toggle"](tabs-klappen.md#klappbarer-section-toggle-accordion). |
| `x-resize` | resize | ResizeObserver als Direktive. **Nur für neuen Code**, siehe unten. |

**`x-resize` — Regel:** neue Grössen-Beobachtung im Template deklarieren (`x-resize="_bandWidth = $width"`), statt in der Karte einen `ResizeObserver` samt Teardown zu bauen. Die **bestehenden** sechs handgerollten Observer bleiben, wie sie sind ([ereignisse-card.js](../../public/js/cards/ereignisse-card.js), [comment-rail-layout.js](../../public/js/editor/comment-rail-layout.js), [format-marks.js](../../public/js/editor/notebook/format-marks.js), [editor-spellcheck/controller.js](../../public/js/cards/editor-spellcheck/controller.js), [share-reader/layout.js](../../public/js/share-reader/layout.js)) — sie brauchen eigenes rAF-/Doppel-rAF-Scheduling und beobachten teils Elemente, die es zur Init-Zeit noch nicht gibt; `x-resize` kann beides nicht. Kein Retrofit „weil man eh in der Datei ist".

**Nicht geladen, mit Absicht:** `sort` (2D-DnD + Nesting → SortableJS, siehe [sortable-dnd.js](../../public/js/sortable-dnd.js)), `persist` (Keys sind pro User **und** Buch skopiert und stehen erst nach `/config` fest → [local-prefs.js](../../public/js/local-prefs.js)), `intersect` (die vorhandenen IntersectionObserver brauchen `root`/`rootMargin` und dynamische Element-Sets), `mask` (Zahlen-Formatierung gehört in `numInput`, sonst zwei Wahrheiten im selben Feld), `morph` (kein HTML-over-the-wire; Partials werden frisch gemountet). Neues Plugin ⇒ erst hier begründen, dann laden.

---

## Mikro-Typografie (Memory-Regeln)

- **Doppelpunkt als Funktion-Separator:** `Funktion: Target` mit `:`. Nie `·`, auch nicht als Trenner gleichwertiger Angaben (Komma; Gate: [middot-ui](../../tests/unit/middot-ui.test.mjs)).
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
| `960px` | Desktop — hier schaltet [layout/twocolumn.css](../../public/css/layout/twocolumn.css) von einspaltig auf Seitenbaum + Hauptbereich (`min-width: 960px` / `max-width: 959.98px`) | 7 |

**Dokumentierte Abweichungen** (bestehend, nicht ausbauen — neue Komponenten nehmen die Leiter oben):

| Wert | Warum | Nutzung |
|---|---|---|
| `700px` | dichte Karten-Raster, die schon vor Tablet-Breite umbrechen müssen (Recherche-Dialog, Szenen, Figur-Werkstatt, Kapitel-Übersicht) | 22 |
| `640px` | schmales Band für Leisten mit fixer Mindestbreite (Share-Reader-Vorlese-Dock + Leseoptionen, Revisions-Viewer, Folder-Import) | 20 |
| `720px` | Tabellen, die eine Spalte früher als das Tablet-Raster fallen lassen; `min-width: 720px` für die 2er-Spans in Kapitel-Dashboard und „Meine Statistik" | 9 |
| `860px` | Satzbreite des Body (`max-width: 860px` in [layout/base.css](../../public/css/layout/base.css)) — die Dialoge spiegeln sie | 2 |
| `1100px` / `1700px` | Kommentar-Schiene (Share-Reader, Notebook-Leseansicht, Lektorat-Split): ab hier ist Platz für die Margin-Rail bzw. für eine zweite Spalte daneben (`min-width: 1100px` / `max-width: 1099.98px`) | 7 |
| `1280px` | Split mit Leiste: ab hier steht die Leiste neben dem Hauptinhalt ([layout/aside-split.css](../../public/css/layout/aside-split.css); die Board-Chat-Hülle in [chat.css](../../public/css/chat.css) folgt ihr) | 2 |
| `1080px` | Ablage allein neben dem Notebook-Editor, bis `1279.98px` (`.aside-split--solo`, [layout/aside-split.css](../../public/css/layout/aside-split.css)) | 1 |
| `1200px` | Reiter als Spalte neben dem Inhalt ([tabs.css](../../public/css/components/tabs.css)) | 1 |
| `800px` | Bucheditor-Stream | 1 |
| `900px` | Landing-Seite ([landing.css](../../public/css/landing.css)) — Feature-Raster ausserhalb der App-Shell | 1 |

**Container-Queries** (`@container`, messen den Slot statt den Viewport) stehen ausserhalb dieser Leiter, weil ihre Schwelle die Breite der Kachel/Spalte ist: `320px`, `380px`, `480px`, `640px`, `720px`, `40rem` (Ideen-Board-Spalten). Neue Container-Schwellen nach der Breite wählen, ab der der Inhalt nicht mehr passt — nicht nach der Viewport-Leiter.

**Grenzziehung bei einem Paar:** Die zwei Hälften liegen **0.02px** auseinander, nie 1px und nie auf demselben Wert.
- Derselbe Wert überlappt: `max-width: 600px` und `min-width: 600px` greifen bei exakt 600 px **beide**.
- Ein ganzer Pixel lässt eine Lücke: zwischen `max-width: 600px` und `min-width: 601px` greift bei fraktionaler Viewport-Breite (Browser-Zoom, 1.5×-DPI, z. B. 600.5 px) **keine** der beiden Regeln.
- Darum: Gegenstück zur kanonischen `max-width: N` ist `min-width: N.02px` (Share-Reader: [share/layout.css](../../public/css/share/layout.css) + [share/dialogs.css](../../public/css/share/dialogs.css) zu `max-width: 600px` in [share/comments.css](../../public/css/share/comments.css)); Gegenstück zu `min-width: N` ist `max-width: (N−1).98px` (`959.98px` neben `960px`, `1099.98px` neben `1100px`). Die Nachkommastellen sind Absicht, nicht „aufräumen".
- Die mobile-first-Leiter ohne Gegenstück (`body`-Padding in [layout/base.css](../../public/css/layout/base.css)) bildet kein Paar und braucht das nicht.

`1024px` gibt es nicht — der Wert stand hier lange als Soll, kam im Code aber nie vor; die Desktop-Grenze ist `960px`.

### Darkmode

Toggle via `:root[data-theme="dark"]`. **Regel:** Farben/Backgrounds/Borders/Shadows nur über Tokens (`--color-text`, `--color-muted`, `--color-subtle`, `--color-faint`, `--color-bg`, `--color-surface`, `--color-border`, `--shadow-*`, `--card-accent-*`) — kein hartcoded `#hex`/`rgb()`. Tokens spiegeln Light/Dark automatisch in [tokens/colors.css](../../public/css/tokens/colors.css).

Pflicht-Check pro neuer Klasse:
1. Im Dark-Theme öffnen — Kontrast lesbar? (`--color-text` auf `--color-surface` ≥ 4.5:1)
2. Borders sichtbar? (`--color-border`, für Eingaben `--color-border-input`, nicht statisches `#ddd`)
3. Akzentfarben aus `--card-accent-*` (eine Zeile je Akzent, Dark per Formel)?
4. Image/SVG-Assets: hellem Theme-Hintergrund nicht unsichtbar (z. B. dunkles SVG-Icon auf dunklem Surface → `currentColor` oder Theme-spezifischer Filter)?

Neuer Hue / Surface / Border: Token in beiden Theme-Blöcken (`:root` + `:root[data-theme="dark"]`) in [tokens/colors.css](../../public/css/tokens/colors.css) ergänzen. Kein Pro-Karten-`[data-theme="dark"]`-Override — alles über Tokens.

**Browser-Untergrenze: Safari 18 / Chrome 119 / Firefox 128.** Grund ist die OKLCH Relative Color Syntax (`oklch(from …)`), mit der [tokens/colors.css](../../public/css/tokens/colors.css) die Dark-Akzente der Karten ableitet; `color-mix()`, `:has()` und Container-Queries liegen darunter und sind damit ohne Fallback nutzbar. Keine `@supports not (…)`-Ersatzregeln für ältere Browser.

---

## Container-Queries vs. Media-Queries

**Wann was:** Komponente in **fixem Layout-Slot** (Seitenbaum 280 px breit, Modal 600 px max) → `@media (max-width: …px)`. Komponente in **variablem Slot** (Tile-Grid mit `--hero`/`--medium`/small-Spans, Drawer-Content das je nach Höhe scrollt) → `@container (max-width: …px)`.

**Bestehender Stand:**
- [public/css/book-overview/base.css](../../public/css/book-overview/base.css) — `.overview-tile` hat `container-type: inline-size`. Chapter-Row-Reflow (`@container (max-width: 380px)`) bricht 3-Spalten-Grid in Stack, falls Tile auf small fällt.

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

**Touch ändert das Verhalten, nicht die Grösse.** Die App sieht auf dem iPad aus wie auf dem Desktop: gleiche Schrift, gleiche Knopf- und Zeilenhöhen, gleiche Dichte. Keine `@media (pointer: coarse)`-Regel vergrössert Knöpfe, Felder, Comboboxen, Menü- und Baumzeilen oder Symbol-Knöpfe ([icon-btn.css](../../public/css/components/icon-btn.css)). **Why:** die App ist eine dichte Arbeitsoberfläche für wenige, geübte Nutzer; fingergrosse Controls kosten auf dem iPad sichtbar Zeilen und Übersicht, und der Wunsch ist ausdrücklich dasselbe Bild auf allen Geräten. Gegated: [compact-control-height.spec.js](../../tests/e2e-app/compact-control-height.spec.js) (Touch-Höhe = Desktop-Höhe).

Was Touch braucht, ist Verhalten. Bezug ist der **Zeiger**, nicht die Breite — ein iPad im Querformat ist so breit wie ein Laptop: Hover-Ersatz an `@media (hover: none)`, Erkennung in JS über `(hover: none) and (pointer: coarse)`.

- **Kein Tap-Tooltip:** nach einer Touch-Berührung zeigt [tooltip.js](../../public/js/tooltip.js) keinen `data-tip` (emulierte mouseover/focus) — er bliebe sonst über dem angetippten Knopf stehen. `aria-label` bleibt der Name.
- **Long-Press ohne Textauswahl:** Elemente mit `x-long-press` sperren auf Touch Auswahl und iOS-Callout ([context-menu.css](../../public/css/components/context-menu.css)), Eingabefelder darin bleiben markierbar.
- **Kein Fokus-Zoom auf iOS/iPadOS:** [ios-viewport.js](../../public/js/ios-viewport.js) ergänzt dort `maximum-scale=1` (Safari ignoriert es fürs Pinch-Zoom, unterdrückt aber den Auto-Zoom auf Felder < 16px). Die 16px-Regeln je Feld (`max-width: 768px`) bleiben für das Phone-Layout.
- **Prüfen:** iPad-Emulation mit `isMobile: true, hasTouch: true` (Chromium matcht dann `pointer: coarse`/`hover: none`).

---

## Print-Styles

**Status:** Nicht supported. Browser-Print für Karten/Editor ist undefiniert. Wer ein Buch oder einen Bericht als PDF braucht, nutzt den Custom-PDF-Export ([routes/jobs/pdf-export.js](../../routes/jobs/pdf-export.js)).

Kein eigenes `@media print {}` pro Karte einführen — der Aufwand für sauberes Print-Layout wäre erheblich (Page-Breaks, Header/Footer, Schwarzweiss-Fallbacks) und nicht im Scope.

---

## Z-Index-Stack

**Pflicht-Tokens** ([public/css/tokens/scale.css](../../public/css/tokens/scale.css)). Welche Ebene wofür da ist, steht dort an jedem Token. Hartcoded `z-index: 9999` o.ä. nur, wenn der Layer wirklich neu ist — dann Token ergänzen, nicht ad-hoc setzen.

**Regeln:**
- Stapel-Verletzung (Layer X muss über Layer Y liegen, ist aber numerisch darunter) → Token in `scale.css` korrigieren, nicht lokal patchen.
- Zwei Modals gleichzeitig sind verboten (`_closeOtherMainCards` + Confirm-Dialog ist Single-Modal-Garant). Wenn doch → `--z-modal-front` belegt der zuletzt geöffnete.
- `position: fixed` ohne z-index erbt nicht den Stack-Kontext der Eltern — Token ist Pflicht.

---

## Reduced-Motion (Pflicht)

**Globale Regel:** [base.css](../../public/css/layout/base.css) enthält einen globalen `@media (prefers-reduced-motion: reduce)`-Block, der **alle** Animationen und Transitions auf 0.01ms setzt:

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
- JS-getriebene Animation (smooth-scroll, manuelle setInterval-Animationen) — die globale CSS-Regel greift hier nicht. JS fragt `reducedMotion()` ([utils/glide.js](../../public/js/utils/glide.js)), nie `matchMedia` direkt; für Scrolls liefert `scrollMotion()` (selbe Datei) das `behavior`, nie ein ausgeschriebenes `'smooth'` (es übergeht die globale CSS-Regel). `scrollToWhenReady`/`jumpToRow` nehmen es von selbst. Gate: [scroll-when-ready.test.mjs](../../tests/unit/scroll-when-ready.test.mjs).

**Bestehende JS-Reduktion:** [editor/focus.js](../../public/js/editor/focus.js), [book-overview/stats.css](../../public/css/book-overview/stats.css) (Today-Ring-Puls bei `--reached` explizit auf `none` gesetzt, statt sich auf die globale `0.01ms`-Reduktion zu verlassen).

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
| **Findings** (Lektorat-Ergebnisse) | `.finding.error` / `.ok` / `.style` | Output von `runCheck` — Border-Color am Findings-Container | [findings.css](../../public/css/editor/notebook/findings.css) |
| **Severity-Tag** (Listen-Anker, Sortier-Marker) | `.severity-tag--kritisch` / `--stark` / `--mittel` / `--schwach` / `--niedrig` | Inline-Tag in `.entity-list` (Lektorats-Findings, Kontinuitäts-Issues, Fehler-Heatmap, Szenen-Wertung) | [entity-list.css](../../public/css/entities/entity-list.css) |
| **Status-Badge** (Job-/Sync-Status) | `.badge-ok` / `.badge-warn` / `.badge-err` | Job-Queue, Sync-Status, allgemeine Inline-Indikatoren | [buttons-badges.css](../../public/css/components/buttons-badges.css) |

**Mapping Lektorat-Schweregrad → Severity-Tag → Findings-Klasse:**

| Schweregrad (KI-Output) | `.severity-tag--*` | `.finding.*` | Token |
|-------------------------|--------------------|--------------|-------|
| `kritisch` | `--kritisch` | `.error` | `--color-err-border` |
| `stark` | `--stark` | `.error` | `--color-stark` |
| `mittel` | `--mittel` | `.style` | `--color-mittel` / `--color-style-border` |
| `schwach` | `--schwach` | `.style` | `--color-mittel` / `--color-schwach-bg` |
| `niedrig` | `--niedrig` | `.ok` | `--color-tag-bg` / `--color-ok-border` |

**Regel:** Severity-Tag ist visueller Anker in Listen, Findings-Klasse trägt Border am Output-Container. Beide Skalen werden parallel gesetzt — ein Tag im Listenitem, eine Container-Klasse beim Detail-Render. Wer eine neue Severity-Karte baut: dieselben fünf Stufen + diese Mapping-Zeile, nichts Neues erfinden.

**Befund-Skala (KI-/Mess-Befunde: Plot-Konsistenz + Zeit-Messung, Motiv-Messung, Figuren-Werkstatt-Konflikte + Bogen-Messung):** `kritisch > stark > mittel > schwach > niedrig` heisst dort *Schwere*, nicht *Stärke* — roh als `severity-tag--stark` wäre der zweitschwerste Befund grün. Pflicht: Klasse über `befundSeverityClass(schwere)` aus [public/js/utils/befund-severity.js](../../public/js/utils/befund-severity.js) (kritisch/stark → `--kritisch` rot, mittel → `--mittel` amber, schwach/niedrig → `--niedrig` neutral; `befundSeverityTone` für eigene Marker wie `.plot-beat-warn--*`). Roh `'severity-tag--' + schwere` nur für die Szenen-/Stärke-Skala.

**Anti-Pattern:** `.finding.kritisch` (Kreuzung der Skalen), eigene Klassen wie `.warn-tag` neben `.severity-tag--mittel` (Reinvention).

---

## Accessibility (A11y)

Pflicht-Patterns. Verstreute aria-Verwendungen werden hier zentralisiert; neue Komponenten orientieren sich daran statt eigene Lösungen zu finden.

### Klickbare Nicht-Buttons

`.internal-link` (siehe public/CLAUDE.md) wird global per MutationObserver tastatur-erreichbar gemacht (`role="button"`, `tabindex="0"`, Enter/Space → click). Keine eigene Verdrahtung pro Element. Die Klasse trägt **kein Aussehen** ausser `cursor: pointer` und dem Fokus-Ring ([components/buttons-badges.css](../../public/css/components/buttons-badges.css)) — das Hover gehört dem Element:

| Element | Hover | Klassen |
|---|---|---|
| Klickbarer Text im Fluss (Kapitel-/Figurenname, „in den Einstellungen ändern", Quellen-Titel, Zeilen-/Spaltenkopf einer Matrix) | Unterstreichung, keine Farb- oder Deckkraft-Änderung | `internal-link text-link` (span — im Matrixkopf am `<span>` **im** `<th>`) bzw. nur `text-link` (button) |
| Zeile, Kachel, Akkordeon, Block | eigene Tönung über `--color-hover` bzw. Rahmen/Shadow | `internal-link` + Feature-Klasse mit `:hover` |
| Badge, Tag | eigene Tönung/Outline der Feature-Klasse | `internal-link` + Feature-Klasse |
| Heatmap-/Matrix-Zelle | Outline/Tönung an der Zelle (`.heatmap-cell:hover`) | `<button type="button" class="heatmap-cell-btn">` **in** der Zelle, nur wenn sie klickbar ist; `:aria-expanded`, wenn sie ein Detail aufklappt ([analysis/heatmap.css](../../public/css/analysis/heatmap.css)) |
| App-Titel, Überschrift | keins, der Cursor genügt | `internal-link` |

Ein `<button>` trägt nie `.internal-link` — er ist schon bedienbar; Link-Aussehen bekommt er über `.text-link`, das am Knopf auch Kasten, Innenabstand und Grundschrift zurücknimmt (kein eigener Reset in der Feature-Klasse nötig). Ein `<td>`/`<th>` trägt es ebenfalls nie: `role="button"` ersetzt die Zellen-Rolle, und der Screenreader verliert die Tabellen-Navigation (Zeile, Spalte, Kopf). Deckkraft ist kein Hover-Signal: sie senkt den Kontrast und liest sich als deaktiviert. Gegated: [clickable-a11y.test.mjs](../../tests/unit/clickable-a11y.test.mjs).

### Toggle-Sections (Accordion)

`.collapsible-toggle` braucht `:aria-expanded="open"`. Der Chevron-Marker `›` ist optisch redundant, daher `aria-hidden="true"` am `<span class="history-chevron">` setzen, sonst liest Screen-Reader „›" als „chevron right".

### Combobox

`Alpine.data('combobox')` setzt `role="combobox"` + `aria-controls` + `aria-expanded` automatisch. Liste hat `role="listbox"`, Items `role="option"` mit `aria-selected`. Kein eigenes ARIA-Setup im Konsumenten-Markup — ausser dem Namen: der Trigger heisst «Feld Wert», nie nur der Wert. Mit sichtbarem Label `:aria-labelledby` am Wrapper (siehe „Label-Zuordnung" unter Form-Patterns), ohne sichtbares Label die Option `label` (`combobox({ placeholder, label: $app.t('…') })` → «Feld: Wert»).

### Dialoge / Modale

`.confirm-dialog` → `role="dialog"` + `aria-modal="true"` + `aria-labelledby`/`aria-describedby` auf den Message-Container. Focus-Trap: erstes fokussierbares Element bekommt Fokus beim Open, Esc schliesst, Tab/Shift+Tab bleibt im Modal. Beim Close: Fokus zurück auf den auslösenden Trigger.

Bei nativem `<dialog>` + `showModal()` liefert der Browser das (siehe [„Modal-Shell"](overlays.md#modal-shell-modal)). Overlays, die kein `<dialog>` sein können, holen es sich per `x-trap.inert` — Pattern + Modifier-Wahl in „[Overlay-Focus-Trap](overlays.md#overlay-focus-trap-x-trap)". Ein `aria-modal="true"` ohne eine der beiden Mechaniken ist eine Behauptung ohne Deckung.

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

Kein globaler Wildcard-Ring: wo eine Komponente nichts setzt, bleibt die Browser-Default-Outline. Per-Element-Fokus für Tab-Navigation (Skip-Link, `.page-item`, `.tree-chapter-header`, `.lektorat-split-findings .finding`) steht in [base.css](../../public/css/layout/base.css).

**Flächen und Zeilen in der Tab-Reihenfolge** (Scroll- und Ablageflächen, klickbare Zeilen, `tabindex="0"` ausser an Knopf, Link, Feld) bekommen immer den Ring: Klasse in die Sammelregel «Fokussierbare Flächen» in [base.css](../../public/css/layout/base.css) aufnehmen. Gegated für `tabindex` in den Partials: [css-focus-ring.test.mjs](../../tests/unit/css-focus-ring.test.mjs).

**Wer `outline: none` setzt, liefert im selben Regelblock Ersatz** — eine Hover-Tönung allein ist kein Fokus-Signal (Tastatur-Nutzer sehen sie nicht von der Auswahl getrennt):

| Element | Fokus-Signal |
|---|---|
| Knopf, Menü-Eintrag, Listenzeile, Griff | `:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-ring-offset); }` — innen liegend (Zeile am Container-Rand, Menü-Eintrag) mit `var(--focus-ring-offset-inset)`. Hover bleibt eine eigene Regel mit Tönung. |
| Eingabefeld (Input, Textarea, Combobox-Trigger/-Suche) | `:focus { outline: none; border-color: var(--color-border-focus); }` — Rahmen ≥ 3:1 gegen Fläche. Kein Akzent-/Karten-Akzent-Rahmen. |
| Scroll-Bereich einer Leiste (`.aside-split-scroll`, `.ablage-scroll`) | Ring um die ganze Leiste per `:has(> …:focus-visible)` ([aside-split.css](../../public/css/layout/aside-split.css)), nicht um den Bereich selbst. |
| Schreibfläche (contenteditable, Titel im Satzspiegel) | Caret + Tönung; nur mit begründetem Allowlist-Eintrag. |

Tokens: `--focus-ring`, `--focus-ring-color` ([tokens/colors.css](../../public/css/tokens/colors.css), folgt `--color-primary` in beiden Themes), `--focus-ring-offset`/`-inset` ([tokens/spacing.css](../../public/css/tokens/spacing.css)). Kein `!important` beim Abschalten. Gegated: [css-focus-ring.test.mjs](../../tests/unit/css-focus-ring.test.mjs).

### Tastatur-Navigation in Listen

`.entity-list` mit klickbaren Zeilen → Pfeil-Up/Down navigiert, Enter aktiviert (analog Palette). Roving-Tabindex statt Tab durch alle 200 Items. Pattern: ein Item `tabindex="0"`, alle anderen `tabindex="-1"`, Pfeile verschieben den Tabindex.

### Reduzierte Bewegung

Siehe Section „Reduced-Motion" oben.

### Lang-Attribut

Inhalte in einer Locale, die vom `<html lang="...">`-Default abweicht, bekommen `lang="de"` / `lang="en"` am Container. Relevant für Chat-Antworten und Seiten-HTML (User-Sprache pro Buch).

### Geo-Karte (Leaflet)

Geografische Karte mit Markern (aktuell: Orte-Karte View-Mode `map`, nur bei `book_settings.orte_real`). Leaflet lädt lazy via `loadLeaflet()` aus [public/js/lazy-libs.js](../../public/js/lazy-libs.js) (vendored `public/vendor/leaflet-1.9.4/`, CSS wird per `<link>` injiziert). Karten-Logik als Methods-Modul (z.B. [public/js/book/orte-map.js](../../public/js/book/orte-map.js)) in die Card gespreadet; Map-Instanz als transienter Runtime-Handle (`_map`/`_markers`), Teardown via `map.remove()` in `destroy` + auf `book:changed`/`view:reset`.

```html
<div x-ref="orteMapEl" class="ort-map" role="application" :aria-label="$app.t('orte.map.tab')"></div>
```

- Container nutzt `x-show` (nicht `x-if`) → `$refs` bleibt verfügbar; nach Sichtbarwerden `map.invalidateSize()` (Container hatte 0px in `display:none`).
- Tiles: OSM Public (`tile.openstreetmap.org`) — Browser-Requests, Betreiber-Sache. Attribution via `tileLayer`-Option Pflicht.
- Mehrere Marker an derselben Stelle nie übereinander stapeln: Zahl-Pin `.ort-marker-stack` (aufgefächert `--open`), die einzelnen Pins per `iconAnchor`-Versatz in Pixeln (zoomfest). Ungefährer Treffer: Standard-Pin mit `.ort-marker--approx` (blass).
- Marker-Popup-HTML mit `escHtml()` escapen (KI-/User-Felder).
- Manuelles Setzen: Marker ziehbar mit `autoPan`, Platzier-Modus (`.ort-map--placing` = Fadenkreuz, Leiste `.ort-map-placing-bar` mit Abbrechen), Ortssuche `.ort-map-search` links in `.ort-map-actions`, Hintergrund-Knopf Karte/Luftbild. Verhalten: [docs/geocode.md](../geocode.md#frontend).
- CSS: [public/css/entities/orte-map.css](../../public/css/entities/orte-map.css).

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

## Relative z-index (lokal-stack-Werte)

Werte 1, 2, 5, 10, 20, 50 in [heatmap.css](../../public/css/analysis/heatmap.css), [lektorat.css](../../public/css/editor/notebook/lektorat.css), [search.css](../../public/css/search.css), [book-overview/](../../public/css/book-overview) sind **lokal-relativ** und gehören NICHT in den globalen Stack:
- Heatmap: sticky-thead (1) und sticky-rowhead (2) innerhalb der Tabelle
- Lektorat-Marks: Findings-Flash (50) über In-Place-Markierungen
- Twocolumn: Resize-Handle (5) über Seitenbaum-Content
- Book-Overview-Tiles: SVG-Layering innerhalb Tile

Diese Werte bleiben hartcoded mit Kommentar `/* lokal-relativ, kein globaler Stack-Tier */` in der Nähe. Wer sie migriert, durchbricht die lokale Stack-Logik.

Im globalen Stack (siehe [Z-Index-Stack](#z-index-stack)) steht alles, was per `position: fixed` oder gegen andere Komponenten konkurriert.

---

## Tooling

Kein stylelint: die Regeln dieser Datei prüft [design-grundlagen.test.mjs](../../tests/unit/design-grundlagen.test.mjs) (Breakpoint-Leiter, Farbe, Radius, Z-Index, Versalien-Abstand, `:disabled`, Touch, Karten-Wurzel, A11y-Attribute), die Wortwahl [design-sprache.test.mjs](../../tests/unit/design-sprache.test.mjs) (Serif/Mono, Schatten, Bewegung, Überschriften, Kanten), den Aufbau [design-layout.test.mjs](../../tests/unit/design-layout.test.mjs) (Bezugsrahmen, Hinweis- und Toolbar-Abstand, JS-Fensterbreiten, Besitzer der Aufteilung), die Token-Angaben der Docs [design-token-tables.test.mjs](../../tests/unit/design-token-tables.test.mjs).
