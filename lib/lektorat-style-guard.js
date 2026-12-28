'use strict';
// Stil-Schutz des Lektorats, deterministischer Teil: Stil-Befunde an Stellen, über
// die der Autor schon entschieden hat, entfallen. Drei Fälle:
//   1. stehen gelassen — in einem früheren Lauf gemeldet, nicht übernommen, die Stelle
//      steht unverändert da. Der Lauf zählt nur, wenn aus ihm mindestens ein
//      Stil-Befund übernommen wurde: wer bloss die Fehler übernimmt, hat über den
//      Stil nicht entschieden.
//      Befunde ohne Korrekturvorschlag zählen nie: übernehmen liess sich da nichts.
//   2. selbst formuliert — die Stelle LIEGT in einer übernommenen Stil-Korrektur.
//      Dasselbe Wort anderswo im Text ist nicht entschieden.
//   3. im Stilprofil festgehalten («Das ist mein Stil», public/js/book/stil-eigenheiten.js).
// Alle übrigen Typen (Fehler, Konsistenz, Tempus, Perspektive) bleiben unangetastet.
// Why: auf Prod betrafen 79 von 1172 Stil-Befunden Formulierungen, die das Lektorat
// selbst eingesetzt hatte, und 76 davon wurden wieder übernommen — der Text wandert
// mit jedem Lauf weiter vom Autor weg.

const { parseFindings } = require('./lektorat-findings');
const { esmSync } = require('./esm-bridge');
const { anchorAmbiguous } = require('./lektorat-anchor');

const { eigenheitMatcher } = esmSync('public/js/book/stil-eigenheiten.js');

// Kürzere Korrekturen sind ein Wortersatz, keine Formulierung.
const FORMULIERUNG_MIN = 8;

/** Vorkommen [start, ende) von `needle` in `hay`. */
function _ranges(hay, needle) {
  const out = [];
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) out.push([i, i + needle.length]);
  return out;
}

/** Wo der Befund stehen kann: die bekannte Stelle (`_stelle`, lektorat-anchor.js) oder
 *  jedes Vorkommen. */
function _kandidaten(f, k, { hay, text, norm }) {
  const alle = _ranges(hay, k);
  if (alle.length < 2 || !Number.isInteger(f._stelle)) return alle;
  // Position in der Normalform: der Text davor, mit Wächterzeichen gegen das Trimmen.
  const ab = norm(`${String(text).slice(0, f._stelle)}|`).length - 1;
  const hier = alle.find(([s]) => s >= ab);
  return hier ? [hier] : alle;
}

/** @param fehler   Befunde des Laufs
 *  @param prevRuns entschiedene frühere Läufe derselben Seite: [{ errors_json, applied_errors_json }]
 *  @param isStyle  (typ) => subjektiv-stilistisch?
 *  @param norm     Normalform der Fundstellen-Suche (text-match.js#normalizeMatchText)
 *  @param countInText (text-match.js): mehrdeutige Zitate mit bekannter Stelle auch in
 *                  ihrer verankerten Form vergleichen — so stehen sie in errors_json
 *                  und im Stilprofil
 *  @returns { fehler, dropped } */
function dropSettledStyle(fehler, { prevRuns = [], stilprofil = '', text, isStyle, norm, countInText = null }) {
  if (!Array.isArray(fehler)) return { fehler, dropped: [] };
  const hay = norm(text);
  const liegen = new Set();
  const formuliert = new Set();
  for (const run of prevRuns) {
    const applied = parseFindings(run?.applied_errors_json);
    const stil = applied.filter(e => isStyle(e?.typ));
    if (!stil.length) continue;
    const uebernommen = new Set(applied.map(e => norm(e?.original)));
    for (const e of parseFindings(run.errors_json)) {
      const k = norm(e?.original);
      if (k && String(e.korrektur ?? '').trim() && !uebernommen.has(k) && hay.includes(k)) liegen.add(k);
    }
    for (const e of stil) {
      const k = norm(e.korrektur);
      if (k.length >= FORMULIERUNG_MIN && hay.includes(k)) formuliert.add(k);
    }
  }
  const imProfil = eigenheitMatcher(stilprofil);
  const formuliertAn = [...formuliert].flatMap(c => _ranges(hay, c));
  // Stelle in der Korrektur, oder die Korrektur macht mindestens die Hälfte der Stelle
  // aus. Ist die Stelle mehrdeutig, muss es für jedes Vorkommen gelten.
  const selbst = (f, k) => {
    const stellen = _kandidaten(f, k, { hay, text, norm });
    return stellen.length > 0 && stellen.every(([s, e]) => formuliertAn.some(([cs, ce]) =>
      (cs <= s && e <= ce) || (s <= cs && ce <= e && ce - cs >= (e - s) / 2)));
  };
  const formen = (f) => {
    const verankert = countInText ? anchorAmbiguous([f], text, countInText)[0].original : f.original;
    return verankert === f.original ? [f.original] : [f.original, verankert];
  };
  const dropped = [];
  const kept = fehler.filter(f => {
    if (!f?.original || !isStyle(f.typ)) return true;
    if (!formen(f).some(o => liegen.has(norm(o)) || imProfil(o)) && !selbst(f, norm(f.original))) return true;
    dropped.push(f);
    return false;
  });
  return { fehler: kept, dropped };
}

module.exports = { dropSettledStyle };
