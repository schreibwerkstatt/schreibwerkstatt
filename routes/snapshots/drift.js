'use strict';
// Drift eines Buchs gegen seine Baseline-Fassung — die Rechenarbeit von
// GET /snapshots/:bookId/drift (routes/snapshots.js). Läuft im Worker
// (lib/worker-task/tasks.js#snapshotDrift): bei einem grossen Buch sind Laden,
// Normalisieren und Wort-Diff rund eine Sekunde am Stück.

const crypto = require('crypto');
const { snapshotDiff } = require('../../lib/esm-bridge');
const { snapshotPublication } = require('../../lib/snapshot-export');
const { computeDrift } = require('../../lib/snapshot-drift');
const { buildSnapshotPayload } = require('./payload');
const snapshots = require('../../db/book-snapshots');

/** → { status: 'none' | 'corrupt' | 'empty' } oder { status: 'ok', baseline, key,
 *  drift }. `drift` fehlt, wenn `key` in `knownKeys` steht — der Aufrufer hat das
 *  Ergebnis schon. Schlüssel = Baseline (id + restored_at) + Hash des aktuellen
 *  Stands: jeder Edit, jede neue Fassung, jeder Restore ergibt einen neuen. */
async function bookDrift(bookId, knownKeys = []) {
  const row = snapshots.getBaselineSnapshot(bookId);
  if (!row) return { status: 'none' };
  let baselineContent;
  try { baselineContent = JSON.parse(row.content_json); }
  catch { return { status: 'corrupt' }; }

  let payload;
  try { payload = await buildSnapshotPayload(bookId, null, { light: true }); }
  catch (e) {
    if (e.code === 'BOOK_EMPTY') return { status: 'empty' };
    throw e;
  }
  const baseline = {
    id: row.id, seq: row.seq, kind: row.kind, label: row.label,
    created_at: row.created_at, restored_at: row.restored_at || null,
  };
  const key = `${row.id}:${row.restored_at || ''}:` + crypto.createHash('sha1')
    .update(JSON.stringify(payload.content)).update(JSON.stringify(payload.publicationMeta || null))
    .digest('hex');
  if (knownKeys.includes(key)) return { status: 'ok', baseline, key };

  const basePub = snapshotPublication(row.publication_json);
  const { diffSnapshots, diffPublication } = await snapshotDiff();
  const drift = computeDrift({
    baselineContent, currentContent: payload.content,
    structureSummary: diffSnapshots(baselineContent, payload.content).summary,
    publicationFields: diffPublication(basePub ? basePub.meta : null, payload.publicationMeta).map((d) => d.key),
    baselineSettings: baselineContent?.book?.settings || null,
    currentSettings: payload.content?.book?.settings || null,
  });
  return { status: 'ok', baseline, key, drift };
}

module.exports = { bookDrift };
