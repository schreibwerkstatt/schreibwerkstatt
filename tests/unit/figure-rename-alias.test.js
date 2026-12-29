'use strict';
// Figur im Katalog umbenennen (PATCH, db/figures/patch.js): der alte Name bleibt
// als Alias stehen, und der Erwähnungs-Scan (lib/page-index.js) liest Aliasse und
// die Genitiv-/Possessivform mit. Ohne das fiel die Figur nach «Anna» → «Lena» auf
// null Erwähnungen, solange der Text noch «Anna» sagt, und die nächste
// Komplettanalyse fand «Anna» im Text ohne Katalogeintrag dazu.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('figure-rename-alias');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const { patchFigure, listFigureAliasesByFigure } = require('../../db/figures');
const { computeFigureMentions, refreshFigureMentions } = require('../../lib/figure-mentions');
const { NAME_BEFORE, NAME_AFTER } = require('../../lib/figure-name-patterns');

const USER = 'autor@x.ch';
const NOW = new Date().toISOString();
let seq = 0;

function newBook() {
  const bookId = 8700 + (++seq);
  db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'A');
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(bookId, 'Buch ' + bookId, NOW, NOW, USER);
  return bookId;
}
function addPage(bookId, text) {
  const id = 87000 + (++seq);
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, preview_text, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, bookId, 'S' + id, `<p>${text}</p>`, text, NOW);
  return id;
}
function addFigur(bookId, figId, name, extra = {}) {
  const cols = { book_id: bookId, fig_id: figId, name, updated_at: NOW, user_email: USER, ...extra };
  const keys = Object.keys(cols);
  db.prepare(`INSERT INTO figures (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
    .run(...keys.map(k => cols[k]));
  return db.prepare('SELECT id FROM figures WHERE book_id = ? AND fig_id = ?').get(bookId, figId).id;
}
const aliasesOf = (bookId, id) => listFigureAliasesByFigure(bookId, USER).get(id) || [];
const mentionsOf = (id) => db.prepare('SELECT COALESCE(SUM(count), 0) AS n FROM page_figure_mentions WHERE figure_id = ?').get(id).n;

test('Umbenennen: alter Name und alter Kurzname werden Alias', () => {
  const b = newBook();
  const id = addFigur(b, 'fig_1', 'Anna Berg', { kurzname: 'Anna' });
  patchFigure(b, USER, 'fig_1', { name: 'Lena Berg', kurzname: 'Lena' });
  assert.deepEqual(aliasesOf(b, id).sort(), ['Anna', 'Anna Berg']);
});

test('Umbenennen: nur das geänderte Feld wird Alias', () => {
  const b = newBook();
  const id = addFigur(b, 'fig_1', 'Anna Berg', { kurzname: 'Anna' });
  patchFigure(b, USER, 'fig_1', { kurzname: 'Anni' });
  assert.deepEqual(aliasesOf(b, id), ['Anna']);
});

test('Umbenennen: kein Alias, wenn eine andere Figur so heisst', () => {
  // «Anna» gehört dann der anderen Figur — als Alias zählte jede ihrer
  // Erwähnungen doppelt.
  const b = newBook();
  const id = addFigur(b, 'fig_1', 'Anna');
  addFigur(b, 'fig_2', 'Anna', { kurzname: null });
  patchFigure(b, USER, 'fig_1', { name: 'Lena' });
  assert.deepEqual(aliasesOf(b, id), []);
});

test('Umbenennen: andere Felder legen keinen Alias an', () => {
  const b = newBook();
  const id = addFigur(b, 'fig_1', 'Anna');
  patchFigure(b, USER, 'fig_1', { beruf: 'Ärztin' });
  assert.deepEqual(aliasesOf(b, id), []);
});

test('Erwähnungs-Scan zählt den alten Namen nach dem Umbenennen weiter', async () => {
  const b = newBook();
  const id = addFigur(b, 'fig_1', 'Anna');
  addPage(b, 'Anna kam spät. Anna ging früh.');
  patchFigure(b, USER, 'fig_1', { name: 'Lena' });
  await refreshFigureMentions(b, USER);
  assert.equal(mentionsOf(id), 2);
});

test('computeFigureMentions: Aliasse zählen wie der Name', () => {
  const m = computeFigureMentions('Hansi lachte.', [{ id: 1, name: 'Johann', aliases: ['Hansi'] }]);
  assert.equal(m[0]?.count, 1);
});

test('computeFigureMentions: Genitiv und Possessiv zählen', () => {
  const figs = [{ id: 1, name: 'Anna' }, { id: 2, name: 'Hans' }];
  const count = (text) => Object.fromEntries(computeFigureMentions(text, figs).map(m => [m.figure_id, m.count]));
  assert.deepEqual(count('Annas Hand. Anna’s Hut. Anna\'s Tasche.'), { 1: 3 });
  assert.deepEqual(count('Hans’ Mantel und Hans\' Schuh.'), { 2: 2 });
});

test('computeFigureMentions: längerer Name bleibt kein Treffer', () => {
  const m = computeFigureMentions('Annabel und Annette.', [{ id: 1, name: 'Anna' }]);
  assert.deepEqual(m, []);
});

test('NAME_BEFORE/NAME_AFTER: eine Regel für alle Namens-Scans', () => {
  const re = new RegExp(`${NAME_BEFORE}(Anna)${NAME_AFTER}`, 'gi');
  assert.deepEqual([...'Annas, Anna, Annabel'.matchAll(re)].map(m => m[1]), ['Anna', 'Anna']);
});
