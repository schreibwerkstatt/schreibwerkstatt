// Browser-Zurück/Vorwärts in den Katalog-Karten (Figuren, Orte, Songs, Szenen,
// Ereignisse) gegen die echte App: jede geöffnete Zeile ist ein eigener Schritt
// im Verlauf, Listenfilter überleben Zurück, ein Link auf einen fehlenden Eintrag
// sagt das. Gegenstück zu section-history.spec.js (Abschnitte).
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const KINDS = [
  { view: 'figur', list: 'figuren', card: '.card--figuren', sel: 'selectedFigurId', attr: 'data-figid', filters: 'figurenFilters',
    url: (b) => new RegExp(`/figures/${b}(\\?.*)?$`), ids: ['fig_h1', 'fig_h2'],
    body: (ids) => ({ figuren: ids.map(id => ({ id, name: `Verlauf ${id}`, typ: 'hauptfigur', beziehungen: [], kapitel: [], eigenschaften: [] })) }) },
  { view: 'ort', list: 'orte', card: '.card--orte', sel: 'selectedOrtId', attr: 'data-ortid', filters: 'orteFilters',
    url: (b) => new RegExp(`/locations/${b}(\\?.*)?$`), ids: ['ort_h1', 'ort_h2'],
    body: (ids) => ({ orte: ids.map(id => ({ id, name: `Verlauf ${id}`, typ: 'stadt', figuren: [], kapitel: [] })) }) },
  { view: 'song', list: 'songs', card: '.card--songs', sel: 'selectedSongId', attr: 'data-song-id', filters: 'songsFilters',
    url: (b) => new RegExp(`/songs/${b}(\\?.*)?$`), ids: ['song_h1', 'song_h2'],
    body: (ids) => ({ songs: ids.map(id => ({ id, titel: `Verlauf ${id}`, interpret: 'X', figuren: [], kapitel: [] })) }) },
  { view: 'szene', list: 'szenen', card: '.card--szenen', sel: 'selectedSzeneId', attr: 'data-szeneid', filters: 'szenenFilters',
    url: (b) => new RegExp(`/figures/scenes/${b}(\\?.*)?$`), ids: [71, 72],
    body: (ids) => ({ szenen: ids.map(id => ({ id, titel: `Verlauf ${id}`, wertung: 'stark', kommentar: '', fig_ids: [], ort_ids: [] })) }) },
  { view: 'ereignis', list: 'ereignisse', card: '.card--ereignisse', sel: 'selectedEreignisId', attr: 'data-event-id', filters: 'ereignisseFilters',
    url: (b) => new RegExp(`/figures/zeitstrahl/${b}(\\?.*)?$`), ids: [81, 82],
    body: (ids) => ({ ereignisse: ids.map((id, i) => ({ id, datum: `${1990 + i}`, datum_year: 1990 + i, ereignis: `Verlauf ${id}`, typ: 'persoenlich', figuren: [], kapitel: [], seiten: [] })) }) },
];

const hash = (page) => page.evaluate(() => location.hash);
const selected = (page, k) => page.evaluate((s) => window.Alpine.store('catalogUi')[s], k.sel);

for (const k of KINDS) {
  test(`${k.list}: Zurück geht Eintrag für Eintrag, Filter bleiben, toter Link meldet sich`, async ({ page }) => {
    await bootApp(page);
    const bookId = await selectSeededBook(page);
    await page.route(k.url(bookId), route => route.fulfill({ json: k.body(k.ids) }));
    const [a, b] = k.ids;
    const row = (id) => page.locator(`${k.card} [${k.attr}="${id}"]:visible`).first();
    const at = async (id) => {
      await expect.poll(() => hash(page)).toBe(id == null ? `#book/${bookId}/${k.list}` : `#book/${bookId}/${k.view}/${id}`);
      await expect.poll(() => selected(page, k)).toBe(id);
    };
    const pick = (id) => page.evaluate(([s, v]) => { window.Alpine.store('catalogUi')[s] = v; }, [k.sel, id]);

    await page.evaluate((h) => { location.hash = h; }, `#book/${bookId}/${k.list}`);
    await expect(row(a)).toBeVisible();
    await page.evaluate((f) => { window.Alpine.store('catalogUi')[f].suche = 'Verlauf'; }, k.filters);
    await pick(a); await at(a);
    await pick(b); await at(b);

    await page.goBack(); await at(a);
    expect(await page.evaluate((f) => window.Alpine.store('catalogUi')[f].suche, k.filters)).toBe('Verlauf');
    await page.goBack(); await at(null);
    await page.goForward(); await at(a);
    await page.goForward(); await at(b);

    const dead = typeof a === 'number' ? 999999 : 'weg_1';
    await page.evaluate((h) => { location.hash = h; }, `#book/${bookId}/${k.view}/${dead}`);
    await expect.poll(() => page.evaluate(() => window.__app.status)).toBe('Diesen Eintrag gibt es nicht mehr.');
    await at(null);
    await page.goBack(); await at(b);
  });
}

// Die Songs-Karte steht schon, waehrend `loadDeps` noch die Figuren holt. Solange
// gilt der Hash-Sprung als laufend und sperrt URL-Writes — ein Klick auf eine
// Zeile in dieser Zeit darf seine Adresse nicht verlieren.
test('Zeile gewählt, während die Karte noch lädt: die Adresse zieht nach', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const k = KINDS.find(x => x.view === 'song');
  await page.route(k.url(bookId), route => route.fulfill({ json: k.body(k.ids) }));
  let release;
  const held = new Promise((r) => { release = r; });
  let asked = false;
  await page.route(KINDS[0].url(bookId), async (route) => { asked = true; await held; await route.fulfill({ json: { figuren: [] } }); });
  await page.evaluate(() => { window.Alpine.store('catalog').figuren = []; });
  await page.evaluate((h) => { location.hash = h; }, `#book/${bookId}/songs`);
  await expect(page.locator('.card--songs [data-song-id="song_h1"]:visible').first()).toBeVisible();
  await expect.poll(() => asked).toBe(true);
  await page.evaluate(() => { window.Alpine.store('catalogUi').selectedSongId = 'song_h1'; });
  release();
  await expect.poll(() => hash(page)).toBe(`#book/${bookId}/song/song_h1`);
  await page.goBack();
  await expect.poll(() => hash(page)).toBe(`#book/${bookId}/songs`);
});

test('Figur bekommt durch die Analyse eine neue ID: Adresse folgt ohne neuen Schritt', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
  const k = KINDS[0];
  await page.route(k.url(bookId), route => route.fulfill({ json: k.body(k.ids) }));
  await page.evaluate((h) => { location.hash = h; }, `#book/${bookId}/figur/fig_h1`);
  await expect.poll(() => selected(page, k)).toBe('fig_h1');
  await expect(page.locator('.card--figuren [data-figid="fig_h1"]:visible').first()).toBeVisible();
  const before = await page.evaluate(() => history.length);
  await page.evaluate(() => {
    const c = window.Alpine.$data(document.querySelector('.card--figuren'));
    c._figurRowIds = { fig_h1: 1 };
    c._figurRowIdsBookId = String(window.Alpine.store('nav').selectedBookId);
    c._figurIdentitaetAbgleich([{ id: 'fig_neu', row_id: 1, name: 'Verlauf' }]);
  });
  await expect.poll(() => hash(page)).toBe(`#book/${bookId}/figur/fig_neu`);
  expect(await page.evaluate(() => history.length)).toBe(before);
});
