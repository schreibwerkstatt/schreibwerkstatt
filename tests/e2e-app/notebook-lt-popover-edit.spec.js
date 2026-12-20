// LanguageTool im NOTEBOOK-Editor: der Befund-Popover steht dem Editieren im
// markierten Wort nicht im Weg.
//
//   - Tippen schliesst den Popover. Wer im Wort selbst korrigiert, will keinen
//     Vorschlag mehr; ein offener Popover verdeckte sonst nach dem Neuumbruch
//     Zeilen rund um den Cursor.
//   - Klick in das Wort, in dem der Cursor schon steht, setzt nur den Cursor —
//     kein Popover. Erst der Klick von ausserhalb zeigt die Vorschläge. Sonst
//     öffnete jeder Klick, mit dem der User eine Stelle im Wort ansteuert, den
//     Popover erneut.
//
// Der Controller ist für alle drei Editoren derselbe; Notebook steht hier, weil
// es der Editor der aktiven Nutzerin ist, die das gemeldet hat.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const EDIT_SEL = '#editor-card .page-content-view--editing';
const TYPOS = ['Versuchsweises', 'Dosirung'];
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

async function openEditor(page) {
  await page.route('**/languagetool/check', async (route) => {
    const text = JSON.parse(route.request().postData() || '{}').text || '';
    const matches = [];
    for (const w of TYPOS) {
      const i = text.indexOf(w);
      if (i < 0) continue;
      matches.push({
        message: 'Möglicher Tippfehler gefunden.', offset: i, length: w.length,
        rule: { id: 'SWISS_GERMAN_SPELLER_RULE', category: { id: 'TYPOS' } },
        replacements: [{ value: `${w}x` }],
        context: { text: w, offset: 0, length: w.length },
      });
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ matches }) });
  });
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  freshPageId = await page.evaluate(async (bid) => {
    const { contentRepo } = await import('/js/repo/content.js');
    const created = await contentRepo.createPage({
      book_id: parseInt(bid, 10), name: 'LT-Popover',
      html: '<p>Bericht. <i>Movicol<strong>:</strong> Versuchsweises Absetzen von Movicol.</i></p><p>Neue Dosirung ab morgen.</p>',
    });
    await window.__app.loadPages();
    await window.__app.selectPage(window.Alpine.store('nav').pages.find((x) => x.id === created.id));
    return created.id;
  }, bookId);
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await page.evaluate(() => {
    const c = window.Alpine.store('config');
    c.languagetoolDebounceMs = 300;
    c.languagetoolEnabled = true;
  });
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector(EDIT_SEL, { timeout: 15000 });
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('lt-typo')?.size || 0), { timeout: 10000 }).toBe(2);
}

// Punkt im markierten Wort, `frac` = Anteil der Wortbreite.
function pointIn(page, word, frac) {
  return page.evaluate(({ word, frac }) => {
    const r = [...CSS.highlights.get('lt-typo')].find((x) => x.toString() === word);
    const b = r.getBoundingClientRect();
    return { x: b.left + b.width * frac, y: b.top + b.height / 2 };
  }, { word, frac });
}

const editorWord = (page, re) => page.evaluate(({ s, src }) => {
  const m = document.querySelector(s).textContent.match(new RegExp(src));
  return m ? m[0] : null;
}, { s: EDIT_SEL, src: re });

const popoverOpen = (page) => page.locator('.lt-popover').count();

test('Tippen im markierten Wort schliesst den Popover', async ({ page }) => {
  await openEditor(page);
  const p = await pointIn(page, 'Versuchsweises', 0.6);
  await page.mouse.click(p.x, p.y);
  await expect.poll(() => popoverOpen(page)).toBe(1);

  await page.keyboard.type('Q');
  await expect.poll(() => popoverOpen(page)).toBe(0);
  expect(await editorWord(page, '\\S*Q\\S*')).toMatch(/^Versuchs\S*Q\S*$/);
});

test('zweiter Klick ins selbe Wort setzt nur den Cursor, ohne Popover', async ({ page }) => {
  await openEditor(page);
  const first = await pointIn(page, 'Versuchsweises', 0.8);
  await page.mouse.click(first.x, first.y);
  await expect.poll(() => popoverOpen(page)).toBe(1);

  // Zweiter Klick weiter vorne im Wort: Popover zu und bleibt zu, Caret dort.
  const second = await pointIn(page, 'Versuchsweises', 0.2);
  await page.mouse.click(second.x, second.y);
  await page.waitForTimeout(200);
  expect(await popoverOpen(page)).toBe(0);
  await page.keyboard.type('Q');
  expect(await editorWord(page, '\\S*Q\\S*')).toMatch(/^Ve\S{0,2}Q\S+$/);
  expect(await popoverOpen(page)).toBe(0);
});

test('Klick in ein anderes markiertes Wort zeigt dessen Vorschläge', async ({ page }) => {
  await openEditor(page);
  const a = await pointIn(page, 'Versuchsweises', 0.5);
  await page.mouse.click(a.x, a.y);
  await expect.poll(() => popoverOpen(page)).toBe(1);

  const b = await pointIn(page, 'Dosirung', 0.5);
  await page.mouse.click(b.x, b.y);
  await expect.poll(() => popoverOpen(page)).toBe(1);
  await expect(page.locator('.lt-popover__replacement').first()).toHaveText('Dosirungx');
});
