'use strict';
// Vektoren eines Buchs im Speicher (für die Suche in db/semantic-chunks.js).

const { db } = require('../connection');
const { blobToVector } = require('../../lib/embed-chunk');
const { createPacer } = require('../../lib/yield-loop');

// Vektor-Cache für searchSimilar, pro (Buch, Modell). Jede Anfrage las sonst alle
// Chunks des Buchs samt BLOB aus SQLite — bei 11k Chunks ~100 ms (kalt ~1 s) je
// Anfrage, während der Cosinus-Scan selbst ~13 ms braucht; Beat-/Figur-Anker und
// Motiv-Scan stellen pro Lauf Dutzende Anfragen. Der Text liegt NICHT im Cache
// (nur die Gewinner brauchen ihn, per rowid nachgeladen).
//
// Invalidierung über zwei Signale, geprüft vor jeder Anfrage:
//   - Schreibzähler: jeder Schreibweg in db/semantic-chunks.js zählt hoch — pro Buch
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
function bumpWriteGen(bookId) {
  if (bookId == null) { _globalGen++; return; }
  _bookGen.set(Number(bookId), (_bookGen.get(Number(bookId)) || 0) + 1);
}
function _genOf(bookId) { return `${_globalGen}.${_bookGen.get(Number(bookId)) || 0}`; }

// Kopie von v auf Länge 1 normiert, null bei Null-Vektor.
function normalized(v) {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  if (!(n > 0)) return null;
  const inv = 1 / Math.sqrt(n);
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] * inv;
  return out;
}
function dot(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += a[i] * b[i];
  return d;
}

const _selBookCount = db.prepare('SELECT COUNT(*) AS n FROM semantic_chunks WHERE book_id = ?');
// ORDER BY hält die Scan-Reihenfolge (und damit Gleichstands-Auflösung) stabil.
const _selBookVectors = db.prepare(
  'SELECT rowid AS rid, kind, entity_id, chunk_ix, vector FROM semantic_chunks WHERE book_id = ? AND model = ? ORDER BY entity_id, chunk_ix'
);

function _pushRow(rows, r) {
  const vec = normalized(blobToVector(r.vector));
  if (vec) rows.push({ rid: r.rid, kind: r.kind, entity_id: r.entity_id, chunk_ix: r.chunk_ix, vec });
}

function _store(key, gen, count, rows) {
  _vecCache.delete(key);
  _vecCache.set(key, { gen, count, rows });
  let total = 0;
  for (const e of _vecCache.values()) total += e.rows.length;
  for (const [k, e] of _vecCache) {
    if (total <= VEC_CACHE_MAX_CHUNKS || k === key) break;
    _vecCache.delete(k); total -= e.rows.length;
  }
}

function bookVectors(bookId, model) {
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
    _pushRow(rows, r);
  }
  _store(key, gen, count, rows);
  return rows;
}

// Cache in kurzen Stücken füllen, bevor die (synchrone) Suche ihn liest: der erste
// Zugriff auf ein grosses Buch läse sonst alle Vektoren am Stück. Gleichzeitige
// Anfragen teilen sich einen Lauf. Schreibt währenddessen jemand in den Index, wird
// nichts abgelegt — die Suche lädt dann selbst und bleibt richtig.
const _selBookRids = db.prepare(
  'SELECT rowid AS rid FROM semantic_chunks WHERE book_id = ? AND model = ? ORDER BY entity_id, chunk_ix'
).pluck();
const _selRow = db.prepare('SELECT rowid AS rid, kind, entity_id, chunk_ix, vector FROM semantic_chunks WHERE rowid = ?');
const _warming = new Map(); // key → Promise
function warmBookVectors(bookId, model) {
  const key = `${bookId}|${model}`;
  const running = _warming.get(key);
  if (running) return running;
  const run = _warm(key, bookId, model).finally(() => _warming.delete(key));
  _warming.set(key, run);
  return run;
}
async function _warm(key, bookId, model) {
  const count = _selBookCount.get(bookId).n;
  const gen = _genOf(bookId);
  const hit = _vecCache.get(key);
  if (hit && hit.gen === gen && hit.count === count) return;
  const pace = createPacer();
  const rows = [];
  for (const rid of _selBookRids.all(bookId, model)) {
    await pace();
    const r = _selRow.get(rid);
    if (r) _pushRow(rows, r);
  }
  if (_genOf(bookId) === gen && _selBookCount.get(bookId).n === count) _store(key, gen, count, rows);
}

module.exports = { bookVectors, warmBookVectors, bumpWriteGen, normalized, dot };
