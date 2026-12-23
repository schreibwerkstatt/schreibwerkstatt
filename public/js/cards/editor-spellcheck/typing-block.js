// Tipp-Absatz: das Block-Element, in dem zuletzt getippt wurde.
//
// LanguageTool markiert manche Treffer mit `ignoreForIncompleteSentence` —
// „nicht melden, solange der Satz noch geschrieben wird" (fehlendes
// Satzzeichen am Absatzende, offenes Anfuehrungszeichen). Ohne Ruecksicht
// darauf markiert jede Tipp-Pause das Ende des halben Satzes. Solche Treffer
// bleiben im Tipp-Absatz verborgen, bis der Cursor ihn verlaesst (anderer
// Absatz oder ausserhalb des Editors); dann meldet `onLeave`, und der
// Controller zeigt sie ohne neue Anfrage.

import { blockAncestor } from './mapping.js';

export function createTypingBlock({ root, onLeave }) {
  let block = null;

  function caretBlock() {
    const sel = root.ownerDocument.getSelection?.();
    if (!sel || !sel.rangeCount) return null;
    return blockAncestor(sel.focusNode, root);
  }

  function onSelectionChange() {
    if (!block) return;
    if (caretBlock() === block) return;
    block = null;
    onLeave();
  }

  return {
    // Am `input` des Roots: der Absatz unter dem Cursor ist jetzt in Arbeit.
    noteInput() { block = caretBlock(); },
    // Bleibt der Treffer (mit seiner Range) vorerst verborgen?
    hides(match, range) {
      if (block && !block.isConnected) block = null;
      return !!(match.ignoreForIncompleteSentence && block && block.contains(range.startContainer));
    },
    start() { root.ownerDocument.addEventListener('selectionchange', onSelectionChange); },
    stop() {
      root.ownerDocument.removeEventListener('selectionchange', onSelectionChange);
      block = null;
    },
  };
}
