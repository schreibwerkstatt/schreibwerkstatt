'use strict';
// Pflege einzelner Welt-Fakten durch den Autor (Welt-Karte). Was er ändert, steht
// in `manual_fields` (`manually_edited` = «mindestens eines»): der Full-Replace der
// Komplettanalyse (world-facts.js#saveFaktenToDb) lässt solche Zeilen stehen und führt nur
// ihre übrigen Felder nach.
//
// Löschen oder Umformulieren einer ANALYSE-Aussage legt eine Unterdrückung an
// (world_fact_suppressions, bei Umformulierung mit `replaced_by` = diese Zeile): sonst
// fände der nächste Lauf die Aussage wieder. Kapitel-Bezüge des Autors (`chapter_ids`)
// stehen als `world_fact_chapters.manual = 1` und überdauern den Neubau der Brücken.

const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { normFaktKategorie, factKey } = require('./world-facts');
const { qMarks } = require('../lib/validate');
const { FACT } = require('./manual-fields');

const MAX_FAKT = 2000;
const MAX_SUBJEKT = 200;

class WorldFactEditError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status; }
}

function _fields(body, { partial }) {
  const out = {};
  if (!partial || body.fakt !== undefined) {
    const fakt = String(body.fakt ?? '').trim();
    if (!fakt) throw new WorldFactEditError('FAKT_REQUIRED');
    if (fakt.length > MAX_FAKT) throw new WorldFactEditError('FAKT_TOO_LONG');
    out.fakt = fakt;
  }
  if (!partial || body.subjekt !== undefined) {
    const subjekt = String(body.subjekt ?? '').trim();
    if (subjekt.length > MAX_SUBJEKT) throw new WorldFactEditError('SUBJEKT_TOO_LONG');
    out.subjekt = subjekt || null;
  }
  if (!partial || body.kategorie !== undefined) out.kategorie = normFaktKategorie(body.kategorie);
  return out;
}

// chapter_ids: Array von Kapitel-IDs dieses Buchs (undefined = unverändert lassen).
function _chapterIds(bookId, raw) {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new WorldFactEditError('INVALID_CHAPTER_IDS');
  const ids = [...new Set(raw.map(v => parseInt(v, 10)).filter(v => v > 0))];
  if (ids.length !== raw.length) throw new WorldFactEditError('INVALID_CHAPTER_IDS');
  if (!ids.length) return [];
  const ok = new Set(db.prepare(`SELECT chapter_id FROM chapters WHERE book_id = ? AND chapter_id IN (${qMarks(ids)})`)
    .all(bookId, ...ids).map(r => r.chapter_id));
  if (ids.some(id => !ok.has(id))) throw new WorldFactEditError('INVALID_CHAPTER_IDS');
  return ids;
}

function _setManualChapters(factId, ids) {
  if (ids === undefined) return;
  db.prepare('DELETE FROM world_fact_chapters WHERE fact_id = ? AND manual = 1').run(factId);
  // Ein schon von der Analyse gesetzter Bezug wird zum manuellen (überdauert den Neubau).
  const up = db.prepare(`INSERT INTO world_fact_chapters (fact_id, chapter_id, manual) VALUES (?, ?, 1)
                          ON CONFLICT(fact_id, chapter_id) DO UPDATE SET manual = 1`);
  for (const c of ids) up.run(factId, c);
}

function _sameChapters(factId, ids) {
  const da = db.prepare('SELECT chapter_id FROM world_fact_chapters WHERE fact_id = ? AND manual = 1').pluck().all(factId);
  return da.length === ids.length && ids.every(id => da.includes(id));
}

function _suppress(bookId, userEmail, row, replacedBy) {
  db.prepare(`INSERT INTO world_fact_suppressions (book_id, user_email, fact_key, subjekt, fakt, replaced_by, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL})
              ON CONFLICT DO UPDATE SET replaced_by = excluded.replaced_by`)
    .run(bookId, userEmail || null, factKey(row.subjekt, row.fakt), row.subjekt || null, row.fakt, replacedBy);
}

function _row(bookId, userEmail, id) {
  const factId = parseInt(id, 10);
  if (!factId) return null;
  return db.prepare('SELECT id, subjekt, fakt, kategorie, manually_edited, manual_fields FROM world_facts WHERE id = ? AND book_id = ? AND user_email IS ?')
    .get(factId, bookId, userEmail || null) || null;
}

/** Neuen Fakt anlegen (vorne einreihen). Body: { fakt, subjekt?, kategorie?, chapter_ids? }. @returns {number} id */
function createWorldFact(bookId, userEmail, body) {
  const f = _fields(body || {}, { partial: false });
  const chapterIds = _chapterIds(bookId, body?.chapter_ids);
  return db.transaction(() => {
    const { m } = db.prepare('SELECT MIN(sort_order) AS m FROM world_facts WHERE book_id = ? AND user_email IS ?')
      .get(bookId, userEmail || null);
    const id = db.prepare(`
      INSERT INTO world_facts (book_id, kategorie, subjekt, fakt, sort_order, user_email, manually_edited, manual_fields, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ${NOW_ISO_SQL})`)
      .run(bookId, f.kategorie, f.subjekt, f.fakt, (m ?? 1) - 1, userEmail || null, FACT.serialize(FACT.fields)).lastInsertRowid;
    _setManualChapters(id, chapterIds);
    return id;
  })();
}

/** Fakt ändern (Teilmenge von { fakt, subjekt, kategorie, chapter_ids }). Tatsächlich
 *  Geändertes ist danach geschützt; unverändert Mitgeschicktes schützt nichts. Ändert sich der Wortlaut einer Analyse-Aussage, wird das Original
 *  unterdrückt und zeigt auf diese Zeile — seine Fundstellen landen künftig hier. */
function updateWorldFact(bookId, userEmail, id, body) {
  const row = _row(bookId, userEmail, id);
  if (!row) throw new WorldFactEditError('NOT_FOUND', 404);
  const f = _fields(body || {}, { partial: true });
  const chapterIds = _chapterIds(bookId, body?.chapter_ids);
  const neu = { subjekt: 'subjekt' in f ? f.subjekt : row.subjekt, fakt: 'fakt' in f ? f.fakt : row.fakt };
  const reworded = factKey(neu.subjekt, neu.fakt) !== factKey(row.subjekt, row.fakt);
  const manual = FACT.fieldSet(row);
  const wortlautDerAnalyse = !manual.has('fakt');
  const changed = Object.keys(f).filter(k => (k === 'kategorie' ? normFaktKategorie(row.kategorie) : row[k] || null) !== f[k]);
  const kapitelNeu = chapterIds !== undefined && !_sameChapters(row.id, chapterIds);
  if (!changed.length && !kapitelNeu) return row.id;
  for (const k of changed) manual.add(k);
  if (kapitelNeu) { if (chapterIds.length) manual.add('kapitel'); else manual.delete('kapitel'); }
  const manualJson = FACT.serialize(manual);
  db.transaction(() => {
    if (wortlautDerAnalyse && reworded) _suppress(bookId, userEmail, row, row.id);
    const sets = changed.map(k => `${k} = @${k}`);
    db.prepare(`UPDATE world_facts SET ${[...sets, 'manual_fields = @manualJson', 'manually_edited = @edited', `updated_at = ${NOW_ISO_SQL}`].join(', ')} WHERE id = @id`)
      .run({ ...Object.fromEntries(changed.map(k => [k, f[k]])), manualJson, edited: manualJson ? 1 : 0, id: row.id });
    if (kapitelNeu) _setManualChapters(row.id, chapterIds);
  })();
  return row.id;
}

/** Fakt löschen. Eine Analyse-Aussage wird unterdrückt, damit der nächste Lauf sie nicht
 *  wieder anlegt; Unterdrückungen, die auf einen gepflegten Fakt zeigten, bleiben bestehen
 *  (FK SET NULL) — der Autor hat die Aussage damit zweimal verworfen. */
function deleteWorldFact(bookId, userEmail, id) {
  const row = _row(bookId, userEmail, id);
  if (!row) throw new WorldFactEditError('NOT_FOUND', 404);
  db.transaction(() => {
    if (!FACT.fieldSet(row).has('fakt')) _suppress(bookId, userEmail, row, null);
    db.prepare('DELETE FROM world_facts WHERE id = ?').run(row.id);
  })();
  return row.id;
}

/** Unterdrückung aufheben: die nächste Analyse darf die Aussage wieder anlegen. */
function restoreSuppressedFact(bookId, userEmail, id) {
  const supId = parseInt(id, 10);
  const r = supId
    ? db.prepare('DELETE FROM world_fact_suppressions WHERE id = ? AND book_id = ? AND user_email IS ?')
      .run(supId, bookId, userEmail || null)
    : { changes: 0 };
  if (!r.changes) throw new WorldFactEditError('NOT_FOUND', 404);
}

module.exports = { WorldFactEditError, createWorldFact, updateWorldFact, deleteWorldFact, restoreSuppressedFact };
