'use strict';
// Integration: Ableitungen nach einem Volllauf. Die Erwähnungen von Figuren und
// Schauplätzen kommen aus dem ganzen Abschnitt, nicht nur aus der 800-Zeichen-Vorschau;
// der Suchindex kennt den neuen Katalog, auch nach einem Teil-Lauf.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

const B = 97, U = 'tester@test.dev';

async function run(scope, { umschrieben = false } = {}) {
  const settings = require('../../lib/app-settings');
  settings.set('ai.komplett.completeness_passes', 0);
  settings.set('ai.komplett.coverage_audit_chapters', 0);
  settings.set('ai.komplett.attribute_check', false);
  settings.set('ai.komplett.narrative_profile', false);
  ctx.dbSeed.setBook({
    chapters: [{ id: 9700, book_id: B, name: 'Kapitel Eins' }],
    pages: [{ id: 9701, book_id: B, chapter_id: 9700, name: 'Seite Eins', updated_at: '2026-01-01' }],
    pageBodies: { 9701: `<p>${'Anna ging in den Wald. Es war kalt. '.repeat(40)}</p>` },
  });
  ctx.mockAi.reset();
  const kapitel = [{ name: 'Kapitel Eins', haeufigkeit: 1 }];
  const only = (e, k) => e.schemaKeys.length === 1 && e.schemaKeys[0] === k;
  ctx.mockAi.on(e => e.schemaKeys.includes('figuren') && !e.schemaKeys.includes('orte'), { figuren: [
    { id: 'fig_1', name: 'Anna', kurzname: 'Anna', typ: 'protagonist', beschreibung: 'x', erste_erwaehnung: 'Kapitel Eins', kapitel, eigenschaften: [], schluesselzitate: [] },
    ...(umschrieben ? [{ id: 'fig_2', name: 'Taffe Dame', kurzname: 'Taffe Dame', typ: 'nebenfigur', beschreibung: 'x',
      erste_erwaehnung: 'Kapitel Eins', kapitel, eigenschaften: [], schluesselzitate: [] }] : [])] });
  ctx.mockAi.on(e => e.schemaKeys.includes('orte') && e.schemaKeys.includes('szenen'), {
    orte: [{ id: 'ort_1', name: 'Wald', typ: 'natur', beschreibung: 'kalt', erste_erwaehnung: 'Kapitel Eins', kapitel, figuren_namen: [] }], songs: [],
    szenen: umschrieben ? [{ titel: 'Begegnung', kapitel: 'Kapitel Eins', seite: 'Seite Eins', figuren_namen: ['Taffe Dame'], orte_namen: [] }] : [] });
  ctx.mockAi.on(e => only(e, 'fakten'), { fakten: [] });
  ctx.mockAi.on(e => only(e, 'assignments'), { assignments: [] });
  ctx.mockAi.on(e => e.schemaKeys.includes('probleme'), { zusammenfassung: 'x', probleme: [] });

  const jobId = ctx.shared.createJob('komplett-analyse', B, U, 'job.label.komplett');
  ctx.shared.enqueueJob(jobId, () => ctx.komplett.runKomplettAnalyseJob(jobId, B, 'Testbuch', U, 'claude', { scope }));
  const job = await waitForJob(ctx.shared, jobId);
  assert.equal(job.status, 'done', job.error);
}

test('Volllauf zählt Erwähnungen im ganzen Abschnitt', async () => {
  await run();
  const { listMentionPages } = require('../../db/catalog-mentions');
  const count = (kind) => [...listMentionPages(kind, B, U).values()].flat().map(m => m.count);
  assert.deepEqual(count('figure'), [40]);
  assert.deepEqual(count('location'), [40]);
});

// Die KI nennt nur das Kapitel; der Abschnitt steht im Erwähnungs-Index.
const ersteErwaehnung = () => ['figures', 'locations'].map(t => ctx.dbSchema.db
  .prepare(`SELECT erste_erwaehnung_page_id AS p FROM ${t} WHERE book_id = ?`).get(B).p);

test('Volllauf verknüpft die erste Erwähnung mit dem Abschnitt', () => {
  assert.deepEqual(ersteErwaehnung(), [9701, 9701]);
});

test('der nächtliche Sync holt fehlende Verweise im Bestand nach', async () => {
  for (const t of ['figures', 'locations']) ctx.dbSchema.db.prepare(`UPDATE ${t} SET erste_erwaehnung_page_id = NULL WHERE book_id = ?`).run(B);
  await require('../../routes/sync').syncBook(B, null);
  assert.deepEqual(ersteErwaehnung(), [9701, 9701]);
});

test('Abschnittsliste neu laden (Buch öffnen) lässt die Verweise stehen', async () => {
  await require('../../routes/sync').requestPagesCache(B, 'bookSwitch');
  assert.deepEqual(ersteErwaehnung(), [9701, 9701]);
});

test('Lesepfad: ohne belegten Abschnitt verweist die Figur auf das Kapitel', () => {
  const { db } = ctx.dbSchema;
  const { listFigurenWithDetails } = require('../../db/figures');
  const anna = () => { const f = listFigurenWithDetails(B, U).figuren.find(x => x.name === 'Anna'); return [f.erste_erwaehnung_page_id, f.erste_erwaehnung_chapter_id]; };
  assert.deepEqual(anna(), [9701, null]);
  db.prepare('UPDATE figures SET erste_erwaehnung_page_id = NULL WHERE book_id = ?').run(B);
  assert.deepEqual(anna(), [null, 9700]);
});

test('Teil-Lauf ohne Szenen und Ereignisse: der Suchindex kennt die neuen Figuren und Schauplätze', async () => {
  const { db } = ctx.dbSchema;
  for (const t of ['figures', 'locations', 'search_index', 'job_checkpoints']) db.prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(B);
  await run({ szenen: false, ereignisse: false });
  const titel = (kind) => db.prepare('SELECT title FROM search_index WHERE kind = ? AND book_id = ?').all(kind, B).map(r => r.title);
  assert.deepEqual(titel('figure'), ['Anna']);
  assert.deepEqual(titel('location'), ['Wald']);
});

test('nur umschriebene Figur: der Volllauf verknüpft sie über ihre Szene', async () => {
  const { db } = ctx.dbSchema;
  for (const t of ['figures', 'locations', 'search_index', 'job_checkpoints', 'chapter_extract_cache', 'book_extract_cache']) db.prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(B);
  await run(undefined, { umschrieben: true });
  const dame = require('../../db/figures').listFigurenWithDetails(B, U).figuren.find(f => f.name === 'Taffe Dame');
  assert.equal(dame.erste_erwaehnung_page_id, 9701);
  assert.deepEqual(dame.vorkommen, [{ page_id: 9701, count: 0 }]);
});
