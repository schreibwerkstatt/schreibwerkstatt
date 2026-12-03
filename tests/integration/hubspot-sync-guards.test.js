'use strict';
// Integration: Schutzregeln des HubSpot-Syncs gegen Mock-HubSpot.
//   - Push-Sperre wird am ENTWURF gemessen (den der Push ueberschreibt), auch
//     im Abgleich und beim Oeffnen — nicht am Live-Post. Eine Bildsperre faellt,
//     sobald das Bild drueben weg ist (Abgleich, Bilder-Nachzug).
//   - Ein unverknuepfter Entwurf gleichen Titels wird nur ueberschrieben, wenn
//     er textgleich ist; sonst Link + Konflikt, kein PATCH.
//   - Veroeffentlichen/Planen aus der App ist kein Edit drueben: der naechste
//     Push meldet keinen Konflikt.
//   - Bild-Cache: ein gespiegeltes Bild (ohne Datei-ID), dessen Adresse drueben
//     404 liefert, faellt beim Abgleich aus dem Cache.
//   - Bilder-Nachzug und Push schliessen sich je Buch aus.

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-1234567890abcdef';
// Erfundene Bild-Hosts: der SSRF-Guard laesst nur die DNS-Aufloesung aus.
process.env.SSRF_SKIP_DNS_CHECK = '1';

const { bootstrap, waitForJob } = require('./_helpers/setup');
const { makeMock } = require('./_helpers/mock-hubspot');

const CTA = '<div class="hs-cta-wrapper"><a href="https://example.com/cta">Jetzt testen</a></div>';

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
test.beforeEach(() => { ctx.dbSeed.reset(); mock = makeMock(); });
test.afterEach(() => { mock.restore(); });

function seedBlogBook(bookId) {
  ctx.dbSeed.setBook({ books: [{ id: bookId, name: `Guard-Book-${bookId}` }], chapters: [], pages: [], pageBodies: {} });
  ctx.dbSchema.saveBookSettings(bookId, { language: 'de', region: 'CH', buchtyp: 'blog', buch_kontext: '', erzaehlperspektive: null, erzaehlzeit: null, is_finished: 0, allow_lektor_book_chat: 0, daily_goal_chars: 1500 });
  hubspot.upsertConnection({ bookId, token: 'pat-x', blogId: '555', authorId: '111' });
}

async function runJob(type, bookId, run) {
  const jobId = ctx.shared.createJob(type, bookId, 'tester@test.dev', `job.label.${type}`);
  ctx.shared.enqueueJob(jobId, () => run(jobId));
  return waitForJob(ctx.shared, jobId, { timeoutMs: 6000 });
}
const pushJob = (bookId, pageIds, publish = null) => runJob('hubspot-push', bookId,
  (id) => hubspotSync.runHubspotPushJob(id, bookId, 'tester@test.dev', pageIds, publish));
const reconcileJob = (bookId) => runJob('hubspot-reconcile', bookId,
  (id) => hubspotSync.runHubspotReconcileJob(id, bookId, 'tester@test.dev'));
const imagesJob = (bookId) => runJob('hubspot-images', bookId,
  (id) => hubspotSync.runHubspotImageRepairJob(id, bookId, 'tester@test.dev'));

async function pushedPage(bookId, html = '<p>Inhalt</p>') {
  seedBlogBook(bookId);
  const contentStore = require('../../lib/content-store');
  const page = await contentStore.createPage({ book_id: bookId, name: 'Eintrag', html }, null);
  const first = await pushJob(bookId, [page.id]);
  assert.equal(first.status, 'done', `got ${first.status}: ${first.error || ''}`);
  return { page, postId: hubspot.getLinkByPage(page.id).hubspot_post_id, contentStore };
}

// ── Sperre am Entwurf ────────────────────────────────────────────────────────

test('Abgleich: Bildsperre faellt, wenn der Entwurf das Bild nicht mehr traegt', async () => {
  const BOOK = 301;
  const { page } = await pushedPage(BOOK);
  hubspot.setLockedBlocks(page.id, ['image-missing']);
  const job = await reconcileJob(BOOK);
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(hubspot.getLinkByPage(page.id).locked_blocks, null);
});

test('Abgleich: CTA nur im Live-Post, Entwurf sauber → nicht gesperrt', async () => {
  const BOOK = 302;
  const { page, postId } = await pushedPage(BOOK);
  mock.state.created.find(p => p.id === postId).postBody = `<p>Inhalt</p>${CTA}`;
  await reconcileJob(BOOK);
  assert.equal(hubspot.getLinkByPage(page.id).locked_blocks, null);
});

test('Abgleich: CTA nur im Entwurf → gesperrt (der Push loeschte ihn)', async () => {
  const BOOK = 303;
  const { page, postId } = await pushedPage(BOOK);
  // Mitten im Text — am Ende bliebe er beim Push stehen (siehe unten).
  mock.editDraft(postId, { postBody: `<p>Inhalt</p>${CTA}<p>Nachsatz</p>` });
  await reconcileJob(BOOK);
  assert.equal(hubspot.getLinkByPage(page.id).locked_blocks, 'hs-cta');
});

test('Bilder-Nachzug: Abschnitt ohne fehlende Bilder verliert eine alte Bildsperre', async () => {
  const BOOK = 304;
  const { page } = await pushedPage(BOOK);
  hubspot.setLockedBlocks(page.id, ['image-missing']);
  const job = await imagesJob(BOOK);
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(hubspot.getLinkByPage(page.id).locked_blocks, null);
});

// ── Unverknuepfter Entwurf gleichen Titels ───────────────────────────────────

function foreignDraft(id, postBody) {
  const draft = { id, name: 'Eintrag', state: 'DRAFT', contentGroupId: '555', blogAuthorId: '111', postBody, updated: '2026-01-01T00:00:00.000Z' };
  mock.state.posts.push(draft);
  mock.state.drafts[id] = { ...draft };
}

test('Push: fremder Entwurf gleichen Titels mit anderem Text → Link + Konflikt, kein PATCH', async () => {
  const BOOK = 311;
  seedBlogBook(BOOK);
  foreignDraft('5001', '<p>Von Hand in HubSpot geschrieben</p>');
  const contentStore = require('../../lib/content-store');
  const page = await contentStore.createPage({ book_id: BOOK, name: 'Eintrag', html: '<p>Aus der App</p>' }, null);

  const job = await pushJob(BOOK, [page.id]);
  assert.equal(job.status, 'error');
  assert.match(String(job.error || ''), /HUBSPOT_CONFLICT/);
  assert.equal(mock.state.updated.length, 0, 'der fremde Entwurf bleibt unangetastet');
  assert.equal(mock.state.created.length, 0, 'keine Dublette');
  const link = hubspot.getLinkByPage(page.id);
  assert.equal(link.hubspot_post_id, '5001');
  assert.equal(link.conflict_state, 'detected');
});

test('Push: unverknuepfter Entwurf mit gleichem Text (verlorene Create-Antwort) wird aktualisiert', async () => {
  const BOOK = 312;
  seedBlogBook(BOOK);
  foreignDraft('5002', '<p>Aus der App</p>');
  const contentStore = require('../../lib/content-store');
  const page = await contentStore.createPage({ book_id: BOOK, name: 'Eintrag', html: '<p>Aus der App</p>' }, null);

  const job = await pushJob(BOOK, [page.id]);
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  assert.equal(mock.state.created.length, 0);
  assert.equal(mock.state.updated.length, 1);
  const link = hubspot.getLinkByPage(page.id);
  assert.equal(link.hubspot_post_id, '5002');
  assert.equal(link.conflict_state, null);
});

// ── Veroeffentlichen ist kein Edit drueben ───────────────────────────────────

test('Push nach «veroeffentlichen» aus der App: kein Schein-Konflikt', async () => {
  const BOOK = 321;
  seedBlogBook(BOOK);
  const contentStore = require('../../lib/content-store');
  const page = await contentStore.createPage({ book_id: BOOK, name: 'Eintrag', html: '<p>Eins</p>' }, null);
  require('../../db/headline').setHeadline(page.id, BOOK, { teaser: 'Worum es geht.' });
  const first = await pushJob(BOOK, [page.id], { mode: 'now' });
  assert.equal(first.status, 'done', `got ${first.status}: ${first.error || ''}`);

  await contentStore.savePage(page.id, { html: '<p>Zwei</p>' }, null);
  const again = await pushJob(BOOK, [page.id]);
  assert.equal(again.status, 'done', `got ${again.status}: ${again.error || ''}`);
  assert.equal(hubspot.getLinkByPage(page.id).conflict_state, null);
});

test('Push nach «planen» aus der App: kein Schein-Konflikt', async () => {
  const BOOK = 322;
  seedBlogBook(BOOK);
  const contentStore = require('../../lib/content-store');
  const page = await contentStore.createPage({ book_id: BOOK, name: 'Eintrag', html: '<p>Eins</p>' }, null);
  require('../../db/headline').setHeadline(page.id, BOOK, { teaser: 'Teaser.' });
  const at = new Date(Date.now() + 3 * 86400_000).toISOString();
  assert.equal((await pushJob(BOOK, [page.id], { mode: 'schedule', at })).status, 'done');

  await contentStore.savePage(page.id, { html: '<p>Zwei</p>' }, null);
  const again = await pushJob(BOOK, [page.id]);
  assert.equal(again.status, 'done', `got ${again.status}: ${again.error || ''}`);
});

// ── Bild-Cache ───────────────────────────────────────────────────────────────

test('Abgleich: gespiegeltes Bild (ohne Datei-ID), dessen Adresse 404 liefert, faellt aus dem Cache', async () => {
  const BOOK = 331;
  const { page } = await pushedPage(BOOK);
  const conn = hubspot.getConnection(BOOK);
  const cache = require('../../db/sync-media-cache');
  const DEAD = 'https://cdn.hubspotusercontent-eu1.net/hubfs/4242/weg.png';
  const LIVE = 'https://cdn.hubspotusercontent-eu1.net/hubfs/4242/da.png';
  cache.putCachedMedia({ hubId: conn.id }, 'sha256:dead', { src: DEAD, id: null });
  cache.putCachedMedia({ hubId: conn.id }, 'sha256:live', { src: LIVE, id: null });
  const inner = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u === DEAD) return new Response(null, { status: 404 });
    if (u === LIVE) return new Response(null, { status: 200, headers: { 'Content-Type': 'image/png' } });
    return inner(url, opts);
  };
  try {
    assert.equal((await reconcileJob(BOOK)).status, 'done');
  } finally { globalThis.fetch = inner; }
  const left = cache.listCachedMedia({ hubId: conn.id }).map(e => e.srcKey).sort();
  assert.deepEqual(left, ['sha256:live']);
  assert.ok(hubspot.getLinkByPage(page.id));
});

// ── Bilder-Nachzug in der Sync-Kette ─────────────────────────────────────────

test('Bilder-Nachzug wartet auf einen laufenden Push desselben Buchs', async () => {
  const BOOK = 341;
  const { page, contentStore } = await pushedPage(BOOK);
  await contentStore.savePage(page.id, { html: '<p>Neu</p>' }, null);
  // Der PATCH des Pushs haelt 150 ms; liest der Nachzug den Entwurf in dieser
  // Zeit, liefe er parallel.
  const order = [];
  const inner = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    const method = (opts.method || 'GET').toUpperCase();
    if (/\/draft$/.test(u) && method === 'PATCH') {
      order.push('patch:start');
      await new Promise(r => setTimeout(r, 150));
      const res = await inner(url, opts);
      order.push('patch:end');
      return res;
    }
    if (/\/draft$/.test(u) && method === 'GET') order.push('draft:get');
    return inner(url, opts);
  };
  // Beide Laeufe direkt starten, an der Queue vorbei: im Test hat sie nur
  // einen Slot (`jobs.max_concurrent` 1) und serialisierte allein schon.
  // Auf Prod mit mehreren Slots muss die Sync-Kette das tun.
  const start = (type, run) => {
    const jobId = ctx.shared.createJob(type, BOOK, 'tester@test.dev', `job.label.${type}`);
    run(jobId);
    return waitForJob(ctx.shared, jobId, { timeoutMs: 6000 });
  };
  try {
    const push = start('hubspot-push', (id) => hubspotSync.runHubspotPushJob(id, BOOK, 'tester@test.dev', [page.id]));
    await new Promise(r => setTimeout(r, 20));
    const images = start('hubspot-images', (id) => hubspotSync.runHubspotImageRepairJob(id, BOOK, 'tester@test.dev'));
    const [p, i] = await Promise.all([push, images]);
    assert.equal(p.status, 'done', `push: ${p.error || ''}`);
    assert.equal(i.status, 'done', `images: ${i.error || ''}`);
  } finally { globalThis.fetch = inner; }
  const end = order.indexOf('patch:end');
  assert.ok(end > 0, order.join(' '));
  assert.ok(order.slice(order.indexOf('patch:start'), end).every(x => x !== 'draft:get'),
    `kein Entwurf-Lesen waehrend des PATCH: ${order.join(' ')}`);
});

// ── CTA am Ende bleibt beim Push erhalten ────────────────────────────────────

test('Push: CTA am Ende des Entwurfs sperrt nicht und bleibt im Entwurf stehen', async () => {
  const BOOK = 351;
  const { page, postId, contentStore } = await pushedPage(BOOK, '<p>Inhalt</p>');
  const CTA_HUBL = '<p>{{ cta(\'abc-123\') }}</p>';
  mock.editDraft(postId, { postBody: `<p>Inhalt</p>${CTA_HUBL}` });
  // Der Abgleich sieht den Rand und sperrt nicht; der Stempel ist danach bekannt.
  await reconcileJob(BOOK);
  assert.equal(hubspot.getLinkByPage(page.id).locked_blocks, null);
  hubspot.markConflictResolvedApp(page.id, mock.state.drafts[postId].updated);

  await contentStore.savePage(page.id, { html: '<p>Inhalt neu</p>' }, null);
  const job = await pushJob(BOOK, [page.id]);
  assert.equal(job.status, 'done', `got ${job.status}: ${job.error || ''}`);
  const body = mock.state.updated.at(-1).postBody;
  assert.match(body, /Inhalt neu/);
  assert.ok(body.endsWith(CTA_HUBL), `CTA am Ende erhalten: ${body}`);
  assert.equal(hubspot.getLinkByPage(page.id).locked_blocks, null);
});

test('Push: CTA mitten im Text sperrt weiterhin', async () => {
  const BOOK = 352;
  const { page, postId, contentStore } = await pushedPage(BOOK, '<p>Inhalt</p>');
  mock.editDraft(postId, { postBody: '<p>Inhalt</p><p>{{ cta(\'abc-123\') }}</p><p>Nachsatz</p>' });
  hubspot.markConflictResolvedApp(page.id, mock.state.drafts[postId].updated);
  await contentStore.savePage(page.id, { html: '<p>Inhalt neu</p>' }, null);
  const job = await pushJob(BOOK, [page.id]);
  assert.equal(job.status, 'error');
  assert.match(String(job.error || ''), /HUBSPOT_UNSUPPORTED_BLOCKS/);
  assert.equal(mock.state.updated.length, 0);
});

// ── Geloescht ≠ 404 ──────────────────────────────────────────────────────────
// HubSpot antwortet auf `GET …/posts/{id}` fuer einen fehlenden Beitrag mit einer
// leeren 404 — wie auf einen falschen Pfad. Nur die 404 des Entwurfs-Endpunkts
// (`"errorType":"NOT_FOUND"`) belegt „geloescht".

test('Abgleich: leere 404 (Pfad weg) entfernt keinen Link', async () => {
  const BOOK = 320;
  const { page } = await pushedPage(BOOK);
  mock.state.routeGone = true;
  await reconcileJob(BOOK);
  assert.ok(hubspot.getLinkByPage(page.id), 'Link muss bleiben');
});

test('Push: leere 404 in der Vorab-Pruefung entfernt keinen Link und legt keinen Post an', async () => {
  const BOOK = 321;
  const { page, contentStore } = await pushedPage(BOOK);
  await contentStore.savePage(page.id, { html: '<p>Neu</p>' }, null);
  const createdBefore = mock.state.created.length;
  mock.state.routeGone = true;
  await pushJob(BOOK, [page.id]);
  assert.ok(hubspot.getLinkByPage(page.id), 'Link muss bleiben');
  assert.equal(mock.state.created.length, createdBefore, 'kein zweiter Post');
});

test('Abgleich: geloeschter Beitrag (Entwurf NOT_FOUND) entfernt den Link weiterhin', async () => {
  const BOOK = 322;
  const { page, postId } = await pushedPage(BOOK);
  mock.deletePost(postId);
  await reconcileJob(BOOK);
  assert.equal(hubspot.getLinkByPage(page.id), null);
});
