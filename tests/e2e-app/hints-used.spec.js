// Feature-Tipps entfallen für schon Genutztes — am echten Template: Buchorganizer
// → Buch-Chat, Ideen-Board → Ideen-Chat, Ideen-Karte → Ideen-Board.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

// Store auf «nichts weggeklickt, nichts genutzt» — der Stand auf dem Testserver
// hängt an früheren Specs.
const reset = (page) => page.evaluate(() => {
  const h = window.Alpine.store('hints');
  h.setDismissed([]); h.usedCards = {}; h.usedChats = {};
});

test('Buchorganizer: Tipp zum Buch-Chat nur ohne eigenes Buch-Chat-Gespräch', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => {
    await window.__app.toggleBookOrganizerCard();
    const nav = window.Alpine.store('nav');
    while (nav.pages.length < 8) nav.pages.push({ ...nav.pages[0], id: 9000000 + nav.pages.length });
  });
  await reset(page);
  // Hoechstens ein Tipp: der zur Bedienung steht zuerst.
  const tip = page.locator('.organizer-tip');
  await expect(tip).toHaveCount(1);
  await tip.locator('.feature-tip__close').click();
  await expect(tip).toContainText('Buch-Chat');
  await page.evaluate(() => window.Alpine.store('hints').markChatUsed('book', 1));
  await expect(page.locator('.organizer-tip')).toHaveCount(0);
});

test('Ideen-Board: Tipp zum Erledigt-Check nur ohne eigenes Ideen-Chat-Gespräch', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => window.__app.toggleIdeenBoardCard());
  await expect(page.locator('#ideen-board-card')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.Alpine.$data(document.getElementById('ideen-board-card')).loading)).toBe(false);
  await reset(page);
  await page.evaluate(() => {
    const card = window.Alpine.$data(document.getElementById('ideen-board-card'));
    card.ideenCheckTipDue = () => true;
    window.Alpine.store('hints').usedChats = { 'book:1': true }; // anderer Chat zählt nicht
  });
  await expect(page.locator('.ideen-board-tip')).toBeVisible();
  await page.evaluate(() => window.Alpine.store('hints').markChatUsed('ideen', 1));
  await expect(page.locator('.ideen-board-tip')).toHaveCount(0);
});
