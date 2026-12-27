// Kopfzeile der Befundliste mit × (docs/lektorat.md, „Befundliste schliessen"),
// gegen die ECHTE App: das × schliesst in Leseansicht und Edit-Modus, steht auch
// ohne Befunde da und bleibt beim Scrollen der Liste oben stehen, ohne den
// angesprungenen Befund zu verdecken. Letzteres hängt am echten CSS.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

async function openWithFindings(page, count) {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => {
    await window.__app.selectPage(window.Alpine.store('nav').pages[0]);
  });
  await page.evaluate((n) => {
    const app = window.__app;
    app.lektoratFindings = Array.from({ length: n }, (_, i) => (
      { typ: 'rechtschreibung', original: `Fhler ${i}`, korrektur: `Fehler ${i}`, erklaerung: 'Tippfehler.' }));
    app.selectedFindings = app.lektoratFindings.map(() => false);
    app.lastCheckId = null;
    app.checkDone = true;
    app.updatePageView();
  }, count);
}

const pane = (page) => page.locator('.lektorat-split-findings');
const closeBtn = async (page) => pane(page).getByRole('button', {
  name: await page.evaluate(() => window.__app.t('editor.btn.exitCheck')), exact: true,
});

test('× schliesst die Befundliste in der Leseansicht, auch ohne Befunde', async ({ page }) => {
  await openWithFindings(page, 0);
  await expect(pane(page)).toBeVisible();
  await (await closeBtn(page)).click();
  await expect(pane(page)).toBeHidden();
  expect(await page.evaluate(() => window.__app.checkDone)).toBe(false);
});

test('× schliesst die Befundliste im Edit-Modus, der Editor bleibt mit seinem Text offen', async ({ page }) => {
  await openWithFindings(page, 3);
  await page.evaluate(() => window.__app.startEdit());
  await expect.poll(() => page.evaluate(() => !!window.__app._getEditEl())).toBe(true);
  await page.evaluate(() => window.__app._getEditEl().focus());
  await page.keyboard.type('Neuer Satz. ');
  const before = await page.evaluate(() => window.__app._getEditEl().textContent);
  expect(before).toContain('Neuer Satz.');

  await (await closeBtn(page)).click();
  await expect(pane(page)).toBeHidden();
  expect(await page.evaluate(() => window.__app.editMode)).toBe(true);
  expect(await page.evaluate(() => window.__app._getEditEl().textContent)).toBe(before);
});

test('Kopfzeile bleibt beim Scrollen stehen und verdeckt den angesprungenen Befund nicht', async ({ page }) => {
  await openWithFindings(page, 40);
  const btn = await closeBtn(page);
  await expect(btn).toBeVisible();
  const top = (loc) => loc.evaluate((el) => el.getBoundingClientRect().top);
  const headTop = await top(btn);

  await pane(page).evaluate((el) => { el.scrollTop = el.scrollHeight; });
  expect(await pane(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(200);
  // Klebt mit top:-1px (deckt gebrochene Pixel ab) — darum 1px Versatz plus Rundung.
  const shift = headTop - await top(btn);
  expect(Math.abs(shift)).toBeLessThan(2);
  if (process.env.FINDINGS_SHOT) await page.screenshot({ path: process.env.FINDINGS_SHOT });

  // Sprung nach oben (Alt+K, Klick auf eine Markierung): Befund unter der Kopfzeile.
  const row = pane(page).locator('[data-finding-idx="5"]');
  await row.evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
  const headBottom = await pane(page).locator('.lektorat-findings-head')
    .evaluate((el) => el.getBoundingClientRect().bottom);
  expect(await top(row)).toBeGreaterThanOrEqual(headBottom - 1);

  await btn.click();
  await expect(pane(page)).toBeHidden();
});
