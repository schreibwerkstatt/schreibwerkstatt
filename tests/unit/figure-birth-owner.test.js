'use strict';
// Geburt einer Figur (lib/figure-birth.js) nach denselben Regeln wie der Zeitstrahl-
// Pfad (lib/figure-years.js): ein Geburts-Ereignis gehört nur der Figur, der die
// Chronologie es zuweist, und das Steckbrief-Feld `geburtstag` hat eine Lesart.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('figure-birth-owner');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const { birthCandidates, resolveBirthsForFigures } = require('../../lib/figure-birth');
const { computeFigureYears } = require('../../lib/figure-years');
const { consolidateFigure } = require('../../lib/figure-age');
const { steckbriefGeburt } = require('../../lib/datum-parse');

const A = 'a@x.ch';
const now = new Date().toISOString();
const BOOK_FE = 7201; // ohne Zeitstrahl: rohe figure_events
const BOOK_ZS = 7202; // mit konsolidiertem Zeitstrahl

function addBook(id) {
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(id, 'B' + id, now, now, A);
  db.prepare('INSERT INTO book_settings (book_id, zeitlinie_real, updated_at) VALUES (?, 1, ?)').run(id, now);
}
function addFig(book, figId, name, geburtstag = null) {
  return Number(db.prepare(
    'INSERT INTO figures (book_id, fig_id, name, user_email, geburtstag, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(book, figId, name, A, geburtstag, now).lastInsertRowid);
}
function addFigEvent(fid, year, ereignis, subtyp) {
  db.prepare('INSERT INTO figure_events (figure_id, datum, ereignis, datum_year, datum_unsicher, subtyp, sort_order) VALUES (?, ?, ?, ?, 0, ?, 0)')
    .run(fid, String(year), ereignis, year, subtyp);
}

let feMutter, feKind, zsMutter, zsKind;
test.before(() => {
  db.prepare('INSERT INTO app_users (email, display_name) VALUES (?, ?)').run(A, A);
  addBook(BOOK_FE);
  addBook(BOOK_ZS);
  feMutter = addFig(BOOK_FE, 'fig_m', 'Maria Huber');
  feKind = addFig(BOOK_FE, 'fig_k', 'Manuel Huber');
  addFigEvent(feMutter, 1986, 'Hochzeit', 'wendepunkt');
  addFigEvent(feMutter, 1988, 'Geburt von Manuel', 'geburt');
  addFigEvent(feKind, 1988, 'Geburt von Manuel', 'geburt');

  zsMutter = addFig(BOOK_ZS, 'fig_m', 'Maria Huber');
  zsKind = addFig(BOOK_ZS, 'fig_k', 'Manuel Huber');
  const ev = db.prepare('INSERT INTO zeitstrahl_events (book_id, user_email, datum, ereignis, datum_year, datum_unsicher, subtyp, sort_order) VALUES (?, ?, ?, ?, ?, 0, ?, ?)');
  const link = db.prepare('INSERT INTO zeitstrahl_event_figures (event_id, figure_id, figur_name) VALUES (?, ?, ?)');
  const hochzeit = ev.run(BOOK_ZS, A, '1986', 'Hochzeit', 1986, 'wendepunkt', 0).lastInsertRowid;
  link.run(hochzeit, zsMutter, 'Maria Huber');
  const geburt = ev.run(BOOK_ZS, A, '1988', 'Geburt von Manuel', 1988, 'geburt', 1).lastInsertRowid;
  link.run(geburt, zsMutter, 'Maria Huber');
  link.run(geburt, zsKind, 'Manuel Huber');
});

const evtYear = (cands) => cands.find(c => c.quelle === 'geburts_ereignis')?.y ?? null;

test('birthCandidates: Geburt des Kindes ist nicht die Geburt der Mutter (figure_events)', () => {
  assert.equal(evtYear(birthCandidates(BOOK_FE, A, { id: feMutter })), null);
  assert.equal(evtYear(birthCandidates(BOOK_FE, A, { id: feKind })), 1988);
});

test('birthCandidates: Geburt des Kindes ist nicht die Geburt der Mutter (Zeitstrahl)', () => {
  assert.equal(evtYear(birthCandidates(BOOK_ZS, A, { id: zsMutter })), null);
  assert.equal(evtYear(birthCandidates(BOOK_ZS, A, { id: zsKind })), 1988);
  const births = resolveBirthsForFigures(BOOK_ZS, A, [{ id: zsMutter, fig_id: 'fig_m' }, { id: zsKind, fig_id: 'fig_k' }]);
  assert.equal(births.has(zsMutter), false);
  assert.equal(births.get(zsKind).y, 1988);
});

test('steckbriefGeburt: Jahrzehnt zählt, zweistelliges Jahr liegt nicht in der Zukunft', () => {
  assert.equal(steckbriefGeburt('1950er').year, 1950);
  assert.equal(steckbriefGeburt('1.1.50').year, 1950);
  assert.equal(steckbriefGeburt('24.12.07').year, 2007);
  assert.equal(steckbriefGeburt('Frühling 1850').year, 1850);
  assert.equal(steckbriefGeburt('unbekannt').year, undefined);
});

test('Steckbrief-Geburtsjahr: Chat-Pfad, Zeitstrahl-Pfad und Alters-Analyse lesen gleich', () => {
  for (const [geburtstag, jahr] of [['1950er', 1950], ['1.1.50', 1950]]) {
    const fid = addFig(BOOK_FE, 'fig_' + geburtstag, 'Person ' + geburtstag, geburtstag);
    const chat = birthCandidates(BOOK_FE, A, { id: fid, geburtstag }).find(c => c.quelle === 'steckbrief')?.y;
    const years = computeFigureYears(BOOK_FE, A).get(fid)?.geburtsjahr;
    const alter = consolidateFigure({ kuratiert: { geburtstag } }).geburtsjahr;
    assert.deepEqual([chat, years, alter], [jahr, jahr, jahr], geburtstag);
  }
});
