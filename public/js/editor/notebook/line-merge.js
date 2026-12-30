// Notebook-Editor: Zeilen verschmelzen und Auswahlen löschen, ohne dass
// Chromium seinen nativen Merge fährt. Der bäckt beim Verschmelzen verschieden
// gestylter Blöcke (Absatz ↔ Zitat, Absatz ↔ Verlaufszeile, Listenzeile mit
// Unterliste) die berechneten CSS-Werte als Inline-`style` ein — die harte Regel
// „Löschen an Blockgrenzen" in public/js/editor/CLAUDE.md.
//
// Framework-frei und ohne Toolbar-`this`: Konsumenten sind die Keydown-Handler
// der Notebook-Toolbar (toolbar/keydown-delete.js, toolbar/keydown.js) und der
// Cut-Pfad des Notebooks (edit/input.js). Nicht in shared/: der Focus-Editor
// und der Standalone-Mount der nativen Clients nutzen diese Pfade nicht.

import { findBlock } from '../shared/dom-block.js';
import { mergeBlocksManually, deepestLastLine } from '../shared/block-edge.js';
import { TODO_ITEM_SEL, TODO_TEXT_SEL, TODO_BOX_SEL } from '../shared/todo-html.js';
import { closestMsgLine, isMsgThreadEl } from '../../messages/msg-html.js';

export const isListEl = (n) => n?.nodeType === 1 && (n.tagName === 'UL' || n.tagName === 'OL');

// Direkte Unterlisten einer Listenzeile.
export function directLists(el) {
  return el ? Array.from(el.children).filter(isListEl) : [];
}

// Die Zeilen der Unterlisten von `li` rücken an dessen Stelle (eine Ebene
// höher), in Dokumentordnung. Nötig, bevor `li` verschwindet oder sein Inhalt in
// einen Block wandert, der keine Liste tragen darf (`<p>`, Überschrift).
export function promoteSubLists(li) {
  const parent = li?.parentNode;
  for (const list of directLists(li)) {
    if (isListEl(parent)) {
      while (list.firstChild) parent.insertBefore(list.firstChild, li);
      list.remove();
    } else {
      parent?.insertBefore(list, li.nextSibling);
    }
  }
}

// Letzte sichtbare Zeile eines Blocks (Listenzeile mit Unterliste → tiefste
// letzte Zeile darin): shared/block-edge.js, auch vom Fokus-Merge genutzt.
export { deepestLastLine };

// Import-/Paste-Markup trägt Unterlisten auch direkt in der Liste (`ul > ul`,
// ohne Elternpunkt). Als Nachbar einer Zeile zählt dann deren erste bzw.
// tiefste letzte Zeile — sonst hinge ein Merge Text lose ins `<ul>`.
function lineOfSibling(el, last) {
  let cur = el;
  for (let guard = 16; guard > 0 && isListEl(cur); guard--) {
    cur = last ? cur.lastElementChild : cur.firstElementChild;
  }
  if (cur?.tagName !== 'LI') return null;
  return last ? deepestLastLine(cur) : cur;
}

// Zeile vor einer Listenzeile in Leserichtung (über Ebenen hinweg), sonst null.
export function prevListLine(li) {
  const prev = li.previousElementSibling;
  if (prev) {
    const line = lineOfSibling(prev, true);
    if (line) return line;
  }
  const up = li.parentNode?.parentNode;
  if (up?.tagName === 'LI') return up;
  // Erste Zeile einer verwaisten Unterliste (`ul > ul`): Vorgänger ist die Zeile
  // vor dieser Liste.
  return isListEl(up) && li.parentNode.previousElementSibling
    ? lineOfSibling(li.parentNode.previousElementSibling, true) : null;
}

// Zeile nach einer Listenzeile in Leserichtung (über Ebenen hinweg), sonst null.
export function nextListLine(li) {
  const sub = directLists(li)[0]?.firstElementChild;
  if (sub) return sub;
  let n = li;
  let guard = 16;
  while (guard-- > 0 && n?.tagName === 'LI') {
    const line = n.nextElementSibling && lineOfSibling(n.nextElementSibling, false);
    if (line) return line;
    const up = n.parentNode?.parentNode;
    if (up?.tagName !== 'LI') break;
    n = up;
  }
  return null;
}

// Steht der (kollabierte) Caret am Ende des eigenen Textes einer Listenzeile —
// also vor ihrer ersten Unterliste? Ohne Unterliste: am Zeilenende.
export function caretAtLineEnd(range, block) {
  if (!range.collapsed) return false;
  const r = document.createRange();
  r.setStart(range.startContainer, range.startOffset);
  const sub = block.tagName === 'LI' ? directLists(block)[0] : null;
  if (sub) r.setEndBefore(sub);
  else r.setEnd(block, block.childNodes.length);
  return r.toString().length === 0;
}

// Text-Träger einer Zeile: in der Checkbox-Liste das `.todo-text`-Span (die
// Checkbox ist Struktur, nie Inhalt), sonst der Block selbst.
export function lineTextEl(block) {
  if (block?.matches?.(TODO_ITEM_SEL)) return block.querySelector(TODO_TEXT_SEL) || block;
  return block;
}

// Verschmilzt `source` ans Ende von `receiver` wie `mergeBlocksManually`, aber
// listenfest: Unterlisten der Quelle rücken an ihre Stelle (statt in einem
// `<p>` zu landen), und eine Unterliste des Empfängers bleibt HINTER dem
// angehängten Text stehen (statt dass der Text hinter ihr landet).
export function mergeLines(receiver, source) {
  if (source.tagName === 'LI') promoteSubLists(source);
  const held = receiver.tagName === 'LI' ? directLists(receiver) : [];
  held.forEach((l) => l.remove());
  mergeBlocksManually(receiver, source);
  for (const l of held) {
    if (l.querySelector('li')) receiver.appendChild(l);
  }
}

// Leer gewordene Hüllen ab `node` aufwärts entfernen (bis `root` exklusive).
export function removeEmptyAncestors(node, root) {
  let cur = node;
  let guard = 16;
  while (guard-- > 0 && cur && cur !== root && cur.isConnected && root.contains(cur)) {
    const parent = cur.parentNode;
    if (cur.nodeType !== 1 || cur.children.length || (cur.textContent || '').trim()) break;
    cur.remove();
    cur = parent;
  }
}

// Äusserste atomare Insel (Chip, Tabelle, Diagramm, Bildnachweis —
// `contenteditable="false"`), in der `node` steckt, innerhalb von `root`; sonst
// null.
function atomicIsland(node, root) {
  let hit = null;
  for (let el = node?.nodeType === 3 ? node.parentNode : node; el && el !== root; el = el.parentNode) {
    if (el.nodeType === 1 && el.getAttribute('contenteditable') === 'false') hit = el;
  }
  return hit && root.contains(hit) ? hit : null;
}

// Dort beginnt oder endet keine Auswahl, die wir selbst löschen.
const inAtomic = (node, root) => !!atomicIsland(node, root);

// Auswahl-Enden, die in einer atomaren Insel liegen, an deren Rand ziehen —
// `Range.deleteContents` kennt `contenteditable="false"` nicht und schnitte
// sonst Zeilen aus einer Tabelle oder Zeichen aus einem Chip. Liegen beide Enden
// in derselben Insel, bleibt eine leere Auswahl hinter ihr.
export function clipRangeToEditable(range, root) {
  const start = atomicIsland(range.startContainer, root);
  if (start) range.setStartAfter(start);
  const end = atomicIsland(range.endContainer, root);
  if (end) range.setEndBefore(end);
}

// Zeilen eines Code-Blocks aus Import/Paste tragen `\n` statt `<br>`. Verlässt
// sein Inhalt den `<pre>` (Absatz, Zitat- oder Listenzeile), kollabierten die
// `\n` dort zu Leerzeichen und der Code zu einer Zeile: vorher in `<br>` wandeln —
// dieselbe Form wie ein im Editor getippter Code-Block, dessen Zeilen als weiche
// Umbrüche mitwandern. Ein `\n` ganz am Ende ist keine Zeile (der `<pre>` zeigt
// ihn nicht) und fällt weg.
export function preLinesToBr(pre) {
  const texts = [];
  const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n);
  const last = texts[texts.length - 1];
  let leaf = last;
  while (leaf && leaf !== pre && !leaf.nextSibling) leaf = leaf.parentNode;
  if (leaf === pre) last.data = last.data.replace(/\r?\n$/, '');
  for (const t of texts) {
    if (!/[\r\n]/.test(t.data)) continue;
    const frag = document.createDocumentFragment();
    t.data.split(/\r?\n/).forEach((part, i) => {
      if (i) frag.appendChild(document.createElement('br'));
      if (part) frag.appendChild(document.createTextNode(part));
    });
    t.replaceWith(frag);
  }
}

// Löscht die aktuelle Auswahl selbst, wenn sie über eine Blockgrenze reicht:
// Inhalt dazwischen weg (`Range.deleteContents`), dann die beiden Randblöcke
// über `mergeLines` zusammenführen und leere Hüllen räumen. Innerhalb eines
// Blocks bleibt es beim Browser (dort entsteht kein Inline-`style`).
// Rückgabe: true = gelöscht, Caret steht an der Naht.
export function deleteRangeClean(root) {
  return _deleteRange(root) && joinThreadsAtCaret(root);
}

// Zwei Nachrichtenverläufe direkt untereinander sind ein Gespräch: steht der
// Caret nach einem Löschgriff in einem Verlauf und grenzt davor oder dahinter
// ein weiterer an, werden sie einer. Bewegt werden immer die Zeilen des
// Nachbarn, nie die mit dem Caret. Rückgabe: immer true (Ende einer Lösch-Kette).
export function joinThreadsAtCaret(root) {
  const sel = root ? document.getSelection() : null;
  const line = sel?.rangeCount ? closestMsgLine(sel.getRangeAt(0).startContainer, root) : null;
  const thread = line?.parentNode;
  const prev = thread?.previousElementSibling;
  if (isMsgThreadEl(prev)) { thread.prepend(...prev.childNodes); prev.remove(); }
  const next = thread?.nextElementSibling;
  if (isMsgThreadEl(next)) { thread.append(...next.childNodes); next.remove(); }
  return true;
}

function _deleteRange(root) {
  const sel = root ? document.getSelection() : null;
  if (!sel || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  if (range.collapsed || !root.contains(range.startContainer) || !root.contains(range.endContainer)) return false;
  if (inAtomic(range.startContainer, root) || inAtomic(range.endContainer, root)) return false;
  // Firefox legt Strg+A an die Wurzel selbst (root, 0)…(root, n): auf Anfang
  // des ersten bzw. Ende des letzten Blocks ziehen, sonst findet `findBlock`
  // keinen Randblock und der Default tippt als losen Text unter die Wurzel.
  const first = range.startContainer === root ? root.childNodes[range.startOffset] : null;
  if (first?.nodeType === 1) range.setStart(first, 0);
  if (range.endContainer === root && range.endOffset > 0) {
    const last = root.childNodes[range.endOffset - 1];
    if (last?.nodeType === 1) range.setEnd(last, last.childNodes.length);
  }
  const a = findBlock(range.startContainer, root);
  const b = findBlock(range.endContainer, root);
  if (!a || !b || a === b) return false;
  // Die Checkbox der Startzeile ist Struktur, nie Löschziel: beginnt die Auswahl
  // vor ihr (Ziehen vom linken Rand, Shift+Pos1), beginnt sie dahinter.
  const box = a.matches?.(TODO_ITEM_SEL) ? a.querySelector(TODO_BOX_SEL) : null;
  const boxText = box ? a.querySelector(TODO_TEXT_SEL) : null;
  if (boxText && range.isPointInRange(box, 0)) range.setStart(boxText, 0);
  // Endet die Auswahl am Anfang des Folgeblocks (Dreifachklick, Shift+↓ vom
  // Zeilenanfang), ist dieser nicht markiert: nur bis zur Grenze löschen, nichts
  // hereinziehen.
  const endProbe = document.createRange();
  endProbe.selectNodeContents(b);
  endProbe.setEnd(range.endContainer, range.endOffset);
  // Eine Checkbox im Probe-Bereich ist Struktur, kein Inhalt: endet die Auswahl
  // vor dem Text einer Checkbox-Zeile, endet sie am Zeilenanfang — und darf die
  // Checkbox dann nicht mitlöschen (Ende vor die Zeile).
  const probe = endProbe.cloneContents();
  const endsAtStart = !endProbe.toString().length && !probe.querySelector('br, img');
  if (endsAtStart && probe.querySelector('input')) range.setEnd(b, 0);
  range.deleteContents();
  if (endsAtStart) {
    const host = lineTextEl(a);
    if (!a.isConnected || !host) return true;
    // Leer gewordene Zeile: Caret-Platzhalter, und der Caret steht IN ihr —
    // an einem leeren Textknoten schöbe Chromium ihn in den Folgeblock.
    if (!(host.textContent || '').trim() && !host.querySelector('br, img')) {
      host.replaceChildren(document.createElement('br'));
      range.setStart(host, 0);
    }
    sel.removeAllRanges();
    range.collapse(true);
    sel.addRange(range);
    return true;
  }
  const receiver = lineTextEl(a);
  const source = lineTextEl(b);
  if (!a.isConnected || !b.isConnected || receiver === source) {
    sel.removeAllRanges();
    range.collapse(true);
    sel.addRange(range);
    return true;
  }
  const after = b.parentNode;
  // Eine Checkbox-Zeile verliert beim Verschmelzen ihr Span; die Zeile selbst
  // (mit Checkbox) muss mit, sonst bliebe eine leere Checkbox-Zeile stehen.
  const sourceRow = source !== b ? b : null;
  // Steckt die Quelle in der Unterliste des Empfängers, nicht vorher ausräumen —
  // `mergeLines` hält diese Unterliste selbst fest.
  mergeLines(receiver, source);
  if (sourceRow?.isConnected) sourceRow.remove();
  removeEmptyAncestors(after, root);
  // War alles markiert (Strg+A), sind beide Randblöcke leer: der Empfänger
  // braucht seinen Caret-Slot, und der Caret muss IN ihm stehen — vor einem
  // kindlosen `<p>` setzt Chromium das nächste Zeichen als losen Text unter die
  // Wurzel (Invariante 8, Caret-Slot).
  if (receiver.isConnected && !(receiver.textContent || '').length && !receiver.querySelector('br, img')) {
    receiver.replaceChildren(document.createElement('br'));
    const r = document.createRange();
    r.setStart(receiver, 0);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  }
  return true;
}

// Teilt `wrapper` (Gedicht, Checkbox-Liste, Verlauf) an der Zeile `line`: die
// Zeile verschwindet, an ihrer Stelle steht ein leerer Absatz zwischen den
// beiden Hälften. Ist `line` die letzte Zeile, steht der Absatz einfach hinter
// dem Block (= Block verlassen). `keepTail: false` (Fokusmodus): Absatz hinter
// dem ganzen Block, die Folgezeilen bleiben drin. Liefert den neuen Absatz.
// `insert`: statt des leeren Absatzes steht dieser Block zwischen den Hälften
// (Slash-Menü: Überschrift aus einer Zitatzeile). Gezählt werden alle Knoten
// hinter der Zeile, nicht nur Elemente — ein Zitat aus Import-Markup trägt
// seinen Text auch ohne `<p>`.
export function splitWrapperAtLine(line, wrapper, { keepTail = true, insert = null } = {}) {
  const out = insert || document.createElement('p');
  if (!insert) out.appendChild(document.createElement('br'));
  const rest = [];
  if (keepTail) {
    for (let n = line.nextSibling; n; n = n.nextSibling) rest.push(n);
  }
  line.remove();
  wrapper.parentNode.insertBefore(out, wrapper.nextSibling);
  if (rest.some((n) => n.nodeType === 1 || (n.textContent || '').trim())) {
    // Eigene Hülle statt `cloneNode`: die Block-ID (`data-bid`) darf nicht
    // doppelt im Dokument stehen.
    // Übrige Attribute reisen mit (Quellen-Zeiger `data-src` am Blockzitat).
    const tail = document.createElement(wrapper.localName);
    for (const a of wrapper.attributes) {
      if (a.name !== 'data-bid' && a.name !== 'id') tail.setAttribute(a.name, a.value);
    }
    rest.forEach((n) => tail.appendChild(n));
    out.insertAdjacentElement('afterend', tail);
  } else {
    rest.forEach((n) => n.remove());
  }
  if (!wrapper.children.length && !(wrapper.textContent || '').trim()) wrapper.remove();
  return out;
}
