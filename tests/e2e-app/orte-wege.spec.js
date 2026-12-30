// Schauplatz-Karte: Wege zwischen Liste, Tabelle und Geo-Karte gegen die ECHTE App
// (docs/schauplaetze.md). Der Katalog ist gemockt: ein Volllauf der Analyse, der alle
// loc_ids neu vergibt, lässt sich nur so in der offenen Karte nachstellen.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, openFold, selectSeededBook } = require('./_helpers/app');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const ort = (row, id, name, x = {}) => ({ row_id: row, id, name, typ: 'gebaeude', kapitel: [], figuren: [], aliases: [], manual_fields: [], ...x });

const setView = (page, view) => page.evaluate((v) => {
  window.Alpine.$data(document.querySelector('.card--orte')).viewMode = v;
}, view);
const cardState = (page, key) => page.evaluate((k) => window.Alpine.$data(document.querySelector('.card--orte'))[k], key);

/** Karte mit gemocktem Katalog öffnen; `st.orte` ist veränderbar, `st.writes` sammelt Schreibanfragen. */
async function openCard(page, orte, { real = false } = {}) {
  await page.route(/tile\.openstreetmap\.org|\/tiles?\//, r => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const st = { orte, writes: [], onWrite: null, bookId };
  const write = (r) => {
    const req = r.request();
    st.writes.push({ method: req.method(), path: new URL(req.url()).pathname, body: req.postDataJSON() });
    st.onWrite?.();
    return r.fulfill({ json: { ok: true, changed: true, id: 'man_77' } });
  };
  await page.route(`**/locations/${bookId}`, r => (r.request().method() === 'GET'
    ? r.fulfill({ json: { orte: st.orte, updated_at: '2026-10-01T10:00:00Z' } }) : write(r)));
  await page.route(`**/locations/${bookId}/**`, write);
  if (real) {
    await page.route(`**/booksettings/${bookId}`, async (r) => {
      const res = await r.fetch();
      await r.fulfill({ json: { ...await res.json(), orte_real: true, schauplatz_land: 'ch' } });
    });
  }
  await page.evaluate(() => window.__app.toggleOrteCard());
  const card = page.locator('.card--orte');
  await expect(card.locator('.ort-list .entity-row').first()).toBeVisible();
  if (real) await expect.poll(() => cardState(page, 'orteRealEnabled')).toBe(true);
  st.reload = () => page.evaluate(b => window.__app.loadOrte(b), bookId);
  return { card, st };
}

test('schauplätze: Bearbeiten aus der Tabelle öffnet das Formular in der Liste', async ({ page }) => {
  const { card } = await openCard(page, [ort(1, 'ort_1', 'Haus'), ort(2, 'ort_2', 'Turm')]);
  await setView(page, 'grid');
  await card.locator('tbody tr', { hasText: 'Turm' }).click({ button: 'right' });
  await page.locator('.context-menu:visible').getByRole('menuitem', { name: /^(Bearbeiten|Edit)$/ }).click();
  await expect(card.locator('.ort-edit:visible')).toHaveCount(1);
  await expect(card.locator('.ort-edit input[type="text"]').first()).toHaveValue('Turm');
  await card.locator('.ort-edit input[type="text"]').first().press('Escape');
  await expect(card.locator('.ort-edit')).toHaveCount(0);

  // Der Name in der Tabelle ist derselbe Weg.
  await setView(page, 'grid');
  await card.locator('tbody .entity-row-title-btn', { hasText: 'Haus' }).click();
  await expect(card.locator('.ort-edit:visible input[type="text"]').first()).toHaveValue('Haus');
});

test('schauplätze: «Platzieren» im Popup startet den Modus, ein Reiterwechsel beendet ihn', async ({ page }) => {
  const { card } = await openCard(page, [ort(1, 'ort_1', 'Haus', { lat: 47, lng: 8 })], { real: true });
  await setView(page, 'map');
  await card.locator('.ort-map-locate-name').first().click();
  await card.locator('.leaflet-popup [data-place-ort]').click();
  await expect.poll(() => cardState(page, 'placingOrtId')).toBe('ort_1');
  await setView(page, 'list');
  await expect.poll(() => cardState(page, 'placingOrtId')).toBeNull();
});

test('schauplätze: offenes Formular folgt seinem Ort nach einer neuen Nummerierung', async ({ page }) => {
  const { card, st } = await openCard(page, [ort(1, 'ort_1', 'Haus'), ort(2, 'ort_2', 'Turm')]);
  await card.locator('.entity-row-title-btn', { hasText: 'Haus' }).click();
  await card.locator('.ort-edit textarea').fill('Beschreibung vom Haus');
  st.orte = [ort(2, 'ort_1', 'Turm'), ort(1, 'ort_2', 'Haus')];
  await st.reload();
  const host = card.locator('.ort-list > div', { has: page.locator('.ort-edit') });
  await expect(host.locator('.entity-row')).toHaveAttribute('data-ortid', 'ort_2');
  await expect(card.locator('.ort-edit textarea')).toHaveValue('Beschreibung vom Haus');
  await card.locator('.ort-edit-actions button.primary').click();
  await expect.poll(() => st.writes.length).toBe(1);
  expect(st.writes[0].path).toMatch(/\/ort_2$/);
  expect(st.writes[0].body).toMatchObject({ beschreibung: 'Beschreibung vom Haus', expect_id: 1 });

  // Ist der Ort ganz weg, schliesst das Formular und die Karte sagt es.
  await expect(card.locator('.ort-edit')).toHaveCount(0);
  await card.locator('.entity-row-title-btn', { hasText: 'Haus' }).click();
  await expect(card.locator('.ort-edit')).toHaveCount(1);
  st.orte = [ort(2, 'ort_1', 'Turm')];
  await st.reload();
  await expect(card.locator('.ort-edit')).toHaveCount(0);
  await expect(card.locator('.status-banner--warn')).toBeVisible();
});

test('schauplätze: neu Angelegtes bleibt trotz Filter sichtbar, gleicher Name warnt', async ({ page }) => {
  const { card, st } = await openCard(page, [ort(1, 'ort_1', 'Haus'), ort(2, 'ort_2', 'Turm')]);
  await card.locator('.filter-search-input').fill('Haus');
  await expect(card.locator('.ort-list .entity-row')).toHaveCount(1);
  await card.locator('.card-actions button').first().click();
  const name = card.locator('.ort-edit-panel input[type="text"]').first();
  await name.fill('turm');
  const twin = card.locator('.ort-edit-panel .card-form-field-note .entity-ref');
  await expect(twin).toContainText('Turm');
  await name.fill('Neubau');
  await expect(twin).toHaveCount(0);

  // Weiterer Name als Schlagwort (Enter übernimmt es).
  await card.locator('.ort-edit-panel .tag-input input').fill('Rohbau');
  await page.keyboard.press('Enter');
  st.onWrite = () => { st.orte = [...st.orte, ort(3, 'man_77', 'Neubau', { manually_created: true, aliases: ['Rohbau'] })]; };
  await card.locator('.ort-edit-panel button.primary').click();
  await expect(card.locator('.entity-row[data-ortid="man_77"]')).toHaveClass(/entity-row--selected/);
  await expect(card.locator('.entity-detail:visible')).toContainText('Rohbau');
  expect(st.writes[0].body).toMatchObject({ name: 'Neubau', aliases: ['Rohbau'] });
});

test('schauplätze: Aufräum-Filter, Unterort-Name und Präsenz über alle Kapitel', async ({ page }) => {
  const { card, st } = await openCard(page, [ort(1, 'ort_1', 'Haus')]);
  const chapters = await page.evaluate(() => [...window.__app._chapterIdOrderMap.keys()]);
  st.orte = [
    ort(1, 'ort_1', 'Haus', { kapitel: [{ chapter_id: chapters[0], name: 'x', haeufigkeit: 1 }] }),
    ort(2, 'ort_2', 'Küche', { parent: 'ort_1', manually_edited: true }),
    ort(3, 'ort_3', 'Turm'),
  ];
  await st.reload();
  await expect(card.locator('.ort-list .entity-row')).toHaveCount(3);
  await expect(card.locator('.ort-list-item--child .entity-row-title-btn')).toBeVisible();

  const chip = card.locator('.filter-chip', { hasText: /Von mir geändert|Changed by me/ });
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(card.locator('.ort-list .entity-row')).toHaveCount(1);
  await chip.click();
  await card.locator('.filter-chip', { hasText: /Ohne übergeordneten|parent/i }).click();
  await expect(card.locator('.ort-list .entity-row')).toHaveCount(2);

  await card.locator('.entity-row[data-ortid="ort_1"] .row-expand').click();
  await expect(card.locator('.ort-presence-cell:visible')).toHaveCount(chapters.length);
});

test('schauplätze: Elternort-Vorschlag in der Liste verwerfen gilt über eine neue Nummerierung hinweg', async ({ page }) => {
  const { card, st } = await openCard(page, [
    ort(1, 'ort_1', 'Hotel Krone'), ort(2, 'ort_2', 'Kellerbar im Hotel Krone', { typ: 'raum' }),
    ort(3, 'ort_3', 'Zimmer im Hotel Krone', { typ: 'raum' }),
  ]);
  const parents = card.locator('.ort-list-parents .ort-map-parents');
  await openFold(parents.locator('.collapsible-toggle'));
  await expect(parents.locator('.ort-map-parent-row')).toHaveCount(2);
  await parents.locator('.ort-map-parent-row', { hasText: 'Kellerbar' }).getByRole('button', { name: /^(Verwerfen|Dismiss|Discard)$/ }).click();
  await expect(parents.locator('.ort-map-parent-row')).toHaveCount(1);

  st.orte = [ort(3, 'ort_1', 'Zimmer im Hotel Krone', { typ: 'raum' }), ort(2, 'ort_2', 'Kellerbar im Hotel Krone', { typ: 'raum' }), ort(1, 'ort_3', 'Hotel Krone')];
  await st.reload();
  await expect(parents.locator('.ort-map-parent-row')).toHaveCount(1);
  await expect(parents.locator('.ort-map-parent-row')).toContainText('Zimmer');
  await parents.getByRole('button', { name: /^(Übernehmen|Accept)$/ }).click();
  await expect.poll(() => st.writes.length).toBe(1);
  expect(st.writes[0]).toMatchObject({ body: { parent: 'ort_3', expect_id: 3, expect_parent: 1 } });
  expect(st.writes[0].path).toMatch(/\/ort_1$/);
});

// Direktlink auf die Karte: der Container bleibt versteckt, bis der Katalog da ist.
// Gemessen wird erst danach — mit Grösse 0 passen Ausschnitt, Kacheln und Zoom-Anker nicht.
test('schauplätze: Geo-Karte misst sich erst, wenn der Katalog geladen ist', async ({ page }) => {
  const { card, st } = await openCard(page, [ort(1, 'ort_1', 'Haus', { lat: 47, lng: 8 }), ort(2, 'ort_2', 'Turm', { lat: 47.1, lng: 8.2 })], { real: true });
  await page.evaluate(async () => {
    await (await import('/js/lazy-libs.js')).loadLeaflet();
    await window.__app.resetView({ force: true });
    window.Alpine.store('catalog').orte = [];
  });
  let release;
  const gate = new Promise((r) => { release = r; });
  await page.route(`**/locations/${st.bookId}`, async (r) => { await gate; await r.fulfill({ json: { orte: st.orte, updated_at: '2026-10-02T10:00:00Z' } }); });
  await page.evaluate((b) => { location.hash = `#book/${b}/orte/map`; }, st.bookId);
  await expect.poll(() => cardState(page, 'viewMode')).toBe('map');
  await expect.poll(() => cardState(page, 'orteRealEnabled')).toBe(true);
  await page.waitForTimeout(700); // Katalog lässt auf sich warten
  release();
  await expect(card.locator('img.leaflet-marker-icon')).toHaveCount(2);
  const [size, real, inView] = await page.evaluate(() => {
    const map = window.Alpine.$data(document.querySelector('.card--orte'))._map;
    return [map.getSize().x, map.getContainer().clientWidth, map.getBounds().contains([47, 8]) && map.getBounds().contains([47.1, 8.2])];
  });
  expect(real).toBeGreaterThan(0);
  expect(size).toBe(real);
  expect(inView).toBe(true);
});
