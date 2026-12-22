// editorToolbarCard: Slash-Menü (Block-Transforms). `this` = Sub-Komponente
// (editorToolbarCard). Im Fokus-Modus deaktiviert (Trigger im keydown-Dispatch
// hinter dem Focus-Hard-Stop).

import { getEditEl, placeCaretIn, replaceBlockOutsideList, SLASH_ITEMS, _formatStamp, historyStep, emptyParagraph } from './_shared.js';
import { isJournalisticBuchtyp } from '../../../cards/feature-registry.js';
import { createTodoList, TODO_ITEM_SEL, TODO_TEXT_SEL } from '../../shared/todo-html.js';
import { promoteSubLists, isListEl, splitWrapperAtLine } from '../line-merge.js';
import { mergeAdjacentLists } from '../list-ops.js';
import { placeBlockNode } from './caret-panel.js';
import { MSG_THREAD_SEL } from '../../../messages/msg-html.js';
import { hotkeyText } from '../../../hotkeys.js';
import { rankSlashItems, readSlashRecent, rememberSlashRecent, withRecent } from './slash-filter.js';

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

// Schreibfläche eines Blocks: in der Checkbox-Zeile das `.todo-text` (die
// Checkbox ist Struktur, nie Ort für Text), sonst der Block selbst.
function textTarget(block) {
  return block.matches?.(TODO_ITEM_SEL) ? (block.querySelector(TODO_TEXT_SEL) || block) : block;
}

// Ist `block` schon von der Art, die `item` erzeugt? Dann baut die Wahl nichts
// um — sonst entstünden eine dreigeteilte Liste, ein Zitat im Zitat oder zwei
// gleiche Blöcke nacheinander. Gilt im leeren Block wie im Umwandeln-Modus.
function sameKind(editEl, block, item) {
  const parent = block.parentNode;
  const isTodo = !!block.matches?.(TODO_ITEM_SEL);
  if (item.todoList) return isTodo;
  if (item.list) return !isTodo && parent?.tagName === item.tag.toUpperCase();
  if (item.wrapP) {
    return parent?.tagName === item.tag.toUpperCase()
      && (!item.className || parent.classList.contains(item.className));
  }
  return parent === editEl && block.tagName === item.tag.toUpperCase();
}

// Caret hinter einen Textknoten (linkedom/ohne Selection-API: nichts tun).
function caretAfterText(node) {
  const sel = document.getSelection?.();
  if (!sel) return;
  const r = document.createRange();
  r.setStart(node, node.length);
  r.collapse(true);
  sel.removeAllRanges();
  sel.addRange(r);
}

// «/» + Getipptes an den Anfang der Schreibfläche, ohne Fokus und ohne den
// Caret zu verschieben. Steht der Caret genau dort (Klick in denselben leeren
// Block), rückt er hinter den Text, sonst tippte man davor.
function insertLeadingText(block, text) {
  const target = textTarget(block);
  const node = document.createTextNode(text);
  target.insertBefore(node, target.firstChild);
  const sel = document.getSelection?.();
  const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
  if (r?.collapsed && r.startContainer === target && r.startOffset === 0) caretAfterText(node);
}

// Caches der Trefferliste ausserhalb des reaktiven Karten-States: ein Schreiben
// in eine Alpine-Property während des Renderns weckte jeden Effekt, der sie
// liest, ein zweites Mal. Die Abhängigkeit für Alpine trägt `_slashRev` (beim
// Öffnen hochgezählt) zusammen mit `slashQuery`.
const slashCaches = new WeakMap();
function slashCache(ctx) {
  const raw = globalThis.Alpine?.raw ? globalThis.Alpine.raw(ctx) : ctx;
  let c = slashCaches.get(raw);
  if (!c) { c = {}; slashCaches.set(raw, c); }
  return c;
}

// Übersetzung oder Fallback (t() liefert bei fehlendem Key den Key selbst).
function tOr(app, key, fallback) {
  const v = app?.t?.(key);
  return v && v !== key ? v : fallback;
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
    if (!this.slashShow) return;
    // Trigger-Block ersetzt (Abgleich, Remount, Undo von aussen): das Menü
    // hinge sonst an einer Stelle, die es nicht mehr gibt.
    if (!this._slashBlock?.isConnected) { this._closeSlash({ quiet: true }); return; }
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
  // Alles, was sich pro Eintrag nicht mit der Query ändert, wird einmal beim
  // Öffnen aufgelöst (Label, Gruppen-Label, Suchbegriffe, Modifier-Klasse,
  // Stempel, Kürzel) — das Template liest dann nur Properties. Am Anfang eines
  // Blocks mit Text (`_slashConvert`) nur die Blocktypen: Einfügen, Umbruch und
  // Teilen setzen einen leeren Trigger-Block voraus.
  _buildSlashLabels() {
    const app = window.__app;
    const journalistic = isJournalisticBuchtyp(app?.currentBuchtyp?.());
    const isMac = !!globalThis.Alpine?.store?.('shell')?.isMac;
    const items = (this._slashConvert ? SLASH_ITEMS.filter(it => it.group === 'block') : SLASH_ITEMS)
      .filter(it => !it.journalistic || journalistic);
    return items.map(it => ({
      key: it.key,
      group: it.group,
      groupLabel: tOr(app, 'editor.slash.group.' + it.group, it.group),
      label: tOr(app, 'editor.slash.' + it.key, it.key),
      // Suchbegriffe je Sprache (editor.slash.alias.*), durch Leerzeichen getrennt.
      aliases: tOr(app, 'editor.slash.alias.' + it.key, '').toLowerCase().split(/[\s,]+/).filter(Boolean),
      modClass: 'edit-slash-item--' + it.key,
      // Datums-/Zeit-Items zeigen den einzufügenden Wert (beim Öffnen
      // aufgelöst; `_applySlashItem` rechnet beim Einfügen frisch).
      preview: it.insertText ? _formatStamp(it.insertText) : '',
      // Tastenkürzel derselben Aktion (Anzeige aus hotkeys.js, je Plattform).
      kbd: it.hotkey ? hotkeyText(it.hotkey, isMac, { short: true }) : '',
    }));
  },
  // Trefferliste: ohne Query alle Einträge, davor «Zuletzt»; mit Query nach
  // Rang (slash-filter.js#rankSlashItems). Pro Query gecacht — das Template
  // liest sie mehrfach je Render (Gruppen, Leer-Check, Live-Region).
  slashItems() {
    const q = this.slashQuery || '';
    const rev = this._slashRev;
    const convert = !!this._slashConvert;
    const c = slashCache(this);
    if (c.filter && c.filter.q === q && c.filter.rev === rev && c.filter.convert === convert) return c.filter.r;
    if (!c.labels || c.labels.rev !== rev || c.labels.convert !== convert) {
      c.labels = { rev, convert, items: this._buildSlashLabels(), recent: readSlashRecent() };
    }
    const base = c.labels.items;
    const list = q
      ? rankSlashItems(base, q)
      : withRecent(base, c.labels.recent, tOr(window.__app, 'editor.slash.group.recent', 'recent'));
    // `showGroup`: erstes Item seiner Gruppe → Gruppen-Header.
    let prevGroup = null;
    const r = list.map(it => {
      const showGroup = it.group !== prevGroup;
      prevGroup = it.group;
      return { ...it, showGroup };
    });
    c.filter = { q, rev, convert, r };
    return r;
  },

  // Maus markiert nur bei echter Bewegung: scrollt die Liste per Tastatur unter
  // dem stillstehenden Zeiger durch, meldet der Browser neue Ziele, ohne dass
  // die Maus sich bewegt hat — die Tastatur-Markierung bliebe sonst nie stehen.
  _slashHover(e, idx) {
    const p = this._slashPointer;
    if (p && p.x === e.clientX && p.y === e.clientY) return;
    this._slashPointer = { x: e.clientX, y: e.clientY };
    if (this.slashIdx !== idx) this.slashIdx = idx;
  },

  // Aktiven Eintrag im (intern scrollenden) Menü sichtbar halten. Erster
  // Eintrag einer Gruppe samt Gruppen-Titel; Eintrag 0 ganz nach oben (Hinweis-
  // zeile). Von Hand statt `scrollIntoView`: das scrollte auf Mobile auch das
  // sichtbare Band mit.
  _scrollSlashActive() {
    const menu = this.$refs?.slashMenu;
    if (!menu) return;
    if (this.slashIdx === 0) { menu.scrollTop = 0; return; }
    const el = menu.querySelector('#edit-slash-opt-' + this.slashIdx);
    if (!el) return;
    const row = el.closest('.edit-slash-row');
    const top = (row && row.querySelector('.edit-slash-item') === el ? row : el).getBoundingClientRect().top;
    const bottom = el.getBoundingClientRect().bottom;
    const m = menu.getBoundingClientRect();
    const viewTop = m.top + menu.clientTop;
    const viewBottom = viewTop + menu.clientHeight;
    if (top < viewTop) menu.scrollTop -= viewTop - top;
    else if (bottom > viewBottom) menu.scrollTop += bottom - viewBottom;
  },

  // `convert`: Trigger am Anfang eines Blocks mit Text — die Wahl wandelt diesen
  // Block samt Inhalt um (`_convertSlashBlock`), statt einen leeren zu ersetzen.
  _openSlashAt(block, { convert = false } = {}) {
    this._slashBlock = block;
    this._slashConvert = convert;
    this.slashIdx = 0;
    this.slashQuery = '';
    // Labels, Suchbegriffe und «Zuletzt» beim nächsten Lesen neu auflösen.
    this._slashRev = (this._slashRev || 0) + 1;
    const menu = this.$refs?.slashMenu;
    if (menu) menu.scrollTop = 0;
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

  // `literal`: der Schrägstrich war vielleicht Text («/usr», «1/2», «/» am
  // Zeilenanfang): Esc, Tab, Caret-Bewegung, Klick daneben, ein Kürzel oder ein
  // Filter ohne Treffer setzen «/» + Getipptes als Text — im leeren Block wie am
  // Absatzanfang. Nur Backspace auf leerem Filter nimmt den Schrägstrich zurück.
  // `quiet` (Block aus dem Bild gescrollt, Klick daneben): den Text ohne Fokus
  // und ohne `execCommand` an den Anfang des Trigger-Blocks setzen — der
  // Browser scrollte sonst zum Caret zurück, und ein Klick in ein anderes Feld
  // verlöre seinen Fokus an den Editor. Der gesetzte Text ist ein eigener
  // Undo-Schritt (`historyStep`), getrennt vom danach Getippten.
  _closeSlash({ literal = false, quiet = false } = {}) {
    const text = literal ? '/' + (this.slashQuery || '') : '';
    const block = this._slashBlock;
    this.slashShow = false;
    this.slashQuery = '';
    this._slashBlock = null;
    this._slashConvert = false;
    if (quiet) {
      if (text && block?.isConnected) {
        historyStep();
        insertLeadingText(block, text);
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
    rememberSlashRecent(item.key);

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

    // Bildplatzhalter: Beschreibung per Rueckfrage, dann Block an Stelle des
    // leeren Trigger-Blocks (toolbar/img-placeholder.js).
    if (item.imgPlaceholder) {
      this._closeSlash();
      this.insertImgPlaceholder(block);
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

    // Datums-/Zeit-Stempel: Text in den (per Trigger leeren) Block, wie das
    // Tastenkürzel (keydown.js#_kbDateStamp) — die Blockart bleibt: eine
    // Verlaufszeile behält ihre Nachrichtenart, eine Listen- oder Checkbox-Zeile
    // bleibt in ihrer Liste, eine Überschrift Überschrift. Der Caret-Platzhalter
    // `<br>` fällt weg; Caret hinter den Text.
    if (item.insertText) {
      const target = textTarget(block);
      for (const br of [...target.childNodes].filter(n => n.nodeName === 'BR')) br.remove();
      const node = document.createTextNode(_formatStamp(item.insertText));
      target.insertBefore(node, target.firstChild);
      caretAfterText(node);
      window.__app?._markEditDirty?.();
      this._closeSlash();
      return;
    }

    // Schon von dieser Art (leere Listenzeile → Liste, leere Zitatzeile →
    // Zitat, leere Gedichtzeile → Gedicht): nichts umbauen.
    if (item.group === 'block' && sameKind(editEl, block, item)) {
      placeCaretIn(textTarget(block));
      this._closeSlash();
      return;
    }

    let replacement;
    let caretTarget;
    // Zeile eines Gedichts/Verlaufs: dort steht nur eine Zeile. Alles, was kein
    // Absatz ist, landet ausserhalb (Wrapper an dieser Zeile geteilt);
    // gleichartiger Wrapper ist oben schon als No-Op ausgestiegen.
    const parent = block.parentElement;
    const lineWrap = parent && parent !== editEl && parent.matches?.(LINE_ONLY_SEL) ? parent : null;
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
      mergeAdjacentLists(replacement);
      caretTarget = todo.text;
    } else if (item.list) {
      replacement = document.createElement(item.tag);
      const li = document.createElement('li');
      li.appendChild(document.createElement('br'));
      replacement.appendChild(li);
      place(replacement);
      mergeAdjacentLists(replacement);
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
    if (sameKind(editEl, block, item)) {
      placeCaretIn(textTarget(block));
      return;
    }
    if (block.tagName === 'LI') promoteSubLists(block);
    const source = textTarget(block);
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
    // Neben einer gleichartigen Liste: anhängen statt zweite Liste daneben.
    if (item.list || item.todoList) mergeAdjacentLists(replacement);
    placeCaretIn(target);
  },
};
