// Plot-Werkstatt, Reiter «Verknüpfungen»: Pfeil ins Leere (neuer oder bestehender
// Beat), Suche beim Antippen, Kette. In der echten App, weil Ablagestelle und
// Fensterlage aus der gemessenen Geometrie kommen.
const { test, expect } = require('../e2e/_helpers/fixtures');

async function seed(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  return page.evaluate(async () => {
    const book_id = window.Alpine.store('nav').selectedBookId;
    const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ book_id, ...body }) }).then(r => r.json());
    const a1 = await post('/plot/acts', { name: 'Pick-Akt 1' }), a2 = await post('/plot/acts', { name: 'Pick-Akt 2' });
    const mk = async (act_id, titel) => (await post('/plot/beats', { act_id, titel })).id;
    const b1 = await mk(a1.id, 'Pick-Streit'), b2 = await mk(a2.id, 'Pick-Flucht'), b3 = await mk(a2.id, 'Pick-Heimkehr'), b4 = await mk(a1.id, 'Pick-Abseits');
    await post('/plot/beat-relations', { from_beat_id: b1, to_beat_id: b2, typ: 'fuehrt-zu' });
    return { book_id, acts: [a1.id, a2.id], b1, b2, b3, b4 };
  });
}
const cleanup = (page, ids) => page.evaluate(async (ids) => { for (const a of ids.acts) await fetch(`/plot/acts/${a}`, { method: 'DELETE' }); }, ids);

const board = (page, ids) => page.evaluate(async (ids) => {
  const b = await fetch(`/plot?book_id=${ids.book_id}`).then(r => r.json());
  const own = b.beats.filter(x => ids.acts.includes(x.act_id));
  const name = new Map(own.map(x => [x.id, x.titel]));
  return {
    act2: own.filter(x => x.act_id === ids.acts[1]).sort((x, y) => x.sort_order - y.sort_order).map(x => x.titel),
    rels: b.relations.filter(r => name.has(r.from_beat_id)).map(r => `${name.get(r.from_beat_id)}>${name.get(r.to_beat_id)}:${r.typ}`).sort(),
  };
}, ids);

async function open(page) {
  await page.evaluate(() => window.__app.togglePlotCard());
  const card = page.locator('.card--plot');
  await card.getByRole('tab', { name: /Verknüpfungen/ }).click();
  await expect(card.locator('.plot-link-node').first()).toBeVisible();
  await card.locator('.plot-links-scroll').evaluate(el => { el.scrollLeft = el.scrollWidth; });
  return card;
}
const undo = (page) => page.evaluate(() => window.Alpine.$data(document.querySelector('.card--plot')).historyUndo());

for (const pointer of ['mouse', 'touch']) {
  test(`plot: Pfeil ins Leere legt einen Beat an und verknüpft ihn (${pointer})`, async ({ page }) => {
    const ids = await seed(page);
    try {
      const card = await open(page);
      const node = (id) => card.locator(`[data-link-beat="${id}"]`);
      const pick = page.locator('.plot-link-pick');
      const menu = page.locator('.context-menu:visible');
      const from = await node(ids.b1).locator('.plot-link-handle').boundingBox();
      const to = await node(ids.b2).boundingBox();
      const a = { x: from.x + 5, y: from.y + 5 }, b = { x: to.x + 40, y: to.y + to.height + 8 };
      if (pointer === 'mouse') {
        await page.mouse.move(a.x, a.y);
        await page.mouse.down();
        await page.mouse.move(b.x, b.y, { steps: 8 });
        await page.mouse.up();
      } else {
        const fire = (type, p) => page.evaluate(([type, p, id]) => {
          document.querySelector(`[data-link-beat="${id}"] .plot-link-handle`).dispatchEvent(new PointerEvent(type,
            { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7, isPrimary: true, clientX: p.x, clientY: p.y }));
        }, [type, p, ids.b1]);
        await fire('pointerdown', a); await fire('pointermove', b); await fire('pointerup', b);
      }
      await expect(pick).toBeVisible();
      await expect(card.locator('.plot-link-ghost')).toBeVisible();
      // Der Platzhalter bleibt im Raster: am unteren Rand keine senkrechte Laufleiste.
      expect(await card.locator('.plot-links-scroll').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
      await expect(pick.locator('input')).toBeFocused();
      if (process.env.SHOT_DIR && pointer === 'mouse') await page.screenshot({ path: `${process.env.SHOT_DIR}/suche.png` });
      // Der ausgeblendete Beat derselben Zelle steht zuoberst.
      await expect(pick.getByRole('option').first()).toContainText('Pick-Heimkehr');
      await page.keyboard.type('Pick-Verrat');
      await expect(pick.getByRole('option')).toHaveCount(1);
      await page.keyboard.press('Enter');
      await expect(pick).toBeHidden();
      await expect(menu.getByRole('menuitem').first()).toHaveText('führt zu');
      await expect(menu.locator('.context-menu-header')).toContainText('Pick-Verrat');
      if (process.env.SHOT_DIR && pointer === 'mouse') await page.screenshot({ path: `${process.env.SHOT_DIR}/art.png` });
      await expect(menu.getByRole('menuitem').first()).toBeFocused();
      await page.keyboard.press('Enter');
      await expect.poll(() => board(page, ids)).toEqual({
        act2: ['Pick-Flucht', 'Pick-Verrat', 'Pick-Heimkehr'],
        rels: ['Pick-Streit>Pick-Flucht:fuehrt-zu', 'Pick-Streit>Pick-Verrat:fuehrt-zu'],
      });
      await expect(card.locator('.plot-link-node', { hasText: 'Pick-Verrat' })).toBeVisible();
      await undo(page);
      await expect.poll(() => board(page, ids)).toEqual({
        act2: ['Pick-Flucht', 'Pick-Heimkehr'], rels: ['Pick-Streit>Pick-Flucht:fuehrt-zu'],
      });
    } finally { await cleanup(page, ids); }
  });
}

test('plot: bestehenden Beat über die Suche einbinden, danach geht das nächste Menü', async ({ page }) => {
  const ids = await seed(page);
  try {
    const card = await open(page);
    const node = (id) => card.locator(`[data-link-beat="${id}"]`);
    const pick = page.locator('.plot-link-pick');
    const menu = page.locator('.context-menu:visible');
    await node(ids.b2).locator('.plot-link-handle').click();
    await card.getByRole('button', { name: 'Beat suchen' }).click();
    await expect(pick.locator('input')).toBeFocused();
    await page.keyboard.type('abseits');
    await pick.getByRole('option').first().click();
    // Das Ziel liegt im früheren Akt.
    await expect(menu.getByRole('menuitem').first()).toHaveText('zahlt ein auf');
    await menu.getByRole('menuitem').first().click();
    await expect.poll(async () => (await board(page, ids)).rels).toContain('Pick-Flucht>Pick-Abseits:zahlt-ein');
    await expect(node(ids.b4)).toBeVisible();
    await expect(menu).toHaveCount(0);

    // Klick daneben schliesst Suche und Menü.
    await node(ids.b2).locator('.plot-link-handle').click();
    await card.getByRole('button', { name: 'Beat suchen' }).click();
    await expect(pick).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pick).toBeHidden();
    await node(ids.b2).click({ button: 'right' });
    await expect(menu).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(menu).toHaveCount(0);
  } finally { await cleanup(page, ids); }
});

test('plot: nur diese Kette zeigen und wieder verlassen', async ({ page }) => {
  const ids = await seed(page);
  try {
    const card = await open(page);
    const node = (id) => card.locator(`[data-link-beat="${id}"]`);
    await card.getByRole('button', { name: 'Alle Beats' }).click();
    await expect(node(ids.b3)).toBeVisible();
    await node(ids.b1).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Nur diese Kette anzeigen' }).click();
    await expect(card.locator('.plot-links-chain')).toContainText('2 Beats');
    await expect(card.locator('.plot-link-node')).toHaveCount(2);
    await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/kette.png` : test.info().outputPath('kette.png') });
    await card.getByRole('button', { name: 'Kette verlassen' }).click();
    await expect(node(ids.b3)).toBeVisible();
    // Ein Beat ohne Verknüpfung hat keine Kette.
    await node(ids.b3).click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Nur diese Kette anzeigen' })).toBeHidden();
  } finally { await cleanup(page, ids); }
});

test('plot: mit Strängen landet der neue Beat im Strang der Ablagestelle, auch im Vollbild und mit Filter', async ({ page }) => {
  const ids = await seed(page);
  const extra = await page.evaluate(async (ids) => {
    const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ book_id: ids.book_id, ...body }) }).then(r => r.json());
    const t1 = await post('/plot/threads', { name: 'Pick-Strang A' }), t2 = await post('/plot/threads', { name: 'Pick-Strang B' });
    const x = await post('/plot/beats', { act_id: ids.acts[0], thread_id: t1.id, titel: 'Pick-A1' });
    const y = await post('/plot/beats', { act_id: ids.acts[1], thread_id: t2.id, titel: 'Pick-B2' });
    await post('/plot/beat-relations', { from_beat_id: x.id, to_beat_id: y.id, typ: 'fuehrt-zu' });
    return { t1: t1.id, t2: t2.id, x: x.id, y: y.id };
  }, ids);
  try {
    const card = await open(page);
    await page.evaluate(() => { const c = window.Alpine.$data(document.querySelector('.card--plot')); c.plotFilters.text = 'Pick-'; return c.togglePlotFullscreen(); });
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    const node = (id) => card.locator(`[data-link-beat="${id}"]`);
    const pick = page.locator('.plot-link-pick');
    await card.locator('.plot-links-scroll').evaluate(el => { el.scrollLeft = el.scrollWidth; });
    // Strang B hat im ersten Akt keinen Beat: die leere Zelle unter A1.
    const from = await node(extra.x).locator('.plot-link-handle').boundingBox();
    const a1 = await node(extra.x).boundingBox(), b2 = await node(extra.y).boundingBox();
    await page.mouse.move(from.x + 5, from.y + 5);
    await page.mouse.down();
    await page.mouse.move(a1.x + 30, b2.y + b2.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(pick.locator('input')).toBeFocused();
    await page.keyboard.type('Zufall'); // passt nicht zum Filter «Pick-»
    await expect(pick.getByRole('option').last()).toContainText('Pick-Akt 1 / Pick-Strang B');
    await page.keyboard.press('Enter');
    await page.locator('.context-menu:visible').getByRole('menuitem', { name: 'führt zu' }).click();
    await expect.poll(() => page.evaluate(async (ids) => {
      const b = (await fetch(`/plot?book_id=${ids.book_id}`).then(r => r.json())).beats.find(x => x.titel === 'Zufall');
      return b && [b.act_id, b.thread_id];
    }, ids)).toEqual([ids.acts[0], extra.t2]);
    await expect(card.locator('.plot-link-node', { hasText: 'Zufall' })).toBeVisible();
  } finally {
    await page.evaluate(async (t) => {
      if (document.fullscreenElement) await document.exitFullscreen();
      window.Alpine.$data(document.querySelector('.card--plot')).plotFilters.text = '';
      for (const id of t) await fetch(`/plot/threads/${id}`, { method: 'DELETE' });
    }, [extra.t1, extra.t2]);
    await cleanup(page, ids);
  }
});

test('plot: neuer Beat davor/danach aus dem Beat-Menü und lose über das Plus der Zelle', async ({ page }) => {
  const ids = await seed(page);
  const shot = (name) => (process.env.SHOT_DIR ? page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }) : null);
  try {
    const card = await open(page);
    const node = (id) => card.locator(`[data-link-beat="${id}"]`);
    const pick = page.locator('.plot-link-pick');
    const menu = page.locator('.context-menu:visible');
    await expect(card.locator('.plot-links-add:visible')).toHaveCount(0); // Grundansicht

    // Per Tastatur aus dem Menü: der Fokus muss ins Feld, nicht zurück zur Karte.
    await node(ids.b2).getByRole('button', { name: 'Aktionen' }).click();
    await shot('menue');
    await menu.getByRole('menuitem', { name: 'Neuer Beat davor' }).press('Enter');
    await expect(pick).toContainText('Neuer Beat vor');
    await expect(pick).toContainText('Pick-Flucht');
    await expect(pick.locator('input')).toBeFocused();
    await expect(node(ids.b2)).toHaveClass(/is-over/);
    await page.keyboard.type('Pick'); // passt auf bestehende Beats, die hier nicht zur Wahl stehen
    await expect(pick.getByRole('option')).toHaveCount(1);
    await page.keyboard.type('-Anlass');
    await shot('davor');
    await page.keyboard.press('Enter');
    await expect(menu.locator('.context-menu-header')).toHaveText(/Pick-Anlass.*→.*Pick-Flucht/);
    await menu.getByRole('menuitem', { name: 'führt zu' }).click();
    await expect.poll(async () => (await board(page, ids)).rels).toContain('Pick-Anlass>Pick-Flucht:fuehrt-zu');

    await node(ids.b2).click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Neuer Beat danach' }).click();
    await expect(pick.locator('input')).toBeFocused();
    await page.keyboard.type('Pick-Folge');
    await page.keyboard.press('Enter');
    await menu.getByRole('menuitem', { name: 'führt zu' }).click();
    await expect.poll(async () => (await board(page, ids)).rels).toContain('Pick-Flucht>Pick-Folge:fuehrt-zu');
    expect((await board(page, ids)).act2).toEqual(['Pick-Anlass', 'Pick-Flucht', 'Pick-Folge', 'Pick-Heimkehr']);

    // Plus: unter der letzten Karte seiner Zelle, legt ohne Typ-Menü an.
    await card.getByRole('button', { name: 'Alle Beats' }).click();
    const cell = card.locator(`.plot-links-cell[data-link-act="${ids.acts[1]}"][data-link-thread=""]`);
    const plus = cell.locator('.plot-links-add');
    await plus.scrollIntoViewIfNeeded();
    const low = await cell.locator('.plot-link-node').evaluateAll(els => Math.max(...els.map(e => e.getBoundingClientRect().bottom)));
    expect((await plus.boundingBox()).y).toBeGreaterThanOrEqual(low);
    await shot('alle');
    await plus.click();
    await expect(pick.locator('input')).toBeFocused();
    await page.keyboard.type('Pick-Lose');
    await shot('lose');
    await page.keyboard.press('Enter');
    await expect(card.locator('.plot-link-node', { hasText: 'Pick-Lose' })).toBeVisible();
    await expect(menu).toHaveCount(0);
    const now = await board(page, ids);
    expect(now.act2.at(-1)).toBe('Pick-Lose');
    expect(now.rels.join()).not.toContain('Pick-Lose');
    await undo(page);
    await expect.poll(async () => (await board(page, ids)).act2).not.toContain('Pick-Lose');
  } finally { await cleanup(page, ids); }
});

test('plot: Akte ohne einen einzigen Beat, der erste entsteht im Reiter', async ({ page }) => {
  const ids = await seed(page);
  try {
    await page.evaluate(async (ids) => { for (const b of [ids.b1, ids.b2, ids.b3, ids.b4]) await fetch(`/plot/beats/${b}`, { method: 'DELETE' }); }, ids);
    await page.evaluate(() => window.__app.togglePlotCard());
    const card = page.locator('.card--plot');
    await card.getByRole('tab', { name: /Verknüpfungen/ }).click();
    await card.getByRole('button', { name: 'Beats verknüpfen' }).click();
    await card.locator(`.plot-links-cell[data-link-act="${ids.acts[0]}"] .plot-links-add`).first().click();
    await expect(page.locator('.plot-link-pick input')).toBeFocused();
    await page.keyboard.type('Pick-Erster');
    await page.keyboard.press('Enter');
    await expect(card.locator('.plot-link-node', { hasText: 'Pick-Erster' })).toBeVisible();
  } finally { await cleanup(page, ids); }
});
