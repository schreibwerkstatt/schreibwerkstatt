'use strict';
// Der gemeinsame Kern aller Index-Läufe: offene Chunks in Batches embetten und jede
// Einheit (Abschnitt, Quelle, Gesprächs-Runde) schreiben, sobald ihr letzter Chunk
// fertig ist. So überlebt ein Backend-Tod mitten im Lauf: fertige Einheiten sind in
// der DB, der nächste Lauf rechnet nur den Rest.
//
// Was eine Einheit ist und wie sie geschrieben wird, bleibt Sache des Jobs.
// Konsumenten: embed-index.js, source-embed-index.js, chat-embed-index.js.

const embed = require('../../lib/embed');
const { i18nError } = require('./shared');
const { throwIfAborted } = require('../../lib/abort.js');

const BATCH = 64;

/**
 * @param {object} o
 * @param {Array<{ix:number,text:string,hash:string,embedInput:string}>} o.pending offene Chunks
 * @param {Map<any, Array>} o.rowsByKey Zeilen je Einheit (aus dem Cache übernommene
 *   stehen schon drin); fertige Chunks werden hier angehängt
 * @param {(chunk) => any} o.keyOf Schlüssel der Einheit in `rowsByKey`
 * @param {number} o.dim erwartete Vektorlänge
 * @param {() => AbortSignal} o.signal
 * @param {(key) => void} o.persist schreibt eine vollständige Einheit
 * @param {(done:number) => void} o.onBatch nach jedem Batch, `done` = embettete Chunks
 */
async function embedAndPersist({ pending, rowsByKey, keyOf, dim, signal, persist, onBatch }) {
  const open = new Map();
  for (const p of pending) open.set(keyOf(p), (open.get(keyOf(p)) || 0) + 1);

  for (let i = 0; i < pending.length; i += BATCH) {
    throwIfAborted(signal());
    const slice = pending.slice(i, i + BATCH);
    const vecs = await embed.embedBatch(slice.map(p => p.embedInput), { signal: signal() });
    // embed.dim muss zum Modell passen: ein falsch eingestellter Wert liesse
    // jeden Vektor am Delta-Cache scheitern (jede Nacht ein Voll-Embedding)
    // und an der Abfrage als -Infinity ranken.
    const bad = vecs.find(v => !v || v.length !== dim);
    if (bad) throw i18nError('job.error.embedDimMismatch', { expected: dim, actual: bad?.length ?? 0 });
    slice.forEach((p, j) => {
      const key = keyOf(p);
      rowsByKey.get(key).push({ chunk_ix: p.ix, content_hash: p.hash, vector: vecs[j], text: p.text });
      open.set(key, open.get(key) - 1);
    });
    for (const key of new Set(slice.map(keyOf))) {
      if (open.get(key) === 0) { persist(key); open.delete(key); }
    }
    onBatch(Math.min(i + BATCH, pending.length));
  }
}

module.exports = { embedAndPersist };
