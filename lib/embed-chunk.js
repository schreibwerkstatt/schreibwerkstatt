'use strict';
// Pure Helfer für die semantische Suche: Chunking, Vektor-(De)Serialisierung,
// Cosinus-Ähnlichkeit, Content-Hash. Ohne DB-/Netz-Abhängigkeit → unit-testbar
// (tests/unit/embed-chunk.test.mjs). Konsumiert von db/semantic-chunks.js,
// routes/jobs/embed-index.js und routes/search.js.

const crypto = require('crypto');

// Chunk-Grösse in Zeichen. ~1500 Zeichen ≈ 500 Tokens (Deutsch). bge-m3 hält 8k
// Kontext, aber kleinere Chunks lokalisieren Treffer präziser („diese Passage"
// statt „diese halbe Seite"). Overlap verhindert, dass ein an der Grenze zer-
// schnittener Gedanke in keinem Chunk mehr ganz vorkommt.
const CHUNK_CHARS = 1500;
const CHUNK_OVERLAP = 200;

// Abkürzungspunkt oder Satzende: public/js/shared/abbreviation-dot.js — eine Regel
// mit Stil-Metriken, Synonym-Kontext, Alters-Scan und Finetune-Export.
const { isAbbreviationBefore } = require('../public/js/shared/abbreviation-dot.js');

// Schliessende Zeichen, die hinter dem Satzzeichen noch zum Satz gehören.
const CLOSERS = '"\'»«“”‘’›‹)]';

// Endet an Position i (Index des Zeichens VOR dem Leerzeichen bei i+1) ein Satz?
// Satzzeichen . ! ? … plus optionale schliessende Anführungszeichen/Klammern.
// Kein Satzende: Punkt nach Abkürzung, nach einem Einzelbuchstaben (Initial
// „Anna K. Berger") oder nach einer Ordnungszahl („am 3. März").
function _endsSentence(text, i) {
  let j = i;
  while (j >= 0 && CLOSERS.includes(text[j])) j--;
  const ch = text[j];
  if (ch === '!' || ch === '?' || ch === '…') return true;
  if (ch !== '.') return false;
  if (text[j - 1] === '.' ) return true; // „..." als Auslassung
  return !isAbbreviationBefore(text, j);
}

// Text → einzeilige Fassung + Positionen, an denen ein Absatz beginnt. Absatz =
// Leerzeile (oder mehr); ein einzelner Umbruch ist ein harter Zeilenumbruch im
// Fluss (PDF-Volltext) und zählt als Leerzeichen.
function _normalize(text) {
  const paras = String(text == null ? '' : text)
    .split(/\n[ \t\r\f\v]*\n/)
    .map(p => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const paraStarts = [];
  let clean = '';
  for (const p of paras) {
    if (clean) clean += ' ';
    paraStarts.push(clean.length);
    clean += p;
  }
  return { clean, paraStarts };
}

// Satzanfänge eines Texts (Position des ersten Zeichens, ohne die 0), dazu die
// bekannten Absatzanfänge; ein Zeilenumbruch im Text beginnt ebenfalls einen
// Satz. Eine Regel für Chunk-Schnitt und Ausschnitt (lib/snippet-window.js).
function sentenceStarts(text, paraStarts = []) {
  const paraSet = new Set(paraStarts);
  const out = [];
  for (let i = 1; i < text.length - 1; i++) {
    if (!/\s/.test(text[i]) || /\s/.test(text[i + 1])) continue;
    let j = i;
    let lineBreak = false;
    while (j >= 0 && /\s/.test(text[j])) { if (text[j] === '\n') lineBreak = true; j--; }
    // Kleinbuchstabe danach: kein Satzanfang (»Komm.« dann ging er).
    if (paraSet.has(i + 1) || lineBreak || (_endsSentence(text, j) && !/\p{Ll}/u.test(text[i + 1]))) out.push(i + 1);
  }
  return out;
}

// Zerlegt Text in überlappende Chunks (je <= maxChars, gespeichert einzeilig).
// Schnitt-Rangfolge im hinteren Teil des Fensters: Absatzgrenze > Satzende >
// Wortgrenze > harter Schnitt. Der Folge-Chunk beginnt an einem Satzanfang
// innerhalb der Überlappung (ganzer Satz als Kontext), sonst an einer
// Wortgrenze — nie mitten im Wort. Kurzer Text (<= maxChars) → genau ein Chunk.
// Leerer/whitespace-Text → [].
function chunkText(text, { maxChars = CHUNK_CHARS, overlap = CHUNK_OVERLAP } = {}) {
  const { clean, paraStarts } = _normalize(text);
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  // Grenzen vorab: Satzanfänge (Position nach dem Leerzeichen) und Absatzanfänge.
  const starts = sentenceStarts(clean, paraStarts);
  const lastIn = (arr, lo, hi) => { // grösstes x mit lo <= x <= hi
    let r = -1;
    for (const x of arr) { if (x > hi) break; if (x >= lo) r = x; }
    return r;
  };
  const firstIn = (arr, lo, hi) => {
    for (const x of arr) { if (x > hi) return -1; if (x >= lo) return x; }
    return -1;
  };

  const chunks = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(start + maxChars, clean.length);
    if (end < clean.length) {
      // end = Index des Anfangs des nächsten Chunks-Inhalts (exklusiv): eine
      // Grenze b (Satz-/Absatzanfang) schneidet bei b - 1 (das Leerzeichen).
      const para = lastIn(paraStarts, start + Math.floor(maxChars * 0.5), end);
      const sent = lastIn(starts, start + Math.floor(maxChars * 0.6), end);
      const space = clean.lastIndexOf(' ', end);
      if (para > start) end = para - 1;
      else if (sent > start) end = sent - 1;
      else if (space > start + Math.floor(maxChars * 0.75)) end = space;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;

    // Folge-Start: frühester Satzanfang in [end - 1.5·overlap, end - 20], damit
    // die Überlappung aus ganzen Sätzen besteht; sonst die Wortgrenze nach
    // end - overlap.
    const lo = Math.max(start + 1, end - Math.floor(overlap * 1.5));
    let next = firstIn(starts, lo, end - 20);
    if (next < 0) {
      const target = Math.max(start + 1, end - overlap);
      const sp = clean.indexOf(' ', target);
      next = sp >= 0 && sp < end ? sp + 1 : target;
    }
    start = Math.max(next, start + 1);
  }
  return chunks;
}

// Float32Array ↔ Buffer (Little-Endian, roh). Kompakt (4 Byte/Dimension) und
// direkt in eine SQLite-BLOB-Spalte schreibbar.
function vectorToBlob(vec) {
  const f32 = vec instanceof Float32Array ? vec : Float32Array.from(vec);
  return Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
}

function blobToVector(buf) {
  // Kopie über Uint8Array, weil der Buffer nicht 4-Byte-aligned sein muss.
  const copy = Uint8Array.from(buf);
  return new Float32Array(copy.buffer, copy.byteOffset, Math.floor(copy.byteLength / 4));
}

// Cosinus-Ähnlichkeit zweier gleich langer Vektoren, [-1, 1]. Ungleiche Länge
// (z.B. Modellwechsel) → -Infinity, damit solche Chunks nie als Treffer ranken.
function cosineSim(a, b) {
  if (!a || !b || a.length !== b.length) return -Infinity;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return -Infinity;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

// Stabiler Hash über den Chunk-Text — Basis des Delta-Caches (unveränderter
// Chunk → kein erneuter Embedding-Call).
function contentHash(text) {
  return crypto.createHash('sha256').update(String(text == null ? '' : text)).digest('hex').slice(0, 16);
}

// Was tatsächlich embeddet wird: Chunk mit passage_prefix (asymmetrische Modelle).
// Der Hash darüber deckt den Präfix ab → ein Präfixwechsel invalidiert den
// Delta-Cache; gespeichert wird weiter der rohe Text (Snippet-Quelle).
function embedInputOf(text, passagePrefix) {
  return passagePrefix ? passagePrefix + text : text;
}

/**
 * Chunks EINER Entität gegen ihren gespeicherten Stand abgleichen (Delta-Cache).
 * Gematcht wird über den Hash, nicht über die Position: verschiebt eine Einfügung
 * vorne die Chunk-Grenzen, behalten die unveränderten Chunks dahinter ihren Vektor.
 *
 * @param {string[]} chunks
 * @param {Map<number, {content_hash: string, vector: Float32Array|number[]}>} existing  ix → Stand
 * @param {object} o
 * @param {number} o.dim               Vektoren anderer Dimension zählen nicht
 * @param {string} [o.passagePrefix]
 * @param {(hash: string) => any} [o.fallback]  Vektor aus anderer Quelle (z. B. andere Entität)
 * @returns {{ rows: object[], missing: {ix:number, text:string, embedInput:string, hash:string}[],
 *             samePlace: boolean, rehomed: number }}
 *   samePlace = jeder Chunk liegt mit gleichem Hash an gleicher Stelle → nichts zu schreiben.
 *
 * Konsumenten: routes/jobs/embed-index.js (Buch-Entitäten), routes/jobs/source-embed-index.js (Quellen).
 */
function planChunkDelta(chunks, existing, { dim, passagePrefix = '', fallback = null }) {
  const byHash = new Map();
  for (const prev of existing.values()) {
    if (prev.vector.length === dim) byHash.set(prev.content_hash, prev.vector);
  }
  const rows = [];
  const missing = [];
  let samePlace = existing.size === chunks.length;
  let rehomed = 0;
  chunks.forEach((text, ix) => {
    const embedInput = embedInputOf(text, passagePrefix);
    const hash = contentHash(embedInput);
    if (existing.get(ix)?.content_hash !== hash) samePlace = false;
    let vec = byHash.get(hash);
    if (!vec && fallback) {
      vec = fallback(hash);
      if (vec) rehomed++;
    }
    if (vec) {
      rows.push({ chunk_ix: ix, content_hash: hash, vector: vec, text });
    } else {
      samePlace = false;
      missing.push({ ix, text, embedInput, hash });
    }
  });
  return { rows, missing, samePlace, rehomed };
}

module.exports = {
  _endsSentence, sentenceStarts,
  CHUNK_CHARS, CHUNK_OVERLAP,
  chunkText, vectorToBlob, blobToVector, cosineSim, contentHash, embedInputOf, planChunkDelta,
};
