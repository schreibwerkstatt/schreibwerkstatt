// Ablage (docs/ablage.md) gegen die ECHTE App.
//
// Warum E2E: die Zusagen hängen an echter Selection und an den Undo-Verläufen
// der Editoren — erst ablegen, dann entfernen (ein Undo-Schritt), Einfügen am
// Caret aus der Leiste (der Knopf darf die Markierung nicht stehlen), und im
// Bucheditor teilt sich das Panel die rechte Spalte mit der Kommentar-Leiste.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit, seedCaret, selectRange } = require('./_helpers/notebook');
const { card, data, openBookEditor, settleActivation } = require('./_helpers/book-editor');
const { bootApp, selectSeededBook, ensureSecondBook } = require('./_helpers/app');

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
// Doppeltes Leerzeichen nach dem Löschen setzt der Browser als NBSP.
const editText = (page) => page.evaluate((s) => document.querySelector(s).textContent.replace(/\u00a0/g, ' '), EDIT_SEL);
const stashList = (page) => page.evaluate(async () => {
  const bid = window.Alpine.store('nav').selectedBookId;
  return (await (await fetch(`/stash/${bid}`)).json()).entries;
});

const tr = (page, key) => page.evaluate((k) => window.__app.t(k), key);

// Passage direkt ablegen (Seed), liefert die Zeile.
const seedStash = (page, html, pageId = null) => page.evaluate(async ({ html, pageId }) => {
  const bid = window.Alpine.store('nav').selectedBookId;
  const r = await fetch(`/stash/${bid}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ html, page_id: pageId }),
  });
  if (!r.ok) throw new Error('stash POST ' + r.status);
  return r.json();
}, { html, pageId });

// Ablage-Panel im Bucheditor öffnen (der Knopf in der Kopfleiste).
async function openBookEditorAblage(page) {
  await card(page).getByRole('button', { name: /Ablage ein-\/ausblenden|Show\/hide stash/ }).click();
  await expect(card(page).locator('.book-editor-ablage')).toBeVisible();
}

async function clearStash(page) {
  await page.evaluate(async () => {
    const bid = window.Alpine.store('nav').selectedBookId;
    const { entries } = await (await fetch(`/stash/${bid}`)).json();
    for (const e of entries) await fetch(`/stash/${bid}/${e.id}`, { method: 'DELETE' });
  }).catch(() => {});
}

test.describe('Ablage — Notebook-Editor', () => {
  let pageId = null;
  test.afterEach(async ({ page }) => {
    await clearStash(page);
    if (pageId) await page.evaluate((pid) => window.__app.deletePageById(pid, { confirm: false }), pageId).catch(() => {});
    pageId = null;
  });

  test('Ablegen entfernt die Markierung (ein Undo-Schritt), Einfügen setzt sie am Caret ein', async ({ page }) => {
    pageId = await enterNotebookEdit(page, { freshPage: 'Ablage', onCreated: (id) => { pageId = id; } });
    await clearStash(page);
    await seedCaret(page, '<p>Eins zwei drei</p>', 'p', 'end');
    await selectRange(page, 'p', 5, 'p', 9);
    await expect(page.locator('.edit-bubble-btn--stash')).toHaveCount(1);

    await page.evaluate(() => window.__app.moveSelectionToStash());
    await expect.poll(() => editText(page)).toBe('Eins  drei');
    const [entry] = await stashList(page);
    expect(entry.preview).toContain('zwei');
    expect(entry.page_id).toBe(pageId);

    // Undo holt den Text zurück, die Passage bleibt abgelegt.
    await page.keyboard.press(`${mod}+z`);
    await expect.poll(() => editText(page)).toBe('Eins zwei drei');
    expect((await stashList(page)).length).toBe(1);

    // Leiste öffnen, Caret ans Ende, «Einfügen»: mousedown.prevent hält den Caret.
    await page.evaluate(() => window.__app.toggleAblageCard());
    const item = page.locator('#ablage-card .ablage-item').filter({ hasText: 'zwei' });
    await expect(item).toBeVisible();
    await seedCaret(page, '<p>Eins zwei drei</p>', 'p', 'end');
    await item.locator('.ablage-item-insert').click();
    await expect.poll(() => editText(page)).toBe('Eins zwei dreizwei');
    expect((await stashList(page)).length).toBe(1);

    // Einfügen ist ein eigener Undo-Schritt.
    await page.locator(EDIT_SEL).focus();
    await page.keyboard.press(`${mod}+z`);
    await expect.poll(() => editText(page)).toBe('Eins zwei drei');
  });

  test('Text ändert sich während des Ablegens: Passage bleibt stehen, liegt aber in der Ablage', async ({ page }) => {
    pageId = await enterNotebookEdit(page, { freshPage: 'Ablage', onCreated: (id) => { pageId = id; } });
    await clearStash(page);
    await seedCaret(page, '<p>Eins zwei drei</p>', 'p', 'end');
    await selectRange(page, 'p', 5, 'p', 9);

    // POST anhalten, bis im markierten Bereich getippt wurde.
    let release;
    const gate = new Promise((r) => { release = r; });
    let hit;
    const posted = new Promise((r) => { hit = r; });
    await page.route(/\/stash\/\d+$/, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      hit();
      await gate;
      await route.continue();
    });
    const moving = page.evaluate(() => window.__app.moveSelectionToStash());
    await posted;
    await selectRange(page, 'p', 7, 'p', 7);
    await page.keyboard.type('X');
    await expect.poll(() => editText(page)).toBe('Eins zwXei drei');
    release();
    await moving;

    await expect(page.locator('.job-toast--warn')).toContainText(await tr(page, 'ablage.movedKept'));
    expect(await editText(page)).toBe('Eins zwXei drei');
    const entries = await stashList(page);
    expect(entries.length).toBe(1);
    expect(entries[0].preview).toContain('zwei');
  });
});

test.describe('Ablage — Liste', () => {
  // Name sortiert hinter das Seed-Buch: Folge-Specs wählen `books[0]`.
  const TARGET_BOOK = 'zz-Ablage-Zielbuch';
  let targetBookId = null;
  test.afterEach(async ({ page }) => {
    await clearStash(page);
    if (targetBookId) {
      await page.evaluate((id) => fetch(`/content/books/${id}`, { method: 'DELETE', credentials: 'same-origin' }), targetBookId).catch(() => {});
    }
    targetBookId = null;
  });

  test('Herkunft in ein anderes Buch verschoben: «Herkunft nicht mehr im Buch», die andere Passage zeigt ihren Abschnitt', async ({ page }) => {
    await bootApp(page);
    const bookId = await selectSeededBook(page);
    await clearStash(page);
    const otherBook = await ensureSecondBook(page, TARGET_BOOK);
    targetBookId = otherBook;
    const { movedId, stayId } = await page.evaluate(async (bid) => {
      const { contentRepo } = await import('/js/repo/content.js');
      const created = await contentRepo.createPage({ book_id: parseInt(bid, 10), name: 'Wanderabschnitt', html: '<p>Start.</p>' });
      await window.__app.loadPages();
      return { movedId: created.id, stayId: window.Alpine.store('nav').pages.find((p) => p.id !== created.id).id };
    }, bookId);
    await seedStash(page, '<p>Gewanderte Passage</p>', movedId);
    await seedStash(page, '<p>Gebliebene Passage</p>', stayId);

    // Derselbe Weg wie «In anderes Buch» im Buchorganizer (crud.js#movePageToBook).
    await page.evaluate(async ({ id, target, source }) => {
      const { contentRepo } = await import('/js/repo/content.js');
      await contentRepo.movePage(id, { target_book_id: target }, { sourceBookId: parseInt(source, 10) });
      window.__app._removePageFromTree(id);
    }, { id: movedId, target: otherBook, source: bookId });

    await page.evaluate(() => window.__app.toggleBookEditorCard());
    await expect(card(page).locator('.book-editor-page-body').first()).toBeVisible({ timeout: 15000 });
    await openBookEditorAblage(page);
    const gone = await tr(page, 'ablage.originGone');
    const moved = card(page).locator('.ablage-item').filter({ hasText: 'Gewanderte Passage' });
    const stayed = card(page).locator('.ablage-item').filter({ hasText: 'Gebliebene Passage' });
    await expect(moved.getByText(gone)).toBeVisible();
    await expect(moved.locator('.entity-ref')).toHaveCount(0);
    await expect(stayed.locator('.entity-ref')).toHaveCount(1);
    await expect(stayed.getByText(gone)).toBeHidden();
  });

  test('Löschen scheitert (Netzfehler, 500 ohne JSON): Meldung, Passage bleibt', async ({ page }) => {
    await openBookEditor(page);
    await clearStash(page);
    await seedStash(page, '<p>Bleibende Passage</p>');
    await page.evaluate(() => { window.__app.appConfirm = async () => true; });
    await openBookEditorAblage(page);
    const item = card(page).locator('.ablage-item').filter({ hasText: 'Bleibende Passage' });
    await expect(item).toBeVisible();
    const msg = await tr(page, 'ablage.error.delete');

    for (const fail of [
      (route) => route.abort('failed'),
      (route) => route.fulfill({ status: 500, contentType: 'text/html', body: '<html>Bad Gateway</html>' }),
    ]) {
      await page.evaluate(() => window.__app._dismissJobToast());
      await page.route(/\/stash\/\d+\/\d+$/, (route) => (route.request().method() === 'DELETE' ? fail(route) : route.fallback()));
      await item.locator('.ablage-item-menu').click();
      await page.getByRole('menuitem', { name: /^(Löschen|Delete)$/ }).click();
      await expect(page.locator('.job-toast--err')).toContainText(msg);
      await expect(item).toBeVisible();
      await page.unroute(/\/stash\/\d+\/\d+$/);
      expect((await stashList(page)).length).toBe(1);
      await page.keyboard.press('Escape');
    }
  });
});

test.describe('Ablage — Bucheditor', () => {
  test.afterEach(async ({ page }) => { await clearStash(page); });

  test('Panel in der rechten Spalte, im Wechsel mit der Kommentar-Leiste', async ({ page }) => {
    await openBookEditor(page);
    await card(page).getByRole('button', { name: /Ablage ein-\/ausblenden|Show\/hide stash/ }).click();
    await expect(card(page).locator('.book-editor-ablage')).toBeVisible();
    await expect(card(page).locator('.book-editor-layout')).toHaveClass(/book-editor-layout--ablage/);
    await expect(card(page).locator('.book-editor-ablage .card-empty')).toBeVisible();

    await data(page, (d) => d.toggleCommentRail());
    expect(await data(page, (d) => d.ablageOpen)).toBe(false);
    await data(page, (d) => d.toggleAblagePanel());
    expect(await data(page, (d) => [d.ablageOpen, d.commentRailVisible])).toEqual([true, false]);
  });

  test('Kopf-Knopf legt die Markierung im aktiven Abschnitt ab, ein Undo holt sie zurück', async ({ page }) => {
    await openBookEditor(page);
    await clearStash(page);
    const body = card(page).locator('.book-editor-page-body').first();
    await body.click();
    await expect(body).toHaveAttribute('contenteditable', 'true');
    await settleActivation(page);
    const moveBtn = card(page).getByRole('button', { name: /^(In Ablage verschieben|Move to stash)$/ });
    await expect(moveBtn).toBeDisabled();

    // Erstes Wort des ersten Absatzes markieren.
    const word = await page.evaluate(() => {
      const el = document.querySelector('.book-editor-page-body[contenteditable="true"]');
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode()) && !/\S{3,}/.test(n.data));
      const m = /\S{3,}/.exec(n.data);
      const r = document.createRange();
      r.setStart(n, m.index);
      r.setEnd(n, m.index + m[0].length);
      const sel = document.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      return m[0];
    });
    const before = await body.textContent();
    await expect(moveBtn).toBeEnabled();
    await moveBtn.click();

    await expect.poll(async () => (await stashList(page)).length).toBe(1);
    expect((await stashList(page))[0].preview).toContain(word);
    await expect.poll(async () => (await body.textContent()).length).toBe(before.length - word.length);
    expect(await data(page, (d) => d.dirtyCount)).toBeGreaterThan(0);

    await page.keyboard.press(`${mod}+z`);
    await expect.poll(() => body.textContent()).toBe(before);
  });

  test('Einfügen am Caret des aktiven Abschnitts; Strukturblöcke gesperrt («im Notebook-Editor einfügen»)', async ({ page }) => {
    await openBookEditor(page);
    await clearStash(page);
    await seedStash(page, 'Einschubwort');
    await seedStash(page, '<table><tbody><tr><td>Zellinhalt</td></tr></tbody></table>');
    const body = card(page).locator('.book-editor-page-body').first();
    await body.click();
    await expect(body).toHaveAttribute('contenteditable', 'true');
    await settleActivation(page);
    await page.keyboard.press('End');
    const before = await body.textContent();
    await openBookEditorAblage(page);

    // Tabelle: Knopf gesperrt mit Hinweis, auch der direkte Aufruf fasst nichts an.
    const table = card(page).locator('.ablage-item').filter({ hasText: 'Zellinhalt' });
    const tableBtn = table.locator('.ablage-item-insert');
    await expect(tableBtn).toBeDisabled();
    await expect(tableBtn).toHaveAttribute('data-tip', await tr(page, 'ablage.insertNeedsNotebook'));
    await data(page, (d) => d.ablageInsertPassage({ html: '<table><tbody><tr><td>Zellinhalt</td></tr></tbody></table>' }));
    expect(await body.textContent()).toBe(before);
    expect(await body.locator('table').count()).toBe(0);

    // Fliesstext: am Caret, Block wird dirty, ein Undo nimmt ihn zurück.
    const text = card(page).locator('.ablage-item').filter({ hasText: 'Einschubwort' });
    await expect(text.locator('.ablage-item-insert')).toBeEnabled();
    await text.locator('.ablage-item-insert').click();
    await expect.poll(() => body.textContent()).toContain('Einschubwort');
    expect((await body.textContent()).length).toBe(before.length + 'Einschubwort'.length);
    expect(await data(page, (d) => d.dirtyCount)).toBeGreaterThan(0);
    expect((await stashList(page)).length).toBe(2);
    await body.focus();
    await page.keyboard.press(`${mod}+z`);
    await expect.poll(() => body.textContent()).toBe(before);
  });
});

// ── Befunde der Code-Analyse (23.12.) ────────────────────────────────────────
test.describe('Ablage — Laden und Caret', () => {
  test.afterEach(async ({ page }) => { await clearStash(page); });

  // x-effect="ablageShown(…)" darf nur auf die Sichtbarkeit reagieren: liest
  // der Effekt den Lade-Zustand mit, lädt jedes Öffnen und jeder Live-Abgleich doppelt.
  test('Öffnen und Live-Abgleich laden die Liste je genau einmal', async ({ page }) => {
    await openBookEditor(page);
    await clearStash(page);
    await seedStash(page, '<p>Zählpassage</p>');
    const gets = [];
    page.on('request', (r) => { if (r.method() === 'GET' && /\/stash\/\d+(\?|$)/.test(r.url())) gets.push(r.url()); });
    await openBookEditorAblage(page);
    await expect(card(page).locator('.ablage-item').filter({ hasText: 'Zählpassage' })).toBeVisible();
    await page.waitForTimeout(400);
    expect(gets.length).toBe(1);

    gets.length = 0;
    await page.evaluate(() => {
      const bookId = window.Alpine.store('nav').selectedBookId;
      window.dispatchEvent(new CustomEvent('ablage:changed', { detail: { bookId } }));
    });
    await page.waitForTimeout(400);
    expect(gets.length).toBe(1);
  });

  // Markierung wandert ins Panel (Klick in die Liste, Aktionsmenü): Einfügen geht an die
  // zuletzt im Abschnitt gesetzte Stelle, nicht ans Abschnittsende.
  test('Bucheditor: Einfügen ohne Caret im Text geht an die zuletzt gesetzte Stelle', async ({ page }) => {
    await openBookEditor(page);
    await clearStash(page);
    await seedStash(page, '<p>Merkwort</p>');
    const body = card(page).locator('.book-editor-page-body').first();
    await body.click();
    await expect(body).toHaveAttribute('contenteditable', 'true');
    await settleActivation(page);
    await page.keyboard.press(`${mod}+Home`);
    const before = await body.textContent();
    await openBookEditorAblage(page);
    const item = card(page).locator('.ablage-item').filter({ hasText: 'Merkwort' });
    await expect(item).toBeVisible();
    // Klick in den Anriss: die Markierung wandert aus dem Abschnitt ins Panel.
    await item.locator('.ablage-item-preview').click();
    expect(await page.evaluate(() => document.querySelector('.book-editor-page-body[contenteditable="true"]')
      .contains(document.getSelection().anchorNode))).toBe(false);
    await item.locator('.ablage-item-insert').click();
    await expect.poll(() => body.textContent()).toContain('Merkwort');
    expect((await body.textContent()).trimStart().startsWith('Merkwort')).toBe(true);
    expect((await body.textContent()).length).toBe(before.length + 'Merkwort'.length);
  });

  // Ablegen über eine Absatzgrenze: kein eingebackenes Inline-`style` im Block.
  test('Bucheditor: Ablegen über zwei Absätze lässt kein style-Attribut zurück', async ({ page }) => {
    await openBookEditor(page);
    await clearStash(page);
    const body = card(page).locator('.book-editor-page-body').first();
    await body.click();
    await expect(body).toHaveAttribute('contenteditable', 'true');
    await settleActivation(page);
    const ok = await page.evaluate(() => {
      const el = document.querySelector('.book-editor-page-body[contenteditable="true"]');
      const ps = [...el.querySelectorAll('p')].filter((p) => p.textContent.length > 8);
      if (ps.length < 2) return false;
      const t1 = ps[0].firstChild; const t2 = ps[1].firstChild;
      if (t1?.nodeType !== 3 || t2?.nodeType !== 3) return false;
      const r = document.createRange();
      r.setStart(t1, Math.floor(t1.data.length / 2));
      r.setEnd(t2, Math.floor(t2.data.length / 2));
      const sel = document.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      return true;
    });
    expect(ok).toBe(true);
    await card(page).getByRole('button', { name: /^(In Ablage verschieben|Move to stash)$/ }).click();
    await expect.poll(async () => (await stashList(page)).length).toBe(1);
    await expect.poll(() => data(page, (d) => d.dirtyCount)).toBeGreaterThan(0);
    expect(await body.evaluate((el) => el.innerHTML)).not.toMatch(/\sstyle=/);
  });
});

test.describe('Ablage — Notiz, Suche, Vermerk', () => {
  test.afterEach(async ({ page }) => { await clearStash(page); });

  test('Notiz über das Aktionsmenü, Suche filtert, Einfügen setzt den Vermerk', async ({ page }) => {
    await openBookEditor(page);
    await clearStash(page);
    await seedStash(page, '<p>Apfelbaum im Garten</p>');
    await seedStash(page, '<p>Birnenkompott</p>');
    const body = card(page).locator('.book-editor-page-body').first();
    await body.click();
    await expect(body).toHaveAttribute('contenteditable', 'true');
    await settleActivation(page);
    await openBookEditorAblage(page);
    const panel = card(page).locator('.book-editor-ablage');
    const apfel = panel.locator('.ablage-item').filter({ hasText: 'Apfelbaum' });

    // Notiz: Menü → Feld → Cmd+S speichert und schliesst.
    await apfel.locator('.ablage-item-menu').click();
    await page.getByRole('menuitem', { name: await tr(page, 'ablage.noteAdd') }).click();
    const input = apfel.locator('.ablage-note-input');
    await expect(input).toBeFocused();
    await input.fill('für die Rückblende');
    await page.keyboard.press(`${mod}+s`);
    await expect(apfel.locator('.ablage-item-note')).toHaveText('für die Rückblende');
    await expect(input).toHaveCount(0);
    expect((await stashList(page)).find((e) => e.preview.includes('Apfel')).note).toBe('für die Rückblende');

    // Suche trifft die Notiz; die andere Passage fällt weg.
    await panel.locator('.filter-search-input').fill('rückblende');
    await expect(panel.locator('.ablage-item')).toHaveCount(1);
    await expect(apfel).toBeVisible();
    await panel.locator('.filter-search-input').fill('nichtda');
    await expect(panel.getByText(await tr(page, 'ablage.noMatch'))).toBeVisible();
    await panel.getByRole('button', { name: await tr(page, 'search.clear') }).click();
    await expect(panel.locator('.ablage-item')).toHaveCount(2);

    // Einfügen holt das HTML, setzt es ein und vermerkt «eingefügt».
    await page.keyboard.press(`${mod}+End`);
    await body.click();
    await page.keyboard.press(`${mod}+End`);
    const birne = panel.locator('.ablage-item').filter({ hasText: 'Birnenkompott' });
    await expect(birne.locator('.badge')).toBeHidden();
    await birne.locator('.ablage-item-insert').click();
    await expect.poll(() => body.textContent()).toContain('Birnenkompott');
    await expect(birne.locator('.badge')).toBeVisible();
    expect((await stashList(page)).find((e) => e.preview.includes('Birne')).inserted_at).toBeTruthy();
  });
});
