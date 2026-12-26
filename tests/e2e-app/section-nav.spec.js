// Nächster/voriger Abschnitt per Tastatur gegen die ECHTE App
// (public/js/editor/section-nav.js): Verdrahtung an der Shell, Seitenwechsel aus
// Lese- und Bearbeiten-Ansicht, Rückfrage bei Ungespeichertem.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const EDIT_SEL = '#editor-card .page-content-view--editing';
const current = (page) => page.evaluate(() => window.__app.currentPage?.id);

test('J/K beim Lesen, Alt+Bild beim Bearbeiten, Rückfrage bei Ungespeichertem', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const ids = await page.evaluate(async () => {
    const pages = window.Alpine.store('nav').tree.flatMap(i => i.pages || []);
    await window.__app.selectPage(pages[0]);
    return pages.map(p => p.id);
  });
  await page.waitForFunction(() => window.__app.showEditorCard && window.__app.originalHtml !== null, null, { timeout: 15000 });
  const loaded = async (id) => {
    await expect.poll(() => current(page)).toBe(id);
    await page.waitForFunction(() => window.__app.showEditorCard && window.__app.originalHtml !== null);
  };

  await page.keyboard.press('j');
  await loaded(ids[1]);
  await page.keyboard.press('j'); // über die Kapitelgrenze
  await loaded(ids[2]);
  await page.keyboard.press('k');
  await loaded(ids[1]);

  await page.keyboard.press('e');
  await expect(page.locator(EDIT_SEL)).toBeVisible({ timeout: 15000 });
  await page.locator(EDIT_SEL).focus();
  await page.keyboard.press('Alt+PageDown');
  await loaded(ids[2]);

  await page.keyboard.press('e');
  await expect(page.locator(EDIT_SEL)).toBeVisible({ timeout: 15000 });
  await page.locator(EDIT_SEL).click();
  await page.keyboard.type('jk');
  expect(await current(page)).toBe(ids[2]);
  await page.keyboard.press('Alt+PageUp');
  await expect(page.locator('#app-confirm-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#app-confirm-dialog')).toBeHidden();
  expect(await current(page)).toBe(ids[2]);
  await expect(page.locator(EDIT_SEL)).toContainText('jk');
});
