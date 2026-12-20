'use strict';
// Namensmuster einer Figur für Erwähnungs-Zählung und Kandidatensuche: Vollname und
// Kurzname (Gewicht 1), weitere Ruf-/Spitznamen aus der Analyse (figures.weitere_namen,
// Gewicht 1, nur ganz), vom Autor bestätigte Aliasse (figure_aliases: alter Name nach
// Umbenennen oder Zusammenführen, Gewicht 1, nur ganz) und die Einzel-Tokens
// mehrteiliger Namen (Gewicht 0.5).
// Konsumenten: lib/page-index.js (Erwähnungs-Index, re-exportiert als
// buildFigureNamePatterns), Alters-Analyse, Idiolekt, Schul-/Berufsweg-Vorschlag.
//
// Dazu die Klammerung, mit der ein Name im Text als Treffer gilt (NAME_BEFORE/
// NAME_AFTER): umlaut-sichere Wortgrenze davor, dahinter optional die Genitiv-/
// Possessivendung («Annas», «Anna's», «Hans'») und dann die Wortgrenze. Eine Regel
// für Erwähnungs-Index, Alters-Scan und die Figuren-Erkennung des Abschnitts-Chats.

// Häufige deutsche Tokens, die als einzelner Namensbestandteil zu viele
// False-Positives erzeugen (Anrede, Adelstitel etc.) — werden beim
// Token-Level-Matching übersprungen.
const FIGURE_TOKEN_BLOCKLIST = new Set([
  'herr', 'frau', 'fräulein', 'dame', 'dr', 'prof', 'professor', 'doktor',
  'von', 'zu', 'van', 'der', 'die', 'das', 'den', 'dem',
  'mr', 'mrs', 'ms', 'lord', 'lady',
]);

const { escapeRegex } = require('./regex-escape');

function _weitereNamen(raw) {
  let arr = raw;
  if (typeof raw === 'string') { try { arr = JSON.parse(raw); } catch { arr = null; } }
  return Array.isArray(arr) ? arr.filter(n => typeof n === 'string' && n.trim().length >= 2) : [];
}

/** Zerlegt einen Vollnamen in matching-taugliche Tokens.
 *  Vollname ist immer ein Muster (Gewicht 1.0). Einzel-Tokens ab 3 Zeichen
 *  und nicht in der Blocklist werden zusätzlich mit Gewicht 0.5 gematcht. */
function buildFigureNamePatterns(fullName, kurzname, weitereNamen = null, aliases = null) {
  const patterns = [];
  const seen = new Set();
  const add = (s, weight) => {
    const t = (s || '').trim();
    if (!t || seen.has(t.toLowerCase())) return;
    seen.add(t.toLowerCase());
    patterns.push({ text: t, weight });
  };

  add(fullName, 1.0);
  add(kurzname, 1.0);
  // Weitere Ruf-/Spitznamen aus der Analyse (figures.weitere_namen, JSON-Array oder Array):
  // «Lotti» ist eine Nennung von Charlotte wie ihr Kurzname. Nur ganz, nicht zerlegt.
  for (const n of _weitereNamen(weitereNamen)) add(n, 1.0);
  // Aliasse: Namen, unter denen der Autor die Figur bestätigt hat — wie ein Rufname.
  for (const n of _weitereNamen(aliases)) add(n, 1.0);
  for (const raw of [fullName, kurzname]) {
    if (!raw) continue;
    const tokens = raw.split(/\s+/);
    if (tokens.length < 2) continue;
    for (const tok of tokens) {
      if (tok.length < 3) continue;
      if (FIGURE_TOKEN_BLOCKLIST.has(tok.toLowerCase())) continue;
      add(tok, 0.5);
    }
  }
  return patterns;
}

// Wortgrenze umlaut-sicher (\b greift bei «Anna-Lena» und Umlauten falsch).
const _LETTER = 'A-Za-zÄÖÜäöüß';
const NAME_BEFORE = `(?<![${_LETTER}])`;
// Genitiv-/Possessivendung: «Annas», «Anna's»/«Anna’s», «Hans'»/«Hans’». Längere
// Namen («Annabel») bleiben kein Treffer — hinter der Endung muss das Wort enden.
const NAME_AFTER = `(?:s|['’]s?)?(?![${_LETTER}])`;

module.exports = { FIGURE_TOKEN_BLOCKLIST, escapeRegex, buildFigureNamePatterns, NAME_BEFORE, NAME_AFTER };
