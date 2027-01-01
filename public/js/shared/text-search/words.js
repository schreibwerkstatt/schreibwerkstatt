// Wörter und Namen im Text: zerlegen, als ganzes Wort suchen, Wortmengen vergleichen.
//
// Nicht für den Wortschatz und die Stil-Metriken: dort gelten Apostroph- und
// Bindestrich-Regeln (../token-re.js, lib/lexicon/tokenize.js). Figurennamen in Prosa
// sucht lib/figure-name-patterns.js, weil dort die Schreibung mitentscheidet.

import { escapeRegex } from '../../utils/escape.js';
import { WORDS } from './chars.js';

/** Wörter kleingeschrieben, in Textreihenfolge. */
export function words(text) {
  return String(text ?? '').toLowerCase().match(WORDS) || [];
}

/** Wörter mit ihrer Stelle im Text: [{ w, start, end }], `w` kleingeschrieben. */
export function wordSpans(text) {
  return Array.from(String(text ?? '').matchAll(WORDS),
    m => ({ w: m[0].toLowerCase(), start: m.index, end: m.index + m[0].length }));
}

/** Endung eines Namens im Genitiv: «Annas», «Anna's», «Hans’». */
export const GENITIVE = "(?:s|['’]s?)?";

const BOUNDARY = { word: '\\p{L}\\p{N}', letter: '\\p{L}\\p{M}' };

/**
 * RegExp, der einen der Begriffe als ganzes Wort findet (immer mit Flag `u`).
 * @param {string|string[]} terms
 * @param {object} [o]
 * @param {boolean} [o.genitive]    Genitiv-Endung zählt mit
 * @param {string}  [o.suffix]      eigene Endung als Regex-Quelle
 * @param {boolean} [o.ignoreCase]
 * @param {boolean} [o.global]
 * @param {boolean} [o.flexSpace]   Leerraum im Begriff trifft jeden Leerraum
 * @param {boolean} [o.prefix]      nur der Wortanfang zählt: «Anna» trifft «Annabel»
 * @param {'word'|'letter'} [o.boundary]  `letter`: eine Ziffer daneben trennt
 */
export function wordRegex(terms, o = {}) {
  const src = (Array.isArray(terms) ? terms : [terms]).map(t => {
    const s = escapeRegex(t);
    return o.flexSpace ? s.replace(/\s+/g, '\\s+') : s;
  }).join('|');
  const cls = BOUNDARY[o.boundary || 'word'];
  const suffix = o.suffix ?? (o.genitive ? GENITIVE : '');
  const end = o.prefix ? '' : `${suffix}(?![${cls}])`;
  return new RegExp(`(?<![${cls}])(?:${src})${end}`, `${o.global ? 'g' : ''}${o.ignoreCase ? 'i' : ''}u`);
}

/** Steht `term` als ganzes Wort in `text`? Ein leerer Begriff nie. Optionen wie wordRegex. */
export function containsWord(text, term, opts = {}) {
  const t = String(term ?? '');
  return !!t && wordRegex(t, opts).test(String(text ?? ''));
}

/** Wörter mit Häufigkeit. Gross/klein und Reihenfolge zählen nicht. */
export function wordBag(text) {
  const bag = new Map();
  for (const w of words(text)) bag.set(w, (bag.get(w) || 0) + 1);
  return bag;
}

export function bagSize(bag) {
  let n = 0;
  for (const c of bag.values()) n += c;
  return n;
}
