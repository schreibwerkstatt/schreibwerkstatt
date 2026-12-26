'use strict';
// Verlauf einer Einreichung: lesen, einen Schritt eintragen (nachgefasst,
// nachgereicht, Notiz), einen Eintrag löschen. Statuswechsel schreibt
// routes/submissions.js selbst in den Verlauf. ACL wie die Einreichungen: viewer
// lesen, editor schreiben. Doku: docs/einreichungen.md#verlauf.
const express = require('express');
const { aclParamGuard } = require('../lib/acl');
const { bookParamHandler } = require('../lib/log-context');
const { toIntId } = require('../lib/validate');
const { isValidIsoDay } = require('../lib/iso-day');
const { localIsoDate } = require('../lib/local-date');
const subs = require('../db/book-submissions');
const events = require('../db/submission-events');
const { freezePayload, linkSnapshot, announceSnapshot } = require('./submission-freeze');
const logger = require('../logger');

const router = express.Router();
const jsonBody = express.json({ limit: '64kb' });
router.param('book_id', bookParamHandler);

const NOTE_MAX = 4000;

function _submission(req, res) {
  const id = toIntId(req.params.id);
  const sub = id ? subs.getSubmission(req.bookId, id) : null;
  if (!sub) res.status(404).json({ error_code: 'SUBMISSION_NOT_FOUND' });
  return sub;
}
const _state = (bookId, id) => ({ submission: subs.getSubmission(bookId, id), events: events.listEvents(id) });
const _bad = (res, field, code = 'INVALID_VALUE') => res.status(400).json({ error_code: code, params: { field } });

router.get('/:book_id/:id/events', aclParamGuard('viewer'), (req, res) => {
  const sub = _submission(req, res);
  if (sub) res.json({ events: events.listEvents(sub.id) });
});

// { kind, on_date?, note?, follow_up_on?, freeze? } — `follow_up_on` setzt (oder
// leert mit null) den nächsten Nachfass-Termin; `freeze` hält beim Nachreichen den
// Text fest, der jetzt hinausgeht.
router.post('/:book_id/:id/events', aclParamGuard('editor'), jsonBody, async (req, res) => {
  const sub = _submission(req, res);
  if (!sub) return;
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (!events.MANUAL_EVENT_KINDS.includes(b.kind)) return _bad(res, 'kind');
  // Vor dem Versand gibt es nichts nachzufassen oder nachzureichen.
  if (b.kind !== 'notiz' && sub.status === 'geplant') return _bad(res, 'kind');
  const onDate = b.on_date ?? localIsoDate();
  if (!isValidIsoDay(onDate)) return _bad(res, 'on_date');
  if (b.kind !== 'notiz' && sub.sent_on && onDate < sub.sent_on) return _bad(res, 'on_date', 'SUBMISSION_DATE_ORDER');
  if (b.note != null && typeof b.note !== 'string') return _bad(res, 'note');
  const note = String(b.note ?? '').trim().slice(0, NOTE_MAX) || null;
  if (b.kind === 'notiz' && !note) return _bad(res, 'note');
  const followUp = b.follow_up_on === undefined ? undefined : (b.follow_up_on || null);
  if (followUp && !isValidIsoDay(followUp)) return _bad(res, 'follow_up_on');
  if (followUp && sub.sent_on && followUp < sub.sent_on) return _bad(res, 'follow_up_on', 'SUBMISSION_DATE_ORDER');

  const payload = await freezePayload(req, req.bookId, b.kind === 'nachgereicht' && b.freeze === true);
  let created = false;
  const ok = subs.inSubmissionTransaction(() => {
    const current = subs.getSubmission(req.bookId, sub.id);
    if (!current) return false;
    let snapshotId = null;
    if (payload) ({ snapshotId, created } = linkSnapshot(req, req.bookId, current, payload));
    events.addEvent(sub.id, { kind: b.kind, onDate, note, snapshotId });
    if (followUp !== undefined && b.kind !== 'notiz') subs.updateSubmission(req.bookId, sub.id, { follow_up_on: followUp });
    return true;
  });
  if (!ok) return res.status(404).json({ error_code: 'SUBMISSION_NOT_FOUND' });
  logger.info(`Einreichung ${sub.id}: Verlauf «${b.kind}» am ${onDate}${payload ? ', Textstand festgehalten' : ''}.`);
  if (created) announceSnapshot(req.bookId);
  res.status(201).json(_state(req.bookId, sub.id));
});

router.delete('/:book_id/:id/events/:event_id', aclParamGuard('editor'), (req, res) => {
  const sub = _submission(req, res);
  if (!sub) return;
  const eventId = toIntId(req.params.event_id);
  const ok = subs.inSubmissionTransaction(() => {
    const ev = eventId ? events.getEvent(sub.id, eventId) : null;
    if (!ev || !events.deleteEvent(sub.id, ev.id)) return false;
    // Trug der Eintrag den jüngsten Textstand, gilt wieder der davor festgehaltene.
    if (ev.snapshot_id && ev.snapshot_id === sub.snapshot_id) {
      const prev = events.latestEventSnapshot(sub.id);
      if (prev && prev !== sub.snapshot_id) subs.setSubmissionSnapshot(req.bookId, sub.id, prev);
    }
    return true;
  });
  if (!ok) return res.status(404).json({ error_code: 'SUBMISSION_EVENT_NOT_FOUND' });
  logger.info(`Einreichung ${sub.id}: Verlaufs-Eintrag ${eventId} gelöscht.`);
  res.json(_state(req.bookId, sub.id));
});

module.exports = router;
