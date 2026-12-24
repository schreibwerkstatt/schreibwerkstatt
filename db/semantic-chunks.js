'use strict';
// Datenzugriff auf semantic_chunks (semantische Suche). Der Vektor liegt als
// Float32-BLOB; (De)Serialisierung + Cosinus kommen aus lib/embed-chunk.js.
// Reiner Ableitungs-Index — jederzeit über routes/jobs/embed-index.js neu
// berechenbar.
//
// Die Quell-Entität hängt an einer der sieben typisierten Spalten page_id/scene_id/
// figure_id/research_item_id/location_id/world_fact_id/summary_page_id (CASCADE-FK, passend zu
// `kind` per CHECK erzwungen) —
// ein Entity- oder Buch-Delete räumt seine Vektoren selbst auf. Gelesen wird
// polymorph über die generierte Spalte entity_id (COALESCE der sieben), geschrieben
// ausschliesslich über die typisierten Spalten; _entityCols() ist der einzige
// Übersetzer dafür.
// pruneMissing() bleibt zuständig für Entitäten, die noch existieren, aber nicht
// mehr indizierbar sind (stale-Figur/-Schauplatz) — das deckt kein FK ab. Eine in
// ein anderes Buch verschobene Seite nimmt ihre Chunks mit (movePage führt die
// book_id im Backend nach, lib/content-store/backends/localdb-move.js).
//
// semantic_index_state hält pro (Buch, Modell) den Beginn des letzten VOLLSTÄNDIGEN
// Index-Laufs (markIndexed). Ein abgebrochener Lauf schreibt dort nichts — darum ist
// er die Quelle für „gibt es einen brauchbaren Index" (isIndexed), nicht die blosse
// Existenz von Chunks.

const { db } = require('./connection');
const { NOW_ISO_SQL } = require('./now');
const { vectorToBlob, blobToVector, cosineSim } = require('../lib/embed-chunk');
const { qMarks } = require('../lib/validate');

const _selEntity = db.prepare(
  'SELECT chunk_ix, content_hash, vector FROM semantic_chunks WHERE kind = ? AND entity_id = ? AND model = ? ORDER BY chunk_ix'
);
const _delEntityModel = db.prepare(
  'DELETE FROM semantic_chunks WHERE kind = ? AND entity_id = ? AND model = ?'
);
const _delEntityAll = db.prepare(
  'DELETE FROM semantic_chunks WHERE kind = ? AND entity_id = ?'
);
const _ins = db.prepare(`
  INSERT INTO semantic_chunks (kind, page_id, scene_id, figure_id, research_item_id, location_id, world_fact_id, summary_page_id, book_id, chunk_ix, content_hash, model, dim, vector, text, created_at)
  VALUES (@kind, @page_id, @scene_id, @figure_id, @research_item_id, @location_id, @world_fact_id, @summary_page_id, @book_id, @chunk_ix, @content_hash, @model, @dim, @vector, @text, ${NOW_ISO_SQL})
`);

// kind + entityId → die sieben typisierten FK-Spalten. Genau eine ist gesetzt; der
// CHECK auf der Tabelle weist jede andere Kombination ab.
function _entityCols(kind, entityId) {
  return {
    page_id: kind === 'page' ? entityId : null,
    scene_id: kind === 'scene' ? entityId : null,
    figure_id: kind === 'figure' ? entityId : null,
    research_item_id: kind === 'research' ? entityId : null,
    location_id: kind === 'location' ? entityId : null,
    world_fact_id: kind === 'fact' ? entityId : null,
    // Inhaltsangabe eines Abschnitts: Entität ist die page_summaries-Zeile (PK = page_id).
    summary_page_id: kind === 'summary' ? entityId : null,
  };
}

// Bestehende Chunks einer Entität (unter einem Modell) als Map chunk_ix →
// { content_hash, vector }. Basis des Delta-Caches im Index-Job: bei
// unverändertem Hash wird der alte Vektor wiederverwendet statt neu embeddet.
function getEntityChunks(kind, entityId, model) {
  const map = new Map();
  for (const r of _selEntity.all(kind, entityId, model)) {
    map.set(r.chunk_ix, { content_hash: r.content_hash, vector: blobToVector(r.vector) });
  }
  return map;
}

// Wiederverwendung über Entitäts-Grenzen: ein Vektor hängt nur am eingebetteten
// Text (content_hash deckt auch den passage_prefix) und am Modell, nicht an der
// Entität. Der Delta-Cache im Index-Job fragt zuerst die eigenen Chunks der
// Entität (getEntityChunks); verfehlt er, liefert reusableVectors() einen Vektor
// mit demselben Hash aus demselben (Buch, kind, Modell) — aus einer anderen
// lebenden Entität oder aus dem Recycling-Puffer gelöschter Chunks.
//
// Recycling-Puffer: Welt-Fakten haben keine lauf-stabile ID — die Komplettanalyse
// ersetzt sie pro (Buch, User) komplett (db/world-facts.js#saveFaktenToDb), jede
// Fakt-ID ist danach neu, und die FK-CASCADE löscht die alten Chunks schon beim
// DELETE. Ein TEMP-Trigger fängt diese Löschungen (auch die kaskadierten) ab und
// parkt Hash + Vektor in einer TEMP-Tabelle; der Folgelauf holt sie dort, statt
// jeden Fakt neu zu embedden. Figuren, Schauplätze und Szenen reconcilen ihre IDs
// und brauchen den Puffer nicht. TEMP heisst: pro Verbindung, weg beim Neustart —
// dann wird einmal neu embeddet, genau wie ohne Puffer; keine Migration nötig.
// Geräumt wird am Ende jedes vollständigen Laufs (dropRecycled).
function _ensureRecycle() {
  db.exec(`
    CREATE TEMP TABLE IF NOT EXISTS semantic_vec_recycle (
      book_id      INTEGER NOT NULL,
      kind         TEXT    NOT NULL,
      model        TEXT    NOT NULL,
      content_hash TEXT    NOT NULL,
      dim          INTEGER NOT NULL,
      vector       BLOB    NOT NULL,
      deleted_at   TEXT    NOT NULL,
      PRIMARY KEY (book_id, kind, model, content_hash)
    )
  `);
  db.exec(`
    CREATE TEMP TRIGGER IF NOT EXISTS semantic_vec_recycle_fact
    AFTER DELETE ON main.semantic_chunks WHEN old.kind = 'fact'
    BEGIN
      INSERT OR REPLACE INTO semantic_vec_recycle (book_id, kind, model, content_hash, dim, vector, deleted_at)
      VALUES (old.book_id, old.kind, old.model, old.content_hash, old.dim, old.vector,
              strftime('%Y-%m-%dT%H:%M:%fZ','now'));
    END
  `);
}
_ensureRecycle();

const _selHashRids = db.prepare(
  'SELECT content_hash, MIN(rowid) AS rid FROM semantic_chunks WHERE book_id = ? AND kind = ? AND model = ? GROUP BY content_hash'
);
const _selRidVector = db.prepare('SELECT vector FROM semantic_chunks WHERE rowid = ?');
const _selRecycled = db.prepare(
  'SELECT vector FROM temp.semantic_vec_recycle WHERE book_id = ? AND kind = ? AND model = ? AND content_hash = ?'
);

// Hash-Nachschlagewerk für (Buch, kind, Modell) → { get(hash) → Float32Array|null }.
// Lädt nur Hash → rowid (billig), den Vektor erst beim Treffer. Der Aufrufer liest
// die Vektoren, bevor er selbst schreibt (Sammelphase des Index-Jobs).
function reusableVectors(bookId, kind, model, dim) {
  const rids = new Map();
  for (const r of _selHashRids.all(bookId, kind, model)) rids.set(r.content_hash, r.rid);
  return {
    get(hash) {
      const rid = rids.get(hash);
      const live = rid != null ? _selRidVector.get(rid) : null;
      const blob = live?.vector || _selRecycled.get(bookId, kind, model, hash)?.vector;
      if (!blob) return null;
      const vec = blobToVector(blob);
      return vec.length === dim ? vec : null;
    },
  };
}

// Recycling-Puffer eines Buchs leeren — alles, was vor `before` (ISO) gelöscht
// wurde. Der Index-Job übergibt seinen Startzeitpunkt: was erst während des Laufs
// gelöscht wurde (Komplettanalyse ersetzt die Fakten, während der Index läuft),
// bleibt für den Folgelauf liegen. Bücher, die es nicht mehr gibt, fallen mit.
function dropRecycled(bookId, before) {
  db.prepare('DELETE FROM temp.semantic_vec_recycle WHERE book_id = ? AND deleted_at < ?').run(bookId, before);
  db.prepare('DELETE FROM temp.semantic_vec_recycle WHERE book_id NOT IN (SELECT book_id FROM main.books)').run();
}

// Existiert die Entität (noch)? Der Index-Job sammelt seine Entitäten am Anfang
// und schreibt sie erst nach dem Embedden — wird eine dazwischen gelöscht,
// schlüge das INSERT am FK fehl und risse den ganzen Lauf mit. Der Job prüft
// darum vor dem Schreiben und überspringt Verschwundenes.
const _EXISTS = {
  page: db.prepare('SELECT 1 FROM pages WHERE page_id = ?'),
  scene: db.prepare('SELECT 1 FROM figure_scenes WHERE id = ?'),
  figure: db.prepare('SELECT 1 FROM figures WHERE id = ?'),
  research: db.prepare('SELECT 1 FROM research_items WHERE id = ?'),
  location: db.prepare('SELECT 1 FROM locations WHERE id = ?'),
  fact: db.prepare('SELECT 1 FROM world_facts WHERE id = ?'),
  summary: db.prepare('SELECT 1 FROM page_summaries WHERE page_id = ?'),
};
function entityExists(kind, entityId) {
  const st = _EXISTS[kind];
  return !!(st && st.get(entityId));
}

// Ersetzt den kompletten Chunk-Satz einer Entität (unter einem Modell) atomar.
// rows: [{ chunk_ix, content_hash, vector:Float32Array, text }]. Leeres rows →
// nur Löschung (Entität hat keinen indizierbaren Text mehr).
const _replaceTx = db.transaction((kind, entityId, bookId, model, dim, rows) => {
  _delEntityModel.run(kind, entityId, model);
  const cols = _entityCols(kind, entityId);
  for (const row of rows) {
    _ins.run({
      kind, ...cols, book_id: bookId, chunk_ix: row.chunk_ix,
      content_hash: row.content_hash, model, dim,
      vector: vectorToBlob(row.vector), text: row.text,
    });
  }
});
function replaceEntity(kind, entityId, bookId, model, dim, rows) {
  _replaceTx(kind, entityId, bookId, model, dim, rows || []);
  _bumpWriteGen(bookId);
}

// Nachbar-Passagen eines Treffers: Chunk chunkIx samt radius Chunks davor und
// danach, zu EINEM Text verschmolzen. Die Chunks überlappen (CHUNK_OVERLAP) — die
// doppelte Naht wird entfernt, damit kein Satz zweimal im Prompt steht. Für
// Chat-Kontexte: eine Faktenfrage und ihre Antwort stehen oft in benachbarten
// Passagen, searchSimilar liefert aber nur einzelne Chunks je Entität.
const _selNeighbors = db.prepare(
  'SELECT chunk_ix, text FROM semantic_chunks WHERE kind = ? AND entity_id = ? AND model = ? AND chunk_ix BETWEEN ? AND ? ORDER BY chunk_ix'
);
function neighborText(kind, entityId, model, chunkIx, radius = 1) {
  const rows = _selNeighbors.all(kind, entityId, model, chunkIx - radius, chunkIx + radius);
  let out = '';
  for (const r of rows) out = out ? mergeOverlap(out, r.text || '') : (r.text || '');
  return out;
}

// Hängt b an a und entfernt dabei die längste Überlappung (Ende von a == Anfang
// von b, höchstens maxOverlap Zeichen). Ohne Überlappung: mit Space verbunden.
function mergeOverlap(a, b, maxOverlap = 600) {
  const lim = Math.min(maxOverlap, a.length, b.length);
  for (let k = lim; k >= 20; k--) {
    if (a.endsWith(b.slice(0, k))) return a + b.slice(k);
  }
  return `${a} ${b}`;
}

// Vollständige Entfernung einer Entität (alle Modelle) — beim Entity-Delete
// aus den Quelltabellen aufzurufen (Pages/Scenes/Figures).
function remove(kind, entityId) {
  _delEntityAll.run(kind, entityId);
  _bumpWriteGen(); // Buch unbekannt → alle Caches
}

// Vektor-Cache für searchSimilar, pro (Buch, Modell). Jede Anfrage las sonst alle
// Chunks des Buchs samt BLOB aus SQLite — bei 11k Chunks ~100 ms (kalt ~1 s) je
// Anfrage, während der Cosinus-Scan selbst ~13 ms braucht; Beat-/Figur-Anker und
// Motiv-Scan stellen pro Lauf Dutzende Anfragen. Der Text liegt NICHT im Cache
// (nur die Gewinner brauchen ihn, per rowid nachgeladen).
//
// Invalidierung über zwei Signale, geprüft vor jeder Anfrage:
//   - Schreibzähler: jeder Schreibweg dieses Moduls zählt hoch — pro Buch
//     (replaceEntity, pruneMissing, clearForeignModels), global nur, wenn das Buch
//     unbekannt ist (remove). Ein Index-Lauf an Buch A schreibt Entität für
//     Entität; ein globaler Zähler verwürfe dabei bei jeder Anfrage an Buch B
//     dessen ganzen Cache. Andere Schreiber auf semantic_chunks gibt es nicht.
//   - Chunk-Anzahl des Buchs: fängt die FK-CASCADE-Löschungen (Seite/Figur/Szene/
//     Buch gelöscht), die am Modul vorbeigehen. Kaskaden löschen nur, also sinkt
//     die Anzahl immer; Einfügen geht ausschliesslich über replaceEntity.
// Die Vektoren liegen im Cache auf Länge 1 normiert: der Cosinus gegen einen
// ebenfalls normierten Anfrage-Vektor ist dann das blosse Skalarprodukt (die
// Normen jedes Chunks nicht bei jeder Anfrage neu). Null-Vektoren fallen beim
// Laden heraus (sie ranken ohnehin nie).
// Deckel über die Summe der gecachten Chunks (LRU nach Buch): 1024-dim bge-m3
// ≈ 4 KB je Chunk → 60k Chunks ≈ 240 MB. Prod hält rund 20k Chunks über alle
// Bücher; der Deckel lässt mehrere grosse Bücher gleichzeitig warm.
const VEC_CACHE_MAX_CHUNKS = 60000;
const _vecCache = new Map(); // `${bookId}|${model}` → { gen, count, rows }
let _globalGen = 0;
const _bookGen = new Map(); // bookId → Zähler
function _bumpWriteGen(bookId) {
  if (bookId == null) { _globalGen++; return; }
  _bookGen.set(Number(bookId), (_bookGen.get(Number(bookId)) || 0) + 1);
}
function _genOf(bookId) { return `${_globalGen}.${_bookGen.get(Number(bookId)) || 0}`; }

// Kopie von v auf Länge 1 normiert, null bei Null-Vektor.
function _normalized(v) {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  if (!(n > 0)) return null;
  const inv = 1 / Math.sqrt(n);
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] * inv;
  return out;
}
function _dot(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += a[i] * b[i];
  return d;
}

const _selBookCount = db.prepare('SELECT COUNT(*) AS n FROM semantic_chunks WHERE book_id = ?');
const _selState = db.prepare('SELECT indexed_at FROM semantic_index_state WHERE book_id = ? AND model = ?');
const _upsertState = db.prepare(`
  INSERT INTO semantic_index_state (book_id, model, indexed_at) VALUES (?, ?, COALESCE(?, ${NOW_ISO_SQL}))
  ON CONFLICT(book_id, model) DO UPDATE SET indexed_at = excluded.indexed_at
`);
// ORDER BY hält die Scan-Reihenfolge (und damit Gleichstands-Auflösung) stabil.
const _selBookVectors = db.prepare(
  'SELECT rowid AS rid, kind, entity_id, chunk_ix, vector FROM semantic_chunks WHERE book_id = ? AND model = ? ORDER BY entity_id, chunk_ix'
);
const _selChunkText = db.prepare('SELECT text FROM semantic_chunks WHERE rowid = ?');

function _bookVectors(bookId, model) {
  const key = `${bookId}|${model}`;
  const count = _selBookCount.get(bookId).n;
  const gen = _genOf(bookId);
  const hit = _vecCache.get(key);
  if (hit && hit.gen === gen && hit.count === count) {
    _vecCache.delete(key); _vecCache.set(key, hit); // LRU: ans Ende
    return hit.rows;
  }
  const rows = [];
  for (const r of _selBookVectors.all(bookId, model)) {
    const vec = _normalized(blobToVector(r.vector));
    if (vec) rows.push({ rid: r.rid, kind: r.kind, entity_id: r.entity_id, chunk_ix: r.chunk_ix, vec });
  }
  _vecCache.delete(key);
  _vecCache.set(key, { gen, count, rows });
  let total = 0;
  for (const e of _vecCache.values()) total += e.rows.length;
  for (const [k, e] of _vecCache) {
    if (total <= VEC_CACHE_MAX_CHUNKS || k === key) break;
    _vecCache.delete(k); total -= e.rows.length;
  }
  return rows;
}

// Brute-Force-Ähnlichkeitssuche innerhalb eines Buches gegen queryVec. Bei
// Buchgrösse (Hunderte–wenige Tausend Chunks) ist der lineare Scan Millisekunden
// — kein sqlite-vec nötig. Filtert aufs aktive Modell (model), optional auf
// kinds und schliesst die Quell-Entität aus (exclude), damit „ähnliche Stellen
// zu dieser Szene" nicht die Szene selbst zurückgibt. Nach Score sortiert, top-K.
// minScore: Cosinus-Untergrenze — die Ähnlichkeitssuche liefert nie „keine
// Treffer", darum schneidet der Floor den schwachen Long-Tail ab (0 = aus).
//
// perEntity: wie viele Treffer eine Entität höchstens stellt. Default 1 = nur ihr
// bester Chunk — das brauchen alle Konsumenten, die pro Entität EINE Aussage
// werten (Beat-/Figur-Anker, Motiv-Ist-Index, Faktencheck, „ähnliche Stellen zu
// Entität"). > 1 für Passagen-Suchen (Such-Karte, Buch-Chat-RAG, search_similar):
// ein Roman mit einem Abschnitt pro Kapitel (20–60k Zeichen) hätte sonst höchstens
// eine Fundstelle pro Kapitel. Weitere Chunks zählen nur als EIGENE Passage:
// chunk_ix ≥ minChunkGap von jedem behaltenen Chunk der Entität entfernt (Default
// 2 = keine direkten Nachbarn, die per CHUNK_OVERLAP fast denselben Text tragen).
// Wer danach um ±radius erweitert (withNeighbors), setzt 2·radius + 2: dann liegt
// zwischen zwei erweiterten Fenstern mindestens ein Chunk — direkt aneinander-
// stossende Fenster trügen die Überlappungsnaht doppelt.
//
// restrictTo: optional { [kind]: entityIds[] } — nur diese Entitäten (Kinds ohne
// Eintrag fallen ganz heraus), gefiltert VOR dem topK-Schnitt. Für Aufrufer, die
// in einem bekannten Ausschnitt suchen (Kontinuitäts-Beleg: Seiten der Kapitel
// eines Befunds) — global top-K und danach filtern verlöre in grossen Büchern
// fast alles.
//
// user: optionaler User-Scope. Szenen, Figuren, Schauplätze und Welt-Fakten sind
// Analyse-Daten PRO USER, der Index führt sie buchweit für alle. Ohne Filter VOR
// dem topK-Schnitt füllten fremde (Co-Autor-)Treffer die Liste, und der Aufrufer,
// der sie danach verwirft, bekäme weniger als topK. `user` gesetzt (auch null =
// Daten ohne User) → nur eigene Entitäten dieser Kinds; Seiten und Recherche sind
// buch-geteilt und bleiben ungefiltert. `undefined` (Default) = kein Filter.
function searchSimilar(bookId, model, queryVec, {
  kinds = null, topK = 20, excludeKind = null, excludeEntityId = null, minScore = 0, user,
  perEntity = 1, minChunkGap = 2, restrictTo = null,
} = {}) {
  const kindSet = kinds && kinds.length ? new Set(kinds) : null;
  const restrict = restrictTo
    ? new Map(Object.entries(restrictTo).map(([k, ids]) => [k, new Set((ids || []).map(Number))]))
    : null;
  const q = queryVec ? _normalized(queryVec) : null;
  if (!q) return [];
  const owned = user === undefined ? null : ownedEntityFilter(bookId, user);
  const maxPer = Math.max(1, Math.floor(Number(perEntity) || 1));
  const gap = Math.max(1, Math.floor(Number(minChunkGap) || 1));
  const scored = []; // { kind, entity_id, chunk_ix, rid, score } in Scan-Reihenfolge
  const best = maxPer === 1 ? new Map() : null; // key `${kind}:${entity_id}` → bester Chunk
  for (const r of _bookVectors(bookId, model)) {
    if (kindSet && !kindSet.has(r.kind)) continue;
    if (excludeKind && r.kind === excludeKind && r.entity_id === Number(excludeEntityId)) continue;
    if (restrict && !restrict.get(r.kind)?.has(r.entity_id)) continue;
    if (owned && !owned(r.kind, r.entity_id)) continue;
    if (r.vec.length !== q.length) continue; // Fremdmodell-/Dimensions-Rest
    const score = _dot(q, r.vec);
    if (!Number.isFinite(score)) continue;
    if (score < minScore) continue;
    const hit = { kind: r.kind, entity_id: r.entity_id, chunk_ix: r.chunk_ix, rid: r.rid, score };
    if (best) {
      const key = `${r.kind}:${r.entity_id}`;
      const cur = best.get(key);
      if (!cur || score > cur.score) best.set(key, hit);
    } else {
      scored.push(hit);
    }
  }
  let picked;
  if (best) {
    picked = Array.from(best.values()).sort((a, b) => b.score - a.score).slice(0, topK);
  } else {
    // Stabil sortieren, gierig wählen: der beste Chunk einer Entität kommt immer durch.
    scored.sort((a, b) => b.score - a.score);
    picked = [];
    const kept = new Map(); // key → [chunk_ix …]
    for (const h of scored) {
      if (picked.length >= topK) break;
      const key = `${h.kind}:${h.entity_id}`;
      const ixs = kept.get(key);
      if (ixs) {
        if (ixs.length >= maxPer) continue;
        if (ixs.some(ix => Math.abs(ix - h.chunk_ix) < gap)) continue;
        ixs.push(h.chunk_ix);
      } else {
        kept.set(key, [h.chunk_ix]);
      }
      picked.push(h);
    }
  }
  return picked.map(({ rid, ...h }) => ({ ...h, text: _selChunkText.get(rid)?.text ?? '' }));
}

// User-skopierte Kinds und ihre Quelltabellen. Alle vier tragen user_email.
const USER_SCOPED_TABLES = {
  scene: 'figure_scenes', figure: 'figures', location: 'locations', fact: 'world_facts',
};
const _selOwnedIds = Object.fromEntries(Object.entries(USER_SCOPED_TABLES).map(([kind, table]) => [
  kind, db.prepare(`SELECT id FROM ${table} WHERE book_id = ? AND user_email IS ?`),
]));

// Prädikat (kind, entityId) → gehört die Entität zum User? User-skopierte Kinds
// gegen die Quelltabelle (book_id + user_email), alle anderen Kinds → true.
function ownedEntityFilter(bookId, userEmail) {
  const email = userEmail || null;
  const sets = {};
  for (const [kind, st] of Object.entries(_selOwnedIds)) {
    sets[kind] = new Set(st.all(bookId, email).map(r => r.id));
  }
  return (kind, entityId) => {
    const set = sets[kind];
    return set ? set.has(Number(entityId)) : true;
  };
}

// Beste Chunks INNERHALB einer Entität gegen queryVec. Gegenstück zu
// searchSimilar, das pro Entität nur wenige, verstreute Chunks liefert: hier zählt die
// Verteilung im Inneren eines langen Dokuments (Recherche-PDF), von dem mehrere
// Passagen zur Frage passen können. Kein Embedding-Call für die Chunks — die
// Vektoren liegen schon; der Aufrufer bringt nur den Query-Vektor mit.
const _selEntityFull = db.prepare(
  'SELECT chunk_ix, text, vector FROM semantic_chunks WHERE kind = ? AND entity_id = ? AND model = ? ORDER BY chunk_ix'
);
function searchInEntity(kind, entityId, model, queryVec, { topK = 5, minScore = 0 } = {}) {
  const rows = _selEntityFull.all(kind, entityId, model);
  const out = [];
  for (const r of rows) {
    const score = cosineSim(queryVec, blobToVector(r.vector));
    if (!Number.isFinite(score) || score < minScore) continue;
    out.push({ chunk_ix: r.chunk_ix, text: r.text, score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, topK);
}

// Repräsentativer Vektor einer indizierten Entität = Mittel über ihre Chunks
// (unter model). Basis der „ähnliche Stellen zu dieser Figur/Szene"-Suche —
// kein Embedding-Call nötig, der Vektor liegt schon. null wenn nicht indiziert.
function getEntityVector(kind, entityId, model) {
  const rows = db.prepare(
    'SELECT vector FROM semantic_chunks WHERE kind = ? AND entity_id = ? AND model = ?'
  ).all(kind, entityId, model);
  if (!rows.length) return null;
  const first = blobToVector(rows[0].vector);
  const acc = new Float32Array(first.length);
  for (const r of rows) {
    const v = blobToVector(r.vector);
    if (v.length !== acc.length) continue;
    for (let i = 0; i < acc.length; i++) acc[i] += v[i];
  }
  for (let i = 0; i < acc.length; i++) acc[i] /= rows.length;
  return acc;
}

// Repräsentativer Text einer indizierten Entität = ihre Chunk-Texte in chunk_ix-
// Reihenfolge verkettet (unter model), auf maxChars begrenzt. Query-String für das
// Reranking der „ähnliche Stellen zu dieser Entität"-Suche — der Cross-Encoder
// bewertet (Text, Text)-Paare, der gemittelte Vektor aus getEntityVector taugt nur
// fürs Retrieval. '' wenn nicht indiziert.
function getEntityText(kind, entityId, model, maxChars = 2000) {
  const rows = db.prepare(
    'SELECT text FROM semantic_chunks WHERE kind = ? AND entity_id = ? AND model = ? ORDER BY chunk_ix'
  ).all(kind, entityId, model);
  let out = '';
  for (const r of rows) {
    if (!r.text) continue;
    out += (out ? '\n' : '') + r.text;
    if (out.length >= maxChars) break;
  }
  return out.slice(0, maxChars);
}

// Index-Status pro Buch (für die Karte/Admin): Chunks + distinkte Entitäten je
// kind unter dem aktiven Modell, plus ob unter Fremdmodellen Chunks liegen
// (→ „Reindex nötig nach Modellwechsel").
function bookStats(bookId, model) {
  const byKind = db.prepare(`
    SELECT kind, COUNT(*) AS chunks, COUNT(DISTINCT entity_id) AS entities
    FROM semantic_chunks WHERE book_id = ? AND model = ? GROUP BY kind
  `).all(bookId, model);
  const staleModels = db.prepare(
    'SELECT COUNT(*) AS n FROM semantic_chunks WHERE book_id = ? AND model <> ?'
  ).get(bookId, model);
  const total = byKind.reduce((s, r) => s + r.chunks, 0);
  return { model, total, byKind, staleModelChunks: staleModels?.n || 0 };
}

// Verwaiste Chunks nach einem Full-Reindex entfernen: pro kind alle Entitäten
// löschen, die nicht mehr in keepIds stehen (gelöschte Seiten/Szenen/Figuren,
// deren remove()-Hook z.B. bei einem Bulk-Delete nicht lief). Fremdmodell-Chunks
// bleiben unangetastet (model-Filter).
function pruneMissing(bookId, model, kind, keepIds) {
  const keep = new Set((keepIds || []).map(Number));
  const rows = db.prepare(
    'SELECT DISTINCT entity_id FROM semantic_chunks WHERE book_id = ? AND model = ? AND kind = ?'
  ).all(bookId, model, kind);
  const del = db.prepare('DELETE FROM semantic_chunks WHERE book_id = ? AND model = ? AND kind = ? AND entity_id = ?');
  let removed = 0;
  db.transaction(() => {
    for (const r of rows) {
      if (!keep.has(Number(r.entity_id))) { del.run(bookId, model, kind, r.entity_id); removed++; }
    }
  })();
  if (removed) _bumpWriteGen(bookId);
  return removed;
}

// Beginn des letzten VOLLSTÄNDIGEN Index-Laufs (ISO) oder null. Nur der Index-Job
// schreibt ihn, und nur, wenn er bis zum Ende durchlief.
function lastIndexedAt(bookId, model) {
  return _selState.get(bookId, model)?.indexed_at || null;
}
// at: ISO-Zeitpunkt, ab dem der Stand gilt (der Index-Job übergibt seinen
// Lauf-Beginn); ohne Angabe jetzt.
function markIndexed(bookId, model, at = null) {
  _upsertState.run(bookId, model, at);
}
// Jüngster Chunk-Schreibzeitpunkt (ISO) der Kinds `kinds` unter `model`. Der
// Index-Job schreibt eine Entität nur neu, wenn sich ihr Text geändert hat (sonst
// `samePlace` → kein Write), und stempelt die Zeile dann mit created_at — anders als
// semantic_index_state.indexed_at, das jeder Lauf setzt, sagt das „der Index hat sich
// inhaltlich bewegt". Gelöschte Entitäten zählen nicht (ihre Chunks sind weg).
// Konsument: der Nacht-Skip der Figuren-Verankerung (db/draft-figure-occurrences.js).
function lastChunkWriteAt(bookId, kinds, model) {
  const ks = (kinds || []).filter(k => /^[a-z]+$/.test(k));
  if (!ks.length) return null;
  const row = db.prepare(`
    SELECT MAX(created_at) AS t FROM semantic_chunks
     WHERE book_id = ? AND model = ? AND kind IN (${qMarks(ks)})
  `).get(bookId, model, ...ks);
  return row?.t || null;
}
// Gibt es einen brauchbaren Index? Ein Buch ohne indizierbaren Text hat nach
// einem vollständigen Lauf zwar keinen Chunk, ist aber „indiziert".
function isIndexed(bookId, model) {
  return lastIndexedAt(bookId, model) != null;
}

// Quell-Entitäten, deren updated_at nach `since` liegt (seither geändert oder neu)
// — billiger Heuristik-Zähler ohne Re-Hashing, je Kind. userEmail gesetzt (auch
// null) → die user-skopierten Tabellen zählen nur die Einträge dieses Users: eine
// Komplettanalyse eines Co-Autors ändert dessen Fakten, nicht das, was dieser User
// findet. Seiten + Recherche buchweit. kinds: nur diese zählen (Default alle).
// Rückgabe { [kind]: n }.
// `summary`: page_summaries.updated_at ist der Stand des Abschnitts, den die Angabe
// beschreibt (db/page-summaries.js), nie später als pages.updated_at — jede Angabe,
// die der Zähler fände, findet er schon über ihren Abschnitt. Zählen beide Kinds,
// zählt darum nur der Abschnitt (sonst doppelt). Eine neue Angabe zu einem älteren
// Abschnitt zählt keiner von beiden: dafür reiht der Inhaltsangaben-Job selbst einen
// Index-Lauf ein.
const KIND_TABLES = { page: 'pages', research: 'research_items', summary: 'page_summaries', ...USER_SCOPED_TABLES };
function countChangedSince(bookId, since, userEmail, kinds = Object.keys(KIND_TABLES)) {
  const scoped = userEmail !== undefined;
  const out = {};
  for (const kind of kinds) {
    const table = KIND_TABLES[kind];
    if (!table) continue;
    if (kind === 'summary' && kinds.includes('page')) { out[kind] = 0; continue; }
    const userScoped = !!USER_SCOPED_TABLES[kind];
    out[kind] = (scoped && userScoped
      ? db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE book_id = ? AND updated_at > ? AND user_email IS ?`)
        .get(bookId, since, userEmail || null)
      : db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE book_id = ? AND updated_at > ?`).get(bookId, since)
    ).n;
  }
  return out;
}

// Index-Frische für die Such-Karte. lastIndexedAt = Beginn des letzten vollständigen
// Laufs (semantic_index_state). staleCount = Quell-Entitäten aller Kinds, die danach
// geändert wurden (countChangedSince). Plus bookStats (total/byKind/staleModel).
function indexStatus(bookId, model, userEmail) {
  const stats = bookStats(bookId, model);
  const last = lastIndexedAt(bookId, model);
  if (!last) return { indexed: false, lastIndexedAt: null, staleCount: 0, ...stats };
  const staleCount = Object.values(countChangedSince(bookId, last, userEmail)).reduce((a, b) => a + b, 0);
  return { indexed: true, lastIndexedAt: last, staleCount, ...stats };
}

// Chunks und Index-Stand fremder Modelle eines Buchs löschen. Nach einem
// vollständigen Lauf unter dem aktiven Modell sind sie toter Ballast: jede Anfrage
// filtert aufs aktive Modell. Rückgabe: Anzahl gelöschter Chunks.
function clearForeignModels(bookId, model) {
  const n = db.prepare('DELETE FROM semantic_chunks WHERE book_id = ? AND model <> ?').run(bookId, model).changes;
  db.prepare('DELETE FROM semantic_index_state WHERE book_id = ? AND model <> ?').run(bookId, model);
  if (n) _bumpWriteGen(bookId);
  return n;
}

const {
  loadChunksForPairing, loadFigureVectorsForPairing, loadPageChunksWithChapter, listPoleCandidates, loadPoleVector,
} = require('./semantic-chunks/pairing');

module.exports = {
  getEntityChunks, reusableVectors, dropRecycled, ownedEntityFilter, replaceEntity, remove, searchSimilar, searchInEntity, getEntityVector, getEntityText,
  bookStats, clearForeignModels, pruneMissing, indexStatus, countChangedSince,
  entityExists, neighborText, mergeOverlap, lastIndexedAt, markIndexed, isIndexed, lastChunkWriteAt,
  loadChunksForPairing, loadFigureVectorsForPairing, loadPageChunksWithChapter, listPoleCandidates, loadPoleVector,
};
