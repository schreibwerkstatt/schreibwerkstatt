// Die zwei Owner-Leisten (Notebook-Leseansicht, Bucheditor) gegen die ECHTE App:
// Tastatur an den Karten-Knöpfen, Sperre während des Übernehmens, App-Titel,
// gelöschte Stellen, schmale Ansicht, Sprung im langen Manuskript.
// Leser-Seite und Übernehmen selbst: share-review.spec.js.

const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const RAIL = 'aside.comment-rail:not(.book-editor-comments)';
const VIEW = '#editor-card .page-content-view:not(.page-content-view--editing)';
const ACCEPT = /Übernehmen|Accept/;

let pages = [];
test.afterEach(async ({ page }) => {
  for (const id of pages) await page.request.delete(`/content/pages/${id}`).catch(() => {});
  pages = [];
});

async function addPage(page, html, name = 'E2E Leiste') {
  const id = await page.evaluate(async ([h, n]) => {
    const nav = window.Alpine.store('nav');
    const first = nav.pages[0];
    const r = await fetch('/content/pages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ book_id: nav.selectedBookId, chapter_id: first.chapter_id || undefined, name: n, html: h }) });
    const created = await r.json();
    nav.pages = [...nav.pages, { ...created, chapterName: first.chapterName }];
    return created.id;
  }, [html, name]);
  pages.push(id);
  return id;
}

// Review-Link auf den Abschnitt + Beiträge [{ quote, suggestion?, erase?, body?, block? }].
async function seedComments(page, pageId, items) {
  return page.evaluate(async ([pid, list]) => {
    const j = async (url, body) => (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
    const link = await j('/share/api/links', { kind: 'page', page_id: pid, mode: 'review', reviewers: ['Lea'] });
    const html = (await (await fetch('/content/pages/' + pid, { cache: 'no-store' })).json()).html;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const blocks = [...doc.querySelectorAll('[data-bid]')];
    for (const c of list) {
      const b = blocks[c.block || 0];
      const at = b.textContent.indexOf(c.quote);
      await j(`/share/${link.token}/comment`, { body: c.body || '', suggestion: c.suggestion, suggestion_delete: c.erase || undefined, reader_token: 'rLeaToken0001', anchor_bid: b.getAttribute('data-bid'), anchor_quote: c.quote, anchor_start: at, anchor_end: at + c.quote.length });
    }
    return link.token;
  }, [pageId, items]);
}

async function openInNotebook(page, pageId) {
  await page.evaluate(async (pid) => { await window.__app.selectPage(window.Alpine.store('nav').pages.find(x => x.id === pid)); }, pageId);
  await expect(page.locator(VIEW)).toBeVisible();
  await page.evaluate(async () => {
    const d = window.Alpine.$data(document.querySelector('[x-data="editorCommentsCard"]'));
    await d.loadBookComments();
  });
  await expect.poll(() => page.evaluate(() => window.Alpine.$data(document.querySelector('[x-data="editorCommentsCard"]')).commentTotalCount)).toBeGreaterThan(0);
  await page.evaluate(() => {
    const d = window.Alpine.$data(document.querySelector('[x-data="editorCommentsCard"]'));
    if (!d.commentRailVisible) d.toggleRail();
  });
  await expect(page.locator(RAIL)).toBeVisible();
}

async function openInBookEditor(page) {
  await page.evaluate(() => window.__app.toggleBookEditorCard());
  await expect(page.locator('.card--bookeditor .book-editor-page-body').first()).toBeVisible({ timeout: 15000 });
  await page.evaluate(async () => {
    const d = window.Alpine.$data(document.querySelector('.card--bookeditor'));
    await d._loadBookComments();
    if (!d.commentRailVisible) d.toggleCommentRail();
  });
}
const pageHtml = async (page, id) => (await (await page.request.get(`/content/pages/${id}`)).json()).html;

test('Enter auf «Übernehmen» löst den Knopf aus, nicht nur die Auswahl', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const id = await addPage(page, '<p>Der Hund bellt laut.</p>');
  await seedComments(page, id, [{ quote: 'laut', suggestion: 'leise' }]);
  await openInNotebook(page, id);
  await page.locator(RAIL).locator('.btn-compact', { hasText: ACCEPT }).first().focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => pageHtml(page, id)).toContain('bellt leise');
});

test('⌘/Strg+Shift+L blendet die Kommentare in beiden Editoren aus und ein', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const id = await addPage(page, '<p>Der Hund bellt laut.</p>');
  await seedComments(page, id, [{ quote: 'laut', suggestion: 'leise' }]);
  await openInNotebook(page, id);
  await page.locator(RAIL).locator('.btn-compact', { hasText: ACCEPT }).first().focus();
  await page.keyboard.press('Control+Shift+L');
  await expect(page.locator(RAIL)).toBeHidden();
  await expect(page.locator('#main-content'), 'Fokus fällt nicht ins Leere').toBeFocused();
  await page.keyboard.press('Control+Shift+L');
  await expect(page.locator(RAIL)).toBeVisible();

  await openInBookEditor(page);
  const bookRail = page.locator('.book-editor-comments');
  await expect(bookRail).toBeVisible();
  await page.keyboard.press('Control+Shift+L');
  await expect(bookRail).toBeHidden();
  await page.keyboard.press('Control+Shift+L');
  await expect(bookRail).toBeVisible();
});

test('während des Übernehmens ist Bearbeiten gesperrt, danach zeigt der Editor den neuen Text', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const id = await addPage(page, '<p>Der Hund bellt laut.</p>');
  await seedComments(page, id, [{ quote: 'laut', suggestion: 'leise' }]);
  await openInNotebook(page, id);
  let release;
  const gate = new Promise(r => { release = r; });
  await page.route(`**/content/pages/${id}*`, async (route) => {
    if (route.request().method() === 'PUT') await gate;
    await route.continue();
  });
  await page.locator(RAIL).locator('.btn-compact', { hasText: ACCEPT }).first().click();
  await expect.poll(() => page.evaluate(() => window.__app.saveApplying)).not.toBeNull();
  await page.evaluate(() => window.__app.startEdit());
  expect(await page.evaluate(() => window.__app.editMode)).toBe(false);
  release();
  await expect(page.locator(VIEW)).toContainText('leise');
  await expect.poll(() => page.evaluate(() => window.__app.saveApplying)).toBeNull();
  await page.evaluate(() => window.__app.startEdit());
  await expect(page.locator('#editor-card .page-content-view--editing')).toContainText('leise');
  await page.unroute(`**/content/pages/${id}*`);
});

test('nach dem Klick auf den App-Titel hat die Leiste ihre Kommentare noch', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const id = await addPage(page, '<p>Der Hund bellt laut.</p>');
  await seedComments(page, id, [{ quote: 'laut', body: 'Frage' }]);
  await openInNotebook(page, id);
  await page.evaluate(() => window.__app.resetView());
  await page.evaluate(async (pid) => { await window.__app.selectPage(window.Alpine.store('nav').pages.find(x => x.id === pid)); }, id);
  await expect.poll(() => page.evaluate(() => window.__app.pageCommentTotal)).toBe(1);
});

test('schmale Ansicht: Text und gewählter Kommentar sind zugleich im Bild', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await bootApp(page);
  await selectSeededBook(page);
  const id = await addPage(page, Array.from({ length: 60 }, (_, i) => `<p>Absatz Nummer ${i} mit etwas Text dahinter.</p>`).join(''));
  await seedComments(page, id, [{ quote: 'Nummer 40', body: 'Hier stockt es.', block: 40 }]);
  await openInNotebook(page, id);
  const card = page.locator(`${RAIL} .comment-rail__thread`).first();
  await card.locator('.comment-rail__comment').first().click();
  const p = page.locator(VIEW).locator('p', { hasText: 'Nummer 40' });
  await expect.poll(async () => {
    const [a, c, top] = [await p.boundingBox(), await card.boundingBox(), await page.locator(VIEW).boundingBox()];
    return a.y >= Math.max(0, top.y) && a.y + a.height <= c.y && Math.round(c.y + c.height) === 900;
  }).toBe(true);
  await card.locator('.comment-rail__sheet-close').click();
  await expect(card).not.toHaveClass(/--selected/);
});

test('Bucheditor: gelöschter Absatz bleibt als Karte, ablehnen geht noch', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const id = await addPage(page, '<p>Der Hund bellt laut.</p><p>Bleibt.</p>');
  await seedComments(page, id, [{ quote: 'laut', suggestion: 'leise' }]);
  const r = await page.request.put(`/content/pages/${id}`, { data: { html: '<p>Bleibt.</p>', source: 'main' } });
  expect(r.ok()).toBe(true);
  await openInBookEditor(page);
  const card = page.locator('.card--bookeditor .comment-rail__thread--gone');
  await expect(card).toBeVisible();
  await expect(card.locator('.comment-suggestion .btn-compact', { hasText: ACCEPT })).toBeHidden();
  await card.locator('.comment-suggestion .btn-compact', { hasText: /Ablehnen|Reject/ }).click();
  await expect(card.locator('.comment-suggestion__state--rejected')).toBeVisible();
});

for (const full of [false, true]) {
  test(`Bucheditor: Sprung landet im langen Manuskript auf der Stelle${full ? ' (Vollbild)' : ''}`, async ({ page }) => {
    await bootApp(page);
    await selectSeededBook(page);
    const long = Array.from({ length: 45 }, (_, i) => `<p>Absatz ${i}. ${'Ein längerer Satz, der die Zeile füllt. '.repeat(6)}</p>`).join('');
    let last;
    for (let i = 0; i < 8; i++) last = await addPage(page, long, `Lang ${i}`);
    await seedComments(page, last, [{ quote: 'Absatz 10', body: 'Hier.', block: 10 }]);
    await openInBookEditor(page);
    if (full) await page.evaluate(() => document.querySelector('.card--bookeditor').requestFullscreen());
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      const d = window.Alpine.$data(document.querySelector('.card--bookeditor'));
      d._recomputeCommentThreads();
      d.selectCommentThread(d.commentThreads.find(t => t.root.body === 'Hier.').root.id);
    });
    const at = () => page.evaluate((pid) => {
      const r = CSS.highlights.get('book-editor-comment-anchor-active');
      return Math.round([...r][0].getBoundingClientRect().top);
    }, last);
    await expect.poll(at, { timeout: 5000 }).toBeGreaterThan(60);
    await expect.poll(at, { timeout: 5000 }).toBeLessThan(300);
    if (full) await page.evaluate(() => document.exitFullscreen());
  });
}

test('Streichung übernehmen: die Stelle fällt samt Leerraum weg', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const id = await addPage(page, '<p>Der sehr alte Hund bellt.</p>');
  await seedComments(page, id, [{ quote: 'sehr alte', erase: true }]);
  await openInNotebook(page, id);
  await page.locator(RAIL).locator('.btn-compact', { hasText: ACCEPT }).first().click();
  await expect.poll(() => pageHtml(page, id)).toMatch(/>Der Hund bellt\.</);
});

test('Baum-Plakette öffnet den Abschnitt mit offener Leiste und gewähltem Kommentar', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const id = await addPage(page, '<p>Der Hund bellt laut.</p>', 'E2E Plakette');
  await seedComments(page, id, [{ quote: 'laut', body: 'Frage' }]);
  await page.evaluate(() => window.__app.refreshShareCommentCounts());
  await expect.poll(() => page.evaluate((pid) => window.Alpine.store('badges').shareCommentCounts[pid], id)).toBe(1);
  await page.evaluate((pid) => window.__app.openPageComments(pid), id);
  await expect(page.locator(VIEW)).toContainText('bellt laut');
  await expect(page.locator(`${RAIL} .comment-rail__thread--selected`)).toContainText('Frage');
});

test('Abschnitt mit Leser-Link löschen: Rückfrage nennt Link und Kommentare, danach ist der Link zu', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const id = await addPage(page, '<p>Der Hund bellt laut.</p>', 'E2E Löschen');
  const token = await seedComments(page, id, [{ quote: 'laut', body: 'Frage' }]);
  const asked = page.evaluate((pid) => window.__app.confirmDeletePage('E2E Löschen', pid), id);
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toContainText(/1 Link für Leser mit 1 Kommentar|1 reader link with 1 comment/);
  await page.keyboard.press('Escape');
  expect(await asked).toBeFalsy(); // Esc = nicht entschieden

  await page.request.delete(`/content/pages/${id}`);
  expect((await page.request.get(`/share/${token}`)).status()).toBe(410);
});

test('langer Beitrag: gekappt nur, wenn mehrere Zeilen verdeckt wären (beide Leisten)', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const id = await addPage(page, '<p>Der Hund bellt laut.</p>');
  await seedComments(page, id, [
    { quote: 'Hund', body: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].join('\n') },
    { quote: 'laut', body: 'Das klingt an dieser Stelle noch zu hart. '.repeat(30) },
  ]);
  const check = async (rail) => {
    const long = rail.locator('.comment-rail__thread', { hasText: 'zu hart' });
    const short = rail.locator('.comment-rail__thread').filter({ hasNotText: 'zu hart' }).filter({ hasText: 'Hund' });
    const hidden = (t) => t.locator('.comment-rail__body').first().evaluate(el => el.scrollHeight - el.clientHeight);
    await expect(long.locator('.comment-rail__more')).toBeVisible();
    expect(await hidden(long)).toBeGreaterThan(40);
    await expect(short.locator('.comment-rail__more')).toBeHidden();
    expect(await hidden(short)).toBeLessThanOrEqual(1);
    await long.locator('.comment-rail__more').click();
    await expect.poll(() => hidden(long)).toBeLessThanOrEqual(1);
    await expect(long.locator('.comment-rail__more')).toHaveAttribute('aria-expanded', 'true');
  };
  await openInNotebook(page, id);
  await check(page.locator(RAIL));
  await openInBookEditor(page);
  await check(page.locator('aside.comment-rail.book-editor-comments'));
});
