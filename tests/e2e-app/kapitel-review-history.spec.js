// Kapitel-Bewertung: Verlauf gegen die ECHTE App
// (siehe playwright.app.config.js).
//
// Prüft am gerenderten Template-Baum (verschachteltes x-for/x-if), was nur
// dort sichtbar ist:
//   - alle Bewertungen, auch die jüngste, stehen zugeklappt im Verlauf,
//   - der Text öffnet nur über die Zeile und ist nach Kapitelwechsel und
//     Schliessen/Öffnen der Karte wieder zu,
//   - die Notenänderung erscheint nur zwischen vergleichbaren Läufen (gleicher
//     Umfang, gleiches Modell).

const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');
const { bootApp, selectSeededBook, json } = require('./_helpers/app');

test.describe.configure({ mode: 'serial' });


function review(note, summary, extra = {}) {
  return {
    gesamtnote: note, gesamtnote_begruendung: 'b', zusammenfassung: summary,
    staerken: [], schwaechen: [], empfehlungen: [], fazit: 'f', ...extra,
  };
}

test('Bewertungen immer zugeklappt, Öffnen nur über die Zeile, Trend nur bei gleichem Umfang', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ch = await page.evaluate(() =>
    window.Alpine.store('nav').tree.find(i => i.type === 'chapter' && !i.solo && (i.pages || []).length));
  const cid = ch.id;

  const history = {
    [cid]: [
      // newest-first
      { id: 3, chapter_id: cid, reviewed_at: '2026-10-03T10:00:00.000Z', model: 'm1',
        review_json: review(5, 'NEUESTE-ZUSAMMENFASSUNG', { includeSubchapters: false }) },
      // gleicher Umfang + Modell wie #1 → Trend an Eintrag #2 (gegenüber #1)
      { id: 2, chapter_id: cid, reviewed_at: '2026-10-02T10:00:00.000Z', model: 'm1',
        review_json: review(4, 'MITTLERE', { includeSubchapters: false }) },
      // anderer Umfang → kein Trend an Eintrag #2
      { id: 1, chapter_id: cid, reviewed_at: '2026-10-01T10:00:00.000Z', model: 'm1',
        review_json: review(2, 'ALTE', { includeSubchapters: true }) },
    ],
  };
  await page.route(`**/history/chapter-reviews/${bookId}`, json(history));

  await page.evaluate((id) => {
    window.__app.kapitelReviewChapterId = String(id);
    return window.__app.toggleKapitelReviewCard();
  }, cid);

  const card = page.locator('.card--kapitel');
  const items = card.locator('.history-item');
  await expect(items).toHaveCount(3, { timeout: 20000 });
  const newest = card.getByText('NEUESTE-ZUSAMMENFASSUNG');
  await expect(items.nth(0)).toBeVisible();
  await expect(newest).toBeHidden();

  // Öffnen und Schliessen über die Zeile.
  await items.nth(0).locator('.history-item-open').click();
  await expect(newest).toBeVisible();
  await items.nth(0).locator('.history-item-open').click();
  await expect(newest).toBeHidden();

  // Kapitelwechsel klappt zu.
  await items.nth(0).locator('.history-item-open').click();
  await expect(newest).toBeVisible();
  await page.evaluate(() => { window.__app.kapitelReviewChapterId = ''; });
  await expect(items).toHaveCount(0);
  await page.evaluate((id) => { window.__app.kapitelReviewChapterId = String(id); }, cid);
  await expect(items).toHaveCount(3);
  await expect(newest).toBeHidden();

  // Karte schliessen und wieder öffnen klappt zu.
  await items.nth(0).locator('.history-item-open').click();
  await expect(newest).toBeVisible();
  await page.evaluate(() => window.__app.toggleKapitelReviewCard());
  await expect(card).toBeHidden();
  await page.evaluate(() => window.__app.toggleKapitelReviewCard());
  await expect(items.nth(0)).toBeVisible();
  await expect(newest).toBeHidden();

  // Geteilte Lauf-Zeile: Löschen als Symbol in der Zeile, nicht im Detail.
  await expect(items.nth(0).locator(':scope > .history-item-delete')).toHaveCount(1);
  await expect(card.locator('.history-detail .history-item-delete')).toHaveCount(0);

  // #3 gegenüber #2 (gleicher Umfang + Modell) → Trend +1.
  await expect(items.nth(0).locator('.review-trend')).toContainText('+1');
  // #2 hat einen Vorgänger mit anderem Umfang, #1 keinen → kein Trend.
  await expect(items.nth(1).locator('.review-trend')).toHaveCount(0);
  await expect(items.nth(2).locator('.review-trend')).toHaveCount(0);
  const withSubs = await page.evaluate(() => window.__app.t('kapitelReview.scopeWithSubs'));
  await expect(items.nth(2).getByText(withSubs)).toBeVisible();

  // Der Bewerten-Knopf heisst „Neu bewerten", obwohl in dieser Sitzung kein Lauf war.
  const rerun = await page.evaluate(() => window.__app.t('kapitelReview.rerun'));
  await expect(card.locator(`button[aria-label="${rerun}"]`)).toBeVisible();

  guard.assertClean();
});
