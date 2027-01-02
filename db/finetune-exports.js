'use strict';
// Fine-Tuning-Exporte (Migration 0350): Verlauf der erzeugten Trainingssets je
// Buch + User. Behalten werden die letzten KEEP_EXPORTS Sets, ältere fallen beim
// Speichern weg. Die Dateien liegen gzip-komprimiert (`data_gz`, JSONL schrumpft
// etwa um Faktor fünf); `bytes` ist die entpackte Grösse. Die Nutzdaten gehen
// NICHT in job.result, weil der generische Status-GET (/jobs/:id) die ganze
// result-Struktur serialisiert — bei einem grossen Buch Megabytes pro Poll.
//
// `fingerprint` hält den Buchstand fest, aus dem das Set entstand (Reihenfolge,
// Kapitel und `updated_at` jedes Abschnitts, dazu der Stand der Analyse:
// Figuren, Orte, Szenen, Ereignisse …, siehe analysisStamp). Weicht der aktuelle Stand ab,
// zeigt die Karte das Set als veraltet; neu generiert wird nur auf Klick.

const crypto = require('crypto');
const zlib = require('zlib');
const { promisify } = require('util');
const { db } = require('./connection');
require('./migrations');
const { requireUserEmail } = require('./write-helpers');
const { parseJsonCol } = require('../lib/json-col');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const KEEP_EXPORTS = 5;
const FINETUNE_FILE_KINDS = ['train', 'val', 'all', 'eval', 'val-facts', 'val-writing', 'val-persona', 'val-refusal', 'val-editor'];

// Stand der Analyse eines Buchs + Users: Anzahl, höchste ID und jüngster
// Zeitstempel je Quelltabelle des Exports, dazu ein Längen-Summand für Tabellen
// ohne `updated_at` (Ereignisse, Beziehungen). Eine neue Komplettanalyse, ein
// ausgemusterter Eintrag oder eine Handkorrektur verschiebt ihn. Kein Hash über
// die Inhalte: er läuft bei jedem Öffnen der Karte.
const ANALYSIS_STAMP_SQL = `SELECT
  (SELECT COUNT(*) || ':' || IFNULL(MAX(id), '') || ':' || IFNULL(MAX(updated_at), '') || ':' || IFNULL(SUM(stale), '')
     FROM figures WHERE book_id = @b AND user_email IS @u) AS figures,
  (SELECT COUNT(*) || ':' || IFNULL(MAX(id), '') || ':' || IFNULL(MAX(updated_at), '') || ':' || IFNULL(SUM(stale), '')
     FROM locations WHERE book_id = @b AND user_email IS @u) AS locations,
  (SELECT COUNT(*) || ':' || IFNULL(MAX(id), '') || ':' || IFNULL(MAX(updated_at), '') || ':' || IFNULL(SUM(stale), '')
     FROM figure_scenes WHERE book_id = @b AND user_email IS @u) AS scenes,
  (SELECT COUNT(*) || ':' || IFNULL(MAX(fe.id), '') || ':'
          || IFNULL(SUM(LENGTH(IFNULL(fe.ereignis, '')) + LENGTH(IFNULL(fe.bedeutung, '')) + LENGTH(IFNULL(fe.datum, ''))
                        + IFNULL(fe.chapter_id, 0) + IFNULL(fe.page_id, 0)), '')
     FROM figure_events fe JOIN figures f ON f.id = fe.figure_id WHERE f.book_id = @b AND f.user_email IS @u) AS events,
  (SELECT COUNT(*) || ':' || IFNULL(MAX(id), '') || ':'
          || IFNULL(SUM(LENGTH(IFNULL(typ, '')) + LENGTH(IFNULL(beschreibung, ''))), '')
     FROM figure_relations WHERE book_id = @b AND user_email IS @u) AS relations,
  (SELECT COUNT(*) || ':' || IFNULL(SUM(fa.haeufigkeit), '')
     FROM figure_appearances fa JOIN figures f ON f.id = fa.figure_id WHERE f.book_id = @b AND f.user_email IS @u) AS appearances,
  (SELECT COUNT(*) FROM figure_tags ft JOIN figures f ON f.id = ft.figure_id WHERE f.book_id = @b AND f.user_email IS @u) AS tags,
  (SELECT COUNT(*) FROM location_chapters lc JOIN locations l ON l.id = lc.location_id WHERE l.book_id = @b AND l.user_email IS @u) AS loc_chapters,
  (SELECT COUNT(*) FROM location_figures lf JOIN locations l ON l.id = lf.location_id WHERE l.book_id = @b AND l.user_email IS @u) AS loc_figures,
  (SELECT COUNT(*) FROM scene_figures sf JOIN figure_scenes fs ON fs.id = sf.scene_id WHERE fs.book_id = @b AND fs.user_email IS @u) AS scene_figures,
  (SELECT COUNT(*) FROM scene_locations sl JOIN figure_scenes fs ON fs.id = sl.scene_id WHERE fs.book_id = @b AND fs.user_email IS @u) AS scene_locations,
  (SELECT COUNT(*) || ':' || IFNULL(MAX(id), '') || ':' || IFNULL(MAX(updated_at), '')
     FROM world_facts WHERE book_id = @b AND user_email IS @u) AS world_facts,
  (SELECT COUNT(*) || ':' || IFNULL(MAX(id), '') || ':' || IFNULL(MAX(updated_at), '')
     FROM songs WHERE book_id = @b AND user_email IS @u) AS songs,
  (SELECT COUNT(*) || ':' || IFNULL(MAX(id), '') || ':' || IFNULL(MAX(updated_at), '')
     FROM storylines WHERE book_id = @b) AS storylines,
  (SELECT COUNT(*) || ':' || IFNULL(MAX(updated_at), '')
     FROM page_summaries WHERE book_id = @b) AS summaries,
  (SELECT COUNT(*) || ':' || IFNULL(MAX(cached_at), '')
     FROM chapter_extract_cache WHERE book_id = @b AND user_email = @ue) AS chapter_extract,
  (SELECT COUNT(*) || ':' || IFNULL(MAX(cached_at), '')
     FROM book_extract_cache WHERE book_id = @b AND user_email = @ue) AS book_extract`;

function analysisStamp(bookId, userEmail) {
  const row = db.prepare(ANALYSIS_STAMP_SQL).get({ b: bookId, u: userEmail ?? null, ue: userEmail || '' });
  return Object.values(row).join('|');
}

// Pages aus loadOrderedBookContents (Lesereihenfolge, ohne ausgeschlossene
// Kapitel). Mit `{ bookId, userEmail }` zählt der Analyse-Stand mit
// (analysisStamp); Speichern und Vergleich müssen denselben Scope übergeben.
function bookFingerprint(pages, scope = null) {
  const h = crypto.createHash('sha1')
    .update(pages.map(p => `${p.id}:${p.chapter_id ?? ''}:${p.updated_at || ''}`).join('|'));
  if (scope?.bookId) h.update(`#${analysisStamp(scope.bookId, scope.userEmail)}`);
  return h.digest('hex');
}

function _row(r) {
  if (!r) return null;
  const stats = parseJsonCol(r.stats_json, {});
  return { id: r.id, createdAt: r.created_at, fingerprint: r.fingerprint, stats };
}

// Neuestes zuerst.
function listFinetuneExports(bookId, userEmail) {
  return db.prepare(`SELECT id, created_at, fingerprint, stats_json FROM finetune_exports
                     WHERE book_id = ? AND user_email = ? ORDER BY created_at DESC, id DESC`)
    .all(bookId, userEmail).map(_row);
}

// Ohne `id` das neueste Set.
function getFinetuneExport(bookId, userEmail, id) {
  if (id == null) return listFinetuneExports(bookId, userEmail)[0] || null;
  return _row(db.prepare(`SELECT id, created_at, fingerprint, stats_json FROM finetune_exports
                          WHERE id = ? AND book_id = ? AND user_email = ?`).get(id, bookId, userEmail));
}

// Entpackte Datei eines Sets, oder null, wenn die Art leer war.
async function readFinetuneFile(exportId, kind) {
  const r = db.prepare('SELECT data_gz FROM finetune_export_files WHERE export_id = ? AND kind = ?').get(exportId, kind);
  return r ? gunzip(r.data_gz) : null;
}

function deleteFinetuneExport(bookId, userEmail, id) {
  return db.prepare('DELETE FROM finetune_exports WHERE id = ? AND book_id = ? AND user_email = ?')
    .run(id, bookId, userEmail).changes > 0;
}

// `files`: { train, val, all, eval, 'val-facts', … } als JSONL-Strings; leere
// Arten werden nicht gespeichert. Komprimiert wird vor der Transaktion (async,
// blockiert den Event-Loop nicht), geschrieben wird in einer.
async function saveFinetuneExport(bookId, userEmail, { createdAt, fingerprint, stats, files }) {
  requireUserEmail(userEmail, 'saveFinetuneExport');
  const packed = [];
  for (const kind of FINETUNE_FILE_KINDS) {
    const text = files[kind];
    if (!text) continue;
    const buf = Buffer.from(text, 'utf8');
    packed.push([kind, await gzip(buf), buf.length]);
  }
  return db.transaction(() => {
    const { lastInsertRowid: id } = db.prepare(`INSERT INTO finetune_exports (book_id, user_email, fingerprint, stats_json, created_at)
                                                VALUES (?, ?, ?, ?, ?)`).run(bookId, userEmail, fingerprint, JSON.stringify(stats), createdAt);
    const ins = db.prepare('INSERT INTO finetune_export_files (export_id, kind, data_gz, bytes) VALUES (?, ?, ?, ?)');
    for (const [kind, data, bytes] of packed) ins.run(id, kind, data, bytes);
    db.prepare(`DELETE FROM finetune_exports WHERE book_id = ? AND user_email = ? AND id NOT IN (
                  SELECT id FROM finetune_exports WHERE book_id = ? AND user_email = ?
                  ORDER BY created_at DESC, id DESC LIMIT ?)`).run(bookId, userEmail, bookId, userEmail, KEEP_EXPORTS);
    return Number(id);
  })();
}

module.exports = {
  KEEP_EXPORTS, FINETUNE_FILE_KINDS, bookFingerprint, analysisStamp,
  listFinetuneExports, getFinetuneExport, readFinetuneFile, deleteFinetuneExport, saveFinetuneExport,
};
