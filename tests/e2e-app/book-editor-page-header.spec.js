// Kopfzeile eines Abschnitts im BUCHEDITOR gegen die ECHTE App (volles CSS):
// Name und Ideen-Zähler stehen links beisammen, Speicherstatus (samt «Leer
// speichern») rechts. Die Zeile verteilt ihre Kinder nicht über die Breite —
// ein drittes Kind darf nicht allein in der Mitte landen.

const { test, expect } = require('@playwright/test');

const card = (page) => page.locator('.card--bookeditor');

async function openBookEditor(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => window.__app && Array.isArray(window.Alpine.store('nav').books) && window.Alpine.store('nav').books.length > 0,
    null, { timeout: 30000 },
  );
  const bookId = await page.evaluate(() => window.Alpine.store('nav').books[0].id);
  await page.evaluate((id) => { location.hash = '#book/' + id; }, bookId);
  await page.waitForFunction(
    (id) => String(window.Alpine.store('nav').selectedBookId) === String(id)
            && Array.isArray(window.Alpine.store('nav').pages) && window.Alpine.store('nav').pages.length > 0,
    bookId, { timeout: 20000 },
  );
  await page.evaluate(() => window.__app.toggleBookEditorCard());
  await expect(card(page).locator('.book-editor-page-body').first()).toBeVisible({ timeout: 15000 });
}

test('Ideen-Zähler sitzt neben dem Namen, Status rechts', async ({ page }) => {
  await openBookEditor(page);
  const pageId = await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).blocks.find(b => b.pageId).pageId);
  await page.evaluate((pid) => {
    const b = window.Alpine.store('badges');
    b.ideenCounts = { ...(b.ideenCounts || {}), [pid]: 2 };
  }, pageId);
  const header = card(page).locator('.book-editor-page-header').filter({ has: page.locator('.ideen-count-badge:visible') });
  await expect(header).toHaveCount(1);

  const geo = await header.evaluate((h) => {
    const box = (el) => el.getBoundingClientRect();
    return {
      row: box(h),
      name: box(h.querySelector('.book-editor-page-name')),
      badge: box(h.querySelector('.ideen-count-badge')),
      status: box(h.querySelector('.book-editor-page-status')),
    };
  });
  // Zähler direkt hinter dem Namen (Abstand = gap), nicht in der Zeilenmitte.
  expect(geo.badge.left - geo.name.right).toBeLessThan(24);
  // Status schliesst rechts ab.
  expect(geo.row.right - geo.status.right).toBeLessThan(2);
});
