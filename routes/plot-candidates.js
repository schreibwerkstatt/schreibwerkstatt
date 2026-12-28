'use strict';
// «Wahrscheinlichste Stellen» zu einem Beat ohne Beleg — gemountet von
// routes/plot.js unter /plot. Live gesucht beim Klick aufs rote Badge, nichts
// wird gespeichert (lib/beat-search.js#beatCandidates).

const express = require('express');
const plotDb = require('../db/plot');
const embed = require('../lib/embed');
const retrieval = require('../lib/semantic-retrieval');
const logger = require('../logger');
const { beatCandidates } = require('../lib/beat-search');
const { _loadOwned } = require('./plot-helpers');

const router = express.Router();

// `available: false` = ohne semantische Suche bzw. fertigen Index gibt es keine
// Kandidaten — das ist etwas anderes als «gesucht und nichts gefunden».
router.get('/beats/:id/candidates', async (req, res) => {
  const meta = _loadOwned(req, res, plotDb.getBeatMeta, 'BEAT_NOT_FOUND');
  if (!meta) return;
  if (!embed.isEnabled() || !retrieval.indexReady(meta.book_id)) return res.json({ candidates: [], available: false });
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableFinished) ac.abort(); });
  const t0 = performance.now();
  try {
    const beat = plotDb.listBeatsForAnchor(meta.book_id, meta.user_email).find(b => b.id === meta.id);
    const candidates = beat ? await beatCandidates(meta.book_id, beat, { userEmail: meta.user_email, signal: ac.signal }) : [];
    logger.info(`[plot] Wahrscheinlichste Stellen Beat ${meta.id}: ${candidates.length} in ${Math.round(performance.now() - t0)} ms`);
    res.json({ candidates, available: true });
  } catch (e) {
    if (e.name === 'AbortError' || ac.signal.aborted) return;
    logger.warn(`[plot] Wahrscheinlichste Stellen Beat ${meta.id} fehlgeschlagen: ${e.message}`);
    res.status(503).json({ error_code: 'EMBED_UNAVAILABLE' });
  }
});

module.exports = router;
