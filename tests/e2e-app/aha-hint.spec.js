// Erstkontakt-Tipp «Abschnitt lektorieren» (.page-aha, editor-body-view.html):
// er steht nur über einem Abschnitt, der noch nie lektoriert wurde. Solange
// unbekannt ist, ob es einen Lauf gab (pageLastChecked === null), bleibt er weg.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

// Antwort von /history/page-ages je Test; der Seed selbst bleibt unberührt.
async function openFirstTextPage(page, agesFor) {
  await page.route('**/history/page-ages/*', agesFor);
  await bootApp(page);
  await selectSeededBook(page);
  const id = await page.evaluate(async () => {
    localStorage.removeItem('sw:ahaLektorat');
    const app = window.__app;
    const pages = window.Alpine.store('nav').pages;
    for (let i = 0; i < 50 && !pages.some(p => app.tokEsts?.[p.id]?.chars > 0); i++) await new Promise(r => setTimeout(r, 100));
    const p = pages.find(x => app.tokEsts?.[x.id]?.chars > 0);
    await app.selectPage(p);
    return p.id;
  });
  await page.waitForSelector('.page-view-wrap .page-content-view', { state: 'visible' });
  return id;
}

const json = (body) => (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

test('Tipp steht über einem nie lektorierten Abschnitt und verschwindet nach dem Lauf', async ({ page }) => {
  const id = await openFirstTextPage(page, json({}));
  await expect(page.locator('.page-aha')).toBeVisible();
  // Lauf fertig, Befunde wieder geschlossen (checkDone bleibt false).
  await page.evaluate((pid) => window.__app.markPageChecked(pid), id);
  await expect(page.locator('.page-aha')).toHaveCount(0);
});

test('Kein Tipp, solange der Lektorat-Stand nicht geladen werden konnte', async ({ page }) => {
  await openFirstTextPage(page, (route) => route.fulfill({ status: 500, body: '{}' }));
  await expect(page.locator('.page-aha')).toHaveCount(0);
});
