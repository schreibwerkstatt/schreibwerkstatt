// Löschen und Überschreiben über `beforeinput` im NOTEBOOK-Editor
// (toolbar/beforeinput.js), gegen die echte App. Der Keydown-Dispatcher steigt
// bei IME-Tasten (keyCode 229, Android-Bildschirmtastaturen) aus; was dann
// nativ liefe, verschmölze Blöcke mit eingebackenem Inline-`style`.
//
// «Taste ohne Keydown»: ein Capture-Listener am window stoppt das keydown vor
// dem Dispatcher — der Browser-Default läuft echt weiter (beforeinput + nativer
// Merge), wie bei einer Taste, die der Dispatcher nicht deuten kann. Erwartet
// wird dasselbe Ergebnis wie mit Keydown-Dispatcher, ohne `style`.
// Dazu: IME-Komposition über einer Auswahl (CDP, nur Chromium), Ziel-Range ohne
// Caret-Bezug (Android `deleteSurroundingText`, synthetisch), Ersetzung und
// Löschen ohne Richtung über eine Auswahl (synthetisch).

const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit, seedCaret, selectRange, readHtml, expectNoStyle } = require('./_helpers/notebook');

const QUOTE = '<p>ab</p><blockquote><p>cd</p></blockquote>';

async function blindKeydown(page, on) {
  await page.evaluate((on) => {
    if (!window.__blindKd) window.__blindKd = (e) => e.stopPropagation();
    window.removeEventListener('keydown', window.__blindKd, true);
    if (on) window.addEventListener('keydown', window.__blindKd, true);
  }, on);
}

// [Name, HTML, Auswahl (Caret: [sel, pos] | Range: [sc, so, ec, eo]), Taste]
const CASES = [
  ['Backspace am Zitatanfang', QUOTE, ['blockquote p', 'start'], 'Backspace'],
  ['Delete am Absatzende vor Zitat', QUOTE, ['p', 'end'], 'Delete'],
  ['Delete am Listenende vor Absatz', '<ul><li>a</li></ul><p>b</p>', ['li', 'end'], 'Delete'],
  ['Backspace zwischen Verlaufszeilen', '<div class="msg-thread"><p class="msg-in">a</p><p class="msg-out">b</p></div>', ['.msg-out', 'start'], 'Backspace'],
  ['Backspace am Checkbox-Zeilenanfang nach Absatz',
    '<p>a</p><ul class="todo"><li class="todo-item"><input type="checkbox"><span class="todo-text">b</span></li></ul>', ['.todo-text', 'start'], 'Backspace'],
  ['Backspace über Absatz → Zitat', QUOTE, ['p', 1, 'blockquote p', 1], 'Backspace'],
  ['Zeichen über Absatz → Zitat', QUOTE, ['p', 1, 'blockquote p', 1], 'X'],
];

async function seed(page, html, where) {
  if (where.length === 2) await seedCaret(page, html, where[0], where[1]);
  else { await seedCaret(page, html, 'p', 'start'); await selectRange(page, ...where); }
}

test.describe('Notebook: beforeinput', () => {
  test.beforeEach(async ({ page }) => { await enterNotebookEdit(page); });

  test('Taste ohne Keydown: gleiches Ergebnis wie mit Dispatcher, ohne style', async ({ page }) => {
    for (const [name, html, where, key] of CASES) {
      await blindKeydown(page, false);
      await seed(page, html, where);
      await page.keyboard.press(key);
      const viaKeydown = await readHtml(page);
      await blindKeydown(page, true);
      await seed(page, html, where);
      await page.keyboard.press(key);
      const viaBeforeinput = await readHtml(page);
      await blindKeydown(page, false);
      expect(viaBeforeinput, name).toBe(viaKeydown);
      await expectNoStyle(page, name);
    }
  });

  test('IME-Komposition über Absatz → Zitat', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'CDP-IME nur in Chromium');
    await seed(page, QUOTE, ['p', 1, 'blockquote p', 1]);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: 'ä', selectionStart: 1, selectionEnd: 1 });
    await cdp.send('Input.insertText', { text: 'ä' });
    expect(await readHtml(page)).toBe('<p>aäd</p>');
    await expectNoStyle(page, 'IME');
  });

  test('Ziel-Range ohne Caret-Bezug über eine Blockgrenze (Android)', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'targetRanges im InputEventInit nur in Chromium');
    await seedCaret(page, QUOTE, 'p', 1);
    const prevented = await page.evaluate((s) => {
      const ed = document.querySelector(s);
      const tr = new StaticRange({
        startContainer: ed.querySelector('p').firstChild, startOffset: 1,
        endContainer: ed.querySelector('blockquote p').firstChild, endOffset: 1,
      });
      // Caret mitten in «ab» — kein Blockrand, die Ziel-Range reicht ins Zitat.
      const ev = new InputEvent('beforeinput', { inputType: 'deleteContentBackward', cancelable: true, bubbles: true, targetRanges: [tr] });
      ed.dispatchEvent(ev);
      return ev.defaultPrevented;
    }, EDIT_SEL);
    expect(prevented).toBe(true);
    expect(await readHtml(page)).toBe('<p>ad</p>');
  });

  for (const [type, data, expected] of [
    ['insertReplacementText', 'Wort', '<p>aWortd</p>'],
    ['deleteContent', null, '<p>ad</p>'],
    ['deleteByCut', null, '<p>ad</p>'],
  ]) {
    test(`${type} über Absatz → Zitat`, async ({ page, browserName }) => {
      // Chromium kennt `deleteContent` nicht als inputType (wird zu '').
      test.skip(type === 'deleteContent' && browserName === 'chromium', 'inputType unbekannt');
      await seed(page, QUOTE, ['p', 1, 'blockquote p', 1]);
      const prevented = await page.evaluate(({ s, type, data }) => {
        const ev = new InputEvent('beforeinput', { inputType: type, data, cancelable: true, bubbles: true });
        document.querySelector(s).dispatchEvent(ev);
        return ev.defaultPrevented;
      }, { s: EDIT_SEL, type, data });
      expect(prevented).toBe(true);
      expect(await readHtml(page)).toBe(expected);
      await expectNoStyle(page, type);
    });
  }

  test('Eingabe ohne Keydown hebt die Trennlinien-Markierung auf', async ({ page }) => {
    await seedCaret(page, '<p>a</p><hr class="hr-selected"><p>b</p>', 'p', 'end');
    await page.evaluate((s) => {
      document.querySelector(s).dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'x', cancelable: true, bubbles: true }));
    }, EDIT_SEL);
    expect(await page.locator(`${EDIT_SEL} hr.hr-selected`).count()).toBe(0);
  });
});
