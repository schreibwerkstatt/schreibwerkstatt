'use strict';
// Volltextsuche-API.
//
// GET /search?q=...&kind=page,chapter&book_id=42&limit=50&offset=0&sort=relevance&locale=de
//   - ACL strikt: JOIN gegen book_access via session.user.email.
//   - book_id: viewer-Guard auf das Buch (Cross-Book-Suche unterbunden).
//   - kind: Komma-Liste aus VALID_KINDS (book/chapter/page/figure/location/
//           scene/idea/song/research/beat); Default = page,chapter (Spec-Default).
//   - Trigram-Fallback automatisch bei Single-Word-Zero-Hit (nur offset=0).
//   - sort: relevance (Default, bm25) | title_asc | title_desc | created |
//           updated | book_order — alles ausser Relevanz ordnet die ganze
//           Treffermenge (gedeckelt) in lib/search/sort.js; locale (de|en)
//           bestimmt den Titelvergleich.
//   - chapters: Komma-Liste von Kapitel-IDs (nur mit book_id) — nur Eintraege dieser
//           Kapitel samt Unterkapiteln (db/search-chapter-scope.js); gilt auch fuer
//           /search/semantic.
//   - closed_last=1: abgeschlossene Treffer (CLOSED_STATUS in lib/search/sort.js) hinter
//           alle uebrigen, vor dem Seitenschnitt (Command-Palette).
//   - Daten pro User (Figuren, Schauplaetze, Szenen, Ideen, Songs) nur aus dem
//     eigenen Bestand (lib/search.js#USER_KINDS).
//
// Response: { hits: [{ kind, entity_id, nav_id, book_id, title, snippet, rank, status? }],
//             fallback: boolean, more: boolean, truncated?: number }
//   - more: hinter dieser Seite liegen weitere Treffer (offset + limit).
//   - truncated: nur bei sort≠relevance/closed_last mit mehr als SORT_CAP
//                Treffern — sortiert wurden die SORT_CAP relevantesten.
//   - entity_id: INTEGER-PK der Tabelle (Index-Anker).
//   - nav_id:    ID, mit der die Oberflaeche den Treffer oeffnet — bei
//                figure/location die TEXT-ID (fig_id/loc_id), sonst = entity_id.
//                Siehe lib/search.js#attachNavIds.
//   - chapter_id, chapter: nur bei Abschnitten mit Kapitel (lib/search/page-chapters.js),
//                auch in der sinngemässen Suche.
//   - status:    Arbeitsstand bei Arten mit Stufe (Ideen, Recherche, Beats —
//                lib/search/sort.js#attachStatus), sonst fehlt das Feld;
//                archived: true bei archivierten Recherche-Fundstuecken.
//
// Logging: jede Volltextsuche schreibt eine Info-Zeile mit Suchtext
// (`_logFulltext`, Herkunft `src=palette` vs. Suchkarte); den in der Palette
// gewählten Treffer meldet POST /search/chosen (nur Log, keine Speicherung).

const express = require('express');
const { toIntId } = require('../lib/validate');
const { guardBook, sessionEmail, requireBook } = require('../lib/acl');
const bookAccess = require('../db/book-access');
const searchIndex = require('../lib/search');
const searchSort = require('../lib/search/sort');
const { attachChapters } = require('../lib/search/page-chapters');
const semanticChunks = require('../db/semantic-chunks');
const embed = require('../lib/embed');
const semanticRetrieval = require('../lib/semantic-retrieval');
const { db } = require('../db/connection');
const logger = require('../logger');
const { pageTitle } = require('../db/content-names');
const { snippetsForHits } = require('../lib/snippet-rerank');
const { decorateSemanticHits } = require('../lib/semantic-learning/runtime');
const pageSummaries = require('../db/page-summaries');
const { entityIdsInChapters } = require('../db/search-chapter-scope');

const router = express.Router();

const DEFAULT_KINDS = ['page', 'chapter'];
// Kinds, für die ein Embedding-Index existiert (semantische Suche).
const SEMANTIC_KINDS = ['page', 'scene', 'figure', 'research', 'location', 'fact'];

function _parseKinds(raw) {
  if (raw == null) return DEFAULT_KINDS;
  const s = String(raw).trim();
  if (!s || s === '*' || s === 'all') return Array.from(searchIndex.VALID_KINDS);
  const parts = s.split(',').map(x => x.trim()).filter(Boolean);
  const filtered = parts.filter(k => searchIndex.VALID_KINDS.has(k));
  return filtered.length ? filtered : DEFAULT_KINDS;
}

// Kapitel-Filter (`chapters=1,2`): null = Parameter fehlt oder ist leer, undefined =
// ungültig. Ungültiges wird abgelehnt, nie ignoriert — sonst käme still das ganze Buch.
const CHAPTERS_MAX = 1000;
function _parseChapters(raw) {
  const parts = String(raw ?? '').split(',').map(x => x.trim()).filter(Boolean);
  if (!parts.length) return null;
  const ids = parts.map(toIntId);
  return ids.length <= CHAPTERS_MAX && ids.every(Boolean) ? [...new Set(ids)] : undefined;
}
const _chapterLog = (chapters) => (chapters
  ? ` · Kapitel ${chapters.slice(0, 10).join(',')}${chapters.length > 10 ? '…' : ''}` : '');

// Eine Zeile je Volltextsuche mit dem Suchtext (Info-Level, Logging-Regel
// «so viel wie möglich»). Palette und Suchkarte suchen beim Tippen (entprellt),
// darum stehen auch Zwischenstände da; `via` trennt die Palette (`src=palette`)
// von der Suchkarte. JSON.stringify hält Zeilenumbrüche im Suchtext aus dem Log.
function _logFulltext(req, { q, bookId, chapters, kinds, sort, offset, result, ms }) {
  const via = req.query.src === 'palette' ? 'palette' : 'suche';
  const scope = bookId ? `buch ${bookId}${_chapterLog(chapters)}` : 'alle Bücher';
  const page = offset ? ` · ab ${offset}` : '';
  const fb = result.fallback ? ' · Trigram-Fallback' : '';
  logger.info(`[search] Volltext ${JSON.stringify(q)} via ${via} · ${scope} · ${kinds.join(',')} · ${sort}${page} → ${(result.hits || []).length} Treffer${result.more ? '+' : ''}${fb} (${ms} ms)`);
}

router.get('/', async (req, res) => {
  const email = sessionEmail(req);
  if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });

  const q = (req.query.q || '').toString().trim();
  if (q.length < 2) return res.json({ hits: [], fallback: false });
  if (q.length > 200) return res.status(400).json({ error_code: 'QUERY_TOO_LONG' });

  const bookId = req.query.book_id ? toIntId(req.query.book_id) : null;
  if (req.query.book_id && !bookId) return res.status(400).json({ error_code: 'INVALID_BOOK_ID' });

  if (bookId) {
    if (!guardBook(req, res, bookId, 'viewer')) return;
  }

  const kinds = _parseKinds(req.query.kind);
  const chapters = _parseChapters(req.query.chapters);
  if (chapters === undefined || (chapters && !bookId)) return res.status(400).json({ error_code: 'INVALID_VALUE' });
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  const sort = searchSort.parseSort(req.query.sort);
  const closedLast = req.query.closed_last === '1';

  let allowedBookIds = null;
  if (!bookId) {
    allowedBookIds = bookAccess.listBookIdsForUser(email).map(r => r.book_id);
    if (!allowedBookIds.length) return res.json({ hits: [], fallback: false });
  }

  const t0 = performance.now();
  try {
    const restrictTo = chapters ? entityIdsInChapters(bookId, chapters, kinds) : null;
    const scope = { allowedBookIds, kinds, bookId, limit, offset, user: email, restrictTo };
    const result = sort === 'relevance' && !closedLast
      ? searchIndex.query(q, scope)
      : await searchSort.querySorted(q, { ...scope, sort, closedLast, locale: String(req.query.locale || '') });
    _logFulltext(req, { q, bookId, chapters, kinds, sort: closedLast ? `${sort}+closed_last` : sort, offset, result, ms: Math.round(performance.now() - t0) });
    res.json({
      // nav_id = ID, mit der die Oberflaeche den Treffer oeffnet (siehe
      // lib/search.js#attachNavIds). Nur hier angehaengt, nicht in query():
      // die Server-Konsumenten des Index (Motiv-Scan, Beat-Verankerung,
      // semantische Fusion) navigieren nichts und sollen die Zusatz-Queries
      // nicht bezahlen.
      hits: searchSort.attachStatus(searchIndex.attachNavIds(result.hits || [])),
      fallback: !!result.fallback,
      more: !!result.more,
      // Sortierung ausserhalb der Relevanz ordnet hoechstens SORT_CAP Treffer
      // (lib/search/sort.js): die Zahl, wenn es mehr gab, sonst fehlt das Feld.
      ...(result.truncated ? { truncated: searchSort.SORT_CAP } : {}),
    });
  } catch (e) {
    logger.error(`[search] GET /search failed (${JSON.stringify(q)}): ${e.message}`);
    res.status(500).json({ error_code: 'SEARCH_FAILED' });
  }
});

// POST /search/chosen — Command-Palette und Suchkarte melden den gewählten Treffer
// (Enter/Klick) mit dem endgültigen Suchtext; nur eine Log-Zeile, keine Speicherung.
// Body: { q, mode ('fts' | 'semantic'), via ('palette' | 'suche'), kind ('all' =
// «Alle Treffer»), id, rank, shown, book_id, like_kind }. `like_kind` ersetzt `q` bei
// «ähnliche Stellen zu …».
const CHOSEN_KINDS = new Set(['all', 'summary', ...SEMANTIC_KINDS, ...searchIndex.VALID_KINDS]);
const chosenBody = express.json({ limit: '4kb' });
const _posInt = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : null; };
router.post('/chosen', chosenBody, (req, res) => {
  const email = sessionEmail(req);
  if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  const b = req.body || {};
  const q = (b.q || '').toString().trim().slice(0, 200);
  const semantic = b.mode === 'semantic';
  const likeKind = semantic && SEMANTIC_KINDS.includes(b.like_kind) ? b.like_kind : null;
  const kind = CHOSEN_KINDS.has(b.kind) ? b.kind : null;
  if ((!q && !likeKind) || !kind) return res.status(400).json({ error_code: 'INVALID_VALUE' });
  const bookId = b.book_id ? toIntId(b.book_id) : null;
  if (b.book_id && !bookId) return res.status(400).json({ error_code: 'INVALID_BOOK_ID' });
  if (bookId) {
    if (!guardBook(req, res, bookId, 'viewer')) return;
  }
  const id = _posInt(b.id);
  const rank = _posInt(b.rank);
  const shown = _posInt(b.shown);
  const target = kind === 'all' ? '«Alle Treffer» (Suchkarte)' : `${kind} ${id ?? '?'}`;
  const pos = rank ? ` · Rang ${rank}${shown ? `/${shown}` : ''}` : (shown ? ` · ${shown} gezeigt` : '');
  const what = likeKind ? `ähnlich zu ${likeKind}` : JSON.stringify(q);
  logger.info(`[search] ${semantic ? 'Sinngemäss' : 'Volltext'} gewählt ${what} via ${b.via === 'suche' ? 'suche' : 'palette'} → ${target}${pos} · ${bookId ? `buch ${bookId}` : 'alle Bücher'}`);
  res.status(204).end();
});

// Semantische Suche (Embedding-basiert, buch-skopiert). Zwei Eingänge:
//   ?q=…                    → Freitext, wird einmal embeddet
//   ?like_kind=…&like_id=…  → „ähnliche Stellen zu dieser Entität" (Seite/Szene/
//                             Figur/Schauplatz/Welt-Fakt/Recherche); nutzt den
//                             bereits indizierten Mittelvektor, KEIN Embedding-
//                             Call, und schliesst die Quelle aus. like_id ist bei
//                             Figur/Schauplatz die TEXT-ID (fig_id/loc_id) oder
//                             der PK; fremde/fehlende Quelle → 404.
// Immer book_id-Pflicht (Vektoren leben pro Buch) + viewer-ACL. Trefferformat
// spiegelt die FTS-Route: { kind, entity_id, nav_id, book_id, chunk_ix, title,
// snippet, score }, dazu `notIndexed` (Index fehlt/unvollständig → Hinweis statt
// „keine Treffer").
// Snippet fliesst im Frontend in denselben x-html-Sink wie der FTS-Snippet
// (search.html) → server-seitig escapen (Hard-Rule „x-html nur mit vorab-
// escaptem Content"). Anders als der FTS-Snippet trägt er KEIN <mark>-Highlight:
// semantische Treffer haben keine Wort-Offsets. Der Ausschnitt ist das Fenster mit
// den meisten Anfrage-Wörtern, sonst das nach dem Reranker passendste
// (lib/snippet-rerank.js), nicht der Anfang der 1500-Zeichen-Passage; `jump`
// trägt dasselbe Fenster als Klartext (unescaped, ohne «…») — daran sucht
// der Sprung die Stelle im Abschnitt (search-hit.js → gotoPageById → passage-highlight.js).
const { escHtml: _escHtml } = require('../lib/esm-bridge').escapeSync();

// Treffer-/Quell-Lookups der semantischen Suche. Szenen, Figuren, Schauplätze
// und Welt-Fakten sind Analyse-Daten PRO USER (`user_email`): ein Co-Autor sieht
// im selben Buch nur seine eigenen — Treffer wie Quelle werden darum auf
// (book_id, user_email) skopiert. Der Retrieval-Pfad filtert schon vor dem
// topK-Schnitt (Option `user`), sonst kämen nach diesem Filter zu wenige Treffer
// zurück; die Auflösung hier bleibt die zweite Schicht (Titel + Existenz). Recherche ist buch-geteilt, Seiten laufen über
// db/content-names (keine Roh-SQL auf `pages`). Lazy vorbereitet: das Modul wird
// vor dem Migrationslauf geladen.
let _stmts = null;
function _s() {
  if (_stmts) return _stmts;
  const owned = (cols, table) => db.prepare(
    `SELECT id, ${cols} FROM ${table} WHERE id = ? AND book_id = ? AND user_email IS ?`);
  _stmts = {
    scene: owned('titel AS title', 'figure_scenes'),
    figure: owned('name AS title', 'figures'),
    location: owned('name AS title', 'locations'),
    // Welt-Fakten haben keinen Titel — Subjekt + Fakt, gekürzt, sind die Beschriftung.
    fact: owned("TRIM(COALESCE(NULLIF(subjekt,'') || ': ', '') || fakt) AS title", 'world_facts'),
    // Recherche-Schnipsel haben keinen Pflichttitel — der Dateiname des
    // hochgeladenen PDFs ist dann die einzige Beschriftung, die der Treffer hat.
    research: db.prepare(
      "SELECT id, COALESCE(NULLIF(title,''), doc_name) AS title FROM research_items WHERE id = ? AND book_id = ?"),
    figureByPub: db.prepare('SELECT id FROM figures WHERE fig_id = ? AND book_id = ? AND user_email IS ?'),
    locationByPub: db.prepare('SELECT id FROM locations WHERE loc_id = ? AND book_id = ? AND user_email IS ?'),
  };
  return _stmts;
}

const _TITLE_MAX = 120;
const _SNIPPET_MAX = 300;

// `{ title }` der Entität, wenn sie zu diesem Buch (und bei User-Daten zu diesem
// User) gehört, sonst null. Eine verschobene Seite (anderes Buch) gilt als fremd.
function _ownedEntity(kind, id, bookId, email) {
  if (!id) return null;
  // `summary` = Inhaltsangabe eines Abschnitts, entity_id ist die page_id.
  if (kind === 'page' || kind === 'summary') {
    const row = pageTitle(id);
    return row && Number(row.book_id) === bookId ? row : null;
  }
  const st = _s();
  if (kind === 'research') return st.research.get(id, bookId) || null;
  if (!st[kind]) return null;
  return st[kind].get(id, bookId, email) || null;
}

// like_id → INTEGER-PK der Quell-Entität (oder null, wenn sie nicht in diesem
// Buch/bei diesem User liegt). Figuren und Schauplätze adressiert die Oberfläche
// über ihre TEXT-ID (fig_id/loc_id, z.B. „fig_1"); der Index führt den PK. Die
// TEXT-ID gewinnt, weil eine rein numerische fig_id sonst als fremder PK gelesen
// würde; ein ganzzahliger PK funktioniert weiterhin als Fallback.
function _resolveLikeId(kind, rawId, bookId, email) {
  const raw = String(rawId == null ? '' : rawId).trim();
  if (!raw || raw.length > 100) return null;
  const pub = kind === 'figure' ? 'figureByPub' : kind === 'location' ? 'locationByPub' : null;
  if (pub) {
    const row = _s()[pub].get(raw, bookId, email);
    if (row) return row.id;
  }
  const id = toIntId(raw);
  return id && _ownedEntity(kind, id, bookId, email) ? id : null;
}

async function _resolveSemanticHits(hits, bookId, email, query = '', { modeLike = false, signal, timings } = {}) {
  const out = [];
  // Erst Besitz auflösen, dann dekorieren: gelöschte, verschobene oder fremde
  // (Co-Autor-)Treffer dürfen weder Rangplätze noch Abstands-Features der
  // gelernten Nachordnung belegen. Die aufgelöste Zeile reist als `_row` am
  // Treffer mit, damit sie unten nicht ein zweites Mal aus der DB kommt.
  const owned = [];
  for (const h of hits) {
    const row = _ownedEntity(h.kind, h.entity_id, bookId, email);
    if (row) owned.push({ ...h, _row: row });
  }
  const decorated = decorateSemanticHits(owned, {
    task: 'search', userEmail: email, bookId, queryText: query, rank: true,
    extra: { modeLike: modeLike ? 1 : 0 },
  });
  // Inhaltsangaben (Kind `summary`) erscheinen als Abschnitts-Treffer: trifft
  // derselbe Abschnitt auch mit Text, zählt der Text-Treffer (er hat die Stelle);
  // sonst steht die Angabe als Ausschnitt, markiert `viaSummary`, ohne Sprung-
  // stelle (die Angabe kommt im Abschnitt nicht wörtlich vor). Jeder Abschnitts-
  // Treffer trägt seine Angabe als `inhalt` — die Karte zeigt sie unter dem Ausschnitt.
  const pageIds = new Set(decorated.filter(h => h.kind === 'page').map(h => h.entity_id));
  const summaries = decorated.some(h => h.kind === 'page' || h.kind === 'summary') ? pageSummaries.summaryMap(bookId) : null;
  const shown = decorated.filter(h => !(h.kind === 'summary' && pageIds.has(h.entity_id)));
  const windows = await snippetsForHits(shown, query, _SNIPPET_MAX, { signal, timings });
  for (const [i, h] of shown.entries()) {
    const viaSummary = h.kind === 'summary';
    const row = h._row;
    let title = String(row.title || '');
    if (title.length > _TITLE_MAX) title = title.slice(0, _TITLE_MAX - 1) + '…';
    const text = String(h.text || '');
    const win = windows[i];
    const sum = !viaSummary && h.kind === 'page' ? summaries?.get(h.entity_id) : null;
    out.push({
      kind: viaSummary ? 'page' : h.kind, entity_id: h.entity_id, book_id: bookId,
      chunk_ix: viaSummary ? null : (h.chunk_ix ?? null),
      ...(viaSummary ? { viaSummary: true, ...(summaries?.get(h.entity_id)?.stale ? { inhaltStale: true } : {}) } : {}),
      ...(sum ? { inhalt: sum.inhalt, ...(sum.stale ? { inhaltStale: true } : {}) } : {}),
      title, snippet: _escHtml(win.snippet),
      jump: viaSummary ? '' : text.slice(win.start, win.end).trim(),
      score: Math.round(h.score * 1000) / 1000,
      semScore: h.semScore ?? null, rerankScore: h.rerankScore ?? null,
      learningScore: h.learningScore ?? null, learningAccepted: h.learningAccepted ?? null,
      feedback: h.feedback || null,
    });
  }
  // Gleiche Aufloesung wie im FTS-Pfad: `semantic_chunks.entity_id` ist bei
  // `figure`/`location` der INTEGER-PK, die Karten kennen nur fig_id/loc_id.
  // Status-Plakette (Recherche) wie im FTS-Pfad.
  return searchSort.attachStatus(searchIndex.attachNavIds(attachChapters(out)));
}

// AbortController, der feuert, wenn der Client die Verbindung schliesst, bevor
// die Antwort raus ist (Tippen in der Suchbox verwirft die vorige Anfrage) —
// sonst liefen Embedding- und Rerank-Call für eine verworfene Anfrage zu Ende.
function _clientAbort(res) {
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableFinished) ac.abort(); });
  return ac;
}

// Eine Zeile je sinngemässe Suche mit der Zeit jeder Stufe (ms): Anfrage-Embedding,
// Vektor-Scan, Wortsuche, Auffüllen der Nur-Wort-Treffer, Reranker, Wahl der
// Ausschnitte per Reranker, Auflösen der Treffer. Steht auch bei Fehler/Abbruch —
// dann mit den Stufen bis dorthin.
// `Top 10 bis Rang N`: tiefste Pool-Position unter den zehn besten Reranker-
// Treffern; liegt sie oft nahe der Poolgrösse, brächte ein grösserer Pool mehr.
function _logSemanticTiming({ label, tm, total, hits, outcome }) {
  const part = (name, key) => (tm[key] != null ? `${name} ${tm[key]}` : null);
  const rr = tm.rerank != null
    ? `rerank ${tm.rerank}` + (tm.reranked ? ` (${tm.reranked} Kandidaten${tm.rerankDeepest ? `, Top 10 bis Rang ${tm.rerankDeepest}` : ''})` : '')
    : null;
  const stages = [part('embed', 'embed'), part('vektoren', 'vectors'), part('fts', 'fts'),
    part('füllen', 'fill'), rr,
    tm.snippets != null ? `ausschnitte ${tm.snippets} (${tm.snippetWindows} Fenster)` : null,
    part('auflösen', 'resolve')].filter(Boolean).join(', ');
  const pools = [tm.semHits != null ? `${tm.semHits} sem` : null, tm.ftsHits != null ? `${tm.ftsHits} fts` : null,
    tm.fused != null ? `${tm.fused} fusioniert` : null].filter(Boolean).join('/');
  logger.info(`[search] Sinngemäss ${label} ${total} ms: ${stages || '–'}${pools ? ` · Pool ${pools}` : ''} · ${outcome ?? `${hits} Treffer`}`);
}

router.get('/semantic', async (req, res) => {
  // Login prüft guardBook selbst (401 NOT_LOGGED_IN), EMBED_DISABLED erst nach
  // der ACL — ohne Buchzugriff verrät die Route nichts über die Konfiguration.
  const bookId = requireBook(req, res, req.query.book_id, 'viewer');
  if (!bookId) return;
  const email = sessionEmail(req);
  if (!embed.isEnabled()) return res.status(400).json({ error_code: 'EMBED_DISABLED' });

  // Eigene Kind-Liste statt _parseKinds: `fact` ist ein reiner Embedding-Kind
  // (kein FTS-Kind), und ohne kind-Parameter gelten alle indizierten Kinds.
  const rawKinds = String(req.query.kind || '').split(',').map(x => x.trim())
    .filter(k => SEMANTIC_KINDS.includes(k));
  const kinds = rawKinds.length ? rawKinds : SEMANTIC_KINDS;
  const topK = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);

  const chapters = _parseChapters(req.query.chapters);
  if (chapters === undefined) return res.status(400).json({ error_code: 'INVALID_VALUE' });

  const likeKind = String(req.query.like_kind || '').trim();
  const q = (req.query.q || '').toString().trim();
  const ac = _clientAbort(res);
  const signal = ac.signal;
  const tm = {};
  const t0 = performance.now();
  let outcome = null;
  let hitCount = 0;
  let logIt = false;
  let restrictTo = null;
  const resolveTimed = async (hits, query, opts = {}) => {
    const t = performance.now();
    const r = await _resolveSemanticHits(hits, bookId, email, query, { ...opts, signal, timings: tm });
    tm.resolve = Math.round(performance.now() - t) - (tm.snippets || 0);
    hitCount = r.length;
    return r;
  };

  try {
    if (chapters) restrictTo = entityIdsInChapters(bookId, chapters, [...kinds, 'summary']);
    if (likeKind) {
      if (!SEMANTIC_KINDS.includes(likeKind)) return res.status(400).json({ error_code: 'INVALID_LIKE_KIND' });
      // Quelle MUSS in diesem Buch (und bei User-Daten beim User) liegen, bevor
      // ihr Vektor gelesen wird — sonst liefe die Ähnlichkeitssuche mit dem
      // Vektor einer fremden Entität. Nicht vorhanden und fremd antworten gleich
      // (kein Existenz-Leak).
      const likeId = _resolveLikeId(likeKind, req.query.like_id, bookId, email);
      if (!likeId) return res.status(404).json({ error_code: 'LIKE_ENTITY_NOT_FOUND' });
      // „Ähnliche Stellen zu Entität": Retrieval über den gemittelten Entitäts-
      // Vektor, danach optionales Reranking gegen den Entitäts-Text (siehe
      // lib/semantic-retrieval#similarToEntity). Kein Hybrid — hier gibt es keinen
      // Anfragetext für die FTS-Seite.
      logIt = true;
      const sim = await semanticRetrieval.similarToEntity(bookId, likeKind, likeId, { kinds, topK, user: email, restrictTo, signal, timings: tm });
      const notIndexed = !!sim.notIndexed || !semanticRetrieval.indexReady(bookId);
      const likeQuery = semanticChunks.getEntityText(likeKind, likeId, embed.getConfig().model, 2000);
      const hits = sim.notIndexed ? [] : await resolveTimed(sim.hits, likeQuery, { modeLike: true });
      return res.json({ hits, mode: 'semantic', notIndexed });
    }
    if (q.length < 2) return res.json({ hits: [], mode: 'semantic' });
    if (q.length > 500) return res.status(400).json({ error_code: 'QUERY_TOO_LONG' });
    logIt = true;
    // Freitext: Retrieval → Hybrid-Fusion → Reranking (siehe lib/semantic-retrieval).
    // Mehrere getrennte Passagen je Entität: ein langer Abschnitt (ein Kapitel am
    // Stück) soll nicht nur seine eine beste Stelle zeigen. Jeder Treffer trägt
    // chunk_ix + Snippet der eigenen Passage.
    // Mit Abschnitten suchen auch die Inhaltsangaben mit (Kind `summary`): sie
    // finden ein Geschehen, das der Text nur umschreibt (docs/inhaltsangaben.md).
    const queryKinds = kinds.includes('page') ? [...kinds, 'summary'] : kinds;
    const raw = await semanticRetrieval.semanticQuery(bookId, q, {
      kinds: queryKinds, topK, user: email, restrictTo, perEntity: semanticRetrieval.PASSAGES_PER_ENTITY, signal,
      rerankGate: false, // Liste zum Lesen: Reranker ordnet nur (lib/semantic-retrieval#semanticQuery)
      timings: tm,
    });
    res.json({
      hits: await resolveTimed(raw, q), mode: 'semantic',
      notIndexed: !semanticRetrieval.indexReady(bookId),
    });
  } catch (e) {
    if (e.name === 'AbortError' || signal.aborted) { outcome = 'abgebrochen (neue Eingabe)'; return; }
    outcome = `Fehler: ${e.message}`;
    logger.error(`[search] GET /search/semantic failed: ${e.message}`);
    // Freitext: Endpunkt weg (Ausfall, offener Breaker) → die Wortsuche liefert,
    // was sie kann, statt einer leeren Fehlerkarte. `lexicalFallback` sagt der
    // Karte, dass das keine Bedeutungs-Treffer sind. Wortsuche im ODER-Modus wie
    // die Hybrid-Stufe (ganze Sätze als Anfrage).
    const lexical = !likeKind && q.length >= 2 ? _lexicalFallback(q, { bookId, kinds, topK, email, restrictTo }) : null;
    if (lexical?.length) return res.json({ hits: lexical, mode: 'semantic', lexicalFallback: true });
    res.status(503).json({ error_code: 'EMBED_UNAVAILABLE' });
  } finally {
    if (logIt) {
      const label = likeKind ? `ähnlich zu ${likeKind}` : JSON.stringify(q.length > 60 ? q.slice(0, 59) + '…' : q);
      _logSemanticTiming({ label: label + _chapterLog(chapters), tm, total: Math.round(performance.now() - t0), hits: hitCount, outcome });
    }
  }
});

// Wortsuche als Ersatz für die ausgefallene Bedeutungssuche (siehe oben). Nur die
// Kinds, die der Volltext-Index kennt (Welt-Fakten nicht). null/leer = nichts zu
// liefern — dann bleibt es bei der Fehlermeldung (eine leere Liste unter «Wort-
// suche» verschwiege, dass die eigentliche Suche ausgefallen ist).
function _lexicalFallback(q, { bookId, kinds, topK, email, restrictTo }) {
  const ftsKinds = kinds.filter(k => searchIndex.VALID_KINDS.has(k));
  if (!ftsKinds.length) return null;
  try {
    const r = searchIndex.query(q, { bookId, kinds: ftsKinds, limit: topK, anyTerms: true, user: email, restrictTo });
    return searchSort.attachStatus(searchIndex.attachNavIds(r.hits || []));
  } catch (e) {
    logger.warn(`[search] Wortsuche als Ersatz fehlgeschlagen: ${e.message}`);
    return null;
  }
}

router.get('/semantic/status', (req, res) => {
  const bookId = requireBook(req, res, req.query.book_id, 'viewer');
  if (!bookId) return;
  const email = sessionEmail(req);
  if (!embed.isEnabled()) return res.json({ enabled: false });

  const { model } = embed.getConfig();
  try {
    // staleCount user-skopiert: Analyse-Änderungen eines Co-Autors betreffen
    // nicht, was dieser User findet (siehe indexStatus).
    res.json({
      enabled: true, ...semanticChunks.indexStatus(bookId, model, email),
      // Inhaltsangaben je Abschnitt (Kind `summary`, routes/jobs/page-summaries.js).
      summaries: pageSummaries.summaryCoverage(bookId),
      // Nur für die Buchlandkarte (`pole_candidates=1`): eigene Figuren und Orte im
      // Index, wählbar als Pol, bevor die Karte je gerechnet wurde.
      ...(req.query.pole_candidates === '1'
        ? { poleCandidates: semanticChunks.listPoleCandidates(bookId, email, model) }
        : {}),
    });
  } catch (e) {
    logger.error(`[search] GET /search/semantic/status failed: ${e.message}`);
    res.status(500).json({ error_code: 'STATUS_FAILED' });
  }
});

// Inhaltsangaben je Abschnitt fürs UI (Gliederung, Bucheditor, Buchorganizer):
// { summaries: { page_id: { inhalt, stale } } }. Pro Buch, wie die Angaben selbst
// (docs/inhaltsangaben.md) — Rolle viewer genügt, sie geben nur den Text wieder.
router.get('/summaries', (req, res) => {
  const bookId = requireBook(req, res, req.query.book_id, 'viewer');
  if (!bookId) return;
  const out = {};
  for (const [pageId, s] of pageSummaries.summaryMap(bookId)) out[pageId] = s;
  res.json({ summaries: out });
});

// Semantische Suche über die Quellen-PDFs des Users (Pool-Scope). Pendant zu
// /search/semantic, aber **user-skopiert**: keine book_id, keine Buch-ACL —
// der User durchsucht seine eigene Bibliothek. Trefferformat:
//   { source_id, title, citekey, snippet, score }
// Der Snippet ist ROHTEXT und wird bewusst NICHT escapt: er landet in einem
// `x-text`-Sink (public/partials/sources-lib-search.html), der selbst escapt —
// ein zweiter Durchgang zeigte dem Leser sichtbare `&amp;`/`&lt;` im Zitat.
// Anders als /search/semantic, dessen Snippet (ohne <mark>, aber im selben
// x-html-Sink wie der FTS-Treffer) server-seitig escapt wird. Wer den Sink hier
// auf x-html umstellt, muss das Escaping mit umstellen.
router.get('/sources-semantic', async (req, res) => {
  const email = sessionEmail(req);
  if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  if (!embed.isEnabled()) return res.status(400).json({ error_code: 'EMBED_DISABLED' });

  const q = (req.query.q || '').toString().trim();
  if (q.length < 2) return res.json({ hits: [], mode: 'sources-semantic' });
  if (q.length > 500) return res.status(400).json({ error_code: 'QUERY_TOO_LONG' });

  const topK = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
  const ac = _clientAbort(res);

  try {
    const raw = await semanticRetrieval.semanticSourceQuery(email, q, { topK, signal: ac.signal });
    const hits = raw.map(h => ({
      source_id: h.source_id,
      title: h.title || '', citekey: h.citekey || '',
      snippet: String(h.text || '').slice(0, 300),
      score: Math.round(h.score * 1000) / 1000,
    }));
    res.json({ hits, mode: 'sources-semantic' });
  } catch (e) {
    if (e.name === 'AbortError' || ac.signal.aborted) return;
    logger.error(`[search] GET /search/sources-semantic failed: ${e.message}`);
    res.status(503).json({ error_code: 'EMBED_UNAVAILABLE' });
  }
});

module.exports = router;
