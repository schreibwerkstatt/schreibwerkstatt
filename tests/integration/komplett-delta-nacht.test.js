'use strict';
// Integration: Nacht-Cron des Delta-Laufs (routes/jobs/komplett/delta/nacht-cron.js).
// Er läuft ohne Auftrag des Users: eingereiht wird nur, wo ein Delta-Lauf erlaubt und nötig
// ist. Jede Lücke hier kostet jede Nacht Geld, für jedes Buch und jeden User.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret'; // verschlüsselt den API-Key
const { bootstrap } = require('./_helpers/setup');

let ctx, shared, settings, aiProfiles, appUsers, access, runKomplettDeltaAll;
const created = [];
const busy = new Set(); // Job-Typen, die gerade laufen

const B = 97, U = 'nacht@test.dev', V = 'zweite@test.dev', T = '2026-01-01T00:00:00.000Z';
const TEXT = 'Anna ging weiter durch das Land, und niemand sah ihr nach. ';
const IDS = [9701, 9702, 9703, 9704];

test.before(() => {
  ctx = bootstrap();
  shared = require('../../routes/jobs/shared');
  // Cron und scope.js ziehen die Helfer beim require heraus, bootstrap hat beide schon
  // geladen: Helfer ersetzen, dann frisch laden.
  for (const m of ['delta/nacht-cron', 'scope']) delete require.cache[require.resolve(`../../routes/jobs/komplett/${m}`)];
  shared.createJob = (type, bookId, email, label, params) => { created.push({ type, bookId, email, label, params }); return `job-${created.length}`; };
  shared.enqueueJob = () => {};
  shared.findOccupyingJobId = (type) => (busy.has(type) ? 'laeuft' : null);
  shared.findOccupyingKatalogJobId = () => (busy.has('komplett-analyse') ? 'laeuft' : null);
  settings = require('../../lib/app-settings');
  aiProfiles = require('../../db/ai-profiles');
  appUsers = require('../../db/app-users');
  access = require('../../db/book-access');
  ({ runKomplettDeltaAll } = require('../../routes/jobs/komplett/delta/nacht-cron'));
  for (const email of [U, V]) if (!appUsers.getUser(email)) appUsers.createUser({ email });
});
test.after(() => { ctx.cleanup(); });

function seedBook(texts = {}) {
  ctx.dbSeed.setBook({
    chapters: [{ id: 9791, book_id: B, name: 'Teil 1' }],
    pages: IDS.map((id, i) => ({ id, book_id: B, chapter_id: 9791, name: `S${i + 1}`, updated_at: T })),
    pageBodies: Object.fromEntries(IDS.map(id => [id, `<p>${TEXT}${texts[id] || ''}</p>`])),
  });
}

/** Textstand wie nach einem Volllauf von `email`. */
async function analysed(email) {
  const { detectTextChanges, snapshotTextState } = require('../../routes/jobs/komplett/textstand');
  const { savePageStates } = require('../../db/komplett-page-state');
  savePageStates(email, { clean: snapshotTextState((await detectTextChanges(B, email)).contents) });
}

test.beforeEach(() => {
  ctx.dbSeed.reset();
  ctx.dbSchema.db.prepare('DELETE FROM komplett_page_state').run();
  ctx.dbSchema.db.prepare('DELETE FROM job_checkpoints WHERE book_id = ?').run(B);
  seedBook();
  ctx.dbSchema.db.prepare('DELETE FROM book_access WHERE book_id = ?').run(B);
  access.grantAccess(B, U, 'owner', U);
  settings.set('ai.provider', 'claude');
  settings.set('ai.claude.api_key', 'test-key');
  for (const email of [U, V]) appUsers.setAiProfile(email, null);
  created.length = 0;
  busy.clear();
});

const eingereiht = async () => { created.length = 0; await runKomplettDeltaAll(); return created.filter(c => c.bookId === B); };

test('geänderter Abschnitt: ein Delta-Lauf, kein Volllauf', async () => {
  await analysed(U);
  seedBook({ 9702: 'Neu geschrieben.' });
  const jobs = await eingereiht();
  assert.deepEqual(jobs.map(j => [j.type, j.email, j.label]), [['komplett-delta', U, 'job.label.komplettDeltaBook']]);
  assert.ok(jobs[0].params.name);
});

test('unverändertes Buch: kein Job', async () => {
  await analysed(U);
  assert.deepEqual(await eingereiht(), []);
});

test('offener Zeitstrahl wird auch ohne geänderten Abschnitt nachgeholt', async () => {
  await analysed(U);
  require('../../db/komplett-zeitstrahl-stand').openTimeline(B, U);
  assert.equal((await eingereiht()).length, 1);
});

test('nie analysiert: kein Job, auch nicht für den zweiten User am selben Buch', async () => {
  access.grantAccess(B, V, 'editor', U);
  await analysed(U);
  seedBook({ 9702: 'Neu geschrieben.' });
  assert.deepEqual((await eingereiht()).map(j => j.email), [U]);
});

test('unter der Rolle editor: kein Job, wie im Dialog', async () => {
  access.grantAccess(B, V, 'lektor', U);
  await analysed(V);
  seedBook({ 9702: 'Neu geschrieben.' });
  assert.deepEqual(await eingereiht(), []);
});

test('grosser Umbau: kein Job, dafür ist der Volllauf da', async () => {
  await analysed(U);
  seedBook({ 9701: 'Neu.', 9702: 'Neu.' });
  assert.deepEqual(await eingereiht(), []);
});

test('laufende Analyse oder Prüfung: kein Job daneben', async () => {
  await analysed(U);
  seedBook({ 9702: 'Neu geschrieben.' });
  for (const type of ['komplett-analyse', 'kontinuitaet']) {
    busy.clear(); busy.add(type);
    assert.deepEqual(await eingereiht(), [], type);
  }
});

test('Provider je User über sein KI-Profil: lokales Modell und fehlender Key fallen weg', async () => {
  await analysed(U);
  seedBook({ 9702: 'Neu geschrieben.' });
  settings.set('ai.provider', 'ollama');
  assert.deepEqual(await eingereiht(), [], 'lokal');
  appUsers.setAiProfile(U, aiProfiles.createProfile({ name: 'Claude Nacht', provider: 'claude' }).id);
  assert.equal((await eingereiht()).length, 1, 'Cloud-Profil trotz lokaler Vorgabe');
  settings.set('ai.claude.api_key', '');
  assert.deepEqual(await eingereiht(), [], 'ohne Key');
});

test('nicht registriert: lib/cron.js ruft ihn nicht auf', () => {
  const src = require('node:fs').readFileSync(require.resolve('../../lib/cron.js'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(src, /runKomplett(Delta|Analyse)All/);
});
