'use strict';
// EPUB-Export-Job: Quellen und Verzeichnisse kommen im E-Book an. Der Builder
// kann sie laengst — hier zaehlt, dass der Job ihm die Buch-Einstellungen gibt.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { seedBook } = require('./_helpers/db-seed');

const OWNER = 'autor@test.dev';
let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => ctx.cleanup());

test('Job reicht Zitierstil und Quellenverzeichnis an den Builder', async () => {
  const schema = require('../../db/schema');
  const { createSource, linkSource } = require('../../db/sources');
  const contentStore = require('../../lib/content-store');
  const shared = require('../../routes/jobs/shared');
  const { runEpubExportJob } = require('../../routes/jobs/epub-export');

  const { bookId, pageId } = seedBook({ id: 9401, user: OWNER, role: 'editor', page: true, now: '2026-01-01T00:00:00.000Z' });
  const src = createSource(OWNER, { csl_type: 'book', title: 'Das Werk', authors: [{ family: 'Meier', given: 'Anna' }], year: '2001' });
  linkSource(bookId, src.id ?? src, OWNER);
  schema.setBookCitationSettings(bookId, {
    citation_style: 'apa7', bibliography_enabled: 1, bibliography_title: 'Quellen', bibliography_scope: 'cited', citation_notes: 'inline',
  });
  schema.setBookXrefSettings(bookId, { figure_numbering: 1, table_numbering: 1 });
  await contentStore.savePage(pageId, {
    html: `<p>Ein Satz <span class="cite" data-src="${src.id ?? src}">(alter Text)</span>.</p>`
      + '<table><caption>Umsatz</caption><tbody><tr><td>1</td></tr></tbody></table>',
  }, { userEmail: OWNER });

  const builder = require('../../lib/export-builders/epub');
  const real = builder.buildEpub;
  let epub;
  builder.buildEpub = async (...a) => { epub = await real(...a); return epub; };
  const jobId = shared.createJob('epub-export', bookId, OWNER, 'job.label.epubExport', {}, 't:epub');
  shared.jobAbortControllers.set(jobId, new AbortController());
  try { await runEpubExportJob(jobId, { scope: 'book', entityId: bookId, userEmail: OWNER }); }
  finally { builder.buildEpub = real; }

  assert.equal(shared.jobs.get(jobId).status, 'done', JSON.stringify(shared.jobs.get(jobId).error));
  const zip = await require('jszip').loadAsync(epub);
  const names = Object.keys(zip.files);
  assert.ok(names.some(n => n.endsWith('back_bibliography.xhtml')), 'kein Quellenverzeichnis');
  assert.ok(names.some(n => n.endsWith('back_dir_table.xhtml')), 'kein Tabellenverzeichnis');
  let text = '';
  for (const n of names.filter(x => /(chap|entry)_.*\.xhtml$/.test(x))) text += await zip.file(n).async('string');
  assert.ok(!text.includes('alter Text'), 'Kurzbeleg nicht neu gesetzt');
  assert.match(text, /Meier/);
});
