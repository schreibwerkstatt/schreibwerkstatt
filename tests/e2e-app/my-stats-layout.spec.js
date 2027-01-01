// Meine Statistik: Geometrie der Kacheln — gemeinsame Grundlinie der Stunden-
// Balken, Achsen der 52-Wochen-Heatmap, «Bücher & Ziele» als Block je Buch.
const { test, expect } = require('./_helpers/warm-app');
const { bootSeededBook, postJson } = require('./_helpers/app');

async function openStats(page) {
  await bootSeededBook(page);
  const bookId = await page.evaluate(() => Number(window.Alpine.store('nav').selectedBookId));
  await postJson(page, '/history/writing-time', { book_id: bookId, seconds: 600 });
  await page.evaluate(() => { if (!window.__app.showMyStatsCard) window.__app.toggleMyStatsCard(); });
  const card = page.locator('.card--mystats');
  await expect(card.locator('.mystats-hour-bars .overview-weekday-col')).toHaveCount(24);
  return card;
}

test('Stunden-Balken stehen auf einer Grundlinie', async ({ page }) => {
  const card = await openStats(page);
  const bottoms = await card.locator('.mystats-hour-bars .overview-weekday-track').evaluateAll(
    els => [...new Set(els.map(e => Math.round(e.getBoundingClientRect().bottom)))]);
  expect(bottoms).toHaveLength(1);
});

const axes = (grid) => {
  const mid = (e) => { const b = e.getBoundingClientRect(); return b.top + b.height / 2; };
  const days = [...grid.querySelectorAll('.overview-streak-day')];
  const cells = [...grid.querySelector('.overview-streak-week').querySelectorAll('.overview-streak-cell')];
  return {
    months: [...grid.querySelectorAll('.overview-streak-month')].filter(e => e.textContent).length,
    days: days.filter(e => e.textContent).length,
    off: Math.max(...days.map((d, i) => Math.abs(mid(d) - mid(cells[i])))),
    cols: new Set(cells.map(c => Math.round(c.getBoundingClientRect().left))).size,
  };
};
const expectAxes = (g) => {
  expect(g.months).toBeGreaterThanOrEqual(10);
  expect(g.days).toBe(3);
  expect(g.off).toBeLessThan(1.5);
  expect(g.cols).toBe(1);
};

test('Heatmap trägt Monate und Wochentage in der Reihe ihrer Zellen', async ({ page }) => {
  const card = await openStats(page);
  expectAxes(await card.locator('.overview-streak-grid').evaluate(axes));
});

test('Dieselbe Heatmap in der Buch-Übersicht', async ({ page }) => {
  await bootSeededBook(page);
  await page.evaluate(async () => { if (!window.__app.showBookOverviewCard) await window.__app.toggleBookOverviewCard(); });
  const grid = page.locator('.card--bookoverview .overview-streak-grid');
  await expect(grid.locator('.overview-streak-week')).toHaveCount(52);
  expectAxes(await grid.evaluate(axes));
});

test('Handy: «Bücher & Ziele» zeigt alle Werte ohne seitliches Scrollen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const card = await openStats(page);
  const row = card.locator('.mystats-goals-table tbody tr').first();
  await expect(row).toBeVisible();
  const fit = await row.evaluate((tr) => {
    const box = tr.closest('.table-scroll').getBoundingClientRect();
    return [...tr.cells].every(td => { const b = td.getBoundingClientRect(); return b.width > 0 && b.left >= box.left - 1 && b.right <= box.right + 1; });
  });
  expect(fit).toBe(true);
  const t = await page.evaluate(() => window.__app.t('mystats.bookGoals.today'));
  expect(await row.locator('td').last().evaluate(td => getComputedStyle(td, '::before').content)).toContain(t);
});
