// Ideen-Stufen pro Buch gegen die ECHTE App (docs/ideen-board.md, „Stufen pro
// Buch"): Spaltenzahl des Rasters, angebotene Stufen-Knoepfe, Umschalten ueber
// den Schalter „Spalten" — und dass eine Idee in einer abgeschalteten Stufe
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

test('ideen-stages: zwei Stufen → zwei Spalten, Zuschalten ueber „Spalten", belegte Stufe bleibt', async ({ page }) => {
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
    const stageItems = cardMenu.getByRole('menuitem').filter({ hasText: /Auf «/, visible: true });
    const openCardMenu = async () => {
      await probe.hover();
      await probe.getByRole('button', { name: 'Aktionen' }).click();
      await expect(cardMenu).toBeVisible();
    };
    const expectStageTargets = async (labels) => {
      await openCardMenu();
      await expect(stageItems).toHaveText(labels.map(l => `Auf «${l}» setzen`));
      await page.keyboard.press('Escape');
      await expect(cardMenu).toBeHidden();
    };
    const setStage = async (label) => {
      await openCardMenu();
      await stageItems.filter({ hasText: `«${label}»` }).click();
    };
    await expectStageTargets(['Erledigt']);

    // Zuschalten ueber das Ansichts-Menue der Filterleiste. Ohne die Stufe
    // `verworfen` bietet es auch das Einblenden der Verworfenen nicht an.
    const toggle = card.locator('.view-menu-toggle');
    const stagesMenu = card.locator('.view-menu-panel');
    const stageItem = (label) => stagesMenu.locator('[role="menuitemcheckbox"]', { hasText: label });
    await toggle.click();
    await expect(stagesMenu).toBeVisible();
    await expect(stageItem('Verworfene anzeigen')).toBeHidden();
    await stageItem('In Arbeit').click();
    await expect(stageItem('In Arbeit')).toHaveAttribute('aria-checked', 'true');
    // Schalter halten das Menue offen — der naechste Schalter ist einen Klick entfernt.
    await expect(stagesMenu).toBeVisible();
    await expect(card.locator('.ideen-board-head-col')).toHaveCount(3);
    expect(await gridColumnCount(board)).toBe(4);
    await page.keyboard.press('Escape');
    await expect(stagesMenu).toBeHidden();
    await expectStageTargets(['In Arbeit', 'Erledigt']);

    // Idee in „In Arbeit", dann Stufe wieder abschalten: die Spalte bleibt,
    // markiert, und bietet sich nicht mehr als Ziel an.
    await setStage('In Arbeit');
    await expect(card.locator(`[data-idee-status-cell="in_arbeit"] [data-idee-card-id="${idee.id}"]`)).toHaveCount(1);
    if (!(await stagesMenu.isVisible())) await toggle.click();
    await stageItem('In Arbeit').click();
    await expect(stageItem('In Arbeit')).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');
    await expect(stagesMenu).toBeHidden();
    await expect(card.locator('.ideen-board-head-col--inactive')).toHaveCount(1);
    await expect(card.locator('.ideen-board-head-col')).toHaveCount(3);
    await expectStageTargets(['Offen', 'Erledigt']);

    // Herausziehen geht: danach ist die Spalte leer und verschwindet.
    await setStage('Erledigt');
    await expect(card.locator('.ideen-board-head-col')).toHaveCount(2);
    await expect(card.locator('.ideen-board-head-col--inactive')).toHaveCount(0);
  } finally {
    await putStages(page, bookId, ALL);
    await page.evaluate((ids) => Promise.all(ids.map(id => fetch(`/ideen/${id}`, { method: 'DELETE' }))), ideeIds);
  }
});
