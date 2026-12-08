'use strict';
// Kennzahlen eines Komplettanalyse-Laufs, gelesen aus der Arbeitskopie nach dem Lauf
// (gespeicherter, nachbearbeiteter Stand — das, was der User im Katalog sieht).
// Regeln, keine Qualitätsnote: was zählbar falsch oder auffällig ist. Für «besser/
// schlechter» im Inhalt bleibt der Blick in die Ergebnis-Datei bzw. ein Judge.

const { normalizeForQuoteMatch, quoteFoundIn } = require('../../lib/quote-verify');

function _json(s, fallback) {
  if (Array.isArray(s)) return s;
  try { const v = JSON.parse(s || ''); return v ?? fallback; } catch { return fallback; }
}

function _dist(nums) {
  if (!nums.length) return { min: 0, median: 0, max: 0 };
  const s = [...nums].sort((a, b) => a - b);
  return { min: s[0], median: s[Math.floor(s.length / 2)], max: s[s.length - 1] };
}

const _hasEszett = (v) => typeof v === 'string' && /[ßẞ]/.test(v);

/**
 * @param {import('better-sqlite3').Database} db  Arbeitskopie nach dem Lauf
 * @param {{ bookId: number, email: string, bookText: string, pages: Array<{id:number, chapter_id:number|null}> }} o
 */
function collectMetrics(db, { bookId, email, bookText, pages }) {
  const q = (sql, ...a) => db.prepare(sql).all(bookId, email, ...a);
  const figuren = q('SELECT * FROM figures WHERE book_id = ? AND user_email IS ? AND COALESCE(stale, 0) = 0');
  const orte = q('SELECT * FROM locations WHERE book_id = ? AND user_email IS ? AND COALESCE(stale, 0) = 0');
  const szenen = q('SELECT * FROM figure_scenes WHERE book_id = ? AND user_email IS ? AND COALESCE(stale, 0) = 0');
  const relationen = q('SELECT * FROM figure_relations WHERE book_id = ? AND user_email IS ?');
  const fakten = q('SELECT * FROM world_facts WHERE book_id = ? AND user_email IS ?');
  const songs = q('SELECT id FROM songs WHERE book_id = ? AND user_email IS ?');
  const ereignisse = q('SELECT id, ereignis FROM zeitstrahl_events WHERE book_id = ? AND user_email IS ?');
  const figEvents = db.prepare(`SELECT fe.ereignis FROM figure_events fe JOIN figures f ON f.id = fe.figure_id
                                WHERE f.book_id = ? AND f.user_email IS ?`).all(bookId, email);

  // Schlüsselzitate: der Job verwirft nicht wörtliche — hier nachgezählt, was übrig ist.
  const hay = normalizeForQuoteMatch(bookText || '');
  let zitate = 0, zitateNichtWoertlich = 0;
  for (const f of figuren) {
    for (const z of _json(f.schluesselzitate, [])) {
      zitate++;
      if (hay && !quoteFoundIn(String(z || ''), hay)) zitateNichtWoertlich++;
    }
  }

  // Szenen je Kapitel und je Abschnitt (nur Kapitel/Abschnitte mit Text zählen).
  const chapters = [...new Set(pages.map(p => p.chapter_id ?? 0))];
  const perChapter = chapters.map(c => szenen.filter(s => (s.chapter_id ?? 0) === c).length);
  const perPage = pages.map(p => szenen.filter(s => s.page_id === p.id).length);

  // ß in generierten Texten (Schweizer Bücher: jedes ist ein Fehler, sofern der Buchtext keins hat).
  const genStrings = [
    ...figuren.flatMap(f => [f.beschreibung, f.motivation, f.konflikt, f.entwicklung, f.arc, f.hintergrund, f.aeusseres, f.stimme]),
    ...orte.flatMap(o => [o.beschreibung, o.stimmung]),
    ...szenen.flatMap(s => [s.titel, s.kommentar]),
    ...relationen.map(r => r.beschreibung),
    ...fakten.map(f => f.fakt),
    ...ereignisse.map(e => e.ereignis), ...figEvents.map(e => e.ereignis),
  ];

  const wertung = {};
  for (const s of szenen) wertung[s.wertung || '-'] = (wertung[s.wertung || '-'] || 0) + 1;
  const kommentarLen = szenen.map(s => String(s.kommentar || '').length);

  return {
    figuren: figuren.length,
    figurenOhneBeschreibung: figuren.filter(f => !String(f.beschreibung || '').trim()).length,
    figurenTypen: figuren.reduce((m, f) => { m[f.typ || '-'] = (m[f.typ || '-'] || 0) + 1; return m; }, {}),
    relationen: relationen.length,
    zitate, zitateNichtWoertlich,
    orte: orte.length,
    orteOhneBeschreibung: orte.filter(o => !String(o.beschreibung || '').trim()).length,
    szenen: szenen.length,
    szenenJeKapitel: _dist(perChapter),
    kapitelOhneSzene: perChapter.filter(n => n === 0).length,
    kapitel: chapters.length,
    abschnitte: pages.length,
    abschnitteMitMehrerenSzenen: perPage.filter(n => n >= 2).length,
    szenenWertung: wertung,
    szenenKommentarLaenge: _dist(kommentarLen),
    fakten: fakten.length,
    songs: songs.length,
    ereignisse: ereignisse.length,
    figurenEreignisse: figEvents.length,
    eszettImBuch: /[ßẞ]/.test(bookText || ''),
    eszettInTexten: genStrings.filter(_hasEszett).length,
  };
}

/** Kosten und Tokens des Laufs aus dem Ledger (alle Calls zum Buch ab Start). */
function collectCost(db, { bookId, sinceIso }) {
  const r = db.prepare(`SELECT COUNT(*) AS calls, COALESCE(SUM(usd), 0) AS usd, COALESCE(SUM(tokens_in), 0) AS tin,
                               COALESCE(SUM(tokens_out), 0) AS tout, COALESCE(SUM(cache_read_in), 0) AS cread,
                               GROUP_CONCAT(DISTINCT provider || ':' || model) AS models
                        FROM ai_cost_ledger WHERE book_id = ? AND ts >= ?`).get(bookId, sinceIso);
  return { calls: r.calls, usd: r.usd, tokensIn: r.tin, tokensOut: r.tout, cacheRead: r.cread, models: r.models || '' };
}

module.exports = { collectMetrics, collectCost };
