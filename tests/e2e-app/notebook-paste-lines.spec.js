// Mehrere Zeilen in eine Checkbox- oder Verlaufszeile einfügen, gegen die ECHTE
// App: `insertText` und der Caret danach gehören dem Browser. Der Text hinter dem
// Caret muss hinter dem Eingefügten stehen, nicht zwischen dessen Zeilen.
const { test, expect } = require('./_helpers/warm-app');
const { EDIT_SEL, enterNotebookEdit, seedCaret, paste, readHtml, discardEdit } = require('./_helpers/notebook');

// Geteilte App: Ungespeichertes verwerfen, sonst bekommt es der naechste Test.
test.afterEach(async ({ page }) => { await discardEdit(page); });

const todo = (inner) => `<ul class="todo"><li class="todo-item"><input type="checkbox"><span class="todo-text">${inner}</span></li></ul>`;
const chat = (inner) => `<div class="msg-thread"><p class="msg-out">${inner}</p></div>`;
const ROWS = { checkbox: [todo, '.todo-text'], verlauf: [chat, '.msg-out'] };

const texts = (page, sel) => page.locator(`${EDIT_SEL} ${sel}`).allTextContents();

test.skip(({ browserName }) => browserName === 'firefox', 'ClipboardEvent traegt in Gecko kein synthetisches DataTransfer');

for (const [name, [html, sel]] of Object.entries(ROWS)) {
  test(`${name}: Zeilen mitten im Text schieben den Rest hinter die letzte`, async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, html('Anfang Ende'), sel, 7);
    await paste(page, { 'text/plain': 'eins\nzwei\ndrei' });
    expect(await texts(page, sel)).toEqual(['Anfang eins', 'zwei', 'dreiEnde']);
    // Caret hinter dem Eingefügten, vor dem Rest.
    await page.keyboard.type('X');
    expect(await texts(page, sel)).toEqual(['Anfang eins', 'zwei', 'dreiXEnde']);
  });

  test(`${name}: Formatierung im Rest bleibt, am Zeilenende entsteht keine leere Hülle`, async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, html('A <b>fett</b>'), sel, 4);
    await paste(page, { 'text/plain': 'eins\nzwei' });
    expect(await texts(page, sel)).toEqual(['A feeins', 'zweitt']);
    await expect(page.locator(`${EDIT_SEL} ${sel} b`, { hasText: /^tt$/ })).toHaveCount(1);

    await seedCaret(page, html('A <b>fett</b>'), sel, 'end');
    await paste(page, { 'text/plain': 'eins\nzwei' });
    expect(await texts(page, sel)).toEqual(['A fetteins', 'zwei']);
    expect(await readHtml(page)).not.toMatch(/<b>(<br>)?<\/b>/);
  });
}
