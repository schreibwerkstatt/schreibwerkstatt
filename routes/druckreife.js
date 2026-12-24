'use strict';
// Druckreife-Check (Karte «Druckreife», Streifen in PDF/EPUB/Word/Einreichungen):
// was am Buch vor Export oder Einreichung noch offen ist. Deterministisch, kein
// KI-Call, darum kein Job. Ab viewer: wer exportieren darf, darf sehen, was
// offen ist. Doku: docs/druckreife.md, Logik: lib/druckreife.js.
const express = require('express');
const { aclParamGuard, sessionEmail } = require('../lib/acl');
const { bookParamHandler } = require('../lib/log-context');
const { computeDruckreife, DRUCKREIFE_TARGETS } = require('../lib/druckreife');
const logger = require('../logger');

const router = express.Router();
router.param('book_id', bookParamHandler);

router.get('/:book_id', aclParamGuard('viewer'), async (req, res) => {
  const t0 = Date.now();
  // Prüfziel: ?target=submission blendet Cover/ISBN/Schlagwörter aus und prüft
  // stattdessen Kontaktdaten, Exposé, Zielgruppe, Vergleichstitel.
  const target = req.query.target ?? 'export';
  if (!DRUCKREIFE_TARGETS.includes(target)) {
    return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'target', allowed: DRUCKREIFE_TARGETS.join(', ') } });
  }
  try {
    const result = await computeDruckreife(req.bookId, {
      userEmail: sessionEmail(req), role: req.bookRole, ctx: req, target,
    });
    logger.info(`Druckreife (${target}): ${result.scope.pages} Abschnitte, ${result.counts.block} blockierend, ${result.counts.hint} Hinweise${result.scanCached ? ', Textscan aus Cache' : ''} (${Date.now() - t0} ms)`);
    res.json(result);
  } catch (e) {
    logger.error(`Druckreife fehlgeschlagen: ${e.message}`);
    res.status(500).json({ error_code: 'DRUCKREIFE_FAILED' });
  }
});

module.exports = router;
