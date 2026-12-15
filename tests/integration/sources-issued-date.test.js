'use strict';
// Integration: Erscheinungsdatum + Zeitungsartikel am echten /sources-Router.
// Geprueft wird der Schreibpfad (db/sources/shared.js ueber lib/issued-date.js):
// Eingabe wird ISO, das Jahr folgt dem Datum auch beim PUT, Unlesbares ist ein
// 400 statt eines still verworfenen Felds, und `newspaper` passiert den CHECK
// der Migration 294.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx;
let db;
let srv;
const USER = 'autor@test.dev';

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: USER, mount: (app) => {
    app.use('/sources', require('../../routes/sources'));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

test.beforeEach(() => {
  for (const t of ['source_citations', 'book_source_links', 'sources', 'book_access', 'books']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  seedBook({ id: 9601, name: 'B', user: USER });
});

test('POST: Zeitungsartikel, Datum in Schweizer Schreibweise → ISO, Jahr abgeleitet', async () => {
  const { status, json } = await srv.api('POST', '/sources', {
    book_id: 9601, csl_type: 'newspaper', title: 'Die Stadt wächst',
    container_title: 'NZZ', issued_date: '12.3.2024', year: '1999',
  });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.csl_type, 'newspaper');
  assert.equal(json.issued_date, '2024-03-12');
  assert.equal(json.year, '2024');          // Datum fuehrt, Jahr folgt
});

test('PUT: nur das Jahr geaendert — das gesetzte Datum gewinnt weiter', async () => {
  const { json: src } = await srv.api('POST', '/sources', {
    book_id: 9601, csl_type: 'newspaper', title: 'T', issued_date: '2024-03-12',
  });
  const { json } = await srv.api('PUT', `/sources/${src.id}`, { year: '2020' });
  assert.equal(json.year, '2024');
  const { json: cleared } = await srv.api('PUT', `/sources/${src.id}`, { issued_date: null, year: '2020' });
  assert.equal(cleared.issued_date, null);
  assert.equal(cleared.year, '2020');
});

test('Unlesbares Datum → 400 INVALID_VALUE, nichts angelegt', async () => {
  const { status, json } = await srv.api('POST', '/sources', {
    book_id: 9601, csl_type: 'newspaper', title: 'T', issued_date: 'irgendwann im Frühling',
  });
  assert.equal(status, 400);
  assert.equal(json.error_code, 'INVALID_VALUE');
  assert.equal(json.params.field, 'issued_date');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sources').get().n, 0);
});
