// Stilprüfungen je Abschnitt ausblenden gegen die ECHTE App
// (docs/notebook-editor.md «Je Abschnitt ausblenden»).
//
// Warum E2E: die Wirkung hängt an der Kette Menü/Popover → Route → Store →
// Highlight-API; die Regel selbst prüft tests/unit/writing-aids.test.mjs.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { enterNotebookEdit, seedCaret } = require('./_helpers/notebook');

const MENU = '.page-editor-toolbar__style';
const HARD = 'Die ausserordentlich komplizierten Verwaltungsvorschriften der kantonalen Behörden verursachten erhebliche Verzögerungen bei sämtlichen Genehmigungsverfahren, obwohl zahlreiche Antragsteller wiederholt ausführliche Stellungnahmen eingereicht hatten und die zuständigen Sachbearbeiter grundsätzlich kooperationsbereit erschienen, weshalb niemand die tatsächlichen Hintergründe nachvollziehen konnte.';
const HTML = `<p>Das war eigentlich klar. Er lief unglaublich schnell.</p><p>${HARD}</p>`;

const hl = (page, kind) => page.evaluate((k) => (CSS.highlights.get(`style-${k}`)?.size ?? 0), kind);
const eye = (page, k) => page.locator(`${MENU} [data-hide-here="${k}"]`);
const stripes = (page) => page.locator('.page-editor-readability-layer .readability-stripe');
const openMenu = (page) => page.locator(`${MENU} button[aria-haspopup="menu"]`).click();

async function arm(page, caret = 'start') {
  await enterNotebookEdit(page);
  await seedCaret(page, HTML, 'p', caret);
  await page.evaluate(async () => {
    const { setGlobalWritingPrefs } = await import('/js/writing-aids.js');
    setGlobalWritingPrefs({ styleMarks: { enabled: true, readability: true } });
  });
  await expect.poll(() => hl(page, 'filler')).toBeGreaterThan(0);
  await expect.poll(() => hl(page, 'weak')).toBeGreaterThan(0);
}

test.describe('Notebook — Stilprüfung je Abschnitt ausblenden', () => {
  // Server mit den übrigen Specs geteilt: alles wieder einblenden.
  test.afterEach(async ({ page }) => {
    await page.evaluate(async () => {
      const { setHiddenInSection } = await import('/js/writing-aids.js');
      for (const k of ['all', 'filler', 'weak', 'readability']) await setHiddenInSection(k, false);
      window.__app?.cancelEdit();
    }).catch(() => {});
  });

  test('Auge im Menü: eine Kategorie, dann alles samt Lesbarkeit, und zurück; global bleibt an', async ({ page }) => {
    await arm(page);
    await expect.poll(() => stripes(page).count()).toBeGreaterThan(0);
    await openMenu(page);
    await eye(page, 'weak').click();
    await expect.poll(() => hl(page, 'weak')).toBe(0);
    expect(await hl(page, 'filler')).toBeGreaterThan(0);
    // Menü bleibt offen, die Zeile steht mit 0 da und lässt sich zurückschalten.
    await expect(page.locator(`${MENU} [data-walk="weak"] .count-badge`)).toHaveText('0');

    await eye(page, 'all').click();
    await expect.poll(() => hl(page, 'filler')).toBe(0);
    await expect(stripes(page)).toHaveCount(0);
    await expect(eye(page, 'weak')).toBeDisabled();
    expect(await page.evaluate(() => {
      const s = window.Alpine.store('shell').styleMarks;
      return [s.enabled, s.cats.weak, s.readability];
    })).toEqual([true, true, true]);

    await eye(page, 'all').click();
    await expect.poll(() => hl(page, 'filler')).toBeGreaterThan(0);
    expect(await hl(page, 'weak')).toBe(0);
    await eye(page, 'weak').click();
    await expect.poll(() => hl(page, 'weak')).toBeGreaterThan(0);
  });

  test('Popover: Kategorie nur in diesem Abschnitt; Stand kommt vom Server zurück und gilt nur hier', async ({ page }) => {
    await arm(page, 12);
    await page.evaluate(() => window.__app.styleMarksTipAtCaret());
    const pop = page.locator('.style-popover');
    await expect(pop.locator('[data-action="hide-kind-here"]')).toBeInViewport({ ratio: 1 });
    await pop.locator('[data-action="hide-kind-here"]').click();
    await expect(page.locator('.style-popover')).toHaveCount(0);
    await expect.poll(() => hl(page, 'filler')).toBe(0);
    const res = await page.evaluate(async () => {
      const m = await import('/js/writing-aids.js');
      const shell = window.Alpine.store('shell');
      const id = window.__app.currentPage.id;
      shell.sectionHidden = {};
      await m.loadBookWritingAids(window.Alpine.store('nav').selectedBookId);
      return { map: JSON.parse(JSON.stringify(shell.sectionHidden)), id, global: shell.styleMarksGlobal.cats.filler };
    });
    expect(res.map).toEqual({ [res.id]: ['filler'] });
    expect(res.global).toBe(true);
  });

  // Welche Hinweise wegfallen, prüft tests/integration/languagetool-proxy.test.js.
  test('Ausblenden prüft den offenen Editor neu, erst nach dem Speichern und mit Abschnitt', async ({ page }) => {
    const log = [];
    let pageId = null;
    await page.route('**/languagetool/check', (r) => {
      log.push('check');
      pageId = r.request().postDataJSON().pageId;
      return r.fulfill({ json: { matches: [], language: null } });
    });
    await arm(page);
    await page.evaluate(() => { window.Alpine.store('config').languagetoolEnabled = true; });
    await expect.poll(() => log.length).toBeGreaterThan(0);
    await page.waitForTimeout(2500);   // laufende Entprellung abwarten
    page.on('response', (r) => { if (r.url().endsWith('/style-hidden')) log.push('saved'); });
    log.length = 0;
    await openMenu(page);
    await eye(page, 'all').click();
    await expect.poll(() => log.join()).toBe('saved,check');
    expect(pageId).toBe(await page.evaluate(() => window.__app.currentPage.id));
  });
});
