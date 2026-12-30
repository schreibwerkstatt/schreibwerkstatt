// Zoomstufen des Zeitbands: welche Stufen es gibt, Wochen-Skala, Ausschnitt.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { buildBandModel, buildTimelineItems } = await import('../../public/js/cards/ereignisse-card.js');
const { zoomStages, zoomIndex, bandWindow } = await import('../../public/js/cards/ereignisse/band-zoom.js');
const ev = (y, m = null, d = null, x = {}) => ({ datum_year: y, datum_month: m, datum_day: d, subtyp: 'reise', ereignis: 'E', ...x });
const stages = (evs, view = 800) => zoomStages(buildTimelineItems(evs), view);
const units = (s) => [...new Set(s.map(x => x.unit))];
const week = (evs, width = 800) => buildBandModel(evs, width, { unit: 'week', viewPx: 800 });

test('Stufen: Jahre → Monate → Wochen, immer breiter, genau eine Grundstellung', () => {
  const s = stages([ev(1960, 3, 2), ev(1990), ev(2010, 7)]);
  assert.deepEqual(units(s), ['year', 'month', 'week']);
  assert.equal(s.filter(x => x.auto).length, 1);
  assert.ok(s[0].auto);
  for (let i = 1; i < s.length; i++) assert.ok(s[i].width > s[i - 1].width);
});

test('Stufen: nur, was die Daten hergeben', () => {
  assert.deepEqual(units(stages([ev(1960), ev(2010)])), ['year']);
  assert.deepEqual(units(stages([ev(1960, 5), ev(2010)])), ['year', 'month']);
  assert.equal(stages([ev(1999), ev(1999)]).length, 1, 'ein Jahr ohne Monate: nichts zu zoomen');
  assert.deepEqual(stages([]), []);
});

test('Stufen: ein Sommer beginnt bei Monaten und geht zu Wochen, auch wenn sie ins Band passen', () => {
  const s = stages([ev(2005, 7, 3), ev(2005, 8, 20)]);
  assert.deepEqual(s.map(x => [x.unit, x.auto]), [['month', true], ['week', false]]);
});

test('Stufen: über wenige Jahre geht es von Monaten auch hinaus zu Jahren', () => {
  const s = stages([ev(2003, 7), ev(2005, 8)]);
  assert.deepEqual([s[0].unit, s[0].auto], ['year', false]);
  assert.ok(s[1].auto && s[1].unit === 'month');
});

test('zoomIndex: null = Grundstellung, verschwundene Sprosse → nächste', () => {
  const all = stages([ev(1960, 3, 2), ev(2010, 7)]);
  assert.equal(zoomIndex(all, null), 0);
  all.forEach((s, i) => assert.equal(zoomIndex(all, s.auto ? null : s.rung), i));
  const summer = stages([ev(2005, 7, 3), ev(2005, 8, 20)]);
  assert.equal(summer[zoomIndex(summer, 7)].unit, 'week');
  assert.equal(zoomIndex([], 3), -1);
});

test('Wochen: gleiche Kalenderwoche = eine Säule, über den Jahreswechsel', () => {
  // Mo 27.12.2004 – So 2.1.2005; der 3.1. beginnt die nächste Woche.
  const x = week([ev(2004, 12, 27), ev(2005, 1, 2), ev(2005, 1, 3)]).xById;
  assert.equal(x.get(0), x.get(1));
  assert.ok(x.get(2) > x.get(1));
});

test('Wochen: nur jahr- und monatsgenaue Ereignisse stehen vor den Wochen ihres Monats', () => {
  const x = week([ev(2004, 12, 20), ev(2005), ev(2005, 1), ev(2005, 1, 3), ev(2005, 1, 31), ev(2005, 2), ev(2005, 2, 7)]).xById;
  const xs = [0, 1, 2, 3, 4, 5, 6].map(i => x.get(i));
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] > xs[i - 1], `Ereignis ${i}`);
});

test('Wochen: jede Säule steht auf ihrem Strich, auch vor 1970 und im Mittelalter', () => {
  for (const y of [1291, 1912, 2005]) {
    const m = week([ev(y), ev(y, 8), ev(y, 8, 1), ev(y, 11, 30)], 4000);
    const ticks = m.ticks(0, 100);
    for (const px of m.xById.values()) assert.ok(ticks.some(t => Math.abs(t.x - px) < 1e-6), `${y}: ${px}`);
    assert.ok(ticks.some(t => t.month === 8 && t.day == null && t.withYear));
    const keys = ticks.map(t => `${t.year}-${t.month}-${t.day}`);
    assert.equal(new Set(keys).size, keys.length);
  }
});

test('Ausschnitt: über Jahrhunderte entstehen nur die Striche in Sicht', () => {
  const evs = [ev(1291, 8, 1), ev(2005, 7, 4)];
  const s = stages(evs).at(-1);
  const m = buildBandModel(evs, s.width, { unit: s.unit, viewPx: 800 });
  const span = 800 / s.width * 100;
  const end = bandWindow(m, 100 - span, 100);
  assert.equal(end.markers.length, 1);
  assert.ok(end.ticks.length > 5 && end.ticks.length < 40, String(end.ticks.length));
  assert.ok(end.ticks.every(t => t.x >= 100 - 2 * span));
});

test('kein Ereignis fällt auf einer Stufe weg; «+N» einer Woche nennt Tage', () => {
  const evs = Array.from({ length: 30 }, (_, i) => ev(2005, 7, 4 + (i % 3)));
  evs.push(ev(2005, 9, 1));
  for (const s of stages(evs)) {
    const m = s.auto ? buildBandModel(evs, 800) : buildBandModel(evs, s.width, { unit: s.unit, viewPx: 800 });
    assert.equal(m.markers.reduce((n, k) => n + (k.kind === 'more' ? k.count : 1), 0), 31);
  }
  const more = week(evs).markers.find(k => k.kind === 'more');
  assert.deepEqual([more.from, more.to], [{ year: 2005, month: 7, day: 4 }, { year: 2005, month: 7, day: 6 }]);
});
