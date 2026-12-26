'use strict';
// Tageswerte der eigenen Textarbeit (`writing_activity`, Migration 418).
// Schreibweg: db/page-revisions.js#insert je eigenem Save. Leseweg:
// /me/profile-stats-history («Meine Statistik», Kacheln «Neu und gestrichen»
// und «Wo du schreibst»). Doku: docs/my-stats.md.

const { db } = require('./connection');
require('./migrations');
const { localIsoDate } = require('../lib/local-date');
const { qMarks } = require('../lib/validate');

// Quellen, die als eigene Textarbeit zaehlen. Ohne `import`, `restore`,
// `review`, `split`, `merge` (bewegen Text, schreiben keinen) und ohne
// `offline`: der Save nach dem Wiederverbinden traegt den ganzen Zuwachs.
const ACTIVITY_SOURCES = new Set(['focus', 'main', 'book', 'macapp', 'chat-apply', 'lektorat-apply', 'conflict']);

// Browser-Namen aus lib/ua-label.js#uaLabel: «Chrome (Android)» ist das Web am
// Handy, «Pixel 10 (Android)» die App.
const BROWSERS = new Set(['Edge', 'Opera', 'Firefox', 'Chrome', 'Chromium', 'Safari']);

/** Quelle der Tageswerte. Die Android-App sendet `main` wie das Web; erkennbar
 *  ist sie am Client-Label (content-store#_clientFromCtx). Gleiche Regel fuer den
 *  Altbestand in Migration 418. */
function activitySource(source, client) {
  if (source !== 'main') return source;
  const label = String(client || '');
  const device = label.match(/^(.+?) (?:\(|· )Android\)?$/)?.[1];
  return label === 'Android-App' || (device && !BROWSERS.has(device)) ? 'androidapp' : source;
}

const _upsert = db.prepare(`
  INSERT INTO writing_activity (user_email, book_id, date, source, mobile, chars_added, chars_removed, saves, estimated)
  VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0)
  ON CONFLICT(user_email, book_id, date, source, mobile, estimated) DO UPDATE SET
    chars_added = chars_added + excluded.chars_added,
    chars_removed = chars_removed + excluded.chars_removed,
    saves = saves + 1
`);

const _words = (s) => String(s || '').split(/\s+/).filter(Boolean);

/** Zeichen neuer und weggefallener Woerter zwischen zwei Klartexten (Multimenge,
 *  ohne Leerraum). Ein ersetztes Wort zaehlt auf beiden Seiten — die blosse
 *  Laengendifferenz verschwiege Ueberarbeitung —, Umstellen auf keiner. Ist das
 *  erste geaenderte Wort nur verlaengert oder gekuerzt, zaehlt der Unterschied:
 *  der Autosave trifft oft mitten ins Wort («Hau» → «Haus.»). */
function wordDelta(before, after) {
  let a = _words(before), b = _words(after);
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  a = a.slice(start, endA);
  b = b.slice(start, endB);
  let added = 0, removed = 0;
  if (a.length && b.length && (b[0].startsWith(a[0]) || a[0].startsWith(b[0]))) {
    const diff = b.shift().length - a.shift().length;
    if (diff > 0) added = diff; else removed = -diff;
  }
  const count = new Map();
  for (const w of a) count.set(w, (count.get(w) || 0) + 1);
  for (const w of b) {
    const n = count.get(w) || 0;
    if (n > 0) count.set(w, n - 1);
    else added += w.length;
  }
  for (const [w, n] of count) removed += w.length * n;
  return { added, removed };
}

/** Handy/Tablet laut Client-Label (lib/ua-label.js bzw. Geraetename der App). */
function isMobileClient(client) {
  return /\b(Android|iOS)\b/.test(String(client || ''));
}

/** Einen eigenen Save auf den heutigen App-Tag buchen. */
function recordActivity({ userEmail, bookId, source, client = null, before, after }) {
  if (!userEmail || !ACTIVITY_SOURCES.has(source)) return;
  const { added, removed } = wordDelta(before, after);
  if (!added && !removed) return;
  _upsert.run(userEmail, bookId, localIsoDate(), activitySource(source, client), isMobileClient(client) ? 1 : 0, added, removed);
}

/** Tageswerte eines Kontos, ueber die gegebenen Buecher summiert, plus der
 *  erste Tag mit genau erfassten Werten (davor: geschaetzt aus Revisionen;
 *  null = es gibt keine geschaetzten). */
function listActivity(userEmail, bookIds) {
  if (!bookIds?.length) return { rows: [], since: null };
  const ph = qMarks(bookIds);
  const rows = db.prepare(`
    SELECT date, source, mobile, SUM(chars_added) AS added, SUM(chars_removed) AS removed
      FROM writing_activity WHERE user_email = ? AND book_id IN (${ph})
     GROUP BY date, source, mobile ORDER BY date ASC, source ASC, mobile ASC
  `).all(userEmail, ...bookIds);
  const m = db.prepare(`
    SELECT MIN(CASE WHEN estimated = 0 THEN date END) AS exact, MAX(CASE WHEN estimated = 1 THEN date END) AS est
      FROM writing_activity WHERE user_email = ? AND book_id IN (${ph})
  `).get(userEmail, ...bookIds);
  return { rows, since: m?.est ? (m.exact || localIsoDate()) : null };
}

module.exports = { recordActivity, listActivity, wordDelta, isMobileClient, ACTIVITY_SOURCES };
