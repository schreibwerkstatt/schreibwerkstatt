// Ein Zitat im Text wiederfinden. Tolerant gegen alles, was zwischen Editor, Prompt und
// Modell-Antwort legitim wandert (Leerraum, Anführungs- und Strichformen, unsichtbare
// Zeichen, Gross-/Kleinschreibung); Auslassungen («…», «[…]») trennen Teile, die einzeln
// und in dieser Reihenfolge vorkommen müssen. Drei Stufen, streng nach locker:
//
//   streng              jedes Satzzeichen muss stimmen
//   ignorePunctuation   Satzzeichen zählen als Leerraum
//   quoteIndex          nur ganze Wörter zählen, samt Stelle im Text
//
// Zum Ersetzen im Text taugt keine davon: dort muss die Stelle zeichengenau stimmen
// (../../utils/text-match.js).

import { escapeRegex } from '../../utils/escape.js';
import { QUOTE_CHARS, DASH_CHARS, INVISIBLE_CHARS, WORD_CHAR } from './chars.js';

// ── Vergleichsform ────────────────────────────────────────────────────────────

const QUOTE = new RegExp(`[${QUOTE_CHARS}]`);
const QUOTES = new RegExp(`[${QUOTE_CHARS}]`, 'g');
const DASH = new RegExp(`[${DASH_CHARS}-]`);
const DASHES = new RegExp(`[${DASH_CHARS}]`, 'g');
const INVISIBLE = new RegExp(`[${INVISIBLE_CHARS}]`);
const INVISIBLES = new RegExp(`[${INVISIBLE_CHARS}]`, 'g');
const PUNCT = /\p{P}/u;
const PUNCTS = /\p{P}+/gu;
const BRACKET_ELLIPSIS = /[[(]\s*(?:…|\.\s*\.\s*\.)\s*[\])]/g;

const _stripPunct = (norm) => norm.replace(PUNCTS, ' ').replace(/\s+/g, ' ').trim();

function _strict(s) {
  return String(s || '')
    .replace(INVISIBLES, '')
    .replace(BRACKET_ELLIPSIS, '…')
    .replace(QUOTES, '"')
    .replace(DASHES, '-')
    .replace(/-{2,}/g, '-')
    // Erst zusammenfassen: `\s*-` liefe sonst von jedem Leerzeichen eines Laufs neu.
    .replace(/\s+/g, ' ')
    .replace(/ ?- ?/g, '-')
    // Leerraum vor schliessenden und nach öffnenden Zeichen stammt aus der Text-Extraktion:
    // aus «sagte <em>nein</em>.» wird «nein .».
    .replace(/ ([.,;:!?)\]])/g, '$1')
    .replace(/([([]) /g, '$1')
    .trim()
    .toLowerCase();
}

/** Vergleichsform: Zeichenvarianten vereinheitlicht, Leerraum kollabiert.
 *  `ignorePunctuation` entfernt zusätzlich alle Satzzeichen — für Stellen, an denen ein
 *  verworfenes Zitat teurer ist als ein zu toleranter Treffer. */
export function normalizeForQuoteMatch(s, { ignorePunctuation = false } = {}) {
  const norm = _strict(s);
  return ignorePunctuation ? _stripPunct(norm) : norm;
}

const PIECE_END = /(?<=[\p{L}\p{N}])\s+(?=[\p{L}\p{N}])/gu;

/** Text in Stücke teilen, deren Vergleichsformen mit Leerzeichen verbunden die des ganzen
 *  Textes ergeben: geschnitten wird nur zwischen zwei Wörtern. Für lange Abschnitte, die
 *  der Server nicht am Stück umformen darf. */
export function* quoteMatchPieces(text, size = 50_000) {
  const s = String(text || '');
  let from = 0;
  while (s.length - from > size) {
    PIECE_END.lastIndex = from + size;
    const m = PIECE_END.exec(s);
    if (!m) break;
    yield s.slice(from, m.index);
    from = m.index + m[0].length;
  }
  yield s.slice(from);
}

// Vergleichsform mit Rückverweis: norm[i] stammt aus raw[map[i]]. Zeichenweise, darum nur
// für einzelne Stellen; ganze Bücher vergleicht normalizeForQuoteMatch.
function _withMap(raw, loose) {
  const out = [];
  const map = [];
  const push = (ch, i) => { for (const c of ch.toLowerCase()) { out.push(c); map.push(i); } };
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (INVISIBLE.test(ch)) continue;
    if (/\s/.test(ch) || (loose && (PUNCT.test(ch) || QUOTE.test(ch) || DASH.test(ch)))) {
      const prev = out[out.length - 1];
      if (out.length && prev !== ' ' && (loose || prev !== '-')) push(' ', i);
      continue;
    }
    if (DASH.test(ch)) {
      if (out[out.length - 1] === '-') continue;
      if (out[out.length - 1] === ' ') { out.pop(); map.pop(); }
      push('-', i);
      continue;
    }
    push(QUOTE.test(ch) ? '"' : ch, i);
  }
  return { norm: out.join(''), map };
}

// Nur Wörter, mit je einem Leerzeichen dazwischen und an den Rändern.
function _wordsWithMap(raw) {
  const out = [' '];
  const map = [0];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (INVISIBLE.test(ch)) continue;
    // Kombinierende Zeichen und Surrogate gehören zum Wort davor.
    if (WORD_CHAR.test(ch) || /[\p{M}\p{Cs}]/u.test(ch)) {
      for (const c of ch.toLowerCase()) { out.push(c); map.push(i); }
    } else if (out[out.length - 1] !== ' ') { out.push(' '); map.push(i); }
  }
  if (out[out.length - 1] !== ' ') { out.push(' '); map.push(raw.length); }
  return { norm: out.join(''), map };
}

// ── Teile eines Zitats ────────────────────────────────────────────────────────

/** Zerlegt eine Vergleichsform an Auslassungszeichen in die zu suchenden Teile. */
export function splitEllipsis(norm) {
  return norm
    .split(/(?<!\s)\s*(?:…|\.\.\.)\s*/)
    // Anführungszeichen am Rand gehören nicht zum Wortlaut.
    .map(part => part.replace(/^[\s.,;:"]+|(?<![\s.,;:"])[\s.,;:"]+$/g, '').trim())
    .filter(Boolean);
}

/** Such-Teile eines Zitats. Die Auslassung wird vor dem Entfernen der Satzzeichen erkannt. */
export function quoteParts(zitat, { ignorePunctuation = false } = {}) {
  const norm = _strict(zitat);
  if (!norm) return [];
  const parts = splitEllipsis(norm);
  return ignorePunctuation ? parts.map(_stripPunct).filter(Boolean) : parts;
}

// Alle Teile ab `from` in Reihenfolge: { first, end } in Zeichen von `hay`, sonst null.
function _inOrder(hay, parts, from = 0) {
  let first = -1;
  for (const part of parts) {
    const at = hay.indexOf(part, from);
    if (at < 0) return null;
    if (first < 0) first = at;
    from = at + part.length;
  }
  return { first, end: from };
}

// ── Kommt es vor? ─────────────────────────────────────────────────────────────

// `strict` für Belege, an denen eine Entscheidung hängt: mit «…» und Kurzteilen liesse
// sich sonst fast jeder lange Abschnitt belegen.
const STRICT_MIN_CHARS = 15;
const STRICT_MIN_WORDS = 3;
const STRICT_MAX_PARTS = 3;      // höchstens zwei Auslassungen
const STRICT_MAX_SPAN = 800;     // alle Teile innerhalb einer Stelle

const _strictPartOk = (part) =>
  part.length >= STRICT_MIN_CHARS || part.split(' ').filter(Boolean).length >= STRICT_MIN_WORDS;

/**
 * Kommt das Zitat im Text vor?
 * @param {string} zitat     rohes Zitat
 * @param {string} hayNorm   normalizeForQuoteMatch(Text), mit derselben `ignorePunctuation`
 * @param {{ignorePunctuation?: boolean, strict?: boolean}} [opts]
 *   strict: jeder Teil mind. 15 Zeichen oder 3 Wörter, höchstens zwei Auslassungen, alle
 *   Teile innerhalb von 800 Zeichen.
 */
export function quoteFoundIn(zitat, hayNorm, opts = {}) {
  const parts = quoteParts(zitat, opts);
  if (!parts.length) return false;
  if (!opts.strict) return !!_inOrder(hayNorm, parts);
  if (parts.length > STRICT_MAX_PARTS || !parts.every(_strictPartOk)) return false;
  // Jede Fundstelle des ersten Teils als Anfang: die erste kann zu weit vom Rest liegen.
  for (let at = hayNorm.indexOf(parts[0]); at >= 0; at = hayNorm.indexOf(parts[0], at + 1)) {
    const m = _inOrder(hayNorm, parts, at);
    if (!m) return false;
    if (m.end - m.first <= STRICT_MAX_SPAN) return true;
  }
  return false;
}

// ── Wo steht es? ──────────────────────────────────────────────────────────────

const LOOSE = { ignorePunctuation: true };
/** Kürzere Zitate sind zu unspezifisch für eine Stelle. */
export const MIN_MATCH_CHARS = 12;

/** Stelle eines Zitats: { start, end } in Zeichen von `text`, oder null. Erst streng, dann
 *  ohne Satzzeichen. */
export function locateInText(text, quote) {
  const raw = String(text || '');
  if (!raw || normalizeForQuoteMatch(quote).length < MIN_MATCH_CHARS) return null;
  for (const [parts, loose] of [[quoteParts(quote), false], [quoteParts(quote, LOOSE), true]]) {
    if (!parts.length) continue;
    const { norm, map } = _withMap(raw, loose);
    const m = _inOrder(norm, parts);
    if (m) return { start: map[m.first], end: map[m.end - 1] + 1 };
  }
  return null;
}

/** Text einmal aufbereiten, mehrere Zitate darin suchen (locateQuote). */
export function quoteIndex(text) {
  return _wordsWithMap(String(text || ''));
}

const ELLIPSIS = /[[(]?\s*(?:…|\.{3})\s*[\])]?/;
// Kürzeres ist kein Beleg, sondern ein Wort, das überall steht.
const MIN_WORD_CHARS = 4;

/** Stelle { start, end } eines Zitats im aufbereiteten Text, sonst null. Jedes Wort muss
 *  stimmen, kein Rückfall auf ein einzelnes: eine umgeschriebene Stelle ist nicht gefunden. */
export function locateQuote(index, quote) {
  const parts = String(quote || '').split(ELLIPSIS).map(p => _wordsWithMap(p).norm).filter(p => p.trim());
  if (!parts.length || parts.join('').trim().length < MIN_WORD_CHARS) return null;
  let from = 0, first = -1, last = -1;
  for (const part of parts) {
    const at = index.norm.indexOf(part, from);
    if (at < 0) return null;
    if (first < 0) first = at + 1;
    last = at + part.length - 2;
    from = last + 1;   // das Leerzeichen am Rand teilen sich zwei Teile
  }
  return { start: index.map[first], end: index.map[last] + 1 };
}

/** Wie locateQuote, aber der ganze Wortlaut am Stück («…» trennt nicht) und von mehreren
 *  Vorkommen das nächste an `near` (Zeichen im Text). */
export function locateNearestWords(index, quote, near = 0) {
  const part = _wordsWithMap(String(quote || '')).norm;
  if (!part.trim()) return null;
  let best = null;
  for (let at = index.norm.indexOf(part); at >= 0; at = index.norm.indexOf(part, at + 1)) {
    const start = index.map[at + 1];
    const dist = Math.abs(start - near);
    if (best && dist >= best.dist) break;   // ab hier wird der Abstand nur grösser
    best = { dist, start, end: index.map[at + part.length - 2] + 1 };
  }
  return best && { start: best.start, end: best.end };
}

const QUOTED = [/«([^«»]+(?:[«][^«»]*[»][^«»]*)*)»/g, /„([^„“”]+)[“”]/g, /“([^“”]+)”/g, /"([^"]+)"/g];

/** Das längste Zitat in Anführungszeichen, '' ohne. */
export function quotedPart(text) {
  const s = String(text || '');
  for (const re of QUOTED) {
    const hits = [...s.matchAll(re)].map(m => m[1].trim()).filter(Boolean);
    if (hits.length) return hits.reduce((a, b) => (b.length > a.length ? b : a));
  }
  return '';
}

// ── Suchmuster mit derselben Toleranz ─────────────────────────────────────────
// Für Werkzeuge, die im Klartext suchen und echte Offsets brauchen. Regeln wie _strict.

const CLOSE_PUNCT = new Set(['.', ',', ';', ':', '!', '?', ')', ']']);
const OPEN_PUNCT = new Set(['(', '[']);
const QUOTE_SRC = `[${QUOTE_CHARS}]`;
const DASH_SRC = `\\s*[-${DASH_CHARS}]\\s*`;
// Jede Wiederholung verbraucht einen Strich, darum kein Backtracking-Baum.
const DASH_RUN_SRC = `(?:\\s*[-${DASH_CHARS}])+\\s*`;
const _isDash = (c) => typeof c === 'string' && DASH.test(c);

/** RegExp-Quelle für ein wörtliches Muster mit der Toleranz von normalizeForQuoteMatch.
 *  `inWordGaps`: zwischen zwei Wortzeichen darf ein Leerzeichen stehen — nur als Vorstufe
 *  von lib/quote-verify.js#literalMatches, das jedes gegen die Inline-Tag-Grenzen prüft.
 *  Allein benutzt fände es «derart» in «der Art». */
export function tolerantLiteralSource(pattern, { inWordGaps = false } = {}) {
  const chars = Array.from(String(pattern || '').trim());
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (/\s/.test(c)) {
      const before = chars[i - 1];
      while (i + 1 < chars.length && /\s/.test(chars[i + 1])) i++;
      // Leerraum am Strich deckt der Strich selbst ab.
      if (!_isDash(before) && !_isDash(chars[i + 1])) out += '\\s+';
      continue;
    }
    if (QUOTE.test(c)) { out += QUOTE_SRC; continue; }
    if (_isDash(c)) {
      // Eine Folge von Strichen wird EINE Klasse mit Wiederholung: viele `\s*` nebeneinander
      // backtrackten polynomiell über jedem Leerraum-Lauf.
      let run = 1;
      for (let j = i + 1; j < chars.length && (/\s/.test(chars[j]) || _isDash(chars[j])); j++) {
        if (_isDash(chars[j])) { i = j; run++; }
      }
      out += run > 1 ? DASH_RUN_SRC : DASH_SRC;
      continue;
    }
    if (CLOSE_PUNCT.has(c) && i > 0 && !/\s/.test(chars[i - 1])) { out += `\\s?${escapeRegex(c)}`; continue; }
    if (OPEN_PUNCT.has(c) && i + 1 < chars.length && !/\s/.test(chars[i + 1])) { out += `${escapeRegex(c)}\\s?`; continue; }
    out += escapeRegex(c);
    if (inWordGaps && WORD_CHAR.test(c) && WORD_CHAR.test(chars[i + 1] || '')) out += '\\s?';
  }
  return out;
}
