// Lebenslauf (Reiter „Lebenslauf" der Figuren-Karte) gegen die ECHTE App
// (playwright.app.config.js).
//
// Warum diese Schicht und nicht ein Fixture-Harness: Testgegenstand ist die
// ganze Kette — nested Partial (`partial-figuren-lebenslauf`), die Chip-Auswahl,
// die Vorauswahl beim ersten Oeffnen und eine Matrix aus zwei verschachtelten
// x-for (Zeilen x Spalten). Der Smoke oeffnet die Figuren-Karte, betritt aber
// nur den Standard-Reiter.
//
// KERNBEHAUPTUNG, die hier in der echten App nachgewiesen wird: die Zeilen-Achse
// ist das ALTER. Zwei Figuren mit einem Jahr Altersunterschied wechseln in
// verschiedenen Kalenderjahren die Schule und muessen trotzdem in EINER Zeile
// stehen — sonst ist der Vergleich, um den es geht, zerschnitten.
//
// Lebensereignisse schreibt nur die Komplettanalyse (`updateFigurenEvents`),
// nicht `PUT /figures`. Darum wird die Katalog-Antwort abgefangen und um genau
// diese Ereignisse ergaenzt; Figuren, Karte, Auswahl und Matrix laufen echt.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const CARD = '.card--figuren';
const RUN = String(Date.now()).slice(-6);
const A_NAME = `CV-Dora ${RUN}`;   // Jg. 1985
const B_NAME = `CV-Emil ${RUN}`;   // Jg. 1986

const EVENTS_A = [
  { datum: '1985', ereignis: 'Geburt im Kantonsspital', subtyp: 'geburt', typ: 'persoenlich' },
  { datum: '1991', ereignis: 'Einschulung im Bifang', subtyp: 'wendepunkt', typ: 'persoenlich' },
  { datum: '1997', ereignis: 'Uebertritt in die Bezirksschule', subtyp: 'wendepunkt', typ: 'persoenlich' },
];
const EVENTS_B = [
  { datum: '1990', ereignis: 'Erkrankt an Leukaemie', subtyp: 'krankheit', typ: 'persoenlich' },
  { datum: '1999', ereignis: 'Uebertritt in die Sekundarschule', subtyp: 'wendepunkt', typ: 'persoenlich' },
];

async function seedFiguren(page, bookId) {
  return page.evaluate(async ({ bookId, aName, bName }) => {
    const cur = await (await fetch(`/figures/${bookId}`)).json();
    const existing = cur?.figuren || [];
    window.__cvSpecBefore = existing;
    const mk = (suffix, name, jahr) => ({
      id: `fig_cv_${suffix}_${Date.now()}`, name, typ: 'hauptfigur',
      geburtstag: String(jahr), beziehungen: [], kapitel: [], eigenschaften: [],
    });
    const a = mk('a', aName, 1985);
    const b = mk('b', bName, 1986);
    const r = await fetch(`/figures/${bookId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ figuren: [...existing, a, b] }),
    });
    if (!r.ok) throw new Error(`PUT /figures fehlgeschlagen: ${r.status}`);
    return { aId: a.id, bId: b.id };
  }, { bookId, aName: A_NAME, bName: B_NAME });
}

test('lebenslauf: Phasen-Matrix richtet nach Alter aus, Spalten sind waehlbar', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const seeded = await seedFiguren(page, bookId);

  // Katalog-Antwort um die Lebensereignisse ergaenzen (echte Antwort, echtes
  // Schema — nur die zwei Testfiguren bekommen ihre Biografie dazu).
  await page.route(`**/figures/${bookId}`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const body = await res.json();
    for (const f of (body.figuren || [])) {
      if (f.id === seeded.aId) f.lebensereignisse = EVENTS_A;
      if (f.id === seeded.bId) f.lebensereignisse = EVENTS_B;
    }
    await route.fulfill({ response: res, body: JSON.stringify(body) });
  });
  // Kein Alters-Index: der Reiter muss ohne Lauf tragen (Geburtsjahr aus dem
  // Steckbrief reicht).
  await page.route('**/figures/*/alter', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ figuren: [], scan: null }),
  }));

  // Kein eigener loadFiguren-Aufruf: das Oeffnen der Karte laedt den Katalog —
  // und zwar durch die eben registrierte Route.
  await page.evaluate(() => window.__app.toggleFiguresCard());
  const card = page.locator(CARD);
  await expect(card).toBeVisible();

  await card.locator('.tabs-btn', { hasText: 'Lebenslauf' }).click();

  // Chips: nur Figuren MIT Geburtsjahr und Ereignissen — die Seed-Figuren des
  // Testbuchs haben keines und tauchen darum nicht auf.
  const chips = card.locator('.figur-cv-chips .filter-chip');
  await expect(chips).toHaveCount(2);
  await expect(chips.filter({ hasText: A_NAME })).toBeVisible();

  // Erste Oeffnung waehlt selbst vor — eine leere Matrix mit Aufforderung waere
  // ein Formular, kein Befund.
  const table = card.locator('.figur-cv-table');
  await expect(table).toBeVisible();
  await expect(table.locator('thead th')).toHaveCount(3); // Phase + zwei Figuren
  await expect(table.locator('thead th').nth(1)).toContainText(A_NAME);
  await expect(table.locator('thead th').nth(1)).toContainText('Jg. 1985');

  // Graph laeuft auf diesem Reiter nicht mit.
  await expect(card.locator('.figuren-graph-wrap')).toBeHidden();

  // Nur Phasen, in denen etwas passiert — keine leeren Zwischenzeilen.
  const zeilen = table.locator('tbody tr.figur-cv-row');
  await expect(zeilen).toHaveCount(4);
  await expect(table.locator('.figur-cv-phase-name')).toHaveText([
    'Geburt', 'Frühe Kindheit', 'Schulkind', 'Jugend',
  ]);

  // DER KERN: 1997 (Dora, 12) und 1999 (Emil, 13) — verschiedene Jahre, dieselbe
  // Zeile. Nach Kalenderjahr sortiert stuenden sie versetzt.
  const jugend = zeilen.nth(3);
  await expect(jugend.locator('.figur-cv-phase-span')).toHaveText('12–17 Jahre');
  await expect(jugend.locator('td').nth(0)).toContainText('Uebertritt in die Bezirksschule');
  await expect(jugend.locator('td').nth(0).locator('.figur-cv-marke')).toHaveText('1997, 12 J.');
  await expect(jugend.locator('td').nth(1)).toContainText('Uebertritt in die Sekundarschule');
  await expect(jugend.locator('td').nth(1).locator('.figur-cv-marke')).toHaveText('1999, 13 J.');

  // Eine Phase, in der nur eine der beiden etwas erlebt, bleibt in der anderen
  // Spalte sichtbar leer — das ist die Aussage, nicht ein fehlender Wert.
  const schulkind = zeilen.nth(2);
  await expect(schulkind.locator('td').nth(0)).toContainText('Einschulung');
  await expect(schulkind.locator('td').nth(1).locator('.figur-cv-event')).toHaveCount(0);

  // Phasenname steht oben in der Zeile, der Spaltenkopf ohne Typ-Praefix.
  await expect(jugend.locator('.figur-cv-phase')).toHaveCSS('vertical-align', 'top');
  await expect(table.locator('thead .entity-ref__kind:visible')).toHaveCount(0);

  // Die Laeufe zeigen Balken und «Abbrechen» wie jeder andere Job.
  await page.evaluate(() => {
    const d = window.Alpine.$data(document.querySelector('.card--figuren'));
    d.figurSchulJobProgress = 40; d.figurSchulJobStatus = 'laeuft'; d.figurSchulJobLoading = true;
  });
  await expect(card.locator('.figur-cv [x-job-progress]').first()).toBeVisible();
  await expect(card.locator('.figur-cv').getByRole('button', { name: 'Abbrechen' })).toBeVisible();
  await page.evaluate(() => {
    const d = window.Alpine.$data(document.querySelector('.card--figuren'));
    d.figurSchulJobLoading = false; d.figurSchulJobStatus = '';
  });

  // Handy: die Phasenspalte bleibt beim Querscrollen stehen und deckt.
  const vorher = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  const phase = jugend.locator('.figur-cv-phase');
  await phase.scrollIntoViewIfNeeded();
  const mobil = await phase.evaluate((el) => {
    const sc = el.closest('.table-scroll') || el.closest('table').parentElement;
    sc.scrollLeft = 150;
    const w = sc.getBoundingClientRect(), c = el.getBoundingClientRect();
    const name = el.querySelector('.figur-cv-phase-name');
    return {
      scrollt: sc.scrollLeft, versatz: c.left - w.left, passt: name.scrollWidth <= name.clientWidth + 1 || getComputedStyle(name).display === 'inline',
      // Oberstes Element INNERHALB der Tabelle (mobil liegt die Seitenleiste darueber).
      oben: el.contains(document.elementsFromPoint(c.right - 3, c.top + c.height / 2).find(n => sc.contains(n)) || null),
    };
  });
  expect(mobil.scrollt).toBeGreaterThan(20);
  expect(Math.abs(mobil.versatz)).toBeLessThanOrEqual(1);
  expect(mobil.passt).toBe(true);
  expect(mobil.oben).toBe(true);
  await page.setViewportSize(vorher);

  // Spalte abwaehlen → Matrix schrumpft.
  await chips.filter({ hasText: B_NAME }).click();
  await expect(table.locator('thead th')).toHaveCount(2);
  await expect(table.locator('.figur-cv-phase-name')).toHaveText([
    'Geburt', 'Schulkind', 'Jugend',
  ]); // Emils Kleinkind-Zeile faellt mit ihm weg

  // Bestand wiederherstellen (geteiltes Wegwerf-Buch).
  await page.unroute(`**/figures/${bookId}`);
  await page.evaluate(async ({ id, before }) => {
    await fetch(`/figures/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ figuren: before, allow_empty: true }),
    });
  }, { id: bookId, before: await page.evaluate(() => window.__cvSpecBefore) });
});

// Schullaufbahn (docs/figur-lebenslauf.md «Schullaufbahn»): mit Schulsystem des
// Buchs traegt jede datierte Zelle die Klassenstufe — gerechnet in
// book/school-path.js. Das Schulsystem kommt hier aus einer abgefangenen
// GET /figures/:id/schulwege-Antwort (Einschulung 1991 als Override, Geburten wie
// sie der Server liefert, Handlungsjahr 1999), damit das geteilte Wegwerf-Buch
// keine Bucheinstellung behaelt.
test('lebenslauf: Klassenstufe in den Zellen, wenn das Buch ein Schulsystem hat', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const seeded = await seedFiguren(page, bookId);
  await page.route(`**/figures/${bookId}`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const body = await res.json();
    for (const f of (body.figuren || [])) {
      if (f.id === seeded.aId) f.lebensereignisse = EVENTS_A;
      if (f.id === seeded.bId) f.lebensereignisse = EVENTS_B;
    }
    await route.fulfill({ response: res, body: JSON.stringify(body) });
  });
  await page.route('**/figures/*/alter', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ figuren: [], scan: null }),
  }));
  await page.route('**/figures/*/schulwege', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      schulsystem: { vorlage: 'ch_so_1990' },
      wege: { [seeded.aId]: {
        fig_id: seeded.aId, weg: 'bez_gym', einschulung_jahr: 1991, repetitionen: [], source: 'autor', vorschlag: null,
        // 1998/99 war Dora in der 2. Bez — die Angabe «3. Bez» widerspricht der Rechnung.
        klassenangaben: [{ jahr: 1998, monat: 10, stufe: 'bez', klasse: 3, zitat: 'Im Herbst 1998 sass Dora in der 3. Bez', page_id: null }],
      } },
      // Die Geburt rechnet der Server (lib/figure-birth.js); der Browser leitet nichts her.
      geburten: { [seeded.aId]: { y: 1985, quelle: 'steckbrief' }, [seeded.bId]: { y: 1986, quelle: 'steckbrief' } },
      handlungsjahr: 1999,
    }),
  }));

  await page.evaluate(() => window.__app.toggleFiguresCard());
  const card = page.locator(CARD);
  await expect(card).toBeVisible();
  await card.locator('.tabs-btn', { hasText: 'Lebenslauf' }).click();
  const table = card.locator('.figur-cv-table');
  await expect(table).toBeVisible();
  const jugend = table.locator('tbody tr.figur-cv-row').nth(3);
  // Dora: eingeschult 1991, Primar bis Sommer 1997 → 1997 ohne Monat: Fruehjahr
  // 6. Primar, Herbst 1. Bez.
  await expect(jugend.locator('td').nth(0).locator('.figur-cv-marke')).toHaveText('1997, 12 J. (6. Primar → 1. Bez)');
  // Emil ohne eigenen Weg und nur mit Geburtsjahr: Standardweg, Einschulung
  // unbestimmt → beide Varianten.
  await expect(jugend.locator('td').nth(1).locator('.figur-cv-marke')).toContainText('1999, 13 J. (');
  // Emils Stufe mit beiden Varianten ist breiter als eine schmale Spalte: sie
  // bricht in der Zelle um, statt in die Nachbarspalte zu laufen.
  await page.setViewportSize({ width: 760, height: 900 });
  for (const i of [0, 1]) {
    const td = jugend.locator('td').nth(i);
    const [cell, stufe] = await Promise.all([td.boundingBox(), td.locator('.figur-cv-marke-stufe').boundingBox()]);
    expect(stufe.x + stufe.width).toBeLessThanOrEqual(cell.x + cell.width + 1);
  }
  // Sichtkontrolle nur auf Wunsch (CV_SHOT=pfad.png); ein Pfad ohne Bild-Endung
  // wie /dev/null lässt Playwright mit «unsupported mime type» scheitern.
  if (process.env.CV_SHOT) await table.screenshot({ path: process.env.CV_SHOT });
  // Knopf fuer den KI-Vorschlag erscheint nur mit Schulsystem.
  await expect(card.locator('button', { hasText: 'Schulwege vorschlagen' })).toBeVisible();

  // Jahr-Abfrage: 1999 ohne Monat → Dora im Fruehjahr 2. Bez, im Herbst 1. Obergym.
  const abfrage = card.locator('.figur-cv-jahr');
  await abfrage.locator('input').fill('1999');
  await abfrage.locator('input').blur();
  const zeilenJahr = abfrage.locator('.figur-cv-jahr-list li');
  await expect(zeilenJahr).toHaveCount(2);
  await expect(zeilenJahr.filter({ hasText: A_NAME })).toContainText('2. Bez');

  // Steckbrief: Schullaufbahn der Figur mit eigenem Weg und Einschulungs-Override.
  await table.locator('thead th').nth(1).locator('.entity-ref').click();
  const schule = card.locator('.figur-schule');
  await expect(schule).toBeVisible();
  await expect(schule).toContainText('Bezirksschule bis zur 2. Bez, dann Obergymnasium');
  await expect(schule).toContainText('1991');
  await expect(schule).toContainText('Im Handlungsjahr 1999');
  // Klassenangabe aus dem Text gegen die Rechnung.
  const angabe = schule.locator('.figur-schule-angabe--widerspruch');
  await expect(angabe).toBeVisible();
  await expect(angabe).toContainText('2. Bez');
  // Bearbeiten: Repetitionen als Chips + Auswahl der Klassen des Wegs.
  await schule.getByRole('button', { name: 'Schulweg bearbeiten' }).click();
  await expect(schule.locator('.chip')).toHaveCount(0);
  await expect(schule.locator('.combobox-wrap')).toHaveCount(2);
  await schule.locator('button', { hasText: 'Abbrechen' }).click();

  await page.unroute(`**/figures/${bookId}`);
  await page.evaluate(async ({ id, before }) => {
    await fetch(`/figures/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ figuren: before, allow_empty: true }),
    });
  }, { id: bookId, before: await page.evaluate(() => window.__cvSpecBefore) });
});

test('lebenslauf: Vorschlags-Knöpfe bleiben rechts, wenn die Einleitung umbricht', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await seedFiguren(page, bookId);
  await page.evaluate(() => window.__app.toggleFiguresCard());
  const card = page.locator(CARD);
  await expect(card).toBeVisible();
  await card.locator('.tabs-btn', { hasText: 'Lebenslauf' }).click();

  const head = card.locator('.figur-cv .card-section-head');
  const btn = head.locator('button:visible').last();
  await expect(btn).toBeVisible();
  // Handy-Breite der Karte nachstellen: die Einleitung (flex-basis 22rem)
  // passt nicht mehr neben die Knöpfe und bricht um.
  await head.evaluate((h) => { h.style.width = '360px'; });
  const [hb, ib, bb] = await Promise.all([
    head.boundingBox(), head.locator('.card-hint').boundingBox(), btn.boundingBox(),
  ]);
  // Schmal: Einleitung füllt die erste Zeile, die Knöpfe stehen darunter …
  expect(bb.y).toBeGreaterThan(ib.y + ib.height - 1);
  // … und schliessen rechts ab, nicht am linken Rand.
  expect(hb.x + hb.width - (bb.x + bb.width)).toBeLessThan(2);

  // Bestand wiederherstellen (geteiltes Wegwerf-Buch).
  await page.evaluate(async ({ id, before }) => {
    await fetch(`/figures/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ figuren: before, allow_empty: true }),
    });
  }, { id: bookId, before: await page.evaluate(() => window.__cvSpecBefore) });
});
