// Einreichungen-Karte + Schreibsprint im App-Kopf gegen die ECHTE App.
//
// Der Smoke prueft nur „oeffnet ohne Konsolenfehler"; hier geht es um die Kette
// aus Formular → /submissions → Fassung einfrieren → Tabelle mit Plakette und
// Nachfass-Markierung, und beim Sprint um Popover → Start → Beenden → Bilanz →
// /me/sprints.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('einreichungen: anlegen mit eingefrorener Fassung, Nachfassen faellig, loeschen', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  // Eine Wegwerf-DB fuer die ganze App-Suite: vorher aufraeumen.
  await page.evaluate(async (id) => {
    const { submissions } = await fetch(`/submissions/${id}`).then(r => r.json());
    for (const s of submissions) await fetch(`/submissions/${id}/${s.id}`, { method: 'DELETE' });
    // Eine faellige Einreichung ohne Fassung direkt per API.
    await fetch(`/submissions/${id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: 'Verlag Alt', kind: 'verlag', status: 'gesendet', sent_on: '2026-01-05', follow_up_on: '2026-02-01' }),
    });
  }, bookId);

  await page.evaluate(async () => { await window.__app.toggleSubmissionsCard(); });
  await page.waitForFunction(() => document.querySelector('#submissions-card')?.checkVisibility?.());
  await expect(page.locator('.submissions-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.submissions-cell--due')).toHaveCount(1);

  // Anlegen ueber das Formular: Empfaenger + zwei Unterlagen, Einfrieren ist an.
  await page.locator('#submissions-card .card-toolbar button').first().click();
  const form = page.locator('.submissions-form');
  await expect(form).toBeVisible();
  await form.locator('input[type="text"]').first().fill('Agentur Nord');
  await form.locator('.submissions-materials .filter-chip').nth(0).click();
  await form.locator('.submissions-materials .filter-chip').nth(1).click();
  await expect(form.locator('input[type="checkbox"]')).toBeChecked();
  await form.locator('.submissions-form-actions .primary').click();
  await expect(form).toBeHidden();

  await expect(page.locator('.submissions-table tbody tr')).toHaveCount(2);
  const row = page.locator('.submissions-table tbody tr', { hasText: 'Agentur Nord' });
  await expect(row.locator('.badge').first()).toHaveClass(/badge-info/);
  await expect(row.locator('.submissions-cell--due')).toHaveCount(0);
  await expect(row.locator('.submissions-recipient-stack')).toContainText(/Anschreiben, Exposé/);
  // Fassung verknuepft (Spalte «Textstand»).
  await expect(row.locator('button.text-link').last()).toHaveText(/Fassung \d+|Version \d+/);

  const saved = await page.evaluate(async (id) => (await fetch(`/submissions/${id}`).then(r => r.json())).submissions, bookId);
  const nord = saved.find(s => s.recipient === 'Agentur Nord');
  expect(nord.materials).toEqual(['anschreiben', 'expose']);
  expect(nord.snapshot_id).not.toBeNull();

  // Loeschen ueber das Aktionsmenue (Rechtsklick), Bestaetigung im App-Dialog.
  await row.click({ button: 'right' });
  await page.locator('.context-menu .context-menu-item--danger').click();
  await page.locator('#app-confirm-dialog').getByRole('button', { name: 'Löschen' }).click();
  await expect(page.locator('.submissions-table tbody tr')).toHaveCount(1);
});

test('schreibsprint: starten, beenden, Bilanz und Speicherung', async ({ page }) => {
  await page.clock.install();
  await bootApp(page);
  await selectSeededBook(page);

  const btn = page.locator('.header-sprint-btn');
  await expect(btn).toBeVisible();
  await btn.click();
  await page.locator('.header-sprint-popover .filter-chip').first().click(); // 15 Min.
  await page.locator('.header-sprint-popover button.primary').click();
  await page.waitForFunction(() => !!window.Alpine.store('sprint').running);

  // Start schliesst das Popover (header-sprint.js#start). Unter der falschen Uhr
  // laeuft dessen Ausblend-Transition erst mit fastForward zu Ende — darum danach
  // pruefen und ueber den Header-Knopf wieder oeffnen, statt in die Transition
  // hineinzuklicken.
  expect(await page.evaluate(() => window.Alpine.store('sprint').popoverOpen)).toBe(false);

  // Zwei Minuten spaeter beenden: Bilanz erscheint, Server hat den Sprint.
  await page.clock.fastForward('02:00');
  await expect(page.locator('.header-sprint-popover')).toBeHidden();
  await btn.click();
  await page.locator('.header-sprint-popover button.primary').click();
  await page.waitForFunction(() => !!window.Alpine.store('sprint').result);
  await expect(page.locator('.header-sprint-popover')).toContainText(/Ziel nicht erreicht|Goal not reached/);

  const hist = await page.evaluate(() => fetch('/me/profile-stats-history').then(r => r.json()));
  expect(hist.sprints.length).toBeGreaterThan(0);
  expect(hist.sprints.at(-1).planned_seconds).toBe(900);
});
