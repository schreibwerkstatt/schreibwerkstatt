'use strict';
// Training der kontobezogenen semantischen Kalibrierungsmodelle. Kein Chat-Call:
// kleine logistische Regression über gespeicherte Nutzerlabels und numerische
// Retrieval-Features. Feedback wird gebündelt nach kurzer Ruhezeit trainiert.

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob, createJob, enqueueJob,
  findActiveJobId, jsonBody, startBookJob, jobAbortControllers,
} = require('./shared');
const learningDb = require('../../db/semantic-learning');
const { TASKS, currentModelKey } = require('../../lib/semantic-learning/shared');
const { trainSemanticModel } = require('../../lib/semantic-learning/train');
const { clearLearningCache } = require('../../lib/semantic-learning/runtime');
const redundancyDb = require('../../db/redundancy');
const { decorateRedundancyPairs } = require('../../lib/semantic-learning/redundancy');
const { redundancyPageOrder } = require('../../lib/redundancy-order');
const { isShuttingDown } = require('../../lib/shutdown');
const { runAsAutoJob } = require('../../lib/job-trigger');
const logger = require('../../logger');

async function _backfillRedundancyDismissals(bookId, userEmail, modelKey) {
  if (!bookId || modelKey !== currentModelKey()) return 0;
  const dismissed = redundancyDb.dismissalSets(bookId, userEmail);
  const run = redundancyDb.getLastRun(bookId, userEmail);
  if (!run) return 0;
  const order = await redundancyPageOrder(bookId, userEmail);
  let imported = 0;
  for (const kind of ['page', 'figure']) {
    const src = kind === 'page' ? run : run.figures;
    const pairs = [...(src?.pairs || []), ...(src?.hiddenPairs || [])];
    // Den ganzen Lauf gemeinsam dekorieren: Rang, Kandidatenzahl, Abstände und
    // gespeicherte Scan-Metadaten bleiben dadurch mit der Inferenz identisch.
    const decorated = decorateRedundancyPairs(pairs, {
      kind, bookId, userEmail, order: kind === 'page' ? order : null, rank: false,
    });
    for (const pair of decorated) {
      const a = Math.min(Number(pair.a_id), Number(pair.b_id));
      const b = Math.max(Number(pair.a_id), Number(pair.b_id));
      if (!dismissed[kind].has(`${a}:${b}`)) continue;
      const meta = pair.feedback;
      // Gespeicherte Scan-Metadaten einer anderen Modellversion tragen Features
      // auf deren Score-Skala — die Routen lehnen sie ab, der Backfill auch.
      if (!meta || meta.modelKey !== modelKey) continue;
      const existing = learningDb.feedbackLabelMap(userEmail, 'redundancy', modelKey, [meta], bookId);
      if (existing.has(`${meta.queryHash}:${meta.targetHash}`)) continue;
      learningDb.recordFeedback({
        userEmail, bookId, task: 'redundancy', modelKey,
        queryHash: meta.queryHash, targetHash: meta.targetHash, label: -1,
        origin: 'dismissal', features: meta.features,
      });
      imported++;
    }
  }
  return imported;
}

const semanticLearningRouter = express.Router();
const _timers = new Map();
const TRAIN_DELAY_MS = 12000;

async function runSemanticLearningJob(jobId, bookId, userEmail, modelKey, backfillBookIds = null) {
  const log = makeJobLogger(jobId);
  try {
    const results = [];
    for (let i = 0; i < TASKS.length; i++) {
      const task = TASKS[i];
      updateJob(jobId, { statusText: 'job.phase.semanticLearning', statusParams: { done: i, total: TASKS.length }, progress: Math.round(i / TASKS.length * 90) });
      if (task === 'redundancy') {
        // Der Trainingslauf ist konto-weit; der Dismissal-Backfill braucht aber
        // jedes Buch, aus dem seit dem letzten Lauf Feedback einging.
        for (const id of backfillBookIds || (bookId ? [bookId] : [])) {
          await _backfillRedundancyDismissals(id, userEmail, modelKey);
        }
      }
      const rows = learningDb.listTrainingRows(userEmail, task, modelKey);
      const signal = jobAbortControllers.get(jobId)?.signal;
      // Redundanz hat keine echte Anfrage (eine feste Pseudo-Anfrage je Art):
      // dort ist jedes Paar seine eigene Validierungsgruppe.
      const model = await trainSemanticModel(rows, { signal, groupByQuery: task !== 'redundancy' });
      learningDb.saveModel({ userEmail, task, modelKey, ...model });
      results.push({ task, active: model.active, labels: rows.length, metrics: model.metrics });
    }
    clearLearningCache();
    const active = results.filter(r => r.active).length;
    log.info(`Semantic Learning ${userEmail}/${modelKey}: ${results.length} Aufgaben, ${active} aktiv.`);
    completeJob(jobId, { tasks: results, active });
  } catch (e) {
    log.error(`Semantic-Learning-Fehler: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

function scheduleSemanticLearning(userEmail, modelKey, bookId, delayMs = TRAIN_DELAY_MS) {
  const key = `${userEmail}|${modelKey}`;
  const old = _timers.get(key);
  if (old) clearTimeout(old.timer);
  // Ein Timer bündelt Feedback aus mehreren Büchern: der Trainingslauf ist
  // konto-weit, der Dismissal-Backfill braucht jede Buch-ID.
  const books = old?.books || new Set();
  if (bookId) books.add(bookId);
  const arm = () => {
    const timer = setTimeout(() => {
      // Nach Stopp-Anforderung nichts mehr einreihen: die Queue startet nichts
      // Neues, die job_runs-Zeile bliebe als «queued» zurück.
      if (isShuttingDown()) { _timers.delete(key); return; }
      // Ein aktiver Lauf kann das zwischenzeitlich eingegangene Feedback bereits
      // nicht mehr lesen. Nicht einfach aussteigen: genau einen Folgelauf erneut
      // entprellen, bis der aktive Job abgeschlossen ist.
      if (findActiveJobId('semantic-learning', modelKey, userEmail)) { arm(); return; }
      _timers.delete(key);
      const ids = [...books];
      try {
        // Entprellt nach Treffer-Feedback: Automatik, nicht der Request, der den Timer stellte.
        const jobId = runAsAutoJob(() => createJob('semantic-learning', ids[0] ?? null, userEmail, 'job.label.semanticLearning', null, modelKey));
        enqueueJob(jobId, () => runSemanticLearningJob(jobId, ids[0] ?? null, userEmail, modelKey, ids));
      } catch (e) {
        logger.error(`Semantic-Learning-Einplanung fehlgeschlagen: ${e.message}`, { user: userEmail, book: ids[0] ?? null });
      }
    }, delayMs);
    timer.unref();
    _timers.set(key, { timer, books });
  };
  arm();
}

// Nach einem Neustart ist der Entprell-Timer weg: Konten, deren Modell nicht zum
// gespeicherten Feedback passt, werden einmal neu eingeplant. Ohne Buch-ID —
// Dismissals schreibt die Redundanz-Route ohnehin direkt als Label.
function resumeSemanticLearning() {
  try {
    const modelKey = currentModelKey();
    const users = learningDb.listStaleTrainingAccounts(modelKey);
    for (const userEmail of users) scheduleSemanticLearning(userEmail, modelKey, null);
    if (users.length) logger.info(`[semantic-learning] Startup: ${users.length} Konto/Konten nach Neustart neu eingeplant.`);
    return users.length;
  } catch (e) {
    logger.warn(`[semantic-learning] Startup-Nachholen fehlgeschlagen: ${e.message}`);
    return 0;
  }
}

function _clearSemanticLearningTimers() {
  for (const entry of _timers.values()) clearTimeout(entry.timer);
  _timers.clear();
}

semanticLearningRouter.post('/semantic-learning-train', jsonBody, (req, res) => {
  const modelKey = currentModelKey();
  startBookJob(req, res, {
    type: 'semantic-learning', minRole: 'viewer', label: 'job.label.semanticLearning', dedupId: () => modelKey,
    run: (jobId, { bookId, userEmail }) => runSemanticLearningJob(jobId, bookId, userEmail, modelKey),
  });
});

module.exports = {
  semanticLearningRouter, runSemanticLearningJob, scheduleSemanticLearning, resumeSemanticLearning,
  _clearSemanticLearningTimers, _backfillRedundancyDismissals,
};
