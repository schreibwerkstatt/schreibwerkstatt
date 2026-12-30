// Slash-Menü des Notebook-Editors: einen Block mit Text in einen anderen
// Blocktyp umwandeln — einzeln (toolbar/slash.js, Umwandeln-Modus) und mehrere
// markierte Zeilen auf einmal (Bubble-Knopf, `slashConvertTargets`). Reine
// DOM-Funktionen ohne Alpine-`this`.

import { CARET_BLOCK_SEL, placeCaretIn, replaceBlockOutsideList, topLevelBlock } from './_shared.js';
import { createTodoList, TODO_ITEM_SEL, TODO_TEXT_SEL } from '../../shared/todo-html.js';
import { directLists, isListEl, preLinesToBr, promoteSubLists, splitWrapperAtLine } from '../line-merge.js';
import { mergeAdjacentLists } from '../list-ops.js';
import { isEmptySlot } from './caret-panel.js';
import { MSG_THREAD_SEL } from '../../../messages/msg-html.js';

// Setzt `replacement` an die Stelle von `block`. In einer Liste (auch als
// Absatz in der Listenzeile, `li > p` aus Import-Markup) über
// `replaceBlockOutsideList` (Invariante 19); eine Zeile in Zitat/Gedicht/
// Verlauf teilt den Wrapper, `replacement` steht zwischen den Hälften
// (line-merge.js#splitWrapperAtLine — die hintere Hülle behält `data-src`).
export function placeOutsideWrapper(editEl, block, replacement) {
  const parent = block.parentNode;
  if (parent === editEl || isListEl(parent) || parent.tagName === 'LI' || block.tagName === 'LI') {
    replaceBlockOutsideList(editEl, block, replacement);
  } else {
    splitWrapperAtLine(block, parent, { insert: replacement });
  }
}

// Schreibfläche eines Blocks: in der Checkbox-Zeile das `.todo-text` (die
// Checkbox ist Struktur, nie Ort für Text), sonst der Block selbst.
export function textTarget(block) {
  return block.matches?.(TODO_ITEM_SEL) ? (block.querySelector(TODO_TEXT_SEL) || block) : block;
}

// Ist `block` schon von der Art, die `item` erzeugt? Dann baut die Wahl nichts
// um — sonst entstünden eine dreigeteilte Liste, ein Zitat im Zitat oder zwei
// gleiche Blöcke nacheinander. Gilt im leeren Block wie im Umwandeln-Modus.
export function sameKind(editEl, block, item) {
  const parent = block.parentNode;
  const isTodo = !!block.matches?.(TODO_ITEM_SEL);
  if (item.todoList) return isTodo;
  if (item.list) {
    const list = parent?.tagName === 'LI' ? parent.parentNode : parent;
    return !isTodo && list?.tagName === item.tag.toUpperCase();
  }
  if (item.wrapP) {
    return parent?.tagName === item.tag.toUpperCase()
      && (!item.className || parent.classList.contains(item.className));
  }
  return parent === editEl && block.tagName === item.tag.toUpperCase();
}

/**
 * `block` (mit Text) wird zum gewählten Blocktyp, sein Inline-Inhalt wandert
 * mit, der Caret steht danach am Anfang. Quelle des Inhalts ist in der
 * Checkbox-Zeile das `.todo-text`, in einer Listenzeile der Text ohne
 * Unterlisten (die rücken an ihre Stelle), die Zeilen eines Code-Blocks werden
 * weiche Umbrüche. Eingesetzt wird wie beim leeren Block — in einer Liste über
 * `replaceBlockOutsideList` (Invariante 19), in Zitat/Gedicht/Verlauf als
 * eigener Block, der den Wrapper an dieser Zeile teilt. Markup der Checkbox-
 * Liste und des Verlaufs nur aus ihren SSoT-Modulen.
 *
 * Die Block-ID reist mit dem Text: Leser-Kommentare und Änderungsvorschläge
 * hängen an ihr (share-anchor.js). Tragen kann sie die Zeile (`<p>`,
 * Überschrift), bei Listen nur die Liste selbst (`ensureBlockIds`).
 *
 * @returns {Element} die Zeile, in der der Text jetzt steht
 */
export function convertSlashBlock(editEl, block, item) {
  // Schon von dieser Art (Zeile im Zitat → Zitat, Listenzeile → Liste): nichts
  // umbauen, sonst entstünden zwei gleiche Blöcke direkt nacheinander.
  if (sameKind(editEl, block, item)) {
    const line = textTarget(block);
    placeCaretIn(line);
    return line;
  }
  if (block.tagName === 'LI') promoteSubLists(block);
  if (block.tagName === 'PRE') preLinesToBr(block);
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
  const bid = block.getAttribute('data-bid');
  if (bid) (item.list || item.todoList ? replacement : target).setAttribute('data-bid', bid);
  placeOutsideWrapper(editEl, block, replacement);
  // Neben einer gleichartigen Liste: anhängen statt zweite Liste daneben.
  if (item.list || item.todoList) mergeAdjacentLists(replacement);
  placeCaretIn(target);
  return target;
}

// ── Mehrere Zeilen ────────────────────────────────────────────────────────

// Leere Absätze zwischen zwei Zeilen: sie trennten das gemeinsame Zitat.
function dropBlankBetween(editEl, a, b) {
  const end = topLevelBlock(b, editEl);
  let n = topLevelBlock(a, editEl)?.nextElementSibling;
  while (n && n !== end) {
    const next = n.nextElementSibling;
    if (n.tagName === 'P' && isEmptySlot(n)) n.remove();
    n = next;
  }
}

// Direkt aufeinanderfolgende Zitate/Gedichte der umgewandelten Zeilen zu einem
// zusammenziehen. Ein belegtes Zitat (`data-src`) bleibt für sich: sein Beleg
// gälte sonst für fremden Text.
function joinWrappers(wrappers) {
  let keep = null;
  for (const w of new Set(wrappers)) {
    if (keep && w.previousElementSibling === keep && w.className === keep.className
        && !w.hasAttribute('data-src') && !keep.hasAttribute('data-src')) {
      keep.append(...w.childNodes);
      w.remove();
    } else {
      keep = w;
    }
  }
}

/** Alle `lines` (Dokumentreihenfolge) umwandeln: Zitat, Gedicht und Listen
 *  werden EIN Block mit einer Zeile je Absatz, Absatz und Überschrift gelten
 *  je Zeile. Liefert die Zeilen mit dem Text. */
export function convertSlashLines(editEl, lines, item) {
  if (item.wrapP || item.list || item.todoList) {
    for (let i = 1; i < lines.length; i++) dropBlankBetween(editEl, lines[i - 1], lines[i]);
  }
  const out = lines.map((line) => convertSlashBlock(editEl, line, item));
  if (item.wrapP) joinWrappers(out.map((t) => t.parentNode));
  return out;
}

// Erfasst `range` Text von `line` (bei einer Listenzeile ohne ihre
// Unterlisten)? Eine Markierung, die genau am Anfang der nächsten Zeile endet
// (Dreifachklick), erfasst sie nicht.
function touchesText(range, line) {
  const own = document.createRange();
  own.selectNodeContents(line);
  const sub = directLists(line)[0];
  if (sub) own.setEndBefore(sub);
  if (range.compareBoundaryPoints(Range.START_TO_START, own) > 0) own.setStart(range.startContainer, range.startOffset);
  if (range.compareBoundaryPoints(Range.END_TO_END, own) < 0) own.setEnd(range.endContainer, range.endOffset);
  return !own.collapsed && !!own.toString().trim();
}

const LINE_TAG_RE = /^(P|H[1-6]|PRE|LI)$/;
const ISLAND_SEL = 'table, figure, [contenteditable="false"]';

/** Zeilen mit Text, die die Markierung erfasst (höchstens `limit`). Leer, wenn
 *  ein Nachrichtenverlauf dabei ist: der hat eigene Knöpfe (msg-convert.js). */
export function slashConvertTargets(range, editEl, limit = Infinity) {
  const out = [];
  if (!range || range.collapsed || !editEl) return out;
  for (const top of editEl.children) {
    if (!range.intersectsNode(top)) continue;
    if (top.matches(MSG_THREAD_SEL)) return [];
    if (out.length >= limit) continue;
    for (const el of [top, ...top.querySelectorAll(CARET_BLOCK_SEL)]) {
      if (!LINE_TAG_RE.test(el.tagName) || !range.intersectsNode(el)) continue;
      // `li > p`: die Zeile ist der Absatz darin.
      if (el.tagName === 'LI' && [...el.children].some((c) => /^(P|H[1-6]|PRE)$/.test(c.tagName))) continue;
      if (el.closest(ISLAND_SEL) || !touchesText(range, el)) continue;
      out.push(el);
      if (out.length >= limit) break;
    }
  }
  return out;
}
