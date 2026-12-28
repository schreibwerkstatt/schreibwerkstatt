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
  await expect(form.getByRole('switch')).toBeChecked();
  await form.locator('.submissions-form-actions .primary').click();
  await expect(form).toBeHidden();

  await expect(page.locator('.submissions-table tbody tr')).toHaveCount(2);
  const row = page.locator('.submissions-table tbody tr', { hasText: 'Agentur Nord' });
  await expect(row.locator('.badge').first()).toHaveClass(/badge-info/);
  await expect(row.locator('.submissions-cell--due')).toHaveCount(0);
  await expect(row.locator('.submissions-material')).toHaveText(['Anschreiben', 'Exposé']);
  // Fassung verknuepft (Spalte «Textstand»).
  await expect(row.locator('button.text-link').last()).toHaveText(/Fassung \d+|Version \d+/);

  const saved = await page.evaluate(async (id) => (await fetch(`/submissions/${id}`).then(r => r.json())).submissions, bookId);
  const nord = saved.find(s => s.recipient === 'Agentur Nord');
  expect(nord.materials).toEqual(['anschreiben', 'expose']);
  expect(nord.snapshot_id).not.toBeNull();

  // Ueberblick: Kacheln, Verteilungsbalken, Faellig-Banner zeigt «Verlag Alt».
  await expect(page.locator('.submissions-kpi')).toHaveCount(4);
  await expect(page.locator('.submissions-dist-seg')).toHaveCount(1);
  await expect(page.locator('.submissions-due-banner')).toBeVisible();
  await page.locator('.submissions-due-banner button').click();
  await expect(page.locator('.submissions-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.submissions-due-banner')).toBeHidden();
  const filters = page.locator('.submissions-filters .tabs-btn');
  await filters.first().click();
  await expect(filters.first()).toHaveAttribute('aria-pressed', 'true');
  const [rowH, btnH] = await page.evaluate(() => ['.submissions-filters .tabs', '.card--submissions .card-toolbar .btn-compact']
    .map((s) => document.querySelector(s).getBoundingClientRect().height));
  expect(Math.abs(rowH - btnH), 'Filter so hoch wie die Knöpfe daneben').toBeLessThanOrEqual(1);
  await expect(page.locator('.submissions-table tbody tr')).toHaveCount(2);
  if (process.env.SUB_SHOT) await page.locator('#submissions-card').screenshot({ path: process.env.SUB_SHOT });

  // Schnellwechsel im Aktionsmenue: «Absage» setzt Status und Antwortdatum heute.
  const alt = page.locator('.submissions-table tbody tr', { hasText: 'Verlag Alt' });
  await alt.click({ button: 'right' });
  await page.locator('.context-menu [role="menuitemradio"]', { hasText: 'Absage' }).click();
  await expect(alt.locator('.badge').first()).toHaveClass(/badge-err/);
  await expect(alt).toHaveClass(/submissions-row--closed/);
  await expect(page.locator('.submissions-cell--due')).toHaveCount(0);
  const altSaved = await page.evaluate(async (id) => (await fetch(`/submissions/${id}`).then(r => r.json()))
    .submissions.find(s => s.recipient === 'Verlag Alt'), bookId);
  expect(altSaved.status).toBe('absage');
  expect(altSaved.response_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);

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
  // Timer-Rad: Default 30 Min.; ein Zug im Uhrzeigersinn (12 → 3 Uhr) dreht
  // eine Viertelstunde dazu (45), Bild ab rastet sechsmal auf 5er zurück → 15.
  const dial = page.locator('.header-sprint-dial');
  await expect(dial).toHaveAttribute('aria-valuenow', '30');
  // Das Popover blendet per x-transition ein: das Rad trägt seinen Wert schon,
  // bevor es sichtbar ist — erst danach hat es eine Box.
  await expect(dial).toBeVisible();
  const box = await dial.boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2, r = box.width * 0.4;
  await page.mouse.move(cx, cy - r);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) {
    const a = (i / 6) * (Math.PI / 2);
    await page.mouse.move(cx + r * Math.sin(a), cy - r * Math.cos(a));
  }
  await page.mouse.up();
  await expect(dial).toHaveAttribute('aria-valuenow', '45');
  await dial.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('PageDown');
  await expect(dial).toHaveAttribute('aria-valuenow', '15');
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
