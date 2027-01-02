# Menüs, Dialoge, Popover, Rückmeldungen

Teil des UI-Pattern-Katalogs; Verzeichnis und Grundregeln: [DESIGN.md](../../DESIGN.md).

## Confirm-Dialog (Modal)

**Use:** Destruktive Aktionen bestätigen (Löschen, Reset, Trennen, Widerrufen) **und** „Verwerfen ungespeicherter Änderungen" (Editor-Cancel, Reload einer Card mit dirty State, Page-Wechsel mit ausstehenden Edits); dazu Hinweis mit nur OK und Texteingabe im Modal.

**Eine Instanz für die ganze App** — das `<dialog id="app-confirm-dialog">` in [index.html](../../public/index.html), gesteuert über drei Root-Methoden aus [app-chrome.js](../../public/js/app/app-chrome.js). Kein eigenes Bestätigungs-Markup pro Karte.

```js
if (!await $app.appConfirm({ message: t('x.confirmDelete', { name }), danger: true })) return;
await $app.appAlert({ message: t('x.done') });                         // nur OK
const name = await $app.appPrompt({ message, defaultValue, placeholder }); // null = Abbruch oder leer
const reason = await $app.appPrompt({ message, allowEmpty: true });        // '' = leer bestätigt, null = Abbruch
```

- `danger: true` bei allem, was Daten entfernt oder eine Verbindung trennt (roter Bestätigen-Knopf); ohne bei umkehrbaren Aktionen (Wiederherstellen, Abgleich starten).
- `confirmLabel`/`cancelLabel` optional (Default `common.confirm`/`common.cancel`); `message` immer als i18n-Key, **ohne** hart codierten Ersatztext dahinter.
- Aufrufende Methode ist `async`; aus Karten-Modulen `window.__app.appConfirm(…)` bzw. `$app.appConfirm(…)` im Template.

CSS: [public/css/components/confirm-dialog.css](../../public/css/components/confirm-dialog.css). Varianten `--primary` und `--danger`.

**Nie natives `confirm()`/`alert()`/`prompt()`:** es reisst Chrome auf macOS aus dem Vollbild-Space, blockiert den Event-Loop und sieht anders aus als jede andere Rückfrage. Einzige Ausnahme ist der Share-Reader (eigene SSR-Seite ohne Alpine und ohne diesen Dialog). Gegated: [tests/unit/app-confirm-single-place.test.mjs](../../tests/unit/app-confirm-single-place.test.mjs).

**Ergebnis:** `true` = bestätigt, `false` = Abbrechen-Knopf, `null` = Esc oder Klick daneben.

**Ausdrückliches Verwerfen im Formular** (Esc, Neu-Laden der Karte) — das Weggehen regelt [Ungespeicherte Eingaben](formulare.md#ungespeicherte-eingaben) — läuft einheitlich über `appConfirm({ message, confirmLabel: t('edit.discardEdit'), danger: true })`. Beispiele: [editor/notebook/edit/lifecycle.js#cancelEdit](../../public/js/editor/notebook/edit/lifecycle.js), [figur-werkstatt/crud.js#discardDraftEdits](../../public/js/figur-werkstatt/crud.js) (Esc im Formular und Karten-Refresh). Pro Feature einen i18n-Key für die Frage (z. B. `edit.cancelConfirm`, `app.switchPageConfirm`, `werkstatt.confirmReload`); der Confirm-Button-Text bleibt der gemeinsame `edit.discardEdit` („Verwerfen" / „Discard").

---

## Modal-Shell (`modal`)

**Use:** ein selbst-tragendes Overlay-Panel (Tastenkürzel-Hilfe, Info-/Detail-Dialog), das nicht der geteilte Confirm-Dialog (`appConfirm`/`appPrompt`) und keine generische Bestätigung ist. Kapselt das überall gleiche `<dialog>`-Boilerplate: `showModal()`/`close()` an einen Boolean koppeln, ESC-Routing, Backdrop-Klick und Fokus-Restore. **Alle App-Modals nutzen das native `<dialog>` + `showModal()`** — Focus-Trap, Inert-Hintergrund und ESC kommen vom Browser (kein eigener Overlay-Div, kein selbstgebauter Focus-Trap; `window.confirm()` reisst Chrome auf macOS aus dem Vollbild-Space).

**Markup** ([public/js/modal.js](../../public/js/modal.js) — `x-data` liegt direkt auf dem `<dialog>`):
```html
<!-- A: Event-getriggert (Pattern wie book-create:open) -->
<dialog class="shortcuts-panel" x-data="modal({ openOn: 'shortcuts:open' })">
  <button @click="close()" …>×</button>
  …Inhalt (bare t() löst über die Scope-Vererbung zum Root auf)…
</dialog>

<!-- B: Flag-gesteuert (Parent koppelt seinen Boolean) -->
<dialog x-data="modal()" x-modelable="open" x-model="shortcutsOpen">…</dialog>
```

**Regeln:**
- Panel-CSS bleibt beim Konsumenten (eigene `.*-panel`-Klasse + `::backdrop`). Das Primitiv liefert nur Verhalten, kein Styling.
- **`margin: auto` ist Pflicht in jeder Panel-Klasse** — der globale Reset ([layout/base.css](../../public/css/layout/base.css), `* { margin: 0 }`) schlägt die UA-Regel `dialog { margin: auto }`, und ein `showModal()`-Dialog mit `margin: 0` klebt bei `inset: 0` in der linken oberen Ecke statt in der Bildmitte. Nicht per `dialog { … }`-Regel global reparieren (das Primitiv liefert kein Styling); die Zeile gehört in jede `.*-dialog`/`.*-panel`-Klasse — so wie in `.confirm-dialog`, `.book-create-dialog` und `.dialog-shell` (Dialog-Hülle, deckt alle dreiteiligen Dialoge ab).
- Öffnen: entweder `openOn`-Event (`window.dispatchEvent(new CustomEvent('…'))`) **oder** den per `x-model` gekoppelten Boolean auf `true` setzen. Schliessen: `close()` (oder Flag `false`). ESC/Backdrop schliessen automatisch (per `dismissable: false` abschaltbar, z. B. während eines Submits via `setDismissable(false)`).
- Backdrop-Klick erkennt `event.target === <dialog>` — der Panel-Inhalt sollte ein Kind sein, nicht das `<dialog>` selbst stylen.
- Für Dialoge mit **eigener Karten-Logik** (book-create) bleibt die Karten-`x-data` auf dem `<dialog>`; sie steuern `showModal()/close()` weiter selbst — das Primitiv ist für **präsentative** Modals.
- **Dialog INNERHALB eines Karten-Scopes** (Revisions-Viewer): kein `modal()`, sondern `x-ref` + `showModal()` aus einer Karten-Methode, `@close` als **einziger** Aufräum-Punkt (ESC, Backdrop und Button laufen alle über `dlg.close()`). So bleibt ein einzelnes Feld die SSoT dafür, welcher Eintrag offen ist, statt Boolean + ID parallel zu führen. Referenz: [page-revisions-viewer.html](../../public/partials/page-revisions-viewer.html) (+ [page-revisions/viewer.js](../../public/js/cards/page-revisions/viewer.js)). Pflicht dabei: den Dialog schliessen, wenn die Karte zugeht (`$watch` auf den Show-Flag) — ein offenes Dialog hält das Dokument inert, auch wenn die Karte darunter `display:none` ist.
- **Verschachtelte Dialoge sind erlaubt und funktionieren:** `appConfirm` ist selbst ein `<dialog>` und landet im Top-Layer **über** einem bereits offenen — Löschen/Entfernen darf also aus einer Detailansicht heraus bestätigt werden. Ein z-index-basiertes Overlay dagegen läge hinter dem `::backdrop`.
- Nicht für Bestätigungen/Prompts: dort `appConfirm`/`appPrompt`/`appAlert` (siehe „Confirm-Dialog").

**Schliess-Gesten: ein Kern für jedes `<dialog>`.** Esc und Klick daneben laufen bei **jedem** nativen Dialog über `bindDialogDismiss` ([modal.js](../../public/js/modal.js)): Esc unterdrückt den Browser-Default und meldet sich beim Aufrufer; Klick daneben zählt nur, wenn der Zeiger auf dem Backdrop **gedrückt und losgelassen** wurde — eine Textauswahl im Dialog, die neben ihm endet, verwirft nichts. Zwei Zugänge:
- präsentativ: `x-data="modal(…)"` (bringt den Kern mit),
- eigene Karten-Logik (Confirm, Buch anlegen, Editor-Dialoge, Revisions-Viewer): `<dialog x-ref="…" x-dialog-dismiss="requestClose()">`. Der Ausdruck entscheidet selbst, ob geschlossen wird (Busy-Guard `cancelCreateBook`, Dirty-Rückfrage `requestDialogClose(kind)`) und schliesst per `dlg.close()`.

Kein `@cancel`, kein `@keydown.escape`, keine `$event.target === $el`-Prüfung am `<dialog>`, kein eigener `cancel`-Listener im JS. Das × im Dialogkopf ist `icon-btn icon-btn--ghost` wie bei jedem Panel (siehe [„Panel schliessen"](aktionen.md#panel-schliessen)). Overlays, die kein `<dialog>` sein können (Palette, Konflikt-Dialoge, Fassungs-Leser), nehmen `x-trap` (siehe „Overlay-Focus-Trap"). Gegated: [dialog-dismiss-single-place.test.mjs](../../tests/unit/dialog-dismiss-single-place.test.mjs) (Ausnahme mit Grund: Offline-Rettung, stabilisiertes Modul).

**Beispiele:** [shortcuts.html](../../public/partials/shortcuts.html) (Variante A/B kombiniert: `x-model="shortcutsOpen"`, `?`-Hotkey togglet den Root-Flag).

---

## Dialog-Hülle (`.dialog-shell`)

**Use:** jedes native `<dialog>` mit Kopfzeile, Inhalt und Aktionsleiste (Blog-Push, Blog-Konflikt, Blog-Daten, Diagramm, Tabelle, Bild, Revisions-Viewer, Anschreiben). Eine Optik für alle: Fläche `--color-surface`, Ecken `--radius-md`, Kopf und Fuss mit Trennlinie und gleichen Abständen, Titel `.card-title` (optional mit `.card-eyebrow` darüber), × als `icon-btn icon-btn--ghost`, Knöpfe `.confirm-dialog-btn`. Auf schmalen Schirmen randlos in voller Breite. Das Verhalten (Öffnen, Esc, Klick daneben) kommt weiter aus `modal()` bzw. `x-dialog-dismiss` (siehe „Modal-Shell").

```html
<dialog class="dialog-shell xyz-dialog" x-data="modal()" …>
  <div class="dialog-shell__inner">
    <div class="dialog-shell__head">
      <div class="dialog-shell__titles">                 <!-- nur mit Eyebrow -->
        <span class="card-eyebrow" x-text="…"></span>
        <span class="card-title" x-text="…"></span>
      </div>
      <button type="button" class="icon-btn icon-btn--ghost" @click="close()" …><svg class="icon"><use href="/icons.svg#x"/></svg></button>
    </div>
    <div class="dialog-shell__body">…</div>              <!-- oder eigener Werkzeug-Rumpf -->
    <div class="dialog-shell__actions confirm-dialog-actions">
      <button class="confirm-dialog-btn confirm-dialog-btn--danger">…</button>
      <span class="dialog-shell__spacer"></span>
      <button class="confirm-dialog-btn confirm-dialog-btn--cancel">…</button>
      <button class="confirm-dialog-btn confirm-dialog-btn--primary">…</button>
    </div>
  </div>
</dialog>
```

**Regeln:**
- Der Konsument setzt nur die Breite (`.xyz-dialog { --dlg-width: min(1100px, …); }`, optional `--dlg-max-width`) und gestaltet den Inhalt seines Rumpfs. Hintergrund, Rahmen, Ecken, Schatten, `margin` und `::backdrop` auf der Dialog-Klasse stehen nur in [components/dialog-shell.css](../../public/css/components/dialog-shell.css).
- `.dialog-shell__body` ist der Rumpf für Formular- und Text-Dialoge (scrollt, Abstand `--space-lg`, erster `.card-form-section-divider` ohne Oberlinie). Werkzeug-Dialoge (Diagramm, Tabelle, Bild, Konflikt-Diff, Revisions-Viewer) bringen einen eigenen Rumpf mit.
- Ein Fuss mit Gruppen (Revisions-Viewer: Blättern links, Aktionen rechts) trägt `dialog-shell__actions` ohne `confirm-dialog-actions` und legt die Gruppen selbst an; die Knöpfe bleiben `.confirm-dialog-btn`.
- **Ohne Hülle** und begründet in der Allowlist des Gates: Confirm-Dialog und Buch-anlegen (kompakt, ohne Kopf-/Fusslinie), Tastenkürzel-Overlay, Komplett-Umfang und Offline-Rettung (stabilisierte Module).

Gegated: [dialog-shell-single-place.test.mjs](../../tests/unit/dialog-shell-single-place.test.mjs).

---

## Overlay-Focus-Trap (`x-trap`)

**Use:** Ein Overlay, das **kein** natives `<dialog>` sein kann (weil es in eine Vollbild-Karte teleportiert wird oder im Top-Layer mit `showModal()` kollidieren würde), aber den Bildschirm blockiert. Erste Wahl bleibt `<dialog>` + `showModal()` — Trap, Inert-Hintergrund und ESC kommen dort vom Browser (siehe „Modal-Shell"). `x-trap` ist der Ersatz für die Fälle, in denen das nicht geht.

```html
<div class="palette-overlay" x-show="paletteOpen" x-cloak
     x-trap.inert="paletteOpen">…</div>
```

**Modifier-Wahl:**
- **`.inert` immer** — blendet alle Geschwister bis zum Body per `aria-hidden` aus. Ohne das liest ein Screenreader die Seite hinter dem Overlay weiter vor. (Setzt **kein** `inert`-Attribut, blockiert also keine Klicks.)
- **`.noscroll` nur, wenn die Komponente den Hintergrund nicht schon selbst festhält.** Palette und Fassungs-Reader nutzen die Projekt-Konvention `body.<name>-open { overflow: hidden; overscroll-behavior: contain }` — dort **kein** `.noscroll`, sonst zwei Mechanismen für dieselbe Sache. Wo es genutzt wird, ist es sprungfrei: `html` trägt `scrollbar-gutter: stable` ([base.css](../../public/css/layout/base.css)), deshalb setzt das Plugin nur `overflow: hidden` und kompensiert keine Scrollbar-Breite.
- **`.noautofocus.noreturn`**, wenn die Komponente Fokus und Restore selbst fährt (Palette: sie merkt sich das Rückkehr-Ziel **vor** dem Fokussieren ihres Suchfelds; der Trap aktiviert 15 ms später und würde als Ziel das Suchfeld selbst sehen). Sonst weglassen — dann erledigt der Trap beides.

**Nicht auf nicht-blockierende Leisten.** Die Find-Leisten in Notebook- und Bucheditor liegen über dem Text, aber man klickt aus ihnen heraus ins Manuskript. focus-trap holt den Fokus in seinem `focusin`-Handler bedingungslos zurück (`allowOutsideClick` erlaubt nur den Klick, nicht den Fokuswechsel) — der Cursor käme nie im Text an. Dort bleibt der reine Tab-Zyklus `trapFocus($event, $el)` aus [editor/shortcuts.js](../../public/js/editor/shortcuts.js).

**Beispiele:** [palette.html](../../public/partials/palette.html), [conflict-resolution.html](../../public/partials/conflict-resolution.html) (`.inert.noscroll`, Trap fährt auch Autofokus + Restore), [snapshots-reader.html](../../public/partials/snapshots-reader.html), Seitenbaum-Schublade in [index.html](../../public/index.html) (`.inert.noscroll`, siehe [„Zwei-Spalten"](bereiche.md#zwei-spalten-seitenbaum--hauptbereich)).

---

## Chat-Vorschlagskarte (`.chat-vorschlag`)

**Use:** jeder KI-Vorschlag zum einzelnen Übernehmen/Verwerfen — aus einem Chat (Abschnitts-Chat-Textersetzung, Ideen-Vorschläge aus Abschnitts-, Buch- und Recherche-Chat, Plot-, Ideen-, Recherche-Chat) **und** aus einem Werkstatt-Lauf (Plot-Brainstorm, Motiv-Vorschläge, Figur-Werkstatt-Brainstorm und -Konsistenz, Berufs-/Hobby-Stationen, Autorenprofil, Stilprofil). Ein Werkstatt-Lauf überschreibt kein Feld selbst; eine Text-Neufassung zeigt den Wort-Diff alt → neu ([Werkstatt-Bedienvertrag](../../DESIGN.md#werkstatt-bedienvertrag)).

**Optik:** ausschliesslich [components/chat-vorschlag.css](../../public/css/components/chat-vorschlag.css). Die Karte liefert nur Daten; Feature-CSS trägt höchstens Teile, die es nirgends sonst gibt (Merge-Liste, URL-Spalte, Ziel-Kopf).

```html
<div class="chat-vorschlaege chat-vorschlaege--wide">          <!-- --wide: Board-Chats, volle Bubble-Breite -->
  <div class="chat-vorschlag" :class="{ 'chat-vorschlag--applied': …, 'chat-vorschlag--discarded': …, 'chat-vorschlag--stale': … }">
    <div class="chat-vorschlag-header">
      <span class="chat-vorschlag-label">Idee ändern</span>      <!-- Art bzw. Zustand -->
      <span class="chat-vorschlag-actions"><button class="icon-btn icon-btn--ghost icon-btn--success" …>check</button><button class="icon-btn icon-btn--ghost" …>x</button></span>
    </div>
    <div class="chat-vorschlag-diff">
      <div class="chat-vorschlag-title">Betroffenes Objekt</div>
      <div class="chat-vorschlag-row">
        <span class="chat-vorschlag-field">Stufe</span>
        <span class="chat-vorschlag-change"><span class="chat-vorschlag-before">Offen</span><svg class="icon chat-vorschlag-arrow" aria-hidden="true"><use href="/icons.svg#arrow-right"/></svg><span class="chat-vorschlag-after">Erledigt</span></span>
      </div>
      <div class="chat-vorschlag-row"><span class="chat-vorschlag-field">Text</span><span class="chat-word-diff">…</span></div>
      <div class="chat-vorschlag-row"><span class="chat-vorschlag-field">Beleg</span><span><q class="chat-vorschlag-quote">…</q> <button class="entity-ref" …></button></span></div>
    </div>
    <div class="chat-vorschlag-begruendung">…</div>
    <div class="chat-vorschlag-note">Warum (noch) nicht übernehmbar</div>
    <div class="chat-vorschlag-error">…</div>
  </div>
</div>
```

**Regeln:**
- **Aktionen je Karte sind Icon-Buttons** mit `data-tip` + `aria-label`: Übernehmen/Speichern `check` (`icon-btn--success`), Als Idee festhalten `lightbulb`, Bearbeiten `pencil` (offen: `is-active` + `:aria-expanded`), Verwerfen `x`, Wiederherstellen `rotate-ccw`, Rückgängig `undo`, im Board zeigen `book-open`, Gespräch öffnen `message-square`. Läuft die Aktion, ersetzt der Spinner das Icon. Text (`.chat-vorschlag-btn`) tragen nur Sammelaktionen («Alle 5 übernehmen») und was erst der Wortlaut erklärt («Trotzdem speichern», «Anpassen» an Stil-Vorschlägen und Ergänzungen des Abschnitts-Chats).
- **Wechsel eines Werts** (Stufe, Status, Ort, Name, Spannung, Position) ist `.chat-vorschlag-change`: alt gedämpft, Pfeil, neu. **Nie** das Lektorat-Pillenpaar `.finding-original`/`.finding-korrektur` — rot/grün gestapelt liest sich «Offen → Erledigt» wie ein Korrekturbefund. Ausnahme ist der Abschnitts-Chat, dessen Vorschlag eine Textkorrektur ist.
- **Text-Änderung** (Beschreibung, Ideentext) ist der Wort-Diff (`.chat-word-diff` + `diff-parts.js`).
- **Feldzeilen** haben eine feste Label-Spalte (`--chat-vorschlag-field-w`), damit die Werte einer Karte bündig stehen; Labels bleiben kurz («Beleg», Erklärung als `data-tip`). Sind die Werte lange Texte (Recherche-Fundstück: Quellenangabe, Link-Titel), trägt die Karte `.chat-vorschlag--stacked` — Label über dem Wert, der Wert bekommt die volle Breite.
- Neuer Eintrag: Fliesstext als `.chat-vorschlag-text`, Zusatzangaben (Ort, Kapitel, Figuren) als `.chat-vorschlag-meta` darunter.

**Gegated:** [chat-vorschlag-single-place.test.mjs](../../tests/unit/chat-vorschlag-single-place.test.mjs).

## Drawer / Side-Panel

**Status:** Aktuell **kein generisches Drawer-Pattern**. Drawer-artige Inhalte existieren nur als `.heatmap-detail` ([heatmap.css](../../public/css/analysis/heatmap.css)) — Detail-Box unter der Heatmap-Tabelle, nicht als Slide-In-Side-Panel.

**Wann anlegen:** Sobald ein zweiter Konsument auftaucht (Findings-Detail-Drawer, Figuren-Detail-Drawer, Chat-Side-Panel im Editor). Dann hier dokumentieren, nicht ad-hoc daneben bauen.

**Vorbedingungen für globales Drawer-Pattern:**
- `--z-overlay` (2000) als Layer; Backdrop optional (Modal-Charakter ja → Backdrop, persistenter Begleitpanel → kein Backdrop).
- Slide-In-Animation via `--transition-emphasized`, mit `prefers-reduced-motion`-Fallback (kein Slide, nur Fade).
- Focus-Trap analog `.confirm-dialog` wenn Modal-Charakter.
- `aria-labelledby` + `role="dialog"` (Modal) bzw. `role="complementary"` (persistent).
- Geometrie: feste Breite (z.B. 360 px) mit `min(360px, 100vw - 32px)`-Cap für Mobile.

**Bis dahin:** Detail-Inhalt unter der Liste rendern (analog `.heatmap-detail`) oder als Karte mit `_closeOtherMainCards` (analog Editor + Chat).

---

## Chef-Taste / Boss-Key (`.boss-screen`)

**Use:** Ein-Tasten-Privacy-Vorhang. Im Seiten-Editor (Notebook-Edit-Modus oder Fokus-Modus) blendet `F9` sofort einen reinschwarzen Vollbild-Vorhang über die gesamte App; beliebige Taste oder Klick blendet ihn wieder aus. Reines Schwarz, kein Inhalt, `cursor: none` — maximal unauffällig.

**Markup** (Top-Level in [public/index.html](../../public/index.html), Geschwister der Session-Banner):
```html
<div class="boss-screen" x-show="bossScreenActive" x-cloak
     @click.prevent.stop="bossScreenActive = false"
     aria-hidden="true"></div>
```

**CSS** ([public/css/layout/layout-base.css](../../public/css/layout/layout-base.css)): `position: fixed; inset: 0; z-index: var(--z-boss-screen)` (13000 — über allem inkl. Toast/Modal/Banner), `background: #000`, `cursor: none`.

**Logik:** State-Flag `bossScreenActive` in `shellState` ([app-state.js](../../public/js/app/app-state.js)). Trigger + Dismiss in `handleBossKey` ([editor/shortcuts.js](../../public/js/editor/shortcuts.js)), via Capture-Listener `@keydown.capture.window` am `<body>` — läuft vor der regulären Hotkey-Kette und schluckt bei aktivem Vorhang jeden Tastendruck (`stopImmediatePropagation`), damit nichts ins Dokument getippt wird. Gate: `this.editMode` (Notebook-Edit; Fokus-Modus hat editMode ebenfalls true).

---

