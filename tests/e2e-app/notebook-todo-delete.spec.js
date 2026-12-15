// Backspace/Delete in Checkbox-Listen (`ul.todo`) im NOTEBOOK-Editor, gegen die
// ECHTE App.
//
// WARUM DIESE SCHICHT: Testgegenstand ist genau das Ersetzen des nativen
// contenteditable-Löschverhaltens. Ein Fixture-Harness (linkedom/jsdom) hat
// keinen Editing-Default — dort wäre jeder nicht abgefangene Tastendruck
// automatisch ein No-Op und die Regression unsichtbar. Nur ein echter Browser
// zeigt, dass Chromium die `<input>`-Checkbox wie ein Textzeichen behandelt.
//
// Geprüfte Invarianten (public/js/editor/notebook/toolbar/keydown.js,
// `_kbTodoDelete` + Helfer):
//   1. Die Checkbox ist Struktur, nie Löschziel — es gibt keinen Zustand, in
//      dem ein `li.todo-item` ohne `<input type=checkbox>` zurückbleibt.
//   2. Ein Tastendruck bewirkt genau einen Schritt (kein toter erster Druck).
//   3. Backspace am Anfang der ersten Zeile verlässt die Liste (Absatz davor).
//   4. Zeilen-Merge erhält den `checked`-Zustand der bleibenden Zeile.
//   5. Über die Listengrenze hinweg entsteht kein Inline-`style`-Attribut
//      (verstösst gegen die „Styles nur in public/css"-Regel) und kein Block
//      verschwindet spurlos. Ein leerer Absatz vor der Liste geht weg, statt
//      ihre erste Zeile herauszuziehen.
//   6. Eine Auswahl, die vor dem Text einer Checkbox-Zeile endet oder vor
//      ihrer Checkbox beginnt, lässt die Checkbox stehen
//      (line-merge.js#deleteRangeClean).
//   7. Nachbarzeile aus Alt-Markup ohne `.todo-text` und Caret vor der
//      Checkbox: Backspace/Delete sind No-Op statt Sprung bzw. gefressener
//      Checkbox.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { enterNotebookEdit, seedCaret, selectRange, readHtml } = require('./_helpers/notebook');

const LIST_TWO = '<p>Vorher</p><ul class="todo">'
  + '<li class="todo-item"><input type="checkbox"><span class="todo-text">Erstens</span></li>'
  + '<li class="todo-item"><input type="checkbox" checked><span class="todo-text">Zweitens</span></li>'
  + '</ul><p>Nachher</p>';
const todo = (t) => `<li class="todo-item"><input type="checkbox"><span class="todo-text">${t}</span></li>`;

// Editor-Inhalt setzen und den Caret an eine definierte Stelle legen.
// `target`: { todo: n } = n-tes `.todo-text`, { p: n } = n-tes Top-Level-<p>.
// `pos`: 'start' | 'end'.
async function seed(page, html, target, pos) {
  await page.evaluate(({ html, target, pos }) => {
    const editEl = document.querySelector('#editor-card .page-content-view--editing');
    editEl.innerHTML = html;
    const el = target.todo !== undefined
      ? editEl.querySelectorAll('.todo-text')[target.todo]
      : editEl.querySelectorAll(':scope > p')[target.p];
    editEl.focus({ preventScroll: true });
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(pos === 'start');
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, { html, target, pos });
}

// Invariante 1 + 5: strukturelle Grundregeln, die in KEINEM Zwischenschritt
// brechen dürfen — unabhängig davon, welcher Fall gerade geprüft wird.
async function expectStructureIntact(page, label) {
  const bad = await page.evaluate(() => {
    const editEl = document.querySelector('#editor-card .page-content-view--editing');
    return {
      naked: editEl.querySelectorAll('li.todo-item:not(:has(input[type=checkbox]))').length,
      styled: editEl.querySelectorAll('[style]').length,
    };
  });
  expect(bad.naked, `${label}: kein todo-item ohne Checkbox`).toBe(0);
  expect(bad.styled, `${label}: kein Inline-style-Attribut`).toBe(0);
}

test.describe('Notebook — Löschen in Checkbox-Listen', () => {
  test('Backspace räumt die leere Zeile in EINEM Druck auf', async ({ page }) => {
    await enterNotebookEdit(page);
    // Zweite Zeile leer (Zustand direkt nach Enter auf einer Todo-Zeile).
    await seed(page, '<p>Vorher</p><ul class="todo">'
      + '<li class="todo-item"><input type="checkbox"><span class="todo-text">Erstens</span></li>'
      + '<li class="todo-item"><input type="checkbox"><span class="todo-text"><br></span></li>'
      + '</ul><p>Nachher</p>', { todo: 1 }, 'start');

    await page.keyboard.press('Backspace');
    await expectStructureIntact(page, 'leere Zeile');
    // Genau ein Schritt: die Zeile ist weg, "Erstens" unangetastet (kein
    // mitgeschleiftes Platzhalter-<br>, das als Leerzeile sichtbar wäre).
    expect(await readHtml(page)).toBe('<p>Vorher</p><ul class="todo">'
      + '<li class="todo-item"><input type="checkbox"><span class="todo-text">Erstens</span></li>'
      + '</ul><p>Nachher</p>');

    // Caret sitzt an der Naht → weiter tippen verlängert "Erstens".
    await page.keyboard.type('!');
    expect(await readHtml(page)).toContain('>Erstens!<');
  });

  test('Backspace in der ersten Zeile verlässt die Liste', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p>Vorher</p><ul class="todo">'
      + '<li class="todo-item"><input type="checkbox"><span class="todo-text">Erstens</span></li>'
      + '</ul><p>Nachher</p>', { todo: 0 }, 'start');

    await page.keyboard.press('Backspace');
    await expectStructureIntact(page, 'erste Zeile');
    // Text bleibt erhalten, Liste ist aufgelöst (war die einzige Zeile).
    expect(await readHtml(page)).toBe('<p>Vorher</p><p>Erstens</p><p>Nachher</p>');
  });

  test('Backspace am Zeilenanfang merged nach oben und erhält checked', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, LIST_TWO, { todo: 1 }, 'start');

    await page.keyboard.press('Backspace');
    await expectStructureIntact(page, 'Merge nach oben');
    // Die BLEIBENDE (erste, ungecheckte) Zeile bestimmt den Zustand.
    expect(await readHtml(page)).toBe('<p>Vorher</p><ul class="todo">'
      + '<li class="todo-item"><input type="checkbox"><span class="todo-text">ErstensZweitens</span></li>'
      + '</ul><p>Nachher</p>');
  });

  test('Delete am Zeilenende zieht die nächste Zeile hoch', async ({ page }) => {
    await enterNotebookEdit(page);
    // Caret am Ende der ersten Zeile: der native Default frisst hier die
    // Checkbox der ZWEITEN Zeile und lässt sie nackt zurück.
    await seed(page, LIST_TWO, { todo: 0 }, 'end');

    await page.keyboard.press('Delete');
    await expectStructureIntact(page, 'Delete nach unten');
    expect(await readHtml(page)).toBe('<p>Vorher</p><ul class="todo">'
      + '<li class="todo-item"><input type="checkbox"><span class="todo-text">ErstensZweitens</span></li>'
      + '</ul><p>Nachher</p>');
  });

  test('Listengrenze: Folgeabsatz wird sauber angehängt, in beide Richtungen', async ({ page }) => {
    await enterNotebookEdit(page);

    // (a) Delete am Ende der LETZTEN Zeile.
    await seed(page, LIST_TWO, { todo: 1 }, 'end');
    await page.keyboard.press('Delete');
    await expectStructureIntact(page, 'Grenze vorwärts');
    expect(await readHtml(page), 'Grenze vorwärts').toBe('<p>Vorher</p><ul class="todo">'
      + '<li class="todo-item"><input type="checkbox"><span class="todo-text">Erstens</span></li>'
      + '<li class="todo-item"><input type="checkbox" checked=""><span class="todo-text">ZweitensNachher</span></li>'
      + '</ul>');

    // (b) Backspace am Anfang des Absatzes NACH der Liste — gleiches Ergebnis.
    await seed(page, LIST_TWO, { p: 1 }, 'start');
    await page.keyboard.press('Backspace');
    await expectStructureIntact(page, 'Grenze rückwärts');
    expect(await readHtml(page), 'Grenze rückwärts').toBe('<p>Vorher</p><ul class="todo">'
      + '<li class="todo-item"><input type="checkbox"><span class="todo-text">Erstens</span></li>'
      + '<li class="todo-item"><input type="checkbox" checked=""><span class="todo-text">ZweitensNachher</span></li>'
      + '</ul>');
  });

  test('Delete am Ende des Absatzes VOR der Liste frisst die Checkbox nicht', async ({ page }) => {
    await enterNotebookEdit(page);
    // Gegenrichtung zur Listengrenze. Der native Default frisst hier die
    // Checkbox der ERSTEN Zeile und lässt sie nackt in der Liste stehen.
    // Mit Text wandert die erste Zeile in den Absatz (dort gibt es keine
    // Checkbox — gleiche Semantik wie beim Verlassen der Liste), der Rest der
    // Liste bleibt intakt; ein leerer Absatz verschwindet, die Zeile bleibt.
    const cases = [
      ['Absatz mit Text', LIST_TWO, 'end', '<p>VorherErstens</p><ul class="todo">'
        + '<li class="todo-item"><input type="checkbox" checked=""><span class="todo-text">Zweitens</span></li>'
        + '</ul><p>Nachher</p>'],
      ['leerer Absatz', `<p><br></p><ul class="todo">${todo('a')}</ul>`, 'start', `<ul class="todo">${todo('a')}</ul>`],
    ];
    for (const [name, html, pos, want] of cases) {
      await seed(page, html, { p: 0 }, pos);
      await page.keyboard.press('Delete');
      await expectStructureIntact(page, name);
      expect(await readHtml(page), name).toBe(want);
    }
  });

  test('mitten im Text bleibt der Browser-Default zuständig', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, LIST_TWO, { todo: 0 }, 'end');

    // Backspace am Zeilenende ist ein reiner Textfall — die Struktur darf sich
    // nicht anfassen lassen (Gegenprobe: der Handler greift nicht zu breit).
    await page.keyboard.press('Backspace');
    await expectStructureIntact(page, 'Textfall');
    expect(await readHtml(page)).toBe('<p>Vorher</p><ul class="todo">'
      + '<li class="todo-item"><input type="checkbox"><span class="todo-text">Ersten</span></li>'
      + '<li class="todo-item"><input type="checkbox" checked=""><span class="todo-text">Zweitens</span></li>'
      + '</ul><p>Nachher</p>');
  });
});

test.describe('Notebook — Checkbox ist Struktur', () => {
  test('Auswahl bis vor den Text bzw. ab vor der Checkbox lässt die Checkbox stehen', async ({ page }) => {
    await enterNotebookEdit(page);
    // [Name, HTML, Caret vorab, Auswahl (Start-Selektor, -Offset, End-Selektor, -Offset), erwartet]
    const cases = [
      ['Auswahl endet vor dem Zeilentext', `<p>Vorher</p><ul class="todo">${todo('Zwei')}</ul>`,
        ['p', 0], ['p', 3, '.todo-text', 0], `<p>Vor</p><ul class="todo">${todo('Zwei')}</ul>`],
      ['Auswahl beginnt vor der Checkbox', `<ul class="todo">${todo('Eins')}${todo('Zwei')}</ul>`,
        ['.todo-text', 0], ['li', 'el:0', 'li + li .todo-text', 2], `<ul class="todo">${todo('ei')}</ul>`],
    ];
    for (const [name, html, caret, sel, want] of cases) {
      await seedCaret(page, html, ...caret);
      await selectRange(page, ...sel);
      await page.keyboard.press('Backspace');
      await expectStructureIntact(page, name);
      expect(await readHtml(page), name).toBe(want);
    }
  });

  test('Nachbarzeile ohne .todo-text: Backspace und Delete sind No-Op', async ({ page }) => {
    await enterNotebookEdit(page);
    const back = `<ul class="todo"><li>alt</li>${todo('Neu')}</ul>`;
    await seed(page, back, { todo: 0 }, 'start');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page)).toBe(back);
    const fwd = `<ul class="todo">${todo('Neu')}<li>alt</li></ul><p>N</p>`;
    await seed(page, fwd, { todo: 0 }, 'end');
    await page.keyboard.press('Delete');
    expect(await readHtml(page)).toBe(fwd);
  });

  test('Delete mit Caret vor der Checkbox frisst sie nicht', async ({ page }) => {
    await enterNotebookEdit(page);
    const html = `<ul class="todo">${todo('Eins')}</ul><p>N</p>`;
    await seedCaret(page, html, 'li', 'el:0');
    await page.keyboard.press('Delete');
    expect(await readHtml(page)).toBe(html);
  });
});
