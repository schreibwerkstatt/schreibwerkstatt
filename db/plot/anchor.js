'use strict';
// Beat-Verankerung, Ist-Index (Facade: db/plot.js).

const { db } = require('../connection');
const { NOW_ISO_SQL, dbTsMs } = require('../now');
const { restoreStoredLearning, backfillStoredLearning } = require('../../lib/semantic-learning/runtime');
const { qMarks } = require('../../lib/validate');
const { abgleichRows, abgleichRowsForBeat, mergeAbgleich } = require('./abgleich');

// ── Ist-Index (plot_beat_occurrences) ───────────────────────────────────────
// Abgeleitete Beat-Verankerung: wo ein geplanter Beat semantisch/wörtlich im
// Buchtext auftaucht (Job beat-anchor). Full-Replace pro Beat je Lauf — kein
// Handpflegen, kein content_hash. Pendant zu motifs#replaceOccurrences.

// Lean-Liste für den Anchor-Job: die Felder, die als Query dienen, der Status
// für die Drift-Klassifikation und die Katalog-Figuren des Beats (`figure_ids`:
// geerbte Strang-Hauptfigur + explizit verlinkte) für den Figuren-Scope der Suche.
// Werkstatt-Figuren fehlen bewusst — sie stehen in keinem Erwähnungs-Index.
const _stmtListBeatsForAnchor = db.prepare(`
  SELECT b.id, b.titel, b.beschreibung, b.status, b.verworfen,
         t.figure_id AS thread_figure_id,
         (SELECT group_concat(bf.figure_id) FROM plot_beat_figures bf WHERE bf.beat_id = b.id) AS linked_figure_ids
    FROM plot_beats b
    LEFT JOIN plot_threads t ON t.id = b.thread_id
   WHERE b.book_id = ? AND b.user_email = ?
`);
function listBeatsForAnchor(bookId, userEmail) {
  return _stmtListBeatsForAnchor.all(parseInt(bookId), userEmail).map(({ thread_figure_id, linked_figure_ids, ...b }) => {
    const ids = [thread_figure_id, ...String(linked_figure_ids || '').split(',')]
      .map(Number).filter(n => Number.isInteger(n) && n > 0);
    return { ...b, figure_ids: [...new Set(ids)] };
  });
}

// Wo im Text kommen diese Figuren vor? Abschnitte über den Erwähnungs-Index
// (page_figure_mentions), Szenen über scene_figures. Speist `restrictTo` der
// semantischen Suche: ein Beat-Beleg muss dort liegen, wo seine Figur auftritt —
// sonst bestätigt ein thematisch ähnlicher Abschnitt über eine andere Figur den
// Beat. `null` = kein Scope (keine Figur, oder die Figuren stehen in keinem
// Index — ein leerer Scope hiesse sonst «nirgends im Text»).
function anchorFigureScope(figureIds) {
  const ids = (figureIds || []).map(Number).filter(n => Number.isInteger(n) && n > 0);
  if (!ids.length) return null;
  const ph = qMarks(ids);
  const page = db.prepare(`SELECT DISTINCT page_id FROM page_figure_mentions WHERE figure_id IN (${ph})`).all(...ids).map(r => r.page_id);
  const scene = db.prepare(`SELECT DISTINCT scene_id FROM scene_figures WHERE figure_id IN (${ph})`).all(...ids).map(r => r.scene_id);
  if (!page.length && !scene.length) return null;
  return { page, scene };
}

const _stmtDeleteOccForBeat = db.prepare('DELETE FROM plot_beat_occurrences WHERE beat_id = ?');
const _stmtInsertBeatOcc = db.prepare(`
  INSERT INTO plot_beat_occurrences (beat_id, book_id, kind, page_id, scene_id, score, rerank_score, snippet, source, learning_json, hidden, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL})
`);

// Full-Replace der Fundstellen eines Beats (ein Anchor-Ergebnis). rows:
// [{ kind:'page'|'scene', pageId?, sceneId?, score, snippet, source, rerankScore? }],
// bester Beleg zuerst — die Leser behalten diese Reihenfolge (_OCC_ORDER).
// score = roher Cosinus (semantisch) bzw. null (wörtlicher FTS-Treffer).
// rerankScore = Cross-Encoder-Wert (null ohne Bewertung) — speist die abgestufte
// Bestätigung (plot.anchor.confirm_min_rerank) am Lese-Chokepoint.
// hidden = vom gelernten Gate verworfen: gespeichert, damit der User es im
// Fundstellen-Popover einblenden und korrigieren kann; zählt nie als Beleg.
// Rückgabe false, wenn der Beat inzwischen gelöscht ist (Lauf überholt von einem
// Delete) — dann wird nichts geschrieben statt am FK zu scheitern.
const _stmtBeatExists = db.prepare('SELECT 1 FROM plot_beats WHERE id = ?');
const replaceBeatOccurrences = db.transaction((beatId, bookId, rows) => {
  if (!_stmtBeatExists.get(parseInt(beatId))) return false;
  _stmtDeleteOccForBeat.run(parseInt(beatId));
  for (const r of rows || []) {
    const isPage = r.kind === 'page';
    _stmtInsertBeatOcc.run(
      parseInt(beatId), parseInt(bookId), r.kind,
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

// Alle Fundstellen der Beats eines Buchs am Stück (Seiten-/Szenen-Kontext via
// JOIN, kein Snapshot) → Map beat_id → { count, top[] }. Der Board-Payload hängt
// count + die Top-Treffer (nach Score) an jeden Beat fürs Drift-Badge. Szenen
// erben ihre Seite (figure_scenes.page_id) fürs Anspringen.
const _OCC_SELECT = `
  SELECT o.beat_id, o.book_id, o.kind, o.score, o.rerank_score, o.snippet, o.source, o.learning_json, o.hidden,
         COALESCE(o.page_id, s.page_id) AS page_id,
         COALESCE(p.page_name, sp.page_name) AS page_name,
         s.titel AS scene_titel, b.titel AS beat_titel, b.beschreibung AS beat_beschreibung
    FROM plot_beat_occurrences o
    JOIN plot_beats b ON b.id = o.beat_id
    LEFT JOIN pages p         ON p.page_id = o.page_id
    LEFT JOIN figure_scenes s ON s.id = o.scene_id
    LEFT JOIN pages sp        ON sp.page_id = s.page_id
`;
// Reihenfolge = Schreibreihenfolge des Anker-Laufs (stärkster Beleg zuerst). Der
// Lauf ordnet nach Text UND Inhaltsangabe; der gespeicherte rerank_score trägt nur
// den Textwert, eine Sortierung danach verlöre den Rang. Popover, Consistency-
// Marker und Zeit-Vorschlag lesen alle top[0].
const _OCC_ORDER = 'ORDER BY o.id';
const _stmtBeatOccForBook = db.prepare(`${_OCC_SELECT} WHERE b.book_id = ? AND b.user_email = ? ${_OCC_ORDER}`);
const _stmtBeatOccForBeat = db.prepare(`${_OCC_SELECT} WHERE o.beat_id = ? ${_OCC_ORDER}`);
const BEAT_OCC_TOP_N = 8;
// Ausgeblendete Fundstellen nicht auf 8 kappen: jede muss im Popover per 👍
// korrigierbar sein. Ein Anker-Lauf speichert je Beat höchstens TOP_K (25,
// routes/jobs/beat-anchor.js) Treffer — der Deckel ist nur ein Netz.
const BEAT_OCC_HIDDEN_N = 25;
// opts.minScore: Score-Floor (0 = aus) — blendet schwache semantische Treffer aus
// count UND top aus, damit Drift-Badge-Zahl und Popover-Liste konsistent bleiben.
// `score` ist der rohe Cosinus (beat-anchor.js speichert semScore), der Floor
// vergleicht also Cosinus gegen Cosinus. FTS-/Trigger-Treffer haben score=null
// (wörtlicher Match) → nie vom Floor betroffen.
// opts.navigableOnly: nicht anspringbare Fundstellen (Szene ohne verknüpfte Seite,
// page_id null) überspringen — ein Ziel ohne Seite kann man nicht öffnen.
// Vom gelernten Gate ausgeblendete Fundstellen zählen nie (count, top,
// bestRerank). opts.includeHidden: sie zusätzlich als `hidden[]`/`hiddenCount`
// liefern — nur fürs Board (Popover «Ausgeblendete anzeigen»). Dann gibt es auch
// Einträge mit count 0; jeder andere Leser bekommt nur Beats mit Beleg.
// Hier fliesst auch die KI-Prüfung am Volltext ein (./abgleich.js): ein geprüfter
// Abschnitt steht zuoberst, `geprueft`/`abgleich` tragen ihr Ergebnis.
function beatOccurrenceMap(bookId, userEmail, opts = {}) {
  return mergeAbgleich(_aggregateOcc(_stmtBeatOccForBook.all(parseInt(bookId), userEmail), { ...opts, userEmail }),
    abgleichRows(bookId, userEmail), opts);
}

// Dieselbe Aggregation für EINEN Beat (Antwort von POST/PATCH /plot/beats — ohne
// buchweiten Scan). Rückgabe { count, top[] } (count 0 / top [] ohne Fundstellen).
function beatOccurrenceEntry(beatId, opts = {}) {
  return mergeAbgleich(_aggregateOcc(_stmtBeatOccForBeat.all(parseInt(beatId)), opts), abgleichRowsForBeat(beatId), opts).get(parseInt(beatId))
    || { count: 0, top: [], bestRerank: null, ...(opts.includeHidden ? { hidden: [], hiddenCount: 0 } : {}) };
}

function _aggregateOcc(rows, opts) {
  const minScore = Number(opts.minScore) || 0;
  const navigableOnly = !!opts.navigableOnly;
  const includeHidden = !!opts.includeHidden;
  const userEmail = opts.userEmail || null;
  // Lernmetadaten älterer Zeilen (ohne learning_json) über ALLE gespeicherten
  // Fundstellen eines Beats nachrechnen, nicht über die gefilterte Top-Liste:
  // Rang, Kandidatenzahl und Abstände entsprechen so dem Anchor-Lauf. Läuft nur
  // für Beats, denen semantische Zeilen ohne Metadaten fehlen.
  const byBeat = new Map();
  for (const r of rows) {
    if (!byBeat.has(r.beat_id)) byBeat.set(r.beat_id, []);
    byBeat.get(r.beat_id).push(r);
  }
  const map = new Map();
  const tops = [];
  for (const [beatId, group] of byBeat) {
    const first = group[0];
    const query = [first?.beat_titel, first?.beat_beschreibung].filter(Boolean).join('. ');
    const bookId = opts.bookId || first?.book_id || null;
    const filled = backfillStoredLearning(group, { task: 'beat', userEmail, bookId, queryText: query });
    const e = { count: 0, top: [], bestRerank: null };
    if (includeHidden) { e.hidden = []; e.hiddenCount = 0; }
    for (const r of filled) {
      if (navigableOnly && !r.page_id) continue;
      if (minScore > 0 && r.score != null && r.score < minScore) continue;
      if (r.hidden) {
        if (!includeHidden) continue;
        e.hiddenCount += 1;
        if (e.hidden.length < BEAT_OCC_HIDDEN_N) e.hidden.push(_occRow(r, bookId));
        continue;
      }
      e.count += 1;
      // Bester Cross-Encoder-Wert über ALLE gezählten Treffer (nicht nur top) —
      // speist die abgestufte Bestätigung (classifyBeatAnchor). null = kein Treffer
      // bewertet (Reranker aus beim Lauf) → Klassifikation fällt auf Cosinus zurück.
      if (r.rerank_score != null && (e.bestRerank == null || r.rerank_score > e.bestRerank)) e.bestRerank = r.rerank_score;
      if (e.top.length < BEAT_OCC_TOP_N) e.top.push(_occRow(r, bookId));
    }
    if (!e.count && !e.hiddenCount) continue;
    map.set(beatId, e);
    tops.push(e);
  }
  // Labels einmal je Buch statt je Beat lesen: alle Top-Zeilen in einem Aufruf.
  const lists = tops.flatMap(e => (e.hidden ? [[e, 'top'], [e, 'hidden']] : [[e, 'top']]));
  const flat = lists.flatMap(([e, key]) => e[key]);
  if (flat.length) {
    const bookId = opts.bookId || flat[0]._bookId;
    const restored = restoreStoredLearning(flat, { task: 'beat', userEmail, bookId });
    let ix = 0;
    for (const [e, key] of lists) {
      const n = e[key].length;
      e[key] = restored.slice(ix, ix + n).map(({ _bookId, ...row }) => row);
      ix += n;
    }
  }
  return map;
}

function _occRow(r, bookId) {
  return {
    kind: r.kind, page_id: r.page_id, page_name: r.page_name,
    scene_titel: r.scene_titel, snippet: r.snippet, score: r.score, rerank: r.rerank_score, source: r.source,
    learning_json: r.learning_json, _bookId: bookId,
  };
}

// Stale-Heuristik fürs „Verankerung aktualisieren"-Angebot: gibt es Beats, deren
// Anker-relevanter Inhalt sich seit dem letzten Anchor-Lauf geändert hat (oder lief
// noch nie einer)?
//
// Zeitpunkt des letzten Laufs: Start des jüngsten erfolgreich beendeten
// `beat-anchor`-Jobs dieses (Buch, User) aus job_runs — ein Lauf mit 0 Fundstellen
// zählt damit genauso als „gelaufen" wie einer mit Treffern (aus den Fundstellen
// allein wäre er unsichtbar). Der START, nicht das Ende: ein während des Laufs
// geänderter Beat gilt danach weiter als veraltet. job_runs wird nach der Aufbewahrungsfrist
// geprunt; der Nacht-Cron (anchorAllBooks) verankert jeden Scope mit Beats täglich
// neu, und MAX(occurrences.created_at) bleibt als zweite Quelle — verschwindet die
// Spur trotzdem, bietet die Karte schlimmstenfalls einen überflüssigen Neulauf an.
//
// Inhaltszeit: plot_beats.content_updated_at — gestempelt nur von titel/
// beschreibung/status/verworfen (ANCHOR_CONTENT_COLS), nicht von DnD, Fork oder
// Kapitel/Intensität/Figuren. Berücksichtigt werden die Beats, die verankert werden
// (nicht verworfen, Status in `statuses`), PLUS Beats, die noch Fundstellen tragen
// (deren Rückstufung/Verwerfen räumt erst der nächste Lauf ab).
// `statuses` = immer `im_buch`; zusätzlich `geplant`, wenn die Promotion-Erkennung
// aktiv ist (plot.anchor.promote_min_score > 0 — der Aufrufer entscheidet, damit
// die reine DB-Schicht die App-Setting nicht lesen muss).
const _STALE_ALLOWED_STATUS = new Set(['im_buch', 'geplant']);
const _stmtLastAnchorRun = db.prepare(`
  SELECT MAX(COALESCE(started_at, queued_at)) AS t FROM job_runs
   WHERE type = 'beat-anchor' AND status = 'done' AND book_id = ? AND user_email = ?
`);
const _stmtLastOccCreated = db.prepare(`
  SELECT MAX(o.created_at) AS t FROM plot_beat_occurrences o
    JOIN plot_beats b ON b.id = o.beat_id
   WHERE b.book_id = ? AND b.user_email = ?
`);
// Verankerbare Beats + jüngste Inhaltszeit für eine Status-Menge. Die Menge ist
// eine Teilmenge von _STALE_ALLOWED_STATUS — höchstens drei Varianten, darum je
// Platzhalter-Anzahl einmal vorbereitet statt pro Aufruf.
const _stmtStaleContent = new Map();
function _staleContentStmt(n) {
  if (!_stmtStaleContent.has(n)) {
    const ph = Array.from({ length: n }, () => '?').join(',');
    _stmtStaleContent.set(n, db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM plot_beats WHERE book_id = ? AND user_email = ? AND verworfen = 0 AND status IN (${ph})) AS beats,
        (SELECT MAX(b.content_updated_at) FROM plot_beats b
          WHERE b.book_id = ? AND b.user_email = ?
            AND ((b.verworfen = 0 AND b.status IN (${ph}))
                 OR EXISTS (SELECT 1 FROM plot_beat_occurrences o WHERE o.beat_id = b.id))) AS content_max
    `));
  }
  return _stmtStaleContent.get(n);
}

// Zeitpunkt des jüngsten Anker-Laufs in ms (job_runs-Start oder jüngste Fundstelle,
// das Spätere) oder null = nie verankert.
function _lastRunMs(bid, userEmail) {
  const ms = Math.max(
    dbTsMs(_stmtLastAnchorRun.get(bid, userEmail)?.t) ?? -Infinity,
    dbTsMs(_stmtLastOccCreated.get(bid, userEmail)?.t) ?? -Infinity,
  );
  return Number.isFinite(ms) ? ms : null;
}

function _staleFor(bid, userEmail, statuses, runMs) {
  const allowed = [...new Set(statuses.filter(s => _STALE_ALLOWED_STATUS.has(s)))];
  if (!allowed.length) return false;
  const r = _staleContentStmt(allowed.length).get(bid, userEmail, ...allowed, bid, userEmail, ...allowed);
  if (!r || !r.beats) return false;          // nichts zu verankern → nicht stale
  if (runMs == null) return true;            // noch nie gelaufen
  const contentMs = dbTsMs(r.content_max);
  return contentMs != null && contentMs > runMs; // Inhalt seit letztem Lauf geändert
}

// Beide Board-Werte (`beatAnchor.stale` + `.ranAt`) aus EINEM Lauf-Zeitpunkt —
// der Board-Load fragt job_runs und die Fundstellen so nur einmal ab.
function beatAnchorState(bookId, userEmail, statuses = ['im_buch']) {
  const bid = parseInt(bookId);
  const runMs = _lastRunMs(bid, userEmail);
  return {
    stale: _staleFor(bid, userEmail, statuses, runMs),
    ranAt: runMs != null ? new Date(runMs).toISOString() : null,
  };
}

// Zeitpunkt des jüngsten Anker-Laufs (ISO) oder null = nie verankert. Speist
// `beatAnchor.ranAt` im Board-Payload: ohne je gelaufene Verankerung ist ein
// `im_buch`-Beat ohne Fundstelle „unbekannt", nicht „drift".
function beatAnchorLastRun(bookId, userEmail) {
  const runMs = _lastRunMs(parseInt(bookId), userEmail);
  return runMs != null ? new Date(runMs).toISOString() : null;
}
function beatAnchorStale(bookId, userEmail, statuses = ['im_buch']) {
  const bid = parseInt(bookId);
  return _staleFor(bid, userEmail, statuses, _lastRunMs(bid, userEmail));
}

// 👍 auf eine vom Lernmodell ausgeblendete Fundstelle: sofort Beleg, nicht erst
// im nächsten Anker-Lauf (der Lauf schützt sie dann über das Label). Treffer
// über die Lernmetadaten des bewerteten Laufs; nur Beats des bewertenden Kontos.
const _stmtUnhideBeatOcc = db.prepare(`
  UPDATE plot_beat_occurrences SET hidden = 0
   WHERE hidden = 1 AND book_id = ?
     AND beat_id IN (SELECT id FROM plot_beats WHERE book_id = ? AND user_email = ?)
     AND json_extract(learning_json, '$.modelKey') = ?
     AND json_extract(learning_json, '$.queryHash') = ?
     AND json_extract(learning_json, '$.targetHash') = ?
`);
function unhideLearnedBeatOccurrences(bookId, userEmail, meta) {
  const bid = parseInt(bookId);
  return _stmtUnhideBeatOcc.run(bid, bid, userEmail, meta.modelKey, meta.queryHash, meta.targetHash).changes;
}

module.exports = {
  listBeatsForAnchor, anchorFigureScope, replaceBeatOccurrences, beatOccurrenceMap, beatOccurrenceEntry, beatAnchorStale,
  beatAnchorLastRun, beatAnchorState, unhideLearnedBeatOccurrences,
};
