// Hat der Autor einen KI-Vorschlag von Hand in den Text eingearbeitet? (pure, ohne DOM)
// Geteilt von der Karte (chat/page-chat-marks.js) und dem Abschnitts-Chat-Job
// (Verlaufsnotiz, lib/chat-history-note.js über lib/esm-bridge.js): beide müssen denselben
// Vorschlag für eingearbeitet halten.
//
// Gemessen an Wortfolgen (je drei Wörter), die der Ersatz NEU bringt, also nicht schon
// im Original stehen. Steht ein Teil davon im Abschnitt, hat der Autor den Vorschlag
// umgeschrieben übernommen. Schwelle geeicht an 141 nicht geklickten Prod-Vorschlägen:
// gegen die Fassung VOR der Antwort kein Fehltreffer, gegen die heutige 30 Treffer.

import { words } from '../shared/text-search/words.js';

const MIN_SHARE = 0.3;
const MIN_HITS = 4;

/** Wortfolgen eines Klartexts als Menge. */
export function wordTriples(text) {
  const w = words(text);
  const out = new Set();
  for (let i = 0; i + 2 < w.length; i++) out.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
  return out;
}

/** Wortfolgen eines HTML-Stands (Tags und Entities trennen Wörter). */
export function wordTriplesFromHtml(html) {
  return wordTriples(String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/&[#\w]+;/g, ' '));
}

/**
 * @param {Set<string>} pageTriples  Wortfolgen des aktuellen Abschnitts
 * @param {string} original
 * @param {string} ersatz
 */
export function isWorkedIn(pageTriples, original, ersatz) {
  if (!pageTriples?.size) return false;
  const old = wordTriples(original);
  let fresh = 0;
  let hits = 0;
  for (const t of wordTriples(ersatz)) {
    if (old.has(t)) continue;
    fresh++;
    if (pageTriples.has(t)) hits++;
  }
  return hits >= MIN_HITS && hits / fresh >= MIN_SHARE;
}
