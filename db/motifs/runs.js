'use strict';
// Motiv-Werkstatt — Lauf-Historien der beiden KI-Jobs plus der Brainstorm-Delta-
// Cache. Die deterministische Konsistenz-Messung (lib/motif-consistency.js) hat
// bewusst KEINE Historie: sie ist eine Messung auf dem aktuellen Stand und wird
// bei jedem Board-Load frisch gerechnet.

const { db } = require('../connection');
// Migrationen vor den prepare()-Aufrufen erzwingen (wie db/schema.js & Co.): das
// Modul bereitet seine Statements beim Laden vor — ohne die Kette fehlt auf einer
// noch nicht migrierten DB die Tabelle und der Require wirft.
require('../migrations');
const { NOW_ISO_SQL } = require('../now');
const { parseJsonCol } = require('../../lib/json-col');
const { makeRunHistory } = require('../run-history');

// ── KI-Lauf-Historien ────────────────────────────────────────────────────────
// Brainstorm: persistierte Motiv-Brainstorm-Läufe pro (Buch, User), Insert beim
// Job-Complete in routes/jobs/motif-brainstorm.js, List/Get/Delete via
// /motifs/brainstorm-runs. Buchweit, kein Sub-Scope (der Brainstorm schlägt neue
// Motive/Themen vor, hängt an keinem einzelnen Motiv).
// Consistency: Spiegel der Plot-Variante, Insert in routes/jobs/motif-consistency.js.
// NUR die KI-Schicht wird historisiert: die deterministischen Befunde sind eine
// Messung auf dem aktuellen Stand (lib/motif-consistency.js) und werden bei jedem
// Board-Load frisch gerechnet.
const brainstormRuns = makeRunHistory({ table: 'motif_brainstorm_runs', countCol: 'vorschlag_count', countArg: 'vorschlagCount' });
const consistencyRuns = makeRunHistory({ table: 'motif_consistency_runs', countCol: 'konflikt_count', countArg: 'konfliktCount' });

// ── KI-Brainstorm Delta-Cache ────────────────────────────────────────────────
// Pro Chunk (Kapitel bzw. __singlepass__) der rohe Modell-Output, keyed auf
// pages_sig (page_id:updated_at + Settings + Kapitelname + Modell/Prompt-Version).
// pages_sig ist NICHT im PK → INSERT OR REPLACE ueberschreibt die Chunk-Zeile bei
// Aenderung (keine Akkumulation). Analog chapter_extract_cache. Roher Output VOR
// seen-Dedup — die Dedup laeuft jeden Lauf frisch (siehe motif-brainstorm.js).
const _stmtLoadBrainstormCache = db.prepare(`
  SELECT result_json FROM motif_brainstorm_cache
   WHERE book_id = ? AND user_email = ? AND provider = ? AND chunk_key = ? AND pages_sig = ?
`);
const _stmtSaveBrainstormCache = db.prepare(`
  INSERT OR REPLACE INTO motif_brainstorm_cache
    (book_id, user_email, provider, chunk_key, pages_sig, result_json, cached_at)
  VALUES (?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL})
`);
const _stmtDeleteBrainstormCache = db.prepare(
  'DELETE FROM motif_brainstorm_cache WHERE book_id = ? AND user_email = ?'
);
const _stmtDeleteBrainstormCacheProvider = db.prepare(
  'DELETE FROM motif_brainstorm_cache WHERE book_id = ? AND user_email = ? AND provider = ?'
);

function loadBrainstormCache(bookId, userEmail, chunkKey, pagesSig, provider = '') {
  const row = _stmtLoadBrainstormCache.get(parseInt(bookId), userEmail || '', provider || '', chunkKey, pagesSig);
  if (!row) return null;
  return parseJsonCol(row.result_json);
}
function saveBrainstormCache(bookId, userEmail, chunkKey, pagesSig, result, provider = '') {
  _stmtSaveBrainstormCache.run(
    parseInt(bookId), userEmail || '', provider || '', chunkKey, pagesSig, JSON.stringify(result),
  );
}
// provider gesetzt: nur dessen Zeilen (ein frischer Lauf mit Claude räumt den
// Cache eines lokalen Modells nicht mit ab — der Provider steckt im PK).
function deleteBrainstormCache(bookId, userEmail, provider = null) {
  if (provider != null) {
    return _stmtDeleteBrainstormCacheProvider.run(parseInt(bookId), userEmail || '', provider || '').changes;
  }
  return _stmtDeleteBrainstormCache.run(parseInt(bookId), userEmail || '').changes;
}
// Nach einem VOLLSTÄNDIGEN Lauf: Chunk-Zeilen dieses Providers löschen, die der
// aktuelle Schnitt nicht mehr adressiert (Kapitel zerfällt in weniger Teile,
// Wechsel Single-/Multi-Pass, gelöschtes Kapitel). Sie würden nie wieder gelesen.
const _stmtListBrainstormCacheKeys = db.prepare(
  'SELECT chunk_key FROM motif_brainstorm_cache WHERE book_id = ? AND user_email = ? AND provider = ?'
);
const _stmtDeleteBrainstormCacheKey = db.prepare(
  'DELETE FROM motif_brainstorm_cache WHERE book_id = ? AND user_email = ? AND provider = ? AND chunk_key = ?'
);
const pruneBrainstormCache = db.transaction((bookId, userEmail, provider, keepKeys) => {
  const keep = new Set(keepKeys);
  const bid = parseInt(bookId);
  let n = 0;
  for (const { chunk_key } of _stmtListBrainstormCacheKeys.all(bid, userEmail || '', provider || '')) {
    if (!keep.has(chunk_key)) n += _stmtDeleteBrainstormCacheKey.run(bid, userEmail || '', provider || '', chunk_key).changes;
  }
  return n;
});

module.exports = {
  insertBrainstormRun: brainstormRuns.insert,
  listBrainstormRuns: brainstormRuns.list,
  getBrainstormRun: brainstormRuns.get,
  deleteBrainstormRun: brainstormRuns.remove,
  insertConsistencyRun: consistencyRuns.insert,
  listConsistencyRuns: consistencyRuns.list,
  getConsistencyRun: consistencyRuns.get,
  deleteConsistencyRun: consistencyRuns.remove,
  loadBrainstormCache, saveBrainstormCache, deleteBrainstormCache, pruneBrainstormCache,
};
