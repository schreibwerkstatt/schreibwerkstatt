// KI-Verortung in der Geo-Karte (public/js/book/orte-map-edit.js): lädt der Katalog
// während des Jobs neu und die loc_ids sind neu vergeben, gehört der Treffer der Zeile
// (row_id), für die gefragt wurde — docs/geocode.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orteMapEditMethods } from '../../public/js/book/orte-map-edit.js';

// Der Poller fragt alle 2 s; hier sofort.
const realInterval = globalThis.setInterval;
globalThis.setInterval = (fn) => realInterval(fn, 2);

const O = (id, row_id, name, x = {}) => ({ id, row_id, name, lat: null, lng: null, ...x });

function setup(orte, results, onPost) {
  const catalog = { orte };
  const store = (n) => ({ nav: { selectedBookId: 7 }, catalog }[n]);
  globalThis.Alpine = { store };
  globalThis.window = { Alpine: globalThis.Alpine, __app: { $store: { catalog }, t: (k) => k } };
  const sent = [];
  globalThis.fetch = async (url, opts) => {
    if (String(url).endsWith('/jobs/geocode-resolve')) { sent.push(JSON.parse(opts.body)); onPost?.(catalog); }
    const body = opts?.method === 'POST' ? { jobId: 'j1' } : { status: 'done', result: { results } };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const card = { ...orteMapEditMethods, _geoRev: 0, geocodingId: null, geocodingAll: false, _geoUndoStack: [], _geoRedoStack: [],
    viewMode: 'list', setOrteMapStatus(m) { this.status = m; }, unlocatedOrte: () => catalog.orte.filter(o => o.lat == null) };
  return { card, catalog, sent };
}
const TREFFER = { id: 'ort_1', row_id: 10, lat: 46.95, lng: 7.45, ort: 'Bern', land: 'ch' };

test('Treffer landet nach einer Umnummerierung bei derselben Zeile, Verlauf mit neuer Kennung', async () => {
  const { card, catalog, sent } = setup([O('ort_1', 10, 'Bundesplatz'), O('ort_2', 20, 'Badi')], [TREFFER],
    (c) => { c.orte = [O('ort_1', 20, 'Badi'), O('ort_2', 10, 'Bundesplatz')]; });
  await card.geocodeOrt(catalog.orte[0]);
  assert.equal(sent[0].items[0].row_id, 10);
  assert.equal(catalog.orte[0].lat, null, 'Badi bleibt unverortet');
  assert.equal(catalog.orte[1].lat, 46.95);
  assert.deepEqual(card._geoUndoStack.map(s => s.map(x => x.id)), [['ort_2']]);
  assert.equal(card.status, 'orte.map.geocoded');
});

test('Katalog kam schon mit dem Treffer zurück: zählt als gefunden, nicht als «kein Treffer»', async () => {
  const { card, catalog } = setup([O('ort_1', 10, 'Bundesplatz')], [TREFFER],
    (c) => { c.orte = [O('ort_1', 10, 'Bundesplatz', { lat: 46.95, lng: 7.45 })]; });
  await card.geocodeAllUnlocated();
  assert.equal(card._geoUndoStack.length, 1);
  assert.equal(card._geoUndoStack[0][0].lat, null, 'Rückgängig führt auf «unverortet»');
  assert.equal(catalog.orte[0].lat, 46.95);
});

test('andere Hand-Position im neuen Katalog bleibt stehen', async () => {
  const { card, catalog } = setup([O('ort_1', 10, 'Bundesplatz')], [TREFFER],
    (c) => { c.orte = [O('ort_1', 10, 'Bundesplatz', { lat: 1, lng: 2 })]; });
  await card.geocodeOrt(catalog.orte[0]);
  assert.equal(card.status, 'orte.map.unresolved', 'Job lief durch');
  assert.equal(catalog.orte[0].lat, 1);
  assert.equal(card._geoUndoStack.length, 0);
});
