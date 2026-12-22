'use strict';
// Integration test: Custom-PDF-Export — HTTP-Layer von routes/pdf-export.js
// (Profil-CRUD) und routes/jobs/pdf-export.js (Job-Start + Download).
//   - Profil-Besitz: fremdes Profil → 404 PROFILE_NOT_FOUND (wie fehlend)
//   - Font-Whitelist (Familie) auf JEDEM Persistier-Weg (POST, Klon, PUT) → 400;
//     fehlendes Gewicht/Kursiv einer erlaubten Familie wird akzeptiert
//   - Doppelter Name → 409 PROFILE_NAME_TAKEN
//   - Job-POST: Buch-ACL VOR jeder Bestandsfrage (kein Existenz-Orakel fuer
//     Fassung/Profil auf fremden Buechern), unaufloesbare Einheit antwortet
//     wie ein fremdes Buch (401 ohne Login, sonst 403 NO_BOOK_ACCESS)
//   - Dedup-Schluessel traegt den Profilstand; Unterkapitel per Default an
//   - Job-Fehler aus dem Content-Store → i18n-Key job.error.contentGone
//   - /file: fremder User 403, unbekannt 404, abgelaufen/verdraengt 410,
//     zweiter Download geht (entzogener Buchzugriff: share-access-revocation.test.js)
//   - sample-Flag: eigener Dedup-Schluessel, Antwort traegt sample:true
// Faehrt die echten Router unter Express hoch (Fake-Session liefert den User).

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook: seedTestBook } = require('./_helpers/db-seed');

let ctx;
let db;
let srv;

const OWNER = 'autor@test.dev';
const STRANGER = 'eindringling@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/pdf-export', require('../../routes/pdf-export'));
    app.use('/jobs', require('../../routes/jobs/pdf-export').pdfExportRouter);
  } });
});
test.after(async () => {
  await srv.close();
  require('../../routes/jobs/pdf-export').pdfResults.clear();
  ctx.cleanup();
});

test.beforeEach(() => {
  srv.user = OWNER;
  for (const t of ['pdf_export_profile', 'pages', 'chapters', 'book_access', 'books']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
});

// Buch + ACL + ein Kapitel mit einer (leeren) Seite. Leer, damit ein
// gestarteter Job sofort an BOOK_EMPTY endet statt Fonts zu laden.
const seedBook = (bookId, user = OWNER) => seedTestBook({ id: bookId, user, page: true, now: NOW });

async function createProfile(name = 'Satz', config) {
  const { status, json } = await srv.api('POST', '/pdf-export/profiles', { name, ...(config ? { config } : {}) });
  assert.equal(status, 201, JSON.stringify(json));
  return json;
}

// ── Profile ─────────────────────────────────────────────────────────────────

test('Profil eines anderen Users: GET/PUT/DELETE → 404 wie ein fehlendes', async () => {
  const p = await createProfile('Meins');
  srv.user = STRANGER;
  const missing = await srv.api('GET', '/pdf-export/profiles/987654');
  for (const r of [
    await srv.api('GET', `/pdf-export/profiles/${p.id}`),
    await srv.api('PUT', `/pdf-export/profiles/${p.id}`, { name: 'X' }),
    await srv.api('DELETE', `/pdf-export/profiles/${p.id}`),
  ]) {
    assert.equal(r.status, missing.status);
    assert.equal(r.status, 404);
    assert.equal(r.json.error_code, 'PROFILE_NOT_FOUND');
  }
  // Klonen eines fremden Profils verrät nicht mal, dass es existiert.
  const clone = await srv.api('POST', '/pdf-export/profiles', { name: 'Klon', clone_from: p.id });
  assert.equal(clone.status, 404);
  assert.equal(clone.json.error_code, 'CLONE_SOURCE_NOT_FOUND');
});

test('POST mit nicht freigegebener Familie → 400 FONT_NOT_ALLOWED', async () => {
  const bad = await srv.api('POST', '/pdf-export/profiles', {
    name: 'Comic', config: { font: { body: { family: 'Comic Sans MS', weight: 400 } } },
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error_code, 'FONT_NOT_ALLOWED');
  assert.equal(bad.json.params.role, 'body');

  // Nichts davon wurde angelegt.
  assert.equal((await srv.api('GET', '/pdf-export/profiles')).json.profiles.length, 0);
});

test('Erlaubte Familie ohne passenden Schnitt/Gewicht wird akzeptiert (Renderer-Fallback)', async () => {
  // Inter hat keinen Kursivschnitt (Widmung ist kursiv), Lora kein 900.
  const r = await srv.api('POST', '/pdf-export/profiles', {
    name: 'Fallback',
    config: { font: { dedication: { family: 'Inter', weight: 400, italic: true }, title: { family: 'Lora', weight: 900 } } },
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const put = await srv.api('PUT', `/pdf-export/profiles/${r.json.id}`, { config: r.json.config });
  assert.equal(put.status, 200, JSON.stringify(put.json));
});

test('PUT prüft alle Rollen gegen die Whitelist', async () => {
  const p = await createProfile('Satz');
  const cfg = { ...p.config, font: { ...p.config.font, footer: { ...p.config.font.footer, family: 'Papyrus' } } };
  const r = await srv.api('PUT', `/pdf-export/profiles/${p.id}`, { config: cfg });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'FONT_NOT_ALLOWED');
  assert.equal(r.json.params.role, 'footer');
});

test('Doppelter Profilname → 409 PROFILE_NAME_TAKEN (POST und PUT)', async () => {
  await createProfile('Doppelt');
  const dup = await srv.api('POST', '/pdf-export/profiles', { name: 'Doppelt' });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.error_code, 'PROFILE_NAME_TAKEN');

  const other = await createProfile('Anders');
  const ren = await srv.api('PUT', `/pdf-export/profiles/${other.id}`, { name: 'Doppelt' });
  assert.equal(ren.status, 409);
  assert.equal(ren.json.error_code, 'PROFILE_NAME_TAKEN');
});

test('Name-Race: der UNIQUE-Index wirft SQLITE_CONSTRAINT_UNIQUE (Route mappt auf 409)', async () => {
  // Der Vorab-Check in der Route deckt den Normalfall; zwischen Check und
  // INSERT schützt nur der Index. Die Route mappt genau diesen Code auf 409.
  const schema = require('../../db/schema');
  await createProfile('Race');
  assert.throws(
    () => schema.createPdfExportProfile(0, OWNER, 'Race', {}),
    (e) => e.code === 'SQLITE_CONSTRAINT_UNIQUE',
  );
});

test('Profil-Timestamps sind ISO+Z', async () => {
  const p = await createProfile('Zeit');
  assert.match(p.created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.match(p.updated_at, /Z$/);
});

// ── Job-Start: ACL vor Bestand ──────────────────────────────────────────────

test('Job-POST auf fremdes Buch → 403, auch für nicht existierende Fassung/Profil', async () => {
  const BOOK = 9101;
  const { chapterId, pageId } = seedBook(BOOK, OWNER);
  srv.user = STRANGER;
  const p = await createProfile('Fremd');

  // Fassung existiert nicht — trotzdem 403, nicht SNAPSHOT_NOT_FOUND.
  const snap = await srv.api('POST', '/jobs/pdf-export', { entityId: BOOK, profile_id: p.id, snapshot_id: 999999 });
  assert.equal(snap.status, 403);
  // Profil existiert nicht — 403 vor PROFILE_NOT_FOUND.
  const prof = await srv.api('POST', '/jobs/pdf-export', { scope: 'book', entityId: BOOK, profile_id: 999999 });
  assert.equal(prof.status, 403);
  // Kapitel/Seite des fremden Buchs.
  const ch = await srv.api('POST', '/jobs/pdf-export', { scope: 'chapter', entityId: chapterId, profile_id: p.id });
  assert.equal(ch.status, 403);
  const pg = await srv.api('POST', '/jobs/pdf-export', { scope: 'page', entityId: pageId, profile_id: p.id });
  assert.equal(pg.status, 403);
});

test('Job-POST: nicht auflösbares Kapitel/Seite antwortet wie ein fremdes Buch, eigenes Buch ohne Fassung → 404 SNAPSHOT_NOT_FOUND', async () => {
  const BOOK = 9102;
  const FOREIGN = 9112;
  seedBook(BOOK, OWNER);
  const foreign = seedBook(FOREIGN, STRANGER);
  const p = await createProfile('Eigen');
  const foreignCh = await srv.api('POST', '/jobs/pdf-export', { scope: 'chapter', entityId: foreign.chapterId, profile_id: p.id });
  const ch = await srv.api('POST', '/jobs/pdf-export', { scope: 'chapter', entityId: 987654, profile_id: p.id });
  assert.equal(foreignCh.status, 403);
  assert.equal(ch.status, foreignCh.status);
  assert.equal(ch.json.error_code, foreignCh.json.error_code);
  assert.equal(ch.json.error_code, 'NO_BOOK_ACCESS');
  const pg = await srv.api('POST', '/jobs/pdf-export', { scope: 'page', entityId: 987654, profile_id: p.id });
  assert.equal(pg.status, 403);
  assert.equal(pg.json.error_code, 'NO_BOOK_ACCESS');
  // Ohne Login: 401 — auch fuer eine unbekannte ID kein Orakel.
  srv.user = null;
  const anon = await srv.api('POST', '/jobs/pdf-export', { scope: 'chapter', entityId: 987654, profile_id: p.id });
  assert.equal(anon.status, 401);
  assert.equal(anon.json.error_code, 'NOT_LOGGED_IN');
  const anonForeign = await srv.api('POST', '/jobs/pdf-export', { scope: 'chapter', entityId: foreign.chapterId, profile_id: p.id });
  assert.equal(anonForeign.status, 401);
  srv.user = OWNER;
  const snap = await srv.api('POST', '/jobs/pdf-export', { entityId: BOOK, profile_id: p.id, snapshot_id: 999999 });
  assert.equal(snap.status, 404);
  assert.equal(snap.json.error_code, 'SNAPSHOT_NOT_FOUND');
});

test('Job-POST mit fremdem Profil auf eigenem Buch → 404 PROFILE_NOT_FOUND wie ein fehlendes', async () => {
  const BOOK = 9103;
  seedBook(BOOK, OWNER);
  srv.user = STRANGER;
  const foreign = await createProfile('Fremdprofil');
  srv.user = OWNER;
  const r = await srv.api('POST', '/jobs/pdf-export', { scope: 'book', entityId: BOOK, profile_id: foreign.id });
  const missing = await srv.api('POST', '/jobs/pdf-export', { scope: 'book', entityId: BOOK, profile_id: 987654 });
  assert.equal(r.status, 404);
  assert.equal(r.json.error_code, 'PROFILE_NOT_FOUND');
  assert.deepEqual(r.json, missing.json);
});

test('Dedup: geändertes Profil startet einen neuen Job statt den laufenden mit alter Konfiguration zu liefern', async () => {
  const BOOK = 9107;
  seedBook(BOOK, OWNER);
  const p = await createProfile('Dedup');
  const { jobs } = require('../../routes/jobs/shared');
  // Der Job endet sofort (leeres Buch); verglichen wird der Dedup-Schluessel,
  // unter dem ein laufender Job wiedergefunden wuerde.
  const post = async () => {
    const r = await srv.api('POST', '/jobs/pdf-export', { scope: 'book', entityId: BOOK, profile_id: p.id });
    assert.equal(r.status, 202, JSON.stringify(r.json));
    return jobs.get(r.json.jobId).dedupId;
  };
  const k1 = await post();
  assert.equal(await post(), k1, 'unveraendertes Profil → gleicher Schluessel');
  const cfg = { ...p.config, layout: { ...p.config.layout, marginsMm: { ...p.config.layout.marginsMm, top: p.config.layout.marginsMm.top + 3 } } };
  const put = await srv.api('PUT', `/pdf-export/profiles/${p.id}`, { config: cfg });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  assert.notEqual(await post(), k1, 'geaendertes Profil → anderer Schluessel');
});

test('Kapitel-Export: Unterkapitel per Default eingeschlossen, nur explizites false schliesst aus', async () => {
  const BOOK = 9108;
  const { chapterId } = seedBook(BOOK, OWNER);
  const p = await createProfile('Sub');
  const { jobs } = require('../../routes/jobs/shared');
  const dflt = await srv.api('POST', '/jobs/pdf-export', { scope: 'chapter', entityId: chapterId, profile_id: p.id, sample: true });
  assert.equal(dflt.status, 202, JSON.stringify(dflt.json));
  assert.match(jobs.get(dflt.json.jobId).dedupId, /:sub/);
  const off = await srv.api('POST', '/jobs/pdf-export', { scope: 'chapter', entityId: chapterId, profile_id: p.id, include_subchapters: false });
  assert.equal(off.status, 202, JSON.stringify(off.json));
  assert.doesNotMatch(jobs.get(off.json.jobId).dedupId, /:sub/);
});

test('Job-Lauf: Einheit verschwunden → job.error.contentGone statt roher Content-Store-Meldung', async () => {
  const BOOK = 9109;
  seedBook(BOOK, OWNER);
  const p = await createProfile('Weg');
  const { createJob, jobs } = require('../../routes/jobs/shared');
  const { runPdfExportJob } = require('../../routes/jobs/pdf-export');
  for (const scope of ['page', 'chapter']) {
    const id = createJob('pdf-export', BOOK, OWNER, 'job.label.pdfExportProfile', { profile: p.name }, `gone:${scope}:${Math.random()}`);
    await runPdfExportJob(id, { scope, entityId: 987654, profileId: p.id, userEmail: OWNER });
    const job = jobs.get(id);
    assert.equal(job.status, 'error');
    assert.equal(job.error, 'job.error.contentGone', `${scope}: ${job.error}`);
  }
});

test('sample:true wird akzeptiert und bekommt eigenen Dedup-Schlüssel', async () => {
  const BOOK = 9104;
  seedBook(BOOK, OWNER);
  const p = await createProfile('Probe');
  const { jobs } = require('../../routes/jobs/shared');
  const r = await srv.api('POST', '/jobs/pdf-export', { scope: 'book', entityId: BOOK, profile_id: p.id, sample: true });
  assert.equal(r.status, 202, JSON.stringify(r.json));
  assert.equal(r.json.sample, true);
  const job = jobs.get(r.json.jobId);
  assert.ok(job);
  assert.match(job.dedupId, /:sample$/);

  // Umschlag kennt keine Probeseiten — Flag wird ignoriert.
  const cover = await srv.api('POST', '/jobs/pdf-export', { target: 'cover', entityId: BOOK, profile_id: p.id, sample: true });
  assert.equal(cover.status, 202);
  assert.equal(cover.json.sample, false);
  assert.doesNotMatch(jobs.get(cover.json.jobId).dedupId, /:sample/);
});

// ── Download ────────────────────────────────────────────────────────────────

function fakeDoneJob(bookId, user = OWNER) {
  const { createJob, completeJob } = require('../../routes/jobs/shared');
  const id = createJob('pdf-export', bookId, user, 'job.label.pdfExportProfile', { profile: 'x' }, `test:${Math.random()}`);
  completeJob(id, { ready: true });
  return id;
}

test('/file: Eigentümer lädt zweimal, fremder User 403, unbekannt 404, ohne Ergebnis 410', async () => {
  const BOOK = 9105;
  seedBook(BOOK, OWNER);
  const { pdfResults } = require('../../routes/jobs/pdf-export');
  const id = fakeDoneJob(BOOK);
  pdfResults.set(id, { buffer: Buffer.from('%PDF-1.4 test'), mime: 'application/pdf', filename: 'buch-probe.pdf' });

  const a = await srv.api('GET', `/jobs/pdf-export/${id}/file`);
  assert.equal(a.status, 200);
  assert.equal(a.buf.toString(), '%PDF-1.4 test');
  assert.match(a.headers.get('content-disposition'), /buch-probe\.pdf/);
  // Zweiter Download geht (kein Löschen beim ersten Abholen).
  assert.equal((await srv.api('GET', `/jobs/pdf-export/${id}/file`)).status, 200);

  srv.user = STRANGER;
  assert.equal((await srv.api('GET', `/jobs/pdf-export/${id}/file`)).status, 403);

  srv.user = OWNER;
  assert.equal((await srv.api('GET', '/jobs/pdf-export/does-not-exist/file')).status, 404);

  // Verdrängt/abgelaufen → 410.
  pdfResults.delete(id);
  const gone = await srv.api('GET', `/jobs/pdf-export/${id}/file`);
  assert.equal(gone.status, 410);
  assert.equal(gone.json.error_code, 'RESULT_EXPIRED');
});

test('Job-POST: ungültige snapshot_id → 400 INVALID_SNAPSHOT_ID statt still Live-Buch', async () => {
  const BOOK = 9120;
  seedBook(BOOK, OWNER);
  const p = await createProfile('SnapId');
  for (const bad of ['abc', -3, 0, '1.5']) {
    const r = await srv.api('POST', '/jobs/pdf-export', { scope: 'book', entityId: BOOK, profile_id: p.id, snapshot_id: bad });
    assert.equal(r.status, 400, `${bad}: ${JSON.stringify(r.json)}`);
    assert.equal(r.json.error_code, 'INVALID_SNAPSHOT_ID');
  }
  // Fehlend/null bleibt der Live-Export.
  const live = await srv.api('POST', '/jobs/pdf-export', { scope: 'book', entityId: BOOK, profile_id: p.id, snapshot_id: null });
  assert.equal(live.status, 202, JSON.stringify(live.json));
});

test('Profil mit config, die kein Objekt ist → 400 INVALID_CONFIG (POST und PUT)', async () => {
  const p = await createProfile('CfgTyp');
  for (const bad of [[], 'x', 5, true]) {
    const post = await srv.api('POST', '/pdf-export/profiles', { name: `Bad${JSON.stringify(bad)}`, config: bad });
    assert.equal(post.status, 400, `POST ${JSON.stringify(bad)}: ${JSON.stringify(post.json)}`);
    assert.equal(post.json.error_code, 'INVALID_CONFIG');
    const put = await srv.api('PUT', `/pdf-export/profiles/${p.id}`, { config: bad });
    assert.equal(put.status, 400, `PUT ${JSON.stringify(bad)}: ${JSON.stringify(put.json)}`);
    assert.equal(put.json.error_code, 'INVALID_CONFIG');
  }
  // Nur Name ändern (ohne config) geht weiter.
  const rename = await srv.api('PUT', `/pdf-export/profiles/${p.id}`, { name: 'CfgTyp2' });
  assert.equal(rename.status, 200, JSON.stringify(rename.json));
});

test('Job-Lauf: Kapitel inzwischen in einem anderen Buch → job.error.contentGone', async () => {
  const BOOK = 9121;
  const OTHER = 9122;
  seedBook(BOOK, OWNER);
  const other = seedBook(OTHER, OWNER);
  const contentStore = require('../../lib/content-store');
  await contentStore.savePage(other.pageId, { html: '<p>Text im anderen Buch.</p>' }, { userEmail: OWNER }).catch(() => {});
  const p = await createProfile('Umzug');
  const { createJob, jobs } = require('../../routes/jobs/shared');
  const { runPdfExportJob } = require('../../routes/jobs/pdf-export');
  // Job wurde fuer BOOK angelegt (ACL geprueft), das Kapitel liegt jetzt in OTHER.
  const id = createJob('pdf-export', BOOK, OWNER, 'job.label.pdfExportProfile', { profile: p.name }, `moved:${Math.random()}`);
  await runPdfExportJob(id, { scope: 'chapter', entityId: other.chapterId, profileId: p.id, userEmail: OWNER });
  const job = jobs.get(id);
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'job.error.contentGone');
});
