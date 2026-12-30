// Slash-Menü des NOTEBOOK-Editors gegen die ECHTE App: Eingaben an der Tastatur
// vorbei, Caret nach Abbrechen, Umwandeln mehrerer Absätze aus der Bubble.
// Reine DOM-Umwandlung: tests/unit/notebook-slash-convert.test.mjs.
//
// WARUM DIESE SCHICHT: Einfügen, IME-Komposition, Fokus-Rückgabe des nativen
// Dialogs und die Bubble (selectionchange + Template) gibt es nur im Browser.

const { test, expect } = require('./_helpers/warm-app');
const { EDIT_SEL, enterNotebookEdit, seedCaret } = require('./_helpers/notebook');

const MENU = '.edit-slash-menu';
const CONVERT_BTN = '.edit-bubble-btn--convert';
const html = (page) => page.evaluate((s) => document.querySelector(s).innerHTML.replace(/\s+data-bid="[^"]*"/g, ''), EDIT_SEL);

async function openEmpty(page) {
  await enterNotebookEdit(page);
  await seedCaret(page, '<p>Anfang</p><p><br></p><p>C</p>', 'p + p', 'start');
  await page.keyboard.press('/');
  await expect(page.locator(MENU)).toBeVisible();
}

async function select(page, markup, from, to) {
  await page.evaluate(({ markup, from, to, s }) => {
    const ed = document.querySelector(s);
    ed.innerHTML = markup;
    ed.focus({ preventScroll: true });
    const r = document.createRange();
    r.setStart(ed.querySelector(from).firstChild, 0);
    const end = ed.querySelector(to).firstChild;
    r.setEnd(end, end.data.length);
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, { markup, from, to, s: EDIT_SEL });
}

test('Einfügen ohne Tastatur (Kontextmenü) schliesst das Menü, der Text bleibt', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', 'ClipboardEvent traegt in Gecko kein synthetisches DataTransfer');
  await openEmpty(page);
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'Satz');
    const n = document.getSelection().anchorNode;
    (n.nodeType === 1 ? n : n.parentNode).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await expect(page.locator(MENU)).toBeHidden();
  expect(await html(page)).toMatch(/^<p>Anfang<\/p><p>\/Satz(<br>)?<\/p><p>C<\/p>$/);
});

test('Tottaste (¨ + U) filtert das Menü, statt in den Text zu laufen', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'IME-Komposition nur über CDP');
  await openEmpty(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: '¨', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: 'Ü' });
  await expect(page.locator('.edit-slash-query')).toHaveText('/Ü');
  await page.keyboard.type('berschrift 3');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Neu');
  expect(await html(page)).toMatch(/^<p>Anfang<\/p><h3>Neu(<br>)?<\/h3><p>C<\/p>$/);
});

test('Zeichen ohne Taste (Emoji-Auswahl) schliesst das Menü und steht im Text', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Input.insertText nur über CDP');
  await openEmpty(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.insertText', { text: '🙂' });
  await expect(page.locator(MENU)).toBeHidden();
  expect(await html(page)).toMatch(/<p>\/🙂(<br>)?<\/p>/);
});

for (const key of ['teilen', 'bildplatzhalter']) {
  test(`${key} abgebrochen: der Caret steht wieder in der Zeile`, async ({ page }) => {
    await openEmpty(page);
    await page.evaluate((k) => window.Alpine.$data(document.querySelector('.edit-slash-menu'))._applySlashByKey(k), key);
    await expect(page.locator('.confirm-dialog-field')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.confirm-dialog-field')).toBeHidden();
    await page.waitForTimeout(100);
    await page.keyboard.type('Z');
    expect(await html(page)).toMatch(/^<p>Anfang<\/p><p>Z(<br>)?<\/p><p>C<\/p>$/);
  });
}

test('Strg+/ öffnet das Menü nicht', async ({ page }) => {
  await enterNotebookEdit(page);
  await seedCaret(page, '<p>A</p><p><br></p>', 'p + p', 'start');
  await page.keyboard.press('Control+/');
  await page.waitForTimeout(150);
  await expect(page.locator(MENU)).toBeHidden();
});

test('Bubble: zwei Absätze werden ein Zitat, die Markierung bleibt, ein Undo-Schritt', async ({ page }) => {
  await enterNotebookEdit(page);
  const src = '<p>V</p><p id="a">eins</p><p id="b">zwei</p><p>N</p>';
  await select(page, src, '#a', '#b');
  await page.locator(CONVERT_BTN).click();
  await expect(page.locator(MENU)).toBeVisible();
  await expect(page.locator('.edit-bubble-toolbar')).toBeHidden();
  await page.keyboard.type('zitat');
  await page.keyboard.press('Enter');
  expect(await html(page)).toBe('<p>V</p><blockquote><p>eins</p><p>zwei</p></blockquote><p>N</p>');
  expect(await page.evaluate(() => document.getSelection().toString().replace(/\s+/g, ' ').trim())).toBe('eins zwei');
  await page.keyboard.press('Control+z');
  expect(await html(page)).toBe(src);
});

test('Bubble: Esc, Filter ohne Treffer und Klick daneben lassen den markierten Text stehen', async ({ page }) => {
  await enterNotebookEdit(page);
  const src = '<p id="a">eins</p><p id="b">zwei</p><p>N</p>';
  await select(page, src, '#a', '#b');
  await page.locator(CONVERT_BTN).click();
  // openSlashForSelection oeffnet per setTimeout(0) — erst tippen, wenn das Menue steht,
  // sonst laufen die Zeichen im noch offenen Editor in die Markierung statt in slashQuery.
  await expect(page.locator(MENU)).toBeVisible();
  await page.keyboard.type('qq');
  await expect(page.locator('.edit-slash-empty')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator(MENU)).toBeHidden();
  expect(await html(page)).toBe(src);
  await page.locator(CONVERT_BTN).click();
  await expect(page.locator(MENU)).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(page.locator(MENU)).toBeHidden();
  expect(await html(page)).toBe(src);
});

test('Bubble: kein Knopf bei nur einem Absatz', async ({ page }) => {
  await enterNotebookEdit(page);
  await select(page, '<p id="a">eins</p><p>N</p>', '#a', '#a');
  await expect(page.locator('.edit-bubble-toolbar')).toBeVisible();
  await expect(page.locator(CONVERT_BTN)).toBeHidden();
});
