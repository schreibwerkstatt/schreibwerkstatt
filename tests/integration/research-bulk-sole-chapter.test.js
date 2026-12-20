'use strict';
// Integration test: POST /research/bulk `link`/`unlink` am Einabschnitts-Kapitel.
// addItemLink legt eine Verknüpfung auf ein Kapitel mit genau einem Abschnitt
// am Abschnitt an (docs/recherche-board.md „Einabschnitts-Kapitel"). Das
// Rückgängig der Karte (public/js/book/recherche/history.js) löst sie über
// dasselbe Ziel wieder — `unlink` muss darum denselben Anker treffen, und
// `link` meldet in `added_ids`, welche Fundstücke wirklich neu verknüpft wurden
// (ein schon verknüpftes darf das Rückgängig nicht mitlösen).

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const dbSeed = require('./_helpers/db-seed');

let ctx;
let db;
let srv;
const NOW = '2026-01-01T00:00:00.000Z';

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: 'autor@test.dev', mount: (app) => {
    require('../../routes/jobs/embed-index').scheduleAutoIndex = () => {};
    app.use('/research', require('../../routes/research'));
  } });
});
test.after(async () => {
  if (srv) await srv.close();
  ctx.cleanup();
});

test.beforeEach(() => {
  for (const t of ['research_item_links', 'research_item_urls', 'research_items',
    'pages', 'chapters', 'book_access', 'books']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
});

async function createItem(bookId) {
  const { status, json } = await srv.api('POST', '/research', { book_id: bookId, title: 'Notiz' });
  assert.equal(status, 200, JSON.stringify(json));
  return json;
}
const linksOf = (id) => db.prepare('SELECT target_kind, page_id, chapter_id FROM research_item_links WHERE item_id = ?').all(id);
const bulk = (body) => srv.api('POST', '/research/bulk', body);

test('bulk unlink über das Kapitel löst die am Abschnitt angelegte Verknüpfung', async () => {
  const BOOK = 8340;
  const { chapterId } = dbSeed.seedBook({ id: BOOK, user: 'autor@test.dev', page: true, now: NOW });
  const a = await createItem(BOOK);
  const b = await createItem(BOOK);

  let r = await bulk({ book_id: BOOK, ids: [a.id, b.id], action: 'link', target_kind: 'chapter', target_id: chapterId });
  assert.equal(r.status, 200);
  assert.equal(linksOf(a.id).length, 1);
  assert.equal(linksOf(a.id)[0].target_kind, 'page');

  r = await bulk({ book_id: BOOK, ids: [a.id, b.id], action: 'unlink', target_kind: 'chapter', target_id: chapterId });
  assert.equal(r.status, 200);
  assert.deepEqual(linksOf(a.id), []);
  assert.deepEqual(linksOf(b.id), []);
});

test('Einzel-Verknüpfung übers Kapitel lässt sich per bulk unlink übers Kapitel lösen', async () => {
  const BOOK = 8341;
  const { chapterId } = dbSeed.seedBook({ id: BOOK, user: 'autor@test.dev', page: true, now: NOW });
  const a = await createItem(BOOK);
  await srv.api('POST', `/research/${a.id}/links`, { target_kind: 'chapter', target_id: chapterId });
  await bulk({ book_id: BOOK, ids: [a.id], action: 'unlink', target_kind: 'chapter', target_id: chapterId });
  assert.deepEqual(linksOf(a.id), []);
});

test('bulk link meldet in added_ids nur neu verknüpfte Fundstücke (auch über den kanonischen Anker)', async () => {
  const BOOK = 8342;
  const { chapterId, pageId } = dbSeed.seedBook({ id: BOOK, user: 'autor@test.dev', page: true, now: NOW });
  const schon = await createItem(BOOK);
  const neu = await createItem(BOOK);
  await srv.api('POST', `/research/${schon.id}/links`, { target_kind: 'page', target_id: pageId });

  const r = await bulk({ book_id: BOOK, ids: [schon.id, neu.id], action: 'link', target_kind: 'chapter', target_id: chapterId });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.added_ids, [neu.id]);
});
