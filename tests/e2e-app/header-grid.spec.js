// App-Kopf: steht die Seitenleiste als Spalte, ist die Buchwahl so breit wie
// sie und die Befehlszeile (Palette-Trigger) beginnt bündig über der
// Hauptspalte — auch nachdem der Griff die Seitenleiste verstellt hat
// (`--sidebar-col`, tokens/spacing.css; `.site-header-row--grid`, search.css).
// Im Drawer-Modus (Bucheditor offen) gibt es keine Spalte, die Buchwahl behält
// ihre eigene Breite. Gerechnet wird am echten Template-Baum, darum hier und
// nicht im Fixture-Harness. Mutationsgeprüft: ohne `--grid`-Regel bzw. mit
// `--sidebar-w` wieder auf `.layout` fallen die Bündig-Fälle.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp } = require('./_helpers/app');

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

test('App-Kopf: Befehlszeile bündig über der Hauptspalte, Buchwahl über der Seitenleiste', async ({ page }) => {
  await bootApp(page);
  const e = await edges(page);
  expect(Math.abs(e.palLeft - e.mainLeft)).toBeLessThanOrEqual(TOL);
  expect(Math.abs(e.comboRight - e.sideRight)).toBeLessThanOrEqual(TOL);
});

test('App-Kopf: bleibt bündig, wenn der Griff die Seitenleiste verbreitert', async ({ page }) => {
  await bootApp(page);
  const before = await edges(page);
  const handle = await page.locator('.sidebar-resize-handle').boundingBox();
  const y = handle.y + 40;
  await page.mouse.move(handle.x + handle.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(handle.x + 120, y, { steps: 8 });
  await page.mouse.up();
  const after = await edges(page);
  expect(after.mainLeft - before.mainLeft).toBeGreaterThan(60);
  expect(Math.abs(after.palLeft - after.mainLeft)).toBeLessThanOrEqual(TOL);
  await page.evaluate(() => localStorage.removeItem('sidebar-width'));
});

test('App-Kopf: im Drawer-Modus (Bucheditor) eigene Buchwahl-Breite statt Spaltenbreite', async ({ page }) => {
  await bootApp(page);
  await page.evaluate(() => window.__app.toggleBookEditorCard());
  await expect(page.locator('.site-header-row')).not.toHaveClass(/site-header-row--grid/);
  const w = await page.locator('.book-selector-combo').evaluate((el) => el.getBoundingClientRect().width);
  expect(w).toBeLessThanOrEqual(260 + TOL);
});
