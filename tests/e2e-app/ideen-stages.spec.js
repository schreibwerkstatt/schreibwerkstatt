// Ideen-Stufen pro Buch gegen die ECHTE App (docs/ideen-board.md, „Stufen pro
// Buch"): Spaltenzahl des Rasters, angebotene Stufen-Knoepfe, Umschalten in
// den Bucheinstellungen — und dass eine Idee in einer abgeschalteten Stufe
// ihre Spalte behaelt.
//
// Hier und nicht im Unit-Test, weil die Spaltenzahl eine Layout-Aussage ist
// (Grid-CSS der Shell: `--ideen-cols` je Modifier-Klasse).
//
// Die App-Suite teilt EINEN Seed-Stand; ideen-board.spec.js erwartet vier
// Spalten. Darum stellt dieses Spec die Stufen am Ende wieder auf alle vier.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const ALL = ['offen', 'in_arbeit', 'erledigt', 'verworfen'];

async function putStages(page, bookId, stages) {
  return page.evaluate(({ id, s }) => fetch('/ideen/stages', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ book_id: id, stages: s }),
  }).then(r => r.json()), { id: bookId, s: stages });
}

async function gridColumnCount(board) {
  return board.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
}

test('ideen-stages: zwei Stufen → zwei Spalten, Umschalten in den Bucheinstellungen, belegte Stufe bleibt', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ideeIds = [];
  try {
    const chapterId = await page.evaluate(async (id) => {
      const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
      return tree.chapters[0].id;
    }, bookId);
    const idee = await page.evaluate(({ id, cid }) => fetch('/ideen', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, chapter_id: cid, content: 'Stufen-Probe' }),
    }).then(r => r.json()), { id: bookId, cid: chapterId });
    ideeIds.push(idee.id);

    expect((await putStages(page, bookId, [])).stages).toEqual(['offen', 'erledigt']);

    await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
    const card = page.locator('#ideen-board-card');
    const board = card.locator('.ideen-board');
    await expect(board).toBeVisible();

    // Zwei Stufen: Spaltenkoepfe, Raster (Bahn + 2), Stufen-Knoepfe.
    await expect(card.locator('.ideen-board-head-col')).toHaveCount(2);
    expect(await gridColumnCount(board)).toBe(3);
    const probe = card.locator(`[data-idee-card-id="${idee.id}"]`);
    // Stufen-Ziele der Karte = Stufen-Eintraege ihres Aktionsmenues.
    const cardMenu = page.locator('.context-menu:visible');
    const stageItems = cardMenu.getByRole('menuitemradio').filter({ visible: true });
    const openCardMenu = async () => {
      await probe.hover();
      await probe.getByRole('button', { name: 'Aktionen' }).click();
      await expect(cardMenu).toBeVisible();
    };
    const expectStageTargets = async (labels) => {
      await openCardMenu();
      await expect(stageItems).toHaveText(labels.map(l => new RegExp(`^\\s*${l}\\s*$`)));
      await page.keyboard.press('Escape');
      await expect(cardMenu).toBeHidden();
    };
    const setStage = async (label) => {
      await openCardMenu();
      await stageItems.filter({ hasText: label }).click();
    };
    await expectStageTargets(['Offen', 'Erledigt']);

    // Umgeschaltet wird in den Bucheinstellungen (Reiter «Status & Ziele»), nicht
    // im Ansichts-Menue. Ob das «Erledigte einblenden» anbietet, haengt am Bestand,
    // den fruehere Specs im selben Shard hinterlassen haben: geprueft wird darum
    // nur, dass es keine anderen Schalter traegt.
    const viewKeys = await card.evaluate(el => window.Alpine.$data(el).viewMenuSpec().items.map(i => i.key));
    expect(viewKeys.filter(k => !['showErledigt', 'showVerworfen'].includes(k))).toEqual([]);
    const toggleStage = async (label, on) => {
      await page.evaluate(async () => {
        const { openBookSettingsTab } = await import('/js/book/book-settings/open-tab.js');
        await openBookSettingsTab('goals');
      });
      const settings = page.locator('.card--book-settings');
      const sw = settings.getByRole('switch', { name: label });
      await expect(sw).toHaveAttribute('aria-checked', String(!on));
      await sw.click();
      await expect(sw).toHaveAttribute('aria-checked', String(on));
      await settings.locator('[data-hotkey="save"]').click();
      await expect(settings.locator('.card-header .card-form-saved')).toBeVisible();
      await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
      await expect(board).toBeVisible();
    };
    await toggleStage('In Arbeit', true);
    await expect(card.locator('.ideen-board-head-col')).toHaveCount(3);
    expect(await gridColumnCount(board)).toBe(4);
    await expectStageTargets(['Offen', 'In Arbeit', 'Erledigt']);

    // Idee in „In Arbeit", dann Stufe wieder abschalten: die Spalte bleibt,
    // markiert; im Menü steht sie nur noch als aktuelle Stufe dieser Idee.
    await setStage('In Arbeit');
    await expect(card.locator(`[data-idee-status-cell="in_arbeit"] [data-idee-card-id="${idee.id}"]`)).toHaveCount(1);
    await toggleStage('In Arbeit', false);
    await expect(card.locator('.ideen-board-head-col--inactive')).toHaveCount(1);
    await expect(card.locator('.ideen-board-head-col')).toHaveCount(3);
    await expectStageTargets(['Offen', 'In Arbeit', 'Erledigt']);

    // Herausziehen geht: danach ist die Spalte leer und verschwindet.
    await setStage('Erledigt');
    await expect(card.locator('.ideen-board-head-col')).toHaveCount(2);
    await expect(card.locator('.ideen-board-head-col--inactive')).toHaveCount(0);
  } finally {
    await putStages(page, bookId, ALL);
    await page.evaluate((ids) => Promise.all(ids.map(id => fetch(`/ideen/${id}`, { method: 'DELETE' }))), ideeIds);
  }
});

test('ideen-auto-check: Schalter steht in «Profil & Einstellungen» und bleibt gespeichert', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const read = () => page.evaluate(() => fetch('/me/settings').then(r => r.json()).then(d => d.ideen_auto_check));
  expect(await read()).toBe(true);
  try {
    await page.evaluate(() => window.__app.toggleUserSettingsCard());
    const card = page.locator('[x-data="userSettingsCard"]');
    const sw = card.getByRole('switch', { name: 'Offene Ideen nach dem Speichern prüfen' });
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await sw.click();
    await card.locator('[data-hotkey="save"]').click();
    await expect.poll(read).toBe(false);
  } finally {
    await page.evaluate(() => fetch('/me/settings', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ideen_auto_check: true }),
    }));
  }
});
