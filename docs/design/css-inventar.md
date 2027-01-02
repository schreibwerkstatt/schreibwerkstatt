# CSS-Dateien

Teil des UI-Pattern-Katalogs; Verzeichnis und Grundregeln: [DESIGN.md](../../DESIGN.md).

Wo eine Klasse wohnt, sagt `grep` in [public/css/](../../public/css); wozu eine Datei da ist, ihr Kopfkommentar. Passt keine Datei thematisch, eine neue im richtigen Subfolder anlegen und in [public/index.html](../../public/index.html) einhängen (Lade-Order = Cascade-Order); ins [Focus-Harness](../../tests/fixtures/focus-harness.html) nur, wenn der Focus-Editor sie braucht, dann in gleicher Reihenfolge.

## Zwei Regeln, die jede Datei betreffen

**1. `@layer components` ist Pflicht.** [tokens.css](../../public/css/tokens.css) etabliert `@layer base, components, utilities` — **unlayerte Regeln schlagen jeden Layer**, unabhängig von Spezifität. Eine Datei ohne Layer gewinnt also still gegen jede layered Komponentenregel, und der Fehler fällt erst auf, wenn ein gezielter Override nicht greift. Neue Datei ⇒ Inhalt in `@layer components { … }` fassen (Datei-Kopfkommentar davor); **alle** Regeln stehen in diesem Block — eine Regel hinter der schliessenden Klammer ist wieder unlayered. Die Ausnahmen, jede mit Grund (gegated: [css-layer.test.mjs](../../tests/unit/css-layer.test.mjs)):

| Unlayered | Warum |
|---|---|
| [tokens/](../../public/css/tokens)`*.css` | Custom-Properties sind global; sie konkurrieren nicht über die Kaskade. |
| [share.css](../../public/css/share.css) + [share/](../../public/css/share)`*.css` | Der Reader überschreibt bewusst die geteilten `components/`-Module (`manuscript-*`, `comment-rail`, `floating-dock`) und gewinnt über den Layer-Rang statt über Spezifitäts-Wettrüsten. |
| [entities/orte-map.css](../../public/css/entities/orte-map.css) | `lazy-libs.js` hängt `vendor/leaflet-*/leaflet.css` **zur Laufzeit** an den `<head>` — unlayered und nach allem anderen. Läge unsere Datei in `components`, gewänne Leaflet gegen jeden unserer Overrides. |
| [entities/figur-werkstatt.css](../../public/css/entities/figur-werkstatt.css) (nur der jsMind-Teil am Dateiende) | Die Overrides auf jsMinds Elemente (`.jsmind-inner`, `jmnode`, `jmexpander`, Knoten-Editor) überschreiben `vendor/jsmind-*.css`, das selbst unlayered lädt — gleicher Grund wie Leaflet. Die Karten-Regeln derselben Datei liegen in `@layer components`. |
| [landing.css](../../public/css/landing.css) | Standalone-Seiten (Landing, Register, Datenschutz) ausserhalb der SPA-Shell; dort lädt keine Komponentenregel, gegen die ein Layer-Rang zählen könnte. |
| [landing-sections.css](../../public/css/landing-sections.css) | Abschnitte derselben Standalone-Seiten; muss wie landing.css unlayered bleiben, sonst verlöre jede ihrer Regeln gegen landing.css. |
| [landing-features.css](../../public/css/landing-features.css) | Funktionsübersicht `/funktionen`, Standalone-Seite wie die Landing; unlayered aus demselben Grund. |

**2. Der Share-Reader lädt `tokens.css` nicht.** [share.html](../../public/share.html) verlinkt nur `share.css` + die geteilten `components/`-Module. `share.css` importiert von den Token-Modulen nur [tokens/fonts.css](../../public/css/tokens/fonts.css) (Schriftdateien) und [tokens/spacing.css](../../public/css/tokens/spacing.css) — `--space-*`, `--pad-*`, `--radius-*`, `--focus-ring-offset*` sind dort also **definiert**; `--font-size-*`, `--fw-*`, `--z-*`, `--color-*`, `--shadow-*` bleiben **undefiniert**. Daraus folgt für alle Dateien im share-erreichbaren Satz (`share.css`, `share/*`, sowie `components/{icons,manuscript-stream,manuscript-content,comment-rail,floating-dock}.css`):
- rohe `px`-, `z-index`- und `font-weight`-Werte sind dort **richtig**, nicht nachlässig — sie sind der einzige Weg;
- geteilte Module, die von beiden Seiten benutzt werden, brauchen entweder einen Fallback (`var(--fw-semibold, 600)`) oder eine neutrale Variable, die der Reader auf sein `--share-*`-Pendant mappt (Muster: `--cr-*` in `comment-rail.css`, `--ms-*` in `manuscript-stream.css`, `--dock-*` in `floating-dock.css`);
- ein neues geteiltes Modul gehört in **beide** Shells: [public/index.html](../../public/index.html) und [public/share.html](../../public/share.html) (plus [tests/fixtures/share-reader-harness.html](../../tests/fixtures/share-reader-harness.html)).
