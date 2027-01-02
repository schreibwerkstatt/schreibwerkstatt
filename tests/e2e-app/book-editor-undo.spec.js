// Bucheditor Undo/Redo gegen die ECHTE App: eigener Verlauf pro Seite
// (public/js/cards/book-editor/history.js) statt des nativen Browser-Stacks.
//
// Warum E2E: die Fehlerklassen hängen am echten contenteditable — ein
// natives Undo, das Chromium auf eine bereits verlassene Seite anwendet, und
// Range-Replace, das am Browser-Stack vorbeiläuft. Beides sieht kein Unit-Test.

const { test, expect } = require('./_helpers/warm-app');
const { card, data, openBookEditor, settleActivation } = require('./_helpers/book-editor');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');

test.describe.configure({ mode: 'serial' });

const bodies = (page) => card(page).locator('.book-editor-page-body');

// Block aktivieren und warten, bis er fokussiert ist (Fokus kommt im $nextTick).
async function activate(page, i) {
  const body = bodies(page).nth(i);
  await body.click();
  await expect(body).toHaveAttribute('contenteditable', 'true');
  await expect.poll(
    () => page.evaluate((idx) => document.activeElement === document.querySelectorAll('.book-editor-page-body')[idx], i),
    { timeout: 5000 },
  ).toBe(true);
  await settleActivation(page);
  return body;
}

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

test('Strg+Z nimmt Getipptes zurück, Strg+Shift+Z stellt es wieder her', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  const body = await activate(page, 0);
  const before = await body.innerHTML();

  await page.keyboard.type('UNDOPROBE ');
  await expect(body).toContainText('UNDOPROBE');
  expect(await data(page, (d) => d.bookEditorCanUndo())).toBe(true);

  await page.keyboard.press(`${mod}+z`);
  await expect(body).not.toContainText('UNDOPROBE');
  expect(await body.innerHTML()).toBe(before);
  expect(await data(page, (d) => d.bookEditorCanRedo())).toBe(true);

  await page.keyboard.press(`${mod}+Shift+z`);
  await expect(body).toContainText('UNDOPROBE');
  // Restore läuft durch _onBlockInput: block.html folgt dem DOM.
  expect(await data(page, (d) => d.blocks.find(b => b.pageId === d.activePageId).html)).toContain('UNDOPROBE');
  guard.assertClean('Bucheditor: Undo/Redo Tippen');
});

test('Undo nach Seitenwechsel lässt die verlassene Seite unberührt', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  test.skip(await bodies(page).count() < 2, 'Testbuch braucht zwei Seiten');

  const a = await activate(page, 0);
  await page.keyboard.type('SEITEA ');
  const aPageId = await data(page, (d) => d.activePageId);

  const b = await activate(page, 1);
  await page.keyboard.type('SEITEB ');

  // Mehr Strg+Z als Schritte auf B: das native Undo würde den Überhang auf A
  // anwenden. Der eigene Verlauf bleibt auf B.
  for (let i = 0; i < 4; i++) await page.keyboard.press(`${mod}+z`);
  await expect(b).not.toContainText('SEITEB');
  await expect(a).toContainText('SEITEA');
  expect(await data(page, (d, id) => d.blocks.find(x => x.pageId === id).html, aPageId)).toContain('SEITEA');
  expect(await data(page, (d, id) => d.blocks.find(x => x.pageId === id).html, aPageId)).not.toContain('mermaid-render');

  // Zurück auf A: dessen Verlauf ist noch da.
  await activate(page, 0);
  await page.keyboard.press(`${mod}+z`);
  await expect(a).not.toContainText('SEITEA');
  guard.assertClean('Bucheditor: Undo nach Seitenwechsel');
});

test('Ersetzen im aktiven Block ist ein eigener Undo-Schritt', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  const body = await activate(page, 0);
  await page.keyboard.type('ERSETZMICH ');

  await data(page, (d) => { d.openFind(); d.findTerm = 'ERSETZMICH'; d.findReplace = 'ERSETZT'; d.recomputeFindMatches(); });
  await expect.poll(() => data(page, (d) => d.findMatches.length), { timeout: 5000 }).toBeGreaterThan(0);
  // «Alle ersetzen» öffnet die Vorschau, erst deren Bestätigen ersetzt.
  await data(page, (d) => { d.replaceAll(); d.applyReplacePreview(); });
  await expect(body).toContainText('ERSETZT');

  await data(page, (d) => d.bookEditorUndo());
  await expect(body).toContainText('ERSETZMICH');
  await expect(body).not.toContainText('ERSETZT ');
  await data(page, (d) => d.bookEditorUndo());
  await expect(body).not.toContainText('ERSETZMICH');
  guard.assertClean('Bucheditor: Replace + Undo');
});

test('Ersetzen in einem nie aktivierten Abschnitt lässt sich nach dem Aktivieren zurücknehmen', async ({ page }) => {
  // «Auch im Text ersetzen» nach dem Umbenennen einer Figur trifft fast nur
  // Abschnitte, die in dieser Sitzung nie aktiviert waren: ohne Ausgangsstand
  // vor dem Ersetzen hätte Strg+Z dort nichts, wohin es zurück könnte.
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  test.skip(await bodies(page).count() < 2, 'Testbuch braucht zwei Seiten');

  const target = bodies(page).nth(1);
  const pageId = await data(page, (d) => d.blocks.filter(b => b.kind === 'page')[1].pageId);
  // Ein Wort, das im zweiten Abschnitt steht (Ganzwort, Gross/Klein exakt).
  const word = ((await target.textContent()).match(/\p{L}{4,}/u) || [])[0];
  test.skip(!word, 'zweiter Abschnitt ohne Wort');
  const countBefore = (await target.textContent()).split(word).length - 1;

  await data(page, (d, w) => {
    d.openFind();
    d.findCaseSensitive = true; d.findWholeWord = true;
    d.findTerm = w; d.findReplace = 'ERSETZTINAKTIV';
    d.recomputeFindMatches();
  }, word);
  await expect.poll(() => data(page, (d, id) => d.findMatches.filter(m => m.pageId === id).length, pageId), { timeout: 5000 }).toBeGreaterThan(0);
  // Nur die Stellen im zweiten Abschnitt ersetzen.
  await data(page, (d, id) => {
    d.replaceAll();
    d.selectedIds = d.replacePreview.filter(it => it.m.pageId === id).map(it => it.id);
    d.applyReplacePreview();
  }, pageId);
  await expect(target).toContainText('ERSETZTINAKTIV');
  expect(await data(page, (d) => d.activePageId)).toBeNull();

  await data(page, (d) => d.closeFind());
  await activate(page, 1);
  expect(await data(page, (d) => d.bookEditorCanUndo())).toBe(true);
  await data(page, (d) => d.bookEditorUndo());
  await expect(target).not.toContainText('ERSETZTINAKTIV');
  expect((await target.textContent()).split(word).length - 1).toBe(countBefore);
  // Undo ist eine normale Änderung: block.html folgt dem DOM.
  expect(await data(page, (d, id) => d.blocks.find(b => b.pageId === id).html, pageId)).not.toContain('ERSETZTINAKTIV');
  guard.assertClean('Bucheditor: Ersetzen im inaktiven Abschnitt + Undo');
});

test('«Alle ersetzen» mit mehreren Treffern ist EIN Undo-Schritt', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  const body = await activate(page, 0);
  await page.keyboard.type('VIELFACH VIELFACH VIELFACH ');

  await data(page, (d) => { d.openFind(); d.findTerm = 'VIELFACH'; d.findReplace = 'EINMAL'; d.recomputeFindMatches(); });
  await expect.poll(() => data(page, (d) => d.findMatches.length), { timeout: 5000 }).toBe(3);
  // «Alle ersetzen» öffnet die Vorschau, erst deren Bestätigen ersetzt.
  await data(page, (d) => { d.replaceAll(); d.applyReplacePreview(); });
  await expect(body).not.toContainText('VIELFACH');

  // Ein Strg+Z nimmt das ganze Ersetzen zurück, nicht nur den letzten Treffer.
  await data(page, (d) => d.bookEditorUndo());
  await expect(body).not.toContainText('EINMAL');
  expect((await body.textContent()).match(/VIELFACH/g)?.length).toBe(3);
  guard.assertClean('Bucheditor: Alle ersetzen = ein Undo-Schritt');
});
