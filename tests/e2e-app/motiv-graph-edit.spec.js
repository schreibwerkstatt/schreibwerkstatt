// Motiv-Konstellation: Beziehungen im Bild anlegen, ändern, drehen, löschen und
// zurückholen (book/motiv/graph-edit.js). Gegen die echte App, weil Treffer auf
// Knoten und Linien aus dem gezeichneten vis-Canvas kommen.
const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');
const { bootApp, selectSeededBook } = require('./_helpers/app');

// Zwei Motive anlegen und allen Knoten feste Plätze geben, die eigenen frei in der Mitte.
async function seed(page) {
  return page.evaluate(async () => {
    const book_id = window.Alpine.store('nav').selectedBookId;
    const send = (url, method, body) => fetch(url, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ book_id, ...body }),
    }).then(r => r.json());
    const a = await send('/motifs', 'POST', { name: 'Kante-Regen' });
    const b = await send('/motifs', 'POST', { name: 'Kante-Spiegel' });
    const g = await fetch(`/motifs?book_id=${book_id}`).then(r => r.json());
    const positions = {};
    g.themes.forEach((t, i) => { positions[`t${t.id}`] = { x: -400 + i * 120, y: -300 }; });
    g.motifs.forEach((m, i) => { positions[`m${m.id}`] = { x: -400 + i * 120, y: 300 }; });
    positions[`m${a.id}`] = { x: -200, y: 0 };
    positions[`m${b.id}`] = { x: 200, y: 0 };
    await send('/motifs/layout', 'PUT', { positions });
    return { book_id, a: a.id, b: b.id };
  });
}

const serverRels = (page, ids) => page.evaluate(async ({ book_id, a, b }) => {
  const g = await fetch(`/motifs?book_id=${book_id}`).then(r => r.json());
  return g.relations.filter(r => [a, b].includes(r.from_motif_id))
    .map(r => `${r.from_motif_id === a ? 'a>b' : 'b>a'}:${r.typ}`);
}, ids);

// Seitenkoordinaten eines Netz-Punkts (Knotenmitte; `t` = Anteil der Strecke a→b).
const at = (page, ids, t) => page.evaluate(({ ids, t }) => {
  const c = window.Alpine.$data(document.querySelector('.card--motiv'));
  const net = window.Alpine.raw(c._motivNetwork);
  const p = net.getPositions([`m${ids.a}`, `m${ids.b}`]);
  const A = p[`m${ids.a}`], B = p[`m${ids.b}`];
  const d = net.canvasToDOM({ x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t });
  const box = document.getElementById('motiv-graph').getBoundingClientRect();
  return { x: box.left + d.x, y: box.top + d.y };
}, { ids, t });

async function openCard(page) {
  await page.evaluate(() => window.__app.toggleMotivCard());
  await page.waitForFunction(() => {
    const el = document.querySelector('.card--motiv');
    const c = el && window.Alpine.$data(el);
    return c && !c.loading && c._motivNetwork;
  }, null, { timeout: 15000 });
  await page.locator('#motiv-graph').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400); // Einpassen nach dem Zeichnen
}

for (const touch of [false, true]) {
  test.describe(touch ? 'Touch' : 'Maus', () => {
    test.use({ hasTouch: touch });
    test(`Motiv-Konstellation: Beziehung im Bild bearbeiten (${touch ? 'Touch' : 'Maus'})`, async ({ page }) => {
      const guard = attachConsoleGuard(page);
      await bootApp(page);
      await selectSeededBook(page);
      const ids = await seed(page);
      const tap = (p) => (touch ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y));
      const menu = page.locator('.card--motiv .context-menu:visible');
      try {
        await openCard(page);

        // Verbinden: Menü am Motiv, dann Ziel im Bild, dann Art.
        const src = await at(page, ids, 0);
        await page.mouse.click(src.x, src.y, { button: 'right' });
        await menu.getByRole('menuitem', { name: 'Verbinden mit …' }).click();
        const banner = page.locator('.motiv-link-mode');
        await expect(banner).toContainText('Kante-Regen');
        await page.waitForTimeout(300);
        await tap(await at(page, ids, 1));
        await expect(banner).toBeHidden();
        await page.waitForTimeout(400); // ein nachgereichtes mousedown schlösse das Menü
        await menu.getByRole('menuitem', { name: 'verstärkt' }).click();
        await expect.poll(() => serverRels(page, ids)).toEqual(['a>b:verstaerkt']);

        // Klick auf die Linie: Art ändern, dann Richtung umkehren.
        const onLine = async () => { await page.waitForTimeout(500); await tap(await at(page, ids, 0.3)); await expect(menu).toContainText('Kante-Spiegel'); };
        await onLine();
        await menu.getByRole('menuitemradio', { name: 'spiegelt' }).click();
        await expect.poll(() => serverRels(page, ids)).toEqual(['a>b:spiegelt']);
        await onLine();
        await menu.getByRole('menuitem', { name: 'Richtung umkehren' }).click();
        await expect.poll(() => serverRels(page, ids)).toEqual(['b>a:spiegelt']);

        // Undo dreht zurück, Löschen + Undo holt die Kante wieder.
        const undo = () => page.evaluate(() => window.Alpine.$data(document.querySelector('.card--motiv')).historyUndo());
        await undo();
        await expect.poll(() => serverRels(page, ids)).toEqual(['a>b:spiegelt']);
        await onLine();
        await menu.getByRole('menuitem', { name: 'Beziehung löschen' }).click();
        await expect.poll(() => serverRels(page, ids)).toEqual([]);
        await undo();
        await expect.poll(() => serverRels(page, ids)).toEqual(['a>b:spiegelt']);

        // Tooltip der Linie nennt die Aussage; Esc bricht das Verbinden ab.
        if (!touch) {
          await page.waitForTimeout(500);
          const p = await at(page, ids, 0.3);
          await page.mouse.move(p.x, p.y - 60);
          await page.mouse.move(p.x, p.y, { steps: 4 });
          await expect(page.locator('#motiv-tooltip')).toContainText('«Kante-Regen» spiegelt «Kante-Spiegel»');
        }
        const again = await at(page, ids, 0);
        await page.mouse.click(again.x, again.y, { button: 'right' });
        await menu.getByRole('menuitem', { name: 'Verbinden mit …' }).click();
        await expect(banner).toBeVisible();
        if (!touch) await page.screenshot({ path: test.info().outputPath('verbinden.png') });
        await page.keyboard.press('Escape');
        await expect(banner).toBeHidden();
        await expect(page.locator('.card--motiv')).toBeVisible();
        guard.assertClean('Beziehung im Bild');
      } finally {
        await page.evaluate(async ({ a, b }) => {
          for (const id of [a, b]) await fetch(`/motifs/${id}`, { method: 'DELETE' });
        }, ids);
      }
    });
  });
}

// Aus dem Menü heraus neu gezeichnet: die Handler des Bildes dürfen nicht am
// entfernten Menü-Eintrag hängen, sonst wirkt im nächsten Menü kein Eintrag mehr.
test('Motiv-Konstellation: nach «Motiv hinzufügen» aus dem Menü wirkt auch das nächste Menü', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const ids = await seed(page);
  const count = () => page.evaluate(() => window.Alpine.$data(document.querySelector('.card--motiv')).motifs.length);
  const known = new Set();
  const all = () => page.evaluate(() => window.Alpine.$data(document.querySelector('.card--motiv')).motifs.map(m => m.id));
  try {
    await openCard(page);
    (await all()).forEach(id => known.add(id));
    const start = await count();
    const menu = page.locator('.card--motiv .context-menu:visible');
    for (const n of [1, 2]) {
      const box = await page.locator('#motiv-graph').boundingBox();
      await page.mouse.click(box.x + box.width - 12, box.y + 12, { button: 'right' });
      await menu.getByRole('menuitem', { name: 'Motiv hinzufügen' }).click();
      await expect.poll(count).toBe(start + n);
      await page.waitForTimeout(500);
    }
  } finally {
    const extra = (await all()).filter(id => !known.has(id));
    await page.evaluate(async (list) => { for (const id of list) await fetch(`/motifs/${id}`, { method: 'DELETE' }); }, [...extra, ids.a, ids.b]);
  }
});
