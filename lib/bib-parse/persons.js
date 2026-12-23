'use strict';
// Personen und Schlagworte fuer den BibTeX-/RIS-Import (Teil von
// lib/bib-parse.js). Reine Funktionen, kein Zustand.

const { decodeLatex } = require('./latex');

// ── Personen ─────────────────────────────────────────────────────────────────

/** Wahr, wenn der String EINE umschliessende Klammergruppe ist (`{Amt fuer X}`).
 *  BibTeX behandelt so etwas als atomaren Namen — genau unser `literal`-Fall. */
function _isSingleGroup(s) {
  if (!s.startsWith('{') || !s.endsWith('}')) return false;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '{') depth++;
    else if (s[i] === '}') {
      depth--;
      if (depth < 0) return false;
      if (depth === 0 && i < s.length - 1) return false;
    }
  }
  return depth === 0;
}

const _LOWER_FIRST = /^[a-zà-öø-ÿ]/;
const _NAME_SUFFIX = /^(?:Jr\.?|Sr\.?|II|III|IV)$/;

/**
 * Ein Personen-Token → `{family, given}` | `{literal}` | `null`.
 *
 * Drei Formen, in dieser Reihenfolge:
 *   1. Eine umschliessende Klammergruppe → Koerperschaft (`{literal}`).
 *   2. Komma-Form „Nachname, Vorname" → `{family, given}`. Das ist die Form,
 *      die BibTeX und RIS beide als kanonisch schreiben.
 *   3. Nur bei `natural: true` (BibTeX): „Vorname Nachname". BibTeX definiert
 *      diese Reihenfolge als Teil seiner Namens-Grammatik (First-von-Last),
 *      inklusive der Regel, dass klein geschriebene Partikel zum Nachnamen
 *      gehoeren („Ludwig van Beethoven" → family „van Beethoven").
 *      RIS kennt die Form nicht — dort ist ein Wert ohne Komma fast immer eine
 *      Koerperschaft, also `literal`. Diesselbe Zurueckhaltung wie in
 *      db/sources.js#normalizePersons, wo ein blosser String immer `literal` wird.
 */
function parsePersonName(raw, { natural = false } = {}) {
  const token = String(raw ?? '').trim();
  if (!token) return null;
  if (_isSingleGroup(token)) {
    const literal = decodeLatex(token.slice(1, -1));
    return literal ? { literal } : null;
  }

  const plain = decodeLatex(token);
  if (!plain) return null;

  const parts = plain.split(',').map(p => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    // Suffixe („King, Jr., Martin Luther") haben in `sources` keine eigene
    // Spalte — sie wandern in den Vornamen, statt verloren zu gehen.
    const family = parts[0];
    const given = parts.slice(1).join(' ');
    return given ? { family, given } : { family };
  }

  if (!natural) return { literal: plain };

  let words = plain.split(/\s+/);
  // Namenszusatz am Ende («Jr.», «Sr.», «III») ist kein Nachname. Er wandert
  // in den Vornamen — dieselbe Ablage wie bei der Komma-Form oben.
  let suffix = null;
  if (words.length > 2 && _NAME_SUFFIX.test(words[words.length - 1])) {
    suffix = words[words.length - 1];
    words = words.slice(0, -1);
  }
  if (words.length === 1) return { family: words[0] };
  let split = words.length - 1;
  for (let k = 1; k < words.length - 1; k++) {
    if (_LOWER_FIRST.test(words[k])) { split = k; break; }
  }
  const given = words.slice(0, split).join(' ');
  return { family: words.slice(split).join(' '), given: suffix ? `${given} ${suffix}` : given };
}

// `Autor A and Autor B` am Top-Level trennen (ein `and` in einer Klammergruppe
// gehoert zum Namen: `{Meier and Sons}`). Sticky-Regexe ab Position `i` statt
// `s.slice(i)` und ein Whitespace-Lauf wird am Stueck uebersprungen — sonst
// waechst die Laufzeit quadratisch mit der Laenge eines Leerzeichen-Laufs, und
// der Parser laeuft synchron im Request.
const _RE_AND = /\s+and\s+/iy;
const _RE_WS = /\s+/y;
function _splitAnd(raw) {
  const s = String(raw ?? '');
  const parts = [];
  let depth = 0, start = 0, i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '{') { depth++; i++; continue; }
    if (ch === '}') { depth = Math.max(0, depth - 1); i++; continue; }
    if (depth === 0 && /\s/.test(ch)) {
      _RE_AND.lastIndex = i;
      const m = _RE_AND.exec(s);
      if (m) { parts.push(s.slice(start, i)); i += m[0].length; start = i; continue; }
      _RE_WS.lastIndex = i;
      _RE_WS.exec(s);
      i = _RE_WS.lastIndex;
      continue;
    }
    i++;
  }
  parts.push(s.slice(start));
  return parts.map(p => p.trim()).filter(Boolean);
}

const MAX_PERSONS = 50;   // Spiegel zu db/sources.js — dort wird ohnehin gekappt

// BibTeX-/RIS-Kuerzel fuer „u. a." (`and others`). Es ist keine Person; der
// Personenspeicher (db/sources/shared.js#normalizePersons) kennt dafuer keine
// Form. Darum wird es nicht still verworfen, sondern als `authors_et_al` /
// `editors_et_al` am Entwurf gemeldet — der Aufrufer entscheidet.
const _RE_OTHERS = /^(others|et\.? al\.?)$/i;

function _bibPersons(raw) {
  const persons = [];
  let etAl = false;
  if (!raw) return { persons, etAl };
  for (const token of _splitAnd(raw)) {
    if (_RE_OTHERS.test(token)) { etAl = true; continue; }
    const p = parsePersonName(token, { natural: true });
    if (p && persons.length < MAX_PERSONS) persons.push(p);
  }
  return { persons, etAl };
}

/** BibTeX-Personenfeld (`author`/`editor`) → CSL-Array. */
function parseBibPersons(raw) {
  return _bibPersons(raw).persons;
}

function _risPersons(lines) {
  const persons = [];
  let etAl = false;
  for (const line of (Array.isArray(lines) ? lines : [])) {
    const token = String(line ?? '').trim().replace(/,\s*$/, '');
    if (!token) continue;
    if (_RE_OTHERS.test(token)) { etAl = true; continue; }
    const p = parsePersonName(token, { natural: false });
    if (p && persons.length < MAX_PERSONS) persons.push(p);
  }
  return { persons, etAl };
}

/** RIS-Personenzeilen (je Zeile eine Person) → CSL-Array. */
function parseRisPersons(lines) {
  return _risPersons(lines).persons;
}

// Schlagworte → Liste. BibTeX `keywords` trennt mit Komma oder Semikolon, RIS
// schreibt je `KW`-Zeile eines. Normalisiert (Dubletten, Laenge) wird beim
// Speichern (db/sources/shared.js#normalizeTags).
function _tags(values, { split = false } = {}) {
  const out = [];
  for (const v of values) {
    const text = decodeLatex(v);
    for (const t of split ? text.split(/[,;]/) : [text]) {
      const tag = t.trim();
      if (tag) out.push(tag);
    }
  }
  return out;
}

module.exports = {
  MAX_PERSONS, parsePersonName, parseBibPersons, parseRisPersons,
  bibPersons: _bibPersons, risPersons: _risPersons, tags: _tags,
};
