// Alterstabelle (Reiter „Alter" der Figuren-Karte) gegen die ECHTE App
// (playwright.app.config.js).
//
// Warum diese Schicht und nicht ein Fixture-Harness: Testgegenstand ist die
// ganze Kette — nested Partial (`partial-figuren-alter`), der `sortableTable`-
// Scope, zwei Filter-Comboboxen, deren Options-Expression die karten-lokale
// Liste reaktiv liest, und die aufklappbare Beleg-Zeile (ein `<tbody>` pro Zeile
// aus dem x-for, siehe DESIGN.md „Aufklappbare Tabellenzeile"). Der Smoke oeffnet
// die Figuren-Karte, betritt aber nur den Standard-Reiter — Tabelle und
// Belegzeile bleiben dort ungerendert.
//
// Der Alters-Index selbst kommt aus einem KI-Job und ist in der Testumgebung
// nicht erzeugbar. Darum wird die EINE Leseroute abgefangen (`page.route`) und
// mit einer realistischen Antwort bedient; alles andere (Figuren, Karte, Filter,
// Sortierung, Aufklappen) laeuft echt.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const CARD = '.card--figuren';
const RUN = String(Date.now()).slice(-6);
const A_NAME = `Alter-Anna ${RUN}`;
const B_NAME = `Alter-Bert ${RUN}`;

// Bestand des geteilten Wegwerf-Buchs nach JEDEM Lauf zurueckschreiben — auch
// nach einem Fehlschlag. Sonst sehen spaetere Specs (Kapitel-Dashboard) die
// gesaeten Figuren statt ihrer gemockten.
let restore = null;
test.afterEach(async ({ page }) => {
  if (!restore) return;
  const { bookId, before } = restore;
  restore = null;
  await page.evaluate(async ({ id, before }) => {
    await fetch(`/figures/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ figuren: before, allow_empty: true }),
    });
  }, { id: bookId, before });
});

async function seedFiguren(page, bookId) {
  return page.evaluate(async ({ bookId, aName, bName }) => {
    const cur = await (await fetch(`/figures/${bookId}`)).json();
    const existing = cur?.figuren || [];
    const a = { id: `fig_alter_a_${Date.now()}`, name: aName, typ: 'hauptfigur', geburtstag: '1900', beziehungen: [], kapitel: [], eigenschaften: [] };
    const b = { id: `fig_alter_b_${Date.now()}`, name: bName, typ: 'randfigur', beziehungen: [], kapitel: [], eigenschaften: [] };
    const r = await fetch(`/figures/${bookId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ figuren: [...existing, a, b] }),
    });
    if (!r.ok) throw new Error(`PUT /figures fehlgeschlagen: ${r.status}`);
    return { aId: a.id, bId: b.id, before: existing };
  }, { bookId, aName: A_NAME, bName: B_NAME });
}

test('alterstabelle: Reiter rendert, Filter greifen, Belege klappen auf', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const seeded = await seedFiguren(page, bookId);
  restore = { bookId, before: seeded.before };
  // Beleg-Seite: eine echte Seite des Buchs — die Seiten-Referenz löst gegen
  // den Buchbaum auf, eine erfundene ID bliebe unaufgelöst.
  const realPage = await page.evaluate(() => {
    const nav = window.Alpine.store('nav');
    const p = (nav.pages || [])[0];
    const c = (nav.tree || []).find(x => x.type === 'chapter' && String(x.id) === String(p.chapter_id));
    return { id: p.id, name: p.name, chapterId: p.chapter_id, chapter: c && !c.solo ? c.name : null };
  });

  // Leseroute des Alters-Index bedienen: Anna hat eine belegte Spanne MIT
  // Widerspruch, Bert gar keine Zeile (der haeufige Fall „nichts bekannt").
  await page.route('**/figures/*/alter', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        figuren: [{
          fig_id: seeded.aId,
          name: A_NAME,
          alter_von: 12, alter_bis: 19,
          bezugsjahr_von: 1912, bezugsjahr_bis: 1919,
          geburtsjahr: 1900, gerechnet: 25, geburtsjahr_quelle: 'kuratiert',
          quelle: 'text', konfidenz: 0.7,
          widerspruch: [{ typ: 'rechnung', a: 19, b: 25 }],
          begruendung: null,
          scanned_at: '2026-01-02T03:04:05.000Z',
          belege: [
            { art: 'alter', wert: 12, bezugsjahr: 1912, zitat: 'sie war zwölf Jahre alt', page_id: realPage.id, page_name: realPage.name, chapter_id: null, chapter_name: realPage.chapter, unsicher: false, begruendung: null },
            { art: 'alter', wert: 19, bezugsjahr: 1919, zitat: 'die neunzehnjährige Anna', page_id: null, page_name: 'Seite Zwei', chapter_id: null, chapter_name: 'Kapitel Zwei', unsicher: true, begruendung: null },
          ],
        }],
        geburten: { [seeded.aId]: { y: 1900, m: 3, d: null, quelle: 'steckbrief' } },
        scan: { scanned_at: '2026-01-02T03:04:05.000Z', figuren_total: 2, mit_alter: 1, belege_total: 2, embed_used: true, model: 'test' },
      }),
    });
  });

  await page.evaluate(() => window.__app.toggleFiguresCard());
  const card = page.locator(CARD);
  await expect(card).toBeVisible();

  // Reiter wechseln → Tabelle + geladener Index.
  await card.locator('.tabs-btn', { hasText: 'Alter' }).click();
  const table = card.locator('.figur-alter-table');
  await expect(table).toBeVisible();
  await page.waitForFunction(
    () => !!window.Alpine.$data(document.querySelector('.card--figuren')).figurenAlterData?.scan,
    null, { timeout: 15000 },
  );

  // Graph darf auf diesem Reiter nicht mitlaufen (kein vis-Bundle, kein Canvas).
  await expect(card.locator('.figuren-graph-wrap')).toBeHidden();

  const rowA = table.locator('tbody', { hasText: A_NAME }).first();
  const rowB = table.locator('tbody', { hasText: B_NAME }).first();
  await expect(rowA).toBeVisible();
  await expect(rowB).toBeVisible();

  // Spanne als Spanne, nicht als Einzelwert; Widerspruch als „prüfen"-Plakette.
  await expect(rowA.locator('.figur-alter-age')).toHaveText('12–19');
  await expect(rowA.locator('.tag--stale')).toHaveText('prüfen');
  // Bert hat nichts — die Tabelle behauptet dort kein Alter, und ohne Alter auch
  // kein Bezugsjahr (`jahr_im_roman` faellt sonst aufs Buchende zurueck).
  await expect(rowB.locator('.figur-alter-age')).toHaveText('unbekannt');
  // Belege aufklappen: zwei Fundstellen, die zweite als unsicher markiert.
  await expect(rowA.locator('.figur-alter-belege-row')).toBeHidden();
  // Mit der Tastatur: Enter auf dem Namen oeffnet nur den Steckbrief, Enter auf
  // der Zeile klappt auf (sonst loeste ein Tastendruck beides aus).
  await rowA.evaluate((tb) => {
    window.__cvEnter = [];
    const orig = window.__app.openFigurById;
    window.__app.openFigurById = (id) => { window.__cvEnter.push(id); };
    const el = tb.querySelector('.internal-link');
    el.focus();
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    window.__app.openFigurById = orig;
  });
  expect(await page.evaluate(() => window.__cvEnter.length)).toBe(1);
  await expect(rowA.locator('.figur-alter-belege-row')).toBeHidden();
  await rowA.locator('tr.figur-alter-row').press('Enter');
  await expect(rowA.locator('.figur-alter-belege-row')).toBeVisible();
  // Widerspruch als Satz; der gerechnete Wert stammt aus dem Index (`gerechnet`),
  // nicht aus dem Katalog-Feld `alter_im_roman`.
  await expect(rowA.locator('.figur-alter-befund-text')).toHaveText('Angabe im Text (19) weicht vom gerechneten Alter (25) ab.');
  await expect(rowA.locator('.figur-alter-fakten')).toContainText('Gerechnet');
  await expect(rowA.locator('.figur-alter-fakten dd').first()).toHaveText('25');
  const belege = rowA.locator('.figur-alter-belege .figur-alter-beleg');
  await expect(belege).toHaveCount(2);
  await expect(belege.first().locator('.figur-alter-zitat')).toContainText('zwölf Jahre alt');
  await expect(belege.first().locator('.figur-alter-imjahr')).toHaveText('im Jahr 1912');
  // Beleg MIT Seite bekommt eine Seiten-Referenz, der ohne bleibt ohne — beide
  // Zweige (`x-if`: der Beleg ohne Seite rendert keinen Knoten).
  const orte = rowA.locator('.figur-alter-belege .entity-ref--seite');
  await expect(orte).toHaveCount(1);
  await expect(orte.first()).toBeEnabled();
  await expect(orte.first().locator('.entity-ref__label')).toHaveText(realPage.name);
  // Kapitel-Kontext steht in der Hover-Vorschau, nicht im Tooltip (Referenzen
  // mit Vorschau tragen bewusst kein data-tip).
  await expect(orte.first()).not.toHaveAttribute('data-tip', /.*/);
  if (realPage.chapter) {
    // Erst in den Blick scrollen, dann überfahren: hover() scrollt sonst selbst,
    // und jedes Scrollen schliesst die Vorschau absichtlich (entity-ref-popover.js).
    await orte.first().scrollIntoViewIfNeeded();
    await orte.first().hover();
    const pop = page.locator('.entity-ref-preview');
    await expect(pop.locator('.entity-ref-preview__title')).toHaveText(realPage.name);
    await expect(pop.locator('.entity-ref-preview__meta')).toContainText(realPage.chapter);
    await page.mouse.move(0, 0);
    await expect(pop).toBeHidden();
  }
  await expect(belege.nth(1).locator('.entity-ref')).toHaveCount(0);

  // Zaehler: gezeigte / alle Figuren wie in den anderen Katalogen, dazu die
  // Zahl mit bekanntem Alter ausgeschrieben.
  const zaehler = card.locator('.figur-alter .filter-count');
  const alle = await page.evaluate(() => window.Alpine.store('catalog').figuren.filter(f => !f.stale).length);
  await expect(zaehler).toHaveText(`${alle} / ${alle}, 1 mit Alter`);

  // Filter und Stichtag lesen sich als EIN Block (keine Linie dazwischen);
  // Einleitung, Leiste, Hinweis und Tabelle halten Abstand.
  const luft = await card.locator('.figur-alter').evaluate((root) => {
    const r = (sel) => root.querySelector(sel).getBoundingClientRect();
    const hint = [...root.querySelectorAll('.figur-alter-inhalt > .card-hint')].filter(e => e.offsetParent).pop();
    return {
      linie: getComputedStyle(root.querySelector('.filter-bar')).borderBottomWidth,
      intro: r('.filter-bar').top - r('.card-section-head').bottom,
      hinweis: r('.table-scroll').top - hint.getBoundingClientRect().bottom,
    };
  });
  expect(luft.linie).toBe('0px');
  expect(luft.intro).toBeGreaterThanOrEqual(12);
  expect(luft.hinweis).toBeGreaterThanOrEqual(6);

  // Filter „nur mit Alter" (dritte Combobox, nach Typ und Kapitel) blendet Bert aus.
  const boxes = card.locator('.figur-alter .filter-bar:not(.figur-alter-stichtag) .combobox-wrap');
  await expect(boxes).toHaveCount(3);

  // Kapitel-Filter (zweite Combobox): Auftritte entstehen nur in der Analyse
  // (figure_appearances), darum bekommt Anna ihr Kapitel im Katalog-Store. Die
  // Optionen sind die Kapitel, in denen Figuren auftreten — per ID, mit Label aus
  // dem Buchbaum —, und die Auswahl laesst nur Figuren dieses Kapitels stehen.
  const chap = await page.evaluate(({ aId, chapterId }) => {
    const store = window.Alpine.store('catalog');
    store.figuren = store.figuren.map(f => f.id === aId
      ? { ...f, kapitel: [{ chapter_id: chapterId, name: 'x', haeufigkeit: 1 }] } : f);
    // Auswertungs-Label mit Kapitelnummer (app-ui.js#_kapitelLabel).
    return window.__app._kapitelLabel(chapterId);
  }, { aId: seeded.aId, chapterId: realPage.chapterId });
  expect(chap).toBeTruthy();
  await expect(boxes.nth(1)).toBeVisible();
  await boxes.nth(1).locator('.combobox-trigger').click();
  const expected = await page.evaluate(() =>
    window.Alpine.$data(document.querySelector('.card--figuren')).figurenKapitelOptionen().map(o => o.label));
  expect(expected).toContain(chap);
  const opts = boxes.nth(1).locator('.combobox-option');
  // «Alle Kapitel» + je ein Kapitel mit Auftritt.
  await expect(opts).toHaveCount(expected.length + 1);
  await opts.filter({ hasText: chap }).first().click();
  await expect(rowB).toBeHidden();
  await expect(rowA).toBeVisible();
  await boxes.nth(1).locator('.combobox-trigger').click();
  await opts.first().click();
  await expect(rowB).toBeVisible();

  await boxes.nth(2).locator('.combobox-trigger').click();
  await boxes.nth(2).locator('.combobox-option').filter({ hasText: 'Nur mit Alter' }).click();
  await expect(rowB).toBeHidden();
  await expect(rowA).toBeVisible();
  await expect(zaehler).toHaveText(`1 / ${alle}, 1 mit Alter`);

  // Suche schraenkt weiter ein.
  await card.locator('.figur-alter .filter-search-input').fill(B_NAME);
  await expect(table.locator('tbody', { hasText: A_NAME })).toHaveCount(0);

  // Filter zuruecksetzen, dann Stichtag: Jahr allein → Spanne, mit Monat → exakt;
  // die Spalte erscheint erst mit Jahr und traegt den Stichtag im Kopf.
  await card.locator('.figur-alter .filter-search-input').fill('');
  await boxes.nth(2).locator('.combobox-trigger').click();
  await boxes.nth(2).locator('.combobox-option').first().click();
  await expect(rowB).toBeVisible();
  const stichtag = card.locator('.figur-alter-stichtag');
  // Stichtag-Zeile: Label, Jahr und Monat auf einer Mittellinie, Felder so hoch
  // wie das Suchfeld darueber, Platzhalter ungekuerzt.
  const geo = await card.locator('.figur-alter').evaluate((root) => {
    const bar = root.querySelector('.figur-alter-stichtag');
    const mid = (r) => r.top + r.height / 2;
    const range = document.createRange();
    range.selectNodeContents(bar.querySelector('label'));
    const num = bar.querySelector('input.form-num');
    const combo = bar.querySelector('.combobox-trigger').getBoundingClientRect();
    const cs = getComputedStyle(num);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = cs.font;
    return {
      labelMid: mid(range.getBoundingClientRect()),
      numMid: mid(num.getBoundingClientRect()),
      comboMid: mid(combo),
      numH: num.getBoundingClientRect().height,
      comboH: combo.height,
      searchH: root.querySelector('.filter-search-input').getBoundingClientRect().height,
      platz: num.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
      platzhalter: ctx.measureText(num.placeholder).width,
    };
  });
  expect(Math.abs(geo.labelMid - geo.comboMid)).toBeLessThanOrEqual(1);
  expect(Math.abs(geo.numMid - geo.comboMid)).toBeLessThanOrEqual(1);
  expect(Math.abs(geo.numH - geo.comboH)).toBeLessThanOrEqual(1);
  expect(Math.abs(geo.numH - geo.searchH)).toBeLessThanOrEqual(1);
  expect(geo.platz).toBeGreaterThanOrEqual(geo.platzhalter);
  const ageCells = (row) => row.locator('tr.figur-alter-row .figur-alter-age');
  await expect(ageCells(rowA)).toHaveCount(1);
  await stichtag.locator('input.form-num').fill('1915');
  await stichtag.locator('input.form-num').blur();
  await expect(ageCells(rowA)).toHaveCount(2);
  await expect(ageCells(rowA).nth(1)).toHaveText('14–15');
  await expect(ageCells(rowB).nth(1)).toHaveText('–');
  await stichtag.locator('.combobox-trigger').click();
  await stichtag.locator('.combobox-option').nth(6).click(); // «Ganzes Jahr» + Jan…Jun
  await expect(ageCells(rowA).nth(1)).toHaveText('15');
  await expect(table.locator('thead th').nth(3)).toContainText('1915');
  // Das × steht in der Zeile direkt hinter dem Monat, nicht absolut am Kartenrand.
  const [xBox, monatBox] = await Promise.all([
    stichtag.locator('.search-clear--icon').boundingBox(),
    stichtag.locator('.combobox-trigger').boundingBox(),
  ]);
  expect(Math.abs((xBox.y + xBox.height / 2) - (monatBox.y + monatBox.height / 2))).toBeLessThanOrEqual(1);
  expect(xBox.x - (monatBox.x + monatBox.width)).toBeGreaterThanOrEqual(0);
  expect(xBox.x - (monatBox.x + monatBox.width)).toBeLessThanOrEqual(16);
  // Belegzeile spannt die zusaetzliche Spalte mit.
  await expect(rowA.locator('.figur-alter-belege-row td')).toHaveAttribute('colspan', /^(7|9)$/);

  // Handy: die Tabelle scrollt quer, der Name bleibt stehen und wird von keiner
  // Nachbarspalte ueberdeckt; der aufgeklappte Bereich passt ins Sichtfenster.
  await page.setViewportSize({ width: 390, height: 844 });
  const wrap = card.locator('.figur-alter .table-scroll');
  await wrap.evaluate((el) => { el.scrollLeft = 200; });
  await rowA.locator('.figur-alter-name').scrollIntoViewIfNeeded();
  const mobil = await wrap.evaluate((el, name) => {
    const w = el.getBoundingClientRect();
    const tb = [...el.querySelectorAll('tbody')].find(t => t.textContent.includes(name));
    const cell = tb.querySelector('.figur-alter-name');
    const c = cell.getBoundingClientRect();
    const d = tb.querySelector('.figur-alter-detail').getBoundingClientRect();
    return {
      scrollt: el.scrollLeft, versatz: c.left - w.left, breite: c.width / w.width,
      // Oberstes Element INNERHALB der Tabelle (mobil liegt die Seitenleiste darueber).
      oben: cell.contains(document.elementsFromPoint(c.right - 4, c.top + 4).find(n => el.contains(n)) || null),
      deckend: !/rgba\(.*, 0\)|transparent/.test(getComputedStyle(cell).backgroundColor),
      detailLinks: d.left - w.left, detailRechts: w.right - d.right,
    };
  }, A_NAME);
  expect(mobil.scrollt).toBeGreaterThan(50);
  expect(Math.abs(mobil.versatz)).toBeLessThanOrEqual(1);
  expect(mobil.breite).toBeLessThan(0.7);
  expect(mobil.oben).toBe(true);
  expect(mobil.deckend).toBe(true);
  expect(mobil.detailLinks).toBeGreaterThanOrEqual(0);
  expect(mobil.detailRechts).toBeGreaterThanOrEqual(-1);
});

// Schulsystem im Buch: Spalte «Schulzeit» (Zeitraeume je Stufe), Klasse am
// Stichtag — auch ausserhalb der Schulzeit mit Wort statt «–» — und der
// «prüfen»-Hinweis, wenn sich die Geburtsjahre der Quellen widersprechen.
test('alterstabelle: Schulzeit, Klasse am Stichtag, Geburtsjahr-Widerspruch', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const seeded = await seedFiguren(page, bookId);
  restore = { bookId, before: seeded.before };

  const geburten = {
    [seeded.aId]: { y: 1985, m: 3, d: null, quelle: 'steckbrief' },
    [seeded.bId]: { y: 1986, m: null, d: null, quelle: 'geburts_ereignis',
      widerspruch: [{ quelle: 'geburts_ereignis', jahr: 1986 }, { quelle: 'alters_index', jahr: 1987 }] },
  };
  await page.route('**/figures/*/alter', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ figuren: [], geburten, scan: null }),
  }));
  await page.route('**/figures/*/schulwege', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      schulsystem: { vorlage: 'ch_so_1990' },
      wege: { [seeded.aId]: { fig_id: seeded.aId, weg: 'bez', einschulung_jahr: null, repetitionen: [], source: 'autor', vorschlag: null, klassenangaben: [] } },
      geburten, handlungsjahr: 2001,
    }),
  }));
  // Berufsweg/Hobbys: eine laufende Lehre ab 2000, ein Hobby 1993–1996, ein
  // offener Vorschlag (zählt nie am Stichtag).
  await page.route('**/figures/*/stationen', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      berufe: { [seeded.aId]: [
        { id: 1, status: 'aktiv', source: 'autor', art: 'ausbildung', taetigkeit: 'Lehre als Köchin', von_jahr: 2000 },
        { id: 2, status: 'vorschlag', source: 'ki', art: 'beruf', taetigkeit: 'Pilotin', von_jahr: 1990 },
      ] },
      hobbys: { [seeded.aId]: [{ id: 3, status: 'aktiv', source: 'autor', hobby: 'Geige', von_jahr: 1993, bis_jahr: 1996 }] },
    }),
  }));

  await page.evaluate(() => window.__app.toggleFiguresCard());
  const card = page.locator(CARD);
  await card.locator('.tabs-btn', { hasText: 'Alter' }).click();
  const table = card.locator('.figur-alter-table');
  await expect(table).toBeVisible();
  const rowA = table.locator('tbody', { hasText: A_NAME }).first();
  const rowB = table.locator('tbody', { hasText: B_NAME }).first();

  // Anna: Maerz 1985, Weg Bez → eingeschult 1991, sicher.
  const zeitA = rowA.locator('.figur-alter-schulzeit-zeile');
  await expect(zeitA).toHaveText(['Primarschule 1991–1997', 'Bezirksschule 1997–2000']);
  // Bert: nur Jahr → Einschulung offen, Zeitraeume als «≈».
  await expect(rowB.locator('.figur-alter-schulzeit-zeile').first()).toContainText('≈');
  // Bert: Geburtsjahre widersprechen sich → «prüfen» mit beiden Quellen im aufgeklappten Bereich.
  const badge = rowB.locator('.tag--stale:visible');
  await expect(badge).toHaveText('prüfen');
  await rowB.locator('tr.figur-alter-row').click();
  await expect(rowB.locator('.figur-alter-befund-text')).toContainText('Zeitstrahl 1986, Alters-Analyse 1987');
  await expect(rowA.locator('.tag--stale:visible')).toHaveCount(0);

  // Stichtag Juni 1995 → 4. Primar; Juni 2001 → abgeschlossen (Wort, nicht «–»).
  const stichtag = card.locator('.figur-alter-stichtag');
  await stichtag.locator('input.form-num').fill('1995');
  await stichtag.locator('input.form-num').blur();
  await stichtag.locator('.combobox-trigger').click();
  await stichtag.locator('.combobox-option').nth(6).click();
  const head = await table.locator('thead th').allTextContents();
  const klasseIdx = head.indexOf('Klasse');
  expect(klasseIdx).toBeGreaterThan(0);
  const klasseA = rowA.locator('tr.figur-alter-row > td').nth(klasseIdx);
  await expect(klasseA).toHaveText('4. Primar');
  // Tätigkeit am Stichtag (book/figure-stationen.js): 1995 nur das Hobby, der
  // Vorschlag von 1990 nicht; 2001 nur die Lehre.
  const taetIdx = head.indexOf('Tätigkeit');
  expect(taetIdx).toBeGreaterThan(klasseIdx);
  const taetA = rowA.locator('tr.figur-alter-row > td').nth(taetIdx);
  await expect(taetA).toHaveText('Geige');
  await stichtag.locator('input.form-num').fill('2001');
  await stichtag.locator('input.form-num').blur();
  await expect(klasseA).toHaveText('Schule abgeschlossen (2000)');
  await expect(taetA).toHaveText('Lehre als Köchin');
  // Belegzeile spannt alle Spalten: 5 + Schulzeit + Stichtag + Klasse + Tätigkeit.
  expect(head.length).toBe(9);
  await expect(rowA.locator('.figur-alter-belege-row td')).toHaveAttribute('colspan', '9');
});

// Einen `figur-alter`-Lauf reiht auch die Komplettanalyse ein — ohne Poller der
// Karte. Sein Ende (`job:finished` aus der Job-Queue) lädt die Tabelle nach; den
// Lauf, den die Karte selbst pollt, lädt ihr eigenes onDone — kein zweites Mal.
test('alterstabelle: fremd eingereihter Lauf lädt nach, eigener nicht doppelt', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const seeded = await seedFiguren(page, bookId);
  restore = { bookId, before: seeded.before };
  let gets = 0;
  await page.route('**/figures/*/alter', (route) => {
    gets++;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ figuren: [], scan: null }) });
  });

  await page.evaluate(() => window.__app.toggleFiguresCard());
  const card = page.locator(CARD);
  await card.locator('.tabs-btn', { hasText: 'Alter' }).click();
  await expect.poll(() => gets).toBe(1);

  const finish = (jobId) => page.evaluate(({ bookId, jobId }) => {
    window.dispatchEvent(new CustomEvent('job:finished', {
      detail: { type: 'figur-alter', jobId, job: { status: 'done' }, bookId },
    }));
  }, { bookId, jobId });

  await finish('job-komplett-1');
  await expect.poll(() => gets).toBe(2);

  // Eigener Lauf: die Karte merkt sich die Job-ID beim Start (runFigurenAlterScan).
  await page.evaluate(() => {
    window.Alpine.$data(document.querySelector('.card--figuren'))._figurenAlterJobId = 'job-eigen-1';
  });
  await finish('job-eigen-1');
  // Kurz warten: ein Nachladen kaeme synchron aus dem Handler.
  await page.waitForTimeout(300);
  expect(gets).toBe(2);
});

// Kennungswechsel (die Komplettanalyse vergibt fig_ids neu): schon der ERSTE
// neue Katalog nach dem Oeffnen der Karte muss auffallen, auch wenn der Katalog
// vor der Karte geladen war — und ebenso der erste nach einem Ansichts-Reset.
// Sonst zeigt die Tabelle das Alter einer anderen Figur.
test('alterstabelle: erster Kennungswechsel nach Öffnen und nach Reset lädt den Index neu', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const seeded = await seedFiguren(page, bookId);
  restore = { bookId, before: seeded.before };
  let gets = 0;
  await page.route('**/figures/*/alter', (route) => {
    gets++;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ figuren: [], scan: null }) });
  });
  await page.evaluate((id) => window.__app.loadFiguren(id), bookId);
  const oeffnen = async () => {
    await page.evaluate(() => { if (!window.__app.showFiguresCard) return window.__app.toggleFiguresCard(); });
    await page.locator(CARD).locator('.tabs-btn', { hasText: 'Alter' }).click();
    await expect.poll(() => page.evaluate(() => window.Alpine.$data(document.querySelector('.card--figuren')).figurenAlterBereit())).toBe(true);
    await expect(page.locator('.figur-alter-table')).toBeVisible();
  };
  const tauschen = () => page.evaluate(({ a, b }) => {
    const s = window.Alpine.store('catalog');
    const neu = { [a]: b, [b]: a };
    s.figuren = s.figuren.map(f => (neu[f.id] ? { ...f, id: neu[f.id] } : f));
  }, { a: seeded.aId, b: seeded.bId });

  await oeffnen();
  await expect.poll(() => gets).toBe(1);
  await tauschen();
  await expect.poll(() => gets).toBe(2);

  await page.evaluate(() => window.__app.resetView({ force: true }));
  await expect(page.locator(CARD)).toBeHidden();
  await page.evaluate((id) => window.__app.loadFiguren(id), bookId);
  await oeffnen();
  await expect.poll(() => gets).toBe(3);
  await tauschen();
  await expect.poll(() => gets).toBe(4);
});
