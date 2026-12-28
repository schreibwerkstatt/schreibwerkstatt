// Recherche-Liste: «Eingearbeitete ausblenden» / «Verworfene ausblenden» im
// Ansichts-Menue — gegen die ECHTE App (x-for der Liste, Menue-Fragment,
// Persistenz ueber einen Reload, Status-Board mit vollem Bestand).
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

let created = [];
test.afterEach(async ({ page }) => {
  const ids = created;
  created = [];
  await page.evaluate(async (list) => {
    for (const id of list) await fetch(`/research/${id}`, { method: 'DELETE' });
  }, ids).catch(() => {});
});

test('recherche: erledigte Stufen lassen sich in der Liste ausblenden, das Status-Board zeigt sie weiter', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const made = await page.evaluate(async (id) => {
    const send = (url, method, payload) => fetch(url, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }).then(r => r.json());
    const out = {};
    for (const status of ['offen', 'eingearbeitet', 'verworfen']) {
      const row = await send('/research', 'POST', { book_id: id, kind: 'note', title: `Hide ${status}` });
      if (status !== 'offen') await send(`/research/${row.id}`, 'PATCH', { status });
      out[status] = row.id;
    }
    return out;
  }, bookId);
  created = Object.values(made);

  const open = () => page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
  const row = (id) => page.locator(`.recherche-list [data-research-id="${id}"]`);
  const viewBtn = page.locator('#recherche-card .view-menu-toggle');
  const toggle = (name) => page.locator('#recherche-card .view-menu-panel').getByRole('menuitemcheckbox', { name });

  await open();
  await expect(row(made.eingearbeitet)).toBeVisible();
  await viewBtn.click();
  await toggle('Eingearbeitete ausblenden').click();
  await expect(row(made.eingearbeitet)).toHaveCount(0);
  await expect(row(made.verworfen)).toBeVisible();
  await toggle('Verworfene ausblenden').click();
  await expect(row(made.verworfen)).toHaveCount(0);
  await expect(row(made.offen)).toBeVisible();
  await expect(viewBtn.locator('.count-badge')).toHaveText('2');
  await page.keyboard.press('Escape');

  // Alle Treffer ausgeblendet: Meldung mit Rueckweg statt leerer Flaeche.
  const search = page.locator('#recherche-card .filter-bar .filter-search-input').first();
  await search.fill('verworfen');
  const hidden = page.locator('#recherche-card .recherche-no-match').filter({ hasText: 'ausgeblendet' });
  await expect(hidden).toBeVisible();
  await search.fill('');
  await expect(row(made.offen)).toBeVisible();
  await expect(hidden).toBeHidden();

  // Gemerkt pro Buch.
  await page.reload();
  await open();
  await expect(row(made.offen)).toBeVisible();
  await expect(row(made.eingearbeitet)).toHaveCount(0);

  // Permalink auf ein ausgeblendetes Fundstueck zeigt es trotzdem.
  await page.evaluate(([b, i]) => { location.hash = `#book/${b}/recherche/${i}`; }, [bookId, made.eingearbeitet]);
  await expect(row(made.eingearbeitet)).toBeVisible();

  // Status-Board: voller Bestand.
  await page.evaluate(() => { window.Alpine.$data(document.querySelector('#recherche-card')).viewMode = 'status'; });
  await expect(page.locator(`[data-research-card-id="${made.eingearbeitet}"]`)).toBeVisible();
  await expect(page.locator(`[data-research-card-id="${made.verworfen}"]`)).toBeVisible();
  await page.evaluate(() => { window.Alpine.$data(document.querySelector('#recherche-card')).viewMode = 'list'; });
});
