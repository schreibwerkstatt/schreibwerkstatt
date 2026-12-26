// Ungespeicherte Eingaben gegen die echte App (public/js/unsaved.js, DESIGN.md
// «Ungespeicherte Eingaben»): Browser-Zurück, Karten- und Buchwechsel, Neuladen.
//  - Inline-Edit (Plot-Beat): Zurück speichert still
//  - Einstellungen/Neuanlage: Rückfrage; Esc bleibt samt Eingabe UND URL
//  - Buchwechsel: die Rückfrage kommt, solange das alte Buch gewählt ist
//  - Tab schliessen: der Browser warnt
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, ensureSecondBook, postJson, selectSeededBook } = require('./_helpers/app');

const dialog = (page) => page.locator('#app-confirm-dialog');
const answer = (page, name) => dialog(page).getByRole('button', { name, exact: true }).click();
const selectedBook = (page) => page.evaluate(() => String(window.Alpine.store('nav').selectedBookId));

async function openNewSubmission(page, recipient) {
  await page.evaluate(() => window.__app.toggleSubmissionsCard());
  const card = page.locator('.card--submissions');
  await expect(card).toBeVisible();
  await expect.poll(() => page.evaluate(() => location.hash)).toContain('/einreichungen');
  await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--submissions')).startCreateSubmission());
  await expect(card.locator('.submissions-form')).toBeVisible();
  await page.evaluate((r) => { window.Alpine.$data(document.querySelector('.card--submissions')).subDraft.recipient = r; }, recipient);
  return card;
}

test('Plot-Beat: Browser-Zurück speichert die Eingabe', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const act = await postJson(page, '/plot/acts', { book_id: bookId, name: 'Zurück-Akt' });
  const beat = await postJson(page, '/plot/beats', { book_id: bookId, act_id: act.id, titel: 'Zurück-Beat', status: 'geplant' });
  const stored = () => page.evaluate(async ([b, id]) =>
    (await (await fetch(`/plot?book_id=${b}`)).json()).beats.find(x => x.id === id)?.beschreibung, [bookId, beat.id]);
  try {
    await page.evaluate(() => window.__app.toggleMyStatsCard());
    await expect(page.locator('.card--my-stats, .card--mystats').first()).toBeVisible();
    await page.evaluate(() => window.__app.togglePlotCard());
    await page.locator(`.card--plot .plot-beat[data-beat-id="${beat.id}"]:visible .plot-beat-title`).first().click();
    await page.locator('.plot-beat-edit-desc').fill('Darf nicht verloren gehen');
    await page.goBack();
    await expect.poll(stored).toBe('Darf nicht verloren gehen');
    await expect(dialog(page)).toBeHidden();
  } finally {
    await page.evaluate(async ([a, b]) => {
      await fetch(`/plot/beats/${b}`, { method: 'DELETE' });
      await fetch(`/plot/acts/${a}`, { method: 'DELETE' });
    }, [act.id, beat.id]);
  }
});

test('Formular: Zurück fragt, Esc bleibt mit Eingabe und URL, Verwerfen geht weiter', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const before = await page.evaluate(() => location.hash);
  const card = await openNewSubmission(page, 'Verlag Zurück');
  const here = await page.evaluate(() => location.hash);

  await page.goBack();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(card.locator('.submissions-form')).toBeVisible();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe(here);
  expect(await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--submissions')).subDraft.recipient)).toBe('Verlag Zurück');

  // Karten-Knopf: dieselbe Frage.
  await page.evaluate(() => { window.__app.toggleMyStatsCard(); });
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card).toBeVisible();

  await page.goBack();
  await expect(dialog(page)).toBeVisible();
  await answer(page, 'Verwerfen');
  await expect(card).toBeHidden();
  expect(here).not.toBe(before);
});

test('EPUB-Metadaten: Kartenwechsel fragt, Speichern schreibt', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await page.evaluate(() => window.__app.toggleEpubExportCard());
  const data = (fn, arg) => page.evaluate(`(${fn})(window.Alpine.$data(document.querySelector('.epub-export-card')), ${JSON.stringify(arg)})`);
  await expect.poll(() => data((c) => c.pubLoaded && !!c.pub)).toBe(true);
  const marker = `Widmung ${Date.now()}`;
  await data((c, v) => { c.pub.dedication = v; }, marker);
  await page.evaluate(() => { window.__app.toggleMyStatsCard(); });
  await expect(dialog(page)).toBeVisible();
  await answer(page, 'Speichern');
  await expect(page.locator('.epub-export-card')).toBeHidden();
  await expect(dialog(page)).toBeHidden();
  const stored = await page.evaluate(async (id) => JSON.stringify(await (await fetch(`/publication/${id}`)).json()), bookId);
  expect(stored).toContain(marker);
});

test('Buchwechsel über die Auswahl: Bleiben behält Buch und Eingabe, Speichern trifft das alte Buch', async ({ page }) => {
  await bootApp(page);
  const bookId = String(await selectSeededBook(page));
  const other = String(await ensureSecondBook(page, 'Zweites Buch'));
  await openNewSubmission(page, 'Verlag Buchwechsel');
  const pick = () => page.evaluate((id) => {
    const el = [...document.querySelectorAll('[x-data]')].find(e => (e.getAttribute('@combobox-change') || '').startsWith('chooseBook'));
    window.Alpine.$data(el).select(id);
  }, other);
  const shown = () => page.evaluate(() => String(window.Alpine.$data([...document.querySelectorAll('[x-data]')]
    .find(e => (e.getAttribute('@combobox-change') || '').startsWith('chooseBook'))).value));

  await pick();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(shown).toBe(bookId);
  expect(await selectedBook(page)).toBe(bookId);
  await expect(page.locator('.submissions-form')).toBeVisible();

  await pick();
  await expect(dialog(page)).toBeVisible();
  await answer(page, 'Speichern');
  await expect.poll(() => selectedBook(page)).toBe(other);
  await expect.poll(shown).toBe(other);
  const rows = (id) => page.evaluate(async (b) => JSON.stringify(await (await fetch(`/submissions/${b}`)).json()), id);
  expect(await rows(bookId)).toContain('Verlag Buchwechsel');
  expect(await rows(other)).not.toContain('Verlag Buchwechsel');
});

test('Tab schliessen: warnt nur mit offener Eingabe', async ({ context }) => {
  for (const dirty of [false, true]) {
    const page = await context.newPage();
    await bootApp(page);
    await selectSeededBook(page);
    if (dirty) await openNewSubmission(page, 'Verlag Tab');
    await page.mouse.click(5, 5);
    let asked = false;
    page.on('dialog', (d) => { if (d.type() === 'beforeunload') asked = true; d.accept().catch(() => {}); });
    await page.close({ runBeforeUnload: true });
    await page.waitForEvent('close', { timeout: 5000 }).catch(() => {});
    expect(asked).toBe(dirty);
  }
});
