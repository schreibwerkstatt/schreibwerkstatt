// DOM-Seite der Gedankenstrich-Regel (shared/dash-rule.js): je Block den Text
// über Inline-Tags hinweg linear lesen, Ersetzungen auf die Text-Nodes zurückführen.
//
// Skip wie beim Anführungszeichen-Walk (<pre>, <code> …), dazu Nachrichten eines
// SMS-/Chat-Verlaufs: dort gehört die getippte Zeichensetzung zur Nachricht.

import { QUOTE_BLOCK_SEL, collectTextNodes, textWithBreaks } from './quote-normalize/walk.js';
import { dashEdits, detectDashStyle } from '../../shared/dash-rule.js';

const THREAD_SEL = '.msg-thread';

function _processBlock(nodes, style, opts) {
  let text = '';
  const spans = [];
  for (const node of nodes) {
    if (node.nodeType === 1) { text += '\n'; continue; } // <br>
    const at = text.length;
    // Umbruch im Quelltext ist im Editor ein Leerzeichen, keine Zeilengrenze.
    text += node.nodeValue.replace(/[\n\r\t]/g, ' ');
    spans.push({ node, at, end: text.length });
  }
  const edits = dashEdits(text, style, opts);
  // Von hinten: frühere Offsets bleiben gültig.
  for (const e of edits.slice().reverse()) {
    let ersatz = e.text;
    for (const s of spans) {
      const from = Math.max(e.from, s.at);
      const to = Math.min(e.to, s.end);
      if (from >= to) continue;
      const v = s.node.nodeValue;
      s.node.nodeValue = v.slice(0, from - s.at) + ersatz + v.slice(to - s.at);
      ersatz = '';
    }
  }
  return edits.length;
}

/** Bindestriche als Gedankenstriche in `rootEl` umsetzen; Rückgabe = Anzahl.
 *  Stil: was der Abschnitt durchhält, sonst `fallback` (Buch-Region). */
export function normalizeDashes(rootEl, fallback, opts = {}) {
  if (!rootEl || !fallback) return 0;
  const style = detectDashStyle(textWithBreaks(rootEl), fallback);
  let blocks = Array.from(rootEl.querySelectorAll(QUOTE_BLOCK_SEL));
  if (!blocks.length) blocks = [rootEl];
  let total = 0;
  for (const b of blocks) {
    if (b.closest?.(THREAD_SEL)) continue;
    b.normalize?.();
    const nodes = [];
    collectTextNodes(b, nodes, QUOTE_BLOCK_SEL);
    if (nodes.length) total += _processBlock(nodes, style, opts);
  }
  return total;
}
