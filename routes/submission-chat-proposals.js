'use strict';
// Vorschläge der Verlagsrecherche im Recherche-Chat übernehmen (`type`
// submission_create / vergleichstitel_add, gesammelt von
// routes/jobs/research-chat-submission.js). Gemountet unter /submissions VOR
// routes/submissions.js.
//
// POST /submissions/chat-proposal/apply
//   Body: { message_id, index, edits?: { recipient?, contact?, notes?, text? } }
//   submission_create   → legt eine Einreichung mit Status «geplant» an (Art,
//                         Kontakt, E-Mail, Link, Einsendeschluss, Unterlagen und
//                         Leseprobe-Vorgabe aus dem Vorschlag; Notizen = Vorgaben,
//                         Begründung — oder `edits.notes`, wenn das Frontend sie
//                         beschriftet zusammengesetzt hat).
//   vergleichstitel_add → hängt den Titel als neue Zeile an
//                         book_publication.vergleichstitel.
//   Schreiben und «übernommen» (applied_at/applied_id) in EINER Transaktion: ein
//   zweiter Klick sieht den ersten und legt nicht doppelt an.
//   200 { proposal, submission? }
//   409 PROPOSAL_ALREADY_APPLIED { proposal } · PROPOSAL_DISCARDED
//   400 VERGLEICHSTITEL_FULL — das Feld wäre länger als erlaubt
//
// PATCH /submissions/chat-proposal — Verwerfen/Wieder öffnen (geteilte Fabrik
// routes/chat-proposal-status.js), nur diese beiden Typen.
//
// Besitz über die Chat-Session (pro User), Buch-ACL `editor`.
// Deep-Doc: docs/einreichungen.md („Verlagsrecherche im Recherche-Chat").

const express = require('express');
const { db } = require('../db/schema');
const subs = require('../db/book-submissions');
const publication = require('../db/book-publication');
const { META_LIMITS } = require('../lib/publication-meta');
const { SUBMISSION_TYPES } = require('./jobs/research-chat-submission');
const { makeChatProposalStatusRouter } = require('./chat-proposal-status');
const { makeChatProposalApply } = require('./chat-proposal-apply');
const { isValidIsoDay } = require('../lib/iso-day');
const logger = require('../logger');

const router = express.Router();
const jsonBody = express.json();

const proposalApply = makeChatProposalApply({ kinds: ['research'] });

const NOTES_MAX = 4000;
const VERGLEICHSTITEL_MAX = META_LIMITS?.vergleichstitel || 2000;

function _edit(edits, key, fallback, max) {
  const v = edits && typeof edits[key] === 'string' ? edits[key].trim() : null;
  return (v || fallback || '').slice(0, max);
}

/** Notizen ohne Beschriftung (Sprache des Users unbekannt): Vorgaben, Begründung. */
function defaultNotes(p) {
  return [p.fields?.vorgaben, p.begruendung]
    .map(s => String(s || '').trim()).filter(Boolean).join('\n\n');
}

/** Verlangte Unterlagen in Katalog-Reihenfolge. Eine Leseprobe-Vorgabe kreuzt die
 *  Leseprobe an: ohne den Haken zeigt das Formular die Vorgabe nicht und löscht
 *  sie beim ersten Speichern (public/js/book/submissions.js#submissionLeseprobe). */
function _materials(f) {
  const want = new Set(Array.isArray(f.materials) ? f.materials : []);
  if (f.leseprobe) want.add('leseprobe');
  return subs.MATERIALS.filter(m => want.has(m));
}

function _apply(p, bookId, edits) {
  if (p.type === 'vergleichstitel_add') {
    const text = _edit(edits, 'text', p.fields?.text, 300);
    const cur = String(publication.getMeta(bookId)?.vergleichstitel || '').trim();
    const next = cur ? `${cur}\n${text}` : text;
    if (next.length > VERGLEICHSTITEL_MAX) return { error_code: 'VERGLEICHSTITEL_FULL', params: { max: VERGLEICHSTITEL_MAX } };
    publication.patchMeta(bookId, { vergleichstitel: next });
    return { ok: true };
  }
  const f = p.fields || {};
  const row = subs.createSubmission(bookId, {
    recipient: _edit(edits, 'recipient', f.recipient, 200),
    kind: subs.KINDS.includes(f.kind) ? f.kind : 'verlag',
    contact: _edit(edits, 'contact', f.contact, 200) || null,
    status: 'geplant',
    materials: _materials(f),
    notes: _edit(edits, 'notes', defaultNotes(p), NOTES_MAX) || null,
    leseprobe_unit: f.leseprobe?.unit || null,
    leseprobe_n: f.leseprobe?.n || null,
    deadline_on: isValidIsoDay(f.deadline) ? f.deadline : null,
    url: p.urls?.[0]?.url || null,
    email: f.email || null,
  });
  return { ok: true, submission: row, appliedId: row.id };
}

router.post('/chat-proposal/apply', jsonBody, (req, res) => {
  const ctx = proposalApply.open(req, res);
  if (!ctx) return;
  const { messageId, index, bookId } = ctx;

  let status = 200;
  let body = null;
  db.transaction(() => {
    const ci = proposalApply.read(messageId);
    const p = Array.isArray(ci.proposals) ? ci.proposals[index] : null;
    if (!p || !SUBMISSION_TYPES.has(p.type)) { status = 404; body = { error_code: 'PROPOSAL_NOT_FOUND' }; return; }
    if (p.applied_at && !(p.type === 'submission_create' && _submissionGone(p, bookId))) {
      status = 409; body = { error_code: 'PROPOSAL_ALREADY_APPLIED', proposal: p }; return;
    }
    if (p.status === 'discarded') { status = 409; body = { error_code: 'PROPOSAL_DISCARDED' }; return; }
    const result = _apply(p, bookId, req.body?.edits);
    if (!result.ok) { status = 400; body = { error_code: result.error_code, params: result.params }; return; }
    const next = proposalApply.markApplied(ci, index, messageId, p, result.appliedId);
    body = { proposal: next, ...(result.submission ? { submission: result.submission } : {}) };
  })();
  const tag = `msg=${messageId} index=${index}`;
  if (status === 200) logger.info(`[submission-proposal] übernommen ${tag}${body.submission ? ` Einreichung=${body.submission.id}` : ' (Vergleichstitel)'}`);
  else logger.warn(`[submission-proposal] abgelehnt ${tag} (${body?.error_code})`);
  res.status(status).json(body);
});

// Übernommen, aber die angelegte Einreichung ist inzwischen gelöscht → erneut übernehmbar.
function _submissionGone(p, bookId) {
  return !p.applied_id || !subs.getSubmission(bookId, p.applied_id);
}

router.use('/', makeChatProposalStatusRouter({
  kinds: ['research'],
  accepts: (p) => SUBMISSION_TYPES.has(p?.type),
  // Übernehmen läuft über POST /chat-proposal/apply (Server legt an); hier nur der Status.
  actions: ['discarded', 'reopen'],
  appliedExists: (p, { bookId }) => (p?.type === 'submission_create' ? !_submissionGone(p, bookId) : undefined),
}));

module.exports = router;
module.exports._test = { defaultNotes };
