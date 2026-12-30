// Tests für app-jobs-core: checkPendingJobs + _reconnectJob.
// Beim Buch-Wechsel pollt der Root die Server-Job-Status für gespeicherte
// localStorage-Job-IDs. Bei „running" dispatcht er `job:reconnect`-Events,
// damit Sub-Karten ihren Loading/Polling-State wiederherstellen.
//   - laufender Review-Job → Event mit { type:'review', jobId, job }
//   - laufender Kapitel-Review-Job → Event mit chapter-extra
//   - „done"-Job → kein Event, localStorage geräumt
//   - 404 → kein Event, localStorage geräumt
import test from 'node:test';
import assert from 'node:assert/strict';
import { appJobsCoreMethods } from '../../public/js/app/app-jobs-core.js';

// ── Stubs ────────────────────────────────────────────────────────────────────
const events = [];
globalThis.window = globalThis.window || {};
globalThis.window.dispatchEvent = (e) => events.push({ type: e.type, detail: e.detail });
globalThis.CustomEvent = globalThis.CustomEvent || class {
  constructor(type, init) { this.type = type; this.detail = init?.detail; }
};

// localStorage-Stub – mimick Browser-API
const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => lsStore.has(k) ? lsStore.get(k) : null,
  setItem: (k, v) => { lsStore.set(k, String(v)); },
  removeItem: (k) => { lsStore.delete(k); },
  clear: () => lsStore.clear(),
};

let fetchResponses = new Map();
let fetchCalls = [];
globalThis.fetch = async (url) => {
  fetchCalls.push(String(url));
  if (fetchResponses.has(String(url))) {
    const { ok, status, body } = fetchResponses.get(String(url));
    return { ok, status, json: async () => body };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};

function makeCtx() {
  // Nav-State lebt in Alpine.store('nav') (kein Root-Proxy mehr): nav-Objekt
  // unter $store.nav + Aliasse fuer direkte c.selectedBookId/tree-Zugriffe.
  const nav = { selectedBookId: 42, books: [], pages: [], tree: [] };
  // Buch-Guard (cards/book-guard.js) liest Alpine.store('nav').
  globalThis.window.Alpine = { store: (name) => (name === 'nav' ? nav : undefined) };
  // figurenLoading/Progress/Status leben in Alpine.store('catalogUi'); Aliasse
  // halten die bestehenden c.figurenLoading-Zugriffe am Leben.
  const catalogUi = { figurenLoading: false, figurenProgress: 0, figurenStatus: '' };
  return {
    get selectedBookId() { return nav.selectedBookId; },
    set selectedBookId(v) { nav.selectedBookId = v; },
    get tree() { return nav.tree; },
    set tree(v) { nav.tree = v; },
    get pages() { return nav.pages; },
    set pages(v) { nav.pages = v; },
    get books() { return nav.books; },
    set books(v) { nav.books = v; },
    get figurenLoading() { return catalogUi.figurenLoading; },
    set figurenLoading(v) { catalogUi.figurenLoading = v; },
    get figurenProgress() { return catalogUi.figurenProgress; },
    set figurenProgress(v) { catalogUi.figurenProgress = v; },
    get figurenStatus() { return catalogUi.figurenStatus; },
    set figurenStatus(v) { catalogUi.figurenStatus = v; },
    figuren: [],
    async _ensurePartial() { return true; },
    showFiguresCard: false, showBookReviewCard: false, showKapitelReviewCard: false,
    batchLoading: false, batchProgress: 0, batchStatus: '',
    showKomplettStatus: false,
    // alleAktualisieren* leben in Alpine.store('jobs'); Plain-Stub, da
    // checkPendingJobs via this.$store.jobs.alleAktualisierenLoading gatet.
    $store: { nav, catalogUi, jobs: {
      alleAktualisierenLoading: false, alleAktualisierenProgress: 0,
      alleAktualisierenTokIn: 0, alleAktualisierenTokOut: 0, alleAktualisierenTps: null,
      alleAktualisierenStatus: '',
    } },
    t: (k) => k,
    startFiguresPoll() {},
    startBatchPoll() {},
    _startKomplettPoll() {},
    _runningJobStatus: () => '',
    ...appJobsCoreMethods,
  };
}

function reset() {
  events.length = 0;
  fetchCalls.length = 0;
  fetchResponses = new Map();
  lsStore.clear();
}

// ── _reconnectJob ────────────────────────────────────────────────────────────
test('_reconnectJob: kein localStorage-Eintrag → kein fetch, kein Callback', async () => {
  reset();
  const c = makeCtx();
  let called = false;
  await c._reconnectJob('lektorat_review_job_42', () => { called = true; });
  assert.equal(called, false);
  assert.equal(fetchCalls.length, 0);
});

test('_reconnectJob: running-Job → onRunning aufgerufen, lsKey bleibt', async () => {
  reset();
  const c = makeCtx();
  lsStore.set('lektorat_review_job_42', 'job-abc');
  fetchResponses.set('/jobs/job-abc', {
    ok: true, status: 200,
    body: { id: 'job-abc', status: 'running', progress: 30 },
  });
  let received = null;
  await c._reconnectJob('lektorat_review_job_42', (job, jobId) => {
    received = { job, jobId };
  });
  assert.ok(received, 'onRunning muss aufgerufen werden');
  assert.equal(received.jobId, 'job-abc');
  assert.equal(received.job.progress, 30);
  assert.equal(localStorage.getItem('lektorat_review_job_42'), 'job-abc',
    'localStorage-Eintrag bleibt während Job läuft');
});

test('_reconnectJob: done-Job → kein Callback, lsKey geräumt', async () => {
  reset();
  const c = makeCtx();
  lsStore.set('lektorat_review_job_42', 'job-done');
  fetchResponses.set('/jobs/job-done', {
    ok: true, status: 200,
    body: { id: 'job-done', status: 'done' },
  });
  let called = false;
  await c._reconnectJob('lektorat_review_job_42', () => { called = true; });
  assert.equal(called, false);
  assert.equal(localStorage.getItem('lektorat_review_job_42'), null,
    'Stale lsKey muss geräumt werden, sonst pollt der Browser ewig einen toten Job');
});

test('_reconnectJob: 404 → kein Callback, lsKey geräumt', async () => {
  reset();
  const c = makeCtx();
  lsStore.set('lektorat_review_job_42', 'job-gone');
  // kein Mock → fetch liefert 404
  let called = false;
  await c._reconnectJob('lektorat_review_job_42', () => { called = true; });
  assert.equal(called, false);
  assert.equal(localStorage.getItem('lektorat_review_job_42'), null);
});

test('_reconnectJob: Netzwerkfehler → silent fallback, kein Callback', async () => {
  reset();
  const c = makeCtx();
  lsStore.set('lektorat_review_job_42', 'job-x');
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('network down'); };
  let called = false;
  await c._reconnectJob('lektorat_review_job_42', () => { called = true; });
  globalThis.fetch = origFetch;
  assert.equal(called, false);
});

test('_reconnectJob: wartender Job → Callback, lsKey bleibt', async () => {
  reset();
  const c = makeCtx();
  lsStore.set('lektorat_review_job_42', 'job-q');
  fetchResponses.set('/jobs/job-q', { ok: true, status: 200, body: { id: 'job-q', status: 'queued' } });
  let received = null;
  await c._reconnectJob('lektorat_review_job_42', (job, jobId) => { received = jobId; });
  assert.equal(received, 'job-q', 'ein Job in der Warteschlange läuft noch an');
  assert.equal(localStorage.getItem('lektorat_review_job_42'), 'job-q');
});

test('_reconnectJob: Netzfehler oder 5xx sagt nichts über den Job → lsKey bleibt', async () => {
  const origFetch = globalThis.fetch;
  for (const f of [async () => { throw new Error('network down'); }, async () => ({ ok: false, status: 503 })]) {
    reset();
    const c = makeCtx();
    lsStore.set('lektorat_review_job_42', 'job-x');
    globalThis.fetch = f;
    await c._reconnectJob('lektorat_review_job_42', () => assert.fail('kein Callback'));
    globalThis.fetch = origFetch;
    assert.equal(localStorage.getItem('lektorat_review_job_42'), 'job-x');
  }
});

test('checkPendingJobs: wartende Kapitel-Bewertung wird wieder aufgenommen', async () => {
  reset();
  const c = makeCtx();
  c.tree = [{ type: 'chapter', id: 44 }];
  lsStore.set('lektorat_chapter_review_job_42_44', 'kap-q');
  fetchResponses.set('/jobs/kap-q', { ok: true, status: 200, body: { id: 'kap-q', status: 'queued' } });
  await c.checkPendingJobs(42);
  const ev = events.find(e => e.type === 'job:reconnect' && e.detail?.type === 'kapitel-review');
  assert.equal(ev?.detail.jobId, 'kap-q');
  assert.equal(localStorage.getItem('lektorat_chapter_review_job_42_44'), 'kap-q');
});

test('cancelJob: laufender Job bleibt als «Wird abgebrochen …» stehen, wartender verschwindet', async () => {
  reset();
  const c = makeCtx();
  c.$store.jobs.jobQueueItems = [
    { id: 'run', status: 'running', statusText: 'job.phase.x', statusParams: { a: 1 }, canCancel: true },
    { id: 'wait', status: 'queued', statusText: 'job.queued', canCancel: true },
  ];
  for (const id of ['run', 'wait']) fetchResponses.set('/jobs/' + id, { ok: true, status: 200, body: { ok: true } });
  assert.equal(await c.cancelJob('run'), true);
  assert.equal(await c.cancelJob('wait'), true);
  assert.deepEqual(c.$store.jobs.jobQueueItems, [
    { id: 'run', status: 'running', statusText: 'job.cancelling', statusParams: null, canCancel: false },
  ]);
});

// ── checkPendingJobs ─────────────────────────────────────────────────────────
test('checkPendingJobs: laufender Review-Job → dispatcht job:reconnect mit type review', async () => {
  reset();
  const c = makeCtx();
  lsStore.set('lektorat_review_job_42', 'rev-1');
  fetchResponses.set('/jobs/rev-1', {
    ok: true, status: 200,
    body: { id: 'rev-1', status: 'running', progress: 50 },
  });
  // /jobs/active?type=komplett-analyse → 404 (kein laufender Komplett-Job)
  await c.checkPendingJobs(42);
  const ev = events.find(e => e.type === 'job:reconnect' && e.detail?.type === 'review');
  assert.ok(ev, 'job:reconnect-Event mit type=review fehlt');
  assert.equal(ev.detail.jobId, 'rev-1');
  assert.equal(ev.detail.job.progress, 50);
  assert.equal(c.showBookReviewCard, true,
    'Karte muss aufgemacht werden, damit Sub den Loading-State sehen kann');
});

test('checkPendingJobs: das Markup der Karte lädt, bevor sie aufgeht', async () => {
  reset();
  const c = makeCtx();
  lsStore.set('lektorat_review_job_42', 'rev-1');
  fetchResponses.set('/jobs/rev-1', { ok: true, status: 200, body: { id: 'rev-1', status: 'running' } });
  const seen = [];
  c._ensurePartial = async (name) => { seen.push([name, c.showBookReviewCard]); return true; };
  await c.checkPendingJobs(42);
  assert.deepEqual(seen, [['buchreview', false]]);
  assert.equal(c.showBookReviewCard, true);
});

test('checkPendingJobs: kein gespeicherter Job → kein job:reconnect', async () => {
  reset();
  const c = makeCtx();
  await c.checkPendingJobs(42);
  const review = events.find(e => e.type === 'job:reconnect' && e.detail?.type === 'review');
  assert.equal(review, undefined);
});

test('checkPendingJobs: Kapitel-Review – ältestes Kapitel im tree-Order gewinnt bei mehreren Kandidaten', async () => {
  reset();
  const c = makeCtx();
  c.tree = [
    { type: 'chapter', id: 11, name: 'Kap 1' },
    { type: 'page', id: 15 },
    { type: 'chapter', id: 22, name: 'Kap 2' },
  ];
  lsStore.set('lektorat_chapter_review_job_42_11', 'kap-1-job');
  lsStore.set('lektorat_chapter_review_job_42_22', 'kap-2-job');
  fetchResponses.set('/jobs/kap-1-job', {
    ok: true, status: 200,
    body: { id: 'kap-1-job', status: 'running', progress: 20 },
  });
  fetchResponses.set('/jobs/kap-2-job', {
    ok: true, status: 200,
    body: { id: 'kap-2-job', status: 'running', progress: 80 },
  });
  await c.checkPendingJobs(42);
  const ev = events.find(e => e.type === 'job:reconnect' && e.detail?.type === 'kapitel-review');
  assert.ok(ev, 'kapitel-review job:reconnect fehlt');
  assert.equal(ev.detail.jobId, 'kap-1-job',
    'Erstes Kapitel im tree-Order muss gewinnen, sonst flackert die UI bei mehreren parallelen Reviews');
  assert.equal(ev.detail.extra.chapterId, 11);
});

test('checkPendingJobs: Kapitel-Review nicht running → lsKey geräumt, kein Event', async () => {
  reset();
  const c = makeCtx();
  c.tree = [{ type: 'chapter', id: 33 }];
  lsStore.set('lektorat_chapter_review_job_42_33', 'stale');
  fetchResponses.set('/jobs/stale', {
    ok: true, status: 200,
    body: { id: 'stale', status: 'done' },
  });
  await c.checkPendingJobs(42);
  const ev = events.find(e => e.type === 'job:reconnect' && e.detail?.type === 'kapitel-review');
  assert.equal(ev, undefined);
  assert.equal(localStorage.getItem('lektorat_chapter_review_job_42_33'), null);
});

// ── Buchwechsel, während die Wiederaufnahme noch fragt ───────────────────────
// Jede Antwort gehört dem Buch, für das gefragt wurde: das inzwischen gewählte bekäme
// sonst Fortschritt, Karte und Poller eines fremden Laufs.
for (const [name, url, vorbereiten, spur] of [
  ['Komplettanalyse', '/jobs/active?type=komplett-analyse&book_id=42', () => {}, (c, p) => [c.$store.jobs.alleAktualisierenLoading, c.showKomplettStatus, p.komplett]],
  ['Buchbewertung', '/jobs/j1', () => lsStore.set('lektorat_review_job_42', 'j1'), (c) => [c.showBookReviewCard, false, events.length]],
  ['Kapitelbewertung', '/jobs/j1', (c) => { c.tree = [{ type: 'chapter', id: 11 }]; lsStore.set('lektorat_chapter_review_job_42_11', 'j1'); },
    (c) => [c.showKapitelReviewCard, false, events.length]],
  ['Buch-Lektorat', '/jobs/j1', () => lsStore.set('lektorat_batchcheck_job_42', 'j1'), (c, p) => [c.batchLoading, false, p.batch]],
  ['Quellen-Erkennung', '/jobs/j1', () => lsStore.set('lektorat_source_detect_job_42', 'j1'), (c) => [!!c.showSourcesCard, false, events.length]],
]) {
  test(`checkPendingJobs: Buchwechsel während der Abfrage → nichts vom alten Buch (${name})`, async () => {
    for (const wechsel of [false, true]) {
      reset();
      const c = makeCtx(), polls = { komplett: 0, batch: 0 };
      c._startKomplettPoll = () => { polls.komplett++; };
      c.startBatchPoll = () => { polls.batch++; };
      vorbereiten(c);
      const orig = globalThis.fetch;
      globalThis.fetch = async (u) => {
        if (String(u) !== url) return { ok: false, status: 404, json: async () => ({}) };
        if (wechsel) c.selectedBookId = 7;
        return { ok: true, status: 200, json: async () => ({ jobId: 'j1', id: 'j1', status: 'running', progress: 20 }) };
      };
      try { await c.checkPendingJobs(42); } finally { globalThis.fetch = orig; }
      const [an, panel, spuren] = spur(c, polls);
      assert.equal(an, !wechsel, wechsel ? 'fremder Lauf im neuen Buch' : 'Gegenprobe: ohne Wechsel wird aufgenommen');
      if (wechsel) assert.deepEqual([panel, spuren], [false, 0]);
    }
  });
}
