// Befundliste neben einer Leiste (docs/lektorat.md, „Befundliste und Leiste"), gegen
// die ECHTE App: erst weicht der Seitenbaum, reicht auch das nicht, tritt die Liste
// zurück. Dann bleibt der Text lesbar,
// Prüfmodus und Auswahl bleiben, der Knopf holt die Liste zurück. Hängt am
// echten CSS (Spaltenbreiten).

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

async function openWithFindings(page, width) {
  await page.setViewportSize({ width, height: 900 });
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => {
    const app = window.__app;
    await app.selectPage(window.Alpine.store('nav').pages[0]);
    // Eigener Text: andere Specs desselben Laufs speichern in diesem Abschnitt.
    app.originalHtml = '<p>Als Gregor Samsa eines Morgens aus unruhigen Träumen erwachte, lag er auf seinem panzerartig harten Rücken.</p>';
    app.lektoratFindings = ['Gregor Samsa', 'unruhigen Träumen', 'panzerartig harten']
      .map((original) => ({ typ: 'rechtschreibung', original, korrektur: `${original} X`, erklaerung: 'Tippfehler.' }));
    app.selectedFindings = [true, false, false];
    app.lastCheckId = null;
    app.checkDone = true;
    app.updatePageView();
  });
}

const list = (page) => page.locator('.lektorat-split-findings');
const marks = (page) => page.locator('#editor-card .lektorat-mark');
const button = (page) => page.locator('.findings-tucked-btn');
const textWidth = (page) => page.locator('#editor-card .editor-preview-wrap').evaluate((el) => el.getBoundingClientRect().width);
const openIdeen = async (page) => {
  await page.evaluate(() => window.__app.toggleIdeenCard());
  await expect(page.locator('#ideen-card')).toBeVisible();
};

test('Laptop: Ideen neben Befunden lassen dem Text Platz, Knopf holt die Liste zurück', async ({ page }) => {
  await openWithFindings(page, 1366);
  await expect(list(page)).toBeVisible();
  await expect(button(page)).toBeHidden();
  await expect(marks(page)).toHaveCount(3);

  await openIdeen(page);
  await expect(list(page)).toBeHidden();
  await expect(button(page)).toBeVisible();
  await expect(button(page)).toContainText('3');
  expect(await textWidth(page)).toBeGreaterThan(500);
  if (process.env.FINDINGS_SHOT) await page.screenshot({ path: process.env.FINDINGS_SHOT });

  // Prüfmodus, Markierungen und Auswahl stehen weiter.
  expect(await page.evaluate(() => [window.__app.checkDone, [...window.__app.selectedFindings]])).toEqual([true, [true, false, false]]);
  await expect(marks(page)).toHaveCount(3);
  await expect(marks(page).first()).toBeVisible();
  // Ohne Liste daneben nennt der Tooltip den Befund.
  await marks(page).nth(1).hover();
  await expect(page.locator('.lektorat-tip--visible')).toContainText('Tippfehler.');

  await button(page).click();
  await expect(list(page)).toBeVisible();
  await expect(page.locator('#ideen-card')).toBeHidden();
  await expect(button(page)).toBeHidden();
});

test('Leiste schliessen bringt die Befunde zurück', async ({ page }) => {
  await openWithFindings(page, 1366);
  await openIdeen(page);
  await expect(list(page)).toBeHidden();
  await page.evaluate(() => window.__app.closeAside('ideen'));
  await expect(list(page)).toBeVisible();
});

test('Breites Fenster: Text, Befunde und Ideen stehen nebeneinander', async ({ page }) => {
  await openWithFindings(page, 2200);
  await openIdeen(page);
  await expect(list(page)).toBeVisible();
  await expect(button(page)).toBeHidden();
});

test('Unter 1280 px steht die Leiste nicht daneben: die Befunde bleiben', async ({ page }) => {
  await openWithFindings(page, 1200);
  await openIdeen(page);
  await expect(list(page)).toBeVisible();
  await expect(button(page)).toBeHidden();
});

test('Alt+J holt die zurückgetretene Liste und springt auf den ersten Befund', async ({ page }) => {
  await openWithFindings(page, 1366);
  await openIdeen(page);
  await expect(list(page)).toBeHidden();
  await page.keyboard.press('Alt+KeyJ');
  await expect(list(page).locator('[data-finding-idx="0"]')).toBeFocused();
});

test('Edit-Modus: der Knopf holt die Liste zurück, Text und Fokus bleiben', async ({ page }) => {
  await openWithFindings(page, 1366);
  await page.evaluate(() => window.__app.startEdit());
  await expect.poll(() => page.evaluate(() => !!window.__app._getEditEl())).toBe(true);
  await openIdeen(page);
  await expect(list(page)).toBeHidden();
  // Das Ideenfeld nimmt beim Öffnen den Fokus, sobald geladen ist: erst danach zurück in den Text.
  await expect(page.locator('#ideen-card .ideen-input-row .ideen-input')).toBeFocused();
  await page.evaluate(() => window.__app._getEditEl().focus());
  await page.keyboard.type('Neuer Satz. ');
  await button(page).click();
  await expect(list(page)).toBeVisible();
  expect(await page.evaluate(() => {
    const el = window.__app._getEditEl();
    return [el.contains(document.activeElement), el.textContent.includes('Neuer Satz.')];
  })).toEqual([true, true]);
});

const tree = (page) => page.evaluate(() => window.__app.sidebarState());
const openChat = async (page) => {
  await page.evaluate(() => window.__app.toggleChatCard());
  await expect(page.locator('#chat-card')).toBeVisible();
};

test('Laptop: Befunde, Chat und Ideen zugleich, der Seitenbaum weicht und kommt zurück', async ({ page }) => {
  await openWithFindings(page, 1440);
  expect(await tree(page)).toBe('column');
  await openChat(page);
  await openIdeen(page);
  await expect(page.locator('#chat-card')).toBeVisible();
  await expect(list(page)).toBeVisible();
  await expect(marks(page)).toHaveCount(3);
  await expect(button(page)).toBeHidden();
  await expect.poll(() => tree(page)).toBe('drawer');
  await expect.poll(() => textWidth(page)).toBeGreaterThan(400);

  // «Kurz gross» holt den Baum nicht zurück, es weicht die Liste.
  await page.evaluate(() => { window.__app.asideZoom = true; });
  await expect(list(page)).toBeHidden();
  expect(await tree(page)).toBe('drawer');
  await page.evaluate(() => { window.__app.asideZoom = false; });
  await expect(list(page)).toBeVisible();

  // Leisten zu: der Baum steht wieder, die Befunde bleiben.
  await page.evaluate(() => { window.__app.closeAside('chat'); window.__app.closeAside('ideen'); });
  await expect.poll(() => tree(page)).toBe('column');
  await expect(list(page)).toBeVisible();

  // Prüfmodus zu, Leiste offen: ebenso.
  await openChat(page);
  await expect.poll(() => tree(page)).toBe('drawer');
  await page.evaluate(() => window.__app.closeFindings());
  await expect.poll(() => tree(page)).toBe('column');
  await expect(page.locator('#chat-card')).toBeVisible();
});

test('Reicht der Platz, bleibt der Seitenbaum; ziehen am Griff nimmt ihn nicht unter der Maus weg', async ({ page }) => {
  await openWithFindings(page, 1920);
  await openChat(page);
  await expect(list(page)).toBeVisible();
  expect(await tree(page)).toBe('column');
  const box = await page.locator('#layout-sidebar > .col-resize-handle').boundingBox();
  await page.mouse.move(box.x + box.width / 2, 400);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, 400, { steps: 5 });
  await page.waitForTimeout(150);
  expect(await tree(page)).toBe('column');
  await page.mouse.up();
  await expect.poll(() => tree(page)).toBe('drawer');
  await expect(list(page)).toBeVisible();
});
