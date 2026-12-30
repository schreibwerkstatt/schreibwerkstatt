// Klick auf Akt- oder Strang-Titel in der Plot-Werkstatt: der Cursor steht im
// Namensfeld. Der geklickte Titel verschwindet dabei aus dem DOM, `$root` findet
// die Karte danach nicht mehr.
const { test, expect } = require('../e2e/_helpers/fixtures');

test('plot: Titel-Klick setzt den Fokus ins Namensfeld (Akt und Strang)', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const ids = await page.evaluate(async () => {
    const book_id = window.Alpine.store('nav').selectedBookId;
    const post = (url, body) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).then(r => r.json());
    const act = await post('/plot/acts', { book_id, name: 'Fokus-Akt' });
    const thread = await post('/plot/threads', { book_id, name: 'Fokus-Strang' });
    return { act: act.id, thread: thread.id };
  });
  try {
    await page.evaluate(() => window.__app.togglePlotCard());
    await page.locator('.card--plot .plot-column-title:visible', { hasText: 'Fokus-Akt' }).first().click();
    await expect(page.locator('.card--plot .plot-column-title-input:visible').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await page.locator('.card--plot .plot-swim-lane-name', { hasText: 'Fokus-Strang' }).click();
    await expect(page.locator('.card--plot .plot-thread-name-input:visible').first()).toBeFocused();
  } finally {
    await page.evaluate(async (i) => {
      await fetch(`/plot/threads/${i.thread}`, { method: 'DELETE' });
      await fetch(`/plot/acts/${i.act}`, { method: 'DELETE' });
    }, ids);
  }
});
