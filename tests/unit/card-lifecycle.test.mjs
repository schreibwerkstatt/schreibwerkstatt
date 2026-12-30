// setupCardLifecycle (public/js/cards/card-lifecycle.js): Buchwechsel, Timer-
// Abräumen und stiller Wake-Refresh.
import test from 'node:test';
import assert from 'node:assert/strict';

const target = new EventTarget();
globalThis.window = {
  addEventListener: target.addEventListener.bind(target),
  removeEventListener: target.removeEventListener.bind(target),
  dispatchEvent: target.dispatchEvent.bind(target),
  __app: { showXCard: true },
};
globalThis.Alpine = { store: (n) => (n === 'nav' ? { selectedBookId: '1' } : {}) };

const { setupCardLifecycle, isWakeRefresh } = await import('../../public/js/cards/card-lifecycle.js');
const { EVT } = await import('../../public/js/events.js');
const { sameData } = await import('../../public/js/utils/same-data.js');

const tick = () => new Promise(r => setTimeout(r, 0));
const mkCtx = () => ({ $watch() {} });

// ── book:changed → onShow ────────────────────────────────────────────────────
// Eine offene Buchkarte ohne `load` (nur `onShow`) lädt nach book:changed über
// onShow nach — sonst bliebe sie nach dem Reset leer (Job-Sprung in ein anderes
// Buch, Zurück/Vorwärts). Buchunabhängige Karten (showNeedsBookId: false)
// bleiben unberührt.

test('book:changed ruft onShow einer offenen Buchkarte ohne load', async () => {
  let shows = 0;
  const lc = setupCardLifecycle(mkCtx(), { name: 'x', showFlag: 'showXCard', onShow: () => { shows++; } });
  window.dispatchEvent(new CustomEvent(EVT.BOOK_CHANGED));
  await tick();
  assert.equal(shows, 1);
  lc.destroy();
});

test('book:changed lässt buchunabhängige Karten (showNeedsBookId: false) in Ruhe', async () => {
  let shows = 0;
  const lc = setupCardLifecycle(mkCtx(), { name: 'y', showFlag: 'showXCard', showNeedsBookId: false, onShow: () => { shows++; } });
  window.dispatchEvent(new CustomEvent(EVT.BOOK_CHANGED));
  await tick();
  assert.equal(shows, 0);
  lc.destroy();
});

// ── Overrides räumen timerKeys trotzdem ab ───────────────────────────────────
// Eigene onBookChanged/onViewReset-Overrides ersetzen Reset + Load, aber NICHT
// das Abräumen der timerKeys. Ein Poller des alten Buchs, der weiterliefe,
// schriebe sein Ergebnis in die Karte des neuen.

function mkTimerCtx() {
  return { _pollTimer: setInterval(() => {}, 100000), $watch() {} };
}

for (const [label, evt, key] of [
  ['book:changed', EVT.BOOK_CHANGED, 'onBookChanged'],
  ['view:reset', EVT.VIEW_RESET, 'onViewReset'],
]) {
  test(`${label}-Override: timerKeys werden vorher geclearet`, () => {
    const ctx = mkTimerCtx();
    let seenTimer = 'unset';
    const lc = setupCardLifecycle(ctx, {
      name: 'x',
      timerKeys: ['_pollTimer'],
      [key]: (e, c) => { seenTimer = c._pollTimer; },
    });
    window.dispatchEvent(new CustomEvent(evt));
    assert.equal(seenTimer, null, 'Override sah noch den laufenden Timer');
    assert.equal(ctx._pollTimer, null);
    lc.destroy();
  });
}

// ── Wake-Refresh ─────────────────────────────────────────────────────────────
// `card:refresh` mit `source: 'wake'` (Tab-Rückkehr) läuft still — `cfg.wake`
// statt des Re-Klick-Hooks, kein `cardLoading`, `'skip'` lädt gar nicht. Der
// Re-Klick (ohne source) bleibt beim sichtbaren Hook.

const refresh = (source) => window.dispatchEvent(new CustomEvent(EVT.CARD_REFRESH, { detail: { name: 'x', ...(source ? { source } : {}) } }));

test('Wake ruft cfg.wake, ohne cardLoading', () => {
  const ctx = mkCtx();
  const calls = [];
  let loadingDuringWake = null;
  const lc = setupCardLifecycle(ctx, {
    name: 'x',
    onCardRefresh: () => calls.push('refresh'),
    wake: (e, c) => { calls.push('wake'); loadingDuringWake = c.cardLoading; },
  });
  refresh('wake');
  assert.deepEqual(calls, ['wake']);
  assert.equal(loadingDuringWake, false);
  refresh();
  assert.deepEqual(calls, ['wake', 'refresh'], 'Re-Klick nimmt weiter den sichtbaren Hook');
  lc.destroy();
});

test("wake: 'skip' lädt nicht", () => {
  const calls = [];
  const lc = setupCardLifecycle(mkCtx(), { name: 'x', load: () => calls.push('load'), wake: 'skip' });
  refresh('wake');
  assert.deepEqual(calls, []);
  refresh();
  assert.deepEqual(calls, ['load']);
  lc.destroy();
});

test('ohne cfg.wake: Re-Klick-Hook, aber ohne cardLoading', () => {
  const ctx = mkCtx();
  let loading = null;
  const lc = setupCardLifecycle(ctx, { name: 'x', load: () => { loading = ctx.cardLoading; } });
  refresh('wake');
  assert.equal(loading, false);
  refresh();
  assert.equal(loading, true, 'Re-Klick zeigt das Lade-Skelett weiter');
  lc.destroy();
});

test('isWakeRefresh + sameData', () => {
  assert.equal(isWakeRefresh({ detail: { source: 'wake' } }), true);
  assert.equal(isWakeRefresh({ detail: { name: 'x' } }), false);
  assert.equal(sameData([{ a: 1 }], [{ a: 1 }]), true);
  assert.equal(sameData([{ a: 1 }], [{ a: 2 }]), false);
});

test('Wake-Dispatch nutzt refreshName (Figuren-Karte hört auf "figuren")', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../../public/js/app/app-view/bookscope.js', import.meta.url), 'utf8');
  assert.match(src, /name: c\.refreshName \|\| c\.key, source: 'wake'/);
});

// ── Ladefehler ───────────────────────────────────────────────────────────────
// Scheitert ein Lade-Hook (wirft oder liefert `false`), sagt die Karte das statt
// «noch nichts da»; ein gelungener Lauf räumt die Marke.
test('cardLoadFailed: Hook liefert false → Marke, retryCardLoad räumt sie', async () => {
  const ctx = mkCtx();
  let ok = false;
  const lc = setupCardLifecycle(ctx, { name: 'x', showFlag: 'showXCard', load: async () => (ok ? undefined : false) });
  assert.equal(ctx.cardLoadFailed, false);
  window.dispatchEvent(new CustomEvent(EVT.BOOK_CHANGED));
  await tick();
  assert.equal(ctx.cardLoadFailed, true);
  ok = true;
  await ctx.retryCardLoad();
  assert.equal(ctx.cardLoadFailed, false);
  assert.equal(ctx.cardLoading, false);
  lc.destroy();
});

test('cardLoadFailed: der jüngste von zwei Läufen entscheidet', async () => {
  const ctx = mkCtx();
  const runs = [];
  const lc = setupCardLifecycle(ctx, { name: 'x', load: () => new Promise((r) => runs.push(r)) });
  refresh(); refresh();
  runs[1](true); await tick();
  runs[0](false); await tick();
  assert.equal(ctx.cardLoadFailed, false);
  lc.destroy();
});

// `this` ist in Alpine die Summe aller Scopes: ein nicht deklariertes Feld landet
// beim Zuweisen am Root und gilt dann für alle Karten zugleich.
test('Ladezustand liegt im Scope der Karte, nicht am Root', async () => {
  const rootScope = {};
  const mk = () => {
    const own = {};
    return { own, ctx: new Proxy({}, {
      get: (_, k) => (k === '$el' ? own : k === '$watch' ? () => {} : k in own ? own[k] : rootScope[k]),
      set: (_, k, v) => { (k in own ? own : rootScope)[k] = v; return true; },
    }) };
  };
  Alpine.closestDataStack = (el) => [el, rootScope];
  try {
    const a = mk(), b = mk();
    const la = setupCardLifecycle(a.ctx, { name: 'x', load: () => new Promise(() => {}) });
    const lb = setupCardLifecycle(b.ctx, { name: 'y', load: () => {} });
    refresh();
    assert.equal(a.ctx.cardLoading, true);
    assert.equal(b.ctx.cardLoading, false, 'fremde Karte zeigt kein Skelett');
    assert.deepEqual(Object.keys(rootScope), []);
    la.destroy(); lb.destroy();
  } finally { delete Alpine.closestDataStack; }
});

// ── jobRuns: Poller und Laufanzeige leben und enden zusammen ─────────────────
function mkRunCtx(over = {}) {
  const watchers = [];
  return {
    running: false, progress: 0, _runTimer: null, other: 'x',
    $watch(get, fn) { watchers.push([get, fn]); },
    fire() { for (const [get, fn] of watchers) fn(get()); },
    ...over,
  };
}
const RUN = (attach) => [{ type: 'demo', timer: '_runTimer', idle: { running: false, progress: 0 }, ...(attach ? { attach } : {}) }];

test('jobRuns: Buchwechsel räumt Poller UND Anzeige, Home lässt beides laufen', async () => {
  const ctx = mkRunCtx({ running: true, progress: 40, _runTimer: setInterval(() => {}, 1e5) });
  const lc = setupCardLifecycle(ctx, { name: 'r1', jobRuns: RUN(), resetState: { running: false, progress: 0, other: '' } });
  window.dispatchEvent(new CustomEvent(EVT.VIEW_RESET));
  assert.ok(ctx._runTimer, 'Poller läuft über Home weiter');
  assert.deepEqual([ctx.running, ctx.progress, ctx.other], [true, 40, '']);
  window.dispatchEvent(new CustomEvent(EVT.BOOK_CHANGED));
  await tick();
  assert.deepEqual([ctx._runTimer, ctx.running, ctx.progress], [null, false, 0]);
  lc.destroy();
});

test('jobRuns: ein laufender Job hängt sich beim Zurückwechseln und bei verspäteter Warteschlange an', async () => {
  const jobs = { jobQueueItems: [{ id: 'j1', type: 'demo', bookId: 1, status: 'running' }, { id: 'j2', type: 'demo', bookId: 2, status: 'running' }] };
  const prev = globalThis.Alpine;
  globalThis.Alpine = { store: (n) => (n === 'nav' ? { selectedBookId: '1' } : n === 'jobs' ? jobs : {}) };
  const got = [];
  const ctx = mkRunCtx();
  const lc = setupCardLifecycle(ctx, { name: 'r2', jobRuns: RUN((job) => { got.push(job.id); }) });
  try {
    window.dispatchEvent(new CustomEvent(EVT.BOOK_CHANGED));
    await tick();
    assert.deepEqual(got, ['j1'], 'nur der Lauf dieses Buchs');
    got.length = 0;
    ctx._runTimer = 7;
    ctx.fire();
    assert.deepEqual(got, [], 'ein eigener Poller wird nicht ersetzt');
    ctx._runTimer = null;
    ctx.fire();
    assert.deepEqual(got, ['j1']);
  } finally { globalThis.Alpine = prev; lc.destroy(); }
});

test('cardLoadFailed: gelungener stiller Abgleich räumt die Marke, ein gescheiterter nicht', async () => {
  const ctx = mkCtx();
  let ok = false;
  const lc = setupCardLifecycle(ctx, { name: 'x', showFlag: 'showXCard', load: async () => (ok ? undefined : false) });
  const wake = async () => { window.dispatchEvent(new CustomEvent(EVT.CARD_REFRESH, { detail: { name: 'x', source: 'wake' } })); await tick(); };
  await ctx.retryCardLoad();
  await wake();
  assert.equal(ctx.cardLoadFailed, true);
  ok = true;
  await wake();
  assert.equal(ctx.cardLoadFailed, false);
  lc.destroy();
});

test('view:reset: ein laufender Lauf behält seine Anzeige, eine Restmeldung verschwindet', () => {
  for (const running of [true, false]) {
    const ctx = Object.assign(mkCtx(), { _t: null, run: running, st: running ? 'läuft' : 'Abgebrochen' });
    const lc = setupCardLifecycle(ctx, { name: 'x', jobRuns: [{ type: 'a', timer: '_t', idle: { run: false, st: '' } }], resetState: () => ({ run: false, st: '' }) });
    window.dispatchEvent(new CustomEvent(EVT.VIEW_RESET));
    assert.deepEqual([ctx.run, ctx.st], running ? [true, 'läuft'] : [false, '']);
    lc.destroy();
  }
});

test('jobRuns: ein beendeter Job, den die Warteschlange noch führt, hängt sich nicht nochmals an', async () => {
  const { startPoll } = await import('../../public/js/cards/job-helpers.js');
  const jobs = { jobQueueItems: [{ id: 'fertig', type: 'demo', bookId: 1, status: 'running' }] };
  const prev = [globalThis.Alpine, globalThis.fetch];
  globalThis.Alpine = window.Alpine = { store: (n) => (n === 'nav' ? { selectedBookId: '1' } : n === 'jobs' ? jobs : {}) };
  globalThis.fetch = async () => new Response(JSON.stringify({ id: 'fertig', type: 'demo', status: 'done' }));
  const ctx = mkRunCtx();
  let ends = 0;
  let attached = 0;
  const lc = setupCardLifecycle(ctx, { name: 'r3', jobRuns: RUN(() => { attached++; }) });
  try {
    await new Promise((res) => startPoll(ctx, { timerProp: '_runTimer', jobId: 'fertig', intervalMs: 5, onDone: () => { ends++; res(); } }));
    window.dispatchEvent(new CustomEvent(EVT.BOOK_CHANGED));
    await tick();
    ctx.fire();
    assert.deepEqual([ends, attached], [1, 0]);
  } finally { [globalThis.Alpine, globalThis.fetch] = prev; delete window.Alpine; lc.destroy(); }
});
