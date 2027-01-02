// Kürzel-Hinweis nach dem Mausklick gegen die ECHTE App (public/js/shortcut-hint.js).
// Hier statt nur Unit: Capture-Listener, Top-Layer (<dialog>) und Alpine-Attribute
// wirken erst im echten Template-Baum.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const HINT = '.shortcut-hint';
const EDIT_SEL = '#editor-card .page-content-view--editing';

async function openFirstPage(page) {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
}
const editBtn = (page) => page.locator('#editor-card button[data-hotkey="edit"]:visible').first();

// Oberstes Element an der Hinweis-Mitte? `pointer-events: none` fürs Messen aufheben.
const onTop = (page) => page.evaluate((sel) => {
  const el = document.querySelector(sel);
  el.style.pointerEvents = 'auto';
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  el.style.pointerEvents = '';
  return el.contains(hit);
}, HINT);

test('Mausklick zeigt das Kürzel, Tastatur nicht; verschwindet von selbst', async ({ page }) => {
  await openFirstPage(page);
  await editBtn(page).click();
  await expect(page.locator(EDIT_SEL)).toBeVisible({ timeout: 15000 });
  await expect(page.locator(HINT)).toBeVisible();
  await expect(page.locator(`${HINT} kbd`)).toContainText('E');
  await expect(page.locator(HINT)).toHaveCount(0, { timeout: 8000 });

  const save = page.locator('#editor-card button[data-hotkey="save"]:visible').first();
  await save.focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  await expect(page.locator(HINT)).toHaveCount(0);
});

test('im offenen Dialog sichtbar, nach dem Schliessen auch', async ({ page }) => {
  await openFirstPage(page);
  await page.evaluate(() => { window.__app.toggleShortcutsOverlay(); });
  const dlg = page.locator('#shortcuts-dialog');
  await expect(dlg).toBeVisible();
  // Klick auf ein Element mit Kürzel IM Dialog, der offen bleibt.
  await dlg.evaluate((d) => d.querySelector('.shortcuts-title').setAttribute('data-hotkey', 'save'));
  await dlg.locator('.shortcuts-title').click();
  await expect(page.locator(HINT)).toBeVisible();
  expect(await onTop(page)).toBe(true);
  await dlg.locator('.shortcuts-close').click();
  await expect(dlg).toBeHidden();
  await expect(page.locator(`${HINT} kbd`)).toHaveText('Esc');
  expect(await onTop(page)).toBe(true);
});

test('abschaltbar', async ({ page }) => {
  await openFirstPage(page);
  await page.evaluate(() => window.__app.toggleUserSettingsCard());
  const sw = page.getByRole('switch', { name: /Tastenkürzel nach dem Klick|keyboard shortcut after a click/ });
  await expect(sw).toHaveAttribute('aria-checked', 'true', { timeout: 15000 });
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await editBtn(page).click();
  await expect(page.locator(EDIT_SEL)).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(400);
  await expect(page.locator(HINT)).toHaveCount(0);
});

test('Leisten neben dem Editor: öffnen, ×, blättern und Breite ziehen nennen das Kürzel', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 });
  await openFirstPage(page);
  const text = (sel) => page.locator(`${HINT} ${sel}`);
  const closed = async (card) => {
    await page.locator(`${card} .btn-card-close`).click();
    await expect(page.locator(card)).toBeHidden();
  };

  await page.locator('#editor-card button[data-hotkey="chatOpen"]:visible').first().click();
  await expect(page.locator('#chat-card')).toBeVisible();
  await expect(text('kbd')).toContainText('1');

  // Griff: «Leiste kurz gross» statt des Kürzels der Leiste.
  await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))));
  const box = await page.locator('.main-aside-split.aside-split--beside > .aside-split-handle').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + 40, { steps: 4 });
  await page.mouse.up();
  await expect(text('.shortcut-hint-label')).toHaveText(await page.evaluate(() => `${window.__app.t('palette.action.asideZoom')}:`));
  await expect(text('kbd')).toContainText('.');

  // Menü am Titel: jeder Eintrag nennt das Kürzel seiner Leiste.
  const pick = async (card, key) => {
    await page.locator(`${card} .aside-picker [aria-haspopup]`).click();
    const name = await page.evaluate(k => window.__app.t(k), key);
    await page.locator(`${card} .aside-picker .context-menu-item`).filter({ hasText: name }).first().click();
    await expect(text('.shortcut-hint-label')).toHaveText(`${name}:`);
  };
  await pick('#chat-card', 'reference.title');
  await expect(text('kbd')).toContainText('9');
  await pick('#reference-card', 'chat.title');
  await expect(text('kbd')).toContainText('1');

  const close = await page.evaluate(() => `${window.__app.t('common.close')}:`);
  await closed('#chat-card');
  await expect(text('.shortcut-hint-label')).toHaveText(close);
  await expect(text('kbd')).toContainText('1');

  await page.evaluate(() => window.__app.toggleIdeenCard());
  await closed('#ideen-card');
  await expect(text('kbd')).toContainText('2');

  // Mit gewähltem Abschnitt: eine leere Leiste kann nicht blättern.
  await page.evaluate(() => window.__app.openSectionPeek(window.Alpine.store('nav').pages[0].id));
  await page.locator('#section-peek-card button[data-hotkey="peekNext"]').click();
  await expect(text('kbd')).toHaveText('J');
  await closed('#section-peek-card');
  await expect(text('kbd')).toContainText('0');
});
