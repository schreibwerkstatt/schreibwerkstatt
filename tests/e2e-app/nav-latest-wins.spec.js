// «Der letzte Klick gewinnt» gegen die ECHTE App: wer bei langsamem Netz weiterklickt,
// landet auf dem zuletzt gewählten Ziel, nicht auf dem langsameren davor
// (app/nav-intent.js). Die Regeln der Zähler prüft
// tests/unit/navigation-latest-wins.test.mjs; hier laufen Partials, Abschnitt-
// Vorladen, Cross-Fade und Hash-Router zusammen.
//
// Langsam ist nur der Abschnittsinhalt, festgehalten bis zur Freigabe: so steht die
// Reihenfolge fest und hängt nicht an Wartezeiten.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

// Hält den Inhalt jedes Abschnitts fest, bis `release()` gerufen wird.
async function holdPages(page) {
  let release;
  const gate = new Promise((r) => { release = r; });
  let asked = 0;
  await page.route(/\/content\/pages\/\d+(\?|$)/, async (route) => { asked++; await gate; await route.continue().catch(() => {}); });
  return { release, asked: () => asked };
}
const openPage = (page, id) => page.evaluate((pid) => {
  window.__app.selectPage(window.Alpine.store('nav').pages.find((p) => p.id === pid));
}, id);
// Ohne auf das Ergebnis zu warten: der nächste Klick kommt, während dieser lädt.
const click = (page, toggle) => page.evaluate((t) => { window.__app[t](); }, toggle);

async function settled(page) {
  await page.waitForFunction(() => !window.__app._applyingHash && !window.__app.pageContentLoading);
  await page.waitForTimeout(600); // ein überholter Wechsel käme jetzt noch nach
}
const openViews = (page) => page.evaluate(() => {
  const a = window.__app;
  return ['showEditorCard', 'showSzenenCard', 'showOrteCard', 'showPlotCard'].filter((f) => a[f])
    .map((f) => (f === 'showEditorCard' ? `page:${a.currentPage?.id}` : f));
});

let ids;
test.beforeEach(async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  ids = await page.evaluate(() => window.Alpine.store('nav').pages.map((p) => p.id));
});

test('Karte → Abschnitt (lädt noch) → andere Karte: die Karte bleibt', async ({ page }) => {
  await page.evaluate(() => window.__app.toggleSzenenCard());
  const held = await holdPages(page);
  await openPage(page, ids[0]);
  await expect.poll(held.asked).toBeGreaterThan(0);
  await click(page, 'toggleOrteCard');
  held.release();
  await expect.poll(() => openViews(page)).toEqual(['showOrteCard']);
  await settled(page);
  expect(await openViews(page)).toEqual(['showOrteCard']);
  expect(await page.evaluate(() => location.hash)).toMatch(/\/orte$/);
});

test('Abschnitt offen → Karte → derselbe Abschnitt: der Abschnitt bleibt', async ({ page }) => {
  await openPage(page, ids[0]);
  await page.waitForFunction(() => !!window.__app.renderedPageHtml);
  // Beide Klicks im selben Takt: die Karte ist noch nicht offen.
  await page.evaluate((pid) => {
    window.__app.togglePlotCard();
    window.__app.selectPage(window.Alpine.store('nav').pages.find((p) => p.id === pid));
  }, ids[0]);
  await settled(page);
  expect(await openViews(page)).toEqual([`page:${ids[0]}`]);
  expect(await page.evaluate(() => location.hash)).toMatch(new RegExp(`/page/${ids[0]}$`));
});

test('Vier schnelle Klicks: nur das letzte Ziel steht offen', async ({ page }) => {
  await page.evaluate(() => window.__app.toggleSzenenCard());
  const held = await holdPages(page);
  await openPage(page, ids[0]);
  await click(page, 'toggleOrteCard');
  await openPage(page, ids[1]);
  await click(page, 'togglePlotCard');
  held.release();
  await expect.poll(() => openViews(page)).toEqual(['showPlotCard']);
  await settled(page);
  expect(await openViews(page)).toEqual(['showPlotCard']);
  expect(await page.evaluate(() => location.hash)).toMatch(/\/plot$/);
});
