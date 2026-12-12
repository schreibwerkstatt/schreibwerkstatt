'use strict';
// Motiv-Werkstatt — Ist-Index (`motif_occurrences`): wo die Motiverkennung ein
// Motiv real im Text gefunden hat. Full-Replace pro Motiv je Scan; abgeleitet,
// nie von Hand gepflegt. Dazu die passiven Soll-Motive einer Seite (Lektorat).

const { db } = require('../connection');
// Migrationen vor den prepare()-Aufrufen erzwingen (wie db/schema.js & Co.): das
// Modul bereitet seine Statements beim Laden vor — ohne die Kette fehlt auf einer
// noch nicht migrierten DB die Tabelle und der Require wirft.
require('../migrations');
const { NOW_ISO_SQL } = require('../now');
const { parseTerms } = require('./terms');
const { restoreStoredLearning, backfillStoredLearning } = require('../../lib/semantic-learning/runtime');

// ── Ist-Index (motif_occurrences) ──────────────────────────────────────────

const _stmtDeleteOccForMotif = db.prepare('DELETE FROM motif_occurrences WHERE motif_id = ?');
const _stmtInsertOcc = db.prepare(`
  INSERT INTO motif_occurrences (motif_id, book_id, kind, page_id, scene_id, score, rerank_score, snippet, source, learning_json, hidden, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL})
`);

// Full-Replace der Fundstellen eines Motivs (ein Scan-Ergebnis). rows:
// [{ kind:'page'|'scene', pageId?, sceneId?, score, snippet, source, rerankScore? }].
// rerankScore = Cross-Encoder-Wert (null ohne Bewertung) — speist die geschichtete
// Dichte-Anzeige («N Fundstellen, davon M stark») und die Belegstellen-Auswahl
// des KI-Urteils. Filtern tut er nichts: die Trefferliste bleibt voll (Recall).
// Rückgabe false, wenn das Motiv inzwischen gelöscht ist (Scan überholt von einem
// Delete) — dann wird nichts geschrieben statt am FK zu scheitern.
// hidden = vom gelernten Gate verworfen: gespeichert, damit der User es im
// Motiv-Detail einblenden und korrigieren kann; zählt sonst nirgends.
const _stmtMotifExists = db.prepare('SELECT 1 FROM motifs WHERE id = ?');
const replaceOccurrences = db.transaction((motifId, bookId, rows) => {
  if (!_stmtMotifExists.get(parseInt(motifId))) return false;
  _stmtDeleteOccForMotif.run(parseInt(motifId));
  for (const r of rows || []) {
    const isPage = r.kind === 'page';
    _stmtInsertOcc.run(
      parseInt(motifId), parseInt(bookId), r.kind,
      isPage ? parseInt(r.pageId) : null,
      isPage ? null : parseInt(r.sceneId),
      r.score != null ? Number(r.score) : null,
      r.rerankScore != null ? Number(r.rerankScore) : null,
      r.snippet != null ? String(r.snippet).slice(0, 500) : null,
      r.source, r.learning ? JSON.stringify(r.learning) : null, r.hidden ? 1 : 0,
    );
  }
  return true;
});

// Fundstellen-Zahl pro Motiv fürs Graph-Rendering (Ist-Dichte). Optionaler Score-
// Floor blendet schwache semantische Treffer aus (Ist-Dichte + Geist-Erkennung
// respektieren die Schwelle live); wörtliche Trigger-Treffer (score=null) zählen immer.
// avg_score = mittlere Übereinstimmung der Fundstellen (Cosinus 0..1); wörtliche
// Trigger-Treffer (score=null) sind exakte Matches → als 1.0 (100%) gewertet.
// Beides fliesst in die Graph-Knotengrösse (Dichte × Übereinstimmung).
// n_strong = Treffer mit Cross-Encoder-Wert ≥ STRONG_RERANK — die geschichtete
// Dichte-Anzeige («N Fundstellen, davon M stark»). Der Cosinus misst «gleiches
// Thema», der Reranker «diese Stelle trägt das Motiv»; gemessen am Buch «Der
// Amoklauf» (2026-12-10) lagen 69 % der angezeigten Treffer unter Rerank 0.05.
// reine Anzeige — die Ist-Dichte selbst bleibt ungefiltert (Recall).
const STRONG_RERANK = 0.2;
const _stmtOccCounts = db.prepare(`
  SELECT o.motif_id, COUNT(*) AS n, AVG(COALESCE(o.score, 1.0)) AS avg_score,
         SUM(CASE WHEN o.rerank_score >= ${STRONG_RERANK} THEN 1 ELSE 0 END) AS n_strong
    FROM motif_occurrences o
    JOIN motifs m ON m.id = o.motif_id
   WHERE m.book_id = ? AND m.user_email = ? AND o.hidden = 0
   GROUP BY o.motif_id
`);
const _stmtOccCountsFloor = db.prepare(`
  SELECT o.motif_id, COUNT(*) AS n, AVG(COALESCE(o.score, 1.0)) AS avg_score,
         SUM(CASE WHEN o.rerank_score >= ${STRONG_RERANK} THEN 1 ELSE 0 END) AS n_strong
    FROM motif_occurrences o
    JOIN motifs m ON m.id = o.motif_id
   WHERE m.book_id = ? AND m.user_email = ? AND o.hidden = 0
     AND (o.score IS NULL OR o.score >= ?)
   GROUP BY o.motif_id
`);
// Ist-Fundstellen pro (Motiv, Kapitel) fürs Präsenz-Raster der Buch-Übersicht
// (Kapitel × Motiv, analog zum kapitel-Breakdown von /locations). page-Treffer
// mappen über pages.chapter_id, scene-Treffer über figure_scenes.page_id →
// pages.chapter_id. Fundstellen ohne auflösbares Kapitel (chapter_id NULL) fallen
// im getGraph raus. Score-Floor wie bei den Gesamt-Counts (wörtliche Trigger immer).
const _stmtOccChapters = db.prepare(`
  SELECT o.motif_id, COALESCE(pp.chapter_id, sp.chapter_id) AS chapter_id, COUNT(*) AS n
    FROM motif_occurrences o
    JOIN motifs m ON m.id = o.motif_id
    LEFT JOIN pages pp ON pp.page_id = o.page_id
    LEFT JOIN figure_scenes s ON s.id = o.scene_id
    LEFT JOIN pages sp ON sp.page_id = s.page_id
   WHERE m.book_id = ? AND m.user_email = ? AND o.hidden = 0
   GROUP BY o.motif_id, COALESCE(pp.chapter_id, sp.chapter_id)
`);
const _stmtOccChaptersFloor = db.prepare(`
  SELECT o.motif_id, COALESCE(pp.chapter_id, sp.chapter_id) AS chapter_id, COUNT(*) AS n
    FROM motif_occurrences o
    JOIN motifs m ON m.id = o.motif_id
    LEFT JOIN pages pp ON pp.page_id = o.page_id
    LEFT JOIN figure_scenes s ON s.id = o.scene_id
    LEFT JOIN pages sp ON sp.page_id = s.page_id
   WHERE m.book_id = ? AND m.user_email = ? AND o.hidden = 0
     AND (o.score IS NULL OR o.score >= ?)
   GROUP BY o.motif_id, COALESCE(pp.chapter_id, sp.chapter_id)
`);
// Fundstellen-Detail eines Motivs (Seiten- + Szenen-Kontext via JOIN, kein Snapshot).
// chapter_id/chapter_name werden GENAU WIE in _stmtOccChapters aufgeloest
// (page-Treffer ueber pages.chapter_id, scene-Treffer ueber figure_scenes.page_id
// → pages.chapter_id). Sonst zaehlt das Kapitel-Verlaufsband einen Szenen-Fund in
// seiner Zelle, waehrend dieselbe Zelle im Detail leer bleibt — die Zahl und ihre
// Aufloesung muessen dieselbe Frage stellen.
const _stmtOccDetail = db.prepare(`
  SELECT o.id, o.book_id, o.kind, o.page_id, o.scene_id, o.score, o.rerank_score, o.snippet, o.source, o.learning_json, o.hidden,
         p.page_name,
         COALESCE(p.chapter_id, sp.chapter_id) AS chapter_id,
         COALESCE(c.chapter_name, sc.chapter_name) AS chapter_name,
         s.titel AS scene_titel, s.page_id AS scene_page_id,
         m.name AS motif_name, m.beschreibung AS motif_beschreibung
    FROM motif_occurrences o
    JOIN motifs m ON m.id = o.motif_id
    LEFT JOIN pages p    ON p.page_id = o.page_id
    LEFT JOIN chapters c ON c.chapter_id = p.chapter_id
    LEFT JOIN figure_scenes s ON s.id = o.scene_id
    LEFT JOIN pages sp    ON sp.page_id = s.page_id
    LEFT JOIN chapters sc ON sc.chapter_id = sp.chapter_id
   WHERE o.motif_id = ?
   ORDER BY (o.rerank_score IS NULL), o.rerank_score DESC, o.score DESC, o.id
`);

// minScore: Cosinus-Floor (0 = aus) — blendet schwache semantische Treffer aus.
// Wörtliche Trigger-Treffer (score=null) sind nie vom Floor betroffen (Exakt-Match).
// includeHidden: auch die vom gelernten Gate verworfenen Fundstellen (Flag
// `hidden: true`) — nur fürs Motiv-Detail, wo der User sie korrigiert. Alle
// anderen Leser (KI-Kontext, Konsistenz) sehen ausschliesslich Belege.
function listOccurrences(motifId, minScore = 0, userEmail = null, { includeHidden = false } = {}) {
  const rows = _stmtOccDetail.all(parseInt(motifId)).filter(r => includeHidden || !r.hidden);
  const floor = Number(minScore) || 0;
  const queryText = [rows[0]?.motif_name, rows[0]?.motif_beschreibung].filter(Boolean).join('. ');
  const bookId = rows[0]?.book_id || null;
  // Nachtrag älterer Zeilen über alle gespeicherten Fundstellen (wie der Scan),
  // erst danach der Floor — sonst hingen Rang und Abstände am Leseparameter.
  const filled = backfillStoredLearning(rows, { task: 'motif', userEmail, bookId, queryText });
  const filtered = floor <= 0 ? filled : filled.filter(r => r.score == null || r.score >= floor);
  const restored = restoreStoredLearning(filtered, { task: 'motif', userEmail, bookId });
  return restored.map(({ book_id, motif_name, motif_beschreibung, hidden, ...row }) =>
    (includeHidden ? { ...row, hidden: !!hidden } : row));
}

// Gibt es im Buch ueberhaupt eine Fundstelle? Trennt „nie gescannt" von „gescannt,
// nichts gefunden" NICHT — das kann der Index nicht wissen (kein Scan-Lauf-Journal).
// Genau darum ist die konservative Lesart Pflicht: ein leerer Index heisst
// ungeprueft, nicht abwesend (siehe lib/motif-consistency.js). Ohne Score-Floor:
// die Frage ist, ob der Scan lief, nicht wie stark seine Treffer sind.
// Ausgeblendete Fundstellen zählen hier mit: sie belegen, dass der Scan lief.
const _stmtHasOcc = db.prepare(`
  SELECT 1
    FROM motif_occurrences o
    JOIN motifs m ON m.id = o.motif_id
   WHERE m.book_id = ? AND m.user_email = ?
   LIMIT 1
`);
function hasOccurrences(bookId, userEmail) {
  return !!_stmtHasOcc.get(parseInt(bookId), userEmail);
}

// ── Soll-Motive einer Seite (passiver Lektorat-Kontext) ─────────────────────
// Motive, deren Soll-Brücke auf DIESE Seite (motif_pages) oder auf DEREN Kapitel
// bzw. eines seiner Oberkapitel (motif_chapters, Elternkette über
// chapters.parent_chapter_id) zeigt — ein Soll auf «Teil 1» gilt auch in «1.1». Reiner Hintergrundkontext für den Stil-Pass des
// Lektorats: motivtragende Formulierungen (wiederkehrende Bilder, Trigger-Terme)
// sollen NICHT als Wiederholung/Klischee/Stilfehler wegkorrigiert werden. Kein
// Ist-Index, kein Drift-Urteil — nur das geplante Soll. Pro Buch + User skopiert.
const _stmtPageMotifs = db.prepare(`
  SELECT DISTINCT m.id, m.name, m.beschreibung, m.trigger_terms, m.position, t.name AS theme_name
    FROM motifs m
    LEFT JOIN themes t ON t.id = m.theme_id
   WHERE m.book_id = ? AND m.user_email = ?
     AND (
       m.id IN (SELECT motif_id FROM motif_pages    WHERE page_id = ?)
       OR m.id IN (
         WITH RECURSIVE anc(chapter_id) AS (
           SELECT ? WHERE ? IS NOT NULL
           UNION
           SELECT c.parent_chapter_id FROM chapters c JOIN anc ON c.chapter_id = anc.chapter_id
            WHERE c.parent_chapter_id IS NOT NULL
         )
         SELECT motif_id FROM motif_chapters WHERE chapter_id IN (SELECT chapter_id FROM anc)
       )
     )
   ORDER BY m.position, m.id
`);
function getPageMotifs(bookId, chapterId, pageId, userEmail) {
  if (!bookId || !pageId || !userEmail) return [];
  const ch = chapterId ? parseInt(chapterId) : null;
  const rows = _stmtPageMotifs.all(parseInt(bookId), userEmail, parseInt(pageId), ch, ch);
  return rows.map(r => ({
    name: r.name,
    beschreibung: r.beschreibung,
    theme_name: r.theme_name,
    trigger_terms: parseTerms(r.trigger_terms),
  }));
}

// Aggregate für den Graph-Payload: Fundstellen-Zahl (+ ⌀ Übereinstimmung) je
// Motiv und ihre Kapitel-Aufschlüsselung. Der Score-Floor wirkt am Lese-
// Chokepoint — dieselbe Schwelle für Knotengrösse, Geist-Erkennung und Verlaufsband.
function occCounts(bookId, userEmail, floor = 0) {
  const bid = parseInt(bookId);
  return floor > 0 ? _stmtOccCountsFloor.all(bid, userEmail, floor) : _stmtOccCounts.all(bid, userEmail);
}
function occChapters(bookId, userEmail, floor = 0) {
  const bid = parseInt(bookId);
  return floor > 0 ? _stmtOccChaptersFloor.all(bid, userEmail, floor) : _stmtOccChapters.all(bid, userEmail);
}

// 👍 auf eine vom Lernmodell ausgeblendete Fundstelle: sofort Beleg, nicht erst
// im nächsten Scan (der Scan schützt sie dann über das Label). Treffer über die
// Lernmetadaten des bewerteten Laufs; nur Motive des bewertenden Kontos.
const _stmtUnhideOcc = db.prepare(`
  UPDATE motif_occurrences SET hidden = 0
   WHERE hidden = 1 AND book_id = ?
     AND motif_id IN (SELECT id FROM motifs WHERE book_id = ? AND user_email = ?)
     AND json_extract(learning_json, '$.modelKey') = ?
     AND json_extract(learning_json, '$.queryHash') = ?
     AND json_extract(learning_json, '$.targetHash') = ?
`);
function unhideLearnedOccurrences(bookId, userEmail, meta) {
  const bid = parseInt(bookId);
  return _stmtUnhideOcc.run(bid, bid, userEmail, meta.modelKey, meta.queryHash, meta.targetHash).changes;
}

module.exports = {
  replaceOccurrences, listOccurrences, hasOccurrences, getPageMotifs,
  occCounts, occChapters, STRONG_RERANK, unhideLearnedOccurrences,
};
