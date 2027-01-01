// „Buch offline halten" end-to-end: echter Service Worker, echte App, Netz weg.
//
// WARUM HIER: Der SW ist auf localhost per Default aus (boot/sw-register.js) —
// keine andere Schicht sieht, ob ein angeheftetes Buch nach einem Reload ohne
// Netz wirklich lesbar ist. Die Unit-Tests (sw-offline-books.test.mjs) prüfen
// die Bausteine einzeln; hier zählt die Kette: Seitenbaum-Knopf → SW-Sync →
// Reload offline → Shell aus dem Precache → Baum + ein NIE geöffneter
// Abschnitt aus dem Offline-Cache.
//
// Nur Chromium: Playwrights `setOffline` greift in Firefox nicht verlässlich
// auf Service-Worker-Fetches durch.
const { test, expect } = require('@playwright/test');
const { bootApp, waitBooted, selectSeededBook } = require('./_helpers/app');

test('angeheftetes Buch ist nach Reload ohne Netz lesbar, auch ein nie geöffneter Abschnitt', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'SW-Offline nur in Chromium verlässlich steuerbar');
  test.setTimeout(180000);

  await bootApp(page);
  const bookId = await selectSeededBook(page);

  // SW einschalten (lokal sonst aus) und warten, bis er die Seite kontrolliert:
  // Erst-Install übernimmt eine offene Seite bewusst nicht (kein clients.claim).
  await page.evaluate(() => localStorage.setItem('sw', '1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitBooted(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitBooted(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 60000 });
  await page.waitForFunction(() => window.Alpine.store('session').offlineCapable === true);

  // Buch per Seitenbaum-Knopf anheften und auf den fertigen Sync warten. Der
  // Knopf ist der Anheft-Schalter (`aria-pressed`); sein Icon zeigt schon
  // `cloud-check`, wenn die Automatik das geöffnete Buch offline hält — darum
  // nicht übers Icon suchen. Aus demselben Grund kann `offlineBooks[id].at`
  // schon vor dem Klick stehen: fertig ist erst der Sync der Anheftung.
  await page.evaluate((id) => { location.hash = '#book/' + id; }, bookId);
  const btn = page.locator('.card-actions button[aria-pressed]:has(use[href*="/icons.svg#cloud-"])');
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
  await btn.click();
  await page.waitForFunction((id) => {
    const s = window.Alpine.store('session');
    const k = String(id);
    return s.offlinePinned.includes(k) && !s.offlineProgress[k] && !!s.offlineBooks[k]?.at;
  }, bookId, { timeout: 60000 });
  await expect(page.locator('.card-actions button:has(use[href="/icons.svg#cloud-check"])')).toHaveAttribute('aria-pressed', 'true');

  // Einen Abschnitt wählen, der in dieser Sitzung nie geöffnet wurde: der
  // kann nur aus dem Offline-Cache kommen, nicht aus dem CONTENT_CACHE.
  const target = await page.evaluate(() => {
    const pages = window.Alpine.store('nav').pages;
    return pages[pages.length - 1].id;
  });

  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitBooted(page);
  await page.evaluate(([b, p]) => { location.hash = `#book/${b}/page/${p}`; }, [bookId, target]);
  await page.waitForFunction(
    (p) => String(window.__app.currentPage?.id) === String(p) && window.__app.pageContentLoading === false,
    target, { timeout: 30000 },
  );
  expect(await page.evaluate(() => window.__app.pageLoadError)).toBe(false);
  await context.setOffline(false);
});

// Erst-Install: der SW übernimmt die offene Seite bewusst nicht (kein
// clients.claim), dasselbe gilt nach jedem harten Reload. Der Knopf hängt
// darum am aktiven Worker der Registrierung, nicht am Controller — sonst fehlte
// er genau dann, und der Sync-Fortschritt käme in diesem Tab nie an.
test('Offline-Knopf erscheint und synct auch ohne Controller (Erst-Install)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'SW-Offline nur in Chromium verlässlich steuerbar');
  test.setTimeout(120000);

  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await page.evaluate(() => localStorage.setItem('sw', '1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitBooted(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(false);
  await page.waitForFunction(() => window.Alpine.store('session').offlineCapable === true, null, { timeout: 30000 });

  await page.evaluate((id) => { location.hash = '#book/' + id; }, bookId);
  const btn = page.locator('.card-actions button[aria-pressed]:has(use[href*="/icons.svg#cloud-"])');
  await expect(btn).toBeVisible();
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
  await btn.click();
  await page.waitForFunction((id) => {
    const s = window.Alpine.store('session');
    const k = String(id);
    return s.offlinePinned.includes(k) && !s.offlineProgress[k] && !!s.offlineBooks[k]?.at;
  }, bookId, { timeout: 60000 });
});
