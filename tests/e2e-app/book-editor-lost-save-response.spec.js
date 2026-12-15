// Bucheditor: ein Save, dessen Antwort unterwegs verloren geht (Zug, Funkloch),
// ist ein EIGENER Stand — der nächste Save darf dafür keinen Konflikt melden.
// Erkannt über die Save-Kennung (repo/save-ids.js, pages.last_save_id): der
// Pre-Check sieht den eigenen Stand, der Server nimmt den Save trotz altem
// Stempel an. Gegenprobe: ein fremder Write dazwischen bleibt ein Konflikt.

const { test, expect } = require('@playwright/test');
const { serverHtml } = require('./_helpers/app');
const { data, openBookEditor, typeInFirstBlock, loseNextSaveResponse } = require('./_helpers/book-editor');

test.describe.configure({ mode: 'serial' });

const saveAll = (page) => data(page, (d) => d.saveAllDirty());
const firstBlock = (page) => data(page, (d) => {
  const b = d.blocks.find((x) => x.kind === 'page');
  return { pageId: b.pageId, dirty: b.dirty, conflict: !!b.conflict, saveError: b.saveError, offline: b.offline };
});

test('Verlorene Save-Antwort: der nächste Save meldet keinen Konflikt gegen sich selbst', async ({ page }) => {
  await openBookEditor(page);
  await typeInFirstBlock(page, ' Verlorenbuch');
  const lost = await loseNextSaveResponse(page);
  await saveAll(page);
  await lost.done;
  expect(lost.status()).toBe(200);
  // Antwort verloren = Netzfehler: der Block steht auf «offline», lokal gesichert.
  await expect.poll(async () => (await firstBlock(page)).offline).toBe(true);

  await typeInFirstBlock(page, ' und weiter');
  await saveAll(page);
  await expect.poll(async () => (await firstBlock(page)).dirty, { timeout: 15000 }).toBe(false);
  const b = await firstBlock(page);
  expect(b.conflict).toBe(false);
  const html = await serverHtml(page, b.pageId);
  expect(html).toContain('und weiter');
  expect(html.split('Verlorenbuch').length - 1).toBe(1);
});

test('Gegenprobe: fremder Write nach dem verlorenen Save bleibt ein Konflikt', async ({ page }) => {
  await openBookEditor(page);
  await typeInFirstBlock(page, ' Zweitprobe');
  const lost = await loseNextSaveResponse(page);
  await saveAll(page);
  await lost.done;
  // Antwort verloren = Netzfehler: der Block steht auf «offline», lokal gesichert.
  await expect.poll(async () => (await firstBlock(page)).offline).toBe(true);

  // Anderer Schreiber ohne Save-Kennung (Job, alter Client) — beendet die
  // Eigen-Erkennung.
  const { pageId } = await firstBlock(page);
  const status = await page.evaluate(async (id) => {
    const cur = await (await fetch(`/content/pages/${id}?__fresh=1`)).json();
    const r = await fetch(`/content/pages/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ html: cur.html + '<p>Fremd dazu</p>', expected_updated_at: cur.updated_at }),
    });
    return r.status;
  }, pageId);
  expect(status).toBe(200);

  await typeInFirstBlock(page, ' noch mehr');
  await saveAll(page);
  await expect.poll(async () => (await firstBlock(page)).conflict, { timeout: 15000 }).toBe(true);
  expect(await serverHtml(page, pageId)).toContain('Fremd dazu');
});
