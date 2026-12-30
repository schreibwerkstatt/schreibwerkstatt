// Diary-Kalender: nichts zeigen und nichts anlegen, solange der Baum nicht zum
// gewählten Buch gehört; Gliederung des Vorjahrs im neuen Jahr; Einsortieren
// nach Datum; Sprache der Labels; Kalender folgt dem offenen Eintrag; Tastatur.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: '7', tree: [], pages: [] };
globalThis.window = { ...(globalThis.window || {}), dispatchEvent: () => true };
globalThis.window.Alpine = { store: (n) => (n === 'nav' ? nav : {}) };

const { diaryCalendarMethods } = await import('../../public/js/book/diary-calendar.js');
const { dateInsertIndex } = await import('../../public/js/book/diary-date.js');
const { treeStructureMethods } = await import('../../public/js/book/tree/structure.js');
const { findChapterItem } = await import('../../public/js/book/tree/chapter-items.js');
const { contentRepo } = await import('../../public/js/repo/content.js');

const chapter = (id, name, { parent = null, pages = [] } = {}) =>
  ({ type: 'chapter', id, name, priority: id, depth: parent ? 2 : 1, parent_id: parent, pages });

function ctx(extra = {}) {
  const c = {
    ...treeStructureMethods,
    ...diaryCalendarMethods,
    $store: { nav, shell: { uiLocale: 'de' } },
    _treeBookId: '7',
    treeSwitching: false,
    diaryTodayIso: '2027-01-02',
    diaryRangeFrom: '', diaryRangeTo: '',
    canEdit: () => true,
    tokEsts: {},
    currentPage: null,
    selectPage(p) { c.selected = p; },
    openNewSectionForWriting(p) { c.opened = p; },
    async loadPages() {},
    setStatus() {},
    t: (k) => k,
    tn: (k, n) => `${k}:${n}`,
    _findTreeChapter: (id) => findChapterItem(nav.tree, id),
    _bumpTreeRev() {}, _rebuildTreeOrderMaps() {}, _persistTreeOpenState() {},
    ...extra,
  };
  return c;
}

/** Fängt die Anlage-Aufrufe ab; liefert { chapters, pages }. */
async function record(fn) {
  const orig = { createChapter: contentRepo.createChapter, createPage: contentRepo.createPage };
  const out = { chapters: [], pages: [] };
  let id = 900;
  contentRepo.createChapter = async (b) => { out.chapters.push(b); return { id: ++id, name: b.name, position: b.position }; };
  contentRepo.createPage = async (b) => { out.pages.push(b); return { id: ++id, name: b.name, chapter_id: b.chapter_id }; };
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ language: 'de' }) });
  try { await fn(); } finally { Object.assign(contentRepo, orig); }
  return out;
}

for (const [fall, state] of [
  ['Baum gehört noch dem vorigen Buch', { _treeBookId: '3' }],
  ['Laden gescheitert', { _treeBookId: null }],
  ['Buchwechsel läuft', { treeSwitching: true }],
]) {
  test(`${fall}: keine fremden Einträge, kein Nachtragen, keine Anlage`, async () => {
    nav.tree = [];
    nav.pages = [{ id: 1, name: '2027-01-01' }];
    const c = ctx({ ...state, diaryCalendarYearMonth: { year: 2027, month: 1 } });
    assert.ok(c.diaryCalendarMonthGrid().every(x => !x.hasPage && !x.canCreate));
    assert.deepEqual(c.diaryCalendarMonths(), []);
    assert.equal(c.diaryCanCreateToday(), false);
    const made = await record(() => c._createDiaryEntry('2027-01-02'));
    assert.deepEqual(made, { chapters: [], pages: [] });
    // Baum da → wieder alles sichtbar.
    c._treeBookId = '7'; c.treeSwitching = false;
    assert.equal(c.diaryCalendarMonths().length, 1);
    assert.equal(c.diaryCanCreateToday(), true);
  });
}

test('Neues Jahr übernimmt die Monatskapitel des Vorjahrs', async () => {
  nav.pages = [];
  nav.tree = [chapter(10, '2026'), chapter(11, '2026 Dezember', { parent: 10 })];
  const made = await record(() => ctx()._createDiaryEntry('2027-01-02'));
  assert.deepEqual(made.chapters.map(c => c.name), ['2027', '2027 Januar']);
  assert.equal(made.pages[0].chapter_id, 902);
});

test('Neues Jahr ohne Monatskapitel im Vorjahr bleibt flach', async () => {
  nav.pages = [];
  nav.tree = [chapter(10, '2026', { pages: [{ id: 1, name: '2026-12-31' }] })];
  const made = await record(() => ctx()._createDiaryEntry('2027-01-02'));
  assert.deepEqual(made.chapters.map(c => c.name), ['2027']);
});

test('Jahr mit eigenen Einträgen direkt im Kapitel bleibt flach, auch neben Monats-Jahren', async () => {
  nav.pages = [];
  nav.tree = [
    chapter(10, '2026'), chapter(11, '2026 Dezember', { parent: 10 }),
    chapter(20, '2027', { pages: [{ id: 1, name: '2027-01-01' }] }),
  ];
  const made = await record(() => ctx()._createDiaryEntry('2027-01-02'));
  assert.deepEqual(made.chapters, []);
  assert.equal(made.pages[0].chapter_id, 20);
});

test('dateInsertIndex: hinter den letzten früheren, sonst vor den ersten späteren', () => {
  assert.equal(dateInsertIndex(['2026-12-20', '2026-12-24'], '2026-12-22'), 1);
  assert.equal(dateInsertIndex(['2026-12-20', '2026-12-24'], '2026-12-01'), 0);
  assert.equal(dateInsertIndex(['2026-12-20', null], '2026-12-22'), 1);
  assert.equal(dateInsertIndex([null, '2026-12-20'], '2026-12-01'), 1);
  assert.equal(dateInsertIndex(['2026-12-22', '2026-12-22'], '2026-12-22'), 2);
  assert.equal(dateInsertIndex([null], '2026-12-22'), 1);
  assert.equal(dateInsertIndex([], '2026-12-22'), 0);
});

test('Nachgetragener Tag steht im Baum zwischen seinen Nachbarn, Server erfährt es', async () => {
  const a = { id: 1, name: '2026-12-20', chapter_id: 10 }, b = { id: 2, name: '2026-12-24', chapter_id: 10 };
  nav.pages = [a, b];
  nav.tree = [chapter(10, '2026', { pages: [a, b] })];
  const made = await record(() => ctx()._createDiaryEntry('2026-12-22'));
  assert.equal(made.pages[0].by_date, true);
  assert.deepEqual(nav.tree[0].pages.map(p => p.name), ['2026-12-20', '2026-12-22', '2026-12-24']);
  assert.deepEqual(nav.pages.map(p => p.name), ['2026-12-20', '2026-12-22', '2026-12-24']);
});

test('Sprachwechsel übersetzt «An diesem Tag» und Zeitraum', () => {
  nav.pages = [{ id: 1, name: '2026-01-02' }];
  const c = ctx({ diaryRangeFrom: '2026-01-01' });
  assert.equal(c.diaryAnniversaryEntries()[0].weekday, 'Freitag');
  assert.equal(c.diaryRangeEntries()[0].weekday, 'Freitag');
  c.$store.shell.uiLocale = 'en';
  assert.equal(c.diaryAnniversaryEntries()[0].weekday, 'Friday');
  assert.equal(c.diaryRangeEntries()[0].weekday, 'Friday');
});

test('Kalender folgt dem geöffneten Eintrag, überschreibt aber kein Blättern', () => {
  nav.pages = [{ id: 1, name: '2025-03-04' }, { id: 2, name: 'Vorwort' }];
  const c = ctx({ diaryCalendarYearMonth: null });
  c._diaryFollowPage(nav.pages[0]);
  assert.deepEqual(c.diaryCalendarYearMonth, { year: 2025, month: 3 });
  c.diaryCalendarStep(-1);
  c._diaryFollowPage(nav.pages[0]);
  assert.deepEqual(c.diaryCalendarYearMonth, { year: 2025, month: 2 }, 'derselbe Eintrag zieht nicht zurück');
  c._diaryFollowPage(nav.pages[1]);
  assert.deepEqual(c.diaryCalendarYearMonth, { year: 2025, month: 2 }, 'Abschnitt ohne Datum');
  c._diaryFollowPage(nav.pages[0]);
  assert.deepEqual(c.diaryCalendarYearMonth, { year: 2025, month: 3 });
});

test('Tastatur-Ziel: nie auf einen Tag ohne Aktion', () => {
  nav.pages = [{ id: 1, name: '2026-10-05' }, { id: 2, name: '2026-12-30' }];
  const c = ctx();
  assert.equal(c._diaryKeyTarget('2027-01-02', 'ArrowRight'), null, 'nach heute kommt nichts');
  assert.equal(c._diaryKeyTarget('2027-01-02', 'PageDown'), null);
  assert.equal(c._diaryKeyTarget('2027-01-02', 'ArrowLeft'), '2027-01-01');
  assert.equal(c._diaryKeyTarget('2026-12-31', 'PageUp'), '2026-11-30');
  assert.equal(c._diaryKeyTarget('2026-12-31', 'PageDown'), '2027-01-02', 'nächster bedienbarer Tag im Monat');
  // Nur Leserecht: von Eintrag zu Eintrag, auch über leere Monate.
  const ro = ctx({ canEdit: () => false });
  assert.equal(ro._diaryKeyTarget('2026-12-30', 'ArrowLeft'), '2026-10-05');
  assert.equal(ro._diaryKeyTarget('2026-12-30', 'PageUp'), '2026-10-05');
  assert.equal(ro._diaryKeyTarget('2026-10-05', 'ArrowLeft'), null);
});
