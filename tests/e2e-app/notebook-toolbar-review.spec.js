// Notebook-Editor, Toolbar/Slash: Zusagen, die nur in der gebooteten App mit
// echtem contenteditable, echter Tastatur und vollem CSS sichtbar sind.
//
//   1. Tab bei offenem Slash-Menü im Umwandeln-Modus behält «/usr» als Text
//      (wie Esc) — der Tab-Listener am document läuft vor dem Dispatcher.
//   2. `/` am Anfang von `<p><img></p>` öffnet den Umwandeln-Modus: der Absatz
//      ist nicht leer (caret-panel.js#isEmptySlot), sonst ersetzte eine Wahl
//      das Bild samt Block.
//   3. Die Bubble bleibt im Viewport, wenn die Selektion am linken Rand steht
//      (computePopoverPos statt CSS-translate(-50%) über die Selektion).

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const EDIT_SEL = '#editor-card .page-content-view--editing';

async function enterNotebookEdit(page) {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector(EDIT_SEL, { timeout: 15000 });
  await page.waitForTimeout(300);
}

// Inhalt setzen, Caret an den Anfang von `caretSel`. Kein input-Event → der
// Seed wird nicht gespeichert.
async function seedAtStart(page, html, caretSel) {
  await page.evaluate(({ html, caretSel, EDIT_SEL }) => {
    const editEl = document.querySelector(EDIT_SEL);
    editEl.innerHTML = html;
    editEl.focus();
    const r = document.createRange();
    r.setStart(editEl.querySelector(caretSel), 0);
    r.collapse(true);
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, { html, caretSel, EDIT_SEL });
}

const toolbarState = (page, key) => page.evaluate((k) => {
  const el = document.querySelector('[x-data="editorToolbarCard"]');
  return window.Alpine.$data(el)[k];
}, key);

test('Tab bei offenem Slash-Menü (Umwandeln) behält das Getippte als Text', async ({ page }) => {
  await enterNotebookEdit(page);
  await seedAtStart(page, '<p>bin</p>', 'p');
  await page.keyboard.press('/');
  await page.waitForSelector('.edit-slash-menu', { state: 'visible', timeout: 5000 });
  // «li» trifft «Liste» — das Menü bleibt offen (ein Filter ohne Treffer
  // setzte den Text schon selbst).
  await page.keyboard.type('li');
  await expect(page.locator('.edit-slash-item').first()).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.locator('.edit-slash-menu')).toBeHidden();
  const text = await page.evaluate((s) => document.querySelector(s).querySelector('p').textContent, EDIT_SEL);
  expect(text).toBe('/libin');
});

test('`/` vor einem Bild im Absatz öffnet den Umwandeln-Modus', async ({ page }) => {
  await enterNotebookEdit(page);
  const img = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  await seedAtStart(page, `<p>A</p><p><img src="${img}" alt=""></p>`, 'p:nth-child(2)');
  await page.keyboard.press('/');
  await page.waitForSelector('.edit-slash-menu', { state: 'visible', timeout: 5000 });
  expect(await toolbarState(page, '_slashConvert'), 'nicht als leerer Block behandelt').toBe(true);
  await page.keyboard.press('Escape');
  expect(await page.evaluate((s) => document.querySelectorAll(`${s} img`).length, EDIT_SEL)).toBe(1);
});

test('Bubble bleibt bei Selektion am linken Rand im Viewport (375px)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await enterNotebookEdit(page);
  await page.evaluate((s) => {
    const editEl = document.querySelector(s);
    editEl.innerHTML = '<p>Ab und zu</p>';
    editEl.focus();
    const p = editEl.querySelector('p');
    const r = document.createRange();
    r.setStart(p.firstChild, 0);
    r.setEnd(p.firstChild, 1);
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, EDIT_SEL);
  const bubble = page.locator('.edit-bubble-toolbar');
  await expect(bubble).toBeVisible();
  await page.waitForTimeout(150);
  const b = await page.evaluate(() => {
    const r = document.querySelector('.edit-bubble-toolbar').getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top };
  });
  expect(b.left, `Bubble links ${b.left}`).toBeGreaterThanOrEqual(0);
  expect(b.right, `Bubble rechts ${b.right}`).toBeLessThanOrEqual(375);
  expect(b.top).toBeGreaterThanOrEqual(0);
});
