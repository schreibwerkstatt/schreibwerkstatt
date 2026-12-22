'use strict';
// Integration: HubSpot-Initial-Import + Push-Job gegen Mock-HubSpot.
// Buchtyp 'blog' Pflicht; sonst HUBSPOT_REQUIRES_BLOG_TYPE.

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-1234567890abcdef';

const { bootstrap, waitForJob } = require('./_helpers/setup');
const { makeMock } = require('./_helpers/mock-hubspot');
const { seedBlogBook, seedHubspotBlog } = require('./_helpers/blog-fixture');

let ctx;
let mock;
let hubspot;
let hubspotSync;

test.before(() => {
  ctx = bootstrap();
  hubspot = require('../../db/hubspot');
  hubspotSync = require('../../routes/jobs/hubspot-sync');
});
test.after(() => { ctx.cleanup(); });

test.beforeEach(() => {
  ctx.dbSeed.reset();
  mock = makeMock();
});
test.afterEach(() => { mock.restore(); });

test('hubspot-import: zwei PUBLISHED-Posts → Pages + Jahres-Kapitel + Link-Eintraege', async () => {
  const BOOK_ID = 70;
  seedHubspotBlog(BOOK_ID);
  // Newest-first geliefert (HubSpot-Default) — Import muss aufsteigend sortieren.
  mock.state.posts = [
    {
      id: '1002', htmlTitle: 'Zweiter Beitrag | Mein Blog', name: 'Zweiter Beitrag',
      publishDate: '2025-01-02T10:00:00.000Z', state: 'PUBLISHED',
      postBody: '<p>Mehr Text</p>',
    },
    {
      id: '1001', htmlTitle: 'Erster Beitrag', name: 'Erster Beitrag',
      publishDate: '2024-03-15T10:00:00.000Z', state: 'PUBLISHED',
      postBody: '<p>Hallo Welt</p><img src="https://x/foo.png">',
    },
  ];

  const jobId = ctx.shared.createJob('hubspot-import', BOOK_ID, 'tester@test.dev', 'job.label.hubspotImport');
  ctx.shared.enqueueJob(jobId, () => hubspotSync.runHubspotImportJob(jobId, BOOK_ID, 'tester@test.dev'));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 6000 });
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(job.result.imported, 2);

  const conn = hubspot.getConnection(BOOK_ID);
  assert.match(conn.initialImportDoneAt, /^\d{4}-/);

  const pages = ctx.dbSchema.db.prepare('SELECT page_id, page_name, chapter_id FROM pages WHERE book_id = ?').all(BOOK_ID);
  assert.equal(pages.length, 2);
  const names = pages.map(p => p.page_name).sort();
  assert.match(names[0], /^2024-03-15:/);
  // Titel aus `name`, nicht aus dem SEO-Titel `htmlTitle` (« | Blogname»).
  assert.equal(names[1], '2025-01-02: Zweiter Beitrag');

  const chapters = ctx.dbSchema.db.prepare('SELECT chapter_name FROM chapters WHERE book_id = ?').all(BOOK_ID);
  const chNames = chapters.map(c => c.chapter_name).sort();
  assert.deepEqual(chNames, ['2024', '2025']);

  // Reihenfolge: trotz newest-first-Lieferung landen Kapitel + Seiten in
  // Anlage-(=chronologischer)-Reihenfolge (page_id/chapter_id aufsteigend).
  const chOrder = ctx.dbSchema.db.prepare('SELECT chapter_name FROM chapters WHERE book_id = ? ORDER BY chapter_id').all(BOOK_ID);
  assert.deepEqual(chOrder.map(c => c.chapter_name), ['2024', '2025']);
  const pageOrder = ctx.dbSchema.db.prepare('SELECT page_name FROM pages WHERE book_id = ? ORDER BY page_id').all(BOOK_ID);
  assert.match(pageOrder[0].page_name, /^2024-03-15:/);
  assert.match(pageOrder[1].page_name, /^2025-01-02:/);

  // Bild bleibt als Abbildung stehen. Nicht ladbar (kein Netz im Test) →
  // Original-Adresse, damit ein Push es nicht loescht (lib/sync/image-mirror.js).
  const body = ctx.dbSchema.db.prepare('SELECT body_html FROM pages WHERE page_id = ?').get(pages[0].page_id);
  assert.match(body.body_html, /<figure[^>]*><img src="https:\/\/x\/foo\.png"/);

  // Link-Eintraege existieren.
  const links = hubspot.listLinksForConnection(conn.id);
  assert.equal(links.length, 2);

  // Import setzt last_pushed_at als Sync-Baseline auf den Anlage-Zeitpunkt der
  // Page → Status direkt nach Import ist 'synced', nicht 'push-needed'.
  for (const link of links) {
    assert.ok(link.last_pushed_at, 'last_pushed_at muss nach Import gesetzt sein');
    const page = ctx.dbSchema.db.prepare('SELECT updated_at FROM pages WHERE page_id = ?').get(link.page_id);
    assert.ok(page.updated_at <= link.last_pushed_at, 'page.updated_at darf nicht ueber der Baseline liegen');
    // Der Post-Titel steht auch in der Titel-Werkstatt; ihr Stempel liegt nicht
    // ueber der Baseline (sonst „push-needed" direkt nach dem Import).
    const hlAt = require('../../db/headline').headlineUpdatedAt(link.page_id);
    assert.ok(hlAt && hlAt <= link.last_pushed_at, 'headline.updated_at darf nicht ueber der Baseline liegen');
  }
  const { getHeadline } = require('../../db/headline');
  const titles = pages.map(p => getHeadline(p.page_id)?.titel).sort();
  assert.deepEqual(titles, ['Erster Beitrag', 'Zweiter Beitrag'], 'Import uebernimmt den Titel in die Titel-Werkstatt');
});

test('hubspot-import: zweiter Import holt nur neue Posts nach, keine Dubletten', async () => {
  const BOOK_ID = 71;
  seedHubspotBlog(BOOK_ID);
  const post = (id, name, day) => ({
    id, name, htmlTitle: name, publishDate: `${day}T10:00:00.000Z`, state: 'PUBLISHED',
    blogAuthorId: '111', postBody: `<p>${name}</p>`,
  });
  mock.state.posts = [post('2001', 'Alt', '2025-05-01')];
  const run = async () => {
    const jobId = ctx.shared.createJob('hubspot-import', BOOK_ID, 'tester@test.dev', 'job.label.hubspotImport');
    ctx.shared.enqueueJob(jobId, () => hubspotSync.runHubspotImportJob(jobId, BOOK_ID, 'tester@test.dev'));
    return waitForJob(ctx.shared, jobId, { timeoutMs: 6000 });
  };
  assert.equal((await run()).status, 'done');
  mock.state.posts = [post('2002', 'Neu', '2025-07-01'), post('2001', 'Alt', '2025-05-01')];
  const job = await run();
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  const links = hubspot.listLinksForConnection(hubspot.getConnection(BOOK_ID).id);
  assert.deepEqual(links.map(l => l.hubspot_post_id).sort(), ['2001', '2002']);
  const pages = ctx.dbSchema.db.prepare('SELECT COUNT(*) AS n FROM pages WHERE book_id = ?').get(BOOK_ID);
  assert.equal(pages.n, 2, 'der zweite Import legt nur den neuen Post an');
});

test('hubspot-push: Erst-Push erstellt Draft + Link; Re-Push aktualisiert den Buffer (PATCH /draft)', async () => {
  const BOOK_ID = 72;
  seedHubspotBlog(BOOK_ID);

  const contentStore = require('../../lib/content-store');
  const page = await contentStore.createPage(
    { book_id: BOOK_ID, name: 'Mein Eintrag', html: '<p>Inhalt</p>' },
    null,
  );

  const jobId = ctx.shared.createJob('hubspot-push', BOOK_ID, 'tester@test.dev', 'job.label.hubspotPushCount', { count: 1 });
  ctx.shared.enqueueJob(jobId, () => hubspotSync.runHubspotPushJob(jobId, BOOK_ID, 'tester@test.dev', [page.id]));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 4000 });
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(job.result.createdRemote, 1);
  assert.equal(mock.state.created.length, 1);
  assert.equal(mock.state.created[0].state, 'DRAFT');
  assert.equal(mock.state.created[0].contentGroupId, '555');
  assert.equal(mock.state.created[0].blogAuthorId, '111');
  assert.equal(mock.state.created[0].authorName, 'Autor Eins');

  const link = hubspot.getLinkByPage(page.id);
  assert.ok(link);
  assert.equal(link.hubspot_state, 'DRAFT');
  const firstPostId = link.hubspot_post_id;
  const firstPushedAt = link.last_pushed_at;
  assert.ok(firstPushedAt);
  assert.equal(link.hubspot_updated_at, mock.state.created[0].updated, 'Draft-Stempel fuer die Vorab-Pruefung');

  // Page lokal ändern → Re-Push aktualisiert den Buffer via PATCH …/draft.
  await new Promise(r => setTimeout(r, 30)); // sicherstellen, dass updated_at > last_pushed_at
  await contentStore.savePage(page.id, { html: '<p>Geänderter Inhalt</p>' }, null);

  const jobId2 = ctx.shared.createJob('hubspot-push', BOOK_ID, 'tester@test.dev', 'job.label.hubspotPushCount', { count: 1 });
  ctx.shared.enqueueJob(jobId2, () => hubspotSync.runHubspotPushJob(jobId2, BOOK_ID, 'tester@test.dev', [page.id]));
  const job2 = await waitForJob(ctx.shared, jobId2, { timeoutMs: 4000 });
  assert.equal(job2.status, 'done', `got ${job2.status}: ${job2.error || ''}`);
  assert.equal(job2.result.pushed, 1);
  assert.equal(job2.result.errors.length, 0);
  // Kein zweiter create — PATCH statt POST.
  assert.equal(mock.state.created.length, 1);
  assert.equal(mock.state.updated.length, 1);
  assert.equal(mock.state.updated[0].id, firstPostId);
  assert.match(mock.state.updated[0].postBody, /Geänderter/);

  // Link bleibt auf derselben Post-ID, last_pushed_at wurde aktualisiert.
  const link2 = hubspot.getLinkByPage(page.id);
  assert.equal(link2.hubspot_post_id, firstPostId);
  assert.notEqual(link2.last_pushed_at, firstPushedAt);
});

test('hubspot-push: Buchtyp != blog → HUBSPOT_REQUIRES_BLOG_TYPE', async () => {
  const BOOK_ID = 73;
  seedBlogBook(BOOK_ID, { buchtyp: 'roman' });

  const jobId = ctx.shared.createJob('hubspot-push', BOOK_ID, 'tester@test.dev', 'job.label.hubspotPushCount', { count: 1 });
  ctx.shared.enqueueJob(jobId, () => hubspotSync.runHubspotPushJob(jobId, BOOK_ID, 'tester@test.dev', [1]));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 4000 });
  assert.equal(job.status, 'error');
  assert.match(String(job.error || ''), /HUBSPOT_REQUIRES_BLOG_TYPE/);
});

test('hubspot-push: Titel ohne Datums-Praefix, Titel-Werkstatt gewinnt, Lead + Teaser gehen mit', async () => {
  const BOOK_ID = 74;
  seedHubspotBlog(BOOK_ID);
  const contentStore = require('../../lib/content-store');
  const headline = require('../../db/headline');

  const plain = await contentStore.createPage(
    { book_id: BOOK_ID, name: '2025-01-02: Nur Seitenname', html: '<p>A</p>' }, null);
  const withHl = await contentStore.createPage(
    { book_id: BOOK_ID, name: '2025-01-03: Arbeitstitel', html: '<p>B</p>' }, null);
  headline.setHeadline(withHl.id, BOOK_ID, { titel: 'Die Schlagzeile', lead: 'Der Lead.', teaser: 'A & B' });

  const jobId = ctx.shared.createJob('hubspot-push', BOOK_ID, 'tester@test.dev', 'job.label.hubspotPushCount', { count: 2 });
  ctx.shared.enqueueJob(jobId, () => hubspotSync.runHubspotPushJob(jobId, BOOK_ID, 'tester@test.dev', [plain.id, withHl.id]));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 4000 });
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);

  const [p1, p2] = mock.state.created.slice(-2);
  assert.equal(p1.name, 'Nur Seitenname');
  assert.equal(p1.htmlTitle, 'Nur Seitenname');
  assert.equal(p1.postSummary, undefined);
  assert.equal(p2.name, 'Die Schlagzeile');
  assert.equal(p2.htmlTitle, 'Die Schlagzeile');
  assert.equal(p2.postSummary, 'A &amp; B');
  assert.match(p2.postBody, /^<p class="ms-head__lead"><em>Der Lead\.<\/em><\/p>/);
});

// ── Gemeinsamer Sync-Kern: Vorab-Pruefung, Remote weg, Abgleich, Bilder ──────

async function pushJob(bookId, pageIds) {
  const jobId = ctx.shared.createJob('hubspot-push', bookId, 'tester@test.dev', 'job.label.hubspotPushCount', { count: pageIds.length });
  ctx.shared.enqueueJob(jobId, () => hubspotSync.runHubspotPushJob(jobId, bookId, 'tester@test.dev', pageIds));
  return waitForJob(ctx.shared, jobId, { timeoutMs: 4000 });
}

async function pushedPage(bookId, html = '<p>Inhalt</p>') {
  seedHubspotBlog(bookId);
  const contentStore = require('../../lib/content-store');
  const page = await contentStore.createPage({ book_id: bookId, name: 'Eintrag', html }, null);
  const first = await pushJob(bookId, [page.id]);
  assert.equal(first.status, 'done', `got ${first.status}: ${first.error || ''}`);
  return { page, postId: hubspot.getLinkByPage(page.id).hubspot_post_id, contentStore };
}

test('hubspot-push: Draft in HubSpot geaendert → Konflikt, Buffer bleibt unangetastet', async () => {
  const BOOK_ID = 75;
  const { page, postId, contentStore } = await pushedPage(BOOK_ID);
  mock.editDraft(postId, { postBody: '<p>In HubSpot ergaenzt</p>' });
  await contentStore.savePage(page.id, { html: '<p>Lokal geaendert</p>' }, null);

  const job = await pushJob(BOOK_ID, [page.id]);
  assert.equal(job.status, 'error');
  assert.match(String(job.error || ''), /HUBSPOT_CONFLICT/);
  assert.equal(mock.state.updated.length, 0, 'kein PATCH auf den geaenderten Draft');
  assert.equal(hubspot.getLinkByPage(page.id).conflict_state, 'detected');

  // Erneuter Push bleibt gesperrt, bis der Konflikt geloest ist.
  const again = await pushJob(BOOK_ID, [page.id]);
  assert.equal(again.status, 'error');
  assert.equal(mock.state.updated.length, 0);

  // „App behalten": der gesehene Draft-Stand gilt als bekannt → Push geht durch.
  hubspot.markConflictResolvedApp(page.id, mock.state.drafts[postId].updated);
  const resolved = await pushJob(BOOK_ID, [page.id]);
  assert.equal(resolved.status, 'done', `got ${resolved.status}: ${resolved.error || ''}`);
  assert.equal(mock.state.updated.length, 1);
  assert.match(mock.state.updated[0].postBody, /Lokal geaendert/);
  assert.equal(hubspot.getLinkByPage(page.id).conflict_state, null);
});

test('hubspot-push: Post drueben geloescht → Link weg, HUBSPOT_REMOTE_GONE, kein stiller Neuanlage-Post', async () => {
  const BOOK_ID = 76;
  const { page, postId, contentStore } = await pushedPage(BOOK_ID);
  mock.deletePost(postId);
  await contentStore.savePage(page.id, { html: '<p>Neu</p>' }, null);

  const job = await pushJob(BOOK_ID, [page.id]);
  assert.equal(job.status, 'error');
  assert.match(String(job.error || ''), /HUBSPOT_REMOTE_GONE/);
  assert.equal(hubspot.getLinkByPage(page.id), null);
  assert.equal(mock.state.created.length, 1, 'kein zweiter Post ohne erneuten Push');

  // Der naechste Push legt bewusst einen neuen Entwurf an.
  const again = await pushJob(BOOK_ID, [page.id]);
  assert.equal(again.status, 'done');
  assert.equal(again.result.createdRemote, 1);
  assert.equal(mock.state.created.length, 2);
});

test('hubspot-reconcile: zieht Status/URL nach, entfernt geloeschte Posts', async () => {
  const BOOK_ID = 77;
  const { page, postId, contentStore } = await pushedPage(BOOK_ID);
  const other = await contentStore.createPage({ book_id: BOOK_ID, name: 'Zweiter', html: '<p>z</p>' }, null);
  assert.equal((await pushJob(BOOK_ID, [other.id])).status, 'done');
  const otherPost = hubspot.getLinkByPage(other.id).hubspot_post_id;

  mock.publish(postId);
  mock.deletePost(otherPost);

  const jobId = ctx.shared.createJob('hubspot-reconcile', BOOK_ID, 'tester@test.dev', 'job.label.hubspotReconcile');
  ctx.shared.enqueueJob(jobId, () => hubspotSync.runHubspotReconcileJob(jobId, BOOK_ID, 'tester@test.dev'));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 4000 });
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(job.result.removed, 1);

  const link = hubspot.getLinkByPage(page.id);
  assert.equal(link.hubspot_state, 'PUBLISHED');
  assert.equal(link.hubspot_url, `https://blog.example.com/p/${postId}`);
  assert.equal(hubspot.getLinkByPage(other.id), null);
});

test('hubspot-push: Bilder gehen in den File-Manager, Tabelle bleibt Tabelle', async () => {
  const BOOK_ID = 78;
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
  await pushedPage(BOOK_ID,
    `<figure><img src="data:image/png;base64,${png}" alt="Bild"><figcaption>Cap</figcaption></figure>`
    + '<table><thead><tr><th scope="col">A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>');
  assert.equal(mock.state.files.length, 1);
  assert.equal(mock.state.files[0].folderPath, '/schreibwerkstatt');
  const body = mock.state.created[0].postBody;
  assert.match(body, /<figure><img src="https:\/\/f\.hubspotusercontent-eu1\.net\/hubfs\/4242\/[^"]+" alt="Bild"><figcaption>Cap<\/figcaption><\/figure>/);
  assert.match(body, /<table><thead><tr><th scope="col">A<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><\/tr><\/tbody><\/table>/);
});

test('hubspot-push: nicht hochladbares Bild fehlt im Post und kommt als Toast-Warnung zurueck', async () => {
  const BOOK_ID = 80;
  seedHubspotBlog(BOOK_ID);
  const contentStore = require('../../lib/content-store');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
  const page = await contentStore.createPage({
    book_id: BOOK_ID, name: 'Mit Fotos',
    html: `<p>Text</p><figure><img src="data:image/heic;base64,AAAA" alt="iPhone"></figure>`
      + `<figure><img src="data:image/png;base64,${png}" alt="ok"></figure>`,
  }, null);
  const filesBefore = mock.state.files.length;
  const job = await pushJob(BOOK_ID, [page.id]);
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(mock.state.files.length - filesBefore, 1, 'nur das PNG geht in den File-Manager');
  assert.equal(job.result.imagesUploaded, 1);
  assert.equal(job.result.imagesDropped, 1);
  assert.deepEqual(job.result.toastWarnings, [
    { key: 'sync.push.imagesDropped', n: 1, params: { pages: 'Mit Fotos' } },
  ]);
  const body = mock.state.created.at(-1).postBody;
  assert.doesNotMatch(body, /iPhone|heic/);
  assert.match(body, /alt="ok"/);
});

test('hubspot-push: ohne verworfene Bilder keine Toast-Warnung', async () => {
  const BOOK_ID = 81;
  seedHubspotBlog(BOOK_ID);
  const contentStore = require('../../lib/content-store');
  const page = await contentStore.createPage({ book_id: BOOK_ID, name: 'Ohne Bild', html: '<p>Text</p>' }, null);
  const job = await pushJob(BOOK_ID, [page.id]);
  assert.equal(job.status, 'done');
  assert.equal(job.result.imagesDropped, 0);
  assert.deepEqual(job.result.toastWarnings, []);
});

test('hubspot-import: zwei parallele Laeufe legen jeden Post genau einmal an (keine verwaiste Seite)', async () => {
  const BOOK_ID = 79;
  seedHubspotBlog(BOOK_ID);
  const conn = hubspot.getConnection(BOOK_ID);
  const { createLinkedPageFromHubspotPost } = require('../../lib/sync/providers/hubspot');
  const post = { id: '3001', name: 'Doppelt', publishDate: '2025-05-05T00:00:00Z', postBody: '<p>x</p>', state: 'PUBLISHED' };
  const cache1 = new Map();
  const cache2 = new Map();
  const results = await Promise.all([
    createLinkedPageFromHubspotPost({ conn, bookId: BOOK_ID, post, chapterCache: cache1, userEmail: 'tester@test.dev' }),
    createLinkedPageFromHubspotPost({ conn, bookId: BOOK_ID, post, chapterCache: cache2, userEmail: 'tester@test.dev' }),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  const pages = ctx.dbSchema.db.prepare('SELECT page_id FROM pages WHERE book_id = ?').all(BOOK_ID);
  assert.equal(pages.length, 1, 'die Seite des Verlierers ist wieder weg');
});

// ── Push-Dialog: veroeffentlichen, planen, Teaser-Pflicht, Race ──────────────

async function pushJobWith(bookId, pageIds, publish) {
  const jobId = ctx.shared.createJob('hubspot-push', bookId, 'tester@test.dev', 'job.label.hubspotPushCount', { count: pageIds.length });
  ctx.shared.enqueueJob(jobId, () => hubspotSync.runHubspotPushJob(jobId, bookId, 'tester@test.dev', pageIds, publish));
  return waitForJob(ctx.shared, jobId, { timeoutMs: 4000 });
}

async function pageWithTeaser(bookId, teaser) {
  seedHubspotBlog(bookId);
  const contentStore = require('../../lib/content-store');
  const page = await contentStore.createPage({ book_id: bookId, name: 'Beitrag', html: '<p>Text</p>' }, null);
  if (teaser) require('../../db/headline').setHeadline(page.id, bookId, { teaser });
  return { page, contentStore };
}

test('hubspot-push: «veroeffentlichen» pusht, schaltet live und zieht Status/URL nach; Teaser = Meta-Description, Slug aus dem Titel', async () => {
  const BOOK_ID = 81;
  const { page } = await pageWithTeaser(BOOK_ID, 'Worum es geht.');
  const job = await pushJobWith(BOOK_ID, [page.id], { mode: 'now' });
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(job.result.published, 1);
  const created = mock.state.created[0];
  assert.equal(created.metaDescription, 'Worum es geht.');
  assert.equal(created.slug, 'beitrag');
  assert.deepEqual(mock.state.published, [created.id]);
  const link = hubspot.getLinkByPage(page.id);
  assert.equal(link.hubspot_state, 'PUBLISHED');
  assert.match(link.hubspot_url || '', /blog\.example\.com/);
});

test('hubspot-push: «planen» setzt den Termin, Status SCHEDULED', async () => {
  const BOOK_ID = 82;
  const { page } = await pageWithTeaser(BOOK_ID, 'Teaser.');
  const at = new Date(Date.now() + 3 * 86400_000).toISOString();
  const job = await pushJobWith(BOOK_ID, [page.id], { mode: 'schedule', at });
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(mock.state.scheduled.length, 1);
  assert.equal(mock.state.scheduled[0].publishDate, at);
  assert.equal(hubspot.getLinkByPage(page.id).hubspot_state, 'SCHEDULED');
});

test('hubspot-push: veroeffentlichen ohne Teaser → abgewiesen, bevor etwas geschrieben wird', async () => {
  const BOOK_ID = 83;
  const { page } = await pageWithTeaser(BOOK_ID, '');
  const job = await pushJobWith(BOOK_ID, [page.id], { mode: 'now' });
  assert.equal(job.status, 'error');
  assert.match(String(job.error || ''), /HUBSPOT_PUBLISH_NEEDS_TEASER/);
  assert.equal(mock.state.created.length, 0);
  assert.equal(mock.state.published.length, 0);
});

test('hubspot-push: Draft wird WAEHREND des Pushs drueben geaendert → Konflikt, kein PATCH', async () => {
  const BOOK_ID = 84;
  const { page, postId, contentStore } = await pushedPage(BOOK_ID);
  await contentStore.savePage(page.id, { html: '<p>Lokal neu</p>' }, null);
  // Die Vorab-Pruefung sieht den alten Stand; erst der zweite Blick direkt vor
  // dem Schreiben sieht den fremden Edit. Simuliert ueber den ersten GET …/draft
  // nach der Vorab-Pruefung: der Draft-Stempel springt zwischen den Lesern vor.
  let draftReads = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (/\/draft$/.test(u) && (opts.method || 'GET') === 'GET' && ++draftReads === 2) mock.editDraft(postId, { postBody: '<p>Drueben</p>' });
    return origFetch(url, opts);
  };
  try {
    const job = await pushJob(BOOK_ID, [page.id]);
    assert.equal(job.status, 'error');
    assert.match(String(job.error || ''), /HUBSPOT_CONFLICT/);
    assert.equal(mock.state.updated.length, 0, 'der fremde Edit wird nicht ueberschrieben');
    assert.equal(hubspot.getLinkByPage(page.id).conflict_state, 'detected');
  } finally {
    globalThis.fetch = origFetch;
  }
});

// ── Veroeffentlichen: neuer Entwurf vs. schon live, Nachlesen ────────────────

test('hubspot-push: «veroeffentlichen» bei nie veroeffentlichtem Entwurf geht per PATCH state=PUBLISHED', async () => {
  const BOOK_ID = 91;
  const { page } = await pageWithTeaser(BOOK_ID, 'Teaser.');
  const job = await pushJobWith(BOOK_ID, [page.id], { mode: 'now' });
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(job.result.published, 1);
  const id = mock.state.created[0].id;
  assert.deepEqual(mock.state.publishedVia, [{ id, via: 'patch' }]);
  assert.equal(hubspot.getLinkByPage(page.id).hubspot_state, 'PUBLISHED');
});

test('hubspot-push: «veroeffentlichen» bei schon live geschaltetem Post geht ueber push-live', async () => {
  const BOOK_ID = 92;
  const { page, postId, contentStore } = await pushedPage(BOOK_ID);
  require('../../db/headline').setHeadline(page.id, BOOK_ID, { teaser: 'Teaser.' });
  mock.publish(postId);
  await contentStore.savePage(page.id, { html: '<p>Neu</p>' }, null);
  const job = await pushJobWith(BOOK_ID, [page.id], { mode: 'now' });
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(job.result.published, 1);
  assert.deepEqual(mock.state.publishedVia, [{ id: postId, via: 'push-live' }]);
  assert.equal(hubspot.getLinkByPage(page.id).hubspot_state, 'PUBLISHED');
});

test('hubspot-push: Post bleibt drueben Entwurf → Warnung, nichts als veroeffentlicht gezaehlt', async () => {
  const BOOK_ID = 93;
  const { page } = await pageWithTeaser(BOOK_ID, 'Teaser.');
  mock.state.ignorePublish = true;
  const job = await pushJobWith(BOOK_ID, [page.id], { mode: 'now' });
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(job.result.published, 0);
  assert.ok(job.result.toastWarnings.some(w => w.key === 'sync.publish.failed'), JSON.stringify(job.result.toastWarnings));
  assert.equal(hubspot.getLinkByPage(page.id).hubspot_state, 'DRAFT');
});

test('hubspot-push: HubSpot lehnt das Veroeffentlichen ab (Beitragsbild) → Warnung, Push gelungen', async () => {
  const BOOK_ID = 94;
  const { page } = await pageWithTeaser(BOOK_ID, 'Teaser.');
  mock.state.rejectPublish = 'Featured image is required to publish';
  const job = await pushJobWith(BOOK_ID, [page.id], { mode: 'now' });
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(job.result.createdRemote, 1);
  assert.equal(job.result.published, 0);
  assert.ok(job.result.toastWarnings.some(w => w.key === 'sync.publish.failed'));
  assert.equal(hubspot.getLinkByPage(page.id).hubspot_state, 'DRAFT');
});

test('hubspot-push: Nachlesen nach dem Veroeffentlichen scheitert → Status bleibt, kein blindes PUBLISHED', async () => {
  const BOOK_ID = 95;
  const { page } = await pageWithTeaser(BOOK_ID, 'Teaser.');
  mock.state.failGetAfterPublish = true;
  const job = await pushJobWith(BOOK_ID, [page.id], { mode: 'now' });
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(job.result.published, 0);
  assert.ok(job.result.toastWarnings.some(w => w.key === 'sync.publish.failed'));
  assert.equal(hubspot.getLinkByPage(page.id).hubspot_state, 'DRAFT');
});

test('hubspot-import: HTTP-Fehler endet als hubspot.error.HUBSPOT_HTTP mit Status (failSyncJob)', async () => {
  const BOOK_ID = 96;
  seedHubspotBlog(BOOK_ID);
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => (/\/cms\/v3\/blogs\/posts(\?|$)/.test(String(url))
    ? new Response('{"message":"bad"}', { status: 400, headers: { 'Content-Type': 'application/json' } })
    : origFetch(url, opts));
  try {
    const jobId = ctx.shared.createJob('hubspot-import', BOOK_ID, 'tester@test.dev', 'job.label.hubspotImport');
    ctx.shared.enqueueJob(jobId, () => hubspotSync.runHubspotImportJob(jobId, BOOK_ID, 'tester@test.dev'));
    const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 6000 });
    assert.equal(job.status, 'error');
    assert.equal(job.error, 'hubspot.error.HUBSPOT_HTTP');
    assert.deepEqual(job.errorParams, { status: '400' });
  } finally {
    globalThis.fetch = origFetch;
  }
});
