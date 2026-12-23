'use strict';
// Subjekt eines Welt-Fakts: Teile eines Paar-/Gruppen-Subjekts und die Suche danach im Text.
//
// Die Extraktion schreibt Fakten über mehrere Figuren unter EIN Subjekt («Stefan und
// Renate», «Stefan, Oliver»). Wer ein Subjekt gegen eine Figur oder einen Text hält, prüft
// darum jeden Teil — nicht nur das ganze Subjekt oder sein erstes Wort.
//
// Konsumenten: lib/lektorat-weltfakten.js (Abschnitts-Lektorat + Abschnitts-Chat),
// db/figures/queries.js#listFigurenWithDetails (Figuren-Karte «Im Buch festgehalten»).

const { escapeRegex } = require('./regex-escape');

// Trenner zwischen Teilen: Komma, Semikolon, Schrägstrich, &, + oder «und/sowie/and».
const _SPLIT_RE = /\s*[,;/&+]\s*|\s+(?:und|sowie|and)\s+/iu;

/** Ganzes Subjekt und — falls zusammengesetzt — seine Teile, getrimmt, ohne Dubletten. */
function subjectParts(subjekt) {
  const s = String(subjekt || '').trim();
  if (!s) return [];
  const out = [s];
  for (const p of s.split(_SPLIT_RE)) {
    const t = p.trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** Steht `needle` als ganzes Wort in `text`? Beide in derselben Normalform (der Aufrufer
 *  faltet). Ein angehängtes Genitiv-s («Bens», «Ben's») zählt mit; ein Treffer mitten im
 *  Wort («haben» für «Ben», «übernehmen» für «Bern») nicht. */
function containsWord(text, needle) {
  const n = String(needle || '');
  if (!n) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(n)}(?:s|['’]s?)?(?![\\p{L}\\p{N}])`, 'u').test(String(text || ''));
}

module.exports = { subjectParts, containsWord };
