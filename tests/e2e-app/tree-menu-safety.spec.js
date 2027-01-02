// Zusammenfuehren und Loeschen aus dem Seitenbaum, die Randfaelle: ungesendeter
// Entwurf des Folgeabschnitts, vorher im Bucheditor gespeichert, letzter
// Abschnitt eines Ein-Abschnitt-Kapitels. Gegen die echte App, weil Baum, Entwurf,
// Bucheditor-Stream und Server-Stempel zusammenspielen.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook, ensureSecondBook, serverHtml } = require('./_helpers/app');
const { card, openBookEditor, settleActivation, data } = require('./_helpers/book-editor');

const MERGE = 'Mit nächstem Abschnitt zusammenführen';

const pair = (page) => page.evaluate(async () => {
  const item = window.Alpine.store('nav').tree.find(i => i.type === 'chapter' && !i.solo && i.pages.length > 0);
  const mk = async (name, html) => (await (await fetch('/content/pages', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chapter_id: Number(item.id), name, html }),
  })).json()).id;
  const a = await mk('Rand A', '<p>Erster Teil.</p>');
  const b = await mk('Rand B', '<p>Zweiter Teil.</p>');
  await window.__app.loadPages({ fresh: true });
  window.Alpine.store('nav').tree.find(i => String(i.id) === String(item.id)).open = true;
  window.__confirms = 0;
  window.__app.appConfirm = async () => { window.__confirms++; return true; };
  return { a, b };
});
const remove = (page, ids) => page.evaluate(async (l) => {
  for (const id of l) await fetch('/content/pages/' + id, { method: 'DELETE' });
}, ids);
const mergeVia = async (page, id) => {
  await page.locator(`.page-item[data-page-id="${id}"]`).click({ button: 'right' });
  await page.locator('.pagetree-context-menu').getByRole('menuitem', { name: MERGE }).click();
};
const status = (page) => page.evaluate(() => window.__app.status || '');

test('Zusammenfuehren verweigert, solange der Folgeabschnitt einen ungesendeten Entwurf hat', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const { a, b } = await pair(page);
  await page.evaluate(async (id) => {
    const d = await import('/js/editor/draft-storage.js');
    d.writeDraft(id, '<p>Zweiter Teil. Ungesendet.</p>', '<p>Zweiter Teil.</p>', '2020-01-01T00:00:00.000Z');
  }, b);
  try {
    await mergeVia(page, a);
    await expect.poll(() => status(page)).toContain('Rand B');
    expect(await page.evaluate(() => window.__confirms)).toBe(0);
    expect(await page.evaluate(async (id) => (await import('/js/editor/draft-storage.js')).readDraft(id)?.html, b))
      .toContain('Ungesendet');
    expect(await serverHtml(page, a)).not.toContain('Zweiter Teil');
  } finally {
    await page.evaluate(async (id) => (await import('/js/editor/draft-storage.js')).clearDraft(id), b);
    await remove(page, [a, b]);
  }
});

test('Nach dem Speichern im Bucheditor: Zusammenfuehren geht, der Block des Folgeabschnitts verschwindet', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const { a, b } = await pair(page);
  try {
    await openBookEditor(page);
    await page.evaluate(() => { window.__app.appConfirm = async () => true; });
    const block = (id) => card(page).locator(`[data-book-editor-page="${id}"]`);
    await expect(block(a)).toBeAttached();
    await block(a).scrollIntoViewIfNeeded();
    await block(a).click();
    await settleActivation(page);
    await page.keyboard.press('End');
    await page.keyboard.type(' Neu.');
    await data(page, (d) => d.saveAllDirty());
    await expect.poll(() => serverHtml(page, a)).toContain('Neu.');
    await page.evaluate((id) => window.__app.openPageContextMenu(new MouseEvent('contextmenu', { clientX: 300, clientY: 200 }), id), a);
    await page.locator('.pagetree-context-menu').getByRole('menuitem', { name: MERGE }).click();
    await expect.poll(() => serverHtml(page, a)).toMatch(/Neu\..*Zweiter Teil\./s);
    await expect(block(b)).toHaveCount(0);
    await expect(block(a)).toContainText('Zweiter Teil.');
  } finally {
    await remove(page, [a, b]);
  }
});

test('Letzter Abschnitt eines Kapitels geloescht: es entsteht kein neuer', async ({ page }) => {
  await bootApp(page);
  const seeded = await selectSeededBook(page);
  const bookId = await ensureSecondBook(page, 'Ein-Abschnitt-Kapitel');
  const pageId = await page.evaluate(async (id) => {
    const post = async (u, b) => (await (await fetch(u, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b),
    })).json()).id;
    const c1 = await post('/content/chapters', { book_id: id, name: 'K1' });
    const c2 = await post('/content/chapters', { book_id: id, name: 'K2' });
    await post('/content/pages', { chapter_id: c1, name: 'K1', html: '<p>Text</p>' });
    return post('/content/pages', { chapter_id: c2, name: 'K2', html: '<p></p>' });
  }, bookId);
  await page.evaluate((id) => window.__app.chooseBook(String(id)), bookId);
  await page.waitForFunction((id) => window.Alpine.store('nav').pages.some(p => p.id === id), pageId);
  await page.evaluate(async (id) => {
    window.__app.appConfirm = async () => true;
    await window.__app.selectPage(window.Alpine.store('nav').pages.find(p => p.id === id));
    await window.__app.deleteCurrentPage();
  }, pageId);
  await page.waitForTimeout(500);
  const names = await page.evaluate(async (id) => {
    const t = await (await fetch(`/content/books/${id}/tree?__fresh=1`)).json();
    return t.chapters.flatMap(c => (c.pages || []).map(p => p.name));
  }, bookId);
  expect(names).toEqual(['K1']);
  await page.evaluate((id) => window.__app.chooseBook(String(id)), seeded);
});

test('Der Nachzug des Baums lässt ein offenes Kontextmenü stehen, ausser sein Ziel ist weg', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const { a, b } = await pair(page);
  const menu = page.locator('.pagetree-context-menu');
  const catchUp = () => page.evaluate(() => window.__app._catchUpTree('drift'));
  try {
    await page.locator(`.page-item[data-page-id="${a}"]`).click({ button: 'right' });
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await page.evaluate((id) => fetch('/content/pages/' + id, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Rand A neu' }),
    }), a);
    await catchUp();
    await expect(menu.locator('.context-menu-header').first()).toHaveText('Rand A neu');
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await remove(page, [a]);
    await catchUp();
    await expect(menu).toBeHidden();
  } finally {
    await remove(page, [a, b]);
  }
});

// «Lektorieren» startet sofort einen KI-Lauf: direkt unter «Bearbeiten» kostete
// ein verrutschter Klick einen Lauf.
test('«Lektorieren» liegt im Menü nicht neben «Bearbeiten»', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const { a, b } = await pair(page);
  try {
    await page.locator(`.page-item[data-page-id="${a}"]`).click({ button: 'right' });
    const items = page.locator('.pagetree-context-menu [role="menuitem"]:visible');
    await expect(items.filter({ hasText: /^\s*Lektorieren\s*$/ })).toHaveCount(1);
    const names = (await items.allTextContents()).map(s => s.trim());
    expect(names).toContain('Bearbeiten');
    expect(Math.abs(names.indexOf('Lektorieren') - names.indexOf('Bearbeiten'))).toBeGreaterThan(2);
  } finally {
    await remove(page, [a, b]);
  }
});
