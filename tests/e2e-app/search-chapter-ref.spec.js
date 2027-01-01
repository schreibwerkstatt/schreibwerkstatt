// Suchkarte, Volltext und sinngemäss: ein Abschnitts-Treffer nennt sein Kapitel als
// Kapitel-Referenz; ihr Klick öffnet das Kapitel, nicht den Abschnitt.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('Kapitel-Referenz am Treffer öffnet das Kapitel', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ch = await page.evaluate(() => {
    const c = window.Alpine.store('nav').tree.find(i => i.type === 'chapter' && !i.solo && i.pages?.length);
    return { id: c.id, name: c.name, page: c.pages[0].id };
  });
  const hit = { kind: 'page', entity_id: ch.page, nav_id: ch.page, book_id: bookId, title: 'Abschnitt', chapter_id: ch.id, chapter: ch.name, snippet: 'Kurz.' };
  await page.route('**/search?*', route => route.fulfill({ json: { hits: [hit], fallback: false, more: false } }));
  await page.route('**/search/semantic?*', route => route.fulfill({ json: { hits: [hit], mode: 'semantic' } }));
  await page.evaluate(() => {
    window.Alpine.store('config').semanticSearchEnabled = true;
    window.__app.toggleSearchCard();
    window.__opened = [];
    window.__app.openChapterById = (id) => { window.__opened.push(['kapitel', id]); };
    window.__app.gotoPageById = (id) => { window.__opened.push(['seite', id]); };
  });
  const card = page.locator('#search-card');
  const ref = card.locator('.search-hit .entity-ref--kapitel');
  await card.locator('.search-q').fill('Kurz');
  await expect(ref).toContainText(ch.name);
  await card.locator('.search-mode-row button').nth(1).click();
  await expect(ref).toContainText(ch.name);
  await expect(ref).toBeEnabled();
  if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT });
  await ref.click();
  expect(await page.evaluate(() => window.__opened)).toEqual([['kapitel', ch.id]]);
});
