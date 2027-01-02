// Icons, die NACH einem Netzverlust neu gemountet werden, in einem Tab, den
// der Service Worker NICHT steuert (Hard-Reload, erster Load nach Deploy,
// gescheiterte SW-Installation).
//
// Jedes neu gemountete `<use href="/icons.svg#…">` holt den Sprite erneut.
// Darf der Browser ihn nur nach Revalidierung nutzen (`no-cache`), scheitert
// das offline: die Buttons der Notebook-Edit-Leiste (Speichern, Abbrechen …)
// bleiben ohne Icon, nur der Tooltip geht noch. Der Server liefert den Sprite
// deshalb mit `stale-while-revalidate` (server.js#staticServe).
// Mutationsgeprüft: mit `Cache-Control: no-cache` für icons.svg wird der Test rot.
//
// Nur Chromium: `setOffline` und das SWR-Verhalten des HTTP-Caches sind hier
// verlässlich nachstellbar.
const { test, expect } = require('@playwright/test');
const { bootApp, selectSeededBook } = require('./_helpers/app');

function editBarIconSizes(page) {
  return page.evaluate(() => [...document.querySelectorAll('#editor-card .action-group use')]
    .filter((use) => use.closest('svg')?.getClientRects().length)
    .map((use) => {
      const b = use.getBBox();
      return { icon: use.getAttribute('href'), w: Math.round(b.width), h: Math.round(b.height) };
    }));
}

test.afterEach(async ({ context }) => {
  await context.setOffline(false).catch(() => {});
});

test('Edit-Leiste des Notebook-Editors zeigt Icons nach Netzverlust (Tab ohne SW)', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Offline-HTTP-Cache nur in Chromium verlässlich steuerbar');
  test.setTimeout(120000);

  await bootApp(page);
  await selectSeededBook(page);
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller), 'Test braucht einen ungesteuerten Tab').toBe(false);

  await page.evaluate(async () => {
    const pages = window.Alpine.store('nav').pages;
    await window.__app.selectPage(pages[pages.length - 1]);
  });
  await page.waitForFunction(
    () => window.__app.showEditorCard === true && window.__app.pageContentLoading === false && window.__app.originalHtml != null,
    null, { timeout: 30000 },
  );

  await context.setOffline(true);
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForFunction(() => window.__app.editMode === true, null, { timeout: 15000 });

  await expect.poll(async () => {
    const icons = await editBarIconSizes(page);
    return icons.some((i) => i.icon === '/icons.svg#check') && icons.every((i) => i.w > 0 && i.h > 0);
  }, { timeout: 5000 }).toBe(true);

  await page.evaluate(() => window.__app.cancelEdit());
});

// Chromium gibt die Cache-Kopie nach der ersten gescheiterten Rückfrage nur noch
// 60 s heraus; danach scheitert jede Sprite-Anfrage. `page.route` umgeht den
// HTTP-Cache und stellt genau das ohne Wartezeit her.
test('Einklapp-Icon des Seitenbaums bleibt, wenn der Sprite nicht mehr ladbar ist (Tab ohne SW)', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller), 'Test braucht einen ungesteuerten Tab').toBe(false);

  let blocked = 0;
  await page.route('**/icons.svg', (route) => { blocked += 1; return route.abort(); });
  const width = () => page.evaluate(() => document.querySelector('.sidebar-hide-btn use').getBBox().width);
  for (let i = 1; i <= 3; i += 1) {
    const before = blocked;
    await page.evaluate(() => window.__app.toggleSidebar());
    await expect.poll(() => blocked, 'Wechsel fragt den Sprite neu an').toBeGreaterThan(before);
    await expect.poll(width, { message: `Icon nach Wechsel ${i}`, timeout: 5000 }).toBeGreaterThan(0);
  }
});
