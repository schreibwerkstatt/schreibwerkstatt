// Gedankenstriche in der echten App (docs/lektorat.md, Regel in
// public/js/shared/dash-rule.js): die Übernahme eines Befunds im Live-Editor setzt
// « - » im ganzen Abschnitt, ein offener Befund mit Bindestrich im `original`
// behält seine Stelle, und der Knopf der Editor-Leiste setzt auch «--».

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const editText = (page) => page.evaluate(() => window.__app._getEditEl().textContent);

async function editWith(page, html, findings = []) {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.evaluate(({ html, findings }) => {
    const app = window.__app;
    app.originalHtml = html;
    app.lektoratFindings = findings;
    app.selectedFindings = findings.map(f => app.findingPreselected(f));
    app.lastCheckId = null;
    app.checkDone = findings.length > 0;
    app.updatePageView();
    return app.startEdit();
  }, { html, findings });
  await expect.poll(() => page.evaluate(() => !!window.__app._getEditEl())).toBe(true);
}

test('Übernahme setzt die Striche des Abschnitts, offene Befunde bleiben auffindbar', async ({ page }) => {
  await editWith(page, '<p>Ein Fhler war da - leider. Er sagte - ganz leise er kommt.</p>', [
    { typ: 'rechtschreibung', original: 'Ein Fhler', korrektur: 'Ein Fehler', erklaerung: 'x' },
    { typ: 'grammatik', original: 'sagte - ganz leise er', korrektur: 'sagte - ganz leise -, er', erklaerung: 'x' },
  ]);
  const rows = page.locator('.lektorat-split-findings label.finding');
  await expect(rows).toHaveCount(2);
  const applyOne = await page.evaluate(() => window.__app.t('editor.findings.applyOne'));
  await rows.nth(0).getByRole('button', { name: applyOne }).click();
  await expect.poll(() => editText(page)).toBe('Ein Fehler war da – leider. Er sagte – ganz leise er kommt.');
  await expect(rows.nth(0)).toHaveClass(/finding--applied/);
  await expect(rows.nth(1)).not.toHaveClass(/finding--rewritten/);
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('lektorat-live-hard')?.size ?? 0)).toBe(1);

  await rows.nth(1).getByRole('button', { name: applyOne }).click();
  await expect(rows.nth(1)).toHaveClass(/finding--applied/);
  await expect(rows.nth(0)).toHaveClass(/finding--applied/);
});

test('Knopf der Editor-Leiste: Anführungszeichen und alle Striche, mit Strg+Z zurück', async ({ page }) => {
  const vorher = '"Ja", sagte er - endlich -- und ging nach Olten - Aarau.';
  await editWith(page, `<p>${vorher}</p>`);
  const label = await page.evaluate(() => window.__app.t('editor.toolbar.quotesTitle'));
  await page.getByRole('button', { name: label }).click();
  await expect.poll(() => editText(page)).toBe('«Ja», sagte er – endlich – und ging nach Olten – Aarau.');
  await page.evaluate(() => window.__app._getEditEl().focus());
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => editText(page)).toBe(vorher);
});

test('Korrektur ändert nur den Strich: Strg+Z öffnet den Befund wieder', async ({ page }) => {
  const vorher = 'Die Linie Olten - Aarau fuhr.';
  await editWith(page, `<p>${vorher}</p>`, [
    { typ: 'grammatik', original: 'Olten - Aarau', korrektur: 'Olten – Aarau', erklaerung: 'x' },
  ]);
  const row = page.locator('.lektorat-split-findings label.finding');
  const applyOne = await page.evaluate(() => window.__app.t('editor.findings.applyOne'));
  await row.getByRole('button', { name: applyOne }).click();
  await expect.poll(() => editText(page)).toBe('Die Linie Olten – Aarau fuhr.');
  await expect(row).toHaveClass(/finding--applied/);
  await page.evaluate(() => window.__app._getEditEl().focus());
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => editText(page)).toBe(vorher);
  await expect(row).not.toHaveClass(/finding--applied/);
});
