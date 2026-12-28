// Von der Palette in die sinngemässe Suche: eine Frage bietet «… sinngemäss suchen» an,
// Enter öffnet die Suchkarte im Modus «Sinngemäss» mit der Frage, und der Klick auf
// einen Treffer landet mit Rang im Server-Log (POST /search/chosen).

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('Palette-Frage → sinngemässe Suche → gewählter Treffer wird gemeldet', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  let asked = null;
  await page.route('**/search/semantic?*', (route) => {
    asked = new URL(route.request().url()).searchParams;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      mode: 'semantic', notIndexed: false, hits: [
        { kind: 'fact', entity_id: 11, title: 'Kanban-Board', snippet: 'täglicher Termin', chunk_ix: 0 },
        { kind: 'fact', entity_id: 12, title: 'SBB', snippet: 'Werkstatt', chunk_ix: 0 },
      ],
    }) });
  });
  let chosen = null;
  await page.route('**/search/chosen', (route) => {
    chosen = JSON.parse(route.request().postData() || '{}');
    return route.fulfill({ status: 204, body: '' });
  });
  await page.evaluate(() => {
    window.Alpine.store('config').semanticSearchEnabled = true;
    window.dispatchEvent(new CustomEvent('palette:open'));
  });
  const input = page.locator('.palette-overlay input');
  await expect(input).toBeVisible();
  await input.fill('Wann ist das Daily von Stefan?');
  const row = page.locator('.palette-item--active');
  await expect(row).toContainText('Wann ist das Daily von Stefan?');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await input.press('Enter');

  const card = page.locator('#search-card');
  await expect(card.locator('.search-hit')).toHaveCount(2);
  await expect(card.locator('.search-q')).toHaveValue('Wann ist das Daily von Stefan?');
  expect(asked.get('q')).toBe('Wann ist das Daily von Stefan?');
  await card.locator('.search-hit').nth(1).click();
  await expect.poll(() => chosen).toMatchObject({
    q: 'Wann ist das Daily von Stefan?', mode: 'semantic', via: 'suche', kind: 'fact', id: 12, rank: 2, shown: 2,
  });
  expect(String(chosen.book_id)).toBe(String(bookId));
});
