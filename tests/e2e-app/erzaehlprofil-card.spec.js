// Erzählprofil-Karte gegen die ECHTE App: das Raster je Abschnitt steht ohne KI-Lauf,
// Kapitel klappen auf und zu, die Erzählform nennt nur Ausnahmen, Verweise führen weiter.
const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const json = body => route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const card = page => page.locator('.card--erzaehlprofil');

test('Erzählprofil: Raster vom Server ohne Lauf, dann Ausnahmen, Klappen und Verweise', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  // Echte Route, kein Profil gespeichert: das Raster steht trotzdem.
  await page.evaluate(() => window.__app.toggleErzaehlprofilCard());
  await expect(card(page).locator('.erzaehlprofil-grid tbody tr').first()).toBeVisible({ timeout: 20000 });
  await expect(card(page).locator('.card-empty')).toBeHidden();

  const { chs, pg } = await page.evaluate(() => {
    const nav = window.Alpine.store('nav');
    return { chs: nav.tree.filter(i => i.type === 'chapter' && !i.solo).map(i => ({ id: i.id, name: i.name })), pg: nav.pages.map(p => ({ id: p.id, name: p.name })) };
  });
  const [c1, c2] = chs;
  const ch = (c, pos, extra) => ({ chapter_id: c.id, pos, kapitel: c.name, perspektive: 'er_sie_auktorial', erzaehlzeit: 'praeteritum', ...extra });
  const z = (von, bis = von, neben = []) => ({ von, bis, vonMonat: null, bisMonat: null, neben });
  const row = (o) => ({ depth: 1, parent_key: null, has_children: false, page_id: null, words: 1500, dialog: 0.2, ich: 0, zeit: null, figur: null, figurAnders: false, ...o });
  const pia = { id: 'f1', name: 'Pia' }, bo = { id: 'f2', name: 'Bo' };
  await page.route(`**/jobs/erzaehlprofil/${bookId}`, json({
    chapters: [ch(c1, 0, { erzaehlzeit: 'gemischt', tempus_gemischt: true }), ch(c2, 1, { erzaehlzeit: 'praesens', tempus_abweichung: true })],
    declared: { erzaehlperspektive: null, erzaehlzeit: null }, basis: { erzaehlperspektive: 'er_sie_auktorial', erzaehlzeit: 'praeteritum' },
    updated_at: '2026-10-01T10:00:00.000Z', stand: { at: '2020-10-01T10:00:00.000Z', model: 'claude-x', delta: false }, missingChapters: [],
    raster: { pageCount: 3, showIch: true, rows: [
      row({ key: String(c1.id), kind: 'kapitel', chapter_id: c1.id, name: c1.name, has_children: true, words: 24652, zeit: z(1983, 2002), figur: pia, ich: 4 }),
      row({ key: 'pa', kind: 'seite', chapter_id: c1.id, page_id: pg[0].id, name: pg[0].name, depth: 2, parent_key: String(c1.id), zeit: z(1983), figur: pia, ich: 4 }),
      row({ key: 'pb', kind: 'seite', chapter_id: c1.id, page_id: pg[1].id, name: pg[1].name, depth: 2, parent_key: String(c1.id), zeit: z(1995, 2001, [1983]), figur: bo, figurAnders: true, dialog: 0.6 }),
      row({ key: String(c2.id), kind: 'kapitel', chapter_id: c2.id, page_id: pg[2].id, name: c2.name, figur: bo, dialog: null }),
    ], luecken: [{ chapter_id: c1.id, kapitel: c1.name, n: 6, words: 12000, vonPageId: pg[1].id, von: pg[1].name, bis: 'Der Abschied' }] },
  }));
  await page.route(`**/figures/${bookId}`, json({ figuren: [pia, bo].map(f => ({ ...f, typ: 'hauptfigur', beziehungen: [], eigenschaften: [], kapitel: [{ chapter_id: c1.id, name: c1.name, haeufigkeit: 1 }] })) }));
  await page.evaluate(async () => { window.Alpine.store('catalog').figuren = []; await window.__app.loadFiguren?.(window.Alpine.store('nav').selectedBookId); window.__app.toggleErzaehlprofilCard(); });

  // Re-Klick bei offener Karte lädt das Raster neu.
  const rows = card(page).locator('.erzaehlprofil-grid tbody tr');
  await expect(rows).toHaveCount(4, { timeout: 20000 });
  await expect(card(page).locator('.card-timestamp')).toContainText('01.10.2020');
  await expect(card(page).locator('.card-timestamp')).toHaveAttribute('data-tip', /claude-x/);
  const dev = card(page).locator('.erzaehlprofil-deviation-note');
  await expect(dev).toHaveCount(1);
  await expect(dev.locator('xpath=..').locator('.entity-ref')).toContainText(c2.name);
  await expect(rows.nth(1)).toContainText('1983');
  await expect(rows.nth(2).locator('.erzaehlprofil-grid-figur--anders .entity-ref')).toContainText('Bo');
  await expect(card(page).locator('.bullet-list .idee-capture-btn')).toBeVisible();
  // Kopfzeile und Zellen derselben Spalte stehen bündig, keine Zeile hat eine Spalte zu viel.
  const cols = await card(page).locator('.erzaehlprofil-grid tr').evaluateAll(trs => trs.map(tr => [...tr.children].filter(c => c.tagName !== 'TEMPLATE').length));
  expect(new Set(cols).size).toBe(1);
  if (process.env.EP_SHOT) await card(page).screenshot({ path: process.env.EP_SHOT });

  await rows.first().locator('.heatmap-tree-toggle').click();
  await expect(rows).toHaveCount(2);
  await card(page).locator('.erzaehlprofil-figuren-link').click();
  await expect(page.locator('.card--figuren .figur-presence')).toBeVisible({ timeout: 20000 });
  await expect(card(page)).toBeHidden();
  guard.assertClean('Erzählprofil-Karte');
});
