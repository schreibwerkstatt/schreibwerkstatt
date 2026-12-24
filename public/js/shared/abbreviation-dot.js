// Abkürzungspunkt oder Satzende? — das eine Original für jede Satzzerlegung
// ausserhalb der stabilisierten Module: Stil-Metriken und Live-Stilmarkierungen
// (./sentence-split.js), Satz-Kontext der Synonymsuche
// (editor/shared/synonym-text.js), Chunking der semantischen Suche
// (lib/embed-chunk.js), Alters-Scan (lib/figure-age/patterns.js) und
// Finetune-Export (routes/jobs/finetune-export/lib/text.js).
// Änderung hier ⇒ METRICS_VERSION (lib/page-index.js) und EMBED-Chunk-Version
// prüfen: Satzgrenzen gehen in page_stats und in die Chunk-Schnitte ein.

// Abkürzungen, die mit einem Punkt enden, aber kein Satzende markieren
// (kleingeschrieben, ohne Punkt). Einbuchstabige Kürzel („z. B.", „d. h.",
// Initialen) fängt die Längenregel ab und brauchen keinen Eintrag. «St.» steht
// fast immer vor einem Namen («St. Gallen»).
export const ABBREVIATIONS = new Set([
  // Deutsch
  'abb', 'allg', 'anm', 'aufl', 'bd', 'bspw', 'bzgl', 'bzw', 'ca', 'chr', 'ders', 'dr',
  'ebd', 'eigtl', 'etc', 'evtl', 'exkl', 'ff', 'fr', 'frl', 'geb', 'gegr', 'gest', 'ggf',
  'ggü', 'hl', 'hr', 'hrsg', 'inkl', 'insb', 'jh', 'jhd', 'jhdt', 'jt', 'kap', 'lt',
  'mio', 'mrd', 'nr', 'prof', 'resp', 'sog', 'str', 'tsd', 'urspr', 'usw', 'vgl', 'zb',
  'zit', 'zt', 'zzgl',
  // Englisch
  'approx', 'corp', 'dept', 'esp', 'inc', 'ltd', 'mr', 'mrs', 'ms', 'pp', 'st', 'vs',
]);

// Abkürzungen, die zugleich gewöhnliche Wörter oder Namen sind («Max», «Art»,
// «dies», «Ed», «Al», «no»). Sie gelten nur als Abkürzung, wenn danach ein
// Kleinbuchstabe oder eine Ziffer folgt («max. 5», «5 Min. später»); vor einem
// Grossbuchstaben ist der Punkt Satzende («Er sprach mit Max. Dann …»).
export const AMBIGUOUS_ABBREVIATIONS = new Set([
  'abs', 'al', 'art', 'co', 'dies', 'ed', 'eds', 'fig', 'gem', 'jr', 'max', 'min',
  'no', 'pos', 'sr', 'tel', 'vol',
]);

// Monatsnamen (DE/EN, auch abgekürzt): «am 17. März» bleibt Ordnungszahl.
export const MONTHS = new Set([
  'januar', 'jänner', 'februar', 'feber', 'märz', 'april', 'mai', 'juni', 'juli',
  'august', 'september', 'oktober', 'november', 'dezember',
  'january', 'february', 'march', 'may', 'june', 'july', 'october', 'december',
  'jan', 'feb', 'mär', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'okt', 'oct', 'nov', 'dez', 'dec',
]);

// Wörter, nach denen eine Zahl mit Punkt Ordnungszahl ist, auch wenn ein
// Grossbuchstabe folgt («die 1. Klasse», «zum 3. Mal»). Fehlt so ein Wort
// («Sie war damals 17. Dann …»), ist der Punkt Satzende.
const ORDINAL_LEADS = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'am', 'im', 'vom', 'zum', 'zur',
  'beim', 'ins', 'ans', 'seit', 'ein', 'eine', 'einem', 'einen', 'einer', 'eines',
  'jeder', 'jede', 'jedes', 'jedem', 'jeden',
  'mein', 'meine', 'meinem', 'meinen', 'meiner', 'dein', 'deine', 'deinem', 'deinen',
  'sein', 'seine', 'seinem', 'seinen', 'seiner', 'ihr', 'ihre', 'ihrem', 'ihren', 'ihrer',
  'unser', 'unsere', 'unserem', 'unseren', 'euer', 'eure', 'eurem', 'euren',
]);

// Substantive, vor denen eine Zahl Ordnungszahl ist, auch ohne Artikel davor
// («feierte 100. Geburtstag»). Stamm, Flexionsendung optional.
const ORDINAL_NOUN_RE = new RegExp('^(?:Geburtstag|Lebensjahr|Lebensjahrzehnt|Jahrhundert|Jahrtausend'
  + '|Jahrestag|Hochzeitstag|Todestag|Klasse|Schuljahr|Semester|Stock|Stockwerk|Etage|Mal|Platz'
  + '|Kind|Enkel|Generation|Weltkrieg|Auflage|Kapitel|Akt|Runde|Advent)(?:e|en|es|s|n)?$', 'u');

// Erstes Zeichen nach `idx` hinter Leerraum und schliessenden Anführungszeichen/
// Klammern («16.» Er …) und das Wort, das dort beginnt.
function _nextToken(text, idx) {
  const m = /^[\s»«“”"'’‹›)\]]*([^\s»«“”"'’‹›)\]])([\p{L}]*)/u.exec(text.slice(idx, idx + 40));
  return m ? { ch: m[1], word: m[1] + m[2] } : { ch: '', word: '' };
}

// Vor der Zahl: Zeilen-/Textanfang (Aufzählung «1. Punkt»), über Leerraum und
// öffnende Klammer hinweg. Nach einem Satzzeichen («eins, 2, 3. Dann») ist der
// Punkt Satzende.
function _atLineStart(text, idx) {
  let i = idx;
  while (i >= 0 && /[^\S\n]|[(\[]/u.test(text[i])) i--;
  return i < 0 || text[i] === '\n';
}

const _isLowerOrDigit = (ch) => /[\p{Ll}\p{N}]/u.test(ch);

/** Gehört der Punkt an `dotIdx` zu einer Abkürzung oder Ordnungszahl (kein
 *  Satzende)?
 *  - Wort davor: Einzelbuchstabe (Initiale, „z. B."), feste Abkürzung, oder
 *    mehrdeutige Abkürzung vor Kleinbuchstabe/Ziffer.
 *  - Zahl davor (bis drei Ziffern, nicht an ein Wort geklebt): Ordnungszahl,
 *    wenn kein Grossbuchstabe folgt (auch Datum „12.03.1950", „12. 3. 1950"),
 *    ein Monat oder ein Ordinal-Substantiv folgt, ein Artikel/eine Präposition
 *    davor steht oder die Zahl am Zeilenanfang steht («1. Punkt»). Schliessende
 *    Anführungszeichen/Klammern zählen nicht als Folgezeichen («Sie ist erst
 *    16.» Er …), ein Satzzeichen davor nicht als Zeilenanfang. Jahreszahlen und längere Zahlen bleiben Satzenden
 *    („… 1912. Sie war zwölf."). */
export function isAbbreviationBefore(text, dotIdx) {
  const s = String(text || '');
  const next = _nextToken(s, dotIdx + 1);
  let d = dotIdx - 1;
  while (d >= 0 && /\p{N}/u.test(s[d])) d--;
  const digits = dotIdx - 1 - d;
  if (digits > 0) {
    if (digits > 3 || (d >= 0 && /\p{L}/u.test(s[d]))) return false;
    if (!next.ch || !/\p{Lu}/u.test(next.ch)) return true;
    if (MONTHS.has(next.word.toLowerCase()) || ORDINAL_NOUN_RE.test(next.word)) return true;
    if (_atLineStart(s, d)) return true;
    const prev = /(\p{L}+)\s*$/u.exec(s.slice(Math.max(0, d - 20), d + 1));
    return !!prev && ORDINAL_LEADS.has(prev[1].toLowerCase());
  }
  let i = dotIdx - 1;
  while (i >= 0 && /\p{L}/u.test(s[i])) i--;
  const word = s.slice(i + 1, dotIdx);
  if (!word) return false;
  if (word.length === 1) return true;
  const lower = word.toLowerCase();
  if (ABBREVIATIONS.has(lower)) return true;
  return AMBIGUOUS_ABBREVIATIONS.has(lower) && _isLowerOrDigit(next.ch);
}
