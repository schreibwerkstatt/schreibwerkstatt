// «Plan gegen Text» (public/js/book/plot/abgleich.js, partials/plot-abgleich.html): Liste
// der abweichenden Beats, «so gewollt», Rückfrage vor dem kostenpflichtigen Lauf. Die
// Prüfungen kommen vom KI-Job — hier in die echte Board-Antwort eingesetzt.
const { test, expect } = require('../e2e/_helpers/fixtures');

test('plot: Liste zeigt Abweichungen mit Zitat, «So gewollt» räumt sie weg', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
  const ids = await page.evaluate(async (bookId) => {
    const post = (url, body) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).then(r => r.json());
    const act = await post('/plot/acts', { book_id: bookId, name: 'Abgleich-Akt' });
    const mk = async (titel) => (await post('/plot/beats', { book_id: bookId, act_id: act.id, titel, status: 'im_buch' })).id;
    return { actId: act.id, passt: await mk('Abgleich-passt'), weg: await mk('Abgleich-weg'), anders: await mk('Abgleich-anders') };
  }, bookId);
  const pageId = await page.evaluate(() => window.Alpine.store('nav').pages?.[0]?.id ?? 1);
  const pruefung = {
    [ids.passt]: { ergebnis: 'passt', page_id: pageId, page_name: 'P', satz: null, zitat: 'x' },
    [ids.weg]: { ergebnis: 'nicht_gefunden', page_id: null, page_name: null, satz: null, zitat: null },
    [ids.anders]: { ergebnis: 'abweichung', page_id: pageId, page_name: 'P', satz: 'Geplant war Streit, erzählt wird Schweigen.', zitat: 'Niemand sagte etwas.' },
  };
  await page.route(/\/plot\?book_id=/, async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.beats = json.beats.filter(b => pruefung[b.id]).map(b => ({
      ...b, occ_geprueft: pruefung[b.id].ergebnis,
      abgleich: { gewollt: false, veraltet: false, geprueft_at: '2026-01-01T00:00:00.000Z', ...pruefung[b.id] },
    }));
    await route.fulfill({ response: res, json });
  });
  await page.route(/\/plot\/beats\/\d+\/abgleich/, (route) => route.fulfill({ json: { ok: true, gewollt: route.request().postDataJSON().gewollt } }));

  try {
    await page.evaluate(() => window.__app.togglePlotCard());
    await page.locator('.card--plot .plot-view-tabs .tabs-btn').nth(2).click();
    const box = page.locator('.plot-abgleich');
    await expect(box).toBeVisible();
    const stand = box.locator('.plot-check-status');
    await expect(stand).toContainText('2 anders als geplant');
    await box.locator('.collapsible-toggle').click();
    const rows = box.locator('.plot-abgleich-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('erzählt wird Schweigen');
    await expect(rows.nth(0).locator('q')).toHaveText('Niemand sagte etwas.');
    await expect(rows.nth(1).locator('.plot-abgleich-beleg')).toBeHidden();
    if (process.env.SHOT) await box.screenshot({ path: process.env.SHOT });

    // Glühbirne: Idee am Abschnitt des Belegs, mit Beat-Titel und Herkunft.
    let idee = null;
    await page.route('**/ideen', (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      idee = route.request().postDataJSON();
      return route.fulfill({ json: { id: 990001, status: 'offen', ...idee } });
    });
    await rows.nth(0).locator('.idee-capture-btn').click();
    await expect(rows.nth(0).locator('.idee-capture-btn')).toHaveClass(/idee-capture-btn--done/);
    expect(idee).toMatchObject({ page_id: pageId, source: { kind: 'plot_abgleich' },
      content: 'Abgleich-anders: Geplant war Streit, erzählt wird Schweigen.\n«Niemand sagte etwas.»' });

    await rows.nth(0).locator('.plot-abgleich-action:visible').click();
    await expect(rows).toHaveCount(1);
    await expect(rows.nth(0)).toContainText('Abgleich-weg');
    await box.locator('.plot-abgleich-more').click();
    await expect(rows).toHaveCount(2);
    await rows.nth(1).locator('.plot-abgleich-action:visible').click();
    await expect(stand).toContainText('2 anders als geplant');

    // Der Lauf kostet Geld: ohne Bestätigung geht kein Request raus.
    let gestartet = false;
    await page.route('**/jobs/plot-abgleich', (route) => { gestartet = true; return route.fulfill({ status: 500, json: {} }); });
    await page.locator('.card--plot .card-header').getByRole('button', { name: /Plan gegen Text|Plan vs. text/ }).click();
    await expect(page.locator('dialog[open]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    expect(gestartet).toBe(false);
  } finally {
    await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), ids.actId);
  }
});

test('plot: geplante Beats — Rückfrage, Lauf mit eigenem Umfang, Fund auf «im Buch» setzen', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const ids = await page.evaluate(async () => {
    const bookId = window.Alpine.store('nav').selectedBookId;
    const post = (url, body) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).then(r => r.json());
    const act = await post('/plot/acts', { book_id: bookId, name: 'Geplant-Akt' });
    const mk = async (titel, status) => (await post('/plot/beats', { book_id: bookId, act_id: act.id, titel, status })).id;
    return { actId: act.id, fund: await mk('Schon-geschrieben', 'geplant'), offen: await mk('Noch-offen', 'geplant'), kahl: await mk('Ohne-Plan', 'im_buch') };
  });
  await page.route(/\/plot\?book_id=/, async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.beats = json.beats.filter(b => [ids.fund, ids.offen, ids.kahl].includes(b.id)).map(b => (b.id !== ids.fund ? b : {
      ...b, occ_geprueft: 'passt', occ_count: 1,
      abgleich: { ergebnis: 'passt', page_id: 1, page_name: 'P', satz: null, zitat: 'Da steht es.', gewollt: false, veraltet: false, geprueft_at: '2026-01-01T00:00:00.000Z' },
    }));
    await route.fulfill({ response: res, json });
  });
  try {
    await page.evaluate(() => window.__app.togglePlotCard());
    await page.locator('.card--plot .plot-view-tabs .tabs-btn').nth(2).click();
    const ohne = page.locator('.plot-ohne-plan');
    await page.locator('.plot-abgleich .collapsible-toggle').click();
    await expect(ohne.locator('.card-section-title')).toContainText('1 Beat');
    await expect(ohne.locator('.entity-ref')).toContainText('Ohne-Plan');

    let body = null;
    await page.route('**/jobs/plot-abgleich', (route) => { body = route.request().postDataJSON(); return route.fulfill({ status: 500, json: {} }); });
    const zeile = page.locator('.plot-abgleich-geplant');
    await expect(zeile).toContainText('1');
    await zeile.locator('button').click();
    expect(body).toBeNull();
    await page.locator('dialog[open]').getByRole('button', { name: /Vergleich starten|Start comparison/ }).click();
    await expect.poll(() => body?.geplant).toBe(true);

    const box = page.locator('.plot-abgleich');
    if (!await box.locator('.plot-abgleich-row').first().isVisible()) await box.locator('.collapsible-toggle').click();
    const row = box.locator('.plot-abgleich-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Schon-geschrieben');
    if (process.env.SHOT) await page.locator('.card--plot').screenshot({ path: process.env.SHOT });
    await row.locator('.plot-abgleich-action:visible').click();
    await expect.poll(() => page.evaluate((id) => fetch(`/plot?book_id=${window.Alpine.store('nav').selectedBookId}`)
      .then(r => r.json()).then(d => d.beats.find(b => b.id === id).status), ids.fund)).toBe('im_buch');
  } finally {
    await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), ids.actId);
  }
});
