// Sprung auf eine Zeile, wenn die Karte schon einmal offen war — gegen die ECHTE
// App. Die Liste ist dann geladen und der Sprung fällt, bevor x-show die Karte
// wieder einblendet: ein Scroll auf ein ausgeblendetes Ziel bewirkt nichts.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const ROWS = 30;

// Legt ROWS Einträge an und liefert deren ids.
const seed = (page, url, rows) => page.evaluate(async ([u, list]) => {
  const ids = [];
  for (const body of list) {
    const r = await fetch(u, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`${u}: ${r.status} ${await r.text()}`);
    const row = await r.json();
    ids.push(row.id ?? row.source?.id);
  }
  return ids;
}, [url, rows]);

const list = (make) => Array.from({ length: ROWS }, (_, i) => make(i));
const go = (page, hash) => page.evaluate((h) => { location.hash = h; }, hash);

// Karte öffnen, verlassen, von der Buchübersicht aus per Link auf die Zeile.
async function reopenAt(page, bookId, view, id, row) {
  await go(page, `#book/${bookId}/${view}`);
  await expect(row).toBeVisible();
  await go(page, `#book/${bookId}`);
  await expect(row).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, 0));
  await go(page, `#book/${bookId}/${view}/${id}`);
  await expect(row).toBeVisible();
  await expect(row).toBeInViewport();
}

test('recherche: Link auf ein Fundstück holt es auch beim Wiederöffnen der Karte ins Bild', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ids = await seed(page, '/research', list(i => ({
    book_id: bookId, kind: 'fact', title: `Sprung-Fund ${i}`, body: 'Ein Satz zum Auffüllen. '.repeat(20),
  })));
  const id = ids[2]; // neueste zuerst: weit unten
  await reopenAt(page, bookId, 'recherche', id, page.locator(`.recherche-list [data-research-id="${id}"]`));
  await expect(page.locator(`[data-research-id="${id}"] .research-detail`)).toBeVisible();
});

test('quellen: Link auf eine Quelle holt sie auch beim Wiederöffnen der Karte ins Bild', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ids = await seed(page, '/sources', list(i => ({
    book_id: bookId, csl_type: 'book', title: `Sprung-Quelle ${String(i).padStart(2, '0')}`, type: 'book',
    authors: [{ family: `Zz${String(i).padStart(2, '0')}`, given: 'A' }],
  })));
  const id = ids[ROWS - 1];
  await reopenAt(page, bookId, 'quellen', id, page.locator(`[data-source-id="${id}"]`));
});

test('plot: Link auf einen Beat holt ihn auch beim Wiederöffnen der Karte ins Bild', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const [act] = await seed(page, '/plot/acts', [{ book_id: bookId, name: 'Sprung-Akt' }]);
  const ids = await seed(page, '/plot/beats', list(i => ({ book_id: bookId, act_id: act, titel: `Sprung-Beat ${i}` })));
  const id = ids[ROWS - 1];
  await reopenAt(page, bookId, 'plot', id, page.locator(`.card--plot .plot-beat[data-beat-id="${id}"]`).first());
});

// Link bei schon offener Liste (auch Zurück/Vorwärts): die Zeile wird nur gewählt,
// ihr aufgeklapptes Detail muss trotzdem im Bild stehen.
const CATALOG = [
  { view: 'figur', list: 'figuren', attr: 'data-figid', url: (b) => `/figures/${b}`,
    row: (i, text) => ({ id: `fig_j${i}`, name: `Figur ${i}`, typ: 'nebenfigur', beschreibung: text, beziehungen: [], kapitel: [], eigenschaften: [] }) },
  { view: 'szene', list: 'szenen', attr: 'data-szeneid', url: (b) => `/figures/scenes/${b}`,
    row: (i, text) => ({ id: 700 + i, titel: `Szene ${i}`, kommentar: text, fig_ids: [], ort_ids: [] }) },
  { view: 'ort', list: 'orte', attr: 'data-ortid', url: (b) => `/locations/${b}`,
    row: (i, text) => ({ id: `ort_j${i}`, name: `Ort ${i}`, typ: 'andere', beschreibung: text, figuren: [], kapitel: [] }) },
  { view: 'song', list: 'songs', attr: 'data-song-id', url: (b) => `/songs/${b}`,
    row: (i, text) => ({ id: `song_j${i}`, titel: `Song ${i}`, interpret: 'X', beschreibung: text, figuren: [], kapitel: [] }) },
];

for (const k of CATALOG) {
  test(`${k.list}: Link bei offener Liste zeigt Zeile und Detail, die Zeile ist hervorgehoben`, async ({ page }) => {
    await bootApp(page);
    const bookId = await selectSeededBook(page);
    const rows = Array.from({ length: 60 }, (_, i) => k.row(i, 'Ein Satz zum Auffüllen. '.repeat(20)));
    await page.route(new RegExp(`${k.url(bookId)}(\\?.*)?$`), r => r.fulfill({ json: { [k.list]: rows } }));
    const row = (i) => page.locator(`[${k.attr}="${rows[i].id}"]:visible`).first();
    const detail = (i) => row(i).locator('xpath=..').locator('.entity-detail');

    await go(page, `#book/${bookId}/${k.list}`);
    await expect(row(40)).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await go(page, `#book/${bookId}/${k.view}/${rows[40].id}`);
    await expect(row(40)).toHaveClass(/entity-row--selected/);
    await expect(detail(40)).toBeInViewport({ ratio: 0.95 });
    await expect(row(40)).toBeInViewport({ ratio: 0.95 });

    // Steht alles schon im Bild, bleibt die Liste stehen.
    const y = await page.evaluate(() => window.scrollY);
    await go(page, `#book/${bookId}/${k.view}/${rows[39].id}`);
    await expect(detail(39)).toBeInViewport({ ratio: 0.95 });
    await page.waitForTimeout(600);
    expect(Math.abs(await page.evaluate(() => window.scrollY) - y)).toBeLessThan(300);
  });
}

// Ereignisse: die Zeile trägt alles selbst (kein eigenes Detail), darüber steht die Grafik.
test('ereignisse: Link zeigt das Ereignis, frisch, beim Wiederöffnen und bei offener Liste', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const rows = Array.from({ length: 60 }, (_, i) => ({
    id: 900 + i, datum: `${1940 + i}`, datum_year: 1940 + i, ereignis: `Ereignis ${i}. ${'Ein Satz zum Auffüllen. '.repeat(8)}`,
    typ: 'persoenlich', figuren: [], kapitel: [], seiten: [],
  }));
  await page.route(new RegExp(`/figures/zeitstrahl/${bookId}(\\?.*)?$`), r => r.fulfill({ json: { ereignisse: rows } }));
  const row = (i) => page.locator(`.card--ereignisse [data-event-id="${rows[i].id}"]`).first();
  const jump = async (i) => {
    await go(page, `#book/${bookId}/ereignis/${rows[i].id}`);
    await expect(row(i)).toBeInViewport({ ratio: 0.95 });
  };

  await jump(50);
  await go(page, `#book/${bookId}`);
  await expect(row(50)).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, 0));
  await jump(50);

  await go(page, `#book/${bookId}/ereignisse`);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(row(40)).not.toBeInViewport();
  await jump(40);
});
