// Scheitert das Nachladen einer Nebenlesung (Tab-Rückkehr ohne Netz, fertiger Job),
// bleibt der angezeigte Stand desselben Buchs stehen. Den Buchwechsel leeren die
// Karten selbst — hier geht es nur um den Fehlschlag.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
const nav = { selectedBookId: '3', tree: [], pages: [] };
const cards = {};
globalThis.Alpine = { store: (n) => (n === 'nav' ? nav : {}), data: (n, f) => { cards[n] = f; } };
globalThis.__app = { t: (k) => k, tn: (k) => k, canEdit: () => true, showKapitelReviewCard: false, kapitelReviewChapterId: '1' };
let respond;
globalThis.fetch = async (url) => {
  const body = respond(String(url));
  if (body === undefined) throw new TypeError('offline');
  return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body, text: async () => JSON.stringify(body) };
};
beforeEach(() => { nav.selectedBookId = '3'; respond = () => undefined; });

const { strukturMethods } = await import('../../public/js/book/struktur.js');
const { lifecycleMethods } = await import('../../public/js/book/plot/lifecycle.js');
const { timeCheckMethods } = await import('../../public/js/book/plot/time-check.js');
const { consistencyMethods } = await import('../../public/js/book/motiv/consistency.js');
const { figurenAlterMethods } = await import('../../public/js/book/figuren-alter.js');
const { figurenSchulwegMethods } = await import('../../public/js/book/figuren-schulweg.js');
const { figurenStationenMethods } = await import('../../public/js/book/figuren-stationen.js');
const { plotBacklinkMethods } = await import('../../public/js/book/plot-backlinks.js');
const { registerKapitelReviewCard } = await import('../../public/js/cards/kapitel-review-card.js');
registerKapitelReviewCard();

test('Struktur-Werkstatt: Freigabe-Bedenken bleiben', async () => {
  const c = { ...strukturMethods, strukturBedenken: { 7: { struktur: 1 } } };
  await c.loadStrukturBedenken();
  assert.deepEqual(c.strukturBedenken, { 7: { struktur: 1 } });
});

test('Plot: Werkstatt-Figuren und Motiv-Katalog bleiben, wenn nur sie scheitern', async () => {
  respond = (u) => (u.startsWith('/plot?') ? { acts: [{ id: 1 }], threads: [], beats: [] } : undefined);
  const c = {
    ...lifecycleMethods, acts: [], threads: [], beats: [], relations: [], geburtsjahre: {}, geburtsjahrAusText: [], beatAnchorInfo: null,
    draftFiguren: [{ id: 4 }], motifsCatalog: [{ id: 5 }], themesCatalog: [{ id: 6 }],
    _boardWriteActive: () => false, _clearHistory() {}, loadIdeaBacklinks() {}, loadTimeChecks() {}, loadConsistencyRuns() {}, loadBrainstormRuns() {},
  };
  await c.loadBoard({ silent: true });
  assert.equal(c.acts.length, 1, 'Board selbst ist frisch');
  assert.deepEqual([c.draftFiguren, c.motifsCatalog, c.themesCatalog], [[{ id: 4 }], [{ id: 5 }], [{ id: 6 }]]);
});

test('Plot-Zeitmessung und Motiv-Befunde bleiben', async () => {
  const p = { ...timeCheckMethods, timeChecks: [{ code: 'x' }] };
  await p.loadTimeChecks();
  assert.equal(p.timeChecks.length, 1);
  const m = { ...consistencyMethods, $store: { nav }, checks: [{ code: 'x' }], checksScanned: true, motivView: 'checks' };
  await m.loadMotifChecks();
  assert.equal(m.checks.length, 1);
  assert.equal(m.checksScanned, true);
  assert.equal(m.checksLoading, false);
});

test('Figurenkarte: Alter, Schulwege, Stationen und Plot-Chips bleiben', async () => {
  const c = {
    ...figurenAlterMethods, ...figurenSchulwegMethods, ...figurenStationenMethods, ...plotBacklinkMethods,
    _t: (k) => k, figurenAlterData: { figuren: [1] }, _figurenAlterLoadedBookId: '3',
    figurSchulData: { a: 1 }, figurStationenData: { b: 1 }, plotBacklinks: { f: [1] },
  };
  await Promise.all([c.loadFigurenAlter(), c.loadFigurenSchulwege(), c.loadFigurenStationen(), c.loadPlotBacklinks('figure')]);
  assert.deepEqual(c.figurenAlterData, { figuren: [1] });
  assert.equal(c.figurenAlterStatus, 'figuren.alter.loadError', 'Fehlschlag bleibt gemeldet');
  assert.deepEqual([c.figurSchulData, c.figurStationenData, c.plotBacklinks], [{ a: 1 }, { b: 1 }, { f: [1] }]);
  // Beim nächsten Öffnen des Reiters wird trotz vorhandener Daten neu geladen.
  respond = () => ({ figuren: [1, 2] });
  await c.ensureFigurenAlter();
  assert.deepEqual(c.figurenAlterData, { figuren: [1, 2] });
  assert.equal(c.figurenAlterStatus, '', 'die Fehlermeldung fällt mit dem gelungenen Laden');
});

test('Kapitelbewertung: Verlauf bleibt; ein fertiger Lauf zeigt sein Ergebnis trotzdem', async () => {
  const c = cards.kapitelReviewCard();
  c.kapitelReviewHistory = { 1: [{ id: 1 }] };
  await c.loadKapitelReviewHistory('3');
  assert.deepEqual(c.kapitelReviewHistory, { 1: [{ id: 1 }] });

  // Poll-Ende: Verlauf lädt nicht → Ergebnis aus dem Job, obwohl ein älterer Eintrag dasteht.
  c._renderKapitelReviewHtml = () => 'NEU';
  respond = (u) => (u.startsWith('/jobs/') ? { status: 'done', result: { review: { gesamtnote: 5 }, pageCount: 1 } } : undefined);
  const setInt = globalThis.setInterval;
  let tick;
  globalThis.setInterval = (fn) => { tick = fn; return 1; };
  try {
    c.startKapitelReviewPoll('j1', '1');
    await tick?.();
    await new Promise(r => setTimeout(r, 20));
  } finally { globalThis.setInterval = setInt; }
  assert.equal(c._slotFor('1').out, 'NEU');
});

test('Figurenbogen bleibt, wenn das Nachladen scheitert', async () => {
  const { bogenMethods } = await import('../../public/js/figur-werkstatt/bogen.js');
  const c = { ...bogenMethods, arc: { figuren: [1] } };
  await c.loadArc();
  assert.deepEqual(c.arc, { figuren: [1] });
});
