// Suchkarte auf Handy-Breite: ein Treffer mit langem Titel, Kapitel, Stufen-
// Plakette und Daumen bleibt in der Karte — nichts ragt heraus, die Seite scrollt
// nicht seitlich. Der Titel steht auf eigener Zeile über die volle Breite, die
// Daumen rechts oben neben Art und Plakette. Dazu die Filterleiste: Sortierung und
// Buch-Umfang rücken linksbündig unter die Art-Chips.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const FEEDBACK = { task: 'search', modelKey: 'm', label: 0 };
const HITS = [
  { kind: 'research', entity_id: 16, chunk_ix: 3, title: 'Schulwegsicherheit: Wie Verkehrsberuhigungsmassnahmen Kindern im Alltag wirklich helfen', status: 'offen', snippet: 'Ein Ausschnitt aus dem Fundstück, der über mehrere Zeilen läuft und die passende Stelle zeigt.', feedback: FEEDBACK },
  { kind: 'page', entity_id: 1, chunk_ix: 0, title: 'Der Sonntagsspaziergang', chapter_id: 999999, chapter: 'Zweiter Teil: Donaudampfschifffahrtsgesellschaft und andere Erinnerungen', snippet: 'Kurz.', feedback: { ...FEEDBACK, label: 1 } },
  { kind: 'page', entity_id: 2, chunk_ix: 0, title: 'Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz', snippet: 'Kurz.', viaSummary: true, feedback: FEEDBACK },
];

for (const width of [320, 390]) {
  test(`Suchtreffer bleiben bei ${width}px in der Karte`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await bootApp(page);
    const bookId = await selectSeededBook(page);
    await page.route('**/search/semantic/status*', route => route.fulfill({
      json: { enabled: true, indexed: true, lastIndexedAt: '2026-02-01T00:00:00.000Z', staleCount: 0, byKind: [] },
    }));
    await page.route('**/search/semantic?*', route => route.fulfill({
      json: { hits: HITS.map(h => ({ ...h, book_id: bookId })), mode: 'semantic' },
    }));
    await page.evaluate(() => {
      window.Alpine.store('config').semanticSearchEnabled = true;
      window.__app.toggleSearchCard();
    });
    await page.locator('#search-card .search-mode-row button').nth(1).click();
    await page.locator('#search-card .search-q').fill('Schulweg');
    await expect(page.locator('.search-hit')).toHaveCount(HITS.length);
    await expect(page.locator('.search-hit .semantic-feedback button').first()).toBeVisible();
    if (process.env.SHOT) await page.locator('.search-results').screenshot({ path: `${process.env.SHOT}-${width}.png` });

    const g = await page.evaluate(() => {
      const box = el => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
      return {
        scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        hits: [...document.querySelectorAll('.search-hit')].map(hit => ({
          hit: box(hit),
          kind: box(hit.querySelector('.search-hit-kind')),
          title: box(hit.querySelector('.search-hit-title')),
          thumbs: box(hit.querySelector('.semantic-feedback')),
          all: [...hit.querySelectorAll('*')].filter(e => e.getClientRects().length).map(box),
        })),
      };
    });
    expect(g.scroll).toBeLessThanOrEqual(0);
    for (const h of g.hits) {
      for (const b of h.all) expect(b.r).toBeLessThanOrEqual(h.hit.r + 0.5);
      expect(h.title.t).toBeGreaterThanOrEqual(h.kind.b - 0.5);
      expect(h.title.l).toBeCloseTo(h.kind.l, 0);
      expect(h.thumbs.b).toBeLessThanOrEqual(h.title.t + 0.5);
      expect(h.hit.r - h.thumbs.r).toBeLessThan(16);
    }

    // Volltext-Modus: Filterleiste gestapelt, Umfang-Chip linksbündig.
    await page.locator('#search-card .search-mode-row button').first().click();
    const [pills, end] = await Promise.all([
      page.locator('#search-card .search-kind-pills').boundingBox(),
      page.locator('#search-card .search-filter-end').boundingBox(),
    ]);
    expect(end.y).toBeGreaterThanOrEqual(pills.y + pills.height);
    expect(end.x).toBeCloseTo(pills.x, 0);
  });
}
