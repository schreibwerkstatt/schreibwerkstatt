'use strict';
// Content-Route: Offline-Zwischenstände eines Abschnitts nachreichen
// (docs/revisionen.md → «Offline-Zwischenstände»). Schreibt nur Revisionen,
// nie den Abschnitt — der aktuelle Stand läuft über PUT /content/pages/:id.
// Web-only (Notebook-Editor), nicht im Client-Vertrag.

const contentStore = require('../../lib/content-store');
const { toIntId } = require('../../lib/validate');
const { setContext } = require('../../lib/log-context');
const { jsonBody, _guardPage, _fail } = require('./shared');

function register(router) {
  // POST /content/pages/:page_id/offline-revisions — { revisions: [{ html, at }] }
  // → { inserted, skipped }. editor-Rolle wie der Save; idempotent je Zeitpunkt.
  router.post('/pages/:page_id/offline-revisions', jsonBody, async (req, res) => {
    const pageId = toIntId(req.params.page_id);
    if (!pageId) return res.status(400).json({ error_code: 'INVALID_ID' });
    const bookId = _guardPage(req, res, pageId, 'editor');
    if (bookId == null) return;
    setContext({ book: bookId });
    const items = req.body?.revisions;
    if (!Array.isArray(items)) return res.status(400).json({ error_code: 'INVALID_BODY' });
    try {
      res.json(await contentStore.addOfflineRevisions(pageId, items, req));
    } catch (e) {
      if (e?.code === 'NOT_FOUND' || e?.status === 404) return res.status(404).json({ error_code: 'PAGE_NOT_FOUND' });
      _fail(res, e, 'POST /content/pages/:id/offline-revisions');
    }
  });
}

module.exports = { register };
