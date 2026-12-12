// Suchkarte, Semantik-Modus: fehlen Inhaltsangaben (Status `summaries.pending`),
// zeigt die Karte «Inhaltsangaben erstellen» samt Abdeckung; der Klick startet
// POST /jobs/page-summaries für das gewählte Buch und lädt nach dem Job den
// Status neu. Job und Status sind abgefangen — den Job selbst prüft
// tests/integration/book-knowledge.test.js.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('Suchkarte: Inhaltsangaben erstellen startet den Job', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  let pending = 2;
  await page.route('**/search/semantic/status*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      enabled: true, indexed: true, lastIndexedAt: '2026-02-01T00:00:00.000Z', staleCount: 0,
      byKind: [{ kind: 'page', chunks: 12 }],
      summaries: { total: 3, done: 3 - pending, pending },
    }),
  }));
  await page.route('**/jobs/active*', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ jobId: null }),
  }));
  let posted = null;
  await page.route('**/jobs/page-summaries', async (route) => {
    posted = JSON.parse(route.request().postData() || '{}');
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jobId: 'sum-job-1' }) });
  });
  await page.route('**/jobs/sum-job-1', (route) => {
    pending = 0;
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ id: 'sum-job-1', type: 'page-summaries', status: 'done', progress: 100, bookId }),
    });
  });

  await page.evaluate(() => {
    window.Alpine.store('config').semanticSearchEnabled = true;
    window.__app.toggleSearchCard();
  });
  await page.locator('#search-card .search-mode-row button').nth(1).click();

  const btn = page.locator('#search-card .search-index-btn').filter({ hasText: /Inhaltsangaben erstellen|Create summaries/ });
  await expect(btn).toBeVisible();
  await expect(page.locator('#search-card')).toContainText(/Inhaltsangaben: 1\/3|Summaries: 1\/3/);

  // Index- und Inhaltsangaben-Knopf sitzen als Gruppe rechts auf einer Zeile.
  const indexBtn = page.locator('#search-card .search-index-btn').first();
  const row = page.locator('#search-card .search-mode-row');
  const [ib, sb, rb] = await Promise.all([indexBtn.boundingBox(), btn.boundingBox(), row.boundingBox()]);
  expect(Math.abs(ib.y - sb.y)).toBeLessThan(2);
  expect(sb.x - (ib.x + ib.width)).toBeLessThan(24);
  expect(rb.x + rb.width - (sb.x + sb.width)).toBeLessThan(4);
  if (process.env.SHOT) await page.locator('#search-card').screenshot({ path: process.env.SHOT });

  await btn.click();
  await expect.poll(() => posted && String(posted.book_id)).toBe(String(bookId));
  // Nach dem Job: Status neu geladen, nichts mehr offen → Knopf weg, Abdeckung voll.
  await expect(btn).toBeHidden();
  await expect(page.locator('#search-card')).toContainText(/Inhaltsangaben: 3\/3|Summaries: 3\/3/);
});

// Der Job reiht nach den Angaben selbst einen Index-Lauf ein (result.indexJobId).
// Die Karte folgt ihm und lädt den Index-Stand erst danach — lud sie ihn schon
// am Ende der Inhaltsangaben, zählte sie die frischen Angaben als «seither
// geändert» und blieb auf dieser Zahl stehen.
test('Suchkarte: nach Inhaltsangaben folgt sie dem Index-Lauf', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  let summariesDone = false;
  let indexDone = false;
  await page.route('**/search/semantic/status*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      enabled: true, indexed: true, lastIndexedAt: '2026-02-01T00:00:00.000Z',
      staleCount: summariesDone && !indexDone ? 34 : 0,
      byKind: [{ kind: 'page', chunks: 12 }],
      summaries: { total: 3, done: summariesDone ? 3 : 1, pending: summariesDone ? 0 : 2 },
    }),
  }));
  await page.route('**/jobs/active*', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ jobId: null }),
  }));
  await page.route('**/jobs/page-summaries', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ jobId: 'sum-job-2' }),
  }));
  await page.route('**/jobs/sum-job-2', (route) => {
    summariesDone = true;
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        id: 'sum-job-2', type: 'page-summaries', status: 'done', progress: 100, bookId,
        result: { summarized: 2, indexJobId: 'idx-job-2' },
      }),
    });
  });
  let indexPolls = 0;
  await page.route('**/jobs/idx-job-2', (route) => {
    indexPolls++;
    const done = indexPolls >= 2;
    if (done) indexDone = true;
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ id: 'idx-job-2', type: 'embed-index', status: done ? 'done' : 'running', progress: done ? 100 : 50, bookId }),
    });
  });

  await page.evaluate(() => {
    window.Alpine.store('config').semanticSearchEnabled = true;
    window.__app.toggleSearchCard();
  });
  await page.locator('#search-card .search-mode-row button').nth(1).click();
  await page.locator('#search-card .search-index-btn').filter({ hasText: /Inhaltsangaben erstellen|Create summaries/ }).click();

  await expect.poll(() => indexDone, { timeout: 30000 }).toBe(true);
  const info = page.locator('#search-card .search-index-info');
  await expect(info).toContainText(/Inhaltsangaben: 3\/3|Summaries: 3\/3/);
  // Der Stale-Hinweis bleibt im DOM (x-show), nur unsichtbar.
  await expect(info.locator('.search-index-flag').filter({ hasText: /seither geändert|changed since/ })).toBeHidden();
});
