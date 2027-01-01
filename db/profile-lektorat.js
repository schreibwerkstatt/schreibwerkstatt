'use strict';
// Lektorat-Profil ueber mehrere Buecher («Meine Statistik»). Rechnung:
// lib/lektorat-profile.js. Zaehlt buchweit wie die Kachel daneben (nicht je
// Pruefer): es geht um den Text dieser Buecher.

const { db } = require('./connection');
require('./migrations');
const { localIsoDate, localIsoDaysAgo, dayStartIsoOf } = require('../lib/local-date');
const { qMarks } = require('../lib/validate');
const { createPacer } = require('../lib/yield-loop');
const { createLektoratProfile } = require('../lib/lektorat-profile');

// Die Karte laedt bei jeder Tab-Rueckkehr neu; die Befundlisten sind mehrere MB
// JSON. Das Ergebnis haengt nur an den Laeufen und am Tag → danach gemerkt, und
// zwar als Promise: beide Statistik-Routen fragen gleichzeitig und teilen sich
// eine Rechnung.
const _cache = new Map();
const CACHE_MAX = 50;

// Gelesen und gerechnet wird je Abschnitt, dazwischen bekommen andere Requests
// den Prozess (lib/CLAUDE.md «Server nie blockieren»).
async function _compute(bookIds, ph) {
  const pages = db.prepare(`SELECT DISTINCT page_id FROM page_checks WHERE book_id IN (${ph})`).pluck().all(...bookIds);
  const checksOfPage = db.prepare(`
    SELECT c.id, c.page_id, c.checked_at, c.saved_at, c.error_count, c.errors_json, c.applied_errors_json,
           COALESCE(c.words, ps.words, 0) AS words
      FROM page_checks c LEFT JOIN page_stats ps ON ps.page_id = c.page_id
     WHERE c.page_id = ? AND c.book_id IN (${ph})
  `);
  const acc = createLektoratProfile({
    // Stand bis einschliesslich heute − 30 = vor Beginn des Tages heute − 29.
    // `checked_at` ist UTC, der Stichtag ein App-Tag → als UTC-Instant.
    cutoffIso: dayStartIsoOf(localIsoDaysAgo(29)),
    dayOf: (iso) => localIsoDate(new Date(iso)),
  });
  const pace = createPacer();
  for (const pageId of pages) {
    await pace();
    acc.addPage(checksOfPage.all(pageId, ...bookIds));
  }
  return acc.result();
}

async function lektoratProfile(bookIds) {
  if (!bookIds?.length) return null;
  const ph = qMarks(bookIds);
  const today = localIsoDate();
  const sig = db.prepare(`
    SELECT COUNT(*) AS n, MAX(id) AS id, MAX(saved_at) AS at, TOTAL(saved) AS saved, TOTAL(error_count) AS err
      FROM page_checks WHERE book_id IN (${ph})
  `).get(...bookIds);
  if (!sig.n) return null;
  const key = [...bookIds].sort((a, b) => a - b).join(',');
  const stamp = [today, sig.n, sig.id, sig.at, sig.saved, sig.err].join('|');
  const hit = _cache.get(key);
  if (hit?.stamp === stamp) return hit.value;
  const value = _compute(bookIds, ph);
  // Gescheitert ist kein Ergebnis: der naechste Aufruf rechnet neu.
  value.catch(() => { if (_cache.get(key)?.value === value) _cache.delete(key); });
  _cache.delete(key);
  _cache.set(key, { stamp, value });
  if (_cache.size > CACHE_MAX) _cache.delete(_cache.keys().next().value);
  return value;
}

/** Zeichen der geprueften Abschnitte (aktueller Stand) — Nenner «je Normseite». */
function checkedChars(bookIds) {
  if (!bookIds?.length) return 0;
  const ph = qMarks(bookIds);
  return db.prepare(`
    SELECT COALESCE(SUM(chars), 0) AS chars FROM page_stats
     WHERE page_id IN (SELECT page_id FROM page_checks WHERE book_id IN (${ph}))
  `).get(...bookIds).chars;
}

module.exports = { lektoratProfile, checkedChars };
