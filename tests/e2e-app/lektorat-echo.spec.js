// Echo-Hinweis in der Befundliste, gegen die ECHTE App: das Tag nennt das doppelte
// Wort samt Abstand und verschwindet, sobald der User den Vorschlag selbst anpasst.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('Vorschlag mit Doppelung zeigt Wort und Abstand, eine eigene Fassung nicht', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.evaluate(() => {
    const app = window.__app;
    app.originalHtml = '<p>Der Verkehr stockte. Man kam kaum voran. Es war grau.</p>';
    app.appliedOriginals = [];
    app.lektoratFindings = [
      { typ: 'stil', original: 'Man kam kaum voran.', korrektur: 'Der Verkehr stand.', erklaerung: 'x', echo: { wort: 'Verkehr', treffer: 'Verkehr', abstand: 3, danach: false } },
      { typ: 'stil', original: 'Es war grau.', korrektur: 'Der Himmel hing tief.', erklaerung: 'x' },
    ];
    app.selectedFindings = [false, false];
    app.checkDone = true;
  });
  const rows = page.locator('.lektorat-split-findings label.finding');
  const echo = (i) => rows.nth(i).locator('.finding-echo');
  await expect(echo(0)).toBeVisible();
  await expect(echo(0)).toContainText('«Verkehr»');
  await expect(echo(0)).toContainText('3');
  await expect(echo(1)).toBeHidden();
  await page.evaluate(() => { window.__app.lektoratFindings[0].userEdited = true; });
  await expect(echo(0)).toBeHidden();
});
