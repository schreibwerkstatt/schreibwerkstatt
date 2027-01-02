// Diary-Kalender: Anlage neuer Einträge (Ziel-Kapitel, parallele Klicks),
// echte Kalendertage, mehrere Einträge am selben Tag, Buchsprache und «heute».
import { test } from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: '7', tree: [], pages: [] };
globalThis.window = { ...(globalThis.window || {}), dispatchEvent: () => true };
globalThis.window.Alpine = { store: (n) => (n === 'nav' ? nav : {}) };

const { diaryDayKey } = await import('../../public/js/book/diary-date.js');
const { diaryCalendarMethods, _computeAnniversary, _computeRange } = await import('../../public/js/book/diary-calendar.js');
const { treeStructureMethods } = await import('../../public/js/book/tree/structure.js');
const { findChapterItem } = await import('../../public/js/book/tree/chapter-items.js');
const { contentRepo } = await import('../../public/js/repo/content.js');

function ctx(extra = {}) {
  const c = {
    ...diaryCalendarMethods,
    _treeBookId: '7',
    $store: { nav, shell: { uiLocale: 'de' } },
    ...treeStructureMethods,
    _findTreeChapter: (id) => findChapterItem(nav.tree, id),
    _bumpTreeRev() {}, _rebuildTreeOrderMaps() {}, _persistTreeOpenState() {},
    canEdit: () => true,
    tokEsts: {},
    selectPage(p) { c.selected = p; },
    openNewSectionForWriting(p) { c.opened = p; },
    async loadPages() {},
    setStatus() {},
    t: (k) => k,
    tn: (k, n) => `${k}:${n}`,
    _diaryCreatingDate: null,
    ...extra,
  };
  return c;
}

function chapter(id, name, { parent = null, priority = 1 } = {}) {
  return { type: 'chapter', id, name, priority, depth: parent ? 2 : 1, parent_id: parent, pages: [] };
}

async function withRepo(fakes, fn) {
  const orig = { createChapter: contentRepo.createChapter, createPage: contentRepo.createPage };
  Object.assign(contentRepo, fakes);
  try { return await fn(); } finally { Object.assign(contentRepo, orig); }
}

test('Ziel-Kapitel: Unterkapitel ohne Monatsnamen zählen nicht als Monat', async () => {
  nav.selectedBookId = '7';
  nav.tree = [
    chapter(10, '2025', { priority: 2025 }),
    chapter(11, 'Sommerreise', { parent: 10, priority: 1 }),
    chapter(12, 'Umzug', { parent: 10, priority: 2 }),
  ];
  const created = [];
  await withRepo({ createChapter: async (b) => { created.push(b); return { id: 99 }; } }, async () => {
    assert.equal(await ctx()._resolveDiaryEntryChapter(10, 2025, 1, '7'), 10);
    assert.equal(await ctx()._resolveDiaryEntryChapter(10, 2025, 2, '7'), 10);
  });
  assert.deepEqual(created, [], 'kein Monatskapitel neben einer eigenen Ordnung');
});

test('Ziel-Kapitel: Monatskapitel nach Namen, fremdes Jahr zählt nicht', async () => {
  nav.selectedBookId = '7';
  nav.tree = [
    chapter(10, '2025', { priority: 2025 }),
    chapter(11, '2025 Januar', { parent: 10, priority: 1 }),
    chapter(12, '2025 März', { parent: 10, priority: 2 }),
    chapter(13, '2024 Mai', { parent: 10, priority: 3 }),
  ];
  const created = [];
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ language: 'de' }) });
  await withRepo({ createChapter: async (b) => { created.push(b); return { id: 99 }; } }, async () => {
    assert.equal(await ctx()._resolveDiaryEntryChapter(10, 2025, 3, '7'), 12);
    assert.equal(await ctx()._resolveDiaryEntryChapter(10, 2025, 5, '7'), 99);
  });
  assert.deepEqual(created.map(b => b.name), ['2025 Mai']);
});

test('Anlage: zwei leere Tage kurz nacheinander legen das Jahr-Kapitel einmal an', async () => {
  nav.selectedBookId = '7';
  nav.tree = [];
  nav.pages = [];
  const chapters = [];
  let pageId = 500;
  await withRepo({
    createChapter: async (b) => {
      await new Promise(r => setTimeout(r, 5));
      chapters.push(b.name);
      return { id: 100 + chapters.length, name: b.name, position: b.position };
    },
    createPage: async (b) => ({ id: ++pageId, name: b.name, chapter_id: b.chapter_id }),
  }, async () => {
    const c = ctx();
    await Promise.all([c._createDiaryEntry('2025-03-03'), c._createDiaryEntry('2025-03-05')]);
  });
  assert.deepEqual(chapters, ['2025']);
  assert.deepEqual(nav.pages.map(p => p.name).sort(), ['2025-03-03', '2025-03-05']);
});

test('Anlage: bringt ein Nachzug das neue Jahr-Kapitel schon mit, steht es nur einmal im Baum', async () => {
  nav.selectedBookId = '7';
  nav.tree = [];
  nav.pages = [];
  await withRepo({
    createChapter: async (b) => {
      nav.tree = [chapter(101, b.name, { priority: 1 })]; // leiser Nachzug während des Roundtrips
      return { id: 101, name: b.name, position: 1 };
    },
    createPage: async (b) => ({ id: 601, name: b.name, chapter_id: b.chapter_id }),
  }, async () => { await ctx()._createDiaryEntry('2025-03-03'); });
  assert.deepEqual(nav.tree.map(i => i.id), [101]);
  assert.deepEqual(nav.tree[0].pages.map(p => p.id), [601]);
});

test('diaryDayKey: nur echte Kalendertage', () => {
  assert.equal(diaryDayKey('2024-02-29'), '2024-02-29');
  assert.equal(diaryDayKey('2025-02-29'), null);
  assert.equal(diaryDayKey('2025-02-30 Thema'), null);
  assert.equal(diaryDayKey('2025-04-31'), null);
  assert.equal(diaryDayKey('2025-12-31'), '2025-12-31');
});

test('Mehrere Einträge am Tag: Raster zählt, Klick wechselt, Monat zählt Einträge', () => {
  nav.pages = [
    { id: 1, name: '2024-03-05 Morgen' },
    { id: 2, name: '2024-03-05 Abend' },
    { id: 3, name: '2024-03-06' },
  ];
  const c = ctx({ diaryCalendarYearMonth: { year: 2024, month: 3 }, currentPage: null });
  const cell = c.diaryCalendarMonthGrid().find(x => x.date === '2024-03-05');
  assert.equal(cell.count, 2);
  assert.deepEqual(cell.pages.map(p => p.id), [1, 2]);

  c.selectDiaryCalendarDay(cell);
  assert.equal(c.selected.id, 1, 'erster Klick: erster Eintrag');
  c.currentPage = nav.pages[0];
  c.selectDiaryCalendarDay(cell);
  assert.equal(c.selected.id, 2, 'erneuter Klick: nächster Eintrag des Tages');
  c.currentPage = nav.pages[1];
  c.selectDiaryCalendarDay(cell);
  assert.equal(c.selected.id, 1, 'danach wieder von vorn');

  assert.equal(c.diaryCalendarMonths()[0].count, 3);
});

test('Mehrere Einträge am Tag: «An diesem Tag» und Zeitraum zeigen alle', () => {
  const lists = new Map([
    ['2024-06-03', [{ id: 1 }, { id: 2 }]],
    ['2023-06-03', [{ id: 3 }]],
  ]);
  assert.deepEqual(_computeAnniversary(lists, '06-03', 2026).map(e => e.page.id), [1, 2, 3]);
  assert.deepEqual(_computeRange(lists, '2024-01-01', '2024-12-31').map(e => e.page.id), [1, 2]);
});

test('Zeitraum mit nur einer Grenze ist offen', () => {
  const m = new Map([['2024-01-01', { id: 1 }], ['2024-06-01', { id: 2 }], ['2025-01-01', { id: 3 }]]);
  assert.deepEqual(_computeRange(m, '2024-06-01', '').map(e => e.page.id), [3, 2]);
  assert.deepEqual(_computeRange(m, '', '2024-06-01').map(e => e.page.id), [2, 1]);
  assert.deepEqual(_computeRange(m, '', ''), []);
});

test('Buchsprache wird bei jeder Monatsanlage frisch gelesen', async () => {
  const c = ctx();
  let lang = 'de';
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ language: lang }) });
  assert.equal(await c._getDiaryBookLanguage('7'), 'de');
  lang = 'en';
  assert.equal(await c._getDiaryBookLanguage('7'), 'en');
});

test('«Heute» folgt dem reaktiven Tageswert', () => {
  nav.pages = [];
  const c = ctx({ diaryCalendarYearMonth: { year: 2020, month: 1 }, diaryTodayIso: '2020-01-10' });
  const grid = c.diaryCalendarMonthGrid();
  assert.equal(grid.find(x => x.isToday).date, '2020-01-10');
  assert.equal(grid.find(x => x.date === '2020-01-11').canCreate, false, 'nach heute nicht anlegbar');
});
