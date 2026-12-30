'use strict';
// `by_date` beim Anlegen (Tagebuch-Kalender): der neue Abschnitt bzw. das Jahres-/
// Monatskapitel steht chronologisch in seiner Geschwisterliste, auch nach dem
// Neuladen. Ohne das Feld bleibt es beim Anhängen (Import, Buch-Umzug).

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'integration-test-secret';

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');

let ctx, cs;
test.before(() => { ctx = bootstrap(); cs = require('../../lib/content-store'); });
test.after(() => { ctx.cleanup(); });

const seedBook = (name) => ctx.dbSeed.seedBook({ name, user: null, now: new Date().toISOString() }).bookId;
const shape = (cs_) => cs_.map(c => [c.name, c.pages.map(p => p.name), shape(c.subchapters || [])]);

test('by_date: nachgetragener Tag steht zwischen seinen Nachbarn', async () => {
  const book_id = seedBook('Tagebuch');
  const year = await cs.createChapter({ book_id, name: '2026' });
  for (const name of ['2026-12-20', '2026-12-24', 'Fazit']) await cs.createPage({ book_id, chapter_id: year.id, name });
  const made = await cs.createPage({ book_id, chapter_id: year.id, name: '2026-12-22 Thema', by_date: true });
  assert.equal(made.position, 1, 'Antwort trägt die endgültige Position');
  await cs.createPage({ book_id, chapter_id: year.id, name: '2026-12-01', by_date: true });
  await cs.createPage({ book_id, chapter_id: year.id, name: '2026-12-31', by_date: true });
  assert.deepEqual(shape((await cs.bookTree(book_id)).chapters), [
    ['2026', ['2026-12-01', '2026-12-20', '2026-12-22 Thema', '2026-12-24', '2026-12-31', 'Fazit'], []],
  ]);
});

test('ohne by_date bleibt der Abschnitt am Ende', async () => {
  const book_id = seedBook('Import');
  const year = await cs.createChapter({ book_id, name: '2026' });
  for (const name of ['2026-12-24', '2026-12-22']) await cs.createPage({ book_id, chapter_id: year.id, name });
  assert.deepEqual(shape((await cs.bookTree(book_id)).chapters), [['2026', ['2026-12-24', '2026-12-22'], []]]);
});

test('by_date: Jahr und Monat chronologisch, eigene Kapitel bleiben stehen', async () => {
  const book_id = seedBook('Jahre');
  const y24 = await cs.createChapter({ book_id, name: '2024' });
  await cs.createChapter({ book_id, name: '2026' });
  await cs.createChapter({ book_id, name: 'Anhang' });
  await cs.createChapter({ book_id, name: '2024 Januar', parent_chapter_id: y24.id });
  await cs.createChapter({ book_id, name: '2024 Mai', parent_chapter_id: y24.id });
  await cs.createChapter({ book_id, name: '2025', by_date: true });
  await cs.createChapter({ book_id, name: '2024 März', parent_chapter_id: y24.id, by_date: true });
  assert.deepEqual(shape((await cs.bookTree(book_id)).chapters), [
    ['2024', [], [['2024 Januar', [], []], ['2024 März', [], []], ['2024 Mai', [], []]]],
    ['2025', [], []], ['2026', [], []], ['Anhang', [], []],
  ]);
});

test('by_date mit Namen ohne Datum: am Ende, kein Fehler', async () => {
  const book_id = seedBook('Ohne Datum');
  const ch = await cs.createChapter({ book_id, name: 'Notizen', by_date: true });
  await cs.createPage({ book_id, chapter_id: ch.id, name: '2026-01-01' });
  await cs.createPage({ book_id, chapter_id: ch.id, name: 'Gedanke', by_date: true });
  assert.deepEqual(shape((await cs.bookTree(book_id)).chapters), [['Notizen', ['2026-01-01', 'Gedanke'], []]]);
});
