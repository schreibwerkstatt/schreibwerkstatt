// Meine Statistik → Kacheln «Neu und gestrichen», «Wo du schreibst» und das
// Geltungs-Tag der KI-Jobs (docs/my-stats.md). Ein echter Save muss bis zur
// Kachel durchschlagen; die Console-Guard-Fixture fängt Alpine-Ausdrucksfehler.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootSeededBook } = require('./_helpers/app');

test('gespeicherter Text erscheint als neu und mit Schreibort; Fehlertypen aus dem Verlauf', async ({ page }) => {
  await page.route('**/me/profile-stats-history', async (route) => {
    const res = await route.fetch();
    const j = await res.json();
    const today = new Date().toISOString().slice(0, 10);
    j.findings = [
      { date: today, typ: 'grammatik', found: 12, decided: 10, accepted: 9, first: 12 },
      { date: today, typ: 'stil', found: 4, decided: 0, accepted: 0, first: 4 },
    ];
    await route.fulfill({ response: res, json: j });
  });
  await bootSeededBook(page);
  await page.evaluate(async () => {
    const bookId = window.Alpine.store('nav').selectedBookId;
    const tree = await (await fetch(`/content/books/${bookId}/tree`)).json();
    const firstPage = (n) => (n.pages || [])[0] || (n.chapters || n.subchapters || []).map(firstPage).find(Boolean);
    const id = (firstPage(tree) || (tree.topPages || [])[0]).id;
    const cur = await (await fetch(`/content/pages/${id}?__fresh=1`)).json();
    const r = await fetch(`/content/pages/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ html: (cur.html || '') + '<p>Zwanzig brandneue Zeichenkolonnen</p>', source: 'focus', expected_updated_at: cur.updated_at }) });
    if (!r.ok) throw new Error('Save: HTTP ' + r.status + ' ' + await r.text());
  });
  await page.evaluate(() => { if (!window.__app.showMyStatsCard) window.__app.toggleMyStatsCard(); });
  const card = page.locator('.card--mystats');
  const t = (key) => page.evaluate((k) => window.__app.t(k), key);
  const tile = async (key) => card.locator('.overview-tile').filter({ hasText: await t(key) });

  await expect(await tile('mystats.activity.title')).toBeVisible();
  await expect(await tile('mystats.places.title')).toContainText(await t('mystats.places.focus'));
  const errors = await tile('mystats.errorTypes.title');
  await expect(errors.locator('.overview-chapter-row')).toHaveCount(2);
  await expect(errors.locator('.overview-chapter-row').first()).toContainText('90%');
  if (process.env.SHOT) await errors.locator('xpath=..').locator('xpath=..').screenshot({ path: process.env.SHOT });
});
