// Sprung-Filter bleiben nicht kleben — gegen die ECHTE App (filter-persist.js
// #markJumpFilter/#dropJumpFiltersOf, card-lifecycle + app-init-Watch, Toggle).
// Ein Sprung (Recherche-Plakette am Abschnitt, Figur im Kapitel) filtert die
// Karte, bis sie geschlossen oder erneut angeklickt wird. Gespeichert bleibt der Stand der Filterleiste:
// nach dem Schliessen und nach einem Neuladen steht er wieder da. Ohne das kam
// ein Sprung-Filter beim nächsten normalen Öffnen unsichtbar zurück.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('Recherche: Abschnitts-Sprung filtert nur bis zum Schliessen', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const pageId = await page.evaluate(async (bid) => {
    const item = await fetch('/research', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: bid, kind: 'fact', title: 'Sprung-Filter' }),
    }).then(r => r.json());
    const pid = window.Alpine.store('nav').pages[0].id;
    await fetch(`/research/${item.id}/links`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target_kind: 'page', target_id: pid }),
    });
    return pid;
  }, bookId);
  const filters = () => page.evaluate(() => {
    const d = window.Alpine.$data(document.querySelector('#recherche-card'));
    return { linked: d.filterLinked, kind: d.filterKind };
  });

  await page.evaluate((bid) => { location.hash = `#book/${bid}/recherche`; }, bookId);
  await expect(page.locator('#recherche-card .recherche-list [data-research-id]').first()).toBeVisible();
  // Leiste: Art «Fakt» — das ist der gespeicherte Stand.
  await page.evaluate(() => {
    const d = window.Alpine.$data(document.querySelector('#recherche-card'));
    d.filterKind = 'fact'; d.applyFilters();
  });

  await page.evaluate((pid) => window.__app.openRechercheForPage(pid), pageId);
  await expect.poll(filters).toEqual({ linked: `page:${pageId}`, kind: '' });

  await page.evaluate(() => { window.__app.showRechercheCard = false; });
  await expect.poll(filters).toEqual({ linked: '', kind: 'fact' });

  // Erneuter Klick auf die offene Karte (Kachel/Pill/Palette) = «zeig mir die Karte».
  await page.evaluate((pid) => window.__app.openRechercheForPage(pid), pageId);
  await expect.poll(filters).toEqual({ linked: `page:${pageId}`, kind: '' });
  await page.evaluate(() => window.__app.toggleRechercheCard());
  await expect.poll(filters).toEqual({ linked: '', kind: 'fact' });
  await expect.poll(() => page.evaluate(() => window.__app.showRechercheCard)).toBe(true);

  // Auch ohne Schliessen nie gespeichert: Sprung, dann Neuladen.
  await page.evaluate((pid) => window.__app.openRechercheForPage(pid), pageId);
  await expect.poll(filters).toEqual({ linked: `page:${pageId}`, kind: '' });
  await page.reload();
  await expect(page.locator('#recherche-card')).toBeVisible();
  await expect.poll(filters).toEqual({ linked: '', kind: 'fact' });
});

test('Figuren: Sprung aus dem Präsenz-Raster filtert nur bis zum Schliessen', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const chapterId = await page.evaluate(() => window.Alpine.store('nav').tree.find(n => n.type === 'chapter')?.id);
  expect(chapterId).toBeTruthy();
  const filters = () => page.evaluate(() => {
    const f = window.Alpine.store('catalogUi').figurenFilters;
    return { kapitelId: f.kapitelId, suche: f.suche };
  });

  await page.evaluate(() => { window.Alpine.store('catalogUi').figurenFilters.suche = 'abc'; });
  await page.evaluate((cid) => window.__app.openFigurMitKapitel('fig_none', cid), chapterId);
  await expect.poll(filters).toEqual({ kapitelId: chapterId, suche: '' });

  await page.evaluate(() => { window.__app.showFiguresCard = false; });
  await expect.poll(filters).toEqual({ kapitelId: '', suche: 'abc' });

  // Erneuter Klick auf die offene Karte nimmt den Sprung-Filter ebenso zurück.
  await page.evaluate((cid) => window.__app.openFigurMitKapitel('fig_none', cid), chapterId);
  await expect.poll(filters).toEqual({ kapitelId: chapterId, suche: '' });
  await page.evaluate(() => window.__app.toggleFiguresCard());
  await expect.poll(filters).toEqual({ kapitelId: '', suche: 'abc' });
});
