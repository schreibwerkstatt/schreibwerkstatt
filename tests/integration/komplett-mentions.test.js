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

async function run(scope) {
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
  const kapitel = [{ name: 'Kapitel Eins', haeufigkeit: 1 }];
  const only = (e, k) => e.schemaKeys.length === 1 && e.schemaKeys[0] === k;
  ctx.mockAi.on(e => e.schemaKeys.includes('figuren') && !e.schemaKeys.includes('orte'), { figuren: [
    { id: 'fig_1', name: 'Anna', kurzname: 'Anna', typ: 'protagonist', beschreibung: 'x', kapitel, eigenschaften: [], schluesselzitate: [] }] });
  ctx.mockAi.on(e => e.schemaKeys.includes('orte') && e.schemaKeys.includes('szenen'), {
    orte: [{ id: 'ort_1', name: 'Wald', typ: 'natur', beschreibung: 'kalt', kapitel, figuren_namen: [] }], songs: [], szenen: [] });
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

test('Teil-Lauf ohne Szenen und Ereignisse: der Suchindex kennt die neuen Figuren und Schauplätze', async () => {
  const { db } = ctx.dbSchema;
  for (const t of ['figures', 'locations', 'search_index', 'job_checkpoints']) db.prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(B);
  await run({ szenen: false, ereignisse: false });
  const titel = (kind) => db.prepare('SELECT title FROM search_index WHERE kind = ? AND book_id = ?').all(kind, B).map(r => r.title);
  assert.deepEqual(titel('figure'), ['Anna']);
  assert.deepEqual(titel('location'), ['Wald']);
});
