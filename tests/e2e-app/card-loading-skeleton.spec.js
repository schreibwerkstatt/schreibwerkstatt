// Lade-Skelett beim Öffnen einer Karte gegen die ECHTE App
// (playwright.app.config.js; DESIGN.md „Skeleton-Loader").
//
// Aussage: solange der erste Fetch einer Karte hängt, zeigt sie das Skelett
// (`x-skeleton`, sichtbar über `cardLoading` aus setupCardLifecycle) — und
// NICHT den Leerzustand, dessen CTA bei Figuren eine teure Komplettanalyse
// anbietet. Erst nach der Antwort verschwindet das Skelett.
//
// Der Fetch wird per Route-Interception festgehalten, bis der Test ihn
// freigibt; nur so ist der Zwischenzustand im echten Template-Baum greifbar.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test.describe.configure({ mode: 'serial' });

// Hält passende Requests fest, bis `release()` gerufen wird.
async function holdRoute(page, pattern, body) {
  let release;
  const gate = new Promise((r) => { release = r; });
  await page.route(pattern, async (route) => {
    await gate;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return release;
}

test('Figuren: Skelett statt Leerzustand, solange der Katalog lädt', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  const release = await holdRoute(page, `**/figures/${bookId}`, {
    figuren: [{ id: 'fig_skel_1', name: 'Skelett-Probe', typ: 'hauptfigur', beziehungen: [], kapitel: [], eigenschaften: [] }],
  });
  await page.evaluate(() => { window.Alpine.store('catalog').figuren = []; });

  await page.evaluate(() => { window.__app.toggleFiguresCard(); });
  const card = page.locator('.card--figuren');
  const skeleton = card.locator('.entity-skeleton');

  await expect(skeleton).toBeVisible({ timeout: 10000 });
  await expect(skeleton.locator('.entity-skeleton-row')).toHaveCount(6);
  await expect(card.locator('.card-empty:visible')).toHaveCount(0);

  release();
  await expect(skeleton).toBeHidden({ timeout: 10000 });
  await expect(card.locator('.card-empty:visible')).toHaveCount(0);
  await expect(card).toContainText('Skelett-Probe');
});

test('Kapitel-Bewertung: Skelett-Kacheln, solange das Dashboard lädt', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  const chapterId = await page.evaluate(() =>
    window.Alpine.store('nav').tree.find(i => i.type === 'chapter' && !i.solo && (i.pages || []).length)?.id);
  expect(chapterId, 'Seed-Buch braucht ein Kapitel mit Abschnitten').toBeTruthy();

  const release = await holdRoute(page, `**/history/style-stats/${bookId}`, null);

  await page.evaluate((id) => {
    window.__app.kapitelReviewChapterId = String(id);
    return window.__app.toggleKapitelReviewCard();
  }, chapterId);

  const dash = page.locator('.card--kapitel .kapitel-dashboard');
  await expect(dash).toBeVisible({ timeout: 20000 });
  await expect(dash.locator('.skeleton-tile')).toHaveCount(3);
  // Ohne geladene Historie kein „Noch nicht bewertet"-Aufruf.
  await expect(dash.locator('.overview-tile--cta')).toHaveCount(0);

  release();
  await expect(dash.locator('.skeleton-tile:visible')).toHaveCount(0, { timeout: 10000 });
});

// Listen-Karten ohne eigenes Fetch-Flag: Skelett und Leerzustand hängen nur an
// `cardLoading`. Der Katalog wird geleert, damit die Karte wirklich leer startet.
const LIST_CARDS = [
  { name: 'Szenen', card: '.card--szenen', toggle: 'toggleSzenenCard', route: (id) => `**/figures/scenes/${id}`, body: { szenen: [] }, clear: 'szenen' },
  { name: 'Songs', card: '.card--songs', toggle: 'toggleSongsCard', route: (id) => `**/songs/${id}`, body: { songs: [] }, clear: 'songs' },
  { name: 'Welt-Fakten', card: '.card--weltfakten', toggle: 'toggleWorldFactsCard', route: (id) => `**/world-facts/${id}`, body: { fakten: [] } },
  { name: 'Kontinuität', card: '.card--kontinuitaet', toggle: 'toggleKontinuitaetCard', route: (id) => `**/jobs/kontinuitaet/${id}`, body: null },
];

// Ein Boot für alle vier: jede Karte öffnet hier zum ersten Mal, ihr erster
// Fetch hängt an einer eigenen Route — die Karten berühren sich nicht.
test('Listen-Karten: Skelett statt Leerzustand, solange die Liste lädt', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  for (const c of LIST_CARDS) {
    await test.step(c.name, async () => {
      await page.evaluate(() => window.__app._closeOtherMainCards?.(null));
      const pattern = c.route(bookId);
      const release = await holdRoute(page, pattern, c.body);
      if (c.clear) await page.evaluate((k) => { window.Alpine.store('catalog')[k] = []; }, c.clear);

      await page.evaluate((t) => { window.__app[t](); }, c.toggle);
      const card = page.locator(c.card);
      const skeleton = card.locator('.entity-skeleton');

      await expect(skeleton).toBeVisible({ timeout: 10000 });
      await expect(card.locator('.card-empty:visible')).toHaveCount(0);

      release();
      await expect(skeleton).toBeHidden({ timeout: 10000 });
      // Nach der (leeren) Antwort steht der Leerzustand.
      await expect(card.locator('.card-empty:visible')).toHaveCount(1);
      await page.unroute(pattern);
    });
  }
});

// Schulwege (Spalte «Schulzeit») und Alters-Index (Werte) kommen nach dem Katalog:
// stünde die Tabelle vorher da, verteilten sich ihre Spalten vor den Augen neu.
test('Figuren «Alter» und Lebenslauf: Inhalt erst, wenn alle Antworten da sind', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const done = await holdRoute(page, `**/figures/${bookId}`, {
    figuren: [{ id: 'fig_skel_1', name: 'Skelett-Probe', typ: 'hauptfigur', geburtstag: '1980', beziehungen: [], kapitel: [], eigenschaften: [], lebensereignisse: [{ datum: '1999', jahr: 1999, ereignis: 'Lehre', typ: 'persoenlich' }] }],
  });
  done();
  const releaseAlter = await holdRoute(page, `**/figures/${bookId}/alter`, { figuren: [], geburten: { fig_skel_1: { y: 1980, quelle: 'steckbrief' } }, scan: null });
  const releaseSchule = await holdRoute(page, `**/figures/${bookId}/schulwege`, { schulsystem: null, wege: {}, geburten: {} });

  await page.evaluate(() => { window.__app.toggleFiguresCard(); });
  await page.locator('.card--figuren .tabs-btn[data-tab="alter"]').click();
  const tab = page.locator('.card--figuren .figur-alter');
  const skeleton = tab.locator('.entity-skeleton');
  await expect(skeleton).toBeVisible();
  releaseAlter();
  await page.waitForFunction(() => window.Alpine.$data(document.querySelector('.card--figuren')).figurenAlterData);
  await expect(skeleton).toBeVisible();
  await expect(tab.locator('table')).toHaveCount(0);
  await expect(tab.locator('.card-hint:visible')).toHaveCount(1); // nur die Einleitung
  releaseSchule();
  await expect(tab.locator('table')).toContainText('Skelett-Probe');
  await expect(skeleton).toBeHidden();
  await expect(tab.locator('.card-hint:visible')).toHaveCount(2); // dazu «noch keine Analyse»

  await page.locator('.card--figuren .tabs-btn[data-tab="lebenslauf"]').click();
  await expect(page.locator('.figur-cv-table thead')).toContainText('Skelett-Probe');
});

// x-if rendert den Inhalt sofort, x-show blendet ein Bild später aus: die Tabelle
// stünde sonst ein Bild lang unter dem Skelett und spränge danach hoch.
test('Meine Bücher: Tabelle springt nicht, wenn das Skelett weicht', async ({ page }) => {
  await bootApp(page);
  await page.evaluate(() => {
    window.__shifts = [];
    window.__shiftObs = new PerformanceObserver((l) => {
      for (const e of l.getEntries()) for (const x of e.sources) {
        if (x.node?.closest?.('.card--mybooks')) window.__shifts.push([x.previousRect.top, x.currentRect.top]);
      }
    });
    window.__shiftObs.observe({ type: 'layout-shift' });
    location.hash = '#meine-buecher';
  });
  await expect(page.locator('.mybooks-table')).toBeVisible();
  await page.waitForTimeout(300);
  const spruenge = await page.evaluate(() => { window.__shiftObs.disconnect(); return window.__shifts; });
  expect(spruenge.filter(([von, nach]) => Math.abs(von - nach) > 20)).toEqual([]);
});

test('Wortschatz: Skelett statt «noch keine Analyse», solange der Index lädt', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const release = await holdRoute(page, `**/lexicon/${bookId}`, { stats: null });
  await page.evaluate(() => { window.__app.toggleWortschatzCard(); });
  const card = page.locator('.card--wortschatz');
  await expect(card.locator('.entity-skeleton')).toBeVisible();
  await expect(card.locator('.muted-msg--spaced:visible')).toHaveCount(0);
  release();
  await expect(card.locator('.entity-skeleton')).toBeHidden();
  await expect(card.locator('.muted-msg--spaced:visible')).toHaveCount(1);
});

// Schnelle Ladevorgänge (localhost, Cache) sollen kein Skelett aufblitzen
// lassen: die Platzhalter blenden erst nach ~150 ms ein. Der Platz steht ab
// dem ersten Frame (kein Layout-Sprung), nur unsichtbar.
test('Skelett: erst nach kurzer Ladezeit sichtbar, Platz von Anfang an', async ({ page }) => {
  await bootApp(page);
  const r = await page.evaluate(async () => {
    const host = document.createElement('div');
    host.innerHTML = '<div x-data x-skeleton="3"></div><div class="overview-grid" x-data><div x-skeleton.tiles="2"></div></div>';
    document.getElementById('main-content').prepend(host);
    window.Alpine.initTree(host);
    const row = host.querySelector('.entity-skeleton-row');
    const tile = host.querySelector('.skeleton-tile');
    const op = (el) => Number(getComputedStyle(el).opacity);
    await new Promise(res => requestAnimationFrame(() => res()));
    const early = { row: op(row), tile: op(tile), h: row.getBoundingClientRect().height };
    await new Promise(res => setTimeout(res, 500));
    const late = { row: op(row), tile: op(tile) };
    host.remove();
    return { early, late };
  });
  expect(r.early.row).toBe(0);
  expect(r.early.tile).toBe(0);
  expect(r.early.h).toBeGreaterThan(0);
  expect(r.late.row).toBeGreaterThan(0);
  expect(r.late.tile).toBeGreaterThan(0);
});
