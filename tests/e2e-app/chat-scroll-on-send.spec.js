// Nach dem Senden steht die neue Frage im sichtbaren Bereich des Verlaufs — auch
// nachdem der Lauf angelaufen ist: Fortschrittsbalken (über dem Verlauf, macht ihn
// niedriger) und Lade-Skelett (darunter) erscheinen erst nach dem POST, also nach
// dem ersten Scroll ans Ende (chat-base.js `startPollLocal`). Gezeigt am
// Recherche-Chat; Senden und Scrollen sind für alle fünf Chats derselbe Code.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook, jsonResponse } = require('./_helpers/app');

const NOW = new Date().toISOString();

test('Recherche-Chat: nach dem Senden steht die neue Frage samt Lade-Skelett unten im Bild', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const SID = 770001;
  const messages = [];
  for (let i = 0; i < 30; i++) messages.push({ id: 660000 + i, role: i % 2 ? 'assistant' : 'user', content: `Nachricht ${i} `.repeat(30), created_at: NOW });
  await page.route(`**/chat/sessions/research/${bookId}`, (r) => r.fulfill(jsonResponse([{ id: SID, title: 'Alt', last_message_at: NOW }])));
  await page.route(`**/chat/session/${SID}`, (r) => r.fulfill(jsonResponse({ id: SID, kind: 'research', messages })));
  await page.route('**/jobs/active?type=research-chat*', (r) => r.fulfill(jsonResponse({ jobId: null })));
  await page.route('**/jobs/research-chat', (r) => r.fulfill(jsonResponse({ jobId: 'job-scroll' })));
  await page.route('**/jobs/job-scroll*', (r) => r.fulfill(jsonResponse({ status: 'running', progress: 10, statusText: 'läuft' })));

  await page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
  await expect(page.locator('#recherche-card')).toBeVisible();
  await page.evaluate(() => { window.Alpine.store('config').researchChatEnabled = true; });
  await page.locator('#recherche-card .card-header-aside button[aria-pressed]').first().click();
  const box = page.locator('#research-chat-messages');
  await expect(box.locator('.chat-msg')).toHaveCount(30);
  await box.evaluate((el) => { el.scrollTop = 0; }); // User liest weiter oben

  const ta = page.locator('textarea.research-chat-input');
  await ta.fill('Neue Frage');
  await ta.press('Enter');
  await expect(box.locator('.chat-skeleton-wrapper')).toBeVisible();
  await expect(page.locator('#research-chat-card')).toHaveAttribute('data-job-running', '');

  await expect.poll(() => box.evaluate((el) => {
    const users = el.querySelectorAll('.chat-msg--user');
    const u = users[users.length - 1].getBoundingClientRect();
    const b = el.getBoundingClientRect();
    return u.bottom <= b.bottom + 1 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
  })).toBe(true);
});
