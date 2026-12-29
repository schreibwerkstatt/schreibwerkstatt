// DOM-Seite der Gedankenstrich-Regel (shared/dash-rule.js): je Block den Text
// über Inline-Tags hinweg linear lesen, Ersetzungen auf die Text-Nodes zurückführen.
//
// `editTextBlocks` ist der gemeinsame Durchlauf, auch für ./space-normalize.js.
//
// Skip wie beim Anführungszeichen-Walk (<pre>, <code> …), dazu Nachrichten eines
// SMS-/Chat-Verlaufs: dort gehört die getippte Zeichensetzung zur Nachricht.

import { QUOTE_BLOCK_SEL, collectTextNodes, textWithBreaks } from './quote-normalize/walk.js';
import { dashEdits, detectDashStyle, OBJECT_CHAR } from '../../shared/dash-rule.js';

const THREAD_SEL = '.msg-thread';
const LINE_SEL = `br, pre, ${QUOTE_BLOCK_SEL}`;

function _processBlock(nodes, editsOf, keepBreaks) {
  let text = '';
  const spans = [];
  for (const node of nodes) {
    // <br> und innerer Block enden die Zeile; Code, Bild und leeres Element stehen
    // als ein Zeichen im Satz.
    if (node.nodeType === 1) { text += node.matches(LINE_SEL) ? '\n' : OBJECT_CHAR; continue; }
    const at = text.length;
    // Umbruch im Quelltext ist im Editor ein Leerzeichen, keine Zeilengrenze.
    text += keepBreaks ? node.nodeValue : node.nodeValue.replace(/[\n\r\t]/g, ' ');
    spans.push({ node, at, end: text.length });
  }
  const edits = editsOf(text);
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

/** Je Block `editsOf(text)` → `{ from, to, text }[]` anwenden (über Inline-Tags
 *  hinweg); Rückgabe = Anzahl. `skip`: Selektor weiterer Blöcke, die stehen bleiben;
 *  `keepBreaks`: rohe Umbrüche im Quelltext als `\n` zeigen statt als Leerzeichen. */
export function editTextBlocks(rootEl, editsOf, { skip = null, keepBreaks = false } = {}) {
  const skipSel = skip ? `${THREAD_SEL}, ${skip}` : THREAD_SEL;
  let blocks = Array.from(rootEl.querySelectorAll(QUOTE_BLOCK_SEL));
  if (!blocks.length) blocks = [rootEl];
  let total = 0;
  for (const b of blocks) {
    if (b.closest?.(skipSel)) continue;
    b.normalize?.();
    const nodes = [];
    collectTextNodes(b, nodes, QUOTE_BLOCK_SEL, { gaps: true });
    if (nodes.length) total += _processBlock(nodes, editsOf, keepBreaks);
  }
  return total;
}

/** Bindestriche als Gedankenstriche in `rootEl` umsetzen; Rückgabe = Anzahl.
 *  Stil: was der Abschnitt durchhält, sonst `fallback` (Buch-Region). */
export function normalizeDashes(rootEl, fallback, opts = {}) {
  if (!rootEl || !fallback) return 0;
  const style = detectDashStyle(textWithBreaks(rootEl), fallback);
  return editTextBlocks(rootEl, (text) => dashEdits(text, style, opts));
}
