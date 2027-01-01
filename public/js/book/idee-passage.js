// Textstelle einer Idee: aus der Markierung bestimmen und im (inzwischen vielleicht
// geänderten) Abschnitt wiederfinden. Form `{ quote, bid, start }` wie auf dem Server
// (lib/idee-passage.js); der gespeicherte Text bekommt nie eine Marke.
//
// Gefunden wird über die Wörter (Satz- und Anführungszeichen zählen nicht), zuerst im
// gemerkten Block. Ausserhalb nur bei genügend langem Wortlaut: ein einzelnes Wort
// stünde sonst an irgendeiner anderen Stelle des Abschnitts.

import { domTextIndex, offsetsOfElement, offsetsOfRange, rangeAt, RUNTIME_TEXT_SEL } from '../shared/dom-text.js';
import { locateNearestWords, quoteIndex, MIN_MATCH_CHARS } from '../shared/text-search/quotes.js';
import { WORD_CHAR } from '../shared/text-search/chars.js';
import { isOpenIdee } from './ideen-shared.js';

// Muss zu PASSAGE_QUOTE_MAX in lib/idee-passage.js passen.
export const PASSAGE_QUOTE_MAX = 600;
const BID = 'data-bid';
const isWordChar = (ch) => !!ch && WORD_CHAR.test(ch);

export const collapseSpace = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** Markierung `[start, end)` als Wortlaut: auf ganze Wörter erweitert, an einer
 *  Wortgrenze gekappt. null, wenn kein Wort darin steht. Pure. */
export function passageText(text, start, end) {
  while (start < end && !isWordChar(text[start])) start++;
  while (end > start && !isWordChar(text[end - 1])) end--;
  if (start >= end) return null;
  while (start > 0 && isWordChar(text[start - 1])) start--;
  while (end < text.length && isWordChar(text[end])) end++;
  let quote = collapseSpace(text.slice(start, end));
  if (quote.length > PASSAGE_QUOTE_MAX) {
    quote = quote.slice(0, PASSAGE_QUOTE_MAX + 1).replace(/\s+\S*$/, '').slice(0, PASSAGE_QUOTE_MAX);
  }
  return { quote, start };
}

/** Stelle im Text: `{ start, end }` oder null. `block` = Lage des gemerkten Blocks im
 *  Text (null = nicht mehr da). `fullIndex`: liefert quoteIndex(text), nur bei Bedarf. Pure. */
export function findPassage(text, passage, block = null, fullIndex = () => quoteIndex(text)) {
  const near = passage.start || 0;
  if (block) {
    const hit = locateNearestWords(quoteIndex(text.slice(block.start, block.end)), passage.quote, near);
    if (hit) return { start: hit.start + block.start, end: hit.end + block.start };
  }
  // Ohne gemerkten Block gibt es nichts Genaueres als den Wortlaut.
  if (passage.bid && passage.quote.length < MIN_MATCH_CHARS) return null;
  return locateNearestWords(fullIndex(), passage.quote, (block?.start || 0) + near);
}

/** Textstelle einer DOM-Range innerhalb `root`, oder null. */
export function passageFromRange(root, range) {
  const index = domTextIndex(root, { skip: RUNTIME_TEXT_SEL });
  const at = offsetsOfRange(index, range);
  const found = at && passageText(index.text, at.start, at.end);
  if (!found) return null;
  const first = rangeAt(index, found.start, found.start + 1);
  const el = first?.startContainer.parentElement.closest(`[${BID}]`);
  const block = el && root.contains(el) ? offsetsOfElement(index, el) : null;
  return {
    quote: found.quote,
    bid: block ? el.getAttribute(BID) : null,
    start: block ? found.start - block.start : null,
  };
}

/** Sucht mehrere Stellen in `root`; der Text wird dafür einmal gelesen. */
export function passageLocator(root) {
  const index = domTextIndex(root, { skip: RUNTIME_TEXT_SEL });
  let full = null;
  return (passage) => {
    const el = passage.bid ? root.querySelector(`[${BID}="${CSS.escape(passage.bid)}"]`) : null;
    const hit = findPassage(index.text, passage, el && offsetsOfElement(index, el), () => (full ??= quoteIndex(index.text)));
    return hit && rangeAt(index, hit.start, hit.end);
  };
}

/** Offene Ideen mit Stelle am Abschnitt, als Datenquelle der Marken
 *  (Root-Feld `currentPageIdeePassages`). Pure. */
export function openPassages(ideen, pageId) {
  return (ideen || [])
    .filter(i => i.passage && isOpenIdee(i) && String(i.page_id) === String(pageId))
    .map(i => ({ id: i.id, passage: i.passage }));
}
