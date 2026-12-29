'use strict';
// Wörtliches Belegzitat aus einer Stellenangabe der Kontinuitätsprüfung. Rein.
const { _refToString } = require('../namen');
const { citedSpans } = require('../../../../lib/dialog-quotes');

// Mindestgrösse eines Belegzitats. Kürzere «Zitate» (ein Kapitelname, ein Begriff,
// «Ja») taugen weder als Beleg noch als Fabrikations-Nachweis — sie gelten als «kein
// Zitat»: keine Beleg-Prüfung, keine Ortung über den Wortlaut.
const STELLE_QUOTE_MIN_CHARS = 12;
const STELLE_QUOTE_MIN_WORDS = 3;

// Ein Zitat, das direkt hinter «Kapitel»/«Abschnitt»/«Chapter»/«Teil» (ggf. mit Nummer,
// aber ohne Doppelpunkt) steht, ist vermutlich ein Kapitel-Titel («Kapitel «Die Flucht»:
// «Marek lag reglos»»). Weich: es zählt nur, wenn sonst kein Zitat bleibt — «Kapitel 3
// «Marek lag reglos …»» ohne Doppelpunkt ist ebenso denkbar.
const _TITLE_LEAD = /(?:kapitel|kap\.|abschnitt|unterkapitel|teil|chapter|ch\.|section|part)(?:\s+\d+)?\s*$/i;

function _normTitle(s) {
  return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Extrahiert das wörtliche Zitat aus einem stelle_a/stelle_b-String.
 *  Sammelt alle Zitat-Paare («…», »…«, „…“, “…”, "…", ‹…›, ›…‹, ‚…‘), verwirft
 *  Kapitel-Titel (direkt hinter «Kapitel …» bzw. gleich einem Namen aus `kapitel`) und
 *  Zitate unter der Mindestgrösse und nimmt das längste. Innere Zitate (ein „…“ oder
 *  «…» in einem «…») schneiden das äussere nicht ab. Leer, wenn kein taugliches Zitat da ist.
 *  Geteilt von der Verify-Stufe (pruefung/kontinuitaet-verify.js) und der Beleg-Prüfung beim Speichern
 *  (pruefung/kontinuitaet-save.js).
 *  @param {string} stelle
 *  @param {{kapitel?: string[]}} [opts]  Kapitelnamen des Befunds (Titel-Ausschluss) */
function _stelleQuote(stelle, { kapitel = null } = {}) {
  if (!stelle) return '';
  const titles = new Set((kapitel || []).map(k => _normTitle(_refToString(k))).filter(Boolean));
  const quotes = [];
  const titleLike = [];
  for (const { quote, before } of citedSpans(stelle)) {
    // Exakter Kapitelname des Befunds: nie ein Beleg.
    if (!titles.has(_normTitle(quote))) (_TITLE_LEAD.test(before) ? titleLike : quotes).push(quote);
  }
  const longest = (list) => {
    let best = '';
    for (const c of list) {
      if (c.length < STELLE_QUOTE_MIN_CHARS) continue;
      if (c.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length < STELLE_QUOTE_MIN_WORDS) continue;
      if (c.length > best.length) best = c;
    }
    return best;
  };
  return longest(quotes) || longest(titleLike);
}

module.exports = {
  _stelleQuote,
};
