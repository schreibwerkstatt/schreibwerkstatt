'use strict';
// Figuren-IDs aus dem Frontend aufs (Buch, User)-Subset auflösen — geteilt von
// Plot-Werkstatt (Beat-Figuren) und Motiv-Werkstatt (Soll-Brücken). Unbekannte
// oder fremde IDs fallen still raus: kein Cross-Buch-/Cross-User-Leak in die
// M:M-Tabellen.
//
// Komplettanalyse-Katalog (`figures`): nach aussen TEXT-`fig_id`, nur pro (Buch,
// User) eindeutig — ohne `user_email` träfe `fig_1` die gleichnamige ID eines
// anderen Katalogs im selben Buch. Eine rein numerische Angabe, die keine fig_id
// ist, gilt als INTEGER `figures.id` (ältere Clients, Chat-Werkzeuge).
// Werkstatt-Figuren (`draft_figures`): INTEGER `id`.
//
// Eine Abfrage je Aufruf (IN-Liste), Ergebnis dedupliziert in Eingabe-Reihenfolge.

const { db } = require('./connection');
const { qMarks } = require('../lib/validate');

// Gefilterte ID-Liste: `sql` enthält genau ein `IN (?)`, das auf die Werte
// ausgeweitet wird; Rückgabe die Zeilen. Auch für andere Brücken-Validatoren.
function _in(sql, args, values) {
  if (!values.length) return [];
  return db.prepare(sql.replace('(?)', `(${qMarks(values)})`)).all(...args, ...values);
}

function resolveFigureIds(bookId, userEmail, figIds) {
  if (!Array.isArray(figIds) || !figIds.length) return [];
  const wanted = figIds.filter(x => x != null).map(x => String(x).trim()).filter(Boolean);
  if (!wanted.length) return [];
  const bid = parseInt(bookId);
  const byFigId = new Map(_in('SELECT id, fig_id FROM figures WHERE book_id = ? AND user_email = ? AND fig_id IN (?)',
    [bid, userEmail], wanted).map(r => [r.fig_id, r.id]));
  const numeric = wanted.filter(w => !byFigId.has(w) && /^\d+$/.test(w)).map(w => parseInt(w));
  const byId = new Set(_in('SELECT id FROM figures WHERE book_id = ? AND user_email = ? AND id IN (?)',
    [bid, userEmail], numeric).map(r => r.id));
  const out = [];
  for (const w of wanted) {
    const id = byFigId.has(w) ? byFigId.get(w) : (/^\d+$/.test(w) && byId.has(parseInt(w)) ? parseInt(w) : null);
    if (id != null && !out.includes(id)) out.push(id);
  }
  return out;
}

function resolveDraftFigureIds(bookId, userEmail, draftIds) {
  return filterIntIds('SELECT id FROM draft_figures WHERE book_id = ? AND user_email = ? AND id IN (?)',
    [parseInt(bookId), userEmail], draftIds);
}

// Positive Ganzzahl-IDs aufs Subset filtern, das `sql` (Spalte `id`, ein `IN (?)`)
// liefert — dedupliziert in Eingabe-Reihenfolge.
function filterIntIds(sql, args, ids) {
  if (!Array.isArray(ids) || !ids.length) return [];
  const wanted = [...new Set(ids.filter(x => x != null && /^\d+$/.test(String(x))).map(x => parseInt(x)))];
  const found = new Set(_in(sql, args, wanted).map(r => r.id));
  return wanted.filter(id => found.has(id));
}

module.exports = { resolveFigureIds, resolveDraftFigureIds, filterIntIds };
