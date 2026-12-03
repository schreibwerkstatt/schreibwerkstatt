// Löschen, Mergen und Einfügen an Blockgrenzen im NOTEBOOK-Editor, gegen die
// ECHTE App. Schwesterspecs: notebook-insert-delete.spec.js,
// notebook-block-boundaries.spec.js, notebook-todo-delete.spec.js; die
// Fokusmodus-Seite derselben Handler: focus-boundary-app.spec.js.
//
// Geprüft:
//   1. Liste im Zitat geht beim Verlassen des Zitats nicht verloren; Zeilen
//      eines Zitats in Leserichtung inklusive Listen
//      (toolbar/_shared.js#wrapperKids/kidEdgeLine, keydown-delete.js).
//   2. Merge im Zitat über eine Liste hinweg trifft deren Randzeile.
//   3. Leerer Empfänger verschwindet statt den Folgeblock umzuformen
//      (Überschrift, Zitat, Liste, Checkbox-Liste).
//   4. Auswahl bis vor den Text einer Checkbox-Zeile lässt die Checkbox stehen
//      (line-merge.js#deleteRangeClean).
//   5. Einfügen über eine Auswahl über eine Blockgrenze: kein Inline-`style`
//      (edit/input.js#_onEditPaste).
//   6. Checkbox-Zeile neben Alt-Markup ohne `.todo-text`, Caret vor der
//      Checkbox: No-Op statt Sprung bzw. gefressener Checkbox.
//   7. Leerer Block neben Tabelle: Caret landet nie in einer Trennlinie bzw.
//      Abbildung (shared/block-edge.js#protectNeighbour).
//   8. Undo: Enter im Zitat ohne `<p>` und der geschützte Nachbar sind je ein
//      Schritt.
//   9. Merge an einen Empfänger mit abschliessendem `<br>` setzt keine
//      Leerzeile; ¶ einer Listenzeile mit Umbruch und Unterliste steht an deren
//      eigener letzter Zeile.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const EDIT_SEL = '#editor-card .page-content-view--editing';
const PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const TABLE = '<table contenteditable="false"><tbody><tr><td>x</td></tr></tbody></table>';
const todo = (t) => `<li class="todo-item"><input type="checkbox"><span class="todo-text">${t}</span></li>`;

async function enterNotebookEdit(page) {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector(EDIT_SEL, { timeout: 15000 });
  await page.waitForTimeout(300);
}

// Inhalt setzen, Caret an `pos` ('start'|'end'|Zahl = Textoffset|'el:N' =
// Kind-Index im Element) in `target`.
async function seed(page, html, target, pos) {
  await page.evaluate(({ html, target, pos, EDIT_SEL }) => {
    const editEl = document.querySelector(EDIT_SEL);
    editEl.innerHTML = html;
    editEl.focus({ preventScroll: true });
    const el = editEl.querySelector(target);
    const r = document.createRange();
    if (typeof pos === 'number') {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let n; let left = pos;
      while ((n = walker.nextNode())) {
        if (left <= n.data.length) { r.setStart(n, left); break; }
        left -= n.data.length;
      }
      r.collapse(true);
    } else if (typeof pos === 'string' && pos.startsWith('el:')) {
      r.setStart(el, Number(pos.slice(3)));
      r.collapse(true);
    } else {
      r.selectNodeContents(el);
      r.collapse(pos === 'start');
    }
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, { html, target, pos, EDIT_SEL });
}

// Auswahl zwischen zwei Punkten; Offset als Zahl = im ersten Textknoten von
// `sel`, als 'el:N' = Kind-Index im Element selbst.
async function range(page, sc, so, ec, eo) {
  await page.evaluate(({ sc, so, ec, eo, s }) => {
    const ed = document.querySelector(s);
    const pt = (sel, o) => {
      const el = ed.querySelector(sel);
      return typeof o === 'string' ? [el, Number(o.slice(3))] : [el.firstChild, o];
    };
    const r = document.createRange();
    r.setStart(...pt(sc, so));
    r.setEnd(...pt(ec, eo));
    const g = document.getSelection();
    g.removeAllRanges();
    g.addRange(r);
  }, { sc, so, ec, eo, s: EDIT_SEL });
}

const readHtml = (page) => page.evaluate((s) => document.querySelector(s).innerHTML
  .replace(/ data-bid="[^"]*"/g, '')
  .replace(/ contenteditable="false"/g, '')
  .replace(/data:image\/gif;base64,[^"]*/g, 'PX'), EDIT_SEL);

// Tag des Elements, in dem der Caret steht.
const caretTag = (page) => page.evaluate(() => {
  const n = document.getSelection().getRangeAt(0).startContainer;
  return (n.nodeType === 3 ? n.parentNode : n).tagName;
});

async function expectNoStyle(page, label) {
  const n = await page.evaluate((s) => document.querySelector(s).querySelectorAll('[style]').length, EDIT_SEL);
  expect(n, `${label}: kein Inline-style`).toBe(0);
}

async function paste(page, data) {
  await page.evaluate(({ data, s }) => {
    const dt = new DataTransfer();
    for (const [k, v] of Object.entries(data)) dt.setData(k, v);
    document.querySelector(s).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, { data, s: EDIT_SEL });
}

test.describe('Notebook — Zeilen eines Zitats inklusive Listen', () => {
  test('Backspace hinter einer Liste im Zitat verliert die Liste nicht', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<blockquote><ul><li>b</li></ul><p>a</p></blockquote>', 'blockquote p', 'start');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page)).toBe('<blockquote><ul><li>ba</li></ul></blockquote>');
    await seed(page, '<blockquote><p>a</p><ul><li>b</li></ul></blockquote>', 'blockquote p', 'start');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page), 'erste Zeile verlässt das Zitat, die Liste bleibt darin')
      .toBe('<p>a</p><blockquote><ul><li>b</li></ul></blockquote>');
    await expectNoStyle(page, 'Liste im Zitat');
  });

  test('Merge im Zitat über eine Liste trifft deren Randzeile', async ({ page }) => {
    await enterNotebookEdit(page);
    const html = '<blockquote><p>a</p><ul><li>b</li></ul><p>c</p></blockquote>';
    await seed(page, html, 'blockquote p + ul + p', 'start');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page)).toBe('<blockquote><p>a</p><ul><li>bc</li></ul></blockquote>');
    await seed(page, html, 'blockquote p', 'end');
    await page.keyboard.press('Delete');
    expect(await readHtml(page)).toBe('<blockquote><p>ab</p><p>c</p></blockquote>');
    await seed(page, '<blockquote><p>a</p><ul><li>b<ul><li>b1</li></ul></li></ul></blockquote><p>c</p>', 'blockquote p', 'end');
    await page.keyboard.press('Delete');
    expect(await readHtml(page), 'Unterliste bleibt Liste')
      .toBe('<blockquote><p>ab</p><ul><li>b1</li></ul></blockquote><p>c</p>');
    await seed(page, '<blockquote><p>a</p><ul><li>b</li></ul></blockquote><p>c</p>', 'blockquote p', 'end');
    await page.keyboard.press('Delete');
    expect(await readHtml(page), 'Folgeabsatz bleibt hinter dem Zitat')
      .toBe('<blockquote><p>ab</p></blockquote><p>c</p>');
    await expectNoStyle(page, 'Merge über Liste');
  });
});

test.describe('Notebook — leerer Empfänger', () => {
  test('leerer Absatz vor einer Überschrift verschwindet, die Überschrift bleibt', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p><br></p><h2>Titel</h2>', 'h2', 'start');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('X');
    expect(await readHtml(page)).toBe('<h2>XTitel</h2>');
    await seed(page, '<p><br></p><h2>Titel</h2>', 'p', 'start');
    await page.keyboard.press('Delete');
    await page.keyboard.type('X');
    expect(await readHtml(page)).toBe('<h2>XTitel</h2>');
    await expectNoStyle(page, 'leerer Absatz vor Überschrift');
  });

  test('Delete im leeren Absatz vor Zitat, Liste und Checkbox-Liste zieht nichts heraus', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p><br></p><blockquote><p>a</p></blockquote>', 'p', 'start');
    await page.keyboard.press('Delete');
    await page.keyboard.type('X');
    expect(await readHtml(page)).toBe('<blockquote><p>Xa</p></blockquote>');
    await seed(page, '<p><br></p><ul><li>a</li></ul>', 'p', 'start');
    await page.keyboard.press('Delete');
    await page.keyboard.type('X');
    expect(await readHtml(page)).toBe('<ul><li>Xa</li></ul>');
    await seed(page, `<p><br></p><ul class="todo">${todo('a')}</ul>`, 'p', 'start');
    await page.keyboard.press('Delete');
    expect(await readHtml(page), 'Checkbox bleibt').toBe(`<ul class="todo">${todo('a')}</ul>`);
    await expectNoStyle(page, 'leerer Absatz vor Wrapper');
  });
});

test.describe('Notebook — Checkbox ist Struktur', () => {
  test('Auswahl bis vor den Text einer Checkbox-Zeile lässt die Checkbox stehen', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, `<p>Vorher</p><ul class="todo">${todo('Zwei')}</ul>`, 'p', 0);
    await range(page, 'p', 3, '.todo-text', 0);
    await page.keyboard.press('Backspace');
    expect(await readHtml(page)).toBe(`<p>Vor</p><ul class="todo">${todo('Zwei')}</ul>`);
  });

  test('Nachbarzeile ohne .todo-text: Backspace und Delete sind No-Op', async ({ page }) => {
    await enterNotebookEdit(page);
    const back = `<ul class="todo"><li>alt</li>${todo('Neu')}</ul>`;
    await seed(page, back, '.todo-text', 'start');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page)).toBe(back);
    const fwd = `<ul class="todo">${todo('Neu')}<li>alt</li></ul><p>N</p>`;
    await seed(page, fwd, '.todo-text', 'end');
    await page.keyboard.press('Delete');
    expect(await readHtml(page)).toBe(fwd);
  });

  test('Delete mit Caret vor der Checkbox frisst sie nicht', async ({ page }) => {
    await enterNotebookEdit(page);
    const html = `<ul class="todo">${todo('Eins')}</ul><p>N</p>`;
    await seed(page, html, 'li', 'el:0');
    await page.keyboard.press('Delete');
    expect(await readHtml(page)).toBe(html);
  });
});

test.describe('Notebook — Einfügen über eine Blockgrenze', () => {
  test('Einfügen über Absatz ↔ Zitat backt kein Inline-style ein', async ({ page, browserName }) => {
    test.skip(browserName === 'firefox', 'ClipboardEvent traegt in Gecko kein synthetisches DataTransfer');
    await enterNotebookEdit(page);
    const html = '<p>Vorher</p><blockquote><p>Zitat</p></blockquote>';
    await seed(page, html, 'p', 0);
    await range(page, 'p', 3, 'blockquote p', 2);
    await paste(page, { 'text/plain': 'X', 'text/html': '<b>X</b>' });
    expect(await readHtml(page)).toBe('<p>Vor<b>X</b>tat</p>');
    await expectNoStyle(page, 'Einfügen html');
    await seed(page, html, 'p', 0);
    await range(page, 'p', 3, 'blockquote p', 2);
    await paste(page, { 'text/plain': 'X' });
    expect(await readHtml(page)).toBe('<p>VorXtat</p>');
    await expectNoStyle(page, 'Einfügen text');
  });
});

test.describe('Notebook — geschützter Nachbar', () => {
  test('leerer Absatz zwischen Tabelle und Trennlinie bzw. Abbildung bleibt stehen', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, `<hr><p><br></p>${TABLE}<p>N</p>`, 'p', 'start');
    await page.keyboard.press('Delete');
    expect(await readHtml(page)).toBe(`<hr><p><br></p>${TABLE.replace(' contenteditable="false"', '')}<p>N</p>`);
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
    expect(await readHtml(page)).toBe(`${TABLE.replace(' contenteditable="false"', '')}<p>B</p>`);
    await page.keyboard.press(`${MOD}+z`);
    expect(await readHtml(page)).toBe(html.replace(' contenteditable="false"', ''));
  });
});

test.describe('Notebook — Undo und Merge-Details', () => {
  test('Enter im Zitat ohne <p> ist ein Undo-Schritt', async ({ page }) => {
    await enterNotebookEdit(page);
    const html = '<blockquote>Zitattext<p><br></p></blockquote>';
    await seed(page, html, 'blockquote p', 'start');
    await page.waitForTimeout(700);
    await page.keyboard.press('Enter');
    expect(await readHtml(page)).toBe('<blockquote><p>Zitattext</p></blockquote><p><br></p>');
    await page.keyboard.press(`${MOD}+z`);
    expect(await readHtml(page)).toBe(html);
  });

  test('Empfänger mit abschliessendem <br>: keine Leerzeile nach dem Merge', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p>a<br></p><p>b<br>c</p>', 'p + p', 'start');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page)).toBe('<p>ab<br>c</p>');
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
