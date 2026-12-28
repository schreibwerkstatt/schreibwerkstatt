// Inhaltsangaben in Gliederung und Buchorganizer (docs/inhaltsangaben.md
// «Wer die Angaben liest"): Tooltip am Abschnittsnamen, der Schalter in der
// Suchzeile zeigt sie stattdessen als Unterzeile; der Organizer zeigt sie als
// Unterzeile je Abschnitt. GET /search/summaries ist abgefangen — die Route
// prüft tests/integration/semantic-search-route.test.js.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');
const { openOrganizer } = require('./_helpers/organizer');

test('Gliederung + Organizer: Inhaltsangabe als Tooltip, per Schalter als Unterzeile', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => localStorage.removeItem('tree.showSummaries'));

  const row = page.locator('.page-tree [data-page-id]').first();
  await expect(row).toBeVisible();
  const pageId = Number(await row.getAttribute('data-page-id'));

  let calls = 0;
  await page.route('**/search/summaries*', (route) => {
    calls++;
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ summaries: { [pageId]: { inhalt: 'Anna verlässt den Hafen.', stale: true } } }),
    });
  });

  // Erster Hover über die Gliederung lädt die Angaben; Tooltip am Namen, keine Unterzeile.
  await page.locator('.page-tree').hover();
  await expect.poll(() => calls).toBe(1);
  const name = row.locator('.page-name > span.dot + span');
  await expect(name).toHaveAttribute('data-tip', /Anna verlässt den Hafen\./);
  await expect(name).toHaveAttribute('data-tip', /veraltet|outdated/i);
  await expect(page.locator('.page-tree .page-item-summary')).toHaveCount(0);

  // Schalter: Unterzeile statt Tooltip, Wahl bleibt gespeichert.
  const toggle = page.locator('button[aria-label="Inhaltsangaben unter den Abschnitten einblenden"], button[aria-label="Show summaries under sections"]').first();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(row.locator('.page-item-summary')).toContainText('Anna verlässt den Hafen.');
  await expect(name).not.toHaveAttribute('data-tip', /Anna/);
  expect(await page.evaluate(() => localStorage.getItem('tree.showSummaries'))).toBe('1');
  await toggle.click();
  await expect(page.locator('.page-tree .page-item-summary')).toHaveCount(0);

  // Organizer: Unterzeile beim Abschnitt.
  await openOrganizer(page);
  await expect(page.locator(`.card--organizer .organizer-page-summary`).first()).toContainText('Anna verlässt den Hafen.');

  // Ansicht-Menü: ausblenden wirkt, zählt am Knopf und übersteht das Neuladen.
  const card = page.locator('.card--organizer');
  const summary = card.locator('.organizer-page-summary');
  await card.locator('.view-menu-toggle').click();
  await card.getByRole('menuitemcheckbox', { name: /Inhaltsangaben ausblenden|Hide summaries/ }).click();
  await expect(summary).toHaveCount(0);
  await expect(card.locator('.view-menu-toggle .count-badge')).toHaveText('1');
  expect(calls, 'innerhalb von 10 min kein zweiter Abruf').toBe(1);

  await bootApp(page);
  await selectSeededBook(page);
  await openOrganizer(page);
  await expect.poll(() => page.evaluate(() => window.__app.hasPageSummaries())).toBe(true);
  await expect(summary).toHaveCount(0);
  await card.locator('.view-menu-toggle').click();
  await card.getByRole('menuitemcheckbox').click();
  await expect(summary.first()).toContainText('Anna verlässt den Hafen.');
});
