'use strict';
// Review ueber den Share-Link (docs/share-link.md → „Review-Modus").
//
// Public (Reviewer, ohne Konto, Identitaet = reader_token des Browsers):
//   GET  /share/:token/review?rt=…        Reviewer-Liste + eigener Anspruch
//   POST /share/:token/review/claim       { reader_token, reviewer_id } | { reader_token, name }
//   POST /share/:token/review/done        { reader_token, done, note? }
//   POST /share/:token/review/position    { reader_token, bid, off, pct, chapter_id? } (auch als Beacon)
//   POST /share/:token/review/marker      { reader_token, bid, pct, chapter_id? } | { reader_token, bid: null }
// Owner (Session):
//   PUT   /share/api/links/:token/reviewers  { names: [], known_reviewer_ids?: [] }
//   GET   /share/api/links/:token/review     Stand (Reviewer, offene Threads/Vorschlaege)
//   PATCH /share/api/comments/:id/suggestion { state: 'accepted'|'rejected'|'open', expected_text? }
//
// Den Text uebernimmt NICHT der Server: die Owner-Leiste ersetzt die Stelle im
// Browser (public/js/editor/comment-suggestion.js) und speichert den Abschnitt
// ueber den normalen Save-Pfad mit Versionspruefung; diese Route haelt nur den
// Entscheid fest. Grund: die tolerante Textsuche (utils/html-find.js) braucht den
// Browser-Parser fuer Entities, und der Notebook-Editor bzw. Bucheditor muessen
// den neuen Stand ohnehin selbst nachziehen.

const shareLinks = require('../../db/share-links');
const shareReview = require('../../db/share-review');
const { emitBookMeta } = require('../../lib/book-events');
const { sessionEmail } = require('../../lib/acl');
const { recordUsageEvent } = require('../../lib/usage-events');
const notify = require('../../lib/notify');
const logger = require('../../logger');
const rateLimit = require('../../lib/share-ratelimit');
const H = require('../../lib/share-helpers');
const { requireSession, ownLink, guardComment } = require('./api');
const { publicLink, actionAllowed, readerTokenOf, withinLimit, ipHashOf } = require('../../lib/share-public');
const { toIntId } = require('../../lib/validate');

const { commentBody, jsonBody, serializeCommentForOwner } = H;

// Review-Link dieses Tokens oder Antwort (404/410/400) + null.
function reviewLink(req, res) {
  const link = publicLink(req, res, 'json');
  if (!link) return null;
  if (link.mode !== 'review') { res.status(400).json({ error_code: 'NOT_REVIEW_LINK' }); return null; }
  return link;
}

// Stelle im Text aus dem Body oder null (unbrauchbar). Die Block-ID wird nur
// gespeichert und dem Reader zurueckgegeben, nie aufgeloest: ein spaeter
// geloeschter Absatz ist dort der Normalfall.
const BID_RE = /^[\w-]{1,64}$/;
async function placeOf(link, body) {
  const bid = typeof body?.bid === 'string' ? body.bid : '';
  const pct = Number(body?.pct);
  const off = Number(body?.off ?? 0);
  if (!BID_RE.test(bid) || !Number.isFinite(pct) || !Number.isFinite(off)) return null;
  // Nur Kapitel aus dem Scope des Links: der Ersteller sieht den Kapitelnamen.
  let chapterId = Number.isInteger(body.chapter_id) ? body.chapter_id : null;
  if (chapterId != null && !(await H.scopeChapterIds(link)).has(chapterId)) chapterId = null;
  const clamp = (n, max) => Math.min(max, Math.max(0, n));
  return { bid, off: clamp(off, 1), pct: Math.round(clamp(pct, 100)), chapterId };
}

function register(router) {
  // ── Public ──────────────────────────────────────────────────────────────────
  router.get('/:token/review', (req, res) => {
    const link = reviewLink(req, res);
    if (!link) return;
    const rt = readerTokenOf(req.query?.rt);
    res.set('Cache-Control', 'no-store');
    const reviewers = shareReview.listReviewers(link.token, { readerToken: rt });
    res.json({ reviewers, me: reviewers.find(r => r.mine) || null });
  });

  router.post('/:token/review/claim', commentBody, (req, res) => {
    const link = reviewLink(req, res);
    if (!link) return;
    const rt = readerTokenOf(req.body?.reader_token);
    if (!rt) return res.status(400).json({ error_code: 'INVALID_TOKEN' });
    // Entweder einen Namen der Liste waehlen (reviewer_id) oder sich mit freiem
    // Namen eintragen (name) — der Link wird oft ohne Namensliste geteilt.
    const byName = req.body?.reviewer_id == null && typeof req.body?.name === 'string';
    const reviewerId = toIntId(req.body?.reviewer_id);
    if (byName) {
      const name = req.body.name.trim();
      if (!name) return res.status(400).json({ error_code: 'NAME_REQUIRED' });
      if (name.length > shareReview.REVIEWER_NAME_MAX) return res.status(400).json({ error_code: 'NAME_TOO_LONG' });
    } else if (!Number.isInteger(reviewerId) || reviewerId <= 0) {
      return res.status(400).json({ error_code: 'INVALID_ID' });
    }
    if (!actionAllowed(req, res, link.token)) return;
    try {
      const row = byName
        ? shareReview.claimReviewerByName(link.token, req.body.name, rt)
        : shareReview.claimReviewer(link.token, reviewerId, rt);
      if (row?.full) return res.status(409).json({ error_code: 'REVIEWERS_FULL' });
      if (!row) return res.status(404).json({ error_code: 'NOT_FOUND' });
      // Umbenennen aendert, was die Owner-Leisten zeigen (Name, Reviewer-Filter).
      if (shareReview.renameReaderComments(link.token, rt, row.name)) emitBookMeta(link.book_id, 'comments');
      logger.info(`[share/review] claim token=${link.token.slice(0, 8)} reviewer=${row.id}${byName ? ' (selbst eingetragen)' : ''}`);
      res.json({ ok: true, me: { id: row.id, name: row.name, done: !!row.done_at } });
    } catch (e) {
      logger.error('[share/review claim] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  router.post('/:token/review/done', commentBody, (req, res) => {
    const link = reviewLink(req, res);
    if (!link) return;
    const rt = readerTokenOf(req.body?.reader_token);
    if (!rt) return res.status(400).json({ error_code: 'INVALID_TOKEN' });
    const note = req.body?.note == null ? null : String(req.body.note);
    if (note && note.length > shareReview.DONE_NOTE_MAX) return res.status(400).json({ error_code: 'BODY_TOO_LONG' });
    if (!actionAllowed(req, res, link.token)) return;
    const done = req.body?.done !== false;
    try {
      const reviewer = shareReview.reviewerForReader(link.token, rt);
      if (!reviewer) return res.status(409).json({ error_code: 'REVIEWER_NOT_CLAIMED' });
      shareReview.setReviewerDone(link.token, rt, done, note);
      // Owner-Karte (Review-Stand) und Leisten nachziehen; beim Abschluss Mail.
      emitBookMeta(link.book_id, 'comments');
      if (done && !reviewer.done_at) notify.maybeNotifyReviewDone(link, reviewer, note).catch(() => {});
      logger.info(`[share/review] ${done ? 'done' : 'reopen'} token=${link.token.slice(0, 8)}`);
      res.json({ ok: true, done });
    } catch (e) {
      logger.error('[share/review done] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // Lesestand: `position` meldet der Reader laufend (leichte Drossel, kein
  // Anstoss an die Owner-Karte), `marker` setzt der Reviewer von Hand.
  const placeRoute = (kind) => async (req, res) => {
    const link = reviewLink(req, res);
    if (!link) return;
    const rt = readerTokenOf(req.body?.reader_token);
    if (!rt) return res.status(400).json({ error_code: 'INVALID_TOKEN' });
    const isMark = kind === 'mark';
    if (isMark ? !actionAllowed(req, res, link.token)
      : !withinLimit(req, res, rateLimit.checkLight(`review-pos:${link.token}`, ipHashOf(req)))) return;
    try {
      const clear = isMark && req.body?.bid === null;
      const place = clear ? null : await placeOf(link, req.body);
      if (!clear && !place) return res.status(400).json({ error_code: 'INVALID_PLACE' });
      const saved = shareReview.setReviewerPlace(link.token, rt, kind, place);
      if (!saved) return res.status(409).json({ error_code: 'REVIEWER_NOT_CLAIMED' });
      if (isMark) {
        emitBookMeta(link.book_id, 'comments');
        logger.info(`[share/review] marker ${clear ? 'entfernt' : `${place.pct}%`} token=${link.token.slice(0, 8)}`);
      }
      res.json({ ok: true, at: saved.at });
    } catch (e) {
      logger.error(`[share/review ${kind}] ${e.message}`);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  };
  router.post('/:token/review/position', commentBody, placeRoute('pos'));
  router.post('/:token/review/marker', commentBody, placeRoute('mark'));

  // ── Owner ───────────────────────────────────────────────────────────────────
  router.put('/api/links/:token/reviewers', requireSession, jsonBody, (req, res) => {
    const link = ownLink(req, res, shareLinks.SHARE_CREATE_MIN_ROLE);
    if (!link) return;
    if (link.mode !== 'review') return res.status(400).json({ error_code: 'NOT_REVIEW_LINK' });
    const names = Array.isArray(req.body?.names) ? req.body.names : null;
    if (!names) return res.status(400).json({ error_code: 'NAMES_REQUIRED' });
    try {
      shareReview.replaceReviewers(link.token, names, { knownIds: req.body.known_reviewer_ids });
      emitBookMeta(link.book_id, 'comments');
      res.json(shareReview.reviewState(link.token));
    } catch (e) {
      logger.error('[share/api/reviewers PUT] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  router.get('/api/links/:token/review', requireSession, (req, res) => {
    const link = ownLink(req, res, 'viewer');
    if (!link) return;
    res.set('Cache-Control', 'no-store');
    res.json(shareReview.reviewState(link.token));
  });

  router.patch('/api/comments/:id/suggestion', requireSession, jsonBody, (req, res) => {
    const id = toIntId(req.params.id);
    if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
    const state = String(req.body?.state || '');
    if (!shareReview.SUGGESTION_STATES.includes(state)) return res.status(400).json({ error_code: 'INVALID_STATE' });
    const link = guardComment(req, res, id);
    if (!link) return;
    const bookId = link.book_id;
    const ownerEmail = sessionEmail(req);
    // Beim Uebernehmen: der Ersatztext, den die Leiste eingesetzt hat. Weicht
    // der gespeicherte ab (Leser hat inzwischen bearbeitet) → 409.
    const expectedText = state === 'accepted' && typeof req.body?.expected_text === 'string'
      ? req.body.expected_text : null;
    try {
      const r = shareReview.setSuggestionState(id, link.origin, state, { expectedText });
      if (r.changed) return res.status(409).json({ error_code: 'SUGGESTION_CHANGED' });
      if (!r.ok) return res.status(404).json({ error_code: 'NOT_FOUND' });
      logger.info(`[share/comment] Vorschlag ${state} id=${id}`);
      emitBookMeta(bookId, 'comments');
      if (state !== 'open') {
        recordUsageEvent({ userEmail: ownerEmail, event: 'comment.action', bookId, meta: { action: state === 'accepted' ? 'accept' : 'reject' } });
      }
      res.json({ ok: true, comment: serializeCommentForOwner(shareLinks.getCommentById(id)) });
    } catch (e) {
      logger.error('[share/api/comments suggestion PATCH] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });
}

module.exports = { register };
