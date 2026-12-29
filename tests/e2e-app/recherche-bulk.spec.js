// Recherche-Board, Mehrfachauswahl + Link-Pruefung — gegen die ECHTE App.
// Die Leiste haengt am echten Template-Baum (Auswahl-Modus, x-for-Checkboxen,
// Combobox/entityPicker in der Leiste) und am echten POST /research/bulk; ein
// Alpine-Ausdrucksfehler im Fragment zeigte sich nur hier.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('recherche: Auswählen markiert, Schlagwort hinzufügen und Archivieren wirken auf genau die markierten', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  const made = await page.evaluate(async (id) => {
    const post = (payload) => fetch('/research', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, ...payload }),
    }).then(r => r.json());
    const a = await post({ kind: 'fact', title: 'Bulk A' });
    const b = await post({ kind: 'fact', title: 'Bulk B' });
    const c = await post({ kind: 'note', title: 'Bulk C bleibt' });
    return { a: a.id, b: b.id, c: c.id };
  }, bookId);

  await page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
  await expect(page.locator('#recherche-card')).toBeVisible();
  const row = (id) => page.locator(`.recherche-list [data-research-id="${id}"]`);
  await expect(row(made.a)).toBeVisible();

  // Haken stehen immer, die Leiste erscheint erst ab der ersten Markierung.
  await expect(row(made.a).locator('.research-item-select')).toBeVisible();
  await expect(page.locator('#recherche-card .selection-bar')).toBeHidden();
  await expect(page.locator('#recherche-card .card-toolbar button', { hasText: 'Auswählen' })).toHaveCount(0);

  await row(made.a).locator('.research-item-select').check();
  await expect(page.locator('#recherche-card .selection-bar')).toBeVisible();
  await row(made.b).locator('.research-item-select').check();
  await expect(page.locator('#recherche-card .research-detail')).toHaveCount(0);
  await expect(page.locator('#recherche-card .selection-bar__all')).toContainText('2');

  await page.locator('#recherche-card .selection-bar .filter-search-input').fill('bulktag');
  await page.locator('#recherche-card .selection-bar').getByRole('button', { name: 'Schlagwort hinzufügen' }).click();
  await expect.poll(async () => page.evaluate(async (ids) => {
    const rows = await fetch(`/research?book_id=${ids.book}&tag=bulktag`).then(r => r.json());
    return rows.map(r => r.id).sort((x, y) => x - y);
  }, { book: bookId })).toEqual([made.a, made.b].sort((x, y) => x - y));

  // Nach der Aktion ist die Auswahl leer, die Leiste weg — erneut markieren und archivieren.
  await expect(page.locator('#recherche-card .selection-bar')).toBeHidden();
  await row(made.a).locator('.research-item-select').check();
  await row(made.b).locator('.research-item-select').check();
  await page.locator('#recherche-card .selection-bar').getByRole('button', { name: 'Archivieren' }).click();
  await expect(row(made.a)).toHaveCount(0);
  await expect(row(made.b)).toHaveCount(0);
  await expect(row(made.c)).toBeVisible();

  // Die Sammelaktion ist EIN Undo-Schritt: beide kommen zurueck.
  await page.locator('#recherche-card .card-header [aria-label="Rückgängig"]').click();
  await expect(row(made.a)).toBeVisible();
  await expect(row(made.b)).toBeVisible();

  // Link-Pruefung und Abgleich stehen im Werkzeug-Menue der Toolbar.
  const tools = page.locator('#recherche-card .card-toolbar [aria-label="Werkzeuge fürs ganze Board"]');
  await tools.click();
  const toolsMenu = page.locator('#recherche-card .card-toolbar .context-menu--dropdown');
  await expect(toolsMenu.getByRole('menuitem', { name: 'Links prüfen' })).toBeVisible();
  await expect(toolsMenu.getByRole('menuitem', { name: 'Mit Manuskript abgleichen' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Suche ohne Treffer: eigene Meldung mit «Filter zurücksetzen», kein
  // Leerzustand des leeren Buchs; der Umschalter bleibt stehen.
  await page.locator('#recherche-card .filter-bar .filter-search-input').fill('zzzkeintreffer');
  const noMatch = page.locator('#recherche-card .recherche-no-match');
  await expect(noMatch).toBeVisible();
  await expect(page.locator('#recherche-card .card-empty')).toBeHidden();
  await expect(page.locator('#recherche-card .entity-view-toggle')).toBeVisible();
  await expect(page.locator('#recherche-card .filter-count')).toContainText('0 von');
  await noMatch.getByRole('button', { name: 'Filter zurücksetzen' }).click();
  await expect(row(made.c)).toBeVisible();
  await expect(noMatch).toBeHidden();
});
