// Einzelfaelle aus «search-*», je Thema ein describe: zusammen in einer Datei, weil sie
// sich so einen App-Start teilen (_helpers/warm-app).
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test.describe('search-chapter-filter', () => {
  // Suchkarte: Kapitel-Filter in der echten Karte — Wahl schickt `chapters` in beiden
  // Modi, übersteht Neuladen, und ein Sprung aus der Palette sucht im ganzen Buch, ohne
  // den gemerkten Filter zu überschreiben. Die Filterung selbst testet
  // tests/integration/search-chapter-filter.test.js.

  test('Kapitel-Filter: gesendet, gemerkt, vom Palette-Sprung unberührt', async ({ page }) => {
    const calls = [];
    const answer = (mode) => (route) => {
      calls.push({ mode, chapters: new URL(route.request().url()).searchParams.get('chapters') });
      return route.fulfill({ json: { hits: [], fallback: false, more: false } });
    };
    await page.route(/\/search\?/, answer('fts'));
    await page.route(/\/search\/semantic\?/, answer('semantic'));
    const open = async () => {
      await page.evaluate(() => {
        window.Alpine.store('config').semanticSearchEnabled = true;
        return window.__app.toggleSearchCard();
      });
    };
    await bootApp(page);
    await selectSeededBook(page);
    await open();
    const card = page.locator('#search-card');
    const trigger = card.locator('.search-kapitel .combobox-trigger');
    const allLabel = await page.evaluate(() => window.__app.t('filter.allChapters'));
    await expect(trigger).toContainText(allLabel);
    await card.locator('.search-q').fill('Hafen');
    await expect.poll(() => calls.at(-1)).toEqual({ mode: 'fts', chapters: null });

    await trigger.click();
    const first = card.locator('.search-kapitel .combobox-option').first();
    const name = (await first.innerText()).trim();
    await first.click();
    await expect.poll(() => calls.at(-1)?.chapters).toMatch(/^\d+$/);
    const id = calls.at(-1).chapters;
    await expect(trigger).toContainText(name);
    await expect(card.getByText(await page.evaluate(() => window.__app.t('search.emptyChapters')))).toBeVisible();
    if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT + '-open.png' });
    await page.keyboard.press('Escape');

    await card.locator('.search-mode-row button').nth(1).click();
    await expect.poll(() => calls.at(-1)).toEqual({ mode: 'semantic', chapters: id });
    await card.locator('.search-mode-row button').first().click();
    if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT + '-set.png' });

    // Langer Kapitelname auf dem Handy: gekürzt, nichts ragt aus der Karte.
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 800 });
    const restore = await trigger.locator('.combobox-value').evaluate(el => {
      const before = el.textContent; el.textContent = 'I would finally book that dance class and never look back again '.repeat(3); return before;
    });
    const [tb, cb] = [await trigger.boundingBox(), await card.boundingBox()];
    expect(tb.x + tb.width).toBeLessThanOrEqual(cb.x + cb.width);
    expect(tb.height).toBeLessThan(40);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT + '-mobile.png' });
    await trigger.locator('.combobox-value').evaluate((el, t) => { el.textContent = t; }, restore);
    await page.setViewportSize(desktop);

    // Alle Bücher: kein Kapitel-Filter.
    await card.locator('.search-scope-toggle').click();
    await expect(trigger).toBeHidden();
    await expect.poll(() => calls.at(-1)).toEqual({ mode: 'fts', chapters: null });
    await card.locator('.search-scope-toggle').click();
    await expect.poll(() => calls.at(-1)).toEqual({ mode: 'fts', chapters: id });

    // Sprung aus der Palette: ganzes Buch; nach Schliessen und Öffnen wieder der Filter.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('search:query', { detail: { q: 'Leuchtturm' } })));
    await expect.poll(() => calls.at(-1)).toEqual({ mode: 'fts', chapters: null });
    await expect(trigger).toContainText(allLabel);
    await page.evaluate(() => { window.__app.showSearchCard = false; });
    await expect(trigger).toBeHidden();
    await page.evaluate(() => { window.__app.showSearchCard = true; });
    await expect(trigger).toContainText(name);
    await expect.poll(() => calls.at(-1)).toEqual({ mode: 'fts', chapters: id });

    // Neu laden: der Filter steht noch.
    await bootApp(page);
    await selectSeededBook(page);
    if (!(await card.isVisible())) await open();
    await expect(trigger).toContainText(name);

    // Zurück aufs ganze Buch.
    await card.locator('.search-q').fill('Hafen');
    await expect.poll(() => calls.at(-1)).toEqual({ mode: 'fts', chapters: id });
    await trigger.click();
    await card.locator('.search-kapitel .combobox-footer, .search-kapitel [class*="footer"]').first().click();
    await expect(trigger).toContainText(allLabel);
    await expect.poll(() => calls.at(-1)).toEqual({ mode: 'fts', chapters: null });
  });
});

test.describe('search-chapter-ref', () => {
  // Suchkarte, Volltext und sinngemäss: ein Abschnitts-Treffer nennt sein Kapitel als
  // Kapitel-Referenz; ihr Klick öffnet das Kapitel, nicht den Abschnitt.

  test('Kapitel-Referenz am Treffer öffnet das Kapitel', async ({ page }) => {
    await bootApp(page);
    const bookId = await selectSeededBook(page);
    const ch = await page.evaluate(() => {
      const c = window.Alpine.store('nav').tree.find(i => i.type === 'chapter' && !i.solo && i.pages?.length);
      return { id: c.id, name: c.name, page: c.pages[0].id };
    });
    const hit = { kind: 'page', entity_id: ch.page, nav_id: ch.page, book_id: bookId, title: 'Abschnitt', chapter_id: ch.id, chapter: ch.name, snippet: 'Kurz.' };
    await page.route('**/search?*', route => route.fulfill({ json: { hits: [hit], fallback: false, more: false } }));
    await page.route('**/search/semantic?*', route => route.fulfill({ json: { hits: [hit], mode: 'semantic' } }));
    await page.evaluate(() => {
      window.Alpine.store('config').semanticSearchEnabled = true;
      window.__app.toggleSearchCard();
      window.__opened = [];
      window.__app.openChapterById = (id) => { window.__opened.push(['kapitel', id]); };
      window.__app.gotoPageById = (id) => { window.__opened.push(['seite', id]); };
    });
    const card = page.locator('#search-card');
    const ref = card.locator('.search-hit .entity-ref--kapitel');
    await card.locator('.search-q').fill('Kurz');
    await expect(ref).toContainText(ch.name);
    await card.locator('.search-mode-row button').nth(1).click();
    await expect(ref).toContainText(ch.name);
    await expect(ref).toBeEnabled();
    if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT });
    await ref.click();
    expect(await page.evaluate(() => window.__opened)).toEqual([['kapitel', ch.id]]);
  });
});

test.describe('search-grouped-hits', () => {
  // Sinngemässe Suche: mehrere Stellen desselben Eintrags stehen in einer Karte —
  // Titel und Inhaltsangabe einmal, jede Stelle mit eigenem Klick und eigenen Daumen.

  const fb = (targetHash) => ({ task: 'search', modelKey: 'm', targetHash, label: 0 });
  const HITS = [
    { kind: 'research', entity_id: 28, chunk_ix: 2, title: 'Männerfreundschaft', status: 'in_arbeit', snippet: 'Jede dritte Person fühlt sich manchmal oder oft einsam.', feedback: fb('a') },
    { kind: 'page', entity_id: 1, chunk_ix: 0, title: 'Das unsoziale Leben', snippet: 'Er war unsichtbar.', inhalt: 'Samuel hat keine Freunde.', feedback: fb('b') },
    { kind: 'research', entity_id: 28, chunk_ix: 4, title: 'Männerfreundschaft', status: 'in_arbeit', snippet: 'Zwei Formen von Einsamkeit gebe es.', feedback: fb('c') },
    { kind: 'page', entity_id: 1, chunk_ix: 5, title: 'Das unsoziale Leben', snippet: 'Dort sass er allein.', inhalt: 'Samuel hat keine Freunde.', feedback: fb('d') },
    { kind: 'fact', entity_id: 9, chunk_ix: 0, title: 'Chatraum', snippet: 'Treffpunkt im Netz.', feedback: fb('e') },
  ];

  test('Stellen desselben Eintrags teilen eine Karte', async ({ page }) => {
    await bootApp(page);
    const bookId = await selectSeededBook(page);
    await page.route('**/search/semantic?*', route => route.fulfill({
      json: { hits: HITS.map(h => ({ ...h, book_id: bookId })), mode: 'semantic' },
    }));
    let rated = null;
    await page.route('**/semantic-learning', (route) => {
      rated = JSON.parse(route.request().postData());
      return route.fulfill({ json: { label: rated.label } });
    });
    let chosen = null;
    await page.route('**/search/chosen', (route) => {
      chosen = JSON.parse(route.request().postData());
      return route.fulfill({ status: 204, body: '' });
    });
    await page.evaluate(() => {
      window.Alpine.store('config').semanticSearchEnabled = true;
      window.__app.toggleSearchCard();
    });
    const card = page.locator('#search-card');
    await card.locator('.search-mode-row button').nth(1).click();
    await card.locator('.search-q').fill('Wie fühlt sich Einsamkeit an');

    const cards = card.locator('.search-hit');
    await expect(cards).toHaveCount(3);
    await expect(card.locator('.search-status--meta')).toHaveText(/5 (Stellen in 3 Einträgen|passages in 3 entries)/);
    const first = cards.nth(0);
    await expect(first.locator('.search-hit-title')).toHaveCount(1);
    await expect(first.locator('.search-hit-passage')).toHaveCount(2);
    await expect(first.locator('.semantic-feedback')).toHaveCount(2);
    await expect(cards.nth(1).locator('.search-hit-summary:visible')).toHaveCount(1);
    await expect(cards.nth(2).locator('.semantic-feedback')).toHaveCount(1);
    if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT });

    // Daumen gehört zur zweiten Stelle und öffnet den Treffer nicht.
    await first.locator('.search-hit-passage').nth(1).locator('.semantic-feedback button').first().click();
    await expect.poll(() => rated?.feedback?.targetHash).toBe('c');
    await expect(first.locator('.semantic-feedback button[aria-pressed="true"]')).toHaveCount(1);
    expect(chosen).toBeNull();

    // Klick auf die zweite Stelle: Rang aus der flachen Rangliste.
    await cards.nth(1).locator('.search-hit-passage').nth(1).click();
    await expect.poll(() => chosen).toMatchObject({ kind: 'page', id: 1, rank: 4, shown: 5 });
  });
});

test.describe('search-load-more', () => {
  // Suchkarte: Volltext-Treffer seitenweise. Der Server meldet `more`, wenn hinter
  // der geladenen Liste weitere Treffer liegen (lib/search.js#query holt eine Zeile
  // mehr); die Karte zeigt dann «50+» statt einer scheinbar vollständigen Zahl und
  // hängt mit «Mehr laden» die nächste Seite an (offset = geladene Treffer).
  //
  // Server-Seite (more-Flag, leere Folgeseite ohne Trigram-Fallback) testet
  // tests/unit/search-query.test.mjs; hier nur die Verdrahtung in der echten Karte,
  // darum mit abgefangenen /search-Antworten.

  function _hits(from, n) {
    return Array.from({ length: n }, (_, i) => ({
      kind: 'page', entity_id: 900000 + from + i, nav_id: 900000 + from + i, book_id: 1,
      title: `Treffer ${from + i}`, snippet: '', rank: -1,
    }));
  }

  test('Suchkarte: «50+» und «Mehr laden» hängen die nächste Seite an', async ({ page }) => {
    await bootApp(page);
    const offsets = [];
    await page.route(/\/search\?/, async (route) => {
      const url = new URL(route.request().url());
      const offset = Number(url.searchParams.get('offset') || 0);
      offsets.push(offset);
      const body = offset === 0
        ? { hits: _hits(0, 50), fallback: false, more: true }
        : { hits: _hits(offset, 3), fallback: false, more: false };
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });

    await page.evaluate(() => window.__app.toggleSearchCard());
    await page.locator('.search-q').fill('Anna');

    const hits = page.locator('.search-hit');
    await expect(hits).toHaveCount(50);
    const moreLabel = await page.evaluate(() => window.__app.t('search.results.countMore', { n: 50 }));
    await expect(page.locator('.search-status--meta')).toHaveText(moreLabel);

    const btn = page.locator('.search-more button');
    await expect(btn).toBeVisible();
    await btn.click();

    await expect(hits).toHaveCount(53);
    expect(offsets).toContain(50);
    await expect(btn).toBeHidden();
    const countLabel = await page.evaluate(() => window.__app.tn('search.results.count', 53));
    await expect(page.locator('.search-status--meta')).toHaveText(countLabel);
  });
});

test.describe('search-loading', () => {
  // Suchkarte: sichtbar «in Arbeit», solange eine Suche läuft.
  //   - Ohne bisherige Treffer steht das Lade-Skelett an der Stelle der Liste
  //     (x-skeleton, erscheint nach der gemeinsamen 150-ms-Frist).
  //   - Läuft eine neue Suche über alten Treffern, bleiben diese stehen, werden aber
  //     deutlich gedimmt (.search-results--stale, aria-busy) — sonst sähe die alte
  //     Liste wie das Ergebnis der neuen Anfrage aus. Kein Skelett darüber.
  //   - Mit der Antwort: Skelett weg, volle Deckkraft.
  // Gilt für Volltext und Sinngemäss (gleiches `loading`-Flag); hier mit abgefangenen,
  // absichtlich langsamen /search-Antworten.

  function _hits(prefix, n) {
    return Array.from({ length: n }, (_, i) => ({
      kind: 'page', entity_id: 910000 + i, nav_id: 910000 + i, book_id: 1,
      title: `${prefix} ${i}`, snippet: '', rank: -1,
    }));
  }

  test('Suchkarte: Skelett ohne Treffer, gedimmte alte Treffer bei neuer Suche', async ({ page }) => {
    await bootApp(page);
    let release = null;
    await page.route(/\/search\?/, async (route) => {
      const q = new URL(route.request().url()).searchParams.get('q');
      await new Promise((r) => { release = r; });
      await route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ hits: _hits(q, 3), fallback: false, more: false }) });
    });

    await page.evaluate(() => window.__app.toggleSearchCard());
    const card = page.locator('.search-results').locator('..');
    const skeleton = card.locator('.entity-skeleton');
    const list = page.locator('.search-results');

    await page.locator('.search-q').fill('Anna');
    await expect(skeleton).toBeVisible();
    await expect(skeleton.locator('.entity-skeleton-row')).toHaveCount(5);
    release();
    await expect(page.locator('.search-hit')).toHaveCount(3);
    await expect(skeleton).toBeHidden();
    await expect(list).not.toHaveClass(/search-results--stale/);

    await page.locator('.search-q').fill('Bruno');
    await expect(list).toHaveClass(/search-results--stale/);
    await expect(list).toHaveAttribute('aria-busy', 'true');
    await expect(skeleton).toBeHidden();
    // Nach der Frist tatsächlich gedimmt (Deckkraft unter 1), nicht nur die Klasse.
    await expect.poll(() => list.evaluate((el) => Number(getComputedStyle(el).opacity))).toBeLessThan(0.6);
    release();
    await expect(page.locator('.search-hit').first()).toContainText('Bruno');
    await expect(list).not.toHaveClass(/search-results--stale/);
    expect(await list.evaluate((el) => Number(getComputedStyle(el).opacity))).toBe(1);
  });

  // Eingabe unter 2 Zeichen gekürzt, während die Suche zum längeren Text noch
  // läuft: deren Antwort darf die Liste nicht mehr füllen.
  test('Suchkarte: verspätete Antwort nach Kürzen auf 1 Zeichen wird verworfen', async ({ page }) => {
    await bootApp(page);
    let release = null;
    await page.route(/\/search\?/, async (route) => {
      const q = new URL(route.request().url()).searchParams.get('q');
      await new Promise((r) => { release = r; });
      try {
        await route.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ hits: _hits(q, 3), fallback: false, more: false }) });
      } catch { /* Anfrage abgebrochen */ }
    });

    await page.evaluate(() => window.__app.toggleSearchCard());
    await page.locator('.search-q').fill('Anna');
    await expect.poll(() => release !== null).toBe(true);
    await page.locator('.search-q').fill('A');
    // Entprellung abwarten, damit runSearch mit dem kurzen Text gelaufen ist.
    await page.waitForTimeout(500);
    release();
    await page.waitForTimeout(300);
    await expect(page.locator('.search-hit')).toHaveCount(0);
    await expect(page.locator('.search-q')).toHaveValue('A');
  });
});

test.describe('search-semantic-entry', () => {
  // Von der Palette in die sinngemässe Suche: eine Frage bietet «… sinngemäss suchen» an,
  // Enter öffnet die Suchkarte im Modus «Sinngemäss» mit der Frage, und der Klick auf
  // einen Treffer landet mit Rang im Server-Log (POST /search/chosen).

  test('Palette-Frage → sinngemässe Suche → gewählter Treffer wird gemeldet', async ({ page }) => {
    await bootApp(page);
    const bookId = await selectSeededBook(page);
    let asked = null;
    await page.route('**/search/semantic?*', (route) => {
      asked = new URL(route.request().url()).searchParams;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        mode: 'semantic', notIndexed: false, hits: [
          { kind: 'fact', entity_id: 11, title: 'Kanban-Board', snippet: 'täglicher Termin', chunk_ix: 0 },
          { kind: 'fact', entity_id: 12, title: 'SBB', snippet: 'Werkstatt', chunk_ix: 0 },
        ],
      }) });
    });
    let chosen = null;
    await page.route('**/search/chosen', (route) => {
      chosen = JSON.parse(route.request().postData() || '{}');
      return route.fulfill({ status: 204, body: '' });
    });
    await page.evaluate(() => {
      window.Alpine.store('config').semanticSearchEnabled = true;
      window.dispatchEvent(new CustomEvent('palette:open'));
    });
    const input = page.locator('.palette-overlay input');
    await expect(input).toBeVisible();
    await input.fill('Wann ist das Daily von Stefan?');
    const row = page.locator('.palette-item--active');
    await expect(row).toContainText('Wann ist das Daily von Stefan?');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await input.press('Enter');

    const card = page.locator('#search-card');
    await expect(card.locator('.search-hit')).toHaveCount(2);
    await expect(card.locator('.search-q')).toHaveValue('Wann ist das Daily von Stefan?');
    expect(asked.get('q')).toBe('Wann ist das Daily von Stefan?');
    await card.locator('.search-hit').nth(1).click();
    await expect.poll(() => chosen).toMatchObject({
      q: 'Wann ist das Daily von Stefan?', mode: 'semantic', via: 'suche', kind: 'fact', id: 12, rank: 2, shown: 2,
    });
    expect(String(chosen.book_id)).toBe(String(bookId));
  });
});
