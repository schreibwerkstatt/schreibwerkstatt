// State-Modell: Antworten, die nach einem Buch-, Abschnitts- oder Profilwechsel
// eintreffen. Der Lauf bzw. Schreibvorgang gilt, die Ansicht des neuen Ziels
// bleibt unberührt.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: '1', pages: [], books: [], tree: [] };
const ls = new Map();
globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, __app: null };
globalThis.document = {
  visibilityState: 'visible', hidden: false, addEventListener() {}, getElementById: () => null, fullscreenElement: null,
  createElement: () => ({ innerHTML: '', querySelectorAll: () => [], querySelector: () => null }),
};
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k),
};
const cards = {};
globalThis.Alpine = { store: () => nav, data: (n, f) => { cards[n] = f; } };
window.Alpine = globalThis.Alpine;

const { rechercheCrosscheckMethods, rechercheCrosscheckState } = await import('../../public/js/book/recherche/crosscheck.js');
const { jobsMethods } = await import('../../public/js/figur-werkstatt/jobs.js');
const { appCollabLockMethods } = await import('../../public/js/app/app-collab-lock.js');
const { registerDocxExportCard } = await import('../../public/js/cards/docx-export-card.js');
const bookscope = await import('../../public/js/app/app-view/bookscope.js');
const { appNavigationMethods } = await import('../../public/js/app/app-navigation.js');

const flush = () => new Promise(r => setTimeout(r, 0));
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, headers: { get: () => 'application/json' } });
function pendingFetch() {
  let done;
  globalThis.fetch = () => new Promise(r => { done = r; });
  return (r) => done(r);
}

test('Recherche-Abgleich: Buchwechsel vor der Startantwort hängt den Lauf nicht ans neue Buch', async () => {
  nav.selectedBookId = '1';
  window.__app = { t: (k) => k };
  const c = { ...rechercheCrosscheckMethods, ...rechercheCrosscheckState() };
  const answer = pendingFetch();
  const run = c.runCrosscheck();
  await flush();
  nav.selectedBookId = '2';
  Object.assign(c, rechercheCrosscheckState());
  answer(json({ jobId: 'j1' }));
  await run;
  const timer = c._crosscheckTimer;
  clearInterval(timer);
  assert.equal(timer, null);
});

test('Werkstatt-Konsistenzprüfung: der Lauf des alten Buchs belegt die neue Karte nicht', async () => {
  nav.selectedBookId = '1';
  window.__app = { t: (k) => k };
  const c = { ...jobsMethods, consistencyLoading: false, selectedDraft: () => ({ id: 5 }), isDirty: () => false };
  const answer = pendingFetch();
  const run = c.runConsistency();
  await flush();
  nav.selectedBookId = '2';
  c._consistencyJobId = null; c.consistencyLoading = false;
  answer(json({ jobId: 'j2' }));
  await run;
  clearInterval(c._consistencyPollTimer);
  assert.equal(c._consistencyJobId, null);
});

test('späte Heartbeat-Antwort lässt die Sperre des neuen Abschnitts stehen', async () => {
  for (const status of [423, 404, 200]) {
    const lock = { pageId: 2 };
    const c = {
      ...appCollabLockMethods, editMode: true, currentPage: { id: 1 },
      $store: { nav, collab: { _currentEditLock: { pageId: 1 }, _lockHeartbeatTimer: null, foreignEditLock: null } },
    };
    const answer = pendingFetch();
    const run = c._sendLockHeartbeat(1);
    c.currentPage = { id: 2 };
    c.$store.collab._currentEditLock = lock;
    c.$store.collab._lockHeartbeatTimer = 99;
    answer(json({ lock: { pageId: 1 } }, status));
    await run;
    assert.equal(c.$store.collab._currentEditLock, lock, String(status));
    assert.equal(c.$store.collab._lockHeartbeatTimer, 99, String(status));
    assert.equal(c.$store.collab.foreignEditLock, null, String(status));
  }
});

test('Word-Profil: Wechsel während des Speicherns behält das neu gewählte', async () => {
  registerDocxExportCard();
  window.__app = { t: (k) => k, tError: () => '' };
  const c = cards.docxExportCard();
  c._flashSaved = () => {};
  c.profiles = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
  c.activeProfile = { id: 1, name: 'A2', config: {} };
  const answer = pendingFetch();
  const save = Object.keys(c).find(k => typeof c[k] === 'function' && String(c[k]).includes('/docx-export/profiles/${id}') && String(c[k]).includes("'PUT'"))
    || Object.keys(c).find(k => typeof c[k] === 'function' && String(c[k]).includes("method: 'PUT'"));
  const run = c[save]();
  await flush();
  c.activeProfile = c.profiles[1];
  answer(json({ id: 1, name: 'A2', config: {} }));
  await run;
  assert.equal(c.activeProfile.id, 2);
  assert.equal(c.profiles[0].name, 'A2');
});

test('Aufwachen im Editor ohne Netz plant einen zweiten Versuch', async () => {
  const methods = Object.values(bookscope).find(v => v && v._refreshAfterWake);
  let retries = 0;
  const c = {
    ...methods, editMode: true, editDirty: false, isAdminOnly: false,
    currentPage: { id: 1, updated_at: '2026-01-01T00:00:00Z' },
    $store: { nav, session: { sessionExpired: false } },
    _scheduleWakeRetry() { retries++; },
  };
  globalThis.fetch = async (u) => { if (String(u).startsWith('/config')) return json({}); throw new TypeError('Failed to fetch'); };
  await c._refreshAfterWake();
  assert.equal(retries, 1);
});

test('Ereignisse einer Figur: das früher gewählte Ereignis steht nicht mehr in der Adresse', async () => {
  const catalogUi = { selectedEreignisId: 5, ereignisseFilters: {} };
  const c = {
    ...appNavigationMethods, showEreignisseCard: true, $store: { nav, catalogUi },
    _beginNavigation() {}, _endNavigation() {},
  };
  await c.openEreignisseMitFigur('fig_1');
  assert.equal(catalogUi.selectedEreignisId, null);
  assert.equal(catalogUi.ereignisseFilters.figurId, 'fig_1');
});
