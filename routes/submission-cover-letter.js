'use strict';
// Anschreiben einer Einreichung lesen, speichern, als Word laden. Den Entwurf
// schreibt der Job POST /jobs/cover-letter (routes/jobs/cover-letter.js); hier
// liegt nur der gespeicherte Text. ACL wie die Einreichungen: viewer lesen,
// editor schreiben. Doku: docs/einreichungen.md#anschreiben.
const express = require('express');
const { aclParamGuard, sessionEmail } = require('../lib/acl');
const { bookParamHandler } = require('../lib/log-context');
const { toIntId } = require('../lib/validate');
const { getCoverLetter, setCoverLetter, COVER_LETTER_MAX } = require('../db/submission-cover-letter');
const { getSubmission } = require('../db/book-submissions');
const { getBookSettings } = require('../db/schema');
const { getMeta: getPublication } = require('../db/book-publication');
const contentStore = require('../lib/content-store');
const { slugify } = require('../lib/slug');
const { buildCoverLetterDocx } = require('../lib/cover-letter-docx');
const { bookContact } = require('../lib/book-contact');
const { esmSync } = require('../lib/esm-bridge');

const { contactLines } = esmSync('public/js/shared/author-contact.js');
const logger = require('../logger');

const router = express.Router();
router.param('book_id', bookParamHandler);
const jsonBody = express.json({ limit: '128kb' });

router.get('/:book_id/:id/cover-letter', aclParamGuard('viewer'), (req, res) => {
  const id = toIntId(req.params.id);
  const text = id ? getCoverLetter(req.bookId, id) : null;
  if (text == null) return res.status(404).json({ error_code: 'SUBMISSION_NOT_FOUND' });
  // Unterschrift für «Kopieren» (E-Mail-Text): die Kontaktzeilen des
  // Buch-Owners — der Brief geht in seinem Namen hinaus, gleich wer kopiert.
  const lines = contactLines(bookContact(req.bookId), { fallbackName: getPublication(req.bookId).author_name || '' });
  res.json({ cover_letter: text, signature: lines.join('\n') });
});

// { cover_letter: string } — leer löscht den Brief.
router.put('/:book_id/:id/cover-letter', aclParamGuard('editor'), jsonBody, (req, res) => {
  const id = toIntId(req.params.id);
  const text = req.body?.cover_letter;
  if (typeof text !== 'string' || text.length > COVER_LETTER_MAX) {
    return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'cover_letter' } });
  }
  if (!id || !setCoverLetter(req.bookId, id, text)) return res.status(404).json({ error_code: 'SUBMISSION_NOT_FOUND' });
  logger.info(`Anschreiben der Einreichung ${id} gespeichert: ${text.trim().length} Zeichen.`);
  res.json({ cover_letter: getCoverLetter(req.bookId, id) });
});

router.get('/:book_id/:id/cover-letter/docx', aclParamGuard('viewer'), async (req, res) => {
  const id = toIntId(req.params.id);
  const sub = id ? getSubmission(req.bookId, id) : null;
  if (!sub) return res.status(404).json({ error_code: 'SUBMISSION_NOT_FOUND' });
  const text = getCoverLetter(req.bookId, id);
  if (!text) return res.status(404).json({ error_code: 'COVER_LETTER_EMPTY' });
  const book = await contentStore.loadBook(req.bookId, req);
  const settings = getBookSettings(req.bookId, sessionEmail(req));
  const { buffer, mime } = await buildCoverLetterDocx({
    text, locale: settings?.language || 'de', author: getPublication(req.bookId).author_name || '',
    contact: bookContact(req.bookId),
  });
  const name = [slugify(book.name) || 'buch', 'anschreiben', slugify(sub.recipient)].filter(Boolean).join('-');
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Disposition', `attachment; filename="${name}.docx"`);
  res.setHeader('Content-Length', buffer.length);
  res.end(buffer);
});

module.exports = router;
