# Seitenaufbau: Bereiche, Leisten, Kopf, Navigation, Routing

Teil von [DESIGN.md](../../DESIGN.md).

## Layout

## Regel: Karten-Inhalt nutzt die volle Breite

Listen, Zeilen und Card-Inhalte spannen **immer** die volle verfügbare Card-Breite. Keine `max-width`-Klammer und keine künstliche Lese-Breite, die auf breiten Screens (1440 px+) eine leere Spalte rechts hinterlässt — das wirkt wie ein Bug, nicht wie Absicht. Gestreckte Zeilen (Name links, Aktion/Badge rechts) sind erwünscht; sie werden über Flex/Grid-Spaltenstruktur sauber ausgerichtet, **nicht** über eine Breitenbegrenzung gebändigt. Gilt insbesondere für Katalog-Listen (`.entity-row`) und Buchorganizer (`.organizer-page`).

**Ausnahme Formularfelder:** Eingabe + Hilfetext eines Formulars sind Lesetext, keine Zeile. `.card-form-grid` deckelt auf Label-Spalte + 640 px ([form-elements.css](../../public/css/components/card-form/form-elements.css)), das gestapelte `.setting-field` der App-Einstellungen auf 720 px ([admin-settings.css](../../public/css/admin/admin-settings.css)) — sonst läuft ein Hilfetext auf 1440 px über 120 Zeichen und ein Titelfeld wird breiter als jeder Titel. Tabellen und Listen in denselben Karten behalten die volle Breite.

## Die drei Bereiche

Ein Wort je Bereich, in Code, Kommentaren, Tests und Doku:

| Bereich | Code | Element | Was darin steht |
|---|---|---|---|
| **Seitenbaum** | `sidebar` | `.layout-sidebar` | Navigation im Buch: Baum, im Tagebuch der Kalender |
| **Hauptbereich** | `main` | `.layout-main` (`#main-content`) | die offene Karte bzw. der Editor |
| **Leiste** | `aside` | `.aside-split-aside` | was neben dem Hauptinhalt mitläuft: Chat, Ideen, Referenz, Kontinuität |

- Die Leiste liegt im DOM **im** Hauptbereich. Was dort links von ihr steht, heisst **Hauptinhalt**.
- «Leiste» allein meint immer diesen Bereich; jede andere trägt einen Zusatz (Job-Leiste, Buchwahl-Leiste, Kommentarleiste).
- `sidebar` ist nur der Code-Name; im Text steht immer «Seitenbaum». Der Baum als Datenstruktur ist `nav.tree`.
- Spalten innerhalb einer Karte sind keine Bereiche und heissen nach ihrem Inhalt (Seitenpanel der Motiv-Werkstatt, Inhaltsverzeichnis des Bucheditors).

Gegated: [aside-split-single-place.test.mjs](../../tests/unit/aside-split-single-place.test.mjs).

## Zwei-Spalten (Seitenbaum + Hauptbereich)

**Use:** App-Gerüst ab 960 px: Seitenbaum links, Hauptbereich rechts.

**Klassen** — Raster und gemeinsame Oberkante in [layout/twocolumn.css](../../public/css/layout/twocolumn.css), der Seitenbaum selbst (klebende Spalte, Griff, Schublade, Rand-Streifen) in [layout/sidebar.css](../../public/css/layout/sidebar.css):
- `.layout` — Grid-Container (`--no-sidebar`, wenn der Root-Getter `hasSidebar` falsch ist — dieselbe Bedingung steuert das `x-show` der Spalte)
- `.layout-sidebar` — Seitenbaum, klebt im Rahmen `--sticky-top` / `--sticky-bottom`, so hoch wie sein Inhalt, höchstens bis zur Unterkante der Leiste; ganz oben auf der Seite zieht [aside-drop.js](../../public/js/aside-drop.js) wie bei der Leiste den App-Kopf ab
- `.layout-main` — Hauptbereich
- `.sidebar-resize-handle` — Griff (`role="separator"` mit `aria-valuenow/-min/-max`; Pfeile, Umschalt+Pfeile, Home/End; Doppelklick oder Entf = Default; Esc bricht das Ziehen ab). Schreibt `--sidebar-w` auf `<html>`

Breite: `--sidebar-col` = `clamp(--sidebar-w-min, --sidebar-w, min(--sidebar-w-max, 40vw))` — Formel in [layout/twocolumn.css](../../public/css/layout/twocolumn.css), Grenzen und Default nur in [tokens/spacing.css](../../public/css/tokens/spacing.css), der Griff liest sie von dort. Dieselbe Variable bemisst die Buchwahl im [App-Kopf](#app-kopf-site-header-row).

<a id="aufteilung-merken"></a>**Aufteilung merken:** Breite von Seitenbaum, Leisten und Motiv-Seitenpanel, Höhenteilung zweier Leisten und «Seitenbaum ausgeblendet» gelten je Konto auf allen Geräten (`app_users.layout_json`, Felder in [shared/layout-fields.js](../../public/js/shared/layout-fields.js)). Gelesen und geschrieben wird nur über [app/layout-prefs.js](../../public/js/app/layout-prefs.js) (`layoutPref`, `setLayoutPref`), nie direkt im localStorage: dort liegt bloss die Kopie, mit der das Fenster beim Start gleich richtig steht. Ein neuer Griff bekommt ein Feld an beiden Orten. Auf einem schmaleren Bildschirm deckelt das CSS, der gespeicherte Wert bleibt. Andere offene Geräte ziehen beim nächsten Laden nach.

**Schublade (Drawer):** unter 960 px (`$store.shell.narrowLayout`, [layout-mq.js](../../public/js/app/layout-mq.js)), solange der Bucheditor offen ist, solange die Ablage in einem Fenster unter 1280 px neben dem Notebook-Editor steht, solange Befundliste und Leiste zusammen nur ohne ihn Platz haben ([docs/lektorat.md](../lektorat.md)), und wenn der User sie ausgeblendet hat (`$store.shell.sidebarHidden`, `toggleSidebar`: Knopf im Baum-Kopf, ⌘/Strg+Shift+Komma, Enter auf dem Griff; am Konto gemerkt), wird der Seitenbaum zur Schublade von links. Welcher Zustand gilt (`'none' | 'drawer' | 'hidden' | 'column'`), sagt `sidebarState()` (`treeMode` in [window-layout.js](../../public/js/app/window-layout.js)); die Klassen am Raster setzt `layoutClass()` ([sidebar.js](../../public/js/app/sidebar.js)): am Desktop `.layout--sidebar-parked`, bis die Schublade wirklich aufgeht, dann und unter 960 px `.layout--sidebar-drawer`. Der Knopf `.sidebar-drawer-toggle` ganz links im App-Kopf öffnet sie. **Selbst ausgeblendet** geht keine Schublade auf und der Kopf-Knopf fehlt: der Streifen `.sidebar-edge` am linken Fensterrand (auch gescrollt erreichbar, der Cursor bleibt im Text; Symbol oben auf der Höhe des Ausblenden-Knopfs, der im Baumkopf links steht) stellt den Baum mit einem Klick wieder als Spalte hin (`toggleSidebar`). Zustand der Schublade (`$store.shell.sidebarDrawerOpen`, dazu `html.sidebar-drawer-open` für das CSS). Schliessen: Backdrop `.sidebar-drawer-backdrop`, Esc, Abschnittswahl (`selectPage`) und jede Navigation (`_writeHash`). Die Schublade ist ein blockierendes Overlay ohne `<dialog>` und trägt deshalb `x-trap.inert.noscroll` (siehe [Overlay-Focus-Trap](overlays.md#overlay-focus-trap-x-trap)). **Why Bucheditor:** der Manuskript-Stream braucht die volle Breite, der Seitenbaum (mit dem Bucheditor-Umschalter) muss aber erreichbar bleiben.

## App-Kopf (`.site-header-row`)

Zwei Zeilen als `<header>`. Oben: Schubladen-Knopf (nur im Drawer-Modus), Logo + Name (`.site-title`), `.header-actions` rechts. Darunter die Buchwahl-Leiste `.book-selector-bar` über die volle Breite: schmale weisse Leiste, links die Buchwahl, rechts der Palette-Trigger bis zum Rand (kein Breitendeckel, der Platzhalter kürzt mit «…» statt umzubrechen). Steht der Seitenbaum als Spalte oder hat ihn der User ausgeblendet (der Kopf soll dabei stehen bleiben), trägt der Kopf `.site-header-row--grid`: die Buchwahl ist dann so breit wie `--sidebar-col` (abzüglich Polster und Rand der Leiste), die Lücke ist `--layout-gap`, und die Befehlszeile beginnt bündig über dem Hauptbereich, auch beim Ziehen am Seitenbaum-Griff. Im Drawer-Modus behält die Buchwahl ihre eigene Breite. ≤ 600 px teilen sich Buchwahl und Suche die Leiste 45/55, der App-Name ist nur noch für Screenreader da und die Komplettanalyse steht nur im Kopf, solange sie läuft oder ihr Status offen ist (`.header-action-cluster--idle`; Start über Palette und Buchübersicht). ≤ 768 px zeigt «Komplettanalyse starten» nur sein Icon (Name bleibt für Screenreader), unter 960 px steht der Stand des letzten Laufs nur im Status-Panel. Die Aktionen bleiben so auf jeder Breite in einer Zeile ([header-mobile.spec.js](../../tests/e2e-app/header-mobile.spec.js)). **Why volle Breite:** die Befehlszeile ist der Haupteinstieg in alle Werkzeuge; zwischen Buchwahl und Aktionen eingeklemmt bliebe ihr auf Laptop-Breite kaum Platz. CSS: [layout/layout-base.css](../../public/css/layout/layout-base.css), [search.css](../../public/css/search.css).

Nur einmal verwendet — nicht neu erfinden für andere Kontexte (Karten haben eigene Modal-Logik via `_closeOtherMainCards`). Eine Spalte **neben** einem Hauptinhalt ist der „Split mit Leiste".

## Split mit Leiste (`.aside-split`)

**Use:** Hauptinhalt links, schmalere klebende Spalte rechts, ab 1280 px. Sechs Konsumenten: Editor | Seiten-Chat/Ideen/Referenz und Kapitelbewertung | Kapitel-Ideen (Hauptebene, [index.html](../../public/index.html)), Board | Chat in Plot-Werkstatt, Ideen-Board und Recherche, Zeitraum | Kalender im Tagebuch-Rückblick ([tagebuch-rueckblick.html](../../public/partials/tagebuch-rueckblick.html)).

```html
<div class="aside-split main-aside-split aside-split--aside-first plot-split fullscreen-shell"
     x-data="plotCard" x-aside-resize :class="$app.asideSplitClass('plot')">
  <div class="card card--plot">…Board…</div>
  <div class="card card--chat plot-chat-card aside-split-aside" x-show="$store.shell.boardChats.plot.open">
    … <div class="chat-messages aside-split-scroll">…</div> …
  </div>
</div>
```

CSS: [public/css/layout/aside-split.css](../../public/css/layout/aside-split.css).
- `.aside-split--beside` heisst «die Leiste steht daneben» und schaltet das Raster ein (`minmax(0, 1fr) var(--aside-w)`, Abstand `--layout-gap`). Gesetzt werden die Klassen des Splits von `asideSplitClass(view)`, die des Stapels von `asideStackClass(view)` ([window-layout.js](../../public/js/app/window-layout.js)), das offene Leiste und Fensterbreite schon verrechnet; das CSS braucht dafür keine Media Query. Ohne die Klasse fliesst alles untereinander. `.aside-split--solo` (Ablage allein unter 1280 px) ändert nur die Breite der Spalte.
- **Breite per Griff:** jedes Split-Element trägt `x-aside-resize` ([aside-resize.js](../../public/js/aside-resize.js)). Die Direktive hängt `.aside-split-handle` in die Mitte des Spaltenabstands (sichtbar nur mit `--beside`); Ziehen, Pfeiltasten, Home/End, Doppelklick oder Entf = zurücksetzen, Esc bricht das Ziehen ab — dieselbe Mechanik wie beim Seitenbaum ([column-resize.js](../../public/js/column-resize.js)). Während des Ziehens schreibt ein Griff nur `--col-live` (nicht vererbt) an die Elemente mit der Spur (`liveColumn`) und misst nichts; erst beim Loslassen geht der Wert nach `<html>`. **Why:** eine vererbte Variable dort rechnet bei jeder Bewegung die Stile der ganzen Seite neu. Die gewählte Breite gilt für **alle** Leisten (`--aside-w-user` auf `<html>`, gespeichert als `asideWidth`, siehe [Aufteilung merken](#aufteilung-merken)) und schlägt `--aside-w`; Grenzen `--aside-w-min/-max` in tokens/spacing.css, zusätzlich auf 50vw gedeckelt. Ein neuer Split bekommt das Attribut mit. Optik aller Spaltengriffe (Seitenbaum, Leiste, Motiv-Seitenpanel): `.col-resize-handle` ([components/col-resize.css](../../public/css/components/col-resize.css)), von `bindColumnResize` gesetzt — in Ruhe ein kurzer, feiner Strich (halbe Breite, `--opacity-faint`) im Spaltenabstand, bei Zuwendung in voller Breite und voll deckend in Akzentfarbe (die Trefferfläche selbst bleibt ungefärbt), dazu der Tooltip `colResize.tip`. Die Fundstelle legt nur die Position fest.
- **Zwei Leisten übereinander** (im Notebook-Editor zwei beliebige, sonst die Ablage mit einer anderen Leiste, [app-view/aside.js](../../public/js/app/app-view/aside.js)): der Wrapper um die Leisten-Hosts trägt dann `.aside-split-stack` statt `.display-contents`, klebt in voller Höhe, und `.aside-split-aside--top` steht oben: das zuletzt Geöffnete (`asideTop`), in den Werkstätten die Ablage. Der Griff dazwischen (`.aside-stack-handle`, `x-aside-stack-resize`) ist derselbe `bindColumnResize` mit `axis: 'y'`. Dazu drei feste Stufen (`setStackLevel`): ⌘/Strg+F6 schaltet reihum oben grösser → gleich gross → unten grösser, im Notebook-Editor stehen sie auch im Menü im Kopf (`@include aside-picker` direkt vor dem `×`, `asideHere` per `x-data`): es wählt auch, welche Leiste in dieser Hälfte steht, und verschiebt nach oben/unten. Eine neue Leiste neben dem Notebook-Editor trägt dieses Menü und steht im Verzeichnis [aside-modules.js](../../public/js/app/aside-modules.js).
- **Kurz gross:** `.aside-split--zoom` gibt der Leiste 64 % (⌘/Strg+Shift+Punkt; Notebook-Editor und Kapitelbewertung `asideZoom`, im Notebook-Editor auch im Menü im Kopf; Board-Chats `$store.shell.boardChats.<board>.zoom`; Palette überall). Umgeschaltet nur über `toggleAsideZoom()`, gelesen über `zoomedIn` ([window-layout.js](../../public/js/app/window-layout.js)).
- `.aside-split--aside-first`: unter 1280 px steht die Leiste **über** dem Hauptinhalt (Board-Chats — sie werden gezielt geöffnet und sollen nicht unter einer langen Liste liegen). Ohne Modifier folgt sie darunter (Hauptebene: Chat unter dem Editor).
- `.aside-split-aside` klebt (`--sticky-top`), deckelt sich auf `100dvh − --sticky-top − --sticky-bottom` und **scrollt als Ganzes**. Der Deckel gehört an die Leiste, nicht nur an ihren Verlauf: Kopf, Eingabe und Historie kämen sonst obendrauf, und auf einem niedrigen Bildschirm wäre das Eingabefeld erst am Seitenende erreichbar.
- **Höhe einheitlich:** die Leiste ist eine Flex-Spalte; `.aside-split-scroll` (optional, **direktes Kind** der Leisten-Karte) füllt den Rest bis zum Deckel der Leiste und scrollt selbst. In `.main-aside-split` hat die Leiste immer die volle Höhe, auch mit wenig Inhalt: schliesst eine von zweien, nimmt die andere ihren Platz. Kein eigener Deckel am Verlauf und keine Höhen-Regel je Karte — Seiten-Chat, Ideen, Referenz und die Board-Chats enden alle auf derselben Höhe. Die Gesprächsliste der Chats (`.chat-history`) steht unter dem Eingabefeld und wächst nur auf Klick («Weitere anzeigen»); das Gespräch behält daneben seine Höhe, zur Liste scrollt die Leiste (geprüft in [aside-split.spec.js](../../tests/e2e-app/aside-split.spec.js) und [chat-history-search.spec.js](../../tests/e2e-app/chat-history-search.spec.js)).
- Leiste und Scroll-Bereich dürfen in einem `display: contents`-Partial-Host sitzen — die Selektoren sind Nachfahren-, nicht Kind-Selektoren. Splits werden nicht verschachtelt.

**Stellschrauben** — am Split-Element, Default in [tokens/spacing.css](../../public/css/tokens/spacing.css): `--aside-w` (Standard `clamp(380px, 30vw, 560px)`; `--aside-w-wide` = `clamp(420px, 32vw, 620px)` für die Board-Chats Recherche, Plot und Ideen, deren Antworten und Vorschläge Zeilenbreite brauchen).

**Klebe-Rahmen:** `--sticky-top` (24 px) und `--sticky-bottom` gelten für Leiste **und** Seitenbaum. `--sticky-bottom` liegt über der festen Job-Leiste: die schreibt ihre Höhe per `x-resize` als `--job-queue-h` auf `<html>` ([components/job-queue.css](../../public/css/components/job-queue.css)), geschlossen ist sie 0. Einzeilig ist die Leiste am Desktop nicht höher als `--sticky-top`, ein Jobstart verschiebt also nichts; gegated: [job-queue-mobile.spec.js](../../tests/e2e-app/job-queue-mobile.spec.js).

**Gemeinsame Oberkante:** die Karte des Hauptbereichs scrollt mit dem Fenster, beginnt sichtbar aber ebenfalls bei `--sticky-top`: ein fixer Streifen im Seitengrund (`.layout::before`, [layout/twocolumn.css](../../public/css/layout/twocolumn.css)) deckt den Rand darüber ab, beim Notebook-Editor klebt die Oberlinie der Karte mit. Gilt ab 960 px ausser im Bucheditor, auch bei ausgeblendetem Seitenbaum (`html.has-top-edge`, gesetzt in [sidebar.js](../../public/js/app/sidebar.js)). Was im Hauptbereich am Fenster klebt, setzt `top: var(--edge-top, 0px)`, nicht `top: 0` (es läge unter dem Streifen); in einem eigenen Scrollbereich bleibt es bei `top: 0`. Gegated: [ablage-panel.spec.js](../../tests/e2e-app/ablage-panel.spec.js).

### Spalten je Ansicht

| Stufe | Ansichten |
|---|---|
| **Zwei Spalten, zweite halbierbar** | Notebook-Editor (zwei beliebige Leisten, oder Ablage + eine Leiste); Plot-Werkstatt, Ideen-Board, Recherche (Chat + Ablage); Kapitelbewertung (Kapitel-Ideen + Ablage) |
| **Eigene Spalten, nicht halbierbar** | Bucheditor (Gliederung, Text, Kommentare), Motiv-Werkstatt, Figuren-Werkstatt, Tagebuch-Rückblick |
| **Eine Spalte** | alle übrigen Karten |

- **Halbierbar** ist eine Spalte nur, wenn beide Hälften beim selben Arbeitsschritt gebraucht werden, und nur ab 1280 × 720 px. Mehr als zwei Abschnitte gibt es nicht.
- **Ablage:** zweiter Abschnitt einer offenen, halbierbaren Spalte, neben dem Notebook-Editor ohne offene Leiste auch allein (ab 1080 px, unter 1280 px wird der Seitenbaum solange zur Schublade), neben Abschnitts-Chat und Ideen zusammen an der Stelle der Ideen, die danach zurückkommen, sonst oben rechts (`.ablage-hang`) ([docs/ablage.md](../ablage.md#wo-sie-steht)).
- **Was zurücktritt:** wird es dem Text neben einer Leiste zu eng, weicht für die Lektorat-Befunde zuerst der Seitenbaum; genügt das nicht, treten sie zurück wie die Leser-Kommentare und bleiben über einen Knopf am Text erreichbar ([lektorat-tuck.js](../../public/js/editor/lektorat-tuck.js)).
- **Neue Karte:** eine Spalte. Eine Leiste braucht einen Grund, warum man beides zugleich sehen muss.

**Ableitung an einem Ort:** wo Seitenbaum, Leisten und Ablage stehen, rechnet allein [window-layout.js](../../public/js/app/window-layout.js) aus (`asideLayout`, `treeMode`, rein und ohne DOM); Templates und Module lesen `asideShown(slot)`, `asideSplitClass(view)` bzw. `sidebarState()` und setzen keine Bedingung selbst zusammen.

**Änderung an einem Ort:** `asideSlot`, `asideSecond`, `asideRecent`, `asideZoom`, `ablagePanelOpen`, `ablageOnTop` und `$store.shell.boardChats` schreibt nur [aside-change.js](../../public/js/app/aside-change.js) (gegated). Wer etwas öffnet, schliesst oder tauscht, nennt eine Aktion (`moveAsides(root, { type: 'close', slot })`, ohne Bewegung `changeAsides`); die Regeln dazu stehen rein in `asideStep`. Die Fensterbreiten dazu stehen in JS nur in [layout-mq.js](../../public/js/app/layout-mq.js) und gespiegelt in `$store.shell`. «Kurz gross», Tauschen (`swapAsides`) und «Alle Leisten schliessen» (`closeAsideColumn`) gelten für die Spalte der offenen Ansicht (`side`), nicht je Karte; die Palette bietet sie an, wo sie wirken (`asideOperations`). Neben einem Board-Chat steht die Ablage immer oben, dort gibt es kein Tauschen. Alle Zustände: [aside-states.test.mjs](../../tests/unit/aside-states.test.mjs).

**Leiste der Hauptebene = ein Zustand:** Seiten-Chat, Ideen, Referenz, Kontinuität und «Abschnitt daneben» teilen sich die Leiste über das Root-Feld `asideSlot` (`'chat' | 'ideen' | 'reference' | 'kontinuitaet' | 'peek' | null`, neben der Kapitelbewertung `'ideen-chapter'`: dieselbe Karte, eigener Platz). `showChatCard`/`showIdeenCard`/`showReferenceCard` sind davon abgeleitete Getter/Setter ([app-root-getters.js](../../public/js/app/app-root-getters.js)) und heissen «belegt»; ob die Leiste zu sehen ist, sagt `asideShown(slot)` (falsch, solange die Ablage vor ihr steht). Geöffnet wird über `toggleAside(slot)` ([app-view/aside.js](../../public/js/app/app-view/aside.js)). Ob die Spalte steht, sagen `editorAsideOpen` / `kapitelAsideOpen`. Neue Leistenkarte: Eintrag in `ASIDE_MODULES` ([aside-modules.js](../../public/js/app/aside-modules.js): Karte, Flag, Partial, Menü, Kürzel, Fokus, Verhalten beim Abschnittswechsel, Rang gegenüber der Ablage) + Partial-Host in index.html + `PANELS` in [usage-events.js](../../lib/usage-events.js) (gegated) + `.aside-split-aside` an der Karte — **keine** Karten-ID in einer Layout-Datei.

**Board-Chats = eigene Karte:** Plot-, Ideen- und Recherche-Chat sind je eine `.card.card--chat` neben ihrer Board-Karte; der Split ist die Scope-Wurzel (`x-data`, Sichtbarkeit) und das Vollbild-Element (`fullscreen-shell`, Board + Chat zusammen). Offen und «kurz gross» stehen je Board in `$store.shell.boardChats`, geschrieben nur über `{ type: 'chat', board, open }` in [aside-change.js](../../public/js/app/aside-change.js), gelesen über `boardChatOpen` ([board-chat.js](../../public/js/chat/board-chat.js)). Die Feature-Klasse (`.plot-chat-card`, `.ideen-chat-card`, `.research-chat-card`) trägt nur Abweichungen.

Gegated: [tests/unit/aside-split-single-place.test.mjs](../../tests/unit/aside-split-single-place.test.mjs) — klebende Spalte mit Viewport-Deckel nur hier oder im Seitenbaum, `.aside-split*`-Geometrie nur in aside-split.css, keine Karten-IDs in `layout/`, Fensterbreiten und Leisten-Listen nur in ihrem Modul, kein eigener Spaltengriff, kein Zustand aus Partials. Ausnahme mit Begründung: das Inhaltsverzeichnis des Bucheditors (eigenes Dreispalten-Raster).

## Row-Utility

**Use:** Flexbox-Wrapper für Button-Gruppen, Input-Reihen mit responsive Stacking.

```html
<div class="row">…</div>
```

CSS: [public/css/layout/utilities.css](../../public/css/layout/utilities.css). Auf Mobile (`max-width: 480px`) stapelt sich der Inhalt automatisch.

---

## Tree (Seitenbaum-Navigation)

**Use:** Hierarchische Buch-/Kapitel-/Seiten-Navigation im Seitenbaum.

**Klassen** [public/css/page/tree-history.css](../../public/css/page/tree-history.css):
- `.tree-chapter` / `.tree-chapter-header` / `.tree-chapter-header--active`
- `.tree-chapter-meta` — Counter rechts
- `.history-chevron` / `.history-chevron.open` — wiederverwendetes Rotations-Pattern (0° → 90°)
- `.tree-chapter-pages::before` — visuelle Guide-Linie zu Children

Nur im Seitenbaum verwendet. Bei neuer hierarchischer Liste: erst prüfen, ob die Tree-Klassen passen.

---

## Avatar-Menu

**Use:** User-Menü oben rechts (Profil, Logout, Sprache).

**Klassen** (CSS in [public/css/components/buttons-badges.css](../../public/css/components/buttons-badges.css) + erweitert):
- `.avatar-btn` / `.avatar-btn--active` — Trigger
- `.avatar-btn-img` (Foto) oder `.avatar-btn-initials` (Fallback)
- `.avatar-menu-panel` — Dropdown
- `.avatar-menu-header` (mit `-avatar`/`-text`/`-img`)
- `.avatar-menu-section`, `.avatar-menu-item`, `.avatar-menu-item--logout`
- `.avatar-menu-divider`, `.avatar-menu-label`
- `.avatar-menu-provider` + `-dot` (Provider-Indikator)

Markup: [public/partials/avatar-menu.html](../../public/partials/avatar-menu.html). Bei neuen Header-Dropdowns dieses Pattern wiederverwenden statt eigenes Menu zu bauen.

---

## Header-Actions

**Use:** Rechts-ausgerichtete Button-Cluster im Karten-Header (z.B. „Aktualisieren"-Button, Token-Stats).

**Klassen** [public/css/book/header-actions.css](../../public/css/book/header-actions.css):
- `.header-actions` — flex-Container
- `.header-action-cluster` — Sub-Gruppe mit reduziertem Gap
- Innerhalb: `.tok-stats` für Token-Counter

Nicht eigene Toolbar-Layouts pro Karte erfinden.

### Aktions-Trennstrich (`.action-sep`) — SSoT für gebündelte Aktionsreihen

**Use:** Der **einzige** Trenner zwischen semantischen Bündeln in einer horizontalen Aktionsreihe — egal ob Karten-Header (`.card-actions`), Editor-Toolbar oder eine Inline-Edit-Form-Aktionsleiste (z.B. Beat-Karte der Plot-Werkstatt). Trennstrich macht die Aktionstypen visuell unterscheidbar (commit-Paar ↔ Lifecycle-/State-Aktionen). **Kein** eigener Trenner pro Feature (kein `border-left`-Hack, kein `<hr>`, kein zweites Margin-Cluster).

**Markup (Karten-Header mit `.action-group`-Bündeln):**
```html
<div class="card-actions card-actions--grouped">
  <span class="action-group">
    <button>Prüfen</button>
    <button>Speichern</button>
  </span>
  <span class="action-sep" aria-hidden="true"></span>
  <span class="action-group">
    <button>Bearbeiten</button>
    <button>Fokus</button>
  </span>
</div>
```

**Markup (Inline-Icon-Aktionsleiste, direkt zwischen zwei Icon-Buttons):**
```html
<div class="plot-beat-edit-actions">
  <button class="icon-btn icon-btn--ghost ..."><!-- Speichern (check) --></button>
  <button class="icon-btn icon-btn--ghost ..."><!-- Abbrechen (x) --></button>
  <span class="action-sep" aria-hidden="true"></span>
  <button class="icon-btn icon-btn--ghost ..."><!-- Verwerfen (minus/rotate-cw) --></button>
  <button class="icon-btn icon-btn--ghost ... --danger"><!-- Löschen (trash) --></button>
</div>
```

**Klassen** ([public/css/components/card-form.css](../../public/css/components/card-form/card-actions.css)):
- `.action-group` — `display: contents` — semantischer Wrapper, kein Layout-Bruch zum Flex-Parent (nur nötig, wenn Bündel als Einheit angesprochen werden; bei direkten Geschwister-Buttons reicht der nackte `.action-sep`)
- `.action-sep` — 1 px Trennstrich (`var(--color-border)`), full-height via `align-self: stretch`; der umschliessende Container muss `display: flex` sein

**Mobile (≤700 px):** in `.card-actions--grouped` wird `.action-sep` ausgeblendet (Buttons stapeln ohnehin auf 100% Breite via Flex-Reflow). In kompakten Icon-only-Reihen, die nicht stapeln (z.B. Beat-Karte), bleibt er sichtbar.

**Wann nicht:** Reihen mit ≤3 Aktionen ohne semantische Bündel — bleiben flach, ohne Trenner. Trenner nur, wenn die Sektionen wirklich unterschiedliche Aktionstypen sind (z.B. „Form bestätigen/verwerfen" vs. „Datensatz-Lifecycle").

**Referenz:** [public/partials/editor-page-actions.html](../../public/partials/editor-page-actions.html) (View-Mode: 3 Gruppen × run/mode/side; Edit-Mode: 2 Gruppen × commit/mode), [public/partials/plot-beat-cell.html](../../public/partials/plot-beat-cell.html) (Beat-Edit: commit-Paar ↔ verwerfen/löschen).

---

## Command-Palette

**Use:** Globaler Power-User-Eintritt zu allen Features (Cmd/Ctrl+K bzw. `/`). Gruppierte Liste aus Karten, globalen Aktionen und Such-Providern (Seiten, Kapitel, Figuren, Orte, Szenen).

**Hero-Trigger** (auf Buch-Übersicht oben):
```html
<button type="button" class="palette-hero" @click="openPalette()">
  <span class="palette-hero-icon" aria-hidden="true">⌘</span>
  <span class="palette-hero-text" x-text="t('palette.hero.text')"></span>
  <kbd class="palette-hero-kbd">⌘K</kbd>
</button>
```

**Modal-Markup:** siehe [public/partials/palette.html](../../public/partials/palette.html) (per `x-teleport="body"` — fixed-Overlay aus transformiertem Eltern-Container befreit).

**Klassen** ([public/css/components/feature-tiles.css](../../public/css/components/feature-tiles.css)):
- `.palette-hero` / `-icon` / `-text` / `-kbd` — Hero-Trigger im Home
- `.palette-overlay` — Fullscreen-Overlay mit Backdrop-Blur
- `.palette-panel` — zentriertes Modal, feste Höhe (unabhängig von der Trefferzahl) am sichtbaren Band (`--palette-band-*`, Bildschirmtastatur)
- `.palette-head` — Kopfzeile: Such-Input + `.palette-close` (×, nur ≤ 600 px)
- `.palette-input` — Such-Input (mit `role="combobox"`, `aria-controls`)
- `.palette-list` (`role="listbox"`) + `.palette-section` + `.palette-section-label`
- `.palette-item` / `--active` / `--disabled` (`role="option"`)
- `.palette-item-label` / `.palette-item-desc`
- `.palette-mode` + `.palette-mode-pill` — aktive Prefix-Mode-Anzeige (`>` Befehle, `#` Seiten, `!` Kapitel, `@` Figuren, `$` Orte, `%` Szenen)
- `.palette-legend` + `-grid` + `-row` — Prefix-Legende bei leerem Input
- `.palette-mark` — Fuzzy-Match-Highlight im Item-Label
- `.palette-toast`

**SSoT:** Karten/Aktionen/Provider stehen in [public/js/cards/feature-registry.js](../../public/js/cards/feature-registry.js), nicht im Template. Neuer Eintrag → dort, nicht hier.

**Kein zweiter Such-Trigger:** Jede neue „Spotlight"-/„Quick-Switcher"-Idee zuerst in Palette-Provider einbauen, kein paralleles Modal.

---

## Routing / Deep-Links (URL-Pflicht)

**Use:** Jedes Feature mit eigener Hauptansicht (Karte, Detail, Editor-Modus, Modal mit dauerhaftem Zustand) braucht eine eigene URL. State, der nicht in der URL steht, ist nicht teilbar, nicht bookmarkbar, geht beim Reload verloren und ist im Plausible nicht messbar. Single-Source-of-Truth für Sichtbarkeit ist die URL — nicht der Show-Flag.

**Schema** (siehe [public/js/app/app-hash-router.js](../../public/js/app/app-hash-router.js)):
```
#profil[/:reiter]                                 ← Profil & Einstellungen (general · devices · ai · dict · danger)
#book/:bookId                                     ← Buch-Übersicht
#book/:bookId/<view>                              ← Buchebenen-Karte ohne Selektion
#book/:bookId/page/:pageId                        ← Seite im Editor
#book/:bookId/figur/:figId | ort/:ortId | szene/:szId
#book/:bookId/bewertung[/:reviewId]               ← Buchbewertung, optional mit geöffneter Bewertung
#book/:bookId/kapitel[/:chapterId[/:reviewId]]     ← Kapitelbewertung, optional mit geöffneter Bewertung
```

Bekannte Views: `figuren`, `orte`, `szenen`, `ereignisse`, `kontinuitaet`, `bewertung`, `kapitel`, `chat`, `uebersicht`, `stats`, `stil`, `fehler`, `einstellungen`, `finetune`, `export`, `pdf`.

**Regeln:**
- **Neue Karte → eigener View-Slug** als `hash` im `EXCLUSIVE_CARDS`-Eintrag (ohne Buch: `topHash`); der Hash-Router schreibt und öffnet sie daraus. Zweige in `_computeHash()` ([app-hash-router/build.js](../../public/js/app/app-hash-router/build.js)) und `_applyHash()` nur für Einzel-Permalinks. Slug kurz, deutsch, Kleinbuchstaben (passt zu bestehenden: `bewertung`, `einstellungen`).
- **Selektion (`selectedFigurId` etc.) muss in der URL** stehen, sonst Reload verliert die Auswahl. Pattern: eigene Sub-Route `#book/:bookId/<entity>/:id`.
- **Push vs. Replace:** gleiche Kategorie (z.B. Figur ↔ Figur) = Replace, Wechsel = Push. Liefert `_hashCategory()` automatisch — neue Aliase (`figur` → `figuren`) dort eintragen.
- **Watcher auf neue State-Felder, die in der URL landen** ([app-hash-router/setup.js](../../public/js/app/app-hash-router/setup.js)#`_setupHashRouting`; Karten-Flags aus `EXCLUSIVE_CARDS` kommen automatisch). Ohne Watcher kein Auto-Sync; Hash-Stand driftet.
- **Feature-Registry** ([public/js/cards/feature-registry.js](../../public/js/cards/feature-registry.js)): jeder neue Toggle bekommt einen Eintrag mit Show-Flag-Key; die Allowlist in [routes/usage.js](../../routes/usage.js) leitet sich daraus ab. Recency-Tracking (Palette „Zuletzt") triggert auf rising-edge des Show-Flags und braucht den exakten Key.
- **Exklusivität / Home-Klick / View-Reset** sind Registry-driven ([public/js/cards/feature-registry.js](../../public/js/cards/feature-registry.js)#`EXCLUSIVE_CARDS`). `_closeOtherMainCards`, `resetView` und `_maybeOpenBookOverview` ([public/js/app/app-view/](../../public/js/app/app-view)) iterieren ausschliesslich über diese Liste — neue Hauptkarte braucht **nur** ihren Eintrag dort, keine zusätzliche Stelle in app-view.js. `key` matcht das Argument von `_closeOtherMainCards(keep)`. Auch nicht-Palette-Karten (`kapitelReview`, `userSettings`) gehören rein, sobald sie sich gegenseitig ausschliessen. Test: [tests/unit/card-exclusivity.test.mjs](../../tests/unit/card-exclusivity.test.mjs) deckt Home-Klick-Regression ab.
- **Plausible-Tracking:** `_writeHash` triggert nach jedem Push/Replace `plausible('pageview')`. Eigene URL = eigene Metrik, ohne Code-Änderung an Analytics.
- **Test:** [tests/unit/hash-router.test.mjs](../../tests/unit/hash-router.test.mjs) ergänzen für jede neue View/Selektion (Push/Replace + Apply-Roundtrip).

**Anti-Pattern:**
- Karte zeigen via reinem Show-Flag ohne URL-Pendant → Reload verliert Ansicht, „Link mir mal X" geht nicht.
- Selektion nur in lokalem Sub-State (Karte hält `selectedXxxId` selbst) → Hash kann nicht synchronisieren.
- Modal/Drawer mit dauerhaftem Inhalt (z.B. eigener Settings-Bereich) ohne URL — gleiche Regel wie Karten.

**Ausnahmen** (kein eigener Hash):
- Kurzlebige Overlays ohne Inhalts-State: Confirm-Dialog, Toast, Sofort-Tooltip, Avatar-Menu, Edit-Bubble-Toolbar.
- Editor-Sub-Modi (Edit, Fokus, Findings) — sie hängen am Page-Hash; Modus selbst wird nicht gehashed (würde sonst Back-Button-Verhalten zerschiessen).
- Command-Palette (öffnet via Shortcut, schliesst sofort wieder; kein Inhalts-State).

---
