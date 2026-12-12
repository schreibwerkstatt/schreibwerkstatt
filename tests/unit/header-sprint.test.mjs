// Schreibsprint im Header (cards/header-sprint.js + cards/sprint-store.js) ohne
// Browser: Speichern nach langer Abwesenheit, mehrere Tabs, nur eigene Saves,
// erneutes Speichern nach Fehler, Sprint eines anderen Kontos im selben Browser.
// Doku: docs/my-stats.md#sprints.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const stores = {};
const listeners = {};
const storage = new Map();
globalThis.window = globalThis.window || {};
let factory = null;
window.Alpine = {
  data: (name, f) => { if (name === 'headerSprint') factory = f; },
  store: (name, value) => { if (value !== undefined) stores[name] = value; return stores[name]; },
};
globalThis.Alpine = window.Alpine;
window.addEventListener = (type, fn) => { (listeners[type] ||= []).push(fn); };
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
};
window.__app = { t: (k) => k, tn: (k, n) => `${k}:${n}`, tokEsts: {} };

const { registerSprintStore, noteOwnSprintChars } = await import('../../public/js/cards/sprint-store.js');
const { registerHeaderSprint } = await import('../../public/js/cards/header-sprint.js');
registerHeaderSprint();

const START = '2026-12-12T10:00:00.000Z';
let posts = [];
let failNext = false;

function boot({ running = null, user = 'ich@test.dev', selected = '7' } = {}) {
  storage.clear();
  for (const k of Object.keys(listeners)) delete listeners[k];
  if (running) storage.set('sw_sprint', JSON.stringify(running));
  registerSprintStore();
  stores.nav = { selectedBookId: selected, pages: [{ id: 1 }] };
  stores.session = { currentUser: user ? { email: user } : null };
  stores.shell = { uiLocale: 'de' };
  window.__app.tokEsts = { 1: { chars: 1000, words: 100, tok: 250 } };
  const c = factory();
  c.$watch = () => {};
  return c;
}

beforeEach(() => {
  posts = [];
  failNext = false;
  globalThis.fetch = async (url, opts) => {
    posts.push({ url, body: JSON.parse(opts.body) });
    if (failNext) { failNext = false; return { ok: false, status: 500 }; }
    return { ok: true, status: 201, json: async () => ({ id: 1 }) };
  };
});

test('Reload: gespeicherter Sprint mit String-Buch-ID läuft weiter', () => {
  boot({ running: { bookId: '7', startedAt: START, plannedSeconds: 900, goalChars: null, charsStart: 1000, ownChars: 5 } });
  assert.ok(stores.sprint.running, 'Sprint nach Reload verloren');
  assert.equal(stores.sprint.running.bookId, '7');
});

test('Zeit-Sprint nach langer Abwesenheit: gespeichert wird die geplante Dauer, nicht die Wanduhr', async () => {
  const c = boot({ running: { bookId: '7', startedAt: new Date(Date.now() - 3 * 3600e3).toISOString(), plannedSeconds: 1500, goalChars: null, charsStart: 1000, ownChars: 300 } });
  await c.finish();
  assert.equal(posts.length, 1);
  const b = posts[0].body;
  assert.equal(Date.parse(b.ended_at) - Date.parse(b.started_at), 1500 * 1000);
  assert.equal(stores.sprint.result.seconds, 1500);
  assert.equal(b.chars_end, 1300, 'Ende = Start + eigene Zeichen');
});

test('Eigene Saves zählen, andere Bücher nicht; Stand landet in localStorage', () => {
  boot({ running: { bookId: '7', startedAt: START, plannedSeconds: 900, goalChars: null, charsStart: 1000, ownChars: 0 } });
  noteOwnSprintChars('7', 120);
  noteOwnSprintChars('8', 999);
  noteOwnSprintChars(7, -20);
  assert.equal(stores.sprint.running.ownChars, 100);
  assert.equal(JSON.parse(storage.get('sw_sprint')).ownChars, 100);
});

test('Eigene Saves zweier Tabs addieren sich über localStorage', () => {
  boot({ running: { bookId: '7', startedAt: START, plannedSeconds: 900, goalChars: null, charsStart: 1000, ownChars: 0 } });
  // Der andere Tab hat inzwischen 50 Zeichen gespeichert; dieser Tab hat das Event noch nicht gesehen.
  storage.set('sw_sprint', JSON.stringify({ ...stores.sprint.running, ownChars: 50 }));
  noteOwnSprintChars('7', 30);
  assert.equal(stores.sprint.running.ownChars, 80);
});

test('Anderer Tab beendet oder startet den Sprint: dieser Tab übernimmt den Stand', () => {
  boot({ running: { bookId: '7', startedAt: START, plannedSeconds: 900, goalChars: null, charsStart: 1000, ownChars: 0 } });
  assert.ok(listeners.storage?.length, 'kein storage-Listener');
  storage.delete('sw_sprint');
  for (const fn of listeners.storage) fn({ key: 'sw_sprint', newValue: null });
  assert.equal(stores.sprint.running, null, 'zweiter Tab würde den Sprint sonst doppelt speichern');
  const next = { bookId: '7', startedAt: START, plannedSeconds: null, goalChars: 500, charsStart: 0, ownChars: 0 };
  for (const fn of listeners.storage) fn({ key: 'sw_sprint', newValue: JSON.stringify(next) });
  assert.equal(stores.sprint.running.goalChars, 500);
  for (const fn of listeners.storage) fn({ key: 'anderes', newValue: null });
  assert.ok(stores.sprint.running, 'fremder Schlüssel ändert nichts');
});

test('Speichern scheitert: Bilanz bleibt, «Erneut speichern» schickt denselben Sprint', async () => {
  const c = boot({ running: { bookId: '7', startedAt: new Date(Date.now() - 600e3).toISOString(), plannedSeconds: 900, goalChars: null, charsStart: 1000, ownChars: 40 } });
  failNext = true;
  await c.finish();
  assert.ok(stores.sprint.result, 'Bilanz weg');
  assert.equal(stores.sprint.result.saved, false);
  assert.ok(stores.sprint.error);
  assert.equal(c.canRetrySave(), true);
  await c.retrySave();
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1].body, posts[0].body);
  assert.equal(stores.sprint.result.saved, true);
  assert.equal(stores.sprint.error, '');
  assert.equal(c.canRetrySave(), false);
});

test('Sprint eines anderen Kontos im selben Browser wird nicht übernommen', () => {
  const c = boot({ running: { bookId: '7', startedAt: START, plannedSeconds: 900, goalChars: null, charsStart: 1000, ownChars: 0, user: 'jemand@test.dev' } });
  c._tick();
  assert.equal(stores.sprint.running, null);
  assert.ok(storage.get('sw_sprint'), 'der fremde Sprint bleibt im Speicher, gehört nicht diesem Konto');
});

test('Eigener Save (alle drei Editoren rufen _syncPageStatsAfterSave) schreibt das Delta gut', async () => {
  window.dispatchEvent = window.dispatchEvent || (() => true);
  globalThis.CustomEvent = globalThis.CustomEvent || class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
  const { treeStatsMethods } = await import('../../public/js/book/tree/stats.js');
  boot({ running: { bookId: '7', startedAt: START, plannedSeconds: 900, goalChars: null, charsStart: 1000, ownChars: 0 } });
  const root = {
    tokEsts: { 1: { chars: 10, words: 2, tok: 3 } },
    $store: { nav: { selectedBookId: '7' } },
  };
  const sync = (page, html) => treeStatsMethods._syncPageStatsAfterSave.call(root, page, html);
  sync({ id: 1 }, '<p>' + 'a'.repeat(40) + '</p>');
  assert.equal(stores.sprint.running.ownChars, 30, '10 → 40 Zeichen');
  sync({ id: 1 }, '<p>' + 'a'.repeat(40) + '</p>');
  assert.equal(stores.sprint.running.ownChars, 30, 'gleicher Stand (Focus-Exit) zählt nicht doppelt');
  sync({ id: 1 }, '<p>' + 'a'.repeat(25) + '</p>');
  assert.equal(stores.sprint.running.ownChars, 15, 'Löschen zieht ab');
  sync({ id: 99 }, '<p>' + 'b'.repeat(500) + '</p>');
  assert.equal(stores.sprint.running.ownChars, 15, 'Abschnitt ohne bekannten Stand (Buch lädt noch): nicht raten');
  root.$store.nav.selectedBookId = '8';
  root.tokEsts[2] = { chars: 0, words: 0, tok: 0 };
  sync({ id: 2 }, '<p>anderes Buch</p>');
  assert.equal(stores.sprint.running.ownChars, 15, 'Save in einem anderen Buch');
});

test('Abschnitt teilen bleibt netto null: der Schwanz startet bei 0, bevor er gezählt wird', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../public/js/editor/notebook/edit/split.js', import.meta.url), 'utf8');
  const base = src.indexOf('[res.tail.id]: { tok: 0, words: 0, chars: 0 }');
  const sync = src.indexOf('_syncPageStatsAfterSave?.(res.tail');
  assert.ok(base > 0 && sync > base, 'ohne Ausgangsstand zählt nur der Kopf (als Minus)');
});

test('Start merkt Konto und beginnt bei null eigenen Zeichen', () => {
  const c = boot();
  stores.sprint.mode = 'time';
  stores.sprint.minutes = 15;
  c.start();
  const r = stores.sprint.running;
  assert.equal(r.user, 'ich@test.dev');
  assert.equal(r.ownChars, 0);
  assert.equal(r.charsStart, 1000);
  assert.equal(r.bookId, '7');
});
