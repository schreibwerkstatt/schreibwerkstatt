// ⌘/Strg+F gegen die ECHTE App: springt ins Suchfeld der offenen Karte
// (public/js/filter-search-hotkey.js). Regeln im Einzelnen: Unit-Test gleichen Namens.
//
// WARUM DIESE SCHICHT: die Karten bleiben nach dem Schliessen im DOM (`x-show`),
// und die Editoren hören auf dieselbe Taste — nur die gebootete App zeigt, dass
// das Feld der gerade offenen Karte drankommt und der Editor seines behält.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

// [Öffnen, Flag, Katalog im Store]: das Seed-Buch hat keine Figuren, Szenen usw.,
// und eine leere Karte zeigt keine Filterleiste.
const CARDS = [
  ['toggleFiguresCard', 'showFiguresCard', 'figuren'],
  ['toggleOrteCard', 'showOrteCard', 'orte'],
  ['toggleSzenenCard', 'showSzenenCard', 'szenen'],
  ['toggleSongsCard', 'showSongsCard', 'songs'],
  ['toggleRechercheCard', 'showRechercheCard'],
  ['toggleSourcesCard', 'showSourcesCard'],
  ['toggleBookOrganizerCard', 'showBookOrganizerCard'],
  ['toggleSearchCard', 'showSearchCard'],
  ['toggleMyBooksCard', 'showMyBooksCard'],
];
const FIELD = 'input[data-hotkey="filterSearch"]:visible';
const ENTRY = {
  figuren: { id: 'f1', name: 'Anna', typ: 'hauptfigur', beziehungen: [], eigenschaften: [], kapitel: [] },
  orte: { id: 'o1', name: 'Hafen', typ: 'stadt', figuren: [], kapitel: [] },
  szenen: { id: 1, titel: 'Ankunft', wertung: 'stark', fig_ids: [], ort_ids: [] },
  songs: { id: 's1', titel: 'Heroes', interpret: 'Bowie', figuren: [], kapitel: [] },
};

test('Strg+F springt je Karte ins Suchfeld, im Notebook-Editor in dessen Suchleiste', async ({ page }) => {
  test.setTimeout(90000);
  await bootApp(page);
  await selectSeededBook(page);
  for (const [toggle, flag, store] of CARDS) {
    await page.evaluate((m) => window.__app[m](), toggle);
    await expect.poll(() => page.evaluate((f) => window.__app[f], flag)).toBe(true);
    const field = page.locator(FIELD).first();
    // Nachfassen: der Katalog, den die Karte beim Öffnen lädt, kann den Eintrag wieder ersetzen.
    await expect(async () => {
      if (store) await page.evaluate(([k, e]) => { window.Alpine.store('catalog')[k] = [e]; }, [store, ENTRY[store]]);
      await expect(field, flag).toBeVisible({ timeout: 1000 });
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Control+f');
      await expect(field, flag).toBeFocused({ timeout: 1000 });
    }).toPass({ timeout: 15000 });
  }

  await page.evaluate(() => window.__app.selectPage(window.Alpine.store('nav').pages[0]));
  await expect(page.locator('.page-content-view:visible').first()).toBeVisible();
  await expect(page.locator(FIELD)).toHaveCount(0);
  await page.keyboard.press('Control+f');
  await expect(page.locator('[role="search"] input:visible').first()).toBeFocused();
});
