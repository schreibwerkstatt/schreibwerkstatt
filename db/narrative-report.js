'use strict';
// Gather-Schicht für den deterministischen Buch-Befund (read-time).
// Sammelt die bereits persistierten Katalog-Zeilen eines Buchs (pro User) und
// übergibt sie an die pure Engine lib/narrative-report.js. Kein KI-Call, kein Cache —
// jeder Aufruf rechnet frisch, reagiert also sofort auf Änderungen an
// Ereignissen, Soll-Erzählform und Kapitelfolge.
//
// Die Kapitel-Achse sind die Kapitel mit Profil in der HEUTIGEN Buchreihenfolge, ohne
// ausgeschlossene (narrative-profiles.js#listLiveChapters) — dieselbe wie in der Karte.
const { db } = require('./connection');
const { NOW_ISO_SQL } = require('./now');
const { computeNarrativeReport, compareErzaehlform, NARRATIVE_REPORT_THRESHOLDS } = require('../lib/narrative-report');
const { getBookSettings } = require('./schema');
const { listLiveChapters } = require('./narrative-profiles');
require('./migrations');

function gatherNarrativeReportData(bookId, userEmail) {
  const bookIdInt = parseInt(bookId);
  const email = userEmail || null;

  const profiled = new Set(db.prepare(
    'SELECT chapter_id FROM chapter_narrative_profile WHERE book_id = ? AND user_email IS ? AND chapter_id IS NOT NULL'
  ).all(bookIdInt, email).map(r => r.chapter_id));
  const chapters = listLiveChapters(bookIdInt).filter(c => profiled.has(c.chapter_id));

  const events = db.prepare(`
    SELECT fe.chapter_id
      FROM figure_events fe
      JOIN figures f ON f.id = fe.figure_id
     WHERE f.book_id = ? AND f.user_email IS ? AND f.stale = 0 AND fe.chapter_id IS NOT NULL
  `).all(bookIdInt, email);

  // Abweichung zur Lese-Zeit aus der AKTUELLEN Soll-Erzählform berechnen (wie
  // getChapterNarrativeProfile), nicht aus dem beim Lauf gespeicherten Flag.
  const bs = getBookSettings(bookIdInt, email);
  const sollP = bs?.erzaehlperspektive || null;
  const sollT = bs?.erzaehlzeit || null;
  const narrative = db.prepare(`
    SELECT chapter_id, perspektive, erzaehlzeit, intensitaet, pov_konfidenz
      FROM chapter_narrative_profile
     WHERE book_id = ? AND user_email IS ?
  `).all(bookIdInt, email).map(r => ({
    chapter_id: r.chapter_id,
    perspektive: r.perspektive,
    erzaehlzeit: r.erzaehlzeit,
    intensitaet: r.intensitaet,
    pov_konfidenz: r.pov_konfidenz,
    pov_abweichung: compareErzaehlform(sollP, r.perspektive) === 'abweichung',
    tempus_abweichung: compareErzaehlform(sollT, r.erzaehlzeit) === 'abweichung',
  }));

  return { chapters, events, narrative };
}

/** Deterministischer Buch-Befund eines Buchs (read-time, pure Engine über gesammelte Zeilen).
 *  Unter MIN_CHAPTERS_FOR_REPORT Kapiteln nur `{ tooFewChapters, chapterCount, minChapters }`:
 *  Spannungs- und Spannen-Befunde über eine Handvoll grosser Kapitel sind Artefakte
 *  der Gliederung. */
function getNarrativeReport(bookId, userEmail) {
  const data = gatherNarrativeReportData(bookId, userEmail);
  const minChapters = NARRATIVE_REPORT_THRESHOLDS.MIN_CHAPTERS_FOR_REPORT;
  if (data.chapters.length < minChapters) {
    return { tooFewChapters: true, chapterCount: data.chapters.length, minChapters };
  }
  return computeNarrativeReport(data);
}

// ── KI-Dach-Befund (Autoren-Befund) — persistiert je (Buch, User) ────────────────
/** Speichert den vom Job erzeugten Autoren-Befund (JSON) — Upsert pro Buch+User. */
function saveAutorenBefund(bookId, userEmail, report) {
  const bookIdInt = parseInt(bookId);
  const email = userEmail || null;
  const json = JSON.stringify(report || {});
  db.prepare(`
    INSERT INTO narrative_report (book_id, user_email, report_json, updated_at)
    VALUES (?, ?, ?, ${NOW_ISO_SQL})
    ON CONFLICT(book_id, user_email) DO UPDATE SET report_json = excluded.report_json, updated_at = excluded.updated_at
  `).run(bookIdInt, email, json);
}

/** Entfernt einen gespeicherten Autoren-Befund (Buch unter der Kapitel-Schwelle). */
function deleteAutorenBefund(bookId, userEmail) {
  db.prepare('DELETE FROM narrative_report WHERE book_id = ? AND user_email IS ?')
    .run(parseInt(bookId), userEmail || null);
}

// Kategorien gespeicherter Befunde, die nicht (mehr) zum Erzählprofil gehören — auch aus
// importierten Büchern. Figuren: Figuren → Präsenz, Motive: Motiv-Werkstatt, Orte:
// Schauplätze-Karte. Mit ihnen fällt die Zusammenfassung, sie verdichtet auch diese Einträge.
const FOREIGN_KATEGORIEN = new Set(['figuren', 'thema', 'orte']);

/** Liest den gespeicherten Autoren-Befund + Zeitstempel; null wenn keiner existiert. */
function getAutorenBefund(bookId, userEmail) {
  const bookIdInt = parseInt(bookId);
  const email = userEmail || null;
  const row = db.prepare(
    'SELECT report_json, updated_at FROM narrative_report WHERE book_id = ? AND user_email IS ?'
  ).get(bookIdInt, email);
  if (!row) return null;
  try {
    const report = JSON.parse(row.report_json);
    const alle = report.befunde || [];
    const befunde = alle.filter(b => !FOREIGN_KATEGORIEN.has(b?.kategorie));
    const zusammenfassung = befunde.length === alle.length ? report.zusammenfassung : '';
    return { ...report, zusammenfassung, befunde, updated_at: row.updated_at };
  } catch { return null; }
}

module.exports = { getNarrativeReport, gatherNarrativeReportData, saveAutorenBefund, deleteAutorenBefund, getAutorenBefund };
