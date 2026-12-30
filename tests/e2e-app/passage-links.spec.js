// Verweise vom Analyse-Ergebnis in den Text (public/js/passage-links.js) gegen die ECHTE
// App: «Kommt vor in» bei Figur, Schauplatz und Song, Abschnitt je Schlüsselzitat.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function seitenIds(page) {
  return page.evaluate(() => window.Alpine.store('nav').pages.map(p => p.id));
}

test('Figur: Abschnitte in Leseordnung, Zitat mit Abschnitt, Klick öffnet ihn', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ids = await seitenIds(page);
  expect(ids.length).toBeGreaterThan(1);
  await page.route(`**/figures/${bookId}`, r => r.request().method() !== 'GET' ? r.fallback() : r.fulfill(json({ updated_at: null, figuren: [{
    id: 'fig_pl', name: 'Vera Link', kurzname: 'Vera', typ: 'hauptfigur', beziehungen: [], kapitel: [], eigenschaften: [],
    lebensereignisse: [], seiten: [], schluesselzitate: ['Sie ging ohne ein Wort.', 'Dieser Satz ist gestrichen.'],
    vorkommen: [{ page_id: ids[1], count: 3 }, { page_id: ids[0], count: 1 }, { page_id: 99999999, count: 1 }],
  }] })));
  await page.route(`**/quote-pages/${bookId}`, r => r.fulfill(json({ pages: [ids[1], null] })));
  await page.evaluate(() => window.__app.toggleFiguresCard());
  await page.evaluate((id) => window.__app.loadFiguren(id), bookId);
  const card = page.locator('.card--figuren');
  await card.locator('[data-figid="fig_pl"] .row-expand').click();

  const label = await page.evaluate(() => window.__app.t('mentions.label'));
  const row = card.locator('.entity-meta-row').filter({ has: page.locator('.entity-meta-label', { hasText: label }) });
  await expect(row.locator('.entity-ref--seite')).toHaveCount(2);
  await expect(row.locator('.entity-ref--seite').nth(1)).toContainText('×3');
  const zitate = card.locator('.figur-zitat');
  await expect(zitate.nth(0).locator('.entity-ref--seite')).toBeVisible();
  await expect(zitate.nth(1).locator('.entity-ref')).toHaveCount(0);
  if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT });

  await row.locator('.entity-ref--seite').nth(1).click();
  await expect.poll(() => page.evaluate(() => window.__app.currentPage?.id)).toBe(ids[1]);
});

test('Figur ohne Eigennamen: vermuteter Abschnitt ist als Vermutung beschriftet', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ids = await seitenIds(page);
  await page.route(`**/figures/${bookId}`, r => r.request().method() !== 'GET' ? r.fallback() : r.fulfill(json({ updated_at: null, figuren: [{
    id: 'fig_v', name: 'Kellnerin im Rumpel', kurzname: '', typ: 'randfigur', beziehungen: [], kapitel: [], eigenschaften: [],
    lebensereignisse: [], seiten: [], schluesselzitate: [], vorkommen: [{ page_id: ids[1], count: 0, vermutet: true }],
  }] })));
  await page.evaluate(() => window.__app.toggleFiguresCard());
  await page.evaluate((id) => window.__app.loadFiguren(id), bookId);
  await page.locator('.card--figuren [data-figid="fig_v"] .row-expand').click();
  const label = await page.evaluate(() => window.__app.t('mentions.guessLabel'));
  const row = page.locator('.card--figuren .entity-meta-row').filter({ hasText: label });
  await expect(row.locator('.entity-ref--seite')).toHaveCount(1);
});

test('Figur: erste Erwähnung als Abschnitt, ohne belegten Abschnitt als Kapitel', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ids = await seitenIds(page);
  const chapterId = await page.evaluate(() => window.Alpine.store('nav').tree.find(n => n.type === 'chapter' && !n.solo).id);
  const figur = (id, extra) => ({ id, name: id, kurzname: id, typ: 'hauptfigur', beziehungen: [], kapitel: [], eigenschaften: [],
    lebensereignisse: [], seiten: [], schluesselzitate: [], vorkommen: [], erste_erwaehnung: 'Wortlaut der Analyse', ...extra });
  await page.route(`**/figures/${bookId}`, r => r.request().method() !== 'GET' ? r.fallback() : r.fulfill(json({ updated_at: null, figuren: [
    figur('fig_a', { erste_erwaehnung_page_id: ids[1], erste_erwaehnung_chapter_id: null }),
    figur('fig_b', { erste_erwaehnung_page_id: null, erste_erwaehnung_chapter_id: chapterId }),
  ] })));
  await page.evaluate(() => window.__app.toggleFiguresCard());
  await page.evaluate((id) => window.__app.loadFiguren(id), bookId);
  const label = await page.evaluate(() => window.__app.t('figuren.field.ersteErwaehnung'));
  const fact = page.locator('.card--figuren .figur-fact').filter({ hasText: label }).filter({ visible: true });
  for (const [id, typ] of [['fig_a', 'seite'], ['fig_b', 'kapitel']]) {
    // Eine Figur ist offen, die nächste schliesst sie.
    await page.locator(`.card--figuren [data-figid="${id}"] .row-expand`).click();
    await expect(fact).toHaveCount(1);
    await expect(fact.locator(`.entity-ref--${typ}`)).toBeVisible();
    await expect(fact).not.toContainText('Wortlaut der Analyse');
  }
});

test('Song und Schauplatz zeigen ihre Abschnitte; ohne Vorkommen keine Zeile', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ids = await seitenIds(page);
  const song = (id, titel, vorkommen) => ({ id, titel, interpret: '', kontext_typ: 'erwähnt', figuren: [], kapitel: [], vorkommen });
  await page.route(`**/songs/${bookId}`, r => r.fulfill(json({ updated_at: null, songs: [
    song('song_a', 'Alpha', [{ page_id: ids[0], count: 2 }]), song('song_b', 'Beta', [])] })));
  await page.route(`**/locations/${bookId}`, r => r.fulfill(json({ updated_at: null, orte: [
    { id: 'ort_pl', name: 'Hafen', typ: 'stadt', figuren: [], kapitel: [], aliases: [], manual_fields: [], vorkommen: [{ page_id: ids[0], count: 1 }] }] })));
  const label = await page.evaluate(() => window.__app.t('mentions.label'));
  const row = (card) => card.locator('.entity-meta-row').filter({ has: page.locator('.entity-meta-label', { hasText: label }) });

  await page.evaluate(() => window.__app.openSongById('song_a'));
  await expect(row(page.locator('.card--songs')).locator('.entity-ref--seite')).toHaveCount(1);
  await page.evaluate(() => window.__app.openSongById('song_b'));
  await expect(row(page.locator('.card--songs')).filter({ visible: true })).toHaveCount(0);
  await page.evaluate(() => window.__app.openOrtById('ort_pl'));
  await expect(row(page.locator('.card--orte')).locator('.entity-ref--seite')).toHaveCount(1);
});

test('Zitat-Verweise: scheitert die Anfrage, wird sie nicht endlos wiederholt', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await page.route(`**/figures/${bookId}`, r => r.request().method() !== 'GET' ? r.fallback() : r.fulfill(json({ updated_at: null, figuren: [{
    id: 'fig_pl', name: 'Vera Link', kurzname: 'Vera', typ: 'hauptfigur', beziehungen: [], kapitel: [], eigenschaften: [],
    lebensereignisse: [], seiten: [], schluesselzitate: ['Sie ging ohne ein Wort.'], vorkommen: [],
  }] })));
  let anfragen = 0;
  await page.route(`**/quote-pages/${bookId}`, r => { anfragen++; return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error_code":"INTERNAL"}' }); });
  await page.evaluate(() => window.__app.toggleFiguresCard());
  await page.evaluate((id) => window.__app.loadFiguren(id), bookId);
  await page.locator('.card--figuren [data-figid="fig_pl"] .row-expand').click();
  await expect.poll(() => anfragen).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  expect(anfragen).toBeLessThanOrEqual(2);
});

test('Listenzeile: erster Abschnitt +N, Kapitel nur ersatzweise und im Gruppen-Kopf', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ids = await seitenIds(page);
  const ch = await page.evaluate(() => window.Alpine.store('nav').tree.find(x => x.type === 'chapter' && !x.solo).id);
  const kapitel = [{ chapter_id: ch, name: 'Kap', haeufigkeit: 1 }];
  const zwei = [{ page_id: ids[1], count: 3 }, { page_id: ids[0], count: 1 }];
  const figur = (id, name, vorkommen) => ({ id, name, kurzname: name, typ: 'hauptfigur', beziehungen: [], kapitel, eigenschaften: [], lebensereignisse: [], seiten: [], schluesselzitate: [], vorkommen });
  await page.route(`**/figures/${bookId}`, r => r.request().method() !== 'GET' ? r.fallback() : r.fulfill(json({ updated_at: null, figuren: [
    figur('fig_1', 'Vera', zwei), figur('fig_2', 'Willi', [])] })));
  const ort = (id, name, parent, vorkommen) => ({ id, name, parent, typ: 'stadt', figuren: [], kapitel, aliases: [], manual_fields: [], vorkommen });
  await page.route(`**/locations/${bookId}`, r => r.fulfill(json({ updated_at: null, orte: [
    ort('ort_1', 'Hafen', null, zwei), ort('ort_2', 'Kai', 'ort_1', [])] })));
  const ersterName = await page.evaluate(() => window.Alpine.store('nav').pages[0].name);
  for (const [open, sel, attr, a, b] of [['toggleFiguresCard', '.card--figuren', 'data-figid', 'fig_1', 'fig_2'], ['toggleOrteCard', '.card--orte', 'data-ortid', 'ort_1', 'ort_2']]) {
    await page.evaluate((fn) => window.__app[fn](), open);
    const card = page.locator(sel);
    const mit = card.locator(`.entity-row[${attr}="${a}"]`), ohne = card.locator(`.entity-row[${attr}="${b}"]`);
    await expect(mit.locator('.entity-ref')).toHaveCount(1);
    await expect(mit.locator('.entity-ref--seite')).toContainText(ersterName);
    await expect(mit.locator('.entity-ref-more')).toHaveText('+1');
    await expect(ohne.locator('.entity-ref--kapitel')).toHaveCount(1);

    await card.locator('.view-menu-toggle').click();
    await card.locator('.view-menu-panel [role="menuitemcheckbox"]').click();
    await page.keyboard.press('Escape');
    await expect(card.locator('.entity-group-head')).toHaveCount(1);
    await expect(card.locator('.entity-group-head .count-badge')).toHaveText('2');
    await expect(ohne.locator('.entity-ref')).toHaveCount(0);
    await expect(mit.locator('.entity-ref--seite')).toHaveCount(1);
  }
  await expect(page.locator('.card--orte .ort-list-item--child')).toHaveCount(1);
});

test('Welt-Fakt: erster Abschnitt in der Zeile, alle im Detail, ein nur benannter ist kein Sprungziel', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ids = await seitenIds(page);
  const fakt = (id, o) => ({ id, kategorie: 'ort', subjekt: `Subjekt ${id}`, fakt: `Fakt ${id}`, kapitel: [], chapter_ids: [], chapter_refs: [], manuell: false, widerlegt: false, ...o });
  await page.route(`**/world-facts/${bookId}`, r => r.fulfill(json({ scanned: true, updated_at: null, ausgeblendet: [],
    factcheck: { bookOptIn: false, kategorien: [] }, fakten: [
      fakt(1, { seite: 'egal', page_ids: [ids[0], ids[1]] }), fakt(2, { seite: 'Gibt es nicht', page_ids: [] })] })));
  await page.evaluate(() => window.__app.toggleWorldFactsCard());
  const rows = page.locator('.weltfakten-row-meta');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator('.entity-ref--seite')).toHaveCount(1);
  await expect(rows.nth(0).locator('.entity-ref-more')).toHaveText('+1');
  await expect(rows.nth(1)).toContainText('Gibt es nicht');
  await expect(rows.nth(1).locator('.entity-ref')).toHaveCount(0);
  await page.locator('.card--weltfakten .row-expand').first().click();
  const detail = page.locator('.weltfakten-detail .entity-ref--seite');
  await expect(detail).toHaveCount(2);
  await detail.nth(1).click();
  await expect.poll(() => page.evaluate(() => window.__app.currentPage?.id)).toBe(ids[1]);
});
