// Zeitband eines Buchs, das in wenigen Jahren spielt: eine Säule je Monat statt
// einer einzigen Jahressäule. Dazu: verwaiste Filterwerte wirken nicht.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { buildBandModel } = await import('../../public/js/cards/ereignisse-card.js');
const ev = (y, m, x = {}) => ({ datum_year: y, datum_month: m, subtyp: 'reise', ereignis: 'E', ...x });
const many = (n, y, m) => Array.from({ length: n }, () => ev(y, m));

test('ein Jahr mit Monaten → Säule je Monat, jahrgenaue in eigener Säule davor', () => {
  const m = buildBandModel([...many(2, 2005, null), ...many(3, 2005, 7), ...many(4, 2005, 8)], 800);
  const xs = [...new Set(m.markers.map(k => k.x.toFixed(3)))].map(Number).sort((a, b) => a - b);
  assert.equal(xs.length, 3);
  const xOf = (id) => m.markers.find(k => k.id === id).x;
  assert.ok(xOf(0) < xOf(2) && xOf(2) < xOf(5));
  for (const x of xs) assert.ok(m.ticks.some(t => Math.abs(t.x - x) < 0.001), 'Säule hat ihren Tick');
  assert.ok(m.ticks.some(t => t.year === 2005 && t.month == null));
  assert.ok(m.ticks.some(t => t.month === 7) && m.ticks.some(t => t.month === 8));
});

test('«+N» im Monatsband trägt seinen Monat', () => {
  const m = buildBandModel([...many(20, 2005, 1), ...many(20, 2005, 12)], 800);
  const more = m.markers.filter(k => k.kind === 'more').sort((a, b) => a.x - b.x);
  assert.deepEqual(more.map(k => [k.from, k.to]), [
    [{ year: 2005, month: 1 }, { year: 2005, month: 1 }],
    [{ year: 2005, month: 12 }, { year: 2005, month: 12 }],
  ]);
  const count = m.markers.reduce((s, k) => s + (k.kind === 'more' ? k.count : 1), 0);
  assert.equal(count, 40, 'kein Ereignis fällt weg');
});

test('über den Jahreswechsel: erster Monats-Tick nennt sein Jahr, das neue Jahr hat einen Tick', () => {
  const m = buildBandModel([ev(2022, 11), ev(2022, 12), ev(2023, 2)], 800);
  assert.deepEqual(m.ticks.map(t => [t.year, t.month, !!t.withYear]), [
    [2022, 11, true], [2022, 12, false], [2023, null, false], [2023, 1, false], [2023, 2, false],
  ]);
});

test('Jahresband bleibt: viele Jahre, kaum Monate, nur ein Monat', () => {
  const yearly = (evs) => buildBandModel(evs, 800).ticks.every(t => t.month === undefined);
  assert.ok(yearly([ev(1960, 1), ev(1990, 5), ev(2010, 7)]));
  assert.ok(yearly([...many(20, 2005, null), ev(2005, 3), ev(2005, 4)]));
  assert.ok(yearly(many(5, 2005, 7)));
});

test('schmales Band: Monate nur, solange die Säulen nebeneinander Platz haben', () => {
  const evs = [ev(2003, 1), ev(2004, 6), ev(2005, 12)];
  assert.ok(buildBandModel(evs, 900).ticks.some(t => t.month));
  assert.ok(!buildBandModel(evs, 320).ticks.some(t => t.month));
});

test('Spanne im Monatsband reicht vom Start- zum Endmonat', () => {
  const m = buildBandModel([ev(2005, 2, { datum_ende_year: 2005, datum_ende_month: 6 }), ev(2005, 1), ev(2005, 9)], 800);
  const r = m.markers.find(k => k.isRange);
  const step = 100 / 9;
  assert.ok(Math.abs(r.widthPct - 4 * step) < 0.01);
});
