// Plot-Stufen tragen dieselben Töne wie die Stufen-Plakette von Ideen und
// Recherche (DESIGN.md «Stufen-Plakette»): `geplant` = `offen`, `im_buch` =
// `eingearbeitet`. Kante der Beat-Karte, Segment der Verteilungsleiste und
// aktiver Status-Reiter lesen `--stage-accent` aus components/stage.css.
// Gegen die echte App, weil der Ton an der vollen CSS-Kaskade hängt (Layer,
// Vererbung der Custom Properties von `.stage--<stufe>`).
const { test, expect } = require('../e2e/_helpers/fixtures');

async function seed(page) {
  const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
  return page.evaluate(async (bookId) => {
    const post = (url, body) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(r => r.json());
    const act = await post('/plot/acts', { book_id: bookId, name: 'Stufen-Akt' });
    const geplant = await post('/plot/beats', { book_id: bookId, act_id: act.id, titel: 'Stufe geplant', status: 'geplant' });
    const imBuch = await post('/plot/beats', { book_id: bookId, act_id: act.id, titel: 'Stufe im Buch', status: 'im_buch' });
    return { actId: act.id, geplant: geplant.id, imBuch: imBuch.id };
  }, bookId);
}

// Referenz-Ton: Rahmenfarbe einer Stufen-Plakette der gleichwertigen Ideen-Stufe.
async function badgeAccent(page, stage) {
  return page.evaluate((stage) => {
    const el = document.createElement('span');
    el.className = `stage-badge stage--${stage}`;
    document.body.appendChild(el);
    const c = getComputedStyle(el).borderTopColor;
    el.remove();
    return c;
  }, stage);
}

test('plot: Stufen-Töne der Beats entsprechen der Stufen-Plakette', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const ids = await seed(page);
  try {
    await page.evaluate(() => window.__app.togglePlotCard());
    const offen = await badgeAccent(page, 'offen');
    const eingearbeitet = await badgeAccent(page, 'eingearbeitet');
    expect(offen).not.toBe(eingearbeitet);

    const cardOf = (id) => page.locator(`.card--plot .plot-beat[data-beat-id="${id}"]:visible`).first();
    await expect(cardOf(ids.imBuch)).toBeVisible();
    const edge = (loc) => loc.evaluate((el) => getComputedStyle(el).borderLeftColor);
    expect(await edge(cardOf(ids.geplant))).toBe(offen);
    expect(await edge(cardOf(ids.imBuch))).toBe(eingearbeitet);

    // Verteilungsleiste (board-weit): Segment-Fläche = Stufen-Ton.
    const seg = (s) => page.locator(`.card--plot .plot-progress .plot-dist-seg.stage--${s}`).first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await seg('geplant')).toBe(offen);
    expect(await seg('im_buch')).toBe(eingearbeitet);

    // Aktives Status-Segment im Beat-Edit: Rahmen im Stufen-Ton.
    const card = cardOf(ids.imBuch);
    await card.hover();
    await card.locator('.plot-beat-menu-btn').click();
    await page.locator('.card--plot .context-menu[x-ref="actionMenu"] .context-menu-item:visible').first().click();
    const active = card.locator('.plot-status-seg .seg-toggle--active');
    await expect(active).toBeVisible();
    expect(await active.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(eingearbeitet);
  } finally {
    await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), ids.actId);
  }
});
