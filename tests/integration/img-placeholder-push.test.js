'use strict';
// Integration: Bildplatzhalter im HubSpot-Push (lib/sync/img-placeholder.js).
// Entwurfs-Push traegt den Platzhalter mit Label in der Buchsprache; Zuruecklesen
// liefert ihn ohne Label zurueck; Veroeffentlichen/Planen wird abgewiesen,
// solange ein Platzhalter im Abschnitt steht.

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-1234567890abcdef';

const { bootstrap, waitForJob } = require('./_helpers/setup');
const { makeMock } = require('./_helpers/mock-hubspot');
const { seedHubspotBlog } = require('./_helpers/blog-fixture');

let ctx;
let mock;
let hubspotSync;

test.before(() => {
  ctx = bootstrap();
  hubspotSync = require('../../routes/jobs/hubspot-sync');
});
test.after(() => { ctx.cleanup(); });
test.beforeEach(() => { ctx.dbSeed.reset(); mock = makeMock(); });
test.afterEach(() => { mock.restore(); });

const PLACEHOLDER = '<p class="img-placeholder">Grafik Wertstrom (SVG)</p>';

async function pageWithPlaceholder(bookId) {
  seedHubspotBlog(bookId);
  const contentStore = require('../../lib/content-store');
  const page = await contentStore.createPage(
    { book_id: bookId, name: 'Beitrag', html: `<p>Text</p>${PLACEHOLDER}` }, null);
  require('../../db/headline').setHeadline(page.id, bookId, { teaser: 'Worum es geht.' });
  return page;
}

async function pushJobWith(bookId, pageIds, publish) {
  const jobId = ctx.shared.createJob('hubspot-push', bookId, 'tester@test.dev', 'job.label.hubspotPushCount', { count: pageIds.length });
  ctx.shared.enqueueJob(jobId, () => hubspotSync.runHubspotPushJob(jobId, bookId, 'tester@test.dev', pageIds, publish));
  return waitForJob(ctx.shared, jobId, { timeoutMs: 4000 });
}

test('img-placeholder-push: Entwurf traegt den Platzhalter mit Label, Zuruecklesen ohne Label', async () => {
  const BOOK_ID = 91;
  const page = await pageWithPlaceholder(BOOK_ID);
  const job = await pushJobWith(BOOK_ID, [page.id], null);
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  const body = mock.state.created[0].postBody;
  assert.match(body, /<p class="img-placeholder"><strong>🖼️ Bild einfügen:<\/strong> Grafik Wertstrom \(SVG\)<\/p>/);
  const { hubspotToAppHtml } = require('../../lib/hubspot-html');
  assert.equal(hubspotToAppHtml(body), `<p>Text</p>${PLACEHOLDER}`);
});

for (const [label, publish] of [['veroeffentlichen', { mode: 'now' }], ['planen', { mode: 'schedule', at: new Date(Date.now() + 86400_000).toISOString() }]]) {
  test(`img-placeholder-push: ${label} mit Platzhalter → abgewiesen, nichts geschrieben`, async () => {
    const BOOK_ID = label === 'planen' ? 93 : 92;
    const page = await pageWithPlaceholder(BOOK_ID);
    const job = await pushJobWith(BOOK_ID, [page.id], publish);
    assert.equal(job.status, 'error');
    assert.match(String(job.error || ''), /HUBSPOT_PUBLISH_IMG_PLACEHOLDER/);
    assert.equal(mock.state.created.length, 0);
    assert.equal(mock.state.published.length, 0);
    assert.equal(mock.state.scheduled.length, 0);
  });
}
