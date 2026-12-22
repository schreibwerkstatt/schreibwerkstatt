// Bucheinstellungen gegen die ECHTE App, Reiter «Kontext»: Handlungsjahr und
// Sprachkonventionen (Gender-Schreibweise, Anrede, Mundart in Dialogen).
//  - die Felder laden den Serverstand und speichern über das Haupt-Formular
//  - Gender und Anrede erscheinen nur bei deutschen Büchern
//  - das Handlungsjahr steht nicht mehr im Reiter «Schule»
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const put = (page, id, body) => page.evaluate(async ([bid, b]) => {
  const r = await fetch(`/booksettings/${bid}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return r.json();
}, [id, body]);

test('Kontext: Handlungsjahr + Sprachkonventionen laden und speichern', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await put(page, bookId, { language: 'de', region: 'CH', handlungsjahr: 1987, gender_schreibweise: 'stern', ansprache: null, mundart_dialoge: 0 });

  await page.evaluate(() => window.__app.toggleBookSettingsCard());
  const card = page.locator('.card--book-settings');
  await expect(card).toBeVisible();
  await card.locator('.tabs-btn', { hasText: 'Kontext' }).click();

  await expect(card.locator('#bs-handlungsjahr')).toHaveValue('1987');
  await expect(card.locator('#bs-gender-label')).toBeVisible();
  await expect(card.locator('#bs-ansprache-label')).toBeVisible();

  await page.evaluate(() => {
    const c = window.Alpine.$data(document.querySelector('.card--book-settings'));
    if (!c.bookSettingsBuchtyp) c.bookSettingsBuchtyp = 'roman';
    if ((c.categoryPool || []).length && !c.bookCategoryId) c.bookCategoryId = String(c.categoryPool[0].id);
    c.bookSettingsGenderSchreibweise = 'doppelpunkt';
    c.bookSettingsAnsprache = 'sie';
  });
  await card.locator('#bs-mundart-dialoge').check();
  await card.locator('#bs-handlungsjahr').fill('1912');
  await card.locator('#bs-handlungsjahr').blur();

  const saved = page.waitForResponse(r => r.url().endsWith(`/booksettings/${bookId}`) && r.request().method() === 'PUT');
  await card.locator('.card-header button[data-label-ok]').click();
  expect((await saved).ok()).toBe(true);

  const stored = await page.evaluate(async (id) => (await fetch(`/booksettings/${id}`)).json(), bookId);
  expect([stored.handlungsjahr, stored.gender_schreibweise, stored.ansprache, stored.mundart_dialoge])
    .toEqual([1912, 'doppelpunkt', 'sie', 1]);

  // Englisches Buch: Gender und Anrede ausgeblendet, Mundart bleibt.
  await page.evaluate(() => {
    window.Alpine.$data(document.querySelector('.card--book-settings')).bookSettingsLanguage = 'en';
  });
  await expect(card.locator('#bs-gender-label')).toBeHidden();
  await expect(card.locator('#bs-ansprache-label')).toBeHidden();
  await expect(card.locator('#bs-mundart-dialoge')).toBeVisible();

  // Reiter «Schule» trägt kein Handlungsjahr mehr.
  expect(await page.locator('#bs-schule-handlungsjahr').count()).toBe(0);

  await put(page, bookId, { handlungsjahr: null, gender_schreibweise: null, ansprache: null, mundart_dialoge: 0 });
});
