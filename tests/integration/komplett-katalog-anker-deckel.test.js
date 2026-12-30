'use strict';
// Integration: der Katalog-Anker nennt der Extraktion den ganzen Bestand an Schauplätzen
// (routes/jobs/komplett/katalog-anker.js#loadKatalogAnker). Ein Ort, der nicht im Prompt
// steht, kann keine Kennung bekommen. Dazu der Lesepfad der Beziehungsprüfung am Lauf-Ende.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');

let ctx;
const USER = 'tester@test.dev';
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });
test.beforeEach(() => { ctx.mockAi.reset(); ctx.dbSeed.reset(); });

const seedBook = (id) => ctx.dbSeed.setBook({
  chapters: [{ id: id * 10 + 1, book_id: id, name: 'Kap 1' }],
  pages: [{ id: id * 100 + 1, book_id: id, chapter_id: id * 10 + 1, name: 'S 1', updated_at: '' }],
  pageBodies: { [id * 100 + 1]: '<p>Text.</p>' },
});

test('Buch mit 441 aktiven und 140 ausgemusterten Orten: jeder steht im Prompt', () => {
  const BOOK = 970;
  seedBook(BOOK);
  const db = ctx.dbSchema.db;
  const ins = db.prepare('INSERT INTO locations (book_id, loc_id, name, typ, sort_order, user_email, updated_at, stale) VALUES (?,?,?,?,?,?,?,?)');
  for (let i = 0; i < 581; i++) ins.run(BOOK, `ort_${i}`, `Ort Nr ${i}`, 'stadt', i, USER, '2026-12-30', i < 441 ? 0 : 1);
  const { loadKatalogAnker } = require('../../routes/jobs/komplett/katalog-anker');
  const anker = loadKatalogAnker(BOOK, USER);
  assert.equal((anker.block.match(/^O\d+: /gm) || []).length, 581);
  assert.match(anker.block, /: Ort Nr 440, stadt$/m);
  assert.deepEqual(anker.imPrompt, { figuren: 0, orte: 581 });
});

test('Beziehungsprüfung des Buchs kennt den Beruf des Ziels: «Hausarzt» meint Doktor Gruber', async () => {
  const BOOK = 971;
  seedBook(BOOK);
  ctx.dbSchema.saveFigurenToDb(BOOK, [
    { id: 'f_1', name: 'Samuel', typ: 'hauptfigur',
      beziehungen: [{ figur_id: 'f_2', typ: 'bekannt', beschreibung: 'Den Hausarzt der Familie manipuliert er beim Hausbesuch.' }] },
    { id: 'f_2', name: 'Doktor Gruber', typ: 'nebenfigur', beruf: 'Allgemeinmediziner und ehemaliger Hausarzt der Familie' },
    { id: 'f_3', name: 'Hausarzt', typ: 'randfigur', beruf: 'Hausarzt' },
  ], USER, null);
  assert.equal(ctx.dbSchema.db.prepare('SELECT COUNT(*) c FROM figure_relations WHERE book_id = ?').get(BOOK).c, 1);
  const { runBookRelationCheck } = require('../../routes/jobs/finetune-export/lib/relation-check-book');
  const { conflicts } = await runBookRelationCheck(BOOK, USER);
  assert.deepEqual(conflicts.filter(c => c.rule === 'foreignTarget'), []);
});
