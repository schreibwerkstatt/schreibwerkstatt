// Lauf-Umfang-Modal der Komplettanalyse gegen die ECHTE App.
//
// Warum diese Schicht: der Dialog haengt an drei Dingen, die ein Unit-Test nicht
// zusammen sieht — dem `modal()`-Primitiv (natives <dialog> + showModal), dem
// `toggleSwitch`-Primitiv pro Schritt (x-modelable auf einen dynamischen
// Schluessel in `komplettScope`) und der Vorbelegung aus dem Server. Faellt eine
// dieser Kopplungen aus, rendert der Dialog leer oder ein Schalter bewegt nichts
// — beides sieht im Unit-Test wie ein Erfolg aus.
//
// Der Lauf selbst wird NICHT gestartet: ein echter Komplettanalyse-Job braucht
// einen KI-Provider. Geprueft wird bis zum Startknopf.

const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
  attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
});

test('Modal fragt den Umfang, der Schalter wirkt, der Startknopf zaehlt mit', async ({ page }) => {
  await page.evaluate(() => window.__app.alleAktualisieren());

  const dialog = page.locator('dialog.komplett-scope-dialog');
  await expect(dialog).toBeVisible();
  // Kern-Schritte stehen als Inventar drin — ohne Schalter.
  await expect(dialog.locator('.komplett-scope-core-item')).not.toHaveCount(0);
  const switches = dialog.locator('.toggle-switch__btn');
  const switchCount = await switches.count();
  expect(switchCount).toBeGreaterThan(1); // Schritte + «neu erstellen»

  // Vorbelegung: ohne frueheren Lauf laeuft alles.
  const before = await page.evaluate(() => window.__app.komplettScopeCount());
  expect(before.on).toBe(before.total);
  const startBtn = dialog.locator('.confirm-dialog-btn--primary');
  const fullLabel = (await startBtn.textContent()).trim();

  // Ein Schritt abgewaehlt: der State folgt dem Klick UND der Startknopf beschriftet sich um.
  await dialog.locator('.komplett-scope-step').first().locator('.toggle-switch__btn').click();
  await expect.poll(async () => (await page.evaluate(() => window.__app.komplettScopeCount())).on)
    .toBe(before.total - 1);
  await expect(startBtn).not.toHaveText(fullLabel);

  // Voreinstellung «Alles» stellt wieder her.
  await dialog.getByRole('button', { name: /Alles|Everything/ }).click();
  await expect.poll(async () => (await page.evaluate(() => window.__app.komplettScopeCount())).on)
    .toBe(before.total);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('Kein Schritt gewaehlt → der Lauf laesst sich nicht starten', async ({ page }) => {
  await page.evaluate(() => window.__app.alleAktualisieren());
  const dialog = page.locator('dialog.komplett-scope-dialog');
  await expect(dialog).toBeVisible();

  await page.evaluate(() => {
    for (const k of Object.keys(window.__app.komplettScope)) window.__app.komplettScope[k] = false;
  });
  await expect(dialog.locator('.confirm-dialog-btn--primary')).toBeDisabled();

  // Zustand fuer nachfolgende Specs zuruecksetzen (geteilte smoke.db/Session).
  await page.evaluate(() => { window.__app.setKomplettScopePreset('all'); window.__app.komplettScopeOpen = false; });
});

test('Indikation «Lohnt sich ein Lauf?» rendert die Empfehlung', async ({ page }) => {
  await page.evaluate(() => window.__app.alleAktualisieren());
  const dialog = page.locator('dialog.komplett-scope-dialog');
  await expect(dialog).toBeVisible();
  // Seed-Buch ohne abgeschlossenen Lauf → Stufe «never», der Hinweis steht sichtbar drin.
  const box = dialog.locator('.komplett-delta');
  await expect(box).toHaveClass(/komplett-delta--never/);
  await expect(box.locator('.komplett-delta-verdict')).toHaveText(/Noch nie analysiert|Never analysed/);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('Prognose zeigt, wie viel Text neu gelesen wird — ohne Preis', async ({ page }) => {
  // Antwort gestellt: ein echter Vorlauf bräuchte einen KI-Provider. Geprüft wird die
  // Darstellung (Plural, Versions-Hinweis, «Neu erstellen» schaltet auf «alles»).
  const delta = (extract) => ({
    lastRun: { endedAt: '2026-11-07T22:00:00.000Z', tokens: 1000, usd: 31.4 },
    totalChars: 1000000, changedChars: 0, added: 0, removed: 0, changedPages: 0,
    newPages: 0, deletedPages: 0, chapterCount: 0, topChapters: [], novelNames: [],
    affectedFigures: { count: 0, list: [] }, approx: false,
    verdict: { level: 'skip' }, extract,
  });
  let extract = { mode: 'multi', total: 7, cached: 5, chunks: [], versionChanged: false };
  await page.route('**/jobs/komplett-delta/**', route => route.fulfill({ json: delta(extract) }));

  await page.evaluate(() => window.__app.alleAktualisieren());
  const dialog = page.locator('dialog.komplett-scope-dialog');
  const box = dialog.locator('.komplett-delta');
  const line = box.locator('.komplett-delta-line', { hasText: /Kapitel|chapter/ });
  await expect(line).toHaveText(/2 Kapitel werden neu gelesen|2 chapters will be re-read/);
  // Kein Preis in der Prognose (die Kostenangabe beim letzten Lauf sehen nur Admins).
  await expect(line).not.toContainText('$');

  // «Neu erstellen» leert den Cache → alles.
  await dialog.locator('.komplett-scope-group--force .toggle-switch__btn').click();
  await expect(box).toContainText(/alle 7 Kapitel|all 7 chapters/);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  extract = { mode: 'multi', total: 7, cached: 0, chunks: [], versionChanged: true };
  await page.evaluate(() => window.__app.alleAktualisieren());
  await expect(box).toContainText(/alle 7 Kapitel|all 7 chapters/);
  await expect(box).toContainText(/Analyse-Vorgaben|analysis settings/);
  await page.keyboard.press('Escape');
});

test('Laufende Komplettanalyse: Abbrechen im Status-Panel, Abbruch ist kein Fehler', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  // Ohne Event-Stream pollt startPoll alle 2 s; der Stream schickte für den
  // gemockten Job nie das Ende.
  await page.route('**/events/stream**', (r) => r.fulfill({ status: 204, body: '' }));
  await bootApp(page);
  await selectSeededBook(page);
  let cancelled = false;
  await page.route('**/jobs/komplett-analyse', (r) => (r.request().method() === 'POST'
    ? r.fulfill({ contentType: 'application/json', body: JSON.stringify({ jobId: 'job-komplett-x' }) })
    : r.continue()));
  await page.route('**/jobs/job-komplett-x', (r) => {
    if (r.request().method() === 'DELETE') { cancelled = true; return r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }); }
    const job = cancelled
      ? { id: 'job-komplett-x', status: 'cancelled', error: 'job.cancelled', progress: 20 }
      : { id: 'job-komplett-x', status: 'running', progress: 20, statusText: 'job.phase.aiReply', tokensIn: 1200, tokensOut: 300 };
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify(job) });
  });
  await page.evaluate(() => window.__app.startKomplettRun());

  const panel = page.locator('.komplett-status-panel');
  const progress = panel.locator('.job-progress');
  const cancelBtn = progress.locator('.job-progress-cancel');
  await expect(cancelBtn).toBeVisible({ timeout: 10000 });
  await expect(panel.locator('.komplett-tokens')).toBeVisible();
  const del = page.waitForRequest((r) => r.method() === 'DELETE' && r.url().endsWith('/jobs/job-komplett-x'));
  await cancelBtn.click();
  await del;
  const t = (k) => page.evaluate((key) => window.__app.t(key), k);
  await expect(progress.locator('.card-status')).toHaveText(await t('job.cancelled'), { timeout: 10000 });
  await expect(progress.locator('.card-status')).not.toContainText(await t('common.errorColon'));
  await expect(cancelBtn).toBeHidden();
  guard.assertClean('Komplettanalyse abbrechen');
});

// ── «Nur Änderungen» (Delta-Lauf) ───────────────────────────────────────────────
// Antworten gestellt: ein echter Lauf bräuchte einen KI-Provider.
const deltaAnswer = (textstand) => ({
  lastRun: { endedAt: '2026-11-07T22:00:00.000Z', tokens: 1000, usd: null, delta: false },
  totalChars: 1000000, changedChars: 5000, added: 5000, removed: 0, changedPages: 3,
  newPages: 0, deletedPages: 0, chapterCount: 1, topChapters: [], novelNames: [],
  affectedFigures: { count: 0, list: [] }, approx: false, verdict: { level: 'optional' },
  extract: { mode: 'multi', total: 7, cached: 0, chunks: [], versionChanged: false }, textstand,
});
const STAND = { changed: 3, removed: 0, total: 40, ratio: 0.08, driftRatio: 0.08, sicher: true };

async function openWithStand(page, textstand) {
  await page.unroute('**/jobs/komplett-delta/**');
  await page.route('**/jobs/komplett-delta/**', r => r.fulfill({ json: deltaAnswer(textstand) }));
  await page.evaluate(() => { window.Alpine.store('config').effectiveProviderClass = 'cloud'; return window.__app.alleAktualisieren(); });
  const dialog = page.locator('dialog.komplett-scope-dialog');
  await expect(dialog.locator('.komplett-delta-verdict')).toBeVisible();
  return dialog;
}

test('«Nur Änderungen»: wählbar, Prüfungen aus, startet den Delta-Lauf und zeigt seine Bilanz', async ({ page }) => {
  await page.route('**/events/stream**', (r) => r.fulfill({ status: 204, body: '' }));
  await bootApp(page);
  await selectSeededBook(page);
  const dialog = await openWithStand(page, STAND);
  const mode = dialog.locator('.komplett-scope-mode');
  await expect(mode).toContainText(/3 von 40|3 of 40/);
  // Vorgabe bleibt der Lauf über das ganze Buch.
  await expect(mode.locator('input[type=radio]').first()).toBeChecked();
  await expect(dialog.locator('.komplett-scope-core')).toBeVisible();

  await mode.getByText(/Nur Änderungen|Changes only/).first().click();
  await expect(dialog.locator('.komplett-scope-core')).toBeHidden();
  await expect(dialog.locator('.komplett-scope-group--force')).toBeHidden();
  const switches = dialog.locator('.komplett-scope-body:visible .toggle-switch__btn');
  await expect(switches).toHaveCount(5);
  for (const s of await switches.all()) await expect(s).toHaveAttribute('aria-checked', 'false');
  await switches.first().click();

  let body = null;
  await page.route('**/jobs/komplett-delta', (r) => { body = r.request().postDataJSON(); return r.fulfill({ json: { jobId: 'job-delta-x' } }); });
  await page.route('**/jobs/job-delta-x', (r) => r.fulfill({ json: { id: 'job-delta-x', type: 'komplett-delta', status: 'done', progress: 100,
    result: { delta: { abschnitte: 3, neu: 4, geaendert: 2, weg: 1 }, warnings: [] } } }));
  await dialog.locator('.confirm-dialog-btn--primary').click();
  const result = page.locator('.komplett-delta-result');
  await expect(result).toBeVisible({ timeout: 10000 });
  await expect(result).toContainText('4');
  expect(body.scope).toEqual({ kontinuitaet: true, erzaehlprofil: false, figurAlter: false, schulweg: false, stationen: false });
  expect(body.force).toBeUndefined();
  // Phasen des Delta-Laufs, nicht die des Volllaufs.
  await expect(page.locator('.komplett-phase-item')).toHaveCount(3);
});

test('«Nur Änderungen»: ohne Änderung oder früheren Lauf gesperrt, bei viel Drift Hinweis', async ({ page }) => {
  for (const [stand, text] of [
    [{ ...STAND, changed: 0 }, /kein Abschnitt geändert|No section has changed/],
    [null, /ersten Lauf|first run/],
  ]) {
    const dialog = await openWithStand(page, stand);
    await expect(dialog.locator('.komplett-scope-mode')).toContainText(text);
    await expect(dialog.locator('.komplett-scope-mode input[type=radio]').nth(1)).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
  // Kein Abschnitt geändert, aber der Zeitstrahl steht aus: der Lauf holt nur ihn nach.
  const offen = await openWithStand(page, { ...STAND, changed: 0, zeitstrahlOffen: true });
  await expect(offen.locator('.komplett-scope-mode')).toContainText(/Zeitstrahl passt nicht mehr|timeline no longer matches/);
  await expect(offen.locator('.komplett-scope-mode input[type=radio]').nth(1)).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(offen).toBeHidden();
  const dialog = await openWithStand(page, { ...STAND, driftRatio: 0.45 });
  await expect(dialog.locator('.komplett-scope-mode')).toContainText(/45/);
  await page.keyboard.press('Escape');
});

test('Was nur ein Lauf über das ganze Buch nachholt, steht im Dialog', async ({ page }) => {
  // Gelöschte Abschnitte: auch dann, wenn sich sonst nichts geändert hat.
  for (const changed of [3, 0]) {
    const dialog = await openWithStand(page, { ...STAND, changed, geloescht: 2 });
    await expect(dialog.locator('.komplett-scope-mode')).toContainText(/gelöschte Abschnitte: 2|Sections deleted since.*: 2/);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
  // Ein Schritt des letzten Laufs fiel aus.
  await page.unroute('**/jobs/komplett-delta/**');
  let katalogOffen = true;
  await page.route('**/jobs/komplett-delta/**', r => r.fulfill({ json: { ...deltaAnswer(STAND), katalogOffen } }));
  const box = page.locator('dialog.komplett-scope-dialog .komplett-delta');
  const hinweis = box.getByText(/konnte einen Schritt nicht abschliessen|could not finish one step/);
  await page.evaluate(() => window.__app.alleAktualisieren());
  await expect(hinweis).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(box).toBeHidden();
  katalogOffen = false;
  await page.evaluate(() => window.__app.alleAktualisieren());
  await expect(box.locator('.komplett-delta-verdict')).toBeVisible();
  await expect(hinweis).toBeHidden();
  await page.keyboard.press('Escape');
});

test('Start per Klick: das Status-Panel öffnet sich und bleibt offen (Lauf über das ganze Buch)', async ({ page }) => {
  await page.route('**/events/stream**', (r) => r.fulfill({ status: 204, body: '' }));
  await bootApp(page);
  await selectSeededBook(page);
  await page.route('**/jobs/komplett-analyse', (r) => r.fulfill({ json: { jobId: 'job-voll-x' } }));
  await page.route('**/jobs/job-voll-x', (r) => r.fulfill({ json: { id: 'job-voll-x', status: 'running', progress: 20 } }));
  await page.evaluate(() => window.__app.alleAktualisieren());
  await page.locator('dialog.komplett-scope-dialog .confirm-dialog-btn--primary').click();
  await expect(page.locator('dialog.komplett-scope-dialog')).toBeHidden();
  await expect(page.locator('.komplett-status-panel')).toBeVisible();
  await expect(page.locator('.komplett-status-panel .job-progress')).toBeVisible();
});
