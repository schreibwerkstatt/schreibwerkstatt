// Plot-Werkstatt gegen die echte App: scheitert das Speichern der Reihenfolge
// (PUT /plot/beats/order), springt das Board auf den Server-Stand zurück UND die
// Fehlermeldung bleibt sichtbar — der Rollback-Reload (loadBoard) darf sie nicht
// leeren (lifecycle.js `keepError`). Ausgelöst über «nach unten» im Beat-Edit, der
// denselben _dropBeat → _persistCells-Pfad nimmt wie ein Drag.
const { test, expect } = require('../e2e/_helpers/fixtures');

const BOARD = '#partial-plot-board-flat';

let seededActs = [];
test.afterEach(async ({ page }) => {
  const acts = seededActs;
  seededActs = [];
  await page.unroute('**/plot/beats/order').catch(() => {});
  await page.evaluate(async (ids) => {
    for (const id of ids) await fetch(`/plot/acts/${id}`, { method: 'DELETE' });
  }, acts).catch(() => {});
});

test('plot: gescheiterter Order-PUT → Fehlermeldung bleibt, Board zeigt den Server-Stand', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
  const ids = await page.evaluate(async (bookId) => {
    const post = (url, body) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(r => r.json());
    const a1 = await post('/plot/acts', { book_id: bookId, name: 'Order-Fehler-Akt' });
    const b1 = await post('/plot/beats', { book_id: bookId, act_id: a1.id, titel: 'Order A' });
    const b2 = await post('/plot/beats', { book_id: bookId, act_id: a1.id, titel: 'Order B' });
    return { a1: a1.id, b1: b1.id, b2: b2.id };
  }, bookId);
  seededActs = [ids.a1];
  await page.evaluate(() => window.__app.togglePlotCard());
  await page.waitForSelector(`${BOARD} .plot-beat[data-beat-id="${ids.b2}"]`);

  await page.route('**/plot/beats/order', (route) => route.fulfill({
    status: 400, contentType: 'application/json', body: JSON.stringify({ error_code: 'ORDER_INVALID' }),
  }));

  const beat = (id) => page.locator(`${BOARD} .plot-beat[data-beat-id="${id}"]`);
  await beat(ids.b1).locator('button.plot-beat-title').click();
  await beat(ids.b1).locator('[data-beat-move="down"]').click();

  const status = page.locator('.card--plot .card-status--error');
  await expect(status).toBeVisible();
  const expected = await page.evaluate(() => window.__app.t('error.ORDER_INVALID'));
  await expect(status).toHaveText(expected);

  // Server-Stand unverändert, und das Board zeigt ihn (A vor B).
  const serverOrder = await page.evaluate(async (a) => {
    const data = await fetch(`/plot?book_id=${a.bookId}`).then(r => r.json());
    return data.beats.filter(b => b.act_id === a.actId).sort((x, y) => x.sort_order - y.sort_order).map(b => b.id);
  }, { bookId, actId: ids.a1 });
  expect(serverOrder).toEqual([ids.b1, ids.b2]);
  const domOrder = await page.locator(`${BOARD} .plot-beats[data-act-id="${ids.a1}"] .plot-beat`)
    .evaluateAll(els => [...new Set(els.map(e => Number(e.dataset.beatId)))]);
  expect(domOrder).toEqual([ids.b1, ids.b2]);
  // Die Meldung überlebt den Reload auch nach einem Takt (kein spätes Leeren).
  await page.waitForTimeout(300);
  await expect(status).toBeVisible();
});
