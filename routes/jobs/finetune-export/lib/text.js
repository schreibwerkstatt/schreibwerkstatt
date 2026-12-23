'use strict';

function splitParagraphs(text) {
  return text.split(/\n\s*\n+/).map(p => p.trim()).filter(Boolean);
}

// Schliessende Anführungszeichen nach einem Satzzeichen (DE, CH, EN, ASCII,
// einfach und doppelt) und öffnende am Anfang des Folgesatzes.
const CLOSE_QUOTE = '["\u201C\u201D\u2018\u2019\u201A\u00AB\u00BB\u201E\u2039\u203A\']';
const OPEN_QUOTE_OR_UPPER = /[A-ZÄÖÜ0-9"\u201E\u201C\u201A\u2018\u00AB\u00BB\u2039\u203A]/;
const CLOSE_QUOTE_END = new RegExp(CLOSE_QUOTE + '$');

// Abkürzungspunkt oder Satzende: public/js/shared/abbreviation-dot.js — eine
// Regel mit Stil-Metriken, Synonym-Kontext, semantischer Suche und Alters-Scan.
// Ohne sie schnitte der Splitter „z. B.", „Dr.", „S. 12" mitten im Satz, und der
// Prompt endete auf „z.", während die Completion mit „B. …" beginnt.
const { isAbbreviationBefore } = require('../../../../public/js/shared/abbreviation-dot.js');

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

// Zitatspannen (Anführungszeichen-Paare, frühester Treffer gewinnt): lib/dialog-quotes.js,
// eine Regel mit der Dialog-Erkennung der Stil-Metriken.
const { quoteSpans } = require('../../../../lib/dialog-quotes');

// Mindestlänge eines gelieferten Zitats; gefiltert wird erst nach dem
// Auflösen der Überlappungen.
const DIALOG_MIN_CHARS = 10;

// Begleitsatz zwischen zwei Teilen geteilter Rede: «…», sagte er, «…» /
// "…," he said, "…". Kein Satzende, kein Zeilenumbruch, kein Anführungszeichen.
const SPLIT_SPEECH_GAP = /^\s*,?\s*[^.!?…\n"\u201C\u201D\u201E\u00AB\u00BB]{1,80}?,\s*$/;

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
