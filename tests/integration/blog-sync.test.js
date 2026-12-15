'use strict';
// Integration test for routes/jobs/blog-sync.js — exercises the three jobs
// (import, pull, push) against an in-process Mock-WP. Mock is wired by
// monkey-patching globalThis.fetch with a tiny route table that mimics the
// WP REST API surface lib/wp-client.js touches. Verifies the LWW merge,
// initial-import gating, and conflict-state detection at the Job-Queue level.

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
// Mock-WP laeuft ueber gestubbtes globalThis.fetch mit Reserved-TLD-Host
// (wp.test) — DNS-Aufloesung im SSRF-Guard ueberspringen (Literal-Block bleibt).
process.env.SSRF_SKIP_DNS_CHECK = '1';

const { bootstrap } = require('./_helpers/setup');
const { makeWpStub, installFetch } = require('./_helpers/mock-wp');
const { seedWpBlog, runJob, resetBlogTables } = require('./_helpers/blog-fixture');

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

test('Initial-Import: holt alle Posts und legt Pages an', async () => {
  const bookId = 9001;
  seedWpBlog(bookId);

  const wp = makeWpStub({
    posts: [
      {
        id: 11, title: { rendered: 'Post Eins', raw: 'Post Eins' },
        content: {
          rendered: '<!-- wp:paragraph --><p>Hallo Welt.</p><!-- /wp:paragraph -->',
          raw: '<!-- wp:paragraph --><p>Hallo Welt.</p><!-- /wp:paragraph -->',
        },
        status: 'publish', slug: 'post-eins',
        modified_gmt: '2026-04-01T10:00:00', date_gmt: '2026-04-01T10:00:00',
      },
      {
        id: 12, title: { rendered: 'Post Zwei', raw: 'Post Zwei' },
        content: { rendered: '<p>Zweiter Eintrag.</p>', raw: '<p>Zweiter Eintrag.</p>' },
        status: 'draft', slug: 'post-zwei',
        modified_gmt: '2026-04-02T10:00:00', date_gmt: '2026-04-02T10:00:00',
      },
    ],
  });
  const restore = installFetch(wp);
  try {
    const job = await runJob('blog-import', bookId,
      (id) => blogSync.runBlogImportJob(id, bookId, 'tester@test.dev'), { userEmail: 'tester@test.dev' });
    assert.equal(job.status, 'done', job.error || '');
    assert.equal(job.result.imported, 2);

    const conn = blogs.getConnectionPublic(bookId);
    assert.ok(conn.initialImportDoneAt, 'initialImportDoneAt set');

    const links = blogs.listLinksForBlog(blogs.getConnection(bookId).id);
    assert.equal(links.length, 2);

    const pages = await contentStore.listPages(bookId, null);
    assert.equal(pages.length, 2);
    const firstLink = links.find(l => l.wp_post_id === 11);
    const firstPage = await contentStore.loadPage(firstLink.page_id);
    const firstHtml = firstPage.html || firstPage.body_html;
    assert.match(firstHtml, /Hallo Welt/);
    assert.doesNotMatch(firstHtml, /wp:paragraph/);

    // Post-Titel auch in der Titel-Werkstatt; Seitenname behaelt das Datum.
    const { getHeadline, headlineUpdatedAt } = require('../../db/headline');
    assert.equal(getHeadline(firstLink.page_id)?.titel, 'Post Eins');
    assert.match(firstPage.name || firstPage.page_name, /^2026-04-01: Post Eins$/);
    // Stempel nicht ueber dem Sync-Punkt → Status direkt nach Import „synced".
    for (const l of links) {
      assert.ok(headlineUpdatedAt(l.page_id) <= l.last_pulled_at, 'headline.updated_at <= last_pulled_at');
    }
  } finally {
    restore();
  }
});

test('Initial-Import: zweiter Lauf failed mit BLOG_ALREADY_IMPORTED', async () => {
  const bookId = 9002;
  blogs.markInitialImportDone(seedWpBlog(bookId));

  const restore = installFetch(makeWpStub({ posts: [] }));
  try {
    const job = await runJob('blog-import', bookId, (id) => blogSync.runBlogImportJob(id, bookId, null));
    assert.equal(job.status, 'error');
    assert.match(JSON.stringify(job.error || ''), /BLOG_ALREADY_IMPORTED/);
  } finally {
    restore();
  }
});

test('Push: lokal editierte Seite wird zu WP gepusht (Update)', async () => {
  const bookId = 9003;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);

  // Seed-Page + Link. Page-Name in App weicht vom WP-Titel ab: eine
  // Umbenennung in der App muss beim Update-Push in WordPress ankommen.
  const page = await contentStore.createPage({
    book_id: bookId, chapter_id: null, name: 'App-Name',
    html: '<h2>Update</h2><p>Geänderter Text.</p>',
  }, null);
  blogs.upsertLink({
    pageId: page.id, blogId: connId,
    wpPostId: 11, wpModifiedAt: '2026-04-01T10:00:00',
    wpStatus: 'publish', wpSlug: 'pushable',
    lastPulledAt: '2026-04-01T10:00:00',
    lastPushedAt: '2026-04-01T10:00:00',
  });

  const wp = makeWpStub({
    posts: [{
      id: 11, title: { rendered: 'WP-Original', raw: 'WP-Original' },
      content: { rendered: '<p>alt</p>', raw: '<p>alt</p>' },
      status: 'publish', slug: 'pushable',
      modified_gmt: '2026-04-01T10:00:00', date_gmt: '2026-04-01T10:00:00',
    }],
  });
  const restore = installFetch(wp);
  try {
    const job = await runJob('blog-push', bookId, (id) => blogSync.runBlogPushJob(id, bookId, null, [page.id]));
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    assert.equal(job.result.pushed, 1);

    const updatedRemote = wp.posts.find(p => p.id === 11);
    assert.match(updatedRemote.content.raw, /wp:heading/);
    assert.match(updatedRemote.content.raw, /Geänderter Text/);
    assert.equal(updatedRemote.title.raw, 'App-Name', 'Update-Push traegt den Seitennamen als Titel');
  } finally {
    restore();
  }
});

// Push (Create) einer noch unverlinkten Seite: WordPress bekommt den Titel
// OHNE Datums-Praefix (der ist app-intern), lokal wird der Praefix auf heute
// gesetzt bzw. gebumpt. `renamed` liefert die lokale Umbenennung fuer den
// Frontend-Refresh.
test('Push (Create): Datums-Praefix lokal auf heute, WP-Titel ohne Datum', async (t) => {
  const { localIsoDate } = require('../../lib/local-date');
  const today = localIsoDate();
  const cases = [
    { label: 'neuer Titel bekommt Prefix', bookId: 9005, name: 'Neuer App-Titel',
      wpTitle: 'Neuer App-Titel', local: `${today}: Neuer App-Titel`, checkRenamed: true },
    { label: 'leerer Titel wird zum Datum', bookId: 9008, name: '   ',
      wpTitle: '', local: today },
    { label: 'altes Datum wird auf heute gebumpt', bookId: 9006, name: '2020-01-01: Mein Eintrag',
      wpTitle: 'Mein Eintrag', local: `${today}: Mein Eintrag` },
    { label: 'Titel ohne Datum bekommt Prefix', bookId: 9007, name: 'Kein Datum hier',
      wpTitle: 'Kein Datum hier', local: `${today}: Kein Datum hier` },
  ];
  for (const c of cases) {
    await t.test(c.label, async () => {
      blogs.markInitialImportDone(seedWpBlog(c.bookId));
      // Page ohne Link → noch nicht in WP
      const page = await contentStore.createPage({
        book_id: c.bookId, chapter_id: null, name: c.name, html: '<p>Inhalt.</p>',
      }, null);

      const wp = makeWpStub({ posts: [] });
      const restore = installFetch(wp);
      try {
        const job = await runJob('blog-push', c.bookId, (id) => blogSync.runBlogPushJob(id, c.bookId, null, [page.id]));
        assert.equal(job.status, 'done', `${c.label}: ${JSON.stringify(job.error)}`);
        assert.equal(job.result.createdRemote, 1, c.label);
        assert.equal(wp.posts.length, 1, `${c.label}: WP-Post angelegt`);
        assert.equal(wp.posts[0].title.raw, c.wpTitle, `${c.label}: WP-Titel ohne Datum`);
        const reloaded = await contentStore.loadPage(page.id);
        assert.equal(reloaded.name, c.local, `${c.label}: lokaler page_name`);
        if (c.checkRenamed) {
          assert.deepEqual(job.result.renamed, [{ pageId: page.id, name: c.local }], `${c.label}: renamed`);
        }
      } finally {
        restore();
      }
    });
  }
});

test('Pull: erkennt Konflikt wenn beide Seiten nach last_pulled_at neu', async () => {
  const bookId = 9004;
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);

  const page = await contentStore.createPage({
    book_id: bookId, chapter_id: null, name: 'Konflikt',
    html: '<p>App-Edit nach Pull.</p>',
  }, null);
  // Link sagt: zuletzt gepullt am 2026-04-01; WP-modified war 2026-04-01.
  blogs.upsertLink({
    pageId: page.id, blogId: connId,
    wpPostId: 21, wpModifiedAt: '2026-04-01T00:00:00',
    wpStatus: 'publish', wpSlug: 'konflikt',
    lastPulledAt: '2026-04-01T00:00:00',
  });

  // WP-Stub liefert neueren modified_gmt → konkurrierende Änderung.
  const wp = makeWpStub({
    posts: [{
      id: 21, title: { rendered: 'Konflikt', raw: 'Konflikt' },
      content: { rendered: '<p>WP-Edit nach Pull.</p>', raw: '<p>WP-Edit nach Pull.</p>' },
      status: 'publish', slug: 'konflikt',
      modified_gmt: '2026-05-01T00:00:00', date_gmt: '2026-04-01T00:00:00',
    }],
  });
  const restore = installFetch(wp);
  try {
    const job = await runJob('blog-pull', bookId, (id) => blogSync.runBlogPullJob(id, bookId, null));
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    assert.equal(job.result.conflicts, 1);

    const link = blogs.getLinkByPage(page.id);
    assert.equal(link.conflict_state, 'detected');
  } finally {
    restore();
  }
});

// ── Papierkorb: WordPress liefert den Post mit context=edit weiter aus ───────

async function trashedSetup(bookId) {
  const connId = seedWpBlog(bookId);
  blogs.markInitialImportDone(connId);
  const page = await contentStore.createPage({
    book_id: bookId, chapter_id: null, name: 'Weg', html: '<p>Text.</p>',
  }, null);
  blogs.upsertLink({
    pageId: page.id, blogId: connId,
    wpPostId: 21, wpModifiedAt: '2026-04-01T10:00:00',
    wpStatus: 'publish', lastPulledAt: '2026-04-01T10:00:00',
  });
  const wp = makeWpStub({
    posts: [{
      id: 21, title: { rendered: 'Weg', raw: 'Weg' },
      content: { rendered: '<p>alt</p>', raw: '<p>alt</p>' },
      status: 'trash', slug: 'weg',
      modified_gmt: '2026-04-01T10:00:00', date_gmt: '2026-04-01T10:00:00',
    }],
  });
  return { page, wp };
}

test('Push: Post im Papierkorb → Link weg, BLOG_REMOTE_GONE, kein Update auf den Papierkorb-Post', async () => {
  const { page, wp } = await trashedSetup(9010);
  const restore = installFetch(wp);
  try {
    const job = await runJob('blog-push', 9010, (id) => blogSync.runBlogPushJob(id, 9010, null, [page.id]));
    assert.equal(job.status, 'error');
    assert.match(String(job.error || ''), /BLOG_REMOTE_GONE/);
    assert.equal(blogs.getLinkByPage(page.id), null);
    assert.equal(wp.posts.find(p => p.id === 21).content.raw, '<p>alt</p>');
  } finally {
    restore();
  }
});

test('Abgleich: Post im Papierkorb gilt als verwaist', async () => {
  const { page, wp } = await trashedSetup(9011);
  const restore = installFetch(wp);
  try {
    const job = await runJob('blog-reconcile', 9011, (id) => blogSync.runBlogReconcileJob(id, 9011, null));
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    assert.equal(job.result.removed, 1);
    assert.equal(blogs.getLinkByPage(page.id), null);
  } finally {
    restore();
  }
});
