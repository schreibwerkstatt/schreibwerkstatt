// Caret-Adresse über einen Inhaltstausch hinweg — für `replaceContent` der
// Standalone-Schale (standalone.js): ein gemergter Server-Stand desselben
// Abschnitts ersetzt das DOM, der Caret soll danach im selben Block an derselben
// Textstelle stehen.
//
// Anders als caret-memory.js (Schreibstelle beim Verlassen, bewusst nur VOR dem
// letzten Block) gilt hier jeder Block, auch der letzte: der Tausch passiert
// mitten im Schreiben, meist genau am Ende.
//
// Adresse in drei Stufen, die erste auflösbare gewinnt:
//   1. `data-bid` des eigenen Top-Level-Blocks + Text-Offset darin.
//   2. Nächster Vorgänger MIT `data-bid` + Abstand in Blöcken. Fängt Blöcke
//      ohne (oder mit inzwischen neu vergebener) Id ab — ein frisch per Enter
//      angelegter Absatz trägt seine Id erst ab dem nächsten Save.
//   3. Text-Offset ab Container-Anfang (geteilter Kern aus edit-history.js).
// `tail` und `afterBr` tragen, was ein Text-Offset nicht ausdrücken kann und der
// Server beim Speichern einebnet: Leerraum am Blockende vor dem Caret («Hallo |» —
// ohne ihn klebte das nächste Wort am letzten) und die weiche Zeile, an deren
// Anfang der Caret steht. Beides gilt im Vergleich (isNoChange) nicht als
// Änderung, löst also keinen Save aus.
// `slot` markiert den leeren Schluss-Absatz: der Server strippt leere `<p>`, der
// Aufrufer legt ihn dann wieder an, statt den Caret ans Ende des Vorgängers
// zu setzen.

import { captureCaretOffset, restoreCaretAtOffset } from '../shared/edit-history.js';
import { isEmptyParagraph } from '../shared/auto-slot.js';
import { findBlock, caretAtBlockEnd } from '../shared/dom-block.js';
import { brLeftOfCaret } from '../shared/soft-break.js';

function topBlockOf(container, node) {
  let cur = node?.nodeType === 1 ? node : node?.parentElement;
  while (cur && cur.parentElement !== container) cur = cur.parentElement;
  return cur && cur.parentElement === container ? cur : null;
}

// Leerraum zwischen letztem Zeichen und Caret, wenn der Caret am Blockende steht.
function trailingSpace(container, range) {
  const block = findBlock(range.startContainer, container);
  if (!block || !caretAtBlockEnd(range, block)) return '';
  const text = block.textContent || '';
  return text.trim() ? text.slice(text.trimEnd().length) : '';
}

function collapseTo(range) {
  range.collapse(true);
  const sel = document.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

// Nach dem Offset-Restore steht der Caret am Ende der Zeile davor: hinter den
// Umbruch setzen. Hat der Server-Stand ihn nicht (mehr), einen neuen; am
// Blockende zwei `<br>`, sonst ist die leere Zeile unsichtbar
// (shared/soft-break.js#insertSoftBreak).
function stepOverBreak(container) {
  const range = document.getSelection().getRangeAt(0).cloneRange();
  const block = findBlock(range.startContainer, container);
  if (!block) return;
  const node = range.startContainer;
  let br = null;
  if (node.nodeType === 3) {
    if (range.startOffset === node.length && node.nextSibling?.nodeName === 'BR') br = node.nextSibling;
  } else {
    br = [node.childNodes[range.startOffset - 1], node.childNodes[range.startOffset]]
      .find((n) => n?.nodeName === 'BR') || null;
  }
  if (!br) {
    if (!caretAtBlockEnd(range, block)) return;
    br = block.appendChild(document.createElement('br'));
  }
  range.setStartAfter(br);
  if (caretAtBlockEnd(collapsed(range), block) && br.nextSibling?.nodeName !== 'BR') {
    br.after(document.createElement('br'));
  }
  range.setStartAfter(br);
  collapseTo(range);
}

function collapsed(range) {
  const r = range.cloneRange();
  r.collapse(true);
  return r;
}

function appendTail(container, tail) {
  const range = document.getSelection().getRangeAt(0);
  const block = findBlock(range.startContainer, container);
  if (!block || !caretAtBlockEnd(range, block) || /\s$/.test(block.textContent)) return;
  const node = range.startContainer;
  if (node.nodeType !== 3) return;
  node.appendData(tail);
  const r = document.createRange();
  r.setStart(node, node.length);
  collapseTo(r);
}

export function captureCaretAnchor(container) {
  const sel = document.getSelection();
  if (!container || !sel || !sel.rangeCount || !container.contains(sel.anchorNode)) return null;
  const block = topBlockOf(container, sel.anchorNode);
  if (!block) return { global: captureCaretOffset(container) };
  const range = sel.getRangeAt(0);
  const slot = block === container.lastElementChild && isEmptyParagraph(block);
  let anchorBid = null;
  let steps = 0;
  for (let cur = block.previousElementSibling, n = 1; cur; cur = cur.previousElementSibling, n++) {
    if (cur.dataset?.bid) { anchorBid = cur.dataset.bid; steps = n; break; }
  }
  if (!anchorBid) steps = [...container.children].indexOf(block);
  return {
    bid: block.dataset?.bid || null,
    anchorBid,
    steps,
    offset: captureCaretOffset(block) ?? 0,
    global: captureCaretOffset(container),
    tail: range.collapsed ? trailingSpace(container, range) : '',
    afterBr: brLeftOfCaret(sel),
    slot,
  };
}

// Liefert den Block, in den der Caret gesetzt wurde (null: Stufe 3 oder nichts).
export function restoreCaretAnchor(container, addr) {
  if (!container || !addr) return null;
  const kids = [...container.children];
  let block = addr.bid ? kids.find(el => el.dataset?.bid === addr.bid) : null;
  if (!block) {
    const from = addr.anchorBid ? kids.findIndex(el => el.dataset?.bid === addr.anchorBid) : 0;
    if (from >= 0) block = kids[Math.min(from + addr.steps, kids.length - 1)] || null;
  }
  if (!block) {
    restoreCaretAtOffset(container, addr.global);
    return null;
  }
  restoreCaretAtOffset(block, Math.min(addr.offset, (block.textContent || '').length));
  if (addr.afterBr) stepOverBreak(container);
  else if (addr.tail) appendTail(container, addr.tail);
  return block;
}
