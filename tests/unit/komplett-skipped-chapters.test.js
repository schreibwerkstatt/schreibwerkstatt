'use strict';
// Unit: Kapitel, deren Phase-1-Chunk ausfiel, behalten ihren Bestand — identifiziert über
// die Kapitel-ID, nicht den Namen. Zwei gleichnamige Kapitel («Prolog» in zwei Teilen)
// fehlen in chNameToId (chapterNameMap verwirft mehrdeutige Namen); über den Namen ginge
// das ausgefallene Kapitel verloren und seine Welt-Fakten würden gelöscht.
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('komplett-skipped-chapters');
const schema = require('../../db/schema');
const { chapterNameMap } = require('../../db/write-helpers');
const { skippedChapterIds, failedChunkChapterIds } = require('../../routes/jobs/komplett/ausfall');
const { persistWorldFacts } = require('../../routes/jobs/komplett/world-facts-save');
const db = schema.db;

const BOOK = 6201;
const USER = 'skip@x.ch';
const CHAPTERS = [{ chapter_id: 62011, chapter_name: 'Prolog' }, { chapter_id: 62012, chapter_name: 'Prolog' },
  { chapter_id: 62013, chapter_name: 'Ende' }];
const log = { info() {}, warn() {} };

test('failedChunkChapterIds: Kapitel-IDs aus den Seiten der ausgefallenen Chunks', () => {
  const chunks = [
    { name: 'Prolog', pages: [{ chapter_id: 62012 }, { chapter_id: 62012 }] },
    { name: 'Ohne Kapitel', pages: [{ chapter_id: null }] },
  ];
  assert.deepEqual(failedChunkChapterIds(chunks), [62012]);
});

test('skippedChapterIds: IDs aus dem Ausfall von Phase 1, auch bei gleichnamigen Kapiteln', () => {
  const ctx = { idMaps: { chNameToId: chapterNameMap(CHAPTERS) },
    ausfall: { teilweise: true, faktenGanz: false, kapitelIds: [62012] } };
  assert.deepEqual([...skippedChapterIds(ctx)], [62012]);
});

test('persistWorldFacts: ausgefallenes gleichnamiges Kapitel behält seine Fakten', async () => {
  db.prepare('INSERT INTO app_users (email) VALUES (?)').run(USER);
  schema.upsertBookByName(BOOK, 'Zwei Prologe');
  for (const c of CHAPTERS) {
    db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position) VALUES (?, ?, ?, ?)')
      .run(c.chapter_id, BOOK, c.chapter_name, c.chapter_id);
  }
  // Vorlauf: Fakt hängt am zweiten Prolog (per ID, wie ihn die Brücke speichert).
  const id = db.prepare(`INSERT INTO world_facts (book_id, kategorie, subjekt, fakt, sort_order, user_email, updated_at)
    VALUES (?, 'ort', 'Turm', 'Der Turm steht schief', 0, ?, '2026-01-01T00:00:00.000Z')`).run(BOOK, USER).lastInsertRowid;
  db.prepare('INSERT INTO world_fact_chapters (fact_id, chapter_id) VALUES (?, ?)').run(id, 62012);

  const chNameToId = chapterNameMap(CHAPTERS);
  const ctx = { bookIdInt: BOOK, email: USER, log, jobId: 'skip-test', idMaps: { chNameToId },
    ausfall: { teilweise: true, faktenGanz: false, kapitelIds: [62012] } };
  await persistWorldFacts(ctx, [{ kapitel: 'Ende', fakten: [{ kategorie: 'ort', subjekt: 'Hafen', fakt: 'Der Hafen ist leer' }] }], chNameToId);
  const rows = db.prepare('SELECT subjekt FROM world_facts WHERE book_id = ? ORDER BY subjekt').all(BOOK).map(r => r.subjekt);
  assert.deepEqual(rows, ['Hafen', 'Turm']);
});
