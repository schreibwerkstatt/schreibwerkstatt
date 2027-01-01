'use strict';
// Wortschatz-Analyse (quantitative Stilistik pro Buch). Liest den Buchtext in
// Leserichtung, rechnet die längenrobusten Diversitätsmasse, die Lieblingswort-
// und die Wendungs-Rangliste und legt alles als abgeleiteten Index ab
// (book_lexicon / lexicon_terms / lexicon_ngrams, Full-Replace pro Scan).
//
// KEIN callAI. Der Job steht trotzdem in der Job-Queue, weil er Minuten laufen
// kann und abbrechbar sein muss — dasselbe Muster wie motif-scan und beat-anchor.
// Rein rückwärtsgewandt: schreibt nie in den Buchtext.
//
// Warum überhaupt ein buchweiter Pass und nicht ein Aggregat über `page_stats`:
// MATTR, MTLD und Heaps β sind Fenster- bzw. Präfix-Masse über die Token-Sequenz.
// Ein 1000-Token-Fenster liegt regelmässig quer über eine Seitengrenze; aus
// Pro-Seiten-Zahlen ist keines davon rekonstruierbar.

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob,
  createJob, enqueueJob, findActiveJobId, jsonBody, startBookJob, jobAbortSignal } = require('./shared');
const contentStore = require('../../lib/content-store');
const lexiconDb = require('../../db/lexicon');
const { LEXICON_VERSION, MATTR_WINDOW } = require('../../lib/lexicon');
// Signatur + Eingaben teilen Job, Cron und Lesepfad (GET /lexicon → `outdated`).
const {
  computeContentSig, computeInputSig, scanInputs, isUnchanged,
} = require('../../lib/lexicon-scan-inputs');
const logger = require('../../logger');
const { throwIfAborted } = require('../../lib/abort.js');
const { runTask } = require('../../lib/worker-task');

const lexiconScanRouter = express.Router();

// Nach jedem Yield-Punkt prüfen, ob der User abgebrochen hat.
const _checkAbort = (signal) => throwIfAborted(signal, 'Abgebrochen');

async function runLexiconScanJob(jobId, bookId, userEmail, opts = {}) {
  const log = makeJobLogger('lexicon-scan', userEmail, bookId, jobId);
  const signal = jobAbortSignal(jobId);
  const ctx = { userEmail };
  try {
    updateJob(jobId, { statusText: 'job.phase.lexiconPages' });
    const tree = await contentStore.bookTree(bookId, ctx);
    const flat = contentStore.flattenTree(tree);
    if (!flat.length) {
      // Kein Text → alte Analyse räumen und ehrlich leer melden, statt die
      // Zahlen des letzten Stands stehen zu lassen.
      lexiconDb.replaceBookLexicon(bookId, {
        stats: { version: LEXICON_VERSION, language: lexiconDb.bookLanguage(bookId), pages: 0, segments: 0, tokens: 0, types: 0, hapax: 0, hapax_listed: 0 },
        terms: [], phrases: [],
      });
      completeJob(jobId, { tokens: 0, types: 0, terms: 0, phrases: 0, skipped: false }, null, '0 Seiten');
      return;
    }

    const { metas, sig, names, language, inputSig } = scanInputs(bookId, flat);
    if (!opts.force && isUnchanged(bookId, inputSig)) {
      log.info(`Wortschatz-Scan übersprungen (unverändert, sig ${inputSig.slice(0, 8)}).`);
      completeJob(jobId, { skipped: true }, null, 'unverändert');
      return;
    }

    updateJob(jobId, { statusText: 'job.phase.lexiconLoad', statusParams: { count: metas.length } });
    // Neben dem Server (lib/lexicon/scan-book.js): Zählung und Wendungen eines grossen
    // Buchs sind mehrere Sekunden am Stück, und auch der Text wird erst dort gelesen.
    const { reference, ...result } = await runTask('analyzeLexicon', [
      metas.map(m => ({ id: m.id, chapterId: m.chapterId })),
      { bookId, userEmail, language, nameStopwords: names.stopwords, figures: names.figures },
    ], { signal, onProgress: () => updateJob(jobId, { statusText: 'job.phase.lexiconMeasure' }) });
    _checkAbort(signal);

    result.stats.content_sig = sig;
    result.stats.input_sig = inputSig;
    lexiconDb.replaceBookLexicon(bookId, result);
    // Jüngste Tageszeile des Verlaufs auf den frischen Stand ziehen — nach dem
    // Nachtlauf ist das der Vortag (db/lexicon.js#stampLexiconLatest).
    lexiconDb.stampLexiconLatest(bookId, MATTR_WINDOW);

    const s = result.stats;
    const byKind = { freq: 0, key: 0, hapax: 0 };
    for (const t of result.terms) byKind[t.kind || 'freq']++;
    log.info(`Wortschatz (${language}): ${s.tokens} Token, ${s.types} Types, MATTR ${s.mattr} (Fenster ${s.mattr_window}), `
      + `MTLD ${s.mtld}, Yule K ${s.yule_k}, β ${s.heaps_beta}, Dichte ${s.lex_density}, `
      + `${byKind.freq} Terme + ${byKind.key} auffällige + ${byKind.hapax}/${s.hapax_listed} Einmalwörter, `
      + `${result.phrases.length} Wendungen, ${result.chapters.length} Kapitel, `
      + `Idiolekt ${result.idiolect.length} Figur(en) (Abdeckung ${s.idiolect_coverage})`
      + (reference
        ? `, Referenz aus ${reference.books} Buch/Büchern (Fehl-Schranke ${reference.absentBound})`
        : ', ohne Referenzkorpus'));

    completeJob(jobId, {
      skipped: false,
      tokens: s.tokens, types: s.types,
      terms: byKind.freq + byKind.key, hapax: byKind.hapax, phrases: result.phrases.length,
      hasReference: !!reference,
    }, null, `${s.types} Wortformen, ${result.phrases.length} Wendungen`);
  } catch (e) {
    if (e.name !== 'AbortError') log.error(`Wortschatz-Scan Fehler: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

// Nacht-Cron: hält die Analyse aller Bücher frisch. Buch-skopiert (nicht pro User —
// der Wortschatz ist eine Eigenschaft des Textes), der Job läuft unter dem Besitzer.
// Unveränderte Bücher fallen schon hier heraus, nicht erst im Job: ein Job je
// Buch und Nacht schrieb sonst job_runs-, Nutzungs- und Ledger-Zeilen ohne
// Arbeit (Prod: 264 von 376 Nachtläufen unverändert) und liess ein ruhendes
// Konto in den Auswertungen aktiv aussehen. Der Job prüft dieselbe Signatur
// trotzdem — er wird auch manuell und von anderen Wegen gestartet.
async function scanAllBooks() {
  const { getOwnerEmail } = require('../../db/book-access');
  let enqueued = 0, running = 0, unchanged = 0;
  for (const bookId of lexiconDb.listScanScopes()) {
    const owner = getOwnerEmail(bookId) || 'system';
    if (findActiveJobId('lexicon-scan', bookId, owner)) { running++; continue; }
    try {
      const flat = contentStore.flattenTree(await contentStore.bookTree(bookId, { userEmail: owner }));
      if (flat.length && isUnchanged(bookId, scanInputs(bookId, flat).inputSig)) { unchanged++; continue; }
    } catch (e) {
      // Vorprüfung gescheitert → im Zweifel scannen; der Job meldet den Fehler selbst.
      logger.warn(`Wortschatz-Scan (Cron): Vorprüfung Buch ${bookId} gescheitert: ${e.message}`);
    }
    const jobId = createJob('lexicon-scan', bookId, owner, 'job.label.lexiconScan', null, bookId);
    enqueueJob(jobId, () => runLexiconScanJob(jobId, bookId, owner));
    enqueued++;
  }
  logger.info(`Wortschatz-Scan (Cron): ${enqueued} Buch/Bücher eingereiht, ${unchanged} unverändert, ${running} laufen bereits.`);
  return { enqueued, skipped: running + unchanged, unchanged, running };
}

lexiconScanRouter.post('/lexicon-scan', jsonBody, (req, res) => startBookJob(req, res, {
  type: 'lexicon-scan', minRole: 'lektor', label: 'job.label.lexiconScan',
  // Manuell ausgelöst heisst: der Autor will jetzt eine Zahl sehen — Delta-Skip
  // wird übersprungen, sonst quittiert der Knopf mit „unverändert" und nichts passiert.
  run: (jobId, { bookId, userEmail }) => runLexiconScanJob(jobId, bookId, userEmail, { force: true }),
}));

module.exports = {
  lexiconScanRouter, runLexiconScanJob, scanAllBooks,
  computeContentSig, computeInputSig,
};
