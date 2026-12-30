// Ereignisse-Karte in der echten App: Ereignis bearbeiten (Inline-Formular aus
// partials/ereignisse-edit.html, PATCH /figures/zeitstrahl/:book_id/:event_id)
// und die Band-Auswahl, die einem Filterwechsel standhält. Gegen die echte App,
// weil das Formular per string-seitigem Include im x-for steht und Combobox,
// $editKeys und Band-Marker nur dort im echten Template-Baum zusammenkommen.
// Der Zeitstrahl kommt aus page.route — es gibt keine Route, die Ereignisse anlegt.
const { test, expect } = require('../e2e/_helpers/fixtures');

const _ev = (id, year, ereignis, extra = {}) => ({
  id, datum: String(year), datum_label: String(year), datum_year: year, datum_month: null, datum_day: null,
  datum_ende_year: null, datum_ende_month: null, datum_ende_day: null, story_tag: null,
  datum_unsicher: false, ereignis, typ: 'persoenlich', subtyp: 'umzug', bedeutung: '',
  storyline_id: null, manually_edited: false, sort_order: 0,
  kapitel: [], chapter_ids: [], seiten: [], page_ids: [], figuren: [], ...extra,
});

async function openCard(page, events) {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
  const state = { events, patches: [] };
  await page.route(new RegExp(`/figures/zeitstrahl/${bookId}(\\?.*)?$`), route =>
    route.fulfill({ json: { ereignisse: state.events, chronology: null } }));
  await page.route(new RegExp(`/figures/zeitstrahl/${bookId}/\\d+$`), async route => {
    const body = route.request().postDataJSON();
    const id = Number(route.request().url().split('/').pop());
    state.patches.push({ id, body });
    state.events = state.events.map(e => (e.id === id ? { ...e, ...body.fields, manually_edited: true } : e));
    await route.fulfill({ json: { ok: true, changed: Object.keys(body.fields) } });
  });
  await page.evaluate(() => window.__app.toggleEreignisseCard());
  await expect(page.locator('.card--ereignisse .gz-item')).toHaveCount(events.length);
  return state;
}

test('ereignisse: bearbeiten speichert per PATCH und zeigt «Manuell bearbeitet»', async ({ page }) => {
  const state = await openCard(page, [_ev(1, 1985, 'Anna zieht nach Bern'), _ev(2, 1990, 'Hochzeit')]);
  const row = page.locator('.card--ereignisse .gz-item[data-event-id="1"]');
  await row.locator('.gz-edit-btn').click();
  const form = row.locator('.gz-edit');
  await expect(form).toBeVisible();
  await expect(row.locator('.gz-content:not(.gz-edit)')).toBeHidden();
  await form.locator('#event-edit-1-ereignis').fill('Anna zieht nach Basel');
  await form.locator('#event-edit-1-ereignis').press('Control+s');
  await expect(form).toBeHidden();
  expect(state.patches).toEqual([{ id: 1, body: { fields: { ereignis: 'Anna zieht nach Basel' } } }]);
  await expect(row.locator('.gz-ereignis')).toHaveText('Anna zieht nach Basel');
  await expect(row.locator('.gz-manual-badge')).toBeVisible();
});

test('ereignisse: Esc verwirft, leerer Text beim Klick daneben speichert nichts', async ({ page }) => {
  const state = await openCard(page, [_ev(1, 1985, 'Anna zieht nach Bern'), _ev(2, 1990, 'Hochzeit')]);
  const row = page.locator('.card--ereignisse .gz-item[data-event-id="1"]');
  await row.locator('.gz-edit-btn').click();
  await row.locator('#event-edit-1-ereignis').fill('Weg damit');
  await row.locator('#event-edit-1-ereignis').press('Escape');
  await expect(row.locator('.gz-edit')).toBeHidden();
  await row.locator('.gz-edit-btn').click();
  await row.locator('#event-edit-1-ereignis').fill('');
  await page.locator('.card--ereignisse .card-title').click();
  await expect(row.locator('.gz-edit')).toBeHidden();
  expect(state.patches).toEqual([]);
  await expect(row.locator('.gz-ereignis')).toHaveText('Anna zieht nach Bern');
});

test('ereignisse: Auswahl in der Grafik folgt dem Ereignis, nicht der Listenposition', async ({ page }) => {
  await openCard(page, [_ev(1, 1985, 'Anna zieht nach Bern'), _ev(2, 1990, 'Hochzeit Anna'), _ev(3, 1995, 'Hochzeit Ben')]);
  const card = page.locator('.card--ereignisse');
  // Ein Klick zieht nur die Auswahl nach, die Grafik wird dabei nicht neu gezeichnet
  // (auch nicht im Kreis: Zeichnen und Markieren teilen sich den Memo-Speicher).
  await page.waitForTimeout(300);
  await card.locator('.gz-plot-track').evaluate((el) => {
    window.__neu = 0;
    new MutationObserver((m) => { window.__neu += m.length; }).observe(el, { childList: true });
  });
  // Anna (Listenposition 0) in der Grafik wählen …
  await card.locator('.gz-ev[data-ev-index="0"] .gz-ev-dot').click();
  await expect(card.locator('.gz-ev--selected')).toHaveAttribute('data-ev-index', '0');
  await expect(card.locator('.gz-item--selected')).toHaveAttribute('data-event-id', '1');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__neu)).toBe(0);
  // … dann so filtern, dass Anna herausfällt: Position 0 ist jetzt «Hochzeit
  // Anna», und deren Marker darf NICHT als gewählt leuchten.
  await card.locator('.filter-search-input').fill('Hochzeit');
  await expect(card.locator('.gz-item')).toHaveCount(2);
  await expect(card.locator('.gz-ev--selected')).toHaveCount(0);
  // Filter weg → Anna ist wieder gewählt.
  await card.locator('.filter-search-input').fill('');
  await expect(card.locator('.gz-ev--selected')).toHaveAttribute('data-ev-index', '0');
});

// Hover wie in den Katalog-Listen (.entity-row): dieselbe Tönung, derselbe
// Akzentstreifen — und keine Verschiebung, weil beides auf einem ::before liegt.
test('ereignisse: Überfahren tönt die Zeile wie die Katalog-Listen', async ({ page }) => {
  await openCard(page, [_ev(1, 1985, 'Anna zieht nach Bern'), _ev(2, 1990, 'Hochzeit')]);
  const rows = page.locator('.card--ereignisse .gz-item');
  const paint = (row) => row.locator('.gz-content').evaluate(el => {
    const cs = getComputedStyle(el, '::before');
    return { content: cs.content, bg: cs.backgroundColor, shadow: cs.boxShadow };
  });
  const hoverColor = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.background = 'var(--color-hover)';
    document.body.append(probe);
    const c = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return c;
  });
  await page.locator('.card--ereignisse .card-title').hover();
  expect((await paint(rows.nth(0))).content).toBe('none');
  const before = await rows.nth(1).boundingBox();
  await rows.nth(0).hover();
  const hovered = await paint(rows.nth(0));
  expect(hovered.bg).toBe(hoverColor);
  expect(hovered.shadow).toContain('inset');
  expect((await paint(rows.nth(1))).content).toBe('none');
  expect(await rows.nth(1).boundingBox()).toEqual(before);
});
