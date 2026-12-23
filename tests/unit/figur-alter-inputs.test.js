'use strict';
// Eingaben der Alters-Analyse (routes/jobs/figur-alter.js): Aliasse der Figur zählen
// als Nennung, und alles, was die Kandidaten verändert, steht in der Laufsignatur —
// sonst meldet der Delta-Skip «unverändert» auf einem veralteten Ergebnis.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('figur-alter-inputs');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const { loadAgeFigures, computeContentSig } = require('../../routes/jobs/figur-alter');
const { figurePatternEntries } = require('../../lib/figure-name-patterns');
const { buildNameIndex, figuresInText } = require('../../lib/figure-age');

const BOOK = 7301;
const A = 'a@x.ch';
const now = new Date().toISOString();
let anna;

test.before(() => {
  db.prepare('INSERT INTO app_users (email, display_name) VALUES (?, ?)').run(A, A);
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(BOOK, 'Testbuch', now, now, A);
  anna = Number(db.prepare('INSERT INTO figures (book_id, fig_id, name, user_email, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(BOOK, 'fig_1', 'Anna Berg', A, now).lastInsertRowid);
  db.prepare('INSERT INTO figure_aliases (figure_id, book_id, alias) VALUES (?, ?, ?)').run(anna, BOOK, 'Annette');
});

test('Alters-Analyse: Alias der Figur ist eine Nennung', () => {
  const figuren = loadAgeFigures(BOOK, A);
  const idx = buildNameIndex(figurePatternEntries(figuren));
  assert.deepEqual(figuresInText('Annette war zwölf.', idx), [anna]);
});

test('Laufsignatur: Alias, Ich-Erzähler und Sprache verändern sie', () => {
  const pages = [{ id: 1, updated_at: 'x' }];
  const fig = { id: anna, name: 'Anna Berg', kurzname: null, weitere_namen: null, ist_erzaehler: 1, geburtstag: null };
  const base = computeContentSig(pages, [{ ...fig, aliases: '[]' }], 'm', { narratorId: anna, sprache: 'de' });
  assert.notEqual(computeContentSig(pages, [{ ...fig, aliases: '["Annette"]' }], 'm', { narratorId: anna, sprache: 'de' }), base, 'Alias');
  assert.notEqual(computeContentSig(pages, [{ ...fig, aliases: '[]' }], 'm', { narratorId: null, sprache: 'de' }), base, 'Erzählperspektive');
  assert.notEqual(computeContentSig(pages, [{ ...fig, aliases: '[]' }], 'm', { narratorId: anna, sprache: 'en' }), base, 'Sprache');
});
