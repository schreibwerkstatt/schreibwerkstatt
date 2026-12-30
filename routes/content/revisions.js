'use strict';
// Content-Routen: Abschnitts-Revisionen (docs/revisionen.md → «Routen»).
// Schreib-Hook lebt in der content-store-Facade (jeder erfolgreiche
// savePage → page_revisions-Row). Hier nur Lese-Pfad, Restore und Anheften.

const contentStore = require('../../lib/content-store');
const pageRevisions = require('../../db/page-revisions');
const bookAccess = require('../../db/book-access');
const { toIntId } = require('../../lib/validate');
const { sessionEmail } = require('../../lib/acl');
const { stripActiveContent } = require('../../lib/html-clean');
const { recordUsageEvent } = require('../../lib/usage-events');
const logger = require('../../logger');
const { jsonBody, _guardPage, _fail, _sendSanitizeFailed, _publicPayload, _pageConflictPayload, _logStamp } = require('./shared');

function register(router) {
  // GET /content/pages/:page_id/revisions — Liste (ohne body_html).
  // Keyset-Paginierung ueber `before` (created_at der letzten gelieferten
  // Revision) + `before_id` (Tie-Break). `has_more` sagt, ob dahinter noch etwas
  // liegt, `total` ist die Gesamtzahl fuer die Seite. `older` ist die
  // Vorgaengerin der aeltesten gelieferten Revision (Meta, nur bei `has_more`),
  // `pinned` die angehefteten Revisionen der Seite — nur auf der ersten Seite,
  // weil sie unabhaengig vom Fenster sichtbar bleiben sollen.
  // Why `total`: die Liste zeigt ein Fenster, nicht alles — das `raw`-Bucket der
  // Retention (db/page-revisions.js#pruneTiered) haelt jeden Autosave der
  // letzten 24 h, ein Schreibtag fuellt das Fenster also allein. Ohne `total`
  // waere sowohl die Kopfzeile ("N Revisionen") als auch die Revisionsnummer im
  // Viewer eine Aussage ueber das Fenster und wuerde beim Nachladen springen.
  router.get('/pages/:page_id/revisions', async (req, res) => {
    const pageId = toIntId(req.params.page_id);
    if (!pageId) return res.status(400).json({ error_code: 'INVALID_PAGE_ID' });
    if (_guardPage(req, res, pageId, 'viewer') == null) return;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
    const before = typeof req.query.before === 'string' && req.query.before ? req.query.before : null;
    const beforeId = toIntId(req.query.before_id);
    // Cursor nur mit BEIDEN Feldern: ein halber Cursor waere stillschweigend
    // eine Anfrage von vorne und wuerde beim Nachladen Duplikate anhaengen.
    const cursor = before && beforeId ? { before, beforeId } : {};
    const { revisions, hasMore, older } = pageRevisions.listForPageKeyset(pageId, { limit, ...cursor });
    res.json({
      revisions, has_more: hasMore, older,
      total: pageRevisions.countForPage(pageId),
      ...(cursor.before ? {} : { pinned: pageRevisions.listPinned(pageId) }),
    });
  });

  // GET /content/pages/:page_id/revisions/:rev_id — Voller Body fuer Vorschau,
  // dazu `prev` (Meta der unmittelbaren Vorgaengerin oder null) fuer den
  // Vergleich, wenn der Client die Vorgaengerin nicht geladen hat.
  // `stripActiveContent` beim Ausliefern: alte Revisionen stammen teils aus der
  // Zeit vor dem Sanitizer im Schreibpfad und gehen im Viewer per x-html raus.
  router.get('/pages/:page_id/revisions/:rev_id', async (req, res) => {
    const pageId = toIntId(req.params.page_id);
    const revId = toIntId(req.params.rev_id);
    if (!pageId || !revId) return res.status(400).json({ error_code: 'INVALID_ID' });
    if (_guardPage(req, res, pageId, 'viewer') == null) return;
    const rev = pageRevisions.get(revId);
    if (!rev || rev.page_id !== pageId) return res.status(404).json({ error_code: 'REVISION_NOT_FOUND' });
    res.json({
      revision: { ...rev, body_html: stripActiveContent(rev.body_html) },
      prev: pageRevisions.prevOf(rev),
    });
  });

  // POST /content/pages/:page_id/revisions/:rev_id/restore — Body der Revision
  // wird via Facade als neue Revision (source='restore', Summary
  // `restored from #<rev_id>`) zurueckgeschrieben.
  // Page-Lock + editor-Rolle wie der normale Save-Pfad.
  // Optional `expected_updated_at` im Body: der Stand, den der User vor sich
  // hatte. Hat inzwischen jemand anders gespeichert → 409 PAGE_CONFLICT (Form
  // wie `PUT /content/pages/:id`), nichts geschrieben; ohne Stempel (bewusst
  // erzwungen) wird überschrieben.
  router.post('/pages/:page_id/revisions/:rev_id/restore', jsonBody, async (req, res) => {
    const pageId = toIntId(req.params.page_id);
    const revId = toIntId(req.params.rev_id);
    if (!pageId || !revId) return res.status(400).json({ error_code: 'INVALID_ID' });
    const bookId = _guardPage(req, res, pageId, 'editor');
    if (bookId == null) return;
    const email = sessionEmail(req);
    const blocking = bookAccess.getBlockingLockFor(pageId, email);
    if (blocking) return res.status(423).json({
      error_code: 'PAGE_LOCKED',
      locked_by_email: blocking.locked_by_email,
      expires_at: blocking.expires_at,
    });
    const rev = pageRevisions.get(revId);
    if (!rev || rev.page_id !== pageId) return res.status(404).json({ error_code: 'REVISION_NOT_FOUND' });
    const expected = req.body?.expected_updated_at;
    if (expected != null && typeof expected !== 'string') return res.status(400).json({ error_code: 'INVALID_EXPECTED_UPDATED_AT' });
    try {
      // Ziel gleich dem gespeicherten Stand (kanonisch, also auch bis auf
      // Block-IDs): nichts schreiben, `unchanged` melden. Alte Block-IDs
      // zurueckzuholen aenderte nichts Sichtbares, braeche aber Anker an den
      // aktuellen Bloecken; und ein «wiederhergestellt» ohne Wirkung zaehlte
      // als Restore in der Nutzung.
      const current = await contentStore.loadPage(pageId, req);
      if (current && pageRevisions.sameContent(current.html || '', rev.body_html)) {
        logger.info(`Revision #${revId} entspricht dem aktuellen Stand von Seite ${pageId} — nichts wiederhergestellt.`);
        return res.json({ ok: true, page: _publicPayload(current), restored_from: revId, unchanged: true });
      }
      // Block-IDs, die inzwischen ein anderer Abschnitt traegt (Revision von
      // vor dem Teilen/Zusammenfuehren), fallen weg — sonst stuenden zwei
      // Abschnitte unter einem Anker. Die Bloecke bekommen beim Speichern
      // frische IDs.
      const html = await contentStore.dropForeignBlockIds(bookId, pageId, rev.body_html);
      const saved = await contentStore.savePage(
        pageId,
        { html, source: 'restore', summary: `restored from #${revId}`, ...(expected ? { expected_updated_at: expected } : {}) },
        req,
      );
      logger.info(`Revision wiederhergestellt: Seite ${pageId} aus Revision #${revId} vom ${rev.created_at} (${rev.source}), neu ${saved?.updated_at || '-'}.`);
      recordUsageEvent({ event: 'revision.restore', userEmail: email, bookId, meta: { ageBucket: _revisionAgeBucket(rev.created_at) } });
      res.json({ ok: true, page: _publicPayload(saved), restored_from: revId });
    } catch (e) {
      if (e.code === 'EMPTY_BODY') return res.status(400).json({ error_code: 'EMPTY_BODY' });
      if (e.code === 'PAGE_CONFLICT') {
        logger.info(`PAGE_CONFLICT Seite ${pageId}: Revisions-Restore #${revId} erwartete ${_logStamp(expected)}, Server ${e.serverUpdatedAt} (Geraet ${e.serverEditorDevice || e.serverEditorEmail || '-'}) — nichts wiederhergestellt.`);
        return res.status(409).json(_pageConflictPayload(e, email));
      }
      if (_sendSanitizeFailed(res, e)) return;
      _fail(res, e, 'POST /content/pages/:id/revisions/:rev/restore');
    }
  });

  // Alter der wiederhergestellten Revision fuer das Nutzungs-Event: wie weit
  // gehen Leute zurueck? Grenzen folgen grob der Retention (24 h ungeduennt).
  function _revisionAgeBucket(createdAt) {
    const age = Date.now() - Date.parse(createdAt || '');
    if (!Number.isFinite(age)) return undefined;
    if (age <= 3600e3) return 'hour';
    if (age <= 86400e3) return 'day';
    if (age <= 7 * 86400e3) return 'week';
    return 'older';
  }

  // PATCH /content/pages/:page_id/revisions/:rev_id — anheften/loesen + Name.
  // Body: { pinned: bool, label?: string|null }. Ohne `label` bleibt der Name,
  // `null` loescht ihn. Angeheftete Revisionen nimmt die
  // Retention aus (db/page-revisions.js#pruneTiered). editor-Rolle: das
  // Anheften entscheidet, was dauerhaft bleibt — fuer alle Mitglieder.
  router.patch('/pages/:page_id/revisions/:rev_id', jsonBody, async (req, res) => {
    const pageId = toIntId(req.params.page_id);
    const revId = toIntId(req.params.rev_id);
    if (!pageId || !revId) return res.status(400).json({ error_code: 'INVALID_ID' });
    const bookId = _guardPage(req, res, pageId, 'editor');
    if (bookId == null) return;
    if (typeof req.body?.pinned !== 'boolean') return res.status(400).json({ error_code: 'PINNED_REQUIRED' });
    const label = req.body.label;
    if (label != null && typeof label !== 'string') return res.status(400).json({ error_code: 'INVALID_LABEL' });
    const rev = pageRevisions.get(revId);
    if (!rev || rev.page_id !== pageId) return res.status(404).json({ error_code: 'REVISION_NOT_FOUND' });
    try {
      const updated = pageRevisions.setPin(revId, { pinned: req.body.pinned, label });
      const action = !req.body.pinned ? 'unpin' : (rev.pinned ? 'rename' : 'pin');
      logger.info(`Revision ${{ pin: 'angeheftet', unpin: 'gelöst', rename: 'umbenannt' }[action]}: Seite ${pageId} Revision #${revId}${updated?.label ? ` «${updated.label}»` : ''}.`);
      recordUsageEvent({ event: 'revision.pin', userEmail: sessionEmail(req), bookId, meta: { action, named: updated?.label ? 'yes' : 'no' } });
      const { body_html: _omit, ...meta } = updated;
      res.json({ revision: meta });
    } catch (e) {
      _fail(res, e, 'PATCH /content/pages/:id/revisions/:rev');
    }
  });
}

module.exports = { register };
