'use strict';
// Gemeinsames Gerüst der Anker-Läufe (Ist-Index): Einträge der Reihe nach suchen,
// Fortschritt melden, Ausfälle je Eintrag überspringen; dazu das Einreihen im
// Nacht-Cron. Was gesucht wird, welche Schwellen gelten und wohin geschrieben wird,
// entscheidet der Job.
//
// Konsumenten: beat-anchor.js, motif-scan.js (beides), figur-anchor.js (nur der Cron —
// dort zählt ein Ausfall je Kern, nicht je Figur).

const { updateJob, createJob, enqueueJob, findActiveJobId } = require('./shared');
const { hasBookRole } = require('../../db/book-access');
const embed = require('../../lib/embed');
const retrieval = require('../../lib/semantic-retrieval');
const { throwIfAborted } = require('../../lib/abort.js');

/**
 * Ein Fehler (Embedding-/Rerank-Endpunkt weg, kaputte Query) kostet nur diesen Eintrag:
 * geloggt, übersprungen, seine bisherigen Fundstellen bleiben stehen (kein Full-Replace
 * mit [] — ein Ausfall ist keine Aussage «nicht im Text»). Auch der Schreibschritt gehört
 * in `scan`: verschwindet eine Seite/Szene zwischen Suche und Write (FK-Fehler), kostet
 * das nur diesen Eintrag, nicht den Lauf.
 *
 * @param {object} o
 * @param {string} o.phase i18n-Key des Fortschritts ({ done, total })
 * @param {(item) => string} o.label Eintrag in der Warnzeile
 * @param {(item) => Promise<Array|null>} o.scan sucht und schreibt; geschriebene
 *   Fundstellen oder null (Eintrag während des Laufs gelöscht)
 * @returns {Promise<{ occurrences: number, hidden: number, failed: number }>}
 */
async function scanAnchorItems({ jobId, log, phase, items, signal, label, scan }) {
  const out = { occurrences: 0, hidden: 0, failed: 0 };
  const total = items.length;
  updateJob(jobId, { statusText: phase, statusParams: { done: 0, total }, progress: 5 });
  for (let i = 0; i < total; i++) {
    throwIfAborted(signal());
    try {
      const rows = await scan(items[i]) || [];
      const hidden = rows.filter(r => r.hidden).length;
      out.hidden += hidden;
      out.occurrences += rows.length - hidden;
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      out.failed++;
      log.warn(`${label(items[i])} übersprungen: ${e.message}`);
    }
    updateJob(jobId, {
      statusText: phase, statusParams: { done: i + 1, total },
      progress: 5 + Math.round(((i + 1) / total) * 90),
    });
  }
  return out;
}

/**
 * Nacht-Cron: je (Buch, User) einen Lauf einreihen. Übersprungen wird, wer das Buch nicht
 * mehr bearbeiten darf (gleiche Mindestrolle wie der manuelle Start — sonst schriebe der
 * Cron Auszüge des Buchs für jemanden ohne Zugriff weiter), ein Buch ohne fertigen Index
 * (der Lauf endete ohnehin sofort) und wer schon einen laufenden Job hat.
 *
 * @param {object} o
 * @param {Array<{book_id:number,user_email:string}>} o.scopes
 * @param {(bookId, userEmail) => boolean} [o.upToDate] true = nichts geändert, kein Lauf
 * @param {(jobId, bookId, userEmail) => any} o.run
 */
function enqueueAnchorScopes({ type, label, minRole, scopes, upToDate = () => false, run }) {
  const out = { enqueued: 0, skipped: 0, unchanged: 0 };
  const semantic = embed.isEnabled();
  for (const { book_id, user_email } of scopes) {
    if (!hasBookRole(book_id, user_email, minRole)
      || (semantic && !retrieval.indexReady(book_id))
      || findActiveJobId(type, book_id, user_email)) { out.skipped++; continue; }
    if (upToDate(book_id, user_email)) { out.unchanged++; continue; }
    const jobId = createJob(type, book_id, user_email, label, null, book_id);
    enqueueJob(jobId, () => run(jobId, book_id, user_email));
    out.enqueued++;
  }
  return out;
}

module.exports = { scanAnchorItems, enqueueAnchorScopes };
