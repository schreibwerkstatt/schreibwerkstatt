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
const { aclParamGuard, guardBook, resolveBookRole, sessionEmail } = require('../lib/acl');
const { bookParamHandler } = require('../lib/log-context');
const { toIntId } = require('../lib/validate');
const { cleanFragment } = require('../lib/clean-page-body');
const { transferPassage } = require('../lib/passage-transfer');
const { mapPaced } = require('../lib/yield-loop');
const { emitBookMeta } = require('../lib/book-events');
const stash = require('../db/book-stash');
const { passageHasContent, stashText, stashBodyText, stashParts, stashPreview, stashCharCount, stashNeedsNotebook, STASH_NOTE_MAX } = require('../lib/ablage-text');
const logger = require('../logger');

const router = express.Router();
// Grenze des Bodys: Passage plus JSON-Hülle; die fachliche Grenze ist STASH_MAX_HTML.
const jsonBody = express.json({ limit: '1mb' });
router.param('book_id', bookParamHandler);

const BID_ATTR_RE = /\sdata-bid="[^"]*"/g;

/** Rohes Passage-HTML → gespeicherte Form, oder `{ error_code }`. Ob die
 *  Passage etwas trägt, entscheidet dieselbe Regel wie im Browser. */
async function normalizePassage(raw) {
  if (typeof raw !== 'string') return { error_code: 'INVALID_VALUE' };
  const html = String(await cleanFragment(raw) || '').replace(BID_ATTR_RE, '');
  if (!passageHasContent(html)) return { error_code: 'STASH_EMPTY' };
  if (html.length > stash.STASH_MAX_HTML) return { error_code: 'STASH_TOO_LARGE', params: { max: stash.STASH_MAX_HTML } };
  return { html };
}

/** Notiz aus dem Body → `{ note }` (leer = null) oder `{ error_code }`. */
function normalizeNote(raw) {
  if (raw === null) return { note: null };
  if (typeof raw !== 'string') return { error_code: 'INVALID_VALUE' };
  const note = raw.trim();
  if (note.length > STASH_NOTE_MAX) return { error_code: 'STASH_NOTE_TOO_LONG', params: { max: STASH_NOTE_MAX } };
  return { note: note || null };
}

/** Listen-Eintrag: Anriss und Kennzahlen statt HTML (das holt der Client beim
 *  Einfügen über GET /:book_id/:id). `text` nur für die Suche, mit Legenden;
 *  Anriss und Zeichenzahl ohne sie, die stehen beim Bild (`captions`). */
function _listEntry(row) {
  const { html, ...rest } = row;
  const text = stashText(html);
  const body = stashBodyText(html);
  return {
    entry: { ...rest, preview: stashPreview(body), chars: stashCharCount(body), ...stashParts(html), needs_notebook: stashNeedsNotebook(html) },
    text,
  };
}

// Suche (`q`): Teilwort in Text, Notiz oder Name des Herkunftsabschnitts,
// ohne Gross-/Kleinschreibung.
function _matches({ entry, text }, q) {
  const hay = [text, entry.note || '', entry.page_name || ''].join('\n').toLocaleLowerCase();
  return hay.includes(q);
}

// Bilder kopiert die Passage nur aus Büchern, die der User lesen darf.
const _canReadBook = (req) => (bookId) => !!resolveBookRole(req, bookId);

// In Scheiben: 50 grosse Passagen am Stück hielten den Server rund 225 ms an.
async function _listEntries(bookId, q) {
  const rows = await mapPaced(stash.listStash(bookId), (row) => {
    const r = _listEntry(row);
    return !q || _matches(r, q) ? r.entry : null;
  });
  return rows.filter(Boolean);
}

router.get('/:book_id', aclParamGuard('viewer'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLocaleLowerCase() : '';
  res.json({ entries: await _listEntries(req.bookId, q) });
});

// Vor `/:id`: sonst gälte «count» als Passagen-ID.
router.get('/:book_id/count', aclParamGuard('viewer'), (req, res) => {
  res.json({ count: stash.countStash(req.bookId) });
});

router.get('/:book_id/:id', aclParamGuard('viewer'), (req, res) => {
  const id = toIntId(req.params.id);
  const row = id && stash.getStashEntry(req.bookId, id);
  if (!row) return res.status(404).json({ error_code: 'STASH_NOT_FOUND' });
  res.json(row);
});

router.post('/:book_id', aclParamGuard('editor'), jsonBody, async (req, res) => {
  const { html, error_code, params } = await normalizePassage(req.body?.html);
  if (error_code) {
    const status = error_code === 'STASH_TOO_LARGE' ? 413 : 400;
    return res.status(status).json({ error_code, ...(params ? { params } : {}) });
  }
  const pageId = req.body?.page_id == null ? null : toIntId(req.body.page_id);
  const row = await stash.createStashEntry(req.bookId, { pageId, userEmail: sessionEmail(req), html, canReadBook: _canReadBook(req) });
  logger.info(`Ablage: Passage ${row.id} abgelegt (Abschnitt ${row.page_id ?? '-'}, ${html.length} Zeichen HTML).`);
  res.status(201).json(row);
});

// Mehrere löschen («Eingefügte löschen») und Gelöschtes zurückholen («Rückgängig»).
// Body { ids }, Antwort { ids }: was wirklich betroffen war.
for (const [path, apply, verb] of [
  ['delete', stash.deleteStashEntries, 'gelöscht'],
  ['restore', stash.restoreStashEntries, 'wiederhergestellt'],
]) {
  router.post(`/:book_id/${path}`, aclParamGuard('editor'), jsonBody, async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(toIntId).filter(Boolean) : [];
    if (!ids.length) return res.status(400).json({ error_code: 'INVALID_IDS' });
    const done = await apply(req.bookId, ids);
    logger.info(`Ablage: ${done.length} Passagen ${verb} (${done.join(', ') || '-'}).`);
    res.json({ ids: done });
  });
}

// Passage in die Ablage eines anderen Buchs legen (Kopie, das Original bleibt).
// Lesen am Quellbuch, Schreiben am Zielbuch. Bilder und Notiz kommen mit, eigene
// Quellen werden dem Zielbuch zugeordnet; Querverweise ins alte Buch und fremde
// Quellenangaben werden zu Text (lib/passage-transfer.js). `guardBook` stellt den
// Request-Kontext auf das Zielbuch — dort meldet liveWrites die Änderung.
router.post('/:book_id/:id/copy', aclParamGuard('viewer'), jsonBody, async (req, res) => {
  const sourceBookId = req.bookId;
  const id = toIntId(req.params.id);
  const targetId = toIntId(req.body?.target_book_id);
  if (!targetId || targetId === sourceBookId) return res.status(400).json({ error_code: 'INVALID_BOOK_ID' });
  if (!guardBook(req, res, targetId, 'editor')) return;
  const entry = id && stash.getStashEntry(sourceBookId, id);
  if (!entry) return res.status(404).json({ error_code: 'STASH_NOT_FOUND' });
  const { html, linked } = await transferPassage(entry.html, { targetBookId: targetId, userEmail: sessionEmail(req) });
  const row = await stash.createStashEntry(targetId, { userEmail: sessionEmail(req), html, note: entry.note, canReadBook: _canReadBook(req) });
  if (linked) emitBookMeta(targetId, 'quellen');
  logger.info(`Ablage: Passage ${id} aus Buch ${sourceBookId} als ${row.id} übernommen (${linked} Quellen neu zugeordnet).`);
  res.status(201).json(row);
});

// Notiz ändern und/oder Vermerk «eingefügt» setzen (`inserted: true`, nach dem
// Einfügen aus der Leiste).
router.patch('/:book_id/:id', aclParamGuard('editor'), jsonBody, (req, res) => {
  const id = toIntId(req.params.id);
  if (!id) return res.status(404).json({ error_code: 'STASH_NOT_FOUND' });
  const patch = {};
  if (req.body && 'note' in req.body) {
    const { note, error_code, params } = normalizeNote(req.body.note);
    if (error_code) return res.status(400).json({ error_code, ...(params ? { params } : {}) });
    patch.note = note;
  }
  if (req.body?.inserted === true) patch.inserted = true;
  const row = stash.updateStashEntry(req.bookId, id, patch);
  if (!row) return res.status(404).json({ error_code: 'STASH_NOT_FOUND' });
  logger.info(`Ablage: Passage ${id} geändert (${[patch.note !== undefined && 'Notiz', patch.inserted && 'eingefügt'].filter(Boolean).join(', ') || 'nichts'}).`);
  res.json(_listEntry(row).entry);
});

// `?to_page=`: gerade in diesen Abschnitt eingefügt, die Bilder gehen an ihn über.
router.delete('/:book_id/:id', aclParamGuard('editor'), async (req, res) => {
  const id = toIntId(req.params.id);
  const toPageId = req.query.to_page == null ? null : toIntId(req.query.to_page);
  if (req.query.to_page != null && !(toPageId && stash.isPageInBook(toPageId, req.bookId))) {
    return res.status(400).json({ error_code: 'INVALID_PAGE_ID' });
  }
  if (!id || !(await stash.deleteStashEntry(req.bookId, id, { toPageId }))) return res.status(404).json({ error_code: 'STASH_NOT_FOUND' });
  logger.info(`Ablage: Passage ${id} gelöscht${toPageId ? ` (eingefügt in Abschnitt ${toPageId})` : ''}.`);
  res.json({ ok: true });
});

module.exports = router;
module.exports._normalizePassage = normalizePassage;
module.exports._normalizeNote = normalizeNote;
module.exports._listEntries = _listEntries;
