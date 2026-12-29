// App-Kopf: Hilfe-Knopf und Avatar sind sichtbar gleich hoch und stehen auf
// derselben Linie. Beim Profilbild zählt das Bild, nicht der Knopf darum: ein
// durchsichtiger Rahmen würde es kleiner zeigen als die Nachbarn.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootSeededBook } = require('./_helpers/app');

const PIC = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==';

for (const [name, picture, sel] of [
  ['Profilbild', PIC, '.avatar-btn-img'],
  ['Initialen', null, '.avatar-btn'],
]) {
  test(`App-Kopf: ${name} gleich hoch und bündig mit dem Hilfe-Knopf`, async ({ page }) => {
    await bootSeededBook(page);
    await page.evaluate((p) => { window.Alpine.store('session').currentUser.picture = p; }, picture);
    await expect(page.locator(sel)).toBeVisible();
    const [help, avatar] = await page.evaluate((s) => ['.header-help-btn', s].map((q) => {
      const r = document.querySelector(q).getBoundingClientRect();
      return { top: r.top, height: r.height, width: r.width };
    }), sel);
    expect(Math.abs(avatar.top - help.top)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(avatar.height - help.height)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(avatar.width - help.width)).toBeLessThanOrEqual(0.1);
  });
}
