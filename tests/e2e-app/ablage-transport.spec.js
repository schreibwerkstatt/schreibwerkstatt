// Ablage als Transportweg (docs/ablage.md) gegen die ECHTE App: Teil-Markierungen
// behalten ihre Form, einfügen und löschen, anderes Buch, direkt in einen Abschnitt,
// aus Chat-Antwort, Revision und Fassung.
//
// Warum E2E: alles hängt an echter Selection, execCommand('insertHTML') und an
// teleportierten Popovern, die ihre Markierung nicht verlieren dürfen.

const { test, expect } = require('./_helpers/warm-app');
const { EDIT_SEL, enterNotebookEdit, seedCaret, selectRange } = require('./_helpers/notebook');
const { card, data, openBookEditor, settleActivation } = require('./_helpers/book-editor');
const { bootApp, selectSeededBook, ensureSecondBook } = require('./_helpers/app');

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const bookId = (page) => page.evaluate(() => Number(window.Alpine.store('nav').selectedBookId));
const list = async (page, id) => (await page.request.get(`/stash/${id}`)).json().then((j) => j.entries);
const passage = async (page, id, entry) => (await (await page.request.get(`/stash/${id}/${entry}`)).json()).html;
const clear = async (page, id) => { for (const e of await list(page, id)) await page.request.delete(`/stash/${id}/${e.id}`); };
const tr = (page, key, p) => page.evaluate(([k, v]) => window.__app.t(k, v), [key, p]);
const editHtml = (page) => page.evaluate((s) => document.querySelector(s).innerHTML.replace(/ (data-bid|style)="[^"]*"/g, ''), EDIT_SEL);
const toast = (page) => page.locator('.job-toast');

let cleanup = [];
test.afterEach(async ({ page }) => {
  for (const url of cleanup.reverse()) await page.request.delete(url).catch(() => {});
  cleanup = [];
  await clear(page, await bookId(page)).catch(() => {});
});

async function openShelf(page) {
  await page.evaluate(() => { if (!window.__app.showAblageCard) window.__app.toggleAblageCard(); });
  await expect(page.locator('#ablage-card')).toBeVisible();
}

test.describe('Teil-Markierungen behalten ihre Form', () => {
  for (const [name, html, a, b, want] of [
    ['Aufzählung', '<ul><li id="a">Eins</li><li id="b">Zwei</li><li>Drei</li></ul><p id="z">Ende</p>', '#a', '#b', /<ul><li[^>]*>Eins<\/li><li[^>]*>Zwei<\/li><\/ul>/],
    ['Nachrichtenverlauf', '<div class="msg-thread"><p class="msg-in" id="a">Eins</p><p class="msg-out" id="b">Zwei</p><p class="msg-in">Drei</p></div><p id="z">Ende</p>', '#a', '#b', /<div class="msg-thread"><p class="msg-in"[^>]*>Eins<\/p><p class="msg-out"[^>]*>Zwei<\/p><\/div>/],
  ]) {
    test(`${name}: zwei von drei Zeilen ablegen und einfügen`, async ({ page }) => {
      await enterNotebookEdit(page, { freshPage: 'Transport', onCreated: (pid) => cleanup.push(`/content/pages/${pid}`) });
      const bid = await bookId(page);
      await clear(page, bid);
      await seedCaret(page, html, '#z', 'end');
      await selectRange(page, a, 0, b, 4);
      await page.evaluate(() => window.__app.copySelectionToStash());
      await expect.poll(async () => (await list(page, bid)).length).toBe(1);
      expect(await passage(page, bid, (await list(page, bid))[0].id)).toMatch(want);

      await seedCaret(page, '<p id="z">Ende</p><p id="y"><br></p>', '#y', 'end');
      await openShelf(page);
      await page.locator('#ablage-card .ablage-item-insert').click();
      await expect.poll(() => editHtml(page)).toMatch(want);
      expect(await editHtml(page)).toContain('Ende');
    });
  }
});

test('Einfügen und löschen: Text steht im Abschnitt, Eintrag ist weg, Undo geht', async ({ page }) => {
  await enterNotebookEdit(page, { freshPage: 'Transport', onCreated: (pid) => cleanup.push(`/content/pages/${pid}`) });
  const bid = await bookId(page);
  await clear(page, bid);
  await page.request.post(`/stash/${bid}`, { data: { html: 'Einschub' } });
  await openShelf(page);
  await seedCaret(page, '<p>Anfang</p>', 'p', 'end');
  await page.locator('#ablage-card .ablage-item-menu').click();
  await page.getByRole('menuitem', { name: await tr(page, 'ablage.insertAndDelete') }).click();
  await expect(toast(page)).toContainText(await tr(page, 'ablage.insertedDeleted'));
  await expect(page.locator(EDIT_SEL)).toHaveText('AnfangEinschub');
  expect(await list(page, bid)).toEqual([]);
  await expect(page.locator('#ablage-card .ablage-item')).toHaveCount(0);
  await page.locator(EDIT_SEL).focus();
  await page.keyboard.press(`${mod}+z`);
  await expect(page.locator(EDIT_SEL)).toHaveText('Anfang');
});

test('In anderes Buch: Passage liegt dort, das Original bleibt', async ({ page }) => {
  await enterNotebookEdit(page, { freshPage: 'Transport', onCreated: (pid) => cleanup.push(`/content/pages/${pid}`) });
  const bid = await bookId(page);
  await clear(page, bid);
  const other = await ensureSecondBook(page, 'zz-Transport-Ziel');
  cleanup.push(`/content/books/${other}`);
  await page.request.post(`/stash/${bid}`, { data: { html: '<p>Reisetext</p>' } });
  await openShelf(page);
  await page.locator('#ablage-card .ablage-item-menu').click();
  await page.getByRole('menuitem', { name: await tr(page, 'ablage.copyToBook') }).click();
  const pop = page.getByRole('dialog', { name: await tr(page, 'ablage.copyToBook') });
  await expect(pop).toBeVisible();
  await pop.locator('.combobox-trigger').click();
  await page.locator('.combobox-option:visible', { hasText: 'zz-Transport-Ziel' }).click();
  await pop.locator('.picker-popover__actions button').first().click();
  await expect(toast(page)).toContainText('zz-Transport-Ziel');
  await expect(pop).toBeHidden();
  expect((await list(page, other)).map((e) => e.preview)).toEqual(['Reisetext']);
  expect((await list(page, bid)).length).toBe(1);
});

test.describe('Direkt in einen Abschnitt', () => {
  async function setup(page) {
    await bootApp(page);
    const bid = Number(await selectSeededBook(page));
    const target = await (await page.request.post('/content/pages', { data: { book_id: bid, name: 'Zielabschnitt', html: '<p>Schon da.</p>' } })).json();
    cleanup.push(`/content/pages/${target.id}`);
    await enterNotebookEdit(page, { freshPage: 'Transport', onCreated: (pid) => cleanup.push(`/content/pages/${pid}`) });
    await page.evaluate(() => window.__app.loadPages({ fresh: true }));
    await page.waitForFunction((id) => window.Alpine.store('nav').pages.some((p) => p.id === id), target.id);
    await seedCaret(page, '<p>Eins zwei drei</p>', 'p', 'end');
    await selectRange(page, 'p', 5, 'p', 9);
    const btn = page.locator('.edit-bubble-btn--to-section');
    await expect(btn).toBeVisible();
    await btn.click();
    const pop = page.getByRole('dialog', { name: await tr(page, 'ablage.toSection') });
    await expect(pop).toBeVisible();
    await expect(pop.locator('.picker-popover__subject')).toHaveText('zwei');
    await pop.locator('.combobox-trigger').click();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-to-section.png` });
    await page.locator('.combobox-option:visible', { hasText: 'Zielabschnitt' }).click();
    const html = async () => (await (await page.request.get(`/content/pages/${target.id}?__fresh=1`)).json()).html.replace(/ data-bid="[^"]*"/g, '');
    return { pop, html };
  }

  test('Verschieben: am Ziel als eigener Absatz, hier weg, ein Undo holt es zurück', async ({ page }) => {
    const { pop, html } = await setup(page);
    await pop.getByRole('button', { name: await tr(page, 'ablage.toSectionMove') }).click();
    await expect(toast(page)).toContainText(await tr(page, 'ablage.toSectionMoved', { name: 'Zielabschnitt' }));
    expect(await html()).toBe('<p>Schon da.</p><p>zwei</p>');
    await expect(page.locator(EDIT_SEL)).toHaveText(/^Eins\s+drei$/);
    await page.keyboard.press(`${mod}+z`);
    await expect(page.locator(EDIT_SEL)).toHaveText('Eins zwei drei');
  });

  test('Kopieren lässt den Text stehen; scheitert das Speichern, bleibt beim Verschieben alles', async ({ page, consoleGuard }) => {
    consoleGuard?.ignore?.(/500|Failed to load/);
    const { pop, html } = await setup(page);
    await page.route(/\/content\/pages\/\d+$/, (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 500, body: '{}' }) : r.fallback()));
    await pop.getByRole('button', { name: await tr(page, 'ablage.toSectionMove') }).click();
    await expect(page.locator('.job-toast--err')).toContainText(await tr(page, 'ablage.error.toSection'));
    await expect(page.locator(EDIT_SEL)).toHaveText('Eins zwei drei');
    await expect(pop).toBeVisible();
    await page.unroute(/\/content\/pages\/\d+$/);
    await pop.getByRole('button', { name: await tr(page, 'common.copy') }).click();
    await expect.poll(html).toBe('<p>Schon da.</p><p>zwei</p>');
    await expect(page.locator(EDIT_SEL)).toHaveText('Eins zwei drei');
  });
});

test('Bucheditor: «In Ablage kopieren» lässt den Text stehen', async ({ page }) => {
  await openBookEditor(page);
  const bid = await bookId(page);
  await clear(page, bid);
  const body = card(page).locator('.book-editor-page-body').first();
  await body.click();
  await expect(body).toHaveAttribute('contenteditable', 'true');
  await settleActivation(page);
  const before = await body.textContent();
  const dirty = await data(page, (d) => d.dirtyCount);
  await body.locator('p').first().click({ clickCount: 3 });
  await card(page).getByRole('button', { name: await tr(page, 'ablage.copyToTitle') }).click();
  await expect(toast(page)).toContainText(await tr(page, 'ablage.added'));
  expect((await list(page, bid)).length).toBe(1);
  expect(await body.textContent()).toBe(before);
  expect(await data(page, (d) => d.dirtyCount)).toBe(dirty);
});

test('Buch-Chat: ganze Antwort und markierte Stelle in die Ablage', async ({ page }) => {
  await bootApp(page);
  const bid = Number(await selectSeededBook(page));
  await clear(page, bid);
  const json = (body) => (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const now = new Date().toISOString();
  await page.route(`**/chat/sessions/book/${bid}`, json([{ id: 987701, title: 'Spec', preview: 'F', last_message_at: now }]));
  await page.route('**/chat/session/987701', json({
    id: 987701, book_id: bid, kind: 'book',
    messages: [{ id: 81, role: 'user', content: 'Und?', created_at: now },
      { id: 82, role: 'assistant', content: 'Erster **fetter** Absatz.\n\n- Punkt A\n- Punkt B', created_at: now, context_info: {} }],
  }));
  await page.route('**/jobs/active?type=book-chat*', json({ jobId: null }));
  await page.evaluate(() => window.__app.toggleBookChatCard());
  const msg = page.locator('#book-chat-messages .chat-msg--assistant');
  await expect(msg.locator('.chat-msg-text:visible li')).toHaveCount(2);
  if (process.env.SHOT) await msg.screenshot({ path: `${process.env.SHOT}-chat.png` });
  await msg.getByRole('button', { name: await tr(page, 'ablage.fromAnswer') }).click();
  await expect.poll(async () => (await list(page, bid)).length).toBe(1);
  expect((await passage(page, bid, (await list(page, bid))[0].id)).replace(/>\s+</g, '><'))
    .toBe('<p>Erster <strong>fetter</strong> Absatz.</p><ul><li>Punkt A</li><li>Punkt B</li></ul>');

  await clear(page, bid);
  await msg.locator('.chat-msg-text:visible strong').dblclick();
  await page.keyboard.press(`${mod}+Shift+Digit8`);
  await expect.poll(async () => (await list(page, bid)).map((e) => e.preview)).toEqual(['fetter']);
  await clear(page, bid);
  await page.evaluate(() => document.getSelection().removeAllRanges());
  await msg.locator('.chat-msg-text:visible strong').dblclick();
  const menu = page.locator('.chat-idee-menu');
  await menu.getByRole('menuitem', { name: await tr(page, 'ablage.copyToTitle') }).click();
  await expect.poll(async () => (await list(page, bid)).map((e) => e.preview)).toEqual(['fetter']);
});

test('Revision und Fassung: alter Text in die Ablage', async ({ page }) => {
  await bootApp(page);
  const bid = Number(await selectSeededBook(page));
  await clear(page, bid);
  const pid = await page.evaluate(async (b) => {
    const repo = await window.__testContentRepo();
    const p = await repo.createPage({ book_id: b, name: 'Transport alt', html: '<p>Alter Satz.</p><p>Bleibt.</p>' });
    const s = await repo.savePage(p.id, { html: '<p>Alter Satz.</p><p>Bleibt.</p><p>Mehr.</p>', expected_updated_at: p.updated_at });
    window.__snap = (await (await fetch(`/snapshots/${b}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"label":"T"}' })).json()).snapshot.id;
    await repo.savePage(p.id, { html: '<p>Neuer Satz.</p><p>Bleibt.</p>', expected_updated_at: s.updated_at });
    await window.__app.loadPages();
    await window.__app.selectPage(window.Alpine.store('nav').pages.find((x) => x.id === p.id));
    return p.id;
  }, bid);
  cleanup.push(`/content/pages/${pid}`);
  const snap = await page.evaluate(() => window.__snap);
  cleanup.push(`/snapshots/${bid}/${snap}`);

  await page.waitForSelector('.page-revisions-bar', { state: 'attached' });
  await page.waitForFunction(() => window.Alpine.$data(document.querySelector('.page-revisions-bar')).revisions.length > 1);
  await page.evaluate(() => { const d = window.Alpine.$data(document.querySelector('.page-revisions-bar')); return d.openViewer(d.revisions.find((r) => r.id !== d.revisions[0].id)); });
  const dlg = page.locator('dialog.revision-viewer');
  await expect(dlg.locator('.revision-viewer__content')).toContainText('Alter Satz.');
  await dlg.locator('.revision-viewer__content p').first().click({ clickCount: 3 });
  await dlg.getByRole('button', { name: await tr(page, 'ablage.copyToTitle') }).click();
  await expect.poll(async () => (await list(page, bid)).map((e) => [e.preview, e.page_id])).toEqual([['Alter Satz.', pid]]);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-rev.png` });
  await dlg.locator('.revision-viewer__close').click();
  await clear(page, bid);

  await page.evaluate(() => window.__app.toggleSnapshotsCard());
  await page.waitForFunction((id) => window.Alpine.$data(document.querySelector('.card--snapshots'))?.snapshots?.some((s) => s.id === id), snap);
  await page.evaluate((id) => { const d = window.Alpine.$data(document.querySelector('.card--snapshots')); return d.openSnapshot(d.snapshots.find((s) => s.id === id)); }, snap);
  const sec = page.locator('.snapshot-reader__page', { hasText: 'Transport alt' });
  await expect(sec.locator('del').first()).toBeVisible();
  await page.evaluate(() => document.getSelection().removeAllRanges());
  await sec.getByRole('button', { name: await tr(page, 'ablage.copyToTitle') }).click();
  await expect.poll(async () => (await list(page, bid)).length).toBe(1);
  expect(await passage(page, bid, (await list(page, bid))[0].id)).toBe('<p>Alter Satz.</p><p>Bleibt.</p><p>Mehr.</p>');

  // Markierter Absatz im Vergleich: der alte Wortlaut, nicht der neue.
  await clear(page, bid);
  await sec.evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el.querySelector('.snapshot-reader__diff > *'));
    const g = document.getSelection(); g.removeAllRanges(); g.addRange(r);
  });
  await sec.getByRole('button', { name: await tr(page, 'ablage.copyToTitle') }).click();
  await expect.poll(async () => (await list(page, bid)).map((e) => e.preview)).toEqual(['Alter Satz.']);
  await page.keyboard.press('Escape');
});

test.describe('⌘/Strg+Shift+8 legt die Markierung ab, ohne die Ablage zu öffnen', () => {
  const press = (page) => page.keyboard.press(`${mod}+Shift+Digit8`);
  const stashed = (page, bid) => expect.poll(async () => (await list(page, bid)).map((e) => [e.preview, e.page_id]));

  test('Notebook: Bearbeiten und Lesen, ohne Markierung geht die Leiste auf', async ({ page }) => {
    let pid;
    await enterNotebookEdit(page, { freshPage: 'Transport', onCreated: (id) => { pid = id; cleanup.push(`/content/pages/${id}`); } });
    const bid = await bookId(page);
    await clear(page, bid);
    await seedCaret(page, '<p>Eins zwei drei</p>', 'p', 'end');
    await selectRange(page, 'p', 5, 'p', 9);
    await press(page);
    await stashed(page, bid).toEqual([['zwei', pid]]);
    await expect(page.locator(EDIT_SEL)).toHaveText('Eins zwei drei');
    expect(await page.evaluate(() => window.__app.showAblageCard)).toBe(false);

    await clear(page, bid);
    await page.evaluate(() => window.__app.saveEdit?.());
    await page.waitForFunction(() => !window.__app.editMode);
    await page.locator('.page-view-wrap .page-content-view p').first().click({ clickCount: 3 });
    await press(page);
    await stashed(page, bid).toEqual([['Eins zwei drei', pid]]);
    expect(await page.evaluate(() => window.__app.showAblageCard)).toBe(false);

    await page.evaluate(() => document.getSelection().removeAllRanges());
    await press(page);
    await expect(page.locator('#ablage-card')).toBeVisible();
    expect((await list(page, bid)).length).toBe(1);
  });

  test('Bucheditor: Markierung ablegen, ohne Markierung Panel auf und zu', async ({ page }) => {
    await openBookEditor(page);
    const bid = await bookId(page);
    await clear(page, bid);
    const body = card(page).locator('.book-editor-page-body').first();
    await body.click();
    await expect(body).toHaveAttribute('contenteditable', 'true');
    await settleActivation(page);
    const before = await body.textContent();
    await body.locator('p').first().click({ clickCount: 3 });
    await press(page);
    await expect.poll(async () => (await list(page, bid)).length).toBe(1);
    expect((await list(page, bid))[0].page_id).not.toBeNull();
    expect(await body.textContent()).toBe(before);
    expect(await data(page, (d) => d.ablageOpen)).toBe(false);
    await page.evaluate(() => document.getSelection().collapseToEnd());
    await press(page);
    await expect(card(page).locator('.book-editor-ablage')).toBeVisible();
    await press(page);
    await expect(card(page).locator('.book-editor-ablage')).toBeHidden();
    expect((await list(page, bid)).length).toBe(1);
  });

  test('Andere Karten und Textfelder: reiner Text; ohne Markierung passiert nichts', async ({ page }) => {
    await bootApp(page);
    const bid = Number(await selectSeededBook(page));
    await clear(page, bid);
    await page.evaluate(() => {
      const box = document.createElement('div');
      box.id = 'spec-box';
      box.innerHTML = '<div><b>Befund</b> <button>Knopf</button></div><p>Zweite Zeile</p><textarea>Alpha Beta</textarea>';
      document.querySelector('main, body').prepend(box);
      document.getSelection().removeAllRanges();
    });
    await press(page);
    // Ohne Markierung geht das Panel auf und nimmt den Fokus (von dort legt das Kürzel
    // nichts ab): abwarten und wieder schliessen.
    await expect(page.locator('#ablage-panel .ablage-panel__scroll')).toBeFocused();
    await press(page);
    await expect(page.locator('#ablage-panel')).toBeHidden();
    expect(await list(page, bid)).toEqual([]);
    await page.evaluate(() => {
      const r = document.createRange(); r.selectNodeContents(document.querySelector('#spec-box p'));
      const s = document.getSelection(); s.removeAllRanges(); s.addRange(r);
    });
    await press(page);
    await stashed(page, bid).toEqual([['Zweite Zeile', null]]);
    await page.evaluate(() => { const t = document.querySelector('#spec-box textarea'); t.focus(); t.setSelectionRange(6, 10); });
    await press(page);
    await expect.poll(async () => (await list(page, bid)).map((e) => e.preview).sort()).toEqual(['Beta', 'Zweite Zeile']);
  });
});
