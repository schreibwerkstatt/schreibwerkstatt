// Adresse wechselt, während die App noch startet (Lesezeichen, Link im offenen
// Tab): das Ziel gewinnt, die Landung auf der Übersicht überschreibt es nicht.
const { test, expect } = require('../e2e/_helpers/fixtures');

test('Start: ein Adresswechsel während der Landung führt zum Ziel', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const id = await page.evaluate(() => {
    localStorage.clear();
    return window.Alpine.store('nav').selectedBookId;
  });
  let release;
  const held = new Promise((r) => { release = r; });
  const waiting = page.waitForRequest(/\/partials\/bookoverview\.html/);
  await page.route(/\/partials\/bookoverview\.html/, async (route) => { await held; await route.continue(); });
  await page.goto('about:blank');
  await page.goto('/');
  await waiting;
  const target = `#book/${id}/plot/links`;
  await page.evaluate((h) => { location.hash = h; }, target);
  release();
  await expect(page.locator('.card--plot')).toBeVisible();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe(target);
});
