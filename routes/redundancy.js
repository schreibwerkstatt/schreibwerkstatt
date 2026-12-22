'use strict';
const express = require('express');
const { aclParamGuard, sessionEmail } = require('../lib/acl');
const redundancyDb = require('../db/redundancy');
const embed = require('../lib/embed');
const { isRunStale } = require('../lib/redundancy-staleness');
const { toIntId } = require('../lib/validate');
const logger = require('../logger');
const learningDb = require('../db/semantic-learning');
const { validMetadata, sanitizeFeatures, currentModelKey } = require('../lib/semantic-learning/shared');
const { scheduleSemanticLearning } = require('./jobs/semantic-learning');
const { decorateRedundancyPairs } = require('../lib/semantic-learning/redundancy');
const { redundancyPageOrder } = require('../lib/redundancy-order');
const { currentRunView } = require('../lib/redundancy-view');

function _recordFeedback(bookId, userEmail, meta, label, origin) {
  // Historische Treffer dürfen weiterhin ignoriert werden, erzeugen aber kein
  // Training und keine Modellzeilen für einen beliebigen Client-Schlüssel.
  if (meta.modelKey !== currentModelKey()) return false;
  learningDb.recordFeedback({
    userEmail, bookId, task: 'redundancy', modelKey: meta.modelKey,
    queryHash: meta.queryHash, targetHash: meta.targetHash, label, origin,
    features: sanitizeFeatures(meta.features),
  });
  scheduleSemanticLearning(userEmail, meta.modelKey, bookId);
  return true;
}
function _validFeedback(meta) {
  return !meta || (validMetadata(meta) && meta.task === 'redundancy');
}
function _samePair(pair, aId, bId) {
  const a = Math.min(Number(aId), Number(bId));
  const b = Math.max(Number(aId), Number(bId));
  return Math.min(Number(pair.a_id), Number(pair.b_id)) === a
    && Math.max(Number(pair.a_id), Number(pair.b_id)) === b;
}

// Sichtbare und vom Lernmodell ausgeblendete Paare eines Laufs: beide lassen
// sich ignorieren und bewerten.
function _runPairs(run, kind) {
  const src = kind === 'page' ? run : run?.figures;
  return [...(src?.pairs || []), ...(src?.hiddenPairs || [])];
}

// Für alte Clients ohne Feedback-Body: die Paar-Metadaten aus dem gespeicherten
// Lauf wiederfinden, statt das Negativlabel nach einer Rücknahme stehen zu lassen.
async function _pairFeedback(bookId, userEmail, kind, aId, bId) {
  const run = redundancyDb.getLastRun(bookId, userEmail);
  const pairs = _runPairs(run, kind);
  if (!pairs.length) return null;
  const order = kind === 'page' ? await redundancyPageOrder(bookId, userEmail) : null;
  const decorated = decorateRedundancyPairs(pairs, { kind, bookId, userEmail, order, rank: false });
  return decorated.find(p => _samePair(p, aId, bId))?.feedback || null;
}

// Redundanz-Radar (docs/redundanz.md): letztes Ergebnis lesen + Paare
// ignorieren. Gerechnet wird ausschliesslich im Job (routes/jobs/redundancy.js);
// hier liegt nur der persistierte Stand des Users. Mindestrolle wie beim Job.
const router = express.Router();
router.param('book_id', aclParamGuard('lektor'));

// Letzter Lauf (oder null) + Zahl der ignorierten Paare. Was seit dem Lauf
// nicht mehr gilt (ignoriert, Abschnitt nicht mehr im Buch, Figur weg), filtert
// lib/redundancy-view.js heraus — derselbe Filter wie list_redundancies.
router.get('/:book_id', async (req, res) => {
  const email = sessionEmail(req);
  const stored = redundancyDb.getLastRun(req.bookId, email);
  const { run: result, order } = await currentRunView(req.bookId, email, stored);
  if (result) {
    // Dieselbe Buchreihenfolge wie Ignorieren und Backfill: sonst bekommen Läufe
    // ohne gespeicherte Metadaten hier id-, dort pos-basierte Paar-Identitäten.
    const page = { kind: 'page', bookId: req.bookId, userEmail: email, order };
    const figure = { kind: 'figure', bookId: req.bookId, userEmail: email };
    result.pairs = decorateRedundancyPairs(result.pairs || [], page);
    result.hiddenPairs = decorateRedundancyPairs(result.hiddenPairs || [], { ...page, rank: false });
    if (result.figures) {
      result.figures.pairs = decorateRedundancyPairs(result.figures.pairs || [], figure);
      result.figures.hiddenPairs = decorateRedundancyPairs(result.figures.hiddenPairs || [], { ...figure, rank: false });
    }
  }
  const model = embed.isEnabled() ? embed.getConfig().model : null;
  res.json({
    result,
    changedSinceRun: await isRunStale(req.bookId, email, stored, model),
    dismissedCount: redundancyDb.countDismissals(req.bookId, email),
  });
});

// Paar ignorieren: { kind: 'page'|'figure', a_id, b_id }.
router.post('/:book_id/dismissals', express.json(), (req, res) => {
  const { kind, a_id, b_id, feedback } = req.body || {};
  const email = sessionEmail(req);
  if (!_validFeedback(feedback)) return res.status(400).json({ error_code: 'INVALID_FEEDBACK' });
  if (!redundancyDb.addDismissal(req.bookId, email, kind, a_id, b_id)) {
    return res.status(400).json({ error_code: 'INVALID_PAIR' });
  }
  if (feedback) _recordFeedback(req.bookId, email, feedback, -1, 'dismissal');
  logger.info(`Redundanz-Paar ignoriert: ${kind} ${toIntId(a_id)}/${toIntId(b_id)}.`);
  res.json({ ok: true, dismissedCount: redundancyDb.countDismissals(req.bookId, email) });
});

// Ein Paar wieder anzeigen. Nur ein dabei aus einem Dismissal entstandenes
// Negativlabel wird entfernt; positive und explizite Bewertungen bleiben.
router.delete('/:book_id/dismissals/:kind/:a_id/:b_id', express.json(), async (req, res) => {
  const email = sessionEmail(req);
  const { feedback } = req.body || {};
  if (!_validFeedback(feedback)) return res.status(400).json({ error_code: 'INVALID_FEEDBACK' });
  const meta = feedback || await _pairFeedback(req.bookId, email, req.params.kind, req.params.a_id, req.params.b_id);
  const n = redundancyDb.removeDismissal(req.bookId, email, req.params.kind, req.params.a_id, req.params.b_id);
  if (n && meta) {
    learningDb.deleteFeedback({
      userEmail: email, bookId: req.bookId, task: 'redundancy', modelKey: meta.modelKey,
      queryHash: meta.queryHash, targetHash: meta.targetHash, origin: 'dismissal',
    });
    if (meta.modelKey === currentModelKey()) scheduleSemanticLearning(email, meta.modelKey, req.bookId);
  }
  if (n) logger.info(`Redundanz-Paar wieder angezeigt: ${req.params.kind} ${toIntId(req.params.a_id)}/${toIntId(req.params.b_id)}.`);
  res.json({ ok: true, dismissedCount: redundancyDb.countDismissals(req.bookId, email) });
});

// Alle ignorierten Paare wieder anzeigen. Positive und explizite Labels sind
// keine Dismissals und bleiben erhalten.
router.delete('/:book_id/dismissals', (req, res) => {
  const email = sessionEmail(req);
  const n = redundancyDb.clearDismissals(req.bookId, email);
  if (n) {
    learningDb.clearFeedbackForBookTask(email, req.bookId, 'redundancy', { origin: 'dismissal' });
    scheduleSemanticLearning(email, currentModelKey(), req.bookId);
  }
  logger.info(`Redundanz: alle ignorierten Paare wieder angezeigt (${n}).`);
  res.json({ ok: true, dismissedCount: 0 });
});

module.exports = router;
