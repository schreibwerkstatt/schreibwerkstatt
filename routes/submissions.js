'use strict';
// Einreichungen (Karte «Einreichungen»): an wen das Manuskript ging, mit welchen
// Unterlagen und mit welcher Antwort. Reiner DB-Pfad, kein KI-Call.
// ACL buch-scoped: viewer lesen, editor schreiben. Doku: docs/einreichungen.md.
//
// Fassung festhalten (`freeze: true`): beim Einreichen wird der Text eingefroren,
// der hinausging. Hält die Baseline-Fassung schon genau diesen Text, verweist die
// Einreichung auf sie statt eine Kopie anzulegen — zehn Agenturen am selben Tag
// ergeben eine Fassung, nicht zehn.
const express = require('express');
const { aclParamGuard, sessionEmail } = require('../lib/acl');
const { bookParamHandler } = require('../lib/log-context');
const { toIntId } = require('../lib/validate');
const subs = require('../db/book-submissions');
const snapshots = require('../db/book-snapshots');
const { buildSnapshotPayload, insertPayload, sameAsBaseline } = require('./snapshots/payload');
const logger = require('../logger');

const router = express.Router();
const jsonBody = express.json({ limit: '64kb' });
router.param('book_id', bookParamHandler);

const MAX = { recipient: 200, contact: 200, notes: 4000 };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function _validDate(s) {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function _text(v, max) {
  if (v == null) return null;
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
}

/** Body → Spaltenwerte. `partial`: fehlende Keys bleiben `undefined` (kein Update).
 *  Liefert `{ values }` oder `{ field }` (der erste ungültige Key). */
function normalize(body, { partial = false } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);

  if (has('recipient') || !partial) {
    const r = _text(b.recipient, MAX.recipient);
    if (!r) return { field: 'recipient' };
    out.recipient = r;
  }
  for (const k of ['contact', 'notes']) {
    if (!has(k)) continue;
    const v = _text(b[k], MAX[k]);
    if (v === undefined) return { field: k };
    out[k] = v;
  }
  if (has('kind') || !partial) {
    const k = b.kind ?? 'agentur';
    if (!subs.KINDS.includes(k)) return { field: 'kind' };
    out.kind = k;
  }
  if (has('status') || !partial) {
    const s = b.status ?? 'gesendet';
    if (!subs.STATUSES.includes(s)) return { field: 'status' };
    out.status = s;
  }
  if (has('materials') || !partial) {
    const m = b.materials ?? [];
    if (!Array.isArray(m) || m.some(x => !subs.MATERIALS.includes(x))) return { field: 'materials' };
    out.materials = subs.MATERIALS.filter(x => m.includes(x));
  }
  for (const k of ['sent_on', 'follow_up_on', 'response_on']) {
    if (!has(k)) continue;
    const v = b[k] == null || b[k] === '' ? null : b[k];
    if (v !== null && (typeof v !== 'string' || !_validDate(v))) return { field: k };
    out[k] = v;
  }
  return { values: out };
}

async function _freeze(req, bookId, submission) {
  if (submission.snapshot_id || submission.status === 'geplant') return submission;
  let payload;
  try {
    payload = await buildSnapshotPayload(bookId, req);
  } catch (e) {
    if (e.code === 'BOOK_EMPTY') return submission;
    throw e;
  }
  let snapshotId;
  if (sameAsBaseline(bookId, payload, { scope: 'tree' })) {
    snapshotId = snapshots.getBaselineSnapshot(bookId).id;
    logger.info(`Einreichung ${submission.id}: Text unverändert seit Fassung ${snapshotId}, verknüpft statt neu eingefroren.`);
  } else {
    snapshotId = insertPayload(bookId, payload, {
      kind: 'manual', label: submission.recipient.slice(0, 120), userEmail: sessionEmail(req),
    }).id;
    logger.info(`Einreichung ${submission.id}: Fassung ${snapshotId} eingefroren.`);
  }
  subs.setSubmissionSnapshot(bookId, submission.id, snapshotId);
  return subs.getSubmission(bookId, submission.id);
}

router.get('/:book_id', aclParamGuard('viewer'), (req, res) => {
  res.json({ submissions: subs.listSubmissions(req.bookId) });
});

router.post('/:book_id', aclParamGuard('editor'), jsonBody, async (req, res) => {
  const { values, field } = normalize(req.body);
  if (field) return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field } });
  let row = subs.createSubmission(req.bookId, values);
  logger.info(`Einreichung angelegt: id=${row.id}, Art ${row.kind}, Status ${row.status}.`);
  if (req.body?.freeze === true) row = await _freeze(req, req.bookId, row);
  res.status(201).json(row);
});

router.patch('/:book_id/:id', aclParamGuard('editor'), jsonBody, async (req, res) => {
  const id = toIntId(req.params.id);
  if (!id || !subs.getSubmission(req.bookId, id)) return res.status(404).json({ error_code: 'SUBMISSION_NOT_FOUND' });
  const { values, field } = normalize(req.body, { partial: true });
  if (field) return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field } });
  let row = subs.updateSubmission(req.bookId, id, values);
  logger.info(`Einreichung ${id} geändert: Felder ${Object.keys(values).join(',') || 'keine'}.`);
  if (req.body?.freeze === true) row = await _freeze(req, req.bookId, row);
  res.json(row);
});

router.delete('/:book_id/:id', aclParamGuard('editor'), (req, res) => {
  const id = toIntId(req.params.id);
  if (!id || !subs.deleteSubmission(req.bookId, id)) return res.status(404).json({ error_code: 'SUBMISSION_NOT_FOUND' });
  logger.info(`Einreichung ${id} gelöscht.`);
  res.json({ ok: true });
});

module.exports = router;
module.exports._normalize = normalize;
