# Aktionsmenü, Picker, Wort-Popover

Teil von [DESIGN.md](../../DESIGN.md).

## Was neben dem Klick schliesst

Ein neues Aufklapp-Element nimmt eine vorhandene Mechanik, statt «Klick daneben» selbst zu bauen: Aktionen → [Context-Menu](#context-menu-aktionsmenü), Auswahl an einem Element → [Picker-Popover](#picker-popover-picker-popover), Wert im Formular → `combobox`, Textstelle im Editor → [Wort-Popover](#wort-popover-word-popover), blockierend → `modal()`. **Why:** jede eigene Fassung löst Esc, Fokus, Vollbild und getauschte Elemente neu und anders. Bestehende eigene Fassungen stehen mit Grund im Gate; die Liste wächst nur mit einem Grund, den keine Mechanik abdeckt. Inline-Bearbeiten (`$editOutside`) ist kein Aufklapp-Element.

Gegated: [outside-click-single-place.test.mjs](../../tests/unit/outside-click-single-place.test.mjs).

## Context-Menu (Aktionsmenü)

**Use:** sekundäre Aktionen eines Elements bzw. einer Ansicht — ein Klick auf einen Eintrag löst aus. **Ein** Markup-Vokabular ([context-menu.css](../../public/css/components/context-menu.css)), **zwei** Mechaniken, sonst keine:

| Mechanik | Wann | Geöffnet per | Code |
|---|---|---|---|
| **Am Knopf verankert** — `Alpine.data('menu')` | Kopfbereich einer Karte/Ansicht, **nicht** in einem klippenden Container; es gibt kein Element, auf das man rechtsklicken würde (Seiten-Aktionen, Kapitelbewertung, Figur-Werkstatt-Kopf, Notebook-Toolbar) | ⋯-Knopf | [menu.js](../../public/js/menu.js) |
| **Teleportiert** — `actionMenuState()`/`actionMenuMethods` | Aktionen **eines Listen-/Board-/Graph-Elements** (Idee, Fundstück, Plot-Strang, Baum-Eintrag, Mindmap- und Motiv-Knoten) — die Liste scrollt/klippt, und dasselbe Element soll per Rechtsklick und Long-Press dasselbe Menü zeigen | ⋯-Knopf **und** Rechtsklick **und** Long-Press | [action-menu.js](../../public/js/action-menu.js) |

### Markup-Vokabular (Pflicht für jedes Menü)
- **Trigger** ist ein Icon-Button `more-horizontal` (`.icon-btn icon-btn--ghost`), nie ein `⋯`/`≡`/`▾`-Glyph. `aria-haspopup="menu"` + `aria-expanded` + `data-tip`/`aria-label` Pflicht.
- **Jeder Eintrag** ist `.context-menu-item.context-menu-item--icon` mit **führendem** `<svg class="icon"><use…></svg>` + `<span>`-Label (Reihenfolge: Icon, Label, optional `.count-badge` oder das Tastenkürzel als `.context-menu-kbd` rechts), `role="menuitem"` (Stufen-Auswahl: `menuitemradio` + `aria-checked`). Kein nackter Text-Eintrag.
- **Neben-Aktion einer Zeile** (z.B. Auge «in diesem Abschnitt ausblenden»): `<div class="context-menu-row" role="none">` mit dem Eintrag und rechts einem `.icon-btn.icon-btn--ghost` (`role="menuitem"`, `data-tip` + `aria-label`, `@click.stop` lässt das Menü offen). Nie ein Knopf im Knopf. Beispiel: [editor-page-toolbar-style.html](../../public/partials/editor-page-toolbar-style.html).
- **Kategorien** trennt `<div class="context-menu-sep" role="separator">` (z. B. Inhalt ↔ Status ↔ Dateien ↔ Löschen; „Teilen" ist eine eigene Kategorie). Ein `x-show` am Trenner trägt dieselbe Bedingung wie der Eintrag, den er einleitet.
- **Titel — wann einer steht:**
  - *Menü an einem Element* (teleportiert): **immer** zuoberst `.context-menu-header` mit dem Namen des Elements (Titel, Name, Ideentext; «Zeile 3» im Tabellen-Dialog), auf zwei Zeilen gekürzt. **Why:** bei Rechtsklick und Long-Press sagt nur er, worauf die Einträge wirken. Ohne Element (leere Fläche im Motiv-Graph) keiner.
  - *Menü am Knopf* (`menu()`): **keiner** — er wiederholte nur den Knopf.
  - *Wert-Menü* (der Auslöser zeigt einen Wert statt seiner Funktion: Bearbeitungsstand, Inhalt einer Leiste am Titel, Recherche-Status, Beziehungstyp): der Titel nennt, **was** gewählt wird.
  - *Gruppen-Köpfe:* trägt eine Gruppe eine Beschriftung, dann alle, ausser reinen Aktionsblöcken («Bearbeiten», «Löschen»). Mitten im Menü mit `.context-menu-header--inline`, nach einem Trenner.
  - Gegated: [context-menu-title.test.mjs](../../tests/unit/context-menu-title.test.mjs).
- **Destruktiv** = zusätzlich `.context-menu-item--danger` (Icon `trash`). **Aktiv** (zugehörige Karte offen, aktuelle Stufe) = `.context-menu-item--on`.
- Lange Menüs scrollen intern (`max-height` an `.context-menu`) statt aus dem Viewport zu ragen.
- Konsumenten-Marker-Klasse neben `.context-menu` erlaubt (`.pagetree-context-menu`, `.research-item-menu`) — **ohne** eigenes Styling.
- Gegated: [context-menu-icons.test.mjs](../../tests/unit/context-menu-icons.test.mjs) (Icon je Eintrag, Icon-Button als Trigger).

### Dropdown-/Aktions-Menü am Knopf (`menu()`)

Das Primitiv besitzt den Open-State und kapselt Toggle, Klick daneben, Esc und das Schliessen nach einem Eintrag. Kein handverdrahtetes `menuOpen`-Boolean, kein `@click.outside`/`@keydown.escape.window`, kein `; menuOpen = false` je Eintrag.

```html
<span class="action-overflow" x-data="menu()">
  <button type="button" class="icon-btn icon-btn--ghost" x-bind="trigger" :class="{ 'is-active': open }"
          aria-haspopup="menu" :data-tip="t('…')" :aria-label="t('…')">
    <svg class="icon" aria-hidden="true"><use href="/icons.svg#more-horizontal"/></svg>
  </button>
  <div class="context-menu context-menu--dropdown" x-bind="panel" x-cloak>
    <button type="button" class="context-menu-item context-menu-item--icon" role="menuitem" @click="action()">
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#pencil"/></svg>
      <span x-text="t('…')"></span>
    </button>
  </div>
</span>
```
- `x-bind="trigger"` am Knopf, `x-bind="panel"` am Popover (`x-cloak` selbst setzen). `init()` setzt `.menu-anchor` (`position: relative`); `.action-overflow` darf bleiben.
- Ein Eintrag, der einen Picker am Knopf öffnet, hält den Klick an und schliesst selbst: `@click.stop="startX($el.closest('.action-overflow').querySelector('button')); close()"` — sonst schlösse derselbe Klick den frischen Picker per `click.outside`.
- Schalter-Einträge (`role="menuitemcheckbox"` + `aria-checked`, Icon `check`/`square`) halten den Klick an (`@click.stop`): das Menü bleibt für den nächsten Schalter offen. Referenz: [view-menu.html](../../public/partials/view-menu.html). Nennt der Text, was der Klick tut («Archivieren» / «Aus dem Archiv holen»), ist es ein gewöhnliches `menuitem` ohne Häkchen: beides zusammen widerspräche sich.
- **Tastatur beider Mechaniken** kommt aus [menu-keys.js](../../public/js/menu-keys.js): Pfeile, Pos1/Ende, Esc, Tab; danach steht der Fokus (und im Editor der Cursor) wieder dort, wo er vor dem Öffnen war, ausser der Eintrag hat ihn selbst weitergegeben. Ein Menü ohne Eintrag schliesst sofort. In Textfeldern bleibt das native Kontextmenü.
- Voraussetzung: kein `transform`/`contain`/`will-change`/`overflow` bis zur Karte (sonst Containing-Block-/Clip-Falle → teleportierte Mechanik).
- Referenz: [kapitelreview.html](../../public/partials/kapitelreview.html), [editor-page-actions.html](../../public/partials/editor-page-actions.html).

### Ansichts-Menü (Filterleiste)

Schalter des **Arbeitsmodus** einer Liste/eines Boards — Archiv einblenden, Erledigtes oder Verworfenes ein-/ausblenden, kompakte Dichte — stehen gesammelt hinter dem Knopf **«Ansicht»** am Ende der `.filter-bar`, vor `.filter-count`. Die Leiste bleibt den häufig benutzten Filtern (Suche, Kapitel, Figur …); die Zahl am Knopf sagt, wie viele Schalter von der Grundansicht abweichen — ein ausgeblendeter Zustand wäre im geschlossenen Menü sonst unsichtbar.

**Ein Markup, die Karte liefert nur Daten.** Partial [view-menu.html](../../public/partials/view-menu.html) (per `<!-- @include view-menu -->` in die Leiste), Verhalten [view-menu.js](../../public/js/view-menu.js) (`viewMenu()` = `menu()` + Zählung), CSS [components/view-menu.css](../../public/css/components/view-menu.css). Die Karte implementiert `viewMenuSpec()`:

```js
viewMenuSpec() {
  const t = (k, p) => window.__app.t(k, p);
  return {
    tip: t('recherche.view.tip'),            // was drinsteckt, ggf. «pro Buch gemerkt»
    items: [
      { kind: 'toggle', key: 'archived', on: this.showArchived, label: t('recherche.filter.showArchived', { n }),
        toggle: () => { this.showArchived = !this.showArchived; this.applyFilters(); } },
    ],
  };
}
```

- **Eintragsarten:** `toggle` (`on`, `toggle()`, optional `base`, `disabled`, `tip`, `counts`), `header` (Gruppen-Kopf mitten im Menü), `sep`, `hint` (Erklärsatz unter einer Gruppe). Jeder Eintrag trägt einen stabilen `key`.
- **Zählung:** ein Schalter zählt, wenn `on` vom Grundzustand `base` (Standard `false`) abweicht. Was von Haus aus an ist (z.B. «Erledigte ausblenden»), trägt `base: true`. Ein Schalter, der nicht zählen soll, trägt `counts: false`.
- **Keine Einstellungen im Ansichts-Menü der Filterleiste:** was für alle im Buch gilt oder KI-Läufe auslöst, steht in den Bucheinstellungen bzw. in «Profil & Einstellungen» (Ideen-Board: Stufen und Auto-Erledigt-Check).
- **Nur Angebotenes listen:** ein Schalter, der gerade nichts bewirkt (Archiv ohne Archiviertes), fehlt in `items`; ein eingeschalteter bleibt stehen, sonst liesse er sich nicht abschalten. Ohne Einträge fällt der Knopf ganz weg.
- **Wortlaut:** «<Was> einblenden ({n})» bzw. «<Was> ausblenden» (EN «Show …»/«Hide …»), nie «zeigen»/«anzeigen»; `n` = wie viele Einträge der Schalter zurückholt. Der `tip` sagt, wo die Wahl gemerkt wird.
- **Icon `eye`** am Knopf, gleich wie im «Ansicht»-Menü der Notebook-Seiten-Toolbar ([editor-page-toolbar-view.html](../../public/partials/editor-page-toolbar-view.html)). `list-filter` steht für einen Filter, nicht für die Ansicht. Die Einträge des Notebook-Menüs (Zoom, Breite, Steuerzeichen, Figuren und Orte) wirken auf Fliesstext und gehören in kein Board-Menü.
- **Labels über `window.__app.t`** (reaktiv auf die UI-Sprache), nicht `tRaw`.
- Schalter halten das Menü offen (`.stop` im Partial).

Konsumenten: Plot-Werkstatt ([board-ui.js](../../public/js/book/plot/board-ui.js)), Ideen-Board ([ideen-board/view-menu.js](../../public/js/book/ideen-board/view-menu.js)), Recherche ([recherche/board.js](../../public/js/book/recherche/board.js)), Quellen ([sources/manage.js](../../public/js/sources/manage.js)), Kontinuität ([kontinuitaet-view.js](../../public/js/book/kontinuitaet-view.js)), Fehler-Heatmap ([fehler-heatmap.js](../../public/js/book/fehler-heatmap.js)), Szenen, Musik und Buchfakten («Nach Kapitel gruppieren»). **Nicht** hierher: Filter, die die Liste auf einen Wert einschränken (Status-Tabs, Combobox) — die bleiben sichtbar in der Leiste; ebenso ein Umschalter zwischen zwei Darstellungen (Raster/Liste, `.seg-toggle`). Gegated: [view-menu-single-place.test.mjs](../../tests/unit/view-menu-single-place.test.mjs), [view-menu-consistency.test.mjs](../../tests/unit/view-menu-consistency.test.mjs).

### Aktionsmenü teleportiert (⋯, Rechtsklick, Long-Press)

**Eine Instanz je Karte** ausserhalb der Liste. Der Knopf toggelt (mit Doppelklick-Frist), Rechtsklick und Long-Press öffnen an Maus bzw. Finger; Tastatur (Kontextmenü-Taste, Umschalt+F10) verankert am Element. Geschätzt im ersten Frame, danach gemessen (Flip nach oben am Knopf, Klemmen am Viewport an der Maus). Schliesst bei Klick daneben, Esc (Fokus zurück; ein nativer `<dialog>` darunter bleibt offen), Tab, Resize, einem Scroll, der den Anker bewegt, nach einem Eintrag und bei `closeOn`-Events. Lädt die Liste darunter neu, bestimmt `recheck: { on, target }` das Ziel neu: es gibt es noch → das Menü bleibt mit frischem Stand stehen, sonst schliesst es. Im Native-Vollbild bzw. offenen `<dialog>` hängt es sich zur Anzeigezeit in den sichtbaren Host — und von dort zurück, wenn es das nächste Mal ausserhalb aufgeht.

```js
// Karte
...actionMenuState(),            // actionMenuKey, actionMenuTarget, actionMenuPos
...actionMenuMethods,            // openActionMenu, closeActionMenu, isActionMenuOpen, actionMenuAnchor, actionMenuPanel
destroy() { this.closeActionMenu(); … }
// Feature-Wrapper (Ziel = ID, nicht das Objekt — das Menü löst es live auf)
openMenu(ev, idee) { this.openActionMenu(ev, `idee:${idee.id}`, idee.id); },
menuOpenIdee() { return this.ideen.find(i => i.id === this.actionMenuTarget) || null; },
```
```html
<div class="idee-item" @contextmenu="openMenu($event, idee)" x-long-press>
  <button type="button" class="icon-btn icon-btn--ghost" @click="openMenu($event, idee)"
          aria-haspopup="menu" :aria-expanded="isActionMenuOpen('idee:' + idee.id)" …>…more-horizontal…</button>
</div>
<template x-teleport="body">   <!-- Vollbild-Karte: x-teleport=".card--plot" usw. -->
  <div class="context-menu" x-ref="actionMenu" x-bind="actionMenuPanel()" x-cloak>
    <template x-if="menuOpenIdee()"><div>
      <button type="button" role="menuitem" class="context-menu-item context-menu-item--icon"
              @click="startEditIdee(menuOpenIdee())">…</button>
    </div></template>
  </div>
</template>
```
- **Ein Weg, drei Auslöser:** jedes Element mit `@contextmenu` trägt `x-long-press` daneben. Die Direktive löst nach dem Halten am Element unter dem Finger ein `contextmenu`-Event aus — derselbe Handler bedient Maus und Touch (auch per `addEventListener` gebundene wie Mindmap und vis-network). Hat das Element zusätzlich einen ⋯-Knopf, öffnet der dasselbe Menü mit demselben Schlüssel.
- **Einträge brauchen weder `.stop` noch ein eigenes Schliessen** — `actionMenuPanel()` schliesst nach dem Eintrag und hält den Klick am Menü an (ein Eintrag, der ein Inline-Formular oder einen Picker mit `@click.outside` öffnet, bliebe sonst nicht offen). Ein Datei-Upload ist ein gewöhnlicher Eintrag, der ein verstecktes `<input type="file">` **ausserhalb** des Menüs auslöst ([recherche-item-menu.html](../../public/partials/recherche-item-menu.html)#`pickMenuFile`).
- **Menü-Ziel sichtbar:** per Rechtsklick/Long-Press trägt das Element mit `@contextmenu`, solange das Menü offen ist, `data-menu-target` (Fokus-Ring + Hover-Tönung, [context-menu.css](../../public/css/components/context-menu.css)) — wie in jedem Datei-/Baum-Kontextmenü sieht man, worauf die Einträge wirken; die Auswahl bleibt, wo sie ist. Zeichenflächen (Graph, Mindmap, Karte) öffnen mit `{ mark: false }`: der Handler hängt dort am ganzen Canvas. Am ⋯-Knopf zeigt `aria-expanded`.
- **Picker aus dem Menü** verankern an `actionMenuAnchor()` (Knopf bzw. Zeile, auf einer Zeichenfläche der Klickpunkt) — der Eintrag verschwindet mit dem Menü.
- **Ziel als ID bzw. `{ ctx, id }`**, aufgelöst über eine Methode (`menuOpenIdee()`, `threadMenuLane()`, `itemMenuItems()`); ein Menü für mehrere Kontexte derselben Karte (Recherche: Listenzeile, Board-Karte) unterscheidet über den Schlüssel `ctx:id`.
- Das Element mit `@contextmenu` filtert selbst, wann kein Menü kommt (`if (!busy && editingId !== idee.id) …`) — im Bearbeiten-Modus bleibt der native Rechtsklick des Textfelds.
- Konsumenten: Seitenbaum ([tree-context-menu.js](../../public/js/book/tree-context-menu.js), im Root), Ideen-Karte, Ideen-Board (Raster + Liste, [ideen-board-menu.html](../../public/partials/ideen-board-menu.html)), Recherche ([recherche-item-menu.html](../../public/partials/recherche-item-menu.html)), Plot-Werkstatt (Beat, Akt, Strang: [plot-actions-menu.html](../../public/partials/plot-actions-menu.html)), Motiv-Werkstatt (Graph + Baum), Figur-Mindmap, Titel-Werkstatt-Varianten, die Kataloge Figuren, Schauplätze, Szenen, Ereignisse, Welt-Fakten, Quellen (`<karte>-menu.html`), Einreichungen, Fassungen, Meine Bücher, Buchorganizer (Kapitel- und Abschnittszeile, [organizer-menu.html](../../public/partials/organizer-menu.html)), Freigabe-Links. **Zweite Ansicht derselben Entität öffnet dasselbe Menü, kein eigenes:** Seitenbaum-Menü auch an «Zuletzt bearbeitet» der Buchübersicht und an Kapitel-/Abschnittsköpfen des Bucheditors (`openPageContextMenu`/`openChapterContextMenu`), Figuren-Menü am Graph-Knoten, Schauplatz-Menü am Karten-Marker. Reihenfolge der Einträge: [Werkstatt-Bedienvertrag](../../DESIGN.md#werkstatt-bedienvertrag).

### Regeln
- Neues **Aktions**-Menü erfindet kein eigenes Popover-CSS, keine eigene Item-/Sep-Klasse und keine eigene Öffnen/Schliessen-Mechanik. Fehlt ein Icon im Sprite, erst [public/icons.svg](../../public/icons.svg) ergänzen (Lucide).
- **Kein Rechtsklick ohne Long-Press** — Touch-Geräte haben keinen Rechtsklick. Ausnahme: der Rechtsklick im Notebook-/Focus-Editor (`_onEditContextMenu`), der Rechtschreib-/Synonym-Vorschläge zum markierten Text zeigt, kein Element-Menü.
- **Wann nicht:** selten genutzte Aktionen ohne räumlichen Kontext → Command-Palette; Bulk-Operationen → [Auswahl-Leiste](listen-tabellen.md#auswahl-leiste-selection-bar); **Wählen statt Auslösen** → [Picker-Popover](#picker-popover-picker-popover).
- **Content-Popover-Ausnahme:** ein Popover, das reichen Inhalt statt Aktionen listet (mehrzeilige Zeilen mit Titel + Metadaten/Snippet), darf die `.context-menu`-Hülle mit eigener Zeilenklasse und eigener Positionierung nutzen. Einziger Konsument: Plot-Fundstellen-Popover ([plot-anchor-popover.html](../../public/partials/plot-anchor-popover.html), `openBeatOccPopover` in [plot/ai.js](../../public/js/book/plot/ai.js)).
- **Menü an der Textmarkierung:** erscheint von selbst, solange Text markiert ist, und hat keinen Auslöser. Es nutzt die `.context-menu`-Optik ohne `actionMenuPanel()`, weil beide Mechaniken den Fokus auf den ersten Eintrag setzen und blosses Markieren ihn nicht wegnehmen darf; dazu `@mousedown.prevent`, damit die Markierung beim Klick stehen bleibt. Einziger Konsument: markierter Chat-Text → Idee ([chat-idee-selection.html](../../public/partials/chat-idee-selection.html)).
- Gegated: [action-menu-single-place.test.mjs](../../tests/unit/action-menu-single-place.test.mjs) — jedes `.context-menu` bindet `menu()` oder `actionMenuPanel()`, jeder ⋯-Knopf hängt an einem der beiden, jedes `@contextmenu` hat `x-long-press`, keine eigene Outside-Click-Mechanik daneben. Verhalten in der echten App: [tests/e2e-app/action-menu.spec.js](../../tests/e2e-app/action-menu.spec.js).

---

## Picker-Popover (`.picker-popover`)

**Use:** An **einem** Element etwas wählen — verknüpfen, verschieben, zuordnen —, ausgelöst von einem Knopf an diesem Element, oft weit unten in einer langen Liste oder einem Board. Das Popover geht direkt am Knopf auf und nennt im Kopf das Element, damit sichtbar bleibt, woran gerade gewählt wird.

**Abgrenzung:**
- [Context-Menu](#context-menu-aktionsmenü) — Aktionen, ein Klick löst aus. Picker-Popover — Eingabefelder + Übernehmen/Abbrechen.
- Content-Popover (Fundstellen) — listet Inhalt zum Anspringen, wählt nichts.
- [Lookup-Popover](editor.md#lookup-popover-figur-lookup) / Entitäts-Hover-Vorschau — reine Anzeige.
- Kein Inline-Panel über der Liste und kein Block im Kartenkopf für dieselbe Aufgabe: bei einem Element weit unten stünde er ausserhalb des Sichtfelds, der Klick sähe wirkungslos aus.

**Markup** (eine Instanz **ausserhalb** der Liste, nicht je `x-for`-Zeile — eine Combobox je Zeile initialisiert nicht sauber, in einer SortableJS-Liste läge sie im Drag-Container):
```html
<template x-teleport="body"> <!-- Vollbild-Karte: die Karten-Wurzel, siehe public/CLAUDE.md -->
  <div class="picker-popover xyz-picker"
       x-ref="xyzPopover"
       x-show="xyzId !== null" x-cloak
       :style="{ top: pickerPopoverPos.top + 'px', left: pickerPopoverPos.left + 'px' }"
       @keydown.escape.window="cancelXyz()"
       role="dialog" :aria-label="$app.t('…')">
    <div class="picker-popover__head">
      <span class="picker-popover__title" x-text="$app.t('…')"></span>    <!-- was gewählt wird -->
      <span class="picker-popover__subject" x-text="xyzItem()?.name"></span> <!-- woran -->
    </div>
    <div x-data="combobox(…)" x-modelable="value" x-model="xyzTarget" x-effect="…"></div>
    <div class="picker-popover__actions">
      <button type="button" class="btn-compact" @click="applyXyz()">…</button>
      <button type="button" class="btn-compact" @click="cancelXyz()">…</button>
    </div>
  </div>
</template>
```

**JS** [public/js/picker-popover.js](../../public/js/picker-popover.js) — `pickerPopoverState()` in den State, `pickerPopoverMethods` in die Methoden spreaden:
```js
openXyz(ev, item) { this.xyzId = item.id; this._openPickerPopover(ev, 'xyzPopover', () => this.cancelXyz()); }
cancelXyz()       { this.xyzId = null; this._releasePickerPopover(); }
```
`_openPickerPopover` blendet den Trigger-Tooltip aus, hängt das Popover im Native-Vollbild in den Top-Layer (`mountInTopLayer`), positioniert in zwei Pässen über [popover-anchor.js](../../public/js/popover-anchor.js) (Schätzung, dann `$nextTick`-Messung) und schliesst bei Resize und bei Klick daneben. Mehrere Picker einer Karte teilen sich die Mechanik: offen ist höchstens einer, das Öffnen des nächsten bricht den vorigen ab.

**Regeln:**
- **Kein `@click.outside` im Markup** — Klick daneben schliesst die Mechanik über `mousedown` am Dokument. Alpines Outside-Check verwirft Klicks auf Elemente, die der Klick selbst aus dem DOM nimmt (ein per `x-if` getauschter Platzhalter-Trigger), und der Picker bliebe offen.
- **Kein Scroll-Close** — bewusst nur Resize: ein Capture-Scroll-Listener feuert auch beim Rollen in der Options-Liste der Combobox und schlösse den Picker mitten in der Auswahl.
- **`:style` in Objekt-Form** (`{ top: …+'px', left: …+'px' }`), nie als String: die String-Form ersetzt das ganze `style`-Attribut samt dem `display:none` von `x-show` — mehrere Picker einer Karte teilen sich `pickerPopoverPos`, und die geschlossenen Geschwister würden beim Positionieren sichtbar.
- **Esc im Dialog:** liegt der Picker in einem nativen `<dialog>`, trägt er zusätzlich `@keydown.escape.stop.prevent` — sonst schliesst Esc den Dialog statt nur den Picker.
- **Kopf ist Pflicht**, `__subject` zweizeilig abgeschnitten — der Kopf soll das Popover nicht länger machen als seine Felder.
- **Folge der Wahl als `__hint`** (Ladezustand, Leer-Hinweis, Warnung vor einem nicht umkehrbaren Schritt) im Popover, nicht als zweiter Bestätigungs-Dialog danach.
- **Inhalt ändert sich nach dem Öffnen** (Optionen nachgeladen) → `_refinePickerPopover(refName)` aufrufen; sonst löst sich ein hochgeklapptes Popover vom Trigger.
- **Breite** über `--picker-popover-w` (Default 320px) an der Konsumenten-Klasse; wer sie ändert, gibt `_openPickerPopover(…, { w })` dieselbe Schätzung mit, sonst springt das Popover beim Nachmessen.
- Konsumenten-Klasse (`.xyz-picker`) nur als Test-/JS-Haken und für die Breite (`--picker-popover-w`), kein eigenes Box-Styling; Felder im Picker stylt ihre eigene Klasse.

**CSS:** [components/picker-popover.css](../../public/css/components/picker-popover.css). Gegated: [picker-popover-single-place.test.mjs](../../tests/unit/picker-popover-single-place.test.mjs) — Markup-Rahmen, Ref-Paarung `_openPickerPopover` ↔ `x-ref`, Mechanik nur aus `picker-popover.js`, Optik nur aus `picker-popover.css`.

**Konsumenten:** Recherche — Verknüpfen eines Fundstücks ([recherche-link-picker.html](../../public/partials/recherche-link-picker.html), aus Listenzeile — auch aufgeklappt — und Board-Karte). Ideen — Verknüpfen ([ideen-link-picker.html](../../public/partials/ideen-link-picker.html), Ideen-Karte + Ideen-Board), Verschieben ([ideen.html](../../public/partials/ideen.html)), Zuordnen ([ideen-board-add.html](../../public/partials/ideen-board-add.html)); die drei teilen sich `pickerPopoverPos`. Buchorganizer — Abschnitt in anderes Buch ([organizer-book-move.html](../../public/partials/organizer-book-move.html), Warnung als `__hint` statt Rückfrage-Dialog). Figur-Werkstatt — mit Katalogfigur verknüpfen ([werkstatt-link-picker.html](../../public/partials/werkstatt-link-picker.html), lädt nach dem Öffnen und misst über `_refinePickerPopover` neu). Admin-Bücher — Owner eines Buchs ohne Owner zuweisen ([admin-books.html](../../public/partials/admin-books.html), Folge der Wahl als `__hint` statt Rückfrage-Dialog).

## Wort-Popover (`.word-popover`)

**Use:** jedes Popover an einer **markierten Textstelle im Editor**, das den Befund erklärt und Abhilfe anbietet: LanguageTool-Befund (alle drei Editoren, `.lt-popover`) und Live-Stilmarkierung (Notebook-Editor, `.style-popover`). Gleiches Wort, gleiche Geste, gleiches Aussehen — egal, welche Prüfung angeschlagen hat.

**Abgrenzung:** [Picker-Popover](#picker-popover-picker-popover) — Auswahl an einem Listen-Element mit Übernehmen/Abbrechen. [Lookup-Popover](editor.md#lookup-popover-figur-lookup) und Synonym-Picker — eigene Werkzeuge an einem Wort, keine Befunde. Listen-Popover der Formularfelder (`.lt-popover--form`) — alle Befunde eines Feldes; nimmt Optik, Knöpfe, Mount und Schliessen aus dem Kern, aber nicht den Wort-Rahmen.

**Auslöser** (ein Verhalten für beide):
- **Klick** auf die Markierung öffnet; ein **zweiter Klick ins selbe Wort** setzt nur den Caret (sonst liesse sich das Wort kaum von Hand korrigieren); Doppelklick bleibt Wortauswahl. Kein Hover.
- **Alt+Enter** mit dem Caret in der Markierung öffnet im Tastatur-Modus: der Fokus bleibt im Editor, der Popover führt eine aktive Wahl (Pfeile/Tab, Enter/Leertaste, Esc; jede andere Taste schliesst und geht in den Text).
- **Vorrang:** liegen beide Markierungen auf derselben Stelle, gewinnt LanguageTool — sein Controller stoppt den Klick am Editor-Root und verbraucht Alt+Enter (Capture, `preventDefault`), bevor die Stilmarkierung in der Notebook-Tastenkette (`_kbStyleMarkPopover`, vor Tabelle/Bild) gefragt wird.
- Zu: ×, Esc, Klick daneben, Tippen. Scrollen schliesst nicht — der Popover scrollt mit.

**Aufbau** (der Konsument liefert Inhalt, der Kern baut das DOM):
```
.word-popover.<konsument>.<konsument>--<kategorie>   role="dialog" contenteditable="false" data-editor
  .word-popover__header   → .word-popover__badge (Kategorie) · .word-popover__close (×) · .word-popover__title
  .word-popover__message  (Meldung)
  .word-popover__choices  → .word-popover__choice  (was das Wort ändert: Ersetzung, «Entfernen», «Synonyme»)
  .word-popover__actions  → .word-popover__action  (was die Markierung betrifft: Ignorieren, Wörterbuch, Regel, Kategorie ausblenden)
```

**Kern** [public/js/word-popover/](../../public/js/word-popover): `createWordPopover({ editorKind, i18n, getScrollEl, className })` → `open(range, { badge, title?, message?, choices?, actions?, variant, label? }, { keyboard?, onClose? })`, `close`, `remount`, `contains`, `isOpen`; `caretInRange` für den Folgeklick; `WORD_POPOVER_SEL` für alle Leser des Editor-Inhalts. Mount ins Scroll-Layer ([position.js](../../public/js/word-popover/position.js): Scroll-Container bzw. `<body>`, im offenen Dialog/Vollbild das Top-Layer-Element; unter, sonst über dem Wort, nie darauf), Knöpfe und Schliessen in [parts.js](../../public/js/word-popover/parts.js).

**Regeln:**
- **Der Popover ist eine Insel im contenteditable** (Notebook/Focus): wer Editor-Inhalt liest, überspringt `WORD_POPOVER_SEL` — Save-Filter und Dirty-Vergleich ([editor/shared/html-clean.js](../../public/js/editor/shared/html-clean.js)#`stripLektoratMarks`, Server [lib/html-clean.js](../../lib/html-clean.js)#`stripEditorUiArtefacts`), LanguageTool-Textstrom und -Mutation-Filter ([editor-spellcheck/mapping.js](../../public/js/cards/editor-spellcheck/mapping.js), [controller.js](../../public/js/cards/editor-spellcheck/controller.js)), Stilmarkierungen ([editor/notebook/style-marks.js](../../public/js/editor/notebook/style-marks.js)). Ein neuer Leser des Editor-DOM nimmt den Selektor mit.
- **Farbe nur als Custom Property an der eigenen Klasse:** `--word-popover-accent` (Fläche des Chips), `--word-popover-accent-text` (Schrift darauf, Vorgabe `--color-text`). LanguageTool setzt beide je Kategorie (`lt-squiggle--*`), die Stilmarkierung nur die Fläche — Markenfarben sind Linienfarben, keine Schriftfarben.
- **`lt-popover` bleibt** am LanguageTool-Popover: der macOS-Client spricht die Klasse an ([contract/editor-surface.json](../../contract/editor-surface.json)), ebenso Focus-Cursor und Zeilen-Klick. Die `lt-popover__*`-Klassen an den Knöpfen sind Haken (Tests, Clients) ohne Stil.

**CSS:** [components/word-popover.css](../../public/css/components/word-popover.css) (steht im OTA-Editor-Bundle vor `spellcheck.css`, [lib/editor-bundle.js](../../lib/editor-bundle.js)). Gegated: [word-popover-single-place.test.mjs](../../tests/unit/word-popover-single-place.test.mjs) — Konsumenten über `createWordPopover`, Mechanik nur aus dem Kern, Optik nur in der CSS-Datei, keine `lt-popover__*`-Stile, kein eigener Tooltip an Stilmarkierungen; Leser des Editor-Inhalts: [word-popover-strip.test.mjs](../../tests/unit/word-popover-strip.test.mjs), [word-popover-skip.test.mjs](../../tests/unit/word-popover-skip.test.mjs); Verhalten: [notebook-style-marks.spec.js](../../tests/e2e-app/notebook-style-marks.spec.js), [spellcheck-*.spec.js](../../tests/e2e).

---
