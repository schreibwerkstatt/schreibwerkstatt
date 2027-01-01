// Ablage von jeder Karte aus (docs/ablage.md «Überall: Knopf im App-Kopf»).
// Warum E2E: Fokus (der Klick ins Panel nimmt ihn dem Chat-Feld), x-model-Bindung
// des Felds und die Lage neben der Chat-Leiste gibt es nur in der echten App.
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

test('Recherche-Chat: Knopf im Kopf öffnet das Panel neben dem Chat, Einfügen landet im Eingabefeld', async ({ page }) => {
  await openResearchChat(page);
  const input = page.locator('.research-chat-input');
  await input.fill('Prüfe: ');
  await page.locator('.header-ablage-btn').click();
  const panel = page.locator('#ablage-panel');
  const item = panel.locator('.ablage-item').filter({ hasText: 'Panelpassage' });
  await expect(item).toBeVisible();
  await expect.poll(async () => {
    const p = await panel.boundingBox();
    const c = await page.locator('#research-chat-card').boundingBox();
    return p.x + p.width <= c.x;
  }).toBe(true);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  // Auch mit dem Fokus im Panel (Suche): das Feld davor bleibt das Ziel.
  await panel.locator('.filter-search-input').click();
  await item.locator('.ablage-item-insert').click();
  await expect(input).toHaveValue('Prüfe: Panelpassage');
  await expect(input).toBeFocused();
  expect(await page.evaluate(() => window.Alpine.$data(document.querySelector('.research-chat-input')).researchChatInput)).toBe('Prüfe: Panelpassage');
  expect((await list(page))[0].inserted_at).toBeFalsy();
  // Klick daneben schliesst nicht.
  await expect(panel).toBeVisible();

  // Ablegen: kopierter Text, Fokus im Panel, einfügen.
  await input.selectText();
  await page.keyboard.press(`${mod}+c`);
  await panel.locator('.ablage-panel__scroll').focus();
  await page.keyboard.press(`${mod}+v`);
  await expect(panel.locator('.ablage-item')).toHaveCount(2);

  await panel.locator('.ablage-panel__scroll').focus();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
});

test('Kürzel ohne Markierung öffnet und schliesst das Panel, es überlebt den Kartenwechsel', async ({ page }) => {
  await openResearchChat(page);
  const panel = page.locator('#ablage-panel');
  await page.keyboard.press(`${mod}+Shift+Digit8`);
  await expect(panel).toBeVisible();
  await expect(panel.locator('.ablage-panel__scroll')).toBeFocused();
  await page.evaluate(() => window.__app.toggleFiguresCard());
  await expect(page.locator('#recherche-card')).toBeHidden();
  await expect(panel).toBeVisible();
  await page.keyboard.press(`${mod}+Shift+Digit8`);
  await expect(panel).toBeHidden();
});
