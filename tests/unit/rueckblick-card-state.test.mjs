// Unit: Zustand der Rückblick-Karte über Laden, Fehler, Buchwechsel, Löschen und
// Wiederöffnen (cards/tagebuch-rueckblick-card.js, book/tagebuch-rueckblick.js,
// book/rueckblick-verlauf.js, book/ymheatmap.js). fetch ist gestubbt.
import test from 'node:test';
import assert from 'node:assert/strict';

const navStore = { selectedBookId: 1, pages: [], books: [], rueckblickEntryId: null, pendingRueckblickZeitraum: null };
const shellStore = { uiLocale: 'de' };
globalThis.Alpine = { store: (n) => (n === 'nav' ? navStore : n === 'shell' ? shellStore : {}) };
globalThis.window = {
  Alpine: globalThis.Alpine,
  __app: {
    t: (k, p) => (p ? `${k} ${JSON.stringify(p)}` : k),
    tn: (k, n) => `${k}:${n}`,
    appConfirm: async () => true,
  },
};

// fetch-Stub: Antwort je URL-Präfix; `null` = Netzfehler, Zahl = HTTP-Status.
let routes = {};
globalThis.fetch = async (url) => {
  const key = Object.keys(routes).find(k => String(url).startsWith(k));
  const r = key ? await (typeof routes[key] === 'function' ? routes[key]() : routes[key]) : 404;
  if (r === null) throw new TypeError('Failed to fetch');
  if (typeof r === 'number') return { ok: false, status: r, clone: () => ({ json: async () => ({}) }), json: async () => ({}) };
  return { ok: true, status: 200, json: async () => r };
};

const card = await import('../../public/js/cards/tagebuch-rueckblick-card.js');
const { tagebuchRueckblickMethods } = await import('../../public/js/book/tagebuch-rueckblick.js');
const { rueckblickCalendarMethods } = await import('../../public/js/book/rueckblick-calendar.js');
const { rueckblickVerlaufMethods } = await import('../../public/js/book/rueckblick-verlauf.js');
const { rueckblickPermalinkMethods } = await import('../../public/js/book/rueckblick-permalink.js');
const { buildYmHeatRows } = await import('../../public/js/book/ymheatmap.js');
const M = { ...tagebuchRueckblickMethods, ...rueckblickCalendarMethods, ...rueckblickVerlaufMethods, ...rueckblickPermalinkMethods };

const RESULT = { zusammenfassung: 'März.', themen: [], personen: [], orte: [], bemerkenswerteTage: [] };
const HISTORY = [
  { id: 9, zeitraum: '2024-03', created_at: '2024-05-01T00:00:00Z', model: 'opus-neu' },
  { id: 4, zeitraum: '2024-03', created_at: '2024-04-01T00:00:00Z', model: 'opus-alt' },
  { id: 8, zeitraum: '2024-05', created_at: '2024-06-01T00:00:00Z', model: 'opus-neu' },
];
const COVERAGE = {
  months: {
    '2024-03': { entries: 2, newest: 0, rueckblick: { id: 9, created_at: '2024-05-01T00:00:00Z', stale: false } },
    '2024-05': { entries: 1, newest: 0, rueckblick: { id: 8, created_at: '2024-06-01T00:00:00Z', stale: false } },
  },
  years: { '2024': { entries: 3, newest: 0, rueckblick: null } },
  days: {}, minYear: 2024, maxYear: 2024,
};

function ctx(overrides = {}) {
  return Object.assign(Object.create(M), {
    ...card.rueckblickResetState(),
    _memos: {}, _rbResults: {},
    rueckblickZeitraum: '2024-03',
    rueckblickHistory: HISTORY, rbHistoryLoaded: true, rbCoverage: COVERAGE, rbCurrentModel: 'opus-neu',
    rueckblickStatus: '',
    $nextTick: () => Promise.resolve(),
    ...overrides,
  });
}

test.beforeEach(() => {
  routes = {};
  navStore.rueckblickEntryId = null;
  navStore.pendingRueckblickZeitraum = null;
});

test('Buchwechsel: der Zeitraum gehört zum Reset-Zustand', () => {
  const r = card.rueckblickResetState();
  assert.equal(r.rueckblickZeitraum, '');
  assert.equal(r.rbError, '');
  assert.notEqual(r._rbResults, card.rueckblickResetState()._rbResults, 'je Reset ein frischer Ergebnis-Speicher');
});

test('Ladefehler eines Rückblicks: Fehlerzustand statt leerer Fläche', async () => {
  routes['/history/rueckblick-entry/'] = null;
  const c = ctx();
  await c.openRueckblickHistory(HISTORY[0]);
  assert.equal(c.selectedRueckblickId, null);
  assert.equal(c.rbError, 'rueckblick.error.load');
  assert.equal(c.rbPeriodState(), 'error');
});

test('Ladefehler: 404 (anderswo gelöscht) ebenso', async () => {
  routes['/history/rueckblick-entry/'] = 404;
  const c = ctx();
  await c.openRueckblickHistory(HISTORY[0]);
  assert.equal(c.rbPeriodState(), 'error');
});

test('Erneut versuchen: lädt Liste + Coverage neu und öffnet den jüngsten Lauf des Zeitraums', async () => {
  routes['/history/rueckblick/'] = { current_model: 'opus-neu', entries: HISTORY.slice(1) };
  routes['/history/rueckblick-coverage/'] = COVERAGE;
  routes['/history/rueckblick-entry/'] = { result_json: RESULT };
  const c = ctx({ rbError: 'rueckblick.error.load' });
  await c.retryRueckblickEntry();
  assert.equal(c.rbError, '');
  assert.equal(c.selectedRueckblickId, 4, 'der gelöschte Lauf 9 ist weg, Lauf 4 ist jetzt der jüngste');
  assert.deepEqual(c.rueckblickResult, RESULT);
});

test('Leeres Job-Ergebnis: keine Auswahl, ein später eintreffender Alt-Rückblick überschreibt nichts', async () => {
  let release;
  routes['/history/rueckblick-entry/'] = () => new Promise(r => { release = () => r({ result_json: RESULT }); });
  let reloaded = 0;
  const c = ctx({
    rueckblickZeitraum: '2024-05',
    loadRueckblickHistory() { reloaded++; return Promise.resolve(); },
    loadRueckblickCoverage() { reloaded++; return Promise.resolve(); },
  });
  await card.rueckblickOnDone.call(c, { result: { zeitraum: '2024-03', empty: true } });
  release?.();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(c.selectedRueckblickId, null, 'Permalink zeigt nicht mehr auf den alten Lauf');
  assert.equal(c.rueckblickResult, null);
  assert.equal(c.rueckblickEmpty, true);
  assert.equal(reloaded, 2, 'Liste + Coverage neu, sonst stimmen Kalender und Zahlen nicht');
});

test('Aktualität: ein älterer Lauf ist als solcher markiert, Modell-Hinweis vom angezeigten Lauf', () => {
  const c = ctx({ selectedRueckblickId: 4 });
  const f = c.rueckblickFreshness();
  assert.equal(f.state, 'older');
  assert.match(c.rbFreshnessHint(), /^rueckblick\.fresh\.older /);
  const latest = ctx({ selectedRueckblickId: 9 });
  assert.equal(latest.rueckblickFreshness().state, 'current');
});

test('Löschen: Verlauf neu, Hauptbereich zurück auf den Zeitraum, wenn der Verlauf entfällt', async () => {
  routes['/history/rueckblick/9'] = { ok: true };
  routes['/history/rueckblick-coverage/'] = {
    ...COVERAGE,
    months: { ...COVERAGE.months, '2024-03': { ...COVERAGE.months['2024-03'], rueckblick: null } },
  };
  const c = ctx({ rbMainView: 'verlauf', rbVerlauf: { months: [] } });
  await c.deleteRueckblickHistory(9);
  assert.equal(c.rbVerlauf, null);
  assert.equal(c.rbMainView, 'period', 'unter zwei Monatsrückblicken gibt es keinen Verlauf mehr');
});

test('Löschen fehlgeschlagen: Rückmeldung statt nur Log', async () => {
  routes['/history/rueckblick/9'] = 500;
  const c = ctx();
  await c.deleteRueckblickHistory(9);
  assert.equal(c.rbError, 'rueckblick.error.delete');
  assert.equal(c.rueckblickHistory.length, 3, 'Liste unverändert');
});

test('Verlauf: Ladefehler wird gemeldet', async () => {
  routes['/history/rueckblick-verlauf/'] = null;
  const c = ctx();
  await c.loadRueckblickVerlauf();
  assert.equal(c.rbError, 'rueckblick.error.verlauf');
});

test('Kalender-Zusammenfassung: verwaiste Monate zählen nicht als «mit Rückblick»', () => {
  const cov = {
    months: {
      '2024-01': { entries: 2, rueckblick: { id: 1 } },
      '2024-02': { entries: 0, rueckblick: { id: 2 } }, // Einträge umdatiert
      '2024-03': { entries: 1, rueckblick: null },
    },
    years: {}, minYear: 2024, maxYear: 2024,
  };
  const r = buildYmHeatRows(cov);
  assert.equal(r.monthsWithEntries, 2);
  assert.equal(r.monthsWithRueckblick, 1);
});

test('Öffnen während eines Laufs: Zeitraum und Anzeige bleiben beim Lauf', async () => {
  navStore.pendingRueckblickZeitraum = '2024-05';
  const opened = [];
  const c = ctx({
    rueckblickLoading: true,
    loadRueckblickHistory: () => Promise.resolve(), loadRueckblickCoverage: () => Promise.resolve(),
    openRueckblickHistory(e) { opened.push(e.id); },
  });
  await card.rueckblickOnOpen.call(c);
  assert.equal(c.rueckblickZeitraum, '2024-03');
  assert.deepEqual(opened, []);
  assert.equal(navStore.pendingRueckblickZeitraum, null, 'Wunsch verbraucht');
});

test('Öffnen: Zeitraum aus der Übersicht öffnet dessen Rückblick', async () => {
  navStore.pendingRueckblickZeitraum = '2024-05';
  const opened = [];
  const c = ctx({
    loadRueckblickHistory: () => Promise.resolve(), loadRueckblickCoverage: () => Promise.resolve(),
    openRueckblickHistory(e) { opened.push(e.id); this.selectedRueckblickId = e.id; },
  });
  await card.rueckblickOnOpen.call(c);
  assert.equal(c.rueckblickZeitraum, '2024-05');
  assert.deepEqual(opened, [8]);
});

test('Öffnen: Permalink auf eine unbekannte id fällt auf den jüngsten Rückblick des Zeitraums zurück', async () => {
  navStore.rueckblickEntryId = 999;
  const opened = [];
  const c = ctx({
    rueckblickZeitraum: '',
    loadRueckblickHistory: () => Promise.resolve(), loadRueckblickCoverage: () => Promise.resolve(),
    openRueckblickHistory(e) { opened.push(e.id); this.selectedRueckblickId = e.id; },
  });
  await card.rueckblickOnOpen.call(c);
  assert.deepEqual(opened, [8], 'Default = jüngster Monat 2024-05');
});

test('Re-Klick: lädt Liste + Coverage neu und übernimmt einen Zeitraum-Wunsch', async () => {
  routes['/history/rueckblick/'] = { current_model: 'opus-neu', entries: HISTORY };
  routes['/history/rueckblick-coverage/'] = COVERAGE;
  routes['/history/rueckblick-entry/'] = { result_json: RESULT };
  navStore.pendingRueckblickZeitraum = '2024-05';
  const c = ctx({ rueckblickHistory: [], rbCoverage: null });
  await card.rueckblickOnRefresh.call(c);
  assert.equal(c.rueckblickHistory.length, 3);
  assert.ok(c.rbCoverage);
  assert.equal(c.rueckblickZeitraum, '2024-05');
});

test('Tab-Rückkehr: Fehler lassen den alten Stand stehen, gleiche Antwort wird nicht neu zugewiesen', async () => {
  routes['/history/rueckblick/'] = null;
  routes['/history/rueckblick-coverage/'] = JSON.parse(JSON.stringify(COVERAGE));
  const c = ctx();
  const covBefore = c.rbCoverage;
  await card.rueckblickOnRefresh.call(c, { silent: true });
  assert.equal(c.rueckblickHistory, HISTORY, 'Netzfehler: Liste bleibt');
  assert.equal(c.rbCoverage, covBefore, 'unveränderte Coverage: gleiche Identität');
  assert.equal(c.rbError, '', 'still: keine Fehlermeldung');
});

test('Öffnen: nur die Coverage scheitert → Ladefehler statt leerer Karte', async () => {
  routes['/history/rueckblick/'] = { current_model: 'opus-neu', entries: HISTORY };
  routes['/history/rueckblick-coverage/'] = 500;
  const c = ctx({ rueckblickZeitraum: '', rueckblickHistory: [], rbCoverage: null });
  const loaded = await card.rueckblickOnOpen.call(c);
  assert.equal(loaded, false, 'card-lifecycle setzt daraus cardLoadFailed');
  c.cardLoadFailed = true;
  assert.equal(c.rbPeriodState(), 'loadFailed');
});

test('Re-Klick im Verlauf: Coverage-Fehler lässt Stand und Ansicht stehen', async () => {
  routes['/history/rueckblick/'] = { current_model: 'opus-neu', entries: HISTORY };
  routes['/history/rueckblick-coverage/'] = 500;
  const c = ctx({ rbMainView: 'verlauf' });
  assert.equal(await card.rueckblickOnRefresh.call(c), false);
  assert.ok(c.rbHasVerlauf());
  assert.equal(c.rbMainView, 'verlauf');
});

test('Abgleich im Verlauf: anderswo gelöscht, unter zwei Monaten → zurück auf den Zeitraum', async () => {
  for (const silent of [false, true]) {
    routes['/history/rueckblick/'] = { current_model: 'opus-neu', entries: HISTORY.slice(2) };
    routes['/history/rueckblick-coverage/'] = {
      ...COVERAGE, months: { ...COVERAGE.months, '2024-03': { ...COVERAGE.months['2024-03'], rueckblick: null } },
    };
    const c = ctx({ rbMainView: 'verlauf' });
    await card.rueckblickOnRefresh.call(c, { silent });
    assert.equal(c.rbMainView, 'period');
  }
});

test('Re-Klick mit Netzfehler: der offene Rückblick bleibt offen', async () => {
  routes['/history/rueckblick/'] = null;
  routes['/history/rueckblick-coverage/'] = COVERAGE;
  const c = ctx({ selectedRueckblickId: 4, rueckblickResult: RESULT });
  assert.equal(await card.rueckblickOnRefresh.call(c), false);
  assert.equal(c.selectedRueckblickId, 4);
  assert.equal(c.rbPeriodState(), 'result');
});

test('Suche fehlgeschlagen: keine Treffer der vorigen Suche, Meldung bis zur nächsten', async () => {
  routes['/history/rueckblick-search/'] = null;
  const c = ctx({ rbHistorySearch: 'Bern', rbSearchIds: [9] });
  await c.searchRueckblicke('Bern');
  assert.deepEqual(c.rbSearchIds, []);
  assert.equal(c.rbError, 'rueckblick.error.search');
  routes['/history/rueckblick-search/'] = { ids: [8] };
  await c.searchRueckblicke('Bern');
  assert.deepEqual(c.rbSearchIds, [8]);
  assert.equal(c.rbError, '');
});

test('Nur auf den Monat datierter Beleg: benannt, aber nicht als 1. Januar auf der Zeitleiste', () => {
  const c = ctx({ rueckblickZeitraum: '2024', rbCoverage: { ...COVERAGE, days: { '2024-03-04': 1 } } });
  c.toggleBeleg('themen:Umzug', 'Umzug', ['2024-03-04', '2024-12']);
  assert.deepEqual(c.rbTimelineHits().map(t => t.datum), ['2024-03-04']);
  assert.equal(c.belegLabel('2024-12'), 'Dezember 2024');
  assert.equal(c.belegLabelShort('2024-12'), 'Dezember 2024');
});
