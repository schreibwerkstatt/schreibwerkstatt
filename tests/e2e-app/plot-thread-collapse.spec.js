// Strang-Zeile im Plot-Grid einklappen: gegen die echte App, weil das Ausblenden
// der Zellen allein an der CSS-Kaskade (tools.css nach swimlane.css) hängt.
const { test, expect } = require('../e2e/_helpers/fixtures');

test('plot: Strang einklappen zeigt nur die Beat-Zahl, bleibt gemerkt, Sprung klappt auf', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const ids = await page.evaluate(async () => {
    const bookId = window.Alpine.store('nav').selectedBookId;
    const post = (url, body) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: bookId, ...body }),
    }).then(r => r.json());
    const act = await post('/plot/acts', { name: 'Falt-Akt' });
    const thread = await post('/plot/threads', { name: 'Falt-Strang' });
    const beat = await post('/plot/beats', { act_id: act.id, thread_id: thread.id, titel: 'Falt-Beat' });
    return { actId: act.id, threadId: thread.id, beatId: beat.id };
  });
  try {
    await page.evaluate(() => window.__app.togglePlotCard());
    const row = page.locator('.card--plot .plot-swim-row', { has: page.locator('.plot-swim-lane-name', { hasText: 'Falt-Strang' }) });
    const beat = row.locator(`[data-beat-id="${ids.beatId}"]`);
    const toggle = row.locator('.plot-thread-collapse');
    await expect(beat).toBeVisible();
    const before = (await row.boundingBox()).height;

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(beat).toBeHidden();
    await expect(row.locator('.plot-swim-cell-foot').first()).toBeHidden();
    await expect(row.locator('.plot-swim-cell-count', { hasText: '1' })).toBeVisible();
    expect((await row.boundingBox()).height).toBeLessThan(before);

    await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--plot'))._loadCollapsed());
    await expect(beat).toBeHidden();

    await page.evaluate((id) => window.Alpine.$data(document.querySelector('.card--plot')).revealBeatById(id), ids.beatId);
    await expect(beat).toBeVisible();
  } finally {
    await page.evaluate(async (ids) => {
      await fetch(`/plot/beats/${ids.beatId}`, { method: 'DELETE' });
      await fetch(`/plot/threads/${ids.threadId}`, { method: 'DELETE' });
      await fetch(`/plot/acts/${ids.actId}`, { method: 'DELETE' });
    }, ids);
  }
});
