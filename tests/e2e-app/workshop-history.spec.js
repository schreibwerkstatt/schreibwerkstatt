// Browser-Zurück/Vorwärts in Plot-Board, Recherche und Figuren-Werkstatt gegen
// die echte App: jeder geöffnete Eintrag ist ein eigener Schritt im Verlauf, und
// die Karte folgt der Adresse. Anders als in den Katalog-Karten
// (catalog-history.spec.js) hält hier die Karte selbst, was offen ist.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook, postJson } = require('./_helpers/app');

const GONE = 'Diesen Eintrag gibt es nicht mehr.';
const DEAD = 99999999;
const status = (page) => page.evaluate(() => window.__app.status);
const historyLength = (page) => page.evaluate(() => history.length);
const go = (page, h) => page.evaluate((x) => { location.hash = x; }, h);
const del = (page, urls) => page.evaluate(async (list) => {
  for (const u of list) await fetch(u, { method: 'DELETE' });
}, urls);
const cardData = (page, sel, key) => page.evaluate(([s, k]) => window.Alpine.$data(document.querySelector(s))?.[k] ?? null, [sel, key]);
const call = (page, sel, method, id, list) => page.evaluate(async ([s, m, i, l]) => {
  const c = window.Alpine.$data(document.querySelector(s));
  await c[m](l ? c[l].find(x => x.id === i) : i);
}, [sel, method, id, list]);

// Adresse UND offener Eintrag der Karte; id null = Liste/Board ohne offenen Eintrag.
function follower(page, { bookId, view, card, open }) {
  return async (id) => {
    await expect.poll(() => page.evaluate(() => location.hash)).toBe(`#book/${bookId}/${view}${id == null ? '' : '/' + id}`);
    await expect.poll(() => cardData(page, card, open)).toBe(id);
  };
}

async function start(page) {
  await bootApp(page);
  return selectSeededBook(page);
}

test('Plot: Zurück geht Beat für Beat und schliesst am Ende, toter Link meldet sich', async ({ page }) => {
  const bookId = await start(page);
  const act = await postJson(page, '/plot/acts', { book_id: bookId, name: 'Verlauf-Akt' });
  const a = (await postJson(page, '/plot/beats', { book_id: bookId, act_id: act.id, titel: 'Verlauf A' })).id;
  const b = (await postJson(page, '/plot/beats', { book_id: bookId, act_id: act.id, titel: 'Verlauf B' })).id;
  const card = '.card--plot';
  const at = follower(page, { bookId, view: 'plot', card, open: 'editingBeatId' });
  try {
    await go(page, `#book/${bookId}/plot`);
    await expect(page.locator(`${card} [data-beat-id="${a}"]:visible`).first()).toBeVisible();
    await call(page, card, 'startEditBeat', a, 'beats'); await at(a);
    const n = await historyLength(page);
    // Wechsel mit Speichern dazwischen: ein Schritt, nicht zwei.
    await page.locator('.plot-beat-edit-desc').fill('Text für A');
    await call(page, card, 'startEditBeat', b, 'beats'); await at(b);
    expect(await historyLength(page)).toBe(n + 1);

    await page.goBack(); await at(a);
    await page.goBack(); await at(null);
    await page.goForward(); await at(a);
    await page.goForward(); await at(b);

    await go(page, `#book/${bookId}/plot/${DEAD}`);
    await expect.poll(() => status(page)).toBe(GONE);
    await at(b);
    // Der tote Eintrag ist ersetzt: zweimal Zurück führt zu A, nicht im Kreis.
    await page.goBack(); await at(b);
    await page.goBack(); await at(a);
  } finally {
    await del(page, [`/plot/beats/${a}`, `/plot/beats/${b}`, `/plot/acts/${act.id}`]);
  }
});

test('Recherche: Zurück geht Fundstück für Fundstück und klappt am Ende zu, Filter bleibt, toter Link meldet sich', async ({ page }) => {
  const bookId = await start(page);
  const make = async (title) => (await postJson(page, '/research', { book_id: bookId, kind: 'note', title, content: title })).id;
  const a = await make('Verlauf A');
  const b = await make('Verlauf B');
  const card = '.card--recherche';
  const at = follower(page, { bookId, view: 'recherche', card, open: 'detailItemId' });
  try {
    await go(page, `#book/${bookId}/recherche`);
    await expect(page.locator(`[data-research-id="${a}"]:visible`).first()).toBeVisible();
    await page.evaluate((s) => { window.Alpine.$data(document.querySelector(s)).filterKind = 'note'; }, card);
    await call(page, card, 'toggleDetail', a, 'items'); await at(a);
    await call(page, card, 'toggleDetail', b, 'items'); await at(b);

    await page.goBack(); await at(a);
    expect(await cardData(page, card, 'filterKind')).toBe('note');
    await page.goBack(); await at(null);
    await page.goForward(); await at(a);
    await page.goForward(); await at(b);

    await go(page, `#book/${bookId}/recherche/${DEAD}`);
    await expect.poll(() => status(page)).toBe(GONE);
    await expect.poll(() => page.evaluate(() => location.hash)).not.toContain(String(DEAD));
    await page.goBack(); await at(b);
  } finally {
    await del(page, [`/research/${a}`, `/research/${b}`]);
  }
});

test('Figuren-Werkstatt: Zurück geht Figur für Figur, die Vorauswahl ist kein eigener Schritt, toter Link meldet sich', async ({ page }) => {
  const bookId = await start(page);
  const before = await page.evaluate(() => location.hash);
  const a = (await postJson(page, `/draft-figures/${bookId}`, { name: 'Verlauf A' })).id;
  const b = (await postJson(page, `/draft-figures/${bookId}`, { name: 'Verlauf B' })).id;
  const card = '.card--werkstatt';
  const at = follower(page, { bookId, view: 'werkstatt', card, open: 'selectedDraftId' });
  try {
    const n = await historyLength(page);
    await page.evaluate(() => window.__app.toggleFigurWerkstattCard());
    await expect.poll(() => cardData(page, card, 'selectedDraftId')).not.toBeNull();
    const first = await cardData(page, card, 'selectedDraftId');
    await at(first);
    expect(await historyLength(page)).toBe(n + 1);
    const [x, y] = first === a ? [b, a] : [a, b];
    await call(page, card, 'selectDraft', x); await at(x);
    await call(page, card, 'selectDraft', y); await at(y);

    await page.goBack(); await at(x);
    await page.goForward(); await at(y);

    await go(page, `#book/${bookId}/werkstatt/${DEAD}`);
    await expect.poll(() => status(page)).toBe(GONE);
    await at(y);
    await page.goBack(); await at(y);
    await page.goBack(); await at(x);
    await page.goBack(); await at(first);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe(before);
    // Zurück in die Werkstatt ohne ID in der Adresse: sie nennt die gewählte Figur.
    await go(page, `#book/${bookId}/werkstatt`);
    await at(first);
  } finally {
    await del(page, [`/draft-figures/${a}`, `/draft-figures/${b}`]);
  }
});
