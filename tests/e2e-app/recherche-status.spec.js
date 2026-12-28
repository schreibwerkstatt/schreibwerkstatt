// Recherche-Board, Ansicht „Status": Kanban ueber die Einarbeitungs-Stufen —
// gegen die ECHTE App.
//
// Warum hier und nicht als Fixture-Harness: die Ansicht haengt an drei Dingen,
// die nur die gebootete App hat — dem `x-if`/`x-show`-Zusammenspiel im echten
// Template-Baum (Board mountet erst beim Umschalten, die Drag-Container werden
// danach neu gebunden), dem echten `PATCH /research/:id` (der Status ist ein
// CHECK-gegatetes Spaltenfeld, kein Client-Zustand) und dem Shell-CSS (dass die
// Spalten nebeneinander stehen, ist eine Layout-Aussage). Nichts gestubbt.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const COLUMNS = ['offen', 'in_arbeit', 'eingearbeitet', 'verworfen'];

// Die Suite teilt EIN Seed-Buch, und der erste Test zaehlt Spalten exakt.
// Darum: vorher leerraeumen (ein Fund, den ein frueherer Spec liegen liess,
// stuende sonst mit in der Zaehlung), nachher immer aufraeumen — auch wenn der
// Test mittendrin scheitert, sonst traefe der Rest den Retry.
let created = [];
test.afterEach(async ({ page }) => {
  const ids = created;
  created = [];
  if (!ids.length) return;
  await page.evaluate(async (list) => {
    for (const id of list) await fetch(`/research/${id}`, { method: 'DELETE' });
  }, ids).catch(() => {});
});

async function clearResearch(page, bookId) {
  await page.evaluate(async (id) => {
    const list = await fetch(`/research?book_id=${id}&archived=1`).then(r => r.json());
    for (const it of (list.items || list || [])) await fetch(`/research/${it.id}`, { method: 'DELETE' });
  }, bookId);
}

test('recherche: Status-Board sortiert in Spalten, das Aktionsmenue verschiebt, die Liste zeigt dieselbe Stufe', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await clearResearch(page, bookId);

  // Zwei Fundstuecke: eines mit Kapitel-Verknuepfung (hat eine Stelle im Buch),
  // eines ohne (daran haengt der „eingearbeitet ohne Stelle"-Befund).
  const made = await page.evaluate(async (id) => {
    const post = (url, payload) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(r => r.json());

    const withPlace = await post('/research', { book_id: id, kind: 'fact', title: 'Zollakten 1912' });
    const noPlace = await post('/research', { book_id: id, kind: 'note', title: 'Randnotiz ohne Ort' });

    const targets = await fetch(`/research/link-targets?book_id=${id}`).then(r => r.json());
    const chapterId = targets.chapter?.[0]?.id;
    const linked = chapterId
      ? await post(`/research/${withPlace.id}/links`, { target_kind: 'chapter', target_id: chapterId })
      : null;

    return { withPlace: withPlace.id, noPlace: noPlace.id, chapterId, status: withPlace.status, links: linked?.links?.length ?? 0 };
  }, bookId);
  created.push(made.withPlace, made.noPlace);

  // Frisch angelegt heisst unbearbeitet — der Default kommt vom Server.
  expect(made.status).toBe('offen');
  expect(made.chapterId, 'Seed-Buch braucht ein Kapitel fuer die Stelle-im-Buch-Achse').toBeTruthy();
  expect(made.links).toBe(1);

  await page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
  await expect(page.locator('#recherche-card')).toBeVisible();

  // ── Liste: jede Zeile traegt ihre Stufe als Plakette, auch `offen` ───────
  // Sie ist das Klickziel fuer den Status (Menue nur mit dem Status-Abschnitt).
  const listRow = page.locator(`[data-research-id="${made.withPlace}"]`);
  const offenBadge = listRow.locator('.research-status-badge');
  await expect(offenBadge).toBeVisible();
  await expect(offenBadge).toHaveClass(/stage--offen/);
  await offenBadge.click();
  const statusMenu = page.locator('.research-item-menu');
  await expect(statusMenu.getByRole('menuitemradio')).toHaveCount(4);
  await expect(statusMenu.getByRole('menuitem', { name: /Bearbeiten|Löschen/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(statusMenu).toBeHidden();

  // ── Umschalten aufs Board ─────────────────────────────────────────────────
  const board = page.locator('.research-status-board');
  await expect(board).toHaveCount(0); // `x-if`: in der Listenansicht gar nicht im DOM
  await page.locator('.entity-view-toggle .tabs-btn', { hasText: 'Status' }).click();
  await expect(board).toBeVisible();
  await expect(page.locator('.recherche-list')).toBeHidden();

  // Vier Spalten in der Stufenfolge, nebeneinander (Kanban, nicht gestapelt).
  const columnKeys = await board.locator('.research-status-column').evaluateAll(
    els => els.map(el => (el.className.match(/\bstage--(\w+)/) || [])[1]),
  );
  expect(columnKeys).toEqual(COLUMNS);
  const tops = await board.locator('.research-status-column').evaluateAll(
    els => els.map(el => Math.round(el.getBoundingClientRect().top)),
  );
  expect(new Set(tops).size, 'Spalten stehen auf einer Zeile').toBe(1);

  // Beide Fundstuecke stehen in „offen".
  const cell = (st) => board.locator(`[data-research-status-cell="${st}"]`);
  await expect(cell('offen').locator(`[data-research-card-id="${made.withPlace}"]`)).toBeVisible();
  await expect(cell('offen').locator(`[data-research-card-id="${made.noPlace}"]`)).toBeVisible();
  await expect(cell('eingearbeitet').locator('.research-status-card')).toHaveCount(0);

  // Drag-Griff ist da und SortableJS gebunden (der Drag selbst ist Maus-Komfort;
  // geprueft wird der tastaturerreichbare Weg darunter).
  await expect(cell('offen').locator(`[data-research-card-id="${made.withPlace}"] .research-status-grip`)).toBeVisible();
  expect(await page.evaluate(() => typeof window.Sortable === 'function')).toBe(true);

  // ── Aktionsmenue der Board-Karte verschiebt die Karte ─────────────────────
  const card = () => cell('offen').locator(`[data-research-card-id="${made.withPlace}"]`);
  await card().locator('.research-status-card-actions .icon-btn').first().click();
  const menu = page.locator('.research-item-menu:visible');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[role="menuitemradio"]')).toHaveCount(COLUMNS.length);
  // Der aktuelle Stand ist markiert, nicht bloss vorhanden.
  await expect(menu.locator('[role="menuitemradio"][aria-checked="true"]')).toContainText('Offen');
  await menu.locator('[role="menuitemradio"]', { hasText: 'Eingearbeitet' }).click();

  await expect(cell('eingearbeitet').locator(`[data-research-card-id="${made.withPlace}"]`)).toBeVisible();
  await expect(cell('offen').locator(`[data-research-card-id="${made.withPlace}"]`)).toHaveCount(0);
  // Spaltenzaehler zaehlt mit.
  await expect(board.locator('.research-status-column.stage--eingearbeitet .board-col-count')).toHaveText('1');

  // Verknuepftes Kapitel steht als Sprungziel auf der Karte, kein Befund.
  const moved = cell('eingearbeitet').locator(`[data-research-card-id="${made.withPlace}"]`);
  await expect(moved.locator('.research-status-places .entity-ref--kapitel')).toHaveCount(1);
  await expect(moved.locator('.research-status-noplace')).toBeHidden();

  // ── „eingearbeitet ohne Stelle im Buch" ist ein Befund auf der Karte ──────
  const bare = () => cell('offen').locator(`[data-research-card-id="${made.noPlace}"]`);
  await bare().locator('.research-status-card-actions .icon-btn').first().click();
  await page.locator('.research-item-menu:visible [role="menuitemradio"]', { hasText: 'Eingearbeitet' }).click();
  const bareMoved = cell('eingearbeitet').locator(`[data-research-card-id="${made.noPlace}"]`);
  await expect(bareMoved).toBeVisible();
  await expect(bareMoved.locator('.research-status-noplace')).toBeVisible();

  // ── Der Stand ist persistiert, nicht bloss angezeigt ─────────────────────
  const fromServer = await page.evaluate(async (id) => {
    const rows = await fetch(`/research?book_id=${id}`).then(r => r.json());
    return Object.fromEntries(rows.map(r => [r.id, r.status]));
  }, bookId);
  expect(fromServer[made.withPlace]).toBe('eingearbeitet');
  expect(fromServer[made.noPlace]).toBe('eingearbeitet');

  // ── Zurueck in die Liste: dieselbe Stufe, dieselbe Aussage ───────────────
  await page.locator('.entity-view-toggle .tabs-btn', { hasText: 'Liste' }).click();
  await expect(board).toHaveCount(0);
  const badge = listRow.locator('.research-status-badge');
  await expect(badge).toBeVisible();
  await expect(badge).toHaveClass(/stage--eingearbeitet/);

});

// „Verknuepfen" im Menue einer Board-Karte oeffnet nur den Picker auf
// Kartenebene, am ⋯-Knopf verankert — nicht die Detailansicht.
test('recherche: „Verknuepfen" im Menue einer Board-Karte oeffnet den Picker ohne Detailansicht', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const itemId = await page.evaluate(async (id) => {
    const r = await fetch('/research', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, kind: 'note', title: 'Board-Verknuepfung' }),
    }).then(res => res.json());
    return r.id;
  }, bookId);
  created.push(itemId);

  await page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
  await expect(page.locator('#recherche-card')).toBeVisible();
  await page.locator('.entity-view-toggle .tabs-btn', { hasText: 'Status' }).click();

  const card = page.locator(`.research-status-board [data-research-card-id="${itemId}"]`);
  const trigger = card.locator('.research-status-card-actions .icon-btn').first();
  await trigger.click();
  await page.locator('.research-item-menu:visible [role="menuitem"]', { hasText: 'Verknüpfen' }).click();

  const picker = page.locator('.recherche-link-picker');
  await expect(picker).toBeVisible();
  // Verknuepfen aus der Board-Karte bleibt im Board: kein Wechsel in die Liste.
  await expect(page.locator('#recherche-card .research-detail')).toHaveCount(0);
  const [pb, ab] = await Promise.all([picker.boundingBox(), trigger.boundingBox()]);
  expect(Math.min(Math.abs(pb.y - (ab.y + ab.height)), Math.abs(pb.y + pb.height - ab.y))).toBeLessThan(12);
  await picker.locator('button').last().focus();
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();

});

// Reihenfolge in der Spalte: Drag speichert den Platz (research_items.sort_order),
// auch beim Spaltenwechsel; Sortieren und Reset wirken nur auf diese Spalte.
async function dragCard(page, fromId, toId, frac) {
  const card = (id) => page.locator(`[data-research-card-id="${id}"]`);
  const grip = await card(fromId).locator('.research-status-grip').boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 4, grip.y + grip.height / 2 - 10, { steps: 4 });
  const to = await card(toId).boundingBox();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height * frac, { steps: 12 });
  await page.waitForTimeout(150);
  await page.mouse.up();
}

test('recherche: Reihenfolge in der Status-Spalte per Drag, Sortierung im Spaltenkopf, Undo', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await clearResearch(page, bookId);
  const ids = await page.evaluate(async (id) => {
    const out = [];
    for (const [title, status] of [['Beta', 'offen'], ['Alpha', 'offen'], ['Gamma', 'offen'], ['Ziel', 'in_arbeit']]) {
      const r = await fetch('/research', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: id, kind: 'note', title }),
      }).then(x => x.json());
      if (status !== 'offen') {
        await fetch(`/research/${r.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) });
      }
      out.push(r.id);
      await new Promise(res => setTimeout(res, 5));
    }
    return out;
  }, bookId);
  created.push(...ids);
  const [beta, alpha, gamma, ziel] = ids;

  await page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
  await page.locator('.entity-view-toggle .tabs-btn', { hasText: 'Status' }).click();
  const board = page.locator('.research-status-board');
  await expect(board).toBeVisible();
  // Die Listen-Sortierung gilt hier nicht.
  await expect(page.locator('#recherche-card .filter-bar [x-model="sortBy"]')).toBeHidden();
  const order = (st) => board.locator(`[data-research-status-cell="${st}"] [data-research-card-id]`)
    .evaluateAll(els => els.map(e => Number(e.dataset.researchCardId)));
  const server = () => page.evaluate(async (id) => {
    const rows = await fetch(`/research?book_id=${id}`).then(r => r.json());
    return rows.filter(r => r.status === 'offen').sort((a, b) => a.sort_order - b.sort_order).map(r => r.id);
  }, bookId);
  await expect.poll(() => order('offen')).toEqual([gamma, alpha, beta]);
  await page.waitForTimeout(400);

  // Unterste Karte nach oben.
  await dragCard(page, beta, gamma, 0.25);
  await expect.poll(() => order('offen')).toEqual([beta, gamma, alpha]);
  await expect.poll(server).toEqual([beta, gamma, alpha]);

  // Aus einer anderen Spalte an eine bestimmte Stelle; danach rueckgaengig.
  await dragCard(page, ziel, gamma, 0.25);
  await expect.poll(() => order('offen')).toEqual([beta, ziel, gamma, alpha]);
  await expect.poll(server).toEqual([beta, ziel, gamma, alpha]);
  await page.keyboard.press('Control+z');
  await expect.poll(() => order('in_arbeit')).toEqual([ziel]);
  await expect.poll(() => order('offen')).toEqual([beta, gamma, alpha]);

  // Spaltenkopf: A–Z, umkehren, zuruecksetzen.
  const sort = board.locator('.research-status-column.stage--offen .board-col-sort');
  const az = sort.locator('.seg-toggle button').nth(2);
  await az.click();
  await expect.poll(() => order('offen')).toEqual([alpha, beta, gamma]);
  await az.click();
  await expect.poll(() => order('offen')).toEqual([gamma, beta, alpha]);
  // Umschalter und Reset stehen in einer Zeile innerhalb der Spalte.
  const [col, seg, reset] = await Promise.all([
    board.locator('.research-status-column.stage--offen').boundingBox(),
    sort.locator('.seg-toggle').boundingBox(), sort.locator('.icon-btn').boundingBox(),
  ]);
  expect(reset.x + reset.width).toBeLessThanOrEqual(col.x + col.width);
  expect(reset.y).toBeLessThan(seg.y + seg.height);
  await sort.locator('.icon-btn').click();
  await expect.poll(() => order('offen')).toEqual([beta, gamma, alpha]);

  // Nach dem Neuladen steht alles noch so.
  await page.reload();
  await expect.poll(() => order('offen')).toEqual([beta, gamma, alpha]);
});
