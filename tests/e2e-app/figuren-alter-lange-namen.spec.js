// Alterstabelle der Figuren-Karte mit einem sehr langen Namen, gegen die ECHTE App.
//
// Testgegenstand (nur im echten Layout sichtbar): die klebende Namensspalte darf
// auf dem Handy nicht die ganze Tabelle verdecken, und der Name steht auf
// derselben Grundlinie wie die Werte seiner Zeile.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const NAME = `Generaldirektor der Solothurner Kantonalbank ${String(Date.now()).slice(-6)}`;

let restore = null;
test.afterEach(async ({ page }) => {
  if (!restore) return;
  const r = restore;
  restore = null;
  await page.evaluate(async ({ bookId, before }) => {
    await fetch(`/figures/${bookId}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ figuren: before, allow_empty: true }),
    });
  }, r);
});

test('alterstabelle: langer Name bricht um und lässt die Werte sichtbar', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const before = await page.evaluate(async ({ bookId, name }) => {
    const cur = (await (await fetch(`/figures/${bookId}`)).json())?.figuren || [];
    const f = { id: 'fig_lang', name, typ: 'randfigur', beziehungen: [], kapitel: [], eigenschaften: [] };
    await fetch(`/figures/${bookId}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ figuren: [...cur, f] }),
    });
    return cur;
  }, { bookId, name: NAME });
  restore = { bookId, before };
  await page.evaluate(() => window.__app.toggleFiguresCard());
  const card = page.locator('.card--figuren');
  await card.locator('.tabs-btn[data-tab="alter"]').click();
  const row = card.locator('.figur-alter-row', { hasText: NAME });
  await expect(row).toBeVisible();

  const grundlinien = await row.evaluate((tr) => {
    const linie = (el) => {
      const m = document.createElement('span');
      m.style.cssText = 'display:inline-block;width:0;height:0';
      el.prepend(m);
      const y = m.getBoundingClientRect().bottom;
      m.remove();
      return y;
    };
    return [linie(tr.querySelector('.internal-link')), linie(tr.querySelector('.figur-alter-age'))];
  });
  expect(Math.abs(grundlinien[0] - grundlinien[1])).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => row.evaluate((tr) => {
    const feld = tr.closest('.table-scroll').getBoundingClientRect();
    return tr.querySelector('.figur-alter-name').getBoundingClientRect().width / feld.width;
  })).toBeLessThan(0.6);
});
