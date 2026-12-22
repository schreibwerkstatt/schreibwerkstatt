'use strict';
// Lauf-Historien der Plot-KI (Konsistenzprüfung, Brainstorm) — gemountet von
// routes/plot.js unter /plot. Pro (Buch, User); Insert geschieht beim
// Job-Complete in routes/jobs/plot.js, hier nur Lesen + Löschen.

const express = require('express');
const plotDb = require('../db/plot');
const { _loadOwned, _requireBook } = require('./plot-helpers');

const router = express.Router();

// ── Konsistenz-Prüfungs-Historie ────────────────────────────────────────────
// Persistierte Plot-Consistency-Läufe pro (Buch, User), damit der User frühere
// Prüfungen später nochmal ansehen kann. Insert geschieht beim Job-Complete in
// routes/jobs/plot.js. Hier nur Lesen + Löschen.
router.get('/consistency-runs', (req, res) => {
  const ctx = _requireBook(req, res);
  if (!ctx) return;
  res.json(plotDb.listPlotConsistencyRuns(ctx.bookId, ctx.userEmail));
});

router.get('/consistency-runs/:id', (req, res) => {
  const run = _loadOwned(req, res, plotDb.getPlotConsistencyRun, 'RUN_NOT_FOUND');
  if (!run) return;
  res.json(run);
});

router.delete('/consistency-runs/:id', (req, res) => {
  const run = _loadOwned(req, res, plotDb.getPlotConsistencyRun, 'RUN_NOT_FOUND');
  if (!run) return;
  plotDb.deletePlotConsistencyRun(run.id, run.user_email);
  res.json({ ok: true });
});

// ── Brainstorm-Lauf-Historie ─────────────────────────────────────────────────
// Persistierte Plot-Brainstorm-Läufe pro (Buch, User), zusätzlich pro Akt/Strang.
// Insert geschieht beim Job-Complete in routes/jobs/plot.js. Hier nur Lesen +
// Löschen. Liste mit act_name/thread_name (JOIN, nullbar bei gelöschtem Akt/Strang).
router.get('/brainstorm-runs', (req, res) => {
  const ctx = _requireBook(req, res);
  if (!ctx) return;
  res.json(plotDb.listPlotBrainstormRuns(ctx.bookId, ctx.userEmail));
});

router.get('/brainstorm-runs/:id', (req, res) => {
  const run = _loadOwned(req, res, plotDb.getPlotBrainstormRun, 'RUN_NOT_FOUND');
  if (!run) return;
  res.json(run);
});

router.delete('/brainstorm-runs/:id', (req, res) => {
  const run = _loadOwned(req, res, plotDb.getPlotBrainstormRun, 'RUN_NOT_FOUND');
  if (!run) return;
  plotDb.deletePlotBrainstormRun(run.id, run.user_email);
  res.json({ ok: true });
});

module.exports = router;
