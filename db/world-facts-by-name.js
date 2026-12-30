'use strict';
// Buchfakten (`world_facts`) an ihrem Katalog-Eintrag: «Im Buch festgehalten» bei Figur
// (db/figures/queries.js) und Schauplatz (db/locations-read.js).
//
// Ein Fakt kennt keine Figuren- oder Orts-ID — die Zuordnung über das Subjekt ist die
// einzige, darum nur bei exakt gleichem Namen (normalisiert). Ein Paar-Subjekt («Renate
// und Stefan», lib/world-fact-subject.js#subjectParts) gehört zu jedem Teil; mehrdeutige
// Namen (zwei Figuren «Anna») tragen den Fakt an beiden.

const { db } = require('./connection');
require('./migrations');
const { inClause } = require('../lib/validate');
const { subjectParts } = require('../lib/world-fact-subject');

const _norm = (s) => String(s || '').normalize('NFC').toLocaleLowerCase('de').replace(/\s+/g, ' ').trim();

/** Liefert `factsFor(names)` → `[{ kategorie, fakt }]` in Buchreihenfolge, ohne Dubletten. */
function worldFactsByName(bookId, userEmail, kategorien) {
  const { sql, values } = inClause(kategorien);
  const bySubj = new Map();
  const rows = db.prepare(`
    SELECT kategorie, subjekt, fakt FROM world_facts
     WHERE book_id = ? AND user_email IS ? AND kategorie IN ${sql} AND subjekt IS NOT NULL
     ORDER BY sort_order, id`).all(bookId, userEmail || null, ...values);
  rows.forEach((r, order) => {
    const fact = { order, kategorie: r.kategorie, fakt: r.fakt };
    for (const part of subjectParts(r.subjekt)) {
      const k = _norm(part);
      if (!bySubj.has(k)) bySubj.set(k, []);
      bySubj.get(k).push(fact);
    }
  });
  return (names) => {
    const hit = new Set();
    for (const n of names) for (const w of bySubj.get(_norm(n)) || []) hit.add(w);
    return [...hit].sort((a, b) => a.order - b.order).map(({ kategorie, fakt }) => ({ kategorie, fakt }));
  };
}

module.exports = { worldFactsByName };
