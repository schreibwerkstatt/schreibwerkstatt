// Innenleben im Figuren-Detail gegen die ECHTE App: Daten der Route erscheinen mit
// Sprungziel, Randfiguren zeigen den Bereich nicht. Logik: tests/integration/figur-innenleben.test.js.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('figurenkarte: Innenleben mit Beleg, Randfigur ohne', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const pageId = await page.evaluate(() => window.Alpine.store('nav').pages[0].id);
  await page.route(`**/figures/${bookId}`, route => route.fulfill({ json: { figuren: [
    { id: 'f_a', row_id: 1, name: 'Innen-Ida', typ: 'hauptfigur', beziehungen: [], kapitel: [], eigenschaften: [] },
    { id: 'f_b', row_id: 2, name: 'Rand-Rolf', typ: 'randfigur', beziehungen: [], kapitel: [], eigenschaften: [] },
  ] } }));
  await page.route(`**/figures/${bookId}/innenleben`, route => route.fulfill({ json: {
    scan: { scanned_at: '2027-01-01T00:00:00Z', veraltet: true },
    figuren: { f_a: {
      muster: [{ art: 'abwehr', text: 'Lacht, wenn es ernst wird.', zitat: 'Sie lachte laut auf.', page_id: pageId }],
      wissen: [],
      sichten: [{ other_id: 2, other_fig_id: 'f_b', other_name: 'Rand-Rolf', naehe: -1, sicht: 'Traut ihm nicht.', verlauf: [] }],
    } },
  } }));
  await page.evaluate(() => window.__app.toggleFiguresCard());
  const card = page.locator('.card--figuren');
  await page.evaluate((id) => window.__app.loadFiguren(id), bookId);
  await card.locator('[data-figid="f_a"] .row-expand').click();
  const block = card.locator('.figur-group').filter({ hasText: 'Innenleben im Text' });
  await expect(block).toContainText('Lacht, wenn es ernst wird.');
  await expect(block).toContainText('distanziert');
  await expect(block.locator('.entity-ref').first()).toBeVisible();
  if (process.env.SHOT) await block.screenshot({ path: `${process.env.SHOT}/innenleben.png` });
  await page.evaluate(() => { window.Alpine.store('catalogUi').selectedFigurId = 'f_b'; });
  await expect(card.locator('.figur-detail')).toBeVisible();
  await expect(block).toHaveCount(0);
});
