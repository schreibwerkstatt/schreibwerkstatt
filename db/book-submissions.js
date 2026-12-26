'use strict';
// Einreichungen (`book_submissions`, Migration 0388): an wen das Manuskript
// ging, mit welchen Unterlagen, mit welcher Antwort. Pro Buch. Schreib-/Leseweg:
// routes/submissions.js. Doku: docs/einreichungen.md.
//
// Werte-Listen (Art, Status, Unterlagen) sind hier die SSoT des Servers; das
// Frontend spiegelt sie in public/js/book/submissions.js
// (gegated: tests/unit/book-submissions.test.mjs).

const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { parseJsonCol } = require('../lib/json-col');

const KINDS = ['agentur', 'verlag', 'wettbewerb', 'stipendium', 'sonstiges'];
const STATUSES = ['geplant', 'gesendet', 'angefordert', 'zusage', 'absage', 'keine_antwort', 'zurueckgezogen'];
const MATERIALS = ['anschreiben', 'expose', 'synopsis', 'leseprobe', 'manuskript', 'vita'];
// Status ohne ausstehende Antwort: ein Nachfass-Datum ist dort gegenstandslos.
const CLOSED_STATUSES = ['zusage', 'absage', 'keine_antwort', 'zurueckgezogen'];
// Status, mit denen der Text hinausgeht: nur sie frieren eine Fassung ein
// (routes/submission-freeze.js#freezePayload). «zurueckgezogen» und «keine_antwort»
// nicht — dort ging heute nichts hinaus.
const SENT_STATUSES = ['gesendet', 'angefordert', 'zusage', 'absage'];

// Status, mit denen eine Antwort eingegangen ist.
const RESPONSE_STATUSES = ['angefordert', 'zusage', 'absage'];

const COLS = ['recipient', 'kind', 'contact', 'status', 'materials', 'sent_on', 'follow_up_on', 'response_on', 'notes',
  'leseprobe_unit', 'leseprobe_n', 'deadline_on', 'url', 'email'];

function _row(r) {
  if (!r) return null;
  let materials = [];
  materials = parseJsonCol(r.materials, []);
  return {
    id: r.id,
    book_id: r.book_id,
    recipient: r.recipient,
    kind: r.kind,
    contact: r.contact,
    status: r.status,
    materials: Array.isArray(materials) ? materials.filter(m => MATERIALS.includes(m)) : [],
    sent_on: r.sent_on,
    follow_up_on: r.follow_up_on,
    response_on: r.response_on,
    notes: r.notes,
    // Verlangte Leseprobe (Migration 0412, lib/leseprobe.js) oder null.
    leseprobe: r.leseprobe_unit && r.leseprobe_n ? { unit: r.leseprobe_unit, n: r.leseprobe_n } : null,
    deadline_on: r.deadline_on,
    url: r.url,
    email: r.email,
    // Aus dem Verlauf (db/submission-events.js): erste Antwort — `response_on`
    // ist die jüngste — und wie oft nachgefasst wurde.
    first_response_on: r.first_response_on ?? null,
    followed_up_n: r.followed_up_n ?? 0,
    snapshot_id: r.snapshot_id,
    snapshot_seq: r.snapshot_seq ?? null,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

const _select = `
  SELECT s.*, bs.seq AS snapshot_seq,
    (SELECT MIN(e.on_date) FROM book_submission_events e
      WHERE e.submission_id = s.id AND e.kind IN (${RESPONSE_STATUSES.map(k => `'${k}'`).join(',')})
        AND s.sent_on IS NOT NULL AND e.on_date >= s.sent_on) AS first_response_on,
    (SELECT COUNT(*) FROM book_submission_events e
      WHERE e.submission_id = s.id AND e.kind = 'nachgefasst') AS followed_up_n
  FROM book_submissions s
  LEFT JOIN book_snapshots bs ON bs.id = s.snapshot_id`;

function listSubmissions(bookId) {
  return db.prepare(`${_select} WHERE s.book_id = ? ORDER BY COALESCE(s.sent_on, s.created_at) DESC, s.id DESC`)
    .all(bookId).map(_row);
}

function getSubmission(bookId, id) {
  return _row(db.prepare(`${_select} WHERE s.book_id = ? AND s.id = ?`).get(bookId, id));
}

/** `values` ist vom Aufrufer normalisiert (routes/submissions.js#normalize). */
function createSubmission(bookId, values) {
  const v = Object.fromEntries(COLS.map(c => [c, values[c] ?? null]));
  v.materials = JSON.stringify(values.materials || []);
  const res = db.prepare(`
    INSERT INTO book_submissions (book_id, ${COLS.join(', ')}, created_at, updated_at)
    VALUES (@book_id, ${COLS.map(c => '@' + c).join(', ')}, ${NOW_ISO_SQL}, ${NOW_ISO_SQL})
  `).run({ book_id: bookId, ...v });
  return getSubmission(bookId, Number(res.lastInsertRowid));
}

/** Teil-Update: nur Keys aus COLS, die `patch` trägt. */
function updateSubmission(bookId, id, patch) {
  const keys = COLS.filter(c => patch[c] !== undefined);
  if (keys.length) {
    const v = { ...patch };
    if (v.materials !== undefined) v.materials = JSON.stringify(v.materials || []);
    const params = { book_id: bookId, id };
    for (const k of keys) params[k] = v[k];
    db.prepare(`
      UPDATE book_submissions SET ${keys.map(k => `${k} = @${k}`).join(', ')}, updated_at = ${NOW_ISO_SQL}
      WHERE book_id = @book_id AND id = @id
    `).run(params);
  }
  return getSubmission(bookId, id);
}

function setSubmissionSnapshot(bookId, id, snapshotId) {
  db.prepare(`UPDATE book_submissions SET snapshot_id = ?, updated_at = ${NOW_ISO_SQL} WHERE book_id = ? AND id = ?`)
    .run(snapshotId, bookId, id);
}

/** `fn` in einer Transaktion: Einreichung anlegen/ändern und ihre Fassung
 *  einfrieren gelingen zusammen oder gar nicht. */
function inSubmissionTransaction(fn) {
  return db.transaction(fn)();
}

function deleteSubmission(bookId, id) {
  return db.prepare('DELETE FROM book_submissions WHERE book_id = ? AND id = ?').run(bookId, id).changes > 0;
}

module.exports = {
  KINDS, STATUSES, MATERIALS, CLOSED_STATUSES, SENT_STATUSES, RESPONSE_STATUSES,
  listSubmissions, getSubmission, createSubmission, updateSubmission, setSubmissionSnapshot, deleteSubmission,
  inSubmissionTransaction,
};
