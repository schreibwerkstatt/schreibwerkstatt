// State-Modell, Abgleich im Hintergrund: Antworten nach einem Buchwechsel, Start
// des vollen Collab-Polls, wiederholbarer Baum-Nachzug, gedrosselter Meta-Abgleich,
// Abschluss-Meldung während eines laufenden Job-Abrufs, Konfig-Cache nach
// geänderten Einstellungen.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: '1', pages: [], books: [] };
const winEvents = [];
globalThis.window = {
  Alpine: { store: () => nav },
  dispatchEvent: (e) => { winEvents.push(e); },
  addEventListener() {}, removeEventListener() {},
};
globalThis.document = {
  hidden: false, visibilityState: 'visible', addEventListener() {},
  createElement: () => ({ innerHTML: '', querySelectorAll: () => [], querySelector: () => null }),
};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };

const { appCollabMethods } = await import('../../public/js/app/app-collab.js');
const { appCollabStreamMethods } = await import('../../public/js/app/app-collab-stream.js');
const { treeCatchUpMethods } = await import('../../public/js/book/tree/catchup.js');
const { startPoll } = await import('../../public/js/cards/job-helpers.js');

const { startEventStream } = await import('../../public/js/event-stream.js');

// Offener Event-Stream ohne Server.
function openFakeStream() {
  let src;
  globalThis.EventSource = class {
    constructor() { src = this; this.on = {}; }
    addEventListener(type, cb) { this.on[type] = cb; }
    emit(type, data) { this.on[type]({ data: JSON.stringify(data) }); }
    close() {}
  };
  document.readyState = 'complete';
  startEventStream();
  src.on.open();
  return src;
}

const flush = () => new Promise(r => setTimeout(r, 0));
function ctx(over = {}) {
  nav.selectedBookId = '1'; nav.pages = [];
  return {
    ...appCollabStreamMethods, ...appCollabMethods, ...treeCatchUpMethods,
    bookSharedFlags: {}, currentPage: null,
    $store: { nav, collab: { recentRemoteEdits: new Map(), livePresenceByPage: {}, _lastSent: {}, _collabSince: null } },
    _detachCollabStream() {}, _attachCollabStream() {},
    ...over,
  };
}
const json = (body) => ({ ok: true, status: 200, json: async () => body });

test('Antwort von /changes nach dem Buchwechsel wird verworfen', async () => {
  const c = ctx();
  let answer;
  globalThis.fetch = () => new Promise(r => { answer = r; });
  const applied = [];
  c._applyCollabChanges = (x) => applied.push(x);
  const run = c._collabFetchChanges('1');
  nav.selectedBookId = '2';
  answer(json({ now: '2026-01-01T00:00:00.000Z', changes: [{ page_id: 5 }] }));
  await run;
  assert.deepEqual(applied, []);
  assert.equal(c.$store.collab._collabSince, null);
});

test('Presence und Geräte-Ping nach dem Buchwechsel werden verworfen', async () => {
  const c = ctx();
  c._reconcileFullCollabPoll = () => { throw new Error('nicht für das alte Buch'); };
  const answers = [];
  globalThis.fetch = () => new Promise(r => answers.push(r));
  const a = c._collabFetchPresence('1');
  const b = c._sendBookDevicePing('1');
  nav.selectedBookId = '2';
  for (const r of answers) r(json({ presence: [{ page_id: 9 }], self_book_device_count: 3 }));
  await Promise.all([a, b]);
  assert.deepEqual(c.$store.collab.livePresenceByPage, {});
  assert.notEqual(c.$store.collab._selfBookDeviceCount, 3);
});

test('Cursor des Polls läuft nur vorwärts', async () => {
  const c = ctx();
  c.$store.collab._collabSince = '2026-01-02T00:00:00.000Z';
  globalThis.fetch = async () => json({ now: '2026-01-01T00:00:00.000Z', changes: [] });
  await c._collabFetchChanges('1');
  assert.equal(c.$store.collab._collabSince, '2026-01-02T00:00:00.000Z');
});

test('Geräte-Ping im Einzelbuch lässt Marker und Toast des anderen Tabs stehen', () => {
  const c = ctx();
  c.$store.collab.recentRemoteEdits = new Map([[6, {}]]);
  c.$store.collab.collabToast = { pageId: 6 };
  c.$store.collab._selfBookDeviceCount = 1;
  c._reconcileFullCollabPoll('1');
  assert.equal(c.$store.collab.recentRemoteEdits.size, 1);
  assert.ok(c.$store.collab.collabToast);
});

test('Start des vollen Polls fragt einmal nach, was vor seiner Basislinie lag', () => {
  const c = ctx();
  const probes = [];
  c._collabPollOnce = () => {};
  c._checkTreeDrift = (id, o) => probes.push([id, o?.force]);
  c._ensureFullCollabPoll('1');
  clearInterval(c.$store.collab._collabPollTimer);
  assert.deepEqual(probes, [['1', true]]);
});

test('_startCollabPoll lässt die Anwesenheit eines offenen Edits stehen', () => {
  const c = ctx();
  let stopped = 0;
  c._stopPresenceHeartbeat = () => { stopped++; };
  c._sendBookDevicePing = () => {};
  c._startCollabPoll('1');
  assert.equal(stopped, 0);
  c._stopCollabPoll();
  assert.equal(stopped, 1);
});

test('Gescheiterter Struktur-Nachzug wird beim nächsten Melden wiederholt', async () => {
  const c = ctx({ treeLoading: false, _treeStructureAt: 'A' });
  assert.equal(c._structureDrifted('B'), true);
  assert.equal(c._structureDrifted('B'), false, 'je Stand einmal');
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const warn = console.warn; console.warn = () => {};
  try { await c._catchUpTree('structure'); } finally { console.warn = warn; }
  assert.equal(c._structureDrifted('B'), true);
});

test('Leeres Buch: die Drift-Probe fragt nach der Struktur', async () => {
  const c = ctx({ _treeStructureAt: 'A' });
  const reasons = [];
  c._scheduleTreeCatchUp = (r) => reasons.push(r);
  globalThis.fetch = async () => json({ structure_at: 'B', changes: [{ page_id: 1, updated_at: 'x' }] });
  await c._checkTreeDrift('1', { force: true });
  assert.deepEqual(reasons, ['structure']);
  // Baum noch gar nicht geladen: weiterhin keine Probe.
  const d = ctx();
  globalThis.fetch = async () => { throw new Error('darf nicht fragen'); };
  await d._checkTreeDrift('1', { force: true });
});

test('Zweiter Meta-Abgleich im Drosselfenster wird nachgeholt, je Buch', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const c = ctx();
  let runs = 0;
  c._onBookMetaChanged = () => { runs++; };
  c._resyncBookMeta();
  assert.equal(runs, 1);
  c._resyncBookMeta();
  c._resyncBookMeta();
  assert.equal(runs, 1);
  t.mock.timers.tick(30_000);
  assert.equal(runs, 2, 'einmal nachgeholt');
  nav.selectedBookId = '2';
  c._resyncBookMeta();
  assert.equal(runs, 3, 'anderes Buch wartet nicht auf das Fenster des ersten');
});

test('Job-Abschluss während eines laufenden Abrufs: sofort erneut fragen', async (t) => {
  t.after(() => clearInterval(c._t));
  const src = openFakeStream();
  const answers = [];
  globalThis.fetch = () => new Promise(r => answers.push(r));
  const c = { _t: null };
  let done = 0;
  startPoll(c, { timerProp: '_t', jobId: '77', intervalMs: 100000, onDone: () => { done++; } });
  src.emit('job', { id: '77', status: 'done' });
  assert.equal(answers.length, 1, 'der Sofort-Tick ist noch unterwegs');
  answers.shift()(json({ id: '77', status: 'running' }));
  await flush(); await flush();
  assert.equal(answers.length, 1, 'gemerkter Anstoss fragt gleich nochmals');
  answers.shift()(json({ id: '77', status: 'done' }));
  await flush(); await flush();
  assert.equal(done, 1);
  clearInterval(c._t);
});
