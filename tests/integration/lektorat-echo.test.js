'use strict';
// Integration: Echo-Hinweis (lib/lektorat-echo.js) über den echten Lektorat-Job —
// frisch, aus dem Cache und im Verlauf gespeichert.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');

const BOOK_ID = 232;
const PAGE_ID = 2321;
const USER = 'tester@test.dev';
let ctx;

test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

test('Stil-Vorschlag mit Doppelung trägt den Hinweis, der andere nicht', async () => {
  ctx.mockAi.reset(); ctx.dbSeed.reset();
  ctx.dbSeed.setBook({
    chapters: [{ id: 2320, book_id: BOOK_ID, name: 'Kap' }],
    pages: [{ id: PAGE_ID, book_id: BOOK_ID, chapter_id: 2320, name: 'S 1', updated_at: '2026-05-01T10:00:00Z' }],
    pageBodies: { [PAGE_ID]: '<p>Der Verkehr stockte wieder.</p><p>Man kam bloss langsam voran. Der Himmel war grau.</p>' },
  });
  ctx.mockAi.on((e) => e.schemaKeys.includes('fehler') && e.schemaKeys.includes('szenen'), {
    fehler: [
      { typ: 'wiederholung', original: 'Man kam bloss langsam voran.', korrektur: 'Der Verkehr tröpfelte bloss.', erklaerung: 'x' },
      { typ: 'stil', original: 'Der Himmel war grau.', korrektur: 'Der Himmel hing tief.', erklaerung: 'x' },
    ], szenen: [], stilanalyse: 'ok', fazit: 'ok',
  });
  const run = async () => {
    const id = ctx.shared.createJob('check', BOOK_ID, USER, 'job.label.checkPage', null, PAGE_ID);
    ctx.shared.enqueueJob(id, () => ctx.lektorat.runCheckJob(id, PAGE_ID, BOOK_ID, USER));
    const job = await waitForJob(ctx.shared, id);
    assert.equal(job.status, 'done', job.error || '');
    return job.result;
  };
  const erwartet = { wort: 'Verkehr', treffer: 'Verkehr', abstand: 4, danach: false };
  const frisch = await run();
  assert.deepEqual(frisch.fehler.map(f => f.echo), [erwartet, undefined]);
  const cache = await run();
  assert.deepEqual(cache.fehler.map(f => f.echo), [erwartet, undefined]);
  const row = ctx.dbSchema.db.prepare('SELECT errors_json FROM page_checks WHERE id = ?').get(frisch.checkId);
  assert.deepEqual(JSON.parse(row.errors_json)[0].echo, erwartet);
});
