'use strict';
// Beat-zu-Beat-Beziehungen (Facade: db/plot.js).

const { db } = require('../connection');
const { NOW_ISO_SQL } = require('../now');
const { _beatBelongs } = require('./beats');
const { _codedError } = require('./shared');

// Validierungsfehler von createBeatRelation (Route → 400 mit diesem Code).
const REL_ERROR_CODES = new Set(['BEAT_REQUIRED', 'SELF_RELATION', 'BEAT_MISMATCH', 'TYP_REQUIRED']);

// ── Beat-zu-Beat-Beziehungen (Kausalitaet + Setup/Payoff) ────────────────────
// Gerichtete Kante from_beat --typ--> to_beat. `typ` ist Freitext (kuratierte
// Vorschlaege im Frontend, analog figure_relations). Pro Buch + User skopiert.
// Read-Aggregat liefert die Beat-Titel via JOIN (kein Snapshot).
const _REL_SELECT = `
  SELECT r.id, r.book_id, r.user_email, r.from_beat_id, r.to_beat_id, r.typ,
         fb.titel AS from_titel, tb.titel AS to_titel,
         r.created_at, r.updated_at
    FROM plot_beat_relations r
    JOIN plot_beats fb ON fb.id = r.from_beat_id
    JOIN plot_beats tb ON tb.id = r.to_beat_id
`;
const _stmtListBeatRelations = db.prepare(`${_REL_SELECT} WHERE r.book_id = ? AND r.user_email = ? ORDER BY r.from_beat_id, r.id`);
const _stmtGetBeatRelation = db.prepare(`${_REL_SELECT} WHERE r.id = ?`);
const _stmtInsertBeatRelation = db.prepare(`
  INSERT OR IGNORE INTO plot_beat_relations (book_id, user_email, from_beat_id, to_beat_id, typ, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ${NOW_ISO_SQL}, ${NOW_ISO_SQL})
`);
const _stmtFindBeatRelation = db.prepare('SELECT id FROM plot_beat_relations WHERE from_beat_id = ? AND to_beat_id = ? AND typ = ?');
// OR IGNORE: existiert die Zielkante schon (UNIQUE), bleibt die Zeile stehen (changes 0).
const _stmtUpdateBeatRelation = db.prepare(`
  UPDATE OR IGNORE plot_beat_relations
     SET from_beat_id = ?, to_beat_id = ?, typ = ?, updated_at = ${NOW_ISO_SQL}
   WHERE id = ?
`);
const _stmtDeleteBeatRelation = db.prepare('DELETE FROM plot_beat_relations WHERE id = ? AND user_email = ?');

function listBeatRelations(bookId, userEmail) {
  return _stmtListBeatRelations.all(parseInt(bookId), userEmail);
}

function getBeatRelation(id) {
  return _stmtGetBeatRelation.get(parseInt(id)) || null;
}

// Beide Beats muessen zu (Buch, User) gehoeren; keine Selbst-Kante, Typ gesetzt.
function _validRelation(bookId, userEmail, { fromBeatId, toBeatId, typ }) {
  const fid = parseInt(fromBeatId);
  const tid = parseInt(toBeatId);
  if (!Number.isInteger(fid) || !Number.isInteger(tid)) throw _codedError('BEAT_REQUIRED');
  if (fid === tid) throw _codedError('SELF_RELATION');
  if (!_beatBelongs(bookId, userEmail, fid) || !_beatBelongs(bookId, userEmail, tid)) throw _codedError('BEAT_MISMATCH');
  const cleanTyp = typeof typ === 'string' ? typ.trim().slice(0, 40) : '';
  if (!cleanTyp) throw _codedError('TYP_REQUIRED');
  return { fid, tid, cleanTyp };
}

// Kante anlegen (Regeln: _validRelation).
// Bei bestehender identischer Kante (UNIQUE) wird die vorhandene zurueckgegeben
// (idempotent). Wirft mit .code fuer die Route.
function createBeatRelation(bookId, userEmail, rel) {
  const { fid, tid, cleanTyp } = _validRelation(bookId, userEmail, rel);
  const info = _stmtInsertBeatRelation.run(parseInt(bookId), userEmail, fid, tid, cleanTyp);
  const id = info.changes ? info.lastInsertRowid : _stmtFindBeatRelation.get(fid, tid, cleanTyp)?.id;
  return id ? getBeatRelation(id) : null;
}

// Kante aendern (Typ und/oder Richtung). `rel` ist die bestehende Zeile; nicht
// uebergebene Felder bleiben. null = genau diese Kante gibt es schon.
function updateBeatRelation(rel, { fromBeatId, toBeatId, typ }) {
  const { fid, tid, cleanTyp } = _validRelation(rel.book_id, rel.user_email, {
    fromBeatId: fromBeatId === undefined ? rel.from_beat_id : fromBeatId,
    toBeatId: toBeatId === undefined ? rel.to_beat_id : toBeatId,
    typ: typ === undefined ? rel.typ : typ,
  });
  const { changes } = _stmtUpdateBeatRelation.run(fid, tid, cleanTyp, rel.id);
  return changes ? getBeatRelation(rel.id) : null;
}

function deleteBeatRelation(id, userEmail) {
  return _stmtDeleteBeatRelation.run(parseInt(id), userEmail).changes;
}

module.exports = { listBeatRelations, getBeatRelation, createBeatRelation, updateBeatRelation, deleteBeatRelation, REL_ERROR_CODES };
