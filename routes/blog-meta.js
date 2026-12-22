'use strict';
// Blog-Daten je Abschnitt (db/blog-meta.js, docs/blog-sync.md#blog-daten):
//   GET /blog-meta/pages/:page_id       — Felder + Bilder des Abschnitts
//                                         (Auswahl des Beitragsbilds); viewer
//   PUT /blog-meta/pages/:page_id       — Teil-Update der Felder; editor
//   GET /blog-meta/books/:book_id/tags  — Schlagwort-Vorschlaege: im Buch
//                                         benutzte + die Tags des HubSpot-Blogs
// Nur Buchtyp «Blog». Beide Syncs lesen dieselbe Zeile beim Push.

const express = require('express');
const { guardBook, aclParamGuard, sessionEmail } = require('../lib/acl');
const { toIntId } = require('../lib/validate');
const { bookParamHandler } = require('../lib/log-context');
const { resolvePageBookId } = require('../lib/content-ownership');
const { getBookSettings } = require('../db/schema');
const { isBlogBook } = require('../lib/buchtyp');
const { getBlogMeta, setBlogMeta, listBlogMetaForBook, BLOG_META_FIELDS } = require('../db/blog-meta');
const { listPageImages } = require('../db/page-images');
const hubspot = require('../db/hubspot');
const { createHubspotClient } = require('../lib/hubspot-client');
const logger = require('../logger');

const router = express.Router();
const jsonBody = express.json({ limit: '64kb' });

router.param('book_id', bookParamHandler);

const EMPTY = {
  seoTitle: null, metaDescription: null, slug: null, tags: [],
  featuredImageId: null, featuredImageAlt: null, featuredImageOff: false, updatedAt: null,
};

// Antwortet selbst (400/404/401/403) und liefert dann null, sonst die Buch-ID.
function _guardBlogPage(req, res, minRole) {
  const pageId = toIntId(req.params.page_id);
  if (!pageId) { res.status(400).json({ error_code: 'INVALID_PAGE_ID' }); return null; }
  const bookId = resolvePageBookId(pageId);
  if (!bookId) { res.status(404).json({ error_code: 'PAGE_NOT_FOUND' }); return null; }
  if (!guardBook(req, res, bookId, minRole)) return null;
  if (!isBlogBook(getBookSettings(bookId, sessionEmail(req)))) {
    res.status(400).json({ error_code: 'BLOG_META_REQUIRES_BLOG_TYPE' });
    return null;
  }
  return { pageId, bookId };
}

function _payload(pageId) {
  const meta = getBlogMeta(pageId);
  return {
    meta: meta ? { ...EMPTY, ...meta } : { ...EMPTY },
    images: listPageImages(pageId).map(i => ({
      id: i.id, url: `/content/page-image/${i.id}`, width: i.width, height: i.height,
    })),
  };
}

router.get('/pages/:page_id', (req, res) => {
  const g = _guardBlogPage(req, res, 'viewer');
  if (!g) return;
  res.json(_payload(g.pageId));
});

router.put('/pages/:page_id', jsonBody, (req, res) => {
  const g = _guardBlogPage(req, res, 'editor');
  if (!g) return;
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const patch = {};
  for (const key of Object.keys(BLOG_META_FIELDS)) {
    if (Object.prototype.hasOwnProperty.call(body, key)) patch[key] = body[key];
  }
  try {
    setBlogMeta(g.pageId, g.bookId, patch, sessionEmail(req));
  } catch (e) {
    if (e?.code === 'BLOG_META_IMAGE_INVALID') return res.status(400).json({ error_code: e.code });
    throw e;
  }
  res.json(_payload(g.pageId));
});

// HubSpot-Tags je Verbindung kurz merken: die Vorschlagsliste laedt bei jedem
// Oeffnen der Blog-Daten, ein Blog hat selten neue Tags.
const TAG_CACHE_MS = 10 * 60 * 1000;
const _hubspotTags = new Map(); // connId → { at, names }

async function _remoteTags(bookId) {
  const conn = hubspot.getConnection(bookId);
  if (!conn?.token) return [];
  const hit = _hubspotTags.get(conn.id);
  if (hit && Date.now() - hit.at < TAG_CACHE_MS) return hit.names;
  try {
    const tags = await createHubspotClient({ token: conn.token }).listTags();
    const names = tags.map(t => String(t?.name || '').trim()).filter(Boolean);
    _hubspotTags.set(conn.id, { at: Date.now(), names });
    return names;
  } catch (e) {
    logger.warn(`Blog-Daten: HubSpot-Tags nicht ladbar: ${e.code || e.message}`);
    return [];
  }
}

router.get('/books/:book_id/tags', aclParamGuard('viewer'), async (req, res) => {
  const bookId = req.bookId;
  const seen = new Map();
  for (const meta of listBlogMetaForBook(bookId).values()) {
    for (const t of meta.tags || []) if (!seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  }
  for (const t of await _remoteTags(bookId)) if (!seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  // Sortiert der Client (compareText, Kollation der UI-Sprache).
  res.json({ tags: [...seen.values()] });
});

module.exports = router;
