// Geo-Karte der Schauplätze gegen die ECHTE App (docs/geocode.md): Stapel,
// «nur Gemeinde»-Treffer, Neuzeichnen nach Katalog-Reload, Elternort-Vorschlag.
//
// Abgesichert:
//   * Drei Orte an derselben Stelle zeichnen EINEN Zahl-Pin (nicht drei
//     übereinander); Klick fächert auf, Klick in die leere Karte klappt zu.
//   * Ein Ort mit geo_fallback trägt den blassen Pin und sagt im Popup
//     «nur Gemeinde» statt «Verortet als».
//   * Ändert ein anderer Tab eine Position und lädt der Katalog neu, ziehen die
//     Marker nach (gleiche Orts-Menge → früher kein Neuzeichnen).
//   * Elternort-Vorschlag aus dem Namen übernehmen setzt `parent` am Server.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, openFold, selectSeededBook } = require('./_helpers/app');

const CARD = '.card--orte';
const RUN = 'stk' + String(Date.now()).slice(-6);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const OLTEN = { lat: 47.3496571, lng: 7.903787 };

test('geo-karte: Stapel, nur Gemeinde, Neuzeichnen nach Reload, Elternort-Vorschlag', async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org|\/tiles?\//, r => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  const ids = await page.evaluate(async ({ bookId, RUN, OLTEN }) => {
    await fetch(`/booksettings/${bookId}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orte_real: true, schauplatz_land: 'ch' }),
    });
    const post = async (body) => (await (await fetch(`/locations/${bookId}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })).json()).id;
    const stadt = await post({ name: `Olten ${RUN}`, typ: 'stadt' });
    const kirche = await post({ name: `Kirche Olten ${RUN}`, typ: 'gebaeude' });
    const garten = await post({ name: `Garten ${RUN}`, typ: 'gebaeude' });
    await fetch(`/locations/${bookId}/coords`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ patches: [
        { id: stadt, ...OLTEN },
        { id: kirche, ...OLTEN },
        // Wie ein KI-Treffer, der auf die Gemeinde ausweichen musste.
        { id: garten, ...OLTEN, geo: { query: 'Gartenweg, Olten', land: 'ch', fallback: 'Olten' } },
      ] }),
    });
    return { stadt, kirche, garten };
  }, { bookId, RUN, OLTEN });

  await page.evaluate((RUN) => {
    window.Alpine.store('catalogUi').orteFilters.suche = RUN;
    window.__app.toggleOrteCard();
  }, RUN);
  const card = page.locator(CARD);
  await expect(card).toBeVisible();
  await expect.poll(() => page.evaluate(() =>
    window.Alpine.$data(document.querySelector('.card--orte')).orteRealEnabled)).toBe(true);
  await page.evaluate(() => { window.Alpine.$data(document.querySelector('.card--orte')).viewMode = 'map'; });
  await expect(card.locator('.ort-map')).toBeVisible();

  // 1) Ein Zahl-Pin statt drei übereinanderliegender Standard-Pins.
  const stack = card.locator('.ort-marker-stack');
  const pins = card.locator('img.leaflet-marker-icon');
  await expect(stack).toHaveCount(1);
  await expect(stack).toHaveText('3');
  await expect(pins).toHaveCount(0);

  // 2) Auffächern: drei Pins an verschiedenen Bildschirmstellen, einer blass.
  await stack.click();
  await expect(pins).toHaveCount(3);
  await expect(card.locator('.ort-marker-stack--open')).toHaveCount(1);
  await expect(card.locator('img.leaflet-marker-icon.ort-marker--approx')).toHaveCount(1);
  const centers = await pins.evaluateAll(els => els.map(e => {
    const r = e.getBoundingClientRect();
    return `${Math.round(r.left)},${Math.round(r.top)}`;
  }));
  expect(new Set(centers).size).toBe(3);

  // 3) Liste: «nur Gemeinde», Popup nennt Gemeinde + Gesuchtes.
  const gartenRow = card.locator('.ort-map-locate-row', { hasText: `Garten ${RUN}` });
  await expect(gartenRow.locator('.ort-map-located--approx')).toBeVisible();
  await gartenRow.locator('.ort-map-locate-name').click();
  await expect(card.locator('.leaflet-popup .ort-popup__resolved--approx')).toContainText('Gartenweg, Olten');

  // 4) Klick in die leere Karte (Ecke) klappt zu.
  await page.keyboard.press('Escape');
  const box = await card.locator('.ort-map').boundingBox();
  await page.mouse.click(box.x + 20, box.y + box.height - 20);
  await expect(card.locator('.ort-marker-stack--open')).toHaveCount(0);
  await expect(pins).toHaveCount(0);

  // 5) Anderer Tab verschiebt die Kirche; Katalog lädt neu → Stapel schrumpft.
  await page.evaluate(async ({ bookId, id }) => {
    await fetch(`/locations/${bookId}/coords`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ patches: [{ id, lat: 47.36, lng: 7.95 }] }),
    });
    await window.__app.loadOrte(bookId);
  }, { bookId, id: ids.kirche });
  await expect(stack).toHaveText('2');
  await expect(pins).toHaveCount(1);

  // 6) Elternort-Vorschlag aus dem Namen: «Kirche Olten …» liegt in «Olten …».
  const parents = card.locator('.ort-map-parents');
  await expect(parents).toBeVisible();
  // Zugeklappt stehen keine Zeilen im DOM (150 davon bremsten das Öffnen der Karte).
  await expect(parents.locator('.ort-map-parent-row')).toHaveCount(0);
  await openFold(parents.locator('.collapsible-toggle'));
  const row = parents.locator('.ort-map-parent-row', { hasText: `Kirche Olten ${RUN}` });
  await expect(row).toContainText(`Olten ${RUN}`);
  await row.getByRole('button', { name: /^(Übernehmen|Accept)$/ }).click();
  await expect.poll(() => page.evaluate(async ({ bookId, id }) =>
    (await (await fetch(`/locations/${bookId}`)).json()).orte.find(o => o.id === id).parent, { bookId, id: ids.kirche }))
    .toBe(ids.stadt);
  await expect(row).toHaveCount(0);

  await page.evaluate(async ({ bookId, ids }) => {
    for (const id of Object.values(ids)) await fetch(`/locations/${bookId}/${id}`, { method: 'DELETE' });
    await fetch(`/booksettings/${bookId}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orte_real: false, schauplatz_land: null }),
    });
  }, { bookId, ids });
});
