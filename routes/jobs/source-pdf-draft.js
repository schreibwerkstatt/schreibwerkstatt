'use strict';
// Quelle aus PDF: der Autor waehlt ein PDF, der Job bestimmt, welches Werk es
// ist, und liefert einen Quellen-ENTWURF. Gespeichert wird nichts — der Autor
// bestaetigt den Entwurf in der Quellen-Karte, und erst dann entstehen Quelle
// (POST /sources) und Anhang (POST /sources/:id/doc). Kein zweiter Schreibpfad.
//
// DREI STUFEN, die billigste und sicherste zuerst:
//   1. DOI aus PDF-Metadaten und Textanfang → Crossref.
//   2. ISBN aus dem Textanfang (Impressum) → OpenLibrary.
//   3. Das Modell liest die Titelseite (Titel, Personen, Jahr — nie Kennungen,
//      siehe public/js/prompts/sources.js) → searchWork in beiden Registern.
//      Kein Registertreffer heisst „unbestaetigt", nicht verworfen. Zeitungs-
//      und Magazinartikel fuehrt kein Register — dort entfaellt die Suche.
// Danach, fuer jede Stufe: die Adresse eines aus dem Browser gedruckten
// Artikels aus Kopf-/Fusszeile (findPrintedUrl), Abrufdatum = Erstellungsdatum
// des PDFs, nicht „heute".
// Eine Kennung zaehlt nur, wenn der Titel des Registertreffers im PDF-Text
// steht (lib/source-pdf-ident.js#titleInText): Titelseiten nennen auch fremde
// Kennungen (Begleitartikel, Vorauflage, E-Book-Ausgabe).
//
// Stufe 1 und 2 kommen ohne KI aus. Der Job laeuft trotzdem ganz in der Queue:
// ob Stufe 3 noetig wird, entscheidet sich erst unterwegs, und ein Endpunkt, der
// mal synchron und mal als Job antwortet, waere fuer die Karte zwei Vertraege.

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  createJob, enqueueJob, findActiveJobId, jobAbortControllers,
  aiCall, SHORT_ANSWER_MAX_TOKENS, getPrompts, tps,
  applyTierAiOverrides,
} = require('./shared');
const { resolveProvider } = require('../../lib/ai');
const { listPoolSources, listSources } = require('../../db/sources');
const { normalizeModelWerk } = require('../../lib/source-werk');
const {
  lookupDoi, lookupIsbn, searchWork, normalizeDoi, normalizeIsbn, emptySourceDraft,
  createRegisterStatus, noteRegisterFailure, noteRegisterSuccess,
} = require('../../lib/source-lookup');
const {
  findDoiCandidates, findIsbnCandidates, titleInText, metaSearchStrings, DOI_HEAD_CHARS,
  findPrintedUrl, pdfDateToIso,
} = require('../../lib/source-pdf-ident');
const { parseIssuedDate } = require('../../lib/issued-date');
const { readPdfMeta } = require('../../lib/pdf-extract');
const { rawPdfBody, readDocUpload } = require('../../lib/pdf-attachment');
const { toIntId } = require('../../lib/validate');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { setContext } = require('../../lib/log-context');

// Textanfang fuer das Modell: Titelseite + Titelei bzw. Kopf und Abstract.
const AI_HEAD_CHARS = 8000;

const { textKey: _norm } = require('../../lib/esm-bridge').textKeyUtil();

/** Modell-Antwort → Kandidat (lib/source-werk.js) samt Erscheinungsdatum. Datum
 *  nur mit Monat; ein lesbares Datum führt auch beim Jahr (dieselbe Regel wie im
 *  Schreibpfad, db/sources/shared.js). */
function _normalizeWerk(v, typeMap) {
  const werk = normalizeModelWerk(v, typeMap);
  if (!werk) return null;
  const iso = parseIssuedDate(typeof v.datum === 'string' ? v.datum : '');
  const issued = iso && iso.length > 4 ? iso : null;
  return { ...werk, year: issued ? issued.slice(0, 4) : werk.year, issued_date: issued };
}

/**
 * Liegt das Werk schon in der Bibliothek? DOI, dann ISBN, dann Titel + Jahr.
 * Wie bei der Quellen-Erkennung markiert, nicht verworfen — die Karte bietet
 * dann „vorhandene verwenden" an statt eine Dublette anzulegen.
 */
function findExisting(draft, userEmail, bookId) {
  const pool = listPoolSources(userEmail, { includeArchived: true });
  const doi = normalizeDoi(draft.doi)?.toLowerCase();
  const isbn = normalizeIsbn(draft.isbn);
  const title = draft.title ? _norm(draft.title) : null;
  const hit = (doi && pool.find(s => normalizeDoi(s.doi)?.toLowerCase() === doi))
    || (isbn && pool.find(s => normalizeIsbn(s.isbn) === isbn))
    || (title && pool.find(s => s.title && _norm(s.title) === title
      && (!draft.year || !s.year || String(s.year) === String(draft.year))))
    || null;
  if (!hit) return { existing_source_id: null, existing_linked: false, existing_has_doc: false };
  const linked = listSources(bookId, { includeArchived: true }).some(s => s.id === hit.id);
  return { existing_source_id: hit.id, existing_linked: linked, existing_has_doc: !!hit.has_doc };
}

/** Registertreffer ueber eine Kennung, nur wenn sein Titel im PDF steht.
 *  Ausfaelle zaehlen in `registers` (derselbe Schutzschalter wie searchWork):
 *  ist das Register abgeschaltet, wird keine weitere Kennung gefragt. */
async function _viaIdentifier(kind, candidates, text, logger, { signal, registers }) {
  const lookup = kind === 'doi' ? lookupDoi : lookupIsbn;
  const register = kind === 'doi' ? 'crossref' : 'openlibrary';
  for (const id of candidates) {
    if (registers.down.includes(register)) {
      logger.info(`${kind} ${id} uebersprungen: ${register} fuer diesen Lauf abgeschaltet`);
      continue;
    }
    let draft = null;
    try {
      draft = await lookup(id, { signal });
      noteRegisterSuccess(registers, register);
    } catch (e) {
      if (e?.name === 'AbortError' || signal?.aborted) throw e;
      logger.warn(`${kind}-Lookup fehlgeschlagen (${id}): ${e.message}`);
      noteRegisterFailure(registers, register);
      continue;
    }
    if (!draft) continue;
    if (!titleInText(draft.title, text)) {
      logger.info(`${kind} ${id} verworfen: Registertitel steht nicht im PDF ("${draft.title || '?'}")`);
      continue;
    }
    return draft;
  }
  return null;
}

/**
 * @param {object} input
 * @param {string} input.text   extrahierter PDF-Text (lib/pdf-extract.js)
 * @param {Buffer} input.buffer Original, nur fuer die Metadaten
 * @param {string} input.name   Anzeige-Dateiname
 */
async function runSourcePdfDraftJob(jobId, bookId, userEmail, { text, buffer, name }) {
  const logger = makeJobLogger(jobId);
  // Stufe «leicht» (shared/model-tier.js).
  applyTierAiOverrides(jobId, 'source-pdf-draft', resolveProvider({ userEmail }), logger);
  try {
    const tok = { in: 0, out: 0, ms: 0 };
    const body = String(text || '');

    updateJob(jobId, { statusText: 'job.phase.sourcePdfIdent', progress: 10 });
    const { info, xmp } = await readPdfMeta(buffer);

    let draft = null;
    let method = null;
    let register = null;
    let verified = false;
    let registerSkipped = false;
    const signal = jobAbortControllers.get(jobId)?.signal;
    const registers = createRegisterStatus();

    // ── 1. DOI ────────────────────────────────────────────────────────────
    const dois = findDoiCandidates([...metaSearchStrings(info, xmp), body.slice(0, DOI_HEAD_CHARS)]);
    if (dois.length) {
      updateJob(jobId, { statusText: 'job.phase.sourcePdfLookup', progress: 25 });
      draft = await _viaIdentifier('doi', dois, body, logger, { signal, registers });
      if (draft) { method = 'doi'; register = 'crossref'; verified = true; }
    }

    // ── 2. ISBN ───────────────────────────────────────────────────────────
    if (!draft) {
      const isbns = findIsbnCandidates(body);
      if (isbns.length) {
        updateJob(jobId, { statusText: 'job.phase.sourcePdfLookup', progress: 40 });
        draft = await _viaIdentifier('isbn', isbns, body, logger, { signal, registers });
        if (draft) { method = 'isbn'; register = 'openlibrary'; verified = true; }
      }
    }

    // ── 3. Titelseite lesen + Register-Suche ──────────────────────────────
    if (!draft) {
      if (!body.trim()) throw i18nError('job.error.sourcePdfNoText');
      const prompts = await getPrompts(userEmail);
      const { buildSourcePdfSystemPrompt, buildSourcePdfPrompt, SCHEMA_SOURCE_PDF, SOURCE_DETECT_TYPES } = prompts;
      updateJob(jobId, { statusText: 'job.phase.sourcePdfRead', progress: 50 });
      const result = await aiCall(jobId, tok,
        buildSourcePdfPrompt(body.slice(0, AI_HEAD_CHARS), { title: info.Title, author: info.Author }),
        buildSourcePdfSystemPrompt(), 50, 85, 400, 0.15, SHORT_ANSWER_MAX_TOKENS, undefined, SCHEMA_SOURCE_PDF,
      );
      // Pflichtfeld: ohne `werk` hat der Provider nicht wie verlangt geantwortet.
      if (!result || typeof result.werk !== 'object' || result.werk === null) {
        throw i18nError('job.error.sourcePdfMissing');
      }
      const cand = _normalizeWerk(result.werk, SOURCE_DETECT_TYPES);
      if (!cand) throw i18nError('job.error.sourcePdfNoWork');

      draft = { ...emptySourceDraft(), ...cand };
      method = 'text';
      // Zeitungs-/Magazinartikel: kein Register kennt sie (searchWork steigt
      // ohnehin aus) — die Karte sagt das statt „unbestaetigt" ohne Grund.
      registerSkipped = cand.csl_type === 'newspaper';
      if (!registerSkipped) {
        updateJob(jobId, { statusText: 'job.phase.sourcePdfSearch', progress: 88 });
        try {
          const hit = await searchWork(cand, { signal, status: registers });
          if (hit) {
            // Registerdaten gewinnen, aber ein leeres Registerfeld loescht die
            // Lesart der Titelseite nicht (dieselbe Regel wie source-detect).
            for (const [k, v] of Object.entries(hit.draft)) {
              if (v != null && !(Array.isArray(v) && !v.length)) draft[k] = v;
            }
            method = 'register';
            register = hit.register;
            verified = true;
          }
        } catch (e) {
          if (e?.name === 'AbortError') throw e;
          logger.warn(`Register-Suche fehlgeschlagen (${cand.title || '?'}): ${e.message}`);
        }
      }
    }

    // ── Adresse des gedruckten Artikels ───────────────────────────────────
    // Nur, wenn keine Stufe eine geliefert hat: ein Registertreffer bringt die
    // kanonische Adresse (doi.org) mit, die bleibt. Und nur ohne bestaetigten
    // Registertreffer: ein von Crossref/OpenLibrary bestaetigtes Werk ist kein
    // aus dem Browser gedruckter Artikel — eine wiederholte URL darin ist die
    // Lizenz, der Verlag oder die Zeitschrift, nicht seine Adresse.
    let urlFromPrint = false;
    if (!draft.url && !verified) {
      const url = findPrintedUrl(body);
      if (url) {
        draft.url = url;
        draft.accessed_at = pdfDateToIso(info.CreationDate);
        urlFromPrint = true;
      }
    }

    const existing = findExisting(draft, userEmail, bookId);
    logger.info(
      `Quelle aus PDF: book=${bookId} datei="${name}" weg=${method} bestaetigt=${verified}`
      + ` register=${register || (registerSkipped ? 'uebersprungen' : '-')} dois=${dois.length}`
      + ` url=${urlFromPrint ? 'druck' : (draft.url ? 'register' : '-')} vorhanden=${existing.existing_source_id ?? '-'}`
      + ` registerFehler=${registers.failed} registerAbgeschaltet=${registers.down.join('+') || '-'}`,
    );
    completeJob(jobId, {
      draft, method, verified, register, register_skipped: registerSkipped,
      url_from_print: urlFromPrint, doc_name: name, ...existing,
      register_failed: registers.failed, register_unavailable: registers.unavailable,
      tokensIn: tok.in, tokensOut: tok.out,
    }, tps(tok), draft.title || name);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Quelle aus PDF Fehler book=${bookId}: ${e.message}`, { stack: e.cause?.stack || e.stack });
    failJob(jobId, e);
  }
}

/** Dedup-Schluessel eines Laufs: Buch + Inhalts-Hash (siehe POST unten). */
function pdfDraftDedupId(bookId, hash) {
  return `${bookId}:${hash}`;
}

const sourcePdfDraftRouter = express.Router();

// POST /jobs/source-pdf-draft?book_id=…&name=Datei.pdf   body: raw PDF bytes
// Der Upload wird hier schon ausgelesen (Magic-Bytes, Groesse, Extraktion),
// damit „kein PDF"/„zu gross"/„passwortgeschuetzt" als sofortiger 4xx mit
// derselben error_code-Familie ankommen wie beim Anhaengen an eine Quelle.
sourcePdfDraftRouter.post('/source-pdf-draft', rawPdfBody(), async (req, res) => {
  const bookId = toIntId(req.query.book_id);
  if (!bookId) return res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' });
  // 'editor' wie POST /sources: der Entwurf fuehrt genau dorthin.
  if (!guardBook(req, res, bookId, 'editor')) return;
  setContext({ book: bookId });
  const userEmail = sessionEmail(req);

  const up = await readDocUpload(req.body, req.query.name);
  if (!up.ok) return res.status(up.status).json({ error_code: up.error_code });
  const { doc } = up;

  // Dedup ueber Buch + Inhalts-Hash: dasselbe PDF zweimal gewaehlt → derselbe
  // Lauf. Ein anderes PDF darf parallel laufen, sein Ergebnis ist ein anderes —
  // und dasselbe PDF in einem anderen Buch auch: `existing_linked` gilt fuer
  // das Buch des Laufs, ein geteilter Lauf meldete in Buch B „schon zugeordnet".
  const dedupId = pdfDraftDedupId(bookId, doc.hash);
  const existing = findActiveJobId('source-pdf-draft', dedupId, userEmail);
  if (existing) return res.json({ jobId: existing, existing: true });

  const jobId = createJob('source-pdf-draft', bookId, userEmail, 'job.label.sourcePdfDraft', null, dedupId);
  enqueueJob(jobId, () => runSourcePdfDraftJob(jobId, bookId, userEmail, {
    text: doc.text, buffer: doc.buffer, name: doc.name,
  }));
  res.json({ jobId });
});

module.exports = { sourcePdfDraftRouter, runSourcePdfDraftJob, findExisting, pdfDraftDedupId };
