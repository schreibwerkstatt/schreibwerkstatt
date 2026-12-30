// Figurenkarte gegen die ECHTE App (playwright.app.config.js): jedes Feld, das
// das Steckbrief-Formular bearbeitet, steht nach dem Speichern auch in der
// Detailansicht.
//
// Testgegenstand: Geschlecht (im Formular, früher in keinem Partial) und
// Entwicklung bei einer Figur mit KI-Bogen — der PATCH (db/figures/patch.js)
// schreibt nur `entwicklung`, der Bogen bleibt stehen; die Ansicht muss den
// gepflegten Text zeigen statt des alten Bogens.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const CARD = '.card--figuren';
const RUN = String(Date.now()).slice(-6);
const NAME = `Steckbrief-Vera ${RUN}`;
const FIG_ID = `fig_stb_${RUN}`;
const ENTWICKLUNG = `Lernt ${RUN}, Nein zu sagen.`;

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

test('steckbrief: gepflegtes Geschlecht und gepflegte Entwicklung sind sichtbar', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const before = await page.evaluate(async ({ bookId, name, figId, entwicklung }) => {
    const cur = (await (await fetch(`/figures/${bookId}`)).json())?.figuren || [];
    const f = {
      id: figId, name, typ: 'hauptfigur', beziehungen: [], kapitel: [], eigenschaften: [],
      arc: { typ: 'wandel', anfang: 'Alter Anfang', wendepunkte: [], ende: 'Altes Ende' },
    };
    await fetch(`/figures/${bookId}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ figuren: [...cur, f] }),
    });
    const r = await fetch(`/figures/${bookId}/${figId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { geschlecht: 'weiblich', entwicklung } }),
    });
    if (!r.ok) throw new Error(`PATCH fehlgeschlagen: ${r.status}`);
    return cur;
  }, { bookId, name: NAME, figId: FIG_ID, entwicklung: ENTWICKLUNG });
  restore = { bookId, before };

  await page.evaluate(() => window.__app.toggleFiguresCard());
  const card = page.locator(CARD);
  await expect(card).toBeVisible();
  await page.evaluate((id) => window.__app.loadFiguren(id), bookId);
  const row = card.locator(`[data-figid="${FIG_ID}"]`);
  await row.locator('.row-expand').click();
  await expect(row.locator('.row-expand')).toHaveAttribute('aria-expanded', 'true');

  // Der Detailbaum steht neben der Zeile, nicht in ihr (figuren-detail.html, x-if je
  // aufgeklappter Figur) — es gibt genau einen.
  const detail = card.locator('.figur-detail');
  const steckbrief = detail.locator('.figur-steckbrief-grid');
  await expect(steckbrief).toContainText('Geschlecht');
  await expect(steckbrief).toContainText('weiblich');

  const arc = detail.locator('.figur-arc');
  await expect(arc).toContainText(ENTWICKLUNG);
  await expect(arc).not.toContainText('Alter Anfang');
});

test('feld-schutz: das Kreuz am Feld übernimmt den Analyse-Wert nur für dieses Feld', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  // Der Server-Pfad ist in tests/integration/figures-routes.test.js geprüft; hier zählt,
  // dass die Karte die Felder nennt, nachfragt und genau dieses Feld schickt.
  let manual = ['beruf', 'beschreibung'];
  const gesendet = [];
  await page.route(`**/figures/${bookId}`, route => route.fulfill({ json: { figuren: [{
    id: 'fig_fs', row_id: 77, name: 'Schutz-Vera', typ: 'hauptfigur', beruf: 'Chirurgin', beschreibung: 'Von mir.',
    manually_edited: manual.length > 0, manual_fields: manual, analysis_known: true, stale: false,
    beziehungen: [], kapitel: [], eigenschaften: [], lebensereignisse: [], weitere_namen: [], aliases: [], schluesselzitate: [], vorkommen: [],
  }] } }));
  await page.route(`**/figures/${bookId}/fig_fs/restore-analysis`, route => {
    const body = route.request().postDataJSON();
    gesendet.push(body);
    manual = body.fields ? manual.filter(f => !body.fields.includes(f)) : [];
    return route.fulfill({ json: { ok: true, restored: [], unprotected: [] } });
  });
  await page.evaluate(() => window.__app.toggleFiguresCard());
  const card = page.locator(CARD);
  await expect(card).toBeVisible();
  await page.evaluate((id) => window.__app.loadFiguren(id), bookId);
  await card.locator('[data-figid="fig_fs"] .row-expand').click();
  const schutz = card.locator('.figur-schutz');
  await expect(schutz.locator('.chip-text')).toHaveText(['Beruf', 'Beschreibung']);
  if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT });

  const dialog = page.getByRole('button', { name: 'Analyse-Werte übernehmen', exact: true });
  await schutz.locator('.chip-remove').first().click();
  await expect(page.getByText('deine Angabe im Feld «Beruf» verwerfen')).toBeVisible();
  await dialog.last().click();
  await expect(schutz.locator('.chip-text')).toHaveText(['Beschreibung']);
  expect(gesendet).toEqual([{ fields: ['beruf'], expect_id: 77 }]);
});
