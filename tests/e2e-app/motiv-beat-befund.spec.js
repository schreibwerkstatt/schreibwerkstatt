// Motiv-Werkstatt, Ansicht «Prüfen»: der Befund `beatOhneMotiv` nennt Motiv und Beat
// und springt ins Board. Die Messung selbst: tests/integration/motifs-routes.test.js.

const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('Befund am Beat: Satz lesbar, Sprung öffnet den Beat im Board', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);

  const beat = await page.evaluate(async () => {
    const book_id = window.Alpine.store('nav').selectedBookId;
    const post = async (url, body) => (await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ book_id, ...body }),
    })).json();
    const act = await post('/plot/acts', { name: 'Befund-Akt' });
    return post('/plot/beats', { act_id: act.id, titel: 'Trennung im Herbst', status: 'im_buch' });
  });
  await page.route('**/motifs/consistency?*', route => route.fulfill({ json: {
    scanned: true, motifs: 1, relations: 0,
    befunde: [{
      code: 'beatOhneMotiv', quelle: 'messung', schwere: 'schwach', motiv_id: 1, motiv: 'Kontrolle',
      relation_id: null, partner_id: null, partner: null, typ: null, plural: null,
      beat_id: beat.id, params: { beat: beat.titel },
    }],
  } }));

  await page.evaluate(() => window.__app.toggleMotivCard());
  await page.waitForFunction(() => {
    const el = document.querySelector('.card--motiv');
    const c = el && window.Alpine.$data(el);
    return c && !c.loading && c.checks?.length === 1;
  });
  await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--motiv')).setMotivView('checks'));

  const befund = page.locator('.motiv-check').first();
  await expect(befund.locator('.motiv-check-text')).toContainText('Kontrolle');
  await expect(befund.locator('.motiv-check-text')).toContainText('Trennung im Herbst');
  await expect(befund.locator('.motiv-check-text')).not.toContainText('{');
  await befund.locator('.entity-ref--beat').click();
  await expect(page.locator('.card--plot')).toBeVisible();
  // Der Sprung öffnet den Beat zum Bearbeiten: sein Titel steht im Eingabefeld.
  await expect.poll(() => page.locator('.card--plot').getByRole('textbox')
    .evaluateAll(els => els.some(el => el.value === 'Trennung im Herbst'))).toBe(true);
  guard.assertClean('Motiv-Befund am Beat');
});
