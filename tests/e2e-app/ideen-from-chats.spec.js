// Bereich «Aus Chats, nicht festgehalten» im Ideen-Board gegen die ECHTE App:
// zugeklappt mit Zähler, Festhalten legt die Idee wirklich an, Verwerfen nimmt die
// Zeile weg, «Gespräch öffnen» landet bei der Antwort (Buch-Chat, Abschnitts-Chat
// und Ideen-Chat daneben). Die Vorschläge stammen aus KI-Antworten, die hier nicht
// entstehen können: Liste, Status-PATCH und Gespräche sind abgefangen.
// Server-Seite: tests/integration/ideen-chat-routes.test.js.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook, jsonResponse, openFold } = require('./_helpers/app');

const NOW = new Date().toISOString();
const SID = { book: 881001, page: 881002, ideen: 881003 };

test('ideen-from-chats: zeigen, festhalten, verwerfen, ins Gespräch springen', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const pageId = await page.evaluate((id) => fetch(`/content/books/${id}/tree`).then(r => r.json()).then(t => t.chapters[0].pages[0].id), bookId);

  const row = (message_id, kind, content, over = {}) => ({
    message_id, index: 1, session_id: SID[kind], kind, session_page_id: kind === 'page' ? pageId : null,
    created_at: NOW, recent: true, content, begruendung: 'Weil es auffiel.', page_id: pageId, chapter_id: null, ...over,
  });
  await page.route('**/ideen/chat-proposals/open?*', (r) => r.fulfill(jsonResponse({ recent_days: 30, items: [
    row(991001, 'book', 'Aus dem Buch-Chat festhalten'),
    row(991002, 'page', 'Aus dem Abschnitts-Chat'),
    row(991003, 'ideen', 'Aus dem Ideen-Chat'),
    row(991004, 'book', 'Längst vergangen', { recent: false, page_id: null }),
  ] })));
  const patches = [];
  await page.route('**/ideen/chat-proposal', (r) => {
    const b = r.request().postDataJSON(); patches.push(b);
    return r.fulfill(jsonResponse({ ok: true, proposal: b.action === 'discarded' ? { status: 'discarded' } : { applied_at: NOW } }));
  });
  for (const [kind, sid, mid] of [['book', SID.book, 991001], ['page', SID.page, 991002], ['ideen', SID.ideen, 991003]]) {
    await page.route(`**/chat/sessions/${kind === 'page' ? pageId : `${kind}/${bookId}`}`, (r) => r.fulfill(jsonResponse([
      { id: sid + 100, title: 'Neuestes', last_message_at: NOW }, { id: sid, title: 'Gesucht', last_message_at: NOW },
    ])));
    await page.route(`**/chat/session/${sid + 100}`, (r) => r.fulfill(jsonResponse({ id: sid + 100, kind, messages: [] })));
    await page.route(`**/chat/session/${sid}`, (r) => r.fulfill(jsonResponse({ id: sid, kind, messages: [
      { id: mid - 500, role: 'user', content: 'Frage', created_at: NOW }, { id: mid, role: 'assistant', content: 'Antwort', created_at: NOW },
    ] })));
  }

  const openBoard = () => page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
  await openBoard();
  const box = page.locator('#ideen-board-card .ideen-from-chats');
  await expect(box.locator('.count-badge')).toHaveText('3');
  const rows = box.locator('[data-chat-proposal]');
  await expect(rows.first()).toBeHidden();
  await openFold(box.locator('.collapsible-toggle'));
  await expect(rows).toHaveCount(3);
  if (process.env.SHOT) { await page.waitForTimeout(500); await page.locator('#ideen-board-card').screenshot({ path: process.env.SHOT }); }

  const older = box.locator('.btn-compact');
  await older.click();
  await expect(rows).toHaveCount(4);
  await older.click();

  // Ideen-Chat daneben: das Board bleibt stehen.
  const at = (k) => box.locator(`[data-chat-proposal="${k}:1"]`);
  await at(991003).locator('.chat-vorschlag-actions button').nth(1).click();
  await expect(page.locator('#ideen-board-split .chat-msg[data-msg-id="991003"]')).toHaveClass(/chat-msg--hit/);
  await expect(box).toBeVisible();

  // Verwerfen
  await at(991003).locator('.chat-vorschlag-actions button').nth(2).click();
  await expect(rows).toHaveCount(2);
  expect(patches[0]).toMatchObject({ message_id: 991003, index: 1, action: 'discarded' });

  // Buch-Chat
  await at(991001).locator('.chat-vorschlag-actions button').nth(1).click();
  await expect(page.locator('#book-chat-card .chat-msg[data-msg-id="991001"]')).toHaveClass(/chat-msg--hit/);

  // Abschnitts-Chat: Abschnitt öffnen, dann das Gespräch
  await openBoard();
  await at(991002).locator('.chat-vorschlag-actions button').nth(1).click();
  await expect(page.locator('#chat-card .chat-msg[data-msg-id="991002"]')).toHaveClass(/chat-msg--hit/);

  // Festhalten: die Idee steht wirklich im Board
  await openBoard();
  const made = page.waitForResponse(r => new URL(r.url()).pathname === '/ideen' && r.request().method() === 'POST');
  await at(991001).locator('.chat-vorschlag-actions button').first().click();
  const idee = await (await made).json();
  try {
    await expect(page.locator(`#ideen-board-card [data-idee-card-id="${idee.id}"]`)).toContainText('Aus dem Buch-Chat festhalten');
    await expect(at(991001)).toHaveCount(0);
  } finally {
    await page.evaluate((id) => fetch(`/ideen/${id}`, { method: 'DELETE' }), idee.id);
  }
});
