// Fälligkeit im Ideen-Board gegen die ECHTE App: Aktionsmenü → Picker-Popover
// → Plakette auf der Karte, «überfällig» samt Chip, Spalte «Fällig» in der
// Liste. Nichts gestubbt — der Termin geht durch PATCH /ideen/:id und steht
// danach in der DB. Räumt seine Ideen wieder weg (siehe ideen-board.spec.js:
// spätere Specs zählen Spalten).
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const made = [];

test.afterEach(async ({ page }) => {
  if (!made.length) return;
  await page.evaluate((ids) => Promise.all(ids.map(id => fetch(`/ideen/${id}`, { method: 'DELETE' }))), made.splice(0));
});

test('ideen-due: Termin setzen im Board, überfällig markiert und filterbar, Liste sortiert', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  const ids = await page.evaluate(async (id) => {
    const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
    const pageId = tree.chapters?.[0]?.pages?.[0]?.id;
    const post = (payload) => fetch('/ideen', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, page_id: pageId, ...payload }),
    }).then(r => r.json());
    const a = await post({ content: 'Fälligkeit über das Menü setzen' });
    const b = await post({ content: 'Längst überfällige Pendenz', due_date: '2020-01-15' });
    return { a: a.id, b: b.id, pageId };
  }, bookId);
  made.push(ids.a, ids.b);
  expect(ids.pageId, 'Seed-Buch braucht eine Seite in einem Kapitel').toBeTruthy();

  await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
  const card = page.locator('#ideen-board-card');
  await expect(card).toBeVisible();

  // ── Überfällig: Plakette rot, Chip zählt und filtert ────────────────────
  const cardB = card.locator(`[data-idee-card-id="${ids.b}"]`);
  await expect(cardB.locator('.idee-due.idee-due--overdue')).toBeVisible();
  const chip = card.locator('.ideen-board-overdue-filter');
  await expect(chip).toContainText('1');
  await chip.click();
  await expect(card.locator(`[data-idee-card-id="${ids.a}"]`)).toHaveCount(0);
  await expect(cardB).toBeVisible();
  await chip.click();

  // ── Setzen über das Aktionsmenü → Picker-Popover ────────────────────────
  const cardA = card.locator(`[data-idee-card-id="${ids.a}"]`);
  await expect(cardA.locator('.idee-due')).toBeHidden();
  await cardA.hover();
  await cardA.getByRole('button', { name: 'Aktionen' }).click();
  await page.locator('.context-menu:visible').getByRole('menuitem', { name: /Fälligkeit setzen/ }).click();
  const pop = page.locator('.idee-due-popover');
  await expect(pop).toBeVisible();
  await pop.locator('input[type="date"]').fill('2099-06-30');
  await pop.getByRole('button', { name: 'Speichern' }).click();
  await expect(pop).toBeHidden();
  await expect(cardA.locator('.idee-due')).toBeVisible();
  await expect(cardA.locator('.idee-due')).not.toHaveClass(/idee-due--overdue/);

  const persisted = await page.evaluate(async (id) => {
    const data = await fetch(`/ideen/board?book_id=${id}`).then(r => r.json());
    return Object.fromEntries(data.ideen.map(i => [i.id, i.due_date]));
  }, bookId);
  expect(persisted[ids.a]).toBe('2099-06-30');

  // ── Liste: Spalte «Fällig», aufsteigend → überfällige zuerst ────────────
  await card.getByRole('tab', { name: 'Liste' }).click();
  const head = card.locator('.ideen-list th', { hasText: 'Fällig' });
  await head.click();
  const order = await card.locator('.ideen-list tbody tr').evaluateAll(
    (rows) => rows.map(r => Number(r.dataset.ideeRowId)));
  expect(order.indexOf(ids.b)).toBeLessThan(order.indexOf(ids.a));
  await expect(card.locator(`tr[data-idee-row-id="${ids.b}"] .idee-due--overdue`)).toBeVisible();

  // ── Entfernen über die Plakette ─────────────────────────────────────────
  await card.locator(`tr[data-idee-row-id="${ids.a}"] .idee-due`).click();
  await expect(pop).toBeVisible();
  await pop.getByRole('button', { name: 'Entfernen' }).click();
  await expect(card.locator(`tr[data-idee-row-id="${ids.a}"] .idee-due`)).toBeHidden();
  await card.getByRole('tab', { name: 'Raster' }).click();
});
