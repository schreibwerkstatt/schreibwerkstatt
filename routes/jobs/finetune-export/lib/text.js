'use strict';

function splitParagraphs(text) {
  return text.split(/\n\s*\n+/).map(p => p.trim()).filter(Boolean);
}

// Schliessende Anführungszeichen nach einem Satzzeichen (DE, CH, EN, ASCII,
// einfach und doppelt) und öffnende am Anfang des Folgesatzes.
const CLOSE_QUOTE = '["\u201C\u201D\u2018\u2019\u201A\u00AB\u00BB\u201E\u2039\u203A\']';
const OPEN_QUOTE_OR_UPPER = /[A-ZÄÖÜ0-9"\u201E\u201C\u201A\u2018\u00AB\u00BB\u2039\u203A]/;
const CLOSE_QUOTE_END = new RegExp(CLOSE_QUOTE + '$');

// Abkürzungen, die mit einem Punkt enden, aber KEIN Satzende markieren. Ohne
// diese Liste schneidet der Splitter „z. B.", „Dr.", „S. 12", „d. h." mitten
// im Satz — und Prompt endet auf „z." während die Completion mit „B. …"
// beginnt. Single-Letter-Fall (Initialen, gesplittete Abk. wie „z. B.") wird
// generisch behandelt, Mehrbuchstaben-Abk. über die Sets.
const ABBREVIATIONS = new Set([
  // Deutsch
  'dr', 'prof', 'nr', 'hr', 'fr', 'frl', 'hrsg', 'ggf', 'evtl', 'bzw', 'usw',
  'etc', 'ca', 'vgl', 'abb', 'kap', 'bd', 'aufl', 'sog', 'inkl', 'exkl',
  'mio', 'mrd', 'str', 'geb', 'gest', 'jh', 'jhdt', 'jt',
  'zit', 'ebd', 'ders', 'bspw', 'tsd', 'urspr', 'eigtl',
  // Englisch; «St.» steht fast immer vor einem Namen («St. Gallen»).
  'mr', 'mrs', 'ms', 'st', 'vs', 'inc', 'ltd', 'corp',
  'dept', 'pp', 'approx', 'esp',
]);

// Abkürzungen, die zugleich gewöhnliche Wörter oder Namen sind («Max», «Art»,
// «dies», «Ed», «Al»). Sie gelten nur als Abkürzung, wenn danach ein
// Kleinbuchstabe oder eine Ziffer folgt («max. 5», «5 Min. später»); vor
// einem Grossbuchstaben ist der Punkt Satzende («Er sprach mit Max. Dann …»).
const AMBIGUOUS_ABBREVIATIONS = new Set([
  'max', 'min', 'art', 'abs', 'pos', 'tel', 'dies',
  'sr', 'jr', 'co', 'fig', 'vol', 'ed', 'eds', 'al',
]);

// Monatsnamen (DE/EN, auch abgekürzt): «am 17. März» bleibt Ordnungszahl.
const MONTHS = new Set([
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

// Erstes Nicht-Leerzeichen nach `idx` und das Wort, das dort beginnt.
function nextToken(text, idx) {
  const m = /^\s*(\S)([\p{L}]*)/u.exec(text.slice(idx, idx + 40));
  return m ? { ch: m[1], word: m[1] + m[2] } : { ch: '', word: '' };
}

const isLowerOrDigit = (ch) => /[\p{Ll}0-9]/u.test(ch);

// True, wenn der Punkt an `dotIdx` zu einer Abkürzung gehört (kein Satzende).
// Ein- und zweistellige Zahlen mit Punkt sind Ordnungszahlen («die 1. Klasse»,
// «am 11. September»), wenn danach kein Grossbuchstabe folgt, ein Monat folgt
// oder ein Artikel/eine Präposition davor steht; Jahreszahlen und längere
// Zahlen bleiben Satzenden.
function isAbbreviationBefore(text, dotIdx) {
  const next = nextToken(text, dotIdx + 1);
  let d = dotIdx - 1;
  while (d >= 0 && /[0-9]/.test(text[d])) d--;
  const digits = dotIdx - 1 - d;
  if (digits > 0) {
    if (digits > 2 || (d >= 0 && /[\p{L}\p{N}]/u.test(text[d]))) return false;
    if (!next.ch || !/\p{Lu}/u.test(next.ch)) return true;
    if (MONTHS.has(next.word.toLowerCase())) return true;
    const prev = /([\p{L}]+)\s*$/u.exec(text.slice(Math.max(0, d - 20), d + 1));
    return !prev || ORDINAL_LEADS.has(prev[1].toLowerCase());
  }
  let i = dotIdx - 1;
  let word = '';
  while (i >= 0 && /[A-Za-zÄÖÜäöüß]/.test(text[i])) { word = text[i] + word; i--; }
  if (!word) return false;
  if (word.length === 1) return true; // Initial / gesplittete Abk. („z. B.")
  const lower = word.toLowerCase();
  if (ABBREVIATIONS.has(lower)) return true;
  return AMBIGUOUS_ABBREVIATIONS.has(lower) && isLowerOrDigit(next.ch);
}

// Zerlegt Fliesstext in Sätze. Heuristik: Satzende = [.!?…], optional gefolgt
// von schliessender Anführungszeichen, dann Whitespace oder EOT. Hängt den
// Schlussrest (ohne Satzzeichen-Ende) als eigenen Satz an. Für deutsche und
// englische Prosa ausreichend zuverlässig; einfacher Punkt nach einer
// Abkürzung (siehe `isAbbreviationBefore`) gilt nicht als Satzende.
function splitSentences(text) {
  const out = [];
  const re = new RegExp('([.!?…]+' + CLOSE_QUOTE + '?)(\\s+|$)', 'g');
  let lastEnd = 0, m;
  while ((m = re.exec(text)) !== null) {
    const dotCore = m[1].replace(CLOSE_QUOTE_END, '');
    if (dotCore === '.' && isAbbreviationBefore(text, m.index)) continue;
    const sentence = text.slice(lastEnd, m.index + m[1].length).trim();
    if (sentence) out.push(sentence);
    lastEnd = m.index + m[0].length;
  }
  const tail = text.slice(lastEnd).trim();
  if (tail) out.push(tail);
  return out;
}

// Liefert die Start-Indizes aller Sätze nach einer Satzgrenze (= Index des
// ersten Zeichens des Folgesatzes). Überspringt Abkürzungs-Punkte und verlangt,
// dass der Folgesatz mit Grossbuchstabe, Ziffer oder öffnendem
// Anführungszeichen beginnt.
function sentenceBoundaryIndices(text) {
  const re = new RegExp('([.!?…]+' + CLOSE_QUOTE + '?)(\\s+)', 'g');
  const out = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    const dotCore = m[1].replace(CLOSE_QUOTE_END, '');
    if (dotCore === '.' && isAbbreviationBefore(text, m.index)) continue;
    const nextIdx = m.index + m[0].length;
    const nextChar = text[nextIdx];
    if (nextChar && !OPEN_QUOTE_OR_UPPER.test(nextChar)) continue;
    out.push(nextIdx);
  }
  return out;
}

// Splittet `text` an einer Satzgrenze nahe `ratio` (0–1). Bevorzugt die letzte
// Grenze bei/vor dem Zielindex (kein Überschiessen — wichtig fürs
// Verbatim-Chunking), sonst die erste danach. Ohne Satzgrenze fällt der
// Schnitt auf die letzte Wortgrenze vor dem Ziel (sonst die erste danach).
// Gibt exakte Substrings zurück (nur an den Enden getrimmt) — der
// Verbatim-Sampler verlangt wörtliche Wiedergabe.
function splitAtSentence(text, ratio) {
  const target = Math.max(1, Math.min(text.length - 1, Math.floor(text.length * ratio)));
  const bounds = sentenceBoundaryIndices(text); // aufsteigend
  if (bounds.length) {
    let pick = -1;
    for (const b of bounds) { if (b <= target) pick = b; else break; }
    if (pick === -1) pick = bounds[0]; // alle Grenzen liegen hinter dem Ziel
    return [text.slice(0, pick).trim(), text.slice(pick).trim()];
  }
  let cut = -1;
  for (let i = target; i > 0; i--) { if (/\s/.test(text[i])) { cut = i; break; } }
  if (cut === -1) {
    const after = text.slice(target).search(/\s/);
    cut = after >= 0 ? target + after : target;
  }
  return [text.slice(0, cut).trim(), text.slice(cut).trim()];
}

const splitHalfAtSentence = (text) => splitAtSentence(text, 0.5);

// Satz- und Absatzgrenzen (Index des ersten Zeichens danach), aufsteigend.
// Absatzgrenzen zählen mit: eine Überschrift oder ein Dialogabsatz ohne
// Schlusspunkt ist trotzdem ein sauberer Schnittpunkt.
function cutIndices(text) {
  const out = new Set(sentenceBoundaryIndices(text));
  const re = /\n+/g;
  let m;
  while ((m = re.exec(text)) !== null) out.add(m.index + m[0].length);
  return [...out].sort((a, b) => a - b);
}

// Kürzt `text` auf höchstens `maxLen` Zeichen, an der letzten Satz-/Absatz-
// grenze davor. Ein harter Zeichen-Schnitt brächte dem Modell bei, mitten im
// Wort aufzuhören. Liegt keine Grenze in der hinteren Hälfte, fällt der Schnitt
// auf die letzte Wortgrenze.
function clipAtSentence(text, maxLen) {
  if (!text || text.length <= maxLen) return text || '';
  let pick = -1;
  for (const b of cutIndices(text)) { if (b <= maxLen) pick = b; else break; }
  if (pick >= maxLen * 0.5) return text.slice(0, pick).trim();
  const ws = text.slice(0, maxLen + 1).search(/\s\S*$/);
  return (ws >= maxLen * 0.5 ? text.slice(0, ws) : text.slice(0, maxLen)).trim();
}

// Wie `clipAtSentence`, aber ausschliesslich an einer Satz- oder Absatzgrenze.
// Liegt keine in der hinteren 70 % des Fensters, gibt es '' — der Aufrufer
// verwirft das Sample lieber, als mitten im Satz zu enden.
function clipAtSentenceStrict(text, maxLen) {
  if (!text || text.length <= maxLen) return text || '';
  let pick = -1;
  for (const b of cutIndices(text)) { if (b <= maxLen) pick = b; else break; }
  return pick >= maxLen * 0.3 ? text.slice(0, pick).trim() : '';
}

// Gegenstück für Text-Enden: höchstens `maxLen` Zeichen vom Ende, beginnend an
// der ersten Satz-/Absatzgrenze im Fenster (sonst an einer Wortgrenze).
function tailFromSentence(text, maxLen) {
  if (!text || text.length <= maxLen) return text || '';
  const from = text.length - maxLen;
  const b = cutIndices(text).find(i => i >= from);
  if (b !== undefined && b <= from + maxLen * 0.5) return text.slice(b).trim();
  const ws = text.slice(from).search(/\s/);
  return (ws >= 0 && ws <= maxLen * 0.5 ? text.slice(from + ws) : text.slice(from)).trim();
}

// Zerlegt `text` an Satzgrenzen in Stücke von höchstens `maxLen` Zeichen
// (ohne Tail-Verlust). Ein einzelner Satz über `maxLen` wird an einer
// Wortgrenze geteilt.
function chunkAtSentence(text, maxLen) {
  const out = [];
  let rest = (text || '').trim();
  while (rest.length > maxLen) {
    const head = clipAtSentence(rest, maxLen);
    if (!head) break;
    out.push(head);
    rest = rest.slice(head.length).trim();
  }
  if (rest) out.push(rest);
  return out;
}

// Dialog-Zitate (DE + EN-Typografie + ASCII). Bewusst konservativ — matched nur
// Zitate innerhalb eines Absatzes (keine Zeilenumbrüche), damit keine
// mehrseitigen False-Positives entstehen.
//
// Anführungszeichen als \u-Escapes, nicht als Literal: typografische Zeichen
// gehen beim Kopieren/Formatieren leicht als ASCII-`"` verloren, und dann
// matcht die Erkennung still kein einziges deutsches Zitat mehr.
//   „…“ / „…”  U+201E … U+201C/U+201D   (deutsch)
//   “…”        U+201C … U+201D          (englisch)
//   »…«        U+00BB … U+00AB          (deutsche Guillemets)
//   «…»        U+00AB … U+00BB          (Schweizer Guillemets)
//   "…"        ASCII
// Die Muster haben keine Mindestlänge: ein kurzes Zitat («Ja.») muss als
// Zitat erkannt werden, sonst paart die Gegenrichtung sein Schlusszeichen mit
// dem nächsten Öffnungszeichen und liefert den Erzähltext dazwischen.
const DIALOG_PATTERNS = [
  /\u201E([^\u201C\u201D\u201E\n]{1,400})[\u201C\u201D]/g,
  /\u201C([^\u201C\u201D\u201E\n]{1,400})\u201D/g,
  /\u00BB\s?([^\u00AB\u00BB\n]{1,400}?)\s?\u00AB/g,
  /\u00AB\s?([^\u00AB\u00BB\n]{1,400}?)\s?\u00BB/g,
  /"([^"\n]{1,400})"/g,
];

// Mindestlänge eines gelieferten Zitats; gefiltert wird erst nach dem
// Auflösen der Überlappungen.
const DIALOG_MIN_CHARS = 10;

// Begleitsatz zwischen zwei Teilen geteilter Rede: «…», sagte er, «…» /
// "…," he said, "…". Kein Satzende, kein Zeilenumbruch, kein Anführungszeichen.
const SPLIT_SPEECH_GAP = /^\s*,?\s*[^.!?…\n"\u201C\u201D\u201E\u00AB\u00BB]{1,80}?,\s*$/;

// Alle Zitatspannen ohne Mindestlänge, `{ quote, start, end }` aufsteigend.
// Zwei Schreibweisen können dieselbe Stelle unterschiedlich lesen: das
// Schlusszeichen von »A« ist zugleich das Öffnungszeichen eines falschen «…»
// bis zum nächsten Zitat. Deshalb gewinnt pro Textstelle der früheste Treffer,
// überlappende spätere fallen weg.
function quoteSpans(text) {
  const found = [];
  for (const re of DIALOG_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      found.push({ quote: m[1].trim(), start: m.index, end: m.index + m[0].length });
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const results = [];
  let lastEnd = -1;
  for (const d of found) {
    if (d.start < lastEnd || !d.quote) continue;
    results.push(d);
    lastEnd = d.end;
  }
  return results;
}

// Dialog-Zitate ab `DIALOG_MIN_CHARS` Zeichen. Geteilte Rede («Ich komme
// gleich», sagte er, «aber erst morgen.») wird zu einem Zitat zusammengefügt
// (`start` am ersten, `end` am letzten Teil); ein kleingeschriebenes Zitat
// ohne solchen Begleitsatz davor ist ein Fragment und fällt weg.
function extractDialogs(text) {
  const out = [];
  for (const d of quoteSpans(text)) {
    if (/^\p{Ll}/u.test(d.quote)) {
      const prev = out[out.length - 1];
      if (prev && SPLIT_SPEECH_GAP.test(text.slice(prev.end, d.start))) {
        prev.quote += (/[,;:.!?…–—-]$/.test(prev.quote) ? ' ' : ', ') + d.quote;
        prev.end = d.end;
      }
      continue;
    }
    out.push({ ...d });
  }
  return out.filter(d => d.quote.length >= DIALOG_MIN_CHARS);
}

// Ein Zitat, das mit Satzzeichen beginnt oder Redebegleitsätze trägt, ist ein
// verkehrt gepaartes Anführungszeichen (Erzähltext zwischen zwei Reden), keine
// Rede der Figur. Als Ich-Antwort, Dialogzeile oder «Wer sagt das?» brächte es
// dem Modell Erzählfetzen bei.
const looksLikeNarration = (q) => /^[\s,;:.…–—-]/.test(q) || /,\s*(sagte|fragte|rief|antwortete|said|asked|cried)\b/i.test(q);

// Ersten Buchstaben gross; leer/undefined bleibt, wie es ist.
const capFirst = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

module.exports = {
  capFirst,
  looksLikeNarration,
  splitParagraphs,
  splitSentences,
  splitAtSentence,
  splitHalfAtSentence,
  clipAtSentence,
  clipAtSentenceStrict,
  tailFromSentence,
  chunkAtSentence,
  extractDialogs,
  quoteSpans,
};
