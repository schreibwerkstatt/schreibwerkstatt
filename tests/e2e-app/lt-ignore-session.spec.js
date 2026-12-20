// LanguageTool, «Ignorieren» gilt fuer die Sitzung — nicht nur fuer die eine
// Controller-Instanz. Der Dispatcher baut bei jedem Edit-Modus-Eintritt
// (Notebook) bzw. jedem Blockwechsel (Bucheditor) einen neuen Controller; lag
// die Ignorier-Liste im Controller, kam der ignorierte Befund danach zurueck.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const EDIT_SEL = '#editor-card .page-content-view--editing';
const TYPO = 'Wolkenkratzr';
let freshPageId = null;

test.afterEach(async ({ page }) => {
  if (freshPageId == null) return;
  const id = freshPageId; freshPageId = null;
  await page.evaluate(async (pid) => {
    window.__app.editDirty = false;
    if (window.__app.editMode) await window.__app.cancelEdit();
    await window.__app.deletePageById(pid, { confirm: false });
  }, id).catch(() => {});
});

test('Notebook: ignorierter Befund bleibt nach Verlassen und Wiederbetreten des Edit-Modus ignoriert', async ({ page }) => {
  await page.route('**/languagetool/check', async (route) => {
    const text = JSON.parse(route.request().postData() || '{}').text || '';
    const matches = [];
    for (let i = text.indexOf(TYPO); i >= 0; i = text.indexOf(TYPO, i + TYPO.length)) {
      matches.push({
        message: 'Tippfehler', offset: i, length: TYPO.length, sentence: text,
        rule: { id: 'SWISS_GERMAN_SPELLER_RULE', category: { id: 'TYPOS' } },
        replacements: [{ value: 'Wolkenkratzer' }],
        context: { text: TYPO, offset: 0, length: TYPO.length },
      });
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ matches }) });
  });

  await bootApp(page);
  const bookId = await selectSeededBook(page);
  freshPageId = await page.evaluate(async ({ bid, w }) => {
    const { contentRepo } = await import('/js/repo/content.js');
    const created = await contentRepo.createPage({ book_id: parseInt(bid, 10), name: 'LT', html: `<p>Ein ${w} steht da.</p>` });
    await window.__app.loadPages();
    await window.__app.selectPage(window.Alpine.store('nav').pages.find((x) => x.id === created.id));
    return created.id;
  }, { bid: bookId, w: TYPO });
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await page.evaluate(() => {
    const c = window.Alpine.store('config');
    c.languagetoolDebounceMs = 300;
    c.languagetoolEnabled = true;
  });

  const marked = () => page.evaluate(() => {
    const h = CSS.highlights.get('lt-typo');
    return h ? [...h].map((r) => r.toString()) : null;
  });

  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector(EDIT_SEL, { timeout: 15000 });
  await expect.poll(marked, { timeout: 10000 }).toEqual([TYPO]);

  const pt = await page.evaluate(() => {
    const r = [...CSS.highlights.get('lt-typo')][0].getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(pt.x, pt.y);
  await page.locator('.lt-popover__ignore').click();
  await expect.poll(marked).toEqual([]);

  await page.evaluate(() => window.__app.cancelEdit());
  await page.waitForSelector(EDIT_SEL, { state: 'hidden', timeout: 15000 });
  const recheck = page.waitForResponse((r) => r.url().includes('/languagetool/check'));
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector(EDIT_SEL, { timeout: 15000 });
  await recheck;
  await page.waitForSelector('#editor-card .lt-badge[data-state]:not([data-state="loading"])');
  expect(await marked()).toEqual([]);
});
