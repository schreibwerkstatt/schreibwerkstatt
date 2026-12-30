// Ereignisse-Karte: Jahres-Filter aus einer Jahreszahl der Zeitgrafik,
// KI-Platzhalter im Datum, aus dem Alter abgeleitete Jahre und der Figuren-Fallback
// ohne ausgemusterte Figuren.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { applyEreignisseFilters, normalizeEvents } = await import('../../public/js/cards/ereignisse-card.js');
const { formatEventDateParts, isPlaceholderLabel } = await import('../../public/js/cards/ereignisse/date.js');

const t = (k, p) => (p ? `${k}:${JSON.stringify(p)}` : k);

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
