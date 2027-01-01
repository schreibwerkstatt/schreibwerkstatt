// Ablage (docs/ablage.md) gegen die ECHTE App.
//
// Warum E2E: die Zusagen hängen an echter Selection und an den Undo-Verläufen
// der Editoren — erst ablegen, dann entfernen (ein Undo-Schritt), Einfügen am
// Caret aus der Leiste (der Knopf darf die Markierung nicht stehlen), und im
// Bucheditor teilt sich das Panel die rechte Spalte mit der Kommentar-Leiste.

const { test, expect } = require('./_helpers/warm-app');
const { EDIT_SEL, enterNotebookEdit, seedCaret, selectRange } = require('./_helpers/notebook');
const { card, data, openBookEditor: openBookEditorCard, settleActivation } = require('./_helpers/book-editor');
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

// Die Datei teilt sich eine App (warm-app.js): das Panel kann vom vorigen Test
// noch offen stehen, und der Knopf schaltet um.
async function openBookEditor(page) {
  await openBookEditorCard(page);
  await page.evaluate(() => { window.__app.ablagePanelOpen = false; });
}

// Ablage-Panel im Bucheditor öffnen (der Knopf in der Kopfleiste).
async function openBookEditorAblage(page) {
  await card(page).getByRole('button', { name: /Ablage ein-\/ausblenden|Show\/hide stash/ }).click();
  await expect(page.locator('#ablage-panel')).toBeVisible();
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
    await page.evaluate(() => window.__app.toggleAblageAnywhere());
    const item = page.locator('#ablage-panel .ablage-item').filter({ hasText: 'zwei' });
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

// Kopieren/Einfügen und Ziehen: in beide Richtungen eine Kopie, der Text bleibt.
test.describe('Ablage — Kopieren und Ziehen (Notebook)', () => {
  const VIEW_SEL = '.page-view-wrap .page-content-view';
  let pageId = null;
  test.afterEach(async ({ page }) => {
    await clearStash(page);
    // Ohne Schreibrecht liesse sich der Testabschnitt nicht löschen.
    await page.evaluate(() => { if (window.__canEdit) window.__app.canEdit = window.__canEdit; }).catch(() => {});
    if (pageId) await page.evaluate((pid) => window.__app.deletePageById(pid, { confirm: false }), pageId).catch(() => {});
    pageId = null;
  });

  // Eigener Abschnitt in der Leseansicht, Ablage-Leiste offen.
  async function openReading(page, html) {
    await bootApp(page);
    const bookId = await selectSeededBook(page);
    await clearStash(page);
    pageId = await page.evaluate(async ({ bid, html }) => {
      const contentRepo = await window.__testContentRepo();
      const created = await contentRepo.createPage({ book_id: parseInt(bid, 10), name: 'Ablage-Kopie', html });
      await window.__app.loadPages();
      await window.__app.selectPage(window.Alpine.store('nav').pages.find((x) => x.id === created.id));
      return created.id;
    }, { bid: bookId, html });
    await expect(page.locator(VIEW_SEL)).toBeVisible();
    await page.evaluate(() => window.__app.toggleAblageAnywhere());
    await expect(page.locator('#ablage-panel')).toBeVisible();
  }

  // Element markieren; liefert die Mitte des markierten Texts.
  const select = (page, sel) => page.evaluate((s) => {
    const r = document.createRange();
    r.selectNodeContents(document.querySelector(s));
    const g = document.getSelection();
    g.removeAllRanges();
    g.addRange(r);
    const b = r.getBoundingClientRect();
    return { x: b.left + Math.min(20, b.width / 2), y: b.top + b.height / 2 };
  }, sel);

  async function drag(page, from, to, onHover = null) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 12, from.y + 4, { steps: 3 });
    await page.mouse.move(to.x, to.y, { steps: 8 });
    // Playwright feuert nach dem Betreten erst mit der nächsten Bewegung dragover. Zwei
    // Schritte: liegt das Ziel an einer Elementkante, betritt der erste nochmals ein neues.
    await page.mouse.move(to.x + 2, to.y + 2);
    await page.mouse.move(to.x + 3, to.y + 3);
    if (onHover) await onHover();
    await page.mouse.up();
  }
  const centerOf = async (loc) => {
    const b = await loc.boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };

  test('Lesen: Strg+C im Text, Strg+V in der Leiste legt eine Kopie mit Herkunft ab', async ({ page }) => {
    await openReading(page, '<p>Eins <em>zwei</em> drei</p><p>Vier</p>');
    await select(page, `${VIEW_SEL} p`);
    await page.keyboard.press(`${mod}+c`);
    await page.locator('#ablage-panel .card-title').click();
    await page.keyboard.press(`${mod}+v`);
    const item = page.locator('#ablage-panel .ablage-item').filter({ hasText: 'Eins zwei drei' });
    await expect(item).toBeVisible();
    const [entry] = await stashList(page);
    expect(entry.page_id).toBe(pageId);
    const row = await page.evaluate(async (id) => (await fetch(`/stash/${window.Alpine.store('nav').selectedBookId}/${id}`)).json(), entry.id);
    expect(row.html).toContain('<em>zwei</em>');
    expect(row.html).not.toMatch(/style=|data-bid/);
    await expect(page.locator(VIEW_SEL)).toContainText('Eins zwei drei');
  });

  // Eigener App-Start: das Ziehen haengt am Selektions- und Drag-Zustand des Browsers.
  test.describe('frische App', () => {
    test.use({ freshApp: true });
    test('Lesen: Markierung in die Leiste ziehen legt eine Kopie mit Herkunft ab', async ({ page }) => {
      await openReading(page, '<p>Ziehtext <strong>fett</strong></p><p>Rest</p>');
      const from = await select(page, `${VIEW_SEL} p`);
      await drag(page, from, await centerOf(page.locator('#ablage-panel')),
        () => expect(page.locator('#ablage-panel')).toHaveClass(/ablage-drop-over/));
      await expect(page.locator('#ablage-panel .ablage-item').filter({ hasText: 'Ziehtext fett' })).toBeVisible();
      await expect(page.locator('#ablage-panel')).not.toHaveClass(/ablage-drop-over/);
      const entries = await stashList(page);
      expect(entries.length).toBe(1);
      expect(entries[0].page_id).toBe(pageId);
      await expect(page.locator(VIEW_SEL)).toContainText('Ziehtext fett');
    });
  });

  test('Bearbeiten: Ziehen und Strg+C/V in die Leiste lassen den Text stehen', async ({ page }) => {
    pageId = await enterNotebookEdit(page, { freshPage: 'Ablage', onCreated: (id) => { pageId = id; } });
    await clearStash(page);
    await page.evaluate(() => window.__app.toggleAblageAnywhere());
    await expect(page.locator('#ablage-panel')).toBeVisible();
    await seedCaret(page, '<p>Bleibt stehen</p><p>Zweiter</p>', 'p', 'end');
    const from = await select(page, `${EDIT_SEL} p`);
    await drag(page, from, await centerOf(page.locator('#ablage-panel')));
    await expect(page.locator('#ablage-panel .ablage-item')).toHaveCount(1);
    expect(await editText(page)).toBe('Bleibt stehenZweiter');

    // Per Kürzel in die Leiste: die Markierung steht noch im Editor, eingefügt
    // wird trotzdem in der Leiste.
    await page.locator(EDIT_SEL).focus();
    await select(page, `${EDIT_SEL} p:nth-of-type(2)`);
    await page.keyboard.press(`${mod}+c`);
    await page.evaluate(() => window.__app.openAblageAnywhere());
    await expect(page.locator('#ablage-panel .ablage-scroll')).toBeFocused();
    await page.keyboard.press(`${mod}+v`);
    await expect(page.locator('#ablage-panel .ablage-item')).toHaveCount(2);
    expect(await editText(page)).toBe('Bleibt stehenZweiter');
    expect((await stashList(page)).every((e) => e.page_id === pageId)).toBe(true);
  });

  test('Bearbeiten: am Griff in den Text ziehen fügt an der Ablegestelle ein, die Passage bleibt', async ({ page }) => {
    pageId = await enterNotebookEdit(page, { freshPage: 'Ablage', onCreated: (id) => { pageId = id; } });
    await clearStash(page);
    await seedStash(page, 'Einschub ');
    await page.evaluate(() => window.__app.toggleAblageAnywhere());
    const item = page.locator('#ablage-panel .ablage-item').filter({ hasText: 'Einschub' });
    await expect(item).toBeVisible();
    await seedCaret(page, '<p>Erster</p><p>Zweiter</p>', 'p', 'end');
    const to = await page.evaluate((s) => {
      const r = document.createRange();
      r.selectNodeContents(document.querySelectorAll(`${s} p`)[1]);
      const b = r.getBoundingClientRect();
      return { x: b.left + 1, y: b.top + b.height / 2 };
    }, EDIT_SEL);
    await item.locator('.ablage-item-grip').scrollIntoViewIfNeeded();
    // Griff, Herkunft links nebeneinander, ⋯ am rechten Rand.
    const [grip, ref, menu] = await Promise.all(['.ablage-item-grip', '.ablage-item-date', '.ablage-item-menu']
      .map((s) => item.locator(s).boundingBox()));
    expect(ref.x - (grip.x + grip.width)).toBeLessThan(12);
    expect(menu.x).toBeGreaterThan(ref.x + ref.width);
    await drag(page, await centerOf(item.locator('.ablage-item-grip')), to);
    await expect.poll(() => page.locator(`${EDIT_SEL} p`).nth(1).textContent()).toMatch(/^Einschub\s?Zweiter$/);
    await expect(page.locator(`${EDIT_SEL} p`).first()).toHaveText('Erster');
    await expect(item.locator('.badge')).toBeVisible();
    expect((await stashList(page)).length).toBe(1);
    await page.keyboard.press(`${mod}+z`);
    await expect.poll(() => editText(page)).toBe('ErsterZweiter');
  });

  test('Bubble «In Ablage kopieren»: Text und Markierung bleiben, Leiste darf zu sein', async ({ page }) => {
    pageId = await enterNotebookEdit(page, { freshPage: 'Ablage', onCreated: (id) => { pageId = id; } });
    await clearStash(page);
    await seedCaret(page, '<p>Eins zwei drei</p>', 'p', 'end');
    await selectRange(page, 'p', 5, 'p', 9);
    const btn = page.locator('.edit-bubble-btn--stash-copy');
    await btn.click();
    await expect(page.locator('.job-toast')).toContainText(await tr(page, 'ablage.added'));
    const entries = await stashList(page);
    expect(entries.map((e) => [e.preview, e.page_id])).toEqual([['zwei', pageId]]);
    expect(await editText(page)).toBe('Eins zwei drei');
    expect(await page.evaluate(() => document.getSelection().toString())).toBe('zwei');
    expect(await page.evaluate(() => window.__app.editDirty)).toBe(false);
    if (process.env.OUT) await page.locator('.edit-bubble-toolbar').screenshot({ path: process.env.OUT + '/bubble.png' });
  });

  test('Eintrag auf die Leiste selbst gezogen: kein Duplikat', async ({ page }) => {
    await openReading(page, '<p>Text</p>');
    await seedStash(page, '<p>Einmalig</p>');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('ablage:changed', { detail: { bookId: window.Alpine.store('nav').selectedBookId } })));
    const item = page.locator('#ablage-panel .ablage-item').filter({ hasText: 'Einmalig' });
    await expect(item).toBeVisible();
    await drag(page, await centerOf(item.locator('.ablage-item-grip')), await centerOf(page.locator('#ablage-panel')));
    await page.waitForTimeout(300);
    expect((await stashList(page)).length).toBe(1);
  });

  test('«Kopieren» in der Leseansicht, danach Strg+V im Editor: Checkbox-Liste bleibt eine', async ({ page }) => {
    await openReading(page, '<p>Ziel</p>');
    await seedStash(page, '<ul class="todo"><li class="todo-item"><input type="checkbox"><span class="todo-text">Haken</span></li></ul>');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('ablage:changed', { detail: { bookId: window.Alpine.store('nav').selectedBookId } })));
    const item = page.locator('#ablage-panel .ablage-item').filter({ hasText: 'Haken' });
    await item.locator('.ablage-item-copy').click();
    await expect(page.locator('.job-toast')).toContainText(await tr(page, 'ablage.copied'));
    await page.evaluate(() => window.__app.startEdit());
    await expect(page.locator(EDIT_SEL)).toBeVisible();
    await seedCaret(page, '<p>Ziel</p><p><br></p>', 'p:last-of-type', 'start');
    await page.keyboard.press(`${mod}+v`);
    await expect(page.locator(`${EDIT_SEL} ul.todo .todo-text`)).toHaveText('Haken');
    expect((await stashList(page)).length).toBe(1);
  });

  test('Ohne Schreibrecht nimmt die Leiste nichts an', async ({ page }) => {
    await openReading(page, '<p>Nur lesen</p>');
    await page.evaluate(() => { window.__canEdit = window.__app.canEdit; window.__app.canEdit = () => false; });
    await select(page, `${VIEW_SEL} p`);
    await page.keyboard.press(`${mod}+c`);
    await page.locator('#ablage-panel .card-title').click();
    await page.keyboard.press(`${mod}+v`);
    await expect(page.locator('.job-toast--warn')).toContainText(await tr(page, 'ablage.readOnly'));
    expect((await stashList(page)).length).toBe(0);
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
      const contentRepo = await window.__testContentRepo();
      const created = await contentRepo.createPage({ book_id: parseInt(bid, 10), name: 'Wanderabschnitt', html: '<p>Start.</p>' });
      await window.__app.loadPages();
      return { movedId: created.id, stayId: window.Alpine.store('nav').pages.find((p) => p.id !== created.id).id };
    }, bookId);
    await seedStash(page, '<p>Gewanderte Passage</p>', movedId);
    await seedStash(page, '<p>Gebliebene Passage</p>', stayId);

    // Derselbe Weg wie «In anderes Buch» im Buchorganizer (crud.js#movePageToBook).
    await page.evaluate(async ({ id, target, source }) => {
      const contentRepo = await window.__testContentRepo();
      await contentRepo.movePage(id, { target_book_id: target }, { sourceBookId: parseInt(source, 10) });
      window.__app._removePageFromTree(id);
    }, { id: movedId, target: otherBook, source: bookId });

    await page.evaluate(() => window.__app.toggleBookEditorCard());
    await expect(card(page).locator('.book-editor-page-body').first()).toBeVisible({ timeout: 15000 });
    await openBookEditorAblage(page);
    const moved = page.locator('#ablage-panel .ablage-item').filter({ hasText: 'Gewanderte Passage' });
    const stayed = page.locator('#ablage-panel .ablage-item').filter({ hasText: 'Gebliebene Passage' });
    await expect(moved).toBeVisible();
    await expect(moved.locator('.entity-ref')).toHaveCount(0);
    await expect(stayed.locator('.entity-ref')).toHaveCount(1);
  });

  test('Löschen scheitert (Netzfehler, 500 ohne JSON): Meldung, Passage bleibt', async ({ page }) => {
    await openBookEditor(page);
    await clearStash(page);
    await seedStash(page, '<p>Bleibende Passage</p>');
    await page.evaluate(() => { window.__app.appConfirm = async () => true; });
    await openBookEditorAblage(page);
    const item = page.locator('#ablage-panel .ablage-item').filter({ hasText: 'Bleibende Passage' });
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

  test('Hängt oben rechts neben offenen Kommentaren, klebt beim Scrollen und ist auch im Vollbild da', async ({ page }) => {
    await openBookEditor(page);
    await openBookEditorAblage(page);
    const panel = page.locator('#ablage-panel');
    await expect(panel.locator('.card-empty')).toBeVisible();
    await data(page, (d) => { if (!d.commentRailVisible) d.toggleCommentRail(); });
    await expect(panel).toBeVisible();
    await page.evaluate(() => { document.body.style.minHeight = '5000px'; window.scrollTo(0, 1500); });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(1500);
    const box = await panel.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeLessThan(140);
    await page.evaluate(() => { document.body.style.minHeight = ''; window.scrollTo(0, 0); });

    await data(page, (d) => d.toggleBookEditorFullscreen());
    await page.waitForFunction(() => !!document.fullscreenElement);
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.contains(document.getElementById('ablage-panel')))).toBe(true);
    await expect(panel).toBeInViewport();
    await data(page, (d) => d.toggleBookEditorFullscreen());
    await expect.poll(() => page.evaluate(() => !!document.getElementById('ablage-panel').closest('#partial-ablage-panel'))).toBe(true);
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
    const table = page.locator('#ablage-panel .ablage-item').filter({ hasText: 'Zellinhalt' });
    const tableBtn = table.locator('.ablage-item-insert');
    await expect(tableBtn).toBeDisabled();
    await expect(tableBtn).toHaveAttribute('data-tip', await tr(page, 'ablage.insertNeedsNotebook'));
    await data(page, (d) => d.ablageInsertPassage({ html: '<table><tbody><tr><td>Zellinhalt</td></tr></tbody></table>' }));
    expect(await body.textContent()).toBe(before);
    expect(await body.locator('table').count()).toBe(0);

    // Fliesstext: am Caret, Block wird dirty, ein Undo nimmt ihn zurück.
    const text = page.locator('#ablage-panel .ablage-item').filter({ hasText: 'Einschubwort' });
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
    await expect(page.locator('#ablage-panel .ablage-item').filter({ hasText: 'Zählpassage' })).toBeVisible();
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
    const item = page.locator('#ablage-panel .ablage-item').filter({ hasText: 'Merkwort' });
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
    const panel = page.locator('#ablage-panel');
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

test('⌘/Strg+Shift+8 öffnet die Ablage-Leiste, erneut gedrückt schliesst sie', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => window.__app.selectPage(window.Alpine.store('nav').pages[0]));
  await page.waitForFunction(() => window.__app.canOpenPageAside('ideen'));
  await page.keyboard.press('Control+Shift+Digit8');
  await page.waitForFunction(() => window.__app.ablagePanelOpen && document.activeElement?.closest('#ablage-panel'));
  // Der Fokus-Ring steht um die ganze Leiste, nicht als Browser-Rahmen quer durch die Karte.
  const ring = await page.evaluate(() => {
    const style = (el) => getComputedStyle(el).outlineStyle;
    return { keyboard: document.activeElement.matches('.ablage-scroll:focus-visible'), list: style(document.activeElement), card: style(document.getElementById('ablage-panel')) };
  });
  expect(ring).toEqual({ keyboard: true, list: 'none', card: 'solid' });
  await page.keyboard.press('Control+Shift+Digit8');
  await page.waitForFunction(() => !window.__app.ablagePanelOpen);
});

test('Löschen lässt sich zurücknehmen; «Eingefügte löschen» und Filter betreffen nur Eingefügtes', async ({ page }) => {
  await openBookEditor(page);
  await clearStash(page);
  const used = await seedStash(page, '<p>Schon im Text.</p>');
  await seedStash(page, '<p>Noch offen.</p>');
  await page.evaluate(async (id) => {
    const bid = window.Alpine.store('nav').selectedBookId;
    await fetch(`/stash/${bid}/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inserted: true }) });
  }, used.id);
  await openBookEditorAblage(page);
  const panel = page.locator('#ablage-panel');
  await expect(panel.locator('.ablage-item')).toHaveCount(2);

  const chip = panel.getByRole('button', { name: await tr(page, 'ablage.notInserted') });
  await chip.click();
  await expect(panel.locator('.ablage-item')).toHaveCount(1);
  await expect(panel.locator('.ablage-item')).toContainText('Noch offen.');
  await chip.click();

  await panel.getByRole('button', { name: await tr(page, 'ablage.tools') }).click();
  await panel.getByRole('menuitem', { name: await tr(page, 'ablage.deleteInserted') }).click();
  await page.locator('.confirm-dialog-btn:not(.confirm-dialog-btn--cancel):visible').click();
  await expect(panel.locator('.ablage-item')).toHaveCount(1);
  expect((await stashList(page)).map((e) => e.preview)).toEqual(['Noch offen.']);

  await page.locator('.job-toast').getByRole('button', { name: await tr(page, 'common.undo') }).click();
  await expect(panel.locator('.ablage-item')).toHaveCount(2);
  await clearStash(page);
});

// Im Browser: Zeilenumbruch, gemessene Kappung, stehende Kopfzeile und der Weg von Esc.
test('Lesen: ein Hinweis statt gesperrter Knöpfe, langer Text klappt auf, Suche bleibt stehen, Esc leert sie zuerst', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => window.__app.selectPage(window.Alpine.store('nav').pages[0]));
  await page.waitForFunction(() => window.__app.canOpenPageAside('ideen'));
  await clearStash(page);
  const pid = await page.evaluate(() => window.__app.currentPage.id);
  const long = await seedStash(page, `<p>${'Der Regen trommelte gegen die Scheiben. '.repeat(30)}</p><p>Schlusswort.</p>`, pid);
  await page.evaluate(async (id) => {
    const bid = window.Alpine.store('nav').selectedBookId;
    await fetch(`/stash/${bid}/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inserted: true }) });
  }, long.id);
  for (let i = 0; i < 12; i++) await seedStash(page, `<p>Sonne ${i}</p>`, pid);
  await page.evaluate(() => window.__app.toggleAblageAnywhere());
  const panel = page.locator('#ablage-panel');
  const item = panel.locator('.ablage-item').filter({ hasText: 'Regen' });
  await expect(panel.locator('.count-badge')).toHaveText('13');

  const hint = panel.locator('.ablage-blocked');
  await expect(hint).toHaveText(await tr(page, 'ablage.insertNeedsEdit'));
  await expect(panel.locator('.ablage-item-insert:visible')).toHaveCount(0);

  const filter = panel.locator('.filter-search-input');
  const offset = async () => Math.round((await filter.boundingBox()).y - (await panel.boundingBox()).y);
  const y = await offset();
  await item.scrollIntoViewIfNeeded();
  expect(await panel.locator('.ablage-scroll').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await offset()).toBe(y);

  await item.getByRole('button', { name: await tr(page, 'ablage.textMore') }).click();
  await expect(item.locator('.ablage-item-preview')).toContainText('Schlusswort.');
  await item.getByRole('button', { name: await tr(page, 'ablage.textLess') }).click();
  await expect(item.locator('.ablage-item-preview')).not.toContainText('Schlusswort.');
  await item.locator('.ablage-item-preview').click();
  await expect(item.locator('.ablage-item-preview')).toContainText('Schlusswort.');

  await filter.fill('regen');
  await expect(panel.locator('.ablage-item')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(filter).toHaveValue('');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.ablage-item')).toHaveCount(13);

  // Bearbeiten: Hinweis weg, Knöpfe da, mit Vermerk «eingefügt» auf einer Zeile.
  await page.evaluate(() => window.__app.startEdit());
  await expect(hint).toBeHidden();
  await expect(item.locator('.ablage-item-insert')).toBeVisible();
  const mid = (sel) => item.locator(sel).evaluate((el) => { const b = el.getBoundingClientRect(); return b.top + b.height / 2; });
  const [copy, insert, menu] = [await mid('.ablage-item-copy'), await mid('.ablage-item-insert'), await mid('.ablage-item-menu')];
  expect(Math.abs(copy - insert)).toBeLessThan(2);
  expect(Math.abs(menu - insert)).toBeLessThan(2);

  await filter.focus();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await clearStash(page);
});
