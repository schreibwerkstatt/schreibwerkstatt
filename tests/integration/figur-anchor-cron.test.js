'use strict';
// Integration: Nacht-Cron der Figuren-Verankerung (routes/jobs/figur-anchor.js
// #anchorAllDraftFigures). Ein (Buch, User) wird nur neu verankert, wenn sich seit
// dem letzten erfolgreichen `figur-anchor`-Lauf etwas bewegt hat, das das Ergebnis
// ändern kann: ein Draft (updated_at) oder der Abschnitts-/Szenen-Index des Buchs
// (semantic_chunks.created_at). Sonst lief jede Nacht derselbe Scan erneut.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { seedBook } = require('./_helpers/db-seed');

const OWNER = 'autor@test.dev';
const BOOK = 9701;
let ctx; let db; let draftDb; let occDb; let anchor; let embed; let retrieval;
const restore = [];

test.before(() => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  draftDb = require('../../db/draft-figures');
  occDb = require('../../db/draft-figure-occurrences');
  anchor = require('../../routes/jobs/figur-anchor');
  embed = require('../../lib/embed');
  retrieval = require('../../lib/semantic-retrieval');
  // Embedding-Backend und fertigen Index vortäuschen: der Cron prüft beides vorab.
  for (const [obj, key, fn] of [
    [embed, 'isEnabled', () => true],
    [embed, 'getConfig', () => ({ model: 'test-embed' })],
    [retrieval, 'indexReady', () => true],
  ]) { restore.push([obj, key, obj[key]]); obj[key] = fn; }
  const NOW = new Date().toISOString();
  seedBook({ id: BOOK, name: 'Cronbuch', user: OWNER, now: NOW, chapter: true, page: true });
});
test.after(() => {
  for (const [obj, key, fn] of restore) obj[key] = fn;
  ctx.cleanup();
});

const iso = (deltaMs) => new Date(Date.now() + deltaMs).toISOString();
function doneRun(id, at) {
  db.prepare(`
    INSERT INTO job_runs (job_id, type, book_id, user_email, label, status, queued_at, started_at)
    VALUES (?, 'figur-anchor', ?, ?, 'job.label.figurAnchor', 'done', ?, ?)
  `).run(id, BOOK, OWNER, at, at);
}
function chunkAt(at) {
  const pageId = db.prepare('SELECT page_id FROM pages WHERE book_id = ? LIMIT 1').get(BOOK).page_id;
  db.prepare(`
    INSERT INTO semantic_chunks (kind, page_id, book_id, chunk_ix, content_hash, model, dim, vector, text, created_at)
    VALUES ('page', ?, ?, ?, 'h', 'test-embed', 1, x'00000000', 't', ?)
  `).run(pageId, BOOK, Math.floor(Math.random() * 1e6), at);
}

test('figurAnchorUpToDate: nie verankert → nein; Lauf danach → ja; neuer Index-Chunk oder Draft-Save → nein', () => {
  const d = draftDb.createDraftFigure(BOOK, OWNER, {
    name: 'Ruth', mindmap: { meta: {}, format: 'node_tree', data: { id: 'root', topic: 'Ruth', children: [] } },
  });
  assert.equal(occDb.figurAnchorUpToDate(BOOK, OWNER, 'test-embed'), false, 'ohne Lauf');
  doneRun('cron-1', iso(60_000));
  assert.equal(occDb.figurAnchorUpToDate(BOOK, OWNER, 'test-embed'), true, 'Lauf nach Draft-Stand');
  chunkAt(iso(120_000));
  assert.equal(occDb.figurAnchorUpToDate(BOOK, OWNER, 'test-embed'), false, 'Index nach dem Lauf neu geschrieben');
  doneRun('cron-2', iso(180_000));
  assert.equal(occDb.figurAnchorUpToDate(BOOK, OWNER, 'test-embed'), true);
  db.prepare('UPDATE draft_figures SET updated_at = ? WHERE id = ?').run(iso(240_000), d.id);
  assert.equal(occDb.figurAnchorUpToDate(BOOK, OWNER, 'test-embed'), false, 'Draft nach dem Lauf gespeichert');
  doneRun('cron-3', iso(300_000));
});

test('Cron: unveränderter Scope wird übersprungen, nicht eingereiht', async () => {
  assert.equal(occDb.figurAnchorUpToDate(BOOK, OWNER, 'test-embed'), true);
  const r = await anchor.anchorAllDraftFigures();
  assert.equal(r.enqueued, 0);
  assert.equal(r.unchanged, 1);
});
