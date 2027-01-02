// App-Kopf: steht der Seitenbaum als Spalte, ist die Buchwahl so breit wie
// er und die Befehlszeile (Palette-Trigger) beginnt bündig über dem
// Hauptbereich — auch nachdem der Griff den Seitenbaum verstellt hat
// (`--sidebar-col`, layout/twocolumn.css; `.site-header-row--grid`, search.css).
// Im Drawer-Modus (Bucheditor offen) gibt es keine Spalte, die Buchwahl behält
// ihre eigene Breite. Gerechnet wird am echten Template-Baum, darum hier und
// nicht im Fixture-Harness. Mutationsgeprüft: ohne `--grid`-Regel bzw. mit
// `--sidebar-w` wieder auf `.layout` fallen die Bündig-Fälle.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, reboot } = require('./_helpers/app');

// Rand 0,5 px (`--border-thin`) rundet je nach Zoom auf ±1 px.
const TOL = 1.5;

function edges(page) {
  return page.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect();
    return {
      palLeft: r('.palette-hero').left,
      mainLeft: r('.layout-main').left,
      comboRight: r('.book-selector-combo').right,
      sideRight: r('.layout-sidebar').right,
    };
  });
}

test.use({ viewport: { width: 1512, height: 860 } });

test('App-Kopf: Befehlszeile bündig über dem Hauptbereich, Buchwahl über dem Seitenbaum', async ({ page }) => {
  await bootApp(page);
  const e = await edges(page);
  expect(Math.abs(e.palLeft - e.mainLeft)).toBeLessThanOrEqual(TOL);
  expect(Math.abs(e.comboRight - e.sideRight)).toBeLessThanOrEqual(TOL);
});

test('App-Kopf: bleibt bündig, wenn der Griff den Seitenbaum verbreitert', async ({ page }) => {
  await bootApp(page);
  const before = await edges(page);
  const handle = await page.locator('.sidebar-resize-handle').boundingBox();
  const y = handle.y + 40;
  await page.mouse.move(handle.x + handle.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(handle.x + 120, y, { steps: 8 });
  const saved = page.waitForResponse((r) => r.url().endsWith('/me/settings') && r.request().method() === 'PATCH');
  await page.mouse.up();
  const after = await edges(page);
  expect(after.mainLeft - before.mainLeft).toBeGreaterThan(60);
  expect(Math.abs(after.palLeft - after.mainLeft)).toBeLessThanOrEqual(TOL);

  // Die Breite gehoert dem Konto: ein Browser ohne eigene Kopie zeigt sie auch.
  expect((await saved).ok()).toBe(true);
  await page.evaluate(() => localStorage.clear());
  await reboot(page);
  await expect.poll(async () => Math.abs((await edges(page)).mainLeft - after.mainLeft)).toBeLessThanOrEqual(TOL);
  await page.locator('.sidebar-resize-handle').dblclick();
  await expect.poll(async () => Math.abs((await edges(page)).mainLeft - before.mainLeft)).toBeLessThanOrEqual(TOL);
});

test('App-Kopf: im Drawer-Modus (Bucheditor) eigene Buchwahl-Breite statt Spaltenbreite', async ({ page }) => {
  await bootApp(page);
  await page.evaluate(() => window.__app.toggleBookEditorCard());
  await expect(page.locator('.site-header-row')).not.toHaveClass(/site-header-row--grid/);
  const w = await page.locator('.book-selector-combo').evaluate((el) => el.getBoundingClientRect().width);
  expect(w).toBeLessThanOrEqual(260 + TOL);
});
