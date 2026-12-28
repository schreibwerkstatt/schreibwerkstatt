// «Das ist mein Stil» in der Befundliste, gegen die ECHTE App: der Knopf steht nur an
// Stil-Befunden, schreibt über die Route ins Stilprofil und nimmt den Befund aus der
// Auswahl. «Alle anhaken» lässt Stil-Befunde aus (editor/lektorat/own-style.js).

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('Stil-Befund als eigenen Stil festhalten', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => {
    await window.__app.selectPage(window.Alpine.store('nav').pages[0]);
  });
  const satz = 'Er wähnte sich folglich ungestört.';
  await page.evaluate((s) => {
    const app = window.__app;
    app.originalHtml = `<p>${s} Ein Fhler.</p>`;
    app.appliedOriginals = [];
    app.lektoratFindings = [
      { typ: 'stil', original: s, korrektur: 'Er glaubte sich ungestört.', erklaerung: 'Gestelzt.' },
      { typ: 'rechtschreibung', original: 'Fhler', korrektur: 'Fehler', erklaerung: 'x' },
      { typ: 'tempuswechsel', original: 'Ein', korrektur: 'Kein', erklaerung: 'x' },
    ];
    app.selectedFindings = [false, false, false];
    app.checkDone = true;
  }, satz);
  const t = (k) => page.evaluate((key) => window.__app.t(key), k);
  const rows = page.locator('.lektorat-split-findings label.finding');
  const knopf = (i) => rows.nth(i).getByRole('button', { name: markLabel });
  const markLabel = await t('lektorat.ownStyle.mark');
  await expect(knopf(0)).toBeVisible();
  await expect(rows.nth(1).getByText(markLabel)).toBeHidden();
  await expect(rows.nth(2).getByText(markLabel)).toBeHidden();

  await page.locator('.finding-toggle-group').getByRole('button', { name: await t('editor.findings.selectAll') }).click();
  expect(await page.evaluate(() => [...window.__app.selectedFindings])).toEqual([false, true, false]);

  await rows.nth(0).locator('.finding-checkbox').check();
  await knopf(0).click();
  await expect(rows.nth(0).locator('> .tag').filter({ hasText: await t('lektorat.ownStyle.tag') })).toBeVisible();
  await expect(knopf(0)).toHaveCount(0);
  await expect(rows.nth(0).locator('.finding-checkbox')).toBeDisabled();
  expect(await page.evaluate(() => [...window.__app.selectedFindings])).toEqual([false, true, false]);

  const profil = await page.evaluate(async () => {
    const id = window.Alpine.store('nav').selectedBookId;
    return (await (await fetch(`/booksettings/${id}`)).json()).stilprofil;
  });
  expect(profil).toContain(`«${satz}» (Gestelzt)`);
});
