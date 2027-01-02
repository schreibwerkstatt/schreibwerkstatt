// Buchorganizer gegen die ECHTE App: Zug-Schutz und Tastatur-Umbau.
//
// Echte App statt Harness, weil der geprüfte Effekt an SortableJS selbst hängt:
// `Sortable.destroy()` ruft intern `_onDrop()` und beendet einen laufenden Zug —
// ein Neuaufbau der Karte mitten im Ziehen (Fremd-Ereignis wie `tree:renamed`)
// liess so den gezogenen Knoten in der fremden Liste stehen. Die Karte merkt
// den Neuaufbau jetzt vor (persist.js#_requestRerender) und holt ihn am
// Zug-Ende nach.

const { test, expect } = require('./_helpers/warm-app');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard.js');
const { bootApp, selectSeededBook } = require('./_helpers/app.js');
const { openOrganizer, seedChapter, cleanupChapter, cleanupSeedsAfterEach, organizerData } = require('./_helpers/organizer.js');

cleanupSeedsAfterEach(test);

// Seiten-IDs einer Kapitel-Liste: DOM-Reihenfolge und Modell-Reihenfolge.
function listState(page, chapterId) {
  return organizerData(page, `
    const ul = document.querySelector('.card--organizer ul[data-organizer="page-list"][data-chapter-id="' + a + '"]');
    const dom = [...(ul?.querySelectorAll(':scope > .organizer-page') || [])].map((li) => Number(li.dataset.pageId));
    const model = (ctx._findChapter(a)?.node.pages || []).map((p) => p.id);
    const nav = (window.Alpine.store('nav').tree.find((it) => it.id === a)?.pages || []).map((p) => p.id);
    const all = [...document.querySelectorAll('.card--organizer .organizer-page')].map((li) => li.dataset.pageId);
    return { dom, model, nav, dupes: all.length - new Set(all).size,
      saving: ctx.organizerSaving, pending: ctx._rerenderPending, dragging: ctx._dragActive,
      ready: ctx._sortables.length > 0 };`, chapterId);
}

test('Neuaufbau mitten im Ziehen wartet bis zum Loslassen', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const { chapterId, pageIds } = await seedChapter(page, bookId, 'Zug', ['D1', 'D2', 'D3']);
  await openOrganizer(page);

  const row = (id) => page.locator(`.card--organizer .organizer-page[data-page-id="${id}"]`);
  // In die Bildmitte: nahe am Fensterrand scrollt SortableJS mit
  // (`scrollSensitivity`), die Liste wandert unter dem stehenden Zeiger weg und
  // das Loslassen daneben setzt den Zug zurueck (`revertOnSpill`).
  await row(pageIds[1]).evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const grip = await row(pageIds[0]).locator('.organizer-drag-handle').boundingBox();
  const target = await row(pageIds[2]).boundingBox();

  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 12, { steps: 4 });
  await page.mouse.move(grip.x + grip.width / 2, target.y + target.height * 0.9, { steps: 12 });
  await expect.poll(async () => (await listState(page, chapterId)).dragging).toBe(true);

  // Fremd-Ereignis waehrend des Zugs: nur vormerken, Zug laeuft weiter.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('tree:renamed', { detail: {} })));
  const mid = await listState(page, chapterId);
  expect(mid.pending, 'Neuaufbau vorgemerkt').toBe(true);
  expect(mid.dragging, 'Zug laeuft weiter').toBe(true);
  expect(await page.evaluate(() => !!window.Sortable?.active), 'SortableJS-Zug aktiv').toBe(true);

  await page.mouse.move(grip.x + grip.width / 2, target.y + target.height * 0.95, { steps: 2 });
  await page.mouse.up();

  await expect.poll(async () => {
    const s = await listState(page, chapterId);
    return !s.saving && !s.pending && !s.dragging;
  }, { message: 'Speicherung und nachgeholter Neuaufbau durch' }).toBe(true);
  const end = await listState(page, chapterId);
  expect(end.dupes, 'keine doppelten Zeilen').toBe(0);
  expect(end.dom, 'DOM folgt dem Modell').toEqual(end.model);
  expect(end.nav, 'Seitenbaum folgt dem Modell').toEqual(end.model);
  expect(end.model.indexOf(pageIds[0]), 'D1 ist gewandert').toBeGreaterThan(0);

  guard.assertClean('drag survives rerender');
  await cleanupChapter(page, chapterId);
});

// Der Zug beginnt erst nach 5 px Bewegung. Ein Neuaufbau zwischen Druecken und
// Zugbeginn (Live-Abgleich meldet eine Aenderung aus einem anderen Tab) zerstoerte
// die Sortable-Instanz: der gegriffene Abschnitt liess sich nicht mehr ziehen.
test('Neuaufbau zwischen Druecken und Zugbeginn bricht das Ziehen nicht ab', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const { chapterId, pageIds } = await seedChapter(page, bookId, 'Griff', ['G1', 'G2', 'G3']);
  await openOrganizer(page);
  const row = (id) => page.locator(`.card--organizer .organizer-page[data-page-id="${id}"]`);
  await row(pageIds[1]).evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const grip = await row(pageIds[0]).locator('.organizer-drag-handle').boundingBox();
  const x = grip.x + grip.width / 2, y = grip.y + grip.height / 2;
  const rename = () => page.evaluate(() => window.dispatchEvent(new CustomEvent('tree:renamed', { detail: {} })));

  // Nur gedrueckt und losgelassen: der vorgemerkte Neuaufbau folgt beim Loslassen.
  await page.mouse.move(x, y);
  await page.mouse.down();
  await rename();
  expect((await listState(page, chapterId)).pending, 'waehrend des Griffs vorgemerkt').toBe(true);
  await page.mouse.up();
  // `pending` fällt vor dem Neuaufbau, die Griffe hängen erst einen Tick später
  // wieder an SortableJS — vorher griffe der nächste Zug ins Leere.
  await expect.poll(async () => {
    const s = await listState(page, chapterId);
    return !s.pending && s.ready;
  }).toBe(true);

  await page.mouse.move(x, y);
  await page.mouse.down();
  await rename();
  await page.mouse.move(x, y + 12, { steps: 4 });
  await expect.poll(async () => (await listState(page, chapterId)).dragging).toBe(true);
  const target = await row(pageIds[2]).boundingBox();
  await page.mouse.move(x, target.y + target.height * 0.9, { steps: 12 });
  // SortableJS sucht das Ziel im 50-ms-Takt, nicht bei jeder Bewegung: erst
  // loslassen, wenn der Platzhalter dort angekommen ist.
  await expect.poll(async () => (await listState(page, chapterId)).dom.indexOf(pageIds[0])).toBeGreaterThan(0);
  await page.mouse.up();
  await expect.poll(async () => {
    const s = await listState(page, chapterId);
    return !s.saving && !s.pending && !s.dragging;
  }).toBe(true);
  const end = await listState(page, chapterId);
  expect(end.dom, 'DOM folgt dem Modell').toEqual(end.model);
  expect(end.model.indexOf(pageIds[0]), 'G1 ist gewandert').toBeGreaterThan(0);

  guard.assertClean('rerender between press and drag');
  await cleanupChapter(page, chapterId);
});

test('Alt+Shift+Pfeile im Namensfeld verschieben und ruecken ein, Tab nicht', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const a = await seedChapter(page, bookId, 'Tasten A', ['K1', 'K2']);
  const b = await seedChapter(page, bookId, 'Tasten B', ['B1', 'B2']);
  await openOrganizer(page);

  // Abschnitt K2 eine Position hoch; der Fokus bleibt im Namensfeld von K2.
  const k2 = page.locator(`.card--organizer .organizer-page[data-page-id="${a.pageIds[1]}"] .organizer-name`);
  await k2.focus();
  await page.keyboard.press('Alt+Shift+ArrowUp');
  await expect.poll(async () => (await listState(page, a.chapterId)).nav).toEqual([a.pageIds[1], a.pageIds[0]]);
  expect((await listState(page, a.chapterId)).dom).toEqual([a.pageIds[1], a.pageIds[0]]);
  await expect.poll(() => page.evaluate(() =>
    document.activeElement?.closest('.organizer-page')?.dataset.pageId)).toBe(String(a.pageIds[1]));

  const chInput = () => page.locator(`.card--organizer .organizer-chapter[data-chapter-id="${b.chapterId}"] > .organizer-chapter-header .organizer-name--chapter`);
  const navItem = (id) => page.evaluate((cid) => {
    const it = window.Alpine.store('nav').tree.find((x) => x.id === cid);
    return it && { depth: it.depth, parent: it.parent_id, name: it.name };
  }, id);

  // Tab bewegt nur den Fokus — keine Umstufung mehr.
  await chInput().focus();
  await page.keyboard.press('Tab');
  await page.waitForTimeout(300);
  expect((await navItem(b.chapterId)).depth).toBe(1);

  // Alt+Shift+→: B wird Unterkapitel von A, Fokus wieder im Namensfeld von B.
  await chInput().focus();
  await page.keyboard.press('Alt+Shift+ArrowRight');
  await expect.poll(() => navItem(b.chapterId)).toMatchObject({ depth: 2, parent: a.chapterId });
  await expect.poll(() => page.evaluate(() =>
    document.activeElement?.closest('.organizer-chapter')?.dataset.chapterId)).toBe(String(b.chapterId));

  // Getippter Name geht beim Umbau nicht verloren.
  await chInput().fill('Tasten B neu');
  await page.keyboard.press('Alt+Shift+ArrowLeft');
  await expect.poll(() => navItem(b.chapterId)).toMatchObject({ depth: 1, parent: null, name: 'Tasten B neu' });

  guard.assertClean('organizer keys');
  await cleanupChapter(page, b.chapterId);
  await cleanupChapter(page, a.chapterId);
});
