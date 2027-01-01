'use strict';
// Erwähnungs-Neuberechnung nach Umbenennen/Zusammenführen (lib/page-index.js,
// lib/figure-mentions.js):
//   * Der Katalog ist je User skopiert (figures.user_email). Die Neuberechnung für
//     User A darf die Erwähnungen der Figuren von User B im selben Buch nicht löschen.
//   * Der Routen-Pfad zählt im Volltext, nicht nur in der 800-Zeichen-Vorschau.
//   * Mehrere Anstösse für dasselbe Buch und denselben User laufen als ein Lauf.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('figure-mentions-recompute');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const { refreshFigureMentions } = require('../../lib/figure-mentions');

const A = 'autor-a@x.ch';
const B = 'autor-b@x.ch';
const NOW = new Date().toISOString();
let seq = 0;

function newBook() {
  const bookId = 8800 + (++seq);
  for (const u of [A, B]) db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(u, u);
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(bookId, 'Buch ' + bookId, NOW, NOW, A);
  return bookId;
}
function addPage(bookId, text, preview = text) {
  const id = 88000 + (++seq);
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, preview_text, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, bookId, 'S' + id, `<p>${text}</p>`, preview, NOW);
  return id;
}
function addFigur(bookId, figId, name, user) {
  db.prepare('INSERT INTO figures (book_id, fig_id, name, updated_at, user_email) VALUES (?, ?, ?, ?, ?)')
    .run(bookId, figId, name, NOW, user);
  return db.prepare('SELECT id FROM figures WHERE book_id = ? AND fig_id = ? AND user_email = ?').get(bookId, figId, user).id;
}
const mentionsOf = (id) => db.prepare('SELECT COALESCE(SUM(count), 0) AS n FROM page_figure_mentions WHERE figure_id = ?').get(id).n;
function seedMention(pageId, figureId, count) {
  db.prepare('INSERT INTO page_figure_mentions (page_id, figure_id, count, first_offset) VALUES (?, ?, ?, 0)').run(pageId, figureId, count);
}

test('Neuberechnung für User A lässt die Erwähnungen von User B stehen', async () => {
  const b = newBook();
  const page = addPage(b, 'Anna kam. Anna ging.');
  const annaA = addFigur(b, 'fig_1', 'Anna', A);
  const annaB = addFigur(b, 'fig_1', 'Anna', B);
  seedMention(page, annaB, 2);
  await refreshFigureMentions(b, A);
  assert.equal(mentionsOf(annaA), 2);
  assert.equal(mentionsOf(annaB), 2, 'Katalog des anderen Users unberührt');
});

test('Volltext-Lauf zählt Erwähnungen hinter der Vorschau', async () => {
  const b = newBook();
  const lang = 'Anna kam. ' + 'Wort '.repeat(400) + 'Anna ging.';
  addPage(b, lang, lang.slice(0, 800));
  const anna = addFigur(b, 'fig_1', 'Anna', A);
  await refreshFigureMentions(b, A);
  assert.equal(mentionsOf(anna), 2);
});

test('Volltext-Lauf lässt die Erwähnungen von User B stehen', async () => {
  const b = newBook();
  const page = addPage(b, 'Paul lacht.');
  addFigur(b, 'fig_1', 'Paul', A);
  const paulB = addFigur(b, 'fig_1', 'Paul', B);
  seedMention(page, paulB, 1);
  await refreshFigureMentions(b, A);
  assert.equal(mentionsOf(paulB), 1);
});

test('Gleichzeitige Anstösse für dasselbe Buch bündeln sich zu einem Lauf', async () => {
  const b = newBook();
  addPage(b, 'Lea liest.');
  addFigur(b, 'fig_1', 'Lea', A);
  const p1 = refreshFigureMentions(b, A);
  const p2 = refreshFigureMentions(b, A);
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r2.coalesced, true, 'zweiter Anstoss hängt sich an');
  assert.ok(r1.runs <= 2, 'höchstens ein Nachlauf');
  assert.equal(r1.runs, r2.runs, 'beide warten auf denselben Lauf');
});

// ── Zählung: Treffer überlappen nicht ────────────────────────────────────────
const { computeFigureMentions } = require('../../lib/page-index');
const countOf = (text, figs) => Object.fromEntries(computeFigureMentions(text, figs).map(m => [m.figure_id, m.count]));

test('computeFigureMentions: voller Name zählt einmal, nicht zusätzlich Kurzname und Token', () => {
  assert.deepEqual(countOf('Anna Berg kam.', [{ id: 1, name: 'Anna Berg', kurzname: 'Anna' }]), { 1: 1 });
  assert.deepEqual(countOf('Anna Berg kam. Anna ging. Frau Berg blieb.', [{ id: 1, name: 'Anna Berg', kurzname: 'Anna' }]), { 1: 3 });
});

test('computeFigureMentions: Kurzname im vollen Namen einer anderen Figur zählt für diese nicht', () => {
  // Gleicher Kurzname: jede Stelle zählt einmal, die mehrdeutige geht zu gleichen Teilen.
  const figs = [{ id: 1, name: 'Anna Berg', kurzname: 'Anna' }, { id: 2, name: 'Anna Müller', kurzname: 'Anna' }];
  assert.deepEqual(countOf('Anna Berg lachte.', figs), { 1: 1 });
  assert.deepEqual(countOf('Anna Müller ging. Anna Berg lachte. Anna kam.', figs), { 1: 2, 2: 2 });
  // Umschriebene Figuren: nur die ganze Umschreibung, die blosse Rolle nennt keine von beiden.
  const lehr = [
    { id: 1, name: 'Deutschlehrerin am Bifang', kurzname: 'Deutschlehrerin' },
    { id: 2, name: 'Deutschlehrerin der Kantonsschule', kurzname: 'Deutschlehrerin' },
  ];
  assert.deepEqual(countOf('Die Deutschlehrerin der Kantonsschule ging. Die Deutschlehrerin am Bifang lachte. Die Deutschlehrerin kam.', lehr), { 1: 1, 2: 1 });
});

test('computeFigureMentions: blosser Vorname geht an die Figur mit diesem Kurznamen, nicht an ein Namens-Token', () => {
  const figs = [{ id: 1, name: 'Anna Berg', kurzname: 'Anna' }, { id: 2, name: 'Anna Müller' }];
  assert.deepEqual(countOf('Anna kam.', figs), { 1: 1 });
});

test('Speichern/Sync: gleiche Figur in zwei Katalogen zählt je User voll', async () => {
  const { writeFigureMentionsForPageAllUsers, loadBookFiguresForMentions } = require('../../lib/figure-mentions');
  const b = newBook();
  const page = addPage(b, 'Anna kam.');
  const annaA = addFigur(b, 'fig_1', 'Anna', A);
  const annaB = addFigur(b, 'fig_1', 'Anna', B);
  const text = 'Anna kam. Anna ging. Anna schlief. Anna wachte.';
  const single = loadBookFiguresForMentions(b).filter(f => f.id === annaA);
  await writeFigureMentionsForPageAllUsers(page, b, text, single);
  const allein = mentionsOf(annaA);
  assert.ok(allein >= 4);
  await writeFigureMentionsForPageAllUsers(page, b, text);
  assert.equal(mentionsOf(annaA), allein, 'der Katalog des anderen Users teilt die Zählung nicht');
  assert.equal(mentionsOf(annaB), allein);
});

// Der Abschnitt wird geteilt, während jemand seine Erwähnungen zählt: geschrieben
// werden darf nur, was im Text von jetzt steht.
const LATER = new Date(Date.now() + 60000).toISOString();
const rewrite = (pageId, html) => db.prepare('UPDATE pages SET body_html = ?, updated_at = ?, local_updated_at = ? WHERE page_id = ?').run(html, LATER, LATER, pageId);

test('Abgleich: Text während des Zählens geändert → gezählt wird der neue', async () => {
  const { writeFigureMentionsForPageAllUsers, loadBookFiguresForMentions } = require('../../lib/figure-mentions');
  const b = newBook();
  const page = addPage(b, 'Anna kam. Anna ging.');
  const anna = addFigur(b, 'fig_1', 'Anna', A);
  let once = true;
  const pace = async () => { if (once) { once = false; rewrite(page, '<p>Anna kam.</p>'); } };
  await writeFigureMentionsForPageAllUsers(page, b, 'Anna kam. Anna ging.', loadBookFiguresForMentions(b), pace, NOW);
  assert.equal(once, false);
  assert.equal(mentionsOf(anna), 1);
});

test('Volltext-Lauf: Abschnitt nach dem Laden geteilt → gezählt wird der neue Text', async () => {
  const contentStore = require('../../lib/content-store');
  const b = newBook();
  const page = addPage(b, 'Anna kam. Anna ging.');
  const anna = addFigur(b, 'fig_1', 'Anna', A);
  const real = contentStore.loadPagesBatch;
  contentStore.loadPagesBatch = async (...args) => {
    contentStore.loadPagesBatch = real;
    const out = await real.apply(contentStore, args);
    rewrite(page, '<p>Anna kam.</p>');
    return out;
  };
  try { await refreshFigureMentions(b, A); } finally { contentStore.loadPagesBatch = real; }
  assert.equal(mentionsOf(anna), 1);
});
