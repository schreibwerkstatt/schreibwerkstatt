// lib/export-send.js#buildExportMeta: der EPUB-Job bricht ab, wenn Titelei und Cover
// nicht ladbar sind — ein EPUB ohne Titelseite sähe wie ein fertiges aus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

useTmpDb('export-meta-strict');
const require = createRequire(import.meta.url);
const schema = require('../../db/schema.js');
const bp = require('../../db/book-publication.js');
const { buildExportMeta } = require('../../lib/export-send.js');
schema.upsertBookByName(951, 'Streng');

test('Publikationsdaten nicht ladbar: strict wirft, der Schnell-Export liefert ohne sie', async () => {
  const real = bp.getMeta;
  bp.getMeta = () => { throw new Error('kaputt'); };
  try {
    await assert.rejects(buildExportMeta(951, 'epub', { strict: true }), /kaputt/);
    assert.equal((await buildExportMeta(951, 'epub')).meta, undefined);
  } finally { bp.getMeta = real; }
});
