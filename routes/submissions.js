'use strict';
// Einreichungen (Karte «Einreichungen»): an wen das Manuskript ging, mit welchen
// Unterlagen und mit welcher Antwort. Reiner DB-Pfad, kein KI-Call.
// ACL buch-scoped: viewer lesen, editor schreiben. Doku: docs/einreichungen.md.
//
// Fassung festhalten (`freeze: true`): beim Einreichen wird der Text eingefroren,
// der hinausging. Hält die Baseline-Fassung schon genau diesen Text, verweist die
// Einreichung auf sie statt eine Kopie anzulegen — zehn Agenturen am selben Tag
// ergeben eine Fassung, nicht zehn. Einreichung und Fassung entstehen in einer
// Transaktion: scheitert das Einfrieren, bleibt keine halbe Einreichung zurück
// (ein zweiter Klick auf Speichern ergäbe sonst eine Dublette).
const express = require('express');
const { aclParamGuard, sessionEmail } = require('../lib/acl');
const { bookParamHandler } = require('../lib/log-context');
const { emitBookMeta } = require('../lib/book-events');
const { toIntId } = require('../lib/validate');
const subs = require('../db/book-submissions');
const { parseLeseprobe } = require('../lib/leseprobe');
const snapshots = require('../db/book-snapshots');
const { buildSnapshotPayload, insertPayload, sameAsBaseline } = require('./snapshots/payload');
const logger = require('../logger');
const { recordUsageEvent } = require('../lib/usage-events');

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
  // Verlangte Leseprobe { unit: 'chapters'|'normseiten', n } oder null.
  if (has('leseprobe')) {
    const lp = parseLeseprobe(b.leseprobe);
    if (lp === undefined) return { field: 'leseprobe' };
    out.leseprobe_unit = lp?.unit ?? null;
    out.leseprobe_n = lp?.n ?? null;
  }
  for (const k of ['sent_on', 'follow_up_on', 'response_on']) {
    if (!has(k)) continue;
    const v = b[k] == null || b[k] === '' ? null : b[k];
    if (v !== null && (typeof v !== 'string' || !_validDate(v))) return { field: k };
    out[k] = v;
  }
  return { values: out };
}

/** Datumsreihenfolge über den gespeicherten Stand plus Änderung: Nachfassen und
 *  Antwort liegen nicht vor dem Versand. Liefert das widersprechende Feld oder
 *  null. Spiegel im Formular: public/js/book/submissions.js#submissionDateIssue. */
function dateOrderIssue(row) {
  const sent = row.sent_on;
  if (!sent) return null;
  if (row.follow_up_on && row.follow_up_on < sent) return 'follow_up_on';
  if (row.response_on && row.response_on < sent) return 'response_on';
  return null;
}

// Payload der einzufrierenden Fassung — async, darum VOR der Transaktion
// gebaut. null = nichts einzufrieren (kein freeze, kein Versand-Status laut
// subs.SENT_STATUSES, schon verknüpft, leeres Buch). Spiegel im Formular:
// public/js/book/submissions.js#isSentSubmissionStatus.
async function _freezePayload(req, bookId, { freeze, status, snapshotId }) {
  if (freeze !== true || !subs.SENT_STATUSES.includes(status) || snapshotId) return null;
  try {
    return await buildSnapshotPayload(bookId, req);
  } catch (e) {
    if (e.code === 'BOOK_EMPTY') return null;
    throw e;
  }
}

// Synchron, innerhalb der Transaktion: Fassung verknüpfen oder neu anlegen.
// Liefert true, wenn eine neue Fassung entstand.
function _linkSnapshot(req, bookId, submission, payload) {
  let snapshotId;
  let created = false;
  if (sameAsBaseline(bookId, payload, { scope: 'tree' })) {
    snapshotId = snapshots.getBaselineSnapshot(bookId).id;
    logger.info(`Einreichung ${submission.id}: Text unverändert seit Fassung ${snapshotId}, verknüpft statt neu eingefroren.`);
  } else {
    snapshotId = insertPayload(bookId, payload, {
      kind: 'manual', label: submission.recipient.slice(0, 120), userEmail: sessionEmail(req),
    }).id;
    created = true;
    logger.info(`Einreichung ${submission.id}: Fassung ${snapshotId} eingefroren.`);
  }
  subs.setSubmissionSnapshot(bookId, submission.id, snapshotId);
  return created;
}

// Neue Fassung auch der Fassungen-Karte anderer Tabs/Geräte melden (der
// Request selbst meldet nur den Bereich `submissions`, lib/live-writes.js).
function _announceSnapshot(bookId) {
  try { emitBookMeta(bookId, 'fassungen'); } catch { /* Komfort, nie Fehlerquelle */ }
}

router.get('/:book_id', aclParamGuard('viewer'), (req, res) => {
  res.json({ submissions: subs.listSubmissions(req.bookId) });
});

router.post('/:book_id', aclParamGuard('editor'), jsonBody, async (req, res) => {
  const { values, field } = normalize(req.body);
  if (field) return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field } });
  const order = dateOrderIssue(values);
  if (order) return res.status(400).json({ error_code: 'SUBMISSION_DATE_ORDER', params: { field: order } });
  const payload = await _freezePayload(req, req.bookId, { freeze: req.body?.freeze, status: values.status });
  let created = false;
  const row = subs.inSubmissionTransaction(() => {
    const r = subs.createSubmission(req.bookId, values);
    if (!payload) return r;
    created = _linkSnapshot(req, req.bookId, r, payload);
    return subs.getSubmission(req.bookId, r.id);
  });
  logger.info(`Einreichung angelegt: id=${row.id}, Art ${row.kind}, Status ${row.status}.`);
  recordUsageEvent({ userEmail: sessionEmail(req), event: 'content.created', bookId: req.bookId, meta: { kind: 'submission' } });
  if (created) _announceSnapshot(req.bookId);
  res.status(201).json(row);
});

router.patch('/:book_id/:id', aclParamGuard('editor'), jsonBody, async (req, res) => {
  const id = toIntId(req.params.id);
  const before = id ? subs.getSubmission(req.bookId, id) : null;
  if (!before) return res.status(404).json({ error_code: 'SUBMISSION_NOT_FOUND' });
  // Optimistische Sperre: wer `expected_updated_at` mitschickt, hat diesen
  // Stand bearbeitet. Hat inzwischen ein anderer Tab oder Mitautor gespeichert,
  // gewänne sonst still der Letzte. Ohne das Feld (API, alte Clients) gilt
  // weiter «letzter gewinnt».
  const expected = req.body?.expected_updated_at;
  if (typeof expected === 'string' && expected !== before.updated_at) {
    logger.info(`Einreichung ${id}: Konflikt, Stand ${expected} ist überholt (${before.updated_at}).`);
    return res.status(409).json({ error_code: 'SUBMISSION_CONFLICT', submission: before });
  }
  const { values, field } = normalize(req.body, { partial: true });
  if (field) return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field } });
  const order = dateOrderIssue({ ...before, ...values });
  if (order) return res.status(400).json({ error_code: 'SUBMISSION_DATE_ORDER', params: { field: order } });
  const payload = await _freezePayload(req, req.bookId, {
    freeze: req.body?.freeze, status: values.status ?? before.status, snapshotId: before.snapshot_id,
  });
  let created = false;
  let conflict = null;
  const row = subs.inSubmissionTransaction(() => {
    // Sperre erneut prüfen: `_freezePayload` ist async, in der Zwischenzeit
    // kann ein anderer Tab gespeichert haben. Erst hier, synchron in der
    // Transaktion, ist der Vergleich mit dem Schreiben atomar.
    if (typeof expected === 'string') {
      const current = subs.getSubmission(req.bookId, id);
      if (current && current.updated_at !== expected) { conflict = current; return null; }
    }
    const r = subs.updateSubmission(req.bookId, id, values);
    if (!r || !payload || r.snapshot_id) return r;
    created = _linkSnapshot(req, req.bookId, r, payload);
    return subs.getSubmission(req.bookId, id);
  });
  if (conflict) {
    logger.info(`Einreichung ${id}: Konflikt während des Einfrierens, Stand ${expected} ist überholt (${conflict.updated_at}).`);
    return res.status(409).json({ error_code: 'SUBMISSION_CONFLICT', submission: conflict });
  }
  if (!row) return res.status(404).json({ error_code: 'SUBMISSION_NOT_FOUND' });
  logger.info(`Einreichung ${id} geändert: Felder ${Object.keys(values).join(',') || 'keine'}.`);
  if (created) _announceSnapshot(req.bookId);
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
module.exports._dateOrderIssue = dateOrderIssue;
