// Fehler-Heatmap gegen die ECHTE App (siehe playwright.app.config.js).
//
// Warum neben dem Smoke: das Dev-Seed-Buch hat keine Lektorats-Befunde, die
// Tabelle haengt an einem `x-if` und liefe dort nie durch den Template-Baum.
// Hier wird /history/fehler-heatmap per Route-Interception befuellt. Geprueft
// wird, was nur am echten DOM sichtbar ist: die Zellvarianten aus
// buildFehlerRows landen als Klassen, die Farbe folgt der Dichte, die
// Summenzeile steht im tfoot und der Trend markiert Naeherungspunkte.

const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const json = (body) => (route) => route.fulfill({
  status: 200, contentType: 'application/json', body: JSON.stringify(body),
});

test('Fehler-Heatmap rendert Dichte-Farbe, Mindestmenge, Summenzeile und Naeherungs-Hinweis', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);

  // Drei Kapitel: K1 lang mit vielen Befunden (duenn), K2 kurz mit wenigen
  // (dicht), K3 zu wenig gepruefter Text, K4 ungeprueft.
  const heat = {
    mode: 'open',
    chapters: [
      { chapter_id: 901, chapter_name: 'Lang', pages_total: 4, pages_checked: 4, words: 20000, words_checked: 20000 },
      { chapter_id: 902, chapter_name: 'Kurz', pages_total: 1, pages_checked: 1, words: 1000, words_checked: 1000 },
      { chapter_id: 903, chapter_name: 'Prolog', pages_total: 1, pages_checked: 1, words: 80, words_checked: 80 },
      { chapter_id: 904, chapter_name: 'Neu', pages_total: 2, pages_checked: 0, words: 3000, words_checked: 0 },
    ],
    // `grammatik` hat einen Befund in K2: Typen ganz ohne Befund blendet die
    // Grundansicht aus, «geprüft ohne Befund» zeigt sich darum in K1 dieser Spalte.
    matrix: {
      901: { stil: { count: 20, per1k: 1, pages: 3 } },
      902: { stil: { count: 5, per1k: 5, pages: 1 }, grammatik: { count: 1, per1k: 1, pages: 1 } },
      903: { stil: { count: 4, per1k: 50, pages: 1 } },
    },
    details: { '901:stil': [{ page_id: 1, page_name: 'S1', count: 20, samples: [] }] },
    totals: { stil: 29, grammatik: 1 },
  };
  const trend = { versions: [
    { seq: 1, label: 'v1', words: 9000, created_at: '2026-01-01T00:00:00.000Z', published: false, metrics: { open: { total: 9, byTyp: {} }, applied: { total: 0, byTyp: {} }, all: { total: 9, byTyp: {} } } },
    { seq: 2, label: 'v2', words: 9500, created_at: '2026-02-01T00:00:00.000Z', published: false, metrics: { open: { total: 6, byTyp: {} }, applied: { total: 0, byTyp: {} }, all: { total: 6, byTyp: {} }, words_checked: 3000 } },
  ] };
  await page.route('**/history/fehler-heatmap/**', json(heat));
  await page.route('**/history/fehler-trend/**', json(trend));

  await page.evaluate(() => window.__app.toggleFehlerHeatmapCard());
  const card = page.locator('.card--heatmap');
  const rows = card.locator('.heatmap-table tbody tr');
  await expect(rows).toHaveCount(4, { timeout: 20000 });

  const stilIdx = await page.evaluate(() => {
    const comp = window.Alpine.$data(document.querySelector('.card--heatmap'));
    return comp.fehlerHeatmapTypen.indexOf('stil');
  });
  // Spalte = 2 Meta-Spalten (th + Abdeckung) + Typ-Index.
  const stilCell = (r) => rows.nth(r).locator('td.heatmap-cell').nth(stilIdx);

  // Dichte entscheidet: K1 (20 Befunde, 1/1k) gruen, K2 (5 Befunde, 5/1k) rot.
  await expect(stilCell(0)).toHaveClass(/heatmap-cell--tinted/);
  await expect(stilCell(0)).toHaveText('20');
  expect(await stilCell(0).evaluate(el => el.style.getPropertyValue('--heatmap-t'))).toBe('0%');
  expect(await stilCell(1).evaluate(el => el.style.getPropertyValue('--heatmap-t'))).toBe('100%');
  // Die Farbe kommt wirklich an (color-mix mit calc() ist gueltig) und die
  // Zahl bleibt voll deckend — Teilabdeckung blasst nur den Hintergrund ab.
  const look = await stilCell(1).evaluate(el => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, opacity: cs.opacity };
  });
  expect(look.bg).not.toBe('rgba(0, 0, 0, 0)');
  expect(look.opacity).toBe('1');

  // K3 unter der Mindestmenge: Zahl, keine Farbe; K4 ungeprueft: schraffiert.
  await expect(stilCell(2)).toHaveClass(/heatmap-cell--lowdata/);
  await expect(stilCell(2)).toHaveText('4');
  await expect(stilCell(3)).toHaveClass(/heatmap-cell--empty/);

  // Geprueft ohne Befund in einer anderen Spalte: '–', aber nicht klickbar.
  const grammatikIdx = await page.evaluate(() =>
    window.Alpine.$data(document.querySelector('.card--heatmap')).fehlerHeatmapTypen.indexOf('grammatik'));
  const zero = rows.nth(0).locator('td.heatmap-cell').nth(grammatikIdx);
  await expect(zero).toHaveText('–');
  await expect(zero).not.toHaveClass(/heatmap-cell--clickable/);
  await expect(zero.locator('button'), 'ohne Befund kein Tab-Stopp').toHaveCount(0);

  // Klickziel ist ein Button IN der Zelle — das <td> selbst bleibt Tabellenzelle.
  await expect(stilCell(0)).not.toHaveAttribute('role', /./);
  const stilBtn = stilCell(0).locator('button.heatmap-cell-btn');
  await expect(stilBtn).toHaveAttribute('aria-expanded', 'false');

  // Klick oeffnet das Detail-Panel der Zelle.
  await stilCell(0).click();
  await expect(card.locator('.heatmap-detail')).toBeVisible();
  await expect(stilBtn).toHaveAttribute('aria-expanded', 'true');

  // Summenzeile im tfoot: Anzahl des ganzen Buchs.
  const total = card.locator('.heatmap-table tfoot tr.heatmap-total-row td.heatmap-cell').nth(stilIdx);
  await expect(total).toHaveText('29');

  // Trend: v1 hat keine words_checked → Naeherungs-Hinweis sichtbar.
  await expect(card.locator('.fehler-trend-note')).toBeVisible();

  guard.assertClean();
});

// Typen ohne eigene Spalte (umbenannt, entfernt, importiert) verschwinden nicht:
// die Spalte «Sonstige» erscheint, das Detail-Panel nennt den Rohtyp, und ein
// Klick auf das Original springt in den Abschnitt (Karte schliesst).
test('Fehler-Heatmap: Spalte «Sonstige» und Sprung an die Textstelle', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);

  const target = await page.evaluate(() => {
    const p = window.Alpine.store('nav').pages[0];
    return { id: p.id, name: p.name };
  });
  const heat = {
    mode: 'open',
    chapters: [
      { chapter_id: 901, chapter_name: 'Eins', pages_total: 1, pages_checked: 1, words: 2000, words_checked: 2000, words_covered: 2000 },
    ],
    matrix: { 901: { stil: { count: 1, per1k: 0.5, pages: 1 }, alter_typ: { count: 2, per1k: 1, pages: 1 } } },
    details: {
      '901:alter_typ': [{ page_id: target.id, page_name: target.name, count: 2,
        samples: [{ original: 'zz-kein-treffer', korrektur: '', erklaerung: '', typ: 'alter_typ' }] }],
    },
    totals: { stil: 1, alter_typ: 2 },
  };
  await page.route('**/history/fehler-heatmap/**', json(heat));
  await page.route('**/history/fehler-trend/**', json({ versions: [] }));

  await page.evaluate(() => window.__app.toggleFehlerHeatmapCard());
  const card = page.locator('.card--heatmap');
  const row = card.locator('.heatmap-table tbody tr').first();
  await expect(row).toBeVisible({ timeout: 20000 });

  const otherIdx = await page.evaluate(() =>
    window.Alpine.$data(document.querySelector('.card--heatmap')).fehlerHeatmapTypen.indexOf('sonstige'));
  expect(otherIdx, 'Spalte «Sonstige» vorhanden').toBeGreaterThan(0);
  const otherCell = row.locator('td.heatmap-cell').nth(otherIdx);
  await expect(otherCell).toHaveText('2');
  await expect(card.locator('.heatmap-table tfoot td.heatmap-cell').nth(otherIdx)).toHaveText('2');

  await otherCell.locator('button.heatmap-cell-btn').click();
  const detail = card.locator('.heatmap-detail');
  await expect(detail.locator('.heatmap-detail-typ')).toHaveText('alter_typ');

  await detail.locator('button.heatmap-detail-original--link').click();
  await expect(card).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__app.currentPage?.id)).toBe(target.id);

  guard.assertClean();
});

// Gliederung (Oberkapitel = Summe des Teilbaums, zugeklappt) und Ansichts-Menü
// (Typen ohne Befund aus, ungeprüfte Kapitel ausblendbar) am echten Template.
test('Fehler-Heatmap: Oberkapitel klappen auf, Ansicht blendet leere Spalten und ungeprüfte Kapitel aus', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);

  const heat = {
    mode: 'open',
    chapters: [
      { chapter_id: 900, chapter_name: 'Teil', depth: 1, parent_key: null, has_children: true,
        pages_total: 2, pages_checked: 2, words: 4000, words_checked: 4000, words_covered: 4000 },
      { chapter_id: 901, chapter_name: 'Eins', depth: 2, parent_key: '900', has_children: false,
        pages_total: 1, pages_checked: 1, words: 2000, words_checked: 2000, words_covered: 2000 },
      { chapter_id: 902, chapter_name: 'Zwei', depth: 2, parent_key: '900', has_children: false,
        pages_total: 1, pages_checked: 1, words: 2000, words_checked: 2000, words_covered: 2000 },
      { chapter_id: 903, chapter_name: 'Offen', depth: 1, parent_key: null, has_children: false,
        pages_total: 1, pages_checked: 0, words: 1000, words_checked: 0, words_covered: 0 },
    ],
    matrix: {
      900: { stil: { count: 3, per1k: 0.75, pages: 2 } },
      901: { stil: { count: 1, per1k: 0.5, pages: 1 } },
      902: { stil: { count: 2, per1k: 1, pages: 1 } },
    },
    details: {},
    totals: { stil: 3 },
  };
  await page.route('**/history/fehler-heatmap/**', json(heat));
  await page.route('**/history/fehler-trend/**', json({ versions: [] }));

  await page.evaluate(() => window.__app.toggleFehlerHeatmapCard());
  const card = page.locator('.card--heatmap');
  const rows = card.locator('.heatmap-table tbody tr');

  // Zugeklappt: Teil + Offen; nur die Spalte mit Befunden.
  await expect(rows).toHaveCount(2, { timeout: 20000 });
  await expect(card.locator('.heatmap-table thead tr:nth-child(2) th')).toHaveCount(3);
  await expect(rows.first().locator('td.heatmap-cell')).toHaveText(['3']);

  // Aufklappen zeigt die Unterkapitel, eingerückt.
  const toggle = rows.first().locator('button.heatmap-tree-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(rows).toHaveCount(4);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await rows.nth(1).locator('th').evaluate(el => el.style.getPropertyValue('--heatmap-depth'))).toBe('1');
  const pad = await rows.nth(1).locator('th').evaluate(el => parseFloat(getComputedStyle(el).paddingLeft));
  const padTop = await rows.first().locator('th').evaluate(el => parseFloat(getComputedStyle(el).paddingLeft));
  expect(pad).toBeGreaterThan(padTop);

  // Ansicht: ungeprüfte Kapitel aus → «Offen» fällt weg; leere Spalten ein → alle Typen.
  await card.locator('.view-menu-toggle').click();
  const items = card.locator('.view-menu-panel [role="menuitemcheckbox"]');
  await items.nth(1).click();
  await expect(rows).toHaveCount(3);
  await items.nth(0).click();
  await expect.poll(() => card.locator('.heatmap-table thead tr:nth-child(2) th').count()).toBeGreaterThan(20);
  await expect(card.locator('.view-menu-toggle .count-badge')).toHaveText('2');

  guard.assertClean();
});
