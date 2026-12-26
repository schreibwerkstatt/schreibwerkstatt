'use strict';
// Einreichungen (Karte «Einreichungen»): an wen das Manuskript ging, mit welchen
// Unterlagen und mit welcher Antwort. Reiner DB-Pfad, kein KI-Call.
// ACL buch-scoped: viewer lesen, editor schreiben. Doku: docs/einreichungen.md.
//
// Fassung festhalten (`freeze: true`): beim Einreichen wird der Text eingefroren,
// der hinausging (routes/submission-freeze.js). Einreichung, Verlaufs-Eintrag und
// Fassung entstehen in einer Transaktion: scheitert das Einfrieren, bleibt keine
// halbe Einreichung zurück (ein zweiter Klick auf Speichern ergäbe sonst eine
// Dublette).
const express = require('express');
const { aclParamGuard, sessionEmail } = require('../lib/acl');
const { bookParamHandler } = require('../lib/log-context');
const { toIntId } = require('../lib/validate');
const subs = require('../db/book-submissions');
const { parseLeseprobe } = require('../lib/leseprobe');
const events = require('../db/submission-events');
const { freezePayload, linkSnapshot, announceSnapshot } = require('./submission-freeze');
const { isValidIsoDay } = require('../lib/iso-day');
const { localIsoDate } = require('../lib/local-date');
const logger = require('../logger');
const { recordUsageEvent } = require('../lib/usage-events');

const router = express.Router();
const jsonBody = express.json({ limit: '64kb' });
router.param('book_id', bookParamHandler);

const MAX = { recipient: 200, contact: 200, notes: 4000, url: 2000, email: 200 };

/** Nur http/https — die Karte macht daraus einen anklickbaren Link. */
function _validUrl(s) {
  try { return /^https?:$/.test(new URL(s).protocol); } catch { return false; }
}
const _validEmail = (s) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s);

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
  for (const [k, valid] of [['url', _validUrl], ['email', _validEmail]]) {
    if (!has(k)) continue;
    // Zu lang ⇒ ablehnen: gekürzt wäre der Link oder die Adresse eine andere.
    const v = _text(b[k], Infinity);
    if (v === undefined || (v && (v.length > MAX[k] || !valid(v)))) return { field: k };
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
  for (const k of ['sent_on', 'follow_up_on', 'response_on', 'deadline_on']) {
    if (!has(k)) continue;
    const v = b[k] == null || b[k] === '' ? null : b[k];
    if (v !== null && (typeof v !== 'string' || !isValidIsoDay(v))) return { field: k };
    out[k] = v;
  }
  // Geplant heisst: noch nichts hinaus. Ein Versand- oder Antwortdatum wäre
  // falsch und bliebe beim späteren «gesendet» stehen (statusDateDefaults füllt
  // nur leere Daten).
  if (out.status === 'geplant') Object.assign(out, { sent_on: null, follow_up_on: null, response_on: null });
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

// Eingefroren wird nur bei einem Versand-Status und nur, solange noch keine
// Fassung verknüpft ist. Spiegel im Formular:
// public/js/book/submissions.js#isSentSubmissionStatus.
function _wantsFreeze({ freeze, status, snapshotId }) {
  return freeze === true && subs.SENT_STATUSES.includes(status) && !snapshotId;
}

// In der Transaktion: Verlauf nachführen, Fassung verknüpfen.
// → { row, created }
function _finish(req, before, after, payload) {
  events.recordStatusChange(before, after, localIsoDate());
  let created = false;
  if (payload && !after.snapshot_id) {
    const link = linkSnapshot(req, req.bookId, after, payload);
    events.attachSnapshot(after.id, link.snapshotId);
    created = link.created;
  }
  return { row: subs.getSubmission(req.bookId, after.id), created };
}

router.get('/:book_id', aclParamGuard('viewer'), (req, res) => {
  res.json({ submissions: subs.listSubmissions(req.bookId) });
});

router.post('/:book_id', aclParamGuard('editor'), jsonBody, async (req, res) => {
  const { values, field } = normalize(req.body);
  if (field) return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field } });
  const order = dateOrderIssue(values);
  if (order) return res.status(400).json({ error_code: 'SUBMISSION_DATE_ORDER', params: { field: order } });
  const payload = await freezePayload(req, req.bookId, _wantsFreeze({ freeze: req.body?.freeze, status: values.status }));
  const { row, created } = subs.inSubmissionTransaction(
    () => _finish(req, null, subs.createSubmission(req.bookId, values), payload));
  logger.info(`Einreichung angelegt: id=${row.id}, Art ${row.kind}, Status ${row.status}.`);
  recordUsageEvent({ userEmail: sessionEmail(req), event: 'content.created', bookId: req.bookId, meta: { kind: 'submission' } });
  if (created) announceSnapshot(req.bookId);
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
  const payload = await freezePayload(req, req.bookId, _wantsFreeze({
    freeze: req.body?.freeze, status: values.status ?? before.status, snapshotId: before.snapshot_id,
  }));
  let conflict = null;
  const result = subs.inSubmissionTransaction(() => {
    // Sperre erneut prüfen: `freezePayload` ist async, in der Zwischenzeit
    // kann ein anderer Tab gespeichert haben. Erst hier, synchron in der
    // Transaktion, ist der Vergleich mit dem Schreiben atomar.
    const current = subs.getSubmission(req.bookId, id);
    if (!current) return null;
    if (typeof expected === 'string' && current.updated_at !== expected) { conflict = current; return null; }
    subs.updateSubmission(req.bookId, id, values);
    // Zurück auf «geplant» (Fehlklick, doch nicht verschickt): die Fassung löst
    // sich, sonst trüge der echte Versand später den alten Textstand. Im Verlauf
    // bleibt sie am damaligen Schritt stehen.
    if (values.status === 'geplant' && current.snapshot_id) subs.setSubmissionSnapshot(req.bookId, id, null);
    return _finish(req, current, subs.getSubmission(req.bookId, id), payload);
  });
  if (conflict) {
    logger.info(`Einreichung ${id}: Konflikt während des Einfrierens, Stand ${expected} ist überholt (${conflict.updated_at}).`);
    return res.status(409).json({ error_code: 'SUBMISSION_CONFLICT', submission: conflict });
  }
  if (!result) return res.status(404).json({ error_code: 'SUBMISSION_NOT_FOUND' });
  const { row, created } = result;
  logger.info(`Einreichung ${id} geändert: Felder ${Object.keys(values).join(',') || 'keine'}.`);
  if (created) announceSnapshot(req.bookId);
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
