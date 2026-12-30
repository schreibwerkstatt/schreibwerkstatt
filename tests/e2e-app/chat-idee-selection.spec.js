// Markierter Chat-Text → Idee gegen die ECHTE App: Menü an der Markierung, Stelle
// wählen, POST /ideen. Die Antwort kommt aus einer abgefangenen Sitzung (kein
// KI-Job), Karte, Partial, Combobox und Ideen-Route laufen echt.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const SID = 987700;

async function openBookChat(page) {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const json = (body) => (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const now = new Date().toISOString();
  await page.route(`**/chat/sessions/book/${bookId}`, json([{ id: SID, title: 'Spec', preview: 'Frage', last_message_at: now }]));
  await page.route(`**/chat/session/${SID}`, json({
    id: SID, book_id: Number(bookId), kind: 'book',
    messages: [
      { id: 71, role: 'user', content: 'Wie geht es weiter?', created_at: now },
      { id: 72, role: 'assistant', content: 'Erster Absatz.\n\nDie Tür bleibt offen, der Hund läuft hinaus.', created_at: now, context_info: {} },
    ],
  }));
  await page.route('**/jobs/active?type=book-chat*', json({ jobId: null }));
  await page.evaluate(() => window.__app.toggleBookChatCard());
  await expect(page.locator('#book-chat-card')).toBeVisible();
  return { bookId, answer: page.locator('#book-chat-messages .chat-msg--assistant .chat-msg-text:visible') };
}

test('markieren → Stelle wählen → Idee angelegt, Chat bleibt offen, Stelle gemerkt', async ({ page }) => {
  const { bookId, answer } = await openBookChat(page);
  const menu = page.locator('.chat-idee-menu');
  const picker = page.locator('.chat-idee-picker');

  // Dreifachklick: das Ende der Markierung liegt hinter der Nachricht.
  await answer.locator('p').last().click({ clickCount: 3 });
  await expect(menu).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-menu.png` });
  await menu.getByRole('menuitem').first().click();
  await expect(menu).toBeHidden();
  await expect(picker).toBeVisible();
  await expect(picker.locator('.picker-popover__subject')).toHaveText('Die Tür bleibt offen, der Hund läuft hinaus.');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-picker.png` });

  await picker.locator('.combobox-trigger').click();
  const option = page.locator('.combobox-option:visible').nth(1);
  await option.click();

  const posted = page.waitForResponse(r => r.url().endsWith('/ideen') && r.request().method() === 'POST');
  await picker.locator('.picker-popover__actions button').first().click();
  const res = await posted;
  expect(res.ok()).toBe(true);
  const body = res.request().postDataJSON();
  expect(body.book_id).toBe(Number(bookId));
  expect(body.content).toBe('Die Tür bleibt offen, der Hund läuft hinaus.');
  expect(body.page_id ?? body.chapter_id).toBeTruthy();
  expect(body.source.kind).toBe('chat_book');
  expect(body.source.ref).toMatch(/^msg:72:sel:/);
  await expect(picker).toBeHidden();
  await expect(page.locator('#book-chat-card')).toBeVisible();

  // Zweite Stelle: die letzte Wahl ist vorausgewählt.
  await answer.locator('p').first().click({ clickCount: 3 });
  await menu.getByRole('menuitem').first().click();
  const lane = await page.evaluate(() => window.Alpine.$data(document.querySelector('.chat-idee-picker')).laneKey);
  expect(lane).toBe(body.page_id ? `page:${body.page_id}` : `chapter:${body.chapter_id}`);
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
});

test('kein Menü: Markierung über zwei Nachrichten, nach Esc', async ({ page }) => {
  const { answer } = await openBookChat(page);
  const menu = page.locator('.chat-idee-menu');
  await expect(answer.locator('p')).toHaveCount(2);
  await page.evaluate(() => {
    // Frage und Antwort, je das sichtbare der zwei Textfelder.
    const [q, a] = [...document.querySelectorAll('#book-chat-messages .chat-msg-text')].filter(e => e.offsetParent);
    window.getSelection().setBaseAndExtent(q.firstChild, 0, a.querySelector('p').firstChild, 5);
  });
  await page.waitForTimeout(500);
  await expect(menu).toBeHidden();

  await answer.locator('p').first().click({ clickCount: 3 });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await page.waitForTimeout(500);
  await expect(menu).toBeHidden();
});
