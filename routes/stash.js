'use strict';
// Ablage (Leiste «Ablage» neben Notebook-Editor und Bucheditor): Passagen, die
// aus dem Text genommen und für später aufgehoben werden. Reiner DB-Pfad, kein
// KI-Call. ACL buch-scoped: viewer lesen, editor schreiben. Doku: docs/ablage.md.
//
// Reihenfolge im Editor: erst hier ablegen, dann im Text entfernen — scheitert
// der POST, bleibt der Text stehen. Das HTML läuft durch denselben Sanitizer wie
// ein Abschnitts-Save (cleanPageHtml); `data-bid` fällt weg, weil der Editor
// beim Wiedereinfügen neue Block-IDs vergibt (zwei Blöcke mit derselben ID
// verlören im Block-Merge still Text).
const express = require('express');
const { aclParamGuard, sessionEmail } = require('../lib/acl');
const { bookParamHandler } = require('../lib/log-context');
const { toIntId } = require('../lib/validate');
const { cleanPageHtml } = require('../lib/html-clean');
const stash = require('../db/book-stash');
const logger = require('../logger');

const router = express.Router();
// Grenze des Bodys: Passage plus JSON-Hülle; die fachliche Grenze ist STASH_MAX_HTML.
const jsonBody = express.json({ limit: '1mb' });
router.param('book_id', bookParamHandler);

const BID_ATTR_RE = /\sdata-bid="[^"]*"/g;
// Inhalt ohne Text: nur Struktur, die selbst etwas zeigt, zählt als Passage.
const _VISIBLE_LEAF_RE = /<(img|hr|table|pre|figure)\b/i;

/** Rohes Passage-HTML → gespeicherte Form, oder `{ error_code }`. */
function normalizePassage(raw) {
  if (typeof raw !== 'string') return { error_code: 'INVALID_VALUE' };
  const html = String(cleanPageHtml(raw) || '').replace(BID_ATTR_RE, '');
  const text = html.replace(/<[^>]*>/g, '').replace(/&nbsp;|\s/g, '');
  if (!text && !_VISIBLE_LEAF_RE.test(html)) return { error_code: 'STASH_EMPTY' };
  if (html.length > stash.STASH_MAX_HTML) return { error_code: 'STASH_TOO_LARGE', params: { max: stash.STASH_MAX_HTML } };
  return { html };
}

router.get('/:book_id', aclParamGuard('viewer'), (req, res) => {
  res.json({ entries: stash.listStash(req.bookId) });
});

router.post('/:book_id', aclParamGuard('editor'), jsonBody, (req, res) => {
  const { html, error_code, params } = normalizePassage(req.body?.html);
  if (error_code) {
    const status = error_code === 'STASH_TOO_LARGE' ? 413 : 400;
    return res.status(status).json({ error_code, ...(params ? { params } : {}) });
  }
  const pageId = req.body?.page_id == null ? null : toIntId(req.body.page_id);
  const row = stash.createStashEntry(req.bookId, { pageId, userEmail: sessionEmail(req), html });
  logger.info(`Ablage: Passage ${row.id} abgelegt (Abschnitt ${row.page_id ?? '-'}, ${html.length} Zeichen HTML).`);
  res.status(201).json(row);
});

router.delete('/:book_id/:id', aclParamGuard('editor'), (req, res) => {
  const id = toIntId(req.params.id);
  if (!id || !stash.deleteStashEntry(req.bookId, id)) return res.status(404).json({ error_code: 'STASH_NOT_FOUND' });
  logger.info(`Ablage: Passage ${id} gelöscht.`);
  res.json({ ok: true });
});

module.exports = router;
module.exports._normalizePassage = normalizePassage;
