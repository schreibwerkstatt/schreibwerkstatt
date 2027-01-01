// Ablage von jeder Karte aus (docs/ablage.md «Überall: Knopf im App-Kopf»).
// Warum E2E: Fokus (der Klick ins Panel nimmt ihn dem Chat-Feld), x-model-Bindung
// des Felds, Klick daneben und der Platz in der Leiste gibt es nur in der echten App.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const list = (page) => page.evaluate(async () => (await (await fetch(`/stash/${window.Alpine.store('nav').selectedBookId}`)).json()).entries);

async function openResearchChat(page) {
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await page.evaluate(async (bid) => {
    window.__app.ablagePanelOpen = false;
    window.Alpine.store('config').researchChatEnabled = true;
    await fetch(`/stash/${bid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ html: '<p>Panelpassage</p>' }) });
    location.hash = `#book/${bid}/recherche`;
  }, bookId);
  await expect(page.locator('#recherche-card')).toBeVisible();
  if (!await page.locator('#research-chat-card').isVisible()) {
    await page.locator('#recherche-card .card-header-aside button[aria-pressed]').first().click();
  }
  await expect(page.locator('.research-chat-input')).toBeFocused();
}

test.afterEach(async ({ page }) => {
  await page.evaluate(async () => {
    window.__app.ablagePanelOpen = false;
    const bid = window.Alpine.store('nav').selectedBookId;
    const { entries } = await (await fetch(`/stash/${bid}`)).json();
    for (const e of entries) await fetch(`/stash/${bid}/${e.id}`, { method: 'DELETE' });
  }).catch(() => {});
});

test('Recherche-Chat: Knopf im Kopf klappt die Ablage auf, Einfügen landet im Eingabefeld und klappt sie zu', async ({ page }) => {
  await openResearchChat(page);
  const input = page.locator('.research-chat-input');
  await input.fill('Prüfe: ');
  await page.locator('.header-ablage-btn').click();
  const panel = page.locator('#ablage-panel');
  const item = panel.locator('.ablage-item').filter({ hasText: 'Panelpassage' });
  await expect(item).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  // Ablegen: kopierter Text, Fokus im Panel, einfügen.
  await input.selectText();
  await page.keyboard.press(`${mod}+c`);
  await panel.locator('.ablage-panel__scroll').focus();
  await page.keyboard.press(`${mod}+v`);
  await expect(panel.locator('.ablage-item')).toHaveCount(2);

  // Menü der Passage liegt ausserhalb des Panels und zählt nicht als daneben.
  await item.locator('.ablage-item-menu').click();
  await page.locator('.context-menu:visible .context-menu-header').click();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');

  // Auch mit dem Fokus im Panel (Suche): das Feld davor bleibt das Ziel.
  await input.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await panel.locator('.filter-search-input').click();
  await item.locator('.ablage-item-insert').click();
  await expect(input).toHaveValue('Prüfe: Panelpassage');
  await expect(input).toBeFocused();
  expect(await page.evaluate(() => window.Alpine.$data(document.querySelector('.research-chat-input')).researchChatInput)).toBe('Prüfe: Panelpassage');
  expect((await list(page)).every((e) => !e.inserted_at)).toBe(true);
  await expect(panel).toBeHidden();
});

test('Das Panel klappt zu: Klick daneben, Esc, Kürzel, Kartenwechsel', async ({ page }) => {
  await openResearchChat(page);
  const panel = page.locator('#ablage-panel');
  const open = async () => {
    await page.keyboard.press(`${mod}+Shift+Digit8`);
    await expect(panel).toBeVisible();
    await expect(panel.locator('.ablage-panel__scroll')).toBeFocused();
  };
  await open();
  await page.keyboard.press(`${mod}+Shift+Digit8`);
  await expect(panel).toBeHidden();
  await open();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await open();
  await page.locator('.research-chat-input').click();
  await expect(panel).toBeHidden();
  await expect(page.locator('.research-chat-input')).toBeFocused();
  await open();
  await page.evaluate(() => window.__app.toggleFiguresCard());
  await expect(page.locator('#recherche-card')).toBeHidden();
  await expect(panel).toBeHidden();
  expect(await page.evaluate(() => window.__app.ablagePanelOpen)).toBe(false);
});

test('Neben dem Notebook-Editor ersetzt die Ablage den Abschnitts-Chat, Schliessen bringt ihn samt Entwurf zurück', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => window.__app.selectPage(window.Alpine.store('nav').pages.find((p) => p.id)));
  await page.waitForFunction(() => window.__app.canOpenPageAside('chat'));
  await page.evaluate(() => window.__app.toggleChatCard());
  const chat = page.locator('#chat-card');
  const input = chat.locator('.chat-input');
  await expect(input).toBeFocused();
  await input.fill('Angefangene Frage');
  const session = () => page.evaluate(() => window.Alpine.$data(document.querySelector('#chat-card')).chatSessionId);
  const before = await session();

  const aside = page.locator('#ablage-card');
  for (const close of ['#ablage-card .btn-card-close', '.header-ablage-btn']) {
    await page.locator('.header-ablage-btn').click();
    await expect(aside).toBeVisible();
    await expect(chat).toBeHidden();
    await expect(page.locator('#ablage-panel:visible')).toHaveCount(0);
    await page.locator(close).click();
    await expect(aside).toBeHidden();
    await expect(chat).toBeVisible();
    await expect(input).toHaveValue('Angefangene Frage');
    expect(await session()).toBe(before);
  }

  // Chat zu, dann Ablage: danach bleibt die Leiste leer.
  await chat.locator('.btn-card-close').click();
  await page.locator('.header-ablage-btn').click();
  await expect(aside).toBeVisible();
  await page.locator('.header-ablage-btn').click();
  await expect(aside).toBeHidden();
  await expect(chat).toBeHidden();
  expect(await page.evaluate(() => window.__app.asideSlot)).toBe(null);
});
