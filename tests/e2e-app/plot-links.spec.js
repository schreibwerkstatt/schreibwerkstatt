// Plot-Werkstatt, Reiter «Verknüpfungen» (book/plot/links.js): Pfeile zwischen
// Beat-Karten zeichnen, durch Ziehen verknüpfen, Typ/Richtung ändern, löschen,
// rückgängig. Gegen die echte App, weil Pfeillage und Ziehziel aus der gemessenen
// Geometrie der gerenderten Karten kommen.
const { test, expect } = require('./_helpers/warm-app');

async function seedBoard(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  return page.evaluate(async () => {
    const book_id = window.Alpine.store('nav').selectedBookId;
    const post = (url, body) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ book_id, ...body }),
    }).then(r => r.json());
    const a1 = await post('/plot/acts', { name: 'Link-Akt 1' });
    const a2 = await post('/plot/acts', { name: 'Link-Akt 2' });
    const mk = (act_id, titel) => post('/plot/beats', { act_id, titel });
    const b1 = await mk(a1.id, 'Link-Streit'), b2 = await mk(a2.id, 'Link-Flucht'), b3 = await mk(a2.id, 'Link-Heimkehr');
    const rel = await post('/plot/beat-relations', { from_beat_id: b1.id, to_beat_id: b2.id, typ: 'fuehrt-zu' });
    return { book_id, acts: [a1.id, a2.id], b1: b1.id, b2: b2.id, b3: b3.id, rel: rel.id };
  });
}

const cleanup = (page, ids) => page.evaluate(async (ids) => {
  for (const b of [ids.b1, ids.b2, ids.b3]) await fetch(`/plot/beats/${b}`, { method: 'DELETE' });
  for (const a of ids.acts) await fetch(`/plot/acts/${a}`, { method: 'DELETE' });
}, ids);

// Beziehungen der eigenen Beats, frisch vom Server.
const serverRels = (page, ids) => page.evaluate(async (ids) => {
  const board = await fetch(`/plot?book_id=${ids.book_id}`).then(r => r.json());
  const own = new Set([ids.b1, ids.b2, ids.b3]);
  return board.relations.filter(r => own.has(r.from_beat_id))
    .map(r => `${r.from_beat_id}>${r.to_beat_id}:${r.typ}`).sort();
}, ids);

test('plot: Verknüpfungen zeichnen, ziehen, ändern, umkehren, löschen und zurückholen', async ({ page }) => {
  const ids = await seedBoard(page);
  try {
    await page.evaluate(() => window.__app.togglePlotCard());
    const card = page.locator('.card--plot');
    await card.getByRole('tab', { name: /Verknüpfungen/ }).click();
    const node = (id) => card.locator(`[data-link-beat="${id}"]`);
    const arrow = (id) => card.locator(`.plot-link[data-link="${id}"]`);
    const menu = page.locator('.context-menu:visible');

    // Grundansicht: nur verknüpfte Beats, der Pfeil endet an der Zielkarte.
    await expect(node(ids.b1)).toBeVisible();
    await expect(node(ids.b2)).toBeVisible();
    await expect(node(ids.b3)).toHaveCount(0);
    await expect(arrow(ids.rel)).toHaveCount(1);
    await expect.poll(async () => {
      const head = await arrow(ids.rel).locator('.plot-link-head').boundingBox();
      const target = await node(ids.b2).boundingBox();
      return head && Math.abs(head.x + head.width - target.x) < 3
        && head.y >= target.y && head.y + head.height <= target.y + target.height;
    }).toBe(true);

    // Ziehen vom Griff auf den dritten Beat, Typ wählen.
    await card.getByRole('button', { name: 'Alle Beats' }).click();
    await expect(node(ids.b3)).toBeVisible();
    await node(ids.b1).hover();
    const from = await node(ids.b1).locator('.plot-link-handle').boundingBox();
    const to = await node(ids.b3).boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 30, to.y + to.height / 2, { steps: 8 });
    await expect(node(ids.b3)).toHaveClass(/is-over/);
    await page.mouse.up();
    await menu.getByRole('menuitem', { name: 'motiviert' }).click();
    await expect.poll(() => serverRels(page, ids)).toEqual([
      `${ids.b1}>${ids.b2}:fuehrt-zu`, `${ids.b1}>${ids.b3}:motiviert`].sort());

    // Typ ändern, dann umkehren: die Wirkung steht jetzt vor der Ursache.
    const open = () => arrow(ids.rel).locator('.plot-link-hit').press('Enter');
    await open();
    await menu.getByRole('menuitemradio', { name: 'bereitet vor' }).click();
    await expect.poll(() => serverRels(page, ids)).toContain(`${ids.b1}>${ids.b2}:bereitet-vor`);
    await expect(card.locator('.plot-links-check')).toBeHidden();
    await open();
    await menu.getByRole('menuitem', { name: 'Richtung umkehren' }).click();
    await expect.poll(() => serverRels(page, ids)).toContain(`${ids.b2}>${ids.b1}:bereitet-vor`);
    await expect(card.locator('.plot-links-check')).toBeVisible();
    await expect(arrow(ids.rel)).toHaveClass(/plot-link--warn/);

    // Löschen und rückgängig: dieselbe Verknüpfung ist wieder da.
    await open();
    await menu.getByRole('menuitem', { name: 'Verknüpfung entfernen' }).click();
    await expect.poll(() => serverRels(page, ids)).toEqual([`${ids.b1}>${ids.b3}:motiviert`]);
    await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--plot')).historyUndo());
    await expect.poll(() => serverRels(page, ids)).toContain(`${ids.b2}>${ids.b1}:bereitet-vor`);
  } finally {
    await cleanup(page, ids);
  }
});

test('plot: verknüpfen ohne Ziehen, Escape bricht ab, Klick auf den Beat öffnet ihn im Board', async ({ page }) => {
  const ids = await seedBoard(page);
  try {
    await page.evaluate(() => window.__app.togglePlotCard());
    const card = page.locator('.card--plot');
    await card.getByRole('tab', { name: /Verknüpfungen/ }).click();
    await card.getByRole('button', { name: 'Alle Beats' }).click();
    const node = (id) => card.locator(`[data-link-beat="${id}"]`);
    const mode = card.locator('.plot-links-mode');

    await node(ids.b2).locator('.plot-link-handle').press('Enter');
    await expect(mode).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(mode).toBeHidden();

    await node(ids.b2).locator('.plot-link-handle').press('Enter');
    await node(ids.b3).locator('.plot-link-node-title').press('Enter');
    await page.locator('.context-menu:visible').getByRole('menuitem', { name: 'führt zu' }).click();
    await expect.poll(() => serverRels(page, ids)).toContain(`${ids.b2}>${ids.b3}:fuehrt-zu`);

    await node(ids.b3).locator('.plot-link-node-title').click();
    await expect(card.getByRole('tab', { name: 'Board' })).toHaveAttribute('aria-selected', 'true');
    await expect(card.locator(`[data-beat-id="${ids.b3}"]`).first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => String(window.Alpine.$data(document.querySelector('.card--plot')).editingBeatId))).toBe(String(ids.b3));
  } finally {
    await cleanup(page, ids);
  }
});

const plotData = (page, fn, arg) => page.evaluate(([src, arg]) =>
  new Function('c', 'arg', `return (${src})(c, arg)`)(window.Alpine.$data(document.querySelector('.card--plot')), arg), [fn.toString(), arg]);

async function openLinks(page, { all = true } = {}) {
  await page.evaluate(() => window.__app.togglePlotCard());
  const card = page.locator('.card--plot');
  await card.getByRole('tab', { name: /Verknüpfungen/ }).click();
  if (all) await card.getByRole('button', { name: 'Alle Beats' }).click();
  await expect(card.locator('.plot-link-node').first()).toBeVisible();
  // Reste anderer Specs im geteilten Seed schieben die eigenen Akte nach rechts aus dem Bild.
  await card.locator('.plot-links-scroll').evaluate(el => { el.scrollLeft = el.scrollWidth; });
  return card;
}

test('plot: leeres Board im Reiter Verknüpfungen — «Akt anlegen» führt zum Eingabefeld', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  await page.evaluate(() => window.__app.togglePlotCard());
  const card = page.locator('.card--plot');
  await expect(card).toBeVisible();
  await page.waitForFunction(() => !window.Alpine.$data(document.querySelector('.card--plot')).loading);
  // Leer im Browser, nicht in der DB: der Seed-Stand ist mit den übrigen Specs geteilt.
  await plotData(page, (c) => { c.acts = []; c.beats = []; c.threads = []; c.relations = []; c._memos = {}; c.setPlotView('links'); });
  await card.locator('.card-empty-cta:visible').click();
  await expect(card.locator('.plot-new-act-input:visible')).toHaveCount(1);
});

test('plot: Reiterleiste hält denselben Abstand wie die Filterleiste, in beiden Reitern', async ({ page }) => {
  const ids = await seedBoard(page);
  try {
    const card = await openLinks(page);
    const gaps = () => page.evaluate(() => {
      const r = (s) => document.querySelector(`.card--plot ${s}`).getBoundingClientRect();
      const tabs = r('.plot-view-tabs'), bar = r('.filter-bar');
      const prev = [...document.querySelectorAll('.card--plot > *')].filter(e => e.getClientRects().length && e.getBoundingClientRect().bottom <= tabs.top + 1)
        .sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0].getBoundingClientRect();
      const next = [...document.querySelectorAll('.card--plot .plot-links > *, .card--plot #partial-plot-thread-bar > *')].filter(e => e.getClientRects().length)[0].getBoundingClientRect();
      return { before: Math.round(tabs.top - prev.bottom), after: Math.round(bar.top - tabs.bottom), afterBar: Math.round(next.top - bar.bottom) };
    });
    const links = await gaps();
    // Auch im Reiter selbst: Umfang-Leiste → «Zu prüfen» → Raster.
    await plotData(page, (c, rel) => c.reverseLink(c.relations.find(x => x.id === rel)), ids.rel);
    await expect(card.locator('.plot-links-check')).toBeVisible();
    const inner = await page.evaluate(() => {
      const r = (q) => document.querySelector(`.card--plot ${q}`).getBoundingClientRect();
      const bar = r('.plot-links-bar'), check = r('.plot-links-check'), grid = r('.plot-links-scroll');
      return [Math.round(check.top - bar.bottom), Math.round(grid.top - check.bottom)];
    });
    expect(inner).toEqual([links.after, links.after]);
    // Hinweis auf ausgeblendete Verknüpfungen: gleicher Abstand zum Raster, Strangname auf Höhe des Beat-Titels.
    await plotData(page, (c) => { c.plotFilters.text = 'Link-Streit'; });
    const hint = card.locator('.plot-links > .card-hint:visible');
    await expect(hint).toHaveCount(1);
    const m = await page.evaluate(() => {
      const r = (q) => document.querySelector(`.card--plot ${q}`).getBoundingClientRect();
      const textTop = (el) => { const g = document.createRange(); g.selectNodeContents(el); return g.getBoundingClientRect().top; };
      const row = document.querySelector('.card--plot .plot-link-node').closest('.plot-links-row');
      const lane = row.querySelector('.plot-links-lane');
      lane.style.display = ''; // ohne Stränge ausgeblendet; geprüft wird die Geometrie
      const hintEl = [...document.querySelectorAll('.card--plot .plot-links > .card-hint')].find(e => e.offsetParent);
      return {
        hint: Math.round(r('.plot-links-scroll').top - hintEl.getBoundingClientRect().bottom),
        lane: textTop(lane) - textTop(row.querySelector('.plot-link-node-title')),
      };
    });
    expect(m.hint).toBe(links.after);
    expect(Math.abs(m.lane)).toBeLessThanOrEqual(1.5);
    if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT });
    await plotData(page, (c) => { c.plotFilters.text = ''; });
    await card.getByRole('tab', { name: 'Board' }).click();
    await expect(card.locator('.plot-thread-bar')).toBeVisible();
    const board = await gaps();
    expect(links.after).toBe(links.before);
    expect(board).toEqual(links);
  } finally { await cleanup(page, ids); }
});

test('plot: Ziehen — Escape bricht ab, langes Halten am Griff öffnet kein Beat-Menü', async ({ page }) => {
  const ids = await seedBoard(page);
  try {
    const card = await openLinks(page);
    const node = (id) => card.locator(`[data-link-beat="${id}"]`);
    const from = await node(ids.b1).locator('.plot-link-handle').boundingBox();
    const to = await node(ids.b3).boundingBox();
    await page.mouse.move(from.x + 5, from.y + 5);
    await page.mouse.down();
    await page.mouse.move(to.x + 30, to.y + 10, { steps: 6 });
    await expect(node(ids.b3)).toHaveClass(/is-over/);
    await page.keyboard.press('Escape');
    await expect(node(ids.b3)).not.toHaveClass(/is-over/);
    await page.mouse.up();
    await expect(page.locator('.context-menu:visible')).toHaveCount(0);
    expect(await serverRels(page, ids)).toHaveLength(1);

    // Escape, dann über der Ausgangskarte loslassen: der Klick danach öffnet den Beat nicht.
    const title = await node(ids.b1).locator('.plot-link-node-title').boundingBox();
    await page.mouse.move(title.x + 10, title.y + 8);
    await page.mouse.down();
    await page.mouse.move(title.x + 40, title.y + 10, { steps: 4 });
    await expect(node(ids.b1)).toHaveClass(/is-source/);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    await page.mouse.up();
    await page.waitForTimeout(200);
    expect(await plotData(page, (c) => [c.plotView, c.editingBeatId])).toEqual(['links', null]);

    // Finger: halten, dann ziehen (x-long-press sitzt an der Karte).
    const touch = (type, x, y) => page.evaluate(([type, x, y, id]) => {
      const el = document.querySelector(`[data-link-beat="${id}"] .plot-link-handle`);
      el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 9, isPrimary: true, clientX: x, clientY: y }));
    }, [type, x, y, ids.b1]);
    await touch('pointerdown', from.x + 5, from.y + 5);
    await page.waitForTimeout(650);
    await expect(page.locator('.context-menu:visible')).toHaveCount(0);
    await touch('pointermove', to.x + 30, to.y + 10);
    await touch('pointerup', to.x + 30, to.y + 10);
    await expect(page.locator('.context-menu:visible').getByRole('menuitem', { name: 'motiviert' })).toBeVisible();
    // Ein nachlaufendes Scroll-Ereignis (Mitscrollen am Rand) schliesst das Menü nicht.
    await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
    await expect(page.locator('.context-menu:visible')).toHaveCount(1);
  } finally { await cleanup(page, ids); }
});

test('plot: am unteren Rand scrollt das Ziehen mit, ein leerer Filter sagt es', async ({ page }) => {
  const ids = await seedBoard(page);
  try {
    await page.setViewportSize({ width: 1280, height: 420 });
    const card = await openLinks(page);
    const handle = card.locator(`[data-link-beat="${ids.b1}"] .plot-link-handle`);
    await handle.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const from = await handle.boundingBox();
    // Platz zum Scrollen unabhängig vom Inhalt des Seeds.
    await page.evaluate(() => { document.querySelector('.card--plot').style.paddingBottom = '1500px'; });
    const y0 = await page.evaluate(() => window.scrollY);
    await page.mouse.move(from.x + 5, from.y + 5);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, 412, { steps: 6 });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(y0 + 100);
    await page.keyboard.press('Escape');
    await page.mouse.up();

    await plotData(page, (c) => { c.plotFilters.text = 'gibtesnicht'; });
    await expect(card.locator('.plot-links').getByText('Kein Eintrag passt zu Suche und Filtern.')).toBeVisible();
  } finally {
    await plotData(page, (c) => { c.plotFilters.text = ''; });
    await cleanup(page, ids);
  }
});

test('plot: ganze Karte zieht (Maus), Linie und beide Beats bleiben bis zur Typwahl sichtbar', async ({ page }) => {
  const ids = await seedBoard(page);
  try {
    const card = await openLinks(page);
    const node = (id) => card.locator(`[data-link-beat="${id}"]`);
    const line = card.locator('.plot-link--drag');
    const menu = page.locator('.context-menu:visible');
    await expect(node(ids.b3)).toBeVisible();

    const drag = async () => {
      const from = await node(ids.b1).locator('.plot-link-node-title').boundingBox();
      const to = await node(ids.b3).boundingBox();
      await page.mouse.move(from.x + 20, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x + 30, to.y + to.height / 2, { steps: 8 });
      await page.mouse.up();
    };

    await drag();
    await expect(menu.locator('.context-menu-header')).toHaveText('«Link-Streit» → «Link-Heimkehr»');
    await expect(line).toBeVisible();
    await expect(node(ids.b1)).toHaveClass(/is-source/);
    await expect(node(ids.b3)).toHaveClass(/is-over/);
    // Die Vorschau endet an der Zielkarte, nicht am Zeiger.
    const head = await line.locator('.plot-link-head').boundingBox();
    const target = await node(ids.b3).boundingBox();
    expect(Math.abs(head.x + head.width - target.x)).toBeLessThan(3);

    // Abbrechen räumt alles weg und legt nichts an.
    await page.keyboard.press('Escape');
    await expect(line).toBeHidden();
    await expect(node(ids.b1)).not.toHaveClass(/is-source/);
    await expect(node(ids.b3)).not.toHaveClass(/is-over/);
    expect(await serverRels(page, ids)).toEqual([`${ids.b1}>${ids.b2}:fuehrt-zu`]);

    await drag();
    await menu.getByRole('menuitem', { name: 'motiviert' }).click();
    await expect.poll(() => serverRels(page, ids)).toContain(`${ids.b1}>${ids.b3}:motiviert`);
    await expect(line).toBeHidden();
  } finally {
    await cleanup(page, ids);
  }
});

test('plot: Ziel dicht am unteren Rand bleibt treffbar (kein Wegscrollen unter dem Zeiger)', async ({ page }) => {
  const ids = await seedBoard(page);
  try {
    const card = await openLinks(page);
    const node = (id) => card.locator(`[data-link-beat="${id}"]`);
    await page.evaluate(() => { document.querySelector('.card--plot').style.paddingBottom = '1500px'; });
    // Fenster so hoch, dass die Zielkarte in den Randstreifen ragt.
    const low = await node(ids.b3).boundingBox();
    await page.setViewportSize({ width: 1280, height: Math.round(low.y + low.height + 12) });
    const from = await node(ids.b1).locator('.plot-link-handle').boundingBox();
    const to = await node(ids.b3).boundingBox();
    await page.mouse.move(from.x + 5, from.y + 5);
    await page.mouse.down();
    await page.mouse.move(to.x + 30, to.y + 4, { steps: 6 });
    await page.waitForTimeout(600); // so lange zögert, wer genau zielt
    await expect(node(ids.b3)).toHaveClass(/is-over/, { timeout: 200 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
  } finally { await cleanup(page, ids); }
});

// Eigener Start: haengt am Ausgangsstand der Karte, den die geteilte App nicht zuruecksetzt.
test.describe('eigener Start', () => {
  test.use({ freshApp: true });
  test('plot: im Akt steht die Folge rechts ihrer Ursache, Unverknüpftes darunter, der Akt-Kopf so breit wie seine Schritte', async ({ page }) => {
    const ids = await seedBoard(page);
    try {
      // b3 → b2 im selben Akt, gegen die Board-Reihenfolge; dazu ein unverknüpfter Beat.
      const lose = await page.evaluate(async (ids) => {
        const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ book_id: ids.book_id, ...body }) }).then(r => r.json());
        await post('/plot/beat-relations', { from_beat_id: ids.b3, to_beat_id: ids.b2, typ: 'fuehrt-zu' });
        return (await post('/plot/beats', { act_id: ids.acts[1], titel: 'Link-Lose' })).id;
      }, ids);
      await page.goto(`/#book/${ids.book_id}/plot/links`);
      await page.reload();
      await page.locator('.plot-links-bar [data-tab="all"]').click();
      const box = (id) => page.locator(`[data-link-beat="${id}"]`).boundingBox();
      await expect(page.locator(`[data-link-beat="${lose}"]`)).toBeVisible();
      const [cause, effect, loose] = [await box(ids.b3), await box(ids.b2), await box(lose)];
      expect(effect.x).toBeGreaterThan(cause.x + cause.width);
      expect(Math.abs(effect.y - cause.y)).toBeLessThan(2);
      expect(loose.y).toBeGreaterThan(cause.y + cause.height);
      const head = await page.locator('.plot-links-act', { hasText: 'Link-Akt 2' }).boundingBox();
      expect(Math.abs(head.x + head.width - (effect.x + effect.width))).toBeLessThan(2);
      await page.evaluate((id) => fetch(`/plot/beats/${id}`, { method: 'DELETE' }), lose);
    } finally { await cleanup(page, ids); }
  });
});
