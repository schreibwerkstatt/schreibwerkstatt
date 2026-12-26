// Stilmarkierung einzeln ausschalten → gleicher LanguageTool-Hinweis verschwindet
// (docs/languagetool.md «Kopplung mit den Stilmarkierungen»). Den Filter selbst
// prüft tests/integration/languagetool-proxy.test.js; hier die Kette in der echten
// App: Speichern → Neuprüfung des offenen Editors, dazu Hinweise und Weg im Profil.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { enterNotebookEdit, seedCaret } = require('./_helpers/notebook');

const saveCats = (page, cats) => page.evaluate(async (c) => {
  const { saveGlobalStyleMarkPrefs } = await import('/js/editor/notebook/style-marks-prefs.js');
  await saveGlobalStyleMarkPrefs({ cats: c });
}, cats);

test.describe('Stilmarkierungen ↔ LanguageTool', () => {
  test.afterEach(async ({ page }) => {
    await saveCats(page, { long: true }).catch(() => {});
    await page.evaluate(() => window.__app?.cancelEdit()).catch(() => {});
  });

  test('Kategorie ausschalten prüft den offenen Editor neu, erst nach dem Speichern', async ({ page }) => {
    const log = [];
    await page.route('**/languagetool/check', (r) => {
      log.push('check');
      return r.fulfill({ json: { matches: [], language: null } });
    });
    await enterNotebookEdit(page);
    await seedCaret(page, '<p>Ein kurzer Satz.</p>', 'p', 'start');
    await page.evaluate(() => { window.Alpine.store('config').languagetoolEnabled = true; });
    await expect.poll(() => log.length).toBeGreaterThan(0);
    await page.waitForTimeout(2500);   // laufende Entprellung abwarten
    page.on('response', (r) => { if (r.url().endsWith('/me/settings')) log.push('saved'); });
    log.length = 0;
    await saveCats(page, { long: false });
    await expect.poll(() => log.join()).toBe('saved,check');
  });

  test('Profil: Hinweis je Kategorie und Weg zu «Ausgeschaltete Regeln»', async ({ page }) => {
    await enterNotebookEdit(page);
    await saveCats(page, { long: false });
    await page.evaluate(() => {
      window.__app.cancelEdit();
      window.Alpine.store('config').languagetoolEnabled = true;
      location.hash = '#profil';
    });
    const card = page.locator('.card--settings-tabs', { has: page.locator('[data-goto-rules]') });
    await card.locator('[data-goto-rules]').click();
    const row = card.locator('.lt-dict-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Langer Satz');
    await expect(row).toContainText('auch die Rechtschreibprüfung keine langen Sätze');
    await page.screenshot({ path: test.info().outputPath('rules.png') });
  });
});
