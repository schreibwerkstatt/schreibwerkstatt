// Eigenes Wörterbuch im Profil gegen die ECHTE App (Reiter «Wörterbuch»,
// public/partials/user-settings-dict.html + public/js/user-settings-dict.js):
// Wort anlegen, im Picker-Popover umbenennen, überflüssigen Genitiv-Eintrag
// erkennen und aufräumen. Server: routes/dictionary.js.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp } = require('./_helpers/app');

const WORDS = ['Zwerglingx', 'Zwergling', 'Zwerglings'];

async function cleanup(page) {
  for (const word of WORDS) {
    await page.request.delete('/dictionary', { data: { word, bookId: 0, lang: '*' } });
  }
}

async function openDictTab(page) {
  await page.evaluate(async () => {
    if (!window.__app.showUserSettingsCard) await window.__app.toggleUserSettingsCard();
  });
  const card = page.locator('[x-data="userSettingsCard"]');
  await expect(card).toBeVisible();
  await card.locator('.tabs-btn', { hasText: 'Wörterbuch' }).click();
  const panel = card.locator('[role="tabpanel"]').filter({ has: page.locator('.lt-dict-add') });
  await expect(panel.locator('.lt-dict-add')).toBeVisible();
  return panel;
}

test.afterEach(async ({ page }) => { await cleanup(page); });

test('Wörterbuch im Profil: anlegen, umbenennen, überflüssigen Genitiv aufräumen', async ({ page }) => {
  await bootApp(page);
  await cleanup(page);
  const panel = await openDictTab(page);
  const row = (word) => panel.locator('.lt-dict-row').filter({ has: page.locator('.lt-dict-word', { hasText: new RegExp(`^${word}$`) }) });

  // Anlegen per Enter.
  const input = panel.locator('.lt-dict-add input[type="text"]');
  await input.fill('Zwerglingx');
  await input.press('Enter');
  await expect(row('Zwerglingx')).toBeVisible();
  await expect(input).toHaveValue('');

  // Umbenennen im Picker-Popover (Enter übernimmt).
  await row('Zwerglingx').locator('.lt-dict-edit').click();
  const pop = page.locator('.lt-dict-edit-picker');
  await expect(pop).toBeVisible();
  const word = pop.locator('input[type="text"]');
  await word.fill('Zwergling');
  await word.press('Enter');
  await expect(pop).toBeHidden();
  await expect(row('Zwergling')).toBeVisible();
  await expect(row('Zwerglingx')).toHaveCount(0);

  // Genitiv daneben ist überflüssig → Hinweis, Aufräumen nach Rückfrage.
  await input.fill('Zwerglings');
  await input.press('Enter');
  await expect(row('Zwerglings').locator('.lt-dict-meaning')).toContainText('Zwergling');
  const banner = panel.locator('.lt-dict-cleanup');
  await expect(banner).toBeVisible();
  await banner.locator('button').click();
  const dialog = page.locator('#app-confirm-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('.confirm-dialog-btn--danger').click();
  await expect(row('Zwerglings')).toHaveCount(0);
  await expect(row('Zwergling')).toBeVisible();
  await expect(banner).toBeHidden();
});
