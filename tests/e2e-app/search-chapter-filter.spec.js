// Suchkarte: Kapitel-Filter in der echten Karte — Wahl schickt `chapters` in beiden
// Modi, übersteht Neuladen, und ein Sprung aus der Palette sucht im ganzen Buch, ohne
// den gemerkten Filter zu überschreiben. Die Filterung selbst testet
// tests/integration/search-chapter-filter.test.js.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('Kapitel-Filter: gesendet, gemerkt, vom Palette-Sprung unberührt', async ({ page }) => {
  const calls = [];
  const answer = (mode) => (route) => {
    calls.push({ mode, chapters: new URL(route.request().url()).searchParams.get('chapters') });
    return route.fulfill({ json: { hits: [], fallback: false, more: false } });
  };
  await page.route(/\/search\?/, answer('fts'));
  await page.route(/\/search\/semantic\?/, answer('semantic'));
  const open = async () => {
    await page.evaluate(() => {
      window.Alpine.store('config').semanticSearchEnabled = true;
      return window.__app.toggleSearchCard();
    });
  };
  await bootApp(page);
  await selectSeededBook(page);
  await open();
  const card = page.locator('#search-card');
  const trigger = card.locator('.search-kapitel .combobox-trigger');
  const allLabel = await page.evaluate(() => window.__app.t('filter.allChapters'));
  await expect(trigger).toContainText(allLabel);
  await card.locator('.search-q').fill('Hafen');
  await expect.poll(() => calls.at(-1)).toEqual({ mode: 'fts', chapters: null });

  await trigger.click();
  const first = card.locator('.search-kapitel .combobox-option').first();
  const name = (await first.innerText()).trim();
  await first.click();
  await expect.poll(() => calls.at(-1)?.chapters).toMatch(/^\d+$/);
  const id = calls.at(-1).chapters;
  await expect(trigger).toContainText(name);
  await expect(card.getByText(await page.evaluate(() => window.__app.t('search.emptyChapters')))).toBeVisible();
  if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT + '-open.png' });
  await page.keyboard.press('Escape');

  await card.locator('.search-mode-row button').nth(1).click();
  await expect.poll(() => calls.at(-1)).toEqual({ mode: 'semantic', chapters: id });
  await card.locator('.search-mode-row button').first().click();
  if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT + '-set.png' });

  // Langer Kapitelname auf dem Handy: gekürzt, nichts ragt aus der Karte.
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 800 });
  const restore = await trigger.locator('.combobox-value').evaluate(el => {
    const before = el.textContent; el.textContent = 'I would finally book that dance class and never look back again '.repeat(3); return before;
  });
  const [tb, cb] = [await trigger.boundingBox(), await card.boundingBox()];
  expect(tb.x + tb.width).toBeLessThanOrEqual(cb.x + cb.width);
  expect(tb.height).toBeLessThan(40);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT + '-mobile.png' });
  await trigger.locator('.combobox-value').evaluate((el, t) => { el.textContent = t; }, restore);
  await page.setViewportSize(desktop);

  // Alle Bücher: kein Kapitel-Filter.
  await card.locator('.search-scope-toggle').click();
  await expect(trigger).toBeHidden();
  await expect.poll(() => calls.at(-1)).toEqual({ mode: 'fts', chapters: null });
  await card.locator('.search-scope-toggle').click();
  await expect.poll(() => calls.at(-1)).toEqual({ mode: 'fts', chapters: id });

  // Sprung aus der Palette: ganzes Buch; nach Schliessen und Öffnen wieder der Filter.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('search:query', { detail: { q: 'Leuchtturm' } })));
  await expect.poll(() => calls.at(-1)).toEqual({ mode: 'fts', chapters: null });
  await expect(trigger).toContainText(allLabel);
  await page.evaluate(() => { window.__app.showSearchCard = false; });
  await expect(trigger).toBeHidden();
  await page.evaluate(() => { window.__app.showSearchCard = true; });
  await expect(trigger).toContainText(name);
  await expect.poll(() => calls.at(-1)).toEqual({ mode: 'fts', chapters: id });

  // Neu laden: der Filter steht noch.
  await bootApp(page);
  await selectSeededBook(page);
  if (!(await card.isVisible())) await open();
  await expect(trigger).toContainText(name);

  // Zurück aufs ganze Buch.
  await card.locator('.search-q').fill('Hafen');
  await expect.poll(() => calls.at(-1)).toEqual({ mode: 'fts', chapters: id });
  await trigger.click();
  await card.locator('.search-kapitel .combobox-footer, .search-kapitel [class*="footer"]').first().click();
  await expect(trigger).toContainText(allLabel);
  await expect.poll(() => calls.at(-1)).toEqual({ mode: 'fts', chapters: null });
});
