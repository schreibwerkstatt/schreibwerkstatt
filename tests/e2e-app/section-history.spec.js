// Browser-Zurück/Vorwärts zwischen Abschnitten gegen die echte App
// (public/js/app/app-hash-router/). Jeder Abschnitt ist ein eigener Schritt im
// Verlauf; ein Link auf einen fehlenden Abschnitt sagt das und hält nicht fest.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const hash = (page) => page.evaluate(() => location.hash);
const historyLength = (page) => page.evaluate(() => history.length);
const pageIds = (page) => page.evaluate(() => window.Alpine.store('nav').pages.map(p => p.id));
const openSection = (page, id) => page.evaluate(async (pid) => {
  await window.__app.selectPage(window.Alpine.store('nav').pages.find(p => p.id === pid));
}, id);

async function expectSection(page, id) {
  await expect.poll(() => page.evaluate(() => (window.__app.showEditorCard ? window.__app.currentPage?.id : null))).toBe(id);
  await expect.poll(() => hash(page)).toContain(`/page/${id}`);
}

async function startDirtyEdit(page) {
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForFunction(() => window.__app.editMode);
  await page.evaluate(() => { window.__app.editDirty = true; });
}

test('Zurück und Vorwärts gehen Abschnitt für Abschnitt', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const [a, b, c] = await pageIds(page);
  for (const id of [a, b, c]) { await openSection(page, id); await expectSection(page, id); }
  await page.goBack();
  await expectSection(page, b);
  await page.goBack();
  await expectSection(page, a);
  await page.goForward();
  await expectSection(page, b);
});

test('Wechsel aus dem Edit-Modus: genau ein Schritt im Verlauf', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const [a, b] = await pageIds(page);
  await openSection(page, a);
  await expectSection(page, a);
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForFunction(() => window.__app.editMode);
  const before = await historyLength(page);
  await openSection(page, b);
  await expectSection(page, b);
  expect(await historyLength(page)).toBe(before + 1);
  await page.goBack();
  await expectSection(page, a);
});

test('Zurück mit abgelehnter Rückfrage: Abschnitt und Adresse bleiben zusammen', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const [a, b] = await pageIds(page);
  await openSection(page, a);
  await expectSection(page, a);
  await openSection(page, b);
  await expectSection(page, b);
  await startDirtyEdit(page);
  await page.goBack();
  const dialog = page.locator('#app-confirm-dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expectSection(page, b);
  expect(await page.evaluate(() => window.__app.editMode)).toBe(true);
});

test('Link auf einen fehlenden Abschnitt: Meldung, Adresse folgt der Ansicht, Zurück geht weiter', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const [a, b] = await pageIds(page);
  await openSection(page, a);
  await expectSection(page, a);
  await openSection(page, b);
  await expectSection(page, b);
  await page.evaluate((id) => { location.hash = `#book/${id}/page/99999999`; }, bookId);
  await expect.poll(() => page.evaluate(() => window.__app.status)).toBe('Diesen Abschnitt gibt es nicht mehr.');
  await expectSection(page, b);
  await page.goBack();
  await expectSection(page, b);
  await page.goBack();
  await expectSection(page, a);
});

// Zwischen Adresswechsel und `hashchange` liegen einige Millisekunden. Ändert
// sich in dieser Zeit etwas an der offenen Seite (nachgeladene Daten), darf der
// Schreib-Watcher das Sprungziel nicht mit der alten Ansicht überschreiben.
test('Seitendaten ändern sich mitten im Zurück: das Ziel gewinnt', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const [a, b] = await pageIds(page);
  await openSection(page, a);
  await expectSection(page, a);
  await openSection(page, b);
  await expectSection(page, b);
  await page.evaluate(() => window.addEventListener('popstate', () => {
    window.__app.currentPage.updated_at = new Date().toISOString();
  }));
  await page.goBack();
  await expectSection(page, a);
  await page.goForward();
  await expectSection(page, b);
});
