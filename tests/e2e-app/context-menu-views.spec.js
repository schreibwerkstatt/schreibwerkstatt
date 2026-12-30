// Aktionsmenü in einer ZWEITEN Ansicht derselben Entität gegen die ECHTE App
// (DESIGN.md «Context-Menu»): Rechtsklick öffnet dasselbe Menü wie in der Liste
// bzw. im Seitenbaum, mit dem Element als Ziel.
//   * Buchübersicht «Zuletzt bearbeitet» → Seitenbaum-Menü des Abschnitts
//   * Bucheditor-Kapitel-/Abschnittskopf → Seitenbaum-Menü
//   * Figuren-Graph-Knoten → Figuren-Menü (vis-network `oncontext`)
//   * Schauplatz-Karte-Marker → Schauplatz-Menü (Leaflet `contextmenu`)
// Warum hier: teleportierte Menüs, Aufruf aus einer Unterkarte über `$app` und
// Canvas-/Leaflet-Ereignisse zeigt nur die gebootete App.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');
const { card: bookEditorCard, openBookEditor } = require('./_helpers/book-editor');

const MENU = '.context-menu[x-ref="actionMenu"]:visible';
const RUN = String(Date.now()).slice(-6);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

test('übersicht: Rechtsklick auf «Zuletzt bearbeitet» öffnet das Seitenbaum-Menü des Abschnitts', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  // «Zuletzt» = zuletzt geöffnete Abschnitte: einen öffnen, dann die Übersicht.
  await page.evaluate(() => window.__app.selectPage(window.Alpine.store('nav').pages[0]));
  await expect.poll(() => page.evaluate(() => window.__app.showEditorCard)).toBe(true);
  await page.evaluate(() => { window.__app.showEditorCard = false; window.__app.showBookOverviewCard = true; });
  const item = page.locator('.overview-recent-item').first();
  await expect(item).toBeVisible({ timeout: 20000 });
  const name = (await item.locator('.overview-recent-name').innerText()).trim();

  await item.click({ button: 'right' });
  const menu = page.locator(`.pagetree-context-menu:visible`);
  await expect(menu).toBeVisible();
  await expect(menu.locator('.context-menu-header').first()).toHaveText(name);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('bucheditor: Rechtsklick auf Kapitel- und Abschnittskopf öffnet das Seitenbaum-Menü, im Text nicht', async ({ page }) => {
  await openBookEditor(page);
  // Die Manuskript-Köpfe stehen schon da, bevor der Baum für das Menüziel geladen ist.
  await expect.poll(() => page.evaluate(() => (window.Alpine.store('nav').tree || []).some(i => i.type === 'chapter'))).toBe(true);
  const menu = page.locator('.pagetree-context-menu:visible');

  const chapterHead = bookEditorCard(page).locator('.book-editor-chapter-header').first();
  await expect(chapterHead).toBeVisible();
  const chapterName = (await chapterHead.locator('.book-editor-chapter-name').innerText()).trim();
  await chapterHead.locator('.book-editor-chapter-name').click({ button: 'right' });
  await expect(menu.locator('.context-menu-header').first()).toHaveText(chapterName);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  const pageHead = bookEditorCard(page).locator('.book-editor-page-header').first();
  await pageHead.click({ button: 'right', position: { x: 4, y: 4 } });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // Im Text bleibt der native Rechtsklick — kein Seitenbaum-Menü.
  const body = bookEditorCard(page).locator('.book-editor-page-card').first().locator('.book-editor-page-body');
  await body.click({ button: 'right' });
  await expect(menu).toHaveCount(0);
});

test('figuren-graph: Rechtsklick auf einen Knoten öffnet das Figuren-Menü, Bearbeiten wechselt in die Liste', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const id = `fig_ctx_${RUN}`;
  const NAME = `Graph-Menü ${RUN}`;
  await page.evaluate(async ({ bookId, id, NAME }) => {
    const existing = (await (await fetch(`/figures/${bookId}`)).json())?.figuren || [];
    const r = await fetch(`/figures/${bookId}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ figuren: [...existing, { id, name: NAME, typ: 'hauptfigur', beziehungen: [], kapitel: [], eigenschaften: [] }] }),
    });
    if (!r.ok) throw new Error(`PUT /figures ${r.status}`);
  }, { bookId, id, NAME });

  await page.evaluate((bookId) => { location.hash = `#book/${bookId}/figuren/figur`; }, bookId);
  const graph = page.locator('.card--figuren #figuren-graph canvas');
  await expect(graph).toBeVisible();
  await expect.poll(() => page.evaluate((id) =>
    !!window.Alpine.$data(document.querySelector('.card--figuren'))._figurenNetwork?.getPositions([id])?.[id], id)).toBe(true);
  const at = await page.evaluate((id) => {
    const net = window.Alpine.$data(document.querySelector('.card--figuren'))._figurenNetwork;
    net.focus(id, { scale: 1.2, animation: false });
    const p = net.canvasToDOM(net.getPositions([id])[id]);
    const r = document.querySelector('#figuren-graph').getBoundingClientRect();
    return { x: r.left + p.x, y: r.top + p.y };
  }, id);

  await page.mouse.click(at.x, at.y, { button: 'right' });
  const menu = page.locator(MENU);
  await expect(menu.getByRole('menuitem').first()).toContainText(/Bearbeiten|Edit/);
  await menu.getByRole('menuitem').first().click();
  await expect(menu).toHaveCount(0);
  // Bearbeiten aus dem Graph: Liste aktiv, Formular dieser Figur offen.
  await expect.poll(() => page.evaluate(() => window.Alpine.$data(document.querySelector('.card--figuren')).figurenGraphModus)).toBe('liste');
  await expect(page.locator(`#figur-edit-${id}-name`)).toHaveValue(NAME);
});

test('schauplatz-karte: Rechtsklick auf einen Marker öffnet das Schauplatz-Menü', async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org|\/tiles?\//, r => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const NAME = `Karten-Menü ${RUN}`;
  await page.evaluate(async ({ bookId, NAME }) => {
    await fetch(`/booksettings/${bookId}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orte_real: true, schauplatz_land: 'ch' }),
    });
    await fetch(`/locations/${bookId}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: NAME }),
    });
  }, { bookId, NAME });

  await page.evaluate((RUN) => {
    window.Alpine.store('catalogUi').orteFilters.suche = RUN;
    window.__app.toggleOrteCard();
  }, RUN);
  const card = page.locator('.card--orte');
  await expect(card).toBeVisible();
  await expect.poll(() => page.evaluate(() =>
    window.Alpine.$data(document.querySelector('.card--orte')).orteRealEnabled)).toBe(true);
  await page.evaluate(() => { window.Alpine.$data(document.querySelector('.card--orte')).viewMode = 'map'; });
  const pin = card.locator('.ort-marker-pin--unlocated').first();
  await expect(pin).toBeVisible();

  await pin.click({ button: 'right' });
  const menu = page.locator(MENU);
  await expect(menu.getByRole('menuitem').first()).toContainText(/Bearbeiten|Edit/);
  await menu.getByRole('menuitem').first().click();
  // Bearbeiten aus der Karte: Liste aktiv, Formular offen.
  await expect.poll(() => page.evaluate(() =>
    window.Alpine.$data(document.querySelector('.card--orte')).viewMode)).toBe('list');
  await expect(card.locator('[x-ref="ortEditName"], .ort-edit input').first()).toBeVisible();
});
