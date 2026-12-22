// Ideen-Leiste neben dem Abschnitt (ideenCard), gegen die ECHTE App:
// Abschnittswechsel, Bearbeiten abgeschlossener Ideen, Rennen beim Anlegen,
// stiller Abgleich nach fremden Änderungen.
//
// Warum hier: alles hängt am echten Template (x-if-Blöcke der Liste), am
// Seitenwechsel über `selectPage` und am Karten-Lifecycle (onShow/onHide).
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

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
});
