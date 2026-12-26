// Verlauf, Textwahl des Unterlagen-Pakets, «Wo einreichen?» und der Schutz des
// ungespeicherten Anschreibens gegen die ECHTE App (docs/einreichungen.md).
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

async function openWith(page, body) {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const subId = await page.evaluate(async ([id, b]) => {
    const { submissions } = await fetch(`/submissions/${id}`).then(r => r.json());
    for (const s of submissions) await fetch(`/submissions/${id}/${s.id}`, { method: 'DELETE' });
    const r = await fetch(`/submissions/${id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b),
    }).then(x => x.json());
    return r.id;
  }, [bookId, body]);
  await page.evaluate(async () => { await window.__app.toggleSubmissionsCard(); });
  await page.waitForFunction(() => document.querySelector('#submissions-card')?.checkVisibility?.());
  const row = page.locator('.submissions-table tbody tr', { hasText: body.recipient });
  const menu = async (name) => {
    await row.click({ button: 'right' });
    await page.locator('.context-menu .context-menu-item', { hasText: name }).first().click();
  };
  const cleanup = () => page.evaluate(async ([b, s]) => { await fetch(`/submissions/${b}/${s}`, { method: 'DELETE' }); }, [bookId, subId]);
  return { bookId, subId, row, menu, cleanup };
}

test('verlauf: nachfassen eintragen, Zeile zieht nach, Eintrag löschen', async ({ page }) => {
  const { row, menu, cleanup } = await openWith(page, {
    recipient: 'Agentur Verlauf', kind: 'agentur', status: 'gesendet', sent_on: '2026-01-05', follow_up_on: '2026-02-01',
    url: 'https://www.example.org/einsenden', email: 'an@example.org',
  });
  await expect(row.locator('.submissions-links a')).toHaveText(['example.org/einsenden', 'an@example.org']);
  await expect(row.locator('.submissions-cell--due')).toHaveCount(1);
  await menu('Verlauf');
  const dlg = page.locator('dialog.submissions-history-dialog');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('.submissions-history-item')).toHaveCount(1);
  await dlg.locator('textarea').fill('Per Mail nachgefragt');
  await dlg.locator('.dialog-shell__actions .confirm-dialog-btn--primary').click();
  await expect(dlg.locator('.submissions-history-item')).toHaveCount(2);
  await expect(dlg.locator('.submissions-history-item').first()).toContainText('Nachgefasst');
  await expect(dlg.locator('.submissions-history-item').first()).toContainText('Per Mail nachgefragt');
  await expect(dlg.locator('textarea')).toHaveValue('');
  await expect(row).toContainText('einmal nachgefasst');
  await expect(row.locator('.submissions-cell--due')).toHaveCount(0);
  if (process.env.SUB_SHOT) await page.screenshot({ path: process.env.SUB_SHOT + '-history.png' });

  await dlg.locator('.submissions-history-item button').first().click();
  await page.locator('#app-confirm-dialog').getByRole('button', { name: 'Löschen' }).click();
  await expect(dlg.locator('.submissions-history-item')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  if (process.env.SUB_SHOT) await page.locator('#submissions-card').screenshot({ path: process.env.SUB_SHOT + '-card.png' });
  await cleanup();
});

test('paket: fragt nach dem Textstand, bei «angefordert» ist der aktuelle vorgewählt', async ({ page }) => {
  const { menu, cleanup } = await openWith(page, {
    recipient: 'Verlag Paket', kind: 'verlag', status: 'angefordert', sent_on: '2026-01-05', response_on: '2026-02-01',
    materials: ['manuskript'], freeze: true,
  });
  await menu('Unterlagen als ZIP');
  const box = page.locator('.submissions-package');
  await expect(box.locator('.submissions-package-ask')).toBeVisible();
  await expect(box.getByRole('radio', { name: 'Aktueller Text' })).toBeChecked();
  const req = page.waitForRequest(r => r.url().endsWith('/jobs/submission-package') && r.method() === 'POST');
  await box.getByRole('button', { name: 'ZIP zusammenstellen' }).click();
  expect((await req).postDataJSON().text).toBe('live');
  await expect(box.locator('.submissions-package-ask')).toBeHidden();
  await expect(box.locator('.submissions-package-result')).toContainText('nicht aus der eingefrorenen Fassung', { timeout: 20000 });
  await box.getByRole('button', { name: 'Im Verlauf eintragen' }).click();
  const dlg = page.locator('dialog.submissions-history-dialog');
  await expect(dlg.getByRole('radio', { name: 'Unterlagen nachgereicht' })).toBeChecked();
  await expect(dlg.getByRole('switch')).toBeChecked();
  await page.keyboard.press('Escape');
  await cleanup();
});

test('formular: bei «geplant» fehlen Versanddaten, der Einsendeschluss warnt in der Liste', async ({ page }) => {
  const soon = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const { row, cleanup } = await openWith(page, { recipient: 'Preis Bald', kind: 'wettbewerb', status: 'geplant', deadline_on: soon });
  await expect(row.locator('.submissions-cell--due')).toHaveCount(1);
  await expect(row).toContainText('Einsendeschluss');
  await expect(page.locator('.submissions-due-banner')).toContainText('Einsendeschluss');
  await row.locator('button.submissions-recipient').click();
  const form = page.locator('.submissions-form');
  await expect(form.getByLabel('Einsendeschluss')).toHaveValue(soon);
  await expect(form.getByLabel('Gesendet am')).toBeHidden();
  if (process.env.SUB_SHOT) await page.locator('#submissions-card').screenshot({ path: process.env.SUB_SHOT + '-form.png' });
  await cleanup();
});

test('wo einreichen: die Frage liegt im Recherche-Chat bereit, gesendet wird nichts', async ({ page }) => {
  const { bookId, cleanup } = await openWith(page, { recipient: 'Agentur Bekannt', kind: 'agentur', status: 'gesendet' });
  await page.evaluate(() => {
    window.Alpine.store('config').researchChatEnabled = true;
    window.addEventListener('research-chat:ask', (e) => { window.__ask = e.detail; e.stopImmediatePropagation(); }, { capture: true });
  });
  await page.locator('.submissions-find-btn').click();
  if (process.env.SUB_SHOT) await page.locator('#submissions-card').screenshot({ path: process.env.SUB_SHOT + '-find.png' });
  await page.locator('.submissions-find-kinds button', { hasText: 'Agenturen' }).click();
  const ask = await page.evaluate(() => window.__ask);
  expect(String(ask.bookId)).toBe(String(bookId));
  expect(ask.question).toContain('Literaturagenturen');
  expect(ask.question).toContain('Agentur Bekannt');
  await expect(page.locator('.submissions-find')).toBeHidden();
  await cleanup();
});

test('anschreiben: Karte geht zu, bevor gespeichert ist → Rückfrage, der Brief bleibt erhalten', async ({ page }) => {
  const { bookId, subId, menu, cleanup } = await openWith(page, { recipient: 'Agentur Zurück', kind: 'agentur', status: 'geplant' });
  await menu('Anschreiben');
  const dlg = page.locator('dialog.cover-letter-dialog');
  const text = dlg.locator('textarea.cover-letter-text');
  await expect(text).toBeEditable();
  await text.fill('Mein Brief');
  await page.evaluate(() => { window.__app.showSubmissionsCard = false; });
  await page.locator('#app-confirm-dialog').getByRole('button', { name: 'Speichern' }).click();
  await expect(dlg).toBeHidden();
  await expect.poll(() => page.evaluate(async ([b, s]) => (await fetch(`/submissions/${b}/${s}/cover-letter`).then(r => r.json())).cover_letter, [bookId, subId])).toBe('Mein Brief');
  await cleanup();
});
