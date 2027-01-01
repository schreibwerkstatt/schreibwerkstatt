// Stilles Nachladen (Tab-Rueckkehr) waehrend eine Karte gegriffen ist — gegen
// die ECHTE App, je einmal fuer Ideen-Board, Recherche-Status, Motiv-Baum und
// Plot-Werkstatt.
//
// Bringt das Nachladen eine fremde Aenderung mit, rendert x-for neu und die
// Sortables werden neu gebunden: beides bricht einen laufenden Zug ab. Darum
// wartet es, bis losgelassen und gespeichert ist (sortable-dnd.js#dragIdle).
// Zwei Zeitpunkte je Karte: zwischen Druecken und Zugbeginn (SortableJS startet
// erst nach 5 px) und mitten im Zug.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const PREFIX = 'E2E-Halt ';

// Gemeinsame Browser-Helfer; `request` wirft bei einem Fehlstatus, damit ein
// falscher Seed nicht als Drag-Fehler erscheint.
async function installHelpers(page) {
  await page.evaluate(() => {
    window.__req = async (url, method = 'GET', body) => {
      const r = await fetch(url, {
        method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
      });
      if (!r.ok) throw new Error(`${method} ${url}: ${r.status}`);
      return r.json().catch(() => null);
    };
  });
}

const BOARDS = [
  {
    name: 'ideen-board',
    root: '#ideen-board-card',
    load: 'loadBoard',
    api: '/ideen/board',
    open: (page, bookId) => page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId),
    seed: (page, bookId) => page.evaluate(async ({ bookId, prefix }) => {
      const tree = await window.__req(`/content/books/${bookId}/tree`);
      const pageId = tree.chapters.flatMap(c => c.pages || [])[0].id;
      const row = await window.__req('/ideen', 'POST', { book_id: bookId, page_id: pageId, content: `${prefix}Gezogen` });
      return { id: row.id, pageId, clean: [`/ideen/${row.id}`] };
    }, { bookId, prefix: PREFIX }),
    foreign: (page, bookId, s) => page.evaluate(async ({ bookId, s, prefix }) => {
      const row = await window.__req('/ideen', 'POST', { book_id: bookId, page_id: s.pageId, content: `${prefix}Fremd` });
      return { id: row.id, clean: [`/ideen/${row.id}`] };
    }, { bookId, s, prefix: PREFIX }),
    item: (id) => `[data-idee-card-id="${id}"]`,
    grip: '.idee-board-grip',
    target: () => '[data-idee-status-cell="in_arbeit"]',
    // Dieselbe Bahn: die Zielzelle liegt auf der Hoehe des Griffs.
    sameRow: true,
    dropped: (page, bookId, s) => page.evaluate(async ({ bookId, s }) => {
      const b = await window.__req(`/ideen/board?book_id=${bookId}`);
      return b.ideen.find(i => i.id === s.id)?.status === 'in_arbeit';
    }, { bookId, s }),
  },
  {
    name: 'recherche-status',
    root: '#recherche-card',
    load: 'loadRecherche',
    api: '/research?',
    open: async (page, bookId) => {
      await page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
      await page.locator('#recherche-card .entity-view-toggle .tabs-btn', { hasText: 'Status' }).click();
    },
    seed: (page, bookId) => page.evaluate(async ({ bookId, prefix }) => {
      const row = await window.__req('/research', 'POST', { book_id: bookId, kind: 'note', title: `${prefix}Gezogen` });
      return { id: row.id, clean: [`/research/${row.id}`] };
    }, { bookId, prefix: PREFIX }),
    foreign: (page, bookId) => page.evaluate(async ({ bookId, prefix }) => {
      const row = await window.__req('/research', 'POST', { book_id: bookId, kind: 'note', title: `${prefix}Fremd` });
      return { id: row.id, clean: [`/research/${row.id}`] };
    }, { bookId, prefix: PREFIX }),
    item: (id) => `[data-research-card-id="${id}"]`,
    grip: '.research-status-grip',
    target: () => '[data-research-status-cell="in_arbeit"]',
    dropped: (page, bookId, s) => page.evaluate(async ({ bookId, s }) => {
      const rows = await window.__req(`/research?book_id=${bookId}`);
      return rows.find(i => i.id === s.id)?.status === 'in_arbeit';
    }, { bookId, s }),
  },
  {
    name: 'motiv-baum',
    root: '.card--motiv',
    load: 'loadBoard',
    api: '/motifs?',
    open: async (page) => {
      await page.evaluate(() => window.__app.toggleMotivCard());
      await page.waitForFunction(() => {
        const el = document.querySelector('.card--motiv');
        const c = el && window.Alpine.$data(el);
        return c && !c.loading;
      });
      await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--motiv')).setMotivView('graph'));
    },
    seed: (page, bookId) => page.evaluate(async ({ bookId, prefix }) => {
      const from = await window.__req('/motifs/themes', 'POST', { book_id: bookId, name: `${prefix}Quelle` });
      const to = await window.__req('/motifs/themes', 'POST', { book_id: bookId, name: `${prefix}Ziel` });
      const m = await window.__req('/motifs', 'POST', { book_id: bookId, name: `${prefix}Gezogen`, theme_id: from.id });
      const n = await window.__req('/motifs', 'POST', { book_id: bookId, name: `${prefix}Nachbar`, theme_id: to.id });
      return {
        id: m.id, from: from.id, to: to.id,
        clean: [`/motifs/${m.id}`, `/motifs/${n.id}`, `/motifs/themes/${from.id}`, `/motifs/themes/${to.id}`],
      };
    }, { bookId, prefix: PREFIX }),
    // In die Quellgruppe: dort rendert x-for die Liste neu, aus der gezogen wird.
    foreign: (page, bookId, s) => page.evaluate(async ({ bookId, s, prefix }) => {
      const m = await window.__req('/motifs', 'POST', { book_id: bookId, name: `${prefix}Fremd`, theme_id: s.from });
      return { id: m.id, clean: [`/motifs/${m.id}`] };
    }, { bookId, s, prefix: PREFIX }),
    item: (id) => `.motiv-tree-motif[data-motif-id="${id}"]`,
    grip: '.motiv-motif-grip',
    target: (s) => `.motiv-tree-motifs[data-group="${s.to}"]`,
    // `invertSwap`: ueber der Mitte einer Zeile tauscht der Baum nicht, nur am Rand.
    aimY: 2,
    dropped: (page, bookId, s) => page.evaluate(async ({ bookId, s }) => {
      const d = await window.__req(`/motifs?book_id=${bookId}`);
      return d.motifs.find(i => i.id === s.id)?.theme_id === s.to;
    }, { bookId, s }),
  },
  {
    name: 'plot-werkstatt',
    root: '.card--plot',
    load: 'loadBoard',
    api: '/plot?',
    open: (page) => page.evaluate(() => window.__app.togglePlotCard()),
    seed: (page, bookId) => page.evaluate(async ({ bookId, prefix }) => {
      const from = await window.__req('/plot/acts', 'POST', { book_id: bookId, name: `${prefix}Quelle` });
      const to = await window.__req('/plot/acts', 'POST', { book_id: bookId, name: `${prefix}Ziel` });
      const b = await window.__req('/plot/beats', 'POST', { book_id: bookId, act_id: from.id, titel: `${prefix}Gezogen` });
      return { id: b.id, from: from.id, to: to.id, clean: [`/plot/beats/${b.id}`, `/plot/acts/${from.id}`, `/plot/acts/${to.id}`] };
    }, { bookId, prefix: PREFIX }),
    foreign: (page, bookId, s) => page.evaluate(async ({ bookId, s, prefix }) => {
      const b = await window.__req('/plot/beats', 'POST', { book_id: bookId, act_id: s.from, titel: `${prefix}Fremd` });
      return { id: b.id, clean: [`/plot/beats/${b.id}`] };
    }, { bookId, s, prefix: PREFIX }),
    item: (id) => `.plot-beat[data-beat-id="${id}"]`,
    grip: '.plot-beat-grip',
    target: (s) => `.plot-beats[data-act-id="${s.to}"]`,
    dropped: (page, bookId, s) => page.evaluate(async ({ bookId, s }) => {
      const d = await window.__req(`/plot?book_id=${bookId}`);
      return d.beats.find(i => i.id === s.id)?.act_id === s.to;
    }, { bookId, s }),
  },
];

for (const board of BOARDS) {
  for (const when of ['vor dem Zugbeginn', 'mitten im Zug']) {
    test(`${board.name}: stilles Nachladen ${when} wartet bis nach dem Loslassen`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await bootApp(page);
      const bookId = await selectSeededBook(page);
      await installHelpers(page);
      const seed = await board.seed(page, bookId);
      const clean = [...seed.clean];
      try {
        await board.open(page, bookId);
        const root = page.locator(board.root);
        const item = root.locator(board.item(seed.id));
        await expect(item).toBeVisible();
        await item.scrollIntoViewIfNeeded();
        // SortableJS bindet die Zellen nach dem Board-Load asynchron an.
        await page.waitForTimeout(400);

        // Fremde Aenderung + stilles Nachladen wie bei der Tab-Rueckkehr. Nicht
        // auf das Laden warten: es haelt ja bis zum Loslassen an.
        let foreign;
        const reload = async () => {
          foreign = await board.foreign(page, bookId, seed);
          clean.unshift(...foreign.clean);
          const answered = page.waitForResponse(r => r.url().includes(board.api) && r.request().method() === 'GET')
            .catch(() => null);
          await page.evaluate(({ sel, load }) => {
            window.Alpine.$data(document.querySelector(sel))[load]({ silent: true });
          }, { sel: board.root, load: board.load });
          // Plot laedt mitten im Zug gar nicht erst (`_pendingWake`).
          await Promise.race([answered, page.waitForTimeout(1500)]);
          await page.waitForTimeout(150);
          await expect(root.locator(board.item(foreign.id)), 'fremde Karte erscheint nicht unter dem Zeiger').toHaveCount(0);
        };

        const g = await item.locator(board.grip).boundingBox();
        const x = g.x + g.width / 2, y = g.y + g.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        if (when === 'vor dem Zugbeginn') await reload();
        await page.mouse.move(x + 8, y, { steps: 4 });
        const dragging = () => page.evaluate(() => !!window.Sortable?.active);
        await expect.poll(dragging, { message: 'Zug laeuft' }).toBe(true);
        if (when === 'mitten im Zug') await reload();
        expect(await dragging(), 'Zug laeuft nach dem Nachladen weiter').toBe(true);

        // Ziel erst jetzt messen: die Drop-Zonen sind aufgezogen.
        const lane = board.sameRow
          ? await page.evaluate(() => window.Sortable.active.el.dataset.ideeLane) : null;
        const target = root.locator(board.target(seed) + (lane == null ? '' : `[data-idee-lane="${lane}"]`));
        const t = await target.boundingBox();
        await page.mouse.move(t.x + t.width / 2, t.y + (board.aimY ?? Math.min(t.height / 2, 20)), { steps: 12 });
        // SortableJS sucht das Ziel im 50-ms-Takt, nicht bei jeder Bewegung.
        await expect(target.locator(board.item(seed.id)), 'Platzhalter im Ziel').toHaveCount(1);
        await page.mouse.up();

        await expect.poll(() => board.dropped(page, bookId, seed), { message: 'Ablegen gespeichert' }).toBe(true);
        // Das aufgeschobene Nachladen folgt von selbst.
        await expect(root.locator(board.item(foreign.id))).toHaveCount(1);
        await expect(target.locator(board.item(seed.id))).toHaveCount(1);
      } finally {
        await page.mouse.up();
        await page.evaluate(async (urls) => {
          for (const u of urls) await fetch(u, { method: 'DELETE' });
        }, clean).catch(() => {});
      }
    });
  }
}

// Griff ohne Zug: das Nachladen haengt nicht fest.
test('ideen-board: nur gedrueckt und losgelassen — das Nachladen folgt', async ({ page }) => {
  const board = BOARDS[0];
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await installHelpers(page);
  const seed = await board.seed(page, bookId);
  const clean = [...seed.clean];
  try {
    await board.open(page, bookId);
    const item = page.locator(board.root).locator(board.item(seed.id));
    await expect(item).toBeVisible();
    await page.waitForTimeout(400);
    await item.locator(board.grip).hover();
    await page.mouse.down();
    const foreign = await board.foreign(page, bookId, seed);
    clean.push(...foreign.clean);
    await page.evaluate((sel) => { window.Alpine.$data(document.querySelector(sel)).loadBoard({ silent: true }); }, board.root);
    await page.waitForTimeout(600);
    const other = page.locator(board.root).locator(board.item(foreign.id));
    await expect(other).toHaveCount(0);
    await page.mouse.up();
    await expect(other).toBeVisible();
  } finally {
    await page.mouse.up();
    await page.evaluate(async (urls) => {
      for (const u of urls) await fetch(u, { method: 'DELETE' });
    }, clean).catch(() => {});
  }
});

// Der Baum traegt die Reihenfolge der Bahnen: aendert er sich (Umsortieren in
// einem anderen Tab), bindet das Board seine Zellen neu.
test('ideen-board: umsortierter Baum ordnet die Bahnen erst nach dem Loslassen', async ({ page }) => {
  const board = BOARDS[0];
  await page.setViewportSize({ width: 1440, height: 900 });
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await installHelpers(page);
  // Der Baum wird unten nur im Browser umsortiert. Haben frühere Specs das Buch
  // geändert, zöge der leise Nachzug (tree/catchup.js) die Server-Reihenfolge zurück.
  await page.evaluate(() => { window.__app._catchUpTree = async () => {}; });
  const seed = await board.seed(page, bookId);
  const clean = [...seed.clean];
  try {
    // Zweite Bahn: eine Idee am letzten Abschnitt des Buchs.
    clean.push(...await page.evaluate(async ({ bookId, prefix }) => {
      const tree = await window.__req(`/content/books/${bookId}/tree`);
      const pageId = tree.chapters.flatMap(c => c.pages || []).at(-1).id;
      const row = await window.__req('/ideen', 'POST', { book_id: bookId, page_id: pageId, content: `${prefix}Andere Bahn` });
      return [`/ideen/${row.id}`];
    }, { bookId, prefix: PREFIX }));
    await board.open(page, bookId);
    const root = page.locator(board.root);
    const item = root.locator(board.item(seed.id));
    await expect(item).toBeVisible();
    await page.waitForTimeout(400);
    const lanes = () => page.evaluate((sel) => window.Alpine.$data(document.querySelector(sel)).lanes().map(l => l.lane.key), board.root);
    const before = await lanes();
    expect(before.length).toBeGreaterThan(1);

    const g = await item.locator(board.grip).boundingBox();
    const x = g.x + g.width / 2, y = g.y + g.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.evaluate(() => { const nav = window.Alpine.store('nav'); nav.tree = [...nav.tree].reverse(); });
    await page.waitForTimeout(300);
    expect(await lanes(), 'Bahnen stehen, solange gegriffen ist').toEqual(before);
    await page.mouse.move(x + 8, y, { steps: 4 });
    await expect.poll(() => page.evaluate(() => !!window.Sortable?.active), { message: 'Zug laeuft' }).toBe(true);
    await page.mouse.up();
    await expect.poll(lanes).not.toEqual(before);
  } finally {
    await page.mouse.up();
    await page.evaluate(async (urls) => {
      for (const u of urls) await fetch(u, { method: 'DELETE' });
    }, clean).catch(() => {});
  }
});
