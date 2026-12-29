'use strict';
// Doppelte Leerzeichen in der echten App (docs/lektorat.md, Regel in
// public/js/shared/space-rule.js): die Übernahme eines Befunds im Live-Editor fasst
// sie im ganzen Abschnitt zusammen, offene Befunde behalten ihre Stelle, und
// Strg+Z nimmt beides zurück.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const N = ' ';
const editText = (page) => page.evaluate(() => window.__app._getEditEl().textContent);

test('Übernahme fasst doppelte Leerzeichen zusammen, offener Befund bleibt auffindbar', async ({ page }) => {
  const vorher = `Ein Fhler war da.${N} Er setzt sich auf die${N} Couch und schreib ihm.`;
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.evaluate(({ html, findings }) => {
    const app = window.__app;
    app.originalHtml = html;
    app.lektoratFindings = findings;
    app.selectedFindings = findings.map(f => app.findingPreselected(f));
    app.lastCheckId = null;
    app.checkDone = true;
    app.updatePageView();
    return app.startEdit();
  }, {
    html: `<p>${vorher}</p>`,
    findings: [
      { typ: 'rechtschreibung', original: 'Ein Fhler', korrektur: 'Ein Fehler', erklaerung: 'x' },
      { typ: 'grammatik', original: `die${N} Couch und schreib ihm`, korrektur: 'die Couch und schreibt ihm', erklaerung: 'x' },
    ],
  });
  await expect.poll(() => page.evaluate(() => !!window.__app._getEditEl())).toBe(true);

  const rows = page.locator('.lektorat-split-findings label.finding');
  await expect(rows).toHaveCount(2);
  const applyOne = await page.evaluate(() => window.__app.t('editor.findings.applyOne'));
  await rows.nth(0).getByRole('button', { name: applyOne }).click();
  await expect.poll(() => editText(page)).toBe('Ein Fehler war da. Er setzt sich auf die Couch und schreib ihm.');
  await expect(rows.nth(0)).toHaveClass(/finding--applied/);
  await expect(rows.nth(1)).not.toHaveClass(/finding--rewritten/);

  await page.evaluate(() => window.__app._getEditEl().focus());
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => editText(page)).toBe(vorher);
  await expect(rows.nth(0)).not.toHaveClass(/finding--applied/);

  await rows.nth(1).getByRole('button', { name: applyOne }).click();
  await expect.poll(() => editText(page)).toBe('Ein Fhler war da. Er setzt sich auf die Couch und schreibt ihm.');
});
