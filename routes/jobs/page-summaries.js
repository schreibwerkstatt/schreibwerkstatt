'use strict';
// Inhaltsangaben je Abschnitt (docs/inhaltsangaben.md): eine nüchterne Angabe pro
// Abschnitt, was darin geschieht — die Ebene zwischen Gliederung und Volltext, mit
// der der Buch-Chat ein grosses Buch überblickt (list_chapters mit `inhalt`) und der
// Bedeutungs-Index ein Geschehen findet, das der Text nur umschreibt (Kind `summary`).
//
// Delta: Kandidaten sind Abschnitte ohne Angabe oder mit Speichern danach
// (db/page-summaries.js); neu zusammengefasst wird nur, wessen Textsignatur sich
// geändert hat. Mehrere Abschnitte pro Call, gedeckelt je Lauf
// (`summaries.max_pages_per_run`) — der Rest folgt im nächsten Lauf.
//
// Auslöser: Nacht-Cron (summarizeAllBooks, als Buch-Owner) und der Knopf in der
// Such-Karte (POST /jobs/page-summaries). Stufe «light» (lib/ai/job-tiers.js).

const express = require('express');
const crypto = require('crypto');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  aiCall, getPrompts, getBookPrompts, jobAbortControllers,
  tps, applyTierAiOverrides, jsonBody, startBookJob,
  findActiveJobId, createJob, enqueueJob,
} = require('./shared');
const { readSections } = require('./shared/section-reader');
const summariesDb = require('../../db/page-summaries');
const { getBookSettings } = require('../../db/book-settings');
const contentStore = require('../../lib/content-store');
const appSettings = require('../../lib/app-settings');
const logger = require('../../logger');

const pageSummariesRouter = express.Router();

// Unter dieser Länge ist der Abschnitt seine eigene Inhaltsangabe — kein KI-Call.
const VERBATIM_MAX_CHARS = 400;
const VERBATIM_MODEL = 'verbatim';
// Ein Call fasst bis zu BATCH_MAX_SECTIONS Abschnitte bzw. BATCH_MAX_CHARS Text zusammen;
// ein einzelner längerer Abschnitt geht allein, gekappt auf SECTION_MAX_CHARS.
const BATCH_MAX_SECTIONS = 12;
const BATCH_MAX_CHARS = 40000;
const SECTION_MAX_CHARS = 80000;
// Ausgabe-Deckel: je Abschnitt ~60 Wörter Ziel, gemessen bis ~120 Wörter (≈ 250 Tokens
// samt JSON), plus eine feste Reserve fürs adaptive Thinking — es zählt gegen
// max_tokens, lag bei einem einzelnen Abschnitt schon über 1000 Tokens und auf Prod
// bei zwei langen Abschnitten über 4000. Der Deckel selbst kostet nichts, abgerechnet
// wird die tatsächliche Ausgabe; er fängt nur eine Endlos-Ausgabe ab. Ein trotzdem
// abgeschnittener Call verwirft nur seinen Batch (die Abschnitte bleiben Kandidaten
// für den nächsten Lauf), die übrigen laufen weiter.
const OUT_TOKENS_PER_SECTION = 300;
const OUT_THINK_RESERVE = 12000;
// Effort je Call (nur Claude, andere Provider ignorieren das Tier): eine Inhaltsangabe
// gibt wieder, sie urteilt nicht — ohne Vorgabe denkt das Modell auf `high` und füllt
// damit die Ausgabe. Das Modell bleibt das der Job-Stufe (`light`).
const SUMMARY_TIER = Object.freeze({ effort: 'low' });

/** Signatur des Texts, den der Job zusammenfasst (gespeichert als content_sig). */
function textSig(text) {
  return crypto.createHash('sha1').update(text, 'utf8').digest('hex');
}

/** Abschnitte in Calls bündeln (Reihenfolge bleibt). Pure, unit-getestet. */
function batchSections(sections, { maxSections = BATCH_MAX_SECTIONS, maxChars = BATCH_MAX_CHARS } = {}) {
  const batches = [];
  let cur = [], chars = 0;
  for (const s of sections) {
    const len = s.text.length;
    if (cur.length && (cur.length >= maxSections || chars + len > maxChars)) {
      batches.push(cur); cur = []; chars = 0;
    }
    cur.push(s); chars += len;
  }
  if (cur.length) batches.push(cur);
  return batches;
}

/** Antwort eines Calls → Map nr → inhalt (nur nicht-leere Angaben bekannter nr). */
function parseAngaben(result, batch) {
  const out = new Map();
  const known = new Set(batch.map(s => s.nr));
  for (const a of Array.isArray(result?.angaben) ? result.angaben : []) {
    const nr = Number(a?.nr);
    const inhalt = typeof a?.inhalt === 'string' ? a.inhalt.replace(/\s+/g, ' ').trim() : '';
    if (known.has(nr) && inhalt && !out.has(nr)) out.set(nr, inhalt);
  }
  return out;
}

const DEFAULT_MAX_PAGES = 300;
function maxPagesPerRun() {
  const n = Number(appSettings.get('summaries.max_pages_per_run'));
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_MAX_PAGES;
}

async function runPageSummariesJob(jobId, bookId, userEmail, { manual = false } = {}) {
  const jlog = makeJobLogger(jobId);
  const bookIdInt = parseInt(bookId);
  try {
    const signal = jobAbortControllers.get(jobId)?.signal;
    const throwIfAborted = () => { if (jobAbortControllers.get(jobId)?.signal?.aborted) throw new DOMException('Aborted', 'AbortError'); };

    updateJob(jobId, { progress: 2, statusText: 'job.phase.summariesCollect' });
    const candidates = summariesDb.listSummaryCandidates(bookIdInt);
    if (!candidates.length) {
      completeJob(jobId, { summarized: 0, unchanged: 0, remaining: 0, total: summariesDb.countSummaries(bookIdInt) },
        null, 'keine Kandidaten');
      return;
    }
    const { sections } = await readSections(bookIdInt, { pageIds: candidates, userEmail, signal });
    throwIfAborted();

    const sigs = summariesDb.summarySigs(bookIdInt);
    const todo = [];
    let unchanged = 0, verbatim = 0, removed = 0;
    for (const s of sections) {
      const text = String(s.text || '').trim();
      if (!text) { if (summariesDb.deleteSummary(s.id)) removed++; continue; }
      const sig = textSig(text);
      if (sigs.get(s.id) === sig) { summariesDb.touchSummary(s.id, sig); unchanged++; continue; }
      if (text.length <= VERBATIM_MAX_CHARS) {
        summariesDb.upsertSummary({ pageId: s.id, bookId: bookIdInt, contentSig: sig, inhalt: text.replace(/\s+/g, ' '), model: VERBATIM_MODEL });
        verbatim++;
        continue;
      }
      todo.push({ id: s.id, title: s.title, sig, text: text.length > SECTION_MAX_CHARS ? text.slice(0, SECTION_MAX_CHARS) : text });
    }

    // Deckel 0 schaltet nur den Nachtlauf ab — der Knopf soll trotzdem etwas tun.
    const cap = maxPagesPerRun() || (manual ? DEFAULT_MAX_PAGES : 0);
    const work = todo.slice(0, cap);
    const remaining = todo.length - work.length;
    if (remaining > 0) jlog.info(`Inhaltsangaben: ${todo.length} fällig, ${work.length} in diesem Lauf (Deckel ${cap}), ${remaining} im nächsten.`);

    let summarized = 0, missing = 0;
    const tok = { in: 0, out: 0, ms: 0 };
    if (work.length) {
      const prompts = await getPrompts(userEmail);
      const { buildInhaltsangabePrompt, SCHEMA_INHALTSANGABE } = prompts;
      const { SYSTEM_INHALTSANGABE_BLOCKS } = await getBookPrompts(bookIdInt, userEmail);
      const { resolveProvider } = require('../../lib/ai');
      const provider = resolveProvider({ userEmail });
      const model = applyTierAiOverrides(jobId, 'page-summaries', provider, jlog) || provider;
      const buchtyp = getBookSettings(bookIdInt, userEmail)?.buchtyp || null;

      const batches = batchSections(work);
      for (let bi = 0; bi < batches.length; bi++) {
        throwIfAborted();
        const batch = batches[bi].map((s, i) => ({ ...s, nr: i + 1 }));
        const fromPct = 5 + Math.round((bi / batches.length) * 90);
        const toPct = 5 + Math.round(((bi + 1) / batches.length) * 90);
        updateJob(jobId, {
          progress: fromPct, statusText: 'job.phase.summariesBatch',
          statusParams: { current: bi + 1, total: batches.length },
        });
        let result;
        try {
          result = await aiCall(jobId, tok,
            buildInhaltsangabePrompt(batch, { buchtyp }),
            SYSTEM_INHALTSANGABE_BLOCKS, fromPct, toPct, batch.length * 400, 0.2,
            batch.length * OUT_TOKENS_PER_SECTION + OUT_THINK_RESERVE, provider, SCHEMA_INHALTSANGABE,
            SUMMARY_TIER,
          );
        } catch (e) {
          if (e.message !== 'job.error.aiTruncated') throw e;
          const p = e.i18nParams || {};
          jlog.warn(`Inhaltsangaben: Batch ${bi + 1}/${batches.length} abgeschnitten (max=${p.max}, out=${p.tokOut}) — ${batch.length} Abschnitt(e) [${batch.map(s => s.id).join(', ')}] folgen im nächsten Lauf.`);
          missing += batch.length;
          continue;
        }
        const angaben = parseAngaben(result, batch);
        if (!angaben.size) throw i18nError('job.error.summariesInvalid');
        for (const s of batch) {
          const inhalt = angaben.get(s.nr);
          if (!inhalt) { missing++; continue; }
          if (summariesDb.upsertSummary({ pageId: s.id, bookId: bookIdInt, contentSig: s.sig, inhalt, model })) summarized++;
        }
      }
      if (missing) jlog.warn(`Inhaltsangaben: ${missing} Abschnitt(e) ohne Angabe (fehlend oder abgeschnitten) — folgen im nächsten Lauf.`);
    }

    // Neue Angaben in den Bedeutungs-Index (Kind `summary`). Lazy: embed-index
    // zieht die halbe Job-Infrastruktur, die dieses Modul sonst nicht braucht.
    if (summarized + verbatim + removed > 0) {
      try { require('./embed-index').enqueueEmbedIndexJob(bookIdInt); }
      catch (e) { jlog.warn(`Index-Lauf nach Inhaltsangaben nicht eingereiht: ${e.message}`); }
    }

    completeJob(jobId, {
      summarized: summarized + verbatim, unchanged, remaining: remaining + missing, removed,
      total: summariesDb.countSummaries(bookIdInt), tokensIn: tok.in, tokensOut: tok.out,
    }, work.length ? tps(tok) : null,
    `${summarized} zusammengefasst, ${verbatim} wörtlich, ${unchanged} unverändert, ${remaining + missing} offen`);
  } catch (e) {
    if (e.name !== 'AbortError') jlog.error(`Fehler: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

// Nacht-Cron: je Buch mit fälligen Abschnitten einen Lauf als Buch-Owner (Kosten
// und KI-Zugang des Owners, wie Wortschatz- und Motiv-Scan). Deckel 0 = aus.
async function summarizeAllBooks() {
  if (maxPagesPerRun() === 0) {
    logger.info('Inhaltsangaben (Cron): abgeschaltet (summaries.max_pages_per_run = 0).');
    return { enqueued: 0, disabled: true };
  }
  const { getOwnerEmail } = require('../../db/book-access');
  const books = await contentStore.listBooks(null);
  let enqueued = 0, current = 0, running = 0;
  for (const { id: bookId } of books) {
    const owner = getOwnerEmail(bookId);
    if (!owner) continue;
    if (findActiveJobId('page-summaries', String(bookId), owner)) { running++; continue; }
    if (!summariesDb.listSummaryCandidates(bookId).length) { current++; continue; }
    const jobId = createJob('page-summaries', bookId, owner, 'job.label.pageSummaries', null, String(bookId));
    enqueueJob(jobId, () => runPageSummariesJob(jobId, bookId, owner));
    enqueued++;
  }
  logger.info(`Inhaltsangaben (Cron): ${enqueued} Buch/Bücher eingereiht, ${current} aktuell, ${running} laufen bereits.`);
  return { enqueued, current, running };
}

pageSummariesRouter.post('/page-summaries', jsonBody, (req, res) => startBookJob(req, res, {
  type: 'page-summaries', minRole: 'lektor', label: 'job.label.pageSummaries',
  run: (jobId, { bookId, userEmail }) => runPageSummariesJob(jobId, bookId, userEmail, { manual: true }),
}));

module.exports = {
  pageSummariesRouter, runPageSummariesJob, summarizeAllBooks,
  batchSections, parseAngaben, textSig,
};
