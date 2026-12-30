'use strict';
// Content-Routes: Kapitel-Ebene (Detail/Create/Update/Delete).

const contentStore = require('../../lib/content-store');
const { toIntId } = require('../../lib/validate');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { resolveChapterBookId } = require('../../lib/content-ownership');
const bookOrder = require('../../db/book-order');
const { jsonBody, _guardChapter, _fail } = require('./shared');
const { recordUsageEvent } = require('../../lib/usage-events');
const logger = require('../../logger');

function register(router) {
  // GET /content/chapters/:chapter_id — Kapitel-Detail.
  router.get('/chapters/:chapter_id', async (req, res) => {
    const chapterId = toIntId(req.params.chapter_id);
    if (!chapterId) return res.status(400).json({ error_code: 'INVALID_CHAPTER_ID' });
    if (_guardChapter(req, res, chapterId, 'viewer') == null) return;
    try { res.json(await contentStore.loadChapter(chapterId, req)); }
    catch (e) { _fail(res, e, 'GET /content/chapters/:id'); }
  });

  // POST /content/chapters — Neues Kapitel. Body: { book_id, name, position?, parent_chapter_id?, after_chapter_id? }.
  // `after_chapter_id` fuegt als Geschwister hinter dem Anker ein und laesst die
  // Nachfolger aufruecken; `position`/`parent_chapter_id` werden dann ignoriert.
  // `by_date` stellt ein Jahres-/Monatskapitel chronologisch ein (Tagebuch-Kalender).
  router.post('/chapters', jsonBody, async (req, res) => {
    const bookId = toIntId(req.body?.book_id);
    const name = (req.body?.name || '').toString().trim();
    if (!bookId) return res.status(400).json({ error_code: 'INVALID_BOOK_ID' });
    if (!name) return res.status(400).json({ error_code: 'NAME_REQUIRED' });
    if (!guardBook(req, res, bookId, 'editor')) return;
    const parentChapterId = Number.isFinite(req.body?.parent_chapter_id) ? req.body.parent_chapter_id : null;
    // Eltern-Kapitel muss im geprüften Buch liegen (kein Fremd-Verweis im Baum).
    if (parentChapterId != null && resolveChapterBookId(parentChapterId) !== bookId) {
      return res.status(400).json({ error_code: 'CHAPTER_NOT_IN_BOOK' });
    }
    // Tiefe 3 ist die Grenze (db/book-order.js#MAX_CHAPTER_DEPTH).
    if (parentChapterId != null && !Number.isFinite(req.body?.after_chapter_id)
        && bookOrder.chapterDepth(parentChapterId) >= bookOrder.MAX_CHAPTER_DEPTH) {
      return res.status(400).json({ error_code: 'CHAPTER_MAX_DEPTH' });
    }
    const afterChapterId = Number.isFinite(req.body?.after_chapter_id) ? req.body.after_chapter_id : null;
    if (afterChapterId != null && resolveChapterBookId(afterChapterId) !== bookId) {
      return res.status(400).json({ error_code: 'CHAPTER_NOT_IN_BOOK' });
    }
    try {
      const created = await contentStore.createChapter({
        book_id: bookId,
        name,
        position: req.body?.position,
        parent_chapter_id: parentChapterId,
        after_chapter_id: afterChapterId,
        by_date: req.body?.by_date === true,
      }, req);
      const where = afterChapterId != null ? `hinter Kapitel ${afterChapterId}` : (parentChapterId != null ? `unter Kapitel ${parentChapterId}` : 'oberste Ebene');
      logger.info(`Kapitel angelegt: Kapitel ${created.id} «${created.name}» (${where}).`);
      recordUsageEvent({ userEmail: sessionEmail(req), event: 'content.created', bookId, meta: { kind: 'chapter' } });
      res.json(created);
    } catch (e) { _fail(res, e, 'POST /content/chapters'); }
  });

  // PUT /content/chapters/:chapter_id — Kapitel-Update (rename / exclude).
  // Reihenfolge und Elternkapitel nur ueber PUT /content/books/:id/order.
  router.put('/chapters/:chapter_id', jsonBody, async (req, res) => {
    const chapterId = toIntId(req.params.chapter_id);
    if (!chapterId) return res.status(400).json({ error_code: 'INVALID_CHAPTER_ID' });
    const hasName = typeof req.body?.name === 'string';
    const hasExcluded = typeof req.body?.excluded === 'boolean';
    if (!hasName && !hasExcluded) {
      return res.status(400).json({ error_code: 'EMPTY_BODY' });
    }
    if (_guardChapter(req, res, chapterId, 'editor') == null) return;
    try {
      const before = await contentStore.loadChapter(chapterId, req).catch(() => null);
      const saved = await contentStore.updateChapter(chapterId, req.body || {}, req);
      const changes = [];
      if (hasName && before?.name !== saved?.name) changes.push(`Name «${before?.name ?? '?'}»→«${saved?.name}»`);
      if (hasExcluded) changes.push(`ausgeschlossen=${req.body.excluded}`);
      logger.info(`Kapitel geändert: Kapitel ${chapterId}: ${changes.join(', ') || 'keine Änderung'}.`);
      res.json(saved);
    }
    catch (e) { _fail(res, e, 'PUT /content/chapters/:id'); }
  });

  // DELETE /content/chapters/:chapter_id — loescht das Kapitel hart (kein
  // Papierkorb). Sein Inhalt bleibt an Ort und Stelle: Unterkapitel ruecken in
  // seine Luecke, Abschnitte zum Elternkapitel bzw. zu den Abschnitten ohne
  // Kapitel (lib/content-store#deleteChapter). Seitenleiste und Buchorganizer
  // bieten Loeschen nur fuer leere Kapitel an.
  router.delete('/chapters/:chapter_id', async (req, res) => {
    const chapterId = toIntId(req.params.chapter_id);
    if (!chapterId) return res.status(400).json({ error_code: 'INVALID_CHAPTER_ID' });
    if (_guardChapter(req, res, chapterId, 'editor') == null) return;
    try {
      const before = await contentStore.loadChapter(chapterId, req).catch(() => null);
      await contentStore.deleteChapter(chapterId, req);
      logger.info(`Kapitel gelöscht: Kapitel ${chapterId} «${before?.name ?? '?'}» (Inhalt rückt nach oben, kein Papierkorb).`);
      res.json({ ok: true });
    } catch (e) { _fail(res, e, 'DELETE /content/chapters/:id'); }
  });
}

module.exports = { register };
