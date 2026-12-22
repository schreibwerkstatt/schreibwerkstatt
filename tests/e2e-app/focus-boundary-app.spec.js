// Löschen, Mergen und Einfügen an Blockgrenzen im FOCUS-Editor (Fokusmodus der
// SPA), gegen die ECHTE App. Dieselben Grenz-Handler wie im Notebook
// (notebook/toolbar/keydown-delete.js laufen auch im Fokusmodus,
// shared/block-edge.js, edit/input.js#_onEditPaste); Notebook-Seite:
// notebook-boundary-review.spec.js.
//
// Geprüft:
//   1. Backspace in einer Zitatzeile hinter einer Liste verliert die Liste nicht.
//   2. Backspace hinter einem Zitat, das mit einer Liste endet, hängt an deren
//      letzte Zeile (nicht an die Zeile vor der Liste).
//   3. Delete im leeren Absatz vor einem Zitat zieht dessen Zeile nicht heraus.
//   4. Einfügen über eine Auswahl über eine Blockgrenze: kein Inline-`style`.
//   5. Leerer Absatz zwischen Trennlinie und Tabelle: Caret landet nie in der
//      Trennlinie (shared/block-edge.js#protectNeighbour).
//   6. Merge an einen Empfänger mit abschliessendem `<br>` setzt keine
//      Leerzeile (shared/block-edge.js#mergeBlocksManually).
//   7. Wrapper-Ränder wie im Notebook (notebook-wrapper-edges.spec.js):
//      Checkbox-Liste im Zitat mergt nie über den Zitatrand, Delete vor einem
//      folgenden Wrapper holt dessen erste Zeile, tieferes Import-Markup fällt
//      nie in den nativen Merge, ein Code-Block mit `\n` behält beim Verlassen
//      seine Zeilen; ein im Fokusmodus ausgeblendetes Bild im Absatz zählt am
//      Absatzende nicht als Inhalt (shared/dom-block.js#caretAtBlockEnd).

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const NB = '#editor-card .page-content-view--editing';
const FO = '.focus-editor__content';
const TABLE = '<table contenteditable="false"><tbody><tr><td>x</td></tr></tbody></table>';

// Wie focus-blocks-app.spec.js: zweiter Seed-Abschnitt, Inhalt in den
// Notebook-Edit, dann über den echten Mirror in den Fokusmodus.
async function openFocus(page, html) {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[1]); });
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector(NB, { timeout: 15000 });
  await page.evaluate(({ NB, html }) => { document.querySelector(NB).innerHTML = html; }, { NB, html });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('editor:focus:enter')));
  await page.waitForFunction(() => window.Alpine.$data(document.querySelector('.focus-editor'))?._focusState === 'active',
    null, { timeout: 15000 });
  await page.waitForTimeout(200);
}

// Inhalt im Fokus-Container neu setzen (gleiche Sitzung), Caret an
// Anfang/Ende des `idx`-ten Treffers von `css`.
async function seed(page, html, css, idx, pos) {
  await page.evaluate(({ FO, html, css, idx, pos }) => {
    const c = document.querySelector(FO);
    if (html != null) c.innerHTML = html;
    const el = c.querySelectorAll(css)[idx];
    c.focus({ preventScroll: true });
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(pos === 'start');
    const s = document.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }, { FO, html, css, idx, pos });
  await page.waitForTimeout(100);
}

function readHtml(page) {
  return page.evaluate((FO) => {
    const c = document.querySelector(FO).cloneNode(true);
    c.querySelectorAll('[class*="focus-paragraph"]').forEach((el) => {
      [...el.classList].filter((k) => k.startsWith('focus-paragraph')).forEach((k) => el.classList.remove(k));
      if (!el.classList.length) el.removeAttribute('class');
    });
    return c.innerHTML.replace(/ data-bid="[^"]*"/g, '').replace(/ contenteditable="false"/g, '').replace(/<p><br><\/p>$/, '');
  }, FO);
}

const styled = (page) => page.evaluate((FO) => document.querySelector(FO).querySelectorAll('[style]').length, FO);
const caretTag = (page) => page.evaluate(() => {
  const n = document.getSelection().getRangeAt(0).startContainer;
  return (n.nodeType === 3 ? n.parentNode : n).tagName;
});

test.describe('Focus — Grenzen an Zitat und Liste', () => {
  test('Backspace in einer Zitatzeile hinter einer Liste verliert die Liste nicht', async ({ page }) => {
    await openFocus(page, '<p>V</p>');
    await seed(page, '<blockquote><ul><li>b</li></ul><p>a</p></blockquote><p>N</p>', 'blockquote p', 0, 'start');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page)).toBe('<blockquote><ul><li>ba</li></ul></blockquote><p>N</p>');
    expect(await styled(page)).toBe(0);
  });

  test('Backspace hinter einem Zitat mit Liste am Ende hängt an deren letzte Zeile', async ({ page }) => {
    await openFocus(page, '<p>V</p>');
    await seed(page, '<blockquote><p>a</p><ul><li>b</li></ul></blockquote><p>c</p>', ':scope > p', 0, 'start');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page)).toBe('<blockquote><p>a</p><ul><li>bc</li></ul></blockquote>');
    expect(await styled(page)).toBe(0);
  });

  test('Delete im leeren Absatz vor einem Zitat zieht nichts heraus', async ({ page }) => {
    await openFocus(page, '<p>V</p>');
    await seed(page, '<p><br></p><blockquote><p>a</p></blockquote><p>N</p>', ':scope > p', 0, 'start');
    await page.keyboard.press('Delete');
    await page.keyboard.type('X');
    expect(await readHtml(page)).toBe('<blockquote><p>Xa</p></blockquote><p>N</p>');
  });
});

test.describe('Focus — Einfügen und Nachbarn', () => {
  test('Einfügen über Absatz ↔ Zitat backt kein Inline-style ein', async ({ page, browserName }) => {
    test.skip(browserName === 'firefox', 'ClipboardEvent traegt in Gecko kein synthetisches DataTransfer');
    await openFocus(page, '<p>V</p>');
    await seed(page, '<p>Vorher</p><blockquote><p>Zitat</p></blockquote><p>N</p>', ':scope > p', 0, 'start');
    await page.evaluate((FO) => {
      const c = document.querySelector(FO);
      const r = document.createRange();
      r.setStart(c.querySelector('p').firstChild, 3);
      r.setEnd(c.querySelector('blockquote p').firstChild, 2);
      const s = document.getSelection();
      s.removeAllRanges();
      s.addRange(r);
      const dt = new DataTransfer();
      dt.setData('text/plain', 'X');
      c.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, FO);
    expect(await readHtml(page)).toBe('<p>VorXtat</p><p>N</p>');
    expect(await styled(page)).toBe(0);
  });

  test('Leerer Absatz zwischen Trennlinie und Tabelle: Caret nie in der Trennlinie', async ({ page }) => {
    await openFocus(page, '<p>V</p>');
    await seed(page, `<p>A</p><hr><p><br></p>${TABLE}<p>N</p>`, ':scope > p', 1, 'start');
    await page.keyboard.press('Delete');
    expect(await caretTag(page)).toBe('P');
    expect(await readHtml(page)).toBe(`<p>A</p><hr><p><br></p>${TABLE.replace(' contenteditable="false"', '')}<p>N</p>`);
  });

  test('Empfänger mit abschliessendem <br>: keine Leerzeile nach dem Merge', async ({ page }) => {
    await openFocus(page, '<p>V</p>');
    await seed(page, '<p>a<br></p><p>b</p><p>N</p>', ':scope > p', 1, 'start');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page)).toBe('<p>ab</p><p>N</p>');
  });
});

test.describe('Focus — Wrapper-Ränder', () => {
  const todo = (t) => `<li class="todo-item"><input type="checkbox"><span class="todo-text">${t}</span></li>`;
  const PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  // [Name, HTML, Caret-Ziel, Caret-Lage (start|end|Textoffset), Taste, erwartet bzw. Prüffunktion]
  const CASES = [
    ['Checkbox-Liste im Zitat: letzte Zeile holt den Absatz im Zitat',
      `<blockquote><ul class="todo">${todo('a')}</ul><p>b</p></blockquote><p>c</p>`, '.todo-text', 'end', 'Delete',
      `<blockquote><ul class="todo">${todo('ab')}</ul></blockquote><p>c</p>`],
    ['Zitat vor Liste: erste Listenzeile wandert herein',
      '<blockquote><p>a</p></blockquote><ul><li>b</li><li>c</li></ul><p>N</p>', 'blockquote p', 'end', 'Delete',
      '<blockquote><p>ab</p></blockquote><ul><li>c</li></ul><p>N</p>'],
    ['Zitat im Zitat: Backspace am Anfang verlässt beide',
      '<p>t</p><blockquote><blockquote><p>x</p></blockquote></blockquote><p>N</p>', 'blockquote blockquote p', 'start', 'Backspace',
      '<p>t</p><p>x</p><p>N</p>'],
    ['Code-Block mit \\n: Backspace am Anfang erhält die Zeilen',
      '<p>V</p><pre>a\nb</pre><p>N</p>', 'pre', 'start', 'Backspace',
      '<p>V</p><p>a<br>b</p><p>N</p>'],
    // Ein Bild ohne <figure> ist im Fokusmodus ausgeblendet: der Caret steht
    // sichtbar am Absatzende, Delete holt den Folgeabsatz — das Bild bleibt.
    ['Delete vor einem ausgeblendeten Bild ist Absatzende, das Bild bleibt',
      `<p>text<img src="${PX}" alt=""></p><p>a</p><p>N</p>`, ':scope > p', 4, 'Delete',
      `<p>text<img src="${PX}" alt="">a</p><p>N</p>`],
  ];

  test('jeder Rand verhält sich wie im Notebook, ohne Inline-style', async ({ page }) => {
    await openFocus(page, '<p>V</p>');
    for (const [name, html, css, pos, key, want] of CASES) {
      if (typeof pos === 'number') {
        await seed(page, html, css, 0, 'start');
        await page.evaluate(({ FO, css, pos }) => {
          const r = document.createRange();
          r.setStart(document.querySelector(FO).querySelector(css).firstChild, pos);
          r.collapse(true);
          const s = document.getSelection();
          s.removeAllRanges();
          s.addRange(r);
        }, { FO, css, pos });
      } else {
        await seed(page, html, css, 0, pos);
      }
      await page.keyboard.press(key);
      const got = await readHtml(page);
      // soft: ein roter Fall verdeckt die übrigen nicht.
      if (typeof want === 'function') expect.soft(want(got), `${name}: ${got}`).toBe(true);
      else expect.soft(got, name).toBe(want);
      expect.soft(await styled(page), `${name}: kein Inline-style`).toBe(0);
    }
  });
});
