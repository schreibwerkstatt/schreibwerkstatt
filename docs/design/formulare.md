# Formulare und Eingaben

Teil des UI-Pattern-Katalogs; Verzeichnis und Grundregeln: [DESIGN.md](../../DESIGN.md).

## Ungespeicherte Eingaben

**Prinzip: Niemand verliert, was er eingegeben hat.** Kein Weg aus einem Formular verwirft still — weder Browser-Zurück noch eine andere Karte, ein anderer Abschnitt, ein anderes Buch, Neuladen, Tab schliessen oder das automatische App-Update. Verworfen wird nur, wenn der User es sagt: Esc oder «Abbrechen» im Formular, «Verwerfen» in der Rückfrage.

**Use:** jedes Element, in das jemand etwas eingibt, das nicht sofort gespeichert wird — Inline-Edit, «Neu»-Zeile, Seitenpanel, Einstellungen, Dialog, Chat-Eingabe.

**Was passiert beim Weggehen:**

| Art der Eingabe | Wechsel innerhalb der App | Option |
|---|---|---|
| **Inline-Edit** eines bestehenden Eintrags (Beat, Idee, Figur, Ereignis) | speichert still, wie der Klick daneben | — |
| **Neuanlage, Einstellungen, Formular mit weitreichender Wirkung** | Rückfrage «Speichern» / «Verwerfen»; Esc bleibt | `ask: true` |
| **Kein Speichern möglich** (Dialog des Editors, Passwort, bearbeiteter KI-Vorschlag) | Rückfrage «Verwerfen» / «Hier bleiben» | ohne `save` |
| **Eingabe übersteht den Wechsel** (Chat-Eingabe, Notiz im Board) | nichts; gefragt wird erst, wenn ein Buchwechsel sie löschte | `keep: true` |
| **Karte regelt es selbst** (Bucheditor speichert beim Schliessen, Kommentar-Entwurf bleibt je Thread) | nichts | `own: true`, mit Begründung |

Scheitert das Speichern (offline, Pflichtfeld leer), entscheidet der User: «Verwerfen» oder «Hier bleiben». Wer bleibt, behält Eingabe, Karte, Buch **und** URL. Neuladen und Tab-Schliessen warnt in allen fünf Fällen der Browser selbst (ein eigener Dialog ist dort technisch nicht möglich), und das App-Update wartet.

**Markup** — am selben Container wie `$editKeys`:
```html
<div x-unsaved="{ key: () => editingId, draft: () => draft, save: () => save(item), cancel: () => cancelEdit(), busy: () => busy }"
     @keydown="$editKeys($event, { save: () => save(item), cancel: () => cancelEdit() })">
```

- **`draft` + `key`** vergleicht den Entwurf mit dem Stand beim Öffnen; hat die Karte schon eine eigene Prüfung, `dirty: () => …`. Beides zusammen zählt, wenn eines davon zutrifft (gewählte Datei neben den Feldern).
- **`save` muss bei Erfolg den Entwurf schliessen oder den Ausgangsstand nachziehen** — «gespeichert» erkennt der Kern nur daran, dass nichts mehr offen ist.
- **`busy`** verhindert das doppelte Speichern, wenn der Klick, der wegführt, das Inline-Edit schon gespeichert hat.
- **Ein Formular ersetzt ein anderes in derselben Karte** («Neu» bei offenem Edit, andere Zeile, anderes Profil): die Methode läuft in `afterUnsaved(() => { … })`.
- **Ein neuer Weg aus einer Karte** (Root-Methode, die Karte, Abschnitt oder Buch wechselt) beginnt mit `if (unsavedBlocks() && !(await settleUnsaved())) return;` — bei Buchwechsel mit `{ reset: true }` und **bevor** `selectedBookId` umgestellt wird: die Speicherwege hängen am gewählten Buch. Das Buch wechselt darum nur `chooseBook(id)` oder ein Hash-Sprung.
- **Esc ist nie «Verwerfen».** `appConfirm` liefert `null` bei Esc oder Klick daneben, `false` nur beim Abbrechen-Knopf. Trägt dieser Knopf «Verwerfen», unterscheidet der Aufrufer beides.

**Eigene Wege haben nur** Notebook- und Fokus-Editor (Entwurf im Browser, `cancelEdit`) und die Offline-Warteschlange.

**Kern:** [unsaved.js](../../public/js/unsaved.js) — das eine Verzeichnis offener Eingaben, der eine `beforeunload`, die Meldung an die [Update-Politik](../caching.md).

**Gegated:** [unsaved-single-place.test.mjs](../../tests/unit/unsaved-single-place.test.mjs) (jeder `$editKeys`-Container und jedes `<textarea x-model>` liegt in einem `x-unsaved`, kein eigener `beforeunload` in einer Karte, `cancel` ist Pflicht); Verhalten: [unsaved.test.mjs](../../tests/unit/unsaved.test.mjs) und in der echten App [unsaved-forms.spec.js](../../tests/e2e-app/unsaved-forms.spec.js). Einzeilige Namensfelder ohne `$editKeys` sieht das Gate nicht — sie bekommen `x-unsaved` von Hand.

## Form-Patterns (Settings- und Export-Karten)

**Use:** Karten mit Eingabefeldern in Label-Wert-Anordnung (book-settings, user-settings, finetune-export, …). Eine **gemeinsame** Geometrie über alle Karten — kein paralleles Klassen-Vokabular pro Karte.

### Welcher Baustein für welchen Wert

Die Form-Bibliothek hat für jede Wertart **genau einen** Baustein. Der Typ folgt aus dem Wert, nicht aus der Karte oder dem Platz — wer in einem Formular gelernt hat, dass ein Schalter eine Eigenschaft an- und ausmacht und Radios alle Möglichkeiten zeigen, liest jedes andere Formular gleich. Alle Bausteine sind selbst-rendernd (Wrapper leer, nur Attribute) und koppeln per `x-modelable="value" x-model="…"`.

| Wert | Baustein | Wann nicht |
|---|---|---|
| Ein An/Aus einer Sache (Einstellung, Export-Option, Flag, Ansichts-Option) | [`toggleSwitch`](form-bausteine.md#toggle-switch-toggleswitch) — mit `desc` für eine Erklärzeile | — |
| Mehrere Dinge auswählen: «welche Teile kommen mit» (Finetune-Datentypen, Migrations-Teile, Titelei-Teile) | Checkbox-Gruppe, je Option `<label class="form-check">` in `.form-stack` | einzelne Option → `toggleSwitch` |
| Zeilen/Elemente für eine Sammelaktion markieren | Checkbox in der Zeile + [Auswahl-Leiste](listen-tabellen.md#auswahl-leiste-selection-bar) | — |
| Einer aus 2–4 festen Werten mit kurzen Beschriftungen (≤ 24 Zeichen), im Formular | [`radioGroup`](form-bausteine.md#radio-gruppe-radiogroup) | Beschriftung länger, ≥ 5 Werte oder dynamische Liste → `combobox` |
| Einer aus 2–4 festen, sehr kurzen Werten (ein Wort) in einer **dichten** Zeile (Tabellenzelle, Einladungszeile, Repeater, Toolbar über Grafik) | [`segToggle`](form-bausteine.md#segment-umschalter-segtoggle) | längere Beschriftungen → `combobox` |
| Einer aus vielen, aus einer dynamischen Liste, oder durchsuchbar | [`combobox`](combobox.md#combobox-auswahlfeld) (Buch-Entitäten: `entityPicker`, Katalog-Filter: `catalogFilter`) | 2–4 kurze feste Werte → `radioGroup`/`segToggle` |
| Was die **Ansicht** zeigt (Panel, Modus, Filter mit 2–4 Werten) | [`.tabs`](tabs-klappen.md#tabs--modus-toggle) (Tab+Panel: `Alpine.data('tabs')`) | gespeicherter Wert → `radioGroup`/`segToggle` |
| Zahl | `numInput` ([public/CLAUDE.md](../../public/CLAUDE.md), [num-input.js](../../public/js/num-input.js)), nie `type="number"` | — |
| Freie Schlagworte an einem Objekt | [`tagInput`](form-bausteine.md#schlagwort-eingabe-taginput) | Filter → `combobox` |
| Farbe aus der Ordnungs-Palette (Akt, Strang, Thema) | `colorPicker` ([color-picker.js](../../public/js/color-picker.js)) | freier Hex-Wert (PDF-Satz) → natives `<input type="color" class="pdfx-color-picker">` |
| Datum / Datum + Uhrzeit | natives `<input type="date">` / `type="datetime-local"` (Mobile-Picker, kein Locale-Problem wie bei Zahlen) mit Klasse `.date-input` (so breit wie das Datum; in Filterleisten und Zeitraum-Wählern dazu `.date-input--compact`, Höhe wie `.btn-compact`). Volle Breite in schmalen Popovern setzt die Karte über ihren Wrapper | Anzeige von Daten → `tzOpts()` |
| Datei | [`fileDrop`](form-bausteine.md#datei-auswahl-filedrop) | — |
| Einzeiliger / mehrzeiliger Text | `<input type="text">` / `.card-form-textarea`, Prosa mit `data-spellcheck="spelling"` | — |
| Admin-Setting | [`settingField`](form-bausteine.md#setting-field-settingfield) — wählt intern denselben Baustein nach `type`; `select` mit 2–4 kurzen Optionen wird von selbst zur `radioGroup` | — |
| Auswahl an **einem** Listen-/Board-Element (zuordnen, verschieben) | [`.picker-popover`](menues-popover.md#picker-popover-picker-popover) | — |

**Ausnahmen mit Grund** (bleiben Combobox): eine Einheit direkt hinter einer Zahl («erste [3] [Kapitel ▾]» der Leseprobe); die Umfangswahl in der Aktionsleiste der Export-Karten, an der weitere Comboboxen (Kapitel, Abschnitt, Fassung) hängen; Sortierung in einer Filter-Leiste (Höhe der `.filter-bar`); die Budget-Art je User in der Admin-Nutzungstabelle (drei Werte à 14 Zeichen sind als Segment-Reihe zu breit); Filter-Leisten aus mehreren Comboboxen (Katalog-Filter, Log-Stufe in der Admin-Konsole, Figuren-Sortierung), damit die Leiste eine Höhe und ein Vokabular behält; Sammelaktionen in der [Auswahl-Leiste](listen-tabellen.md#auswahl-leiste-selection-bar) (Recherche: «Status setzen ▾»), weil die Wahl dort eine Aktion auslöst und keinen Wert anzeigt. «Nicht gesetzt» zählt als Wert: vier Werte plus «nicht gesetzt» (Präsenz einer Figur) sind fünf → Combobox.

**Prüffragen in dieser Reihenfolge:** Ändert der Klick nur, was ich sehe? → `.tabs`. Ist es ein Ja/Nein einer Sache? → `toggleSwitch`. Wähle ich Dinge aus, mehrere zugleich? → Checkbox. Genau einer aus wenigen, kurz beschrifteten Werten? → `radioGroup` (Formular) bzw. `segToggle` (dichte Zeile). Sonst → `combobox`.

Gegated: [form-control-choice.test.mjs](../../tests/unit/form-control-choice.test.mjs) — Checkboxen nur für Auswahl (Mehrfachauswahl-Gruppen mit Grund in einer Ratsche), kein paralleles Checkbox-Vokabular, keine Literal-Combobox mit 2–4 kurzen Werten, Segment-Reihen nur über `segToggle`, Datumsfelder nur mit `.date-input`.

### Grid (Label links, Wert rechts)

`.card-form-grid` / `.card-form-row` / `.card-form-label` (CSS in [public/css/components/card-form.css](../../public/css/components/card-form/form-elements.css), 170 px-Label-Spalte). Modifier `.card-form-row--top` für oben-ausgerichtete Rows mit Textareas, `.card-form-row--full` für labellose Voll-Breite-Blöcke (Danger-Zone, Fusszeilen-Notiz) — ohne ihn landet der Inhalt in der 170 px-Label-Spalte und läuft über deren Rand hinaus. Eine labellose **Options-Zeile** — Schalter, Checkbox oder `.card-form-field`-Stapel mit Schaltern als erstes Kind — steht ohne Modifier in der Wertspalte, bündig mit Radios und Eingabefeldern darüber; kein leeres `&nbsp;`-Label als Platzhalter. Eine Notiz unter dem Feld (`.card-form-hint`, `.card-form-error`, `.muted-msg`) ist das **dritte Kind** der Row, steht automatisch in der Wertspalte und rückt mit dem engen Zeilenabstand (`--space-xs`) ans Feld; Einleitungen über einem Abschnitt sind dagegen `.card-hint`, nie `.card-form-hint` (der ist rechtsbündig).

```html
<div class="card-form-grid">
  <div class="card-form-row" x-id="['fld']">
    <label class="card-form-label" :for="$id('fld')" x-text="…"></label>
    <input type="text" class="card-form-input" :id="$id('fld')" x-model="…">
  </div>
  <div class="card-form-row" x-id="['fld']">
    <label class="card-form-label" :id="$id('fld')" x-text="…"></label>
    <div x-data="combobox(…)" :aria-labelledby="$id('fld')" x-modelable="value" x-model="…"></div>
  </div>
  <div class="card-form-row card-form-row--top" x-id="['fld']">
    <span class="card-form-label" :id="$id('fld')" x-text="…"></span>
    <div class="card-form-field" role="group" :aria-labelledby="$id('fld')">…mehrere Checkboxen…</div>
  </div>
</div>
```

**Label-Zuordnung (Pflicht, A11y):** jedes `<label class="card-form-label">` ist mit seinem Feld verbunden — die Zeile trägt `x-id="['fld']"` (weitere Paare in derselben Zeile: `'fld2'` …):
- natives Feld (`input`/`textarea`, auch `numInput`, das selbst ein `<input>` ist): `:for="$id('fld')"` am Label, `:id="$id('fld')"` am Feld (hat das Feld eine feste `id`, zeigt `for` darauf);
- `combobox` / `radioGroup` (Wrapper-`div`, nicht labelbar): `:id="$id('fld')"` am Label, `:aria-labelledby="$id('fld')"` am Wrapper — die Combobox reicht das an ihren Trigger weiter (Name «Feld Wert»);
- mehrere Felder unter einem Titel (Checkbox-Gruppe, Breite/Höhe-Paar, Repeater): Titel als `<span class="card-form-label" :id>`, Wertspalte `role="group" :aria-labelledby`;
- Zeile ohne Feld (reine Anzeige) oder leerer Platzhalter: `<span class="card-form-label">` (Platzhalter `aria-hidden="true"`), nie ein `<label>` ins Leere.
Gegated: [tests/unit/a11y-markup.test.mjs](../../tests/unit/a11y-markup.test.mjs).

### Wertspalten-Bausteine (CSS in [public/css/components/card-form.css](../../public/css/components/card-form/form-elements.css))

| Klasse | Verwendung |
|--------|------------|
| `.form-stack` | flex-column gap 10 — vertikale Liste (mehrere Checks oder Sub-Gruppen) |
| `.form-inline` | flex-row gap 20 wrap — Inline-Felder nebeneinander (z.B. Min/Max) |
| `.form-radio-group` / `.form-radio-option` | horizontale, umbrechende Radio-Gruppe — selbst-gerendert via `radioGroup` (siehe [„Radio-Gruppe"](form-bausteine.md#radio-gruppe-radiogroup) unten), nicht handgeschrieben |
| `.form-inline-field` | Wrapper aus Label + Input (`<label><span/><input/></label>`) |
| `.form-num` | numerischer Input, 90 px breit, kompakt — paart mit `.form-inline-field` |
| `.form-check` | Grid 18 px-Checkbox + Title-Desc-Stack |
| `.form-check-title` | bold Titel der Check-Option |
| `.form-check-desc` | mittlerer Erklaerungstext (12 px, muted) |
| `.form-lead` | Intro-Paragraph unter `.card-header`, oberhalb der Form |
| `.form-section` | Wrapper unter dem Form-Output (Trennstrich + 14 px Abstand) |
| `.form-stats` | flex-wrap gap 8 — Reihe aus `.badge--sm`-Stats |
| `.form-size-hint` | sekundärer Inline-Hinweis im Button (z.B. Dateigröße) |
| `.card-form-input` | explizite Basisklasse für Text-Felder — teilt die Geometrie der `input[type=…]`-Elementregel (1px-Border, `--radius-md`). Nutzen, wenn ein Feld die Optik per Klasse statt über den Element-Selektor tragen soll |
| `.card-form-textarea` | volle Breite, vertikal resizable; gleiche 1px-Feldborder + `--radius-md` wie Inputs |

**Feld-Geometrie:** volle Form-Felder (Text-Inputs, default-Combobox, Textarea) und der Default-`button` daneben tragen **1px**-Border (`--color-border-input`) + `--radius-md`. **Compact**-Controls (Filter-Bars, dichte Toolbars, `.combobox-wrap--compact`) bleiben auf **0.5px**-Hairline — innerhalb `.card-form-row` zieht ein Override compact-Comboboxen aber wieder auf 1px (Feldgrösse). Neben vollen Feldern (Settings-Form) Comboboxen mit `compact: false` rendern. Disabled-State (`--opacity-disabled` + `not-allowed`) ist global über alle Feldtypen gesetzt. **Kein natives `<select>`** — Combobox-Pflicht.

### Section-Trenner innerhalb des Forms

`.card-form-section-divider` — `<p>`-Tag mit Border-Top + Gruppen-Titel (Schrift wie `.card-section-title`), trennt logische Form-Sektionen (Beispiel: Gruppen in den Export-Tabs, „Editor"/„Schreiben" im Profil). Steht statt eines Titels ein erklärender Satz zur folgenden Gruppe, zusätzlich `.card-form-section-divider--note` (kleiner, normale Schrift; Beispiel: AI-Augmentierung in finetune-export). Gegated: [tests/unit/section-divider-single-place.test.mjs](../../tests/unit/section-divider-single-place.test.mjs).

### Einstellungs-Reiter

Einstellungs-Karten mit Reitern (Bucheinstellungen, «Profil & Einstellungen») tragen `.card--settings-tabs` an der Karte (Abstand Reiterleiste ↔ Kopf/Inhalt, Panel-Einrückung) und gliedern **jeden** Reiter in `<section class="settings-section">` mit `<h3 class="card-section-title">` als erstem Kind — auch ein Reiter mit nur einem Abschnitt. Die erste Section eines Panels verliert ihre Oberlinie, jede weitere ist durch Linie abgesetzt. Erklärsatz zum Abschnitt: `.card-hint` direkt nach dem Titel. Speichern-Knopf im Kartenkopf nur auf Reitern mit Formular. CSS: [components/settings-tabs.css](../../public/css/components/settings-tabs.css).

**Senkrechte Reiterleiste ab 1200 px:** Einstellungs-Karten (Bucheinstellungen, App-Einstellungen, «Profil & Einstellungen») legen um Leiste + Panels `.tabs-rail-layout` und geben der Leiste `.tabs--rail`: ab 1200 px steht sie als klebende Spalte links (Indikator senkrecht), darunter bleibt die waagrechte, scrollbare Leiste. Pfeil hoch/runter wechseln dort wie links/rechts ([tabs.js](../../public/js/tabs.js)). Massgeblich ist der Kartentyp, nicht die Zahl der Reiter: Inhaltskarten behalten die waagrechte Leiste. **Why:** Formularbreite und linke Kante bleiben beim Wechsel zwischen den Einstellungs-Karten gleich. CSS: [components/tabs.css](../../public/css/components/tabs.css).

### Hint / Error / Saved unterhalb der Form

`.card-form-hint` (12 px, muted, italic), `.card-form-error` (rot), `.card-form-saved` (success — ✓-Prefix via `::before`, fade via `x-transition.opacity.duration.250ms`, Auto-Dismiss 2500 ms via `_savedAtTimer` in der Karte).

`.card-form-warn` (amber, getönter Hintergrund + linker 3 px-Border) ist die dritte Stufe: die Aktion **lief durch**, hat aber eine Folge, die der User kennen muss. Kein Auto-Dismiss (ein Hinweis, der verschwindet, bevor er gelesen ist, ist keiner) und `role="status"`. Getönte Box statt bloss farbigem Text, weil solche Hinweise mehrzeilig sind und als reiner Farbtext neben `.card-form-saved` untergehen. CSS in [card-form/form-elements.css](../../public/css/components/card-form/form-elements.css).

```html
<p class="card-form-warn" x-show="blogCiteWarning" x-cloak role="status" x-text="blogCiteWarning"></p>
```

**Use:** Teil-Erfolg mit Datenfolge — Beispiel: der WordPress-Pull lief, aber WordPress hat die Quellen-Verweise entfernt (KSES ohne `unfiltered_html`), die Belege im Text sind zu Klartext degradiert. **Nicht** für Validation (→ `.card-form-error` + `aria-invalid`) und nicht für abgeleitete Vorschau-Konsequenzen einer Einstellung (→ `.admin-settings-budget`).

### Abgeleiteter Severity-Hinweis (`.admin-settings-budget`)

Inline-Box unterhalb von Form-Feldern, die aus den eingegebenen Werten **live** eine Konsequenz ableitet und je nach Schwere einfärbt — Use-Case: Kontextfenster → Auswirkung auf die Komplettanalyse-Pässe. Neutral (Info, `--color-tag-bg`), `.is-warn` (amber, `--color-warn-bg/-text`), `.is-bad` (rot, `--color-err-bg/-text`), linker 3 px-Border in der jeweiligen Akzentfarbe. Schwellen + abgeleitete Zahlen kommen aus einer Karten-Methode (`adminSettingsBudget(provider)`), nicht aus CSS. Markup: `<strong>`-Titel + `.muted-msg.muted-msg--sm`-Ableitung + optionaler Warn-Absatz (nur bei `level !== 'ok'`). CSS in [admin/admin-settings.css](../../public/css/admin/admin-settings.css). Use, wenn eine Einstellung eine nicht-offensichtliche Folgewirkung auf ein anderes Feature hat, die der Admin beim Setzen kennen soll.

### Validation-State auf Inputs (Pflicht bei Fehler)

Inputs mit Fehler bekommen `aria-invalid="true"` + `aria-describedby="<error-id>"`. Visuell rote Border via `[aria-invalid="true"]`-Selektor in [card-form.css](../../public/css/components/card-form/form-elements.css). Kein eigener `.form-input--invalid`-State daneben — `aria-invalid` ist Pflicht-Attribut, der Selektor leitet daraus die Optik ab.

```html
<input id="bs-foo" :aria-invalid="!!fooError" aria-describedby="bs-foo-err">
<p class="card-form-error" id="bs-foo-err" x-show="fooError" x-text="fooError"></p>
```

Pure-CSS-Border ohne `aria-invalid` ist Anti-Pattern — Screen-Reader liest sonst nichts, nur die Sehenden bekommen Feedback.

### Textarea / Field-Note

`.card-form-textarea` (volle Breite, vertikal resizable) für mehrzeilige Inputs. `.card-form-field` ist Spalten-Stack (Input + Note darunter), `.card-form-field-note` ist 12 px-Erklärtext unter dem Input.

### Spellcheck-Badge auf Form-Feldern (`.lt-field-wrap`)

`<input type="text">` und `<textarea>`, die Prosatext aufnehmen (Titel, Notizen, Einleitungen, Beschreibungen, Ideen), bekommen `data-spellcheck="spelling"`. Der Form-Controller ([public/js/cards/editor-spellcheck/form-controller.js](../../public/js/cards/editor-spellcheck/form-controller.js)) wickelt das Feld beim Focus einmalig in `<span class="lt-field-wrap">` und hängt dort den Badge absolut positioniert rechts ins Feld. Klick öffnet ein Popover mit Tippfehler-Liste + Vorschlägen.

- **Markup-Pflicht** im Partial: nur das Attribut, sonst nichts. Wrap + Badge erzeugt der Controller, keine Hand-Markup-Anpassung nötig.
  ```html
  <input type="text" data-spellcheck="spelling" x-model="…">
  <textarea data-spellcheck="spelling" x-model="…" rows="4"></textarea>
  ```
- **Position:** überall 6 px vom rechten Feldrand und senkrecht mittig auf der Textzeile; mehrzeilige Textarea → auf der letzten Zeile (oben bleibt der Text frei). Gemessen am Feld (`badgePlace` im Form-Controller), nicht am Wrap, und bei Fokus und Grössenänderung nachgeführt; keine Lage-Regel je Karte. Geprüft über alle Felder: [spellcheck-field-geometry.spec.js](../../tests/e2e-app/spellcheck-field-geometry.spec.js).
- **Padding-Reservation:** Der Controller setzt das nicht selbst — CSS macht es: `.lt-field-wrap > input[data-spellcheck], .lt-field-wrap > textarea[data-spellcheck] { padding-inline-end: 32px !important }`. Eigenes Padding-Shorthand am Feld bleibt sonst voll wirksam (top/bottom/left), nur rechts wird reserviert.
- **Flex/Grid-Parents:** `.lt-field-wrap { flex: 1; min-width: 0; display: block; }` greift transparent — in flex-Parents (`.organizer-page`, `.ideen-input-row`, `.kapitel-new-page`) übernimmt der Wrap die `flex: 1`-Rolle des Inputs; in grid/block bleibt es block-level.
- **Anti-Pattern:** Badge per Hand-Markup neben den Input setzen (war früher Sibling-Layout, sah unterschiedlich aus je nach Parent — vermeidet das jetzt absichtlich).

**Wann NICHT** `data-spellcheck` setzen: Such-/Filterfelder (`.filter-search-input`, Seitenbaum-Suche, Palette-Suche), `numInput`-Zahlenfelder, Admin-/technische Settings (Model-IDs, URLs, Tokens), Find/Replace (User sucht ggf. nach Tippfehlern), Readonly-Felder (Share-URLs), Passwortfelder. Im Zweifel: Prosatext → ja, sonst → nein. Hard-Rule-Begründung steht in CLAUDE.md.

### Mobile (≤ 600 px)

Grid kollabiert auf 1 Spalte (in card-form.css). `.form-inline` reflowed auf 50/50 (`flex 1 1 calc(50% - 16px)`); `.form-num` wird flex-fluid.

### Regel: Gleiche Höhe pro Form-Zeile

In einer Form-Zeile (Inputs, Comboboxes, Buttons nebeneinander in Flex/Grid mit `align-items: center`/`stretch`) müssen alle Elemente dieselbe Geometrie haben — **entweder alle default oder alle compact**, kein Mix.

- Default-Set: `<input>`, `<button>` (ohne `.btn-compact`), `combobox({ compact: false })` → alle nutzen `--size-default-padding-y` (8px) + `--font-size-base` (15px).
- Compact-Set: `.btn-compact`, default-`combobox(...)` (Helper setzt `--compact` auto), Compact-Input (eigene Klasse mit `--size-compact-padding`/`--size-compact-font-size`) → alle nutzen `--size-compact-padding` (4px y) + `--size-compact-font-size` (12px).

Stolperfalle: `combobox(placeholder)` ist **default compact**. Steht der combobox neben einem nackten `<input>` oder `<button>` ohne `.btn-compact`, sieht das ungleich aus → Object-Form `combobox({ placeholder, compact: false })` verwenden. Umgekehrt: wenn die Zeile sonst nur Compact-Elemente hat (Filter-Bars, Table-Row-Controls), bleibt der Default-Compact-Combobox richtig.

**Spezifitäts-Falle bei nativen typed-Inputs (`<input type=date|number|month|datetime-local|…>`, `<select>`):** Diese werden von der generischen Form-Liste in [card-form/form-elements.css](../../public/css/components/card-form/form-elements.css) (`input[type=date], …, select { … }`, Spezifität **0,1,1**, volle Feldgrösse: `--font-size-base`, `--size-default-padding-y`, 1px Border, `width:100%`) getroffen. Eine eigene Compact-Klasse als **nackter** Selektor (`.xxx-date-input`, 0,1,0) **verliert** dagegen → das Feld rendert voll-gross und sitzt höher als die `.btn-compact`/Compact-Combobox daneben. Fix: Compact-Selektor höher scopen (`.parent .xxx-date-input`, 0,2,0) **und** `width: auto` setzen. Bei iOS-Zoom-Override (≥16px auf Mobile) die Mobile-Regel mit gleicher Spezifität + gleichem Breakpoint (768px) nachziehen, sonst überstimmt die neue Desktop-Regel sie. Datumsfelder brauchen das nicht selbst: `input.date-input` / `input.date-input.date-input--compact` (form-elements.css) stehen nach der generischen Liste mit mindestens gleicher Spezifität und ziehen die Mobile-Regel mit. Referenz für andere Felder: [recherche/board.css](../../public/css/entities/recherche/board.css) `.filter-search-input`. (Gleiche Falle ist in der Filter-Bar-Sektion unten dokumentiert.)

Filter-Bars (`.filter-bar`, `.admin-usage-filter`, `.admin-users-requests-filter`) sind bewusst rein compact (Search-Input + Compact-Combobox + Compact-Buttons) — kein Mix zulässig.

### Regel: Forms folgen der UI-Locale

Alle Form-Inputs (Datums-/Zeit-Picker, Zahlen, Auswahllisten, Platzhalter, Hint-/Error-/Saved-Texte, Validation-Messages, Format-Beispiele) richten sich nach der aktiven UI-Locale (`this.uiLocale`), **nicht** nach Browser-Default oder Buchsprache.

- **Labels, Placeholder, Hints, Optionen:** ausschliesslich via `t('bereich.feld')` / `tRaw()` (siehe Harte Regel „UI-Strings nur in `public/js/i18n/{de,en}.json`"). Kein hartcodiertes DE/EN-Markup in Partials.
- **Zahlen, Datum, Zeit:** `Intl.NumberFormat` / `Intl.DateTimeFormat` mit Locale-Tag aus `this.uiLocale` (DE → `de-CH`, EN → `en-CH`/`en-US` je nach `defaultRegion`). DE-CH: Dezimal `.`, Tausender `’`; EN-US: Dezimal `.`, Tausender `,`. Nie statisch `'de-DE'` o.ä. setzen.
- **Inputs mit nativer Lokalisierung** (`<input type="number|date|time">`): erben das `lang`-Attribut vom `<html lang>`-Sync (gesetzt in [public/js/i18n.js](../../public/js/i18n.js) bei Locale-Wechsel). **Kein** eigenes `lang=`-Override am Input.
- **Combobox-Optionen / Sortierung:** Labels via `t()`; String-Sort `localeCompare(b, this.uiLocale)`.
- **Format-Helper** (`formatLastRun`, Schweizer-Zahlen-Util, …) bekommen `this.uiLocale` als Parameter, lesen ihn nicht aus globaler Konstante.
- **Buchsprache ≠ UI-Locale:** Buchinhalt kann DE sein, während UI auf EN läuft. Form-Chrome folgt UI, nicht Inhalt.

Reaktivität: `t()` referenziert `this.uiLocale` (siehe [public/js/i18n.js](../../public/js/i18n.js)), Alpine re-rendert bei Locale-Wechsel automatisch. Eigene Format-Methoden müssen `void this.uiLocale;` als Reaktivitäts-Anker enthalten, sonst frieren formatierte Werte bei Sprachwechsel ein.

### Regel: Keine parallele Reinvention

Wer eine neue Settings-/Export-Karte baut, nutzt diese Klassen direkt (siehe [public/partials/user-settings.html](../../public/partials/user-settings.html), [public/partials/finetune-export.html](../../public/partials/finetune-export.html)). Kein eigenes `.xxx-form` / `.xxx-row` / `.xxx-check` mehr. Verstößt gegen die Style-Konsistenz-Regel oben.

---

