// Suchkarte: Sortierung der Volltext-Treffer. Die Wahl in der Combobox schickt
// `sort` (+ `locale` für den Titelvergleich) an GET /search, «Mehr laden» blättert
// in derselben Ordnung weiter, «Relevanz» lässt den Parameter weg. Die Ordnung
// selbst testet tests/unit/search-sort.test.js; hier nur die Verdrahtung
// in der echten Karte, darum mit abgefangenen /search-Antworten.

const { test, expect } = require('@playwright/test');
const { bootApp } = require('./_helpers/app');

function _hits(from, n) {
  return Array.from({ length: n }, (_, i) => ({
    kind: 'page', entity_id: 900000 + from + i, nav_id: 900000 + from + i, book_id: 1,
    title: `Treffer ${from + i}`, snippet: '', rank: -1,
  }));
}

test('Suchkarte: Sortierung geht an den Server, auch beim Nachladen', async ({ page }) => {
  await bootApp(page);
  const calls = [];
  await page.route(/\/search\?/, async (route) => {
    const url = new URL(route.request().url());
    const offset = Number(url.searchParams.get('offset') || 0);
    calls.push({ sort: url.searchParams.get('sort'), locale: url.searchParams.get('locale'), offset });
    const body = offset === 0
      ? { hits: _hits(0, 50), fallback: false, more: true }
      : { hits: _hits(offset, 2), fallback: false, more: false };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });

  await page.evaluate(() => window.__app.toggleSearchCard());
  await page.locator('.search-q').fill('Anna');
  await expect(page.locator('.search-hit')).toHaveCount(50);
  expect(calls.at(-1).sort).toBeNull();

  const trigger = page.locator('#search-card .search-sort .combobox-trigger');
  await expect(trigger).toBeVisible();
  await trigger.click();
  const label = await page.evaluate(() => window.__app.t('search.sort.created'));
  await page.locator('#search-card .search-sort .combobox-option').filter({ hasText: label }).click();

  await expect.poll(() => calls.at(-1)?.sort).toBe('created');
  expect(calls.at(-1).offset).toBe(0);
  expect(['de', 'en']).toContain(calls.at(-1).locale);

  await page.locator('.search-more button').click();
  await expect(page.locator('.search-hit')).toHaveCount(52);
  expect(calls.at(-1)).toMatchObject({ sort: 'created', offset: 50 });

  // Sinngemäss ordnet nach Nähe: dort keine Sortier-Wahl.
  await page.evaluate(() => {
    const c = window.Alpine.$data(document.querySelector('#search-card'));
    c.mode = 'semantic';
  });
  await expect(trigger).toBeHidden();
});

// Mehr Treffer als die Sortier-Obergrenze: der Server meldet `truncated`, die
// Karte sagt, dass nur die relevantesten sortiert sind.
test('Suchkarte: Hinweis, wenn nur die relevantesten Treffer sortiert sind', async ({ page }) => {
  await bootApp(page);
  await page.route(/\/search\?/, async (route) => {
    const sorted = new URL(route.request().url()).searchParams.get('sort');
    const body = { hits: _hits(0, 3), fallback: false, more: false, ...(sorted ? { truncated: 2000 } : {}) };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.evaluate(() => window.__app.toggleSearchCard());
  await page.locator('.search-q').fill('Anna');
  await expect(page.locator('.search-hit')).toHaveCount(3);
  const hint = await page.evaluate(() => window.__app.t('search.truncated', { n: 2000 }));
  await expect(page.getByText(hint)).toBeHidden();
  await page.evaluate(() => { window.Alpine.$data(document.querySelector('#search-card')).sortBy = 'title_asc'; });
  await page.evaluate(() => window.Alpine.$data(document.querySelector('#search-card')).runSearch());
  await expect(page.getByText(hint)).toBeVisible();
});
