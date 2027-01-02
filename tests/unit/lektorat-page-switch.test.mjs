// Lektorat (Notebook-Leseansicht): Seitenwechsel während eines Awaits.
// docs/lektorat.md, Pflicht-Invarianten «Ziel des History-PATCH ist beim Start
// gepinnt» und «Seitenwechsel während eines Awaits fasst die neue Seite nicht an».
//
// Getestet werden die echten Methoden aus editor/lektorat.js und book/history.js
// (Browser-Globals gestubbt). Ergänzt tests/unit/lektorat-selection.test.mjs:
// dort prüft «PATCH geht an den gepinnten Lauf» nur das Buchungsziel und
// `lastCheckId`; hier geht es um den VIEW-STATE der neu geöffneten Seite
// (Befundliste, Auswahl, Übernommenes, Fassung, Verlauf, Undo-Angebot) — an
// jedem Await, nach dem der alte Lauf weiterschreibt:
//
//   - Übernehmen in der Leseansicht, Wechsel während des Speicherns
//   - Übernehmen in der Leseansicht, Wechsel während der Buchung am Lauf
//   - späte Antwort von `loadPageHistory`
//   - Prüflauf-Ergebnis (`onDone`), das nach dem Wechsel eintrifft

import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { dispatchEvent() {}, addEventListener() {}, matchMedia() { return { matches: false, addEventListener() {} }; }, location: {} };
globalThis.Alpine = { store: () => ({}) };
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };

const { lektoratMethods } = await import('../../public/js/editor/lektorat.js');
const { historyMethods } = await import('../../public/js/book/history.js');
globalThis.document = { getElementById: () => null };

const HTML = '<p>«Ja», sagte er und ging nach Hause.</p>';
const F = (typ, original, korrektur, extra = {}) => ({ typ, original, korrektur, erklaerung: '', ...extra });

function makeApp(over = {}) {
  return {
    ...lektoratMethods,
    ...historyMethods,
    t: (k) => k,
    formatDate: (d) => String(d),
    setStatus(msg) { this.statusLog.push(msg); },
    statusLog: [],
    updatePageView() { this.viewUpdates++; },
    viewUpdates: 0,
    refreshPageAges() {},
    markPageChecked(id) { this.checkedPages.push(id); },
    checkedPages: [],
    _rememberLektoratUndo(rec) { this.undoOffers.push(rec); },
    undoOffers: [],
    $store: { nav: { selectedBookId: null }, shell: { uiLocale: 'de' } },
    currentPage: { id: 1, name: 'S 1' },
    originalHtml: HTML,
    lektoratFindings: [],
    selectedFindings: [],
    appliedOriginals: [],
    appliedHistoricCorrections: [],
    pageHistory: [],
    saveApplying: null,
    lastCheckId: null,
    activeHistoryEntryId: null,
    ...over,
  };
}

// View-State der zweiten Seite: Zustand, den ein später Schreiber des alten
// Laufs nicht anfassen darf.
const PAGE2_HTML = '<p>Ganz andere Seite.</p>';
function openPage2(app) {
  app.currentPage = { id: 2, name: 'S 2' };
  app.originalHtml = PAGE2_HTML;
  app.lektoratFindings = [F('stil', 'andere', 'weitere')];
  app.selectedFindings = [true];
  app.appliedOriginals = [];
  app.pageHistory = [{ id: 99, saved: false }];
  app.lastCheckId = 99;
  app.activeHistoryEntryId = 99;
  app.viewUpdates = 0;
}
function snapshotPage2(app) {
  return JSON.parse(JSON.stringify({
    currentPage: app.currentPage,
    originalHtml: app.originalHtml,
    lektoratFindings: app.lektoratFindings,
    selectedFindings: app.selectedFindings,
    appliedOriginals: app.appliedOriginals,
    pageHistory: app.pageHistory,
    lastCheckId: app.lastCheckId,
    activeHistoryEntryId: app.activeHistoryEntryId,
    viewUpdates: app.viewUpdates,
  }));
}

// `onFetch(call)` läuft VOR der Antwort — dort wechselt der Test die Seite.
function stubFetch({ details = {}, onFetch } = {}) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    const call = { url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null };
    calls.push(call);
    await onFetch?.(call);
    const m = /^\/history\/check\/(\d+)\/details$/.exec(url);
    const json = m ? (details[m[1]] || {}) : [];
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => json };
  };
  return calls;
}

test('Übernehmen, Wechsel während des Speicherns: Buchung am gepinnten Lauf, neue Seite unberührt', async () => {
  const calls = stubFetch({ details: { 42: { applied_errors_json: [], selected_errors_json: [] } } });
  const app = makeApp({
    lektoratFindings: [F('grammatik', 'und ging', 'und lief')],
    selectedFindings: [true],
    lastCheckId: 42,
    activeHistoryEntryId: 42,
  });
  let expected = null;
  app._loadApplyAndSave = async () => {
    openPage2(app);
    expected = snapshotPage2(app);
    return { finalHtml: HTML, savedHtml: HTML, skipped: [], pageId: 1, stale: true, preHtml: HTML, savedUpdatedAt: 't1' };
  };
  await app.saveCorrections();

  const patch = calls.find(c => c.method === 'PATCH');
  assert.ok(patch, 'Lauf nicht verbucht');
  assert.equal(patch.url, '/history/check/42/saved', 'Buchung am Lauf der neuen Seite statt am gepinnten');
  assert.deepEqual(patch.body.applied_errors_json.map(f => f.original), ['und ging']);
  assert.deepEqual(snapshotPage2(app), expected, 'View-State der neuen Seite überschrieben');
  assert.equal(app.undoOffers.length, 0, '«Korrekturen rückgängig» auf der falschen Seite angeboten');
  assert.ok(!calls.some(c => c.url.startsWith('/history/page/')), 'Verlauf nach dem Wechsel nachgeladen');
  assert.equal(app.saveApplying, null, 'Sperre bleibt nach dem Wechsel stehen');
});

test('Übernehmen, Wechsel während der Buchung am Lauf: neue Seite unberührt', async () => {
  // Zweites Await: der Save ist durch (nicht stale), die Seite wechselt erst,
  // während `patchBookedLists` am Lauf bucht.
  let expected = null;
  const app = makeApp({
    lektoratFindings: [F('grammatik', 'und ging', 'und lief'), F('stil', 'nach Hause', 'heim')],
    selectedFindings: [true, false],
    lastCheckId: 42,
    activeHistoryEntryId: 42,
  });
  const calls = stubFetch({
    details: { 42: { applied_errors_json: [], selected_errors_json: [] } },
    onFetch: (c) => { if (c.method === 'PATCH') { openPage2(app); expected = snapshotPage2(app); } },
  });
  app._loadApplyAndSave = async () =>
    ({ finalHtml: HTML, savedHtml: HTML, skipped: [], pageId: 1, stale: false, preHtml: HTML, savedUpdatedAt: 't1' });
  await app.saveCorrections();

  const patch = calls.find(c => c.method === 'PATCH');
  assert.equal(patch?.url, '/history/check/42/saved');
  assert.ok(expected, 'Wechsel wurde nicht ausgelöst');
  assert.deepEqual(snapshotPage2(app), expected, 'View-State der neuen Seite überschrieben');
  assert.equal(app.undoOffers.length, 0, '«Korrekturen rückgängig» auf der falschen Seite angeboten');
  assert.ok(!calls.some(c => c.url.startsWith('/history/page/')), 'Verlauf der alten Seite in die neue geladen');
  assert.equal(app.saveApplying, null);
});

test('Übernehmen, Buchwechsel während des Ladens: Anführungszeichen nach dem Stil des alten Buchs', async () => {
  const nav = { selectedBookId: 11 };
  const app = makeApp({ $store: { nav, shell: { uiLocale: 'de' } } });
  const styles = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/booksettings/')) styles.push(/\/booksettings\/(\d+)/.exec(u)[1]);
    if (u.includes('/content/pages/')) nav.selectedBookId = 22;
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => (
      u.includes('/content/pages/') ? { id: 1, name: 'S 1', html: HTML, updated_at: 't0' } : {}) };
  };
  await app._loadApplyAndSave([F('grammatik', 'und ging', 'und lief')], () => {}).catch(() => {});
  assert.deepEqual(styles, ['11']);
});

test('loadPageHistory: späte Antwort der verlassenen Seite landet nicht im Verlauf der neuen', async () => {
  const app = makeApp();
  globalThis.fetch = async () => {
    openPage2(app);
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => [{ id: 7, saved: true }] };
  };
  await app.loadPageHistory(1);
  assert.deepEqual(app.pageHistory, [{ id: 99, saved: false }]);
});

test('Prüflauf-Ergebnis nach dem Wechsel: Seitenbaum-Status der alten Seite, Befunde nicht auf der neuen', async () => {
  const app = makeApp();
  let poll = null;
  app._startPoll = (opts) => { poll = opts; };
  app._checkPollTimers = {};
  app.startCheckPoll('job-1');
  assert.ok(poll, 'Poll nicht gestartet');
  openPage2(app);
  const expected = snapshotPage2(app);
  const calls = stubFetch();

  await poll.onDone({ result: { fehler: [F('grammatik', 'und ging', 'und lief')], checkId: 77, originalHtml: HTML, updatedAt: 't0' } });
  assert.deepEqual(app.checkedPages, [1], 'Seitenbaum-Status der geprüften Seite nicht nachgeführt');
  assert.deepEqual(snapshotPage2(app), expected, 'Befunde der alten Seite auf der neuen gelandet');
  assert.equal(calls.length, 0, 'nach dem Wechsel noch für die alte Seite geladen');
});

// Lauf aus dem Edit-Modus: erst wird gespeichert (`_saveBeforeLiveCheck`,
// wartet ggf. auf einen laufenden Save). Wechselt der Abschnitt in der Zeit,
// startet kein Lauf — sonst prüfte er den neuen Abschnitt, den niemand
// angefordert hat.
test('runCheck: Wechsel während des Vorab-Speicherns startet keinen Lauf', async () => {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET' });
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ jobId: 'j1' }) };
  };
  const app = makeApp({ checkLoading: false, editDirty: false, saveOffline: false, currentPageEmpty: false });
  app._saveBeforeLiveCheck = async () => { app.currentPage = { id: 2, name: 'S 2' }; return true; };
  app.startCheckPoll = () => { throw new Error('kein Poll erwartet'); };
  await app.runCheck();
  assert.equal(calls.filter(c => c.url.includes('/jobs/check')).length, 0, 'kein Job gestartet');
  assert.equal(app.checkLoading, false);
});

test('runCheck: meldet den Startweg, sobald der Job angenommen ist', async () => {
  const calls = [];
  let accept = true;
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), body: opts.body ? JSON.parse(opts.body) : null });
    const ok = accept || !String(url).includes('/jobs/check');
    return { ok, status: ok ? 200 : 500, headers: { get: () => 'application/json' }, json: async () => ({ jobId: 'j1' }), text: async () => '' };
  };
  const starts = () => calls.filter(c => c.url.includes('/usage/event') && c.body?.event === 'lektorat.start');
  const app = makeApp({ checkLoading: false, editDirty: false, saveOffline: false, currentPageEmpty: false });
  app.startCheckPoll = () => {};
  await app.runCheck('tree-menu');
  assert.deepEqual(starts().map(c => c.body.meta), [{ via: 'tree-menu' }]);

  accept = false;
  app.checkLoading = false;
  await app.runCheck('toolbar');
  assert.equal(starts().length, 1, 'abgelehnter Start zählt nicht');
});
