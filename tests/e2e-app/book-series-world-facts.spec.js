// Buchreihe (Tab «Reihe» der Bucheinstellungen) und Pflege der Welt-Fakten gegen
// die ECHTE App. Der Smoke rendert beide Oberflächen nur leer; hier laufen die
// Aktionen samt Server-Roundtrip: Reihe anlegen/verlassen, Fakt anlegen, ändern,
// löschen. Die Übernahme aus dem Vorband deckt der Integrationstest ab
// (tests/integration/book-series.test.js) — sie braucht ein zweites Buch.
//
// Das Seed-Buch ist geteilt: jeder Test räumt hinter sich auf (Reihe verlassen,
// Fakt löschen), Namen tragen einen Lauf-Suffix (reuseExistingServer).
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const RUN = String(Date.now()).slice(-6);

test('Reihe: anlegen zeigt Band 1, verlassen räumt die Reihe ab', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const card = page.locator('.card--settings');

  await page.evaluate(() => window.__app.toggleBookSettingsCard());
  await expect(card).toBeVisible();
  await card.locator('.tabs-btn', { hasText: 'Reihe' }).click();

  const name = `Saga ${RUN}`;
  await card.locator('#series-new-name').fill(name);
  await card.getByRole('button', { name: 'Reihe anlegen' }).click();

  const member = card.locator('.series-member--current');
  await expect(member).toContainText('1');
  await expect(card.locator('#series-name')).toHaveValue(name);

  await card.getByRole('button', { name: 'Reihe verlassen' }).click();
  await page.locator('#app-confirm-dialog').getByRole('button', { name: 'Reihe verlassen' }).click();
  await expect(card.locator('#series-new-name')).toBeVisible();
  const state = await page.evaluate(async (id) => (await fetch(`/book-series/${id}`)).json(), bookId);
  expect(state.series).toBeNull();
});

test('Welt-Fakten: anlegen, als gepflegt markiert, ändern, löschen', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const card = page.locator('.card--weltfakten');

  await page.evaluate(() => window.__app.toggleWorldFactsCard());
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Neuer Buchfakt', exact: true }).click();

  const panel = card.locator('.weltfakten-edit-panel');
  await expect(panel).toBeVisible();
  const fakt = `Der Turm hat ${RUN} Stufen`;
  await panel.locator('input[type="text"]').last().fill(`Turm ${RUN}`);
  await panel.locator('textarea').fill(fakt);
  await panel.getByRole('button', { name: 'Speichern' }).click();

  const row = card.locator('.weltfakten-row', { hasText: fakt });
  await expect(row).toBeVisible();
  await expect(row.locator('.tag--curated')).toBeVisible();

  // Der Chevron klappt das Detail mit den Aktionen auf; Klick auf die Aussage öffnet
  // direkt das Bearbeiten, ein Klick daneben speichert (Inline-Edit). Rechtsklick
  // öffnet die Aktionen als Menü.
  const menu = page.locator('.context-menu[x-ref="actionMenu"]:visible');
  await row.locator('.row-expand').click();
  const detail = card.locator('.weltfakten-detail');
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Fakt bearbeiten' })).toBeVisible();
  await row.locator('.weltfakten-fakt').click();
  const panelEdit = card.locator('.weltfakten-detail .weltfakten-edit-panel');
  await expect(panelEdit).toBeVisible();
  const edited = `${fakt} und ein Dach`;
  await panelEdit.locator('textarea').fill(edited);
  await card.locator('.card-title').click();
  const rowEdited = card.locator('.weltfakten-row', { hasText: edited });
  await expect(rowEdited).toBeVisible();
  await expect(card.locator('.weltfakten-edit-panel')).toHaveCount(0);

  await rowEdited.locator('.weltfakten-fakt').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Löschen' }).click();
  await page.locator('#app-confirm-dialog').getByRole('button', { name: 'Löschen' }).click();
  await expect(rowEdited).toHaveCount(0);
  const left = await page.evaluate(async (id) => (await fetch(`/world-facts/${id}`)).json(), bookId);
  expect(left.fakten.some(f => String(f.fakt).includes(RUN))).toBe(false);
});

test('Welt-Fakten: Kapitel-Bezug im Formular wird manueller Bezug am Fakt', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const card = page.locator('.card--weltfakten');
  await page.evaluate(() => window.__app.toggleWorldFactsCard());
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Neuer Buchfakt', exact: true }).click();

  const panel = card.locator('.weltfakten-edit-panel');
  const fakt = `Die Brücke ${RUN} ist aus Holz`;
  await panel.locator('textarea').fill(fakt);
  const kapitelBox = panel.locator('.combobox-wrap--multi');
  await expect(kapitelBox).toBeVisible();
  await kapitelBox.locator('.combobox-trigger').click();
  const first = kapitelBox.locator('.combobox-option').first();
  const kapitelName = (await first.innerText()).trim();
  await first.click();
  await panel.locator('.card-section-title').click();
  await panel.getByRole('button', { name: 'Speichern' }).click();

  const row = card.locator('.weltfakten-row', { hasText: fakt });
  await expect(row).toBeVisible();
  await expect(row.locator('.weltfakten-row-meta .entity-ref')).toHaveCount(1);
  const data = await page.evaluate(async (id) => (await fetch(`/world-facts/${id}`)).json(), bookId);
  const f = data.fakten.find(x => x.fakt === fakt);
  expect(f.chapter_refs).toHaveLength(1);
  expect(f.chapter_refs[0].manual).toBe(true);
  expect(kapitelName).toContain(f.chapter_refs[0].chapter_name);

  // Nach Kapitel gruppiert: der offene Gruppen-Kopf nennt das Kapitel, die Zeile nicht mehr.
  await card.locator('.view-menu-toggle').click();
  await card.locator('.view-menu-panel [role="menuitemcheckbox"]').click();
  await page.keyboard.press('Escape');
  await expect(card.locator('.weltfakten-group', { has: page.locator('.weltfakten-row', { hasText: fakt }) }).locator('.weltfakten-group-head'))
    .toContainText(f.chapter_refs[0].chapter_name);
  await expect(row).toBeVisible();
  await expect(row.locator('.weltfakten-row-meta .entity-ref')).toHaveCount(0);

  await row.locator('.row-expand').click();
  await card.locator('.weltfakten-detail').getByRole('button', { name: 'Löschen' }).click();
  await page.locator('#app-confirm-dialog').getByRole('button', { name: 'Löschen' }).click();
  await expect(row).toHaveCount(0);
});
