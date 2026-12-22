// Aufzählungen (`ul`/`ol`, nicht die Checkbox-Liste) — NOTEBOOK-Editor, gegen
// die ECHTE App: Tab/Shift+Tab, Enter und Backspace an Unterlisten, Slash-
// Umwandlung neben einer Liste.
//
// WARUM DIESE SCHICHT: ohne die eigenen Handler fährt Chromium seinen
// contenteditable-Default — Tab verlässt das Edit-Feld, Enter auf einer leeren
// Unterzeile erzeugt `ul > ul` (die Unterliste verliert ihren Punkt), Enter am
// Ende einer Zeile mit Unterliste hängt die Unterliste unter die neue leere
// Zeile. Das gibt es nur im echten Browser, nicht in linkedom.
//
// Geprüfte Invarianten (toolbar/keydown-list.js, notebook/list-ops.js):
//   1. Tab rückt die Zeile in die Unterliste des Punkts davor ein (Teilbaum
//      wandert mit), Shift+Tab rückt aus (Folgezeilen werden ihre Unterliste).
//      Der Fokus bleibt im Edit-Feld, auch auf der ersten Zeile.
//   2. Enter teilt die Zeile am Caret; eine Unterliste bleibt beim oberen Teil,
//      die neue Zeile wird ihre erste.
//   3. Enter auf einer leeren Unterzeile rückt aus — nie `ul > ul`.
//   4. Backspace am Anfang der ersten Zeile einer Unterliste rückt aus.
//   5. Slash-Liste neben einer gleichartigen Liste hängt an, statt eine zweite
//      Liste daneben zu stellen.
//   6. Kein Tastendruck erzeugt ein `style`-Attribut oder eine Liste direkt in
//      einer Liste.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit } = require('./_helpers/notebook');

// Inhalt setzen, Caret an den Anfang (`atStart`) bzw. ans Ende des eigenen
// Textes von `caretSel` (vor einer Unterliste). Kein input-Event → der Seed
// wird nicht gespeichert.
async function seed(page, html, caretSel, { atStart = false } = {}) {
  await page.evaluate(({ html, caretSel, atStart, EDIT_SEL }) => {
    const editEl = document.querySelector(EDIT_SEL);
    editEl.innerHTML = html;
    editEl.focus();
    const el = editEl.querySelector(caretSel);
    const r = document.createRange();
    const text = Array.from(el.childNodes).find((n) => n.nodeType === 3);
    if (atStart) r.setStart(el, 0);
    else if (text) r.setStart(text, text.length);
    else r.setStart(el, 0);
    r.collapse(true);
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, { html, caretSel, atStart, EDIT_SEL });
}

const html = (page) => page.evaluate((s) => document.querySelector(s).innerHTML, EDIT_SEL);

async function expectClean(page, label) {
  const bad = await page.evaluate((s) => {
    const ed = document.querySelector(s);
    return {
      nested: ed.querySelectorAll('ul > ul, ul > ol, ol > ul, ol > ol').length,
      styled: ed.querySelectorAll('[style]').length,
      focus: ed.contains(document.activeElement) || document.activeElement === ed,
    };
  }, EDIT_SEL);
  expect(bad.nested, `${label}: keine Liste direkt in einer Liste`).toBe(0);
  expect(bad.styled, `${label}: kein style-Attribut`).toBe(0);
  expect(bad.focus, `${label}: Fokus bleibt im Edit-Feld`).toBe(true);
}

test('Tab rückt ein, Shift+Tab rückt aus', async ({ page }) => {
  await enterNotebookEdit(page);
  await seed(page, '<ul><li>A</li><li>B</li><li>C</li></ul>', 'ul > li:nth-child(2)');
  await page.keyboard.press('Tab');
  await expectClean(page, 'Tab');
  expect(await html(page)).toBe('<ul><li>A<ul><li>B</li></ul></li><li>C</li></ul>');
  // Caret bleibt in B: weitertippen landet dort.
  await page.keyboard.type('x');
  expect(await html(page)).toBe('<ul><li>A<ul><li>Bx</li></ul></li><li>C</li></ul>');
  await page.keyboard.press('Shift+Tab');
  await expectClean(page, 'Shift+Tab');
  expect(await html(page)).toBe('<ul><li>A</li><li>Bx</li><li>C</li></ul>');
});

test('Tab hängt an die vorhandene Unterliste des Punkts davor an', async ({ page }) => {
  await enterNotebookEdit(page);
  await seed(page, '<ol><li>A<ol><li>A1</li></ol></li><li>B<ol><li>B1</li></ol></li></ol>', 'ol > li:nth-child(2)');
  await page.keyboard.press('Tab');
  await expectClean(page, 'Tab mit Teilbaum');
  expect(await html(page)).toBe('<ol><li>A<ol><li>A1</li><li>B<ol><li>B1</li></ol></li></ol></li></ol>');
});

test('Shift+Tab: Folgezeilen werden Unterliste der ausgerückten Zeile', async ({ page }) => {
  await enterNotebookEdit(page);
  await seed(page, '<ul><li>A<ul><li>A1</li><li>A2</li><li>A3</li></ul></li></ul>', 'ul ul > li:nth-child(2)');
  await page.keyboard.press('Shift+Tab');
  await expectClean(page, 'Shift+Tab Mitte');
  expect(await html(page)).toBe('<ul><li>A<ul><li>A1</li></ul></li><li>A2<ul><li>A3</li></ul></li></ul>');
});

test('Tab auf der ersten Zeile und Shift+Tab ganz oben: No-Op, Fokus bleibt', async ({ page }) => {
  await enterNotebookEdit(page);
  const start = '<ul><li>A</li><li>B</li></ul>';
  await seed(page, start, 'ul > li:first-child');
  await page.keyboard.press('Tab');
  await expectClean(page, 'Tab erste Zeile');
  await page.keyboard.press('Shift+Tab');
  await expectClean(page, 'Shift+Tab oberste Ebene');
  expect(await html(page)).toBe(start);
});

test('Tab über eine Auswahl rückt alle markierten Zeilen ein', async ({ page }) => {
  await enterNotebookEdit(page);
  await page.evaluate((s) => {
    const ed = document.querySelector(s);
    ed.innerHTML = '<ul><li>A</li><li>B</li><li>C</li><li>D</li></ul>';
    ed.focus();
    const lis = ed.querySelectorAll('li');
    const r = document.createRange();
    r.setStart(lis[1].firstChild, 0);
    r.setEnd(lis[2].firstChild, 1);
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, EDIT_SEL);
  await page.keyboard.press('Tab');
  await expectClean(page, 'Tab Auswahl');
  expect(await html(page)).toBe('<ul><li>A<ul><li>B</li><li>C</li></ul></li><li>D</li></ul>');
  await page.keyboard.press('Shift+Tab');
  await expectClean(page, 'Shift+Tab Auswahl');
  expect(await html(page)).toBe('<ul><li>A</li><li>B</li><li>C</li><li>D</li></ul>');
});

test('Enter am Ende einer Zeile mit Unterliste: neue Zeile wird deren erste', async ({ page }) => {
  await enterNotebookEdit(page);
  await seed(page, '<ul><li>A<ul><li>A1</li></ul></li></ul>', 'ul > li');
  await page.keyboard.press('Enter');
  await page.keyboard.type('neu');
  await expectClean(page, 'Enter mit Unterliste');
  expect(await html(page)).toBe('<ul><li>A<ul><li>neu</li><li>A1</li></ul></li></ul>');
});

test('Enter mitten in der Zeile teilt sie, Formatierung bleibt auf beiden Seiten', async ({ page }) => {
  await enterNotebookEdit(page);
  await page.evaluate((s) => {
    const ed = document.querySelector(s);
    ed.innerHTML = '<ol><li><strong>Hallo</strong></li><li>B</li></ol>';
    ed.focus();
    const t = ed.querySelector('strong').firstChild;
    const r = document.createRange();
    r.setStart(t, 2);
    r.collapse(true);
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, EDIT_SEL);
  await page.keyboard.press('Enter');
  await page.keyboard.type('x');
  await expectClean(page, 'Enter Mitte');
  expect(await html(page)).toBe('<ol><li><strong>Ha</strong></li><li><strong>xllo</strong></li><li>B</li></ol>');
});

test('Enter am Zeilenanfang legt eine leere Zeile darüber an', async ({ page }) => {
  await enterNotebookEdit(page);
  await seed(page, '<ul><li>A</li><li>B</li></ul>', 'ul > li:nth-child(2)', { atStart: true });
  await page.keyboard.press('Enter');
  await expectClean(page, 'Enter Anfang');
  expect(await html(page)).toBe('<ul><li>A</li><li><br></li><li>B</li></ul>');
  await page.keyboard.type('x');
  expect(await html(page)).toBe('<ul><li>A</li><li><br></li><li>xB</li></ul>');
});

test('Enter auf leerer Unterzeile rückt aus, statt ul > ul zu erzeugen', async ({ page }) => {
  await enterNotebookEdit(page);
  await seed(page, '<ul><li>A<ul><li>A1</li></ul></li><li>B</li></ul>', 'ul ul > li');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('neu');
  await expectClean(page, 'Enter leere Unterzeile');
  expect(await html(page)).toBe('<ul><li>A<ul><li>A1</li></ul></li><li>neu</li><li>B</li></ul>');
});

test('Enter auf leerer Zeile oben verlässt die Liste, ol zählt weiter', async ({ page }) => {
  await enterNotebookEdit(page);
  await seed(page, '<ol><li>A</li><li>B</li><li>C</li></ol>', 'ol > li:nth-child(2)');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Text');
  await expectClean(page, 'Enter leere Zeile oben');
  expect(await html(page)).toBe('<ol><li>A</li><li>B</li></ol><p>Text</p><ol start="3"><li>C</li></ol>');
});

test('Backspace am Anfang der ersten Unterzeile rückt aus', async ({ page }) => {
  await enterNotebookEdit(page);
  await seed(page, '<ul><li>A<ul><li>A1</li><li>A2</li></ul></li></ul>', 'ul ul > li:first-child', { atStart: true });
  await page.keyboard.press('Backspace');
  await expectClean(page, 'Backspace erste Unterzeile');
  expect(await html(page)).toBe('<ul><li>A</li><li>A1<ul><li>A2</li></ul></li></ul>');
  // Zweites Backspace: jetzt oberste Ebene, Merge mit der Zeile darüber; die
  // Unterliste der verschwindenden Zeile rückt an ihre Stelle (mergeLines).
  await page.keyboard.press('Backspace');
  expect(await html(page)).toBe('<ul><li>AA1</li><li>A2</li></ul>');
});

test('Backspace an verwaister Unterliste (Import-Markup ul > ul) bleibt in Zeilen', async ({ page }) => {
  await enterNotebookEdit(page);
  // Zeile nach der verwaisten Liste: hängt an deren letzte Zeile.
  await seed(page, '<ul><li>A</li><ul><li>A1</li></ul><li id="b">B</li></ul>', '#b', { atStart: true });
  await page.keyboard.press('Backspace');
  expect(await html(page), 'B hängt an A1, nicht lose im <ul>').toContain('<li>A1B</li>');
  // Erste Zeile der verwaisten Liste: hängt an die Zeile davor.
  await seed(page, '<ul><li>A</li><ul><li id="a1">A1</li></ul><li>B</li></ul>', '#a1', { atStart: true });
  await page.keyboard.press('Backspace');
  expect(await html(page), 'A1 hängt an A, kein Absatz vor der Liste').toMatch(/^<ul><li>AA1<\/li>/);
});

test('Slash-Liste auf Absatz nach einer Liste hängt an', async ({ page }) => {
  await enterNotebookEdit(page);
  await seed(page, '<ul><li>A</li></ul><p>B</p><ul><li>C</li></ul>', 'p', { atStart: true });
  await page.keyboard.press('/');
  await page.waitForSelector('.edit-slash-menu', { state: 'visible', timeout: 5000 });
  await page.locator('.edit-slash-item', { hasText: 'Aufzählung' }).first().click();
  await page.waitForTimeout(100);
  await expectClean(page, 'Slash-Liste');
  expect(await html(page)).toBe('<ul><li>A</li><li>B</li><li>C</li></ul>');
});

test('Slash-Liste in leerer Zeile derselben Liste: No-Op', async ({ page }) => {
  await enterNotebookEdit(page);
  await seed(page, '<ul><li>A</li><li>B</li></ul>', 'ul > li:first-child');
  await page.keyboard.press('Enter');
  await page.keyboard.press('/');
  await page.waitForSelector('.edit-slash-menu', { state: 'visible', timeout: 5000 });
  await page.locator('.edit-slash-item', { hasText: 'Aufzählung' }).first().click();
  await page.waitForTimeout(100);
  await page.keyboard.type('x');
  await expectClean(page, 'Slash-Liste in Liste');
  expect(await html(page)).toBe('<ul><li>A</li><li>x</li><li>B</li></ul>');
});
