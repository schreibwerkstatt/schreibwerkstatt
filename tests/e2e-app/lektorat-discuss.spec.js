// «Im Chat besprechen» unter den Lektorat-Befunden (docs/lektorat.md), gegen die
// ECHTE App: das Icon sitzt an Szene, Stilanalyse und Fazit rechts auf Höhe der
// ersten Zeile, nie auf einer eigenen Zeile, und legt die Frage in den Abschnitts-Chat.
// Markup und Escaping: tests/unit/lektorat-analysis-render.test.mjs.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const LANG = 'Der Abschnitt trägt, verliert aber gegen Ende an Druck, weil der Dialog die Spannung schon vorher auflöst. '.repeat(3).trim();

test('Icon rechts neben dem Text, breit und schmal; Klick bereitet die Frage vor', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.evaluate(async (text) => {
    const { renderLektoratAnalysisHtml } = await import('/js/editor/lektorat-analysis.js');
    const app = window.__app;
    app.lektoratFindings = [];
    app.selectedFindings = [];
    app.lastCheckId = null;
    app.checkDone = true;
    app.analysisOut = renderLektoratAnalysisHtml((k, p) => app.t(k, p), {
      szenen: [
        { wertung: 'mittel', titel: 'Kurz', kommentar: text },
        { wertung: 'schwach', titel: 'Ein langer Szenentitel, der in der schmalen Spalte sicher über mehrere Zeilen umbricht', kommentar: text },
      ],
      stilanalyse: text, fazit: text,
    });
    app.updatePageView();
  }, LANG);
  const label = await page.evaluate(() => window.__app.t('lektorat.discussInChat'));
  const btns = page.getByRole('button', { name: label, exact: true });
  await expect(btns).toHaveCount(4);

  const size = page.viewportSize();
  for (const width of [size.width, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => btns.evaluateAll((els) => els.map((el) => {
      const b = el.getBoundingClientRect();
      const row = el.parentElement;
      const r = row.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(row.querySelector('.szene-titel, .card-section-title, .fazit-text'));
      const lines = [...text.getClientRects()];
      const first = lines[0];
      const rechts = Math.abs(r.right - b.right) < 2;
      const frei = lines.every((l) => l.right <= b.left);
      const mitte = Math.abs((b.top + b.bottom) / 2 - (first.top + first.bottom) / 2) <= 3;
      return rechts && frei && mitte;
    })), `Breite ${width}`).toEqual([true, true, true, true]);
  }
  await page.setViewportSize(size);

  await btns.last().click();
  await expect(page.locator('.chat-input:visible').first()).toHaveValue(/Zum Fazit des Lektorats: «Der Abschnitt trägt/);
});
