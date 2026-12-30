'use strict';
// Schauplätze: Vorbedingung «noch derselbe Ort» (row_id/expect_id), weitere Namen
// (location_aliases) in der Pflege und verwaiste Orte im Lektorat-Kontext —
// docs/schauplaetze.md.
//
// Ein Volllauf der Komplettanalyse vergibt die loc_ids neu; ein vorher geöffnetes
// Formular schriebe sonst auf einen anderen Ort.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const USER = 'autor@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';
let ctx, db, dbSchema, srv, seq = 0;

test.before(async () => {
  ctx = bootstrap();
  dbSchema = require('../../db/schema');
  db = dbSchema.db;
  srv = await startApp({ user: USER, mount: (app) => {
    app.use('/locations', require('../../routes/locations'));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

const newBook = () => seedBook({ id: 9800 + (++seq), user: USER, now: NOW }).bookId;
const row = (bookId, name) => db.prepare('SELECT * FROM locations WHERE book_id = ? AND name = ?').get(bookId, name);
const orte = async (book) => (await srv.api('GET', `/locations/${book}`)).json.orte;

// Haus = ort_1, Turm = ort_2; nach dem zweiten Lauf ist es umgekehrt.
async function renumbered() {
  const book = newBook();
  dbSchema.saveOrteToDb(book, [{ id: 'ort_1', name: 'Haus' }, { id: 'ort_2', name: 'Turm' }], USER, {}, {});
  const vorher = Object.fromEntries((await orte(book)).map(o => [o.name, o]));
  dbSchema.saveOrteToDb(book, [{ id: 'ort_1', name: 'Turm' }, { id: 'ort_2', name: 'Haus' }], USER, {}, {});
  assert.equal(row(book, 'Turm').loc_id, 'ort_1', 'Vorbedingung: der Lauf hat umnummeriert');
  return { book, vorher };
}

test('GET liefert row_id = locations.id', async () => {
  const { book, vorher } = await renumbered();
  assert.equal(vorher.Haus.row_id, row(book, 'Haus').id);
});

test('PATCH/restore/DELETE mit expect_id eines umnummerierten Orts → 409, nichts geschrieben', async () => {
  const { book, vorher } = await renumbered();
  const alt = vorher.Haus;
  const p = await srv.api('PATCH', `/locations/${book}/${alt.id}`, { beschreibung: 'Text zum Haus', expect_id: alt.row_id });
  assert.equal(p.status, 409);
  assert.equal(p.json.error_code, 'LOCATION_CHANGED');
  assert.equal(row(book, 'Turm').beschreibung, null);

  const r = await srv.api('POST', `/locations/${book}/${alt.id}/restore-analysis`, { expect_id: alt.row_id });
  assert.equal(r.json.error_code, 'LOCATION_CHANGED');

  db.prepare('UPDATE locations SET stale = 1 WHERE book_id = ?').run(book);
  const d = await srv.api('DELETE', `/locations/${book}/${alt.id}?expect_id=${alt.row_id}`);
  assert.equal(d.status, 409);
  assert.ok(row(book, 'Turm'), 'der andere Ort steht noch');
});

test('expect_id passt → geschrieben; ungültig → 400; fehlend → wie bisher', async () => {
  const { book } = await renumbered();
  const haus = (await orte(book)).find(o => o.name === 'Haus');
  assert.equal((await srv.api('PATCH', `/locations/${book}/${haus.id}`, { stimmung: 'kühl', expect_id: haus.row_id })).status, 200);
  assert.equal(row(book, 'Haus').stimmung, 'kühl');
  assert.equal((await srv.api('PATCH', `/locations/${book}/${haus.id}`, { stimmung: 'x', expect_id: 'nix' })).status, 400);
  assert.equal((await srv.api('PATCH', `/locations/${book}/${haus.id}`, { stimmung: 'warm' })).status, 200);
});

test('Elternort: expect_parent eines umnummerierten Orts → 409', async () => {
  const { book, vorher } = await renumbered();
  const neu = (await srv.api('POST', `/locations/${book}`, { name: 'Keller' })).json.id;
  const p = await srv.api('PATCH', `/locations/${book}/${neu}`, { parent: vorher.Haus.id, expect_parent: vorher.Haus.row_id });
  assert.equal(p.json.error_code, 'LOCATION_CHANGED');
  const c = await srv.api('POST', `/locations/${book}`, { name: 'Dach', parent: vorher.Haus.id, expect_parent: vorher.Haus.row_id });
  assert.equal(c.status, 409);
  assert.equal(row(book, 'Dach'), undefined);
});

test('Koordinaten: ein verschobener Ort im Stapel → 409, keiner geschrieben', async () => {
  const { book, vorher } = await renumbered();
  const man = (await srv.api('POST', `/locations/${book}`, { name: 'Keller' })).json.id;
  const r = await srv.api('PATCH', `/locations/${book}/coords`, { patches: [
    { id: man, lat: 1, lng: 2, expect_id: row(book, 'Keller').id },
    { id: vorher.Haus.id, lat: 47, lng: 8, expect_id: vorher.Haus.row_id },
  ] });
  assert.equal(r.status, 409);
  assert.equal(r.json.error_code, 'LOCATION_CHANGED');
  assert.equal(row(book, 'Turm').lat, null);
  assert.equal(row(book, 'Keller').lat, null);
});

test('Merge: verschobene Quelle oder verschobenes Ziel → 409', async () => {
  const { book, vorher } = await renumbered();
  const body = { source: vorher.Haus.id, target: vorher.Turm.id };
  for (const x of [{ expect_source: vorher.Haus.row_id }, { expect_target: vorher.Turm.row_id }]) {
    const r = await srv.api('POST', `/locations/${book}/merge`, { ...body, ...x });
    assert.equal(r.status, 409);
    assert.equal(r.json.error_code, 'LOCATION_CHANGED');
  }
  assert.ok(row(book, 'Haus') && row(book, 'Turm'));
});

// ── Weitere Namen ───────────────────────────────────────────────────────────

test('Weitere Namen: setzen, ersetzen, leeren — ohne Feld-Schutz', async () => {
  const book = newBook();
  dbSchema.saveOrteToDb(book, [{ id: 'ort_1', name: 'Burg Falkenstein' }], USER, {}, {});
  const p = await srv.api('PATCH', `/locations/${book}/ort_1`, { aliases: ['Die Feste', ' die  feste ', 'burg falkenstein', 'Altes Gemäuer'] });
  assert.equal(p.status, 200);
  assert.equal(p.json.changed, true);
  let o = (await orte(book))[0];
  assert.deepEqual(o.aliases, ['Die Feste', 'Altes Gemäuer'], 'Dubletten und der eigene Name fallen weg');
  assert.deepEqual(o.manual_fields, []);

  assert.equal((await srv.api('PATCH', `/locations/${book}/ort_1`, { aliases: ['Die Feste', 'Altes Gemäuer'] })).json.changed, false);
  // Nur die Schreibweise geändert: auch das wird gespeichert.
  assert.equal((await srv.api('PATCH', `/locations/${book}/ort_1`, { aliases: ['die feste', 'Altes Gemäuer'] })).json.changed, true);
  assert.deepEqual((await orte(book))[0].aliases, ['die feste', 'Altes Gemäuer']);
  await srv.api('PATCH', `/locations/${book}/ort_1`, { aliases: ['Altes Gemäuer'] });
  o = (await orte(book))[0];
  assert.deepEqual(o.aliases, ['Altes Gemäuer']);
  await srv.api('PATCH', `/locations/${book}/ort_1`, { aliases: [] });
  assert.deepEqual((await orte(book))[0].aliases, []);
});

test('Weitere Namen: der Name eines anderen Orts → 409 ALIAS_TAKEN, nichts geschrieben', async () => {
  const book = newBook();
  dbSchema.saveOrteToDb(book, [{ id: 'ort_1', name: 'Burg' }, { id: 'ort_2', name: 'Turm' }], USER, {}, {});
  await srv.api('PATCH', `/locations/${book}/ort_2`, { aliases: ['Bergfried'] });
  for (const a of ['turm', 'Bergfried']) {
    const r = await srv.api('PATCH', `/locations/${book}/ort_1`, { stimmung: 'düster', aliases: [a] });
    assert.equal(r.status, 409);
    assert.equal(r.json.error_code, 'ALIAS_TAKEN');
    assert.equal(r.json.params.other, 'Turm');
  }
  assert.equal(row(book, 'Burg').stimmung, null);
  assert.equal((await srv.api('PATCH', `/locations/${book}/ort_1`, { aliases: 'Turm' })).status, 400);
});

test('Weitere Namen: umbenennen und den alten Namen im selben Speichern behalten', async () => {
  const book = newBook();
  const id = (await srv.api('POST', `/locations/${book}`, { name: 'Altbau' })).json.id;
  const r = await srv.api('PATCH', `/locations/${book}/${id}`, { name: 'Haus am See', aliases: ['Altbau', 'Haus am See'] });
  assert.equal(r.json.changed, true);
  const o = (await orte(book))[0];
  assert.equal(o.name, 'Haus am See');
  assert.deepEqual(o.aliases, ['Altbau'], 'der alte Name steht, der neue nicht doppelt');
});

test('Weitere Namen: ein durch Zusammenführen langer Bestand lässt sich kürzen, nicht verlängern', async () => {
  const book = newBook();
  const id = (await srv.api('POST', `/locations/${book}`, { name: 'Burg' })).json.id;
  const viele = Array.from({ length: 25 }, (_, i) => `Beiname ${i}`);
  require('../../db/location-aliases').addLocationAliases(row(book, 'Burg').id, book, viele);
  assert.equal((await srv.api('PATCH', `/locations/${book}/${id}`, { aliases: [...viele, 'Noch einer'] })).status, 400);
  assert.equal((await srv.api('PATCH', `/locations/${book}/${id}`, { stimmung: 'kühl', aliases: viele })).status, 200);
  assert.equal((await srv.api('PATCH', `/locations/${book}/${id}`, { aliases: viele.slice(1) })).status, 200);
  assert.equal((await orte(book))[0].aliases.length, 24);
});

test('Weitere Namen beim Anlegen', async () => {
  const book = newBook();
  const c = await srv.api('POST', `/locations/${book}`, { name: 'Café Mira', aliases: ['Mira'] });
  assert.equal(c.status, 200);
  assert.deepEqual((await orte(book))[0].aliases, ['Mira']);
  assert.equal((await srv.api('POST', `/locations/${book}`, { name: 'Bar', aliases: ['mira'] })).json.error_code, 'ALIAS_TAKEN');
  assert.equal(row(book, 'Bar'), undefined);
});

// ── Lektorat-Kontext ────────────────────────────────────────────────────────

test('getChapterLocations: verwaiste Orte stehen nicht im Lektorat-Kontext', () => {
  const book = newBook();
  const ch = 98000 + seq;
  db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, 0, ?)').run(ch, book, 'Kapitel 1', NOW);
  dbSchema.saveOrteToDb(book, [
    { id: 'ort_1', name: 'Hafen', kapitel: ['Kapitel 1'] }, { id: 'ort_2', name: 'Kaserne', kapitel: ['Kapitel 1'] },
  ], USER, { 'Kapitel 1': ch }, {});
  db.prepare("UPDATE locations SET stale = 1 WHERE book_id = ? AND name = 'Kaserne'").run(book);
  assert.deepEqual(dbSchema.getChapterLocations(book, ch, USER).map(o => o.name), ['Hafen']);
  assert.deepEqual(dbSchema.getChapterLocations(book, null, USER).map(o => o.name), ['Hafen'], 'auch ohne Kapitelzuordnung');
});

test('Weitere Namen: der Analysename eines umbenannten Orts lässt sich als weiterer Name führen', async () => {
  const book = newBook();
  dbSchema.saveOrteToDb(book, [{ id: 'ort_1', name: 'Altbau' }], USER, {}, {});
  const o = async () => (await orte(book))[0];
  await srv.api('PATCH', `/locations/${book}/ort_1`, { name: 'Haus am See', aliases: ['Altbau'] });
  assert.deepEqual((await o()).aliases, ['Altbau']);
  // Der nächste Lauf liefert wieder «Altbau»: derselbe Ort, Name und weiterer Name bleiben.
  dbSchema.saveOrteToDb(book, [{ id: 'ort_1', name: 'Altbau' }], USER, {}, {});
  assert.equal((await orte(book)).length, 1);
  assert.equal((await o()).name, 'Haus am See');
  assert.deepEqual((await o()).aliases, ['Altbau']);
});
