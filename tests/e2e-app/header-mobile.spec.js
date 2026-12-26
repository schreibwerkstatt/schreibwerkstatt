// App-Kopf auf schmalen Viewports gegen die ECHTE App: zwei Zeilen (Aktionen,
// Buchwahl-Leiste), nicht mehr. Die Komplettanalyse steht auf dem Handy nur im
// Kopf, solange sie läuft oder ihr Status offen ist; gestartet wird sie dort
// über Palette und Buchübersicht. Der Umbruch entsteht aus echten Breiten
// (Tokens, `pointer: coarse`), darum hier und nicht im Fixture-Harness.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootSeededBook } = require('./_helpers/app');

test.use({ hasTouch: true, viewport: { width: 390, height: 800 } });

const setRun = (page, running) => page.evaluate((r) => {
  const j = window.Alpine.store('jobs');
  j.alleAktualisierenLoading = r;
  j.alleAktualisierenProgress = r ? 40 : 100;
  j.alleAktualisierenLastRun = '26.12.2026, 14:30';
}, running);

// Alle Aktionen auf der Höhe des Logos, die Buchwahl-Leiste direkt darunter.
async function expectOneActionRow(page) {
  const off = await page.evaluate(() => {
    const mid = (el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
    const logo = mid(document.querySelector('.site-title'));
    return [...document.querySelectorAll('.header-action-cluster, .header-action-icons')]
      .filter((el) => el.offsetParent !== null)
      .map((el) => Math.abs(mid(el) - logo));
  });
  expect(off.length).toBeGreaterThan(0);
  for (const d of off) expect(d).toBeLessThanOrEqual(3);
}

for (const width of [320, 360, 390, 430, 600]) {
  test(`Handy ${width}px: Analyse im Ruhezustand ausgeblendet, Aktionen in einer Zeile`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await bootSeededBook(page);
    await setRun(page, false);
    await expect(page.locator('.header-action-cluster')).toBeHidden();
    await expect(page.locator('.avatar-btn')).toBeVisible();
    await expectOneActionRow(page);
  });
}

test('Handy: laufende Analyse steht im Kopf, ihr offener Status überlebt das Laufende', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await bootSeededBook(page);
  await setRun(page, true);
  const cluster = page.locator('.header-action-cluster');
  await expect(cluster).toBeVisible();
  await expectOneActionRow(page);

  await cluster.locator('.icon-btn').click();
  const panel = page.locator('.komplett-status-panel');
  await expect(panel).toBeVisible();
  await setRun(page, false);
  await expect(panel).toBeVisible();
  await page.evaluate(() => { window.__app.showKomplettStatus = false; });
  await expect(cluster).toBeHidden();
});

for (const width of [640, 700, 800]) {
  test(`Tablet ${width}px: Analyse-Knopf bleibt, ohne die Zeile umzubrechen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await bootSeededBook(page);
    await setRun(page, false);
    await expect(page.locator('.update-all-btn')).toBeVisible();
    await expectOneActionRow(page);
  });
}
