// Meine Statistik → Wochentags- und Tageszeit-Muster folgen dem Zeitraum
// (docs/my-stats.md «Schreibrhythmus»): Wochentag zeigt Ø je Kalendertag, die
// Tageszeit kommt im Zeitraum aus den Tageswerten von writing_hour. Die
// Console-Guard-Fixture fängt dabei Alpine-Ausdrucksfehler der Kacheln.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootSeededBook, postJson } = require('./_helpers/app');

test('Wochentag Ø und Tageszeit im Zeitraum 30 Tage', async ({ page }) => {
  await bootSeededBook(page);
  const bookId = await page.evaluate(() => Number(window.Alpine.store('nav').selectedBookId));
  const r = await postJson(page, '/history/writing-time', { book_id: bookId, seconds: 600 });
  expect(r.added).toBeGreaterThan(0);

  await page.evaluate(() => { if (!window.__app.showMyStatsCard) window.__app.toggleMyStatsCard(); });
  const card = page.locator('.card--mystats');
  await expect(card).toBeVisible();

  const t = (key) => page.evaluate((k) => window.__app.t(k), key);
  const weekday = card.locator('.overview-tile').filter({ hasText: await t('mystats.weekdayPattern') });
  const hours = card.locator('.overview-tile').filter({ hasText: await t('mystats.hourPattern') });
  await expect(weekday).toBeVisible();
  await expect(hours).toBeVisible();

  // Zeitraum 30 Tage: beide Kacheln tragen das Zeitraum-Tag, die Tageszeit hat
  // heute einen Tageswert (kein Hinweis auf fehlende Erfassung).
  await card.getByRole('button', { name: await t('mystats.range.30'), exact: true }).click();
  const scopeWindow = await t('mystats.scope.window');
  await expect(weekday.locator('.mystats-scope-tag')).toHaveText(scopeWindow);
  await expect(hours.locator('.mystats-scope-tag')).toHaveText(scopeWindow);
  await expect(hours.locator('.card-hint')).toBeHidden();
  const tip = await weekday.locator('.overview-weekday-col').first().getAttribute('data-tip');
  expect(tip).toContain('Ø');
  await expect.poll(() => hours.locator('.overview-weekday-fill').evaluateAll(
    els => els.some(e => e.style.getPropertyValue('--progress') !== '0%'))).toBe(true);
});
