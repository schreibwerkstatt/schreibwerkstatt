// Sinngemässe Suche: mehrere Stellen desselben Eintrags stehen in einer Karte —
// Titel und Inhaltsangabe einmal, jede Stelle mit eigenem Klick und eigenen Daumen.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const fb = (targetHash) => ({ task: 'search', modelKey: 'm', targetHash, label: 0 });
const HITS = [
  { kind: 'research', entity_id: 28, chunk_ix: 2, title: 'Männerfreundschaft', status: 'in_arbeit', snippet: 'Jede dritte Person fühlt sich manchmal oder oft einsam.', feedback: fb('a') },
  { kind: 'page', entity_id: 1, chunk_ix: 0, title: 'Das unsoziale Leben', snippet: 'Er war unsichtbar.', inhalt: 'Samuel hat keine Freunde.', feedback: fb('b') },
  { kind: 'research', entity_id: 28, chunk_ix: 4, title: 'Männerfreundschaft', status: 'in_arbeit', snippet: 'Zwei Formen von Einsamkeit gebe es.', feedback: fb('c') },
  { kind: 'page', entity_id: 1, chunk_ix: 5, title: 'Das unsoziale Leben', snippet: 'Dort sass er allein.', inhalt: 'Samuel hat keine Freunde.', feedback: fb('d') },
  { kind: 'fact', entity_id: 9, chunk_ix: 0, title: 'Chatraum', snippet: 'Treffpunkt im Netz.', feedback: fb('e') },
];

test('Stellen desselben Eintrags teilen eine Karte', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await page.route('**/search/semantic?*', route => route.fulfill({
    json: { hits: HITS.map(h => ({ ...h, book_id: bookId })), mode: 'semantic' },
  }));
  let rated = null;
  await page.route('**/semantic-learning', (route) => {
    rated = JSON.parse(route.request().postData());
    return route.fulfill({ json: { label: rated.label } });
  });
  let chosen = null;
  await page.route('**/search/chosen', (route) => {
    chosen = JSON.parse(route.request().postData());
    return route.fulfill({ status: 204, body: '' });
  });
  await page.evaluate(() => {
    window.Alpine.store('config').semanticSearchEnabled = true;
    window.__app.toggleSearchCard();
  });
  const card = page.locator('#search-card');
  await card.locator('.search-mode-row button').nth(1).click();
  await card.locator('.search-q').fill('Wie fühlt sich Einsamkeit an');

  const cards = card.locator('.search-hit');
  await expect(cards).toHaveCount(3);
  await expect(card.locator('.search-status--meta')).toHaveText(/5 (Stellen in 3 Einträgen|passages in 3 entries)/);
  const first = cards.nth(0);
  await expect(first.locator('.search-hit-title')).toHaveCount(1);
  await expect(first.locator('.search-hit-passage')).toHaveCount(2);
  await expect(first.locator('.semantic-feedback')).toHaveCount(2);
  await expect(cards.nth(1).locator('.search-hit-summary:visible')).toHaveCount(1);
  await expect(cards.nth(2).locator('.semantic-feedback')).toHaveCount(1);
  if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT });

  // Daumen gehört zur zweiten Stelle und öffnet den Treffer nicht.
  await first.locator('.search-hit-passage').nth(1).locator('.semantic-feedback button').first().click();
  await expect.poll(() => rated?.feedback?.targetHash).toBe('c');
  await expect(first.locator('.semantic-feedback button[aria-pressed="true"]')).toHaveCount(1);
  expect(chosen).toBeNull();

  // Klick auf die zweite Stelle: Rang aus der flachen Rangliste.
  await cards.nth(1).locator('.search-hit-passage').nth(1).click();
  await expect.poll(() => chosen).toMatchObject({ kind: 'page', id: 1, rank: 4, shown: 5 });
});
