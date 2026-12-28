// ⌘/Strg+Shift+O gegen die ECHTE App: in jedem der fünf Chats beginnt das
// Kürzel ein neues Gespräch und setzt den Cursor ins Eingabefeld.
//
// WARUM DIESE SCHICHT: das Kürzel hängt am Window-Listener jeder Karte und an
// deren echter Sichtbarkeit — nur die gebootete App zeigt, dass genau der offene
// Chat reagiert.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const CHATS = [
  { name: 'Abschnitts-Chat', L: 'Chat', root: '#chat-card', url: '/chat/session', open: async (page) => {
    await page.evaluate(() => window.__app.selectPage(window.Alpine.store('nav').pages[0]));
    await page.waitForFunction(() => window.__app.showEditorCard === true && window.__app.canOpenPageAside('chat'));
    await page.evaluate(() => window.__app.toggleChatCard());
  } },
  { name: 'Buch-Chat', L: 'BookChat', root: '#book-chat-card', url: '/chat/session/book',
    open: (page) => page.evaluate(() => window.__app.toggleBookChatCard()) },
  { name: 'Recherche-Chat', L: 'ResearchChat', root: '#research-chat-card', url: '/chat/session/research',
    open: async (page) => {
      await page.evaluate(() => { window.Alpine.store('config').researchChatEnabled = true; return window.__app.toggleRechercheCard(); });
      await openPanel(page, '#research-chat-card', 'toggleResearchChat');
    } },
  { name: 'Plot-Chat', L: 'PlotChat', root: '#plot-chat-card', url: '/chat/session/plot',
    open: async (page) => {
      await page.evaluate(() => window.__app.togglePlotCard());
      await openPanel(page, '#plot-chat-card', 'togglePlotChat');
    } },
  { name: 'Ideen-Chat', L: 'IdeenChat', root: '#ideen-chat-card', url: '/chat/session/ideen',
    open: async (page) => {
      await page.evaluate(() => window.__app.toggleIdeenBoardCard());
      await openPanel(page, '#ideen-chat-card', 'toggleIdeenChat');
    } },
];

async function openPanel(page, root, toggle) {
  await page.locator(root).waitFor({ state: 'attached', timeout: 15000 });
  await page.evaluate(([sel, m]) => window.Alpine.$data(document.querySelector(sel))[m](), [root, toggle]);
}

for (const chat of CHATS) {
  test(`${chat.name}: Strg+Shift+O beginnt ein neues Gespräch`, async ({ page }) => {
    await bootApp(page);
    await selectSeededBook(page);
    await chat.open(page);
    const input = page.locator(`${chat.root} textarea.chat-input`);
    await expect(input).toBeVisible({ timeout: 15000 });
    const p = chat.L[0].toLowerCase() + chat.L.slice(1);
    const read = (key) => page.evaluate(([sel, k]) => window.Alpine.$data(document.querySelector(sel))[k], [chat.root, key]);
    await expect.poll(() => read(`${p}SessionId`)).not.toBeNull();
    const before = await read(`${p}SessionId`);
    // Ein leeres Gespräch würde weiterbenutzt: eine Nachricht in den State legen.
    await page.evaluate(([sel, k]) => {
      window.Alpine.$data(document.querySelector(sel))[k] = [{ id: 1, role: 'user', content: 'Frage' }, { id: 2, role: 'assistant', content: 'Antwort' }];
      document.activeElement?.blur?.();
    }, [chat.root, `${p}Messages`]);

    // Zählt mit: genau EIN neues Gespräch, und zwar dieses Chats.
    const created = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (r.method() === 'POST' && u.pathname.startsWith('/chat/session')) created.push(u.pathname);
    });
    await page.keyboard.press('Control+Shift+O');
    await expect.poll(() => read(`${p}SessionId`)).not.toBe(before);
    await expect(input).toBeFocused();
    expect(await read(`${p}Messages`)).toHaveLength(0);
    expect(created).toEqual([chat.url]);
  });
}
