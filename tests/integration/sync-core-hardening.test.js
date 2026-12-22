'use strict';
// Geteilter Sync-Kern (docs/blog-sync.md → „Geteilter Sync-Kern"), am
// WordPress-Adapter gemessen, ein Fall am HubSpot-Adapter:
//   - Abgleich: unklarer Fehler bei der Bild-Pruefung leert den Cache nicht;
//     Anmeldung abgewiesen bricht ab; scheitert jeder Link → Fehler, sonst
//     Teilfehler als gelbe Toast-Warnung; Fehlertext mit {status}.
//   - Sync-Kette: Abgleich und Konfliktloesung warten auf einen laufenden
//     Sync; Trennen antwortet 409 <P>_SYNC_RUNNING; Nachtlauf ueberspringt.
//   - Konfliktloesung nur auf dem Stand des Diffs (409 <P>_RESOLVE_STALE).
//   - Fehler ohne Code in /remote → 500 INTERNAL statt 502.
//   - Push: Job-Fehler als i18n-Key (auch ausserhalb der Schleife), leerer
//     gesehener Stempel ist ein Konflikt (HubSpot faellt auf den Sync-Punkt
//     zurueck und bleibt konfliktfrei).

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-1234567890abcdef';
process.env.SSRF_SKIP_DNS_CHECK = '1';

const { bootstrap, waitForJob } = require('./_helpers/setup');
const { makeWpStub } = require('./_helpers/mock-wp');
const { startApp } = require('./_helpers/http');
const { seedWpBlog, seedHubspotBlog, registerJob, runJob, wpPost, linkedPage } = require('./_helpers/blog-fixture');

const OWNER = 'owner@test.dev';

let ctx;
let db;
let blogs;
let contentStore;
let blogSync;
let wordpress;
let push;
let mediaCache;
let srv;
let realFetch;
let wp = null;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  blogs = require('../../db/blogs');
  contentStore = require('../../lib/content-store');
  blogSync = require('../../routes/jobs/blog-sync');
  wordpress = require('../../lib/sync/providers/wordpress');
  push = require('../../routes/jobs/sync/push');
  mediaCache = require('../../db/sync-media-cache');
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (srv?.baseUrl && String(url).startsWith(srv.baseUrl)) return realFetch(url, opts);
    return wp.fetch(url, opts);
  };
  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/blog', require('../../routes/blog'));
  } });
});
test.after(async () => {
  globalThis.fetch = realFetch;
  await srv?.close();
  ctx.cleanup();
});

test.beforeEach(() => {
  ctx.dbSeed.reset();
  ctx.shared.jobs.clear();
  ctx.shared.runningJobs.clear();
  db.prepare('DELETE FROM blog_page_links').run();
  db.prepare('DELETE FROM blog_connections').run();
  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(OWNER);
  wp = null;
});

function seedBook(bookId) {
  const connId = seedWpBlog(bookId);
  require('../../db/book-access').grantAccess(bookId, OWNER, 'owner', OWNER);
  return connId;
}

/** Mock-WP, dessen Antworten `override(url, method)` vorab ersetzen darf. */
function wpWith(posts, override) {
  const stub = makeWpStub({ posts });
  const inner = stub.fetch;
  stub.fetch = async (url, opts) => {
    const res = override?.(new URL(url), (opts?.method || 'GET').toUpperCase(), opts?.body);
    if (res) {
      stub.calls.push({ url, method: opts?.method || 'GET' });
      return {
        ok: false, status: res.status,
        headers: { get: () => null },
        json: async () => res.body || {}, text: async () => JSON.stringify(res.body || {}),
        arrayBuffer: async () => Buffer.from(JSON.stringify(res.body || {})),
      };
    }
    return inner(url, opts);
  };
  return stub;
}

const reconcile = (bookId) => runJob('blog-reconcile', bookId, (id) => blogSync.runBlogReconcileJob(id, bookId, null));

// ── Abgleich ─────────────────────────────────────────────────────────────────

test('Abgleich: Bild-Pruefung mit 5xx/Fehler leert den Bild-Cache nicht', async () => {
  const BOOK = 9701;
  const connId = seedBook(BOOK);
  await linkedPage(BOOK, connId, 41);
  const owner = { blogId: connId };
  mediaCache.putCachedMedia(owner, 'sha256:a', { src: 'https://wp.test/a.png', id: 7001 });
  mediaCache.putCachedMedia(owner, 'sha256:b', { src: 'https://wp.test/b.png', id: 7002 });
  wp = wpWith([wpPost(41)], (u) => (u.pathname.startsWith('/wp-json/wp/v2/media/') ? { status: 418 } : null));

  const job = await reconcile(BOOK);
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  assert.equal(mediaCache.listCachedMedia(owner).length, 2, 'unklarer Fehler darf den Cache nicht verwerfen');
});

test('Abgleich: geloeschtes Medium (rest_post_invalid_id) faellt weiter aus dem Cache', async () => {
  const BOOK = 9702;
  const connId = seedBook(BOOK);
  await linkedPage(BOOK, connId, 42);
  const owner = { blogId: connId };
  mediaCache.putCachedMedia(owner, 'sha256:gone', { src: 'https://wp.test/gone.png', id: 7999 });
  wp = wpWith([wpPost(42)]);

  const job = await reconcile(BOOK);
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  assert.equal(mediaCache.listCachedMedia(owner).length, 0);
});

test('Abgleich: Anmeldung abgewiesen → Job-Fehler sofort, kein weiterer Link, Cache bleibt', async () => {
  const BOOK = 9703;
  const connId = seedBook(BOOK);
  await linkedPage(BOOK, connId, 43);
  await linkedPage(BOOK, connId, 44);
  const owner = { blogId: connId };
  mediaCache.putCachedMedia(owner, 'sha256:a', { src: 'https://wp.test/a.png', id: 7001 });
  wp = wpWith([wpPost(43), wpPost(44)], (u) => (u.pathname.startsWith('/wp-json/wp/v2/posts/') ? { status: 401, body: { code: 'rest_not_logged_in' } } : null));

  const job = await reconcile(BOOK);
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'blog.error.BLOG_AUTH_FAILED');
  assert.equal(wp.calls.filter(c => /\/posts\//.test(c.url)).length, 1, 'nach der Abweisung kein zweiter Link');
  assert.equal(mediaCache.listCachedMedia(owner).length, 1);
  assert.equal(wordpress.db.listLinks(connId).length, 2);
});

test('Abgleich: jeder Link scheitert → Job-Fehler mit HTTP-Status als Parameter', async () => {
  const BOOK = 9704;
  const connId = seedBook(BOOK);
  await linkedPage(BOOK, connId, 45);
  await linkedPage(BOOK, connId, 46);
  wp = wpWith([wpPost(45), wpPost(46)], (u) => (u.pathname.startsWith('/wp-json/wp/v2/posts/') ? { status: 418 } : null));

  const job = await reconcile(BOOK);
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'blog.error.BLOG_HTTP');
  assert.deepEqual(job.errorParams, { status: '418' });
});

test('Abgleich: einzelner Link scheitert → fertig mit failed + gelber Zaehl-Warnung', async () => {
  const BOOK = 9705;
  const connId = seedBook(BOOK);
  await linkedPage(BOOK, connId, 47);
  await linkedPage(BOOK, connId, 48);
  wp = wpWith([wpPost(47), wpPost(48)], (u) => (u.pathname === '/wp-json/wp/v2/posts/48' ? { status: 418 } : null));

  const job = await reconcile(BOOK);
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  assert.equal(job.result.failed, 1);
  assert.deepEqual(job.result.toastWarnings, [{ key: 'sync.reconcile.linksFailed', n: 1, params: { total: 2 } }]);
});

test('Abgleich wartet auf einen laufenden Sync desselben Buchs', async () => {
  const BOOK = 9706;
  const connId = seedBook(BOOK);
  await linkedPage(BOOK, connId, 49);
  wp = wpWith([wpPost(49)]);
  let release;
  const held = push.serializedSync(wordpress, BOOK, () => new Promise((r) => { release = r; }));
  const jobId = registerJob('blog-reconcile', BOOK);
  const running = blogSync.runBlogReconcileJob(jobId, BOOK, null);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(wp.calls.length, 0, 'Abgleich darf nicht neben dem laufenden Sync starten');
  release();
  await held;
  await running;
  assert.equal(ctx.shared.jobs.get(jobId).status, 'done');
  assert.ok(wp.calls.length > 0);
});

// ── Trennen / Nachtlauf ──────────────────────────────────────────────────────

test('Trennen waehrend eines Sync-Jobs → 409 BLOG_SYNC_RUNNING, Verbindung bleibt', async () => {
  const BOOK = 9710;
  seedBook(BOOK);
  const jobId = registerJob('blog-push', BOOK, { userEmail: 'mitautor@test.dev' });
  const r = await srv.api('DELETE', `/blog/${BOOK}`);
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.equal(r.json.error_code, 'BLOG_SYNC_RUNNING');
  assert.ok(blogs.getConnection(BOOK));

  ctx.shared.jobs.get(jobId).status = 'done';
  const ok = await srv.api('DELETE', `/blog/${BOOK}`);
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(blogs.getConnection(BOOK), null);
});

test('Trennen waehrend belegter Sync-Kette (z.B. Konfliktloesung) → 409', async () => {
  const BOOK = 9711;
  seedBook(BOOK);
  let release;
  const held = push.serializedSync(wordpress, BOOK, () => new Promise((r) => { release = r; }));
  const r = await srv.api('DELETE', `/blog/${BOOK}`);
  assert.equal(r.status, 409);
  release();
  await held;
  await new Promise((r2) => setImmediate(r2));
  assert.equal(push.syncChainBusy(wordpress, BOOK), false);
});

test('Nachtlauf ueberspringt ein Buch mit laufendem Push', async () => {
  const BOOK = 9712;
  seedBook(BOOK);
  registerJob('blog-push', BOOK);
  const { reconcileAllConnections } = require('../../routes/jobs/sync/nightly');
  const out = reconcileAllConnections();
  assert.equal(out.enqueued, 0);
  assert.ok(![...ctx.shared.jobs.values()].some(j => j.type === 'blog-reconcile'));
});

// ── Konfliktloesung auf dem Stand des Diffs ──────────────────────────────────

async function conflictPage(BOOK, postId) {
  const connId = seedBook(BOOK);
  const page = await linkedPage(BOOK, connId, postId, { html: '<p>App-Stand.</p>' });
  blogs.setConflictState(page.id, 'detected');
  wp = wpWith([wpPost(postId, { content: '<p>WP-Stand.</p>' })]);
  return page;
}

test('/remote liefert remoteStamp und pageUpdatedAt', async () => {
  const BOOK = 9720;
  const page = await conflictPage(BOOK, 61);
  const r = await srv.api('GET', `/blog/${BOOK}/pages/${page.id}/remote`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.remoteStamp, wordpress.remoteStamp(wp.posts[0]));
  assert.equal(r.json.pageUpdatedAt, (await contentStore.loadPage(page.id)).updated_at);
});

test('resolve: drueben seit dem Diff geaendert → 409 BLOG_RESOLVE_STALE, Konflikt bleibt', async () => {
  const BOOK = 9721;
  const page = await conflictPage(BOOK, 62);
  const diff = await srv.api('GET', `/blog/${BOOK}/pages/${page.id}/remote`);
  wp.edit(62, { content: { raw: '<p>Neuer WP-Stand.</p>', rendered: '<p>Neuer WP-Stand.</p>' } });

  for (const side of ['app', 'remote']) {
    const r = await srv.api('POST', `/blog/${BOOK}/pages/${page.id}/resolve`, {
      resolve: side, seen_remote_stamp: diff.json.remoteStamp, expected_updated_at: diff.json.pageUpdatedAt,
    });
    assert.equal(r.status, 409, `${side}: ${JSON.stringify(r.json)}`);
    assert.equal(r.json.error_code, 'BLOG_RESOLVE_STALE');
  }
  assert.equal(blogs.getLinkByPage(page.id).conflict_state, 'detected');
  assert.match((await contentStore.loadPage(page.id)).html, /App-Stand/);
});

test('resolve remote: Abschnitt seit dem Diff gespeichert → 409, Edit bleibt', async () => {
  const BOOK = 9722;
  const page = await conflictPage(BOOK, 63);
  const diff = await srv.api('GET', `/blog/${BOOK}/pages/${page.id}/remote`);
  await new Promise((r) => setTimeout(r, 5));
  await contentStore.savePage(page.id, { html: '<p>Mitautor-Edit.</p>' }, null);

  const r = await srv.api('POST', `/blog/${BOOK}/pages/${page.id}/resolve`, {
    resolve: 'remote', seen_remote_stamp: diff.json.remoteStamp, expected_updated_at: diff.json.pageUpdatedAt,
  });
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.equal(r.json.error_code, 'BLOG_RESOLVE_STALE');
  assert.match((await contentStore.loadPage(page.id)).html, /Mitautor-Edit/);
});

test('resolve remote: Save waehrend des Uebernehmens (PAGE_CONFLICT) → 409 STALE', async () => {
  const BOOK = 9723;
  const page = await conflictPage(BOOK, 64);
  const diff = await srv.api('GET', `/blog/${BOOK}/pages/${page.id}/remote`);
  const orig = wordpress.applyRemote;
  wordpress.applyRemote = async (args) => {
    assert.equal(args.expectedUpdatedAt, diff.json.pageUpdatedAt, 'Stand des Diffs muss bis zum Save reichen');
    await contentStore.savePage(page.id, { html: '<p>Dazwischen.</p>' }, null);
    return orig.call(wordpress, args);
  };
  try {
    const r = await srv.api('POST', `/blog/${BOOK}/pages/${page.id}/resolve`, {
      resolve: 'remote', seen_remote_stamp: diff.json.remoteStamp, expected_updated_at: diff.json.pageUpdatedAt,
    });
    assert.equal(r.status, 409, JSON.stringify(r.json));
    assert.equal(r.json.error_code, 'BLOG_RESOLVE_STALE');
    assert.match((await contentStore.loadPage(page.id)).html, /Dazwischen/);
  } finally {
    wordpress.applyRemote = orig;
  }
});

test('resolve: passender Stand → uebernommen; ohne Felder (alter Client) wie bisher', async () => {
  const BOOK = 9724;
  const page = await conflictPage(BOOK, 65);
  const diff = await srv.api('GET', `/blog/${BOOK}/pages/${page.id}/remote`);
  const r = await srv.api('POST', `/blog/${BOOK}/pages/${page.id}/resolve`, {
    resolve: 'remote', seen_remote_stamp: diff.json.remoteStamp, expected_updated_at: diff.json.pageUpdatedAt,
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match((await contentStore.loadPage(page.id)).html, /WP-Stand/);

  const BOOK2 = 9725;
  const page2 = await conflictPage(BOOK2, 66);
  const r2 = await srv.api('POST', `/blog/${BOOK2}/pages/${page2.id}/resolve`, { resolve: 'app' });
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  assert.equal(blogs.getLinkByPage(page2.id).conflict_state, 'resolved-app');
});

test('/remote: Fehler ohne Code (Bug) → 500 INTERNAL statt 502', async () => {
  const BOOK = 9726;
  const page = await conflictPage(BOOK, 67);
  const orig = wordpress.remoteView;
  wordpress.remoteView = async () => { throw new TypeError('boom'); };
  try {
    const r = await srv.api('GET', `/blog/${BOOK}/pages/${page.id}/remote`);
    assert.equal(r.status, 500);
    assert.equal(r.json.error_code, 'INTERNAL');
  } finally {
    wordpress.remoteView = orig;
  }
});

// ── Push ─────────────────────────────────────────────────────────────────────

const pushJob = (bookId, pageIds) => runJob('blog-push', bookId,
  (id) => blogSync.runBlogPushJob(id, bookId, null, pageIds));

test('Push ohne Verbindung → Job-Fehler als i18n-Key, nicht als roher Code', async () => {
  const BOOK = 9730;
  require('./_helpers/blog-fixture').seedBlogBook(BOOK);
  const page = await contentStore.createPage({ book_id: BOOK, chapter_id: null, name: 'x', html: '<p>x</p>' }, null);
  const job = await pushJob(BOOK, [page.id]);
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'blog.error.BLOG_NOT_CONNECTED');
});

test('Push: HTTP-Fehler eines Abschnitts → Key BLOG_HTTP mit {status}', async () => {
  const BOOK = 9731;
  const connId = seedBook(BOOK);
  const page = await linkedPage(BOOK, connId, 71);
  wp = wpWith([wpPost(71)], (u) => (u.pathname === '/wp-json/wp/v2/posts/71' ? { status: 418 } : null));
  const job = await pushJob(BOOK, [page.id]);
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'blog.error.BLOG_HTTP');
  assert.deepEqual(job.errorParams, { status: '418' });
});

test('Push: Link ohne gesehenen Stempel → Konflikt statt Ueberschreiben', async () => {
  const BOOK = 9732;
  const connId = seedBook(BOOK);
  const page = await linkedPage(BOOK, connId, 72);
  db.prepare("UPDATE blog_page_links SET wp_modified_at = '' WHERE page_id = ?").run(page.id);
  wp = wpWith([wpPost(72)]);
  const job = await pushJob(BOOK, [page.id]);
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'blog.error.BLOG_CONFLICT');
  assert.equal(blogs.getLinkByPage(page.id).conflict_state, 'detected');
  assert.ok(!wp.calls.some(c => c.method === 'POST'), 'kein Schreib-Call');
});

test('Push HubSpot: Link ohne hubspot_updated_at faellt auf den Sync-Punkt zurueck — kein Konflikt', async () => {
  const { makeMock } = require('./_helpers/mock-hubspot');
  const hubspot = require('../../db/hubspot');
  const hubspotSync = require('../../routes/jobs/hubspot-sync');
  const BOOK = 9733;
  const mock = makeMock(); // ersetzt globalThis.fetch bis restore()
  try {
    seedHubspotBlog(BOOK);
    const page = await contentStore.createPage({ book_id: BOOK, name: 'Eintrag', html: '<p>Eins</p>' }, null);
    const run = (pid) => {
      const jobId = ctx.shared.createJob('hubspot-push', BOOK, 'tester@test.dev', 'job.label.hubspotPush');
      ctx.shared.enqueueJob(jobId, () => hubspotSync.runHubspotPushJob(jobId, BOOK, 'tester@test.dev', [pid], null));
      return waitForJob(ctx.shared, jobId, { timeoutMs: 6000 });
    };
    const first = await run(page.id);
    assert.equal(first.status, 'done', `got ${first.status}: ${first.error || ''}`);
    db.prepare('UPDATE hubspot_page_links SET hubspot_updated_at = NULL WHERE page_id = ?').run(page.id);
    await new Promise((r) => setTimeout(r, 5));
    await contentStore.savePage(page.id, { html: '<p>Zwei</p>' }, null);
    const again = await run(page.id);
    assert.equal(again.status, 'done', `got ${again.status}: ${again.error || ''}`);
    assert.equal(hubspot.getLinkByPage(page.id).conflict_state, null);
  } finally {
    mock.restore();
  }
});

test('Push + Veroeffentlichen: Grund des Scheiterns als eigene Warnung, je Code einmal', async () => {
  const BOOK = 9734;
  const connId = seedBook(BOOK);
  const p1 = await linkedPage(BOOK, connId, 81);
  const p2 = await linkedPage(BOOK, connId, 82);
  const isStatusWrite = (method, body) => method === 'POST' && /"status"/.test(String(body || ''));
  wp = wpWith([wpPost(81), wpPost(82)], (u, method, body) => (
    /^\/wp-json\/wp\/v2\/posts\/8[12]$/.test(u.pathname) && isStatusWrite(method, body)
      ? { status: 403, body: { code: 'rest_cannot_publish' } } : null));
  await contentStore.savePage(p1.id, { html: '<p>Neu 1.</p>' }, null);
  await contentStore.savePage(p2.id, { html: '<p>Neu 2.</p>' }, null);
  const job = await runJob('blog-push', BOOK,
    (id) => blogSync.runBlogPushJob(id, BOOK, null, [p1.id, p2.id], { mode: 'now' }));
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  assert.equal(job.result.published, 0);
  const keys = job.result.toastWarnings.map(w => w.key);
  assert.deepEqual(keys, ['sync.publish.failed', 'blog.error.BLOG_FORBIDDEN']);
});

test('errorI18n ohne Fallback: unbekannter Code → null, bekannter → Key', () => {
  const { errorI18n } = require('../../lib/sync/error-keys');
  assert.equal(errorI18n(wordpress, 'SQLITE_BUSY', null), null);
  assert.deepEqual(errorI18n(wordpress, 'BLOG_FORBIDDEN', null), { key: 'blog.error.BLOG_FORBIDDEN', params: null });
});
