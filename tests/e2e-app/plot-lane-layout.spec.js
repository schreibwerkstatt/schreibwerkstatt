// Strang-Kopf im Plot-Grid: Aktionsmenü und Referenz-Chips bleiben in der sticky
// Spalte. Gegen die echte App, weil die Breite aus Partial, Chip-Baustein
// (entity-ref.css) und Raster (swimlane.css) zusammen entsteht.
const { test, expect } = require('../e2e/_helpers/fixtures');

const LANG = 'Ein recht langer Name, der nie in die Strangspalte passt';

for (const [name, viewport] of [['Desktop', { width: 1400, height: 900 }], ['Telefon', { width: 390, height: 800 }]]) {
  test(`plot: Strang-Kopf ragt nicht aus der Spalte (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
    const ids = await page.evaluate(async () => {
      const book_id = window.Alpine.store('nav').selectedBookId;
      const post = (url, body) => fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id, ...body }),
      }).then(r => r.json());
      const act = await post('/plot/acts', { name: 'Layout-Akt' });
      const thread = await post('/plot/threads', { name: 'Layout-Strang' });
      return { actId: act.id, threadId: thread.id };
    });
    try {
      await page.evaluate(() => window.__app.togglePlotCard());
      const lane = page.locator('.card--plot .plot-swim-lane', { has: page.locator('.plot-swim-lane-name', { hasText: 'Layout-Strang' }) });
      await expect(lane).toBeVisible();
      // Kapitel- und Idee-Referenz nur im Karten-State: geprüft wird die Geometrie.
      // Wiederholt: das Nachladen der Karte kann den gesetzten Stand noch ueberschreiben.
      await expect(async () => {
        await page.evaluate(({ id, label }) => {
          const card = window.Alpine.$data(document.querySelector('.card--plot'));
          Object.assign(card.threads.find(t => t.id === id), { chapter_id: 999999, chapter_name: label });
          card.threadIdeaBacklinks = { [id]: [{ link_id: 1, idea_id: 1, content: label, page_id: null, chapter_id: null }] };
        }, { id: ids.threadId, label: LANG });
        await expect(lane.locator('.entity-ref:visible')).toHaveCount(2, { timeout: 1000 });
      }).toPass({ timeout: 15000 });

      const m = await lane.evaluate((el) => {
        const box = (n) => { const r = n.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width }; };
        const vis = (sel) => [...el.querySelectorAll(sel)].filter(n => n.offsetParent).map(box);
        return {
          lane: box(el),
          menu: vis('[aria-haspopup="menu"].plot-icon-btn')[0],
          name: vis('.plot-swim-lane-name')[0],
          fold: vis('.board-lane-fold')[0],
          swatch: vis('.color-picker__swatch')[0],
          chips: vis('.entity-ref'),
        };
      });
      for (const b of [m.menu, m.name, ...m.chips]) {
        expect(b.l).toBeGreaterThanOrEqual(m.lane.l);
        expect(b.r).toBeLessThanOrEqual(m.lane.r);
      }
      // Einklappen ganz links, Menü ganz rechts, beide auf einer Mittellinie; die
      // Chips beginnen an derselben linken Kante wie der Klapp-Griff.
      const mid = (b) => (b.t + b.b) / 2;
      expect(m.fold.l - m.lane.l).toBeLessThan(12);
      expect(m.lane.r - m.menu.r).toBeLessThan(12);
      for (const b of [m.swatch, m.menu]) expect(Math.abs(mid(b) - mid(m.fold))).toBeLessThanOrEqual(1);
      for (const c of m.chips) expect(Math.abs(c.l - m.fold.l)).toBeLessThanOrEqual(1);
      // Der Akt-Kopf ist gleich gebaut: Griff links, ⋯ als einziger Knopf rechts.
      const head = await page.locator('.card--plot .plot-swim-acthead', { hasText: 'Layout-Akt' }).evaluate((el) => {
        const box = (n) => { const r = n.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
        const q = (sel) => [...el.querySelectorAll(sel)].filter(n => n.offsetParent);
        return { head: box(el), fold: box(q('.board-lane-fold')[0]), menus: q('.icon-btn').map(box), title: box(q('.plot-column-title')[0]) };
      });
      expect(head.menus).toHaveLength(1);
      expect(Math.abs(head.fold.l - head.head.l)).toBeLessThanOrEqual(1);
      expect(Math.abs(head.menus[0].r - head.head.r)).toBeLessThanOrEqual(1);
      for (const b of [head.title, head.menus[0]]) expect(Math.abs(mid(b) - mid(head.fold))).toBeLessThanOrEqual(1);
      // Die Chips haben eine eigene Zeile unter Name und Menü, nicht den Rest daneben.
      for (const c of m.chips) {
        expect(c.t).toBeGreaterThanOrEqual(Math.max(m.menu.b, m.name.b) - 1);
        expect(c.w).toBeGreaterThan(m.lane.w * 0.6);
      }
      // Der Name behält eine lesbare Breite, statt Buchstabe für Buchstabe zu brechen.
      expect(m.name.w).toBeGreaterThan(50);
    } finally {
      await page.evaluate(async (ids) => {
        await fetch(`/plot/threads/${ids.threadId}`, { method: 'DELETE' });
        await fetch(`/plot/acts/${ids.actId}`, { method: 'DELETE' });
      }, ids);
    }
  });
}
