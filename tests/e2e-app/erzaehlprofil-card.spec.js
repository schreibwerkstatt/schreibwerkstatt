// Erzählprofil-Karte gegen die ECHTE App: lesbarer Stand, geplantes Kapitel in der
// Kurve (sichtbarer Umriss, kein Balken), Abweichungs-Gruppen als Verweise, Zitat ohne
// Fundstelle ausgeblendet.
const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const json = body => route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

test('Erzählprofil: Stand, geplantes Kapitel, Abweichungen, Zitate', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const [c1, c2, c3] = await page.evaluate(() => [...window.Alpine.store('nav').tree.filter(i => i.type === 'chapter' && !i.solo).map(i => ({ id: i.id, name: i.name })), { id: 991, name: 'Leer A' }, { id: 992, name: 'Leer B' }]);
  const ch = (c, pos, extra) => ({ chapter_id: c.id, pos, kapitel: c.name, perspektive: 'ich', erzaehlzeit: 'praesens', intensitaet: 3, ...extra });
  await page.route(`**/jobs/erzaehlprofil/${bookId}`, json({
    chapters: [ch(c1, 0, { pov_beleg: 'Steht im Text.', erzaehlzeit: 'gemischt', tempus_gemischt: true }), ch(c2, 1, { pov_beleg: 'Steht nirgends.', erzaehlzeit: 'praeteritum', tempus_abweichung: true })],
    plannedChapters: [{ chapter_id: c3.id, kapitel: c3.name, pos: 2 }],
    declared: { erzaehlperspektive: 'ich', erzaehlzeit: 'praesens' }, updated_at: '2026-10-01T10:00:00.000Z', missingChapters: [],
    befund: { tooFewChapters: true, chapterCount: 2, minChapters: 6 }, autorenBefund: null,
  }));
  await page.route(`**/quote-pages/${bookId}`, route => route.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ pages: route.request().postDataJSON().quotes.map(q => (q.zitat === 'Steht im Text.' ? 1 : null)) }) }));
  await page.evaluate(() => window.__app.toggleErzaehlprofilCard());
  const card = page.locator('.card--erzaehlprofil');
  await expect(card.locator('.erzaehlprofil-curve-col')).toHaveCount(3, { timeout: 20000 });
  await expect(card.locator('.card-timestamp')).not.toContainText('T10:00');
  const planned = card.locator('.erzaehlprofil-curve-col--planned');
  await expect(planned).toHaveCount(1);
  await expect(planned).toHaveAttribute('aria-label', new RegExp(c3.name));
  expect(await planned.evaluate(el => getComputedStyle(el, '::before').borderTopStyle)).toBe('dashed');
  const dev = card.locator('.erzaehlprofil-deviation-note');
  await expect(dev).toHaveCount(1);
  await expect(dev.locator('xpath=..').locator('.entity-ref')).toContainText(c2.name);
  const mixed = card.locator('.erzaehlprofil-mixed-note');
  await expect(mixed).toHaveCount(1);
  await expect(mixed.locator('xpath=..').locator('.entity-ref')).toContainText(c1.name);
  await expect(card.locator('.erzaehlprofil-chapter--deviation')).toHaveCount(1);
  await expect(card.getByText('«Steht im Text.»')).toBeVisible();
  await expect(card.getByText('«Steht nirgends.»')).toBeHidden();
  if (process.env.EP_SHOT) await card.screenshot({ path: process.env.EP_SHOT });
  // Figuren-Auftritte stehen bei den Figuren: der Verweis öffnet dort den Reiter Präsenz.
  await page.route(`**/figures/${bookId}`, json({ figuren: [{ id: 'f1', name: 'Pia', typ: 'hauptfigur', beziehungen: [], eigenschaften: [], kapitel: [{ chapter_id: c1.id, name: c1.name, haeufigkeit: 1 }] }] }));
  await page.evaluate(() => { window.Alpine.store('catalog').figuren = []; });
  await card.locator('.erzaehlprofil-figuren-link').click();
  await expect(page.locator('.card--figuren .figur-presence')).toBeVisible({ timeout: 20000 });
  await expect(card).toBeHidden();
  guard.assertClean('Erzählprofil-Karte');
});
