'use strict';
// Text in Anführungszeichen — der eine Ort, an dem Zitate ermittelt werden.
// Zwei Fragen, zwei Funktionen:
//   quoteSpans(text)  direkte Rede im BUCHTEXT (Metriken): flache Paare, höchstens
//                     ein Absatz.
//   citedSpans(text)  Zitate in einer KI-ANGABE (Stelle, Antwort): verschachtelte
//                     Paare bleiben ganz, keine Längengrenze. outerQuotes(text) ist
//                     dieselbe Suche für mehrere Absätze, nur die äusseren Zitate.
//
// quoteSpans hat sein Original in public/js/shared/dialog-ranges.js (auch die Live-
// Stilmarkierungen im Browser lesen es); hier nur der synchrone Zugang.
const { QUOTE_PATTERNS, quoteSpans } = require('../public/js/shared/dialog-ranges.js');

// ── Zitate in KI-Angaben ─────────────────────────────────────────────────────

// Zitat-Paare in Suchreihenfolge. Jedes gefundene Paar wird im Arbeitsstring maskiert,
// bevor die nächste Form sucht — sonst läse «“…”» das schliessende “ eines deutschen
// „…“ als Öffner, und «"…"» fände das Innere eines schon erkannten Zitats noch einmal.
// Die Guillemet-Richtung («…» vs. »…«, ‹…› vs. ›…‹) entscheidet das erste Zeichen im
// String; die Gegenrichtung fände sonst den Zwischenraum zweier Zitate («A» und «B»
// → «» und «»).
function _citedPairs(s) {
  const pairs = [];
  const guil = _guillemetDir(s, '«', '»');
  const single = _guillemetDir(s, '‹', '›');
  if (guil === 'fwd') pairs.push(/«([^«»]+)»/g); else if (guil === 'rev') pairs.push(/»([^«»]+)«/g);
  if (single === 'fwd') pairs.push(/‹([^‹›]+)›/g); else if (single === 'rev') pairs.push(/›([^‹›]+)‹/g);
  pairs.push(/„([^„“”]+)[“”]/g, /‚([^‚‘’]+)‘/g, /“([^“”„]+)”/g, /"([^"]+)"/g);
  return pairs;
}

function _guillemetDir(s, a, b) {
  const ia = s.indexOf(a), ib = s.indexOf(b);
  if (ia < 0) return ib < 0 ? null : 'rev';
  return (ib < 0 || ia < ib) ? 'fwd' : 'rev';
}

// Guillemets gleicher Form verschachtelt («… «Kid A» von Radiohead.»): die Paar-Regex
// fände nur das innere Paar. Diese Spannen zählen Öffner/Schliesser und liefern die
// äusseren Paare, in denen ein gleiches Paar steckt; flache Paare und unbalancierte
// Reste bleiben der Regex. Richtung wie in `_citedPairs`.
function _nestedGuillemetSpans(s) {
  const spans = [];
  for (const [a, b] of [['«', '»'], ['‹', '›']]) {
    const dir = _guillemetDir(s, a, b);
    if (!dir) continue;
    const open = dir === 'fwd' ? a : b, close = dir === 'fwd' ? b : a;
    let depth = 0, start = -1, nested = false;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === open) {
        if (depth === 0) { start = i; nested = false; } else nested = true;
        depth++;
      } else if (s[i] === close && depth > 0) {
        depth--;
        if (depth === 0 && nested) spans.push({ start, end: i + 1 });
      }
    }
  }
  return spans;
}

/** Zitate in einer kurzen KI-Angabe, in FUNDREIHENFOLGE (verschachtelte zuerst, dann
 *  je Schreibweise): `{ quote, start, end, before }`. `quote` ist der getrimmte Wortlaut
 *  aus dem Original samt innerer Zeichen, `before` der Text davor, in dem frühere
 *  Funde durch Leerzeichen ersetzt sind. Ein Zitat in einem Zitat anderer
 *  Schreibweise („Er legte «Kid A» auf“) steht zusätzlich einzeln da. */
function citedSpans(text) {
  const src = String(text || '');
  const out = [];
  let work = src;
  const add = (start, end, before) => {
    out.push({ quote: src.slice(start + 1, end - 1).trim(), start, end, before });
  };
  for (const { start, end } of _nestedGuillemetSpans(work)) {
    add(start, end, work.slice(0, start));
    work = work.slice(0, start) + ' '.repeat(end - start) + work.slice(end);
  }
  for (const re of _citedPairs(work)) {
    const snapshot = work;
    work = work.replace(re, (whole, _inner, offset) => {
      add(offset, offset + whole.length, snapshot.slice(0, offset));
      return ' '.repeat(whole.length);
    });
  }
  return out;
}

/** Äussere Zitate eines Textes mit Absätzen, in Textreihenfolge. Absatzweise: ein
 *  fehlendes Schlusszeichen kostet höchstens die Zitate des eigenen Absatzes. */
function outerQuotes(text) {
  const out = [];
  for (const para of String(text || '').split(/\n[^\S\n]*\n/)) {
    const spans = citedSpans(para).sort((a, b) => a.start - b.start || b.end - a.end);
    let end = -1;
    for (const s of spans) {
      if (s.start < end || !s.quote) continue;
      out.push(s.quote);
      end = s.end;
    }
  }
  return out;
}

module.exports = { QUOTE_PATTERNS, quoteSpans, citedSpans, outerQuotes };
