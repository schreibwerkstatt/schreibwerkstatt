// Geteilter Tages-Verlauf (app-view/bookscope.js#loadDailyProgress) über
// Mitternacht, bei Ladefehlern und bei einer Einstellungs-Änderung während des
// Ladens; dazu das Nachladen nach Import-Jobs.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

let calls = [];
let fail = new Set();
let settings = { buchtyp: 'roman', daily_goal_chars: 1500 };
let gate = null;
const target = new EventTarget();
globalThis.window = Object.assign(target, {});
globalThis.fetch = async (url) => {
  const u = String(url);
  calls.push(u);
  const body = u.includes('/booksettings/') ? settings : [{ recorded_at: '2026-12-29', chars: 5 }];
  if (gate) await gate;
  if ([...fail].some(f => u.includes(f))) return { ok: false, status: 404, clone() { return this; }, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => body };
};
const { bookscopeMethods } = await import('../../public/js/app/app-view/bookscope.js');
const { checkDayChange } = await import('../../public/js/app/boot/day-watch.js');
const { appJobsCoreMethods } = await import('../../public/js/app/app-jobs-core.js');
const { TEXT_JOB_TYPES, OVERVIEW_JOB_TYPES } = await import('../../public/js/cards/job-refresh-types.js');

const at = (iso) => mock.timers.setTime(Date.parse(iso));
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-29T20:00:00+01:00') });

const makeApp = () => ({
  $store: {
    nav: { selectedBookId: 5 }, session: {},
    progress: { dailyProgressBookId: null, dailyProgressStats: [], dailyProgressSettings: null, dailyProgressFailed: [], today: '2026-12-29' },
  },
  ...bookscopeMethods,
});
const verlauf = () => calls.filter(u => u.includes('/history/book-stats/')).length;

test.beforeEach(() => { calls = []; fail = new Set(); gate = null; at('2026-12-29T20:00:00+01:00'); });

test('Verlauf vom Vortag gilt nicht als wiederverwendbar', async () => {
  const app = makeApp();
  await app.loadDailyProgress(5);
  await app.loadDailyProgress(5, { reuse: true });
  assert.equal(verlauf(), 1, 'gleicher Tag: wiederverwendet');
  at('2026-12-30T08:00:00+01:00');
  await app.loadDailyProgress(5, { reuse: true });
  assert.equal(verlauf(), 2);
});

test('Tageswechsel: Datum sofort, Verlauf erst nach dem Nachtlauf', async () => {
  const app = makeApp();
  await app.loadDailyProgress(5);
  at('2026-12-30T00:01:00+01:00');
  checkDayChange(app);
  assert.equal(app.$store.progress.today, '2026-12-30');
  assert.equal(verlauf(), 1, 'der Vortags-Snapshot steht noch nicht');
  await app.loadDailyProgress(5);
  at('2026-12-30T00:11:00+01:00');
  checkDayChange(app);
  assert.equal(verlauf(), 3, 'auch ein um 00:01 geladener Verlauf wird erneuert');
});

test('Tageswechsel bei offener Übersicht: die Karte lädt, nicht der Kopf daneben', async () => {
  const app = makeApp();
  await app.loadDailyProgress(5);
  app.showBookOverviewCard = true;
  at('2026-12-30T08:00:00+01:00');
  const seen = [];
  target.addEventListener('card:refresh', (e) => seen.push(e.detail), { once: true });
  checkDayChange(app);
  assert.deepEqual(seen, [{ name: 'bookOverview', source: 'wake' }]);
  assert.equal(verlauf(), 1);
});

test('Tageswechsel, Verlauf fällt aus: neuer Versuch mit wachsendem Abstand statt jede Minute', async () => {
  const app = makeApp();
  await app.loadDailyProgress(5);
  app.showBookOverviewCard = true;
  let n = 0;
  const count = () => { n++; };
  target.addEventListener('card:refresh', count);
  for (let min = 0; min < 60; min++) {
    at(new Date(Date.parse('2026-12-30T08:00:00+01:00') + min * 60_000).toISOString());
    checkDayChange(app);
  }
  target.removeEventListener('card:refresh', count);
  assert.ok(n >= 3 && n <= 7, `${n} Versuche in einer Stunde`);
});

test('gescheiterter Refresh behält Verlauf und Ziel desselben Buchs', async () => {
  const app = makeApp();
  await app.loadDailyProgress(5);
  fail = new Set(['/history/book-stats/', '/booksettings/']);
  const res = await app.loadDailyProgress(5);
  assert.deepEqual([...res.failed].sort(), ['settings', 'stats']);
  assert.equal(app.$store.progress.dailyProgressStats.length, 1);
  assert.equal(app.$store.progress.dailyProgressDailyGoalChars, 1500);
});

test('Einstellung während des Ladens gespeichert: die alte Antwort gilt nicht als Stand', async () => {
  const app = makeApp();
  let open;
  gate = new Promise(r => { open = r; });
  const running = app.loadDailyProgress(5);
  app.invalidateBookSettingsCache();
  settings = { buchtyp: 'roman', daily_goal_chars: 3000 };
  gate = null;
  open();
  assert.equal((await running).settings.daily_goal_chars, 3000, 'auch der laufende Aufrufer bekommt die neue');
  const res = await app.loadDailyProgress(5, { reuse: true });
  assert.equal(res.settings.daily_goal_chars, 3000);
  settings = { buchtyp: 'roman', daily_goal_chars: 1500 };
});

test('Import-Job fertig: der Verlauf des offenen Buchs wird neu geladen', () => {
  const loaded = [];
  const app = {
    $store: { nav: { selectedBookId: 5 }, jobs: {}, shell: {} },
    t: (k) => k, ...appJobsCoreMethods, _maybeShowJobToast() {},
    loadDailyProgress: (id, opts) => loaded.push([id, opts]),
  };
  app._onJobFinished({ type: 'folder-import', bookId: 5, job: { status: 'done' } });
  assert.deepEqual(loaded, [[5, undefined]]);
  app._onJobFinished({ type: 'folder-import', bookId: 6, job: { status: 'done' } });
  app._onJobFinished({ type: 'synonym', bookId: 5, job: { status: 'done' } });
  assert.equal(loaded.length, 1, 'anderes Buch oder unbeteiligter Job: nichts');
});

test('Job-Typen gibt es wirklich (Server legt sie an)', async () => {
  const { readFileSync } = await import('node:fs');
  const { walk } = await import('./_helpers/scan.mjs');
  const src = walk(new URL('../../routes', import.meta.url).pathname, '.js').map(f => readFileSync(f, 'utf8')).join('\n');
  assert.ok(TEXT_JOB_TYPES.size < OVERVIEW_JOB_TYPES.size);
  for (const t of OVERVIEW_JOB_TYPES) assert.ok(src.includes(`'${t}'`), t);
});

test('Antwort aus der Offline-Ablage gilt nicht als Verlauf von heute', async () => {
  const app = makeApp();
  await app.loadDailyProgress(5);
  const stand = app.$store.progress.dailyProgressStats;
  at('2026-12-30T08:00:00+01:00');
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const r = await real(url);
    return { ...r, headers: { get: (h) => (h === 'X-SW-Fallback' && String(url).includes('book-stats') ? 'domain' : null) } };
  };
  try {
    await app.loadDailyProgress(5);
    assert.equal(app.$store.progress.dailyProgressDay, '2026-12-29');
    assert.equal(app.$store.progress.dailyProgressStats, stand);
    at('2027-01-02T08:00:00+01:00');
    const neu = makeApp();
    await neu.loadDailyProgress(5);
    assert.equal(neu.$store.progress.dailyProgressStats.length, 1, 'erstes Laden zeigt die Ablage');
    calls = [];
    checkDayChange(neu);
    assert.equal(verlauf(), 1, 'und fragt den Server erneut');
  } finally { globalThis.fetch = real; }
});

test('Einstellungen beim ersten Versuch gescheitert, beim zweiten geladen: kein Fehlerhinweis', async () => {
  const app = makeApp();
  fail = new Set(['/booksettings/']);
  let open;
  gate = new Promise(r => { open = r; });
  const running = app.loadDailyProgress(5);
  app.invalidateBookSettingsCache();
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => { fail = new Set(); return real(url); };
  gate = null;
  open();
  try { assert.deepEqual((await running).failed, []); } finally { globalThis.fetch = real; }
  assert.deepEqual(app.$store.progress.dailyProgressFailed, []);
});

test('erstes Laden scheitert, das zweite kommt aus der Offline-Ablage: der Verlauf erscheint', async () => {
  const app = makeApp();
  fail = new Set(['/history/book-stats/']);
  await app.loadDailyProgress(5);
  fail = new Set();
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const r = await real(url);
    return { ...r, headers: { get: (h) => (h === 'X-SW-Fallback' && String(url).includes('book-stats') ? 'domain' : null) } };
  };
  try {
    await app.loadDailyProgress(5);
    assert.equal(app.$store.progress.dailyProgressStats.length, 1);
    assert.equal(app.$store.progress.dailyProgressDay, 'stored');
  } finally { globalThis.fetch = real; }
});
