'use strict';
// Round-Trip-Faelle des WordPress-Syncs, die ueber mehrere Jobs laufen:
// Push → Aenderung in WordPress → Pull (kein falscher Konflikt), Push-Pre-Check
// gegen ungesehene WP-Aenderungen, Konflikt „App gewinnt", Import-Wiederaufnahme
// und die Titel-Wege (Entities, Datums-Praefix, Titel-Werkstatt inkl. Lead und
// Teaser). Mock-WP: tests/integration/_helpers/mock-wp.js.

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
process.env.SSRF_SKIP_DNS_CHECK = '1';

const { bootstrap } = require('./_helpers/setup');
const { makeWpStub, installFetch } = require('./_helpers/mock-wp');
const { seedWpBlog, runJob, resetBlogTables } = require('./_helpers/blog-fixture');

let ctx;
let blogSync;
let blogs;
let contentStore;
let headline;

test.before(() => {
  ctx = bootstrap();
  blogSync = require('../../routes/jobs/blog-sync');
  blogs = require('../../db/blogs');
  contentStore = require('../../lib/content-store');
  headline = require('../../db/headline');
});
test.after(() => { ctx.cleanup(); });

test.beforeEach(() => {
  ctx.dbSeed.reset();
  resetBlogTables();
});

async function run(type, fn, bookId) {
  const job = await runJob(type, bookId, fn);
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  return job.result;
}

const push = (bookId, ids) => run('blog-push', id => blogSync.runBlogPushJob(id, bookId, null, ids), bookId);
// Push, bei dem kein Abschnitt durchgeht: der Job endet als Fehler (nicht als
// «abgeschlossen»), job.error ist der i18n-Key des ersten Grunds.
async function pushFailing(bookId, ids) {
  const job = await runJob('blog-push', bookId, id => blogSync.runBlogPushJob(id, bookId, null, ids));
  assert.equal(job.status, 'error');
  return job;
}
const pull = bookId => run('blog-pull', id => blogSync.runBlogPullJob(id, bookId, null), bookId);
const tick = () => new Promise(r => setTimeout(r, 15));

test('Push-Create → Edit in WordPress → Pull: Update statt Konflikt, Datums-Praefix bleibt', async () => {
  const bookId = 9101;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await contentStore.createPage({
    book_id: bookId, chapter_id: null, name: 'Neuer Beitrag', html: '<p>Erste Fassung.</p>',
  }, null);

  const wp = makeWpStub();
  const restore = installFetch(wp);
  try {
    const r1 = await push(bookId, [page.id]);
    assert.equal(r1.createdRemote, 1);
    const localName = r1.renamed[0].name;
    assert.match(localName, /^\d{4}-\d{2}-\d{2}: Neuer Beitrag$/);
    const postId = blogs.getLinkByPage(page.id).wp_post_id;
    assert.equal(wp.posts[0].title.raw, 'Neuer Beitrag', 'WP-Titel ohne Datum');

    wp.edit(postId, {
      title: { raw: 'Umbenannt in WP', rendered: 'Umbenannt in WP' },
      content: { raw: '<p>In WP bearbeitet.</p>', rendered: '<p>In WP bearbeitet.</p>' },
    });
    const r2 = await pull(bookId);
    assert.equal(r2.conflicts, 0, 'per Push angelegte Seite darf beim Pull nicht in Konflikt laufen');
    assert.equal(r2.updated, 1);

    const after = await contentStore.loadPage(page.id);
    assert.match(after.html, /In WP bearbeitet/);
    assert.equal(after.name, localName.replace('Neuer Beitrag', 'Umbenannt in WP'), 'lokaler Datums-Praefix bleibt stehen');
    assert.deepEqual(r2.renamed, [{ pageId: page.id, name: after.name }]);
    assert.equal(blogs.getLinkByPage(page.id).conflict_state, null);
  } finally { restore(); }
});

test('Lokaler Edit → Push → Edit in WordPress → Pull: Update statt Konflikt', async () => {
  const bookId = 9102;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await contentStore.createPage({
    book_id: bookId, chapter_id: null, name: '2026-01-01: Beitrag', html: '<p>alt</p>',
  }, null);
  const wp = makeWpStub({
    posts: [{
      id: 31, title: { raw: 'Beitrag', rendered: 'Beitrag' },
      content: { raw: '<p>alt</p>', rendered: '<p>alt</p>' }, status: 'publish', slug: 'beitrag',
      modified_gmt: '2026-01-01T10:00:00', date_gmt: '2026-01-01T10:00:00',
    }],
  });
  blogs.upsertLink({
    pageId: page.id, blogId: connId, wpPostId: 31, wpModifiedAt: '2026-01-01T10:00:00',
    lastPulledAt: '2026-01-01T10:00:00.000Z',
  });
  const restore = installFetch(wp);
  try {
    await tick();
    await contentStore.savePage(page.id, { html: '<p>lokal neu</p>' }, null);
    const r1 = await push(bookId, [page.id]);
    assert.equal(r1.pushed, 1);

    wp.edit(31, { content: { raw: '<p>WP neu</p>', rendered: '<p>WP neu</p>' } });
    const r2 = await pull(bookId);
    assert.equal(r2.conflicts, 0);
    assert.equal(r2.updated, 1);
  } finally { restore(); }
});

test('Push-Pre-Check: ungesehene Aenderung in WordPress → Konflikt, WP bleibt unangetastet', async () => {
  const bookId = 9103;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await contentStore.createPage({
    book_id: bookId, chapter_id: null, name: 'Beitrag', html: '<p>App-Stand</p>',
  }, null);
  const wp = makeWpStub({
    posts: [{
      id: 41, title: { raw: 'Beitrag', rendered: 'Beitrag' },
      content: { raw: '<p>alt</p>', rendered: '<p>alt</p>' }, status: 'publish', slug: 'b',
      modified_gmt: '2026-01-01T10:00:00', date_gmt: '2026-01-01T10:00:00',
    }],
  });
  blogs.upsertLink({
    pageId: page.id, blogId: connId, wpPostId: 41, wpModifiedAt: '2026-01-01T10:00:00',
    lastPulledAt: '2026-01-01T10:00:00.000Z',
  });
  const restore = installFetch(wp);
  try {
    wp.edit(41, { content: { raw: '<p>WP-Edit</p>', rendered: '<p>WP-Edit</p>' } });
    const failed = await pushFailing(bookId, [page.id]);
    assert.equal(failed.error, 'blog.error.BLOG_CONFLICT');
    assert.equal(blogs.getLinkByPage(page.id).conflict_state, 'detected');
    assert.equal(wp.posts[0].content.raw, '<p>WP-Edit</p>', 'WP-Edit nicht ueberschrieben');
    assert.equal(wp.calls.filter(c => c.method === 'POST').length, 0, 'kein Schreib-Call');

    // „App gewinnt": der gesehene WP-Stand gilt als bekannt → Pull meldet keinen
    // Konflikt mehr, der Push geht durch.
    blogs.markConflictResolvedApp(page.id, wp.posts[0].modified_gmt);
    const rp = await pull(bookId);
    assert.equal(rp.conflicts, 0);
    assert.equal(rp.updated, 0, 'App-Stand bleibt');
    const r2 = await push(bookId, [page.id]);
    assert.equal(r2.pushed, 1);
    assert.match(wp.posts[0].content.raw, /App-Stand/);
  } finally { restore(); }
});

test('Push-Sperre: Post mit Embed/dynamischem Block wird nicht ueberschrieben', async () => {
  const bookId = 9108;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await contentStore.createPage({
    book_id: bookId, chapter_id: null, name: 'Video-Beitrag', html: '<p>Tippfehler korrigiert</p>',
  }, null);
  const raw = '<!-- wp:paragraph --><p>Tipfehler</p><!-- /wp:paragraph -->'
    + '<!-- wp:embed {"url":"https://youtu.be/x"} --><figure class="wp-block-embed"><div class="wp-block-embed__wrapper">https://youtu.be/x</div></figure><!-- /wp:embed -->'
    + '<!-- wp:latest-posts /-->';
  const wp = makeWpStub({
    posts: [{
      id: 51, title: { raw: 'Video-Beitrag', rendered: 'Video-Beitrag' },
      content: { raw, rendered: raw }, status: 'publish', slug: 'v',
      modified_gmt: '2026-01-01T10:00:00', date_gmt: '2026-01-01T10:00:00',
    }],
  });
  blogs.upsertLink({
    pageId: page.id, blogId: connId, wpPostId: 51, wpModifiedAt: '2026-01-01T10:00:00',
    lastPulledAt: '2026-01-01T10:00:00.000Z',
  });
  const restore = installFetch(wp);
  try {
    const failed = await pushFailing(bookId, [page.id]);
    assert.equal(failed.error, 'blog.error.BLOG_UNSUPPORTED_BLOCKS');
    assert.equal(failed.errorParams.blocks, 'figure, wp:embed, wp:latest-posts');
    assert.equal(wp.posts[0].content.raw, raw, 'WordPress-Inhalt unangetastet');
    assert.equal(wp.calls.filter(c => c.method === 'POST').length, 0, 'kein Schreib-Call');
  } finally { restore(); }
});

test('Initial-Import nach Abbruch: bereits verlinkte Posts werden uebersprungen', async () => {
  const bookId = 9104;
  const connId = seedWpBlog(bookId);
  const early = await contentStore.createPage({
    book_id: bookId, chapter_id: null, name: '2026-01-01: Eins', html: '<p>1</p>',
  }, null);
  blogs.upsertLink({ pageId: early.id, blogId: connId, wpPostId: 51, wpModifiedAt: '2026-01-01T10:00:00' });
  const wp = makeWpStub({
    posts: [51, 52].map(id => ({
      id, title: { raw: `Post ${id}`, rendered: `Post ${id}` },
      content: { raw: `<p>${id}</p>`, rendered: `<p>${id}</p>` }, status: 'publish', slug: `p${id}`,
      modified_gmt: '2026-01-01T10:00:00', date_gmt: '2026-01-01T10:00:00',
    })),
  });
  const restore = installFetch(wp);
  try {
    const r = await run('blog-import', id => blogSync.runBlogImportJob(id, bookId, null), bookId);
    assert.equal(r.imported, 1);
    assert.equal(r.skipped, 1);
    assert.ok(blogs.getConnection(bookId).initialImportDoneAt);
    const pages = ctx.dbSchema.db.prepare('SELECT page_name FROM pages WHERE book_id = ?').all(bookId);
    assert.equal(pages.length, 2, 'keine verwaiste Doppel-Seite');
  } finally { restore(); }
});

test('Import: Titel nur als `rendered` → Entities dekodiert im Seitennamen', async () => {
  const bookId = 9105;
  seedWpBlog(bookId);
  const wp = makeWpStub({
    posts: [{
      id: 61, title: { rendered: 'Kafka&#8217;s Briefe &amp; Tageb&uuml;cher &#8211; neu' },
      content: { rendered: '<p>x</p>' }, status: 'publish', slug: 'k',
      modified_gmt: '2025-03-04T10:00:00', date_gmt: '2025-03-04T10:00:00',
    }],
  });
  const restore = installFetch(wp);
  try {
    await run('blog-import', id => blogSync.runBlogImportJob(id, bookId, null), bookId);
    const row = ctx.dbSchema.db.prepare('SELECT page_name FROM pages WHERE book_id = ?').get(bookId);
    assert.equal(row.page_name, '2025-03-04: Kafka’s Briefe & Tagebücher – neu');
  } finally { restore(); }
});

test('Titel-Werkstatt: Titel/Lead/Teaser gehen raus und kommen beim Pull in die Werkstatt zurueck', async () => {
  const bookId = 9106;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await contentStore.createPage({
    book_id: bookId, chapter_id: null, name: 'Arbeitstitel', html: '<p>Fliesstext.</p>',
  }, null);
  headline.setHeadline(page.id, bookId, { titel: 'Die Schlagzeile', lead: 'Der Lead.', teaser: 'Der Anreisser.' });

  const wp = makeWpStub();
  const restore = installFetch(wp);
  try {
    const r1 = await push(bookId, [page.id]);
    const localName = r1.renamed[0].name;
    const post = wp.posts[0];
    assert.equal(post.title.raw, 'Die Schlagzeile');
    assert.equal(post.excerpt.raw, 'Der Anreisser.');
    assert.match(post.content.raw, /^<!-- wp:group \{"className":"sw-headline"\} -->[\s\S]*Der Lead\.[\s\S]*Fliesstext/);

    wp.edit(post.id, {
      title: { raw: 'Neue Schlagzeile', rendered: 'Neue Schlagzeile' },
      content: {
        raw: post.content.raw.replace('Der Lead.', 'Neuer Lead.'),
        rendered: '',
      },
      excerpt: { raw: 'Neuer Anreisser.', rendered: '' },
    });
    const r2 = await pull(bookId);
    assert.equal(r2.conflicts, 0);
    assert.equal(r2.updated, 1);

    const hl = headline.getHeadline(page.id);
    assert.equal(hl.titel, 'Neue Schlagzeile');
    assert.equal(hl.lead, 'Neuer Lead.');
    assert.equal(hl.teaser, 'Neuer Anreisser.');
    const after = await contentStore.loadPage(page.id);
    assert.equal(after.name, localName, 'Werkstatt-Titel da → Seitenname unberuehrt');
    assert.doesNotMatch(after.html, /Lead/, 'Lead nie im Fliesstext');
    assert.match(after.html, /Fliesstext/);

    // Zweiter Push: Werkstatt-Stand geht raus, Lead genau einmal im Post.
    await tick();
    await contentStore.savePage(page.id, { html: '<p>Fliesstext 2.</p>' }, null);
    await push(bookId, [page.id]);
    assert.equal(wp.posts[0].title.raw, 'Neue Schlagzeile');
    assert.equal((wp.posts[0].content.raw.match(/Neuer Lead\./g) || []).length, 1);
  } finally { restore(); }
});

test('Titel-Werkstatt komplett geleert → push-needed, Push traegt wieder den Seitennamen', async () => {
  const bookId = 9107;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await contentStore.createPage({
    book_id: bookId, chapter_id: null, name: 'Arbeitstitel', html: '<p>Text.</p>',
  }, null);
  headline.setHeadline(page.id, bookId, { titel: 'Schlagzeile', lead: 'Lead.' });

  const wp = makeWpStub();
  const restore = installFetch(wp);
  try {
    await push(bookId, [page.id]);
    assert.equal(wp.posts[0].title.raw, 'Schlagzeile');

    await tick();
    headline.setHeadline(page.id, bookId, { titel: '', lead: '' });
    assert.equal(headline.getHeadline(page.id), null);
    // Badge-Quelle: der Link traegt den Zeitpunkt des Leerens
    const link = blogs.listLinksForBlog(connId).find(l => l.page_id === page.id);
    assert.ok(link.headline_updated_at > link.last_pushed_at, 'Leeren zaehlt als lokaler Edit');

    await push(bookId, [page.id]);
    assert.equal(wp.posts[0].title.raw, 'Arbeitstitel');
    assert.doesNotMatch(wp.posts[0].content.raw, /sw-headline|Lead\./);
  } finally { restore(); }
});

test('Wieder-Anschluss mit Konflikt → Edit in WordPress → Pull: Abschnitt bleibt, Konflikt bleibt', async () => {
  const bookId = 9108;
  seedWpBlog(bookId);
  const page = await contentStore.createPage({
    book_id: bookId, chapter_id: null, name: 'Beitrag', html: '<p>Lokale Fassung.</p>',
  }, null);
  const wp = makeWpStub({
    posts: [{
      id: 61, title: { raw: 'Beitrag', rendered: 'Beitrag' },
      content: { raw: '<p>Blog-Fassung.</p>', rendered: '<p>Blog-Fassung.</p>' }, status: 'publish', slug: 'beitrag',
      modified_gmt: '2026-01-01T10:00:00', date_gmt: '2026-01-01T10:00:00',
    }],
  });
  const restore = installFetch(wp);
  try {
    const r1 = await run('blog-import', id => blogSync.runBlogImportJob(id, bookId, null), bookId);
    assert.equal(r1.relinkConflicts, 1);
    assert.equal(blogs.getLinkByPage(page.id).conflict_state, 'detected');

    wp.edit(61, { content: { raw: '<p>Blog neu.</p>', rendered: '<p>Blog neu.</p>' } });
    const r2 = await pull(bookId);
    assert.equal(r2.updated, 0, 'offener Konflikt wird nicht ueberschrieben');
    assert.equal(r2.conflicts, 1);
    const after = await contentStore.loadPage(page.id);
    assert.match(after.html, /Lokale Fassung/);
    assert.equal(blogs.getLinkByPage(page.id).conflict_state, 'detected');
  } finally { restore(); }
});

test('Import/Pull-Fehler enden als i18n-Key, nicht als roher Code', async () => {
  const bookId = 9109;
  const connId = seedWpBlog(bookId);
  const wp = makeWpStub();
  const restore = installFetch(wp);
  try {
    const pullFirst = await runJob('blog-pull', bookId, id => blogSync.runBlogPullJob(id, bookId, null));
    assert.equal(pullFirst.status, 'error');
    assert.equal(pullFirst.error, 'blog.error.BLOG_IMPORT_FIRST');

    blogs.markInitialImportDone(connId);
    const again = await runJob('blog-import', bookId, id => blogSync.runBlogImportJob(id, bookId, null));
    assert.equal(again.error, 'blog.error.BLOG_ALREADY_IMPORTED');

    // Zugang abgelehnt: 401 auf die Liste.
    const inner = wp.fetch;
    wp.fetch = async (url, init) => (/\/posts\b/.test(String(url))
      ? { ok: false, status: 401, headers: { get: () => null }, text: async () => '{}', arrayBuffer: async () => new ArrayBuffer(2) }
      : inner(url, init));
    globalThis.fetch = wp.fetch;
    const denied = await runJob('blog-pull', bookId, id => blogSync.runBlogPullJob(id, bookId, null));
    assert.equal(denied.error, 'blog.error.BLOG_AUTH_FAILED');
  } finally { restore(); }
});

// Fehlalarm-Konflikte: Veroeffentlichen drueben bewegt nur `modified_gmt`.
async function pushedPage(bookId, wp) {
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await contentStore.createPage({
    book_id: bookId, chapter_id: null, name: 'Beitrag', html: '<p>Erste Fassung.</p>',
  }, null);
  const r = await push(bookId, [page.id]);
  assert.equal(r.createdRemote, 1);
  assert.ok(blogs.getLinkByPage(page.id).wp_content_hash, 'Push merkt den Inhalts-Hash');
  return { page, postId: blogs.getLinkByPage(page.id).wp_post_id };
}

test('Nur Status drueben geaendert + lokaler Edit: Pull meldet keinen Konflikt, Push geht durch', async () => {
  const bookId = 9110;
  const wp = makeWpStub();
  const restore = installFetch(wp);
  try {
    const { page, postId } = await pushedPage(bookId, wp);
    wp.edit(postId, { status: 'publish' });
    await tick();
    await contentStore.savePage(page.id, { html: '<p>Lokal weiter.</p>' }, null);

    const r = await pull(bookId);
    assert.equal(r.conflicts, 0);
    assert.equal(r.updated, 0);
    const link = blogs.getLinkByPage(page.id);
    assert.equal(link.conflict_state, null);
    assert.equal(link.wp_status, 'publish');
    assert.equal(link.wp_modified_at, wp.posts[0].modified_gmt, 'Stempel als gesehen uebernommen');
    assert.match((await contentStore.loadPage(page.id)).html, /Lokal weiter/);

    // Wieder nur Status drueben, dann Push: Vorab-Pruefung ohne Konflikt.
    wp.edit(postId, { status: 'private' });
    // Sekundengenauer Stempel: sicher juenger als der eben gesehene.
    wp.posts[0].modified_gmt = new Date(Date.now() + 5000).toISOString().slice(0, 19);
    const r2 = await push(bookId, [page.id]);
    assert.equal(r2.pushed, 1);
    assert.match(wp.posts[0].content.raw, /Lokal weiter/);
  } finally { restore(); }
});

test('Text drueben geaendert + lokaler Edit: Pull und Push melden weiterhin Konflikt', async () => {
  const bookId = 9111;
  const wp = makeWpStub();
  const restore = installFetch(wp);
  try {
    const { page, postId } = await pushedPage(bookId, wp);
    wp.edit(postId, { content: { raw: '<p>In WP geaendert.</p>', rendered: '<p>In WP geaendert.</p>' } });
    await tick();
    await contentStore.savePage(page.id, { html: '<p>Lokal weiter.</p>' }, null);
    const failed = await pushFailing(bookId, [page.id]);
    assert.equal(failed.error, 'blog.error.BLOG_CONFLICT');
    blogs.setConflictState(page.id, null);
    const r = await pull(bookId);
    assert.equal(r.conflicts, 1);
    assert.equal(blogs.getLinkByPage(page.id).conflict_state, 'detected');
  } finally { restore(); }
});

test('Nur Titel drueben geaendert + lokaler Edit: Konflikt (Titel zaehlt zum Inhalt)', async () => {
  const bookId = 9112;
  const wp = makeWpStub();
  const restore = installFetch(wp);
  try {
    const { page, postId } = await pushedPage(bookId, wp);
    wp.edit(postId, { title: { raw: 'Neuer Titel', rendered: 'Neuer Titel' } });
    await tick();
    await contentStore.savePage(page.id, { html: '<p>Lokal weiter.</p>' }, null);
    const r = await pull(bookId);
    assert.equal(r.conflicts, 1);
  } finally { restore(); }
});

// Nachtraeglicher Abgleich: der naechtliche `blog-reconcile` liest jeden
// Beitrag ganz und traegt den Inhalts-Hash nach bzw. uebernimmt einen nur
// bewegten Stempel als gesehen. Altbestand (Links von vor dem Hash) sonst nie.
const reconcile = bookId => run('blog-reconcile', id => blogSync.runBlogReconcileJob(id, bookId, null), bookId);
function dropHash(pageId) {
  const { db } = require('../../db/connection');
  db.prepare('UPDATE blog_page_links SET wp_content_hash = NULL WHERE page_id = ?').run(pageId);
}

test('Abgleich traegt fehlenden Inhalts-Hash nach → Status drueben + lokaler Edit: Push ohne Konflikt', async () => {
  const bookId = 9113;
  const wp = makeWpStub();
  const restore = installFetch(wp);
  try {
    const { page, postId } = await pushedPage(bookId, wp);
    dropHash(page.id);
    const seenStamp = blogs.getLinkByPage(page.id).wp_modified_at;

    await reconcile(bookId);
    const link = blogs.getLinkByPage(page.id);
    assert.ok(link.wp_content_hash, 'Hash nachgetragen');
    assert.equal(link.wp_modified_at, seenStamp, 'Stempel unveraendert');

    wp.edit(postId, { status: 'publish' });
    await tick();
    await contentStore.savePage(page.id, { html: '<p>Lokal weiter.</p>' }, null);
    const r = await push(bookId, [page.id]);
    assert.equal(r.pushed, 1);
    assert.match(wp.posts[0].content.raw, /Lokal weiter/);
  } finally { restore(); }
});

test('Abgleich: nur Status drueben → Stempel als gesehen, Sync-Punkt bleibt', async () => {
  const bookId = 9114;
  const wp = makeWpStub();
  const restore = installFetch(wp);
  try {
    const { page, postId } = await pushedPage(bookId, wp);
    const before = blogs.getLinkByPage(page.id);
    wp.edit(postId, { status: 'publish' });

    await reconcile(bookId);
    const link = blogs.getLinkByPage(page.id);
    assert.equal(link.wp_modified_at, wp.posts[0].modified_gmt, 'Stempel uebernommen');
    assert.equal(link.wp_status, 'publish');
    assert.equal(link.wp_content_hash, before.wp_content_hash);
    assert.equal(link.last_pushed_at, before.last_pushed_at, 'Sync-Punkt unveraendert');
    assert.equal(link.last_pulled_at, before.last_pulled_at);
  } finally { restore(); }
});

test('Abgleich: Text drueben geaendert → weder Hash noch Stempel, Push meldet Konflikt', async () => {
  const bookId = 9115;
  const wp = makeWpStub();
  const restore = installFetch(wp);
  try {
    const { page, postId } = await pushedPage(bookId, wp);
    const withHash = blogs.getLinkByPage(page.id);
    wp.edit(postId, { content: { raw: '<p>In WP geaendert.</p>', rendered: '<p>In WP geaendert.</p>' } });
    await reconcile(bookId);
    assert.equal(blogs.getLinkByPage(page.id).wp_modified_at, withHash.wp_modified_at, 'mit Hash: Stempel bleibt');

    // Altbestand ohne Hash, Stempel drueben juenger: nichts nachtragen.
    dropHash(page.id);
    await reconcile(bookId);
    const link = blogs.getLinkByPage(page.id);
    assert.equal(link.wp_content_hash, null, 'kein Hash auf ungesehenem Stand');
    assert.equal(link.wp_modified_at, withHash.wp_modified_at);

    await tick();
    await contentStore.savePage(page.id, { html: '<p>Lokal weiter.</p>' }, null);
    const failed = await pushFailing(bookId, [page.id]);
    assert.equal(failed.error, 'blog.error.BLOG_CONFLICT');
  } finally { restore(); }
});
