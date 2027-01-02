# Rückmeldungen, Leerzustand, Tooltip, Toast

Teil von [DESIGN.md](../../DESIGN.md).

## Rückmeldungen: ein Ort je Kontext

**Prinzip:** Ob etwas geklappt hat, schiefging oder beachtet werden muss, sieht in jedem Feature gleich aus. Der **Kontext** bestimmt die Klasse, nicht das Feature:

| Kontext | Fehler | Erfolg | Hinweis |
|---|---|---|---|
| Formular, Dialog-Eingabe, Knopfreihe | `.card-form-error` | `.card-form-saved` (✓, Auto-Dismiss) | `.card-form-warn` |
| Vorgang einer Karte (Laden, Suche, Lauf) | `.card-status.card-status--error` | `.card-status` | — |
| Streifen über einem Inhalt | `.status-banner--err` | `.status-banner--ok` | `--warn` / `--info` / `--neutral` |
| Fragment in einem JS-erzeugten Status-String | `<span class="error-msg">` | `<span class="success-msg">` | — |

`.error-msg`/`.success-msg` stehen nie im Markup — nur in Strings, die ein Methoden-Rückgabewert per `x-html` rendert (Lektorat, Chat, Job-Fehler). Gegated: [feedback-single-place.test.mjs](../../tests/unit/feedback-single-place.test.mjs).

### Status-Banner (`.status-banner`)

**Use:** Hinweisstreifen über einem Inhalt — Konflikt, wiederherstellbarer Entwurf, Fremd-Lock und eigenes zweites Gerät im Notebook-Editor, LanguageTool-Erweiterung, Ladefehler der Buch-Übersicht, «Ähnlich wie …» in der Suche, Speichern/Fehler und frisch erzeugte Token in den Einstellungen, Fehler im Ordner-Import.

```html
<div class="status-banner status-banner--warn editor-draft-banner" role="status">
  <span class="status-banner__text" x-text="…"></span>
  <button type="button" class="btn-compact" …></button>
</div>
```

- **Ton = Bedeutung:** `--ok` geklappt, `--warn` lief, aber beachten, `--err` Fehler/Konflikt, `--info` Hinweis/Vorschlag, `--neutral` beiläufig. Fläche aus den kontrastgeprüften `-bg`-Tokens, Rand = Schriftton mit 40 % Deckung, eckig.
- Kinder: `__text` (wächst und schiebt Knöpfe nach rechts), `__title` (fett, eigene Zeile); ein `> .icon` schrumpft nicht.
- Die Feature-Klasse trägt **nur** Abstand nach aussen und eigene Kinder (Icon). Keine eigene Fläche, kein eigener Rahmen.
- **Nicht** für das App-Chrom am Fensterrand (Session-/Offline-Leiste, Dev-Leiste) und nicht für den Willkommens-Kopf der Onboarding-Karte.
- CSS: [components/status-banner.css](../../public/css/components/status-banner.css). Gegated: [feedback-single-place.test.mjs](../../tests/unit/feedback-single-place.test.mjs).

---

## Sofort-Tooltip (`data-tip`) — **Default-Variante**

**Harte Regel:** `data-tip` ist die bevorzugte Tooltip-Variante. Natives `title=` hat ~500ms Delay, der nicht abstellbar ist — zu langsam für jedes Hover-Feedback. Neue Tooltips werden grundsätzlich als `data-tip` gesetzt.

**Markup:** `data-tip="Mo: +1234"` (oder Alpine `:data-tip="..."`) auf beliebigem Element. Das Attribut bleibt — gerendert wird via geteiltem Layer.

**Implementation:** Ein einziges `.tip-layer`-Element wird beim ersten Hover via [public/js/tooltip.js](../../public/js/tooltip.js) in den Body gehängt und auf das jeweilige Target positioniert (fixed). Pseudo-Slots (`::before`/`::after`) auf den Targets bleiben so frei für eigene Decorations.

**Klassen** [public/css/components/tooltip.css](../../public/css/components/tooltip.css):
- `.tip-layer` (Wrapper, `position: fixed`), `.tip-bubble` (Inhalt), `.tip-arrow` (Dreieck).
- `data-placement="top|bottom"` schaltet die Pfeilseite. Auto-Flip nach unten, wenn oben kein Platz.
- `data-tip-at="pointer"` neben `data-tip`: der Tooltip steht auf Höhe des Mauszeigers und folgt ihm. Nur für hohe Ziele, die aus dem Fenster ragen können (Lesbarkeits-Streifen, Textvergleich eines Vorschlags im Abschnitts-Chat); ohne das Attribut ist die Oberkante des Ziels der Anker.
- `data-tip-side="bottom"` am Ziel oder einem Vorfahren: der Tooltip steht unten, solange dort Platz ist. Nur wo er oben genau das verdeckte, worauf sich der Knopf bezieht (Bubble-Toolbar unter einer Markierung).

**Wann `title=` ausnahmsweise erlaubt:**
- Reine Form-Inputs / Icon-Buttons, wo a11y-Screenreader-Hint wichtiger ist als Geschwindigkeit (`<button title="Schliessen">` etc.).
- In Konflikt-Fällen darf beides parallel gesetzt werden (`data-tip` für Sicht, `title` für Screenreader).

**Nicht erlaubt:**
- Neue Wert- oder Erklärungs-Tooltips als `:title=` ohne `data-tip` daneben — User-Präferenz, weil 500ms-Delay als störend empfunden wird.
- **Keine** `[data-tip]:hover::before` / `::after`-Selektoren — Pseudos auf dem Target gehören dem Element.

Gegated: [tooltip-data-tip.test.mjs](../../tests/unit/tooltip-data-tip.test.mjs) (`title=` im Markup nur neben `data-tip` am selben Element).

### Tastenkürzel im Tooltip

Hat eine Aktion ein Tastenkürzel, nennt ihr Tooltip es mit: `Bearbeiten (⌘E)` / `Bearbeiten (Strg+E)`. **Nie von Hand in den i18n-String schreiben** — sonst steht dort beides parallel („(⌘K / Strg+K)"), und die Übersetzung driftet gegen das Binding.

**Markup:** `:data-tip="withHotkey(t('editor.btn.editTitle'), 'edit')"` (aus einer Karte `$app.withHotkey(…)`). Das `aria-label` bleibt das reine Label — die Taste ist Sichthilfe, kein Teil des zugänglichen Namens.

**SSoT der IDs + Formatierung:** [public/js/hotkeys.js](../../public/js/hotkeys.js) (`HOTKEYS`). Plattform-Weiche über `$store.shell.isMac`: Mac zeigt Modifier-Glyphen in der dortigen Reihenfolge ⌃⌥⇧⌘ direkt am Key (`⌘⇧E`), sonst lokalisierte Namen mit `+` (`Strg+Shift+E`).

Die Tabelle listet **nur Kürzel, die an einem Element hängen** — die vollständige Dokumentation ist das Kürzel-Overlay ([partials/shortcuts.html](../../public/partials/shortcuts.html) mit dem nachgeladenen zweiten Teil [shortcuts-more.html](../../public/partials/shortcuts-more.html), `?`). Neues Kürzel an einem Icon: Eintrag in `HOTKEYS` **und** Zeile im Overlay; beides gegated durch [tests/unit/hotkey-tips.test.mjs](../../tests/unit/hotkey-tips.test.mjs) (Kürzel identisch in beiden Quellen, keine unbekannte oder unbenutzte ID).

### Kürzel-Hinweis nach dem Mausklick (`data-hotkey`)

Klickt der User eine Aktion mit der Maus an, die auch ein Tastenkürzel hat, erscheint es kurz unten mittig: `Speichern: ⌘S`. Der Tooltip nennt das Kürzel vor dem Klick, der Hinweis im Moment danach, wo es hängen bleibt.

**Markup:** `data-hotkey="<id>"` am Knopf, ID aus `HOTKEYS`; bedingt als `:data-hotkey="läuft ? 'ttsToggle' : null"`. Speichern-Knopf eines `$editKeys`-Formulars = `save`, Abbrechen/Schliessen mit Esc = `cancel`. Das × einer Leiste trägt das Kürzel, das sie auch öffnet (`chatOpen`, `pageIdeen`, `pageAblage` …), ebenso die Einträge im Menü im Kopf (`hotkey` in [aside-modules.js](../../public/js/app/aside-modules.js)); der Breitengriff neben dem Notebook-Editor nennt «Leiste kurz gross» (`asideZoom`). Der Name kommt aus `data-hotkey-label` (wenn das Kürzel anders heisst als der Knopf), sonst aus `aria-label`, sonst aus dem ersten sichtbaren Text.

**Verhalten** ([public/js/shortcut-hint.js](../../public/js/shortcut-hint.js), [components/shortcut-hint.css](../../public/css/components/shortcut-hint.css)): ein globales Element, reine Anzeige, 4 s, in der obersten Ebene (offener `<dialog>`, Vollbild). Nicht bei Auslösung per Tastatur, nicht auf Touch/Stift, nicht im Fokus-Editor. Abschaltbar im Profil («Tastenkürzel nach dem Klick einblenden», je Gerät).

Gegated im selben Test: jeder `withHotkey`-Knopf und jeder Knopf, dessen Methode im selben Partial an `$editKeys` oder Esc hängt, trägt `data-hotkey`, ebenso jeder Knopf, der eine Leiste öffnet, schliesst oder darin blättert. Verhalten: [shortcut-hint.spec.js](../../tests/e2e-app/shortcut-hint.spec.js).

---

## Toast/Snackbar

**Status:** Ein generischer Job-Done-Toast ist umgesetzt (`.job-toast` in [job-toast.css](../../public/css/components/job-toast.css), Markup [partials/job-toast.html](../../public/partials/job-toast.html), State `jobToast` + `_showJobToast()`/`_dismissJobToast()` am Root). Daneben weiterhin lokal: `.palette-toast` ([feature-tiles.css:151](../../public/css/components/feature-tiles.css#L151)) als Statuszeile innerhalb des Palette-Modals — kein Floating-Snackbar, deshalb keine Migration nötig.

**Markup:**
```html
<div class="job-toast job-toast--ok" role="status" aria-live="polite">
  <span class="job-toast-msg">Komplettanalyse fertig</span>
  <button class="job-toast-close" aria-label="Schliessen">×</button>
</div>
```
- Severity-Modifier: `.job-toast--ok` (Success) / `.job-toast--err` (Error). Mappt auf `--color-ok-*` bzw. `--color-err-*` aus operational-status (siehe Severity-Achsen).
- Position: fixed bottom-right (`--z-toast` = 12000). Mobile (<600px): full-width unten.
- Animation: 160 ms Fade+Slide; bei `prefers-reduced-motion: reduce` nur Fade.

**Trigger:** Root-Handler `_onJobFinished` ([app-jobs-core.js](../../public/js/app/app-jobs-core.js)) ruft `_maybeShowJobToast(detail)` für eine Whitelist langlaufender Job-Typen (`komplett-analyse`, `kontinuitaet`, `review`, `kapitel-review`, `figuren`, `book-chat`, `finetune-export`, `pdf-export`, `batch-check`, `werkstatt-brainstorm`, `werkstatt-consistency`). `type === 'check'` (Abschnitts-Lektorat) ist absichtlich ausgenommen — feuert pro Seitenklick und hat sein eigenes Seitenbaum-Signal. `status === 'cancelled'` erzeugt keinen Toast.

Toter Link (Eintrag oder Abschnitt der Adresse gelöscht): `_notifyGone(key)` ([app-hash-router/build.js](../../public/js/app/app-hash-router/build.js)), Severity `warn`. Nicht über `setStatus`: dessen Zeile steht nur im Notebook-Editor.

**Auto-Dismiss:** 4500 ms (`ok`) bzw. 9000 ms (`warn`, `err`) via `_jobToastTimer`. Close-Button setzt Toast sofort auf `null`.

**Regeln für neue Konsumenten:**
- `aria-live="polite"` für Info/Success, `aria-live="assertive"` für Error (Markup oben → `polite`; bei Pflicht-Error im Markup overriden).
- Niemals modal/blockierend. Für Bestätigungen ist `.confirm-dialog` (`appConfirm`) da.
- Toast-Text immer i18n-Key (Severity-Suffix `toast.job.done` / `toast.job.failed` separat, damit Job-Labels wiederverwendbar bleiben).
- Bei zusätzlichen Use-Cases (Save-Success, Network-Recovery): zweiten State `appToast` o.ä. *nicht* anlegen — `jobToast` umbenennen in `appToast` und Severity/Source-Felder erweitern.

**Card-interne Status-Hinweise** (Save-Bestätigung in einer Form, Validation-Fehler innerhalb einer Karte) bleiben bei `.card-status` / `.success-msg` / `.error-msg` — Toast nur für globale, kartenübergreifende Events.

---

## Loading-Overlay

**Status:** Kein generisches Pattern. Loading-Indikatoren existieren als:
- Inline-`.spinner` neben Button-Label (Standard für Buttons während async-Action)
- `.card-status` mit Text + `.progress-bar-wrap`
- Skeleton-Loader (`.entity-skeleton*` / `.chat-skeleton-*`)

**Wann anlegen:** Sobald jemand „kompletter Kartenüberlay während Refresh" braucht (aktuell behandelt jede Karte das via `x-show`-Toggling auf Inhalt + `.card-status` daneben).

**Soll-Pattern (wenn nötig):**
```html
<div class="card-loading-overlay" x-show="loading" aria-busy="true">
  <span class="spinner" aria-hidden="true"></span>
</div>
```
Position: absolute innerhalb `.card`, `background: var(--color-surface) / 0.7` mit Backdrop-Blur. `aria-busy="true"` auf Karte oder Overlay.

---

## Feature-Tipp

**Use:** einmaliger, wegklickbarer Hinweis auf eine Funktion, die zur gerade sichtbaren Arbeit passt und sonst unentdeckt bliebe: Ideen-Board → Erledigt-Check des Ideen-Chats, Buchorganizer → Bedienung und Reihenfolge im Buch-Chat, Übersicht → «Nächste Schritte», Leseansicht → erstes Lektorat (`.page-aha`). **Nicht** für Status, Fehler oder Leerzustand ([Leerzustand](#leerzustand), [Card-Status](karten-layout.md#card-status--loading--empty--error)).

```html
<template x-if="$store.hints.isOpen('ideenBoard.erledigtCheck') && ideenCheckTipDue()">
  <div class="feature-tip ideen-board-tip" role="note">
    <span class="feature-tip__text" x-text="$app.t('hint.ideenErledigt.text')"></span>
    <button type="button" class="feature-tip__action" @click="$store.hints.dismiss('ideenBoard.erledigtCheck'); startIdeenErledigtCheck()" x-text="$app.t('hint.ideenErledigt.action')"></button>
    <button type="button" class="icon-btn icon-btn--ghost feature-tip__close" @click="$store.hints.dismiss('ideenBoard.erledigtCheck')" :data-tip="$app.t('hint.dismiss')" :aria-label="$app.t('hint.dismiss')"><svg class="icon" aria-hidden="true"><use href="/icons.svg#x"/></svg></button>
  </div>
</template>
```
- Optik ausschliesslich aus [components/feature-tip.css](../../public/css/components/feature-tip.css): Akzent-Tönung, linke Kante, Text + **eine** Aktion + Schliessen. Die Feature-Klasse daneben trägt nur den Abstand im Fluss (`.ideen-board-tip`, `.organizer-tip`).
- **Wegklicken serverseitig:** `Alpine.store('hints')` ([hints-store.js](../../public/js/cards/hints-store.js)) hält die weggeklickten Keys aus `app_users.onboarding_state.hints` (`PATCH /me/onboarding { dismissHint }`), damit ein Tipp auf jedem Gerät weg bleibt. Bis die Liste geladen ist, ist kein Tipp offen. Die Aktion klickt den Tipp mit weg — er hat seinen Zweck erfüllt.
- **Key:** `<karte>.<thema>` (`ideenBoard.erledigtCheck`), buchbezogene Tipps mit Buch-ID (`overview.<kind>.<bookId>`). Format und Deckel prüft der Server.
- **Bedingung im Ausdruck**, nicht nur der Key: ein Tipp erscheint erst, wenn er passt (genug offene Ideen, genug Abschnitte) — sonst lernt der User, ihn ungelesen wegzuklicken.
- **Nie für schon Genutztes:** `$store.hints.cardUsed(featureKey)` (Karte je geöffnet) bzw. `chatUsed(kind, bookId?)` (eigenes Gespräch) in die Bedingung nehmen; Quelle ist `used` aus `GET /me/onboarding`, in der Sitzung nachgeführt.
- Ausnahme `.page-aha`: merkt sich das Wegklicken in `localStorage['sw:ahaLektorat']` (älter als der Store).
- Ausnahme Willkommens-Tipp (`.overview-welcome-tip` in [bookoverview.html](../../public/partials/bookoverview.html)): beim ersten Login über der Übersicht, Zustand aus `$app.onboardingWelcome` (Onboarding-State, nicht der Hints-Store); Aktion öffnet «Erste Schritte».

## Leerzustand

**Use:** überall, wo an Stelle von Inhalt „hier ist (noch) nichts" steht. Zwei Bausteine, sonst keiner — die Wahl hängt daran, ob der Leerzustand einen Einstieg anbietet:

| Fall | Baustein | Beispiel |
|---|---|---|
| Karte/Panel/Abschnitt ist leer **und** bietet einen Knopf oder erklärt, wie Inhalt entsteht | `.card-empty` | Katalogkarte vor der ersten Analyse, leerer Abschnitt in der Leseansicht, leeres Buch im Seitenbaum, Ideen-Chat mit Schnellstart |
| reiner Text an der Stelle einer leeren Liste, Spalte, Tabelle, eines leeren Popovers oder Chat-Verlaufs | `.muted-msg` + `--sm` (+ `--block` für zentriert mit Luft) | leeres Kapitel im Buchorganizer, leere Status-Spalte, leerer Referenz-Reiter, Chat ohne Nachrichten |

**`.card-empty`** ([card-form/form-elements.css](../../public/css/components/card-form/form-elements.css)):
```html
<div x-show="…leer & nicht-loading…" class="card-empty">
  <p class="card-empty-text" x-text="$app.t('common.noAnalysisYet')"></p>
  <p class="card-empty-hint" x-text="$app.t('…')"></p>            <!-- optional -->
  <button type="button" class="primary card-empty-cta" @click="…" :disabled="…">
    <svg class="icon" aria-hidden="true"><use href="/icons.svg#rotate-cw"/></svg>
    <span x-text="$app.t('header.updateAll')"></span>
  </button>
</div>
```
- `.card-empty` — flex-column, zentriert, Padding `--space-2xl --space-lg` (Mobile: `--space-xl --space-md`).
- `.card-empty--compact` — schmale Flächen (Seitenbaum, Seitenpanel, Chat): weniger Luft.
- `.card-empty-text` — Hauptsatz, `--font-size-md`, `--fw-medium`. Entfällt nur, wenn der Leerzustand bloss erklärt (dann allein `-hint`, z. B. Ideen-Chat).
- `.card-empty-hint` — Erklärung, Erscheinung aus der `.card-hint`-Gruppe, `max-width: 32em`.
- `.card-empty-cta` — ein Knopf (`.primary`-Basis), Icon + Label bündig. Mehrere Knöpfe → `.card-empty-actions` (Zeile, umbrechend).
- CTA muss zur **tatsächlichen** Datenquelle der Karte passen: Komplettanalyse-Outputs → `<!-- @include update-all-cta -->` ([update-all-cta.html](../../public/partials/update-all-cta.html), ruft `$app.alleAktualisieren()`, `:disabled`, solange die Analyse läuft oder kein Buch gewählt ist); Lektorat-getriebene Karten (Fehler-/Stil-Heatmap) bekommen diesen CTA nicht. Ein eigener CTA ist ebenso `:disabled`, solange sein Vorgang läuft.
- Braucht der Einstieg ein Eingabefeld (Figuren-Werkstatt: „Neue Figur — Name eingeben"), Input + Knopfzeile mit `.row` im `.card-empty`.

**`.muted-msg`** ([card-form/card-blocks.css](../../public/css/components/card-form/card-blocks.css)): `<p class="muted-msg muted-msg--sm" x-show="!items.length" x-text="$app.t('….empty')"></p>`. `--block` zentriert mit Polster für eine ganze leere Fläche (Chat-Verlauf, Referenz-Reiter, Palette).

**Regeln:**
- **Keine Leer-Optik in Feature-CSS.** Eine Feature-Klasse daneben (`organizer-empty`, `page-empty-state`, `sidebar-empty-book`) trägt nur die Abweichung — Abstand, Ausrichtung, Rahmen, Position —, nie `color`/`font-size`/`font-style`/`font-weight`. Ohne Abweichung keine Feature-Klasse.
- **Nach einem Ladefehler nie «noch nichts da».** Der Leerzustand trägt `&& !cardLoadFailed`, und neben ihm steht `<!-- @include card-load-failed -->` ([card-load-failed.html](../../public/partials/card-load-failed.html), Meldung + «Erneut versuchen»). Der Lader liefert bei Fehlschlag `false`, das Flag setzt `setupCardLifecycle`. Gegated: [card-load-failed-single-place.test.mjs](../../tests/unit/card-load-failed-single-place.test.mjs).
- **Kein `.card-status` für leere Listen** — `.card-status` meldet einen Vorgang (siehe [Card-Status](karten-layout.md#card-status--loading--empty--error)).
- Ausnahmen, die ihre Leerzeile selbst stylen: das Innenleben der `combobox`, das Spellcheck-Popover (OTA-Editor-Bundle ohne `card-blocks.css`) und der Share-Reader (eigenes Theme).

Gegated: [tests/unit/empty-state-single-place.test.mjs](../../tests/unit/empty-state-single-place.test.mjs) — jede `…-empty`-Klasse im Markup steht neben `card-empty` oder `muted-msg`, Feature-CSS darauf trägt keine Schrift-/Farb-Optik, `card-empty-*`-Teile nur mit Container.

---
