// Eigenes Wörterbuch im Profil gegen die ECHTE App (Reiter «Wörterbuch»,
// public/partials/user-settings-dict.html + public/js/user-settings-dict.js):
// Wort anlegen, im Picker-Popover umbenennen, überflüssigen Genitiv-Eintrag
// erkennen und aufräumen. Server: routes/dictionary.js. Dazu der Reiter
// «Regeln» (user-settings-rules.html): ausgeblendete Stilmarkierungs-
// Kategorien (global + je Buch) und «Wieder einschalten».

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, reboot } = require('./_helpers/app');

const WORDS = ['Zwerglingx', 'Zwergling', 'Zwerglings'];

async function cleanup(page) {
  for (const word of WORDS) {
    await page.request.delete('/dictionary', { data: { word, bookId: 0, lang: '*' } });
  }
}

async function openRulesTab(page) {
  await page.evaluate(async () => {
    if (!window.__app.showUserSettingsCard) await window.__app.toggleUserSettingsCard();
  });
  const card = page.locator('[x-data="userSettingsCard"]');
  await expect(card).toBeVisible();
  await card.locator('.tabs-btn', { hasText: 'Regeln' }).click();
  const rules = card.locator('.lt-rules-section');
  await expect(rules).toBeVisible();
  return rules;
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

test('Ausgeschaltete Regeln: ausgeblendete Stilmarkierungen global und je Buch, wieder einschalten', async ({ page }) => {
  await bootApp(page);
  const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
  const before = (await (await page.request.get('/me/settings')).json()).style_marks ?? null;
  try {
    expect((await page.request.patch('/me/settings', {
      data: { style_marks: { enabled: true, cats: { filler: false } } },
    })).status()).toBe(200);
    expect((await page.request.put(`/me/books/${bookId}/writing-aids`, {
      data: { writing_aids: { styleMarks: { enabled: true, cats: { repeat: false } }, repeatIgnore: ['Sofa'] } },
    })).status()).toBe(200);
    await reboot(page);

    const rules = await openRulesTab(page);
    const row = (label) => rules.locator('.lt-dict-row').filter({ has: page.locator('.lt-dict-word', { hasText: label }) });
    const bookName = await page.evaluate((id) => window.Alpine.store('nav').books.find(b => String(b.id) === String(id)).name, bookId);

    await expect(row('Stilmarkierung: Füllwort').locator('.lt-dict-scope')).toHaveText('Alle Bücher');
    await expect(row('Stilmarkierung: Wortwiederholung').locator('.lt-dict-scope')).toHaveText(bookName);
    // Nicht ausgeblendete Kategorien stehen nicht in der Liste.
    await expect(row('Stilmarkierung: Langer Satz')).toHaveCount(0);

    // Ignoriertes Wort in der Schreibweise des Textes; wieder einschalten.
    const ignored = row('Wortwiederholung: «Sofa»');
    await expect(ignored.locator('.lt-dict-word')).toHaveText('Wortwiederholung: «Sofa»');
    await ignored.locator('.lt-dict-remove').click();
    await expect(ignored).toHaveCount(0);
    expect((await (await page.request.get(`/me/books/${bookId}/writing-aids`)).json()).writing_aids.repeatIgnore).toBeUndefined();

    await row('Stilmarkierung: Füllwort').locator('.lt-dict-remove').click();
    await expect(row('Stilmarkierung: Füllwort')).toHaveCount(0);
    const g = (await (await page.request.get('/me/settings')).json()).style_marks;
    expect(g.cats?.filler).not.toBe(false);
    expect(g.enabled).toBe(true);
    expect(await page.evaluate(() => window.Alpine.store('shell').styleMarksGlobal.cats.filler)).toBe(true);

    await row('Stilmarkierung: Wortwiederholung').locator('.lt-dict-remove').click();
    await expect(row('Stilmarkierung: Wortwiederholung')).toHaveCount(0);
    const b = (await (await page.request.get(`/me/books/${bookId}/writing-aids`)).json()).writing_aids;
    expect(b.styleMarks.cats.repeat).toBe(true);
    expect(await page.evaluate(() => window.Alpine.store('shell').styleMarks.cats.repeat)).toBe(true);
  } finally {
    await page.request.put(`/me/books/${bookId}/writing-aids`, { data: { writing_aids: null } });
    await page.request.patch('/me/settings', { data: { style_marks: before } });
  }
});
