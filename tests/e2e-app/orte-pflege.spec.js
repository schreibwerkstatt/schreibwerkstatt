// Schauplatz-Karte: Pflege (anlegen, bearbeiten, löschen) und Hierarchie gegen
// die ECHTE App (playwright.app.config.js) — docs/schauplaetze.md.
//
// Warum diese Schicht: die Karte besteht aus verschachtelten Fragment-Includes
// (orte-list → orte-detail / orte-edit), das Formular steckt im x-if einer
// x-for-Zeile und nutzt Comboboxen, die Karten-Methoden über den gemergten Scope
// aufrufen. Ein Fixture-Harness sähe weder die Include-Kette noch verschluckte
// Alpine-Expression-Fehler (der Console-Guard der Fixtures schon).
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const CARD = '.card--orte';
const RUN = String(Date.now()).slice(-6);

test('schauplätze: anlegen, Unterort eingerückt, bearbeiten, Typ übersetzt, löschen', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await page.evaluate(() => window.__app.toggleOrteCard());
  const card = page.locator(CARD);
  await expect(card).toBeVisible();

  // 1) Anlegen über das Formular der Karte.
  const stadtName = `Olten ${RUN}`;
  await card.getByRole('button', { name: /Neuer Schauplatz|New location/ }).click();
  const form = card.locator('.ort-edit-panel .ort-edit');
  await expect(form).toBeVisible();
  await form.locator('input[type="text"]').first().fill(stadtName);
  await form.locator('.ort-edit-actions button.primary').click();
  await expect(form).toHaveCount(0);
  const stadtRow = card.locator('.ort-list .entity-row', { hasText: stadtName });
  await expect(stadtRow).toBeVisible();
  await expect(stadtRow.locator('.tag--curated')).toBeVisible();

  // 2) Unterort mit Typ per API (Combobox-Bedienung ist nicht Testgegenstand),
  //    dann neu laden: er steht eingerückt direkt unter dem Elternort.
  const hotelName = `Hotel Krone ${RUN}`;
  const ids = await page.evaluate(async ({ bookId, stadtName, hotelName }) => {
    const list = (await (await fetch(`/locations/${bookId}`)).json()).orte;
    const stadt = list.find(o => o.name === stadtName).id;
    const r = await fetch(`/locations/${bookId}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: hotelName, typ: 'gebaeude', parent: stadt }),
    });
    const hotel = (await r.json()).id;
    // Buchfakt über den Ort: erscheint im Detail unter «Im Buch festgehalten».
    await fetch(`/world-facts/${bookId}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kategorie: 'ort', subjekt: hotelName, fakt: 'Das Hotel hat zwölf Zimmer.' }),
    });
    await window.__app.loadOrte(bookId);
    return { stadt, hotel };
  }, { bookId, stadtName, hotelName });

  const hotelItem = card.locator('.ort-list > div', { has: page.locator(`.entity-row[data-ortid="${ids.hotel}"]`) });
  await expect(hotelItem).toHaveClass(/ort-list-item--child/);
  const order = await card.locator('.ort-list .entity-row').evaluateAll(
    (rows) => rows.map(r => r.dataset.ortid));
  expect(order.indexOf(ids.hotel)).toBe(order.indexOf(ids.stadt) + 1);
  await expect(hotelItem.locator('.entity-typ-tag')).toHaveText(/^(Gebäude|Building)$/);

  // 3) Detail öffnen: Elternort als Referenz, dann bearbeiten.
  await hotelItem.locator('.row-expand').click();
  const detail = hotelItem.locator('.entity-detail');
  await expect(detail.locator('.entity-ref').first()).toBeVisible();
  await expect(detail.locator('.katalog-buchfakten')).toContainText('Das Hotel hat zwölf Zimmer.');
  await detail.getByRole('button', { name: /Bearbeiten|Edit/ }).click();
  const editForm = detail.locator('.ort-edit');
  await expect(editForm).toBeVisible();
  const renamed = `Gasthof Krone ${RUN}`;
  await editForm.locator('input[type="text"]').first().fill(renamed);
  await editForm.locator('.ort-edit-actions button.primary').click();
  await expect(card.locator('.ort-list .entity-row', { hasText: renamed })).toBeVisible();
  const saved = await page.evaluate(async ({ bookId, id }) =>
    (await (await fetch(`/locations/${bookId}`)).json()).orte.find(o => o.id === id), { bookId, id: ids.hotel });
  expect(saved.manually_edited).toBe(true);
  expect(saved.manual_fields).toContain('name');
  expect(saved.parent).toBe(ids.stadt);
  // Selbst angelegt, nie von der Analyse gefunden: nichts zum Übernehmen.
  await expect(detail.getByRole('button', { name: /Analyse-Werte übernehmen|Use analysis values/ })).toHaveCount(0);

  // 4) Löschen (selbst angelegt): Bestätigungsdialog, Kind fällt auf die Wurzel.
  // Kein Papierkorb an der Zeile (nur verwaiste tragen einen): Weg ist das ⋯-Menü.
  await expect(stadtRow.locator('.entity-row-action.danger')).toHaveCount(0);
  await stadtRow.locator('button[aria-haspopup="menu"]').click({ force: true });
  await page.locator('.context-menu[x-ref="actionMenu"]:visible').getByRole('menuitem', { name: /Löschen|Delete/ }).click();
  await page.locator('#app-confirm-dialog[open] .confirm-dialog-btn--danger').click();
  await expect(card.locator('.ort-list .entity-row', { hasText: stadtName })).toHaveCount(0);
  await expect(card.locator('.ort-list > div', { has: page.locator(`.entity-row[data-ortid="${ids.hotel}"]`) }))
    .not.toHaveClass(/ort-list-item--child/);

  await page.evaluate(async ({ bookId, id }) => {
    await fetch(`/locations/${bookId}/${id}`, { method: 'DELETE' });
  }, { bookId, id: ids.hotel });
});

test('schauplätze: verwaiste Orte gesammelt löschen', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  // Katalog mit einem verwaisten Elternort; die Kapelle hängt an ihm und überlebt
  // das Löschen (SET NULL) — genau das Verhalten prüft der Test.
  let orte = [
    { id: 'ort_1', name: 'Verwaltenhof', typ: 'gebaeude', stale: true, kapitel: [], figuren: [] },
    { id: 'man_9', name: `Kapelle ${RUN}`, typ: 'raum', parent: 'ort_1', manually_created: true, kapitel: [], figuren: [] },
    { id: 'ort_2', name: 'Zollhaus', typ: 'gebaeude', kapitel: [], figuren: [] },
  ];
  let gets = 0;
  await page.route(`**/locations/${bookId}`, (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    gets++;
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ orte, updated_at: '2026-10-01T10:00:00Z' }),
    });
  });
  let bulk = null;
  await page.route(`**/locations/${bookId}/stale`, (route) => {
    bulk = route.request().method();
    const gone = new Set(orte.filter(o => o.stale).map(o => o.id));
    orte = orte.filter(o => !gone.has(o.id)).map(o => (gone.has(o.parent) ? { ...o, parent: null } : o));
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, deleted: { locations: gone.size } }),
    });
  });

  await page.evaluate(() => window.__app.toggleOrteCard());
  const card = page.locator(CARD);
  await expect(card.locator('.ort-list .entity-row')).toHaveCount(3);
  const kapelleItem = card.locator('.ort-list > div', { has: page.locator('.entity-row[data-ortid="man_9"]') });
  await expect(kapelleItem).toHaveClass(/ort-list-item--child/);

  // Sammelzeile: Hinweis mit Anzahl + ein Knopf für alle verwaisten Orte.
  const row = card.locator('.stale-cleanup-row');
  await expect(row).toBeVisible();
  await expect(row.locator('.card-hint')).toContainText('1');
  await row.locator('button').click();
  const getsBefore = gets;
  await page.locator('#app-confirm-dialog[open] .confirm-dialog-btn--danger').click();

  await expect(row).toBeHidden();
  expect(bulk).toBe('DELETE');
  // Katalog neu gelesen statt lokal gefiltert (wie beim Einzel-Löschen): nur der
  // Server weiss, dass die Kinder eines gelöschten Ortes auf die Wurzel gefallen sind.
  await expect.poll(() => gets).toBeGreaterThan(getsBefore);
  await expect(card.locator('.ort-list .entity-row')).toHaveCount(2);
  await expect(kapelleItem).not.toHaveClass(/ort-list-item--child/);
});

test('schauplätze: ein einzelnes geschütztes Feld wieder der Analyse geben', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ort = { id: 'ort_1', name: 'Zollhaus', typ: 'gebaeude', stimmung: 'eng', manual_fields: ['name', 'stimmung'],
    manually_edited: true, analysis_known: true, kapitel: [], figuren: [] };
  await page.route(`**/locations/${bookId}`, (route) => (route.request().method() === 'GET'
    ? route.fulfill({ json: { orte: [ort], updated_at: '2026-10-01T10:00:00Z' } }) : route.fallback()));
  let body = null;
  await page.route(`**/locations/${bookId}/ort_1/restore-analysis`, (route) => {
    body = route.request().postDataJSON();
    ort.manual_fields = ort.manual_fields.filter(f => !body.fields.includes(f));
    return route.fulfill({ json: { ok: true, changed: true, restored: body.fields, unprotected: body.fields } });
  });
  await page.evaluate(() => window.__app.toggleOrteCard());
  const card = page.locator(CARD);
  await card.locator('.ort-list .row-expand').first().click();
  const schutz = card.locator('.entity-schutz');
  await expect(schutz.locator('.chip')).toHaveCount(2);
  await schutz.getByRole('button', { name: /(Stimmung|Mood)$/ }).click();
  await expect(page.locator('#app-confirm-dialog[open]')).toContainText(/Stimmung|Mood/);
  await page.locator('#app-confirm-dialog[open] .confirm-dialog-btn--primary, #app-confirm-dialog[open] button.primary').first().click();
  await expect(schutz.locator('.chip')).toHaveCount(1);
  expect(body).toEqual({ fields: ['stimmung'] });
});
