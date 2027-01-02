'use strict';
// `propose_submission` im Recherche-Chat (Verlagsrecherche): sammelt EINEN
// Adressaten (Verlag, Agentur, Wettbewerb, Stipendium → geplante Einreichung) oder
// EINEN Vergleichstitel (→ book_publication.vergleichstitel) in
// ctx.submissionProposals — persistiert NICHTS. Der User übernimmt jeden einzeln
// (POST /submissions/chat-proposal/apply, routes/submission-chat-proposals.js).
// Definition und Regeltext: public/js/prompts/recherche-submission.js.
//
// Gespeicherte Form (context_info.proposals, hinter Fundstücken, Änderungen, Ideen):
//   { type: 'submission_create', fields: { recipient, kind, contact, vorgaben,
//     leseprobe, email, deadline, materials }, urls: [{url,label}], begruendung, exists_submission_id? }
//   { type: 'vergleichstitel_add', fields: { text }, urls, begruendung, exists_in_publication? }
// `urls` trägt nach dem Lauf `verified` (research-chat-helpers.js#markProposalUrls).

const { esmSync } = require('../../lib/esm-bridge');
const { normalizeUrls } = require('../../lib/research-validate');
const { parseLeseprobe } = require('../../lib/leseprobe');
const { isValidIsoDay } = require('../../lib/iso-day');
const { localIsoDate } = require('../../lib/local-date');
const { words } = require('../../lib/text-search');
const subs = require('../../db/book-submissions');
const publication = require('../../db/book-publication');
const { nameKey } = require('../../public/js/shared/fold-sharp-s.js');

const { SUBMISSION_PROPOSAL_KINDS } = esmSync('public/js/prompts/recherche-submission.js');

const SUBMISSION_TYPES = new Set(['submission_create', 'vergleichstitel_add']);
const MAX_SUBMISSION_PROPOSALS = 10;
// Gleiche Deckel wie die Ziel-Felder (routes/submissions.js#MAX, lib/publication-meta.js).
const CAP = { recipient: 200, contact: 200, vorgaben: 2000, begruendung: 600, text: 300, email: 200 };
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function _str(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/\s+/g, ' ').trim().slice(0, max);
}
// Mehrzeilig erlaubt (Vorgaben als Liste): nur Leerraum je Zeile glätten.
function _text(v, max) {
  if (typeof v !== 'string') return '';
  return v.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n').slice(0, max);
}
/** Vergleichsform eines Adressaten oder Titels: wie `nameKey`, dazu ohne Satzzeichen. */
function looseKey(s) {
  return words(nameKey(s)).join(' ');
}

/** Einreichung mit demselben Adressaten in diesem Buch (Vergleich über looseKey). */
function findSubmissionByRecipient(bookId, recipient) {
  const key = looseKey(recipient);
  if (!key) return null;
  return subs.listSubmissions(bookId).find(s => looseKey(s.recipient) === key) || null;
}

/** Steht der Titel schon in den Vergleichstiteln? Verglichen wird der Teil vor « – ». */
function vergleichstitelExists(bookId, text) {
  const current = publication.getMeta(bookId)?.vergleichstitel || '';
  const head = looseKey(String(text).split(/\s[–-]\s/)[0]);
  return !!head && looseKey(current).includes(head);
}

function proposeSubmission(input, ctx) {
  if (!ctx.submissionProposals) ctx.submissionProposals = [];
  const kind = SUBMISSION_PROPOSAL_KINDS.includes(input.kind) ? input.kind : null;
  if (!kind) {
    return { ok: false, error: `kind muss einer von ${SUBMISSION_PROPOSAL_KINDS.join(', ')} sein.`, errorKey: 'chat.toolError.invalidParam', errorParams: { param: 'kind' } };
  }
  const isTitle = kind === 'vergleichstitel';
  const name = _str(input.name, isTitle ? CAP.text : CAP.recipient);
  if (!name) return { ok: false, error: 'Vorschlag braucht einen Namen.', errorKey: 'chat.toolError.proposalEmpty' };
  const { urls, hadBadUrl } = normalizeUrls(input.url ? [input.url] : [], { max: 1 });
  if (hadBadUrl) {
    return { ok: false, error: 'url muss mit http:// oder https:// beginnen.', errorKey: 'chat.toolError.invalidParam', errorParams: { param: 'url' } };
  }
  if (ctx.submissionProposals.length >= MAX_SUBMISSION_PROPOSALS) {
    return { ok: false, error: `Maximal ${MAX_SUBMISSION_PROPOSALS} Einreichungs-Vorschläge pro Antwort.`, errorKey: 'chat.toolError.proposalCap', errorParams: { max: MAX_SUBMISSION_PROPOSALS } };
  }
  const key = looseKey(name);
  if (ctx.submissionProposals.some(p => looseKey(p.fields.recipient || p.fields.text) === key)) {
    return { ok: false, error: 'Dieser Vorschlag steht in dieser Antwort schon.', errorKey: 'chat.toolError.proposalDuplicate' };
  }
  const begruendung = _str(input.begruendung, CAP.begruendung);

  if (isTitle) {
    const proposal = { type: 'vergleichstitel_add', fields: { text: name }, urls, begruendung };
    const exists = vergleichstitelExists(ctx.bookId, name);
    if (exists) proposal.exists_in_publication = true;
    ctx.submissionProposals.push(proposal);
    return {
      ok: true, accepted_as_proposal: true, kind, name,
      ...(exists ? { hinweis: 'Dieser Titel steht schon in den Vergleichstiteln des Buchs; erwähne es in der Antwort.' } : {}),
    };
  }

  const leseprobe = parseLeseprobe(input.leseprobe) || null;
  const deadline = isValidIsoDay(input.frist) ? input.frist : null;
  const today = localIsoDate();
  if (deadline && deadline < today) {
    return {
      ok: false, errorKey: 'chat.toolError.submissionDeadlinePast', errorParams: { date: deadline },
      error: `Der Einsendeschluss ${deadline} ist vorbei (heute ist ${today}). Such die nächste Ausschreibung oder lass den Adressaten weg.`,
    };
  }
  const email = _str(input.email, CAP.email);
  const proposal = {
    type: 'submission_create',
    fields: {
      recipient: name, kind,
      contact: _str(input.contact, CAP.contact),
      vorgaben: _text(input.vorgaben, CAP.vorgaben),
      leseprobe,
      ...(EMAIL_RE.test(email) ? { email } : {}),
      ...(deadline ? { deadline } : {}),
      materials: subs.MATERIALS.filter(m => Array.isArray(input.unterlagen) && input.unterlagen.includes(m)),
    },
    urls, begruendung,
  };
  const dup = findSubmissionByRecipient(ctx.bookId, name);
  if (dup) proposal.exists_submission_id = dup.id;
  ctx.submissionProposals.push(proposal);
  return {
    ok: true, accepted_as_proposal: true, kind, name,
    ...(dup ? {
      already_tracked: { id: dup.id, status: dup.status },
      hinweis: 'Für diesen Adressaten gibt es schon eine Einreichung (Status siehe already_tracked); erwähne es in der Antwort.',
    } : {}),
  };
}

module.exports = {
  proposeSubmission, SUBMISSION_TYPES, MAX_SUBMISSION_PROPOSALS, CAP,
  findSubmissionByRecipient, vergleichstitelExists,
};
