// Meine Statistik → «Bücher & Ziele»: Buchname springt in die Übersicht des
// Buchs, die Ziel-Zelle in die Bucheinstellungen auf den Reiter «Ziele». Beide
// wechseln vorher ins angeklickte Buch (app-navigation.js#_switchToBook).
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

// Zweites Seed-Buch (LOCAL_DEV_SEED legt zwei eigene Bücher mit Text an; ein
// leeres neues Buch hat noch keine Statistik-Zeile).
const otherBook = (page) => page.evaluate(() => {
  const b = window.Alpine.store('nav').books[1];
  return { id: b.id, name: b.name };
});

async function openGoalsRow(page, name) {
  // Nachfassen: ein eben angestossener Buchwechsel landet evtl. noch auf der
  // Übersicht und schliesst die gerade geöffnete Karte wieder.
  const card = page.locator('.card--mystats');
  await expect(async () => {
    await page.evaluate(() => { if (!window.__app.showMyStatsCard) window.__app.toggleMyStatsCard(); });
    await expect(card).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15000 });
  const row = card.locator('.mystats-goals-table tbody tr').filter({ hasText: name });
  await expect(row).toHaveCount(1, { timeout: 20000 });
  return row;
}

test('Buchname öffnet die Übersicht des angeklickten Buchs', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const { id: otherId, name } = await otherBook(page);

  const row = await openGoalsRow(page, name);
  await row.locator('.mystats-goals-book .mystats-goals-link').click();

  await expect(page.locator('.card--bookoverview')).toBeVisible();
  await expect(page.locator('.card--mystats')).toBeHidden();
  await expect.poll(() => page.evaluate(() => String(window.Alpine.store('nav').selectedBookId)))
    .toBe(String(otherId));
  await expect.poll(() => page.evaluate(() => window.__app.currentBookRole)).toBe('owner');
});

test('Ziel-Zelle öffnet die Bucheinstellungen des Buchs auf dem Reiter Ziele', async ({ page }) => {
  await bootApp(page);
  const seededId = await selectSeededBook(page);
  const seededName = await page.evaluate(() => window.Alpine.store('nav').books[0].name);
  const { id: otherId } = await otherBook(page);
  // Vom anderen Buch aus starten: der Sprung muss das Buch wechseln.
  await page.evaluate((id) => { location.hash = '#book/' + id; }, otherId);
  await expect.poll(() => page.evaluate(() => String(window.Alpine.store('nav').selectedBookId)))
    .toBe(String(otherId));

  const row = await openGoalsRow(page, seededName);
  await row.locator('td').nth(2).locator('.mystats-goals-link').click();

  const settings = page.locator('.card--settings');
  await expect(settings).toBeVisible();
  await expect.poll(() => page.evaluate(() =>
    window.Alpine.$data(document.querySelector('.card--settings')).bookSettingsTab)).toBe('goals');
  await expect.poll(() => page.evaluate(() => String(window.Alpine.store('nav').selectedBookId)))
    .toBe(String(seededId));
});

// Buchwechsel per Adresse (Zurück, Link): der Baum lädt noch, da öffnet der User
// schon eine Karte. Die Landung auf der Übersicht darf sie nicht wieder schliessen.
test('Karte geöffnet, während der Buchwechsel noch lädt: sie bleibt offen', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const { id: otherId } = await otherBook(page);
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route(`**/content/books/${otherId}/tree*`, async (route) => { await held; await route.fallback(); });
  const treeAsked = page.waitForRequest(r => r.url().includes(`/content/books/${otherId}/tree`));
  await page.evaluate((id) => { location.hash = '#book/' + id; }, otherId);
  await treeAsked;
  await page.evaluate(() => window.__app.toggleMyStatsCard());
  await expect(page.locator('.card--mystats')).toBeVisible();
  release();
  await page.waitForFunction(() => !window.__app._applyingHash);
  await page.waitForTimeout(500);
  await expect(page.locator('.card--mystats')).toBeVisible();
  await expect(page.locator('.card--bookoverview')).toBeHidden();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#meine-statistik');
});

// Zwei Buchwechsel dicht hintereinander (zweimal Zurück): der zweite startet, bevor
// der erste fertig ist. Danach gleicht der Router die Adresse nochmals ab und darf
// die inzwischen geöffnete Karte dabei nicht für den überholten Sprung halten.
test('Karte geöffnet, während sich zwei Buchwechsel überlappen: sie bleibt offen', async ({ page }) => {
  await bootApp(page);
  const seededId = await selectSeededBook(page);
  await page.waitForFunction(() => !window.__app._applyingHash);
  const { id: otherId } = await otherBook(page);
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route('**/content/books/*/tree*', async (route) => { await held; await route.fallback().catch(() => {}); });
  for (const id of [otherId, seededId]) {
    const asked = page.waitForRequest(r => r.url().includes(`/content/books/${id}/tree`));
    await page.evaluate((b) => { location.hash = '#book/' + b; }, id);
    await asked;
  }
  await page.evaluate(() => window.__app.toggleMyStatsCard());
  await expect(page.locator('.card--mystats')).toBeVisible();
  release();
  await page.waitForFunction(() => !window.__app._applyingHash && !window.__app._hashJumps);
  await page.waitForTimeout(500);
  await expect(page.locator('.card--mystats')).toBeVisible();
  await expect(page.locator('.card--bookoverview')).toBeHidden();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#meine-statistik');
});
