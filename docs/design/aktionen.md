# Knöpfe, Icons, Plaketten, Verweise

Teil des UI-Pattern-Katalogs; Verzeichnis und Grundregeln: [DESIGN.md](../../DESIGN.md).

## Buttons

**Hierarchie:**
- `<button class="primary">` — Haupt-CTA pro Karte (max. einer)
- `<button class="success">` — Bestätigungsaktion
- `<button>` (default) — sekundär, transparent
- `.btn-compact` — kompakte Grösse (synchron mit `.combobox-wrap--compact`); kombinierbar mit `primary`
- `.btn-compact--ghost` — Nebenaktion neben einem `.btn-compact` (Abbrechen, „Später"): randlos, gedämpft bis Hover — Text-Pendant zu `.icon-btn--ghost`
- `:disabled` — Opacity 0.4, cursor not-allowed

**KI-/Analyse-Lauf starten:** die Form folgt dem Ort, nicht der Wichtigkeit.
- Lauf der **ganzen Karte** → `icon-btn icon-btn--ghost` im Karten-Kopf.
- Lauf mit **Text** in einem Reiter oder Abschnitt → immer `.btn-compact`, im Reiter rechts im Kopf (`.card-section-head`), auch für «Neu …».
- Gefüllt (`primary`) nur im Leerzustand (`.card-empty-cta`) und als Absenden/Speichern eines Formulars.

Gegated: [ki-run-button-single-place.test.mjs](../../tests/unit/ki-run-button-single-place.test.mjs) (neuer Lauf mit Textknopf ⇒ Handler dort eintragen).

**Counter in Button:** `<span class="count-badge">N</span>` rechts vom Label (siehe [Zähler-Plakette](plaketten.md#zähler-plakette-count-badge)).

**Hinzufügen an Ort und Stelle:** `.btn-add` (gestrichelt, gedämpft, Akzent beim Hover; `--block` füllt die Breite eines Spalten-/Zellen-Fusses) — neuer Beat, neuer Strang. Kein feature-eigener gestrichelter Knopf daneben.

**Kapitel/Abschnitt anlegen:** an jeder Stelle dasselbe Icon (`folder-plus` für Kapitel und Unterkapitel, `file-plus` für Abschnitte) und derselbe Wortlaut («Kapitel anlegen»). Die Form folgt dem Ort: Icon + Text im Karteninhalt und im Menü, Icon-only nur im Karten-Kopf (dort Wortlaut im `data-tip`).

**Suchen/Ersetzen-Leiste:** Knöpfe sind `.find-btn` (+ `--toggle`, `--active`, `--text`) aus [components/find-btn.css](../../public/css/components/find-btn.css) — dieselbe Optik in Notebook-Editor und Bucheditor; das Leisten-Layout bleibt je Editor.

**Dialog-Fuss:** Abbrechen/Bestätigen jedes Dialogs ist `.confirm-dialog-actions` > `.confirm-dialog-btn` (+ `--primary`/`--danger`/`--cancel`); auf schmalen Schirmen untereinander, Hauptaktion oben. In einer [Dialog-Hülle](overlays.md#dialog-hülle-dialog-shell) steht die Leiste als `.dialog-shell__actions confirm-dialog-actions` (gegated).

**Absolut positionierter Button braucht eine eigene `:active`-Regel.** `button:active { transform: scale(0.98) }` ([components/buttons-badges.css](../../public/css/components/buttons-badges.css)) gilt global und **ersetzt** — nicht ergänzt — jeden eigenen `transform`. Ein mit `top: 50%; transform: translateY(-50%)` zentrierter Knopf verliert seine Zentrierung also genau im Moment des Drückens und springt um die halbe Höhe weg. Chromium hält den Klick dabei oft noch, Gecko liefert `mouseup` auf dem darunterliegenden Element ab: der `click` entsteht erst am gemeinsamen Vorfahren und der `@click`-Handler feuert **nie**.

```css
/* zentriert positionierter Button */
.mein-knopf        { position: absolute; top: 50%; transform: translateY(-50%); }
.mein-knopf:active { transform: translateY(-50%) scale(0.98); }   /* Pflicht */
```

Betrifft jeden Knopf mit eigenem `transform`. Wer den Druck-Effekt gar nicht will, setzt `:active { transform: none; }` (so lösen es `.combobox-trigger`, `.palette-item`, `.palette-hero`, `.figur-lookup-link`).

---

## Icon-Button (`.icon-btn`)

**Use:** Generischer quadratischer Button für ein einzelnes Sprite-Icon — **SSoT für alle Icon-only Buttons der App**, nicht pro Feature neu erfinden. Zwei Varianten:
- **Default (`.icon-btn`)** — *outlined*: sichtbarer Rahmen + Flächenfüllung. Erste Wahl für Werkzeugleisten neben einer Zeichenfläche (Figur-Werkstatt-Mindmap via jsMind) und für die Action-Group-Variante (Buchorganizer/Seitenbaum, siehe unten).
- **Ghost (`.icon-btn icon-btn--ghost`)** — transparent bis Hover. Für dichte Cluster ohne Rahmen-Rauschen: [Graph-Steuerung](grafiken.md#graph-steuerung-graph-controls), Header-Action-Cluster (Status-`⋯`-Trigger) und Plot-Board-Spaltenaktionen. Aktiver Zustand via `.is-active` oder `:aria-pressed`.

Kontext-Anpassungen (feste Grösse, Segment-Look, kompaktere Variante) laufen über eine Scoping-Klasse `.<feature>-icon-btn` bzw. `.<wrapper> .icon-btn` — nicht über eine parallele Basis-Klasse. Icons kommen aus dem [Lucide-Sprite](icons.md#icon-system-lucide-sprite).

Zoom, Einpassen und Vollbild an einem Graphen: [Graph-Steuerung](grafiken.md#graph-steuerung-graph-controls).

**Icon-Map (Pflicht-Vokabular pro Aktion):**

| Aktion | Lucide-Icon | Hinweis |
|--------|-------------|---------|
| Zoom in | `plus` | — |
| Zoom out | `minus` | — |
| Reset / Fit-to-View | `scan` | Vier Ecken-Klammern, viewport-semantisch |
| Fullscreen öffnen | `maximize-2` | Diagonale Pfeile auswärts |
| Fullscreen schliessen | `minimize-2` | Diagonale Pfeile einwärts |
| Undo / Redo | `undo` / `redo` | Action-Group-Variante (siehe unten) |
| Expand-all / Collapse-all | `chevron-down` / `chevron-up` | Action-Group-Variante |
| Neu anlegen (Abschnitt, Eintrag) | `file-plus` / `plus` | `file-plus` nur für Anlegen, nie für Import |
| Importieren / Datei hochladen | `upload` | Gegenstück zu `download` (Export, Herunterladen) |
| Löschen | `trash` | Chip/Verweis entfernen bleibt `x` (`chip-remove`, `entity-ref-remove`) |
| Umbenennen / Bearbeiten | `pencil` | `heading` nur für Titel-Kopf und Namen angleichen |
| Zusammenführen | `git-merge` | Abschnitte, Katalog-Einträge |
| Wiederherstellen (Papierkorb, Fassung, Analyse-Wert) | `rotate-ccw` | `undo` ist nur Rückgängig |
| Kopieren in die Zwischenablage | `copy` | nach dem Klick kurz `check` |
| Statistik auf-/zuklappen | `chart-column` | — |
| Ähnliche Stellen / Suchen | `search` | — |
| Auf der Karte platzieren | `map-pin` | `:aria-pressed` während des Platzierens |
| Verschieben / Zuordnen | `arrow-right-left` | `move-horizontal` ist nur Lesebreite |
| Verknüpfen / Link einfügen | `link` | Lösen: `unlink`; extern öffnen: `external-link` |
| In die Ablage | `package` (Leiste), `package-plus` (kopieren), `package-minus` (verschieben; einfügen und löschen) | `archive` ist nur Archivieren |
| Als Idee festhalten, Ideen zum Abschnitt | `lightbulb` | an Befunden über `x-idee-capture`, an markiertem KI-Text in der Leiste (`x-ai-text`) |
| Im Chat besprechen / entwickeln (neues Gespräch mit vorbereiteter Frage) | `message-square-plus` | rechts in der Kopf- oder Textzeile, nie eigene Zeile; `message-square` öffnet den Chat oder ein bestehendes Gespräch |
| KI-Vorschlag / Brainstorm | `zap` | `lightbulb` ist nur die Ideen-Funktion |
| Kommentare (Share-Leser) | `messages-square` | `message-square` ist nur der Chat |
| Quelle einfügen / als Quelle übernehmen | `quote` | `book-open` ist Öffnen und Referenz |
| Prüfen (Lektorat, Konsistenz, Struktur) | `spell-check` | Prüflauf mit KI nie als `rotate-cw` |
| Gegeneinander halten («Plan gegen Text», Kontinuität am Abschnitt) | `git-compare` | `git-merge` ist Zusammenführen |
| Stilmarkierungen | `highlighter` | `spell-check` ist nur Lektorat/Prüfen |

Neue Aktionen erweitern diese Tabelle und das Sprite (siehe [Icon-System](icons.md#icon-system-lucide-sprite)).

**Klassen** (Basis in [public/css/components/icon-btn.css](../../public/css/components/icon-btn.css)):
- `.icon-btn` — quadratischer Icon-Button (28px min, `--radius-none`, `--border-thin` solid `--color-border`, `--color-muted` Text, Hover-Tint via `--color-surface`). Innenliegendes `<svg.icon>` zentriert sich automatisch (`line-height: 1`).
- `.icon-btn--ghost` — Ghost-Variante: `display: inline-flex` zentriert, 28×28 fix, transparent (Rahmen + Fläche), `font-size-base`. Hover/`.is-active`/`[aria-pressed="true"]` blenden `--color-surface`-Fläche + `--color-border`-Rahmen ein; `:disabled` → `--opacity-disabled`. Feature-Marker (`.plot-icon-btn` o.ä.) setzen darauf nur ihre Deltas (Grösse, Hover-Tint, Icon-Grösse).
- `.icon-btn[aria-pressed="true"]` — aktiver Toggle (Fullscreen ein): `--color-history-active-bg` Hintergrund, `--color-primary` Border + Text. Greift automatisch — Konsument setzt nur `:aria-pressed`.
- `.stt-dock-btn.is-recording[aria-pressed="true"]` — Recording-State der STT-Diktat-Taste (Notebook-Editor): roter Akzent aus den Fehler-Tokens (`--color-err-border` für Rand/Füllung, `--color-err-text` für die Schrift) + pulsierender `box-shadow` via `@keyframes sttRecPulse` (1.4s; das Abschalten bei `prefers-reduced-motion` kommt aus [components/floating-dock.css](../../public/css/components/floating-dock.css)). `.is-pending` = `opacity: 0.6` während getUserMedia läuft. Übersteuert den generischen `aria-pressed`-Highlight. Grundform der Taste: `.dock-btn`; CSS des Zustands in [public/css/page/stt-dock.css](../../public/css/page/stt-dock.css). Verwendung nur Notebook-STT.
- `.tts-dock` / `.tts-dock-btn` / `.tts-status` — Proof-Listening-Vorlese-Dock (Notebook-Editor), schwebend unten **links** im Edit-Feld (Schwester zum `.stt-dock` unten rechts; gleiche sticky/floating-Mechanik, gespiegelte Ecke → nie kollidierend). `.tts-dock-btn` ist der runde Haupttaster (Kopfhörer→Pause→Play), `.tts-dock-btn--sub` die kleineren Skip/Stop-Taster, `.tts-status` die Fortschritts-Pille. `.tts-dock-btn.is-reading[aria-pressed="true"]` = akzentfarbener Puls via `@keyframes ttsReadPulse` (1.8s, `prefers-reduced-motion` aus). CSS in [public/css/page/tts-dock.css](../../public/css/page/tts-dock.css). Der gerade vorgelesene Satz wird via `::highlight(tts-sentence)` (CSS Custom Highlight, keine DOM-Mutation) akzentfarben markiert.

**Regeln:**
- **Kein eigenes Button-Vokabular pro Feature.** Neuer Icon-only Button (Viewer, Header, Board, Toolbar) → `.icon-btn` (+ ggf. `--ghost`) wiederverwenden, kontext-spezifisches via Scoping-Klasse `.<feature>-icon-btn`. Kein paralleles `.figuren-zoom-btn` / `.header-icon-btn` / `.btn-icon` o.ä. neu anlegen.
- **Icons aus Sprite, nicht Unicode.** `<svg class="icon"><use href="/icons.svg#name"/></svg>` ist Pflicht. Unicode-Glyphen (`+`, `−`, `⤢`, `⛶`, `✕`) im Button-Markup sind seit Lucide-Migration verboten — Icon-Map oben ist der Index.
- **Toggle-Icons via `<use :href="…">`** (reaktiv), nicht via `x-text` — `x-text` ersetzt den SVG-Inhalt.
- **Tooltip Pflicht** über `data-tip` (sofort-Hover, siehe [Sofort-Tooltip](rueckmeldungen.md#sofort-tooltip-data-tip--default-variante)), `aria-label` zusätzlich für Screen-Reader.
- **Klassen-Präfix** `icon-btn` — das Pattern teilt sich Vokabular über alle Features (Graph, Header, Board, Toolbar). Nicht in `toolbar-btn`/`*-icon-btn`-Basis o.ä. umbenennen oder forken.

**Beispiele:** [public/partials/graph-controls.html](../../public/partials/graph-controls.html), [public/partials/figur-werkstatt.html](../../public/partials/figur-werkstatt.html).

---

## Panel schliessen

**Use:** Ein Panel, eine Box oder ein Banner, das der User wegklicken kann (KI-Vorschläge, Export-Befunde, Hinweis-Banner, ausblendbare Karte), schliesst über **ein ×-Icon oben rechts** — nie über einen Text-Knopf («Ausblenden», «Vorschläge schliessen») irgendwo im Panel.

**Markup (Panel im Kartenkörper):**
```html
<div class="…-suggestions">
  <div class="card-section-head">
    <div class="card-section-title" x-text="$app.t('….heading')"></div>
    <button type="button" class="icon-btn icon-btn--ghost" @click="dismiss…()"
            :data-tip="$app.t('….dismiss')" :aria-label="$app.t('….dismiss')">
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#x"/></svg>
    </button>
  </div>
  …
</div>
```
Ausblendbare **Karte**: `btn-card-close` im `.card-header` (gleiches Icon, gleiche Tooltip-Regel). Banner ohne Titelzeile: das `icon-btn icon-btn--ghost` als letztes Kind der Flex-Zeile, oben ausgerichtet.

**Klassen:** keine eigenen — [`.icon-btn--ghost`](#icon-button-icon-btn), `.card-section-head` ([card-blocks.css](../../public/css/components/card-form/card-blocks.css)), `.btn-card-close`.

**Regeln:**
- Der bisherige Knopf-Text bleibt als i18n-Key und wandert in `data-tip` + `aria-label`; kein `x-text` am Schliessen-Knopf, keine eigene `…-dismiss`-Klasse mit Knopf-Reset.
- **Kein ×** für: Entscheidungen je Eintrag («Ignorieren», «Noch offen», «Verwerfen»), Umschalter, die dasselbe Panel öffnen/schliessen («Zuklappen»), Fusszeilen von Dialogen (Abbrechen/Schliessen neben OK), dauerhaftes Abbestellen neben einer Aktion («Nicht mehr anzeigen» im Willkommens-Banner) und die Einmal-Anzeige eines Geheimnisses (Token: «Ausblenden» ausgeschrieben).
- Gegated: [panel-close-single-place.test.mjs](../../tests/unit/panel-close-single-place.test.mjs) — ein `<button>` mit `x-text` auf einem Schliessen-Key (`….dismiss`/`.close`/`.closePanel`/`.hide`) ist rot, ausser er steht mit Begründung in der Allowlist.

**Beispiele:** [recherche-item-relations.html](../../public/partials/recherche-item-relations.html) (KI-Verknüpfungsvorschläge), [motiv.html](../../public/partials/motiv.html) (Brainstorm), [pdf-export-status.html](../../public/partials/pdf-export-status.html) (Befunde), [onboarding.html](../../public/partials/onboarding.html) (Karte).

---

## Hover-Reveal (Item-Aktionen auf Zuwendung)

**Use:** Aktionen an einem **Item in einer Sammlung** — Karte auf einem Board, Thread in einer Kommentarleiste —, die im Ruhezustand verborgen sind und erscheinen, sobald man sich dem Item zuwendet. Viele Items mit je drei dauerhaft sichtbaren Knöpfen lesen sich als Werkzeugleiste statt als Inhalt. Einzige sanktionierte Mechanik dafür; kein feature-eigenes `opacity: 0` + `:hover`.

**Markup:**
```html
<div class="research-status-card hover-reveal-host">
  <div class="research-status-card-actions hover-reveal">
    <button type="button" class="icon-btn icon-btn--ghost" :data-tip="…" :aria-label="…">…</button>
  </div>
  …
</div>
```

**Klassen** [components/hover-reveal.css](../../public/css/components/hover-reveal.css): `.hover-reveal-host` am Item, `.hover-reveal` an jeder Aktionsgruppe darin (mehrere pro Host erlaubt, auch einzelne Buttons).

**Regeln:**
- **Nur Opacity, nie `visibility`/`display`.** Verborgene Knöpfe bleiben per Tab erreichbar, `:focus-within` blendet sie dann ein, und sie halten ihren Platz — das Einblenden verschiebt kein Layout.
- **Nur auf Hover-Geräten** (`@media (hover: hover)`). Touch zeigt die Aktionen immer — sonst wären sie unsichtbar und trotzdem antippbar. Liegen sie schwebend über dem Inhalt, braucht das Feature unter `@media (hover: none)` einen Platz im Fluss.
- **Auf Board-Karten genügt das ⋯.** Eine Reihe Einzel-Icons je Karte lässt ein dichtes Board beim Überfahren flackern und frisst in schmalen Spalten die Textzeile; das Aktionsmenü trägt alle Aktionen (auch per Rechtsklick/Long-Press), der Text selbst öffnet das Bearbeiten. Das ⋯ steht im Fluss der Textzeile (Ideen-Board: rechts gegenüber dem Griff, `.idee-board-card-menu`).
- **Schwebende Aktionen dürfen nichts Interaktives verdecken.** Liegt die Gruppe absolut über dem Item, darf sie keine Badges, Chips oder Knöpfe des Items überdecken — der Klick aufs Ziel ginge sonst an das Action-Icon (in der Plot-Beat-Karte lag das Löschen-Icon auf dem Textstellen-Chip). Solche Gruppen stehen im Fluss der Zeile und belegen ihren Platz selbst. Deckt eine Karte mehrere Ziele ab (Beat-Karte: Titel + Badges), gehören die Aktionen in eine eigene Fläche — bei der Plot-Beat-Karte in den Beat-Edit.
- **Eigener Auswahl-Zustand = Delta beim Konsumenten**, nicht im Kern: `.comment-rail__thread--selected .hover-reveal { opacity: 1; }` (in `@media (hover: hover)`). Ebenso eine Zeile im Bearbeiten-Modus (`.sources-row--active`).
- **Offenes Menü hält die Gruppe sichtbar** — der Kern blendet `.hover-reveal:has([aria-expanded="true"])` ein. Ein Menü-Trigger in der Gruppe trägt darum `aria-haspopup="menu"` + `:aria-expanded` (Muster [recherche-item-menu.html](../../public/partials/recherche-item-menu.html)); sonst verschwindet das Dropdown, sobald der Zeiger die Zeile verlässt.
- **Kein eigenes `opacity` auf dem Ziel.** Eine Feature-Regel mit `opacity` auf demselben Element überschreibt den Kern (gleiche Spezifität, spätere Datei) — das Ziel bleibt dann dauerhaft sichtbar oder gedimmt. Gedimmt-bis-Hover am Knopf selbst ist keine zweite Variante dieses Musters.
- **Zustands-Umschalter bleiben sichtbar, solange sie aktiv sind.** Ein Knopf, der einen Zustand anzeigt (Anheften, Archivieren, Fertig in „Meine Bücher"), ist Information, keine Aktion — versteckt wäre der Zustand unsichtbar. Solche Zeilen bekommen kein Hover-Reveal, oder der aktive Knopf liegt ausserhalb der `.hover-reveal`-Gruppe.
- **Inhalt aus der [Action-Icon-Library](icons.md#action-icon-library-verbindlich):** `icon-btn icon-btn--ghost` mit `data-tip` + `aria-label`; Text-Knöpfe nur, wo die Fläche sie schon führt (Self-Service im Share-Reader).
- **Nicht für:** Header-Cluster einer Karte (`.card-actions` bleibt sichtbar), Editor-Toolbars, die einzige oder primäre Aktion einer Fläche — was man tun *soll*, sucht man nicht.

- **Nicht für Werkzeug-Zeilen**, in denen jede Zeile bearbeitet wird (Buchorganizer, Admin-Tabellen, Formular-Wiederholfelder), und nicht für Entfernen-Kreuze an Chips (`entity-ref-remove`, `export-chip-remove`) — dort ist die Entfernbarkeit selbst die Aussage.

**Konsumenten:**
- Boards: Ideen-Board (⋯-Menü in der Textzeile, [ideen-board-grid.html](../../public/partials/ideen-board-grid.html)), Recherche-Status-Board ([recherche-status-board.html](../../public/partials/recherche-status-board.html)).
- Listen: Recherche-Liste ([recherche-item.html](../../public/partials/recherche-item.html)), Quellen-Tabelle ([sources.html](../../public/partials/sources.html)), Motiv-Themen ([motiv-panel.html](../../public/partials/motiv-panel.html)), Titel-Varianten ([titelwerkstatt.html](../../public/partials/titelwerkstatt.html)).
- Verläufe (`.history-item` + `.history-item-delete`): Prüf-Verlauf der Seite, Tagebuch-Rückblick, Motiv-Brainstorm/-Befunde, Plot-KI-Läufe, Figur-Werkstatt-Läufe, Buch-/Kapitelbewertung, Fine-Tuning-Sets ([Lauf-Verlauf](listen-tabellen.md#lauf-verlauf)).
- Sitzungslisten (`.chat-session-item` + `.chat-session-delete`) aller fünf Chats: Abschnitts-, Buch-, Plot-, Recherche- und Ideen-Chat.
- Kommentar-Threads: Notebook-Leseansicht + Bucheditor ([comment-thread-body.html](../../public/partials/comment-thread-body.html)) und Share-Reader ([share-reader/thread-render.js](../../public/js/share-reader/thread-render.js)).

---

## Toolbar-Action-Group (segmentierter Icon-Cluster neben Form-Feldern)

**Use:** Reihe von 2–5 Icon-Aktionen, **vertikal exakt mit Suchfeld + Combobox in derselben Toolbar bündig**. Eingesetzt im Buchorganizer (Undo/Redo/Expand-all/Collapse-all neben Such-Input + Sprung-Combobox) und im Seitenbaum (Expand-all/Collapse-all neben Page-Search). Unterscheidet sich vom Canvas-Pattern oben dadurch, dass die Buttons **als Segment** zusammenstehen (geteilte Border, gerundete Aussenseiten) und an die Höhe ihrer Toolbar-Nachbarn gekoppelt sind.

**Markup:** (Icons aus [Lucide-Sprite](icons.md#icon-system-lucide-sprite))
```html
<div class="<feature>-toolbar">
  <input type="text" class="page-search" x-model="search" :placeholder="…">
  <div class="btn-group <feature>-action-group">
    <button type="button" class="icon-btn"
            @click="undo()" :data-tip="…" :aria-label="…">
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#undo"/></svg>
    </button>
    <button type="button" class="icon-btn"
            @click="redo()" :data-tip="…" :aria-label="…">
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#redo"/></svg>
    </button>
    <button type="button" class="icon-btn"
            @click="expandAll()" :data-tip="…" :aria-label="…">
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#chevron-down"/></svg>
    </button>
    <button type="button" class="icon-btn"
            @click="collapseAll()" :data-tip="…" :aria-label="…">
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#chevron-up"/></svg>
    </button>
  </div>
  <div class="<feature>-jump"
       x-data="combobox($app.t('…'))" x-modelable="value" x-model="jumpId"
       x-effect="options = …" @combobox-change="…"></div>
</div>
```

**CSS (Beispiel aus [public/css/book/buchorganizer.css](../../public/css/book/buchorganizer.css)):**
```css
.<feature>-toolbar {
  display: flex;
  align-items: stretch;          /* Pflicht — sonst stretcht Action-Group nicht */
  gap: var(--space-sm);
  flex-wrap: nowrap;
}
.<feature>-toolbar .page-search {
  flex: 1 1 0; min-width: 120px;
  height: 34px; padding: 0 10px; box-sizing: border-box;
}
.<feature>-jump { flex: 0 1 220px; min-width: 140px; }
.<feature>-jump .combobox-trigger {
  height: 34px; padding-block: 0; box-sizing: border-box;
}
.<feature>-action-group {
  display: inline-flex;
  align-items: stretch;
  gap: 0;                        /* Segment-Look: keine Lücke zwischen Buttons */
  flex-shrink: 0;
}
.<feature>-action-group .icon-btn {
  width: 34px; height: 34px;
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 0; padding: 0;
  font-size: var(--font-size-base); /* steuert SVG-Grösse (1em im .icon) */
  line-height: 1; box-sizing: border-box;
  border-radius: 0;
}
.<feature>-action-group .icon-btn:first-child {
  border-top-left-radius: var(--radius-md);
  border-bottom-left-radius: var(--radius-md);
}
.<feature>-action-group .icon-btn:last-child {
  border-top-right-radius: var(--radius-md);
  border-bottom-right-radius: var(--radius-md);
}
.<feature>-action-group .icon-btn + .icon-btn {
  border-left-width: 0;          /* doppelte Border vermeiden */
}
```

**Regeln:**
- **Vertikal-Alignment Pflicht:** Toolbar IMMER `align-items: stretch` und Nachbar-Elemente (Input, Combobox-Trigger, Buttons) auf **gleiche fixe Höhe** (`34px`-Standard). Ohne stretch + fixe Höhe ergeben Padding-Differenzen schräge Auslinierungen — der häufigste Bug bei diesem Pattern.
- **Combobox-Trigger anpassen:** `.combobox-trigger` hat Eigenpadding via `--size-compact-padding`. In der Toolbar mit `height: 34px; padding-block: 0;` override, sonst überragt der Trigger die Action-Group. Wrapper-Div bleibt leer (Helper überschreibt `innerHTML`).
- **Segment-Style statt Gap:** Buttons rücken aneinander (`gap: 0` auf Action-Group, `border-left-width: 0` auf Folge-Buttons). Aussenseiten gerundet via `:first-child` / `:last-child`. Liest sich als zusammengehörige Gruppe. Wer Lücke statt Segment will: anderes Pattern verwenden (z.B. `card-actions`).
- **Scoping über den Wrapper, kein Per-Button-Marker.** Buttons tragen nur `class="icon-btn"`; die Kontext-Overrides hängen an `.<feature>-action-group .icon-btn` (siehe CSS oben). **Kein** zusätzliches `.<feature>-icon-btn` am Button — eine inerte Marker-Klasse ohne eigene Regel führt nur in die Irre.
- **Icons aus Sprite, kein Glyph-Wrapper mehr.** `<svg class="icon"><use href="/icons.svg#name"/></svg>` direkt im Button. `.icon` (1em-Quadrat) zentriert sich via Button-Flex automatisch — keine `font-size: 0`-Tricks, kein `<span class="…-icon">`-Wrapper, keine Font-Metrik-Wackelei. Icon-Map siehe [Icon-Button](#icon-button-icon-btn).
- **Disabled-State** via `:disabled` (z.B. Undo bei leerem Stack). Greift automatisch durch `.icon-btn`-Default-Styling.
- **Mobile:** Im `@media (max-width: 600px)`-Block Toolbar zu `flex-direction: column; align-items: stretch` drehen; Search + Combobox auf `width: 100%`. Action-Group bleibt horizontal (segmentierte Reihe), nimmt eigene Zeile ein.

**Beispiele:** [public/partials/buchorganizer.html:16-50](../../public/partials/buchorganizer.html#L16) (4 Buttons + Search + Combobox), [public/partials/sidebar.html:11-22](../../public/partials/sidebar.html#L11) (2 Buttons neben Search, kein Combobox).

---

## Chevron-Konventionen

| Pattern | Glyph (Fallback) | Lucide-Icon | Rotation |
|---------|------------------|-------------|----------|
| Collapsible-Toggle (`.history-chevron`) | `›` | `chevron-right` (gerendert via `mask: var(--icon-chevron-right)`) | 0° → 90° (Klasse `.open`) |
| Combobox-Trigger (`.combobox-chevron`) | `▾` | (noch Unicode-Glyph; auf `chevron-down`-Mask migrieren, sobald Touch) | 0° → 180° (Klasse `--open`) |
| Disclosure (sonstig) | nicht erfinden — vorhandenes Muster nehmen |

Markup-Fallback-Glyph (`›`) bleibt im DOM, wird per `text-indent: 100%; overflow: hidden` versteckt. Schadlos bei deaktiviertem CSS, kein Screen-Reader-Lärm (Konsumenten setzen `aria-hidden="true"` am Chevron-Span).

Kein neuer Marker ohne Eintrag hier.

---

## Icon-Button-Count-Badge (`.icon-btn-badge`)

**Use:** Kleines Counter-Badge oben rechts auf einem Icon-Button (offene Chat-Verläufe, offene Ideen) — das Icon-only-Pendant zum `.count-badge` in Text-Buttons.

**Markup:**
```html
<span class="icon-btn-badge-wrap" x-show="…">
  <button type="button" class="icon-btn icon-btn--ghost" :aria-label="…" :data-tip="…">
    <svg class="icon" aria-hidden="true"><use href="/icons.svg#message-square"/></svg>
  </button>
  <span class="icon-btn-badge" x-show="count > 0" x-text="count"></span>
</span>
```

**Klassen** [public/css/components/icon-btn.css](../../public/css/components/icon-btn.css):
- `.icon-btn-badge-wrap` — `position: relative; display: inline-flex`; übernimmt ein eventuelles `x-show` des Buttons.
- `.icon-btn-badge` — absolut oben-rechts, primary-Fläche, `--color-on-primary`, `pointer-events: none`.
- `.icon-btn--success` — grüner Akzent für Bestätigungs-Icon-Buttons (Speichern, Korrekturen übernehmen).
- `.icon-btn--attention` — kleiner Achtungs-Punkt oben rechts (kein Counter, keine Zahl) für **Aktions**-Buttons, die auf einen erledigenswerten Zustand hinweisen (z.B. veralteter Ist-Index → „Lauf neu starten"). Toggle-artiges `.is-active` wäre hier semantisch falsch (kein Umschalt-Zustand) und als Dauer-Highlight irritierend, wenn der Zustand der Normalfall ist. Markup: `:class="{ 'icon-btn--attention': istVeraltet }"` direkt am Button — kein Wrap nötig, der Punkt liegt als `::after` auf. Beispiel: Verankerungs-Button in der Plot-Werkstatt-Kopfzeile.

---

## Inline-Action-Group

**Status:** Kein Standard. Patterns wie „Mehr anzeigen / Alle ausklappen / Filter zurücksetzen" als Link-Reihe nach Listen werden ad-hoc gebaut.

**Soll-Pattern (wenn jemand Bedarf hat):**
```html
<div class="inline-actions">
  <button type="button" class="link-btn" @click="…">Alle ausklappen</button>
  <span class="inline-actions-sep">·</span>
  <button type="button" class="link-btn" @click="…">Filter zurücksetzen</button>
</div>
```
- `.inline-actions` — flex row, `gap: var(--space-sm)`, `font-size: var(--font-size-sm)`
- `.link-btn` — Button-Reset auf Text-Link (color: var(--color-primary), Hover: underline)
- `.inline-actions-sep` — `·` als Separator (entspricht Mikro-Typografie-Regel: gleichwertige Items mit `·`, nicht `:`)

---

## Keyboard-Shortcut-Anzeige (`<kbd>`)

**Use:** Tasten anzeigen (Hotkeys, Help-Overlay, Palette-Hero).

**Markup:** Native `<kbd>` mit globalem Reset in [base.css](../../public/css/layout/base.css):
```html
Shortcut: <kbd>⌘</kbd>+<kbd>K</kbd>
```

**Klasse-Stil** existiert pro Konsument: `.palette-hero-kbd`, `.palette-mode-pill kbd`. Globaler Reset ist gesetzt — neue Konsumenten erben automatisch und überschreiben nur, wenn nötig.

**Im Tooltip eines Action-Icons** gibt es kein `<kbd>` (der Tooltip-Layer rendert `textContent`) — dort läuft die Anzeige über `withHotkey()`, siehe [Tastenkürzel im Tooltip](rueckmeldungen.md#tastenkürzel-im-tooltip).

---
