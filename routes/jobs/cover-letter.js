'use strict';
// Anschreiben einer Einreichung: KI-Entwurf des Begleitbriefs an genau diesen
// Empfänger (Agentur, Verlag, Wettbewerb, Stipendium). Doku:
// docs/einreichungen.md#anschreiben, Prompt: public/js/prompts/anschreiben.js.
//
// Grundlage sind nur Angaben, die an ihrem eigenen Ort leben und hier live
// gelesen werden: Empfänger/Art/Ansprechperson/Unterlagen/Notizen (book_submissions),
// Logline und Kurzinhalt des jüngsten Exposés des Users (book_exposes,
// Autorfassung vor KI-Fassung), Vita/Autor/Untertitel/Zielgruppe/Vergleichstitel
// (book_publication), Genre und Stand (book_settings), Umfang (page_stats).
// Ohne Exposé kein Brief — sonst müsste das Modell das Buch erfinden.
//
// Der Job schreibt nichts: der Entwurf geht im Job-Ergebnis an die Oberfläche,
// die ihn ins Textfeld setzt (Rückfrage, wenn dort schon Text steht). Gespeichert
// wird er erst über PUT /submissions/:book_id/:id/cover-letter — ein KI-Lauf
// überschreibt nie selbst ein Feld (DESIGN.md «Werkstatt-Bedienvertrag»).
const express = require('express');
const { getBookSettings } = require('../../db/schema');
const { getMeta: getPublication } = require('../../db/book-publication');
const { latestExpose, bookChars } = require('../../db/expose');
const { getSubmission } = require('../../db/book-submissions');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError, contentHttpError,
  aiCall, getPrompts, tps, jsonBody, startBookJob, bookResearchContext,
} = require('./shared');
const { normseiten } = require('../../lib/normseite');
const { buchtypLabel } = require('../../lib/buchtyp');
const { resolveProvider } = require('../../lib/ai');
const { toIntId } = require('../../lib/validate');
const contentStore = require('../../lib/content-store');

const coverLetterRouter = express.Router();

/** Pflichtfeld prüfen: ein leerer Brief ist ein Fehler, kein Ergebnis. */
function validateCoverLetter(r) {
  const brief = typeof r?.brief === 'string' ? r.brief.trim() : '';
  if (!brief) throw i18nError('job.error.coverLetterIncomplete');
  return brief;
}

/** Texte des Exposé-Laufs: Autorfassung vor KI-Fassung. */
function exposeTexts(run) {
  const t = { ...(run?.result || {}), ...(run?.edited || {}) };
  return {
    profil: run?.profil || 'narrativ',
    logline: t.logline || '',
    kurzinhalt: t.kurzinhalt || '',
    kurzbeschreibung: t.kurzbeschreibung || '',
    alleinstellung: t.alleinstellung || '',
  };
}

async function runCoverLetterJob(jobId, { bookId, submissionId, userEmail }) {
  const logger = makeJobLogger(jobId);
  try {
    const sub = getSubmission(bookId, submissionId);
    if (!sub) throw i18nError('job.error.submissionGone');
    const run = latestExpose(bookId, userEmail);
    if (!run) throw i18nError('job.error.coverLetterNoExpose');

    updateJob(jobId, { progress: 5, statusText: 'job.phase.loadBook' });
    const prompts = await getPrompts(userEmail);
    const { buildAnschreibenSystem, buildAnschreibenPrompt, SCHEMA_ANSCHREIBEN } = prompts;
    const settings = getBookSettings(bookId, userEmail);
    const book = await contentStore.loadBook(bookId).catch(e => { throw contentHttpError(e); });
    const pub = getPublication(bookId);

    const system = buildAnschreibenSystem(bookResearchContext(prompts, settings));
    const prompt = buildAnschreibenPrompt({
      empfaenger: { recipient: sub.recipient, kind: sub.kind, contact: sub.contact, materials: sub.materials, leseprobe: sub.leseprobe, notes: sub.notes },
      eckdaten: {
        titel: book.name,
        untertitel: pub.subtitle,
        autor: pub.author_name,
        genre: buchtypLabel(settings?.buchtyp, settings?.language),
        normseiten: normseiten(bookChars(bookId)),
        zielgruppe: pub.zielgruppe,
        vergleichstitel: pub.vergleichstitel,
        unfertig: !settings?.is_finished,
      },
      expose: exposeTexts(run),
      vita: pub.author_bio,
    });

    const provider = resolveProvider({ userEmail });
    const tok = { in: 0, out: 0, ms: 0 };
    updateJob(jobId, { progress: 15, statusText: 'job.phase.coverLetterWriting' });
    const raw = await aiCall(jobId, tok, prompt, system, 15, 95, 2500, 0.3, null, provider, SCHEMA_ANSCHREIBEN);
    const brief = validateCoverLetter(raw);

    logger.info(`Anschreiben-Entwurf für Einreichung ${submissionId} («${sub.recipient}», ${sub.kind}): ${brief.length} Zeichen, Exposé ${run.id}.`);
    completeJob(jobId, { submissionId, brief, tokensIn: tok.in, tokensOut: tok.out },
      tps(tok), `«${book.name}» → ${sub.recipient}`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Fehler: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

// POST /jobs/cover-letter { book_id, submission_id } — Mindestrolle editor, wie
// das Schreiben an der Einreichung.
coverLetterRouter.post('/cover-letter', jsonBody, (req, res) => {
  const submissionId = toIntId(req.body?.submission_id);
  if (!submissionId) return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'submission_id' } });
  startBookJob(req, res, {
    type: 'cover-letter', minRole: 'editor', label: 'job.label.coverLetter',
    dedupId: (bookId) => `${bookId}:${submissionId}`,
    precheck: (bookId, userEmail) => {
      if (!getSubmission(bookId, submissionId)) return { status: 404, error_code: 'SUBMISSION_NOT_FOUND' };
      if (!latestExpose(bookId, userEmail)) return 'COVER_LETTER_NO_EXPOSE';
      return null;
    },
    run: (jobId, { bookId, userEmail }) => runCoverLetterJob(jobId, { bookId, submissionId, userEmail }),
  });
});

module.exports = { coverLetterRouter, runCoverLetterJob, validateCoverLetter, exposeTexts };
