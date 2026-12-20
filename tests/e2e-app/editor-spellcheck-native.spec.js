// Native Browser-Rechtschreibprüfung in allen drei Editoren (Notebook, Focus,
// Bucheditor): läuft LanguageTool, muss der contenteditable `spellcheck="false"`
// tragen, sonst prüft der Browser zusätzlich und ein Wort trägt zwei Linien
// (LT-Welle + Browser-Markierung). Ohne LanguageTool `spellcheck="true"`.
//
// Warum gegen die echte App: Alpine entfernt ein mit `false` gebundenes
// Attribut, statt es auf "false" zu setzen — fehlt `spellcheck`, gilt am
// contenteditable die Browser-Voreinstellung «prüfen». Das sieht nur, wer den
// echten Template-Baum mit echtem Alpine rendert.

const { test, expect } = require('@playwright/test');
const { bootApp, selectSeededBook } = require('./_helpers/app');
const { openBookEditor } = require('./_helpers/book-editor');

const NOTEBOOK = '#editor-card .page-content-view--editing';
const FOCUS = '.focus-editor__content';
const BOOK = '.card--bookeditor .book-editor-page-body';

const setLt = (page, on) => page.evaluate((v) => { window.Alpine.store('config').languagetoolEnabled = v; }, on);
const spellAttr = (page, sel) => page.evaluate((s) => document.querySelector(s)?.getAttribute('spellcheck') ?? null, sel);

async function expectSpellcheck(page, sel) {
  await setLt(page, true);
  await expect.poll(() => spellAttr(page, sel), { message: `${sel}: LT an → Browser-Prüfung aus` }).toBe('false');
  await setLt(page, false);
  await expect.poll(() => spellAttr(page, sel), { message: `${sel}: LT aus → Browser-Prüfung an` }).toBe('true');
}

test('Notebook- und Focus-Editor: LanguageTool an schaltet die Browser-Prüfung ab', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector(NOTEBOOK, { timeout: 15000 });
  await expectSpellcheck(page, NOTEBOOK);
  await page.evaluate(() => { window.__app.editDirty = false; return window.__app.cancelEdit(); });

  await page.evaluate(() => window.dispatchEvent(new CustomEvent('editor:focus:enter-from-pageview')));
  await page.waitForSelector(FOCUS, { timeout: 15000 });
  await expectSpellcheck(page, FOCUS);
});

test('Bucheditor: LanguageTool an schaltet die Browser-Prüfung ab', async ({ page }) => {
  await openBookEditor(page);
  await expectSpellcheck(page, BOOK);
});
