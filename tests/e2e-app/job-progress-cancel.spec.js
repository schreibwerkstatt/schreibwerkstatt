// Job-Fortschritt `x-job-progress` gegen die ECHTE App (public/js/job-progress.js):
// ein laufender Job steht als Balken an der Oberkante seiner Karte und verschiebt
// dort nichts; «Abbrechen» steht in der Job-Leiste (DELETE /jobs/:id), und der
// abgebrochene Lauf endet in der Karte mit einer neutralen Statuszeile — kein Fehler.
// Geprüft an Erzählprofil (createCardJobFeature), Stapel-Lektorat im Seitenbaum
// (Root-Poller), Exposé (eigener Poller) und Lektorat-Prüflauf.

const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const json = (body, status = 200) => (route) => route.fulfill({
  status, contentType: 'application/json', body: JSON.stringify(body),
});
const tr = (page, key, params) => page.evaluate(([k, p]) => window.__app.t(k, p), [key, params || null]);

// Gemockter Job: läuft, bis DELETE kommt; danach `cancelled`. Die Warteschlange
// führt ihn so lange: von dort kommt «Abbrechen».
async function mockJob(page, startUrl, jobId) {
  let started = false;
  let cancelled = false;
  await page.route('**/jobs/queue', (r) => json(started && !cancelled
    ? [{ id: jobId, type: 'check', status: 'running', label: 'job.label.check', progress: 30, statusText: 'job.phase.aiReply', canCancel: true }]
    : [])(r));
  await page.route(startUrl, (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    started = true;
    return json({ jobId })(r);
  });
  await page.route(`**/jobs/${jobId}`, (r) => {
    if (r.request().method() === 'DELETE') { cancelled = true; return json({ ok: true })(r); }
    return json(cancelled
      ? { id: jobId, status: 'cancelled', error: 'job.cancelled', progress: 30 }
      : { id: jobId, status: 'running', progress: 30, statusText: 'job.phase.aiReply' })(r);
  });
}

const cancelButton = (page) => page.locator('.job-queue-bar .job-queue-cancel-btn');
const poll = (page) => page.evaluate(() => window.__app._pollJobQueue());

// Balken an der Kartenkante, kein Block in der Karte.
async function expectEdge(card, progress) {
  await expect(card).toHaveAttribute('data-job-running', '', { timeout: 10000 });
  await expect.poll(() => card.evaluate((el) => getComputedStyle(el).backgroundSize.split(',')[0].trim())).toBe('30% 3px');
  await expect(progress).toBeHidden();
}

async function cancelAndExpectNeutral(page, card, progress, jobId) {
  await expectEdge(card, progress);
  await poll(page);
  const del = page.waitForRequest((r) => r.method() === 'DELETE' && r.url().endsWith(`/jobs/${jobId}`));
  await cancelButton(page).click();
  await del;
  await expect(progress.locator('.card-status')).toHaveText(await tr(page, 'job.cancelled'), { timeout: 10000 });
  await expect(progress.locator('.error-msg')).toHaveCount(0);
  await expect(progress.locator('.job-progress-cancel')).toBeHidden();
  await expect(progress.locator('.progress-bar-wrap')).toBeHidden();
  await expect(card).not.toHaveAttribute('data-job-running', '');
}

test.beforeEach(async ({ page }) => {
  // Ohne Event-Stream pollt startPoll alle 2 s; der Stream schickte für den
  // gemockten Job nie das Ende.
  await page.route('**/events/stream**', (r) => r.fulfill({ status: 204, body: '' }));
});

test('Erzählprofil: Lauf an der Kartenkante, Abbruch ist kein Fehler', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
  await mockJob(page, '**/jobs/erzaehlprofil', 'job-ep-x');
  await page.evaluate(() => window.__app.toggleErzaehlprofilCard());
  const card = page.locator('.card--erzaehlprofil');
  await expect(card).toBeVisible();
  await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--erzaehlprofil')).runErzaehlprofil());
  await cancelAndExpectNeutral(page, card, card.locator('.job-progress'), 'job-ep-x');
  guard.assertClean('Erzählprofil abbrechen');
});

test('Stapel-Lektorat (Seitenbaum): Lauf an der Kartenkante, Abbruch ist kein Fehler', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
  await mockJob(page, '**/jobs/batch-check', 'job-batch-x');
  // Rückfrage bestätigen, ohne den Dialog zu bedienen (appConfirm ist nicht Teil der Prüfung).
  await page.evaluate(() => { window.__app.appConfirm = async () => true; window.__app.batchCheck(); });
  await cancelAndExpectNeutral(page, page.locator('#partial-sidebar > .card'), page.locator('.job-progress.batch-progress'), 'job-batch-x');
  guard.assertClean('Stapel-Lektorat abbrechen');
});

test('Stapel-Lektorat: der Lauf übersteht die Startseite, eine Restmeldung nicht', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await mockJob(page, '**/jobs/batch-check', 'job-batch-home');
  await page.evaluate(() => { window.__app.appConfirm = async () => true; window.__app.batchCheck(); });
  const card = page.locator('#partial-sidebar > .card');
  const progress = page.locator('.job-progress.batch-progress');
  await expectEdge(card, progress);
  await page.evaluate(() => window.__app.resetView());
  await cancelAndExpectNeutral(page, card, progress, 'job-batch-home');
  await page.evaluate(() => window.__app.resetView());
  await expect.poll(() => page.evaluate(() => window.__app.batchStatus)).toBe('');
});

// Exposé-Reiter der Bucheinstellungen (book-settings/expose.js): eigener Poller
// in `_exposePollTimer`; der Knopf ist danach wieder frei.
test('Exposé (Bucheinstellungen): Lauf an der Kartenkante, Abbruch ist kein Fehler', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await page.route(`**/expose/${bookId}`, json({ latest: null, history: [], normseiten: 0 }));
  await mockJob(page, '**/jobs/expose', 'job-expose-x');
  await page.evaluate(() => window.__app.toggleBookSettingsCard());
  const card = page.locator('.card--settings');
  await card.locator('.tabs-btn', { hasText: 'Exposé' }).click();
  const panel = card.locator('[role="tabpanel"]').filter({ has: page.locator('.expose-facts') });
  const generate = panel.getByRole('button', { name: await tr(page, 'expose.generate') });
  await generate.click();
  await cancelAndExpectNeutral(page, card, panel.locator('.job-progress'), 'job-expose-x');
  await expect(generate).toBeEnabled();
  await expect(panel.locator('.card-form-error:visible')).toHaveCount(0);
  guard.assertClean('Exposé abbrechen');
});

// Lektorat (stabilisiert, docs/lektorat.md): der Prüflauf eines Abschnitts im
// Notebook-Editor verschiebt den Text nicht — weder durch eine Fortschrittsanzeige
// noch, weil der Hinweis «noch nicht geprüft» beim Start verschwindet.
test('Lektorat-Prüflauf (Notebook): Text bleibt stehen, Abbruch ist kein Fehler', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await mockJob(page, '**/jobs/check', 'job-check-x');
  const editor = page.locator('#editor-card');
  const text = editor.locator('.page-content-view:visible').first();
  await expect(text).toBeVisible();
  await expect(editor.locator('.page-aha')).toBeVisible();
  await editor.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const top = () => text.evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const before = await top();
  await page.evaluate(() => window.__app.runCheck());
  await expectEdge(editor, page.locator('.lektorat-check-progress'));
  expect(await top(), 'Text beim Start des Prüflaufs').toBe(before);
  await poll(page);
  await expect(cancelButton(page)).toBeVisible();
  expect(await top(), 'Text mit Job-Leiste').toBe(before);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  const del = page.waitForRequest((r) => r.method() === 'DELETE' && r.url().endsWith('/jobs/job-check-x'));
  await cancelButton(page).click();
  await del;
  await expect.poll(() => page.evaluate(() => window.__app.checkLoading), { timeout: 10000 }).toBe(false);
  // Ergebnis-Fläche: neutrale Meldung statt «Fehler: …».
  const out = await page.evaluate(() => window.__app.analysisOut);
  expect(out).toContain(await tr(page, 'job.cancelled'));
  expect(out).not.toContain('error-msg');
  await expect(editor).not.toHaveAttribute('data-job-running', '');
  guard.assertClean('Lektorat-Prüflauf abbrechen');
});

// Ausserhalb einer Karte (Status-Panel der Komplettanalyse) bleibt der Block mit
// eigenem «Abbrechen». Touch kennt kein Hover: der Knopf muss in Ruhe erkennbar sein —
// sichtbarer Rahmen, Stopp-Quadrat wie im Chat. Scheitert der Abbruch (DELETE → 500),
// läuft der Job weiter und der Knopf wird wieder frei.
test('Komplett-Panel mobil: Abbrechen als Knopf erkennbar, nach Fehlschlag wieder frei', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await bootApp(page);
  await selectSeededBook(page);
  const jobId = 'job-komplett-fail';
  let deletes = 0;
  let cancelled = false;
  await page.route('**/jobs/komplett-analyse', (r) => (r.request().method() === 'POST' ? json({ jobId })(r) : r.continue()));
  await page.route(`**/jobs/${jobId}`, (r) => {
    if (r.request().method() === 'DELETE') {
      deletes += 1;
      if (deletes === 1) return json({ error_code: 'X' }, 500)(r);
      cancelled = true;
      return json({ ok: true })(r);
    }
    return json(cancelled
      ? { id: jobId, status: 'cancelled', error: 'job.cancelled', progress: 30 }
      : { id: jobId, status: 'running', progress: 30, statusText: 'job.phase.aiReply' })(r);
  });
  await page.evaluate(() => window.__app.startKomplettRun());
  const progress = page.locator('.komplett-status-panel .job-progress');
  const btn = progress.locator('.job-progress-cancel');
  await expect(btn).toBeVisible({ timeout: 10000 });
  await expect(progress.locator('.progress-bar-wrap')).toBeVisible();
  await expect(btn).toHaveText(await tr(page, 'common.cancel'));
  await expect(btn).toHaveAttribute('data-tip', await tr(page, 'job.cancelTip'));
  const look = await btn.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { border: cs.borderTopColor, width: parseFloat(cs.borderTopWidth) };
  });
  expect(look.width).toBeGreaterThan(0);
  expect(look.border).not.toMatch(/^(transparent|rgba\(.*, 0\))$/);
  await expect(btn.locator('svg.icon use')).toHaveAttribute('href', '/icons.svg#square');
  // Gefüllt: das leere Quadrat neben Text liest sich als Checkbox.
  expect(await btn.locator('svg.icon').evaluate((el) => getComputedStyle(el).fill)).not.toBe('none');
  const [icon, box] = [await btn.locator('svg.icon').boundingBox(), await btn.boundingBox()];
  expect(Math.abs((icon.y + icon.height / 2) - (box.y + box.height / 2))).toBeLessThan(1.5);
  expect(box.x + box.width).toBeLessThanOrEqual(390);

  const firstDel = page.waitForResponse((r) => r.request().method() === 'DELETE' && r.url().endsWith(`/jobs/${jobId}`));
  await btn.click();
  await firstDel;
  await expect(btn).toBeEnabled({ timeout: 5000 });
  await btn.click();
  await expect(progress.locator('.card-status')).toHaveText(await tr(page, 'job.cancelled'), { timeout: 10000 });
  await expect(btn).toBeHidden();
  expect(deletes).toBe(2);
});
