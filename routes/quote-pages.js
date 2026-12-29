'use strict';
const express = require('express');
const { aclParamGuard } = require('../lib/acl');
const { bookParamHandler } = require('../lib/log-context');
const { locateQuotes } = require('../lib/quote-pages');

// Abschnitt je Zitat (lib/quote-pages.js). POST, weil die Zitate im Body stehen; rein
// lesend und darum ab viewer, wie das Erzählprofil.
const router = express.Router();
router.param('book_id', aclParamGuard('viewer'));
router.param('book_id', bookParamHandler);

const MAX_QUOTES = 400;
const MAX_LEN = 1500;

router.post('/:book_id', express.json({ limit: '1mb' }), async (req, res) => {
  const list = req.body?.quotes;
  if (!Array.isArray(list) || list.length > MAX_QUOTES) return res.status(400).json({ error_code: 'INVALID_BODY' });
  const quotes = list.map(q => ({
    zitat: typeof q?.zitat === 'string' ? q.zitat.slice(0, MAX_LEN) : '',
    chapter_id: Number.isInteger(q?.chapter_id) ? q.chapter_id : null,
  }));
  res.json({ pages: await locateQuotes(req.bookId, quotes) });
});

module.exports = router;
