import { WORD_POPOVER_CLASS, WORD_POPOVER_SEL } from '../../word-popover/word-popover.js';

// MutationObserver-Filter: Mutationen nur an einem Wort-Popover (eigener
// Befund oder Stilmarkierung, contenteditable="false"-Insel) loesen keinen
// Re-Check aus, der die Squiggles verwerfen wuerde. Entfernte Knoten zaehlen
// ueber ihre eigene Klasse oder das Ziel der Mutation.
function inWordPopover(n) {
  const el = n && n.nodeType === 1 ? n : n?.parentElement;
  return !!el?.closest?.(WORD_POPOVER_SEL);
}

export function isPopoverOnlyMutation(m) {
  if (m.type === 'characterData' || m.type === 'attributes') {
    return inWordPopover(m.target);
  }
  if (m.type === 'childList') {
    const added = m.addedNodes ? Array.from(m.addedNodes) : [];
    const removed = m.removedNodes ? Array.from(m.removedNodes) : [];
    if (added.length === 0 && removed.length === 0) return false;
    if (inWordPopover(m.target)) return true;
    const isPopover = (n) => n.nodeType === 1 && !!n.classList?.contains(WORD_POPOVER_CLASS);
    return added.every(isPopover) && removed.every(isPopover);
  }
  return false;
}
