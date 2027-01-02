'use strict';
// Share-Link Public-Reader: Kommentare der Leser — abgeben, bearbeiten, löschen,
// erledigen, Namen ändern, Threads-JSON. Ohne Session; Identität ist das
// reader_token des Browsers. Leseansicht: routes/share/reader.js, Reviewer-Namen
// und Abschluss: routes/share/review.js.

const shareLinks = require('../../db/share-links');
const shareReview = require('../../db/share-review');
const rateLimit = require('../../lib/share-ratelimit');
const { setContext } = require('../../lib/log-context');
const { emitBookMeta } = require('../../lib/book-events');
const notify = require('../../lib/notify');
const logger = require('../../logger');
const { publicLink, ipHashOf, withinLimit, actionAllowed, readerTokenOf } = require('../../lib/share-public');
const {
  commentBody, READER_NAME_MAX, READER_EMAIL_MAX, BODY_MAX, ANCHOR_QUOTE_MAX,
  ANCHOR_BID_RE, READER_EMAIL_RE, TOKEN_RE, serializeCommentForReader, isExpired,
} = require('../../lib/share-helpers');
const { toIntId } = require('../../lib/validate');

// Browser schicken Formular-Text mit CRLF, JSON mit LF — gespeichert wird LF.
const textOf = (v) => String(v || '').replace(/\r\n?/g, '\n').trim();

// Ersatztext eines Änderungsvorschlags: { text } oder null. text '' = streichen.
function suggestionOf(body) {
  if (body?.suggestion_delete === true) return { text: '' };
  const text = typeof body?.suggestion === 'string' ? textOf(body.suggestion) : '';
  return text ? { text } : null;
}

function register(router) {
  // ── Public: Kommentar abgeben ──────────────────────────────────────────────
  router.post('/:token/comment', commentBody, (req, res) => {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    const wantsJson = ct.startsWith('application/json');
    const respond = (status, errorCode, extra) => {
      if (wantsJson) return res.status(status).json({ error_code: errorCode, ...(extra || {}) });
      const flag = errorCode === 'BODY_REQUIRED' ? 'empty'
                : errorCode === 'BODY_TOO_LONG' ? 'long'
                : errorCode === 'NAME_TOO_LONG' ? 'long'
                : errorCode === 'RATE_LIMITED'  ? 'rate'
                : errorCode === 'GONE'          ? 'gone'
                : errorCode === 'NOT_FOUND'     ? 'gone'
                : 'err';
      res.redirect(303, `/share/${encodeURIComponent(token)}?cmt=${flag}`);
    };

    const token = String(req.params.token || '');
    if (!TOKEN_RE.test(token)) return respond(404, 'NOT_FOUND');
    const link = shareLinks.getShareLinkByToken(token);
    if (!link) return respond(404, 'NOT_FOUND');
    setContext({ book: link.book_id });
    if (isExpired(link)) return respond(410, 'GONE');

    const body = textOf(req.body?.body);
    let readerName = String((req.body?.reader_name || '')).trim();
    // Aenderungsvorschlag: nur im Review-Modus und nur verankert (Pruefung des
    // Ankers unten). Die Begruendung (body) ist dann optional.
    // «Stelle streichen» ist ein leerer Ersatztext und braucht das ausdrueckliche
    // suggestion_delete: ein leer gelassenes Feld streicht nichts.
    const suggestion = link.mode === 'review' ? suggestionOf(req.body) : null;
    if (suggestion && suggestion.text.length > BODY_MAX) return respond(400, 'BODY_TOO_LONG');
    const readerEmailRaw = String((req.body?.reader_email || '')).trim();
    const hp = String((req.body?._hp || '')).trim();
    if (hp) {
      logger.warn(`[share/comment] honeypot triggered token=${token.slice(0, 8)}`);
      return respond(400, 'INVALID');
    }
    if (!body && !suggestion) return respond(400, 'BODY_REQUIRED');
    if (body.length > BODY_MAX) return respond(400, 'BODY_TOO_LONG');
    if (readerName.length > READER_NAME_MAX) return respond(400, 'NAME_TOO_LONG');
    // Mail optional: leer = keine; gesetzt = formal valide + Längenlimit.
    if (readerEmailRaw && (readerEmailRaw.length > READER_EMAIL_MAX || !READER_EMAIL_RE.test(readerEmailRaw))) {
      return respond(400, 'INVALID_EMAIL');
    }
    const readerEmail = readerEmailRaw || null;

    // Optionale Anker-/Thread-/Identitaets-Felder (nur JSON-Pfad; No-JS-Form
    // schickt sie nicht → allgemeine Anmerkung). Defensiv validiert.
    const readerToken = readerTokenOf(req.body?.reader_token);

    let parentId = null;
    let anchorBid = null;
    let anchorQuote = null;
    let anchorStart = null;
    let anchorEnd = null;

    if (req.body?.parent_id != null && req.body.parent_id !== '') {
      const target = toIntId(req.body.parent_id);
      if (!Number.isInteger(target)) return respond(400, 'INVALID_PARENT');
      // Antwort auf einen beliebigen Kommentar DIESES Links — der Thread bleibt
      // flach (eine Ebene): eine Antwort auf eine Antwort hängt unter denselben
      // Root. resolveThreadRootId normalisiert auf die Root-ID.
      parentId = shareLinks.resolveThreadRootId(target, token);
      if (!parentId) return respond(400, 'INVALID_PARENT');
      // Anker wird vom Root geerbt — eingehende Anker-Felder bei Replies ignoriert.
    } else if (req.body?.anchor_bid != null && req.body.anchor_bid !== '') {
      anchorBid = String(req.body.anchor_bid).trim().toLowerCase();
      if (!ANCHOR_BID_RE.test(anchorBid)) return respond(400, 'INVALID_ANCHOR');
      // Vorschlag: Zitat ungekuerzt (bis BODY_MAX, sonst Ablehnen) — gekuerzt ersetzte
      // «Uebernehmen» nur einen Teil der Stelle, der Rest stuende doppelt im Text.
      const quoteRaw = String(req.body?.anchor_quote || '');
      if (suggestion && quoteRaw.length > BODY_MAX) return respond(400, 'SUGGESTION_ANCHOR_TOO_LONG');
      anchorQuote = suggestion ? quoteRaw : quoteRaw.slice(0, ANCHOR_QUOTE_MAX);
      const s = parseInt(req.body?.anchor_start, 10);
      const e = parseInt(req.body?.anchor_end, 10);
      if (Number.isInteger(s) && Number.isInteger(e) && s >= 0 && e > s) {
        anchorStart = s;
        anchorEnd = e;
      }
    }
    if (suggestion && (!anchorBid || !anchorQuote)) return respond(400, 'SUGGESTION_NEEDS_ANCHOR');
    if (suggestion && suggestion.text === anchorQuote.trim()) return respond(400, 'SUGGESTION_UNCHANGED');
    // Review-Modus: ein Browser, der einen Reviewer-Namen beansprucht hat,
    // kommentiert unter diesem Namen — der Filter der Owner-Leiste und der
    // Abschluss-Stand haengen an genau diesem Namen.
    if (link.mode === 'review' && readerToken) {
      const reviewer = shareReview.reviewerForReader(token, readerToken);
      if (reviewer) readerName = reviewer.name;
    }

    const ipHash = ipHashOf(req);
    const rl = rateLimit.checkComment(token, ipHash, { readerToken, review: link.mode === 'review' });
    if (!rl.allowed) {
      logger.warn(`[share/comment] rate-limit token=${token.slice(0, 8)} ipHash=${ipHash}`);
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return respond(429, 'RATE_LIMITED', { retry_after: rl.retryAfterSec });
    }

    try {
      const comment = shareLinks.insertComment({
        token,
        readerName: readerName || null,
        readerEmail,
        readerToken,
        body,
        ipHash,
        parentId,
        anchorBid,
        anchorQuote,
        anchorStart,
        anchorEnd,
        suggestion: parentId || !suggestion ? null : suggestion.text,
      });
      logger.info(`[share/comment] new token=${token.slice(0, 8)} book=${link.book_id} bytes=${body.length} anchored=${!!anchorBid} reply=${!!parentId} suggestion=${!!(suggestion && !parentId)}`);
      // Owner per Mail benachrichtigen (fire-and-forget, gedrosselt, opt-out).
      notify.maybeNotifyShareComment(link, comment).catch(() => {});
      emitBookMeta(link.book_id, 'comments');
      if (wantsJson) {
        return res.json({ ok: true, comment: serializeCommentForReader(comment, readerToken) });
      }
      return res.redirect(303, `/share/${encodeURIComponent(token)}?cmt=ok`);
    } catch (e) {
      logger.error('[share/comment] DB-Fehler: ' + e.message);
      respond(500, 'DB_ERROR');
    }
  });

  // ── Public: Threads (verankerte + allgemeine Kommentare) als JSON ──────────
  // Reader-Frontend hydriert daraus Inline-Highlights + Thread-Popover. `rt` =
  // Reader-Token des Browsers (optional, fuer Self-Erkennung). no-store.
  // Der Live-Poll (alle 10 s) fragt meist einen unveraenderten Stand ab: statt
  // no-store `private, no-cache` — der Browser revalidiert jedes Mal, Express
  // beantwortet ein passendes If-None-Match (ETag ueber den Body) mit 304. Nur
  // der Browser selbst haelt die Antwort; `rt` steht in der URL, also auch im
  // Cache-Schluessel.
  router.get('/:token/threads', (req, res) => {
    const link = publicLink(req, res, 'json');
    if (!link) return;
    const token = link.token;
    if (!withinLimit(req, res, rateLimit.checkLight(`threads:${token}`, ipHashOf(req)))) return;
    const readerToken = readerTokenOf(req.query?.rt);
    try {
      const rows = shareLinks.listCommentsByToken(token, { order: 'asc' });
      res.set('Cache-Control', 'private, no-cache');
      res.json({ comments: rows.map(r => serializeCommentForReader(r, readerToken)) });
    } catch (e) {
      logger.error('[share/threads GET] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // ── Public: Reader-Namen nachträglich ändern ───────────────────────────────
  // Setzt der Leser oben rechts einen neuen (oder leeren) Namen, ziehen ALLE
  // seiner bisherigen Kommentare unter diesem Link auf den neuen Namen nach —
  // Zuordnung über sein Browser-reader_token (kein Auth, Self-Identität). Leerer
  // Name → anonymisiert (reader_name = NULL).
  // Review-Link: ein Browser, der einen Reviewer beansprucht hat, behaelt dessen
  // Namen (Reviewer-Filter der Owner-Leisten und Abschluss-Stand haengen daran,
  // siehe POST /comment) — nur die Mail laesst sich hier aendern.
  router.post('/:token/reader-name', commentBody, (req, res) => {
    const link = publicLink(req, res, 'json');
    if (!link) return;
    const token = link.token;
    if (!actionAllowed(req, res, token)) return;

    const readerToken = readerTokenOf(req.body?.reader_token);
    if (!readerToken) return res.status(400).json({ error_code: 'INVALID_TOKEN' });
    let newName = String(req.body?.reader_name || '').trim();
    if (newName.length > READER_NAME_MAX) return res.status(400).json({ error_code: 'NAME_TOO_LONG' });
    const newEmailRaw = String(req.body?.reader_email || '').trim();
    if (newEmailRaw && (newEmailRaw.length > READER_EMAIL_MAX || !READER_EMAIL_RE.test(newEmailRaw))) {
      return res.status(400).json({ error_code: 'INVALID_EMAIL' });
    }

    if (link.mode === 'review') {
      const reviewer = shareReview.reviewerForReader(token, readerToken);
      if (reviewer) newName = reviewer.name;
    }

    try {
      const changed = shareLinks.updateReaderIdentity(token, readerToken, newName || null, newEmailRaw || null);
      if (changed) emitBookMeta(link.book_id, 'comments');
      res.json({ ok: true, updated: changed });
    } catch (e) {
      logger.error('[share/reader-identity POST] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // ── Public: eigenen Kommentar als erledigt markieren / wieder öffnen ───────
  // Leser-Self-Service über sein Browser-reader_token (kein Auth). Nur eigene
  // Root-Threads; teilt die resolved_at-Spalte mit dem Owner-Resolve.
  router.patch('/:token/comment/:id/resolve', commentBody, (req, res) => {
    const link = publicLink(req, res, 'json');
    if (!link) return;
    const token = link.token;
    if (!actionAllowed(req, res, token)) return;

    const id = toIntId(req.params.id);
    if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
    const readerToken = readerTokenOf(req.body?.reader_token);
    if (!readerToken) return res.status(400).json({ error_code: 'INVALID_TOKEN' });
    const resolved = req.body?.resolved !== false;
    // Offener Aenderungsvorschlag: darueber entscheidet der Autor. Ein vom Leser
    // erledigter, aber unentschiedener Vorschlag verschwaende aus den Markierungen
    // der Owner-Leisten und hielte den Review-Stand fuer immer unvollstaendig.
    // Erst den Besitz pruefen: sonst verriete 409 vs. 404 den Vorschlagsstatus
    // beliebiger Kommentare anderer Links.
    const own = shareLinks.getReaderComment(id, token, readerToken);
    if (!own) return res.status(404).json({ error_code: 'NOT_FOUND' });
    if (resolved && own.suggestion_state === 'open') {
      return res.status(409).json({ error_code: 'SUGGESTION_OPEN' });
    }

    try {
      const ok = shareLinks.setReaderCommentResolved(id, token, readerToken, resolved);
      if (!ok) return res.status(404).json({ error_code: 'NOT_FOUND' });
      logger.info(`[share/comment] ${resolved ? 'resolve' : 'reopen'} id=${id} durch=leser token=${token.slice(0, 8)}`);
      emitBookMeta(link.book_id, 'comments');
      res.json({ ok: true, resolved });
    } catch (e) {
      logger.error('[share/comment resolve PATCH] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // ── Public: eigenen Kommentar bearbeiten ───────────────────────────────────
  // Self-Service via reader_token (kein Auth). Nur eigene Reader-Beiträge
  // (is_author = 0); setzt edited_at als „bearbeitet"-Marker.
  router.patch('/:token/comment/:id', commentBody, (req, res) => {
    const link = publicLink(req, res, 'json');
    if (!link) return;
    const token = link.token;
    if (!actionAllowed(req, res, token)) return;

    const id = toIntId(req.params.id);
    if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
    const readerToken = readerTokenOf(req.body?.reader_token);
    if (!readerToken) return res.status(400).json({ error_code: 'INVALID_TOKEN' });
    const body = textOf(req.body?.body);
    if (body.length > BODY_MAX) return res.status(400).json({ error_code: 'BODY_TOO_LONG' });
    // Eigener Aenderungsvorschlag: Ersatztext aenderbar, solange der Autor nicht
    // entschieden hat; die Begruendung darf dann leer sein (wie beim Anlegen).
    let suggestion;
    if (typeof req.body?.suggestion === 'string' || req.body?.suggestion_delete === true) {
      const own = shareLinks.getCommentById(id);
      if (!own || own.share_token !== token || own.reader_token !== readerToken || own.suggestion_text == null) {
        return res.status(404).json({ error_code: 'NOT_FOUND' });
      }
      if (own.suggestion_state !== 'open') return res.status(409).json({ error_code: 'SUGGESTION_DECIDED' });
      const next = suggestionOf(req.body);
      if (!next) return res.status(400).json({ error_code: 'BODY_REQUIRED' });
      suggestion = next.text;
      if (suggestion.length > BODY_MAX) return res.status(400).json({ error_code: 'BODY_TOO_LONG' });
      if (suggestion === String(own.anchor_quote || '').trim()) return res.status(400).json({ error_code: 'SUGGESTION_UNCHANGED' });
    }
    if (!body && suggestion === undefined) return res.status(400).json({ error_code: 'BODY_REQUIRED' });

    try {
      const ok = shareLinks.editReaderComment(id, token, readerToken, body, suggestion);
      if (!ok) return res.status(404).json({ error_code: 'NOT_FOUND' });
      emitBookMeta(link.book_id, 'comments');
      res.json({ ok: true, comment: serializeCommentForReader(shareLinks.getCommentById(id), readerToken) });
    } catch (e) {
      logger.error('[share/comment edit PATCH] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // ── Public: eigenen Kommentar löschen ──────────────────────────────────────
  // Self-Service via reader_token. Hart löschen nur, wenn der Beitrag KEINE
  // Antworten hat — sonst würde der Owner-Reply per CASCADE still verschwinden
  // (→ 409 HAS_REPLIES, Frontend bietet dann nur „Erledigt" an).
  router.delete('/:token/comment/:id', commentBody, (req, res) => {
    const link = publicLink(req, res, 'json');
    if (!link) return;
    const token = link.token;
    if (!actionAllowed(req, res, token)) return;

    const id = toIntId(req.params.id);
    if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
    const readerToken = readerTokenOf(req.body?.reader_token);
    if (!readerToken) return res.status(400).json({ error_code: 'INVALID_TOKEN' });

    try {
      const own = shareLinks.getReaderComment(id, token, readerToken);
      if (!own) return res.status(404).json({ error_code: 'NOT_FOUND' });
      // „Keine Antworten" prueft das DELETE selbst (atomar): eine Autor-Antwort,
      // die zwischen Pruefung und Loeschen ankommt, riss sonst per CASCADE mit.
      const ok = shareLinks.deleteReaderComment(id, token, readerToken);
      if (!ok) {
        const state = own.suggestion_state;
        if (state && state !== 'open') return res.status(409).json({ error_code: 'SUGGESTION_DECIDED' });
        if (shareLinks.commentHasReplies(id)) return res.status(409).json({ error_code: 'HAS_REPLIES' });
        return res.status(404).json({ error_code: 'NOT_FOUND' });
      }
      logger.info(`[share/comment DELETE] token=${token.slice(0, 8)} book=${link.book_id} id=${id}`);
      emitBookMeta(link.book_id, 'comments');
      res.json({ ok: true });
    } catch (e) {
      logger.error('[share/comment DELETE] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });
}

module.exports = { register };
