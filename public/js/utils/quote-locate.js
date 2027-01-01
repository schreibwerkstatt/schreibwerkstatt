// Ein wörtliches Zitat im Abschnittstext wiederfinden — pur, ohne DOM. Genutzt
// von der Leiste «Kontinuität» (steht die Stelle noch da?) und vom Sprung dorthin
// (book/passage-highlight.js, `exact`).
//
// Tolerant gegen das, was zwischen Text und KI-Zitat legitim wandert:
// Satzzeichen, Anführungs- und Strichformen, Leerraum, Gross-/Kleinschreibung,
// weiche Trennzeichen. Auslassungen («…», «[…]») trennen Teile, die einzeln und in
// dieser Reihenfolge vorkommen müssen. Jedes Wort muss stimmen: anders als die
// Fundstellen-Suche (snippetPattern) gibt es keinen Rückfall auf ein einzelnes
// Wort, sonst hiesse eine umgeschriebene Stelle weiter «gefunden».
// Dieselbe Toleranz hat der Server beim Verankern (lib/continuity-evidence.js).

const INVISIBLE = /[­​‌‍⁠﻿]/;
const WORD = /[\p{L}\p{N}]/u;
const ELLIPSIS = /[[(]?\s*(?:…|\.{3})\s*[\])]?/;

// Kürzeres ist kein Beleg, sondern ein Wort, das überall steht.
const MIN_CHARS = 4;

// Nur Wörter, mit je einem Leerzeichen dazwischen und an den Rändern; map[i] =
// Position von norm[i] in `raw`.
function _words(raw) {
  const out = [' '];
  const map = [0];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (INVISIBLE.test(ch)) continue;
    // Kombinierende Zeichen und Surrogate gehören zum Wort davor.
    if (WORD.test(ch) || /[\p{M}\p{Cs}]/u.test(ch)) {
      for (const c of ch.toLowerCase()) { out.push(c); map.push(i); }
    } else if (out[out.length - 1] !== ' ') { out.push(' '); map.push(i); }
  }
  if (out[out.length - 1] !== ' ') { out.push(' '); map.push(raw.length); }
  return { norm: out.join(''), map };
}

/** Text einmal aufbereiten, mehrere Zitate darin suchen. */
export function quoteIndex(text) {
  return _words(String(text || ''));
}

/** Fundstelle { start, end } in Zeichen des aufbereiteten Textes, sonst null. */
export function locateQuote(index, quote) {
  const parts = String(quote || '').split(ELLIPSIS).map(p => _words(p).norm).filter(p => p.trim());
  if (!parts.length || parts.join('').trim().length < MIN_CHARS) return null;
  let from = 0, first = -1, last = -1;
  for (const part of parts) {
    const at = index.norm.indexOf(part, from);
    if (at < 0) return null;
    if (first < 0) first = at + 1;
    last = at + part.length - 2;
    from = last + 1;
  }
  return { start: index.map[first], end: index.map[last] + 1 };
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
