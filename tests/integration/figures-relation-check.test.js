'use strict';
// Integration: GET /figures/:book_id/relation-check (routes/figures.js →
// finetune-export/lib/relation-check-book.js). Dieselbe Beziehungsprüfung wie
// vor dem Fine-Tuning-Export, hier als Hinweis für die Figuren-Karte: zwei
// Väter mit kopierter Beschreibung werden gemeldet, die Quellen lösen auf ihre
// Kanten auf (`edges`), und ab `editor` (Viewer sieht die Figuren-Karte nicht).

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const ME = 'relcheck-autor@test.dev';
const VIEWER = 'relcheck-viewer@test.dev';
const BOOK = 9511;
const NOW = '2026-01-01T00:00:00.000Z';
const VATER = 'Ein distanzierter, lesender Vater, der ihm bei der Stellensuche hilft.';

let srv;

test.before(async () => {
  bootstrap();
  const { db } = require('../../db/schema');
  const { grantAccess } = require('../../db/book-access');
  for (const u of [ME, VIEWER]) db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(u);
  seedBook({ id: BOOK, name: 'Buch', user: ME, role: 'owner', owner: ME, now: NOW });
  grantAccess(BOOK, VIEWER, 'viewer', ME);

  const { saveFigurenToDb } = require('../../db/figures');
  saveFigurenToDb(BOOK, [
    { id: 'fig_1', name: 'Stefan', typ: 'hauptfigur', geschlecht: 'männlich',
      beziehungen: [
        { figur_id: 'fig_2', typ: 'elternteil', beschreibung: VATER },
        { figur_id: 'fig_3', typ: 'elternteil', beschreibung: VATER },
      ] },
    { id: 'fig_2', name: 'Peter', typ: 'nebenfigur', geschlecht: 'männlich' },
    { id: 'fig_3', name: 'Adrian', typ: 'nebenfigur', geschlecht: 'männlich' },
    { id: 'fig_4', name: 'Gisela', typ: 'nebenfigur', geschlecht: 'weiblich' },
  ], ME, {}, { reconcile: true, onMissing: 'stale' });

  srv = await startApp({ user: ME, mount: (app) => {
    app.use('/figures', require('../../routes/figures'));
  } });
});

test.after(() => srv.close());

test('zwei Väter mit kopierter Beschreibung: gemeldet, Quellen lösen auf ihre Kanten auf', async () => {
  const r = await srv.api('GET', `/figures/${BOOK}/relation-check`);
  assert.equal(r.status, 200);
  const rules = r.json.conflicts.map(c => c.rule).sort();
  assert.deepEqual(rules, ['duplicateDescription', 'maxParents']);
  assert.ok(r.json.mainCount >= 1, 'Stefan ist Hauptfigur');
  const maxParents = r.json.conflicts.find(c => c.rule === 'maxParents');
  assert.deepEqual([...maxParents.figIds].sort(), ['fig_1', 'fig_2', 'fig_3']);
  assert.equal(maxParents.pairs, undefined, 'interne Sperr-Paare bleiben serverseitig');
  const edges = r.json.edges.map(e => `${e.from}>${e.to}:${e.typ}`).sort();
  assert.deepEqual(edges, ['fig_1>fig_2:elternteil', 'fig_1>fig_3:elternteil']);
  for (const s of maxParents.sources) {
    assert.ok(r.json.edges.some(e => s === `relation:${e.id}`), `Quelle ${s} hat eine Kante`);
  }
});

test('Viewer: 403 (die Figuren-Karte ist editor+)', async () => {
  const r = await srv.api('GET', `/figures/${BOOK}/relation-check`, null, { as: VIEWER });
  assert.equal(r.status, 403);
});

test('Fehlalarm: Befund wandert nach dismissed, übersteht einen Analyselauf, lässt sich wieder öffnen', async () => {
  const url = `/figures/${BOOK}/relation-check`;
  const before = (await srv.api('GET', url)).json;
  const c = before.conflicts.find(x => x.rule === 'maxParents');
  assert.ok(c.refs.every(r => r.relId && r.fromId && r.toId), 'Quellen tragen die IDs für die Knöpfe');
  const r = await srv.api('PUT', `${url}/dismissal`, { key: c.key, dismissed: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.conflicts.map(x => x.rule), ['duplicateDescription']);
  assert.deepEqual(r.json.dismissed.map(x => x.rule), ['maxParents']);
  assert.equal(r.json.mainCount, before.mainCount - 1);

  // Analyselauf: Beziehungen entstehen mit neuen IDs und anderem Wortlaut neu.
  const { saveFigurenToDb } = require('../../db/figures');
  const lauf = (typAdrian) => saveFigurenToDb(BOOK, [
    { id: 'fig_1', name: 'Stefan', typ: 'hauptfigur', geschlecht: 'männlich', beziehungen: [
      { figur_id: 'fig_2', typ: 'elternteil', beschreibung: 'Lebt zurückgezogen in Brugg.' },
      { figur_id: 'fig_3', typ: typAdrian, beschreibung: 'Holt ihn jeden Freitag ab.' },
    ] },
    { id: 'fig_2', name: 'Peter', typ: 'nebenfigur', geschlecht: 'männlich' },
    { id: 'fig_3', name: 'Adrian', typ: 'nebenfigur', geschlecht: 'männlich' },
    { id: 'fig_4', name: 'Gisela', typ: 'nebenfigur', geschlecht: 'weiblich' },
  ], ME, {}, { reconcile: true, onMissing: 'stale' });
  lauf('elternteil');
  const after = (await srv.api('GET', url)).json;
  assert.deepEqual(after.conflicts, []);
  assert.deepEqual(after.dismissed.map(x => x.rule), ['maxParents']);

  const back = await srv.api('PUT', `${url}/dismissal`, { key: c.key, dismissed: false });
  assert.deepEqual(back.json.conflicts.map(x => x.rule), ['maxParents']);
  assert.deepEqual(back.json.dismissed, []);
});

test('Fehlalarm: .swbook nimmt die Marke mit; fällt eine Figur weg, wirkt sie nicht mehr', async () => {
  const { db } = require('../../db/schema');
  const { loadRelationDismissals } = require('../../db/figures/relation-dismissals');
  const { collectExtras, restoreExtras } = require('../../db/book-migration-data');
  const url = `/figures/${BOOK}/relation-check`;
  const c = (await srv.api('GET', url)).json.conflicts.find(x => x.rule === 'maxParents');
  await srv.api('PUT', `${url}/dismissal`, { key: c.key, dismissed: true });
  const COPY = 9512;
  seedBook({ id: COPY, name: 'Kopie', user: ME, role: 'owner', owner: ME, now: NOW });
  restoreExtras(COPY, collectExtras(BOOK, { analysis: true, werk: true }, ME), {}, ME);
  const copy = (await srv.api('GET', `/figures/${COPY}/relation-check`)).json;
  assert.deepEqual(copy.dismissed.map(x => x.rule), ['maxParents']);

  assert.equal(loadRelationDismissals(COPY, ME).size, 1);
  db.prepare("DELETE FROM figures WHERE book_id = ? AND name = 'Adrian'").run(COPY);
  assert.equal(loadRelationDismissals(COPY, ME).size, 0);
});

test('Fehlalarm: unbekannter Befund 404, ungültiger Body 400, Viewer 403', async () => {
  const url = `/figures/${BOOK}/relation-check/dismissal`;
  assert.equal((await srv.api('PUT', url, { key: 'maxParents|x|fig_9', dismissed: true })).status, 404);
  assert.equal((await srv.api('PUT', url, { key: 'x' })).status, 400);
  assert.equal((await srv.api('PUT', url, { key: 'x', dismissed: true }, { as: VIEWER })).status, 403);
});
