// ⌘/Strg+Shift+1 gegen die ECHTE App: öffnet in Plot, Ideen-Board und Recherche
// den Chat daneben, sonst den Buch-Chat (public/js/chat/chat-open-hotkey.js).
// Abschnitts-Chat: aside-hotkeys.spec.js.
//
// WARUM DIESE SCHICHT: Root- und Karten-Listener hängen beide am Fenster — nur
// die gebootete App zeigt, dass genau einer reagiert.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const PRESS = 'Control+Shift+Digit1';
const PANELS = [
  { name: 'Plot-Chat', toggle: 'togglePlotCard', flag: 'showPlotCard', root: '#plot-chat-card', btn: 'togglePlotChat()' },
  { name: 'Ideen-Chat', toggle: 'toggleIdeenBoardCard', flag: 'showIdeenBoardCard', root: '#ideen-chat-card', btn: 'toggleIdeenChat()' },
  { name: 'Recherche-Chat', toggle: 'toggleRechercheCard', flag: 'showRechercheCard', root: '#research-chat-card', btn: 'toggleResearchChat()' },
];

for (const c of PANELS) {
  test(`${c.name}: öffnen, hineinspringen, schliessen`, async ({ page }) => {
    await bootApp(page);
    await selectSeededBook(page);
    await page.evaluate((m) => { window.Alpine.store('config').researchChatEnabled = true; return window.__app[m](); }, c.toggle);
    const btn = page.locator(`[data-hotkey="chatOpen"][\\@click="${c.btn}"]`);
    await expect(btn).toBeVisible({ timeout: 15000 });
    const input = page.locator(`${c.root} textarea.chat-input`);
    await expect(input).toBeHidden();
    await btn.focus();

    await page.keyboard.press(PRESS);
    await expect(input).toBeFocused({ timeout: 15000 });

    await btn.focus();
    await page.keyboard.press(PRESS);
    await expect(input).toBeFocused();

    await page.keyboard.press(PRESS);
    await expect(input).toBeHidden();
    await expect(btn).toBeFocused();

    // Esc im Feld: zurück, der Chat bleibt offen. × per Tastatur: ebenfalls zurück.
    await page.keyboard.press(PRESS);
    await expect(input).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(btn).toBeFocused();
    await expect(input).toBeVisible();
    await page.locator(`${c.root} .btn-card-close`).focus();
    await page.keyboard.press('Enter');
    await expect(input).toBeHidden();
    await expect(btn).toBeFocused();
    expect(await page.evaluate((f) => [window.__app[f], window.__app.showBookChatCard], c.flag)).toEqual([true, false]);
  });
}

test('Karte ohne eigenen Chat: Buch-Chat, der beim zweiten Druck offen bleibt', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => window.__app.toggleFiguresCard?.() ?? window.__app.toggleFigurenCard());
  await page.keyboard.press(PRESS);
  const input = page.locator('#book-chat-card textarea.chat-input');
  await expect(input).toBeFocused({ timeout: 15000 });
  await page.keyboard.press(PRESS);
  await expect(input).toBeFocused();
  expect(await page.evaluate(() => window.__app.showBookChatCard)).toBe(true);
});
