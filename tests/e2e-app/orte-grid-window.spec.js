// Schauplatz-Grid rendert schrittweise (list-window.js, Fenster 'grid'): ein Buch
// mit ~450 Orten blockierte beim Umschalten aufs Grid Sekunden den Main-Thread,
// weil jede Zeile mehrere Entitäts-Referenzen trägt. Geprüft wird gegen die echte
// App: Fenster greift, Sortierung läuft über die ganze Menge (nicht nur das
// Fenster), «Weitere anzeigen» lädt nach.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const CARD = '.card--orte';

test('schauplatz-grid: Fenster, Sortierung über alle Zeilen, nachladen', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => { try { localStorage.removeItem('sortableTable.orte.grid'); } catch (_) {} });
  await page.evaluate(() => window.__app.toggleOrteCard());
  const card = page.locator(CARD);
  await expect(card).toBeVisible();

  // Schrittweite der Tabelle (sortable-table.js), nicht die der Listenansicht.
  const STEP = await page.evaluate(async () => (await import('/js/list-window.js')).LIST_WINDOW_STEP);
  const N = STEP + 50;
  await page.evaluate((n) => {
    const pad = (i) => String(i).padStart(3, '0');
    Alpine.store('catalog').orte = Array.from({ length: n }, (_, i) => ({
      id: `ort_${pad(i)}`, name: `Ort ${pad(i)}`, typ: 'stadt', kapitel: [], figuren: [],
    }));
    Alpine.$data(document.querySelector('.card--orte')).viewMode = 'grid';
  }, N);

  const grid = card.locator('.entity-grid-table');
  const rows = grid.locator('tbody tr');
  await expect(rows).toHaveCount(STEP);
  const more = card.locator('.list-window-more:visible');
  await expect(more).toHaveCount(1);

  // Name ist Default-Schlüssel (aufsteigend); ein Klick kehrt um. Die erste Zeile ist der letzte Ort der ganzen Menge, der
  // ausserhalb des ersten Fensters lag.
  const nameTh = grid.locator('th.sortable-th').nth(1);
  await nameTh.click();
  const firstName = grid.locator('tbody tr').first().locator('.entity-grid-cell-title .entity-row-title-btn');
  await expect(firstName).toHaveText(`Ort ${String(N - 1).padStart(3, '0')}`);

  // Ohne Scrollen klicken: Playwrights click() scrollt den Knopf ins Bild, dort
  // lädt observeListMore (list-window.js) schon selbst nach und blendet den Fuss
  // aus — der Klick wartete dann auf einen versteckten Knopf (Race, CI-rot).
  await more.evaluate((b) => b.click());
  await expect(rows).toHaveCount(N);
  await expect(card.locator('.list-window-more:visible')).toHaveCount(0);
});

// Der unsichtbare ⋯-Knopf der Aktions-Spalte macht die Zeile höher als den Text:
// oben ausgerichtet klebte der Eintrag am oberen Rand der Zeile. Und in der Liste
// darf das Zeilen-Ende einer vollen Zeile nicht allein in eine zweite rutschen.
test('schauplätze: Inhalt sitzt in Tabelle und Liste mittig zur Zeile', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => window.__app.toggleOrteCard());
  const card = page.locator(CARD);
  await expect(card).toBeVisible();
  await page.evaluate(() => {
    const kapitel = [{ chapter_id: 1, name: 'Der Künstler' }, { chapter_id: 2, name: 'Der Vater' }];
    Alpine.store('catalog').orte = [
      { id: 'o1', name: 'Hotel Krone', typ: 'gebaeude', kapitel: [], figuren: [] },
      { id: 'o2', name: 'Küche', typ: 'raum', manually_created: 1, kapitel: [], figuren: [] },
      { id: 'o3', name: 'Jurasüdfuss', typ: 'region', stale: 1, land: 'CH', stimmung: 'industriell, krisengezeichnet, verlassen', kapitel, figuren: [] },
    ];
    Alpine.$data(document.querySelector('.card--orte')).viewMode = 'grid';
  });

  const rows = card.locator('.entity-grid-table tbody tr');
  await expect(rows).toHaveCount(3);
  // Abstand Textmitte ↔ Zeilenmitte: Typ, Name und Plakette der einzeiligen Einträge.
  const offsets = await rows.evaluateAll((trs) => trs
    .filter((tr) => !tr.classList.contains('entity-grid-row--stale'))
    .flatMap((tr) => {
      const r = tr.getBoundingClientRect();
      return [...tr.querySelectorAll('.entity-typ-tag, .entity-row-title-btn, .tag--curated')]
        .filter((e) => e.checkVisibility())
        .map((e) => { const b = e.getBoundingClientRect(); return Math.abs((b.top + b.bottom - r.top - r.bottom) / 2); });
    }));
  expect(offsets).toHaveLength(5);
  for (const o of offsets) expect(o).toBeLessThan(2);
  // Plakette bricht nicht mitten im Etikett um.
  expect(await card.locator('.entity-grid-table .tag--stale:visible').evaluate((e) => e.getClientRects().length)).toBe(1);

  await page.evaluate(() => { Alpine.$data(document.querySelector('.card--orte')).viewMode = 'list'; });
  const line = card.locator('.entity-row[data-ortid="o3"]');
  await expect(line).toBeVisible();
  const gap = await line.evaluate((row) => {
    const mid = (e) => { const b = e.getBoundingClientRect(); return (b.top + b.bottom) / 2; };
    return Math.abs(mid(row.querySelector('.row-end')) - mid(row.querySelector('.entity-row-title')));
  });
  expect(gap).toBeLessThan(2);
});
