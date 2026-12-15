'use strict';
// Abschnitts-Lektorat, langer Abschnitt (docs/lektorat.md «Langer Abschnitt»):
// liefert der Job `textChars` über LONG_SECTION_CHARS (20'000,
// public/js/editor/lektorat.js), rät die Karte, den Abschnitt zu teilen — aber
// nur, wenn er am Stück geprüft wurde (`chunked: false`). Hier steht die
// Server-Hälfte dieses Vertrags: `textChars` ist die Länge des geprüften Texts,
// `chunked` sagt, ob er in Stücken geprüft wurde (lib/lektorat-chunks.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');

const EMAIL = 'tester@test.dev';
let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });
test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
});

// Antwort aus dem Schema des Calls: deckt Kombi-, Objektiv-, Stil- und
// Bewertungs-Pass gleichermassen ab.
function schemaResponse(entry) {
  const out = {};
  for (const k of entry.schemaKeys) out[k] = (k === 'fehler' || k === 'szenen') ? [] : 'ok';
  return out;
}

async function runCheck(bookId, pageId) {
  const jobId = ctx.shared.createJob('check', bookId, EMAIL, 'job.label.checkPage', null, pageId);
  ctx.shared.enqueueJob(jobId, () => ctx.lektorat.runCheckJob(jobId, pageId, bookId, EMAIL));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 10000 });
  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  return job;
}

function seedPage(bookId, pageId, text) {
  ctx.dbSeed.setBook({
    chapters: [{ id: pageId + 1, book_id: bookId, name: 'Kap' }],
    pages: [{ id: pageId, book_id: bookId, chapter_id: pageId + 1, name: 'S', updated_at: '2026-05-01T10:00:00Z' }],
    pageBodies: { [pageId]: `<p>${text}</p>` },
  });
}

const LONG = 'Anna ging lange durch den stillen Wald. '.repeat(600).trim(); // ~24K Zeichen

test('langer Abschnitt am Stück geprüft: textChars = geprüfter Text (> 20000), chunked false', async () => {
  seedPage(400, 4001, LONG);
  ctx.mockAi.on((e) => e.schemaKeys.includes('fehler'), schemaResponse);
  const job = await runCheck(400, 4001);
  assert.equal(job.result.textChars, LONG.length);
  assert.ok(job.result.textChars > 20000);
  assert.equal(job.result.chunked, false, 'Claude ohne Split prüft am Stück');
});

test('kurzer Abschnitt: textChars klein, chunked false', async () => {
  seedPage(401, 4011, 'Ein kurzer Text.');
  ctx.mockAi.on((e) => e.schemaKeys.includes('fehler'), schemaResponse);
  const job = await runCheck(401, 4011);
  assert.equal(job.result.textChars, 'Ein kurzer Text.'.length);
  assert.equal(job.result.chunked, false);
});

test('langer Abschnitt im Split: chunked true (kein Teilen-Rat)', async () => {
  const s = require('../../lib/app-settings');
  s.set('ai.lektorat_split', true);
  try {
    seedPage(402, 4021, LONG);
    ctx.mockAi.on((e) => e.schemaKeys.length > 0, schemaResponse);
    const job = await runCheck(402, 4021);
    assert.equal(job.result.textChars, LONG.length);
    assert.equal(job.result.chunked, true, 'über der Schwelle im Split in Stücken geprüft');
    assert.ok(ctx.mockAi.log.length > 2, `mehrere Teil-Calls, got ${ctx.mockAi.log.length}`);
  } finally {
    s.set('ai.lektorat_split', false);
  }
});
