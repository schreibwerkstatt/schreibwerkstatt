// Figuren-Karte gegen die ECHTE App: Weg vom Lebenslauf zu den offenen
// KI-Vorschlägen (Knopf → gefilterte Liste → Plakette an der Zeile), der
// gemeinsame Typ-Filter über die Reiter und der Umschalter unter «Beziehungen».
// Vorschläge schreibt nur der Job — die Stationen-Antwort wird darum abgefangen.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const CARD = '.card--figuren';
const RUN = String(Date.now()).slice(-6);
const MIT = `Vorschlag-Mia ${RUN}`, OHNE = `Vorschlag-Ole ${RUN}`;

let restore = null;
test.afterEach(async ({ page }) => {
  if (!restore) return;
  const { bookId, before } = restore;
  restore = null;
  await page.evaluate(({ id, before }) => fetch(`/figures/${id}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ figuren: before, allow_empty: true }),
  }), { id: bookId, before });
});

test('Vorschläge finden, gemeinsamer Filter, Graph-Umschalter', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const { before, figId } = await page.evaluate(async ({ bookId, mit, ohne }) => {
    const before = (await (await fetch(`/figures/${bookId}`)).json())?.figuren || [];
    const mk = (s, name, typ) => ({ id: `fig_vs_${s}_${Date.now()}`, name, typ, geburtstag: '1980', beziehungen: [], kapitel: [], eigenschaften: [] });
    const a = mk('a', mit, 'hauptfigur'), b = { ...mk('b', ohne, 'nebenfigur'), praesenz: 'randfigur' };
    const r = await fetch(`/figures/${bookId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ figuren: [...before, a, b] }) });
    if (!r.ok) throw new Error(`PUT /figures ${r.status}`);
    return { before, figId: a.id };
  }, { bookId, mit: MIT, ohne: OHNE });
  restore = { bookId, before };
  await page.route(`**/figures/${bookId}/stationen`, route => route.fulfill({
    json: { berufe: { [figId]: [{ id: 1, status: 'vorschlag', taetigkeit: 'Köchin', art: 'beruf', zitat: 'Sie kochte.' }] }, hobbys: {} },
  }));

  await page.evaluate(() => window.__app.toggleFiguresCard());
  const card = page.locator(CARD);
  const tab = k => card.locator(`.tabs-btn[data-tab="${k}"]`);
  await expect(card.locator('.tabs--fullwidth .tabs-btn')).toHaveCount(5);

  await tab('lebenslauf').click();
  if (process.env.FIGUREN_SHOT) await card.screenshot({ path: `${process.env.FIGUREN_SHOT}/lebenslauf.png` });
  await card.getByRole('button', { name: 'Vorschläge prüfen (1 Figur)' }).click();
  const rows = card.locator('[data-figid]:visible');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(MIT);
  await expect(rows.first().locator('.badge-info')).toHaveText('1 Vorschlag');
  if (process.env.FIGUREN_SHOT) await card.screenshot({ path: `${process.env.FIGUREN_SHOT}/liste.png` });
  await card.locator('.filter-chip', { hasText: 'Mit Vorschlägen' }).click();
  await expect(rows.filter({ hasText: OHNE })).toHaveCount(1);

  // «Randfiguren ausblenden» nimmt die Zeile weg, die Suche findet sie trotzdem.
  const rand = card.locator('.filter-chip', { hasText: 'Randfiguren ausblenden' });
  await rand.click();
  await expect(rand).toHaveAttribute('aria-pressed', 'true');
  await expect(rows.filter({ hasText: OHNE })).toHaveCount(0);
  if (process.env.FIGUREN_SHOT) await card.screenshot({ path: `${process.env.FIGUREN_SHOT}/rand.png` });
  await page.evaluate(n => { window.Alpine.store('catalogUi').figurenFilters.suche = n; }, OHNE);
  await expect(rows.filter({ hasText: OHNE })).toHaveCount(1);
  await page.evaluate(() => { window.Alpine.store('catalogUi').figurenFilters.suche = ''; });
  await rand.click();

  // Typ in der Liste gesetzt ⇒ gilt auch in der Alterstabelle.
  await page.evaluate(() => { window.Alpine.store('catalogUi').figurenFilters.typ = 'nebenfigur'; });
  await tab('alter').click();
  const table = card.locator('.figur-alter-table');
  await expect(table).toContainText(OHNE);
  await expect(table).not.toContainText(MIT);
  await expect(card.locator('.figur-alter .filter-bar').first()).toContainText('Nebenfigur');
  if (process.env.FIGUREN_SHOT) await card.screenshot({ path: `${process.env.FIGUREN_SHOT}/alter.png` });

  await tab('beziehungen').click();
  await expect(tab('figur')).toHaveAttribute('aria-selected', 'true');
  await tab('soziogramm').click();
  await expect(tab('soziogramm')).toHaveAttribute('aria-selected', 'true');
  await expect(tab('beziehungen')).toHaveAttribute('aria-selected', 'true');
  if (process.env.FIGUREN_SHOT) { await page.waitForTimeout(1200); await card.screenshot({ path: `${process.env.FIGUREN_SHOT}/beziehungen.png` }); }
});
