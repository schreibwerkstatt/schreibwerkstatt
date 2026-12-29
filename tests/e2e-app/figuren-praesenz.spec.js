// Reiter «Präsenz» der Figuren-Karte gegen die ECHTE App (playwright.app.config.js).
//
// Testgegenstand: die Karte lädt den Szenen-Katalog selbst nach und zählt daraus.
// Ohne ihn stünde die gemeldete Kapitel-Häufigkeit da, die ohne KI-Angabe auf 1
// fällt. Dazu die Geometrie des breiten Rasters: getönte Nachbarzellen bleiben
// getrennt, die Zahl steht in der Zelle.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const RUN = String(Date.now()).slice(-6);
const NAME = `Praesenz-Pia ${RUN}`;
const FIG_ID = `fig_prs_${RUN}`;

let restore = null;
test.afterEach(async ({ page }) => {
  if (!restore) return;
  const { bookId, before } = restore;
  restore = null;
  await page.evaluate(async ({ id, before }) => {
    await fetch(`/figures/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ figuren: before, allow_empty: true }),
    });
  }, { id: bookId, before });
});

test('praesenz: zählt Szenen statt der gemeldeten Häufigkeit', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const { before, chapterId } = await page.evaluate(async ({ bookId, name, figId }) => {
    const cur = (await (await fetch(`/figures/${bookId}`)).json())?.figuren || [];
    const f = { id: figId, name, typ: 'hauptfigur', beziehungen: [], kapitel: [], eigenschaften: [] };
    await fetch(`/figures/${bookId}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ figuren: [...cur, f] }),
    });
    const ch = window.Alpine.store('nav').tree.find(c => c.type === 'chapter' && !c.solo);
    return { before: cur, chapterId: ch.id };
  }, { bookId, name: NAME, figId: FIG_ID });
  restore = { bookId, before };

  await page.route(`**/figures/scenes/${bookId}`, route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ szenen: [1, 2, 3].map(id => ({ id, titel: `S${id}`, chapter_id: chapterId, fig_ids: [FIG_ID], ort_ids: [], stale: false })) }),
  }));
  await page.evaluate(() => { window.Alpine.store('catalog').szenen = []; window.__app.toggleFiguresCard(); });
  const card = page.locator('.card--figuren');
  await expect(card).toBeVisible();
  await card.locator('.tabs-btn', { hasText: 'Präsenz' }).click();

  const row = card.locator('.figur-presence-table tbody tr', { hasText: NAME });
  const cell = row.locator('.figur-presence-cell.heatmap-cell--primary');
  await expect(cell).toHaveText('3');
  await expect(cell).toHaveAttribute('data-tip', /3 Szenen/);
  await expect(row.locator('.heatmap-numcol')).toHaveText('3');
  expect(await cell.evaluate(el => getComputedStyle(el).backgroundClip)).toBe('content-box');
});
