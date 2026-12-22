// editorToolbarCard: Slash-Menü (Block-Transforms). `this` = Sub-Komponente
// (editorToolbarCard). Im Fokus-Modus deaktiviert (Trigger im keydown-Dispatch
// hinter dem Focus-Hard-Stop).

import { getEditEl, placeCaretIn, placeCaretAtEnd, replaceBlockOutsideList, SLASH_ITEMS, _formatStamp, historyStep, emptyParagraph } from './_shared.js';
import { createTodoList, TODO_ITEM_SEL, TODO_TEXT_SEL } from '../../shared/todo-html.js';
import { promoteSubLists, isListEl, splitWrapperAtLine } from '../line-merge.js';
import { placeBlockNode } from './caret-panel.js';
import { MSG_THREAD_SEL } from '../../../messages/msg-html.js';

const SLASH_GAP = 4;
// Deckungsgleich mit `max-height` in css/editor/notebook/edit-toolbar.css.
const SLASH_MAX_H = 360;
// Unter dieser Höhe wird die Liste unbrauchbar: dann darf das Menü den
// Trigger-Block überlappen und das ganze sichtbare Band nutzen (bleibt scrollbar).
const SLASH_MIN_H = 140;

// Sichtbares Band in Client-Koordinaten (dieselbe Bezugsebene wie
// `getBoundingClientRect`). Auf Mobile ist das der `visualViewport`: die
// Bildschirmtastatur schrumpft ihn (und kann ihn verschieben), während
// `window.innerHeight` unverändert bleibt — würde man danach positionieren,
// landet das Menü hinter der Tastatur.
function visibleBand() {
  const vv = window.visualViewport;
  return {
    top: vv ? vv.offsetTop : 0,
    left: vv ? vv.offsetLeft : 0,
    height: vv ? vv.height : window.innerHeight,
    width: vv ? vv.width : window.innerWidth,
  };
}

// Setzt `replacement` an die Stelle von `block`. In einer Liste über
// `replaceBlockOutsideList` (Invariante 19); eine Zeile in Zitat/Gedicht/
// Verlauf teilt den Wrapper, `replacement` steht zwischen den Hälften
// (line-merge.js#splitWrapperAtLine — die hintere Hülle behält `data-src`).
function placeOutsideWrapper(editEl, block, replacement) {
  const parent = block.parentNode;
  if (parent === editEl || isListEl(parent) || block.tagName === 'LI') {
    replaceBlockOutsideList(editEl, block, replacement);
  } else {
    splitWrapperAtLine(block, parent, { insert: replacement });
  }
}

// Wrapper, die nur Zeilen tragen: ein Verlauf nur Nachrichtenzeilen, ein
// Gedicht nur Verse (vgl. caret-panel.js#INSERT_ESCAPE_SEL). Eine Liste,
// Checkliste, ein Zitat oder ein anderer Wrapper darin wäre ungültige Struktur —
// der PDF-Walker liest dort nur `<p>`-Kinder, der Inhalt fiele weg.
const LINE_ONLY_SEL = `div.poem, ${MSG_THREAD_SEL}`;

// Gleichartig: Ziel-Wrapper (`item`) und der Wrapper, in dem `block` steht.
function sameWrapper(item, wrap) {
  return !!wrap && wrap.tagName === item.tag.toUpperCase()
    && (!item.className || wrap.classList.contains(item.className));
}

export const slashMethods = {
  // Neu messen, sobald der DOM den aktuellen Stand zeigt. Bewusst per
  // `requestAnimationFrame` und nicht per `$nextTick`: die Trefferliste ist ein
  // verschachtelter `x-for` mit eigenem `x-show` je Gruppen-Header — dessen
  // Effekte laufen erst im Flush NACH dem äusseren Tick, ein einzelnes
  // `$nextTick` misst also eine veraltete Höhe. Vor dem nächsten Frame sind alle
  // Microtasks durch.
  _schedSlashPosition() {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => this._updateSlashPosition());
    } else {
      this._updateSlashPosition();
    }
  },

  // Positioniert das (nach <body> teleportierte) Menü am Trigger-Block.
  // Vorzugsrichtung bleibt oberhalb (näher am Caret in langen Texten, springt
  // nicht unter den Fold); reicht der Platz dort nicht, klappt es nach unten.
  // Die eigene Höhe wird gemessen, nicht geschätzt — sie hängt an der
  // gefilterten Trefferliste und am gedeckelten `max-height`.
  _updateSlashPosition() {
    if (!this.slashShow || !this._slashBlock || !this._slashBlock.isConnected) return;
    const rect = this._slashBlock.getBoundingClientRect();
    const band = visibleBand();
    // Block komplett ausserhalb des sichtbaren Bandes → schliessen.
    if (rect.bottom < band.top || rect.top > band.top + band.height) {
      this._closeSlash({ literal: true, quiet: true });
      return;
    }
    const above = rect.top - band.top - SLASH_GAP;
    const below = (band.top + band.height) - rect.bottom - SLASH_GAP;
    // Höhe deckeln, damit das Menü in sein Fach passt statt aus dem Band zu
    // ragen — mit offener Tastatur bleiben oft weniger als 360 px übrig.
    const avail = Math.min(
      SLASH_MAX_H,
      Math.max(above, below, Math.min(SLASH_MIN_H, band.height - 2 * SLASH_GAP)),
    );
    this.slashMaxH = avail;

    const menu = this.$refs?.slashMenu;
    // `max-height` vor dem Messen anwenden (Alpine schreibt denselben Wert im
    // nächsten Tick via `:style`); versteckt/ungerendert → Deckel als Schätzung.
    if (menu) menu.style.maxHeight = avail + 'px';
    const h = menu?.offsetHeight || avail;
    const w = menu?.offsetWidth || 240;

    const top = (h <= above || above >= below)
      ? rect.top - h - SLASH_GAP
      : rect.bottom + SLASH_GAP;
    this.slashY = Math.max(
      band.top + SLASH_GAP,
      Math.min(top, band.top + band.height - h - SLASH_GAP),
    );
    this.slashX = Math.max(
      band.left + SLASH_GAP,
      Math.min(rect.left, band.left + band.width - w - SLASH_GAP),
    );
  },

  // ── Slash-Menü ────────────────────────────────────────────────────────
  // Labels werden einmalig beim Öffnen aufgelöst (`_slashLabels`, gesetzt in
  // `_openSlashAt`) statt bei jedem Keystroke 14× `t()` aufzurufen.
  // `_buildSlashLabels` ist der Fallback, falls `slashItems` vor dem Öffnen
  // läuft (defensiv) – kein Getter im Data-Spread, sonst würde `this.t` zu
  // früh auf den Methoden selbst aufgerufen.
  _buildSlashLabels() {
    const app = window.__app;
    // Alles, was sich pro Eintrag nicht mit der Query ändert, wird hier einmal
    // beim Öffnen aufgelöst (Label, Gruppen-Label, Modifier-Klasse, Stempel).
    // Das Template liest dann nur noch Properties – keine `t()`-/Funktions-
    // Aufrufe pro Eintrag und Render, die beim Tippen reaktiv neu liefen.
    // Am Anfang eines Blocks mit Text (`_slashConvert`) nur die Blocktypen:
    // Einfügen, Umbruch und Teilen setzen einen leeren Trigger-Block voraus.
    const items = this._slashConvert ? SLASH_ITEMS.filter(it => it.group === 'block') : SLASH_ITEMS;
    return items.map(it => ({
      key: it.key,
      group: it.group,
      groupLabel: app?.t('editor.slash.group.' + it.group) || it.group,
      label: app?.t('editor.slash.' + it.key) || it.key,
      modClass: 'edit-slash-item--' + it.key,
      // Datums-/Zeit-Items zeigen den tatsächlich einzufügenden Wert als
      // Sekundär-Text (beim Öffnen aufgelöst; `_applySlashItem` rechnet beim
      // Einfügen ohnehin frisch).
      preview: it.insertText ? _formatStamp(it.insertText) : '',
    }));
  },
  // Filter: Substring-Match (case-insensitive) auf Label + Key, damit sowohl
  // DE-Labels („Über") als auch interne Keys („h2") tippbar sind. Ergebnis
  // wird pro Query gecacht – Template ruft `slashItems()` zweimal pro Render
  // (x-for + Leer-Check), der zweite Aufruf trifft den Cache statt neu zu
  // filtern.
  slashItems() {
    const q = (this.slashQuery || '').trim().toLowerCase();
    if (this._slashFilterCache && this._slashFilterCache.q === q) {
      return this._slashFilterCache.r;
    }
    const items = this._slashLabels || this._buildSlashLabels();
    const filtered = !q ? items : items.filter(it =>
      it.label.toLowerCase().includes(q) || it.key.toLowerCase().includes(q));
    // `showGroup`: erstes Item seiner Gruppe in der gefilterten Liste → der
    // Gruppen-Header wird gerendert. Einmal pro Query berechnet, damit das
    // Template beim Tippen nicht pro Eintrag erneut `slashItems()` aufruft.
    let prevGroup = null;
    const r = filtered.map(it => {
      const showGroup = it.group !== prevGroup;
      prevGroup = it.group;
      return { ...it, showGroup };
    });
    this._slashFilterCache = { q, r };
    return r;
  },

  // `convert`: Trigger am Anfang eines Blocks mit Text — die Wahl wandelt diesen
  // Block samt Inhalt um (`_convertSlashBlock`), statt einen leeren zu ersetzen.
  _openSlashAt(block, { convert = false } = {}) {
    this._slashBlock = block;
    this._slashConvert = convert;
    this.slashIdx = 0;
    this.slashQuery = '';
    // Labels einmalig in der aktuellen Sprache auflösen; Filter-Cache leeren.
    this._slashLabels = this._buildSlashLabels();
    this._slashFilterCache = null;
    // Beim Öffnen ist das Menü noch `display:none` → keine messbare Höhe.
    // Mit dem Deckel als Schätzung vorpositionieren, damit kein Frame an alter
    // Stelle sichtbar wird, und im nächsten Tick auf die echte Höhe nachziehen.
    const rect = block.getBoundingClientRect();
    const band = visibleBand();
    this.slashMaxH = SLASH_MAX_H;
    this.slashX = rect.left;
    this.slashY = Math.max(band.top + SLASH_GAP, rect.top - SLASH_MAX_H - SLASH_GAP);
    this.slashShow = true;
    this._schedSlashPosition();
  },

  // `literal`: im Umwandeln-Modus war der Schrägstrich vielleicht Text («/usr»,
  // «1/2»): Esc, Caret-Bewegung oder ein Filter ohne Treffer setzen dann
  // «/» + Getipptes an den Caret. Im leeren Block bleibt Schliessen Schliessen.
  // `quiet` (Block aus dem Bild gescrollt): den Text ohne `execCommand` an den
  // Blockanfang setzen — der Browser scrollte sonst zum Caret zurück, weg von
  // der Stelle, an die der User gerade gescrollt hat. Der gesetzte Text ist ein
  // eigener Undo-Schritt (`historyStep`), getrennt vom danach Getippten.
  _closeSlash({ literal = false, quiet = false } = {}) {
    const text = literal && this._slashConvert ? '/' + (this.slashQuery || '') : '';
    const block = this._slashBlock;
    this.slashShow = false;
    this.slashQuery = '';
    this._slashBlock = null;
    this._slashConvert = false;
    this._slashLabels = null;
    this._slashFilterCache = null;
    if (quiet) {
      if (text && block?.isConnected) {
        historyStep();
        block.insertBefore(document.createTextNode(text), block.firstChild);
        window.__app?._markEditDirty?.();
      }
      return;
    }
    getEditEl()?.focus();
    if (text) {
      historyStep();
      document.execCommand('insertText', false, text);
      window.__app?._markEditDirty?.();
    }
  },

  _applySlashByKey(key) {
    const item = SLASH_ITEMS.find(i => i.key === key);
    if (item) this._applySlashItem(item);
  },

  _applySlashItem(item) {
    const editEl = getEditEl();
    const block = this._slashBlock;
    // Der Trigger-Block kann inzwischen fehlen (Remount, Live-Abgleich, Undo):
    // dann nichts einsetzen, nur das Menü schliessen.
    if (!editEl || !block?.isConnected || !editEl.contains(block)) { this._closeSlash(); return; }
    // Jede Wahl ist ein eigener Undo-Schritt: Vorher-Stand jetzt, Nachher-Stand
    // nach der Umwandlung — das danach Getippte fällt nicht mit hinein.
    historyStep();

    if (this._slashConvert) {
      this._convertSlashBlock(editEl, block, item);
      window.__app?._markEditDirty?.();
      this._closeSlash();
      return;
    }

    // Querverweis: Picker am Caret (im leeren Trigger-Block). Erst schliessen —
    // das gibt den Fokus an den Editor zurück, an dessen Caret der Picker
    // einfügt.
    if (item.xref) {
      this._closeSlash();
      this.openXrefInput?.();
      return;
    }

    // Bild: derselbe Einfügeweg wie die Seiten-Toolbar (image.js) — Datei-
    // Dialog, Upload, `<figure>` an Stelle des leeren Trigger-Blocks. Dort wird
    // nach dem Upload geprüft, dass noch derselbe Abschnitt im Edit-Modus (und
    // nicht im Fokusmodus) offen ist; hat der User inzwischen in den Block
    // getippt, kommt die Abbildung dahinter (placeBlockNode). Menü sofort zu.
    if (item.upload === 'image') {
      this._closeSlash();
      this.insertImageAtCaret({ replace: block, after: null });
      return;
    }

    // Diagramm: oeffnet den Quelltext-Dialog. Wie beim Bild uebernimmt der
    // Dialog — der leere Trigger-Block wird erst beim Bestaetigen ersetzt.
    if (item.diagram) {
      this.openDiagramDialog(block);
      this._closeSlash();
      return;
    }

    // Abschnitt teilen: Schnitt vor dem (leeren) Trigger-Block, der dabei
    // wegfaellt. Den Ablauf (Namensdialog, Speichern, Route) traegt die
    // Notebook-Karte; sie haelt den Block fest, bevor der Dialog aufgeht.
    if (item.split) {
      window.__app?.splitSectionHere?.({ block });
      this._closeSlash();
      return;
    }

    // Tabelle: oeffnet den Gitter-Dialog, gleiche Uebergabe wie beim Diagramm.
    if (item.table) {
      this.openTableDialog(block);
      this._closeSlash();
      return;
    }

    // Datums-/Zeit-Stempel: ersetzt den (per Trigger leeren) Block durch
    // einen <p> mit dem formatierten Stempel-String. Caret hinter den Text,
    // damit der User direkt weiterschreiben kann.
    if (item.insertText) {
      const stamp = _formatStamp(item.insertText);
      const p = document.createElement('p');
      p.textContent = stamp;
      replaceBlockOutsideList(editEl, block, p);
      placeCaretAtEnd(p);
      window.__app?._markEditDirty?.();
      this._closeSlash();
      return;
    }

    let replacement;
    let caretTarget;
    // Zeile eines Gedichts/Verlaufs: dort steht nur eine Zeile. Gleichartiger
    // Wrapper → nichts umbauen (sonst Verlauf im Verlauf); alles Übrige, das
    // kein Absatz ist, landet ausserhalb (Wrapper an dieser Zeile geteilt).
    const parent = block.parentElement;
    const lineWrap = parent && parent !== editEl && parent.matches?.(LINE_ONLY_SEL) ? parent : null;
    if (item.wrapP && sameWrapper(item, lineWrap)) {
      placeCaretIn(block);
      this._closeSlash();
      return;
    }
    // Ziel-Wrapper Gedicht/Verlauf immer wie p/h2/h3 (ausserhalb eines Zitats
    // oder einer Liste); Listen, Checklisten und Zitate nur aus Gedicht/Verlauf
    // heraus — in einem Zitat bleiben sie erlaubt.
    const place = (node) => ((lineWrap || (item.wrapP && item.className))
      ? placeOutsideWrapper(editEl, block, node)
      : replaceBlockOutsideList(editEl, block, node));

    if (item.tag === 'hr') {
      replacement = document.createElement('hr');
      if (item.className) replacement.className = item.className;
      // Wie die Trennlinie aus der Seiten-Toolbar: hinter Zitat/Gedicht/Verlauf.
      placeBlockNode(editEl, replacement, { replace: block });
      const next = emptyParagraph();
      replacement.insertAdjacentElement('afterend', next);
      caretTarget = next;
    } else if (item.todoList) {
      // Struktur kommt aus der Markup-SSoT editor/shared/todo-html.js.
      const todo = createTodoList();
      replacement = todo.list;
      place(replacement);
      caretTarget = todo.text;
    } else if (item.list) {
      replacement = document.createElement(item.tag);
      const li = document.createElement('li');
      li.appendChild(document.createElement('br'));
      replacement.appendChild(li);
      place(replacement);
      caretTarget = li;
    } else if (item.wrapP) {
      // blockquote / .poem / .msg-thread → enthält ein <p> als Schreibfläche.
      replacement = document.createElement(item.tag);
      if (item.className) replacement.className = item.className;
      const p = document.createElement('p');
      if (item.innerClass) p.className = item.innerClass;
      p.innerHTML = '<br>';
      replacement.appendChild(p);
      place(replacement);
      caretTarget = p;
    } else {
      // Einfacher Tag-Swap (p, h2, h3). Eine Überschrift (oder ein Absatz) aus
      // einer Zeile in Zitat/Gedicht/Verlauf steht danach ausserhalb davon —
      // wie im Umwandeln-Modus.
      replacement = document.createElement(item.tag);
      replacement.innerHTML = '<br>';
      placeOutsideWrapper(editEl, block, replacement);
      caretTarget = replacement;
    }

    placeCaretIn(caretTarget);
    window.__app?._markEditDirty?.();
    this._closeSlash();
  },
  // Umwandeln-Modus: `block` (mit Text) wird zum gewählten Blocktyp, sein
  // Inline-Inhalt wandert mit, der Caret steht danach am Anfang. Quelle des
  // Inhalts ist in der Checkbox-Zeile das `.todo-text` (die Checkbox ist
  // Struktur), in einer Listenzeile der Text ohne Unterlisten (die rücken an
  // ihre Stelle). Eingesetzt wird wie beim leeren Block — in einer Liste über
  // `replaceBlockOutsideList` (Invariante 19), in Zitat/Gedicht/Verlauf als
  // eigener Block, der den Wrapper an dieser Zeile teilt. Markup der
  // Checkbox-Liste und des Verlaufs nur aus ihren SSoT-Modulen.
  _convertSlashBlock(editEl, block, item) {
    // Schon von dieser Art (Zeile im Zitat → Zitat, Listenzeile → Liste): nichts
    // umbauen, sonst entstünden zwei gleiche Blöcke direkt nacheinander.
    const parent0 = block.parentNode;
    const isTodo = block.matches?.(TODO_ITEM_SEL);
    if (item.todoList ? isTodo
      : item.list ? (!isTodo && parent0?.tagName === item.tag.toUpperCase())
      : item.wrapP ? (parent0?.tagName === item.tag.toUpperCase()
          && (!item.className || parent0.classList.contains(item.className)))
      : (parent0 === editEl && block.tagName === item.tag.toUpperCase())) {
      placeCaretIn(block.matches?.(TODO_ITEM_SEL) ? (block.querySelector(TODO_TEXT_SEL) || block) : block);
      return;
    }
    if (block.tagName === 'LI') promoteSubLists(block);
    const source = block.matches?.(TODO_ITEM_SEL) ? (block.querySelector(TODO_TEXT_SEL) || block) : block;
    const frag = document.createDocumentFragment();
    while (source.firstChild) frag.appendChild(source.firstChild);
    let replacement;
    let target;
    if (item.todoList) {
      const todo = createTodoList();
      replacement = todo.list;
      target = todo.text;
    } else if (item.list) {
      replacement = document.createElement(item.tag);
      target = document.createElement('li');
      replacement.appendChild(target);
    } else if (item.wrapP) {
      replacement = document.createElement(item.tag);
      if (item.className) replacement.className = item.className;
      target = document.createElement('p');
      if (item.innerClass) target.className = item.innerClass;
      replacement.appendChild(target);
    } else {
      replacement = document.createElement(item.tag);
      target = replacement;
    }
    target.replaceChildren(frag);
    if (!target.childNodes.length) target.appendChild(document.createElement('br'));
    placeOutsideWrapper(editEl, block, replacement);
    placeCaretIn(target);
  },
};
