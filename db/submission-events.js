'use strict';
// Verlauf einer Einreichung (`book_submission_events`, Migration 0419): jeder
// Schritt mit Kalendertag und Notiz. Statuswechsel schreibt der Server
// (recordStatusChange, routes/submissions.js), «nachgefasst», «nachgereicht» und
// Notizen trägt der User ein (routes/submission-events.js). Die Zeile in
// `book_submissions` bleibt der aktuelle Stand. Doku: docs/einreichungen.md#verlauf.
//
// Alle Schreibfunktionen laufen synchron in der Transaktion des Aufrufers.

const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { RESPONSE_STATUSES, updateSubmission } = require('./book-submissions');
const { localIsoDate } = require('../lib/local-date');

// Von Hand eintragbare Schritte; die übrigen Arten sind die Status.
const MANUAL_EVENT_KINDS = ['nachgefasst', 'nachgereicht', 'notiz'];

const _insert = db.prepare(`
  INSERT INTO book_submission_events (submission_id, kind, on_date, note, snapshot_id, created_at)
  VALUES (@submission_id, @kind, @on_date, @note, @snapshot_id, ${NOW_ISO_SQL})`);

/** Neueste zuerst; am selben Tag zählt die Reihenfolge des Eintragens. */
function listEvents(submissionId) {
  return db.prepare(`
    SELECT e.id, e.kind, e.on_date, e.note, e.snapshot_id, bs.seq AS snapshot_seq, e.created_at
    FROM book_submission_events e
    LEFT JOIN book_snapshots bs ON bs.id = e.snapshot_id
    WHERE e.submission_id = ? ORDER BY e.on_date DESC, e.id DESC`).all(submissionId);
}

function addEvent(submissionId, { kind, onDate, note = null, snapshotId = null }) {
  return Number(_insert.run({
    submission_id: submissionId, kind, on_date: onDate, note, snapshot_id: snapshotId,
  }).lastInsertRowid);
}

function getEvent(submissionId, id) {
  return db.prepare('SELECT * FROM book_submission_events WHERE submission_id = ? AND id = ?').get(submissionId, id) || null;
}

function deleteEvent(submissionId, id) {
  return db.prepare('DELETE FROM book_submission_events WHERE submission_id = ? AND id = ?').run(submissionId, id).changes > 0;
}

/** Jüngste im Verlauf festgehaltene Fassung oder null. */
function latestEventSnapshot(submissionId) {
  return db.prepare(`SELECT snapshot_id FROM book_submission_events
    WHERE submission_id = ? AND snapshot_id IS NOT NULL ORDER BY on_date DESC, id DESC LIMIT 1`).get(submissionId)?.snapshot_id ?? null;
}

// Datum nachgetragen: der jüngste Eintrag dieser Art stand am Tag des Klicks und
// bekommt das echte. Ohne Eintrag entsteht einer.
function _dateLatest(submissionId, kind, to) {
  const e = db.prepare('SELECT id FROM book_submission_events WHERE submission_id = ? AND kind = ? ORDER BY id DESC LIMIT 1')
    .get(submissionId, kind);
  if (e) db.prepare('UPDATE book_submission_events SET on_date = ? WHERE id = ?').run(to, e.id);
  else addEvent(submissionId, { kind, onDate: to });
}

function _moveDate(submissionId, kind, from, to) {
  if (!from || !to || from === to) return false;
  return db.prepare('UPDATE book_submission_events SET on_date = ? WHERE submission_id = ? AND kind = ? AND on_date = ?')
    .run(to, submissionId, kind, from).changes > 0;
}

/**
 * Antwort zurückgenommen (→ «gesendet»/«geplant»): am Tag ihrer Eintragung war sie
 * ein Versehen — Eintrag und Antwortdatum gehen weg, sonst zählte die Antwortzeit
 * bis dorthin. Später bleibt sie stehen: nach einer Nachreichung wieder auf die
 * Antwort zu warten ist ein echter Ablauf. Der Textstand des Eintrags geht bei
 * «gesendet» an den Versand; bei «geplant» hält der Eintrag ihn fest und bleibt.
 */
function _undoResponse(before, after, today) {
  const e = db.prepare('SELECT id, snapshot_id, created_at FROM book_submission_events WHERE submission_id = ? AND kind = ? ORDER BY id DESC LIMIT 1')
    .get(after.id, before.status);
  if (!e || localIsoDate(new Date(e.created_at)) !== today) return;
  if (e.snapshot_id && after.status === 'geplant') return;
  deleteEvent(after.id, e.id);
  if (e.snapshot_id) attachSnapshot(after.id, e.snapshot_id);
  if (after.response_on && after.response_on === before.response_on) updateSubmission(after.book_id, after.id, { response_on: null });
}

/**
 * Verlauf nach dem Anlegen (`before` = null) oder Ändern einer Einreichung
 * nachführen: ein neues Versanddatum wird «gesendet», ein neuer Status ein
 * Eintrag an seinem Tag. Ein korrigiertes Datum verschiebt den Eintrag, der es
 * trug, statt einen zweiten anzulegen.
 */
function recordStatusChange(before, after, today) {
  const id = after.id;
  if (!before && after.status === 'geplant') return;
  const statusChanged = !before || before.status !== after.status;

  let sentLogged = false;
  if (after.sent_on && before?.sent_on) sentLogged = _moveDate(id, 'gesendet', before.sent_on, after.sent_on);
  else if (after.sent_on) {
    if (before && before.status !== 'geplant') _dateLatest(id, 'gesendet', after.sent_on);
    else addEvent(id, { kind: 'gesendet', onDate: after.sent_on });
    sentLogged = true;
  }

  if (!statusChanged) {
    if (RESPONSE_STATUSES.includes(after.status)) {
      if (!before.response_on && after.response_on) _dateLatest(id, after.status, after.response_on);
      else _moveDate(id, after.status, before.response_on, after.response_on);
    }
    return;
  }
  if (after.status === 'gesendet') {
    // Rücknahme einer Antwort (Absage → gesendet): der Versand steht schon da.
    if (!sentLogged && !after.sent_on) addEvent(id, { kind: 'gesendet', onDate: today });
  }
  if (['gesendet', 'geplant'].includes(after.status) && RESPONSE_STATUSES.includes(before?.status)) _undoResponse(before, after, today);
  if (after.status === 'gesendet') return;
  addEvent(id, {
    kind: after.status,
    onDate: (RESPONSE_STATUSES.includes(after.status) && after.response_on) || today,
  });
}

/** Eben eingefrorene Fassung an den Schritt hängen, mit dem der Text hinausging:
 *  den jüngsten «gesendet»-Eintrag, sonst den zuletzt eingetragenen. */
function attachSnapshot(submissionId, snapshotId) {
  const e = db.prepare(`SELECT id FROM book_submission_events WHERE submission_id = ?
    ORDER BY (kind = 'gesendet') DESC, id DESC LIMIT 1`).get(submissionId);
  if (e) db.prepare('UPDATE book_submission_events SET snapshot_id = ? WHERE id = ?').run(snapshotId, e.id);
}

module.exports = {
  MANUAL_EVENT_KINDS, listEvents, getEvent, addEvent, deleteEvent, latestEventSnapshot, recordStatusChange, attachSnapshot,
};
