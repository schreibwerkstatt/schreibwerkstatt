// E2E-Regression der Klick→Scroll-Pfade der Ereignisse-Karte.
//
// Mountet ereignisseCard mit dem echten Grafik-/Listen-Markup und einer
// langen Liste (20 datiert + 78 undatiert) gegen ein Mock-Root. Bewacht den
// $el-vs-$root-Bug: aus einem @click-Handler heraus zeigt Alpines $el auf das
// geklickte Kind (Punkt der Grafik), nicht auf die Karten-Wurzel.
// scrollToEventIndex/selectTimelineEvent müssen über $root suchen — sonst
// findet der querySelector nichts und es wird nicht gescrollt.

const { test, expect } = require('./_helpers/fixtures');

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto('/tests/fixtures/ereignisse-scroll-harness.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__harnessReady === true);
});

test('Klick wählt im Punkt und lässt die Grafik stehen; Sprungknopf führt zur Liste', async ({ page }) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('.gz-ev-dot').last().click();
  await expect(page.locator('.gz-ev--selected')).toHaveAttribute('data-ev-index', '97');
  await expect(page.locator('[data-test="event-177"]')).toHaveClass(/gz-item--selected/);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.locator('[data-test="jump-list"]').click();
  await expect(page.locator('[data-test="event-177"]')).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
});
