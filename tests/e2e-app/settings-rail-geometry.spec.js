// Einstellungs-Karten («Profil & Einstellungen», Bucheinstellungen) gegen die ECHTE
// App: gleiche Formularbreite und gleiche linke Kante bei jeder Fensterbreite, und
// kein Profil-Reiter läuft neben der senkrechten Leiste über den Kartenrand.
// Regel: DESIGN.md «Einstellungs-Reiter».

const { test, expect } = require('./_helpers/warm-app');
const { bootSeededBook } = require('./_helpers/app');

const WIDTHS = [1100, 1200, 1300, 1500];
// Ohne 'ai': der Reiter erscheint nur mit freigeschaltetem KI-Zugang.
const TABS = ['general', 'devices', 'dict', 'rules', 'learning', 'danger'];

async function measure(page, card) {
  const grid = page.locator(`[x-data="${card}"] .card-form-grid:visible`).first();
  await expect(grid).toBeVisible();
  const out = {};
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    out[width] = await grid.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), width: Math.round(r.width) };
    });
  }
  return out;
}

test('Profil und Bucheinstellungen: gleiche Formularbreite und linke Kante', async ({ page }) => {
  await bootSeededBook(page);
  await page.evaluate(() => window.__app.toggleBookSettingsCard());
  const book = await measure(page, 'bookSettingsCard');
  await page.evaluate(() => window.__app.toggleUserSettingsCard());
  const profile = await measure(page, 'userSettingsCard');
  expect(profile).toEqual(book);
});

test('Profil: kein Reiter läuft bei 1200 px über den Kartenrand', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await bootSeededBook(page);
  await page.evaluate(() => window.__app.toggleUserSettingsCard());
  const card = page.locator('[x-data="userSettingsCard"]');
  await expect(card.locator('.card-form-grid:visible').first()).toBeVisible();
  for (const tab of TABS) {
    await page.evaluate((t) => {
      window.Alpine.$data(document.querySelector('[x-data="userSettingsCard"]')).userSettingsTab = t;
    }, tab);
    const panel = card.locator(`[x-bind="panel('${tab}')"]`);
    await expect(panel).toBeVisible();
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth), tab).toBeLessThanOrEqual(0);
  }
});

// Folgt auf den Erklärsatz ein `<template>` (x-for/x-if), muss der Abstand am
// ersten sichtbaren Element danach greifen, nicht am unsichtbaren Template.
// Eigener Start: haengt am Ausgangsstand der Karte, den die geteilte App nicht zuruecksetzt.
test.describe('eigener Start', () => {
  test.use({ freshApp: true });
  test('Erklärsatz hält überall denselben Abstand zum Inhalt darunter', async ({ page }) => {
    await bootSeededBook(page);
    const gaps = (card) => page.locator(`[x-data="${card}"] .settings-section > .card-hint:visible`).evaluateAll((hints) => hints.map((h) => {
      let next = h.nextElementSibling;
      while (next && !next.getClientRects().length) next = next.nextElementSibling;
      return Math.round(next.getBoundingClientRect().top - h.getBoundingClientRect().bottom);
    }));

    await page.evaluate(() => window.__app.toggleUserSettingsCard());
    await expect(page.locator('[x-data="userSettingsCard"] .settings-section > .card-hint:visible')).toHaveCount(2);
    const [contact, newBooks] = await gaps('userSettingsCard');
    expect(newBooks).toBeGreaterThan(0);
    expect(contact).toBe(newBooks);

    await page.evaluate(async () => {
      await window.__app.toggleBookSettingsCard();
      window.Alpine.$data(document.querySelector('[x-data="bookSettingsCard"]')).bookSettingsTab = 'series';
    });
    await expect(page.locator('[x-data="bookSettingsCard"] [x-bind="panel(\'series\')"] .card-form-row:visible').first()).toBeVisible();
    expect((await gaps('bookSettingsCard'))[0]).toBe(newBooks);
  });
});
