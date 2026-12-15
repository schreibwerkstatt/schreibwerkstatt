// Job-Queue (routes/jobs/shared/): Sichtbarkeit, Fehler ausserhalb des
// Job-try und die zwei Spuren (allgemein / interaktiv reserviert).
//
// Reihenfolge der Abschnitte ist gewollt: die Spur-Tests drehen an
// jobs.max_concurrent/interactive_slots und setzen erst am Ende auf Default
// zurück; Sichtbarkeit und Fehlerpfad laufen davor mit Default-Settings.
//
// Lauf: `node --test tests/unit/job-queue.test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'module';
import { useTmpDb } from './_helpers/tmp-db.js';
import { seedBook } from './_helpers/seed.js';

const require = createRequire(import.meta.url);
useTmpDb('job-queue');
delete process.env.ADMIN_EMAIL;
require('../../db/migrations');
const { db } = require('../../db/connection');
const appSettings = require('../../lib/app-settings');
const appUsers = require('../../db/app-users');
const bookAccess = require('../../db/book-access');
const { createJob, enqueueJob, completeJob, failJob, jobs, jobQueue } = require('../../routes/jobs/shared');
const { _slotUsage } = require('../../routes/jobs/shared/queue');
const { queuePosition, isInteractiveJobType } = require('../../routes/jobs/shared/state');
const { jobView, queueItems, hasQueuedJob, isJobVisibleTo } = require('../../routes/jobs/shared/serialize');

async function waitFor(pred, ms = 2000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

// ── Sichtbarkeit in Job-Leiste und Stream (serialize.js) ─────────────────────
//   • eigene Jobs sieht nur ihr User;
//   • Buch-System-Jobs (Embedding-Indizes, userEmail null) sieht jeder mit Zugriff
//     aufs Buch — ohne Abbrechen-Knopf;
//   • andere Jobs ohne User bleiben unsichtbar.

appUsers.createUser({ email: 'alice@x.ch', displayName: 'Alice' });
appUsers.createUser({ email: 'eve@x.ch', displayName: 'Eve' });
seedBook(db, { id: 2001, name: 'Buch A', owner: 'alice@x.ch' });
bookAccess.grantAccess(2001, 'alice@x.ch', 'owner', 'test');

test('Embedding-Index: sichtbar mit Buchzugriff, nicht abbrechbar; ohne Zugriff unsichtbar', () => {
  const id = createJob('embed-index', 2001, null, 'job.label.embedIndex', null, 2001);
  const chatId = createJob('chat-embed-index', 2001, null, 'job.label.chatEmbedIndex', null, 2001);
  const mine = queueItems('alice@x.ch');
  for (const jid of [id, chatId]) {
    const item = mine.find(j => j.id === jid);
    assert.ok(item, jid);
    assert.equal(item.canCancel, false);
  }
  assert.ok(hasQueuedJob('alice@x.ch'));
  assert.ok(!queueItems('eve@x.ch').some(j => j.id === id || j.id === chatId));
  assert.ok(!hasQueuedJob('eve@x.ch'));
  assert.ok(!isJobVisibleTo(jobs.get(id), null));
  jobs.delete(id); jobs.delete(chatId);
});

test('eigener Job: nur für seinen User, abbrechbar; anderer System-Job unsichtbar', () => {
  const own = createJob('review', 2001, 'eve@x.ch', 'x');
  const foreign = createJob('komplett-analyse', 2001, null, 'x');
  assert.equal(queueItems('eve@x.ch').find(j => j.id === own)?.canCancel, true);
  assert.ok(!queueItems('alice@x.ch').some(j => j.id === own));
  assert.ok(!queueItems('alice@x.ch').some(j => j.id === foreign));
  jobs.delete(own); jobs.delete(foreign);
});

// ── Fehler am Job-try vorbei ─────────────────────────────────────────────────
// Ein Fehler, der am try/catch des Job-Moduls vorbeigeht (viele run*Job rufen
// `await getPrompts()` VOR ihrem try), muss den Job terminal auf 'error' setzen.
// Sonst bleibt er ewig 'running', der Dedup-Slot belegt, und der Client pollt
// einen Job, der nie endet.

test('async-Fehler ausserhalb des Job-try → Job endet als error', async () => {
  const id = createJob('test-uncaught', null, null, 'x');
  enqueueJob(id, async () => { await Promise.resolve(); throw new Error('prompts kaputt'); });
  await waitFor(() => jobs.get(id)?.status === 'error');
  assert.equal(jobs.get(id).error, 'prompts kaputt');
});

test('synchroner Throw in fn → Job endet als error, Queue laeuft weiter', async () => {
  const id = createJob('test-sync-throw', null, null, 'x');
  enqueueJob(id, () => { throw new Error('sync'); });
  await waitFor(() => jobs.get(id)?.status === 'error');
  const id2 = createJob('test-after', null, null, 'x');
  let ran = false;
  enqueueJob(id2, async () => { ran = true; });
  await waitFor(() => ran);
});

test('bereits terminal verbuchter Job wird nicht ueberschrieben', async () => {
  const id = createJob('test-terminal', null, null, 'x');
  enqueueJob(id, async () => { failJob(id, new Error('erstes')); throw new Error('zweites'); });
  await waitFor(() => jobs.get(id)?.status === 'error');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(jobs.get(id).error, 'erstes');
});

// ── Zwei Spuren (queue.js) ───────────────────────────────────────────────────
//   • allgemeine Slots (`jobs.max_concurrent`) für alle Typen, FIFO;
//   • reservierte Slots (`jobs.interactive_slots`) nur für interaktive Typen
//     (Chats, Synonyme) — ein Chat-Turn wartet nie hinter einer langen Analyse.
//   • Warteposition zählt innerhalb der eigenen Spur.

// Job, der läuft, bis der Test ihn freigibt.
function gated(type) {
  let release;
  const done = new Promise((r) => { release = r; });
  const id = createJob(type, 'b1', null, 'x');
  let started = false;
  enqueueJob(id, async () => { started = true; await done; completeJob(id, {}); });
  return { id, release, started: () => started };
}

test('interaktive Typen: die fünf Chats + Synonyme, keine Analyse', () => {
  for (const t of ['chat', 'book-chat', 'research-chat', 'plot-chat', 'ideen-chat', 'synonym']) assert.ok(isInteractiveJobType(t), t);
  for (const t of ['komplett-analyse', 'review', 'check', 'blog-import']) assert.ok(!isInteractiveJobType(t), t);
});

test('Chat überholt wartende Analyse über den reservierten Slot; Analyse-FIFO bleibt', async () => {
  appSettings.set('jobs.max_concurrent', 1, { updatedBy: 'test@x' });
  appSettings.set('jobs.interactive_slots', 1, { updatedBy: 'test@x' });
  const heavy1 = gated('komplett-analyse');
  await waitFor(heavy1.started);
  const heavy2 = gated('review');
  const chat1 = gated('chat');
  const chat2 = gated('book-chat');
  await waitFor(chat1.started);
  assert.equal(heavy2.started(), false, 'zweite Analyse wartet auf den allgemeinen Slot');
  assert.equal(chat2.started(), false, 'zweiter Chat wartet (Reserve belegt, allgemeiner Slot belegt)');
  assert.deepEqual(_slotUsage(), { shared: 1, reserved: 1 });
  // Position je Spur: Analyse 1., Chat 1.
  assert.equal(queuePosition(heavy2.id), 1);
  assert.equal(queuePosition(chat2.id), 1);
  assert.deepEqual(jobView(jobs.get(chat2.id)).statusParams, { pos: 1 });

  // Reserve frei → wartender Chat startet, Analyse wartet weiter.
  chat1.release();
  await waitFor(chat2.started);
  assert.equal(heavy2.started(), false);
  // Allgemeiner Slot frei → Analyse startet.
  heavy1.release();
  await waitFor(heavy2.started);
  chat2.release(); heavy2.release();
  await waitFor(() => jobQueue.length === 0 && _slotUsage().shared === 0 && _slotUsage().reserved === 0);
});

test('interactive_slots = 0: Chat wartet wie früher hinter der Analyse', async () => {
  appSettings.set('jobs.max_concurrent', 1, { updatedBy: 'test@x' });
  appSettings.set('jobs.interactive_slots', 0, { updatedBy: 'test@x' });
  const heavy = gated('komplett-analyse');
  await waitFor(heavy.started);
  const chat = gated('chat');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(chat.started(), false);
  heavy.release();
  await waitFor(chat.started);
  chat.release();
  await waitFor(() => _slotUsage().shared === 0);
});

test('Chat nimmt einen freien allgemeinen Slot, wenn die Reserve belegt ist', async () => {
  appSettings.set('jobs.max_concurrent', 1, { updatedBy: 'test@x' });
  appSettings.set('jobs.interactive_slots', 1, { updatedBy: 'test@x' });
  const c1 = gated('chat');
  const c2 = gated('plot-chat');
  await waitFor(() => c1.started() && c2.started());
  assert.deepEqual(_slotUsage(), { shared: 1, reserved: 1 });
  c1.release(); c2.release();
  await waitFor(() => _slotUsage().shared === 0 && _slotUsage().reserved === 0);
});

test('Default jobs.interactive_slots = 2, jobs.max_concurrent = 1', () => {
  appSettings.remove('jobs.interactive_slots');
  appSettings.remove('jobs.max_concurrent');
  assert.equal(appSettings.get('jobs.interactive_slots'), 2);
  assert.equal(appSettings.get('jobs.max_concurrent'), 1);
});
