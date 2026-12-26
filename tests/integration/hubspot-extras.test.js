'use strict';
// Integration: HubSpot Delta-Pull, Blog-Daten im Push, Standard-CTA,
// Zurückziehen/Archivieren und Aufrufzahlen gegen Mock-HubSpot.
// Doku: docs/hubspot-sync.md.

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-1234567890abcdef';

const { bootstrap, waitForJob } = require('./_helpers/setup');
const { makeMock } = require('./_helpers/mock-hubspot');
const { seedHubspotBlog } = require('./_helpers/blog-fixture');

const USER = 'tester@test.dev';
let ctx;
let mock;
let hubspot;
let hubspotSync;
let extras;
let contentStore;

test.before(() => {
  ctx = bootstrap();
  hubspot = require('../../db/hubspot');
  hubspotSync = require('../../routes/jobs/hubspot-sync');
  extras = require('../../routes/jobs/hubspot-extras');
  contentStore = require('../../lib/content-store');
});
test.after(() => { ctx.cleanup(); });
test.beforeEach(() => {
  ctx.dbSeed.reset();
  mock = makeMock();
});
test.afterEach(() => { mock.restore(); });

async function runJob(type, run) {
  const jobId = ctx.shared.createJob(type, run.bookId, USER, `job.label.${type}`);
  ctx.shared.enqueueJob(jobId, () => run(jobId));
  return waitForJob(ctx.shared, jobId, { timeoutMs: 6000 });
}
const importJob = (bookId) => runJob('hubspot-import', Object.assign((id) => hubspotSync.runHubspotImportJob(id, bookId, USER), { bookId }));
const pullJob = (bookId) => runJob('hubspot-pull', Object.assign((id) => hubspotSync.runHubspotPullJob(id, bookId, USER), { bookId }));
const pushJob = (bookId, pageIds) => runJob('hubspot-push', Object.assign((id) => hubspotSync.runHubspotPushJob(id, bookId, USER, pageIds), { bookId }));
const stateJob = (bookId, pageIds, mode) => runJob('hubspot-state', Object.assign((id) => extras.runHubspotStateJob(id, bookId, USER, pageIds, { mode }), { bookId }));
const statsJob = (bookId) => runJob('hubspot-stats', Object.assign((id) => extras.runHubspotStatsJob(id, bookId, USER), { bookId }));

async function importOne(bookId, extra = {}) {
  seedHubspotBlog(bookId);
  mock.state.posts = [{
    id: '5001', name: 'Beitrag', htmlTitle: 'Beitrag', state: 'PUBLISHED', blogAuthorId: '111',
    publishDate: '2025-04-01T10:00:00.000Z', postBody: '<p>Original</p>', updated: '2025-04-01T10:00:00.000Z',
    url: 'https://blog.example.com/p/5001', ...extra,
  }];
  const job = await importJob(bookId);
  assert.equal(job.status, 'done', `${job.status}: ${job.error || ''}`);
  const link = hubspot.listLinksForConnection(hubspot.getConnection(bookId).id)[0];
  return link.page_id;
}

test('hubspot-pull: in HubSpot bearbeiteter Entwurf landet im unveränderten Abschnitt', async () => {
  const BOOK = 90;
  const pageId = await importOne(BOOK);
  mock.editDraft('5001', { postBody: '<p>In HubSpot geändert</p>' });
  const job = await pullJob(BOOK);
  assert.equal(job.status, 'done', `${job.status}: ${job.error || ''}`);
  assert.equal(job.result.updated, 1);
  const page = await contentStore.loadPage(pageId);
  assert.match(page.html || page.body_html, /In HubSpot geändert/);
  // Nochmal: nichts Neues drüben → nichts zu tun.
  const again = await pullJob(BOOK);
  assert.equal(again.result.updated, 0);
});

test('hubspot-pull: beidseitig geändert → Konflikt statt Überschreiben', async () => {
  const BOOK = 91;
  const pageId = await importOne(BOOK);
  await new Promise(r => setTimeout(r, 30));
  await contentStore.savePage(pageId, { html: '<p>Lokal geändert</p>' }, null);
  mock.editDraft('5001', { postBody: '<p>Drüben geändert</p>' });
  const job = await pullJob(BOOK);
  assert.equal(job.status, 'done');
  assert.equal(job.result.conflicts, 1);
  assert.equal(hubspot.getLinkByPage(pageId).conflict_state, 'detected');
  const page = await contentStore.loadPage(pageId);
  assert.match(page.html || page.body_html, /Lokal geändert/);
});

test('hubspot-pull: nur der Stempel bewegt (gleicher Inhalt) → gesehen, kein Update', async () => {
  const BOOK = 92;
  const pageId = await importOne(BOOK);
  const before = hubspot.getLinkByPage(pageId);
  mock.editDraft('5001', {}); // Stempel springt, Inhalt gleich
  const job = await pullJob(BOOK);
  assert.equal(job.result.updated, 0);
  const after = hubspot.getLinkByPage(pageId);
  assert.notEqual(after.hubspot_updated_at, before.hubspot_updated_at);
  assert.equal(after.conflict_state, null);
});

test('hubspot-push: Blog-Daten (Tags, SEO-Titel, Slug) und Standard-CTA gehen mit', async () => {
  const BOOK = 93;
  seedHubspotBlog(BOOK);
  const conn = hubspot.getConnectionPublic(BOOK);
  hubspot.setDefaultCta(conn.id, "<p>{{ cta('abc-123') }}</p>");
  mock.state.tags = [{ id: '1', name: 'Agil' }];
  const page = await contentStore.createPage({ book_id: BOOK, name: 'Neu', html: '<p>Text</p>' }, null);
  require('../../db/blog-meta').setBlogMeta(page.id, BOOK, {
    tags: ['agil', 'Führung'], seoTitle: 'SEO', slug: 'blog/neu', metaDescription: 'Beschreibung',
  }, USER);
  const job = await pushJob(BOOK, [page.id]);
  assert.equal(job.status, 'done', `${job.status}: ${job.error || ''}`);
  const created = mock.state.created[0];
  assert.equal(created.htmlTitle, 'SEO');
  assert.equal(created.slug, 'blog/neu');
  assert.equal(created.metaDescription, 'Beschreibung');
  assert.deepEqual(created.tagIds, ['1', mock.state.tags[1].id]);
  assert.equal(mock.state.tags[1].name, 'Führung');
  assert.match(created.postBody, /cta\('abc-123'\)/);
});

test('hubspot-state: zurückziehen setzt den Post auf Entwurf; archivieren löst die Verknüpfung', async () => {
  const BOOK = 94;
  const pageId = await importOne(BOOK);
  const job = await stateJob(BOOK, [pageId], 'unpublish');
  assert.equal(job.status, 'done', `${job.status}: ${job.error || ''}`);
  assert.equal(job.result.done, 1);
  assert.equal(mock.state.posts[0].state, 'DRAFT');
  assert.equal(hubspot.getLinkByPage(pageId).hubspot_state, 'DRAFT');

  const arch = await stateJob(BOOK, [pageId], 'archive');
  assert.equal(arch.status, 'done', `${arch.status}: ${arch.error || ''}`);
  assert.equal(mock.state.posts[0].archivedInDashboard, true);
  assert.equal(hubspot.getLinkByPage(pageId), null);
  assert.ok(await contentStore.loadPage(pageId), 'der Abschnitt bleibt');
});

test('hubspot-state: bleibt der Post live, scheitert der Job statt «fertig»', async () => {
  const BOOK = 95;
  const pageId = await importOne(BOOK);
  mock.state.ignoreUnpublish = true;
  const job = await stateJob(BOOK, [pageId], 'unpublish');
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'hubspot.error.HUBSPOT_UNPUBLISH_NOT_APPLIED');
  assert.equal(hubspot.getLinkByPage(pageId).hubspot_state, 'PUBLISHED');
});

test('hubspot-stats: Aufrufe an den Links, fehlende Posts 0; 403 → Scope-Hinweis', async () => {
  const BOOK = 96;
  const pageId = await importOne(BOOK);
  mock.state.views = { 5001: 42, 9999: 7 };
  const job = await statsJob(BOOK);
  assert.equal(job.status, 'done', `${job.status}: ${job.error || ''}`);
  const link = hubspot.getLinkByPage(pageId);
  assert.equal(link.views, 42);
  assert.ok(link.views_at);
  assert.ok(hubspot.getConnectionPublic(BOOK).lastStatsAt);

  mock.state.statsForbidden = true;
  const denied = await statsJob(BOOK);
  assert.equal(denied.status, 'error');
  assert.equal(denied.error, 'hubspot.error.HUBSPOT_STATS_FORBIDDEN');
});

test('hubspot-state: geplanter Beitrag wird wirklich zurückgezogen, nicht als Entwurf übersprungen', async () => {
  const BOOK = 97;
  const pageId = await importOne(BOOK);
  Object.assign(mock.state.posts[0], { state: 'SCHEDULED', publishDate: '2027-01-01T08:00:00Z' });
  const job = await stateJob(BOOK, [pageId], 'unpublish');
  assert.equal(job.status, 'done', `${job.status}: ${job.error || ''}`);
  assert.equal(job.result.done, 1);
  assert.equal(mock.state.posts[0].state, 'DRAFT');
  assert.equal(hubspot.getLinkByPage(pageId).hubspot_state, 'DRAFT');
});

test('hubspot-state: bleibt ein Beitrag geplant, wird er nicht archiviert und behält den Link', async () => {
  const BOOK = 98;
  const pageId = await importOne(BOOK);
  mock.state.posts[0].state = 'SCHEDULED';
  mock.state.ignoreUnpublish = true;
  const job = await stateJob(BOOK, [pageId], 'archive');
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'hubspot.error.HUBSPOT_UNPUBLISH_NOT_APPLIED');
  assert.ok(hubspot.getLinkByPage(pageId));
});

test('hubspot-state: fremde Bearbeitung vor dem Zurückziehen bleibt offen und kommt mit dem Pull', async () => {
  const BOOK = 99;
  const pageId = await importOne(BOOK);
  mock.editDraft('5001', { postBody: '<p>In HubSpot korrigiert</p>' });
  const job = await stateJob(BOOK, [pageId], 'unpublish');
  assert.equal(job.status, 'done', `${job.status}: ${job.error || ''}`);
  const pull = await pullJob(BOOK);
  assert.equal(pull.result.updated, 1, JSON.stringify(pull.result));
  assert.match((await contentStore.loadPage(pageId)).html, /In HubSpot korrigiert/);
});

test('hubspot-state: ohne fremde Bearbeitung meldet der nächste Pull nichts', async () => {
  const BOOK = 100;
  const pageId = await importOne(BOOK);
  await stateJob(BOOK, [pageId], 'unpublish');
  const { result } = await pullJob(BOOK);
  assert.equal(result.updated + result.conflicts, 0, JSON.stringify(result));
});

test('Status-Helfer: geplant ist nicht live, auch wenn HubSpot PUBLISHED_OR_SCHEDULED meldet', () => {
  const { isLivePost, isScheduledPost } = require('../../lib/sync/providers/hubspot/publish');
  const geplant = { state: 'PUBLISHED_OR_SCHEDULED', currentState: 'SCHEDULED' };
  assert.equal(isLivePost(geplant), false);
  assert.equal(isScheduledPost(geplant), true);
  assert.equal(isLivePost({ state: 'PUBLISHED' }), true);
  assert.equal(isScheduledPost({ state: 'DRAFT' }), false);
});
