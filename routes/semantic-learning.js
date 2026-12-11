'use strict';
// Nutzerfeedback für alle semantischen Lernaufgaben + Lernstand des eigenen
// Kontos. Buch-ACL wie bei den sichtbaren Treffern; Modelle bleiben privat.

const express = require('express');
const { guardBook, sessionEmail } = require('../lib/acl');
const { toIntId } = require('../lib/validate');
const { setContext } = require('../lib/log-context');
const learningDb = require('../db/semantic-learning');
const { validMetadata, sanitizeFeatures, currentModelKey, TASKS } = require('../lib/semantic-learning/shared');
const { MIN_LABELS, MIN_PER_CLASS, MIN_PRECISION, MIN_QUERIES } = require('../lib/semantic-learning/train');
const { scheduleSemanticLearning } = require('./jobs/semantic-learning');

const router = express.Router();

function _read(req, res) {
  const bookId = toIntId(req.body?.book_id);
  if (!bookId) { res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' }); return null; }
  if (!guardBook(req, res, bookId, 'viewer')) return null;
  setContext({ book: bookId });
  const meta = req.body?.feedback;
  if (!validMetadata(meta)) { res.status(400).json({ error_code: 'INVALID_FEEDBACK' }); return null; }
  return { bookId, userEmail: sessionEmail(req), meta };
}

router.put('/', express.json(), (req, res) => {
  const ctx = _read(req, res);
  if (!ctx) return;
  const label = Number(req.body?.label);
  if (![1, -1].includes(label)) return res.status(400).json({ error_code: 'INVALID_LABEL' });
  const { bookId, userEmail, meta } = ctx;
  if (meta.modelKey !== currentModelKey()) return res.status(400).json({ error_code: 'INVALID_FEEDBACK' });
  const origin = req.body?.origin || 'explicit';
  if (!['explicit', 'merge'].includes(origin) || (origin === 'merge' && (meta.task !== 'redundancy' || label !== 1))) {
    return res.status(400).json({ error_code: 'INVALID_FEEDBACK_ORIGIN' });
  }
  learningDb.recordFeedback({
    userEmail, bookId, task: meta.task, modelKey: meta.modelKey,
    queryHash: meta.queryHash, targetHash: meta.targetHash, label, origin,
    features: sanitizeFeatures(meta.features),
  });
  scheduleSemanticLearning(userEmail, meta.modelKey, bookId);
  res.json({ ok: true, label });
});

router.delete('/', express.json(), (req, res) => {
  const ctx = _read(req, res);
  if (!ctx) return;
  const { bookId, userEmail, meta } = ctx;
  learningDb.deleteFeedback({
    userEmail, bookId, task: meta.task, modelKey: meta.modelKey,
    queryHash: meta.queryHash, targetHash: meta.targetHash,
  });
  if (meta.modelKey === currentModelKey()) scheduleSemanticLearning(userEmail, meta.modelKey, bookId);
  res.json({ ok: true, label: 0 });
});

router.get('/status', (req, res) => {
  const userEmail = sessionEmail(req);
  if (!userEmail) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  const modelKey = currentModelKey();
  const byTask = new Map(learningDb.learningStatus(userEmail, modelKey).map(r => [r.task, r]));
  res.json({
    modelKey,
    requirements: { minLabels: MIN_LABELS, minPerClass: MIN_PER_CLASS, minPrecision: MIN_PRECISION, minQueries: MIN_QUERIES },
    tasks: TASKS.map(task => byTask.get(task) || {
      task, labels: 0, positives: 0, negatives: 0, active: false, threshold: null, metrics: null, trainedAt: null,
    }),
  });
});

module.exports = router;
