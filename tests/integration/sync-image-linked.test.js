'use strict';
// Integration: fremd gehostetes Bild, das sich nicht hochladen laesst (SVG),
// bleibt im HubSpot-Push verlinkt stehen (lib/sync/image-resolver.js, `linked`)
// statt still aus dem Post zu fallen — mit Toast-Hinweis `sync.push.imagesLinked`.

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-1234567890abcdef';

const { bootstrap, waitForJob } = require('./_helpers/setup');
const { makeMock } = require('./_helpers/mock-hubspot');
const { seedHubspotBlog } = require('./_helpers/blog-fixture');

// Oeffentliche IP-Literal-Adresse: die SSRF-Pruefung braucht dann kein DNS.
const SVG_URL = 'https://93.184.216.34/wp-content/uploads/value-stream.svg';

let ctx;
let mock;
let hubspotSync;
let restoreSvg;

test.before(() => {
  ctx = bootstrap();
  hubspotSync = require('../../routes/jobs/hubspot-sync');
});
test.after(() => { ctx.cleanup(); });
test.beforeEach(() => {
  ctx.dbSeed.reset();
  mock = makeMock();
  const inner = globalThis.fetch;
  globalThis.fetch = async (url, opts) => (String(url) === SVG_URL
    ? new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', { status: 200, headers: { 'content-type': 'image/svg+xml' } })
    : inner(url, opts));
  restoreSvg = () => { globalThis.fetch = inner; };
});
test.afterEach(() => { restoreSvg(); mock.restore(); });

test('hubspot-push: fremdes SVG bleibt verlinkt im Post, Toast-Hinweis statt Verlust', async () => {
  const BOOK_ID = 95;
  seedHubspotBlog(BOOK_ID);
  const contentStore = require('../../lib/content-store');
  const page = await contentStore.createPage({
    book_id: BOOK_ID, name: 'Matrix',
    html: `<p>Text</p><figure><img src="${SVG_URL}" alt="Wertstrom"><figcaption>Abb</figcaption></figure>`,
  }, null);
  const jobId = ctx.shared.createJob('hubspot-push', BOOK_ID, 'tester@test.dev', 'job.label.hubspotPushCount', { count: 1 });
  ctx.shared.enqueueJob(jobId, () => hubspotSync.runHubspotPushJob(jobId, BOOK_ID, 'tester@test.dev', [page.id], null));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 4000 });
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(mock.state.files.length, 0, 'kein Upload');
  assert.equal(job.result.imagesDropped, 0);
  assert.equal(job.result.imagesLinked, 1);
  assert.deepEqual(job.result.toastWarnings, [
    { key: 'sync.push.imagesLinked', n: 1, params: { pages: 'Matrix' } },
  ]);
  const body = mock.state.created.at(-1).postBody;
  assert.ok(body.includes(`<img src="${SVG_URL}" alt="Wertstrom">`), body);
});
