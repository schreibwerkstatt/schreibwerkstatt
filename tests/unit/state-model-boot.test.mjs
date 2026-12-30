// State-Modell, Start und Nachladen: verschachtelte Partials ohne Netz, Namensliste
// nach einem Ausfall, Konfig-Kopie nach geänderten Einstellungen, Antworten der
// Sync-Reiter nach einem Buchwechsel, laufender Ordner-Import.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: '1', pages: [], books: [] };
const listeners = {};
globalThis.window = {
  addEventListener(type, fn) { (listeners[type] ||= new Set()).add(fn); },
  removeEventListener(type, fn) { listeners[type]?.delete(fn); },
  dispatchEvent() {},
};
globalThis.document = { visibilityState: 'visible', hidden: false, addEventListener() {}, getElementById: () => null, createElement: () => ({ innerHTML: '', querySelectorAll: () => [] }) };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, serviceWorker: { controller: {} } }, configurable: true });
const cards = {};
globalThis.Alpine = { store: () => nav, data: (n, f) => { cards[n] = f; } };
window.Alpine = globalThis.Alpine;

const { appUiMethods } = await import('../../public/js/app/app-ui.js');
const pendingPrefs = await import('../../public/js/app/pending-prefs.js');
const { hubspotMethods } = await import('../../public/js/book/book-settings/hubspot.js');
const { blogMethods } = await import('../../public/js/book/book-settings/blog.js');
const { savePathMethods } = await import('../../public/js/book/book-settings/save-paths.js');
const { registerFolderImportCard } = await import('../../public/js/cards/folder-import-card.js');

const flush = () => new Promise(r => setTimeout(r, 0));

// Container mit Kind-Partials: `childElementCount` steigt mit dem Einsetzen.
function slot(id, kids = []) {
  const el = { id, childElementCount: 0, kids };
  el.querySelectorAll = () => (el.childElementCount ? kids : []);
  return el;
}
function partialCtx(root, fails) {
  document.getElementById = (id) => (id === root.id ? root : null);
  const loaded = [];
  return {
    ...appUiMethods, loaded,
    async _injectPartial(el, name) {
      await flush();
      if (fails.has(name)) throw new Error('offline');
      loaded.push(name);
      el.childElementCount = 1;
    },
  };
}

test('gescheitertes Kind-Partial: Karte gilt nicht als geladen, nächster Aufruf füllt nur die Lücke', async () => {
  const root = slot('partial-karte', [slot('partial-kopf'), slot('partial-liste')]);
  const fails = new Set(['liste']);
  const c = partialCtx(root, fails);
  assert.equal(await c._ensurePartial('karte'), false);
  fails.clear();
  assert.equal(await c._ensurePartial('karte'), true);
  assert.deepEqual(c.loaded, ['karte', 'kopf', 'liste']);
  assert.equal(await c._ensurePartial('karte'), true);
});

test('zweiter Aufruf wartet auf die Kind-Partials des ersten', async () => {
  const kid = slot('partial-kopf');
  const root = slot('partial-karte', [kid]);
  const c = partialCtx(root, new Set());
  const first = c._ensurePartial('karte');
  while (!root.childElementCount) await flush();
  await c._ensurePartial('karte');
  assert.equal(kid.childElementCount, 1);
  await first;
});

test('Namensliste: ein Ausfall leert sie nicht, beim Wiederverbinden wird sie geholt', async () => {
  let ok = true;
  globalThis.fetch = async () => {
    if (!ok) throw new TypeError('fetch failed');
    return { ok: true, status: 200, json: async () => ({ users: [{ email: 'a@example.org', display_name: 'A B' }] }) };
  };
  const c = { ...appUiMethods };
  await c._loadUsersLight();
  ok = false;
  await c._loadUsersLight();
  assert.equal(c._usersByEmail.size, 1);

  const fresh = { ...appUiMethods };
  await fresh._loadUsersLight();
  assert.equal(fresh._usersByEmail.size, 0);
  ok = true;
  for (const fn of [...(listeners.online || [])]) fn();
  await flush(); await flush();
  assert.equal(fresh._usersByEmail.size, 1);
});

test('Kürzel aus einem Namen mit Klammer', () => {
  const c = { ...appUiMethods, _usersByEmail: new Map([['d@example.org', { display_name: 'Dev (lokal)' }]]) };
  assert.equal(c.userInitials('d@example.org'), 'DL');
});

test('Konfig-Kopie wird nur mit Service Worker nachgezogen', async () => {
  const { refreshConfigCopy } = pendingPrefs;
  const urls = [];
  globalThis.fetch = async (u) => { urls.push(u); return { ok: true }; };
  refreshConfigCopy();
  navigator.serviceWorker.controller = null;
  refreshConfigCopy();
  navigator.serviceWorker.controller = {};
  assert.deepEqual(urls, ['/config?__fresh=1']);
});

function settings(extra) {
  nav.selectedBookId = '1';
  let answer;
  globalThis.fetch = () => new Promise(r => { answer = r; });
  window.__app = { t: (k) => k, tRaw: (k) => k, appConfirm: async () => true };
  const c = {
    ...savePathMethods, ...hubspotMethods, ...blogMethods, _formBookId: '1',
    hubspotForm: { token: 'x', blogId: 'b', authorId: 'a' }, hubspotConnection: null, hubspotBusy: null, hubspotMessage: '', hubspotError: '',
    blogForm: { baseUrl: 'https://example.org', username: 'u', password: 'p' }, blogConnection: null, blogBusy: null, blogMessage: '', blogError: '',
    ...extra,
  };
  return { c, answer: (body, ok = true) => answer({ ok, status: ok ? 200 : 502, json: async () => body, headers: { get: () => 'application/json' } }) };
}
const switchBook = (c) => { nav.selectedBookId = '2'; c._formBookId = '2'; };

test('Verbindung speichern: die Antwort landet nicht im Formular des nächsten Buchs', async () => {
  for (const [save, conn, busy, msg] of [
    ['saveHubspotConnection', 'hubspotConnection', 'hubspotBusy', 'hubspotMessage'],
    ['saveBlogConnection', 'blogConnection', 'blogBusy', 'blogMessage'],
  ]) {
    const { c, answer } = settings();
    const run = c[save]();
    await flush();
    switchBook(c);
    c[busy] = 'test'; // läuft schon fürs neue Buch
    answer({ connection: { id: 7 } });
    await run;
    assert.equal(c[conn], null, save);
    assert.equal(c[busy], 'test', save);
    assert.equal(c[msg], '', save);
  }
});

test('Trennen: nach einem Buchwechsel während der Rückfrage wird nichts getrennt', async () => {
  for (const name of ['disconnectHubspot', 'disconnectBlog']) {
    const { c } = settings();
    let calls = 0;
    globalThis.fetch = async () => { calls++; return { ok: true, status: 200, json: async () => ({}) }; };
    window.__app.appConfirm = async () => { switchBook(c); return true; };
    assert.equal(typeof c[name], 'function', name);
    await c[name]();
    assert.equal(calls, 0, name);
  }
});

test('Abgleich starten: Buchwechsel während der Rückfrage startet ihn nicht im anderen Buch', async () => {
  for (const [name, prop] of [['startBlogReconcile', 'blogReconcileJobId'], ['startHubspotImages', 'hubspotImagesJobId']]) {
    const { c } = settings();
    let calls = 0;
    globalThis.fetch = async () => { calls++; return { ok: true, status: 200, json: async () => ({ jobId: 'j' }) }; };
    window.__app.appConfirm = async () => { switchBook(c); return true; };
    await c[name]();
    assert.equal(calls, 0, name);
    assert.ok(!c[prop], name);
  }
});

function importCard() {
  registerFolderImportCard();
  const c = cards.folderImportCard();
  c.$watch = () => {};
  c._lifecycle = null;
  return c;
}

test('geöffnete Datei während eines laufenden Imports bleibt stehen', () => {
  const c = importCard();
  c.busy = true; c.jobId = 'j1';
  window.__pendingImportFile = { file: { name: 'x.swbook', size: 1 }, kind: 'swbook' };
  c._takeLaunchedFile();
  assert.equal(c.jobId, 'j1');
  assert.ok(window.__pendingImportFile);
  c.busy = false;
  c._takeLaunchedFile();
  assert.equal(c.fileName, 'x.swbook');
  assert.equal(window.__pendingImportFile, null);
});

test('fertiger Import reisst nicht aus dem Buch, in dem inzwischen gearbeitet wird', async () => {
  const c = importCard();
  const calls = [];
  window.__app = { showFolderImportCard: true, t: (k) => k, loadBooks: async () => calls.push('books'), _switchToBook: async () => calls.push('switch') };
  nav.selectedBookId = '2';
  c._startedInBook = '1';
  c.result = { bookId: 9 };
  await c._enterImportedBook(9);
  assert.deepEqual(calls, ['books']);
  assert.equal(nav.selectedBookId, '2');
});
