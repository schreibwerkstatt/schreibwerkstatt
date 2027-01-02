'use strict';
// Nachzug der seitengebundenen Tabellen, wenn mergePageWithNext den Folge-
// abschnitt B in A aufgehen laesst. Laeuft INNERHALB der Merge-Transaktion, VOR
// dem DELETE von B — danach haette das CASCADE die Zeilen schon entfernt.
// Umkehrung von localdb-split-anchors.js; jede Tabelle mit page_id gehoert in
// genau eine Gruppe:
//   - Mit Textbeleg (QUOTED aus dem Split-Modell) → alle zu A, ohne Pruefung:
//     der Beleg steht jetzt in A.
//   - Erste Erwaehnung (Figur, Ort, Song, Wortschatz) → zu A; A steht im Buch
//     vor B, also bleibt sie die erste.
//   - Bewusst angehaengt → zu A: Ideen, Seiten-Chats, Recherche-Verknuepfungen,
//     Share-Links (Leser-Kommentare haengen am Link und an Block-IDs, nicht an
//     der Seite — sie bleiben verankert), Manuskript-Bilder (sonst nimmt das
//     CASCADE sie mit, obwohl A sie zeigt), Motiv-Zuordnung.
//   - Analyse-Zuordnung → zu A: Szenen, Lebensereignisse, Zeitstrahl, Belege der
//     Welt-Fakten. Sonst loeste das Loeschen sie, obwohl der Text noch da ist.
//   - Schreibzeit → zu A, Sekunden bzw. Zaehler addiert.
//   - Eigenschaft → zusammengelegt: Bearbeitungsstand (schwaechere Stufe; hat
//     nur einer eine, gilt die; aktuell nur, wenn beide aktuell waren; Notizen
//     aneinander), Textsorte (A gewinnt, sonst die von B).
//   - Paare (Redundanz-Ignorieren) → B durch A ersetzt, normiert a < b; das
//     Paar A↔B selbst faellt weg.
//   - Faellt mit B (CASCADE): Revisionen (B liegt im Papierkorb), Lektorat-
//     Befunde und -Cache (stabilisiertes Modul, docs/stabilisiert.md — der
//     naechste Lauf prueft den zusammengefuehrten Text), Titel-Werkstatt,
//     Struktur-Checks, Erledigt-Baselines, ausgeblendete Stilpruefungen (es gilt,
//     was in A ausgeblendet ist), Sperren, Anwesenheit, Statusverlauf.
//   - Abgeleitet aus dem Volltext → zieht die Facade nach dem Commit neu:
//     Figuren-Erwaehnungen, FTS, Beleg- und Verweis-Index, Stats; Embeddings und
//     Inhaltsangabe baut der Index-Job aus dem Buch-Event.

const { db } = require('../../../db/connection');
const { statusRank } = require('../../../db/redaktion');
const { QUOTED } = require('./localdb-split-anchors');

// [Tabelle, Seiten-Spalte, Objekt-Spalten] — Fundstellen-Indizes ohne Unique-
// Index, deren Scan «ein Ort zaehlt einmal» garantiert (Ist-Dichte): traegt A
// dasselbe Objekt schon, faellt B's Zeile weg, sonst zaehlte A es doppelt.
const OCC_DEDUP = [
  ['motif_occurrences', 'page_id', ['motif_id']],
  ['plot_beat_occurrences', 'page_id', ['beat_id']],
  ['draft_figure_occurrences', 'page_id', ['draft_id', 'kern']],
];
const _occDedupTables = new Set(OCC_DEDUP.map(([table]) => table));

// [Tabelle, Seiten-Spalte] — schlicht umhaengen, keine Unique-Konflikte moeglich.
const REHANG = [
  ...QUOTED.filter(([table]) => !_occDedupTables.has(table)).map(([table, col]) => [table, col]),
  ['figure_inner_facts', 'bis_page_id'],
  ['figure_view_steps', 'page_id'],
  ['figures', 'erste_erwaehnung_page_id'],
  ['locations', 'erste_erwaehnung_page_id'],
  ['songs', 'erste_erwaehnung_page_id'],
  ['lexicon_terms', 'first_page_id'],
  ['lexicon_ngrams', 'first_page_id'],
  ['ideen', 'page_id'],
  ['chat_sessions', 'page_id'],
  ['share_links', 'page_id'],
  ['page_images', 'page_id'],
  ['figure_scenes', 'page_id'],
  ['figure_events', 'page_id'],
];

// Verknuepfungen ohne Unique-Index, bei denen A und B dasselbe Objekt tragen
// koennen: B's Zeile faellt weg, wenn A das Objekt schon traegt — sonst stuende
// A danach doppelt am Ereignis. [Tabelle, Seiten-Spalte, Objekt-Spalte].
const REHANG_DEDUP = [
  ['zeitstrahl_event_pages', 'page_id', ['event_id']],
  ...OCC_DEDUP,
];

// Unique-Index ueber page_id: was A schon hat, faellt mit B weg.
const REHANG_OR_IGNORE = [
  ['research_item_links', 'page_id'],
  ['motif_pages', 'page_id'],
  ['world_fact_pages', 'page_id'],
  ['figure_page_belege', 'page_id'],
];

function _rehang(aId, bId) {
  const moved = {};
  const count = (key, n) => { if (n) moved[key] = (moved[key] || 0) + n; };
  for (const [table, col] of REHANG) {
    count(`${table}.${col}`, db.prepare(`UPDATE ${table} SET ${col} = ? WHERE ${col} = ?`).run(aId, bId).changes);
  }
  for (const [table, col, objs] of REHANG_DEDUP) {
    const same = objs.map(o => `a.${o} = ${table}.${o}`).join(' AND ');
    db.prepare(`DELETE FROM ${table} WHERE ${col} = ? AND EXISTS (SELECT 1 FROM ${table} AS a WHERE a.${col} = ? AND ${same})`).run(bId, aId);
    count(`${table}.${col}`, db.prepare(`UPDATE ${table} SET ${col} = ? WHERE ${col} = ?`).run(aId, bId).changes);
  }
  for (const [table, col] of REHANG_OR_IGNORE) {
    count(`${table}.${col}`, db.prepare(`UPDATE OR IGNORE ${table} SET ${col} = ? WHERE ${col} = ?`).run(aId, bId).changes);
  }
  return moved;
}

function _mergeWritingTime(aId, bId) {
  db.prepare(`
    UPDATE lektorat_time AS a SET seconds = a.seconds + b.seconds
      FROM lektorat_time AS b
     WHERE a.page_id = ? AND b.page_id = ? AND a.user_email = b.user_email AND a.date = b.date
  `).run(aId, bId);
  db.prepare('UPDATE OR IGNORE lektorat_time SET page_id = ? WHERE page_id = ?').run(aId, bId);
  db.prepare(`
    UPDATE user_page_usage AS a
       SET use_count = a.use_count + b.use_count, last_used = MAX(a.last_used, b.last_used)
      FROM user_page_usage AS b
     WHERE a.page_id = ? AND b.page_id = ? AND a.user_email = b.user_email
  `).run(aId, bId);
  db.prepare('UPDATE OR IGNORE user_page_usage SET page_id = ? WHERE page_id = ?').run(aId, bId);
}

// Paare stehen normiert mit a < b (db/redundancy.js). Ein Paar (X, B) wird zu
// (min(X,A), max(X,A)); existiert es schon, faellt das alte mit B weg.
function _mergeDismissals(aId, bId) {
  db.prepare(`
    INSERT OR IGNORE INTO redundancy_dismissals (book_id, user_email, kind, page_a_id, page_b_id, created_at)
    SELECT book_id, user_email, kind,
           MIN(CASE WHEN page_a_id = @b THEN page_b_id ELSE page_a_id END, @a),
           MAX(CASE WHEN page_a_id = @b THEN page_b_id ELSE page_a_id END, @a),
           created_at
      FROM redundancy_dismissals
     WHERE (page_a_id = @b OR page_b_id = @b) AND page_a_id <> @a AND page_b_id <> @a
  `).run({ a: aId, b: bId });
}

/** Bearbeitungsstand nach dem Zusammenfuehren (rein, fuer den Unit-Test).
 *  `a`/`b`: Zeile aus page_editorial_status oder null; `aCurrent`/`bCurrent`:
 *  bezog sich der Stand auf den letzten Text der Seite. Liefert null (kein
 *  Stand) oder { status, note, current }. */
function mergedEditorialStatus(a, b, aCurrent, bCurrent) {
  const sides = [a && { ...a, current: aCurrent }, b && { ...b, current: bCurrent }].filter(s => s?.status);
  if (!sides.length) return null;
  const weakest = sides.reduce((w, s) => (statusRank(s.status) < statusRank(w.status) ? s : w));
  const notes = sides.map(s => String(s.note || '').trim()).filter(Boolean);
  return {
    status: weakest.status,
    note: notes.length ? notes.join('\n\n') : null,
    current: sides.every(s => s.current),
    staleAnchor: sides.find(s => !s.current)?.content_updated_at ?? null,
  };
}

function _isCurrent(row, pageUpdatedAt) {
  return !!row?.content_updated_at && !(String(pageUpdatedAt || '') > String(row.content_updated_at));
}

function _mergeProperties(a, b, now) {
  const stA = db.prepare('SELECT * FROM page_editorial_status WHERE page_id = ?').get(a.page_id);
  const stB = db.prepare('SELECT * FROM page_editorial_status WHERE page_id = ?').get(b.page_id);
  const merged = mergedEditorialStatus(stA, stB, _isCurrent(stA, a.updated_at), _isCurrent(stB, b.updated_at));
  if (merged) {
    const src = (stA?.status ? stA : stB);
    // Ein veralteter Stand bleibt veraltet: sein Anker liegt vor dem neuen
    // pages.updated_at (`now`), db/redaktion.js#_mapRow meldet dann stale.
    const anchor = merged.current ? now : (merged.staleAnchor || src.content_updated_at);
    db.prepare(`
      INSERT INTO page_editorial_status (page_id, book_id, status, note, content_updated_at, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(page_id) DO UPDATE SET status = excluded.status, note = excluded.note,
        content_updated_at = excluded.content_updated_at
    `).run(a.page_id, a.book_id, merged.status, merged.note, anchor, src.updated_by, src.updated_at);
    if (merged.status !== (stA?.status || null)) {
      db.prepare('INSERT INTO page_editorial_status_events (page_id, status, at) VALUES (?, ?, ?)')
        .run(a.page_id, merged.status, now);
    }
  }
  db.prepare(`
    INSERT OR IGNORE INTO page_textsorte (page_id, book_id, textsorte, updated_at)
    SELECT ?, book_id, textsorte, updated_at FROM page_textsorte WHERE page_id = ?
  `).run(a.page_id, b.page_id);
}

/**
 * Innerhalb der Merge-Transaktion aufrufen, nachdem A den zusammengefuehrten
 * Text traegt und BEVOR B geloescht wird. `a`/`b`: pages-Zeilen VOR dem Merge
 * (page_id, book_id, updated_at). Liefert die Zahl umgehaengter Zeilen je
 * Tabelle (fuers Log).
 */
function applyMergeSideEffects({ a, b, now }) {
  _mergeProperties(a, b, now);
  _mergeWritingTime(a.page_id, b.page_id);
  _mergeDismissals(a.page_id, b.page_id);
  // Eine blosse Vermutung an A weicht dem Beleg der Analyse aus B.
  db.prepare(`DELETE FROM figure_page_belege WHERE page_id = ? AND quelle = 'semantik'
    AND figure_id IN (SELECT figure_id FROM figure_page_belege WHERE page_id = ? AND quelle = 'analyse')`).run(a.page_id, b.page_id);
  return _rehang(a.page_id, b.page_id);
}

module.exports = { applyMergeSideEffects, mergedEditorialStatus, REHANG, REHANG_OR_IGNORE };
