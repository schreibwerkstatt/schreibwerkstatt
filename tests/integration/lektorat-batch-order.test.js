'use strict';
// Integration test: Buch-Lektorat (batch-check ohne Kapitel) prüft die
// Abschnitte in Lesereihenfolge des Seitenbaums — Kapitel für Kapitel, nicht
// nach der kapitellokalen `position` über alle Kapitel gemischt.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
});

test('Buch-Lektorat: Abschnitte laufen in Lesereihenfolge des Seitenbaums', async () => {
  const appSettings = require('../../lib/app-settings');
  const prev = appSettings.get('ai.lektorat_batch_concurrency');
  // Ein Call zur Zeit: die Reihenfolge im Mock-Log ist dann die Startreihenfolge.
  appSettings.set('ai.lektorat_batch_concurrency', 1, { updatedBy: 'test' });
  try {
    const BOOK_ID = 210;
    const at = '2026-05-01T10:00:00Z';
    ctx.dbSeed.setBook({
      chapters: [
        { id: 2101, book_id: BOOK_ID, name: 'Kap 1', position: 0 },
        { id: 2102, book_id: BOOK_ID, name: 'Kap 2', position: 1 },
      ],
      // Namen absichtlich so, dass die alphabetische Sortierung bei gleicher
      // Position die Kapitel vermischen würde.
      pages: [
        { id: 2111, book_id: BOOK_ID, chapter_id: 2101, name: 'B eins', position: 0, updated_at: at },
        { id: 2112, book_id: BOOK_ID, chapter_id: 2101, name: 'D zwei', position: 1, updated_at: at },
        { id: 2121, book_id: BOOK_ID, chapter_id: 2102, name: 'A drei', position: 0, updated_at: at },
        { id: 2122, book_id: BOOK_ID, chapter_id: 2102, name: 'C vier', position: 1, updated_at: at },
      ],
      pageBodies: {
        2111: '<p>MARKE-EINS Text.</p>',
        2112: '<p>MARKE-ZWEI Text.</p>',
        2121: '<p>MARKE-DREI Text.</p>',
        2122: '<p>MARKE-VIER Text.</p>',
      },
    });
    ctx.mockAi.on(
      (e) => e.schemaKeys.includes('fehler') && e.schemaKeys.includes('szenen'),
      { fehler: [], szenen: [], stilanalyse: 'ok', fazit: 'ok' },
    );

    const jobId = ctx.shared.createJob('batch-check', BOOK_ID, 'tester@test.dev', 'job.label.batchCheck');
    ctx.shared.enqueueJob(jobId, () => ctx.lektorat.runBatchCheckJob(jobId, BOOK_ID, 'tester@test.dev'));
    const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 8000 });
    assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);

    // Der Prompt enthält auch die Nachbar-Auszüge; der geprüfte Abschnitt steht
    // nach ihnen — die Marke mit der spätesten Fundstelle ist der eigene Text.
    const marks = ['EINS', 'ZWEI', 'DREI', 'VIER'];
    const order = ctx.mockAi.log.map((e) => marks
      .filter((m) => e.prompt.includes(`MARKE-${m}`))
      .sort((a, b) => e.prompt.lastIndexOf(`MARKE-${b}`) - e.prompt.lastIndexOf(`MARKE-${a}`))[0]);
    assert.deepEqual(order, marks, 'Kapitel 1 vor Kapitel 2, darin nach Position');
  } finally {
    appSettings.set('ai.lektorat_batch_concurrency', prev, { updatedBy: 'test' });
  }
});
