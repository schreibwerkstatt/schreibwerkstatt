// NOTEBOOK-Editor: eine Markierung der Leseansicht steht nach dem Wechsel in
// den Edit-Modus an derselben Stelle (edit/carry-selection.js).
//
// Warum E2E: hängt an echter Selection, am echten Knopf-Klick (darf die
// Markierung nicht vorher löschen) und an der Höhenkette der beiden Ansichten.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');
const { EDIT_SEL } = require('./_helpers/notebook');

const VIEW_SEL = '.page-view-wrap .page-content-view';
let freshPageId = null;

async function openRead(page, html) {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  freshPageId = await page.evaluate(async ({ bid, html }) => {
    const { contentRepo } = await import('/js/repo/content.js');
    const created = await contentRepo.createPage({ book_id: parseInt(bid, 10), name: 'Markierung', html });
    await window.__app.loadPages();
    await window.__app.selectPage(window.Alpine.store('nav').pages.find((x) => x.id === created.id));
    return created.id;
  }, { bid: bookId, html });
  await page.waitForFunction((s) => window.__app.showEditorCard && document.querySelector(s)?.textContent, VIEW_SEL);
}

// Von `from` (erstes Vorkommen) bis Ende von `to` markieren.
const selectText = (page, from, to = from) => page.evaluate(({ s, from, to }) => {
  const find = (t) => {
    const w = document.createTreeWalker(document.querySelector(s), NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) { const i = n.data.indexOf(t); if (i >= 0) return [n, i]; }
    throw new Error('Text fehlt: ' + t);
  };
  const [a, ai] = find(from);
  const [b, bi] = find(to);
  document.getSelection().setBaseAndExtent(a, ai, b, bi + to.length);
  a.parentElement.scrollIntoView({ block: 'center', behavior: 'instant' });
}, { s: VIEW_SEL, from, to });

const clickEdit = async (page) => {
  await page.locator('#editor-card button[data-hotkey="edit"]').click();
  await page.waitForSelector(EDIT_SEL);
  await page.waitForTimeout(400);
};

const editSelection = (page) => page.evaluate((s) => {
  const ed = document.querySelector(s);
  const sel = document.getSelection();
  const r = sel.rangeCount ? sel.getRangeAt(0) : null;
  const inside = !!r && ed.contains(r.startContainer) && ed.contains(r.endContainer);
  const block = inside ? [...ed.children].findIndex((c) => c.contains(r.startContainer)) : -1;
  return { inside, block, text: r ? r.toString() : '', top: r?.getBoundingClientRect().top, focused: document.activeElement === ed };
}, EDIT_SEL);

test.afterEach(async ({ page }) => {
  if (freshPageId == null) return;
  const id = freshPageId;
  freshPageId = null;
  await page.evaluate(async (pid) => {
    window.__app.checkDone = false;
    window.__app.editDirty = false;
    if (window.__app.editMode) await window.__app.cancelEdit();
    await window.__app.deletePageById(pid, { confirm: false });
  }, id).catch(() => {});
});

const LONG = Array.from({ length: 60 }, (_, i) => `<p>Absatz ${i + 1}. Gleicher Satz mit <em>Betonung</em> darin.</p>`).join('');

test('Markiertes Wort: im Editor markiert, gleicher Absatz, gleiche Höhe', async ({ page }) => {
  await openRead(page, LONG);
  await selectText(page, 'Absatz 30');
  // Höhe im Moment des Klicks: Playwright scrollt vorher den Knopf ins Bild.
  await page.evaluate(() => document.addEventListener('mousedown', () => {
    window.__selTop = document.getSelection().getRangeAt(0).getBoundingClientRect().top;
  }, { capture: true, once: true }));
  await clickEdit(page);
  const top = await page.evaluate(() => window.__selTop);
  const s = await editSelection(page);
  expect(s).toMatchObject({ inside: true, block: 29, text: 'Absatz 30', focused: true });
  expect(Math.abs(s.top - top)).toBeLessThan(5);
  await page.keyboard.type('X');
  const p = await page.evaluate((q) => document.querySelector(q).children[29].textContent, EDIT_SEL);
  expect(p).toBe('X. Gleicher Satz mit Betonung darin.');
});

test('Markierung über mehrere Absätze, per Taste E', async ({ page }) => {
  await openRead(page, LONG);
  await selectText(page, 'Absatz 10', 'Absatz 12');
  await page.keyboard.press('e');
  await page.waitForSelector(EDIT_SEL);
  await page.waitForTimeout(400);
  const s = await editSelection(page);
  expect(s).toMatchObject({ inside: true, block: 9 });
  expect(s.text.startsWith('Absatz 10.')).toBe(true);
  expect(s.text.endsWith('Absatz 12')).toBe(true);
});

test('Dreifachklick auf den letzten Absatz', async ({ page }) => {
  await openRead(page, '<p>Erster Satz.</p><p>Letzter Satz.</p>');
  await page.locator(`${VIEW_SEL} p`).last().click({ clickCount: 3, position: { x: 20, y: 10 } });
  await clickEdit(page);
  expect(await editSelection(page)).toMatchObject({ inside: true, block: 1, text: 'Letzter Satz.' });
});

test('Korrekturvorschlag vor der Stelle verschiebt die Markierung nicht', async ({ page }) => {
  await openRead(page, '<p>Das ist ein Feler im Satz mit Zielwort am Ende.</p><p>Schluss.</p>');
  await page.evaluate(() => {
    const app = window.__app;
    app.lektoratFindings = [{ typ: 'rechtschreibung', original: 'Feler', korrektur: 'Fehler' }];
    app.selectedFindings = [true];
    app.checkDone = true;
    app.updatePageView();
  });
  await expect(page.locator(`${VIEW_SEL} ins.lektorat-ins`)).toHaveText('Fehler');
  await selectText(page, 'Zielwort');
  await clickEdit(page);
  expect(await editSelection(page)).toMatchObject({ inside: true, block: 0, text: 'Zielwort' });
});

test('Ohne Markierung bleibt der Caret am Ende', async ({ page }) => {
  await openRead(page, '<p>Erster Satz.</p><p>Letzter Satz.</p>');
  await clickEdit(page);
  await page.keyboard.type('X');
  await expect(page.locator(`${EDIT_SEL} p`).last()).toHaveText('Letzter Satz.X');
});
