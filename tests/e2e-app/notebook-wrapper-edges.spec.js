// Ränder formatierter Wrapper im NOTEBOOK-Editor, gegen die ECHTE App (echte
// Chromium-Defaults — in linkedom wäre jeder nicht abgefangene Tastendruck ein
// No-Op und die Regression unsichtbar). Schwesterspecs:
// notebook-block-boundaries.spec.js, notebook-boundary-review.spec.js,
// notebook-todo-delete.spec.js; Fokusmodus-Seite: focus-boundary-app.spec.js.
//
// Geprüft (toolbar/keydown-delete.js, toolbar/keydown-enter.js, toolbar/slash.js):
//   1. Checkbox-Liste in einem Zitat: Delete auf der letzten Zeile holt den
//      Absatz IM Zitat, am Zitatrand wird nichts hinausgemergt.
//   2. Delete am Ende eines Wrappers, dem direkt ein anderer Wrapper folgt:
//      dessen erste Zeile wandert herein (kein nativer Merge mit Inline-`style`);
//      Tabelle und inneres Zitat bleiben unangetastet.
//   3. Import-Markup mit tieferem Block (`li > p`, Zitat im Zitat, `div` im
//      Zitat): Backspace/Delete am Rand fallen nie in den nativen Merge.
//   4. Enter über einer Auswahl, die in einer Tabelle endet: die Tabelle bleibt
//      ganz (`_kbCollapseForInsert`).
//   5. Slash-Wahl ist ein eigener Undo-Schritt — das danach Getippte nicht.
//   7. Code-Block mit `\n`-Zeilen: Verlassen und Hochziehen erhalten die Zeilen
//      (als `<br>`, wie beim `<br>`-Code-Block); Doppel-Enter verlässt ihn.
//   9. Delete vor einem Bild im Absatz ist kein Absatzende.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit, seedCaret: seed, readHtml, expectNoStyle } = require('./_helpers/notebook');

const PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const TABLE = '<table contenteditable="false"><tbody><tr><td>r1</td></tr><tr><td>r2</td></tr></tbody></table>';
const STRIP = { strip: ['contenteditable', 'px'] };
const todo = (t) => `<li class="todo-item"><input type="checkbox"><span class="todo-text">${t}</span></li>`;

// [Name, HTML, Caret-Ziel, Caret-Lage, Taste, erwartet]
const CASES = [
  // ── 1: Checkbox-Liste im Zitat ─────────────────────────────────────────────
  ['Checkbox-Liste im Zitat: letzte Zeile holt den Absatz im Zitat',
    `<blockquote><ul class="todo">${todo('a')}</ul><p>b</p></blockquote><p>c</p>`, '.todo-text', 'end', 'Delete',
    `<blockquote><ul class="todo">${todo('ab')}</ul></blockquote><p>c</p>`],
  ['Checkbox-Liste am Zitatrand: kein Merge hinaus',
    `<blockquote><ul class="todo">${todo('a')}</ul></blockquote><p>c</p>`, '.todo-text', 'end', 'Delete',
    `<blockquote><ul class="todo">${todo('a')}</ul></blockquote><p>c</p>`],

  // ── 2: Wrapper an Wrapper ──────────────────────────────────────────────────
  ['Liste vor Zitat: erste Zitatzeile wandert herein',
    '<ul><li>a</li></ul><blockquote><p>b</p><p>c</p></blockquote>', 'li', 'end', 'Delete',
    '<ul><li>ab</li></ul><blockquote><p>c</p></blockquote>'],
  ['Zitat vor Liste: erste Listenzeile wandert herein',
    '<blockquote><p>a</p></blockquote><ul><li>b</li><li>c</li></ul>', 'blockquote p', 'end', 'Delete',
    '<blockquote><p>ab</p></blockquote><ul><li>c</li></ul>'],
  ['Zitat vor Checkbox-Liste: Text der ersten Zeile ohne Checkbox',
    `<blockquote><p>a</p></blockquote><ul class="todo">${todo('b')}${todo('c')}</ul>`, 'blockquote p', 'end', 'Delete',
    `<blockquote><p>ab</p></blockquote><ul class="todo">${todo('c')}</ul>`],
  ['Zitat vor Gedicht: erster Vers wandert herein',
    '<blockquote><p>a</p></blockquote><div class="poem"><p>b</p><p>c</p></div>', 'blockquote p', 'end', 'Delete',
    '<blockquote><p>ab</p></blockquote><div class="poem"><p>c</p></div>'],
  ['Zitat vor Code-Block: der Code-Block ist eine Zeile',
    '<blockquote><p>a</p></blockquote><pre>b</pre>', 'blockquote p', 'end', 'Delete',
    '<blockquote><p>ab</p></blockquote>'],
  ['Checkbox-Liste vor Zitat: erste Zitatzeile wandert herein',
    `<ul class="todo">${todo('a')}</ul><blockquote><p>b</p><p>c</p></blockquote>`, '.todo-text', 'end', 'Delete',
    `<ul class="todo">${todo('ab')}</ul><blockquote><p>c</p></blockquote>`],
  ['Zitat vor Tabelle: geschützt, No-Op',
    `<blockquote><p>a</p></blockquote>${TABLE}`, 'blockquote p', 'end', 'Delete',
    `<blockquote><p>a</p></blockquote>${TABLE.replace(' contenteditable="false"', '')}`],
  ['Zitat vor Zitat im Zitat: keine Zeile, No-Op',
    '<blockquote><p>a</p></blockquote><blockquote><blockquote><p>b</p></blockquote></blockquote>', 'blockquote p', 'end', 'Delete',
    '<blockquote><p>a</p></blockquote><blockquote><blockquote><p>b</p></blockquote></blockquote>'],

  // ── 3: tieferer Block aus Import-Markup ────────────────────────────────────
  ['li > p: Backspace am Anfang verlässt die Liste',
    '<p>t</p><ul><li><p>x</p></li></ul>', 'li p', 'start', 'Backspace',
    '<p>t</p><p>x</p>'],
  ['li > p: Delete am Ende zieht den Folgeabsatz herein',
    '<ul><li><p>x</p></li></ul><p>y</p>', 'li p', 'end', 'Delete',
    '<ul><li><p>xy</p></li></ul>'],
  ['Zitat im Zitat: Backspace am Anfang verlässt beide',
    '<p>t</p><blockquote><blockquote><p>x</p></blockquote></blockquote>', 'blockquote blockquote p', 'start', 'Backspace',
    '<p>t</p><p>x</p>'],
  ['div im Zitat: Delete am Ende zieht den Folgeabsatz herein',
    '<blockquote><div><p>a</p></div></blockquote><p>b</p>', 'blockquote p', 'end', 'Delete',
    '<blockquote><div><p>ab</p></div></blockquote>'],
  ['div im Zitat: Zeilen im div verschmelzen',
    '<blockquote><div><p>a</p><p>b</p></div></blockquote>', 'div p + p', 'start', 'Backspace',
    '<blockquote><div><p>ab</p></div></blockquote>'],
  ['div im Zitat: erste Zeile hängt an die Zeile davor, das leere div geht',
    '<blockquote><p>a</p><div><p>b</p></div></blockquote>', 'blockquote div p', 'start', 'Backspace',
    '<blockquote><p>ab</p></blockquote>'],

  // ── 7: Code-Block mit \n-Zeilen ────────────────────────────────────────────
  ['pre mit \\n: Backspace am Anfang erhält die Zeilen',
    '<pre>a\nb</pre>', 'pre', 'start', 'Backspace',
    '<p>a<br>b</p>'],
  ['pre mit \\n und Schluss-\\n: keine Leerzeile am Ende',
    '<pre>a\nb\n</pre>', 'pre', 'start', 'Backspace',
    '<p>a<br>b</p>'],
  ['pre > code mit \\n: Zeilen bleiben im code',
    '<pre><code>a\nb</code></pre>', 'pre', 'start', 'Backspace',
    '<p><code>a<br>b</code></p>'],
  ['pre mit \\n: Delete im Absatz davor zieht ihn mit Zeilen hoch',
    '<p>X</p><pre>a\nb</pre>', 'p', 'end', 'Delete',
    '<p>Xa<br>b</p>'],

  // ── 9: Bild am Absatzende ──────────────────────────────────────────────────
  ['Delete vor einem Bild im Absatz zieht das Zitat dahinter nicht herein',
    `<p>text<img src="${PX}" alt=""></p><blockquote><p>q</p></blockquote>`, 'p', 4, 'Delete',
    '<p>text</p><blockquote><p>q</p></blockquote>'],
];

test.describe('Notebook — Wrapper-Ränder', () => {
  test('jeder Rand verhält sich definiert, ohne Inline-style', async ({ page }) => {
    await enterNotebookEdit(page);
    for (const [name, html, target, pos, key, want] of CASES) {
      await seed(page, html, target, pos);
      await page.keyboard.press(key);
      // soft: ein roter Fall verdeckt die übrigen nicht.
      expect.soft(await readHtml(page, STRIP), name).toBe(want);
      expect.soft(await page.evaluate((s) => document.querySelector(s).querySelectorAll('[style]').length, EDIT_SEL),
        `${name}: kein Inline-style`).toBe(0);
    }
  });

  test('Code-Block mit \\n: Enter auf der leeren letzten Zeile verlässt ihn', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<pre>a\nb\n\n</pre>', 'pre', 'end');
    await page.keyboard.press('Enter');
    await page.keyboard.type('X');
    expect(await readHtml(page, STRIP)).toBe('<pre>a\nb</pre><p>X</p>');
    // Leerzeile mitten im Code bleibt ein Umbruch.
    await seed(page, '<pre>a\n\nb</pre>', 'pre', 2);
    await page.keyboard.press('Enter');
    expect(await page.evaluate((s) => document.querySelector(s).querySelectorAll('pre').length, EDIT_SEL)).toBe(1);
    expect(await readHtml(page, STRIP)).not.toContain('<p>');
  });

  test('Enter über einer Auswahl bis in eine Tabelle lässt die Tabelle ganz', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, `<p>Vorher</p>${TABLE}<p>N</p>`, 'p', 'start');
    await page.evaluate((s) => {
      const ed = document.querySelector(s);
      const r = document.createRange();
      r.setStart(ed.querySelector('p').firstChild, 3);
      r.setEnd(ed.querySelector('td').firstChild, 1);
      const g = document.getSelection();
      g.removeAllRanges();
      g.addRange(r);
    }, EDIT_SEL);
    await page.keyboard.press('Enter');
    const html = await readHtml(page, STRIP);
    expect(html).toContain('<table><tbody><tr><td>r1</td></tr><tr><td>r2</td></tr></tbody></table>');
    expect(html.startsWith('<p>Vor</p>'), html).toBe(true);
    await expectNoStyle(page, 'Enter über Auswahl bis in Tabelle');
  });

  test('Slash-Wahl ist ein eigener Undo-Schritt', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p>Text</p><p><br></p>', 'p + p', 'start');
    await page.evaluate(() => window.__app._historyPushNow());
    await page.keyboard.press('/');
    await page.waitForSelector('.edit-slash-menu', { state: 'visible', timeout: 5000 });
    await page.keyboard.type('h2');
    await page.keyboard.press('Enter');
    await page.keyboard.type('X');
    await page.keyboard.press('Control+z');
    const html = await readHtml(page, STRIP);
    expect(html, 'Getipptes weg').not.toContain('X');
    expect(html, 'Umwandlung bleibt').toContain('<h2>');
  });

  test('Slash-Text bei «kein Treffer» ist ein eigener Undo-Schritt', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p>usr</p>', 'p', 'start');
    // Seed als Ausgangsstand der Historie (seedCaret feuert kein input).
    await page.evaluate(() => window.__app._historyPushNow());
    await page.keyboard.press('/');
    await page.waitForSelector('.edit-slash-menu', { state: 'visible', timeout: 5000 });
    // «x» trifft keinen Blocktyp: das Menü schliesst, «/x» steht als Text.
    await page.keyboard.type('x');
    await expect(page.locator('.edit-slash-menu')).toBeHidden();
    await page.keyboard.type('Z');
    await page.keyboard.press('Control+z');
    expect(await readHtml(page, STRIP)).toBe('<p>/xusr</p>');
  });
});
