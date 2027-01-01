// Verlaufszeilen (DESIGN.md «History-Item-List»): kein Knopf im Knopf.
//
// Die Zeile `.history-item` ist nur Maus-Abkürzung und trägt keine Rolle; der
// Tastatur- und Screenreader-Weg ist der innere Öffnen-Knopf
// `.history-item-open`. Löschen (und im Prüf-Verlauf der Erledigt-Schalter)
// stehen als Geschwister daneben, nicht darin.
//
// Geprüft am echten Template-Baum:
//   - Semantik: Zeile ohne role/tabindex, kein Knopf in einem Knopf, Öffnen-Knopf
//     mit Namen und Zustand (aria-expanded beim Aufklappen darunter, aria-pressed
//     beim Laden ins Panel bzw. bei der Auswahl).
//   - Tastatur: Enter am Öffnen-Knopf schaltet, Tab erreicht Löschen und blendet
//     es ein (hover-reveal über :focus-within), Fokusring am Öffnen-Knopf.
//   - Maus: Klick auf die Fläche und auf den Öffnen-Knopf schalten je genau einmal.
//   - Geometrie mobil: Löschen klebt bei gescrollter Zeile rechts (Innenkante)
//     und ist das Element unter dem Zeiger — Wächter, dass der Umbau die
//     Geometrie nicht verschiebt.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook, focusUntilItSticks, json } = require('./_helpers/app');

const NESTED = 'button button, button [role="button"], [role="button"] button, [role="button"] [role="button"]';

async function openBookReview(page, { model = 'modell-b' } = {}) {
  await bootApp(page);
  await selectSeededBook(page);
  // Verlauf über die Antwort seeden, nicht über den State: die Karte lädt ihn
  // beim Öffnen selbst und überschriebe ihn.
  const review = (note, z) => ({ gesamtnote: note, gesamtnote_begruendung: 'b', zusammenfassung: z,
    staerken: [], schwaechen: [], empfehlungen: [], fazit: 'f' });
  await page.route('**/history/review/*', json([
    { id: 9402, reviewed_at: '2026-10-02T10:00:00.000Z', model, review_json: review(5, 'ZWEITE') },
    { id: 9401, reviewed_at: '2026-10-01T10:00:00.000Z', model: 'modell-a', review_json: review(3, 'ERSTE') },
  ]));
  await page.evaluate(() => window.__app.toggleBookReviewCard());
  const card = page.locator('.card--review');
  await expect(card).toBeVisible();
  const rows = card.locator('.card-history-section .history-item');
  await expect(rows).toHaveCount(2);
  return { card, row: rows.first() };
}

test('Lauf-Verlauf (Aufklappen): Semantik, Tastatur, Fokusring, Maus', async ({ page }) => {
  const { row } = await openBookReview(page);
  const open = row.locator(':scope > .history-item-open');
  const del = row.locator(':scope > .history-item-delete');

  // Semantik: die Zeile ist kein Knopf, nichts Bedienbares steckt in einem Knopf.
  await expect(row).not.toHaveAttribute('role', /.*/);
  await expect(row).not.toHaveAttribute('tabindex', /.*/);
  await expect(row.locator(NESTED)).toHaveCount(0);
  await expect(open).toHaveCount(1);
  await expect(open).toHaveJSProperty('tagName', 'BUTTON');
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  await expect(open).not.toHaveAttribute('aria-pressed', /.*/);
  await expect(open).toHaveAttribute('aria-label', /2026/);
  await expect(del).toHaveCount(1);

  // Tastatur: Enter am Öffnen-Knopf klappt auf und wieder zu.
  await focusUntilItSticks(open);
  await page.keyboard.press('Enter');
  await expect(row).toHaveClass(/history-item--open/);
  await expect(open).toHaveAttribute('aria-expanded', 'true');
  // Fokusring am Öffnen-Knopf (Tastatur-Fokus sichtbar).
  expect(await open.evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe('none');
  await page.keyboard.press('Enter');
  await expect(row).not.toHaveClass(/history-item--open/);
  await expect(open).toHaveAttribute('aria-expanded', 'false');

  // Tab erreicht Löschen und blendet es ein; Enter fragt nach.
  await page.keyboard.press('Tab');
  await expect(del).toBeFocused();
  await expect.poll(() => del.evaluate(el => getComputedStyle(el).opacity)).toBe('1');
  await page.keyboard.press('Enter');
  await expect(page.locator('#app-confirm-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(row).not.toHaveClass(/history-item--open/);

  // Hover tönt die ganze Zeile, nicht zusätzlich das Datum darin.
  await open.hover();
  await expect.poll(() => row.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  // Farbübergang des Knopfs abwarten, sonst misst der Test den Startwert.
  const openBg = await open.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map(a => a.finished));
    return getComputedStyle(el).backgroundColor;
  });
  expect(openBg).toBe('rgba(0, 0, 0, 0)');

  // Maus: Fläche (Modell-Tag) und Öffnen-Knopf schalten je genau einmal.
  await row.locator('.tag', { hasText: 'modell-b' }).click();
  await expect(open).toHaveAttribute('aria-expanded', 'true');
  await open.click();
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  await open.click();
  await expect(open).toHaveAttribute('aria-expanded', 'true');
});

test('Lauf-Verlauf (Laden ins Panel): Öffnen-Knopf ist ein Umschalter (aria-pressed)', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const run = { id: 9501, created_at: '2026-10-03 08:30:00', konflikt_count: 1, model: 'pruef-modell' };
  await page.route('**/plot/consistency-runs?*', json([run]));
  await page.route('**/plot/consistency-runs/9501', json({ ...run, result: { konflikte: [], fazit: 'F', erledigt: [] } }));
  await page.evaluate(() => window.__app.togglePlotCard());
  await page.locator('.card--plot .plot-view-tabs .tabs-btn').nth(2).click();
  await page.locator('.card--plot .plot-konsistenz .plot-check-toggle').click();
  const row = page.locator('.card--plot .history-bar .history-item');
  await expect(row).toHaveCount(1);
  const open = row.locator(':scope > .history-item-open');
  await expect(row).not.toHaveAttribute('role', /.*/);
  await expect(row.locator(NESTED)).toHaveCount(0);
  await expect(open).toHaveAttribute('aria-pressed', 'false');
  await expect(open).not.toHaveAttribute('aria-expanded', /.*/);
  await focusUntilItSticks(open);
  await page.keyboard.press('Enter');
  await expect(row).toHaveClass(/history-item--open/);
  await expect(open).toHaveAttribute('aria-pressed', 'true');
});

test('Prüf-Verlauf: Auswahl als aria-pressed, gesperrt während Übernahme', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => {
    await window.__app.selectPage(window.Alpine.store('nav').pages[0]);
  });
  await page.evaluate(() => {
    const app = window.__app;
    window.__loaded = [];
    app.loadHistoryEntry = (e) => { window.__loaded.push(e.id); app.activeHistoryEntryId = e.id; };
    app.pageHistory = [{ id: 9601, checked_at: '2026-10-05T10:00:00.000Z', error_count: 2, saved: false, model: 'm' }];
  });
  const row = page.locator('.history-bar .history-item').first();
  await expect(row).toBeVisible();
  const open = row.locator(':scope > .history-item-open');
  await expect(row).not.toHaveAttribute('role', /.*/);
  await expect(row.locator(NESTED)).toHaveCount(0);
  await expect(open).toHaveAttribute('aria-pressed', 'false');
  await expect(open).toHaveAttribute('aria-label', /2026/);

  await focusUntilItSticks(open);
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__loaded)).toEqual([9601]);
  await expect(open).toHaveAttribute('aria-pressed', 'true');
  await expect(row).toHaveClass(/history-item--active/);

  // Fläche lädt genau einmal (kein Doppel-Klick über Bubbling).
  await page.evaluate(() => { window.__loaded = []; });
  await row.locator('.badge').click();
  await expect.poll(() => page.evaluate(() => window.__loaded)).toEqual([9601]);

  await page.evaluate(() => { window.__app.saveApplying = 1; });
  await expect(open).toHaveAttribute('aria-disabled', 'true');
  await page.evaluate(() => { window.__app.saveApplying = null; });
  await expect(open).not.toHaveAttribute('aria-disabled', /.*/);
});

test('Mobil: Löschen klebt bei gescrollter Zeile rechts und liegt oben', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { row } = await openBookReview(page, { model: 'ein-sehr-langer-modellname-der-die-zeile-zum-scrollen-bringt-'.repeat(2) });
  const del = row.locator(':scope > .history-item-delete');
  const overflow = await row.evaluate(el => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeGreaterThan(20);
  await row.scrollIntoViewIfNeeded();
  await row.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  // Gemessen wird wiederholt, bis ein nachlaufender Scroll steht.
  const measure = () => row.evaluate((el) => {
    const d = el.querySelector(':scope > .history-item-delete');
    const r = el.getBoundingClientRect();
    const b = d.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const bw = (side) => parseFloat(cs[`border${side}Width`]);
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    // Die Fläche reicht bis an alle drei Kanten der Zeile: jeder Streifen
    // daneben zeigte den darunter durchlaufenden Inhalt.
    return {
      right: Math.abs(r.right - bw('Right') - b.right) < 1,
      top: Math.abs(r.top + bw('Top') - b.top) < 1,
      bottom: Math.abs(r.top + bw('Top') + el.clientHeight - b.bottom) < 1,
      hitIsDelete: !!hit && d.contains(hit),
    };
  });
  const covered = { right: true, top: true, bottom: true, hitIsDelete: true };
  await expect.poll(measure).toEqual(covered);
  // Auch am Anfang der Zeile, wo am meisten Inhalt darunter liegt.
  await row.evaluate(el => { el.scrollLeft = 0; });
  await expect.poll(measure).toEqual(covered);
  await expect(del).toBeVisible();
});
