# Form-Bausteine: Schalter, Segmente, Schlagworte, Datei, Bild

Teil von [DESIGN.md](../../DESIGN.md).

## Radio-Gruppe (`radioGroup`)

**Regel:** Radio-Auswahlen nutzen ausschliesslich `Alpine.data('radioGroup')` aus [public/js/radio-group.js](../../public/js/radio-group.js). **Kein handgeschriebenes `<label><input type="radio">…`-Markup** mehr (kein paralleles `.book-settings-option`-Vokabular pro Karte) — sonst driftet die Geometrie auseinander und Felder werden inkonsistent. Bei Berührung einer bestehenden handgeschriebenen Radio-Gruppe: mitziehen, nicht „später".

**Use:** einer aus 2–4 gleichrangigen, kurz beschrifteten Werten (≤ 24 Zeichen), die alle sichtbar bleiben sollen (Sprache, Region, Tabellenbreite, Legende oben/unten). Für längere Beschriftungen, mehr Werte oder dynamische Listen `combobox`; für ein einzelnes An/Aus `toggleSwitch`; in dichten Zeilen `segToggle` (siehe [Welcher Baustein für welchen Wert](formulare.md#welcher-baustein-für-welchen-wert)). Selbst-rendernde Komponente analog `combobox`/`numInput` — Markup wird aus `options` generiert, ist also überall identisch. CSS: `.form-radio-group` / `.form-radio-option` in [card-form.css](../../public/css/components/card-form/form-elements.css).

Pflicht-Pattern (Wrapper-Div leer lassen, nur Attribute setzen):

```html
<div x-data="radioGroup()"
     x-modelable="value" x-model="bookSettingsRegion"
     x-effect="options = bookSettingsRegionOptions()"></div>
```

- `options`: Array `[{ value, label, disabled? }]` (`value` darf `''` sein, z.B. „nicht gesetzt"; `disabled: true` graut eine Option aus + macht sie unwählbar). **Bei reaktiver Datenquelle aus dem Karten-Scope (`this.xxx`/`$app.xxx`) die Options-Liste inline im `x-effect` bauen, nicht über eine Card-Methode** — Method-Indirection trackt nicht zuverlässig (siehe [„Reaktivität bei Datenquelle aus Karten-Scope"](combobox.md#reaktivität-bei-datenquelle-aus-karten-scope-häufiger-liste-leer-bug)). Beispiel: die sprachabhängige Region-Liste und das `disabled`-Flag (`!$app.selectedBookId`) stehen inline.
- `x-modelable="value" x-model="ref"` koppelt an das äussere Feld. Optional `@radio-change="…"` für Side-Effects (Detail = neuer Wert).
- Felder, die nicht per `x-model` schreiben (z.B. UI-Sprache via `changeLocale`): `value` per `x-effect` seeden und nur `@radio-change` konsumieren.
- **Variante `card`** ist der Default: umrandete Radio-Karten mit Akzent-Tint bei Auswahl (`.form-radio-group--card`, `--card-accent` aus dem Karten-Scope) — alle Formulare nutzen sie, damit eine Radio-Gruppe überall gleich aussieht. `radioGroup({ variant: 'plain' })` rendert eine schlichte Reihe ohne Rahmen; derzeit ohne Konsumenten.
- **«Nicht gesetzt»** ist eine eigene Option mit `value: ''` an erster Stelle (`options = [{ value: '', label: $app.t('….none') }, ...xxxOptions()]`) — das Gegenstück zum `emptyLabel` der Combobox.

Referenz: [user-settings.html](../../public/partials/user-settings.html), [book-settings.html](../../public/partials/book-settings.html) (plain), [folder-import.html](../../public/partials/folder-import.html) (Variante `card` + `disabled`).

## Schlagwort-Eingabe (`tagInput`)

**Use:** ein Formular setzt freie Schlagworte an **einem** Objekt (Quelle, Recherche-Fundstück). Gesetzte Schlagworte stehen als entfernbare Chips über dem Feld, darunter Vorschläge aus dem Pool des Objekts (Bibliothek bzw. Buch), gefiltert nach der laufenden Eingabe. **Nicht** für Filter (Combobox) und nicht für Sammelaktionen (Auswahl-Leiste).

**Mechanik:** `Alpine.data('tagInput')` aus [public/js/tag-input.js](../../public/js/tag-input.js), selbst-rendernd wie `combobox` — Wrapper leer lassen, nur Attribute. Enter oder Komma übernimmt (IME-sicher), Backspace im leeren Feld nimmt das letzte weg; getippter, nicht bestätigter Text geht beim Verlassen des Felds und bei Cmd/Ctrl+S mit, damit Speichern nichts still verwirft. Normalisierung (`normalizeTags`: getrimmt, ohne Dubletten unabhängig von Gross-/Kleinschreibung, gedeckelt) ist dieselbe, die die Karte vor dem Speichern anwendet.

```html
<div x-id="['fld']" class="card-form-row card-form-row--top">
  <span :id="$id('fld')" class="card-form-label" x-text="$app.t('…tags')"></span>
  <div class="card-form-field">
    <div :aria-labelledby="$id('fld')"
         x-data="tagInput({ max: 20, maxLen: 40, placeholder: $app.t('…'), label: $app.t('…') })"
         x-modelable="tags" x-model="draft.tags"
         x-effect="pool = tagPool.map(r => r.tag)"></div>
    <p class="card-form-field-note" x-text="$app.t('…hint')"></p>
  </div>
</div>
```

**Karte liefert:** das Draft-Feld (Array), den Pool (Strings, per `x-effect`), die Deckel ihres Servers (`max`, `maxLen`). **Optik:** [components/tag-input.css](../../public/css/components/tag-input.css) (`.tag-input`, `-chips`, `-chip`, `-chip-remove`, `-field`, `-suggest`, `-suggestion`). Konsumenten: Quellen-Formular ([sources-form.html](../../public/partials/sources-form.html)), Recherche-Formular ([recherche-form-fields.html](../../public/partials/recherche-form-fields.html)), Reviewer eines Review-Links ([share-links.html](../../public/partials/share-links.html)). Gegated: [tag-input-single-place.test.mjs](../../tests/unit/tag-input-single-place.test.mjs).

## Toggle-Switch (`toggleSwitch`)

**Regel:** Boolean-Einstellungen (An/Aus-Schalter) nutzen ausschliesslich `Alpine.data('toggleSwitch')` aus [public/js/toggle-switch.js](../../public/js/toggle-switch.js). **Kein handgeschriebenes `<label class="checkbox-row"><input type="checkbox" :checked=… @change=…><span>…</label>`** mehr — sonst driften Coercion (`=== true || === 'true'`), Geometrie und a11y pro Karte auseinander. Bei Berührung einer bestehenden Checkbox-Zeile: mitziehen.

**Use:** jeder einzelne An/Aus-Wert einer Sache (Feature-Kill-Switch, Export-Option, Buch-/Profil-Einstellung, Ansichts-Option). Checkboxen bleiben der Auswahl vorbehalten (mehrere Teile aus einer Liste, Zeilenauswahl) — siehe [Welcher Baustein für welchen Wert](formulare.md#welcher-baustein-für-welchen-wert). Für einen aus mehreren Werten `radioGroup`/`combobox`. Selbst-rendernde Komponente analog `radioGroup`: `init()` rendert `role="switch"`-Button + Track + Thumb + optionales Label und setzt die `.toggle-switch`-Klasse aufs Wrapper-Element.

Pflicht-Pattern (Wrapper-Div leer lassen, nur Attribute setzen):

```html
<div x-data="toggleSwitch({ label: () => $app.t('admin.settings.stt.enabled.label') })"
     x-modelable="value" x-model="adminSettingsForm['stt.enabled']"></div>
```

**Klassen** [public/css/components/toggle-switch.css](../../public/css/components/toggle-switch.css):
- `.toggle-switch` — Wrapper (von `init()` gesetzt)
- `.toggle-switch__btn` — Button (Track + Label), trägt den nativen Fokus-Ring
- `.toggle-switch__track` / `.toggle-switch__track.is-on` — Schalter-Bahn (runde Pille, `border-radius: 999px` — die vertraute An/Aus-Schalter-Affordance; die eckige-Badges-Regel gilt für Badges/Tags, nicht für dieses Control)
- `.toggle-switch__thumb` — gleitender runder Knopf (`border-radius: 50%`)
- `.toggle-switch__label` — sichtbares Label rechts vom Switch, `--font-size-sm` wie Zeilen-Label, Radio-Option und `.form-check-title` (Beschriftung `sm`, Wert in Input/Combobox `base`; gegated: [font-size-scale.test.mjs](../../tests/unit/font-size-scale.test.mjs))

**Regeln:**
- `value` ist intern immer ein echtes Boolean. Beim Seed werden truthy-Strings (`'true'`/`'1'`) und `1` als an interpretiert; beim Toggle wird **immer** ein Boolean zurückgeschrieben.
- `label` (Funktion/String) erzeugt das sichtbare Label; weglassen für einen reinen Switch — dann `ariaLabel` setzen (a11y-Name; wird ignoriert, sobald ein sichtbares Label da ist, um Doppel-Labeling zu vermeiden).
- `desc` (Funktion/String): Erklärzeile unter dem Label (Typo wie `.form-check-desc`, per `aria-describedby` am Schalter; der Name bleibt das Label). Ersetzt das Titel-+-Beschreibung-Paar der Checkbox-Zeile.
- `id` (Funktion/String): id des Schalter-Buttons — für ein `<label class="card-form-label" for=…>` der Zeile und für Tests, die das Feld per id greifen.
- `disabled`: `true` oder eine Funktion (`disabled: () => !canEditPublication()`), die reaktiv ausgewertet wird. Optional `@toggle-change="…"` für Side-Effects (Detail = neuer Boolean).
- **Wert, der nicht per `x-model` geschrieben wird** (abgeleitet, z. B. Schnittmarken nur bei Beschnitt > 0, Schulsystem an/aus): `x-effect="value = …"` seedet, `@toggle-change` schreibt.
- **Layout:** im Formular (`.card-form-field`, `.form-stack`, `.export-tab-panel`) stapeln sich Schalter untereinander; steht ein Schalter ohne Zeilen-Label als erstes Kind der `.card-form-row`, spannt er über beide Spalten. CSS: [toggle-switch.css](../../public/css/components/toggle-switch.css), [form-elements.css](../../public/css/components/card-form/form-elements.css).

**Beispiele:** direkt genutzt als Boolean-Primitive innerhalb von `settingField` ([public/js/setting-field.js](../../public/js/setting-field.js), `type: 'toggle'`); in den Admin-Settings-Partials erscheint der Switch daher über `settingField`, nicht als eigenes `x-data="toggleSwitch"`. Für einen freistehenden Switch ausserhalb der Settings-Karte gilt weiter das Pflicht-Pattern oben.

## Setting-Field (`settingField`)

**Regel:** Ein einzelnes Feld in einer **Admin-Settings-Karte** (Label + Control + optionaler Help-Text, gebunden an `adminSettingsForm[key]`/`adminSettingsMap[key]`) nutzt `Alpine.data('settingField')` aus [public/js/setting-field.js](../../public/js/setting-field.js). **Kein handgeschriebenes `<label><span x-text=…><input …><small …help></label>`** mehr pro Feld — die fünf Archetypen (Text/URL/E-Mail, Passwort/Secret mit Masked-Hint, Zahl via `numInput`, Auswahl via `combobox`, Boolean via `toggleSwitch`) waren über die Settings-Tabs vielfach dupliziert. Selbst-rendernde Komponente analog `combobox`/`toggleSwitch`: `init()` rendert die komplette `<label>`-Struktur und ruft `Alpine.initTree`; der interne `x-model` löst über die Alpine-Scope-Kette auf die `adminSettingsCard`-Form auf.

**Use:** die Felder aller Admin-Settings-Reiter (auch die Provider-Unterreiter). Sonderfälle mit eigener Logik (Budget-Widget, Token-Verwaltung im `api`-Reiter) bleiben von Hand. Wrapper-Div leer lassen, nur Attribute setzen:

```html
<!-- i18n-Konvention: Label/Placeholder/Help via base + `.label`/`.placeholder`/`.help` -->
<div x-data="settingField({ k: 'image.host', type: 'url', base: 'image.host', help: true })"></div>
<!-- Roh-Key als Label (keine i18n) + expliziter Help-Key -->
<div x-data="settingField({ k: 'app.timezone', help: 'admin.settings.help.appTimezone' })"></div>
<!-- Zahl / Auswahl / Boolean -->
<div x-data="settingField({ k: 'editor.lock_ttl_min', type: 'num', num: { step: 1, min: 1, max: 1440 } })"></div>
<div x-data="settingField({ k: 'pdfa.flavour', type: 'select', opts: [{ value: '2b', label: '2b' }, { value: '3b', label: '3b' }] })"></div>
<div x-data="settingField({ k: 'tts.enabled', type: 'toggle', base: 'tts.enabled' })"></div>
<!-- Modell-Feld: Freitext + Combobox mit der Modell-Liste des Hosts -->
<div x-data="settingField({ k: 'embed.model', base: 'embed.model', help: true, models: { target: 'embed', hostKey: 'embed.host' } })"></div>
```

**Modell-Picker (`models`):** Jedes Feld, in dem eine **Modell-ID** steht, bietet die Liste des zugehörigen Hosts an, statt Abtippen zu verlangen — `models` nennt das Ziel (`'claude'` als Kurzform oder `{ target, hostKey }`). `target` ist eines der in [lib/model-list.js](../../lib/model-list.js) deklarierten Ziele (`claude`, `ollama`, `openai-compat`, `embed`, `rerank`, `stt`, `tts`, `image`); welcher Endpunkt dahinter liegt (Anthropic `/v1/models`, Ollama `/api/tags`, sonst OpenAI-kompatibles `/v1/models`) weiss ausschliesslich der Server. Drei Eigenschaften sind Absicht:

- **Das Textfeld bleibt die Wahrheit**, die Combobox schreibt nur hinein (`transient`). Ein Modell, das der Host nicht meldet (noch nicht gezogen, Host gerade aus, nicht-konformer Server), bleibt damit eintippbar — die Liste ist eine Hilfe, kein Gate.
- **Geladen wird erst auf Klick** („Modelle laden"), nicht beim Rendern: das Öffnen der Settings-Karte initialisiert alle Tabs und würde sonst acht fremde Hosts anpingen. Danach teilen sich alle Felder desselben Ziels die Liste (Prozess-Cache + Window-Event `admin-settings:models-loaded`) — die vier Claude-Modellfelder laden gemeinsam. Combobox-Footer „Liste neu laden" erzwingt einen frischen Abruf.
- **`hostKey`** ist der Form-Key des zugehörigen Hosts. Er wird als Override mitgeschickt, damit ein gerade eingetippter, **noch nicht gespeicherter** Host schon abgefragt werden kann. Der API-Schlüssel kommt immer aus `app_settings` — Secrets verlassen den Server nicht und gehen daher auch nicht durch das Formular zurück.

Ein nicht erreichbarer Host ist kein Fehler: `POST /admin/settings/models` antwortet mit `200 { ok: false, error_code }`, das Feld zeigt den Hinweis unter dem Input und behält das Textfeld.

**Zustandszeile + «Auf Standard zurücksetzen»:** jedes Feld rendert unter dem Control (ausserhalb des `<label>`, damit der Knopf dem Eingabefeld nicht die Beschriftung nimmt) eine kleine Zeile `.setting-field__meta`: «geändert» (gespeicherter Wert weicht vom Registry-Standard ab; Tooltip: wer/wann aus `updated_by`/`updated_at`), «ungespeichert» bzw. «wird auf Standard zurückgesetzt», dazu der Ghost-Knopf «Auf Standard zurücksetzen» (bei Secrets «Gespeicherten Wert löschen»). Ein Feld auf dem Standard zeigt nichts — der Normalfall bleibt still. Zustände und Aktionen liefert die Karte (`adminSettingsFieldState`/`adminSettingsCanReset`/`adminSettingsResetField`), gespeichert wird über das Sammel-`PUT /admin/settings` (`values` + `reset`). Ein leeres Zahlenfeld heisst «Standard», nicht 0.

**Config:** `k` (Pflicht, Setting-Key); `type` (`text` Default | `url` | `email` | `password` | `num` | `select` | `toggle`); `models` (Modell-Picker, siehe unten); `base` (i18n-Basis unter `admin.settings.` → Label `.label`, Placeholder `.placeholder`, Help `.help` nur bei `help: true`); `label`/`phKey`/`help` (volle i18n-Key-Overrides, wenn die Keys nicht der `.label`/`.placeholder`/`.help`-Konvention folgen); `ph` (Literal-Placeholder-String); `secret` (Masked-Placeholder + Masked-Hint; bei `type: 'password'` implizit); `num` (numInput-Config); `opts` (Auswahl-Options; statt `label` ein i18n-Key als `labelKey`). Ein `select` mit 2–4 Optionen, deren Beschriftung höchstens `RADIO_MAX_LABEL` (24) Zeichen hat, rendert als `radioGroup` (Gruppe statt `<label>`, Beschriftung per `aria-labelledby`), sonst als Combobox; mit `models` immer Combobox. Entschieden wird beim Rendern aus den Optionen — dieselbe Regel wie in [Welcher Baustein für welchen Wert](formulare.md#welcher-baustein-für-welchen-wert), ohne dass das Partial sie kennt.

**Klassen:** `.setting-field` ([public/css/admin/admin-settings.css](../../public/css/admin/admin-settings.css)) — Grid-Item der Sektion (`min-width: 0` hält die Shrink-Kette; internes Grid stapelt Toggle + Help). `.setting-field__model-row` legt Input + Lade-Button/Combobox in eine umbrechende Flex-Zeile. Label/Input/Small erben die bestehenden `.admin-settings-section`-Descendant-Styles.

**Beispiele:** [admin-settings-image.html](../../public/partials/admin-settings-image.html), [admin-settings-auth.html](../../public/partials/admin-settings-auth.html), [admin-settings-tts.html](../../public/partials/admin-settings-tts.html).

## Copy-Button (`copyButton`)

**Regel:** Buttons, die einen Wert in die Zwischenablage kopieren und kurz „Kopiert" flashen, nutzen ausschliesslich `Alpine.data('copyButton')` aus [public/js/copy-button.js](../../public/js/copy-button.js). **Kein handgeschriebenes `@click`-Copy + `x-text`-Toggle + lokaler `copiedXxx`-State** mehr pro Karte — sonst driften Flash-Dauer, Clipboard-Fallback und Label-Logik auseinander. Selbst-rendernde Komponente analog `combobox`/`numInput`/`radioGroup`: `init()` setzt `type=button`, hängt den Click-Handler an und rendert das Label selbst.

**Use:** „Link/Token kopieren"-Buttons (Share-URLs, API-Tokens, Invite-URLs, Device-Tokens). Pflicht-Pattern (Button-Inhalt leer lassen):

```html
<button x-data="copyButton({ text: () => someUrl })"></button>
```

- `text`: **Pflicht**, Funktion (Getter) oder String → der kopierte Wert. Getter, damit der aktuelle Wert zur Klick-Zeit gelesen wird (reaktive Quelle aus dem Karten-Scope).
- `label` / `copied`: Default-Label und Flash-Label, je Funktion oder String. Default `t('common.copy')` / `t('common.copied')`. Override z.B. für „Link kopieren" (`label: () => window.__app.t('admin.users.invites.copyUrl')`). In Getter-Closures `window.__app.t` statt `$app.t` verwenden (Magic überlebt nicht zuverlässig im später aufgerufenen Closure).
- `duration`: Flash-Dauer in ms, Default 2000.
- Pure Helper `copyText(text)` (gleiches Modul) für Auto-Copy ohne Button (z.B. direkt nach Link-Erstellung) — enthält den `execCommand`-Fallback für non-secure-context.

**Kopierfeld (`.copy-field`):** Wert sichtbar daneben (einmal gezeigter Geräte-Token, Einladungs- oder Passwort-Link) — der Wert bricht um und markiert sich mit einem Klick ganz. CSS in [card-blocks.css](../../public/css/components/card-form/card-blocks.css); eine Karte setzt daneben höchstens eine eigene Klasse für den Abstand (`.admin-users-invite-url`).

```html
<div class="copy-field">
  <code class="copy-field-value" x-text="someUrl"></code>
  <button x-data="copyButton({ text: () => someUrl })"></button>
</div>
```

Referenz: [admin-users.html](../../public/partials/admin-users.html), [admin-settings.html](../../public/partials/admin-settings.html), [user-settings.html](../../public/partials/user-settings.html). Ausnahme [share-links.html](../../public/partials/share-links.html): dort teilt der Button den Flash-State mit dem Auto-Copy bei Link-Erstellung und bleibt manuell (nutzt aber `copyText`).

## Kommentar-Thread (Beta-Leser-Feedback)

**Use:** verankerte + allgemeine Leser-Anmerkungen als Threads (Root + Antworten) auf den drei Oberflächen aus [docs/share-link.md](../share-link.md#drei-kommentar-oberflächen); die Owner-Karte „Geteilte Links" zeigt sie nicht.

- **Reader (standalone, kein Alpine):** [public/css/share.css](../../public/css/share.css) (lädt `public/css/share/comments.css`) + [public/js/share-reader.js](../../public/js/share-reader.js). Inline-Verankerung via **CSS Custom Highlight API** (`::highlight(share-anchor)` / `::highlight(share-anchor-active)`) — kein DOM-Eingriff am Content, kein `innerHTML`-Sink (Inhalt nur über `textContent`). Selektion → schwebender `.share-sel-btn` → `.share-composer`-Overlay. Thread-Liste `.share-thread` (Aktionen `.share-thread__actions`, Antwort-Form `.share-thread__reply-*`), Stale-/Ungelesen-Marker.
- **Owner-Leisten (Notebook-Leseansicht, Bucheditor):** Margin-Rail `.comment-rail` ([comment-rail-core.js](../../public/js/editor/comment-rail-core.js), Geometrie [comment-card-layout.js](../../public/js/comment-card-layout.js)) mit `.comment-rail__comment` (`--reply`/`--author`), Quote-Zeile `__quote`, Aktionen Antworten/Erledigen/Löschen. Klick auf einen verankerten Thread scrollt zur Stelle und hebt sie via `::highlight(comment-rail-anchor-active)` bzw. `::highlight(book-editor-comment-anchor-active)` hervor.
- **Bidirektional:** Owner-Antwort trägt `author_email` (Display via JOIN), Reader-Identität ist ein opaker localStorage-`reader_token`. Unread zählt nur Reader-Kommentare. Details: [docs/share-link.md](../share-link.md).

## Datei-Auswahl (`fileDrop`)

**Regel:** Flächen, über die der User eine Datei auswählt — Drop-Zonen wie auch reine Klick-Upload-Buttons — nutzen ausschliesslich `Alpine.data('fileDrop')` aus [public/js/file-drop.js](../../public/js/file-drop.js). **Kein handgeschriebenes `<input type="file">` + `@change` + Drag-State (`dragOver` + `@dragover/@dragleave/@drop`)** mehr pro Karte — sonst driften Drag-Feedback, Picker-Reset und Accept-Filter auseinander. Behaviorales Primitive analog `copyButton`: `init()` legt das versteckte Input an, verdrahtet Klick + (optional) Drag&Drop und resettet das Input nach jeder Auswahl.

**Use:** Folder-/Buch-Import (Drop-Zone) und Bild-Upload-Buttons (Cover/Autorfoto/Rückseite). Pflicht-Pattern — Slot-Inhalt (Drop-Text, Dateiname, Button-Label) bleibt erhalten, die Komponente überschreibt ihn **nicht**:

```html
<div class="folder-import-drop" :class="{ 'has-file': !!file }"
     x-data="fileDrop({ accept: () => importKind === 'swbook' ? '.swbook,.zip' : '.zip' })"
     @file-drop="setFile($event.detail.file)">
  <!-- Drop-Text / Dateiname als Slot -->
</div>
```

- `@file-drop`: liefert `$event.detail.file` (erste Datei) + `$event.detail.files` (alle). Feuert nur, wenn mind. eine Datei kam. Der Konsument entscheidet, was passiert (lokal in State legen ODER direkt POSTen) — die Komponente lädt **nichts** hoch.
- `accept`: String **oder Funktion** (für reaktiven Filter, z.B. abhängig vom Import-Typ). Setzt nur den `accept`-Attr des nativen Pickers; **Drag&Drop filtert der Browser nicht** → gedroppte Dateien validiert der Konsument im Handler (Endungs-Check + Fehlertext).
- `drag`: Default `true`. `false` = reiner Klick-Button (kein Drop, keine Drag-Klasse) — so für die Bild-Upload-Buttons.
- `multiple` (Default false), `disabled` (Boolean oder Funktion).
- CSS-Hook: während Drag liegt `is-drag` auf dem Element (Konsument stylt die Drag-Tönung selbst, z.B. `.folder-import-drop.is-drag`). Generischer Baseline-Style (`cursor: pointer`) in [public/css/components/file-drop.css](../../public/css/components/file-drop.css).
- Ein „Entfernen"-Button **innerhalb** der Drop-Fläche fängt seinen Klick selbst ab (die Komponente ignoriert Klicks auf `button/a/input/label`), öffnet also nicht den Picker.

Referenz: [folder-import.html](../../public/partials/folder-import.html) (Drop-Modus), [book-settings.html](../../public/partials/book-settings.html) + [pdf-export.html](../../public/partials/pdf-export.html) (Klick-Modus, `drag: false`).

## In-Form-Repeater (`.pub-repeater`)

**Use:** lokal editierbare Liste variabler Länge innerhalb eines Forms, die als Ganzes über den normalen Karten-Save persistiert (kein eigener Server-CRUD-Roundtrip pro Zeile). Eingesetzt im Publikation-Tab (Co-Autoren als Zeilen, freie Vor-/Nachsatz-Seiten als Sub-Karten). CSS: [public/css/book/book-settings.css](../../public/css/book/book-settings.css).

- `.pub-repeater` — flex-column-Container, am Ende ein `.btn-compact`-„Hinzufügen"-Button.
- `.pub-repeater-row` — flache Zeile (Inputs + `.btn-compact.danger`-Entfernen), Inputs `flex: 1`.
- `.pub-matter-card` — eckige Sub-Karte für reichere Einträge (Kopf + mehrere Felder).
- Mutation per Alpine `x-for="(s, i) in arr"` + `x-model="s.feld"` (Loop-Var ist reaktive Referenz ins Array) + `arr.push(...)` / `arr.splice(i, 1)`. `:key="i"`. Kein Server-Call beim Add/Remove — der Karten-Save schreibt das volle Array.

## Segment-Umschalter (`segToggle`)

**Use:** einer aus 2–4 sehr kurzen (ein Wort), sich gegenseitig ausschliessenden Werten direkt in einer **dichten** Zeile — Repeater, Tabellenzelle, Einladungszeile mit E-Mail + Rolle + Knopf, Zuordnungsliste (Admin → «Zuordnung Job → Stufe»), Editor-Panel, Toolbar über einer Grafik, Theme-Wahl. In einer normalen Formularzeile: `radioGroup`. Ab fünf Werten oder bei langen Beschriftungen: Combobox. Aussehen: aneinanderliegende, eckige Buttons, aktiver Zustand getintet via `--color-tag-bg` + `--color-accent`.

`Alpine.data('segToggle')` ([public/js/seg-toggle.js](../../public/js/seg-toggle.js)) rendert die Segmente selbst — Wrapper leer lassen, nur Attribute; die Komponente setzt `.seg-toggle` und `role="radiogroup"`, je Segment `role="radio"` + `aria-checked`, Roving-Tabindex und Pfeiltasten (WAI-ARIA Radio Group). Eine eigene Klasse am Wrapper (`book-share-role`, `edit-cite-kind`, `theme-segmented`) trägt nur Geometrie.

```html
<!-- Wert direkt binden -->
<div x-data="segToggle({ label: () => $app.t('sprint.mode') })"
     x-modelable="value" x-model="$store.sprint.mode"
     x-effect="options = [{ value: 'time', label: $app.t('sprint.mode.time') }, { value: 'chars', label: $app.t('sprint.mode.chars') }]"></div>
<!-- Klick schreibt sofort (Server, Setter): controlled -->
<div x-data="segToggle({ label: () => $app.t('book.share.roleLabel'), controlled: true })"
     x-effect="value = entry.role; options = bookAccessRoleOptions()"
     @seg-change="$event.detail !== entry.role && changeBookAccessRole(entry.user_email, $event.detail)"></div>
```

**Optionen** `[{ value, label, tip?, disabled?, icon? }]`: `tip` → `data-tip`; `icon` (Sprite-Id) macht ein Nur-Icon-Segment, `label` wird dann a11y-Name und Tooltip (Tabellen-Ausrichtung). Ein Wert, der im aktuellen Kontext nicht setzbar ist, bekommt `disabled: true` plus ein `tip`, das den Grund nennt — **sichtbar bleiben statt verschwinden**, sonst springt die Reihe in der Breite und der User erfährt nie, dass es die Option gibt («Blockzitat» im Quellen-Picker des Notebook-Editors, wenn der Caret in einer Liste steht). Die ganze Reihe sperren: `disabled` an jeder Option.

**Config:** `label` (Funktion/String → `aria-label`; sonst `aria-labelledby` am Wrapper), `controlled` (Klick ändert `value` nicht selbst, meldet nur `seg-change` mit dem Wert; `value` kommt per `x-effect` aus dem gespeicherten Stand — für Klicks, die sofort schreiben oder einen Setter brauchen: ein abgelehnter Write lässt die Auswahl dann von selbst stehen), `btnClass` (Klasse je Segment). Ohne `controlled` meldet ein Klick ebenfalls `seg-change`.

**Einzige handgeschriebene Reihe:** die [Spalten-Sortierung](boards.md#spalten-sortierung-board-col-sort) der Boards — ein Klick aufs aktive Segment dreht die Richtung, das Segment trägt ein Richtungs-Icon; das ist eine Sortier-Taste, kein Wert. Gegated in [form-control-choice.test.mjs](../../tests/unit/form-control-choice.test.mjs) (`SEG_HANDWRITTEN`).

## Danger-Zone (`.danger-zone`)

**Use:** unwiderrufliche Aktionen am Ende einer Karte sichtbar absetzen (Konto löschen, Buch löschen, Verlauf zurücksetzen, Restore). Nicht für „normale" Löschungen einzelner Listeneinträge — dort genügt der `--danger`-Icon-Button plus `appConfirm`.

**Markup:**
```html
<div class="danger-zone">
  <div class="danger-zone-title">
    <svg class="icon" aria-hidden="true"><use href="/icons.svg#alert-triangle"/></svg>
    <span x-text="$app.t('…')"></span>
  </div>
  <!-- mehrere Aktionen: je eine .danger-zone-section (Trennlinie kommt automatisch) -->
  <div class="danger-zone-row">
    <div class="danger-zone-text" x-text="$app.t('…')"></div>
    <div class="danger-zone-actions">
      <button type="button" class="danger-zone-btn" @click="…" :disabled="busy">…</button>
    </div>
  </div>
  <p class="card-form-error" x-show="err" x-text="err"></p>
</div>
```

CSS: [public/css/components/danger-zone.css](../../public/css/components/danger-zone.css). Farben aus den Fehler-Tokens (`--color-err-*`), **nicht** aus `--card-accent` — die Aussage ist „Achtung", nicht „gehört zu dieser Karte".

**Im Form-Grid einer Karte braucht der Block die volle Breite:** Wrapper `<div class="card-form-row card-form-row--full">`. Ohne den Modifier landet die labellose Zone in der 170px-Label-Spalte des `.card-form-row`-Rasters und läuft über deren Rand hinaus. Gilt genauso für jeden anderen labellosen Voll-Breite-Inhalt (z.B. die Versions-Fusszeile im Profil).

**Bestätigung ist Pflicht** und läuft über `appConfirm`/`appPrompt`, nie über native `confirm()`. Bei Aktionen, die nicht nur Daten einer Ansicht, sondern ein ganzes Konto oder Buch treffen, zwei Stufen: Warnung bestätigen, dann ein Wort tippen (`appPrompt`). Beispiel: [user-settings.js#deleteAccount](../../public/js/user-settings.js).

Konsumenten: Profil (Konto löschen, [user-settings.html](../../public/partials/user-settings.html)), Bucheinstellungen-Reiter «Gefahrenzone» ([book-settings-danger.html](../../public/partials/book-settings-danger.html) + [book-settings-merge.html](../../public/partials/book-settings-merge.html), mehrere `.danger-zone-section`), Admin-Backup (Restore, [admin-backup.html](../../public/partials/admin-backup.html)). Jedes Vorkommen nutzt ausschliesslich die generischen Klassen — keine feature-eigene Kopie.

---

## Save-Indicator

**Use:** Karten mit auto-saving State (Editor, User-Settings, Book-Settings).

```html
<span class="save-indicator save-indicator--draft" x-text="$app.t('common.draft')"></span>
<span class="save-indicator save-indicator--offline" x-text="$app.t('common.offline')"></span>
```

CSS: [public/css/editor/focus/focus-mode.css](../../public/css/editor/focus/focus-mode.css). Inline in `.card-subline`.

---

## Bild-Upload mit Vorschau + Entfernen

**Status:** Etabliert. Zwei Konsumenten: PDF-Export-Karte (Cover/Autorfoto/Rückseite) und BookSettings-Publikation-Tab (Cover/Autorfoto). Der Upload-Knopf ist geteilt (`.file-btn`, [components/file-btn.css](../../public/css/components/file-btn.css)); die Vorschau-Box bleibt je Konsument eigen, weil Grösse und Abstand zum Layout-Slot gehören (PDF 200×280 mit Aussenabstand, Publikation 150×200 mit Innenpolster).

**Pattern:** Vorschau-Box (zeigt Bild oder Leer-Hinweis) + Aktionsreihe mit `fileDrop`-Button (Klick-Modus, im Button-Look) + `<button>` „Entfernen" (nur bei vorhandenem Bild). Der File-Picker läuft über das `fileDrop`-Primitive (siehe „Datei-Auswahl (`fileDrop`)") — kein eigenes `<input type="file">` + `@change`.
```html
<div class="pub-image-block">
  <div class="pub-image-preview">
    <template x-if="bookPublication.has_cover"><img :src="publicationCoverUrl()" alt=""></template>
    <template x-if="!bookPublication.has_cover"><span x-text="$app.t('publication.noImage')"></span></template>
  </div>
  <div class="pub-image-actions">
    <div class="file-btn"
         x-data="fileDrop({ accept: 'image/jpeg,image/png,image/webp', drag: false })"
         @file-drop="uploadPublicationCover($event.detail.file)">
      <span x-text="…uploading ? t('uploading') : (has_cover ? t('replace') : t('upload'))"></span>
    </div>
    <button type="button" x-show="bookPublication.has_cover" @click="removePublicationCover()" x-text="t('remove')"></button>
  </div>
</div>
```
- Upload-Handler nimmt die Datei direkt entgegen (`uploadPublicationCover(file)`), nicht das DOM-Event — `fileDrop` resettet sein Input selbst.
- Vorschau-URL trägt `?v=${previewVersion}`-Counter → Cache-Bust nach Upload/Remove (kein veraltetes Bild).
- Upload via `fetch(POST, body: file)` mit `Content-Type: file.type`; Server härtet durch `prepareCover` (sharp, Magic-Bytes, sRGB-JPEG).
- CSS: Knopf `.file-btn` ([components/file-btn.css](../../public/css/components/file-btn.css)); Vorschau PDF-Export `.pdfx-cover-preview` ([public/css/book/pdf-export.css](../../public/css/book/pdf-export.css)), BookSettings `.pub-image-preview` ([public/css/book/book-settings.css](../../public/css/book/book-settings.css)).

---
