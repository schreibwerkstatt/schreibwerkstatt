'use strict';
// Wörtliche Suche von search_passages: Abschnitt um Abschnitt im Hauptprozess,
// in Scheiben (andere User kommen dazwischen dran) und mit Zeitdeckel.
//
// Am Deckel bleibt ein Teil des Buchs ungeprüft. Das MUSS im Ergebnis stehen
// (`timeout` → `incompleteFields`): sonst liest das Modell fehlende Treffer als
// «kommt nicht vor». Muster-Suchen laufen im Worker (regex-scan.js).

const { htmlToPlainText } = require('../../../lib/html-text');
const { literalMatches } = require('../../../lib/quote-verify');
const { throwIfAborted } = require('../../../lib/abort.js');
const { createPacer } = require('../../../lib/yield-loop');

const LITERAL_TIMEOUT_MS = 3000;

/** @returns {Promise<{ hits: Array<{ page, text, m }>, timeout: boolean }>} Treffer
 *  in der Reihenfolge von `pages`, höchstens `maxResults`. */
async function literalScan(pattern, pages, maxResults, signal) {
  const hits = [];
  const deadline = Date.now() + LITERAL_TIMEOUT_MS;
  const pace = createPacer();
  for (const page of pages) {
    await pace();
    throwIfAborted(signal);
    if (Date.now() > deadline) return { hits, timeout: true };
    const text = htmlToPlainText(page.body_html || '');
    if (!text) continue;
    for (const m of literalMatches(pattern, text, page.body_html || '')) {
      hits.push({ page, text, m });
      if (hits.length >= maxResults) return { hits, timeout: false };
    }
  }
  return { hits, timeout: false };
}

/** Ergebnisfelder eines am Zeitdeckel abgebrochenen Laufs. */
function incompleteFields(art, ms, rat) {
  return {
    incomplete: true,
    hint: `${art} nach ${ms / 1000} s abgebrochen — nur die Treffer bis dahin; spätere Abschnitte sind UNGEPRÜFT (nicht «ohne Treffer»). ${rat}`,
  };
}

module.exports = { literalScan, incompleteFields, LITERAL_TIMEOUT_MS };
