// Volltext-Treffer mit Arbeitsstand (Ideen, Plot-Beats, Recherche) in der
// ECHTEN App: die Palette ordnet Abgeschlossenes hinter Offenes und zeigt die
// Stufen-Plakette (.stage-badge, Optik aus components/stage.css), die Suchkarte
// zeigt dieselbe Plakette; ein Beat-Treffer springt in die Plot-Werkstatt.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('Palette: erledigte Idee hinter offener, Plaketten, Beat-Sprung; Suchkarte mit Plakette', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ids = await page.evaluate(async (bid) => {
    const post = (url, body, method = 'POST') => fetch(url, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).then((r) => r.json());
    // Kurze erledigte Idee: ohne closed_last schlüge sie die lange offene im bm25.
    const done = await post('/ideen', { book_id: bid, content: 'Zwiebelturm' });
    await post('/ideen/' + done.id, { status: 'erledigt' }, 'PATCH');
    const open = await post('/ideen', { book_id: bid, content: 'Zwiebelturm taucht im dritten Teil noch einmal ausführlich auf, mit viel Text drumherum' });
    const act = await post('/plot/acts', { book_id: bid, name: 'Akt Zwiebel' });
    const beat = await post('/plot/beats', { book_id: bid, act_id: act.id, titel: 'Zwiebelturm brennt', status: 'im_buch' });
    return { done: done.id, open: open.id, act: act.id, beat: beat.id };
  }, Number(bookId));

  try {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('palette:open')));
    const input = page.locator('.palette-input');
    await input.fill('?Zwiebelturm');
    const rows = page.locator('.palette-item').filter({ has: page.locator('.stage-badge') });
    await expect(rows).toHaveCount(3);
    // Offene Idee vor den abgeschlossenen (erledigte Idee, Beat im Buch).
    await expect(rows.nth(0).locator('.stage-badge')).toHaveText(/offen/i);
    await expect(rows.nth(0).locator('.stage-badge')).toHaveClass(/stage--offen/);
    const tail = await rows.locator('.stage-badge').allTextContents();
    expect(tail.slice(1).map((s) => s.trim().toLowerCase()).sort()).toEqual(['erledigt', 'im buch']);

    // Beat-Treffer → Plot-Werkstatt mit Beat-Permalink.
    await page.locator('.palette-item', { hasText: 'Zwiebelturm brennt' }).click();
    await expect(page).toHaveURL(new RegExp(`#book/${bookId}/plot/${ids.beat}$`));
    // Fokus öffnet den Beat (plot/beats.js#_focusBeatById) — der Titel steht dann im Eingabefeld.
    await expect(page.locator(`.plot-beat[data-beat-id="${ids.beat}"]`)).toBeVisible();

    // Suchkarte: dieselbe Plakette am Ideen-Treffer.
    await page.evaluate((kinds) => {
      const el = [...document.querySelectorAll('[x-data]')].find((n) => typeof window.Alpine.$data(n)?.openSearchWithQuery === 'function');
      window.Alpine.$data(el).openSearchWithQuery('Zwiebelturm', kinds);
    }, ['idea', 'beat']);
    const hit = page.locator('.search-hit', { hasText: 'dritten Teil' });
    await expect(hit.locator('.stage-badge.stage--offen')).toBeVisible();
    await expect(page.locator('.search-hit', { hasText: 'Zwiebelturm brennt' }).locator('.stage-badge.stage--im_buch')).toBeVisible();
  } finally {
    await page.evaluate(async (x) => {
      for (const id of [x.done, x.open]) await fetch('/ideen/' + id, { method: 'DELETE' });
      await fetch('/plot/acts/' + x.act, { method: 'DELETE' });
    }, ids);
  }
});
