// Heute-Ring in der Kopfzeile, Buch ohne jeden Snapshot (today-ring.js,
// `newBookBaseline`): nach erfolgreich geladenem, leerem Verlauf zählt der volle
// Live-Stand gegen 0 — wie der Ring der Buch-Übersicht, nicht leer bis zum
// ersten Nacht-Abgleich. Ein über POST /content/books angelegtes Buch hat schon
// eine Vortags-Baseline; den Fall «gar kein Stand» (Bücher aus anderen Wegen)
// stellt der Test darum mit einem leeren Verlauf nach. Der Console-Guard fängt
// Alpine-Fehler des Popovers.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook, ensureSecondBook } = require('./_helpers/app');

test('neues Buch: Kopfzeilen-Ring, Popover-Balken und Serie zählen den Text von heute', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const bookId = await ensureSecondBook(page, 'Ring-Neubuch');
  await page.route(`**/history/book-stats/${bookId}`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.evaluate(async (bid) => {
    const { contentRepo } = await import('/js/repo/content.js');
    await contentRepo.createPage({ book_id: bid, name: 'Erster', html: '<p>Heute geschrieben, noch ohne Nacht-Abgleich.</p>' });
    await window.__app._switchToBook(bid);
  }, bookId);

  await expect.poll(() => page.evaluate((bid) => {
    const p = window.Alpine.store('progress');
    return p.dailyProgressBookId == bid && window.__app.headerTodayRing().chars;
  }, bookId), { timeout: 20000 }).toBeGreaterThan(0);

  const r = await page.evaluate(() => ({
    header: window.__app.headerTodayRing().chars,
    approx: window.__app.headerTodayRing().approx,
    bar: window.__app.headerWeekBars().at(-1).chars,
    streak: window.__app.headerStreak(),
  }));
  expect(r.approx).toBe(false);
  expect(r.bar).toBe(r.header);
  expect(r.streak).toBe(1);

  // Popover öffnet ohne Fehler und zeigt dieselbe Zahl, keinen Näherungs-Hinweis.
  await page.locator('.header-today-ring').click();
  const pop = page.locator('.today-ring-popover');
  await expect(pop).toBeVisible();
  await expect(pop.locator('.today-ring-hero-count strong')).toHaveText(r.header.toLocaleString('de-CH'));
});
