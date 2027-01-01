// Zeitgrafik der Ereignisse-Karte: zeitliche Ordnung, Figurenspuren und «Erlebt gegen
// erzählt» (public/js/cards/ereignisse/{zeit,spuren,erzaehlt}.js) als reine Geometrie.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { zeitGruppen, eventEnde, eventZeit } = await import('../../public/js/cards/ereignisse/zeit.js');
const { buildSpuren, spurFiguren, erstesKapitel, MAX_ROWS, MIN_COL } = await import('../../public/js/cards/ereignisse/spuren.js');
const { buildErzaehlt, hauptZeitraum } = await import('../../public/js/cards/ereignisse/erzaehlt.js');
const { eventGruppe, EVENT_GRUPPEN, SUBTYP_ICON } = await import('../../public/js/cards/ereignisse/subtyp.js');

const fig = (...names) => names.map(n => ({ id: n, name: n }));
const ev = (datum_year, extra = {}) => ({ datum_year, subtyp: 'konflikt', figuren: [], page_ids: [], chapter_ids: [], ...extra });
const cx = (m, id) => m.items.find(i => i.id === id).dots[0].x;
const cy = (m, id) => m.items.find(i => i.id === id).dots[0].y;

test('Ordnung: Jahre, dann Tage der Handlung, zuletzt Undatiertes in Textreihenfolge', () => {
  const list = [ev(null, { p: 9 }), ev(2001), ev(null, { story_tag: 3 }), ev(1999), ev(null, { p: 2 }), ev(null, { story_tag: 1 })];
  const g = zeitGruppen(list, { posOf: e => e.p ?? 0 });
  assert.deepEqual(g.map(x => [x.kind, x.value, x.ids]), [
    ['year', 1999, [3]], ['year', 2001, [1]], ['tag', 1, [5]], ['tag', 3, [2]], ['none', null, [4, 0]],
  ]);
});

test('Ordnung im Jahr: Jahreszeit im Wortlaut, sonst letzter Monat desselben Kapitels', () => {
  const list = [
    ev(1999, { p: 1, c: 'A', datum_month: 11 }),
    ev(1999, { p: 2, c: 'A' }),                              // erbt November
    ev(1999, { p: 3, c: 'B', datum_label: 'Frühling 1999' }),
    ev(1999, { p: 4, c: 'B', datum_month: 9 }),
    ev(1999, { p: 5, c: 'C' }),                              // Jahresmitte
  ];
  const [g] = zeitGruppen(list, { posOf: e => e.p, chapterOf: e => e.c });
  assert.deepEqual(g.ids, [2, 4, 3, 0, 1]);
});

test('Spanne: Momente haben keine, Dauer reicht bis zum Ende', () => {
  assert.equal(eventEnde(ev(1968, { subtyp: 'geburt', datum_ende_year: 2005 })), null);
  assert.ok(eventEnde(ev(1990, { datum_ende_year: 1997 })) > 1997);
  assert.equal(eventEnde(ev(1990, { datum_ende_year: 1980 })), null);
  assert.ok(eventZeit(ev(80)).t === 80, 'frühe Jahre nicht auf 1900+ gemappt');
});

test('Spuren: jedes Ereignis bekommt eine eigene Spalte, auch in einem dichten Jahr', () => {
  const list = [...Array(60)].map(() => ev(1999, { figuren: fig('A', 'B') }));
  const m = buildSpuren(list, { viewPx: 600 });
  assert.equal(m.items.length, 60);
  assert.equal(new Set(m.items.map(i => i.dots[0].x)).size, 60);
  assert.ok(m.items.every(i => i.dots.length === 2 && i.link.h > 0));
});

test('Spuren: Undatiertes steht mit im Bild, «Übrige» fängt Ereignisse ohne gezeigte Figur', () => {
  const list = [ev(1999, { figuren: fig('A') }), ev(2000, { figuren: fig('A') }), ev(null, { figuren: fig('Z') }), ev(2001)];
  const m = buildSpuren(list, { viewPx: 600 });
  assert.equal(m.items.length, 4);
  assert.deepEqual(m.labels.map(l => l.kind), ['rest', 'figur']);
  assert.ok(cx(m, 2) > cx(m, 3), 'ohne Datum rechts vom letzten Jahr');
  assert.equal(cy(m, 2), m.labels[0].y);
  assert.equal(m.totalFigures, 2);
});

test('Spuren: Zeilen gedeckelt, «alle» zeigt jede Figur; doppelte Nennung zählt einmal', () => {
  const list = [...Array(50)].flatMap((_, i) => [ev(1990, { figuren: fig('F' + i, 'F' + i) }), ev(1991, { figuren: fig('F' + i) })]);
  assert.equal(spurFiguren(list).rows.length, MAX_ROWS);
  assert.equal(spurFiguren(list).rows[0].n, 2);
  assert.equal(spurFiguren(list, true).rows.length, 50);
  // Niemand kommt zweimal vor: die Zeilen bleiben trotzdem nicht leer.
  assert.equal(spurFiguren([ev(1990, { figuren: fig('A') })]).rows.length, 1);
});

test('Spuren: Figuren stehen unter dem Kapitel ihres ersten Auftritts, in Buchfolge', () => {
  const kapitel = { A: [30, 20], B: [10], C: [20, 30], D: [], E: [99] }; // 99 gibt es nicht mehr
  const bezug = { labelOf: id => ({ 10: 'Eins', 20: 'Zwei', 30: 'Drei' })[id] || '', idxOf: id => id };
  const kapitelOf = f => erstesKapitel(kapitel[f.id], bezug);
  const list = [
    ...[...Array(4)].map(() => ev(1999, { figuren: fig('A') })),
    ...[...Array(2)].map(() => ev(2000, { figuren: fig('B') })),
    ...[...Array(5)].map(() => ev(2001, { figuren: fig('C') })),
    ...[...Array(6)].map(() => ev(2002, { figuren: fig('D', 'E') })),
    ev(2003),
  ];
  const m = buildSpuren(list, { viewPx: 600, kapitelOf });
  assert.deepEqual(m.labels.map(l => l.kind === 'kapitel' ? '# ' + (l.text || l.gruppe.kind) : l.text || l.kind),
    ['rest', '# Eins', 'B', '# Zwei', 'C', 'A', '# ohne', 'D', 'E']);
  // Der Kopf hat eine eigene Zeile, kein Punkt liegt darin.
  const dots = m.items.flatMap(i => i.dots.map(d => d.y));
  for (const l of m.labels.filter(x => x.kind === 'kapitel')) assert.ok(dots.every(y => Math.abs(y - l.y) >= 24));
  assert.ok(m.height > Math.max(...dots));
  // Nur ein Kapitel: kein Kopf, die meisten Ereignisse zuerst.
  const eins = buildSpuren(list.slice(0, 11), { viewPx: 600, kapitelOf: () => erstesKapitel([10], bezug) });
  assert.deepEqual(eins.labels.map(l => l.text), ['C', 'A', 'B']);
});

test('Spuren: Spalten nie schmaler als das Mindestmass, Zoom macht die Spur breiter', () => {
  const list = [...Array(1000)].map((_, i) => ev(1900 + (i % 100)));
  assert.ok(buildSpuren(list, { viewPx: 320 }).width >= 1000 * MIN_COL);
  assert.equal(buildSpuren(list.slice(0, 50), { viewPx: 800, zoom: 2 }).width, Math.max(1600, 50 * MIN_COL * 2));
});

test('Spuren: Spanne reicht bis zur letzten Spalte ihrer Zeit', () => {
  const list = [ev(1990, { datum_ende_year: 1995, figuren: fig('A') }), ev(1993), ev(1995), ev(1999)];
  const m = buildSpuren(list, { viewPx: 400 });
  const [bar] = m.items.find(i => i.id === 0).bars;
  assert.equal(Math.round(bar.x + bar.w), Math.round(cx(m, 2)));
});

test('Spuren: Beschriftungen überlappen nicht, letztes Jahr geht vor', () => {
  const list = [...[...Array(60)].map((_, i) => ev(1940 + i)), ev(null)];
  const m = buildSpuren(list, { viewPx: 500 });
  const half = { year: 17, none: 38 };
  const shown = m.bands.filter(b => b.showLabel)
    .map(b => [b.x + b.labelX - half[b.kind], b.x + b.labelX + half[b.kind]])
    .sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < shown.length; i++) assert.ok(shown[i][0] >= shown[i - 1][1] - 0.01);
  assert.ok(m.bands.find(b => b.value === 1999)?.showLabel);
  assert.ok(shown[0][0] >= -0.01 && shown.at(-1)[1] <= m.width + 0.01, 'bleibt in der Spur');
});

const PAGES = [
  { id: 1, chapterId: 10, label: '1. Eins', num: '1', chars: 1000 },
  { id: 2, chapterId: 10, label: '1. Eins', num: '1', chars: 1000 },
  { id: 3, chapterId: 20, label: '2. Zwei', num: '2', chars: 2000 },
  { id: 4, chapterId: 30, label: '3. Leer', num: '3', chars: 0 },
];

test('Erzählt: Textstelle waagrecht, später in der Handlung = weiter oben', () => {
  const list = [ev(1990, { page_ids: [1] }), ev(2000, { page_ids: [3] }), ev(1980, { page_ids: [3] })];
  const m = buildErzaehlt(list, PAGES, { viewPx: 800 });
  assert.ok(cx(m, 0) < cx(m, 1));
  assert.ok(cy(m, 1) < cy(m, 0) && cy(m, 0) < cy(m, 2));
  assert.deepEqual(m.bands.map(b => b.label), ['1. Eins', '2. Zwei'], 'leeres Kapitel fällt weg');
  assert.equal(Math.round(m.bands[0].w), Math.round(m.bands[1].w));
});

test('Erzählt: mehrere Stellen eines Ereignisses verbunden, ohne Stelle gezählt', () => {
  const m = buildErzaehlt([ev(1990, { page_ids: [1, 3] }), ev(1991), ev(1992, { chapter_ids: ['20'] })], PAGES, { viewPx: 800 });
  assert.equal(m.items[0].dots.length, 2);
  assert.ok(m.items[0].link.w > 100);
  assert.equal(m.missing, 1);
  assert.equal(m.items.length, 2, 'nur das Kapitel genannt: Platz in dessen Mitte');
});

test('Erzählt: frühe Ausreisser stauchen die Haupthandlung nicht', () => {
  assert.deepEqual(hauptZeitraum([1985, 1992, ...Array(40).fill(2022), ...Array(20).fill(2023)]), { from: 2022, to: 2023 });
  const breit = [...Array(50)].map((_, i) => 1958 + i);
  assert.deepEqual(hauptZeitraum(breit), { from: 1958, to: 2007 });
  assert.equal(hauptZeitraum([]), null);
  const list = [ev(1985, { page_ids: [1] }), ...[...Array(20)].map(() => ev(2022, { page_ids: [3], datum_month: 8 })), ev(null, { page_ids: [2] })];
  const m = buildErzaehlt(list, PAGES, { viewPx: 800 });
  assert.deepEqual(m.labels.filter(l => ['before', 'after', 'none'].includes(l.kind)).map(l => [l.kind, l.value]), [['before', 2022], ['none', null]]);
  assert.ok(cy(m, 0) < cy(m, 21));
});

test('Erzählt: nur das Jahr bekannt → Balken über das ganze Jahr', () => {
  const m = buildErzaehlt([ev(2022, { page_ids: [1] }), ev(2022, { page_ids: [1], datum_month: 8 })], PAGES, { viewPx: 800 });
  assert.ok(m.items[0].bars[0].h > 100);
  assert.equal(m.items[1].bars.length, 0);
});

test('Leere Liste, nur Undatiertes: beide Ansichten rechnen ohne Fehler', () => {
  for (const list of [[], [ev(null, { page_ids: [1] })]]) {
    for (const m of [buildSpuren(list), buildErzaehlt(list, PAGES), buildErzaehlt(list, [])]) {
      for (const v of [m.width, m.height, ...m.items.flatMap(i => i.dots.flatMap(d => [d.x, d.y]))]) assert.ok(Number.isFinite(v), String(v));
    }
  }
});

test('Farbgruppen: jede Kategorie hat eine Gruppe, Weltgeschehen eine eigene', () => {
  for (const subtyp of Object.keys(SUBTYP_ICON)) assert.ok(EVENT_GRUPPEN.includes(eventGruppe({ subtyp })), subtyp);
  assert.equal(eventGruppe({ typ: 'extern', subtyp: 'sonstiges' }), 'welt');
  assert.equal(eventGruppe({ subtyp: 'extern_krieg' }), 'welt');
  assert.equal(eventGruppe({}), 'uebrig');
});

test('Erzählt: Kapitel ohne Umfang bleibt, wenn ein Ereignis nur dieses Kapitel nennt', () => {
  const pages = [{ id: 1, chapterId: 7, chars: 1000 }, { id: 2, chapterId: 8, chars: 0 }, { id: 3, chapterId: 9, chars: 0 }];
  const m = buildErzaehlt([ev(1999, { chapter_ids: [8] })], pages, { viewPx: 600 });
  assert.equal(m.missing, 0);
  assert.deepEqual(m.bands.map(b => b.chapterId), [7, 8]);
});

function assertNoDotOverlap(m, minGap = 24) {
  const dots = m.items.flatMap(i => i.dots);
  for (const item of [...m.grid, ...m.labels]) {
    assert.ok(item.y >= 0 && item.y <= m.height, `Label/Grid im Track: ${item.y}`);
  }
  for (let i = 0; i < dots.length; i++) {
    const a = dots[i];
    assert.ok(a.x >= 0 && a.x <= m.width, `x im Track: ${a.x}`);
    assert.ok(a.y >= 0 && a.y <= m.height, `y im Track: ${a.y}`);
    for (let j = i + 1; j < dots.length; j++) {
      const b = dots[j];
      assert.ok(Math.abs(a.x - b.x) >= minGap || Math.abs(a.y - b.y) >= minGap,
        `Punkte überdecken sich: (${a.x},${a.y}) und (${b.x},${b.y})`);
    }
  }
}

test('Dichte Figurenspuren: jeder Punkt bleibt überlappungsfrei und innerhalb der Spur', () => {
  const list = [...Array(400)].map((_, i) => ev(1999, {
    datum_month: (i % 12) + 1, figuren: fig('Anna', 'Ben'),
  }));
  const m = buildSpuren(list, { viewPx: 800 });
  assert.equal(m.items.length, 400);
  assertNoDotOverlap(m);
});

test('Dichtes Erzählt: Punkte aus derselben und aus Nachbarstellen bleiben überlappungsfrei', () => {
  const pages = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, chapterId: 1, label: 'K', num: '1', chars: 1000 }));
  const list = [...Array(400)].map((_, i) => ev(1999, { datum_month: (i % 12) + 1, page_ids: [1] }));
  const m = buildErzaehlt(list, pages, { viewPx: 560 });
  assert.equal(m.items.length, 400);
  assertNoDotOverlap(m);
});

test('Spuren: Zoom bewegt auch bei wenigen Ereignissen die Punkte und verliert die Ränder nicht', () => {
  const list = [ev(1999), ev(2000)];
  const z1 = buildSpuren(list, { viewPx: 800, zoom: 1 });
  const z2 = buildSpuren(list, { viewPx: 800, zoom: 2 });
  assert.notDeepEqual(z2.items.map(i => i.dots[0].x), z1.items.map(i => i.dots[0].x));
  assert.ok(z2.items[0].dots[0].x >= 4.5 && z2.items.at(-1).dots[0].x <= z2.width - 4.5);
});

test('Spuren: erstes und letztes Kalenderjahr behalten ihre klickbare Beschriftung', () => {
  const list = [];
  let id = 0;
  for (let y = 1985; y <= 1991; y++) list.push(ev(y, { id: ++id }));
  for (let i = 0; i < 37; i++) list.push(ev(1999, { id: ++id }));
  for (let i = 0; i < 5; i++) list.push(ev(2000, { id: ++id }));
  for (let i = 0; i < 5; i++) list.push(ev(2005, { id: ++id }));
  list.push(ev(null, { id: ++id }));
  const years = buildSpuren(list, { viewPx: 476 }).bands.filter(b => b.kind === 'year');
  assert.equal(years[0].showLabel, true, String(years[0].value));
  assert.equal(years.at(-1).showLabel, true, String(years.at(-1).value));
});

test('Jahreszeit-Wortlaut: Neujahr ist Januar, fall ist Herbst', () => {
  const newYear = zeitGruppen([
    ev(1999, { datum_label: 'Neujahr 1999' }),
    ev(1999, { datum_month: 1 }),
  ])[0];
  assert.deepEqual(newYear.ids, [0, 1]);
  const fall = zeitGruppen([
    ev(1999, { datum_label: 'Fall 1999' }),
    ev(1999, { datum_month: 8 }),
  ])[0];
  assert.deepEqual(fall.ids, [1, 0]);
});

test('Erzählt: Achse über v. Chr. zeigt kein Jahr 0 an', () => {
  const m = buildErzaehlt([ev(-1, { page_ids: [1] }), ev(1, { page_ids: [1] })], PAGES);
  assert.ok(!m.labels.some(l => l.value === 0));
});

test('Erzählt: volle Zeitachse löst die Ausreisser-Sammelzeilen auf und nennt deren Zahl', () => {
  const years = [1970, 1971, 1972, 1973, 1974];
  const list = [
    ...years.map((y, i) => ev(y, { page_ids: [1], datum_month: i + 1 })),
    ...Array.from({ length: 95 }, () => ev(2020, { page_ids: [3], datum_month: 8 })),
  ];
  const compact = buildErzaehlt(list, PAGES, { viewPx: 800 });
  assert.ok(compact.labels.some(l => l.kind === 'before'));
  const full = buildErzaehlt(list, PAGES, { viewPx: 800, fullRange: true });
  assert.equal(full.ausreisser, compact.ausreisser);
  assert.equal(full.ausreisser, 5);
  assert.ok(!full.labels.some(l => l.kind === 'before' || l.kind === 'after'));
  assert.equal(new Set(full.items.slice(0, 5).map(i => i.dots[0].y)).size, 5);
});

test('Nur das Jahr bekannt ist in beiden Modellen als geschätzte Platzierung markiert', () => {
  const onlyYear = [ev(2022, { page_ids: [1], figuren: fig('A') })];
  assert.equal(buildSpuren(onlyYear).items[0].estimated, true);
  assert.equal(buildErzaehlt(onlyYear, PAGES).items[0].estimated, true);
  const withMonth = [{ ...onlyYear[0], datum_month: 8 }];
  assert.equal(buildSpuren(withMonth).items[0].estimated, false);
  assert.equal(buildErzaehlt(withMonth, PAGES).items[0].estimated, false);
});

test('Spuren: Jahreslabel eines breiten Bands steht am Bandanfang im sichtbaren Bereich', () => {
  const m = buildSpuren([...Array(400)].map(() => ev(1999)), { viewPx: 800 });
  const band = m.bands.find(b => b.kind === 'year' && b.value === 1999);
  assert.equal(band.showLabel, true);
  assert.ok(band.x + band.labelX < 200, `Labelposition ${band.x + band.labelX}`);
});

test('Erzählt: kurze Zeitspanne beschriftet die Monate an ihren Punktzeilen', () => {
  const list = Array.from({ length: 12 }, (_, i) => ev(1999, { datum_month: i + 1, page_ids: [1] }));
  const m = buildErzaehlt(list, PAGES);
  const months = m.labels.filter(l => l.kind === 'month');
  assert.equal(months.length, 12);
  assert.deepEqual(months.map(l => l.value), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  for (const l of months) {
    const item = m.items.find(i => i.id === l.value - 1);
    assert.ok(Math.abs(l.y - item.dots[0].y) < 0.01, `Monat ${l.value}: Label ${l.y}, Punkt ${item.dots[0].y}`);
  }
});

test('Erzählt: Zoomstufe 1 zeigt das ganze Buch, jede Stufe wird entsprechend breiter', () => {
  const pages = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, chapterId: Math.floor(i / 10), chars: 1000 + (i % 7) * 900 }));
  const list = Array.from({ length: 300 }, (_, i) => ev(1999 + (i % 3), { page_ids: [1 + (i * 7) % 60], datum_month: i % 4 ? 1 + (i % 12) : null }));
  for (const zoom of [1, 2, 4]) {
    const m = buildErzaehlt(list, pages, { viewPx: 1000, zoom });
    assert.equal(m.width, 1000 * zoom);
    assert.ok(Math.abs(m.bands.reduce((s, b) => s + b.w, 0) - m.width) < 0.01, 'Kapitel füllen die Breite');
  }
});

test('Erzählt: Punkte eines Abschnitts bleiben bei ihrem Abschnitt', () => {
  const pages = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, chapterId: i, chars: 1000 }));
  const list = Array.from({ length: 12 }, () => ev(1999, { page_ids: [5], datum_month: 3 }));
  const m = buildErzaehlt(list, pages, { viewPx: 1000 });
  for (const it of m.items) assert.ok(it.dots[0].x >= 400 && it.dots[0].x <= 500, `x ${it.dots[0].x}`);
});
