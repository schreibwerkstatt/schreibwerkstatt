'use strict';
// «Plan gegen Text»: der Haken «so gewollt» an einer Prüfung — gemountet von
// routes/plot.js unter /plot. Die Prüfungen selbst kommen mit dem Board
// (GET /plot, Feld `abgleich` je Beat), geschrieben werden sie vom Job
// routes/jobs/plot-abgleich.js.

const express = require('express');
const plotDb = require('../db/plot');
const { _loadOwned, _parseFlag } = require('./plot-helpers');

const router = express.Router();

router.patch('/beats/:id/abgleich', express.json(), (req, res) => {
  const beat = _loadOwned(req, res, plotDb.getBeatMeta, 'BEAT_NOT_FOUND');
  if (!beat) return;
  const gewollt = _parseFlag(req.body?.gewollt);
  if (gewollt === undefined) return res.status(400).json({ error_code: 'INVALID_FLAG' });
  if (!plotDb.setAbgleichGewollt(beat.id, gewollt)) return res.status(404).json({ error_code: 'ABGLEICH_NOT_FOUND' });
  res.json({ ok: true, gewollt: !!gewollt });
});

module.exports = router;
