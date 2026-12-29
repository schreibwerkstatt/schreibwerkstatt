// Attribut «verstorben» gegen die ECHTE App: im Steckbrief eintragen, der Reiter
// «Alter» rechnet danach nicht weiter (docs/figur-alter.md «Verstorben»).
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const CARD = '.card--figuren';
const RUN = String(Date.now()).slice(-6);
const NAME = `Tote-Tilda ${RUN}`;
const FIG_ID = `fig_tot_${RUN}`;

let restore = null;
test.afterEach(async ({ page }) => {
  if (!restore) return;
  const { bookId, before } = restore;
  restore = null;
  await page.evaluate(async ({ id, before }) => {
    await fetch(`/figures/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ figuren: before, allow_empty: true }),
    });
  }, { id: bookId, before });
});

test('figurenkarte: Todesdatum im Steckbrief, am Stichtag danach kein Alter mehr', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const before = await page.evaluate(async ({ bookId, name, figId }) => {
    const cur = (await (await fetch(`/figures/${bookId}`)).json())?.figuren || [];
    const f = { id: figId, name, typ: 'hauptfigur', geburtstag: '3. März 1927', beziehungen: [], kapitel: [], eigenschaften: [] };
    await fetch(`/figures/${bookId}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ figuren: [...cur, f] }),
    });
    return cur;
  }, { bookId, name: NAME, figId: FIG_ID });
  restore = { bookId, before };

  await page.evaluate(() => window.__app.toggleFiguresCard());
  const card = page.locator(CARD);
  await expect(card).toBeVisible();
  await page.evaluate((id) => window.__app.loadFiguren(id), bookId);
  const row = card.locator(`[data-figid="${FIG_ID}"]`);
  await row.locator('.row-expand').click();
  await card.getByRole('button', { name: 'Steckbrief bearbeiten' }).first().click();
  await expect(card.locator(`#figur-edit-${FIG_ID}-verstorben`)).not.toBeChecked();
  await card.locator(`#figur-edit-${FIG_ID}-todestag`).fill('Mai 1972');
  if (process.env.SHOT) await card.locator('.figur-edit').screenshot({ path: `${process.env.SHOT}/edit.png` });
  await card.locator('.figur-edit .primary').click();
  const fakt = card.locator('.figur-fact').filter({ hasText: 'Verstorben:' });
  await expect(fakt).toContainText('Mai 1972');

  // Der Schalter kam mit dem Datum.
  await card.getByRole('button', { name: 'Steckbrief bearbeiten' }).first().click();
  await expect(card.locator(`#figur-edit-${FIG_ID}-verstorben`)).toBeChecked();
  await page.keyboard.press('Escape');

  await card.locator('[data-tab="alter"]').first().click();
  await page.evaluate(() => {
    const c = window.Alpine.$data(document.querySelector('.card--figuren'));
    c.figurenAlterStichtag = { jahr: 2001, monat: '' };
  });
  const alt = card.locator('.figur-alter-tbody, tbody').filter({ hasText: NAME }).first();
  await expect(alt).toContainText('† 1972, mit 45');
  if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}/alter.png` });
});
