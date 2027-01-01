// Ladefehler einer Karte gegen die ECHTE App: die Karte sagt, dass das Laden
// gescheitert ist, behauptet nicht «noch nichts da», und «Erneut versuchen» lädt
// sie. Dass jede Karte den geteilten Baustein nutzt, prüft
// tests/unit/card-load-failed-single-place.test.mjs; hier geht es um den Weg
// Lader → `cardLoadFailed` → Anzeige → Wiederholung.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

// `empty`: Text, der nach einem Ladefehler falsch wäre (i18n-Key).
const CARDS = [
  { card: '.card--erzaehlprofil', toggle: 'toggleErzaehlprofilCard', route: (id) => `**/jobs/erzaehlprofil/${id}`, empty: 'erzaehlprofil.empty' },
  { card: '.card--heatmap', toggle: 'toggleFehlerHeatmapCard', route: (id) => `**/history/fehler-*/${id}*`, empty: 'fehlerHeatmap.emptyState' },
  { card: '.card--weltfakten', toggle: 'toggleWorldFactsCard', route: (id) => `**/world-facts/${id}`, empty: 'weltfakten.empty' },
  { card: '.card--wortschatz', toggle: 'toggleWortschatzCard', route: (id) => `**/lexicon/${id}`, empty: 'wortschatz.empty' },
  { card: '.card--share', toggle: 'toggleShareLinksCard', route: () => '**/share/api/links?*', empty: 'share.list.empty' },
  { card: '.card--druckreife', toggle: 'toggleDruckreifeCard', route: (id) => `**/druckreife/${id}?*`, empty: 'druckreife.empty' },
];

test('Ladefehler: Meldung mit «Erneut versuchen» statt Leerzustand, danach geladen', async ({ page, consoleGuard }) => {
  // Die Lader protokollieren den Fehlschlag, den dieser Test auslöst.
  consoleGuard.ignore(/HTTP 503|status of 503/);
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  for (const c of CARDS) {
    await test.step(c.card, async () => {
      const pattern = c.route(bookId);
      await page.route(pattern, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
      await page.evaluate((t) => window.__app[t](), c.toggle);
      // `.card--heatmap` tragen zwei Karten: die offene zählt.
      const card = page.locator(`${c.card}:visible`);
      const [empty, failed, retry] = await page.evaluate((k) => [k, 'common.cardLoadFailed', 'common.retry'].map((x) => window.__app.t(x)), c.empty);

      await expect(card.getByText(failed)).toBeVisible();
      await expect(card.getByText(empty)).toBeHidden();
      // Genau eine Meldung, nicht zusätzlich eine zweite Fehlerzeile.
      await expect(card.locator('.card-status:visible, .card-form-error:visible')).toHaveCount(0);

      await page.unroute(pattern);
      await card.getByRole('button', { name: retry }).click();
      await expect(card.getByText(failed)).toHaveCount(0);
    });
  }
});

// Die Heatmap-Zeilen des vorigen Buchs stünden sonst unter dem Namen des neuen.
test('Fehler-Heatmap: Buchwechsel mit Ladefehler zeigt nicht das vorige Buch', async ({ page, consoleGuard }) => {
  consoleGuard.ignore(/HTTP 503|status of 503/);
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const other = await page.evaluate((id) => window.Alpine.store('nav').books.find((b) => String(b.id) !== String(id)).id, bookId);
  await page.route(`**/history/fehler-heatmap/${bookId}*`, (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ chapters: [{ chapter_id: 1, chapter_name: 'Kapitel des ersten Buchs', pages_checked: 1, pages_total: 1, words: 500, cells: {} }], totals: {}, typen: [] }),
  }));
  await page.route(`**/history/fehler-heatmap/${other}*`, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
  await page.evaluate(() => window.__app.toggleFehlerHeatmapCard());
  const card = page.locator('.card--heatmap:visible');
  await expect(card).toContainText('Kapitel des ersten Buchs');

  await page.evaluate((id) => {
    window.Alpine.store('nav').selectedBookId = String(id);
    return window.__app._enterSelectedBook(id);
  }, other);
  expect(await page.evaluate(() => window.__app.showFehlerHeatmapCard)).toBe(true);
  await expect(card.getByText(await page.evaluate(() => window.__app.t('common.cardLoadFailed')))).toBeVisible();
  await expect(card).not.toContainText('Kapitel des ersten Buchs');
});
