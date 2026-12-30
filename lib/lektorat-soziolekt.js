'use strict';
// Sprechweise der Figuren als Prüfgrundlage für EINEN Abschnitt — je Figur eine Zeile.
// Rein (keine DB). Konsument: lib/lektorat-weltfakten.js (Lektorat-Typ «soziolekt» und
// Welt-Block des Abschnitts-Chats).
//
// Quelle: das Feld «Sprechweise» der Figur (figures.stimme); Welt-Fakten der Kategorie
// «soziolekt» nur für Figuren ohne dieses Feld. Why: das Feld gilt für das ganze Buch,
// ist für fast jede sprechende Figur gefüllt und vom Autor pflegbar.
//
// Reihenfolge: wer im Abschnitt spricht (Name im Erzähltext einer Zeile mit direkter
// Rede, dieselbe Vorsicht wie lib/lexicon/idiolect.js), nach Zahl solcher Zeilen; dann
// die übrigen Genannten. Der Deckel trifft so zuletzt die, deren Rede geprüft wird.

const { figurePatterns, nameMatcher } = require('./figure-name-patterns');
const { findDialogRanges } = require('../public/js/shared/dialog-ranges.js');
const { clipText } = require('./esm-bridge').textClip();
const { subjectParts } = require('./world-fact-subject');

const MAX_SOZIOLEKT = 12;      // Figuren
const MAX_STIMME_CHARS = 600;  // je Figur

const _norm = (s) => String(s || '').normalize('NFC').toLocaleLowerCase('de').replace(/\s+/g, ' ').trim();

const _clip = (s) => clipText(String(s || '').replace(/\s+/g, ' ').trim(), MAX_STIMME_CHARS, { trimEnd: true });

// Beschreibung statt Name («Die beiden Jungs aus Olten», «Fahrer des Mercedes»): ein
// klein geschriebenes Wort, das keine Adelspartikel ist. Ihre Teile sind Allerweltswörter
// oder Orte und nennen die Figur nicht; sie zählt nur als Ganzes.
const _PARTIKEL_RE = /(?<!\S)(?:(?:von|van)(?: de[rnm])?|vom|zum?|zur|d[eiau]|del|della|la|le)(?!\S)/g;
const _isDescription = (name) => /(?<!\S)\p{Ll}/u.test(String(name || '').replace(_PARTIKEL_RE, ''));

// Namen je Figur. Ein Namensteil, den eine andere Figur auch trägt (Familienname,
// zweiter Vorname), sagt nicht, wer gemeint ist, und fällt weg.
function _withNames(figuren) {
  const list = figuren.map((f) => {
    // `nurAbsender`: «Kellnerin» meint im Fliesstext meist eine andere.
    const patterns = figurePatterns(f).filter(p => !p.nurAbsender);
    return { f, patterns: _isDescription(f.name) ? patterns.filter(p => p.weight >= 1) : patterns };
  });
  const owners = new Map();
  for (const { patterns } of list) {
    for (const p of patterns) owners.set(_norm(p.text), (owners.get(_norm(p.text)) || 0) + 1);
  }
  return list.map(({ f, patterns }) => ({
    f, names: patterns.filter(p => p.weight >= 1 || owners.get(_norm(p.text)) === 1).map(p => p.text),
  }));
}

// Vorfilter: ein Durchgang über den Text statt einer Suche je Figur (Server nie
// blockieren). Dieselbe Buchstabenklasse wie die Wortgrenze der Namensregel.
const _WORD_RE = /[A-Za-zÄÖÜäöüß]+/g;
function _possible(names, words) {
  return names.some((n) => {
    const first = (n.match(_WORD_RE) || [])[0]?.toLowerCase();
    return !first || words.has(first) || words.has(`${first}s`);
  });
}

// Erzähltext der Zeilen mit direkter Rede (die Rede selbst herausgeschnitten).
function _speechNarration(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const ranges = findDialogRanges(line);
    if (!ranges.length) continue;
    let narr = '';
    let pos = 0;
    for (const [a, b] of ranges) { narr += `${line.slice(pos, a)} `; pos = b; }
    narr += line.slice(pos);
    if (/\p{Lu}/u.test(narr)) out.push(narr);
  }
  return out;
}

/**
 * @param {object} args
 *   figuren  aktive Figuren mit Namensspalten und `stimme` (db/figures/voices.js)
 *   facts    Soziolekt-Fakten, deren Subjekt im Abschnitt steht: [{ subjekt, fakt }]
 *   text     Klartext des Abschnitts
 * @returns {Array<{subjekt, fakt}>} höchstens MAX_SOZIOLEKT Einträge, je Figur einer
 */
function selectSoziolekte({ figuren = [], facts = [], text = '' }) {
  const src = String(text || '');
  const candidates = [];   // { subjekt, fakt, test }
  const covered = new Set();
  if (figuren.length) {
    const words = new Set((src.match(_WORD_RE) || []).map(w => w.toLowerCase()));
    for (const { f, names } of _withNames(figuren)) {
      const stimme = _clip(f.stimme);
      if (!stimme) continue;
      for (const n of names) covered.add(_norm(n));
      if (!_possible(names, words)) continue;
      const test = nameMatcher(names);
      if (test(src)) candidates.push({ subjekt: f.name, fakt: stimme, test });
    }
  }
  const bySubject = new Map();
  for (const { subjekt, fakt } of facts) {
    const parts = subjectParts(subjekt);
    const persons = parts.length > 1 ? parts.slice(1) : parts;
    if (persons.every(p => covered.has(_norm(p)))) continue;
    const key = _norm(subjekt);
    const prev = bySubject.get(key);
    if (prev) {
      prev.fakt = _clip(`${/[.!?…»]$/.test(prev.fakt) ? prev.fakt : `${prev.fakt}.`} ${fakt}`);
      continue;
    }
    const entry = { subjekt, fakt, test: nameMatcher(persons) };
    bySubject.set(key, entry);
    candidates.push(entry);
  }
  if (!candidates.length) return [];
  const narration = _speechNarration(src);
  return candidates
    .map((c, i) => ({ c, i, reden: narration.reduce((n, line) => n + (c.test(line) ? 1 : 0), 0) }))
    .sort((a, b) => b.reden - a.reden || a.i - b.i)
    .slice(0, MAX_SOZIOLEKT)
    .map(({ c }) => ({ subjekt: c.subjekt, fakt: c.fakt }));
}

module.exports = { selectSoziolekte, MAX_SOZIOLEKT };
