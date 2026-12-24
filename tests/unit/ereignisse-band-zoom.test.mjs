// Ereignisse-Karte: Spuren-Deckel des Jahres-Bands, Jahres-Zoom aus „+N"-Markern,
// KI-Platzhalter im Datum, aus dem Alter abgeleitete Jahre und der Figuren-Fallback
// ohne ausgemusterte Figuren.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { buildBandModel, applyEreignisseFilters, normalizeEvents } = await import('../../public/js/cards/ereignisse-card.js');
const { formatEventDateParts, isPlaceholderLabel } = await import('../../public/js/cards/ereignisse/date.js');

const t = (k, p) => (p ? `${k}:${JSON.stringify(p)}` : k);

test('Band: viele gleichzeitige Spannen — kein Marker über den gezeichneten Spuren', () => {
  const evs = [];
  for (let i = 0; i < 14; i++) evs.push({ datum_year: 1980 + i, datum_ende_year: 2010, subtyp: 'liebe', ereignis: 'S' + i });
  for (let i = 0; i < 3; i++) evs.push({ datum_year: 1995, subtyp: 'geburt', ereignis: 'P' + i });
  evs.push({ datum_year: 2000, subtyp: 'tod', ereignis: 'Q' });
  const m = buildBandModel(evs, 800);
  for (const x of m.markers) assert.ok(x.lane < m.lanes, `Marker ${x.kind}/${x.id} auf Spur ${x.lane} ≥ ${m.lanes}`);
  // Spannen belegen höchstens ein Drittel: die drei Punkte von 1995 bleiben einzeln.
  const p1995 = m.markers.filter(x => !x.isRange && x.kind === 'event' && x.id >= 14 && x.id <= 16);
  assert.equal(p1995.length, 3);
  assert.ok(m.markers.filter(x => x.isRange).every(x => x.lane < 4));
});

test('Band: „+N"-Marker tragen ihre Jahre, gemergte die vereinigte Spanne', () => {
  const evs = [];
  for (const y of [1996, 1997, 1998]) for (let i = 0; i < 15; i++) evs.push({ datum_year: y, subtyp: 'wendepunkt', ereignis: `${y}-${i}` });
  evs.push({ datum_year: 1950, subtyp: 'geburt', ereignis: 'früh' });
  const unmerged = buildBandModel(evs, 0).markers.filter(x => x.kind === 'more');
  assert.deepEqual(unmerged.map(x => [x.yearFrom, x.yearTo]).sort(), [[1996, 1996], [1997, 1997], [1998, 1998]]);
  const merged = buildBandModel(evs, 300).markers.filter(x => x.kind === 'more');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].yearFrom, 1996);
  assert.equal(merged[0].yearTo, 1998);
  assert.equal(merged[0].count, unmerged.reduce((s, x) => s + x.count, 0));
});

const EVENTS = normalizeEvents([
  { id: 1, ereignis: 'A', datum_year: 1990 },
  { id: 2, ereignis: 'B', datum_year: 1996 },
  { id: 3, ereignis: 'C', datum_year: 1985, datum_ende_year: 1997, subtyp: 'ausbildung' },
  { id: 4, ereignis: 'D' },
  { id: 5, ereignis: 'E', datum_year: 2003 },
]);

test('Jahres-Zoom: Jahr oder Spanne im Zeitraum, undatierte fallen weg', () => {
  const r = applyEreignisseFilters(EVENTS, { jahrVon: 1995, jahrBis: 2000 });
  assert.deepEqual(r.map(e => e.id), [2, 3]);
});

test('Jahres-Zoom: leer oder halb gesetzt → kein Filter; Strings aus dem localStorage gehen', () => {
  assert.equal(applyEreignisseFilters(EVENTS, { jahrVon: '', jahrBis: '' }).length, 5);
  assert.equal(applyEreignisseFilters(EVENTS, { jahrVon: 1995, jahrBis: '' }).length, 5);
  assert.deepEqual(applyEreignisseFilters(EVENTS, { jahrVon: '2003', jahrBis: '2003' }).map(e => e.id), [5]);
});

test('Datum: KI-Platzhalter wird zum Unbekannt-Text der UI-Sprache', () => {
  for (const l of ['unbekannt', 'Unknown', ' ? ', 'k. A.']) assert.ok(isPlaceholderLabel(l), l);
  for (const l of ['Später', 'Vor der Flucht', 'mit 13']) assert.ok(!isPlaceholderLabel(l), l);
  assert.equal(formatEventDateParts({ datum_label: 'unbekannt' }, t), 'events.unknownDate');
  assert.equal(formatEventDateParts({ datum_label: 'Vor der Flucht' }, t), 'Vor der Flucht');
});

test('Datum: aus dem Alter abgeleitet → «ca.»-Jahr mit der Angabe', () => {
  const s = formatEventDateParts({ datum_year: 1999, datum_unsicher: true, datum_aus_alter: true, datum_label: 'mit 13' }, t);
  assert.equal(s, 'events.fromAge:' + JSON.stringify({ date: 'events.circa:' + JSON.stringify({ date: '1999' }), label: 'mit 13' }));
});

test('Figuren-Fallback: ausgemusterte Figuren liefern keine Ereignisse', async () => {
  const { ereignisseMethods } = await import('../../public/js/book/ereignisse.js');
  const self = {
    $store: {
      catalog: {
        zeitstrahlServerLoaded: false,
        globalZeitstrahl: [],
        figuren: [
          { id: 'f1', name: 'Aktiv', lebensereignisse: [{ ereignis: 'bleibt', datum_year: 1990 }] },
          { id: 'f2', name: 'Weg', stale: 1, lebensereignisse: [{ ereignis: 'fällt weg', datum_year: 1991 }] },
        ],
      },
    },
  };
  ereignisseMethods._buildGlobalZeitstrahl.call(self);
  assert.deepEqual(self.$store.catalog.globalZeitstrahl.map(e => e.ereignis), ['bleibt']);
});

test('Band: nur ein Kalenderjahr (Jahres-Zoom) → Säule und Tick mittig', () => {
  const evs = [1, 2, 3].map(i => ({ datum_year: 1999, datum_month: i, subtyp: 'wendepunkt', ereignis: 'E' + i }));
  const m = buildBandModel(evs, 800);
  assert.ok(m.markers.every(x => x.x === 50));
  assert.deepEqual(m.ticks, [{ year: 1999, x: 50 }]);
});
