// Ideen-Leiste neben dem Abschnitt (ideenCard), gegen die ECHTE App:
// Abschnittswechsel, Bearbeiten abgeschlossener Ideen, Rennen beim Anlegen,
// stiller Abgleich nach fremden Änderungen.
//
// Warum hier: alles hängt am echten Template (x-if-Blöcke der Liste), am
// Seitenwechsel über `selectPage` und am Karten-Lifecycle (onShow/onHide).
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');
const { startEditMode, discardEdit, EDIT_SEL } = require('./_helpers/notebook');

const PREFIX = 'E2E-Leiste ';

async function cleanup(page, bookId) {
  await page.evaluate(async ({ id, prefix }) => {
    const board = await fetch(`/ideen/board?book_id=${id}`).then(r => r.json());
    const stale = (board.ideen || []).filter(i => String(i.content).startsWith(prefix));
    await Promise.all(stale.map(i => fetch(`/ideen/${i.id}`, { method: 'DELETE' })));
  }, { id: bookId, prefix: PREFIX });
}

async function firstPageIds(page, bookId) {
  return page.evaluate(async (id) => {
    const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
    return tree.chapters.flatMap(c => c.pages || []).map(p => p.id).slice(0, 2);
  }, bookId);
}

async function selectPage(page, pid) {
  await page.evaluate(async (id) => {
    await window.__app.selectPage(window.Alpine.store('nav').pages.find(p => p.id === id));
  }, pid);
}

async function createIdee(page, bookId, pageId, content, status) {
  return page.evaluate(async ({ bookId, pageId, content, status }) => {
    const row = await fetch('/ideen', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: bookId, page_id: pageId, content }),
    }).then(r => r.json());
    if (!status) return row;
    return fetch(`/ideen/${row.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    }).then(r => r.json());
  }, { bookId, pageId, content, status });
}

const card = (page) => page.locator('#ideen-card');
const cardData = (page, expr) => page.evaluate((e) => {
  const d = window.Alpine.$data(document.getElementById('ideen-card'));
  return new Function('d', `return (${e});`)(d);
}, expr);

test.describe('ideen-leiste', () => {
  let bookId;
  let pageIds;

  test.beforeEach(async ({ page }) => {
    await bootApp(page);
    bookId = await selectSeededBook(page);
    await cleanup(page, bookId);
    pageIds = await firstPageIds(page, bookId);
    test.skip(pageIds.length < 2, 'Seed-Buch braucht zwei Abschnitte');
    // Reihenfolgen zählen ab dem Listenanfang: liegen gebliebene Ideen früherer Specs weg.
    await page.evaluate(async (pid) => {
      const rows = await fetch(`/ideen?page_id=${pid}`).then(r => r.json());
      await Promise.all(rows.map(i => fetch(`/ideen/${i.id}`, { method: 'DELETE' })));
    }, pageIds[0]);
  });

  test.afterEach(async ({ page }) => { await cleanup(page, bookId); });

  test('Abschnittswechsel: Leiste bleibt durchgehend offen und nimmt keinen Fokus ohne Serie', async ({ page }) => {
    await selectPage(page, pageIds[0]);
    await page.evaluate(() => window.__app.toggleIdeenCard());
    await expect(card(page).locator('.ideen-input-row .ideen-input')).toBeFocused();

    // Fokus weg aus der Leiste (wie nach Klick in den Baum), nichts angelegt.
    await page.evaluate(() => document.activeElement?.blur());
    // Jeden Wert von showIdeenCard mitschreiben: ein kurzes false ist das
    // Zu-und-wieder-Auf, das Flackern, Neuladen und den Fokus-Griff auslöst.
    await page.evaluate(() => {
      window.__ideenShowLog = [];
      window.Alpine.effect(() => { window.__ideenShowLog.push(window.__app.showIdeenCard); });
    });

    await selectPage(page, pageIds[1]);
    await expect.poll(() => page.evaluate(() => window.__app.currentPage?.id)).toBe(pageIds[1]);
    await page.waitForTimeout(300);

    const log = await page.evaluate(() => window.__ideenShowLog);
    expect(log).not.toContain(false);
    await expect(card(page).locator('.ideen-input-row .ideen-input')).not.toBeFocused();

    // Die Kopfzeile nennt den Ort: den Abschnitt nach dem Wechsel, sonst das Kapitel.
    const names = await page.evaluate((pid) => {
      const nav = window.Alpine.store('nav');
      const p = nav.pages.find(x => x.id === pid);
      const ch = nav.tree.find(x => x.type === 'chapter' && !x.solo && x.id === p.chapter_id);
      return { page: p.name, chapter: ch.name, chapterId: ch.id };
    }, pageIds[1]);
    await expect(card(page).locator('.card-eyebrow')).toHaveText(names.page);
    await page.evaluate((id) => window.__app.toggleChapterIdeenCard(id), names.chapterId);
    await expect(card(page).locator('.card-eyebrow')).toHaveText(names.chapter);
  });

  test('Abschnittswechsel: ungesendeter Text bleibt, Prüf-Ergebnis des alten Abschnitts nicht', async ({ page }) => {
    await selectPage(page, pageIds[0]);
    await page.evaluate(() => window.__app.toggleIdeenCard());
    const input = card(page).locator('.ideen-input-row .ideen-input');
    await input.fill(`${PREFIX}Entwurf`);
    await page.evaluate(() => {
      window.Alpine.$data(document.getElementById('ideen-card')).ideenCheckResult = 'Ergebnis von A';
    });

    await selectPage(page, pageIds[1]);
    await expect.poll(() => page.evaluate(() => window.__app.currentPage?.id)).toBe(pageIds[1]);
    await expect(input).toHaveValue(`${PREFIX}Entwurf`);
    await expect.poll(() => cardData(page, 'd.ideenCheckResult')).toBe('');
  });

  test('abgeschlossene Idee: «Bearbeiten» öffnet das Feld und speichert', async ({ page }) => {
    const done = await createIdee(page, bookId, pageIds[0], `${PREFIX}erledigt alt`, 'erledigt');
    await selectPage(page, pageIds[0]);
    await page.evaluate(() => window.__app.toggleIdeenCard());

    // Über die ID, nicht den Text: im Bearbeiten weicht der Text dem Feld.
    const row = card(page).locator(`.idee-item--erledigt[data-idee-id="${done.id}"]`);
    await expect(row).toBeVisible();
    await row.locator('.idee-menu .icon-btn').click();
    await page.locator('.context-menu-item', { hasText: /Bearbeiten|Edit/ }).first().click();

    const edit = row.locator('.idee-edit-input');
    await expect(edit).toBeVisible();
    await edit.fill(`${PREFIX}erledigt neu`);
    await edit.press('Enter');
    await expect(card(page).locator('.idee-item--erledigt .idee-content', { hasText: `${PREFIX}erledigt neu` })).toBeVisible();
  });

  test('Anlegen, dann Wechsel vor der Antwort: Idee erscheint nicht im neuen Abschnitt', async ({ page }) => {
    await selectPage(page, pageIds[0]);
    await page.evaluate(() => window.__app.toggleIdeenCard());

    let release;
    const gate = new Promise(r => { release = r; });
    await page.route('**/ideen', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      await gate;
      return route.continue();
    });

    const input = card(page).locator('.ideen-input-row .ideen-input');
    await input.fill(`${PREFIX}rennen`);
    await input.press('Enter');
    await selectPage(page, pageIds[1]);
    await expect.poll(() => page.evaluate(() => window.__app.currentPage?.id)).toBe(pageIds[1]);
    await expect.poll(() => cardData(page, 'd.loading')).toBe(false);
    release();
    await expect.poll(() => cardData(page, 'd.busy')).toBe(false);

    await expect(card(page).locator('.idee-content', { hasText: `${PREFIX}rennen` })).toHaveCount(0);
    await page.unroute('**/ideen');
  });

  test('fremde Änderung (Live-Abgleich): Leiste lädt still nach', async ({ page }) => {
    await selectPage(page, pageIds[0]);
    await page.evaluate(() => window.__app.toggleIdeenCard());
    await expect.poll(() => cardData(page, 'd.loading')).toBe(false);

    await createIdee(page, bookId, pageIds[0], `${PREFIX}von aussen`);
    await page.evaluate((id) => {
      window.dispatchEvent(new CustomEvent('book-meta:changed', { detail: { bookId: String(id), kinds: ['ideen'] } }));
    }, bookId);
    await expect(card(page).locator('.idee-content', { hasText: `${PREFIX}von aussen` })).toBeVisible();
  });

  // Textstelle: Markierung → Idee → Marke im Text, und der Klick in beide Richtungen.
  // Im Browser, weil Auswahl, CSS-Highlights und Klick-Geometrie daran hängen.
  const markTexts = (page) => page.evaluate(() => [...(CSS.highlights.get('idee-passage') || [])].map(String));
  const selectWord = (page, root, word) => page.evaluate(({ root, word }) => {
    const walker = document.createTreeWalker(document.querySelector(root), NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode()) && !n.data.includes(word)); // erstes Vorkommen
    const r = document.createRange();
    r.setStart(n, n.data.indexOf(word));
    r.setEnd(n, n.data.indexOf(word) + word.length);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, { root, word });

  test('Textstelle: Idee merkt sich die Markierung, Marke, Sprung und «Stelle geändert»', async ({ page }) => {
    await selectPage(page, pageIds[0]);
    await startEditMode(page);
    const phrase = await page.evaluate((s) => {
      const p = [...document.querySelectorAll(`${s} p`)].find(el => el.textContent.trim().split(/\s+/).length > 5 && !el.children.length);
      return p.textContent.trim().split(/\s+/).slice(1, 4).join(' ');
    }, EDIT_SEL);
    await selectWord(page, EDIT_SEL, phrase);
    await page.keyboard.press('Control+Shift+Digit2');
    const input = card(page).locator('.ideen-input-row .ideen-input');
    await expect(input).toBeFocused();
    await page.keyboard.type(`${PREFIX}ausbauen`);
    // Das Präfix fürs Aufräumen muss vorn stehen.
    await input.fill(`${PREFIX}ausbauen ${await input.inputValue()}`);
    await input.press('Enter');
    await expect.poll(() => markTexts(page)).toEqual([phrase]);

    // Umgeschrieben: Marke weg, Idee sagt es; der Text selbst trug nie eine Marke.
    const html = await page.evaluate((s) => document.querySelector(s).innerHTML, EDIT_SEL);
    expect(html).not.toContain('idee-passage');
    await selectWord(page, EDIT_SEL, phrase.split(' ')[1]);
    await page.evaluate((s) => document.querySelector(s).focus(), EDIT_SEL);
    await page.keyboard.type('Ersatzwort');
    await expect(card(page).locator('.idee-passage__lost')).toBeVisible();
    expect(await markTexts(page)).toEqual([]);

    await discardEdit(page);
    const jump = card(page).locator('.idee-passage__jump');
    await expect(jump).toBeVisible();
    await expect.poll(() => markTexts(page)).toEqual([phrase]);
    await jump.click();
    await expect.poll(() => page.evaluate(() => [...(CSS.highlights.get('passage-hit') || [])].map(String))).toEqual([phrase]);

    // Leseansicht: Klick auf die Marke öffnet die geschlossene Leiste bei der Idee.
    await page.evaluate(() => { window.__app.closeAside('ideen'); window.getSelection().removeAllRanges(); });
    await expect(card(page)).toBeHidden();
    await page.waitForTimeout(500);
    const box = await page.evaluate(() => {
      const r = [...CSS.highlights.get('idee-passage')][0].getClientRects()[0];
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.click(box.x, box.y);
    await expect(card(page).locator('.idee-item.idee-reveal-flash')).toContainText(phrase);
    await expect(input).not.toBeFocused();
  });

  test('Ziehen: Reihenfolge in der Leiste, Ort über den Seitenbaum, sortiert nur der Ort', async ({ page }) => {
    await selectPage(page, pageIds[0]);
    const ids = [];
    for (const n of ['A', 'B', 'C']) ids.push((await createIdee(page, bookId, pageIds[0], PREFIX + n)).id);
    const begun = (await createIdee(page, bookId, pageIds[0], `${PREFIX}Z begonnen`, 'in_arbeit')).id;
    await page.evaluate(() => window.__app.toggleIdeenCard());
    const order = () => card(page).locator('.ideen-dnd-list .idee-item')
      .evaluateAll(els => els.map(e => Number(e.dataset.ideeId)));
    const serverIds = (pid) => page.evaluate(async (id) => (await fetch(`/ideen?page_id=${id}`).then(r => r.json()))
      .sort((a, b) => a.sort_order - b.sort_order).map(i => i.id), pid);
    await expect.poll(order).toEqual([ids[2], ids[1], ids[0], begun]);
    await expect.poll(() => cardData(page, '!!d._ideenSortable')).toBe(true);
    await page.waitForTimeout(400); // Einblenden der Karte

    const drag = async (id, target, { below = false, mid } = {}) => {
      const g = await card(page).locator(`[data-idee-id="${id}"] .idee-grip`).boundingBox();
      await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
      await page.mouse.down();
      await page.mouse.move(g.x + g.width / 2 + 8, g.y + g.height / 2, { steps: 4 });
      await expect(page.locator('body.board-dnd-active')).toHaveCount(1);
      const t = await target.boundingBox();
      await page.mouse.move(t.x + Math.min(t.width / 2, 60), t.y + t.height * (below ? 0.9 : 0.5), { steps: 12 });
      await page.waitForTimeout(100);
      await mid?.();
      await page.mouse.up();
      await expect(page.locator('body.board-dnd-active')).toHaveCount(0);
    };
    const row = (id) => card(page).locator(`[data-idee-id="${id}"]`);

    await drag(ids[2], row(ids[0]), { below: true });
    await expect.poll(order).toEqual([ids[1], ids[0], ids[2], begun]);
    await expect.poll(async () => (await serverIds(pageIds[0])).filter(i => i !== begun)).toEqual([ids[1], ids[0], ids[2]]);

    // Gewählte Sortierung: Umordnen bleibt ohne Wirkung, der Seitenbaum nimmt weiter an.
    await page.evaluate(() => window.Alpine.$data(document.getElementById('ideen-card')).setIdeenSort('title'));
    await expect.poll(order).toEqual([ids[0], ids[1], ids[2], begun]);
    await drag(ids[0], row(ids[2]), { below: true });
    expect(await order()).toEqual([ids[0], ids[1], ids[2], begun]);

    const entry = page.locator(`.page-tree [data-tree-key="p${pageIds[1]}"]`);
    await expect(entry).toBeVisible();
    await drag(begun, entry, { mid: () => expect(entry).toHaveClass(/tree-drop-target/) });
    await expect(row(begun)).toHaveCount(0);
    expect(await serverIds(pageIds[1])).toContain(begun);
    await expect(page.locator('.tree-drop-target')).toHaveCount(0);
    expect(await page.evaluate(() => window.__app.currentPage.id)).toBe(pageIds[0]);
    await page.evaluate(() => window.Alpine.$data(document.getElementById('ideen-card')).setIdeenSort('manual'));
  });

  // Mess-Grundlage der folgenden Tests: drei offene Ideen, Leiste offen, Griff-Helfer.
  async function openThree(page) {
    await selectPage(page, pageIds[0]);
    const ids = [];
    for (const n of ['A', 'B', 'C']) ids.push((await createIdee(page, bookId, pageIds[0], PREFIX + n)).id);
    await page.evaluate(() => window.__app.toggleIdeenCard());
    const list = card(page).locator('.ideen-dnd-list');
    const order = () => list.locator('.idee-item').evaluateAll(els => els.map(e => Number(e.dataset.ideeId)));
    await expect.poll(order).toEqual([ids[2], ids[1], ids[0]]);
    await expect.poll(() => cardData(page, '!!d._ideenSortable')).toBe(true);
    await page.waitForTimeout(400); // Einblenden der Karte
    const grab = async (id) => {
      const g = await card(page).locator(`[data-idee-id="${id}"] .idee-grip`).boundingBox();
      await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
      await page.mouse.down();
      await page.mouse.move(g.x + g.width / 2 + 8, g.y + g.height / 2, { steps: 4 });
      await expect(page.locator('body.board-dnd-active')).toHaveCount(1);
    };
    const serverOrder = () => page.evaluate(async (id) => (await fetch(`/ideen?page_id=${id}`).then(r => r.json()))
      .sort((a, b) => a.sort_order - b.sort_order).map(i => i.id), pageIds[0]);
    return { ids, list, order, grab, serverOrder };
  }

  test('Ziehen: knapp neben der Liste losgelassen gilt der Platzhalter, im Editor nicht', async ({ page }) => {
    const { ids: [a, b, c], list, order, grab } = await openThree(page);
    const box = await list.boundingBox();
    const toTop = async () => {
      await grab(a);
      await page.mouse.move(box.x + 30, box.y + 6, { steps: 12 });
      await expect.poll(order).toEqual([a, c, b]);
    };
    // Neben die Leiste (Text): abgebrochen.
    await toTop();
    await page.mouse.move(box.x - 90, box.y + 6, { steps: 6 });
    await page.mouse.up();
    await expect.poll(order).toEqual([c, b, a]);
    // Über dem ersten Eintrag, auf dem Abschnitts-Kopf der Leiste: gilt.
    await toTop();
    await page.mouse.move(box.x + 30, box.y - 20, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(150);
    expect(await order()).toEqual([a, c, b]);
  });

  test('Ziehen in Serie: der zweite Zug gilt, während der erste noch speichert', async ({ page }) => {
    const { ids: [a, b, c], list, order, grab, serverOrder } = await openThree(page);
    let release;
    const gate = new Promise(r => { release = r; });
    await page.route('**/ideen/order', async (route) => { await gate; return route.continue(); });
    const box = await list.boundingBox();
    const toTop = async (id) => {
      await grab(id);
      await page.mouse.move(box.x + 30, box.y + 6, { steps: 12 });
      await page.waitForTimeout(80);
      await page.mouse.up();
    };
    await toTop(a);
    await expect.poll(order).toEqual([a, c, b]);
    await toTop(b);
    await expect.poll(order).toEqual([b, a, c]);
    release();
    await expect.poll(serverOrder).toEqual([b, a, c]);
    expect(await order()).toEqual([b, a, c]);
  });

  test('Ziehen auf den Baum: sofort weg aus der Liste, nach einem Fehler wieder da', async ({ page, consoleGuard }) => {
    consoleGuard.ignore(/500|Internal Server Error/);
    const { ids: [a, b, c], order, grab } = await openThree(page);
    let release;
    const gate = new Promise(r => { release = r; });
    await page.route(`**/ideen/${a}`, async (route) => {
      await gate;
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error_code":"INTERNAL"}' });
    });
    const count = () => page.evaluate((p) => window.Alpine.store('badges').ideenCounts[p] || 0, pageIds[1]);
    const before = await count();
    const t = await page.locator(`.page-tree [data-tree-key="p${pageIds[1]}"]`).boundingBox();
    await grab(a);
    await page.mouse.move(t.x + 40, t.y + t.height / 2, { steps: 12 });
    await expect(page.locator('.tree-drop-target')).toHaveCount(1);
    await page.mouse.up();
    await expect.poll(order).toEqual([c, b]);
    expect(await count()).toBe(before + 1);
    release();
    await expect.poll(order).toEqual([c, b, a]);
    await expect(card(page).locator('.card-status--error')).toBeVisible();
    expect(await count()).toBe(before);
  });

  test('Ziehen auf den Baum: Ziel folgt dem Scrollen, zugeklapptes Kapitel klappt auf', async ({ page }) => {
    const { ids: [a], grab } = await openThree(page);
    const chapters = await page.evaluate(() => window.Alpine.store('nav').tree
      .filter(i => i.type === 'chapter' && !i.solo && i.pages.length > 1).map(i => i.id));
    const last = chapters.at(-1);
    const chapterOpen = () => page.evaluate((id) => window.__app._findTreeChapter(id).open, last);
    await page.evaluate((id) => window.__app.setChapterOpen(window.__app._findTreeChapter(id), false), last);
    const head = page.locator(`.page-tree [data-tree-key="c${last}"]`);
    await grab(a);
    let t = await head.boundingBox();
    await page.mouse.move(t.x + 60, t.y + t.height / 2, { steps: 12 });
    // Die Marke am Zeiger bleibt eine Zeile und lässt den Namen des Ziels frei.
    const clone = await page.locator('.board-dnd-dragging').boundingBox();
    expect(clone.height).toBeLessThan(40);
    expect(clone.y).toBeGreaterThan(t.y + t.height / 2);
    await expect.poll(chapterOpen).toBe(true);

    // Der Baum rutscht unter dem ruhenden Zeiger weg (Autoscroll am Rand).
    const under = await page.evaluate(({ x, y }) => {
      document.querySelector('.page-tree').style.marginTop = '-60px';
      const key = document.elementFromPoint(x, y)?.closest('[data-tree-key]')?.dataset.treeKey;
      document.querySelector('.page-tree').dispatchEvent(new Event('scroll'));
      return key;
    }, { x: t.x + 60, y: t.y + t.height / 2 });
    expect(under).not.toBe(`c${last}`);
    await expect(page.locator('.tree-drop-target')).toHaveAttribute('data-tree-key', under);
    await page.keyboard.press('Shift'); // Zeiger bleibt stehen
    await page.mouse.up();
    await expect.poll(() => page.evaluate(async ({ id, bookId }) => {
      const { ideen } = await fetch(`/ideen/board?book_id=${bookId}`).then(r => r.json());
      const i = ideen.find(x => x.id === id);
      return i.page_id ? `p${i.page_id}` : `c${i.chapter_id}`;
    }, { id: a, bookId })).toBe(under);
  });
});
