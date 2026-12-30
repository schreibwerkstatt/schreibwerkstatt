'use strict';
// Textstand der Komplettanalyse (`komplett_page_state`): welcher Text eines Abschnitts
// zuletzt in den Katalog eines Users eingegangen ist. Geschrieben am Ende eines Laufs,
// gelesen von der Erkennung geänderter Abschnitte (lib/komplett-textstand.js).
const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { requireUserEmail } = require('./write-helpers');
const { lastKomplettRun } = require('./komplett-delta');
const { saveCheckpoint, loadCheckpoint, deleteCheckpoint } = require('./job-checkpoints');

// Marker «der Katalog entspricht der letzten Extraktion» (docs/komplett.md F5). Eigener
// Typ neben dem Phase-1-Checkpoint 'komplett-analyse', den das Job-Ende löscht.
const CONSOLIDATION_CP_TYPE = 'komplett-consolidation';

/** Der Katalog entspricht nicht mehr der letzten Extraktion: der Marker gilt nicht mehr.
 *  Schritte, die im letzten Volllauf ausfielen, bleiben vermerkt — ohne Signatur trifft er
 *  nie, und die Indikation im Dialog kennt den Grund weiter. */
function invalidateConsolidation(bookId, userEmail) {
  const offen = loadCheckpoint(CONSOLIDATION_CP_TYPE, bookId, userEmail)?.offen;
  if (offen?.length) saveCheckpoint(CONSOLIDATION_CP_TYPE, bookId, userEmail, { sig: null, offen });
  else deleteCheckpoint(CONSOLIDATION_CP_TYPE, bookId, userEmail);
}

const _load = db.prepare(`
  SELECT s.page_id, s.text_hash, s.analysed_at FROM komplett_page_state s
    JOIN pages p ON p.page_id = s.page_id
   WHERE p.book_id = ? AND s.user_email = ?
   ORDER BY s.page_id`);

/** Map page_id → { hash, at }: welcher Text zuletzt gelesen wurde ('' = nie vollständig
 *  ausgewertet) und wann der Lauf ihn festhielt. */
function loadPageReads(bookId, userEmail) {
  return new Map(_load.all(parseInt(bookId), userEmail || '').map(r => [r.page_id, { hash: r.text_hash, at: r.analysed_at }]));
}

/** Map page_id → text_hash. */
function loadPageStates(bookId, userEmail) {
  return new Map([...loadPageReads(bookId, userEmail)].map(([id, r]) => [id, r.hash]));
}

// INSERT … SELECT aus pages: ein während des Laufs gelöschter Abschnitt schreibt nichts,
// statt mit einem FK-Fehler den ganzen Stand zu verwerfen.
const _setClean = db.prepare(`
  INSERT INTO komplett_page_state (page_id, user_email, text_hash, analysed_at)
  SELECT page_id, ?, ?, ${NOW_ISO_SQL} FROM pages WHERE page_id = ?
  ON CONFLICT(page_id, user_email) DO UPDATE
    SET text_hash = excluded.text_hash, analysed_at = excluded.analysed_at`);
const _markUnclean = db.prepare(`
  INSERT INTO komplett_page_state (page_id, user_email, text_hash, analysed_at)
  SELECT page_id, ?, '', ${NOW_ISO_SQL} FROM pages WHERE page_id = ?
  ON CONFLICT(page_id, user_email) DO NOTHING`);

/** `clean`: vollständig ausgewertete Abschnitte ({ pageId, hash }). `unclean`: Abschnitte,
 *  deren Extraktion ausfiel — sie behalten ihren bisherigen Stand (der Katalog tut es
 *  auch); ohne einen bekommen sie den Marker '', der zu keinem Text passt. */
function savePageStates(userEmail, { clean = [], unclean = [] }) {
  const email = requireUserEmail(userEmail, 'savePageStates');
  db.transaction(() => {
    for (const { pageId, hash } of clean) _setClean.run(email, hash, pageId);
    for (const pageId of unclean) _markUnclean.run(email, pageId);
  })();
}

// Der Konsolidierungs-Checkpoint entsteht nur in einem Lauf mit allen Katalog-Schritten
// (job-komplett.js); ein Teil-Lauf, der offene Schritte vermerkt, setzt `teil`. Der Lauf, in dessen Zeit er fällt, ist also sicher ein Volllauf;
// einem späteren Teil-Lauf in job_runs sieht man seinen Umfang nicht an.
const _runOfMarker = db.prepare(`
  SELECT r.started_at FROM job_checkpoints c
    JOIN job_runs r ON r.type = 'komplett-analyse' AND r.book_id = c.book_id
     AND r.user_email = c.user_email AND r.status = 'done'
   WHERE c.job_type = '${CONSOLIDATION_CP_TYPE}' AND c.book_id = ? AND c.user_email = ?
     AND json_extract(c.data, '$.teil') IS NULL
     AND julianday(r.started_at) <= julianday(c.updated_at)
     AND julianday(r.ended_at) >= julianday(c.updated_at)
   ORDER BY r.started_at DESC LIMIT 1`);

// Jenseits der job_runs-Aufbewahrung ist nur das Laufende überliefert. Was während des
// Laufs gespeichert wurde, hat er nicht gelesen — darum so viel früher ansetzen.
const LAUFDAUER_MAX_MS = 12 * 3600 * 1000;

/** Vergleichsbasis für ein Buch ohne Textstand: Start des letzten Volllaufs.
 *  `sicher: false` = Umfang oder Start dieses Laufs sind nicht belegt. null = nie analysiert. */
function stateBaselineRun(bookId, userEmail) {
  const marked = _runOfMarker.get(parseInt(bookId), userEmail || '');
  if (marked) return { since: marked.started_at, sicher: true };
  const run = lastKomplettRun(bookId, userEmail);
  if (!run) return null;
  const since = run.started_at || new Date(Date.parse(run.ended_at) - LAUFDAUER_MAX_MS).toISOString();
  return { since, sicher: false };
}

module.exports = { CONSOLIDATION_CP_TYPE, invalidateConsolidation, loadPageReads, loadPageStates, savePageStates, stateBaselineRun };
