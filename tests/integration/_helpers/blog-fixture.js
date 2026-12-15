'use strict';
// Gerüst der Blog-Sync-Tests (WordPress + HubSpot): ein Buch vom Typ «blog»
// samt Verbindung, Sync-Jobs direkt ausgeführt (ohne Queue) und ein bereits
// verlinkter Abschnitt.
//
//   const connId = seedWpBlog(9101);                         // Buch + WP-Verbindung
//   const page = await linkedPage(9101, connId, 31);         // Abschnitt ↔ Post 31
//   const job = await runJob('blog-push', 9101,
//     (id) => blogSync.runBlogPushJob(id, 9101, null, [page.id]));
//   assert.equal(job.status, 'done', JSON.stringify(job.error));
//
// Erst nach bootstrap() aufrufen: die Module binden sich beim ersten require
// an die Test-DB.

// Sync-Punkt der Fixtures (WP-`modified_gmt`-Format, ohne Zone).
const WP_STAMP = '2026-04-01T10:00:00';

/** Buch (idempotent) + book_settings mit `buchtyp`. */
function seedBlogBook(bookId, { name = `Blog-Test-${bookId}`, buchtyp = 'blog' } = {}) {
  const { db } = require('../../../db/connection');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(book_id) DO UPDATE SET name=excluded.name
  `).run(bookId, name, now, now);
  require('../../../db/schema').saveBookSettings(bookId, {
    language: 'de', region: 'CH', buchtyp, buch_kontext: null, erzaehlperspektive: null,
    erzaehlzeit: null, is_finished: 0, allow_lektor_book_chat: 0,
  });
}

/** Blog-Buch + WordPress-Verbindung auf den Mock-Host `wp.test`; liefert die connId. */
function seedWpBlog(bookId, opts) {
  seedBlogBook(bookId, opts);
  const blogs = require('../../../db/blogs');
  blogs.upsertConnection({ bookId, baseUrl: 'https://wp.test', username: 'editor', password: 'pw', defaultStatus: 'draft' });
  return blogs.getConnection(bookId).id;
}

/** Blog-Buch + HubSpot-Verbindung (Mock-HubSpot: _helpers/mock-hubspot.js). */
function seedHubspotBlog(bookId, opts) {
  seedBlogBook(bookId, opts);
  require('../../../db/hubspot').upsertConnection({ bookId, token: 'pat-x', blogId: '555', authorId: '111' });
}

/** Job als «running» eintragen, ohne ihn zu starten. bookId als String wie
 *  bei createJob — activeBookJob vergleicht so. */
function registerJob(type, bookId, { userEmail = null } = {}) {
  const { jobs, runningJobs } = require('../../../routes/jobs/shared');
  const jobId = `test-${type}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  jobs.set(jobId, { id: jobId, type, bookId: String(bookId), userEmail, status: 'running', progress: 0, createdAt: Date.now() });
  runningJobs.set(jobId, { type, bookId });
  return jobId;
}

/** Job eintragen, `fn(jobId)` direkt ausführen, Job-Eintrag (status/result/error) zurück. */
async function runJob(type, bookId, fn, opts) {
  const jobId = registerJob(type, bookId, opts);
  await fn(jobId);
  return require('../../../routes/jobs/shared').jobs.get(jobId);
}

/** WP-Post im Format der REST-API (context=edit). */
function wpPost(id, { content = '<p>Text.</p>', title = `Post ${id}`, ...extra } = {}) {
  return {
    id, title: { rendered: title, raw: title },
    content: { rendered: content, raw: content },
    status: 'publish', slug: `post-${id}`, modified_gmt: WP_STAMP, date_gmt: WP_STAMP, ...extra,
  };
}

/** Abschnitt, der mit WP-Post `wpPostId` verlinkt ist; Pull und Push stehen auf WP_STAMP. */
async function linkedPage(bookId, connId, wpPostId, { name = `Seite ${wpPostId}`, html = '<p>Text.</p>' } = {}) {
  const page = await require('../../../lib/content-store').createPage({ book_id: bookId, chapter_id: null, name, html }, null);
  require('../../../db/blogs').upsertLink({
    pageId: page.id, blogId: connId, wpPostId, wpModifiedAt: WP_STAMP,
    wpStatus: 'publish', lastPulledAt: WP_STAMP, lastPushedAt: WP_STAMP,
  });
  return page;
}

/** Tabellen, die blog-Tests zwischen den Fällen leeren (zusätzlich zu dbSeed.reset). */
function resetBlogTables() {
  const { db } = require('../../../db/connection');
  db.prepare('DELETE FROM sync_media_cache').run();
  db.prepare('DELETE FROM blog_page_links').run();
  db.prepare('DELETE FROM blog_connections').run();
}

module.exports = {
  WP_STAMP, seedBlogBook, seedWpBlog, seedHubspotBlog, registerJob, runJob, wpPost, linkedPage, resetBlogTables,
};
