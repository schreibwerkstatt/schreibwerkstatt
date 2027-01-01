// Text eines gerenderten Abschnitts als eine Zeichenkette, mit Rückweg zu den
// Textknoten. Zwischen zwei Blöcken und an jedem `<br>` steht ein '\n', das keinem
// Knoten gehört: sonst verschmölze «…Lea</p><p>Sie…» zu «LeaSie».
//
// Konsumenten: Figuren/Orte (editor/notebook/entities.js), Fundstellen-Sprung
// (book/passage-highlight.js), Textstellen der Ideen (book/idee-passage.js).

const BLOCK_SEL = 'p,div,h1,h2,h3,h4,h5,h6,li,ul,ol,blockquote,pre,figure,figcaption,table,caption,tr,td,th';
const BLOCK_SEP = '\n';

// Zur Laufzeit eingesetzt, kein Manuskripttext: Popover im Editor, Ersatzvorschläge
// und gerenderte Diagramme der Leseansicht, Vorschau-Nummern der Legenden.
export const RUNTIME_TEXT_SEL = '.word-popover, .lt-popover, .lt-badge, ins.lektorat-ins, ins.chat-mark-ins, .mermaid-render, .xref-num';

/** → `{ nodes, starts, text }`; `starts[i]` = Anfang von `nodes[i]` in `text`.
 *  `skip`: Selektor, dessen Teilbäume wegfallen. */
export function domTextIndex(root, { skip = null } = {}) {
  const nodes = [], starts = [], parts = [];
  if (!root) return { nodes, starts, text: '' };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    skip ? (n) => (n.nodeType === 1 && n.matches(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) : null);
  let acc = 0, prevBlock = null, sawBreak = false, n;
  while ((n = walker.nextNode())) {
    if (n.nodeType === 1) {
      if (n.tagName === 'BR') sawBreak = true;
      continue;
    }
    const block = n.parentElement?.closest(BLOCK_SEL) || root;
    if (nodes.length > 0 && (sawBreak || block !== prevBlock)) {
      parts.push(BLOCK_SEP);
      acc += BLOCK_SEP.length;
    }
    sawBreak = false;
    prevBlock = block;
    nodes.push(n);
    starts.push(acc);
    parts.push(n.nodeValue);
    acc += n.nodeValue.length;
  }
  return { nodes, starts, text: parts.join('') };
}

/** Bildet nach `start` sortierte, ueberlappungsfreie Treffer ([start, end) im
 *  Match-Text) auf (Node, Offset) ab. Ein monotoner Zeiger ueber die Text-Nodes
 *  — Aufwand Nodes + Treffer statt Nodes × Treffer (bei einem langen Abschnitt
 *  mit vielen Namen sonst der teuerste Schritt jedes Recomputes). Liefert je
 *  Treffer `{ startNode, startOffset, endNode, endOffset }` oder null, wenn ein
 *  Rand in einem Block-Trenner liegt. Pure (nur `nodeValue` wird gelesen). */
export function locateOffsets(nodes, starts, hits) {
  const out = [];
  const lens = new Array(nodes.length);
  const len = (i) => (lens[i] ??= nodes[i].nodeValue.length);
  let i = 0;
  for (const h of hits) {
    // `>=`: am Ende eines Knotens beginnt kein Treffer, er gehört in den nächsten
    // («Er war <strong>wirklich</strong>»: Start im fetten Wort).
    while (i < nodes.length && h.start >= starts[i] + len(i)) i++;
    if (i >= nodes.length || h.start < starts[i]) { out.push(null); continue; }
    let j = i;
    while (j < nodes.length && h.end > starts[j] + len(j)) j++;
    if (j >= nodes.length || h.end < starts[j]) { out.push(null); continue; }
    out.push({ startNode: nodes[i], startOffset: h.start - starts[i], endNode: nodes[j], endOffset: h.end - starts[j] });
    i = j;
  }
  return out;
}

/** DOM-Range zu einer Stelle im Text, oder null. */
export function rangeAt(index, start, end) {
  const [p] = locateOffsets(index.nodes, index.starts, [{ start, end }]);
  if (!p) return null;
  const r = document.createRange();
  try { r.setStart(p.startNode, p.startOffset); r.setEnd(p.endNode, p.endOffset); } catch { return null; }
  return r;
}

/** Gegenrichtung: `{ start, end }` der Range im Text, null ohne Text darin. */
export function offsetsOfRange(index, range) {
  let start = -1, end = -1;
  index.nodes.forEach((n, i) => {
    if (!range.intersectsNode(n)) return;
    const from = n === range.startContainer ? range.startOffset : 0;
    const to = n === range.endContainer ? range.endOffset : n.nodeValue.length;
    if (to <= from) return;
    if (start < 0) start = index.starts[i] + from;
    end = index.starts[i] + to;
  });
  return start < 0 ? null : { start, end };
}

/** `{ start, end }` des Texts in `el`, null ohne. */
export function offsetsOfElement(index, el) {
  let start = -1, end = -1;
  index.nodes.forEach((n, i) => {
    if (!el.contains(n)) return;
    if (start < 0) start = index.starts[i];
    end = index.starts[i] + n.nodeValue.length;
  });
  return start < 0 ? null : { start, end };
}
