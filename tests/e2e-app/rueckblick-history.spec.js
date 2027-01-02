// Browser-Zurück/Vorwärts im Tagebuch-Rückblick gegen die echte App: jeder
// geöffnete Rückblick ist ein eigener Schritt im Verlauf, und Karte und Adresse
// folgen einander. Die Rückblicke selbst sind gestubbt (kein KI-Lauf); Router,
// Karte und Verlauf sind echt. Geschwister: workshop-history.spec.js.
const { test, expect } = require('./_helpers/warm-app');
const { bootSeededBook, setBuchtyp, json, jsonResponse } = require('./_helpers/app');

const GONE = 'Diesen Eintrag gibt es nicht mehr.';
const DEAD = 99999999;
const CARD = '#tagebuch-rueckblick-card';
const result = (text) => ({ zusammenfassung: text, themen: [], personen: [], orte: [], bemerkenswerteTage: [] });
const entry = (id, zeitraum) => ({ id, zeitraum, created_at: '2024-06-01T00:00:00Z', model: 'm', entry_count: 1 });

const hash = (page) => page.evaluate(() => location.hash);
const historyLength = (page) => page.evaluate(() => history.length);
const toast = (page) => page.locator('.job-toast-msg');
const go = (page, h) => page.evaluate((x) => { location.hash = x; }, h);
const data = (page, key) => page.evaluate(([s, k]) => window.Alpine.$data(document.querySelector(s))?.[k] ?? null, [CARD, key]);
const pick = (page, id) => page.evaluate(([s, i]) => {
  const c = window.Alpine.$data(document.querySelector(s));
  c.pickRueckblickEntry(c.rueckblickHistory.find(e => e.id === i));
}, [CARD, id]);
const pickMonth = (page, z) => page.evaluate(([s, k]) => {
  window.Alpine.$data(document.querySelector(s)).openCalendarCell({ key: k, hasEntries: true });
}, [CARD, z]);

// 2024-05: Lauf 8 · 2024-04: Einträge ohne Rückblick · 2024-03: Läufe 9 und 4.
async function start(page) {
  const server = { entries: [entry(8, '2024-05'), entry(9, '2024-03'), entry(4, '2024-03')], job: null, broken: [] };
  const month = (z) => {
    const e = server.entries.find(x => x.zeitraum === z);
    return { entries: 1, newest: 0, rueckblick: e ? { id: e.id, created_at: e.created_at, stale: false } : null };
  };
  await page.route('**/history/rueckblick/*', (route) => {
    if (route.request().method() === 'DELETE') {
      const id = Number(new URL(route.request().url()).pathname.split('/').pop());
      server.entries = server.entries.filter(e => e.id !== id);
      return route.fulfill(jsonResponse({ ok: true }));
    }
    return route.fulfill(jsonResponse({ current_model: 'm', entries: server.entries }));
  });
  await page.route('**/history/rueckblick-coverage/*', (route) => route.fulfill(jsonResponse({
    months: { '2024-03': month('2024-03'), '2024-04': month('2024-04'), '2024-05': month('2024-05') },
    years: {}, days: {}, minYear: 2024, maxYear: 2024,
  })));
  await page.route('**/history/rueckblick-entry/*', (route) => {
    const id = Number(new URL(route.request().url()).pathname.split('/').pop());
    return route.fulfill(jsonResponse({ id, result_json: server.broken.includes(id) ? null : result('Lauf ' + id) }));
  });
  await page.route('**/jobs/rueckblick', json({ jobId: 'rb-verlauf' }));
  await page.route('**/jobs/rb-verlauf*', (route) => route.fulfill(jsonResponse(server.job)));
  const bookId = await bootSeededBook(page);
  const prev = await page.evaluate(() => window.__app.currentBuchtyp());
  await setBuchtyp(page, 'tagebuch');
  // Adresse UND offener Rückblick; id null = Zeitraum ohne offenen Rückblick.
  const at = async (id) => {
    await expect.poll(() => hash(page)).toBe(`#book/${bookId}/rueckblick${id == null ? '' : '/' + id}`);
    await expect.poll(() => data(page, 'selectedRueckblickId')).toBe(id);
  };
  return { server, bookId, at, restore: () => setBuchtyp(page, prev || '') };
}

const open = (page) => page.evaluate(() => window.__app.toggleTagebuchRueckblickCard());

test('Zurück geht Rückblick für Rückblick; Vorauswahl und leerer Monat sind kein Zwischenhalt', async ({ page }) => {
  const { at, restore } = await start(page);
  try {
    const before = await hash(page);
    const n = await historyLength(page);
    await open(page); await at(8);
    expect(await historyLength(page)).toBe(n + 1);
    await pick(page, 9); await at(9);
    expect(await historyLength(page)).toBe(n + 2);
    await pickMonth(page, '2024-04'); await at(null);
    expect(await data(page, 'rueckblickZeitraum')).toBe('2024-04');
    await pick(page, 4); await at(4);
    expect(await historyLength(page)).toBe(n + 3);

    await page.goBack(); await at(9);
    await expect.poll(() => page.evaluate((s) => window.Alpine.$data(document.querySelector(s)).rueckblickResult?.zusammenfassung, CARD)).toBe('Lauf 9');
    await page.goBack(); await at(8);
    await page.goForward(); await at(9);
    await page.goBack(); await at(8);
    await page.goBack();
    await expect.poll(() => hash(page)).toBe(before);
    await page.goForward(); await at(8);
  } finally { await restore(); }
});

test('Zurück aus einer anderen Karte zeigt den Rückblick der Adresse', async ({ page }) => {
  const { at, bookId, restore } = await start(page);
  try {
    await open(page); await at(8);
    await pick(page, 4); await at(4);
    await go(page, `#book/${bookId}/orte`);
    await expect.poll(() => page.evaluate(() => window.__app.showOrteCard)).toBe(true);
    await page.goBack(); await at(4);
    await page.goBack(); await at(8);
    // Ohne ID in der Adresse: sie nennt danach den angezeigten Rückblick.
    await go(page, `#book/${bookId}/orte`);
    await expect.poll(() => page.evaluate(() => window.__app.showOrteCard)).toBe(true);
    await go(page, `#book/${bookId}/rueckblick`); await at(8);
  } finally { await restore(); }
});

test('Sprung aus der Übersicht mit Zeitraum ist ein Schritt, nicht zwei', async ({ page }) => {
  const { at, bookId, restore } = await start(page);
  try {
    await open(page); await at(8);
    await go(page, `#book/${bookId}/orte`);
    await expect.poll(() => page.evaluate(() => window.__app.showOrteCard)).toBe(true);
    const n = await historyLength(page);
    await page.evaluate(() => window.__app.openRueckblickFor('2024-03')); await at(9);
    expect(await historyLength(page)).toBe(n + 1);
  } finally { await restore(); }
});

test('Toter Link meldet sich, bei offener wie bei geschlossener Karte', async ({ page }) => {
  const { at, bookId, restore } = await start(page);
  try {
    await go(page, `#book/${bookId}/rueckblick/${DEAD}`);
    await expect(toast(page)).toHaveText(GONE);
    await at(8);
    await page.evaluate(() => window.__app._dismissJobToast());
    await pick(page, 9); await at(9);
    await go(page, `#book/${bookId}/rueckblick/${DEAD}`);
    await expect(toast(page)).toHaveText(GONE);
    await at(9);
    // Ersetzt statt angehängt: Zurück führt weiter, nicht im Kreis.
    await page.goBack(); await at(9);
    await page.goBack(); await at(8);
  } finally { await restore(); }
});

test('Gelöschter oder nicht ladbarer Rückblick bleibt nicht im Verlauf stehen', async ({ page }) => {
  const { server, at, restore } = await start(page);
  try {
    await open(page); await at(8);
    await pick(page, 9); await at(9);
    await page.evaluate((s) => {
      window.__app.appConfirm = async () => true;
      return window.Alpine.$data(document.querySelector(s)).deleteRueckblickHistory(9);
    }, CARD);
    await at(null);
    await page.goBack(); await at(8);
    server.broken = [4];
    await pick(page, 4); await at(null);
    expect(await data(page, 'rbError')).toBe('rueckblick.error.load');
    await page.goBack(); await at(8);
  } finally { await restore(); }
});

test('Neu erstellen: ein Schritt zum neuen Lauf; ein gescheiterter Lauf hinterlässt keinen', async ({ page }) => {
  const { server, at, restore } = await start(page);
  const run = () => page.evaluate((s) => window.Alpine.$data(document.querySelector(s)).runTagebuchRueckblick(), CARD);
  try {
    await open(page); await at(8);
    const n = await historyLength(page);
    server.entries = [entry(10, '2024-05'), ...server.entries];
    server.job = { status: 'done', progress: 100, result: { zeitraum: '2024-05', rueckblick: result('Lauf 10') } };
    await run(); await at(10);
    expect(await historyLength(page)).toBe(n + 1);
    // Unverändert: der Server liefert denselben Lauf nochmals.
    await run();
    await expect.poll(() => data(page, 'rueckblickLoading')).toBe(false);
    await at(10);
    expect(await historyLength(page)).toBe(n + 1);

    server.job = { status: 'error', progress: 0, error: 'kaputt' };
    await run();
    await expect.poll(() => data(page, 'rueckblickLoading')).toBe(false);
    await at(null);
    expect(await historyLength(page)).toBe(n + 1);
    await page.goBack(); await at(8);
  } finally { await restore(); }
});

test('Verlauf und Kalender/Liste sind Schritte, ein Link auf den Verlauf bleibt dort', async ({ page }) => {
  const { bookId, at, restore } = await start(page);
  await open(page); await at(8);
  const base = `#book/${bookId}/rueckblick`;
  const is = async (h, view, list) => {
    await expect.poll(() => hash(page)).toBe(base + h);
    await expect.poll(() => data(page, 'rbMainView')).toBe(view);
    await expect.poll(() => data(page, 'rbHistoryView')).toBe(list);
  };
  const tab = (id) => page.locator(`#tagebuch-rueckblick-split .tabs [data-tab="${id}"]:visible`).first();
  await tab('list').click(); await is('/8/list', 'period', 'list');
  await tab('verlauf').click(); await is('/verlauf/list', 'verlauf', 'list');
  await pick(page, 9); await is('/9/list', 'period', 'list');
  await page.goBack(); await is('/verlauf/list', 'verlauf', 'list');
  await page.goBack(); await is('/8/list', 'period', 'list');
  await expect.poll(() => data(page, 'selectedRueckblickId')).toBe(8);
  await page.goBack(); await is('/8', 'period', 'cal');
  await page.goForward(); await page.goForward(); await is('/verlauf/list', 'verlauf', 'list');

  await page.evaluate(() => window.__app.toggleOrteCard());
  await expect.poll(() => hash(page)).toMatch(/\/orte/);
  await go(page, base + '/verlauf'); await is('/verlauf', 'verlauf', 'cal');
  await restore();
});

test('Lange Liste in der Leiste endet im Fenster, auch ganz oben auf der Seite', async ({ page }) => {
  const { server, restore } = await start(page);
  for (let i = 0; i < 60; i++) server.entries.push(entry(100 + i, `${2018 - Math.floor(i / 12)}-${String(12 - (i % 12)).padStart(2, '0')}`));
  await page.setViewportSize({ width: 1440, height: 720 });
  await open(page);
  await page.locator('.rb-nav [data-tab="list"]').click();
  const nav = page.locator('.rb-nav');
  // Die Liste füllt die Leiste bis zum Deckel, sonst bewiese der Test nichts.
  await expect.poll(() => page.locator('.rb-history-list').evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => nav.evaluate(el => Math.round(el.getBoundingClientRect().bottom - window.innerHeight))).toBeLessThanOrEqual(0);
  await restore();
});
