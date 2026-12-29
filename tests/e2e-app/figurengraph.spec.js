// Figurengraph (Kapitel-Swimlane) gegen die ECHTE App (vis-network, volles CSS):
// Kopfzeile trägt die Kapitel-Labels ohne zweite Nummer, das Netz passt sich
// beim ersten Zeichnen ein, Klick in die Kopfzeile setzt den Kapitel-Filter,
// der Filter blendet Unbeteiligte ab und stellt beim Zurücksetzen die
// gezeichneten Farben wieder her. Die Layout-Rechnung selbst steht in
// tests/unit/graph-layout.test.mjs.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp } = require('./_helpers/app');

const CARD = '.card--figuren';

test('figurengraph: Kopfzeile, Einpassen, Kapitel-Filter', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await bootApp(page);
  const { bookId, chapters } = await page.evaluate(() => {
    const nav = window.Alpine.store('nav');
    const ids = [...new Set((nav.pages || []).map(p => p.chapter_id).filter(id => id != null))];
    return { bookId: nav.books[0].id, chapters: ids };
  });
  test.skip(chapters.length < 2, 'Testbuch braucht zwei Kapitel');
  const [k1, k2] = chapters;
  const fig = (id, typ, kapIds, beziehungen = []) => ({
    id, name: id, typ, kapitel: kapIds.map(c => ({ chapter_id: c, haeufigkeit: 2 })),
    eigenschaften: [], beziehungen,
  });
  const FIGUREN = [
    fig('fgr_a', 'hauptfigur', [k1, k2], [{ figur_id: 'fgr_b', typ: 'freund' }, { figur_id: 'fgr_c', typ: 'feind' }]),
    fig('fgr_b', 'nebenfigur', [k1]),
    fig('fgr_c', 'antagonist', [k2]),
  ];
  const before = await page.evaluate(async ({ id, add }) => {
    const existing = (await (await fetch(`/figures/${id}`)).json())?.figuren || [];
    await fetch(`/figures/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ figuren: [...existing, ...add] }),
    });
    return existing;
  }, { id: bookId, add: FIGUREN });

  try {
    // Kopfzeilen-Texte mitschneiden: fillText auf dem Graph-Canvas.
    await page.evaluate(() => {
      window.__graphTexts = [];
      const orig = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) {
        if (this.canvas.closest?.('#figuren-graph')) window.__graphTexts.push(String(text));
        return orig.call(this, text, ...rest);
      };
    });
    await page.evaluate((id) => { location.hash = `#book/${id}/figuren/figur`; }, bookId);
    await expect(page.locator(`${CARD} #figuren-graph canvas`)).toBeVisible();
    // Explizites Einpassen nach dem Neuaufbau zählen (graph-kit/viewport.js
    // setzt Skala und Mittelpunkt über moveTo).
    await page.evaluate(() => {
      window.__fitCalls = 0;
      const orig = window.vis.Network.prototype.moveTo;
      window.vis.Network.prototype.moveTo = function (...a) { window.__fitCalls++; return orig.apply(this, a); };
    });
    // Kapitel-Vorkommen sind ein abgeleiteter Index (figure_appearances), der
    // Katalog-PUT schreibt sie nicht — für den Test direkt in den Katalog legen.
    await page.evaluate(({ kap }) => {
      const store = window.Alpine.store('catalog');
      store.figuren = store.figuren.map(f => (kap[f.id] ? { ...f, kapitel: kap[f.id] } : f));
    }, { kap: Object.fromEntries(FIGUREN.map(f => [f.id, f.kapitel])) });
    await expect.poll(() => page.evaluate((sel) => window.Alpine.$data(document.querySelector(sel))
      .figurenKapitelOptionen().length, CARD)).toBeGreaterThan(1);
    await page.evaluate(() => { window.__graphTexts = []; });
    await page.evaluate((sel) => window.Alpine.$data(document.querySelector(sel))._figurenNetwork.redraw(), CARD);

    // Einpassen beim ersten Zeichnen: der Neuaufbau passt ein, und die
    // drei Testfiguren liegen im Bild.
    await expect.poll(() => page.evaluate(() => window.__fitCalls)).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate((sel) => {
      const c = window.Alpine.$data(document.querySelector(sel));
      const net = c._figurenNetwork;
      const box = document.querySelector(`${sel} #figuren-graph`).getBoundingClientRect();
      const pos = net.getPositions(['fgr_a', 'fgr_b', 'fgr_c']);
      return Object.values(pos).every(p => {
        const d = net.canvasToDOM(p);
        return d.x >= 0 && d.x <= box.width && d.y >= 0 && d.y <= box.height;
      });
    }, CARD)).toBe(true);

    // Kopfzeile: Label so, wie es die Kapitel-Optionen liefern — ohne
    // vorangestellten Achsen-Index («1. 3. Titel»).
    const labels = await page.evaluate((sel) => window.Alpine.$data(document.querySelector(sel))
      .figurenKapitelOptionen().map(o => o.label), CARD);
    await expect.poll(() => page.evaluate(() => window.__graphTexts.length)).toBeGreaterThan(0);
    const texts = await page.evaluate(() => window.__graphTexts);
    expect(texts).toContain(labels[0]);
    expect(texts.some(t => labels.some(l => t !== l && new RegExp(`^\\d+\\.\\s`).test(t.slice(0, t.length - l.length)) && t.endsWith(l)))).toBe(false);

    // Steuerung liegt in der Ecke der Zeichenfläche; Kopfzeile und Figuren
    // stehen nach dem Einpassen darunter, keine Trennlinie am Kapitel-Filter.
    const lage = await page.evaluate((sel) => {
      const r = (q) => document.querySelector(`${sel} ${q}`).getBoundingClientRect();
      const g = r('#figuren-graph'), k = r('.graph-controls');
      const net = window.Alpine.$data(document.querySelector(sel))._figurenNetwork;
      return {
        links: k.left - g.left, oben: k.top - g.top, unten: k.bottom - g.top,
        knoten: Math.min(...['fgr_a', 'fgr_b', 'fgr_c'].map(id => {
          const b = net.getBoundingBox(id);
          return net.canvasToDOM({ x: b.left, y: b.top }).y;
        })),
        linie: getComputedStyle(document.querySelector(`${sel} .figuren-graph-toolbar .filter-bar`)).borderBottomWidth,
      };
    }, CARD);
    expect(lage.links).toBeGreaterThan(0);
    expect(lage.links).toBeLessThan(12);
    expect(lage.oben).toBeGreaterThan(0);
    expect(lage.oben).toBeLessThan(12);
    expect(lage.unten).toBeLessThanOrEqual(46);
    expect(lage.knoten).toBeGreaterThan(lage.unten + 15);
    expect(lage.linie).toBe('0px');

    // Knöpfe wirken: Vergrössern ändert die Skala, Einpassen stellt sie wieder her.
    const scale = () => page.evaluate((sel) => window.Alpine.$data(document.querySelector(sel))._figurenNetwork.getScale(), CARD);
    await page.waitForTimeout(300); // Einpass-Animation
    const s0 = await scale();
    const knoepfe = page.locator(`${CARD} .graph-controls button`);
    await expect(knoepfe).toHaveCount(4);
    await knoepfe.nth(0).click();
    await expect.poll(scale).toBeCloseTo(s0 * 1.3, 2);
    await knoepfe.nth(2).click();
    await expect.poll(scale).toBeCloseTo(s0, 2);
    await page.waitForTimeout(300);
    if (process.env.FIGURENGRAPH_SHOT) await page.locator(CARD).screenshot({ path: process.env.FIGURENGRAPH_SHOT });

    // Klick in die Kopfzeile über der ersten Spalte → Filter auf dieses Kapitel.
    const hit = await page.evaluate((sel) => {
      const c = window.Alpine.$data(document.querySelector(sel));
      const box = document.querySelector(`${sel} #figuren-graph`).getBoundingClientRect();
      const d = c._figurenNetwork.canvasToDOM({ x: 0, y: 0 });
      return { x: box.left + d.x, y: box.top + 52, first: c.figurenKapitelOptionen()[0].value };
    }, CARD);
    const colorOf = (id) => page.evaluate(({ sel, id }) => {
      const n = window.Alpine.$data(document.querySelector(sel))._figurenNodes.get(id);
      return n.color.background;
    }, { sel: CARD, id });
    const vorher = await colorOf('fgr_c');
    await page.mouse.click(hit.x, hit.y);
    await expect.poll(() => page.evaluate((sel) => String(window.Alpine.$data(document.querySelector(sel))
      ._figurenKapitelFilter()), CARD)).toBe(String(hit.first));

    // fgr_c steht nur in Kapitel 2 → abgeblendet; die Kante a–c ebenfalls.
    if (String(hit.first) === String(k1)) {
      await expect.poll(() => colorOf('fgr_c')).not.toBe(vorher);
    }

    // Zurücksetzen: Knoten und Kanten tragen wieder die gezeichneten Farben.
    await page.evaluate((sel) => window.Alpine.$data(document.querySelector(sel))._figurenGraphSetKapitel(null), CARD);
    const restored = await page.evaluate((sel) => {
      const c = window.Alpine.$data(document.querySelector(sel));
      const nodesOk = c._figurenNodes.get().every(n => JSON.stringify(n.color) === JSON.stringify(n.restoreColor));
      const edgesOk = c._figurenEdges.get().every(e => JSON.stringify(e.color) === JSON.stringify(e.restoreColor));
      return { nodesOk, edgesOk };
    }, CARD);
    expect(restored).toEqual({ nodesOk: true, edgesOk: true });
    expect(errors).toEqual([]);
  } finally {
    await page.evaluate(async ({ id, before }) => {
      await fetch(`/figures/${id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ figuren: before, allow_empty: true }),
      });
    }, { id: bookId, before });
  }
});
