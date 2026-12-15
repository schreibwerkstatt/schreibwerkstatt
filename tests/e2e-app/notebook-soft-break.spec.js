// Shift+Enter (weicher Umbruch) im NOTEBOOK-Editor, gegen die ECHTE App — läuft
// in Chromium und Firefox (playwright.app.config.js, `notebook-*.spec.js`).
//
// Geprüft (toolbar/keydown.js#_kbSoftBreak, shared/soft-break.js):
//   1. Am Blockende: zwei <br>, die Zeile wird sichtbar höher; Getipptes
//      ersetzt den Platzhalter — in beiden Engines gleich.
//   2. Zweites Shift+Enter direkt dahinter ist im Absatz ein No-Op (die
//      Leerzeile kollabierte beim Save ohnehin).
//   3. Im Code-Block setzt das zweite Shift+Enter die Leerzeile — dort ist
//      `a<br><br>b` Inhalt (softBreakNoop).
//   4. In einer Überschrift kein Umbruch — Überschriften sind einzeilig.
//   5. Shift+Enter umgeht die Enter-Sonderregeln: in der Checkbox-Zeile bleibt
//      es eine Zeile.
//   6. Ein weicher Umbruch am Absatzanfang ist Inhalt: Backspace löscht ihn,
//      statt den Absatz hochzuziehen (shared/dom-block.js#caretAtBlockStart).

const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit, seedCaret: seed, readHtml } = require('./_helpers/notebook');

const height = (page, sel) => page.evaluate(({ s, sel }) =>
  document.querySelector(s).querySelector(sel).getBoundingClientRect().height, { s: EDIT_SEL, sel });

// Vergleichs-HTML ohne contenteditable-Flags.
const STRIP = { strip: ['contenteditable'] };

test.describe('Notebook: Shift+Enter', () => {
  test('am Blockende sichtbare neue Zeile, Getipptes ersetzt den Platzhalter', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p>Text</p><p>Next</p>', 'p', 'end');
    const h0 = await height(page, 'p');
    await page.keyboard.press('Shift+Enter');
    expect(await readHtml(page, STRIP)).toBe('<p>Text<br><br></p><p>Next</p>');
    expect(await height(page, 'p')).toBeGreaterThan(h0 * 1.5);
    await page.keyboard.type('X');
    expect(await readHtml(page, STRIP)).toBe('<p>Text<br>X</p><p>Next</p>');
  });

  test('zweites Shift+Enter im Absatz stapelt kein <br>', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p>Ab</p>', 'p', 1);
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.press('Shift+Enter');
    expect(await readHtml(page, STRIP)).toBe('<p>A<br>b</p>');
  });

  test('zweites Shift+Enter im Code-Block setzt die Leerzeile', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<pre><code>ab</code></pre>', 'code', 1);
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.press('Shift+Enter');
    expect(await readHtml(page, STRIP)).toBe('<pre><code>a<br><br>b</code></pre>');
  });

  test('in einer Überschrift kein Umbruch', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<h2>Titel</h2>', 'h2', 2);
    await page.keyboard.press('Shift+Enter');
    expect(await readHtml(page, STRIP)).toBe('<h2>Titel</h2>');
  });

  test('in der Checkbox-Zeile bleibt es eine Zeile', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<ul class="todo"><li class="todo-item"><input type="checkbox"><span class="todo-text">Ab</span></li></ul>', '.todo-text', 1);
    await page.keyboard.press('Shift+Enter');
    const r = await page.evaluate((s) => {
      const ed = document.querySelector(s);
      return { li: ed.querySelectorAll('li').length, br: ed.querySelector('li').querySelectorAll('br').length };
    }, EDIT_SEL);
    expect(r).toEqual({ li: 1, br: 1 });
  });

  test('weicher Umbruch am Absatzanfang: Backspace löscht nur ihn', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p>Vorher</p><p><br>Zeile</p>', 'p + p', 'end');
    await page.evaluate((s) => {
      const p = document.querySelector(`${s} p + p`);
      const r = document.createRange();
      r.setStart(p.lastChild, 0);
      r.collapse(true);
      const g = document.getSelection();
      g.removeAllRanges();
      g.addRange(r);
    }, EDIT_SEL);
    await page.keyboard.press('Backspace');
    expect(await readHtml(page, STRIP)).toBe('<p>Vorher</p><p>Zeile</p>');
  });
});
