// Szenen-Karte gegen die ECHTE App (siehe playwright.app.config.js).
//
// Warum eine eigene Spec neben dem Smoke: das Dev-Seed-Buch hat keine Szenen —
// der Smoke oeffnet die Karte, aber Verteilung, Liste und Grid haengen an
// `x-show`/`x-for` ueber leeren Arrays und laufen dort nie durch den
// Template-Baum. Hier liefert eine Route-Interception den Szenen-Katalog mit
// den echten Kapitel-/Seiten-IDs des Seeds; geprueft werden die Aussagen, die
// nur am gerenderten DOM stehen: Textreihenfolge statt Titel-Alphabet, Zaehler
// ohne stale-Szenen, Verteilung als Filter-Umschalter, Grid-Sortierung nach
// Buchposition, Sammel-Loeschen der stale-Szenen.

const { test, expect } = require('./_helpers/warm-app');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');
const { bootApp, openFold, selectSeededBook, json } = require('./_helpers/app');

test.describe.configure({ mode: 'serial' });


// Reihenfolge im Array = sort_order des Servers = Abfolge im Text.
function mockSzenen(ch1, ch2) {
  const p1 = ch1.pageIds[0];
  const p2 = ch2.pageIds[0];
  return [
    // Kapitel 2 zuerst im Array: die Karte muss nach Buchposition sortieren.
    { id: 31, chapter_id: ch2.id, kapitel: ch2.name, page_id: p2, seite: 'S2', titel: 'Heimkehr', wertung: 'schwach', kommentar: 'Kein Konflikt.', fig_ids: [], ort_ids: [] },
    // Gleiche Seite: «Zebra» steht im Text VOR «Ankunft».
    { id: 11, chapter_id: ch1.id, kapitel: ch1.name, page_id: p1, seite: 'S1', titel: 'Zebra', wertung: 'stark', kommentar: 'Traegt das Tempo.', fig_ids: [], ort_ids: [] },
    { id: 12, chapter_id: ch1.id, kapitel: ch1.name, page_id: p1, seite: 'S1', titel: 'Ankunft', wertung: 'mittel', kommentar: 'Der Dialog zieht sich.', fig_ids: [], ort_ids: [],
      text_geaendert: true,
      lektorat: { check_id: 777, checked_at: '2026-11-05T09:00:00.000Z', szenen: [
        { titel: 'Bahnsteig', wertung: 'stark', kommentar: 'Jetzt mit Konflikt.' },
        { titel: 'Taxi', wertung: 'schwach', kommentar: null },
      ] } },
    { id: 99, chapter_id: ch1.id, kapitel: ch1.name, page_id: p1, seite: 'S1', titel: 'Verschwunden', wertung: 'stark', kommentar: '', fig_ids: [], ort_ids: [], stale: true },
  ];
}

async function openWithScenes(page) {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const chapters = await page.evaluate(() =>
    window.Alpine.store('nav').tree
      .filter(i => i.type === 'chapter' && !i.solo && (i.pages || []).length)
      .map(i => ({ id: i.id, name: i.name, pageIds: i.pages.map(p => p.id) })));
  expect(chapters.length, 'Seed-Buch braucht >= 2 Kapitel mit Seiten').toBeGreaterThanOrEqual(2);
  const [ch1, ch2] = chapters;
  await page.route(`**/figures/scenes/${bookId}`, json({ szenen: mockSzenen(ch1, ch2), updated_at: '2026-10-01T10:00:00Z' }));
  await page.route(`**/figures/analysis-stand/${bookId}`, json({ stand: { szenen: { at: '2020-10-01T10:00:00Z', model: 'claude-x', delta: true } } }));
  await page.evaluate((id) => { window.__app.toggleSzenenCard(); return window.__app.loadLastKomplettRun(id); }, bookId);
  const card = page.locator('.card--szenen');
  await expect(card.locator('.entity-row').first()).toBeVisible({ timeout: 20000 });
  return { card, bookId, ch1, ch2 };
}

const titles = (card) => card.locator('.entity-list .entity-row .entity-row-title').allTextContents();

test('Szenen-Liste: Buchreihenfolge, Zaehler ohne stale, Verteilung filtert', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  const { card } = await openWithScenes(page);

  // Stand der Analyse, nicht der letzten Änderung an einer Szene (2026).
  await expect(card.locator('.card-timestamp')).toContainText('01.10.2020');
  await expect(card.locator('.card-timestamp')).toHaveAttribute('data-tip', /claude-x/);
  if (process.env.STAND_SHOT) { await card.locator('.card-timestamp').hover(); await page.screenshot({ path: process.env.STAND_SHOT, clip: { x: 0, y: 0, width: 1280, height: 420 } }); }

  // Kapitel → Seite → Textreihenfolge; stale steht mit in der Liste.
  expect(await titles(card)).toEqual(['Zebra', 'Ankunft', 'Verschwunden', 'Heimkehr']);
  // Anriss des Kommentars in der Zeile.
  await expect(card.locator('.entity-row', { hasText: 'Ankunft' }).locator('.szenen-row-snippet'))
    .toHaveText('Der Dialog zieht sich.');

  // «Alle» zaehlt nur Szenen im Text; die stale-Szene hat eine eigene Zeile.
  const tabs = card.locator('.filter-bar .tabs-btn');
  await expect(tabs.first().locator('.tabs-btn-count')).toHaveText('3');
  await expect(card.locator('.stale-cleanup-row')).toBeVisible();

  // Ein Kopf je Kapitel mit der Zahl der Zeilen darunter; die Zeile nennt das Kapitel nicht.
  const koepfe = card.locator('.entity-group-head');
  await expect(koepfe).toHaveCount(2);
  await expect(koepfe.locator('.count-badge')).toHaveText(['3', '1']);
  await expect(card.locator('.entity-row .entity-ref--kapitel')).toHaveCount(0);

  // «Schwächste zuerst» sortiert innerhalb der Kapitel, ohne Gruppen über das ganze Buch.
  const setSort = (v) => page.evaluate((x) => { window.Alpine.store('catalogUi').szenenFilters.sort = x; }, v);
  const schalter = card.locator('.view-menu-panel [role="menuitemcheckbox"]');
  await setSort('schwach');
  await expect.poll(() => titles(card)).toEqual(['Ankunft', 'Zebra', 'Verschwunden', 'Heimkehr']);
  await card.locator('.view-menu-toggle').click();
  await expect(schalter).toHaveAttribute('aria-checked', 'true');
  await schalter.click();
  await expect(koepfe).toHaveCount(0);
  await expect.poll(() => titles(card)).toEqual(['Heimkehr', 'Ankunft', 'Zebra', 'Verschwunden']);
  await expect(card.locator('.view-menu-toggle .count-badge')).toHaveText('1');
  await schalter.click();
  await page.keyboard.press('Escape');
  await setSort('');
  await expect(koepfe).toHaveCount(2);

  // Suche trifft auch den Kommentar.
  await card.locator('.filter-search-input').fill('dialog');
  expect(await titles(card)).toEqual(['Ankunft']);
  await card.locator('.filter-search-input').fill('');

  // Verteilung: Kapitel-Balken ist ein Filter-Umschalter.
  await openFold(card.locator('.szenen-uebersicht .collapsible-toggle'));
  const bars = card.locator('.szenen-kapitel-bar-row');
  await expect(bars).toHaveCount(2);
  await expect(bars.first().locator('.szenen-kapitel-total')).toHaveText('2');
  await bars.nth(1).click();
  await expect(bars.nth(1)).toHaveAttribute('aria-pressed', 'true');
  expect(await titles(card)).toEqual(['Heimkehr']);
  await bars.nth(1).click();
  await expect(bars.nth(1)).toHaveAttribute('aria-pressed', 'false');
  await expect(card.locator('.entity-list .entity-row')).toHaveCount(4);

  guard.assertClean('Szenen-Karte: Liste');
});

test('Szenen-Grid: Kapitel nach Buchposition, Wertung nach Rang', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  const { card } = await openWithScenes(page);
  await page.evaluate(() => { try { localStorage.removeItem('sortableTable.szenen.grid'); } catch (_) {} });

  await card.locator('.entity-view-toggle .tabs-btn').nth(1).click();
  const grid = card.locator('.entity-grid-table');
  await expect(grid).toBeVisible();
  const gridTitles = () => grid.locator('tbody .entity-grid-cell-title > span:first-child').allTextContents();

  expect(await gridTitles()).toEqual(['Zebra', 'Ankunft', 'Verschwunden', 'Heimkehr']);
  await grid.locator('th.sortable-th').first().click(); // Wertung aufsteigend = stark zuerst
  const first = await gridTitles();
  expect(first.slice(0, 2).sort()).toEqual(['Verschwunden', 'Zebra']);
  expect(first[first.length - 1]).toBe('Heimkehr');

  guard.assertClean('Szenen-Karte: Grid');
});

test.describe('frischer Start', () => {
  test.use({ freshApp: true }); // die Karte muss unberührt sein
  test('Szenen: stale-Szenen gesammelt loeschen', async ({ page }) => {
    const guard = attachConsoleGuard(page);
    const { card, bookId } = await openWithScenes(page);
    let deleted = false;
    await page.route(`**/figures/scenes/${bookId}/stale`, (route) => {
      deleted = route.request().method() === 'DELETE';
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, deleted: { scenes: 1 } }) });
    });

    await card.locator('.stale-cleanup-row button').click();
    await page.locator('#app-confirm-dialog .confirm-dialog-btn--danger').click();
    await expect(card.locator('.stale-cleanup-row')).toBeHidden();
    await expect(card.locator('.entity-list .entity-row')).toHaveCount(3);
    expect(deleted).toBe(true);

    guard.assertClean('Szenen-Karte: Sammel-Loeschen');
  });
});

test('Szenen-Detail: Lektorat-Wertung des Abschnitts + «Text geändert»', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  const { card } = await openWithScenes(page);
  const row = card.locator('.entity-row', { hasText: 'Ankunft' });
  // In der Zeile zeigt die Wertung als Kontur, dass sie älter ist als der Text …
  await expect(row.locator('.severity-tag--alt')).toHaveCount(1);
  await expect(card.locator('.entity-row', { hasText: 'Zebra' }).locator('.severity-tag--alt')).toHaveCount(0);

  await row.click();
  // … im Detail steht es ausgeschrieben.
  await expect(card.locator('.entity-detail .tag')).toHaveText('Text geändert');
  const block = card.locator('.szenen-lektorat:visible');
  // Default zu; Aufklappen wird je Browser gemerkt.
  await expect(block).toHaveCount(0);
  const toggle = card.locator('.entity-detail:visible .collapsible-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => localStorage.getItem('szenen.lektoratOpen'))).toBe('1');
  await expect(block).toHaveCount(1);
  await expect(block.locator('.szenen-lektorat-item')).toHaveCount(2);
  await expect(block.locator('.szenen-lektorat-item').first().locator('.severity-tag--stark')).toBeVisible();
  await expect(block.locator('.szenen-lektorat-item').nth(1).locator('.severity-tag--schwach')).toBeVisible();
  await expect(block.locator('.szenen-lektorat-kommentar').first()).toHaveText('Jetzt mit Konflikt.');
  // Zwei Lektorat-Szenen → Hinweis, dass sie dem ganzen Abschnitt gelten.
  await expect(block.locator('.card-hint')).toBeVisible();

  // Szene ohne Lektorat: kein Block.
  await card.locator('.entity-row', { hasText: 'Zebra' }).click();
  await expect(card.locator('.szenen-lektorat:visible')).toHaveCount(0);
  guard.assertClean('Szenen-Karte: Lektorat');
});

test.describe('frischer Start', () => {
  test.use({ freshApp: true }); // Skript vor dem Start
  test('Szenen-Detail: «Im Lektorat-Verlauf öffnen» lädt genau diesen Verlaufseintrag', async ({ page }) => {
    const guard = attachConsoleGuard(page);
    await page.addInitScript(() => localStorage.setItem('szenen.lektoratOpen', '1'));
    const { card, ch1 } = await openWithScenes(page);
    const pageId = ch1.pageIds[0];
    await page.route(`**/history/page/${pageId}`, json([
      { id: 900, page_id: pageId, checked_at: '2026-11-06T09:00:00.000Z', error_count: 0 },
      { id: 777, page_id: pageId, checked_at: '2026-11-05T09:00:00.000Z', error_count: 0 },
    ]));
    await page.route('**/history/check/777/details', json({ errors_json: [], szenen_json: [] }));

    await card.locator('.entity-row', { hasText: 'Ankunft' }).click();
    // Persistierter Zustand: Block steht gleich offen.
    await card.locator('.szenen-lektorat:visible .szenen-lektorat-open').click();
    await expect.poll(() => page.evaluate(() => window.__app.currentPage?.id)).toBe(pageId);
    // Nicht der jüngste Eintrag (900), sondern der, aus dem die Wertung stammt.
    await expect.poll(() => page.evaluate(() => window.__app.activeHistoryEntryId)).toBe(777);
    guard.assertClean('Szenen-Karte: Sprung in den Lektorat-Verlauf');
  });
});
