# Plaketten, Chips, Verweise

Teil von [DESIGN.md](../../DESIGN.md).

## Badges & Tags

**Eckig** (`border-radius: var(--radius-none)` oder `0`), nie pill-förmig oder rund.

**Generische Badges** [public/css/components/buttons-badges.css](../../public/css/components/buttons-badges.css) — **jede** Status-Plakette ist `.badge` + Variante, keine Feature-Klasse mit eigener Farbzuordnung (Kontinuität, Redundanz, Titelwerkstatt, Logs, JS-Fehler, Lauf-Status, Umfang, Zeitleiste laufen alle darüber):
- `.badge-ok` — grün, positive Info
- `.badge-warn` — amber, Warnung
- `.badge-err` — rot, Fehler
- `.badge-info` — Akzent, Hinweis-Art, die sich von Status abheben soll (Ursache statt Folgefehler)
- `.badge-neutral` — grau, wertfreie Einordnung ohne Status-Aussage (Art/Kategorie eines Eintrags, z.B. Rechteumfang eines Geräte-Tokens). Nicht für Zustände — dafür sind die Status-Varianten da.
- `.badge--sm` — dichte Grösse (Tabellenzeile, Kennzahl-Reihe); Farben unverändert
- `.badge--dashed` — offener/fehlender Zustand ohne Fläche (Befund vom letzten Lauf nicht mehr gemeldet)
- Wählt der Code die Variante, liefert er die Klasse direkt (`'badge-err'`). Eine Zustands-Abbildung als Modifier (`.badge--status-active`, `.badge--sync-conflict`) ist erlaubt, wenn sie auf `.badge` sitzt und genau eines der Standard-Farbpaare setzt — eigene Geometrie (Polster, Schriftgrösse, Rundung) bringt eine Feature-Klasse nie mit.
- Gegated: [badge-single-place.test.mjs](../../tests/unit/badge-single-place.test.mjs) (Geometrie, Zähler, Stufen-Töne; eigenständige Muster wie `.palette-badge`-Kategorien, Spellcheck-Zähler, Icon-Benachrichtigung mit Grund auf der Ausnahmeliste).

### Zähler-Plakette (`.count-badge`)

Eine Anzahl neben einem Label — im Knopf, im Reiter (`.count-badge.tabs-btn-count`), am Board-Spaltenkopf, im Menüeintrag, am zugeklappten Toggle — ist **immer** `.count-badge` (Tag-Fläche, halbfett, `tabular-nums`, `min-width`). Auf `button.primary` leitet sie die Deckung aus `--color-on-primary` ab. **Outline** (`.count-badge--outline`, Farbe über `--count-accent`/`--count-accent-text`) für Marker, die keine weitere Kennzahl sein sollen (Ideen/Recherche je Abschnitt im Baum). Feature-Klassen daneben sind nur Hook (Layout, Test-Selektor).

**Ausrichtung:** mittig zum Text, 6 px dahinter; im Menüeintrag und im Board-Spaltenkopf rechts. Knopf und Reiter mit `.count-badge` werden dadurch von selbst Flex mit Gap ([buttons-badges.css](../../public/css/components/buttons-badges.css)); eigene Ränder oder Zeilenhöhen an der Plakette sind unnötig. Die Höhe ist ganzzahlig (16 px), weil der Browser sonst die Grundlinie rundet und die Ziffer 1 px zu hoch sitzt. Gegated: [collapsible-section-collapse.spec.js](../../tests/e2e-app/collapsible-section-collapse.spec.js).

### Stufen-Plakette (`.stage-badge`)

Workflow-Stufen von Ideen, Recherche-Fundstücken und Plot-Beats (offen/geplant, in Arbeit, erledigt/eingearbeitet/im Buch, verworfen) haben **eine** Zuordnung Stufe → Ton in [components/stage.css](../../public/css/components/stage.css): `.stage--<stufe>` setzt `--stage-accent` (Rand, Kante, Tönung), `--stage-text` und für `verworfen` `--stage-fill` (Schraffur) — an der Plakette, an der Board-Spalte und -Zelle, an der Beat-Karte (Kante), am Status-Reiter und an Verteilungsbalken (Plot-Board, Buchübersicht). `.stage-badge` ist die Plakette (Caps, getönt; `offen` gestrichelt ohne Fläche; als `<button>` mit Hover) — auch als Stufe in Tabellenzeilen (Listenansicht des Ideen-Boards). `.stage-fill` ist die Fläche eines Balken-Segments oder Legenden-Kästchens. Feature-CSS liest `var(--stage-accent|-text|-fill, …)`, definiert die Stufen-Töne aber nie selbst; ein Stufen-Modifier an einer Feature-Klasse (`.plot-beat--im_buch`) setzt nur Deckkraft oder Durchstreichung.

```html
<span class="stage-badge" :class="'stage--' + status" x-text="statusLabel(status)"></span>
<div class="research-status-column" :class="'stage--' + st">…</div>
<div class="plot-dist-seg stage-fill" :class="'stage--' + s"></div>
```

### Farbpunkt (`.dot`)

Jede Farb-Markierung **neben einem Text** — Lektorats-Status im Baum, Figurentyp, Kategorie, Befund-Art, Szenenwertung, Speicherzustand im Bucheditor-Outline, Legende — ist `.dot` aus [components/dot.css](../../public/css/components/dot.css): **eckig**, 8 px; `--sm` 6 px (Zeilen-Marker in dichten Listen), `--lg` 10 px (Legende, Kategorie). `--outline` = Kontur + getönte Fläche (Legende des Figurengraphen, wie dessen Knoten; `--dot-mix`, `--dot-border`), `--empty` = nur Rand (kein Wert, z. B. Abschnitt ohne Lektorat).

```html
<span class="dot figur-typ-dot" :class="'figur-typ-dot--' + f.typ"></span>
<span class="dot dot--lg" :style="{ '--dot-color': c.color }" aria-hidden="true"></span>
```

- Die Karte liefert **nur** `--dot-color` (Modifier-Klasse oder `:style`), nie Grösse, Rundung oder `background`.
- Steht die Farbe für eine Stufe ohne Wort daneben (Ideen-Leiste, `.idee-status-mark`), trägt der Punkt das Wort in `data-tip` + `aria-label`.
- Rund bleiben ausschliesslich Datenpunkte **in** einem Diagramm und Karten-Pins.
- Gegated: [dot-single-place.test.mjs](../../tests/unit/dot-single-place.test.mjs).

### Chips (`.chip`, `.filter-chip`)

CSS: [components/chip.css](../../public/css/components/chip.css). Zwei Arten, je eine Optik:

| Art | Markup | Use |
|---|---|---|
| gesetzter Wert mit Entfernen | `.chip-row` > `.chip` (> `.chip-text`) + `<button class="chip-remove">` mit `icons.svg#x` | Schlagworte (`tagInput`), gewählte Kapitel/Abschnitte/Bücher im Export, Nutzer-Filter, Trigger-Begriffe, Wiederholungen |
| Umschalter in einer Reihe | `<button class="filter-chip" :aria-pressed="…">` (oder `.filter-chip--active`) | Treffer-Arten und Umfang der Suche, Kontext des Recherche-Chats, Stichworte im Rückblick, [Auswahl-Chip-Reihe](listen-tabellen.md#auswahl-chip-reihe-mehrfachauswahl-vor-einer-vergleichsansicht) |

- Aktiv sieht aus wie das gewählte Segment im `.seg-toggle`; `:disabled` dimmt (Deckel einer Mehrfachauswahl).
- Verweise auf Buch-Objekte sind **keine** Chips, sondern `x-entity-ref`.
- Eine Feature-Klasse daneben trägt nur Layout oder einen Zustand (`.chip.figur-schule-rep--ungueltig`), nie die Chip-Optik.
- Gegated: [chip-single-place.test.mjs](../../tests/unit/chip-single-place.test.mjs).

**Severity-Tags** [public/css/entities/entity-list.css:143](../../public/css/entities/entity-list.css#L143):
- `.severity-tag--kritisch` / `--stark` / `--mittel` / `--schwach` / `--niedrig`
- Verwendet für Lektorats-/Kontinuitäts-Schweregrade.
- **Weiche Tönung** derselben Zuordnung für Plaketten, die inline in einer Karte sitzen: `.severity-soft--kritisch` / `--mittel` / `--niedrig` (getönte Fläche + Rand, Schrift im `-text`-Ton; Konsument: Zeit-Befund am Plot-Beat). Kein Feature definiert die Stufen-Farben selbst.
- **Szenenwertung stark/mittel/schwach** (Punkte, Balken-Segmente, Legenden) liest immer `--color-stark` / `--color-mittel` / `--color-schwach` — nie `--color-success`/`-warn`/`-err`: das sind Status-Töne, keine Wertungs-Skala.

**Bearbeitungsstand-Plakette** (`.badge--redaktion-<stufe>`, `.badge--edit-none`, `.badge--edit-stale` in [public/css/components/edit-status-badge.css](../../public/css/components/edit-status-badge.css)):
- Zeigt die Stufe eines Abschnitts (Buchorganizer, Notebook-Kopf, Kapitelbewertung, Bucheditor); Klasse aus `editStatusBadgeClass` ([edit-status.js](../../public/js/book/tree/edit-status.js)).
- **Feste Palette-Farbe je Rang**, beide Ketten gleich: 0 grau → 1 amber → 2 blau → 3 grün (Rang 2/3 halbfett). Nicht `--card-accent` — dieselbe Stufe sieht in jeder Karte gleich aus. Bauform wie `.palette-badge`, Schrift mit 55 % Hue (≥ 4.5:1 Light + Dark).
- `--edit-none` gestrichelt und gedämpft (keine Stufe), `--edit-stale` additiver gestrichelter Warn-Rahmen (Stufe bleibt ablesbar).

**Umfangsangabe** (`.size-text`, `--warn`/`--err` nach Token-Schwelle; Leer-Zustand `.tok-empty` in [public/css/tokens-est.css](../../public/css/tokens-est.css)):
- Jeder Umfang eines Abschnitts oder Kapitels (Zeichen, Wörter, Normseiten, Tokens, Zahl der Abschnitte/Unterkapitel) ist gedämpfter Text ohne Fläche, mehrere trennt ein Komma aus dem CSS: Seitenbaum, Notebook-Kopf, Kapitelbewertung, Buchorganizer, Revisionsansicht.
- **Why:** der Name führt. Eine Fläche oder ein Rahmen heisst Zustand oder klickbar (Kommentare, Ideen, Recherche), nie blosse Grösse.
- **Beschriftung ausschliesslich ueber `charBadge(chars)`** (Root-Methode, [public/js/app/app-ui.js](../../public/js/app/app-ui.js), pure Funktion `charBadgeLabel` in [public/js/utils/format.js](../../public/js/utils/format.js)). Unter 1000 die genaue Zahl, darueber auf Tausender gerundet mit Tilde.
- **Die Einheit kommt aus der i18n** (`bookstats.unit.z` — de „Z", en „c"), nie als Literal im Template. Sonst steht in der englischen UI die Σ-Zeile auf „c" und die Angaben darunter auf „Z".

**Hue-getriebener Badge** (`.palette-badge` in [public/css/layout/utilities.css](../../public/css/layout/utilities.css)):
- Basis-Pattern für alle farb-codierten Badges (Sozialschicht, Präsenz, Figurentyp).
- Konsumenten setzen lokal `--badge-hue: var(--palette-xxx);` — Hintergrund und Text werden via `color-mix()` aus Hue + Surface/Text abgeleitet (Theme-aware).
- Beispiel: `<span class="palette-badge" style="--badge-hue: var(--palette-green)">Mittelschicht</span>` oder eigene Modifier-Klassen wie `.figur-schicht-mittelschicht { --badge-hue: var(--palette-green); }`.

---

## Entitäts-Referenz

**Jeder Verweis auf ein Buch-Objekt** — Kapitel, Seite, Figur, Werkstatt-Figur (Entwurf), Schauplatz, Szene, Ereignis, Motiv, Beat, Handlungsstrang, Recherche-Fundstück, Idee, Quelle — ist **eine** Komponente: `x-entity-ref` ([public/js/entity-ref.js](../../public/js/entity-ref.js), CSS [public/css/components/entity-ref.css](../../public/css/components/entity-ref.css)). Kein `.tag`, kein eigenes Kapitel-Badge, kein karteneigener `*-chip` für Verweise.

```html
<!-- klickbar: springt zum Objekt -->
<button type="button" class="entity-ref" x-entity-ref="{ type: 'figur', id: f.id }"></button>
<!-- nur Name bekannt (Analyse-Listen) -->
<button type="button" class="entity-ref" x-entity-ref="{ type: 'kapitel', name: k }"></button>
<!-- Reihe -->
<span class="entity-refs entity-refs--collapse-mobile">… <span class="entity-ref-more">+3</span></span>
<!-- mit Entfernen (Editierfeld, Verknüpfung lösen) -->
<span class="entity-ref-group">
  <button type="button" class="entity-ref" x-entity-ref="{ type: 'ort', id: o.id, label: o.name }"></button>
  <button type="button" class="entity-ref-remove" @click="…" :data-tip="$app.t('…')" :aria-label="$app.t('…')"><svg class="icon" aria-hidden="true"><use href="/icons.svg#x"/></svg></button>
</span>
```

- **Element leer lassen.** Die Direktive schreibt Typ-Präfix (`entityRef.kind.<typ>`) + Label hinein und setzt `entity-ref--<typ>` (Farbakzent am linken Rand + Präfix, aus den `--card-accent-*`-Hues). Typ ist an Text **und** Farbe erkennbar.
- **Label-Regeln liegen in `TYPES`**, nicht im Template: Figur = Kurzname nur bei mehrteiligem Namen, sonst Name (SSoT `figurAnzeigeName` in [book/figur-name.js](../../public/js/book/figur-name.js), gilt für jede kurze Figurenanzeige; voller Name als Tooltip), Abschnitt mit Tooltip „Kapitel › Abschnitt", Ort/Szene aus dem Katalog. Typen ohne Frontend-Katalog (Werkstatt-Figur, Motiv, Beat, Recherche, Idee, Quelle) bekommen `label` vom Aufrufer.
- **Sprungziel liegt in `TYPES`**: Kapitel → **immer Kapitelbewertung** (`openChapterById`; erste Seite nur, wo das Buch keine Kapitelbewertung hat), Seite → Editor, Figur/Ort/Szene/Ereignis/Song → Katalog-Karte, Werkstatt-Figur → Figuren-Werkstatt, Motiv → Motiv-Werkstatt, Beat/Strang → Plot, Recherche/Quelle/Idee → Hash-Router. Kein `@click` am Element; ein Klick stoppt die Propagation (Referenzen sitzen oft in klickbaren Zeilen).
- **Hover-Vorschau** für Typen mit Frontend-Katalog — Kapitel, Seite, Figur, Ort, Szene: Überfahren (ca. 450 ms) oder Tastatur-Fokus öffnet ein Popover mit Kontext aus den geladenen Katalogen, ohne Fetch. Inhalt je Typ in [public/js/entity-ref-preview.js](../../public/js/entity-ref-preview.js) (`PREVIEW_BUILDERS`): Figur = voller Name, Typ/Beruf, Beschreibung, Rolle, Kapitel, Erste Erwähnung, Eigenschaften; Ort = Typ/Land, Beschreibung, Stimmung, Kapitel, Figuren; Szene = Kapitel › Seite + Wertung, Kommentar, Figuren, Orte; Kapitel = Elternkapitel, Textanfang, Umfang, Seiten, Szenen, Figuren nach Häufigkeit dort; Seite = Kapitel, Textauszug (`preview_text`), Umfang, Lektorat-Stand, Szenen und deren Figuren. Leere Felder fallen weg. Layer: [public/js/entity-ref-popover.js](../../public/js/entity-ref-popover.js) — **ein** geteiltes Element, reine Anzeige (`pointer-events: none`, Klick bleibt der Sprung), kein Popover auf Touch, Ebene per `mountInTopLayer`, Position per `computePopoverPos` mit gemessener Grösse. Wo eine Vorschau existiert, entfällt der `data-tip`-Tooltip. Neuer Typ mit Vorschau → Builder in `PREVIEW_BUILDERS`, sonst nichts.
- **Optionen:** `static: true` (nur Anzeige), `preview: false` (keine Hover-Vorschau, z.B. wo die Zeile das Objekt schon ausbreitet), `inherited: true` (abgeleitet, Plot-Vererbung → Zusatz „· Strang“ im Badge + gestrichelter Rand; `title` nennt die Herkunft und steht bei Typen mit Vorschau als erste Meta-Zeile im Popover), `count: n` (Zusatz „×n" ab 2), `title` (Tooltip übersteuern), `onOpen: () => …` (eigene Aktion statt Navigation — nur, wenn der Klick bewusst etwas anderes tut, z.B. einen Filter setzen), `kapitel` (bei `seite` ohne ID: Kapitelname zur Auflösung), `snippet` (bei `seite`: Textstelle, an die der Sprung im Abschnitt scrollt und die er hervorhebt — `gotoPageById(id, { snippet })`, [book/passage-highlight.js](../../public/js/book/passage-highlight.js); wo ein Verweis aus einer Fundstelle stammt, gehört sie mit), `loose: true` (bei `snippet`: aus Token gebaut statt aus dem Text ausgeschnitten — Satzzeichen zwischen den Wörtern, „ss" für „ß", Apostroph-/Bindestrich-Varianten werden toleriert; nur die Wortschatz-Karte, [docs/wortschatz.md](../wortschatz.md#anzeigeform)).
- **Lange Titel:** ein Chip ist einzeilig mit Ellipsis; der volle Titel steht im Popover bzw. `title`-Tooltip, und wo beides fehlt (Typen ohne Katalog), setzt die Direktive beim Überfahren einen Tooltip mit dem Label — nur, wenn es tatsächlich abgeschnitten ist. Reihen mit frei getexteten Titeln beliebiger Länge (Beats in den Plot-Rückverweisen) tragen `entity-refs--wrap` — dort bricht der Chip um. Die Reihe selbst hat `min-width: 0`, darf also in jeder Flex-Zeile schrumpfen; nie eine Referenz-Reihe in einen Container setzen, der das wieder aufhebt.
- **Nicht auflösbar** (Name ohne Treffer, gelöschtes Objekt) → `entity-ref--unresolved`, abgeschaltet, Rohtext als Label. Ein Klick endet nie im Nichts.
- **Englische Verknüpfungs-Kinds** (`figure`, `chapter`, `location`, `thread` … aus `research_links`/`idea_links`) direkt als `type` durchreichen — `KIND_ALIASES` bildet sie ab.
- **Typ-Präfix weglassen** (`entity-refs--labeled` an Reihe oder Tabellenzelle), wo der Typ schon danebensteht: Zeilen-Label «Figuren:», Tabellenspalte «Kapitel». Der Farbrand bleibt.
- **Keine Referenz** ist ein Wert ohne Objekt dahinter (erzählte Zeit, Tag, Status, Typ-Badge eines Eintrags) — der bleibt `.tag`/`.badge`. Manuskript-Marker (`span.cite`, `span.xref`) und Editor-Hervorhebungen sind eigene SSoTs, keine `entity-ref`.

---

## Personen-Chip

**Jede Anzeige einer Person** (Initialen-Bubble + Name, z.B. «wer hat diese Version gespeichert») ist `<span x-user-chip="email"></span>` ([public/js/user-chip.js](../../public/js/user-chip.js), CSS [components/user-chip.css](../../public/css/components/user-chip.css)). Element leer lassen; die Direktive setzt `.user-chip`, `--self` für den angemeldeten User, die E-Mail als Tooltip, die Avatar-Farbe (`userAvatarHue`) und den Namen («Du»/«You» für sich selbst, sonst `userDisplayName`). Ohne E-Mail bleibt das Element verborgen. Der Name erscheint nur in geteilten Büchern: der Konsument setzt `x-show="$app.bookSharedFlags?.[$store.nav.selectedBookId]"` am Chip oder am Elternelement (gegated). Feature-CSS darf den Chip in seiner Zeile anordnen (`flex`, Abstand), nie seine Innenteile stylen.

Konsumenten: Revisionszeile, Revisions-Viewer, Fassungen-Tabelle, Ablage. Präsenz-Pips (`.presence-pip`), Kommentar-Avatare und das Teilen-Menü sind eigene Bausteine ohne Namen und gehören nicht dazu. Gegated: [user-chip-single-place.test.mjs](../../tests/unit/user-chip-single-place.test.mjs).

---

## Stand der Analyse

**Jeder «Stand» einer Karte aus der Komplettanalyse** ist `<div x-analysis-stand="!cardLoading && $store.jobs.analysisStand.orte"></div>` ([public/js/analysis-stand.js](../../public/js/analysis-stand.js)), Element leer, in der `.card-header-titlebar` unter dem Titel; in einem Abschnittskopf innerhalb der Karte `x-analysis-stand.inline`. Die Direktive setzt `.card-subline`, den Text («Stand: heute, 14:41», ab einer Woche mit vollem Datum) und den Tooltip (genaue Zeit, Modell, «nur Änderungen»). Ohne Stand bleibt das Element verborgen.

Gezeigt wird, wann die KI den Bereich zuletzt vollständig ausgewertet hat, nie das `updated_at` der Einträge: das setzt jede Handänderung. Quelle: [docs/komplett.md](../komplett/delta.md#stand-je-bereich). Kopfzeile und Status-Panel zeigen den letzten **Lauf** und gehören nicht dazu. Gegated: [analysis-stand-single-place.test.mjs](../../tests/unit/analysis-stand-single-place.test.mjs).

---

## Mitschreibende im Abschnitt

**Jede Anzeige «wer ausser mir bearbeitet gerade diesen Abschnitt»** ist `<span x-page-copresence="pageId"></span>` ([public/js/page-copresence.js](../../public/js/page-copresence.js), CSS [components/page-copresence.css](../../public/css/components/page-copresence.css)). Element leer lassen; die Direktive liest `$store.collab.livePresenceByPage`, zählt andere User je Konto einmal (eigene Zweitgeräte meldet der Multi-Device-Banner des Notebooks) und schreibt bis zu drei `.presence-pip` (Optik der Abschnittsliste) plus «Anna schreibt hier mit» / «Anna und Ben schreiben hier mit» / «3 Personen schreiben hier mit» (`presence.coedit.*`, Anzahl über `tn`). Ohne Mitschreibende bleibt das Element verborgen. Wer nur wissen muss, ob jemand mitschreibt, fragt `hasCoEditors(pageId)` (Co-Edit-Takt des Notebook-Autosaves) statt die Presence-Rows selbst zu filtern.

Konsumenten: Notebook-Kopf (`editor-notebook.html`), Bucheditor-Abschnittskopf (`book-editor.html`). Die Ankunft eines Mitschreibenden meldet weiter der Collab-Toast. Gegated: [page-copresence-single-place.test.mjs](../../tests/unit/page-copresence-single-place.test.mjs).

---

## URL als Link-Text (`.url-short`)

**Use:** Jeder Link, dessen sichtbarer Text eine URL ist (kein Label vorhanden): Recherche-Fundstücke, Speicher-Vorschläge und Quellenliste im Recherche-Chat, Werkzeug-Verlauf der agentischen Chats, nackte URLs in Chat-Antworten (Markdown-Linkify).

**Markup:**
```html
<a :href="u.url" target="_blank" rel="noopener noreferrer" :data-tip="u.url">
  <span class="url-short" x-text="urlText(u)"></span>
</a>
```

**Klassen** [components/url-short.css](../../public/css/components/url-short.css):
- `.url-short` — einzeilig, `max-width: 100%`, Ellipse; am Element, das den Text trägt.

**Regeln:**
- **Zwei Kürzungen, zwei Orte.** Inhaltlich kürzt [utils/url-display.js](../../public/js/utils/url-display.js): `shortUrl(url)` → `host/…/letztes-stück` (ohne Schema, `www.`, Query, Fragment; überlanges Endstück mittig gekürzt), `linkText(label, url)` → Label oder Kurzform, `urlHost(url)`. Geometrisch kürzt `.url-short` auf die verfügbare Breite (schmale Leiste, Mobile). Kein Viewport-Sonderfall im JS.
- **Volle URL bleibt erreichbar:** immer im `href`, und als `data-tip` am Link.
- **Kein `word-break: break-all`** an URLs — es reisst den Link an beliebiger Stelle in einen mehrzeiligen Block. In einer Flex-Zeile neben Aktionen braucht der Link `min-width: 0` (bringt `.url-short` mit), damit er statt der Aktionen schrumpft.
- Benannte Markdown-Links `[Text](../../url)` bleiben, wie das Modell sie schrieb.

**Beispiele:** [recherche-item-urls.html](../../public/partials/recherche-item-urls.html), [recherche-chat.html](../../public/partials/recherche-chat.html), [chat/tool-log.js](../../public/js/chat/tool-log.js), [utils/markdown.js](../../public/js/utils/markdown.js)#`_shortenBareLinks`

---

## Presence-Pip (Live-Co-Editing-Marker)

**Use:** Initialen-Bubble neben einem Seitennamen (Seitenbaum) oder im Editor-Header, sobald ein anderer User dieselbe Seite gerade editiert (Heartbeat <90s). Multi-Device: derselbe User auf einem anderen Geräten erscheint mit Modifier `--self` (gestrichelte Border, leicht muted) statt mit fremder Akzentfarbe.

**Klassen** (CSS in [public/css/page/page-list.css](../../public/css/page/page-list.css)):
- `.presence-pip` — Basis-Initialen-Bubble, 16px hoch und mindestens so breit; wächst mit zwei Initialen, die nie umbrechen. Pro-User-Hue via `--avatar-hue`-Custom-Prop (Setter im Konsumenten-Markup).
- `.presence-pips` — Gruppe aller Pips einer Zeile (ein Pip je Gerät). Bricht um, Breite auf vier quadratische Pips begrenzt (mit zwei Initialen sind es zwei bis drei je Zeile): viele Geräte dürfen die Zeile nie über den Seitenbaum bzw. das Fenster hinausschieben, und der Name behält seinen Platz. Pips nie einzeln als direkte Kinder der Namenszeile.
- Farbe aller Initialen-Pips (`.presence-pip`, `.user-chip__avatar`, `.comment-rail__avatar`, `.book-share-avatar`): `hsl(var(--avatar-hue, 220) var(--avatar-bg-sl))` / `--avatar-fg-sl` / `--avatar-border-sl` — Sättigung+Helligkeit je Theme aus [tokens/colors.css](../../public/css/tokens/colors.css) (Share-Reader: [share/theme.css](../../public/css/share/theme.css)). Kein eigener Dark-Block im Konsumenten: das Theme hängt an `data-theme`, nicht an `prefers-color-scheme`.
- `.presence-pip--self` — Eigener User, anderes Gerät. Gestrichelte Border + opacity 0.85.

**Markup:**
```html
<span class="presence-pips" x-show="presenceFor(page.id).length">
  <template x-for="p in presenceFor(page.id)" :key="p.device_id || p.user_email">
    <span class="presence-pip"
          :class="{ 'presence-pip--self': p.is_self }"
          :style="`--avatar-hue: ${userAvatarHue(p.user_email)}`"
          :data-tip="p.is_self
            ? t('presence.self.editing', { device: p.device_label })
            : t('collab.presence.editing', { user: p.user_display_name })"
          x-text="userInitials(p.user_email)"></span>
  </template>
</span>
```

**Banner-Variante (Editor-Header):** `.editor-presence-banner` mit Modifier `--self` (muted-Hue, in [public/css/editor/shared/editor-chrome.css](../../public/css/editor/shared/editor-chrome.css)).

**Daten-Quelle:** `presenceFor(pageId)` ([public/js/app/app-collab.js](../../public/js/app/app-collab.js)). Server-Filter dropt nur die eigene aktuelle Session — eigene andere Geräte bleiben mit `is_self: true` in der Liste.

---
