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
  aiCall, getPrompts, getBookPrompts, tps, applyTierAiOverrides, jsonBody, startBookJob,
  findActiveBookJobId, createJob, enqueueJob, jobs, jobAbortSignal, isAiTruncated, retryOnTransientAi } = require('./shared');
const { readSections } = require('./shared/section-reader');
const summariesDb = require('../../db/page-summaries');
const { getBookSettings } = require('../../db/book-settings');
const contentStore = require('../../lib/content-store');
const appSettings = require('../../lib/app-settings');
const logger = require('../../logger');
const { aiConfigured } = require('../../lib/ai');
const { cutSchemaLeak } = require('../../lib/ai/schema-leak');
const { throwIfAborted: throwIfSignalAborted } = require('../../lib/abort.js');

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
// abgeschnittener Call wird halbiert, bis ein Abschnitt allein geht; der bekommt einen
// zweiten Versuch mit SINGLE_RETRY_OUT_TOKENS. Bleibt auch der abgeschnitten, schreibt
// der Job einen Marker (MARKER_MODELS.truncated) — sonst bildete jeder Lauf denselben
// Call neu und zahlte ihn wieder. Ein neuer Versuch folgt, wenn sich der Text ändert.
const OUT_TOKENS_PER_SECTION = 300;
const OUT_THINK_RESERVE = 12000;
const SINGLE_RETRY_OUT_TOKENS = 2 * OUT_THINK_RESERVE + 4 * OUT_TOKENS_PER_SECTION;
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

/** Antwort eines Calls → Map nr → inhalt (nur nicht-leere Angaben bekannter nr).
 *  Ein JSON-Rest am Ende einer Angabe fällt weg (lib/ai/schema-leak.js), `onLeak`
 *  bekommt Abschnitt, Rest und ob ein Text übrig blieb; ohne Text gilt sie als fehlend. */
function parseAngaben(result, batch, { onLeak = null } = {}) {
  const out = new Map();
  const known = new Map(batch.map(s => [s.nr, s]));
  for (const a of Array.isArray(result?.angaben) ? result.angaben : []) {
    const nr = Number(a?.nr);
    const raw = typeof a?.inhalt === 'string' ? a.inhalt.replace(/\s+/g, ' ').trim() : '';
    if (!known.has(nr) || !raw || out.has(nr)) continue;
    const { text: inhalt, leak } = cutSchemaLeak(raw, known.get(nr).text);
    if (leak && onLeak) onLeak(known.get(nr), leak, !!inhalt);
    if (inhalt) out.set(nr, inhalt);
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
    const signal = jobAbortSignal(jobId);
    const throwIfAborted = () => { throwIfSignalAborted(jobAbortSignal(jobId)); };

    updateJob(jobId, { progress: 2, statusText: 'job.phase.summariesCollect' });
    // Stand je Abschnitt VOR dem Lesen: er wird der Stempel der Angabe. Wer während
    // des Laufs speichert, liegt danach — die Angabe gilt dann als veraltet.
    const stamps = summariesDb.listSummaryCandidateStamps(bookIdInt);
    const candidates = [...stamps.keys()];
    if (!candidates.length) {
      completeJob(jobId, { summarized: 0, unchanged: 0, remaining: 0, total: summariesDb.countSummaries(bookIdInt) },
        null, 'keine Kandidaten');
      return;
    }
    const { sections, missing: unread } = await readSections(bookIdInt, { pageIds: candidates, userEmail, signal });
    throwIfAborted();
    if (unread.length) {
      jlog.warn(`Inhaltsangaben: ${unread.length} Abschnitt(e) nicht gelesen — ${unread.slice(0, 10).map(m => `${m.page_id}: ${m.error}`).join('; ')}`);
    }

    const sigs = summariesDb.summarySigs(bookIdInt);
    const todo = [];
    let unchanged = 0, verbatim = 0, removed = 0;
    for (const s of sections) {
      const text = String(s.text || '').trim();
      const sig = textSig(text);
      const stamp = stamps.get(s.id) || null;
      if (sigs.get(s.id) === sig) { summariesDb.touchSummary(s.id, sig, stamp); unchanged++; continue; }
      if (!text) {
        // Leer: Marker statt keiner Zeile — sonst bliebe der Abschnitt jede Nacht fällig.
        const had = sigs.has(s.id);
        summariesDb.upsertSummary({ pageId: s.id, bookId: bookIdInt, contentSig: sig, inhalt: '', model: summariesDb.MARKER_MODELS.empty, sourceUpdatedAt: stamp });
        if (had) removed++;
        continue;
      }
      if (text.length <= VERBATIM_MAX_CHARS) {
        summariesDb.upsertSummary({ pageId: s.id, bookId: bookIdInt, contentSig: sig, inhalt: text.replace(/\s+/g, ' '), model: VERBATIM_MODEL, sourceUpdatedAt: stamp });
        verbatim++;
        continue;
      }
      todo.push({ id: s.id, title: s.title, sig, stamp, text: text.length > SECTION_MAX_CHARS ? text.slice(0, SECTION_MAX_CHARS) : text });
    }

    // Deckel 0 schaltet nur den Nachtlauf ab — der Knopf soll trotzdem etwas tun.
    const cap = maxPagesPerRun() || (manual ? DEFAULT_MAX_PAGES : 0);
    const work = todo.slice(0, cap);
    const remaining = todo.length - work.length;
    if (remaining > 0) jlog.info(`Inhaltsangaben: ${todo.length} fällig, ${work.length} in diesem Lauf (Deckel ${cap}), ${remaining} im nächsten.`);

    let summarized = 0, missing = 0, failed = 0;
    const tok = { in: 0, out: 0, ms: 0 };
    if (work.length) {
      const prompts = await getPrompts(userEmail);
      const { buildInhaltsangabePrompt, SCHEMA_INHALTSANGABE } = prompts;
      const { SYSTEM_INHALTSANGABE_BLOCKS } = await getBookPrompts(bookIdInt, userEmail);
      const { resolveProvider } = require('../../lib/ai');
      const provider = resolveProvider({ userEmail });
      const model = applyTierAiOverrides(jobId, 'page-summaries', provider, jlog) || provider;
      const buchtyp = getBookSettings(bookIdInt, userEmail)?.buchtyp || null;

      // Ein Call über `sections`. Abgeschnitten → halbieren bis zum Einzelabschnitt,
      // der einen Versuch mit SINGLE_RETRY_OUT_TOKENS bekommt; danach Marker.
      const summarize = async (sections, { fromPct, toPct, boost = false }) => {
        throwIfAborted();
        const batch = sections.map((s, i) => ({ ...s, nr: i + 1 }));
        const maxOut = boost ? SINGLE_RETRY_OUT_TOKENS : batch.length * OUT_TOKENS_PER_SECTION + OUT_THINK_RESERVE;
        let result;
        try {
          result = await retryOnTransientAi(() => aiCall(jobId, tok,
            buildInhaltsangabePrompt(batch, { buchtyp }),
            SYSTEM_INHALTSANGABE_BLOCKS, fromPct, toPct, batch.length * 400, 0.2,
            maxOut, provider, SCHEMA_INHALTSANGABE,
            SUMMARY_TIER,
          ), { tries: 2, log: jlog, label: 'summariesBatch' });
        } catch (e) {
          if (!isAiTruncated(e)) throw e;
          const p = e.i18nParams || {};
          const ids = batch.map(s => s.id).join(', ');
          if (batch.length > 1) {
            jlog.warn(`Inhaltsangaben: Call über ${batch.length} Abschnitte [${ids}] abgeschnitten (max=${p.max}, out=${p.tokOut}) — halbiert.`);
            const mid = Math.ceil(sections.length / 2);
            await summarize(sections.slice(0, mid), { fromPct, toPct });
            await summarize(sections.slice(mid), { fromPct, toPct });
            return;
          }
          // Zweiter Versuch nur, wenn er mehr Platz bekommt: kappte der Provider-Deckel
          // schon den ersten Call (max < angefragt), wäre er ein identischer Call.
          if (!boost && Number(p.max) >= maxOut) {
            jlog.warn(`Inhaltsangaben: Abschnitt ${ids} abgeschnitten (max=${p.max}, out=${p.tokOut}) — zweiter Versuch mit ${SINGLE_RETRY_OUT_TOKENS} Tokens.`);
            await summarize(sections, { fromPct, toPct, boost: true });
            return;
          }
          jlog.warn(`Inhaltsangaben: Abschnitt ${ids} auch mit ${p.max} Tokens abgeschnitten — Marker, neuer Versuch erst nach einer Textänderung.`);
          const s = batch[0];
          summariesDb.upsertSummary({ pageId: s.id, bookId: bookIdInt, contentSig: s.sig, inhalt: '', model: summariesDb.MARKER_MODELS.truncated, sourceUpdatedAt: s.stamp });
          failed++;
          return;
        }
        // Lässt die Antwort Abschnitte aus, fragt der Lauf sie einzeln nach (je ein
        // Call, kein zweiter Nachversuch). Bleibt auch der Einzel-Call leer, gilt der
        // Abschnitt als offen: kein Marker, denn ein Auslassen ist meist Zufall, und
        // eine vorhandene (veraltete) Angabe bleibt so lesbar. Der nächste Lauf
        // versucht es wieder, zum Preis eines Einzel-Calls.
        const angaben = parseAngaben(result, batch, {
          onLeak: (s, leak, kept) => jlog.warn(`Inhaltsangaben: Abschnitt ${s.id} mit JSON-Rest in der Angabe (${leak.length} Zeichen: ${JSON.stringify(leak.slice(0, 80))}) — ${kept ? 'abgeschnitten' : 'kein ganzer Satz davor, Angabe verworfen'}.`),
        });
        const lost = [];
        for (const s of batch) {
          const inhalt = angaben.get(s.nr);
          if (!inhalt) { lost.push(sections[s.nr - 1]); continue; }
          if (summariesDb.upsertSummary({ pageId: s.id, bookId: bookIdInt, contentSig: s.sig, inhalt, model, sourceUpdatedAt: s.stamp })) summarized++;
        }
        if (!lost.length) return;
        const lostIds = lost.map(s => s.id).join(', ');
        if (batch.length > 1) {
          jlog.warn(`Inhaltsangaben: Antwort über ${batch.length} Abschnitte ohne Angabe für [${lostIds}] — einzeln nachgefragt.`);
          for (const s of lost) await summarize([s], { fromPct, toPct });
          return;
        }
        jlog.warn(`Inhaltsangaben: Abschnitt ${lostIds} auch einzeln ohne Angabe — folgt im nächsten Lauf.`);
        missing++;
      };

      const batches = batchSections(work);
      for (let bi = 0; bi < batches.length; bi++) {
        const fromPct = 5 + Math.round((bi / batches.length) * 90);
        const toPct = 5 + Math.round(((bi + 1) / batches.length) * 90);
        updateJob(jobId, {
          progress: fromPct, statusText: 'job.phase.summariesBatch',
          statusParams: { current: bi + 1, total: batches.length },
        });
        await summarize(batches[bi], { fromPct, toPct });
      }
      // Kein einziger Abschnitt bekam eine Angabe: die Antworten taugen nicht (falsche
      // Nummern, leeres Array) — als Fehler sichtbar statt als stiller leerer Lauf.
      if (missing === work.length) throw i18nError('job.error.summariesInvalid');
      if (missing) jlog.warn(`Inhaltsangaben: ${missing} Abschnitt(e) ohne Angabe in der Antwort — folgen im nächsten Lauf.`);
    }

    // Neue Angaben in den Bedeutungs-Index (Kind `summary`). Lazy: embed-index
    // zieht die halbe Job-Infrastruktur, die dieses Modul sonst nicht braucht.
    // Die Job-ID geht ins Ergebnis: die Such-Karte folgt dem Lauf und lädt den
    // Index-Stand erst danach — sonst zählte sie die frischen Angaben als
    // «seither geändert», bis jemand die Karte neu öffnet.
    let indexJobId = null;
    if (summarized + verbatim + removed + failed > 0) {
      try { indexJobId = require('./embed-index').enqueueEmbedIndexJob(bookIdInt); }
      catch (e) { jlog.warn(`Index-Lauf nach Inhaltsangaben nicht eingereiht: ${e.message}`); }
    }

    completeJob(jobId, {
      summarized: summarized + verbatim, unchanged, remaining: remaining + missing, removed, failed,
      total: summariesDb.countSummaries(bookIdInt), tokensIn: tok.in, tokensOut: tok.out, indexJobId,
    }, work.length ? tps(tok) : null,
    `${summarized} zusammengefasst, ${verbatim} wörtlich, ${unchanged} unverändert, ${failed} abgeschnitten, ${remaining + missing} offen`);
  } catch (e) {
    if (e.name !== 'AbortError') jlog.error(`Fehler: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

// Ein Lauf je Buch, egal wer ihn startete: die Angaben hängen am Buch, ein zweiter
// Lauf daneben arbeitete dieselben Abschnitte ab und zahlte doppelt.
function activeSummariesJobId(bookId) {
  return findActiveBookJobId('page-summaries', bookId);
}

/** Vorbedingung des Knopfs: läuft für das Buch schon der Lauf eines anderen Users
 *  (Nachtlauf als Owner, ein anderer Lektor) → 409. Den eigenen Lauf findet die
 *  Dedup von startBookJob und hängt sich an. */
function summariesRunningPrecheck(bookId, userEmail) {
  const id = activeSummariesJobId(bookId);
  if (!id) return null;
  return jobs.get(id)?.userEmail === (userEmail || null) ? null : { status: 409, error_code: 'SUMMARIES_RUNNING' };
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
  let enqueued = 0, current = 0, running = 0, noAi = 0;
  for (const { id: bookId } of books) {
    const owner = getOwnerEmail(bookId);
    if (!owner) continue;
    // Ohne KI-Zugang des Besitzers scheiterte der Lauf nachts, ohne dass es jemand sieht.
    if (!aiConfigured({ userEmail: owner })) { noAi++; continue; }
    if (activeSummariesJobId(bookId)) { running++; continue; }
    if (!summariesDb.listSummaryCandidates(bookId).length) { current++; continue; }
    const jobId = createJob('page-summaries', bookId, owner, 'job.label.pageSummaries', null, String(bookId));
    enqueueJob(jobId, () => runPageSummariesJob(jobId, bookId, owner));
    enqueued++;
  }
  logger.info(`Inhaltsangaben (Cron): ${enqueued} Buch/Bücher eingereiht, ${current} aktuell, ${running} laufen bereits, ${noAi} ohne KI-Zugang übersprungen.`);
  return { enqueued, current, running, noAi };
}

pageSummariesRouter.post('/page-summaries', jsonBody, (req, res) => startBookJob(req, res, {
  type: 'page-summaries', minRole: 'lektor', label: 'job.label.pageSummaries',
  precheck: summariesRunningPrecheck,
  run: (jobId, { bookId, userEmail }) => runPageSummariesJob(jobId, bookId, userEmail, { manual: true }),
}));

module.exports = {
  pageSummariesRouter, runPageSummariesJob, summarizeAllBooks,
  activeSummariesJobId, summariesRunningPrecheck,
  batchSections, parseAngaben, textSig,
};
