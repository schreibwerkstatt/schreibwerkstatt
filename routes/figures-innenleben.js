'use strict';
// Leseweg des Innenlebens: GET /figures/:book_id/innenleben (Job `figur-innenleben`).
// Eigener Router neben routes/figures.js: gehört nicht in den heissen Katalog-Fetch.
// Schlüssel nach aussen ist die Katalog-Kennung `fig_id`.

const express = require('express');
const { listFigureInner, getFigureInnerScan } = require('../db/figure-inner');
const contentStore = require('../lib/content-store');
const { aclParamGuard, sessionEmail } = require('../lib/acl');
const { bookParamHandler } = require('../lib/log-context');

const router = express.Router();

router.param('book_id', aclParamGuard('viewer'));
router.param('book_id', bookParamHandler);

router.get('/:book_id/innenleben', (req, res) => {
  const email = sessionEmail(req);
  const scan = getFigureInnerScan(req.bookId, email);
  const figuren = {};
  for (const { fig_id, ...rest } of listFigureInner(req.bookId, email).values()) figuren[fig_id] = rest;
  res.json({
    figuren,
    scan: scan && {
      ...scan,
      veraltet: contentStore.pagesChangedSince(req.bookId, { since: scan.scanned_at, sinceId: Number.MAX_SAFE_INTEGER }, 1).length > 0,
    },
  });
});

module.exports = router;
