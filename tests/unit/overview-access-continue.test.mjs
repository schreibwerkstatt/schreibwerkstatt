// Buchübersicht: Kacheln führen nur in Karten, die der User öffnen darf
// (tools.js#overviewCanOpen), «Weiterschreiben» und «Heutigen Eintrag schreiben»
// (recent.js), Werkzeuge auf dem Telefon anfangs eingeklappt.
import test from 'node:test';
import assert from 'node:assert/strict';

const stores = {};
const Alpine = { store: (n) => stores[n] || {} };
globalThis.Alpine = Alpine;
globalThis.window = { Alpine, __app: null };
const { toolsMethods } = await import('../../public/js/book-overview/tools.js');
const { recentMethods } = await import('../../public/js/book-overview/recent.js');
const { localIsoDate } = await import('../../public/js/utils.js');

function mount({ role = 'owner', buchtyp = 'roman', app = {} } = {}) {
  stores.nav = { selectedBookId: 7, books: [{ id: 7 }], pages: [{ id: 1, name: 'Eins' }] };
  stores.config = { effectiveProviderClass: 'cloud' };
  stores.shell = { overviewToolsCollapsed: false, narrowLayout: false };
  const log = [];
  globalThis.window.__app = {
    currentBookRole: role, currentBuchtyp: () => buchtyp, log,
    canEdit: () => role !== 'viewer',
    toggleBookReviewCard() { log.push('review'); }, togglePlotCard() { log.push('plot'); },
    async selectPage(p) { log.push('select:' + p.id); this.currentPage = p; },
    startEdit() { log.push('edit'); },
    ...app,
  };
  return { ctx: { ...toolsMethods, ...recentMethods, overviewIsTagebuch: () => buchtyp === 'tagebuch' }, log };
}

test('Kachel öffnet nur, was Rolle und Buchtyp erlauben', () => {
  const owner = mount();
  assert.equal(owner.ctx.overviewCanOpen('review'), true);
  owner.ctx.overviewOpen('review');
  assert.deepEqual(owner.log, ['review']);

  const viewer = mount({ role: 'viewer' });
  assert.equal(viewer.ctx.overviewCanOpen('review'), false);
  viewer.ctx.overviewOpen('review');
  assert.deepEqual(viewer.log, []);

  const blog = mount({ buchtyp: 'journalismus' });
  assert.equal(blog.ctx.overviewCanOpen('plot'), false);
  assert.equal(blog.ctx.overviewCanOpen('gibtEsNicht'), false);
});

test('Weiterschreiben öffnet den Abschnitt im Bearbeiten', async () => {
  const { ctx, log } = mount();
  await ctx.overviewContinueWriting({ id: 1 });
  assert.deepEqual(log, ['select:1', 'edit']);
});

test('Weiterschreiben: hält eine Rückfrage den Wechsel auf, beginnt kein Bearbeiten', async () => {
  const { ctx, log } = mount({ app: { async selectPage() { this.currentPage = { id: 99 }; } } });
  await ctx.overviewContinueWriting({ id: 1 });
  assert.deepEqual(log, []);
});

test('Tagebuch: heutiger Eintrag wird angelegt, ein vorhandener weitergeschrieben', async () => {
  const today = localIsoDate();
  const fresh = mount({ buchtyp: 'tagebuch', app: {
    diaryCalendarPagesMap: () => new Map(), async _createDiaryEntry(d) { this.log.push('create:' + d); },
  } });
  assert.equal(fresh.ctx.overviewTodayEntry(), null);
  await fresh.ctx.overviewWriteToday();
  assert.deepEqual(fresh.log, ['create:' + today]);

  const exists = mount({ buchtyp: 'tagebuch', app: {
    diaryCalendarPagesMap: () => new Map([[today, { id: 5 }]]), async _createDiaryEntry() { throw new Error('doppelt'); },
  } });
  await exists.ctx.overviewWriteToday();
  assert.deepEqual(exists.log, ['select:5', 'edit']);
});

test('Telefon: Werkzeuge anfangs zu, die gespeicherte Wahl vom Desktop bleibt unberührt', () => {
  const { ctx } = mount();
  ctx._toolsOpenNarrow = false;
  assert.equal(ctx.overviewToolsIsOpen(), true);
  stores.shell.narrowLayout = true;
  assert.equal(ctx.overviewToolsIsOpen(), false);
  ctx.setOverviewToolsCollapsed(false);
  assert.equal(ctx.overviewToolsIsOpen(), true);
  ctx.setOverviewToolsCollapsed(true);
  assert.equal(stores.shell.overviewToolsCollapsed, false);
});

test('Schreibziel: der Titel öffnet den Reiter Ziele, ohne Recht nichts', async () => {
  const { formatMethods } = await import('../../public/js/book-overview/format.js');
  const opened = [];
  const app = { showBookSettingsCard: false, async toggleBookSettingsCard() { opened.push('bookSettings'); } };
  const saved = globalThis.window;
  globalThis.window = Object.assign(new EventTarget(), { __app: app });
  try {
    await formatMethods.overviewOpenGoalSettings.call({ overviewCanOpen: () => false });
    assert.deepEqual(opened, []);
    await formatMethods.overviewOpenGoalSettings.call({ overviewCanOpen: (k) => k === 'bookSettings' });
    assert.deepEqual(opened, ['bookSettings']);
  } finally { globalThis.window = saved; }
});
