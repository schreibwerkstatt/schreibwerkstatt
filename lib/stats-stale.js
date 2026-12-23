'use strict';
// Stale-Urteil der Buchstatistik: hat sich der Buchstand seit dem letzten Sync
// (page_stats + book_stats_history) geändert? Rein, ohne DB — die Route
// POST /history/stats-stale/:book_id (routes/history/stats.js) liefert die Zeilen.
//
// Drei Signale:
//   (a) page-edited — eine Seite hat kein/veraltetes page_stats (updated_at ≠).
//   (b) new-day     — jüngste Seitenaktivität liegt nach dem letzten Snapshot-Tag.
//                     Beide Seiten im App-Kalender: recorded_at ist ein lokaler
//                     Tag (lib/local-date.js), updated_at ein UTC-Zeitstempel.
//   (c) char-growth — Σ page_stats.chars weicht > Toleranz vom Snapshot ab
//                     (Mehrfach-Edits am selben Tag; Tagesgranularität von (b) blind).

const { toIntId } = require('./validate');
const { localIsoDate, currentTz } = require('./local-date');

/**
 * @param {object} p
 * @param {Array<{id, updated_at}>} p.pages  autoritative Seitenliste des Clients
 * @param {Map<number, {chars, updated_at}>} p.stats  page_stats des Buchs je page_id
 * @param {null|{recorded_at, chars}} p.lastSnapshot  jüngste book_stats_history-Zeile
 * @param {string} [p.tz]  App-Zeitzone
 * @returns {{stale: boolean, reason?: string}}
 */
function statsStaleVerdict({ pages, stats, lastSnapshot, tz = currentTz() }) {
  if (!pages.length) return { stale: false, reason: 'no-pages' };

  for (const p of pages) {
    const id = toIntId(p?.id);
    if (!id) continue;
    const c = stats.get(id);
    if (!c || c.updated_at !== (p.updated_at || null)) return { stale: true, reason: 'page-edited' };
  }

  if (!lastSnapshot) return { stale: true, reason: 'no-snapshot' };

  let latestPageDay = null;
  for (const p of pages) {
    const t = p?.updated_at ? new Date(p.updated_at) : null;
    if (!t || Number.isNaN(t.getTime())) continue;
    const d = localIsoDate(t, tz);
    if (!latestPageDay || d > latestPageDay) latestPageDay = d;
  }
  if (latestPageDay && latestPageDay > lastSnapshot.recorded_at) return { stale: true, reason: 'new-day' };

  let sumChars = 0;
  for (const p of pages) {
    const c = stats.get(toIntId(p?.id));
    if (c) sumChars += Number(c.chars) || 0;
  }
  const snapChars = Number(lastSnapshot.chars) || 0;
  if (sumChars > 0 && snapChars > 0) {
    const tolerance = Math.max(50, snapChars * 0.005);
    if (Math.abs(sumChars - snapChars) > tolerance) return { stale: true, reason: 'char-growth' };
  }
  return { stale: false };
}

module.exports = { statsStaleVerdict };
