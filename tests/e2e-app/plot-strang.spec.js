// «Strang entwickeln» gegen die ECHTE App: der Kasten im Reiter «Prüfen» zeigt die
// Lücken je Strang, der Knopf öffnet den Plot-Chat mit vorbereiteter Frage — ohne zu
// senden. Rechnung und Textbau: tests/unit/plot-strang.test.mjs.
const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard.js');
const { bootApp, selectSeededBook } = require('./_helpers/app.js');

test('Reiter «Prüfen»: Strang-Lücken und vorbereitete Frage im Plot-Chat', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
  const ids = await page.evaluate(async () => {
    const book_id = Number(window.Alpine.store('nav').selectedBookId);
    const post = async (url, body) => (await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ book_id, ...body }),
    })).json();
    const a = await post('/plot/acts', { name: 'Strang-Akt Eins' });
    const b = await post('/plot/acts', { name: 'Strang-Akt Tat' });
    const t = await post('/plot/threads', { name: 'Strang Testlinie' });
    await post('/plot/beats', { act_id: a.id, thread_id: t.id, titel: 'Strang-Beat ohne Text' });
    return { acts: [a.id, b.id], thread: t.id };
  });
  let gesendet = 0;
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/jobs/plot-chat')) gesendet++; });
  try {
    await page.evaluate(() => window.__app.togglePlotCard());
    await page.locator('.plot-view-tabs [role="tab"]', { hasText: 'Prüfen' }).click();
    await expect(page.locator('.plot-strang .plot-check-status')).toContainText('mit Lücken');
    await page.locator('.plot-strang .collapsible-toggle').click();
    const row = page.locator('.plot-strang-row', { hasText: 'Strang Testlinie' });
    await expect(row).toContainText('1 geplanter Beat');
    await expect(row).toContainText('Strang-Akt Tat');
    await expect(row).not.toContainText('Strang-Akt Eins');

    // Icon statt Textknopf: rechts in der Zeile, auch schmal keine eigene Zeile.
    const btn = row.getByRole('button', { name: 'Im Chat entwickeln', exact: true });
    await expect(btn).toHaveText('');
    const size = page.viewportSize();
    for (const width of [size.width, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => btn.evaluate((el) => {
        const b = el.getBoundingClientRect(), r = el.parentElement.getBoundingClientRect();
        const x = el.parentElement.querySelector('.plot-strang-text').getBoundingClientRect();
        return Math.abs(r.right - b.right) < 2 && b.top < x.bottom && b.bottom > x.top && b.left >= x.right;
      }), `Breite ${width}`).toBe(true);
    }
    await page.setViewportSize(size);
    await btn.click();
    const input = page.locator('#plot-chat-card .plot-chat-input');
    await expect(input).toBeVisible();
    await expect(input).toHaveValue(/Strang Testlinie[\s\S]*Strang-Akt Tat/);
    await expect(input).toBeFocused();
    expect(gesendet).toBe(0);
  } finally {
    await page.evaluate(async ({ acts, thread }) => {
      await fetch(`/plot/threads/${thread}`, { method: 'DELETE' });
      for (const id of acts) await fetch(`/plot/acts/${id}`, { method: 'DELETE' });
    }, ids);
  }
  expect(guard.unmatched().map((f) => `[${f.channel}] ${f.text}`)).toEqual([]);
});
