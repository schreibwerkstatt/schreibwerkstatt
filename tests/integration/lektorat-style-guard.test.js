'use strict';
// Integration: Stil-Schutz des Abschnitts-Lektorats (lib/lektorat-style-guard.js) über
// den echten Job, und «Das ist mein Stil» → Stilprofil (routes/booksettings.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const BOOK_ID = 231;
const PAGE_ID = 2311;
const USER = 'tester@test.dev';
const LEKTOR = 'lektor-stil@test.dev';
let ctx; let srv;

test.before(async () => {
  ctx = bootstrap();
  srv = await startApp({ user: USER, mount: (app) => app.use('/booksettings', require('../../routes/booksettings')) });
});
test.after(async () => { await srv.close(); ctx.cleanup(); });
test.beforeEach(() => { ctx.mockAi.reset(); ctx.dbSeed.reset(); });

function seed(body, updatedAt = '2026-05-01T10:00:00Z') {
  ctx.dbSeed.setBook({
    chapters: [{ id: 2310, book_id: BOOK_ID, name: 'Kap' }],
    pages: [{ id: PAGE_ID, book_id: BOOK_ID, chapter_id: 2310, name: 'S 1', updated_at: updatedAt }],
    pageBodies: { [PAGE_ID]: body },
  });
}
async function runCheck(fehler) {
  ctx.mockAi.reset();
  ctx.mockAi.on((e) => e.schemaKeys.includes('fehler') && e.schemaKeys.includes('szenen'),
    { fehler, szenen: [], stilanalyse: 'ok', fazit: 'ok' });
  const jobId = ctx.shared.createJob('check', BOOK_ID, USER, 'job.label.checkPage', null, PAGE_ID);
  ctx.shared.enqueueJob(jobId, () => ctx.lektorat.runCheckJob(jobId, PAGE_ID, BOOK_ID, USER));
  const job = await waitForJob(ctx.shared, jobId);
  assert.equal(job.status, 'done', job.error || '');
  return job.result;
}
const F = (typ, original, korrektur) => ({ typ, original, korrektur, erklaerung: 'Grund.' });
const orig = (r) => r.fehler.map(f => f.original);

test('Folgelauf: stehen gelassene und selbst formulierte Stil-Stellen entfallen, Fehler bleiben', async () => {
  seed('<p>Er wähnte sich allein. Der Mann sagte nichts. Der wald schwieg.</p>');
  const a = F('stil', 'Er wähnte sich allein.', 'Er glaubte sich allein.');
  const b = F('stil', 'Der Mann sagte nichts.', 'Der Mann schwieg beharrlich.');
  const r1 = await runCheck([a, b]);
  assert.equal(r1.settledStyle, 0);
  ctx.dbSchema.db.prepare('UPDATE page_checks SET applied_errors_json = ? WHERE id = ?').run(JSON.stringify([b]), r1.checkId);

  seed('<p>Er wähnte sich allein. Der Mann schwieg beharrlich. Der wald schwieg.</p>', '2026-05-02T10:00:00Z');
  const r2 = await runCheck([
    { ...a, typ: 'satzbau' }, F('fuellwort', 'Der Mann schwieg beharrlich.', 'Der Mann schwieg.'),
    F('rechtschreibung', 'wald', 'Wald'),
  ]);
  assert.deepEqual(orig(r2), ['wald']);
  assert.equal(r2.settledStyle, 2);
  assert.equal(r2.progress.notReported, 0, 'zurückgehalten ist keine Modell-Streuung');
  const row = ctx.dbSchema.db.prepare('SELECT error_count FROM page_checks WHERE id = ?').get(r2.checkId);
  assert.equal(row.error_count, 1);

  // Unveränderter Text: das Ergebnis kommt aus dem Cache und nennt dieselben Stellen.
  ctx.mockAi.reset();
  const jobId = ctx.shared.createJob('check', BOOK_ID, USER, 'job.label.checkPage', null, PAGE_ID);
  ctx.shared.enqueueJob(jobId, () => ctx.lektorat.runCheckJob(jobId, PAGE_ID, BOOK_ID, USER));
  const r3 = (await waitForJob(ctx.shared, jobId)).result;
  assert.equal(ctx.mockAi.log.length, 0, 'aus dem Cache');
  assert.deepEqual(orig(r3), ['wald']);
  assert.equal(r3.settledStyle, 2, 'zurückgehaltene Stellen auch beim zweiten Prüfen genannt');
  assert.equal(r3.progress.notReported, 0);
});

test('«Das ist mein Stil»: Route hängt ans Stilprofil an, der nächste Lauf hält sich daran', async () => {
  seed('<p>Er wähnte sich allein.</p>');
  const satz = 'Er wähnte sich allein.';
  const db = ctx.dbSchema.db;
  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(USER);
  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(LEKTOR);
  require('../../db/book-access').grantAccess(BOOK_ID, USER, 'editor', USER);
  require('../../db/book-access').grantAccess(BOOK_ID, LEKTOR, 'lektor', USER);
  ctx.dbSchema.saveBookSettings(BOOK_ID, { stilprofil: 'Trocken.' });
  const url = `/booksettings/${BOOK_ID}/stilprofil/eigenheit`;

  let r = await srv.api('POST', url, { label: 'Stil', original: satz, erklaerung: 'gestelzt' });
  assert.equal(r.status, 200);
  const profil = () => ctx.dbSchema.getBookSettings(BOOK_ID).stilprofil;
  assert.match(profil(), /^Trocken\.\n\n.*\n- Stil: «Er wähnte sich allein\.» \(gestelzt\)$/);
  const einmal = profil();
  await srv.api('POST', url, { label: 'Stil', original: satz, erklaerung: 'gestelzt' });
  assert.equal(profil(), einmal, 'zweiter Klick ändert nichts');

  r = await srv.api('POST', url, { label: 'Stil', original: 'x' }, { as: LEKTOR });
  assert.equal(r.status, 403, 'das Profil ändert nur, wer das Buch bearbeiten darf');

  const res = await runCheck([F('stil', satz, 'Er glaubte sich allein.')]);
  assert.deepEqual(orig(res), []);
  assert.equal(res.settledStyle, 1);

  r = await srv.api('POST', url, { label: 'Stil' });
  assert.equal(r.status, 400);
  ctx.dbSchema.saveBookSettings(BOOK_ID, { stilprofil: 'x'.repeat(5950) });
  r = await srv.api('POST', url, { label: 'Stil', original: satz });
  assert.equal(r.status, 400);
  assert.equal(profil().length, 5950, 'voll: nichts überschrieben');
  ctx.dbSchema.saveBookSettings(BOOK_ID, { stilprofil: null });
});
