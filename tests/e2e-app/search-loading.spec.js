// Suchkarte: sichtbar «in Arbeit», solange eine Suche läuft.
//   - Ohne bisherige Treffer steht das Lade-Skelett an der Stelle der Liste
//     (x-skeleton, erscheint nach der gemeinsamen 150-ms-Frist).
//   - Läuft eine neue Suche über alten Treffern, bleiben diese stehen, werden aber
//     deutlich gedimmt (.search-results--stale, aria-busy) — sonst sähe die alte
//     Liste wie das Ergebnis der neuen Anfrage aus. Kein Skelett darüber.
//   - Mit der Antwort: Skelett weg, volle Deckkraft.
// Gilt für Volltext und Sinngemäss (gleiches `loading`-Flag); hier mit abgefangenen,
// absichtlich langsamen /search-Antworten.

const { test, expect } = require('@playwright/test');
const { bootApp } = require('./_helpers/app');

function _hits(prefix, n) {
  return Array.from({ length: n }, (_, i) => ({
    kind: 'page', entity_id: 910000 + i, nav_id: 910000 + i, book_id: 1,
    title: `${prefix} ${i}`, snippet: '', rank: -1,
  }));
}

test('Suchkarte: Skelett ohne Treffer, gedimmte alte Treffer bei neuer Suche', async ({ page }) => {
  await bootApp(page);
  let release = null;
  await page.route(/\/search\?/, async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    await new Promise((r) => { release = r; });
    await route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ hits: _hits(q, 3), fallback: false, more: false }) });
  });

  await page.evaluate(() => window.__app.toggleSearchCard());
  const card = page.locator('.search-results').locator('..');
  const skeleton = card.locator('.entity-skeleton');
  const list = page.locator('.search-results');

  await page.locator('.search-q').fill('Anna');
  await expect(skeleton).toBeVisible();
  await expect(skeleton.locator('.entity-skeleton-row')).toHaveCount(5);
  release();
  await expect(page.locator('.search-hit')).toHaveCount(3);
  await expect(skeleton).toBeHidden();
  await expect(list).not.toHaveClass(/search-results--stale/);

  await page.locator('.search-q').fill('Bruno');
  await expect(list).toHaveClass(/search-results--stale/);
  await expect(list).toHaveAttribute('aria-busy', 'true');
  await expect(skeleton).toBeHidden();
  // Nach der Frist tatsächlich gedimmt (Deckkraft unter 1), nicht nur die Klasse.
  await expect.poll(() => list.evaluate((el) => Number(getComputedStyle(el).opacity))).toBeLessThan(0.6);
  release();
  await expect(page.locator('.search-hit').first()).toContainText('Bruno');
  await expect(list).not.toHaveClass(/search-results--stale/);
  expect(await list.evaluate((el) => Number(getComputedStyle(el).opacity))).toBe(1);
});

// Eingabe unter 2 Zeichen gekürzt, während die Suche zum längeren Text noch
// läuft: deren Antwort darf die Liste nicht mehr füllen.
test('Suchkarte: verspätete Antwort nach Kürzen auf 1 Zeichen wird verworfen', async ({ page }) => {
  await bootApp(page);
  let release = null;
  await page.route(/\/search\?/, async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    await new Promise((r) => { release = r; });
    try {
      await route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ hits: _hits(q, 3), fallback: false, more: false }) });
    } catch { /* Anfrage abgebrochen */ }
  });

  await page.evaluate(() => window.__app.toggleSearchCard());
  await page.locator('.search-q').fill('Anna');
  await expect.poll(() => release !== null).toBe(true);
  await page.locator('.search-q').fill('A');
  // Entprellung abwarten, damit runSearch mit dem kurzen Text gelaufen ist.
  await page.waitForTimeout(500);
  release();
  await page.waitForTimeout(300);
  await expect(page.locator('.search-hit')).toHaveCount(0);
  await expect(page.locator('.search-q')).toHaveValue('A');
});
