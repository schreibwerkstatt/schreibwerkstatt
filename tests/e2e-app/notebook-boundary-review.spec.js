// Löschen, Mergen und Einfügen an Blockgrenzen im NOTEBOOK-Editor, gegen die
// ECHTE App. Schwesterspecs: notebook-insert-delete.spec.js,
// notebook-block-boundaries.spec.js, notebook-todo-delete.spec.js; die
// Fokusmodus-Seite derselben Handler: focus-boundary-app.spec.js.
//
// Geprüft:
//   1. Liste als Rand eines Zitats: Backspace/Delete daneben treffen deren
//      Randzeile, die Liste geht beim Verlassen des Zitats nicht verloren, und
//      am Rand des Zitats wird nichts hinausgemergt — Zeilen eines Zitats in
//      Leserichtung inklusive Listen (toolbar/_shared.js#wrapperKids/
//      kidEdgeLine, keydown-delete.js).
//   2. Leerer Empfänger verschwindet statt den Folgeblock umzuformen
//      (Überschrift, Zitat, Liste; Checkbox-Liste: notebook-todo-delete.spec.js).
//   3. Löschen, Überschreiben, Ausschneiden, Enter/Shift+Enter und Einfügen
//      über eine Auswahl Absatz ↔ Zitat sowie Merge Überschrift ↔ Absatz:
//      kein Inline-`style` (toolbar/keydown-delete.js#_kbCollapseForInsert,
//      edit/input.js#_onEditPaste).
//   4. Leerer Block neben Tabelle: Caret landet nie in einer Trennlinie bzw.
//      Abbildung (shared/block-edge.js#protectNeighbour).
//   5. Undo: Enter im Zitat ohne `<p>` und der geschützte Nachbar sind je ein
//      Schritt.
//   6. Merge an einen Empfänger mit abschliessendem `<br>` setzt keine
//      Leerzeile; ¶ einer Listenzeile mit Umbruch und Unterliste steht an deren
//      eigener letzter Zeile.

const { test, expect } = require('../e2e/_helpers/fixtures');
const {
  EDIT_SEL, enterNotebookEdit, seedCaret: seed, selectRange: range, paste, readHtml, expectNoStyle, caretTag,
} = require('./_helpers/notebook');

const PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const TABLE = '<table contenteditable="false"><tbody><tr><td>x</td></tr></tbody></table>';

// Vergleichs-HTML ohne contenteditable-Flags und GIF-URIs.
const STRIP = { strip: ['contenteditable', 'px'] };

test.describe('Notebook — Zeilen eines Zitats inklusive Listen', () => {
  // Liste im Zitat: Backspace/Delete treffen deren Randzeile statt des
  // Browser-Merges. [Name, HTML, Caret-Ziel, Caret-Lage, Taste, erwartet]
  const CASES = [
    ['Backspace hinter einer Liste im Zitat verliert die Liste nicht',
      '<blockquote><ul><li>b</li></ul><p>a</p></blockquote>', 'blockquote p', 'start', 'Backspace',
      '<blockquote><ul><li>ba</li></ul></blockquote>'],
    ['erste Zeile verlässt das Zitat, die Liste bleibt darin',
      '<blockquote><p>a</p><ul><li>b</li></ul></blockquote>', 'blockquote p', 'start', 'Backspace',
      '<p>a</p><blockquote><ul><li>b</li></ul></blockquote>'],
    ['Backspace nach der Liste im Zitat hängt an deren letzte Zeile',
      '<blockquote><p>a</p><ul><li>b</li></ul><p>c</p></blockquote>', 'blockquote p + ul + p', 'start', 'Backspace',
      '<blockquote><p>a</p><ul><li>bc</li></ul></blockquote>'],
    ['Delete vor der Liste im Zitat holt deren erste Zeile',
      '<blockquote><p>a</p><ul><li>b</li></ul><p>c</p></blockquote>', 'blockquote p', 'end', 'Delete',
      '<blockquote><p>ab</p><p>c</p></blockquote>'],
    ['Unterliste bleibt Liste',
      '<blockquote><p>a</p><ul><li>b<ul><li>b1</li></ul></li></ul></blockquote><p>c</p>', 'blockquote p', 'end', 'Delete',
      '<blockquote><p>ab</p><ul><li>b1</li></ul></blockquote><p>c</p>'],
    ['Folgeabsatz bleibt hinter dem Zitat',
      '<blockquote><p>a</p><ul><li>b</li></ul></blockquote><p>c</p>', 'blockquote p', 'end', 'Delete',
      '<blockquote><p>ab</p></blockquote><p>c</p>'],
    ['Absatz hinter dem Zitat hängt an die letzte Listenzeile',
      '<blockquote><p>a</p><ul><li>b</li></ul></blockquote><p>c</p>', 'blockquote + p', 'start', 'Backspace',
      '<blockquote><p>a</p><ul><li>bc</li></ul></blockquote>'],
    ['Absatz vor dem Zitat holt dessen erste Listenzeile',
      '<p>c</p><blockquote><ul><li>b</li></ul><p>a</p></blockquote>', 'p', 'end', 'Delete',
      '<p>cb</p><blockquote><p>a</p></blockquote>'],
    ['Zeilen der Liste im Zitat verschmelzen',
      '<blockquote><ul><li>a</li><li>b</li></ul></blockquote>', 'li + li', 'start', 'Backspace',
      '<blockquote><ul><li>ab</li></ul></blockquote>'],
    ['am Rand des Zitats kein Merge hinaus',
      '<blockquote><ul><li>b</li></ul></blockquote><p>Y</p>', 'blockquote li', 'end', 'Delete',
      '<blockquote><ul><li>b</li></ul></blockquote><p>Y</p>'],
  ];

  test('Liste im Zitat: Randzeilen statt Browser-Merge', async ({ page }) => {
    await enterNotebookEdit(page);
    for (const [name, html, target, pos, key, want] of CASES) {
      await seed(page, html, target, pos);
      await page.keyboard.press(key);
      expect(await readHtml(page, STRIP), name).toBe(want);
      await expectNoStyle(page, name);
    }
  });
});

test.describe('Notebook — leerer Empfänger', () => {
  test('leerer Absatz vor einer Überschrift verschwindet, die Überschrift bleibt', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p><br></p><h2>Titel</h2>', 'h2', 'start');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('X');
    expect(await readHtml(page, STRIP)).toBe('<h2>XTitel</h2>');
    await seed(page, '<p><br></p><h2>Titel</h2>', 'p', 'start');
    await page.keyboard.press('Delete');
    await page.keyboard.type('X');
    expect(await readHtml(page, STRIP)).toBe('<h2>XTitel</h2>');
    await expectNoStyle(page, 'leerer Absatz vor Überschrift');
  });

  test('Delete im leeren Absatz vor Zitat und Liste zieht nichts heraus', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p><br></p><blockquote><p>a</p></blockquote>', 'p', 'start');
    await page.keyboard.press('Delete');
    await page.keyboard.type('X');
    expect(await readHtml(page, STRIP)).toBe('<blockquote><p>Xa</p></blockquote>');
    await seed(page, '<p><br></p><ul><li>a</li></ul>', 'p', 'start');
    await page.keyboard.press('Delete');
    await page.keyboard.type('X');
    expect(await readHtml(page, STRIP)).toBe('<ul><li>Xa</li></ul>');
    await expectNoStyle(page, 'leerer Absatz vor Wrapper');
  });
});

test.describe('Notebook — kein Inline-style über Blockgrenzen', () => {
  const QUOTE = '<p>Vorher</p><blockquote><p>Zitat</p></blockquote>';
  const press = (key) => (page) => page.keyboard.press(key);
  // Auswahl «Vor|her» bis «Zi|tat» über die Grenze Absatz ↔ Zitat, bzw. Caret
  // an der Grenze Überschrift ↔ Absatz. `paste`: in Gecko traegt ein
  // ClipboardEvent kein synthetisches DataTransfer, dort entfaellt die Zeile.
  const CASES = [
    { name: 'Auswahl + Backspace', html: QUOTE, act: press('Backspace'), want: '<p>Vortat</p>' },
    { name: 'Auswahl überschreiben', html: QUOTE, act: (page) => page.keyboard.type('x'), want: '<p>Vorxtat</p>' },
    { name: 'Auswahl ausschneiden', html: QUOTE, act: press(`${MOD}+x`), want: '<p>Vortat</p>' },
    { name: 'Enter über Auswahl', html: QUOTE, act: press('Enter'), want: '<p>Vor</p><p>tat</p>' },
    { name: 'Shift+Enter über Auswahl', html: QUOTE, act: press('Shift+Enter'), want: '<p>Vor<br>tat</p>' },
    { name: 'Einfügen html', html: QUOTE, paste: true,
      act: (page) => paste(page, { 'text/plain': 'X', 'text/html': '<b>X</b>' }), want: '<p>Vor<b>X</b>tat</p>' },
    { name: 'Einfügen text', html: QUOTE, paste: true,
      act: (page) => paste(page, { 'text/plain': 'X' }), want: '<p>VorXtat</p>' },
    { name: 'Überschrift ← Absatz (Backspace)', html: '<h2>Titel</h2><p>Text</p>', caret: ['p', 'start'],
      act: press('Backspace'), want: '<h2>TitelText</h2>' },
    { name: 'Absatz ← Überschrift (Delete)', html: '<p>Text</p><h2>Titel</h2>', caret: ['p', 'end'],
      act: press('Delete'), want: '<p>TextTitel</p>' },
  ];

  test('Auswahl Absatz ↔ Zitat und Merge Überschrift ↔ Absatz', async ({ page, browserName }) => {
    await enterNotebookEdit(page);
    for (const c of CASES) {
      if (c.paste && browserName === 'firefox') continue;
      if (c.caret) {
        await seed(page, c.html, ...c.caret);
      } else {
        await seed(page, c.html, 'p', 0);
        await range(page, 'p', 3, 'blockquote p', 2);
      }
      await c.act(page);
      expect(await readHtml(page, STRIP), c.name).toBe(c.want);
      await expectNoStyle(page, c.name);
    }
  });
});

test.describe('Notebook — geschützter Nachbar', () => {
  test('leerer Absatz zwischen Tabelle und Trennlinie bzw. Abbildung bleibt stehen', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, `<hr><p><br></p>${TABLE}<p>N</p>`, 'p', 'start');
    await page.keyboard.press('Delete');
    expect(await readHtml(page, STRIP)).toBe(`<hr><p><br></p>${TABLE.replace(' contenteditable="false"', '')}<p>N</p>`);
    expect(await caretTag(page)).toBe('P');
    const fig = `<figure><img src="${PX}" alt=""><figcaption>L</figcaption></figure>`;
    await seed(page, `${TABLE}<p><br></p>${fig}`, 'p', 'start');
    await page.keyboard.press('Backspace');
    expect(await caretTag(page), 'Caret nicht am Ende der Abbildung').toBe('P');
  });

  test('leerer Absatz neben Tabelle entfernen ist ein Undo-Schritt', async ({ page }) => {
    await enterNotebookEdit(page);
    const html = `${TABLE}<p><br></p><p>B</p>`;
    await seed(page, html, 'p', 'start');
    await page.waitForTimeout(700);
    await page.keyboard.press('Backspace');
    expect(await readHtml(page, STRIP)).toBe(`${TABLE.replace(' contenteditable="false"', '')}<p>B</p>`);
    await page.keyboard.press(`${MOD}+z`);
    expect(await readHtml(page, STRIP)).toBe(html.replace(' contenteditable="false"', ''));
  });
});

test.describe('Notebook — Undo und Merge-Details', () => {
  test('Enter im Zitat ohne <p> ist ein Undo-Schritt', async ({ page }) => {
    await enterNotebookEdit(page);
    const html = '<blockquote>Zitattext<p><br></p></blockquote>';
    await seed(page, html, 'blockquote p', 'start');
    await page.waitForTimeout(700);
    await page.keyboard.press('Enter');
    expect(await readHtml(page, STRIP)).toBe('<blockquote><p>Zitattext</p></blockquote><p><br></p>');
    await page.keyboard.press(`${MOD}+z`);
    expect(await readHtml(page, STRIP)).toBe(html);
  });

  test('Empfänger mit abschliessendem <br>: keine Leerzeile nach dem Merge', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p>a<br></p><p>b<br>c</p>', 'p + p', 'start');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page, STRIP)).toBe('<p>ab<br>c</p>');
  });

  test('¶ einer Listenzeile mit Umbruch und Unterliste steht an deren letzter Zeile', async ({ page }) => {
    await enterNotebookEdit(page);
    const pos = await page.evaluate((s) => {
      const root = document.querySelector(s);
      root.innerHTML = '<ul><li>a<br>b<ul><li>c</li><li>d</li></ul></li></ul>';
      window.__app.pageEditorShowMarks = false;
      window.__notebookCard.togglePageEditorShowMarks();
      window.__notebookCard._renderFormatMarks();
      const li = root.querySelector('li');
      const r = document.createRange();
      r.setStart(li.childNodes[2], 0);
      r.setEnd(li.childNodes[2], 1);
      const b = r.getBoundingClientRect();
      const marks = [...root.parentElement.querySelectorAll('.page-editor-marks-layer .format-mark--pilcrow')];
      const layer = root.parentElement.querySelector('.page-editor-marks-layer').getBoundingClientRect();
      const rootRect = root.getBoundingClientRect();
      return { bTop: b.top - rootRect.top, tops: marks.map((m) => parseFloat(m.style.top)), layerOff: layer.top - rootRect.top };
    }, EDIT_SEL);
    expect(pos.tops.length).toBe(1);
    expect(Math.abs(pos.tops[0] - pos.bTop), JSON.stringify(pos)).toBeLessThan(4);
  });
});
