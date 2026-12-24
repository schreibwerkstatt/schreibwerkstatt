'use strict';
// Seiten-Stempel (`pages.updated_at`) sind streng monoton: jeder Body-Write
// (Save, Teilen, Zusammenführen, Verschieben) setzt einen Stempel HINTER dem
// gespeicherten — auch wenn die Uhr zurückspringt oder zwei Writes in dieselbe
// Millisekunde fallen. Sonst trügen zwei Stände denselben Stempel und der
// optimistische Check (`expected_updated_at`) liesse einen veralteten Write
// durch (lib/content-store/backends/localdb-util.js#_nextStampIso).

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { seedBook } = require('./_helpers/db-seed');

const ME = 'autorin@test.dev';
// Stempel in der Zukunft = Uhr, die seit dem letzten Write zurückgestellt wurde.
const FUTURE = '2099-01-01T00:00:00.000Z';
const NEXT = '2099-01-01T00:00:00.001Z';

let ctx, db, contentStore;
const reqCtx = { session: { user: { email: ME } } };

test.before(() => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  contentStore = require('../../lib/content-store');
  db.prepare('INSERT OR IGNORE INTO app_users (email, created_at) VALUES (?, ?)').run(ME, FUTURE);
});
test.after(() => ctx.cleanup());

let n = 9700;
function seed(html = '<p data-bid="aaaa0001">Eins</p>') {
  const { pageId, bookId, chapterId } = seedBook({ id: n++, user: ME, role: 'owner', page: html, now: FUTURE });
  db.prepare('UPDATE pages SET local_updated_at = ? WHERE page_id = ?').run(FUTURE, pageId);
  return { pageId, bookId, chapterId };
}
const stamp = (pageId) => db.prepare('SELECT updated_at, local_updated_at FROM pages WHERE page_id = ?').get(pageId);

test('_nextStampIso: max(jetzt, jüngster + 1 ms), unlesbare Werte zählen nicht', () => {
  const { _nextStampIso } = require('../../lib/content-store/backends/localdb-util');
  assert.equal(_nextStampIso(FUTURE), NEXT);
  assert.equal(_nextStampIso('2000-01-01T00:00:00.000Z', FUTURE, null), NEXT);
  const t = Date.parse(_nextStampIso('kaputt', undefined));
  assert.ok(Math.abs(t - Date.now()) < 5000);
});

test('savePage: neuer Stempel liegt hinter dem gespeicherten (Uhr zurückgestellt)', async () => {
  const { pageId } = seed();
  const saved = await contentStore.savePage(pageId, { html: '<p data-bid="aaaa0001">Zwei</p>', expected_updated_at: FUTURE }, reqCtx);
  assert.equal(saved.updated_at, NEXT);
  assert.deepEqual(stamp(pageId), { updated_at: NEXT, local_updated_at: NEXT });
  // Der alte Stempel ist damit wirklich veraltet: ein Write darauf → 409.
  await assert.rejects(
    contentStore.savePage(pageId, { html: '<p data-bid="aaaa0001">Drei</p>', expected_updated_at: FUTURE }, reqCtx),
    (e) => e.code === 'PAGE_CONFLICT',
  );
});

test('savePage: zwei Writes direkt nacheinander tragen verschiedene, steigende Stempel', async () => {
  const { pageId } = seed();
  db.prepare('UPDATE pages SET updated_at = ?, local_updated_at = ? WHERE page_id = ?').run('2000-01-01T00:00:00.000Z', null, pageId);
  const a = await contentStore.savePage(pageId, { html: '<p data-bid="aaaa0001">A</p>' }, reqCtx);
  const b = await contentStore.savePage(pageId, { html: '<p data-bid="aaaa0001">B</p>' }, reqCtx);
  const c = await contentStore.savePage(pageId, { html: '<p data-bid="aaaa0001">C</p>' }, reqCtx);
  assert.ok(a.updated_at < b.updated_at && b.updated_at < c.updated_at, `${a.updated_at} ${b.updated_at} ${c.updated_at}`);
});

test('splitPage: Kopf bekommt einen Stempel hinter dem alten', async () => {
  const { pageId } = seed('<p data-bid="aaaa0001">Eins</p><p data-bid="aaaa0002">Zwei</p>');
  const { head } = await contentStore.splitPage(pageId, {
    headHtml: '<p data-bid="aaaa0001">Eins</p>', tailHtml: '<p data-bid="aaaa0002">Zwei</p>', newName: 'Teil 2',
    expectedUpdatedAt: FUTURE,
  }, reqCtx);
  assert.equal(stamp(pageId).updated_at, NEXT);
  assert.equal(head.updated_at, NEXT);
});

test('mergePageWithNext: Ergebnis bekommt einen Stempel hinter dem alten', async () => {
  const { pageId } = seed('<p data-bid="aaaa0001">Eins</p><p data-bid="aaaa0002">Zwei</p>');
  const { tail } = await contentStore.splitPage(pageId, {
    headHtml: '<p data-bid="aaaa0001">Eins</p>', tailHtml: '<p data-bid="aaaa0002">Zwei</p>', newName: 'Teil 2',
  }, reqCtx);
  db.prepare('UPDATE pages SET updated_at = ?, local_updated_at = ? WHERE page_id = ?').run(FUTURE, FUTURE, pageId);
  await contentStore.mergePageWithNext(pageId, { nextPageId: tail.id, expectedUpdatedAt: FUTURE }, reqCtx);
  assert.equal(stamp(pageId).updated_at, NEXT);
});

test('movePage: verschobene Seite bekommt einen Stempel hinter dem alten', async () => {
  const { pageId } = seed();
  const { bookId: target } = seedBook({ id: n++, user: ME, role: 'owner', now: FUTURE });
  await contentStore.movePage(pageId, { targetBookId: target }, reqCtx);
  assert.equal(stamp(pageId).updated_at, NEXT);
});
