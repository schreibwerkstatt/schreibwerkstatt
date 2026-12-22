// Einfügeort und Löschen an verschachtelten Grenzen im NOTEBOOK-Editor, gegen
// die ECHTE App. Schwesterspecs: notebook-keyboard.spec.js,
// notebook-block-boundaries.spec.js, notebook-slash-in-list.spec.js.
//
// Geprüft:
//   1. Trennlinie (Knopf, Cmd+Shift+H) landet nie in Liste, Verlauf oder
//      Abbildung (edit/view.js#insertHorizontalRule → caret-panel.js).
//   2. Tabelle/Diagramm/Bild mit Caret in einer leeren Zitat-/Verlaufszeile
//      stehen HINTER dem Wrapper, mit Caret in der Bildunterschrift hinter der
//      Abbildung; ein inzwischen beschriebener Ziel-Absatz wird nicht ersetzt
//      (caret-panel.js#blockInsertTarget/placeBlockNode).
//   3. Seiten-Toolbar ohne Caret im Editor nimmt die zuletzt gesehene Stelle,
//      nicht den Anfang (panel-methods.js#_editRangeForInsert).
//   4. Backspace am Anfang einer Unterlisten-Zeile löscht kein Bild darüber
//      (shared/block-edge.js#caretEdge zählt Text vor der Unterliste).
//   5. Auswahl bis an den Anfang des Folgeblocks zieht ihn nicht herein
//      (line-merge.js#deleteRangeClean).
//   6. Zitat ohne `<p>` (Import-Markup) mit Quellen-Zeiger: Doppel-Enter
//      verlässt es (keydown-enter.js#_kbQuoteEnter); einfaches Enter: siehe
//      notebook-boundary-review.spec.js.
//   7. Einfügen: editor-interne Kopie behält Abbildung/Diagramm/Checkbox,
//      Google-Docs- und Word-Markup wird Auszeichnung bzw. Liste, mehrere
//      Zeilen in Legende/Checkbox-/Verlaufszeile je nach Ziel
//      (shared/paste.js, utils/html.js#sanitizePasteHtml, edit/input.js).
//   8. Struktur-Taste und das danach Getippte sind getrennte Undo-Schritte
//      (toolbar/_shared.js#historyStep).
//   9. Kürzel bei offenem Slash-Menü schliessen es (toolbar/keydown.js).

const { test, expect } = require('../e2e/_helpers/fixtures');
const {
  EDIT_SEL, enterNotebookEdit, seedCaret: seed, selectRange: range, paste, readHtml, expectNoStyle,
} = require('./_helpers/notebook');

const PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

async function placeTable(page) {
  return page.evaluate(async (s) => {
    const m = await import('/js/editor/notebook/toolbar/caret-panel.js');
    const editEl = document.querySelector(s);
    const tgt = m.blockInsertTarget(editEl, document.getSelection().getRangeAt(0));
    const t = document.createElement('table');
    t.innerHTML = '<tbody><tr><td>x</td></tr></tbody>';
    m.placeBlockNode(editEl, t, tgt);
  }, EDIT_SEL);
}

// Vergleichs-HTML ohne contenteditable-Flags und GIF-URIs.
const STRIP = { strip: ['contenteditable', 'px'] };

test.describe('Notebook — Einfügeort und verschachtelte Grenzen', () => {
  test('Trennlinie landet nie in Liste, Verlauf oder Abbildung', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<ul><li>Eins</li><li>Zwei</li></ul>', 'li', 'end');
    await page.keyboard.press(`${MOD}+Shift+h`);
    expect(await readHtml(page, STRIP)).toBe('<ul><li>Eins</li><li>Zwei</li></ul><hr><p><br></p>');
    await seed(page, '<div class="msg-thread"><p class="msg-in">Hallo</p><p class="msg-in"><br></p></div>', '.msg-in + p', 'start');
    await page.keyboard.press(`${MOD}+Shift+h`);
    expect(await readHtml(page, STRIP)).toBe('<div class="msg-thread"><p class="msg-in">Hallo</p></div><hr><p><br></p>');
    await seed(page, `<figure><img src="${PX}" alt=""><figcaption>Leg</figcaption></figure><p>B</p>`, 'figcaption', 'end');
    await page.keyboard.press(`${MOD}+Shift+h`);
    expect(await readHtml(page, STRIP)).toBe('<figure><img src="PX" alt=""><figcaption>Leg</figcaption></figure><hr><p><br></p><p>B</p>');
    await expectNoStyle(page, 'Trennlinie');
  });

  test('Block aus Zitat-/Verlaufszeile und Legende landet dahinter', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<div class="msg-thread"><p class="msg-in">Hi</p><p class="msg-in"><br></p></div><p>N</p>', '.msg-in + p', 'start');
    await placeTable(page);
    expect(await readHtml(page, STRIP)).toBe('<div class="msg-thread"><p class="msg-in">Hi</p></div><table><tbody><tr><td>x</td></tr></tbody></table><p>N</p>');
    await seed(page, '<blockquote data-src="1"><p>Z</p><p><br></p></blockquote>', 'blockquote p + p', 'start');
    await placeTable(page);
    expect(await readHtml(page, STRIP)).toBe('<blockquote data-src="1"><p>Z</p></blockquote><table><tbody><tr><td>x</td></tr></tbody></table>');
    await seed(page, `<figure><img src="${PX}" alt=""><figcaption>Leg</figcaption></figure><p>B</p>`, 'figcaption', 'end');
    await placeTable(page);
    expect(await readHtml(page, STRIP)).toBe('<figure><img src="PX" alt=""><figcaption>Leg</figcaption></figure><table><tbody><tr><td>x</td></tr></tbody></table><p>B</p>');
  });

  test('Inzwischen beschriebener Ziel-Absatz wird nicht ersetzt', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p>A</p><p><br></p>', 'p + p', 'start');
    const out = await page.evaluate(async (s) => {
      const m = await import('/js/editor/notebook/toolbar/caret-panel.js');
      const editEl = document.querySelector(s);
      const tgt = m.blockInsertTarget(editEl, document.getSelection().getRangeAt(0));
      tgt.replace.textContent = 'getippt';
      const t = document.createElement('table');
      t.innerHTML = '<tbody><tr><td>x</td></tr></tbody>';
      m.placeBlockNode(editEl, t, tgt);
      return editEl.innerHTML.replace(/ data-bid="[^"]*"/g, '');
    }, EDIT_SEL);
    expect(out).toBe('<p>A</p><p>getippt</p><table><tbody><tr><td>x</td></tr></tbody></table>');
  });

  test('Seiten-Toolbar ohne Caret im Editor nimmt die zuletzt gesehene Stelle', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p>Eins</p><p>Zwei</p><p>Drei</p>', 'p + p', 'end');
    await page.waitForTimeout(100); // selectionchange merkt die Stelle
    await page.evaluate(() => {
      const o = document.createElement('div');
      o.textContent = 'aussen';
      document.body.appendChild(o);
      const r = document.createRange();
      r.selectNodeContents(o);
      const g = document.getSelection();
      g.removeAllRanges();
      g.addRange(r);
      document.activeElement?.blur();
    });
    await page.evaluate(() => window.__app.editorInsert('hr'));
    await page.waitForTimeout(100);
    expect(await readHtml(page, STRIP)).toBe('<p>Eins</p><p>Zwei</p><hr><p><br></p><p>Drei</p>');
  });

  test('Unterlisten-Zeile: Backspace löscht kein Bild und keine Linie darüber', async ({ page }) => {
    await enterNotebookEdit(page);
    // Erstes Backspace rückt die erste Unterzeile aus (toolbar/keydown-list.js),
    // das zweite verschmilzt sie mit «A» — keins von beiden greift über die Liste.
    await seed(page, `<figure><img src="${PX}" alt=""><figcaption>L</figcaption></figure><ul><li>A<ul><li>A1</li></ul></li></ul>`, 'li li', 'start');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page, STRIP)).toBe('<figure><img src="PX" alt=""><figcaption>L</figcaption></figure><ul><li>A</li><li>A1</li></ul>');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page, STRIP)).toBe('<figure><img src="PX" alt=""><figcaption>L</figcaption></figure><ul><li>AA1</li></ul>');
    await seed(page, '<hr><ul><li>A<ul><li>A1</li></ul></li></ul>', 'li li', 'start');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page, STRIP)).toBe('<hr><ul><li>AA1</li></ul>');
  });

  test('Auswahl bis zum Anfang des Folgeblocks zieht ihn nicht herein', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<h2>Titel</h2><p>Absatz</p>', 'h2', 0);
    await range(page, 'h2', 0, 'p', 'el:0');
    await page.keyboard.type('X');
    expect(await readHtml(page, STRIP)).toBe('<h2>X</h2><p>Absatz</p>');
  });

  // Einfaches Enter im Zitat ohne <p> (verliert keinen Text, ein Undo-Schritt):
  // notebook-boundary-review.spec.js.
  test('Zitat ohne <p>: Doppel-Enter verlässt es', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<blockquote data-src="1">Zitattext</blockquote>', 'blockquote', 'end');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('X');
    expect(await readHtml(page, STRIP)).toBe('<blockquote data-src="1"><p>Zitattext</p></blockquote><p>X</p>');
  });

  test('Code-Block in <code>: Doppel-Enter am Ende lässt keine Leerzeile stehen', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<pre><code>a<br>b</code></pre>', 'code', 'end');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    expect(await readHtml(page, STRIP)).toBe('<pre><code>a<br>b</code></pre><p><br></p>');
  });

  test('Einfügen einer editor-internen Kopie behält Abbildung, Diagramm und Checkbox', async ({ page, browserName }) => {
    test.skip(browserName === 'firefox', 'ClipboardEvent traegt in Gecko kein synthetisches DataTransfer');
    await enterNotebookEdit(page);
    const own = `<figure><img src="${PX}" alt="x"><figcaption>Unter</figcaption><p class="figure-credit">Foto: K</p></figure>`
      + '<pre class="mermaid">graph TD</pre>'
      + '<ul class="todo"><li class="todo-item"><input type="checkbox" checked=""><span class="todo-text">T</span></li></ul>';
    await seed(page, '<p>X</p><p><br></p>', 'p + p', 'start');
    await paste(page, { 'text/plain': 'Unter', 'text/html': '<p>Unter</p>', 'text/x-schreibwerkstatt-html': own });
    expect(await readHtml(page, STRIP)).toBe(`<p>X</p>${own.replace(PX, 'PX')}`);
    await expectNoStyle(page, 'interne Kopie');
  });

  test('Einfügen aus Google Docs und Word: Auszeichnung und echte Liste', async ({ page, browserName }) => {
    test.skip(browserName === 'firefox', 'ClipboardEvent traegt in Gecko kein synthetisches DataTransfer');
    await enterNotebookEdit(page);
    await seed(page, '<p>X</p>', 'p', 'end');
    await paste(page, { 'text/html': '<b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr">'
      + '<span style="font-weight:400">Normal </span><span style="font-weight:700">fett</span><span style="font-style:italic">kursiv</span></p></b>' });
    expect(await readHtml(page, STRIP)).toBe('<p>XNormal <strong>fett</strong><em>kursiv</em></p>');
    await seed(page, '<p>X</p><p><br></p>', 'p + p', 'start');
    await paste(page, { 'text/html': "<p class=MsoListParagraphCxSpFirst style='mso-list:l0 level1 lfo1'><![if !supportLists]>"
      + "<span style='mso-list:Ignore'>·<span>&nbsp;&nbsp;</span></span><![endif]>Eins</p>"
      + "<p class=MsoListParagraphCxSpLast style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>·<span>&nbsp;</span></span>Zwei</p>" });
    expect(await readHtml(page, STRIP)).toBe('<p>X</p><ul><li>Eins</li><li>Zwei</li></ul>');
    await expectNoStyle(page, 'Office');
  });

  test('Mehrere Zeilen in Legende, Checkbox- und Verlaufszeile', async ({ page, browserName }) => {
    test.skip(browserName === 'firefox', 'ClipboardEvent traegt in Gecko kein synthetisches DataTransfer');
    await enterNotebookEdit(page);
    const lines = { 'text/plain': 'Eins\nZwei', 'text/html': '<p>Eins</p><p>Zwei</p>' };
    await seed(page, `<figure><img src="${PX}" alt=""><figcaption>Leg</figcaption></figure><p>T</p>`, 'figcaption', 'end');
    await paste(page, lines);
    expect(await readHtml(page, STRIP)).toBe('<figure><img src="PX" alt=""><figcaption>LegEins Zwei</figcaption></figure><p>T</p>');
    await seed(page, '<ul class="todo"><li class="todo-item"><input type="checkbox"><span class="todo-text">A</span></li></ul>', '.todo-text', 'end');
    await paste(page, lines);
    expect(await readHtml(page, STRIP)).toBe('<ul class="todo"><li class="todo-item"><input type="checkbox"><span class="todo-text">AEins</span></li>'
      + '<li class="todo-item"><input type="checkbox"><span class="todo-text">Zwei</span></li></ul>');
    await seed(page, '<div class="msg-thread"><p class="msg-out">Hi</p></div>', '.msg-out', 'end');
    await paste(page, lines);
    expect(await readHtml(page, STRIP)).toBe('<div class="msg-thread"><p class="msg-out">HiEins</p><p class="msg-out">Zwei</p></div>');
    await expectNoStyle(page, 'Zeilen einfügen');
  });

  test('Struktur-Taste und danach Getipptes sind getrennte Undo-Schritte', async ({ page }) => {
    await enterNotebookEdit(page);
    const brot = '<ul class="todo"><li class="todo-item"><input type="checkbox"><span class="todo-text">Brot</span></li>';
    await seed(page, `${brot}</ul>`, '.todo-text', 'end');
    await page.waitForTimeout(700);
    await page.keyboard.press('Enter');
    await page.keyboard.type('Milch');
    await page.keyboard.press(`${MOD}+z`);
    expect(await readHtml(page, STRIP)).toBe(`${brot}<li class="todo-item"><input type="checkbox"><span class="todo-text"><br></span></li></ul>`);
  });

  test('Kürzel bei offenem Slash-Menü schliesst es', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p>A</p><p><br></p>', 'p + p', 'start');
    await page.keyboard.type('/');
    const menu = page.locator('.edit-slash-menu');
    await expect(menu).toBeVisible();
    await page.keyboard.press(`${MOD}+b`);
    await expect(menu).toBeHidden();
  });
});
