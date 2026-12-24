// Anschreiben-Dialog der Einreichungen-Karte und Leseprobe-Umfang der Word-Karte
// gegen die ECHTE App: Fragment-Includes, Alpine-Ausdrücke, Dialog-Mechanik,
// Speichern über /submissions/:book/:id/cover-letter. Kein KI-Lauf (der Job ist
// in tests/integration/cover-letter.test.js gedeckt).
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('anschreiben: Dialog aus dem Aktionsmenü, tippen, speichern, Word erst nach dem Speichern', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const subId = await page.evaluate(async (id) => {
    const { submissions } = await fetch(`/submissions/${id}`).then(r => r.json());
    for (const s of submissions) await fetch(`/submissions/${id}/${s.id}`, { method: 'DELETE' });
    const r = await fetch(`/submissions/${id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: 'Agentur Brief', kind: 'agentur', status: 'geplant' }),
    }).then(x => x.json());
    return r.submission?.id ?? r.id;
  }, bookId);

  await page.evaluate(async () => { await window.__app.toggleSubmissionsCard(); });
  await page.waitForFunction(() => document.querySelector('#submissions-card')?.checkVisibility?.());
  const row = page.locator('.submissions-table tbody tr', { hasText: 'Agentur Brief' });
  await row.click({ button: 'right' });
  await page.locator('.context-menu .context-menu-item', { hasText: 'Anschreiben' }).click();

  const dlg = page.locator('dialog.cover-letter-dialog');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('.dialog-shell__head .card-title')).toHaveText('Anschreiben an Agentur Brief');
  const text = dlg.locator('textarea.cover-letter-text');
  await expect(text).toHaveValue('');
  await expect(dlg.locator('a[download]')).toBeHidden();

  await text.fill('Sehr geehrte Damen und Herren,\n\nanbei mein Manuskript.');
  await dlg.locator('.dialog-shell__actions .confirm-dialog-btn--primary').click();
  await expect(dlg.locator('.card-form-saved')).toBeVisible();
  await expect(dlg.locator('a[download]')).toBeVisible();
  const stored = await page.evaluate(async ([b, s]) => (await fetch(`/submissions/${b}/${s}/cover-letter`).then(r => r.json())).cover_letter, [bookId, subId]);
  expect(stored).toBe('Sehr geehrte Damen und Herren,\n\nanbei mein Manuskript.');

  // Ungespeicherte Änderung: Esc fragt nach, Abbrechen lässt den Dialog offen.
  await text.fill('Geändert.');
  await expect(dlg.locator('a[download]')).toBeHidden();
  await page.keyboard.press('Escape');
  await page.locator('#app-confirm-dialog').getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dlg).toBeVisible();
  await dlg.locator('.dialog-shell__head .icon-btn').click();
  await page.locator('#app-confirm-dialog').getByRole('button').last().click();
  await expect(dlg).toBeHidden();

  await page.evaluate(async ([b, s]) => { await fetch(`/submissions/${b}/${s}`, { method: 'DELETE' }); }, [bookId, subId]);
});

// Viewer: der Server erlaubt das Lesen des Briefs, seinen Word-Download und das
// ZIP-Paket ab viewer (routes/submission-cover-letter.js, submission-package.js).
// Das Menü bietet ihm genau diese lesenden Aktionen; Bearbeiten, Status,
// Nachfassen, Verlag übernehmen und Löschen (alle editor) fehlen.
test('anschreiben: Viewer bekommt die lesenden Aktionen des Menüs', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const subId = await page.evaluate(async (id) => {
    const { submissions } = await fetch(`/submissions/${id}`).then(r => r.json());
    for (const s of submissions) await fetch(`/submissions/${id}/${s.id}`, { method: 'DELETE' });
    const r = await fetch(`/submissions/${id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: 'Verlag Lesend', kind: 'verlag', status: 'gesendet', sent_on: '2026-01-05', materials: ['anschreiben'] }),
    }).then(x => x.json());
    const sid = r.submission?.id ?? r.id;
    await fetch(`/submissions/${id}/${sid}/cover-letter`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cover_letter: 'Sehr geehrte Damen und Herren' }),
    });
    return sid;
  }, bookId);

  await page.evaluate(async () => { await window.__app.toggleSubmissionsCard(); });
  await page.waitForFunction(() => document.querySelector('#submissions-card')?.checkVisibility?.());
  // Rolle im Client auf viewer — die Karte liest sie über canEdit().
  await page.evaluate(() => { window.__app.currentBookRole = 'viewer'; });
  const row = page.locator('.submissions-table tbody tr', { hasText: 'Verlag Lesend' });
  await expect(row.locator('.submissions-cell-actions button')).toBeVisible();
  await row.click({ button: 'right' });
  const menu = page.locator('.context-menu').filter({ hasText: 'Unterlagen als ZIP' });
  await expect(menu).toBeVisible();
  await expect(menu.locator('.context-menu-item', { hasText: 'Anschreiben' })).toBeVisible();
  await expect(menu.locator('.context-menu-item', { hasText: 'Bearbeiten' })).toBeHidden();
  await expect(menu.locator('[role="menuitemradio"]')).toHaveCount(0);
  await expect(menu.locator('.context-menu-item--danger')).toHaveCount(0);

  await menu.locator('.context-menu-item', { hasText: 'Anschreiben' }).click();
  const dlg = page.locator('dialog.cover-letter-dialog');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('textarea.cover-letter-text')).toHaveValue('Sehr geehrte Damen und Herren');
  await expect(dlg.locator('textarea.cover-letter-text')).toHaveJSProperty('readOnly', true);
  await expect(dlg.locator('a[download]')).toBeVisible();
  await expect(dlg.locator('.dialog-shell__actions .confirm-dialog-btn--primary')).toBeHidden();
  await dlg.locator('.dialog-shell__head .icon-btn').click();
  await expect(dlg).toBeHidden();

  await page.evaluate(async ([b, s]) => { await fetch(`/submissions/${b}/${s}`, { method: 'DELETE' }); }, [bookId, subId]);
});

test('leseprobe: Word-Karte bietet den Umfang an, Einheit und Zahl stehen im Kopf', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.toggleDocxExportCard(); });
  await page.waitForFunction(() => document.querySelector('.docx-export-card')?.checkVisibility?.());
  const card = page.locator('.docx-export-card');
  await expect(card.locator('.export-leseprobe')).toBeHidden();
  await page.evaluate(() => {
    const el = document.querySelector('.docx-export-card');
    window.Alpine.$data(el).exportScope = 'leseprobe';
  });
  await expect(card.locator('.export-leseprobe')).toBeVisible();
  await expect(card.locator('.export-leseprobe-n')).toHaveValue('3');
  const ref = await page.evaluate(() => window.Alpine.$data(document.querySelector('.docx-export-card'))._exportEntity());
  expect(ref.scope).toBe('book');
  expect(ref.leseprobe).toEqual({ unit: 'chapters', n: 3 });
  await page.evaluate(() => { window.Alpine.$data(document.querySelector('.docx-export-card')).exportLeseprobeUnit = 'normseiten'; });
  await expect(card.locator('.export-leseprobe-n')).toHaveValue('30');
});
