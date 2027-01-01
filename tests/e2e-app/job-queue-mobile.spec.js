// Job-Leiste auf dem Handy gegen die ECHTE App: zugeklappt eine Zeile (Anzahl,
// laufender Job, Fortschritt), Antippen klappt die Liste mit «Abbrechen» auf.
// Am Desktop stehen die Jobs ohne Zusammenfassung nebeneinander.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const JOBS = [
  { id: 'q1', type: 'check', status: 'queued', label: 'job.label.review', progress: 0, canCancel: true },
  { id: 'r1', type: 'komplett-analyse', status: 'running', label: 'job.label.komplett', progress: 42, canCancel: true },
];

test('Handy: eine Zeile statt Liste, aufklappbar; Desktop unverändert', async ({ page }) => {
  let jobs = JOBS;
  await page.route('**/events/stream**', (r) => r.fulfill({ status: 204, body: '' }));
  await page.route('**/jobs/queue', (r) => r.fulfill({ json: jobs }));
  await page.setViewportSize({ width: 390, height: 664 });
  await bootApp(page);
  await selectSeededBook(page);

  const bar = page.locator('.job-queue-bar');
  const summary = bar.locator('.job-queue-summary');
  const pills = bar.locator('.job-queue-pill');
  const barHeight = async () => (await bar.boundingBox()).height;

  await expect(summary).toBeVisible();
  await expect(summary).toContainText('2 Jobs');
  await expect(summary).toContainText(await page.evaluate(() => window.__app.t('job.label.komplett')));
  await expect(summary).toContainText('42%');
  await expect(summary).toHaveAttribute('aria-expanded', 'false');
  await expect(pills.first()).toBeHidden();
  expect(await barHeight()).toBeLessThanOrEqual(46);
  expect((await summary.boundingBox()).height).toBeGreaterThanOrEqual(44);

  await summary.click();
  await expect(summary).toHaveAttribute('aria-expanded', 'true');
  await expect(pills).toHaveCount(2);
  await expect(pills.first()).toBeVisible();
  await expect(bar.locator('.job-queue-cancel-btn').first()).toBeVisible();

  // Leere Warteschlange: der nächste Lauf beginnt wieder zugeklappt.
  const poll = () => page.evaluate(() => window.__app._pollJobQueue());
  jobs = [];
  await poll();
  await expect(bar).toBeHidden();
  jobs = JOBS.slice(1);
  await poll();
  await expect(summary).toContainText('1 Job');
  await expect(summary).not.toContainText('1 Jobs');
  await expect(pills.first()).toBeHidden();

  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(summary).toBeHidden();
  await expect(pills.first()).toBeVisible();
});

// Ein Jobstart darf nichts verschieben: die Leiste passt in den unteren Rand
// (`--sticky-bottom`), der «Stand» im Kopf bleibt während der Analyse stehen, und
// ein Lauf in einer Karte zeigt sich nur an ihrer Oberkante.
test('Desktop: Jobstart verschiebt weder Seitenbaum, Leiste noch Kopfzeile', async ({ page }) => {
  let jobs = [];
  await page.route('**/events/stream**', (r) => r.fulfill({ status: 204, body: '' }));
  await page.route('**/jobs/queue', (r) => r.fulfill({ json: jobs }));
  await page.setViewportSize({ width: 1600, height: 800 });
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => window.__app.selectPage(window.Alpine.store('nav').pages[0]));
  await page.evaluate(() => window.__app.toggleChatCard());
  await expect(page.locator('#chat-card')).toBeVisible();
  await page.evaluate(() => {
    document.querySelector('.layout-sidebar .page-tree').style.minHeight = '3000px';
    document.querySelector('#chat-messages').style.minHeight = '2000px';
    window.Alpine.store('jobs').alleAktualisierenLastRun = '01.01.2027, 10:00';
  });
  await expect(page.locator('.komplett-last-run')).toBeVisible();

  const geo = () => page.evaluate(async () => {
    await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); };
    return { baum: box('#partial-sidebar > .card'), chat: box('#chat-card'), analyse: box('.update-all-btn'), text: box('#editor-card'), seite: document.documentElement.scrollHeight };
  });
  const before = await geo();

  jobs = JOBS;
  await page.evaluate(() => window.__app._pollJobQueue());
  await expect(page.locator('.job-queue-bar')).toBeVisible();
  expect(await geo(), 'Job-Leiste').toEqual(before);

  await page.evaluate(() => { window.Alpine.store('jobs').alleAktualisierenLoading = true; });
  await expect(page.locator('.update-all-btn--running')).toBeVisible();
  expect(await geo(), 'Komplettanalyse').toEqual(before);

  // Lauf in der Karte (x-job-progress): Balken im Hintergrund der Karte, kein Block.
  await page.evaluate(() => {
    const a = window.__app;
    a.checkLoading = true; a.checkProgress = 40; a.checkStatus = 'läuft';
  });
  await expect(page.locator('#editor-card')).toHaveAttribute('data-job-running', '');
  expect(await geo(), 'Prüflauf').toEqual(before);
});
