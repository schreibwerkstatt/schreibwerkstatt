// Ereignisse-Karte in der echten App: Zeitgrafik (Figurenspuren, Erlebt gegen
// erzählt, Jahres-Filter mit Chip in der Filterleiste), «Bearbeitung verwerfen»/«Löschen» im
// Aktionsmenü nur bei gepflegten Ereignissen, Chronologie-Umschalter und das
// aus einer Altersangabe gerechnete Jahr. Der Zeitstrahl kommt aus page.route.
const { test, expect } = require('./_helpers/warm-app');

const _ev = (id, year, ereignis, extra = {}) => ({
  id, datum: String(year ?? ''), datum_label: String(year ?? ''), datum_year: year, datum_month: null, datum_day: null,
  datum_ende_year: null, datum_ende_month: null, datum_ende_day: null, story_tag: null,
  datum_unsicher: false, ereignis, typ: 'persoenlich', subtyp: 'wendepunkt', bedeutung: '',
  storyline_id: null, manually_edited: false, sort_order: 0,
  kapitel: [], chapter_ids: [], seiten: [], page_ids: [], figuren: [], ...extra,
});

async function openCard(page, payload) {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
  const state = { payload, calls: [] };
  await page.route(new RegExp(`/figures/zeitstrahl/${bookId}(\\?.*)?$`), route => route.fulfill({ json: state.payload }));
  await page.route(new RegExp(`/figures/zeitstrahl/${bookId}/\\d+(/reset)?$`), async route => {
    const url = route.request().url();
    const id = Number(url.replace(/\/reset$/, '').split('/').pop());
    const method = route.request().method();
    state.calls.push(`${method} ${id}${url.endsWith('/reset') ? ' reset' : ''}`);
    if (method === 'DELETE') state.payload.ereignisse = state.payload.ereignisse.filter(e => e.id !== id);
    else state.payload.ereignisse = state.payload.ereignisse.map(e => (e.id === id ? { ...e, manually_edited: false } : e));
    await route.fulfill({ json: { ok: true } });
  });
  await page.evaluate(() => window.__app.toggleEreignisseCard());
  await expect(page.locator('.card--ereignisse .gz-item').first()).toBeVisible();
  return state;
}

test('ereignisse: Figurenspuren zeigen jedes Ereignis, Jahreszahl schränkt ein', async ({ page }) => {
  const f = (...n) => n.map(x => ({ id: x, name: x }));
  const events = [_ev(1, 1950, 'Früh', { figuren: f('Anna') })];
  let id = 2;
  for (let i = 0; i < 20; i++) events.push(_ev(id++, 1999, `Neunundneunzig ${i}`, { figuren: f('Anna', 'Ben') }));
  events.push(_ev(id++, 2005, 'Spät', { datum_unsicher: true }));
  events.push(_ev(id++, null, 'Ohne Datum', { datum_label: 'unbekannt', figuren: f('Ben') }));
  await openCard(page, { ereignisse: events, chronology: null });
  const card = page.locator('.card--ereignisse');
  await expect(card.locator('.gz-ev')).toHaveCount(23);
  await expect(card.locator('.gz-plot-label')).toHaveText(['übrige', 'Anna', 'Ben']);
  await expect(card.locator('.gz-ev-link')).toHaveCount(20);
  await expect(card.locator('.gz-ev--unsicher')).toHaveCount(1);
  // Zeile und Beschriftung stehen auf gleicher Höhe, kein Punkt liegt ausserhalb.
  const geo = await card.evaluate(el => {
    const mid = (n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; };
    const track = el.querySelector('.gz-plot-track').getBoundingClientRect();
    const dots = [...el.querySelectorAll('.gz-ev-dot')].map(d => d.getBoundingClientRect());
    return {
      dy: Math.abs(mid(el.querySelectorAll('.gz-plot-label')[1]) - mid(el.querySelector('.gz-ev[data-ev-index="0"] .gz-ev-dot'))),
      out: dots.filter(r => r.left < track.left || r.right > track.right || r.bottom > track.bottom).length,
    };
  });
  expect(geo.dy).toBeLessThan(2);
  expect(geo.out).toBe(0);

  await card.locator('.gz-plot-head', { hasText: '1999' }).click();
  const chip = card.locator('.filter-bar .chip');
  await expect(chip.locator('.chip-text')).toHaveText('1999');
  await expect(card.locator('.gz-item')).toHaveCount(20);
  await expect(card.locator('.gz-ev')).toHaveCount(20);
  await chip.locator('.chip-remove').click();
  await expect(card.locator('.gz-item')).toHaveCount(23);

  // Esc leert die Suche, auch solange das verzögerte x-model den Text noch nicht kennt.
  const search = card.locator('.filter-search-input');
  await search.fill('Früh');
  await expect(card.locator('.gz-item')).toHaveCount(1);
  await search.pressSequentially('x');
  await search.press('Escape');
  await page.waitForTimeout(300); // Verzögerung des x-model abwarten
  await expect(search).toHaveValue('');
  await expect(card.locator('.gz-item')).toHaveCount(23);

  // Undatiertes lässt sich von der Liste aus in der Grafik zeigen.
  await card.locator(`.gz-item[data-event-id="${id - 1}"] .gz-datum`).click();
  await expect(card.locator('.gz-ev--selected')).toHaveAttribute('data-ev-index', '22');

  // Kennt der Katalog die Auftritte, stehen die Figuren unter dem Kapitel des ersten.
  const namen = await page.evaluate(() => {
    const ids = [...window.__app._chapterIdOrderMap.keys()].slice(0, 2);
    window.Alpine.store('catalog').figuren = [
      { id: 'Anna', name: 'Anna', kapitel: [{ chapter_id: ids[1], haeufigkeit: 1 }] },
      { id: 'Ben', name: 'Ben', kapitel: [...ids].reverse().map(chapter_id => ({ chapter_id, haeufigkeit: 1 })) },
    ];
    return ids.map(id => window.__app._kapitelLabel(id));
  });
  expect(namen).toHaveLength(2);
  await expect(card.locator('.gz-plot-label')).toHaveText(['übrige', namen[0], 'Ben', namen[1], 'Anna']);
});

test('ereignisse: Ansicht «Ereigniszeit und Textstellen», Zoom und Pfeiltasten', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').pages?.length);
  const pages = await page.evaluate(() => window.Alpine.store('nav').pages.map(p => ({ id: p.id, name: p.name, c: p.chapter_id })));
  const at = (...ps) => ({ page_ids: ps.map(p => p.id), seiten: ps.map(p => p.name) });
  const first = pages[0], last = pages.at(-1);
  await openCard(page, {
    ereignisse: [_ev(1, 1990, 'Anfang', at(first)), _ev(2, 1995, 'Zweimal erzählt', at(first, last)), _ev(3, 2000, 'Schluss', at(last)), _ev(4, 2001, 'Ohne Stelle')],
    chronology: null,
  });
  const card = page.locator('.card--ereignisse');
  await card.getByRole('tab', { name: 'Ereigniszeit und Textstellen' }).click();
  await expect(card.locator('.gz-ev')).toHaveCount(3);
  await expect(card.locator('.gz-ev[data-ev-index="1"] .gz-ev-dot')).toHaveCount(2);
  await expect(card.getByText('1 Ereignis ohne Textstelle fehlt in dieser Ansicht')).toBeVisible();
  const top = (i) => card.locator(`.gz-ev[data-ev-index="${i}"] .gz-ev-dot`).first().evaluate(el => el.getBoundingClientRect().top);
  expect(await top(2)).toBeLessThan(await top(0));

  // Zoom: das gewählte Ereignis bleibt im Bild.
  await card.locator('.gz-ev[data-ev-index="2"] .gz-ev-dot').click();
  const scroll = card.locator('.gz-plot-scroll');
  await card.getByRole('button', { name: 'Vergrössern' }).click();
  await expect.poll(() => scroll.evaluate(el => el.scrollWidth - el.clientWidth)).toBeGreaterThan(200);
  await expect.poll(() => scroll.evaluate(el => {
    const a = el.getBoundingClientRect(), r = el.querySelector('.gz-ev--selected .gz-ev-dot').getBoundingClientRect();
    return r.left >= a.left && r.right <= a.right;
  })).toBe(true);
  await card.getByRole('button', { name: 'Zoom zurücksetzen' }).click();

  // Ein Klick zieht nur die Auswahl nach: dieselben Knoten, der Fokus bleibt.
  await card.locator('.gz-ev[data-ev-index="0"]').evaluate(el => { el.__alt = true; });
  await card.locator('.gz-ev[data-ev-index="2"] .gz-ev-dot').click();
  expect(await card.locator('.gz-ev[data-ev-index="0"]').evaluate(el => el.__alt)).toBe(true);
  await expect(card.locator('.gz-ev--selected')).toHaveAttribute('data-ev-index', '2');

  // Ein Tab-Stopp für die ganze Grafik, Pfeile gehen weiter.
  await expect(card.locator('.gz-ev[tabindex="0"]')).toHaveCount(1);
  await card.locator('.gz-ev[data-ev-index="2"]').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(card.locator('.gz-ev[data-ev-index="1"]')).toBeFocused();

  // Die Ansicht bleibt über einen Neustart gemerkt.
  await page.reload();
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  if (!await card.isVisible()) await page.evaluate(() => window.__app.toggleEreignisseCard());
  await expect(card.getByRole('tab', { name: 'Ereigniszeit und Textstellen' })).toHaveAttribute('aria-selected', 'true');
});

test('ereignisse: Verwerfen/Löschen nur bei gepflegten Ereignissen', async ({ page }) => {
  const state = await openCard(page, {
    ereignisse: [_ev(1, 1985, 'KI-Ereignis'), _ev(2, 1990, 'Gepflegt', { manually_edited: true })],
    chronology: null,
  });
  const card = page.locator('.card--ereignisse');
  const menu = page.locator('.context-menu[x-ref="actionMenu"]').last();

  await card.locator('.gz-item[data-event-id="1"]').click({ button: 'right' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Bearbeitung verwerfen' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await card.locator('.gz-item[data-event-id="2"]').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Bearbeitung verwerfen' }).click();
  await page.locator('#app-confirm-dialog').getByRole('button', { name: 'Bearbeitung verwerfen' }).click();
  await expect(card.locator('.gz-item[data-event-id="2"] .gz-manual-badge')).toHaveCount(0);
  expect(state.calls).toEqual(['POST 2 reset']);
});

test('ereignisse: Altersangabe und Chronologie-Umschalter', async ({ page }) => {
  const chap = { chapter_id: 1, name: 'Eins', minYear: 1990, maxYear: 1990 };
  await openCard(page, {
    ereignisse: [
      _ev(1, 1990, 'Sicher'),
      _ev(2, 1999, 'Erster Kuss', { datum_label: 'mit 13', datum_unsicher: true, datum_aus_alter: true }),
    ],
    chronology: { minYear: 1990, maxYear: 1990, endYear: 1990, chapters: [chap] },
    chronologyEstimated: { minYear: 1990, maxYear: 1999, endYear: 1999, chapters: [{ ...chap, maxYear: 1999 }] },
  });
  const card = page.locator('.card--ereignisse');
  await expect(card.locator('.gz-item[data-event-id="2"] .gz-datum')).toHaveText('ca. 1999 (mit 13)');
  const total = card.locator('.gz-chronology-total-value');
  await expect(total).toHaveText('1990');
  await card.locator('.gz-chronology-estimated [role="switch"]').click();
  await expect(total).toHaveText(/1990\s*–\s*1999/);
});

test('ereignisse: Ansicht und gewähltes Ereignis stehen zusammen in der Adresse, Zurück geht schrittweise', async ({ page }) => {
  await openCard(page, { ereignisse: [_ev(1, 1985, 'Anna zieht nach Bern'), _ev(2, 1990, 'Hochzeit Anna')], chronology: null });
  const card = page.locator('.card--ereignisse');
  const hash = () => page.evaluate(() => location.hash.split('/').slice(2).join('/'));
  await card.locator('.gz-ev[data-ev-index="0"] .gz-ev-dot').click();
  await expect.poll(hash).toBe('ereignis/1');
  await card.getByRole('tab', { name: 'Ereigniszeit und Textstellen' }).click();
  await expect.poll(hash).toBe('ereignis/1/erzaehlt');
  await page.goBack();
  await expect(card.getByRole('tab', { name: 'Figurenspuren' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(hash).toBe('ereignis/1');
  await expect(card.locator('.gz-item--selected')).toHaveAttribute('data-event-id', '1');
  await page.goForward();
  await expect(card.getByRole('tab', { name: 'Ereigniszeit und Textstellen' })).toHaveAttribute('aria-selected', 'true');
  await expect(card.locator('.gz-item--selected')).toHaveAttribute('data-event-id', '1');
});

test('ereignisse: Tastatur bleibt auf der Jahreszahl; «Im Zeitstrahl zeigen» ohne Textstelle wechselt zu den Spuren', async ({ page }) => {
  const f = [{ id: 'Anna', name: 'Anna' }];
  await openCard(page, { ereignisse: [_ev(1, 1998, 'Eins', { figuren: f }), _ev(2, 2004, 'Zwei', { figuren: f })], chronology: null });
  const card = page.locator('.card--ereignisse');
  const year = card.locator('.gz-plot-head[data-year="2004"]');
  await year.focus();
  await page.keyboard.press('Enter');
  await expect(card.locator('.gz-ev')).toHaveCount(1);
  await expect(year).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card.locator('.gz-ev')).toHaveCount(2);
  await card.locator('.tabs-btn[data-tab="erzaehlt"]').click();
  await expect(card.locator('.gz-ev')).toHaveCount(0);
  await card.locator('.gz-item .gz-datum').first().click();
  await expect(card.locator('.gz-plot--spuren .gz-ev--selected')).toHaveCount(1);
});

test('ereignisse: dichte Punkte treffen in beiden Ansichten das eigene Ereignis und lassen die Grafik stehen', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').pages?.length);
  const pages = await page.evaluate(() => window.Alpine.store('nav').pages || []);
  const f = [{ id: 1, name: 'Anna' }, { id: 2, name: 'Ben' }];
  const events = Array.from({ length: 400 }, (_, i) => {
    const p = pages[i % pages.length];
    return _ev(i + 1, 1999, `Gespräch ${i + 1}`, {
      datum_month: (i % 12) + 1, figuren: f,
      page_ids: p ? [p.id] : [], seiten: p ? [p.name] : [], chapter_ids: p?.chapter_id != null ? [p.chapter_id] : [],
    });
  });
  await openCard(page, { ereignisse: events, chronology: null });
  const card = page.locator('.card--ereignisse');
  const size = page.viewportSize();
  for (const view of ['spuren', 'erzaehlt']) {
    await card.locator(`.tabs-btn[data-tab="${view}"]`).click();
    await expect(card.locator('.gz-ev')).toHaveCount(400);
    const dot = card.locator('.gz-ev[data-ev-index="0"] .gz-ev-dot').first();
    await dot.scrollIntoViewIfNeeded();
    const beforeY = await page.evaluate(() => window.scrollY);
    await dot.click();
    await expect(card.locator('.gz-ev--selected')).toHaveAttribute('data-ev-index', '0');
    await expect(card.locator('.gz-item--selected')).toHaveAttribute('data-event-id', '1');
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - beforeY)).toBeLessThan(100);
    await card.getByRole('button', { name: 'In Liste zeigen' }).click();
    await expect(card.locator('.gz-item--selected')).toBeInViewport();
  }

  // Breiteres Fenster → «erzählt» wird neu gezeichnet und dabei niedriger: der
  // ResizeObserver darf sich nicht im selben Frame selbst wecken («ResizeObserver loop …»).
  await page.evaluate(() => {
    window.__roLoops = [];
    window.addEventListener('error', (e) => { if (/ResizeObserver loop/.test(e.message || '')) window.__roLoops.push(e.message); });
  });
  const height = () => card.locator('.gz-plot-scroll').evaluate(el => el.clientHeight);
  const before = await height();
  // Die Höhe springt in Stufen und hängt auch an den Textlängen im Seed-Buch, in das andere
  // Specs des Shards schreiben: die erste Breite nehmen, bei der sie sinkt.
  let lower = false;
  for (const width of [1600, 1800, 2200, 2500]) {
    await page.setViewportSize({ width, height: 720 });
    lower = await expect.poll(height, { timeout: 2000 }).toBeLessThan(before).then(() => true, () => false);
    if (lower) break;
  }
  expect(lower, 'Voraussetzung: andere Breite, andere Höhe').toBe(true);
  await page.setViewportSize(size);
  await expect.poll(height).toBe(before);
  expect(await page.evaluate(() => window.__roLoops)).toEqual([]);
});

test('ereignisse: Zoom bei wenigen Ereignissen zeigt keine leere Fläche', async ({ page }) => {
  await openCard(page, { ereignisse: [_ev(1, 1999, 'Eins'), _ev(2, 2000, 'Zwei')], chronology: null });
  const card = page.locator('.card--ereignisse');
  await card.locator('.tabs-btn[data-tab="spuren"]').click();
  await card.getByRole('button', { name: 'Vergrössern' }).click();
  await expect.poll(() => card.locator('.gz-ev-dot').evaluateAll(dots => {
    const scroller = document.querySelector('.gz-plot-scroll').getBoundingClientRect();
    return dots.every(d => {
      const r = d.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      return cx >= scroller.left && cx <= scroller.right;
    });
  })).toBe(true);
});

test('ereignisse: Neuzeichnen der Grafik stellt den Fokus auf demselben Ereignis wieder her', async ({ page }) => {
  await openCard(page, { ereignisse: [_ev(1, 1999, 'Eins'), _ev(2, 2000, 'Zwei')], chronology: null });
  const card = page.locator('.card--ereignisse');
  const target = card.locator('.gz-ev[data-ev-index="1"]');
  await target.focus();
  await expect(target).toBeFocused();
  await page.evaluate(() => {
    const card = document.querySelector('.card--ereignisse');
    const data = window.Alpine.$data(card);
    data._grafikPx = (data._grafikPx || 800) + 16;
  });
  await expect.poll(() => page.evaluate(() => document.activeElement?.dataset?.evIndex)).toBe('1');
});

test('ereignisse: Ereigniszeit und Textstellen benennt Erwähnungen offen und schaltet auf volle Zeitachse', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').pages?.length);
  const pageList = await page.evaluate(() => window.Alpine.store('nav').pages.map(p => ({ id: p.id, name: p.name })));
  const firstPage = pageList[0], lastPage = pageList.at(-1);
  const early = [1970, 1971, 1972, 1973, 1974].map((y, i) => _ev(i + 1, y, `Früh ${y}`, {
    datum_month: i + 1, page_ids: [firstPage.id], seiten: [firstPage.name],
  }));
  const main = Array.from({ length: 95 }, (_, i) => _ev(100 + i, 2020, `Haupt ${i}`, {
    datum_month: 8, page_ids: [lastPage.id], seiten: [lastPage.name],
  }));
  await openCard(page, { ereignisse: [...early, ...main], chronology: null });
  const card = page.locator('.card--ereignisse');
  await card.getByRole('tab', { name: 'Ereigniszeit und Textstellen' }).click();
  await expect(card.locator('.gz-grafik')).toContainText('Erwähnungen');
  await expect(card.locator('.gz-plot-label', { hasText: 'vor 2020' })).toBeVisible();
  await card.getByRole('button', { name: 'Volle Zeitachse anzeigen' }).click();
  await expect(card.locator('.gz-plot-label', { hasText: 'vor 2020' })).toHaveCount(0);
  await expect(card.locator('.gz-plot-label', { hasText: '1970' }).first()).toBeVisible();
  await card.getByRole('button', { name: 'Haupthandlung einpassen' }).click();
  await expect(card.locator('.gz-plot-label', { hasText: 'vor 2020' })).toBeVisible();
});
