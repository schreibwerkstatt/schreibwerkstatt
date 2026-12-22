'use strict';
// Blog-Sync (WordPress): Schutz gegen Link-Verlust und Doppel-Posts.
//   - Ein 404 ohne `rest_post_invalid_id` (REST-Route weg: Permalinks auf
//     „Einfach", Plugin, Proxy) heisst nicht „Beitrag geloescht": Abgleich und
//     Push-Vorabpruefung lassen den Link stehen. Sonst verloere der naechtliche
//     Abgleich alle Links, und der naechste Push legte jeden Beitrag doppelt an.
//   - Push und Pull desselben Buchs laufen nacheinander: ein Pull, der den eben
//     angelegten Beitrag vor dem Link des Pushs sieht, legte eine zweite Seite
//     an, und der Push scheiterte danach an UNIQUE(blog_id, wp_post_id).

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
process.env.SSRF_SKIP_DNS_CHECK = '1';

const { bootstrap } = require('./_helpers/setup');
const { makeWpStub, installFetch } = require('./_helpers/mock-wp');
const { seedWpBlog, runJob, wpPost: post, linkedPage, resetBlogTables } = require('./_helpers/blog-fixture');

let ctx;
let blogSync;
let blogs;
let contentStore;

test.before(() => {
  ctx = bootstrap();
  blogSync = require('../../routes/jobs/blog-sync');
  blogs = require('../../db/blogs');
  contentStore = require('../../lib/content-store');
});
test.after(() => { ctx.cleanup(); });

test.beforeEach(() => {
  ctx.dbSeed.reset();
  resetBlogTables();
});

/** REST-Route weg: jede Anfrage auf einen Beitrag antwortet 404 `rest_no_route`
 *  (so antwortet WordPress, wenn die Route fehlt). */
function routeGone(wp) {
  const inner = wp.fetch;
  wp.fetch = async (url, init) => {
    if (/\/wp-json\/wp\/v2\/posts\/\d+/.test(String(url))) {
      const body = Buffer.from(JSON.stringify({ code: 'rest_no_route', message: 'No route', data: { status: 404 } }));
      return {
        ok: false, status: 404,
        headers: { get: () => null },
        arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length),
        text: async () => body.toString('utf8'),
      };
    }
    return inner(url, init);
  };
}

test('Abgleich: 404 ohne rest_post_invalid_id entfernt keinen Link', async () => {
  const bookId = 9301;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const a = await linkedPage(bookId, connId, 41);
  const b = await linkedPage(bookId, connId, 42);
  const wp = makeWpStub({ posts: [post(41), post(42)] });
  routeGone(wp);
  const restore = installFetch(wp);
  try {
    const job = await runJob('blog-reconcile', bookId, (id) => blogSync.runBlogReconcileJob(id, bookId, null));
    // Jeder Link scheitert gleich (REST-Route weg): Fehler statt «fertig».
    assert.equal(job.status, 'error');
    assert.equal(job.error, 'blog.error.BLOG_HTTP');
    assert.deepEqual(job.errorParams, { status: '404' });
    assert.ok(blogs.getLinkByPage(a.id), 'Link A muss bleiben');
    assert.ok(blogs.getLinkByPage(b.id), 'Link B muss bleiben');
  } finally {
    restore();
  }
});

test('Abgleich: echter 404 (rest_post_invalid_id) entfernt den Link weiterhin', async () => {
  const bookId = 9302;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const gone = await linkedPage(bookId, connId, 43);
  const wp = makeWpStub({ posts: [] });
  const restore = installFetch(wp);
  try {
    const job = await runJob('blog-reconcile', bookId, (id) => blogSync.runBlogReconcileJob(id, bookId, null));
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    assert.equal(job.result.removed, 1);
    assert.equal(blogs.getLinkByPage(gone.id), null);
  } finally {
    restore();
  }
});

test('Push: Vorabpruefung mit 404 ohne rest_post_invalid_id behaelt den Link', async () => {
  const bookId = 9303;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await linkedPage(bookId, connId, 44);
  await contentStore.savePage(page.id, { html: '<p>Neu.</p>' }, null);
  const wp = makeWpStub({ posts: [post(44)] });
  routeGone(wp);
  const restore = installFetch(wp);
  try {
    const job = await runJob('blog-push', bookId, (id) => blogSync.runBlogPushJob(id, bookId, null, [page.id]));
    assert.equal(job.status, 'error');
    assert.ok(blogs.getLinkByPage(page.id), 'Link muss bleiben');
    assert.equal(wp.posts.length, 1, 'kein neuer Beitrag');
  } finally {
    restore();
  }
});

test('Push und Pull desselben Buchs laufen nacheinander: kein zweiter Abschnitt, Link haelt', async () => {
  const bookId = 9304;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  blogs.touchPull(connId, '2000-01-01T00:00:00.000Z');
  const page = await contentStore.createPage({ book_id: bookId, chapter_id: null, name: 'Entwurf', html: '<p>Neu.</p>' }, null);
  // Zwei unverknuepfte Abschnitte mit demselben Werkstatt-Titel: der Wieder-
  // Anschluss ist mehrdeutig, ein Pull legte fuer den Beitrag eine neue Seite an.
  const { setHeadline } = require('../../db/headline');
  setHeadline(page.id, bookId, { titel: 'Ganz anderer Titel' }, null);
  const twin = await contentStore.createPage({ book_id: bookId, chapter_id: null, name: 'Zwilling', html: '<p>Anders.</p>' }, null);
  setHeadline(twin.id, bookId, { titel: 'Ganz anderer Titel' }, null);

  const wp = makeWpStub({ posts: [] });
  // Waehrend WordPress die Antwort auf das Create noch zurueckhaelt, startet ein Pull.
  let pullJob = null;
  const inner = wp.fetch;
  wp.fetch = async (url, init) => {
    const res = await inner(url, init);
    if (!pullJob && /\/wp-json\/wp\/v2\/posts$/.test(new URL(url).pathname) && (init?.method || 'GET') === 'POST') {
      pullJob = runJob('blog-pull', bookId, (id) => blogSync.runBlogPullJob(id, bookId, null));
      await Promise.race([pullJob, new Promise(r => setTimeout(r, 300))]);
    }
    return res;
  };
  const restore = installFetch(wp);
  try {
    const push = await runJob('blog-push', bookId, (id) => blogSync.runBlogPushJob(id, bookId, null, [page.id]));
    const pull = await pullJob;
    assert.equal(push.status, 'done', JSON.stringify(push.error));
    assert.equal(push.result.createdRemote, 1);
    assert.deepEqual(push.result.errors, []);
    assert.equal(pull.status, 'done', JSON.stringify(pull.error));
    assert.equal(pull.result.created, 0, 'Pull darf keinen zweiten Abschnitt anlegen');
    assert.equal(pull.result.relinked, 0);
    assert.equal(blogs.getLinkByPage(page.id)?.wp_post_id, wp.posts[0].id);
    assert.equal(wp.posts.length, 1);
  } finally {
    restore();
  }
});

// ── Auszug (Teaser) leeren ───────────────────────────────────────────────────
// Ein in der App geloeschter Teaser leert den Auszug in WordPress nur, wenn ihn
// die App gesetzt hatte (`excerpt_from_app`); ein in WordPress gepflegter
// Auszug bleibt.

test('Push: geloeschter Teaser leert den Auszug, den die App gesetzt hatte', async () => {
  const bookId = 9305;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await linkedPage(bookId, connId, 45);
  const { setHeadline } = require('../../db/headline');
  const wp = makeWpStub({ posts: [post(45)] });
  const restore = installFetch(wp);
  try {
    setHeadline(page.id, bookId, { teaser: 'Kurz gesagt.' }, null);
    const first = await runJob('blog-push', bookId, (id) => blogSync.runBlogPushJob(id, bookId, null, [page.id]));
    assert.equal(first.status, 'done', JSON.stringify(first.error));
    assert.equal(wp.posts[0].excerpt.raw, 'Kurz gesagt.');
    assert.equal(blogs.getLinkByPage(page.id).excerpt_from_app, 1);

    setHeadline(page.id, bookId, { teaser: '' }, null);
    const second = await runJob('blog-push', bookId, (id) => blogSync.runBlogPushJob(id, bookId, null, [page.id]));
    assert.equal(second.status, 'done', JSON.stringify(second.error));
    assert.equal(wp.posts[0].excerpt.raw, '', 'Auszug geleert');
    assert.equal(blogs.getLinkByPage(page.id).excerpt_from_app, 0);
  } finally {
    restore();
  }
});

test('Push: ohne Teaser bleibt ein in WordPress gepflegter Auszug stehen', async () => {
  const bookId = 9306;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await linkedPage(bookId, connId, 46);
  await contentStore.savePage(page.id, { html: '<p>Neu.</p>' }, null);
  const wp = makeWpStub({ posts: [{ ...post(46), excerpt: { raw: 'Aus WordPress.', rendered: '<p>Aus WordPress.</p>' } }] });
  const restore = installFetch(wp);
  try {
    const job = await runJob('blog-push', bookId, (id) => blogSync.runBlogPushJob(id, bookId, null, [page.id]));
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    assert.equal(wp.posts[0].excerpt.raw, 'Aus WordPress.');
    const body = JSON.parse(wp.calls.find(c => c.method === 'POST' && /posts\/46$/.test(c.url)).body);
    assert.equal('excerpt' in body, false, 'kein excerpt im Update');
  } finally {
    restore();
  }
});

// ── Grabstein: wiederhergestellter Beitrag ───────────────────────────────────
// Papierkorb loest den Link, die Post-ID bleibt als Grabstein. Wird der Beitrag
// wiederhergestellt, legt weder Push noch Pull eine Dublette an.

async function trashAndReconcile(wp, bookId, id) {
  wp.posts.find(p => p.id === id).status = 'trash';
  const job = await runJob('blog-reconcile', bookId, (jid) => blogSync.runBlogReconcileJob(jid, bookId, null));
  assert.equal(job.result.removed, 1);
}

test('Push nach Wiederherstellung: alter Link zurueck, kein zweiter Beitrag, Konflikt zur Pruefung', async () => {
  const bookId = 9307;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await linkedPage(bookId, connId, 47);
  const wp = makeWpStub({ posts: [post(47)] });
  const restore = installFetch(wp);
  try {
    await trashAndReconcile(wp, bookId, 47);
    assert.equal(blogs.getLinkByPage(page.id), null);
    assert.ok(blogs.getTombstoneByPage(page.id), 'Grabstein liegt');

    wp.edit(47, { status: 'publish' }); // drueben wiederhergestellt
    await contentStore.savePage(page.id, { html: '<p>Lokal weiter.</p>' }, null);
    const job = await runJob('blog-push', bookId, (id) => blogSync.runBlogPushJob(id, bookId, null, [page.id]));
    assert.equal(wp.posts.length, 1, 'kein zweiter Beitrag');
    const link = blogs.getLinkByPage(page.id);
    assert.equal(link?.wp_post_id, 47, 'alter Link zurueck');
    assert.equal(link.conflict_state, 'detected', 'Wiederherstellung = Aenderung drueben → Diff');
    assert.equal(job.result?.createdRemote ?? 0, 0);
    assert.equal(blogs.getTombstoneByPage(page.id), null);
  } finally {
    restore();
  }
});

test('Push nach endgueltigem Loeschen: neuer Beitrag, Grabstein weg', async () => {
  const bookId = 9308;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await linkedPage(bookId, connId, 48);
  const wp = makeWpStub({ posts: [post(48)] });
  const restore = installFetch(wp);
  try {
    await trashAndReconcile(wp, bookId, 48);
    wp.posts.splice(0, 1); // Papierkorb geleert
    const job = await runJob('blog-push', bookId, (id) => blogSync.runBlogPushJob(id, bookId, null, [page.id]));
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    assert.equal(job.result.createdRemote, 1);
    assert.notEqual(blogs.getLinkByPage(page.id).wp_post_id, 48);
    assert.equal(blogs.getTombstoneByPage(page.id), null);
  } finally {
    restore();
  }
});

test('Pull nach Wiederherstellung: Beitrag knuepft an seinen alten Abschnitt an, keine neue Seite', async () => {
  const bookId = 9309;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  blogs.touchPull(connId, '2000-01-01T00:00:00.000Z');
  const page = await linkedPage(bookId, connId, 49);
  // Abschnitt umbenannt: ueber den Namen fände der Pull ihn nicht wieder.
  await contentStore.savePage(page.id, { name: 'Ganz anders benannt' }, null);
  const wp = makeWpStub({ posts: [post(49)] });
  const restore = installFetch(wp);
  try {
    await trashAndReconcile(wp, bookId, 49);
    wp.edit(49, { status: 'publish' });
    const pagesBefore = (await contentStore.listPages(bookId)).length;
    const job = await runJob('blog-pull', bookId, (id) => blogSync.runBlogPullJob(id, bookId, null));
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    assert.equal(job.result.created, 0);
    assert.equal(job.result.relinked, 1);
    assert.equal((await contentStore.listPages(bookId)).length, pagesBefore, 'keine neue Seite');
    assert.equal(blogs.getLinkByPage(page.id)?.wp_post_id, 49);
    assert.equal(blogs.getTombstoneByPage(page.id), null);
  } finally {
    restore();
  }
});

test('Push: Create-Antwort geht verloren → zweiter Push legt keinen zweiten Beitrag an', async () => {
  const bookId = 9281;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await contentStore.createPage({
    book_id: bookId, chapter_id: null, name: 'Neuer Beitrag', html: '<p>Text.</p>',
  }, null);
  const wp = makeWpStub();
  const restore = installFetch(wp);
  try {
    wp.loseNextCreateResponse = true;
    const first = await runJob('blog-push', bookId, id => blogSync.runBlogPushJob(id, bookId, null, [page.id]));
    assert.equal(first.status, 'error', 'Antwort verloren: der Push gilt als gescheitert');
    assert.equal(wp.posts.length, 1, 'drueben liegt der Beitrag trotzdem');
    assert.equal(blogs.getLinkByPage(page.id), null);

    const second = await runJob('blog-push', bookId, id => blogSync.runBlogPushJob(id, bookId, null, [page.id]));
    assert.equal(second.status, 'done', JSON.stringify(second.error));
    assert.equal(wp.posts.length, 1, 'kein zweiter Beitrag');
    assert.equal(blogs.getLinkByPage(page.id).wp_post_id, wp.posts[0].id);
    assert.equal(second.result.pushed + second.result.createdRemote, 1);
  } finally { restore(); }
});

test('Push: gleichnamiger, fremder Beitrag mit anderem Text wird verknuepft, nicht ueberschrieben', async () => {
  const bookId = 9282;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await contentStore.createPage({
    book_id: bookId, chapter_id: null, name: 'Gleicher Titel', html: '<p>App-Text.</p>',
  }, null);
  const wp = makeWpStub({ posts: [post(71, { title: 'Gleicher Titel', content: '<p>Von Hand geschrieben.</p>', slug: 'gleicher-titel', status: 'draft' })] });
  const restore = installFetch(wp);
  try {
    const job = await runJob('blog-push', bookId, id => blogSync.runBlogPushJob(id, bookId, null, [page.id]));
    assert.equal(wp.posts.length, 1);
    assert.match(wp.posts[0].content.raw, /Von Hand geschrieben/);
    const link = blogs.getLinkByPage(page.id);
    assert.equal(link.wp_post_id, 71);
    assert.equal(link.conflict_state, 'detected');
    assert.equal(job.status, 'error');
  } finally { restore(); }
});

test('Import: Post zwischen Seite 1 und 2 in den Papierkorb → Nachlese, kein Post fehlt', async () => {
  const bookId = 9283;
  seedWpBlog(bookId);
  const posts = Array.from({ length: 150 }, (_, i) => post(i + 1, { title: `Beitrag ${i + 1}`, content: `<p>Text ${i + 1}.</p>` }));
  const wp = makeWpStub({ posts });
  // Nach der ersten Listen-Seite landet Post 1 im Papierkorb: Seite 2 beginnt
  // dann einen Post spaeter, Post 101 faellt durchs Raster.
  wp.afterListPage = async ({ page, fields }) => {
    if (page === 1 && fields !== 'id') wp.posts.find(p => p.id === 1).status = 'trash';
  };
  const restore = installFetch(wp);
  try {
    const job = await runJob('blog-import', bookId, id => blogSync.runBlogImportJob(id, bookId, null));
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    const linked = new Set(blogs.listLinksForBlog(blogs.getConnection(bookId).id).map(l => l.wp_post_id));
    assert.ok(linked.has(101), 'Post 101 (beim Blaettern uebersprungen) ist importiert');
    assert.equal(linked.size, 150, 'jeder gelesene Post genau einmal (Post 1 kam vor dem Papierkorb)');
  } finally { restore(); }
});
