'use strict';
// Textstelle einer Idee aus einem Request oder Bundle lesen: `{ quote, bid, start }`.
// Tolerant: eine unbrauchbare Stelle fällt weg, die Idee nicht — sonst verlöre das
// Nachspielen aus der Offline-Warteschlange den Text wegen eines Nebenfelds.

// Muss zu PASSAGE_QUOTE_MAX in public/js/book/idee-passage.js passen (kappt beim Erfassen).
const PASSAGE_QUOTE_MAX = 600;
const BID = /^[0-9a-f]{1,32}$/i;

/** → `{ quote, bid, start }` oder null. */
function normalizeIdeePassage(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.quote !== 'string') return null;
  const quote = raw.quote.slice(0, PASSAGE_QUOTE_MAX * 2).replace(/\s+/g, ' ').trim();
  if (!quote || quote.length > PASSAGE_QUOTE_MAX) return null;
  const bid = typeof raw.bid === 'string' && BID.test(raw.bid) ? raw.bid : null;
  const start = bid && Number.isSafeInteger(raw.start) && raw.start >= 0 ? raw.start : null;
  return { quote, bid, start };
}

module.exports = { normalizeIdeePassage, PASSAGE_QUOTE_MAX };
