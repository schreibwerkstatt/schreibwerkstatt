'use strict';
// Integration: Finetune-Export-Job (routes/jobs/finetune-export/index.js).
//
// Abbruch während des Laufs speichert kein Set, der Buchname kommt aus dem
// Buch (nicht aus dem Request-Body), Kritik-Muster aus dem Body werden
// geprüft und als wörtliche Wendungen genommen.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx, ft, listFinetuneExports;
const ME = 'autor@werk.dev';
const BOOK = 9311;
// Phase, bei der der nächste Lauf abgebrochen wird (simuliert den Klick auf
// «Abbrechen» während einer synchronen Sampler-Phase).
let cancelAt = null;

const para = (i) => `Absatz ${i}: Der Regen schlug gegen die Scheiben des alten Hauses am Fluss, `
  + `und niemand in der Küche sagte ein Wort, bis Anna das Licht löschte und zur Tür ging. `
  + `Draussen wartete der Wagen mit laufendem Motor, und der Fahrer rauchte schweigend am Zaun.`;

test.before(() => {
  ctx = bootstrap();
  const shared = ctx.shared;
  const orig = shared.updateJob;
  shared.updateJob = (id, patch) => {
    orig(id, patch);
    if (cancelAt && patch?.statusText === cancelAt) shared.cancelJob(id, ME);
  };
  ft = require('../../routes/jobs/finetune-export');
  ({ listFinetuneExports } = require('../../db/finetune-exports'));
  const { db } = require('../../db/connection');
  ctx.dbSeed.setBook({
    books: [{ id: BOOK, name: 'Der Fluss' }],
    chapters: [{ id: 93111, book_id: BOOK, name: 'Eins' }],
    pages: [1, 2, 3].map(i => ({ id: 931100 + i, book_id: BOOK, chapter_id: 93111, name: 'S' + i, position: i })),
    pageBodies: Object.fromEntries([1, 2, 3].map(i => [931100 + i, `<p>${para(i * 3)}</p><p>${para(i * 3 + 1)}</p><p>${para(i * 3 + 2)}</p>`])),
  });
  db.prepare('INSERT OR IGNORE INTO book_access (book_id, user_email, role) VALUES (?, ?, ?)').run(BOOK, ME, 'owner');
});
test.after(() => { ctx.cleanup(); });

const OPTS = {
  types: { style: true, scene: true, verbatim: true, dialog: false, authorChat: false, aiAugment: false },
  minChars: 200, maxChars: 4000, valSplit: 0, valSeed: 0, maxSeqTokens: 0, emitText: false, fulltext: true,
  maxFullChars: 0, truncateLong: false, biasBoost: 1, maxTypeShare: 0, maxPerAnswer: 2, profileId: null,
  export: {}, allowRelationConflicts: false, ai: {},
};

async function run(bodyName) {
  const jobId = ctx.shared.createJob('finetune-export', BOOK, ME, 'job.label.finetuneExport', null);
  ctx.shared.enqueueJob(jobId, () => ft.runFinetuneExportJob(jobId, BOOK, bodyName, ME, OPTS));
  return waitForJob(ctx.shared, jobId, { timeoutMs: 20000 });
}

test('Buchname kommt aus dem Buch, nicht aus dem Body', async () => {
  cancelAt = null;
  const job = await run('Veralteter Name');
  assert.equal(job.status, 'done', job.error || '');
  assert.equal(job.result.stats.bookName, 'Der Fluss');
  assert.match(job.result.stats.systemPrompt, /Der Fluss/);
  assert.doesNotMatch(job.result.stats.systemPrompt, /Veralteter Name/);
  assert.match(job.result.stats.fileStem, /^Der-Fluss|^Der_Fluss|^Der Fluss/);

  const noName = await run('');
  assert.equal(noName.result.stats.bookName, 'Der Fluss', 'ohne book_name (API-Client) trotzdem der Buchname');
});

test('Abbruch während einer Sampler-Phase speichert kein Set', async () => {
  const before = listFinetuneExports(BOOK, ME).length;
  cancelAt = 'finetune.phase.verbatim';
  const job = await run('');
  cancelAt = null;
  assert.equal(job.status, 'cancelled');
  assert.equal(listFinetuneExports(BOOK, ME).length, before, 'kein Set gespeichert');
});

test('Abbruch beim Zusammenstellen speichert kein Set', async () => {
  const before = listFinetuneExports(BOOK, ME).length;
  cancelAt = 'finetune.phase.building';
  const job = await run('');
  cancelAt = null;
  assert.equal(job.status, 'cancelled');
  assert.equal(listFinetuneExports(BOOK, ME).length, before, 'kein Set gespeichert');
});

test('POST: ungültige Kritik-Muster → 400 mit Fehlercode', async () => {
  const { startApp } = require('./_helpers/http');
  const srv = await startApp({ user: ME, mount: (app) => app.use('/jobs', ft.finetuneExportRouter) });
  try {
    for (const bad of ['x', [1], ['a'.repeat(600)], Array.from({ length: 101 }, (_, i) => 'w' + i)]) {
      const r = await srv.api('POST', '/jobs/finetune-export', { book_id: BOOK, types: {}, export: { critiquePatterns: bad } });
      assert.equal(r.status, 400, JSON.stringify(bad).slice(0, 40));
      assert.equal(r.json.error_code, 'FINETUNE_CRITIQUE_PATTERNS_INVALID');
    }
  } finally {
    await srv.close();
  }
});
