'use strict';
// Share-Link Owner-API (GET/POST/PATCH/DELETE /share/api/...): Link-Verwaltung,
// Pro-Seite-Zähler (Kommentare + Links), Buch-Kommentar-Threads, Owner-Reply/
// Resolve/Delete. Prüft Session selbst (requireSession), da der Router VOR dem
// globalen Auth-Guard gemountet ist.

const contentStore = require('../../lib/content-store');
const shareLinks = require('../../db/share-links');
const shareReview = require('../../db/share-review');
const reviewImports = require('../../db/review-imports');
const { guardBook, resolveBookRole, sessionEmail } = require('../../lib/acl');
const { setContext } = require('../../lib/log-context');
const { emitBookMeta } = require('../../lib/book-events');
const { recordUsageEvent } = require('../../lib/usage-events');
const notify = require('../../lib/notify');
const logger = require('../../logger');
const H = require('../../lib/share-helpers');

const { jsonBody, INTRO_MAX, ANCHOR_BID_RE, resolveBidsToPages, backfillScopeBlockIds, serializeCommentForOwner } = H;
const { chapterScopeIds } = require('../../lib/load-contents');

// ── Auth-Mw ──────────────────────────────────────────────────────────────────
function requireSession(req, res, next) {
  if (!sessionEmail(req)) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  next();
}

// Eigenen Link (Ersteller = Session) laden und den Buchzugriff des Erstellers
// pruefen. Antwortet selbst (404 bzw. 401/403 via guardBook) und liefert dann
// null. Ohne den Buch-Guard behielte ein Ersteller, dem der Buchzugriff
// entzogen wurde, ueber seine Links Zugriff auf Kommentare und Statistik.
function ownLink(req, res, minRole) {
  const token = String(req.params.token || '');
  const link = shareLinks.getShareLinkByToken(token);
  if (!link || link.owner_email !== sessionEmail(req)) {
    res.status(404).json({ error_code: 'NOT_FOUND' });
    return null;
  }
  setContext({ book: link.book_id });
  if (!guardBook(req, res, link.book_id, minRole)) return null;
  return link;
}

// Zugriff auf die KOMMENTARE eines Links (lesen, antworten, erledigen, loeschen,
// Vorschlag entscheiden): der Ersteller mit `minRole` auf dem Buch — oder der
// Buch-Owner, auch bei Links seiner Mitarbeiter (er sieht ihre Links ohnehin
// und widerruft sie; ohne das waeren Kommentare auf dem Link eines Mitarbeiters,
// der den Zugriff verliert, fuer niemanden mehr erreichbar). Link-Einstellungen
// und Statistik bleiben beim Ersteller (`ownLink`). Antwortet selbst und
// liefert dann null; sonst den Link.
//
// `origin` am Ergebnis ist die Herkunft für die SQL-Eingrenzung der Owner-
// Aktionen (db/share-comments.js#_origin): das Token eines Links oder
// `{ importId }` eines Word-Rücklaufs (docs/word-review.md). Ein Import gehört
// seinem Importeur (`created_by`) wie ein Link seinem Ersteller.
function _commentAccess(req, res, link, minRole) {
  if (!link) { res.status(404).json({ error_code: 'NOT_FOUND' }); return null; }
  setContext({ book: link.book_id });
  if (link.origin === undefined) link.origin = link.token;
  if (link.owner_email && link.owner_email === sessionEmail(req)) {
    return guardBook(req, res, link.book_id, minRole) ? link : null;
  }
  if (resolveBookRole(req, link.book_id) === 'owner') { req.bookRole = 'owner'; return link; }
  res.status(404).json({ error_code: 'NOT_FOUND' });
  return null;
}

// Word-Rücklauf in dieselbe Form wie ein Link bringen (book_id, owner_email,
// origin) — kein Token: Leser-Pfade und Benachrichtigungen greifen nie.
function _importAsOrigin(imp) {
  return imp ? { book_id: imp.book_id, owner_email: imp.created_by, token: null, origin: { importId: imp.id }, isImport: true } : null;
}

function commentLink(req, res, minRole) {
  return _commentAccess(req, res, shareLinks.getShareLinkByToken(String(req.params.token || '')), minRole);
}

// Kommentar → Link → Zugriff fuer die Owner-Aktionen per Kommentar-ID.
// Fremde/unbekannte IDs → 404; die SQL-Seite grenzt zusaetzlich auf den Token
// dieses Links ein. Liefert den Link oder null.
function guardComment(req, res, id) {
  const c = shareLinks.getCommentById(id);
  const link = !c ? null
    : c.import_id != null ? _importAsOrigin(reviewImports.getImport(c.import_id))
      : shareLinks.getShareLinkByToken(c.share_token);
  return _commentAccess(req, res, link, shareLinks.SHARE_CREATE_MIN_ROLE);
}

// Zeile fuer die Owner-Karte: `mine` (selbst angelegt → Bearbeiten/Kommentare/
// Statistik) und `creator_access` (Ersteller hat noch die noetige Buchrolle —
// sonst ist der Link fuer Leser bereits tot, siehe share-helpers#isExpired).
// Review-Links tragen zusaetzlich ihren Stand (Reviewer, offene Threads und
// Vorschlaege, `complete` fuer das Angebot «gegengelesen»).
function _listRow(row, me) {
  return {
    ...row,
    mine: row.owner_email === me,
    creator_access: !H.creatorLostAccess(row),
    ...(row.mode === 'review' ? { review: shareReview.reviewState(row.token) } : {}),
  };
}

// `mode` aus dem Body: nur 'review' schaltet um, alles andere ist 'leser'.
const _modeOf = (v) => (v === 'review' ? 'review' : 'leser');

function register(router) {
  router.get('/api/links', requireSession, (req, res) => {
    const me = sessionEmail(req);
    const bookId = parseInt(req.query.book_id, 10);
    if (bookId && !guardBook(req, res, bookId, 'viewer')) return;
    try {
      // Buch-Owner sieht alle Links seines Buchs (auch die anderer Mitarbeiter),
      // alle anderen nur die eigenen.
      const rows = !bookId
        ? shareLinks.listSharesByOwner(me)
        : req.bookRole === 'owner'
          ? shareLinks.listSharesForBook(bookId)
          : shareLinks.listSharesByOwnerAndBook(me, bookId);
      res.json(rows.map(r => _listRow(r, me)));
    } catch (e) {
      logger.error('[share/api/links GET] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // Pro-Seite-Zähler offener Reviewer-Kommentare über alle Links des Buchs
  // (Page-, Chapter- und Book-Shares). Befüllt den Badge am „Teilen"-Menü und
  // im Tree. Page-Shares: direkt via link.page_id. Chapter/Book-Shares: verankerte
  // Kommentare via anchor_bid → Seite (Block-Scan über den Content-Store, nur
  // einmal pro Buch und nur wenn überhaupt verankerte Kommentare vorliegen);
  // nicht-verankerte Kommentare lassen sich keiner Seite zuordnen und zählen nicht.
  router.get('/api/page-comment-counts', requireSession, async (req, res) => {
    const ownerEmail = sessionEmail(req);
    const bookId = parseInt(req.query.book_id, 10);
    if (!Number.isInteger(bookId) || bookId <= 0) return res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' });
    if (!guardBook(req, res, bookId, 'viewer')) return;
    try {
      const rows = shareLinks.openReaderCommentsForBook(ownerEmail, bookId, { allLinks: req.bookRole === 'owner' });
      const counts = {};
      const bump = (pageId) => { if (pageId) counts[pageId] = (counts[pageId] || 0) + 1; };

      // Block-IDs der noch aufzulösenden, verankerten Kommentare sammeln.
      const pendingBids = new Set();
      for (const r of rows) {
        if (r.kind === 'page') bump(r.page_id);
        else if (r.anchor_bid) pendingBids.add(String(r.anchor_bid).toLowerCase());
      }

      // Block→Seite-Map nur bauen, wenn nötig (gecachter Scan über die Buch-Seiten).
      if (pendingBids.size) {
        const bidToPage = await resolveBidsToPages(bookId, pendingBids);
        for (const r of rows) {
          if (r.kind !== 'page' && r.anchor_bid) bump(bidToPage[String(r.anchor_bid).toLowerCase()]);
        }
      }
      res.json(counts);
    } catch (e) {
      logger.error('[share/api/page-comment-counts GET] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // Pro-Seite-Zähler aktiver Share-Links, die diese Seite enthalten. Speist den
  // `.btn-count`-Badge am „Teilen"-Eintrag des Page-Action-Menüs. Eine Seite ist
  // enthalten in: einem Page-Share auf sie selbst, einem Chapter-Share auf ihr
  // Kapitel oder einen Vorfahren (Teilbaum, analog Reader-Render) und jedem
  // Buch-Share des Buchs.
  router.get('/api/page-link-counts', requireSession, async (req, res) => {
    const ownerEmail = sessionEmail(req);
    const bookId = parseInt(req.query.book_id, 10);
    if (!Number.isInteger(bookId) || bookId <= 0) return res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' });
    if (!guardBook(req, res, bookId, 'viewer')) return;
    try {
      const links = shareLinks.activeLinksForOwnerBook(ownerEmail, bookId);
      let bookCount = 0;
      const chapterCount = {};
      const pageCount = {};
      for (const l of links) {
        if (l.kind === 'book') bookCount++;
        else if (l.kind === 'chapter' && l.chapter_id != null) chapterCount[l.chapter_id] = (chapterCount[l.chapter_id] || 0) + 1;
        else if (l.kind === 'page' && l.page_id != null) pageCount[l.page_id] = (pageCount[l.page_id] || 0) + 1;
      }
      const counts = {};
      const pages = await contentStore.listPages(bookId);
      // Kapitel → Zahl der Kapitel-Shares, deren Teilbaum es enthaelt.
      const inChapterShares = {};
      if (Object.keys(chapterCount).length) {
        const chapters = await contentStore.listChapters(bookId);
        for (const [cid, n] of Object.entries(chapterCount)) {
          for (const id of chapterScopeIds(Number(cid), chapters)) inChapterShares[id] = (inChapterShares[id] || 0) + n;
        }
      }
      for (const p of pages) {
        const n = bookCount
          + (p.chapter_id != null ? (inChapterShares[p.chapter_id] || 0) : 0)
          + (pageCount[p.id] || 0);
        if (n > 0) counts[p.id] = n;
      }
      res.json(counts);
    } catch (e) {
      logger.error('[share/api/page-link-counts GET] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // Volle Kommentar-Threads über alle Links eines Owners zu einem Buch. Speist die
  // Kommentar-Leiste der Leseansicht: der Client gruppiert zu Threads und filtert
  // per Anker (data-bid/quote) auf die aktuell gerenderte Seite. Jede Zeile trägt
  // share_token → Reply/Resolve/Delete nutzen die bestehenden Owner-Endpoints.
  router.get('/api/book-comments/:book_id', requireSession, (req, res) => {
    const ownerEmail = sessionEmail(req);
    const bookId = parseInt(req.params.book_id, 10);
    if (!Number.isInteger(bookId) || bookId <= 0) return res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' });
    if (!guardBook(req, res, bookId, 'viewer')) return;
    try {
      // Buch-Owner: auch die Kommentare auf Links seiner Mitarbeiter.
      // «Gesehen» setzt nur die eigenen Links (Unread gehoert dem Ersteller).
      const rows = shareLinks.listCommentsByOwnerBook(ownerEmail, bookId, { allLinks: req.bookRole === 'owner' });
      if (req.query.mark_seen === '1') shareLinks.markOwnerSeenForBook(ownerEmail, bookId);
      res.json(rows.map(serializeCommentForOwner));
    } catch (e) {
      logger.error('[share/api/book-comments GET] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  router.post('/api/links', requireSession, jsonBody, async (req, res) => {
    const ownerEmail = sessionEmail(req);
    const { kind, page_id, chapter_id, book_id, intro, expires_at, show_toc, show_promo, mode, reviewers } = req.body || {};
    if (kind !== 'page' && kind !== 'chapter' && kind !== 'book') return res.status(400).json({ error_code: 'INVALID_KIND' });
    if (kind === 'page' && !Number.isInteger(parseInt(page_id, 10))) return res.status(400).json({ error_code: 'PAGE_ID_REQUIRED' });
    if (kind === 'chapter' && !Number.isInteger(parseInt(chapter_id, 10))) return res.status(400).json({ error_code: 'CHAPTER_ID_REQUIRED' });
    if (kind === 'book' && !Number.isInteger(parseInt(book_id, 10))) return res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' });
    if (intro && String(intro).length > INTRO_MAX) return res.status(400).json({ error_code: 'INTRO_TOO_LONG' });
    // Als ISO speichern: isExpired liest per JS-Date, der Link-Zaehler per
    // SQLite-datetime() — ein Format, das nur JS versteht, liesse beide auseinanderlaufen.
    let expiresIso = null;
    if (expires_at) {
      const d = new Date(expires_at);
      if (isNaN(d.getTime())) return res.status(400).json({ error_code: 'INVALID_EXPIRES_AT' });
      if (d <= new Date()) return res.status(400).json({ error_code: 'EXPIRES_AT_IN_PAST' });
      expiresIso = d.toISOString();
    }

    // bookId aus Page bzw. Chapter holen + ACL prüfen.
    let bookId = null;
    let pageId = null;
    let chapterId = null;
    try {
      if (kind === 'page') {
        pageId = parseInt(page_id, 10);
        const pd = await contentStore.loadPage(pageId);
        bookId = pd.book_id;
      } else if (kind === 'chapter') {
        chapterId = parseInt(chapter_id, 10);
        const ch = await contentStore.loadChapter(chapterId);
        bookId = ch.book_id;
      } else {
        bookId = parseInt(book_id, 10);
        const b = await contentStore.loadBook(bookId);
        if (!b) throw new Error('book not found');
      }
    } catch {
      return res.status(404).json({ error_code: 'TARGET_NOT_FOUND' });
    }

    if (!guardBook(req, res, bookId, shareLinks.SHARE_CREATE_MIN_ROLE)) return;

    try {
      const created = shareLinks.createShareLink({
        kind, pageId, chapterId, bookId,
        ownerEmail,
        intro: intro ? String(intro).slice(0, INTRO_MAX) : null,
        expiresAt: expiresIso,
        showToc: !!show_toc,
        // App-Hinweis im Reader: Standard an, nur explizites false schaltet ab.
        showPromo: show_promo !== false && show_promo !== 0,
        mode: _modeOf(mode),
      });
      if (created.mode === 'review' && Array.isArray(reviewers)) shareReview.replaceReviewers(created.token, reviewers);

      // data-bid auf den Scope-Seiten nachziehen (Detail-Begruendung am Helper).
      await backfillScopeBlockIds(created);

      logger.info(`[share/api/links POST] kind=${kind} book=${bookId} token=${created.token.slice(0, 8)}`);
      recordUsageEvent({ userEmail: ownerEmail, event: 'share.link.created', bookId, meta: { kind } });
      res.json(_listRow(shareLinks.getShareLinkByToken(created.token), ownerEmail));
    } catch (e) {
      logger.error('[share/api/links POST] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  router.patch('/api/links/:token', requireSession, jsonBody, (req, res) => {
    const ownerEmail = sessionEmail(req);
    const token = String(req.params.token || '');
    if (!ownLink(req, res, shareLinks.SHARE_CREATE_MIN_ROLE)) return;
    const patch = {};
    if ('intro' in (req.body || {})) {
      const intro = req.body.intro;
      if (intro != null && String(intro).length > INTRO_MAX) return res.status(400).json({ error_code: 'INTRO_TOO_LONG' });
      patch.intro = intro ? String(intro).slice(0, INTRO_MAX) : null;
    }
    if ('expires_at' in (req.body || {})) {
      const exp = req.body.expires_at;
      let iso = null;
      if (exp) {
        const d = new Date(exp);
        if (isNaN(d.getTime())) return res.status(400).json({ error_code: 'INVALID_EXPIRES_AT' });
        iso = d.toISOString();
      }
      patch.expiresAt = iso;
    }
    if ('show_toc' in (req.body || {})) {
      patch.showToc = !!req.body.show_toc;
    }
    if ('show_promo' in (req.body || {})) {
      patch.showPromo = !!req.body.show_promo;
    }
    if ('mode' in (req.body || {})) patch.mode = _modeOf(req.body.mode);
    try {
      shareLinks.updateShareLink(token, ownerEmail, patch);
      const row = shareLinks.getShareLinkByToken(token);
      if (row?.mode === 'review' && Array.isArray(req.body?.reviewers)) shareReview.replaceReviewers(token, req.body.reviewers);
      res.json(_listRow(shareLinks.getShareLinkByToken(token), ownerEmail));
    } catch (e) {
      logger.error('[share/api/links PATCH] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  router.delete('/api/links/:token', requireSession, (req, res) => {
    const ownerEmail = sessionEmail(req);
    const token = String(req.params.token || '');
    const link = shareLinks.getShareLinkByToken(token);
    if (!link) return res.status(404).json({ error_code: 'NOT_FOUND' });
    setContext({ book: link.book_id });
    // Eigener Link: der Ersteller darf ihn immer widerrufen (auch ohne Buchrolle —
    // Widerrufen gibt nichts preis). Fremder Link: nur der Buch-Owner. Alle
    // anderen bekommen 404, damit der Token kein Existenz-Orakel ist.
    const mine = link.owner_email === ownerEmail;
    if (!mine && resolveBookRole(req, link.book_id) !== 'owner') {
      return res.status(404).json({ error_code: 'NOT_FOUND' });
    }
    try {
      const ok = mine
        ? shareLinks.revokeShareLink(token, ownerEmail)
        : shareLinks.revokeShareLinkOnBook(token, link.book_id);
      if (!ok) return res.status(409).json({ error_code: 'ALREADY_REVOKED' });
      logger.info(`[share/api/links DELETE] token=${token.slice(0, 8)} book=${link.book_id}${mine ? '' : ' (Buch-Owner)'}`);
      res.json({ ok: true });
    } catch (e) {
      logger.error('[share/api/links DELETE] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  router.get('/api/links/:token/comments', requireSession, (req, res) => {
    const ownerEmail = sessionEmail(req);
    const token = String(req.params.token || '');
    const link = commentLink(req, res, 'viewer');
    if (!link) return;
    try {
      const rows = shareLinks.listCommentsByToken(token, { order: 'desc' });
      if (req.query.mark_seen === '1') shareLinks.markOwnerSeen(token, ownerEmail);
      res.json(rows.map(serializeCommentForOwner));
    } catch (e) {
      logger.error('[share/api/links/comments GET] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // Kapitel-Drop-off eines Links (Autor): pro Kapitel Ø-Lesetiefe + Anzahl der
  // Aufrufe, die es erreicht haben. Nur bei Buch-/Kapitel-Shares gefüllt.
  router.get('/api/links/:token/read-depth', requireSession, (req, res) => {
    const token = String(req.params.token || '');
    const link = ownLink(req, res, 'viewer');
    if (!link) return;
    try {
      res.json({ chapters: shareLinks.readDepthByToken(token) });
    } catch (e) {
      logger.error('[share/api/links/read-depth GET] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // Gesamt-Fazits eines Links (Autor): Sternewertung + Freitext pro Leser.
  router.get('/api/links/:token/feedback', requireSession, (req, res) => {
    const token = String(req.params.token || '');
    const link = ownLink(req, res, 'viewer');
    if (!link) return;
    try {
      res.json({ feedback: shareLinks.listFeedbackByToken(token) });
    } catch (e) {
      logger.error('[share/api/links/feedback GET] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // Owner-Sprung: ordnet einen verankerten Kommentar (Block via data-bid) der
  // konkreten Seite zu, damit der Editor sie öffnen kann. Page-Share = trivial;
  // Chapter-Share = Block in den Kapitel-Seiten suchen (Anker speichert keine
  // page_id).
  router.get('/api/links/:token/locate', requireSession, async (req, res) => {
    const link = commentLink(req, res, 'viewer');
    if (!link) return;
    const bid = String(req.query?.bid || '').toLowerCase();
    if (!ANCHOR_BID_RE.test(bid)) return res.status(400).json({ error_code: 'INVALID_ANCHOR' });
    if (link.kind === 'page') return res.json({ page_id: link.page_id });
    try {
      // data-bid ist buchweit eindeutig → gecachter Scan über alle Buch-Seiten
      // (teilt den Cache mit page-comment-counts).
      const map = await resolveBidsToPages(link.book_id, new Set([bid]));
      res.json({ page_id: map[bid] || null });
    } catch (e) {
      logger.error('[share/api/links/locate GET] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // Owner antwortet auf einen Root-Kommentar (Thread bidirektional).
  router.post('/api/links/:token/comments', requireSession, jsonBody, (req, res) => {
    const ownerEmail = sessionEmail(req);
    const token = String(req.params.token || '');
    const link = commentLink(req, res, shareLinks.SHARE_CREATE_MIN_ROLE);
    if (!link) return;
    const body = String((req.body?.body || '')).trim();
    if (!body) return res.status(400).json({ error_code: 'BODY_REQUIRED' });
    if (body.length > H.BODY_MAX) return res.status(400).json({ error_code: 'BODY_TOO_LONG' });
    const target = parseInt(req.body?.parent_id, 10);
    if (!Number.isInteger(target)) return res.status(400).json({ error_code: 'INVALID_PARENT' });
    // Flacher Thread: Antwort auf eine Antwort hängt unter denselben Root.
    const parentId = shareLinks.resolveThreadRootId(target, token);
    if (!parentId) return res.status(400).json({ error_code: 'INVALID_PARENT' });
    try {
      const reply = shareLinks.insertOwnerReply({ token, parentId, authorEmail: ownerEmail, body });
      logger.info(`[share/api/reply] token=${token.slice(0, 8)} book=${link.book_id} parent=${parentId}`);
      // Reviewer per Mail zurueckholen, wenn er beim Root eine Adresse hinterlegt
      // hat (fire-and-forget, gedrosselt, opt-out). Kein Leak: Mail nur an den
      // Root-Verfasser dieses Threads.
      // Widerrufener/abgelaufener Link: die Antwort steht fuer die Owner-Leisten
      // im Thread, aber keine Mail — ihr Link fuehrte den Leser ins Leere.
      if (!H.isExpired(link)) {
        notify.maybeNotifyReaderReply(link, reply, shareLinks.getCommentById(parentId),
          shareLinks.listThreadReaderEmails(parentId)).catch(() => {});
      }
      recordUsageEvent({ userEmail: ownerEmail, event: 'comment.action', bookId: link.book_id, meta: { action: 'reply' } });
      emitBookMeta(link.book_id, 'comments');
      res.json(serializeCommentForOwner(reply));
    } catch (e) {
      logger.error('[share/api/reply POST] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // Owner antwortet in einem Thread eines Word-Rücklaufs (kein Token, keine
  // Leser-Benachrichtigung). `:id` = Kommentar, auf den geantwortet wird.
  router.post('/api/comments/:id/replies', requireSession, jsonBody, (req, res) => {
    const ownerEmail = sessionEmail(req);
    const target = parseInt(req.params.id, 10);
    if (!target) return res.status(400).json({ error_code: 'INVALID_ID' });
    const link = guardComment(req, res, target);
    if (!link) return;
    if (!link.isImport) return res.status(400).json({ error_code: 'NOT_IMPORT_COMMENT' });
    const body = String((req.body?.body || '')).trim();
    if (!body) return res.status(400).json({ error_code: 'BODY_REQUIRED' });
    if (body.length > H.BODY_MAX) return res.status(400).json({ error_code: 'BODY_TOO_LONG' });
    const parentId = shareLinks.resolveThreadRootId(target, link.origin);
    if (!parentId) return res.status(400).json({ error_code: 'INVALID_PARENT' });
    try {
      const reply = shareLinks.insertOwnerReply({ importId: link.origin.importId, parentId, authorEmail: ownerEmail, body });
      logger.info(`[share/api/reply] import=${link.origin.importId} book=${link.book_id} parent=${parentId}`);
      recordUsageEvent({ userEmail: ownerEmail, event: 'comment.action', bookId: link.book_id, meta: { action: 'reply' } });
      emitBookMeta(link.book_id, 'comments');
      res.json(serializeCommentForOwner(reply));
    } catch (e) {
      logger.error('[share/api/import-reply POST] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // Owner markiert einen Root-Thread als erledigt / oeffnet ihn wieder.
  router.patch('/api/comments/:id/resolve', requireSession, jsonBody, (req, res) => {
    const ownerEmail = sessionEmail(req);
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
    const link = guardComment(req, res, id);
    if (!link) return;
    const bookId = link.book_id;
    const resolved = req.body?.resolved !== false;
    try {
      const ok = shareLinks.setCommentResolved(id, link.origin, resolved);
      if (!ok) return res.status(404).json({ error_code: 'NOT_FOUND' });
      logger.info(`[share/comment] ${resolved ? 'resolve' : 'reopen'} id=${id} durch=owner`);
      recordUsageEvent({ userEmail: ownerEmail, event: 'comment.action', bookId, meta: { action: 'resolve' } });
      emitBookMeta(bookId, 'comments');
      // Zeile mitliefern: Erledigen lehnt einen offenen Vorschlag mit ab.
      res.json({ ok: true, resolved, comment: serializeCommentForOwner(shareLinks.getCommentById(id)) });
    } catch (e) {
      logger.error('[share/api/comments resolve PATCH] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  router.delete('/api/comments/:id', requireSession, (req, res) => {
    const ownerEmail = sessionEmail(req);
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
    const link = guardComment(req, res, id);
    if (!link) return;
    const bookId = link.book_id;
    try {
      const ok = shareLinks.deleteComment(id, link.origin);
      if (!ok) return res.status(404).json({ error_code: 'NOT_FOUND' });
      recordUsageEvent({ userEmail: ownerEmail, event: 'comment.action', bookId, meta: { action: 'delete' } });
      emitBookMeta(bookId, 'comments');
      res.json({ ok: true });
    } catch (e) {
      logger.error('[share/api/comments DELETE] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });
}

// Owner-Zugriff auf einen Word-Rücklauf (Importeur oder Buch-Owner), Regeln wie
// bei den Kommentaren eines Links.
function guardImport(req, res, importId) {
  return _commentAccess(req, res, _importAsOrigin(reviewImports.getImport(importId)), shareLinks.SHARE_CREATE_MIN_ROLE);
}

module.exports = { register, requireSession, ownLink, commentLink, guardComment, guardImport };
