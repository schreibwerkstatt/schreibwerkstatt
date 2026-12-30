// Wirkt Fett/Kursiv auf der Markierung überhaupt? Setzt die Absatzart es schon
// (Überschrift fett, Zitat kursiv), bleibt der Befehl ohne Folge:
// shared/inline-format.js#applyInlineCommand entfernt den Inline-`style`, mit dem
// der Browser umschalten wollte. Dieselbe Schwelle wie dort (INLINE_CSS_CHECK);
// jenes Modul gehört zum stabilisierten Focus-Editor und bleibt unberührt.

import { CARET_BLOCK_SEL, findBlock } from '../../shared/dom-block.js';
import { trimBlockEnd } from './range-end.js';

const RULES = {
  bold: { tags: 'b, strong', on: (cs) => (parseInt(cs.fontWeight, 10) || 400) >= 600 },
  italic: { tags: 'i, em', on: (cs) => cs.fontStyle === 'italic' || cs.fontStyle === 'oblique' },
};

/**
 * true, wenn jeder markierte Block das Format schon per CSS trägt und kein
 * eigenes `<strong>`/`<em>` darin liegt — das liesse sich entfernen.
 * @param {'bold'|'italic'} command
 */
export function inlineInert(command, liveRange, editEl) {
  const range = trimBlockEnd(liveRange, editEl);
  const { tags, on } = RULES[command];
  const inert = (block) => !!block && on(getComputedStyle(block));
  const first = findBlock(range.startContainer, editEl);
  // Der Normalfall (Fliesstext) endet hier, auch bei einem ganz markierten Abschnitt.
  if (!inert(first) || !inert(findBlock(range.endContainer, editEl))) return false;
  const node = range.commonAncestorContainer;
  const root = node.nodeType === 1 ? node : node.parentElement;
  if (root.closest(tags)) return false;
  for (const el of root.querySelectorAll(`${CARET_BLOCK_SEL}, ${tags}`)) {
    if (!range.intersectsNode(el)) continue;
    if (el.matches(tags) || !inert(el)) return false;
  }
  return true;
}
