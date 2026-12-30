'use strict';
// Verortungs-Job gegen einen gleichzeitigen Analyse-Lauf (docs/geocode.md): der vergibt
// die loc_ids neu, die Zeile (locations.id) bleibt. Der Job muss Resolve-Cache und
// Position auf die Zeile schreiben, für die er gefragt wurde.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const USER = 'autor@test.dev';
const POS = { Bern: { lat: 46.95, lng: 7.45 }, Olten: { lat: 47.35, lng: 7.9 } };
let ctx, db, dbSchema, shared, srv, seq = 0, onLookup = null;

test.before(async () => {
  ctx = bootstrap();
  dbSchema = ctx.dbSchema;
  db = dbSchema.db;
  // Vor dem Job-Modul: es nimmt sich die Funktion beim Laden.
  require('../../lib/geocode').geocodeAnchored = async (ort) => {
    onLookup?.(ort);
    return POS[ort] ? [{ ...POS[ort], displayName: ort }] : [];
  };
  const { geocodeRouter } = require('../../routes/jobs/geocode');
  shared = require('../../routes/jobs/shared');
  srv = await startApp({ user: USER, mount: (app) => app.use('/jobs', geocodeRouter) });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });
test.beforeEach(() => { ctx.mockAi.reset(); onLookup = null; });

const zeile = (book, name) => db.prepare('SELECT * FROM locations WHERE book_id = ? AND name = ?').get(book, name);
const lauf = (book, ...namen) =>
  dbSchema.saveOrteToDb(book, namen.map((name, i) => ({ id: `ort_${i + 1}`, name })), USER, {}, {});

// «Bundesplatz» = ort_1, «Badi» = ort_2; `tauschen` nummeriert um, wie ein Volllauf.
function katalog() {
  const { bookId } = seedBook({ id: 9700 + (++seq), user: USER, now: '2026-01-01T00:00:00.000Z' });
  lauf(bookId, 'Bundesplatz', 'Badi');
  return bookId;
}
const tauschen = (book) => {
  lauf(book, 'Badi', 'Bundesplatz');
  assert.equal(zeile(book, 'Badi').loc_id, 'ort_1', 'Vorbedingung: umnummeriert');
};
// Die KI kennt nur die Kennung aus dem Prompt («- id=…: Bundesplatz»).
const kiSagt = (vorher) => ctx.mockAi.on({ schemaHas: 'orte' }, ({ prompt }) => {
  vorher?.();
  return { orte: [{ id: /id=(\S+): Bundesplatz/.exec(prompt)[1], ort: 'Bern', land: 'ch' }] };
});

async function verorten(book, items) {
  const r = await srv.api('POST', '/jobs/geocode-resolve', { book_id: book, items });
  assert.equal(r.status, 200, r.text);
  const job = await waitForJob(shared, r.json.jobId);
  assert.equal(job.status, 'done', job.error);
  return job.result.results;
}
function pruefe(book) {
  const platz = zeile(book, 'Bundesplatz');
  const badi = zeile(book, 'Badi');
  assert.deepEqual([platz.lat, platz.geo_query], [POS.Bern.lat, 'Bern']);
  assert.deepEqual([badi.lat, badi.geo_query], [null, null], 'der andere Ort bleibt unberührt');
}

test('Umnummerierung während des KI-Aufrufs: Cache und Position beim gefragten Ort', async () => {
  const book = katalog();
  const id = zeile(book, 'Bundesplatz').id;
  kiSagt(() => tauschen(book));
  const [r] = await verorten(book, [{ id: 'ort_1', row_id: id, name: 'Bundesplatz' }]);
  pruefe(book);
  assert.equal(r.row_id, id);
  assert.equal(r.skipped, undefined);
});

test('Umnummerierung während des Geocodens, Anfrage ohne row_id', async () => {
  const book = katalog();
  kiSagt();
  onLookup = () => { onLookup = null; tauschen(book); };
  await verorten(book, [{ id: 'ort_1', name: 'Bundesplatz' }]);
  pruefe(book);
});

test('Karte mit altem Katalog: die Zeilen-ID gilt, nicht die inzwischen vergebene Kennung', async () => {
  const book = katalog();
  const id = zeile(book, 'Bundesplatz').id;
  tauschen(book);
  kiSagt();
  await verorten(book, [{ id: 'ort_1', row_id: id, name: 'Bundesplatz' }]);
  pruefe(book);
});

test('Zeile eines anderen Buchs → nicht angenommen; ungültige row_id → 400', async () => {
  const book = katalog();
  const fremd = zeile(katalog(), 'Bundesplatz').id;
  const post = (row_id) => srv.api('POST', '/jobs/geocode-resolve', { book_id: book, items: [{ id: 'ort_1', row_id, name: 'Bundesplatz' }] });
  const a = await post(fremd);
  assert.deepEqual([a.status, a.json.error_code], [404, 'NOT_FOUND']);
  const b = await post('x');
  assert.deepEqual([b.status, b.json.error_code], [400, 'INVALID_VALUE']);
});

test('Ort während des Laufs gelöscht: übersprungen, der Rest wird verortet', async () => {
  const book = katalog();
  const [platz, badi] = ['Bundesplatz', 'Badi'].map(n => zeile(book, n).id);
  ctx.mockAi.on({ schemaHas: 'orte' }, ({ prompt }) => {
    db.prepare('DELETE FROM locations WHERE id = ?').run(badi);
    const id = (n) => new RegExp(`id=(\\S+): ${n}`).exec(prompt)[1];
    return { orte: [{ id: id('Bundesplatz'), ort: 'Bern', land: 'ch' }, { id: id('Badi'), ort: 'Olten', land: 'ch' }] };
  });
  const res = await verorten(book, [{ id: 'ort_1', row_id: platz, name: 'Bundesplatz' }, { id: 'ort_2', row_id: badi, name: 'Badi' }]);
  assert.equal(zeile(book, 'Bundesplatz').lat, POS.Bern.lat);
  assert.deepEqual(res.map(r => !!r.skipped), [false, true]);
});
