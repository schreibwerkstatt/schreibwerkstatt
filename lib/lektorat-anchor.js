'use strict';
// Mehrdeutige Fundstellen verankern, wo die Stelle bekannt ist. Pure – kein AI/DB.
//
// Ein Befund kennt seine Stelle im Frontend nur über `original` (erstes Vorkommen
// in der Normalform von `countInText`). Steht `original` im Abschnitt mehrfach,
// markiert markAmbiguous ihn `mehrdeutig` — nicht vorausgewählt, «Übernehmen»
// überspringt ihn. Im Lauf in Stücken weiss der Merge aber, wo der Befund steht
// (lib/lektorat-consolidate.js#mergePasses setzt `_stelle`, wenn `original` im
// eigenen Stück genau einmal vorkommt): das Modell verlangt Eindeutigkeit nur im
// Stück, das es sieht. Dann werden `original` und `korrektur` um dieselben
// Nachbarwörter verlängert, bis die Stelle im ganzen Abschnitt eindeutig ist.
// **Why:** auf Prod (page_checks seit 2026-10-01) wurde keiner der 6 mehrdeutigen
// harten Befunde übernommen, 4 Fehler standen danach noch im Text — «zeit» traf
// auch «gleichzeitig», «auf die  Couch» (Doppel-Leerzeichen) die korrekten Stellen.
//
// Läuft am Ende der Nachbearbeitung (lektorat-page.js#postProcessFehler), nach
// dem Wörterbuch-Backstop: der vergleicht `original` als einzelnes Wort.

// Höchstens so viele Zeichen Kontext kommen dazu; darüber bleibt es mehrdeutig.
const MAX_EXTRA_CHARS = 80;

function _lineBounds(text, s, e) {
  const lo = text.lastIndexOf('\n', s - 1) + 1;
  let hi = text.indexOf('\n', e);
  if (hi < 0) hi = text.length;
  return [lo, hi];
}

// Ein Wort nach links: Leerraum, dann Nicht-Leerraum überspringen.
function _stepLeft(text, s, lo) {
  let i = s;
  while (i > lo && /\s/.test(text[i - 1])) i--;
  while (i > lo && !/\s/.test(text[i - 1])) i--;
  return i;
}

function _stepRight(text, e, hi) {
  let i = e;
  while (i < hi && /\s/.test(text[i])) i++;
  while (i < hi && !/\s/.test(text[i])) i++;
  return i;
}

/** Kleinste Verlängerung von text[start, start+len) um ganze Nachbarwörter
 *  (abwechselnd links/rechts, nie über einen Zeilenumbruch), die im Text genau
 *  einmal vorkommt. → { s, e } oder null. */
function widenToUnique(text, start, len, countInText, maxExtra = MAX_EXTRA_CHARS) {
  let s = start;
  let e = start + len;
  const [lo, hi] = _lineBounds(text, s, e);
  let left = true;
  while (e - s - len <= maxExtra) {
    if (countInText(text, text.slice(s, e)) === 1) return { s, e };
    const ns = left ? _stepLeft(text, s, lo) : s;
    const ne = left ? e : _stepRight(text, e, hi);
    if (ns === s && ne === e) {
      // Diese Seite ist am Zeilenrand: die andere versuchen, sonst aufgeben.
      const os = left ? s : _stepLeft(text, s, lo);
      const oe = left ? _stepRight(text, e, hi) : e;
      if (os === s && oe === e) return null;
      s = os; e = oe;
    } else {
      s = ns; e = ne;
    }
    left = !left;
  }
  return null;
}

/** Befunde mit `_stelle` und mehrdeutigem `original` verankern; `_stelle` fällt
 *  bei allen weg. Was sich nicht verankern lässt, bleibt unverändert (die
 *  Markierung setzt danach markAmbiguous). */
function anchorAmbiguous(fehler, text, countInText) {
  if (!Array.isArray(fehler)) return fehler;
  return fehler.map((f) => {
    if (!f || typeof f !== 'object' || !('_stelle' in f)) return f;
    const { _stelle, ...rest } = f;
    const orig = rest.original;
    if (!orig || typeof text !== 'string' || !Number.isInteger(_stelle)
      || !text.startsWith(orig, _stelle) || countInText(text, orig) <= 1) return rest;
    const span = widenToUnique(text, _stelle, orig.length, countInText);
    if (!span) return rest;
    const vor = text.slice(span.s, _stelle);
    const nach = text.slice(_stelle + orig.length, span.e);
    const out = { ...rest, original: vor + orig + nach };
    if (typeof rest.korrektur === 'string') out.korrektur = vor + rest.korrektur + nach;
    return out;
  });
}

module.exports = { anchorAmbiguous, widenToUnique, MAX_EXTRA_CHARS };
