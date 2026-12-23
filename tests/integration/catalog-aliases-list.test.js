'use strict';
// GET /figures/:book_id und GET /locations/:book_id liefern die vom Autor
// bestätigten Aliasse (figure_aliases / location_aliases) als `aliases` je
// Eintrag mit — Quelle der Namens-Autovervollständigung im Notebook-Editor
// (docs/notebook-editor.md «Namens-Autovervollständigung»). Ohne Alias ein
// leeres Array, nie ein fehlendes Feld.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const USER = 'autor@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';
const BOOK = 9471;

let ctx; let db; let srv;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: USER, mount: (app) => {
    app.use('/locations', require('../../routes/locations'));
    app.use('/figures', require('../../routes/figures'));
  } });
  seedBook({ id: BOOK });
});
test.after(async () => {
  await srv?.close();
  ctx.cleanup();
});

test('Figuren und Orte tragen ihre bestätigten Aliasse', async () => {
  const ins = (sql, ...a) => db.prepare(sql).run(...a).lastInsertRowid;
  const leaId = ins(`INSERT INTO figures (book_id, user_email, fig_id, name, sort_order, updated_at)
                     VALUES (?, ?, 'fig_1', 'Lea Brunner', 0, ?)`, BOOK, USER, NOW);
  ins(`INSERT INTO figures (book_id, user_email, fig_id, name, sort_order, updated_at)
       VALUES (?, ?, 'fig_2', 'Max', 1, ?)`, BOOK, USER, NOW);
  const burgId = ins(`INSERT INTO locations (book_id, user_email, loc_id, name, sort_order, updated_at)
                      VALUES (?, ?, 'ort_1', 'Burg Falkenstein', 0, ?)`, BOOK, USER, NOW);
  ins(`INSERT INTO locations (book_id, user_email, loc_id, name, sort_order, updated_at)
       VALUES (?, ?, 'ort_2', 'Mühle', 1, ?)`, BOOK, USER, NOW);
  db.transaction(() => {
    require('../../db/figures/aliases').addFigureAliases(leaId, BOOK, ['Leni']);
    require('../../db/location-aliases').addLocationAliases(burgId, BOOK, ['die Burg']);
  })();

  const figs = await srv.api('GET', `/figures/${BOOK}`);
  assert.equal(figs.status, 200, JSON.stringify(figs.json));
  const byName = Object.fromEntries(figs.json.figuren.map((f) => [f.name, f.aliases]));
  assert.deepEqual(byName, { 'Lea Brunner': ['Leni'], Max: [] });

  const orte = await srv.api('GET', `/locations/${BOOK}`);
  assert.equal(orte.status, 200, JSON.stringify(orte.json));
  const byOrt = Object.fromEntries(orte.json.orte.map((o) => [o.name, o.aliases]));
  assert.deepEqual(byOrt, { 'Burg Falkenstein': ['die Burg'], Mühle: [] });
});
