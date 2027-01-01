'use strict';
// Wie stark hat sich ein Text geändert? Gemessen als Wort-MULTIMENGE: jedes
// Wort, das dazukam oder wegfiel, zählt einmal; Reihenfolge und Gross/Klein
// zählen nicht. Grob, aber robust gegen Umstellungen und billig genug, um es
// über viele Abschnitte zu rechnen.
//
// Konsumenten: Auto-Erledigt-Check der Ideen (routes/jobs/ideen-auto-check.js,
// «grössere Änderung seit dem Ausgangsstand») und das Veraltet-Signal des
// Ideen-Boards (lib/ideen-rewritten.js, «Abschnitt seit der Idee umgeschrieben»).

const { wordBag, bagSize } = require('./text-search');

/** Wie viele Wörter sind dazugekommen oder weggefallen (Multimenge)? Pure. */
function changedWordCount(before, after) {
  const a = wordBag(before), b = wordBag(after);
  let n = 0;
  for (const [w, c] of a) n += Math.max(0, c - (b.get(w) || 0));
  for (const [w, c] of b) n += Math.max(0, c - (a.get(w) || 0));
  return n;
}

module.exports = { wordBag, bagSize, changedWordCount };
