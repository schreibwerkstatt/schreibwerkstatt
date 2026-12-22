'use strict';
// Blog-Daten je Abschnitt (`page_blog_meta`, Migration 401): was ein Blog-
// Beitrag ausser Text und Titel-Werkstatt traegt. Anbieterneutral — WordPress
// und HubSpot lesen dieselbe Zeile (docs/blog-sync.md#blog-daten).
//
// Leeres Feld heisst „der Push laesst den Wert drueben stehen", nicht „leeren".
// Der Server normalisiert nur (Leerraum, Tag-Dubletten, Laengendeckel), er
// validiert nicht gegen einen Anbieter: was HubSpot oder WordPress ablehnt,
// meldet der Push.

const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');

/** Felder, die `setBlogMeta` annimmt (camelCase → Spalte). */
const BLOG_META_FIELDS = {
  seoTitle: 'seo_title',
  metaDescription: 'meta_description',
  slug: 'slug',
  tags: 'tags',
  featuredImageId: 'featured_image_id',
  featuredImageAlt: 'featured_image_alt',
  featuredImageOff: 'featured_image_off',
};

// Schutz gegen versehentlich eingefuegte Romane, keine Kanal-Limits.
const MAX_LEN = { seo_title: 300, meta_description: 1000, slug: 300, featured_image_alt: 500 };
const MAX_TAGS = 30;
const MAX_TAG_LEN = 100;

function _text(v, col) {
  if (v == null) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, MAX_LEN[col] || 1000) : null;
}

/** Slug: Kleinbuchstaben bleiben dem User ueberlassen, nur Leerraum wird zum
 *  Bindestrich und Zeichen ausserhalb von Buchstaben, Ziffern, `-`, `_`, `.`
 *  und `/` fallen weg. Ein HubSpot-Slug traegt oft den Blog-Pfad (`blog/titel`),
 *  darum bleibt `/`. Fuehrende/abschliessende Schraegstriche fallen. */
function normalizeSlug(v) {
  if (v == null) return null;
  // Bindestriche: mehrfache zusammen, keine an Segmentgrenzen (`Titel!? ` →
  // `Titel`, nicht `Titel-`).
  const s = String(v).trim().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}\-_./]/gu, '')
    .replace(/-{2,}/g, '-').replace(/-*\/-*/g, '/')
    .replace(/\/{2,}/g, '/').replace(/^[/-]+|[/-]+$/g, '');
  return s ? s.slice(0, MAX_LEN.slug) : null;
}

/** Tags: Array (oder komma-getrennter Text) → eindeutige, getrimmte Namen in
 *  Eingabe-Reihenfolge; Gross-/Kleinschreibung zaehlt fuer Dubletten nicht. */
function normalizeTags(v) {
  if (v == null) return [];
  const list = Array.isArray(v) ? v : String(v).split(',');
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const t = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_LEN);
    if (!t) continue;
    const k = t.toLocaleLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

function _parseTags(s) {
  if (!s) return [];
  try {
    const a = JSON.parse(s);
    return Array.isArray(a) ? a.filter(x => typeof x === 'string') : [];
  } catch { return []; }
}

function _row(r) {
  if (!r) return null;
  return {
    pageId: r.page_id,
    bookId: r.book_id,
    seoTitle: r.seo_title || '',
    metaDescription: r.meta_description || '',
    slug: r.slug || '',
    tags: _parseTags(r.tags),
    featuredImageId: r.featured_image_id ?? null,
    featuredImageAlt: r.featured_image_alt || '',
    featuredImageOff: !!r.featured_image_off,
    updatedAt: r.updated_at,
  };
}

const _stmtGet = db.prepare('SELECT * FROM page_blog_meta WHERE page_id = ?');

/** Blog-Daten eines Abschnitts oder null (nie gesetzt). */
function getBlogMeta(pageId) {
  return _row(_stmtGet.get(parseInt(pageId, 10)));
}

/** Stempel der letzten Aenderung (lokaler Edit fuer Sync-Status und Pull), oder null. */
function blogMetaUpdatedAt(pageId) {
  return db.prepare('SELECT updated_at FROM page_blog_meta WHERE page_id = ?').get(parseInt(pageId, 10))?.updated_at || null;
}

/** Alle Blog-Daten eines Buchs, Map pageId → Zeile (Sync-Status, Export). */
function listBlogMetaForBook(bookId) {
  const out = new Map();
  for (const r of db.prepare('SELECT * FROM page_blog_meta WHERE book_id = ?').all(parseInt(bookId, 10))) {
    out.set(r.page_id, _row(r));
  }
  return out;
}

/** Gehoert das Bild zu diesem Abschnitt? Ein Beitragsbild ist immer ein
 *  Abschnittsbild — sonst koennte ein Abschnitt das Bild eines fremden Buchs
 *  zum Hochladen anbieten. */
function _imageOfPage(imageId, pageId) {
  return !!db.prepare('SELECT 1 FROM page_images WHERE id = ? AND page_id = ?').get(imageId, pageId);
}

/**
 * Felder setzen (Teil-Update, nur die mitgegebenen). Liefert die neue Zeile.
 * Wirft `{ code: 'BLOG_META_IMAGE_INVALID' }`, wenn das Beitragsbild nicht zum
 * Abschnitt gehoert. Ein Patch ohne Aenderung schreibt nicht (kein neuer
 * Stempel → kein Schein-Edit im Sync-Status).
 */
function setBlogMeta(pageId, bookId, patch, userEmail = null) {
  const pid = parseInt(pageId, 10);
  const bid = parseInt(bookId, 10);
  const cur = _stmtGet.get(pid) || null;
  const next = {};
  for (const [key, col] of Object.entries(BLOG_META_FIELDS)) {
    if (!patch || !Object.prototype.hasOwnProperty.call(patch, key)) continue;
    const v = patch[key];
    if (col === 'tags') {
      const tags = normalizeTags(v);
      next.tags = tags.length ? JSON.stringify(tags) : null;
    } else if (col === 'slug') {
      next.slug = normalizeSlug(v);
    } else if (col === 'featured_image_id') {
      const id = v == null || v === '' ? null : parseInt(v, 10);
      if (id != null && (!Number.isInteger(id) || id <= 0 || !_imageOfPage(id, pid))) {
        throw Object.assign(new Error('BLOG_META_IMAGE_INVALID'), { code: 'BLOG_META_IMAGE_INVALID' });
      }
      next.featured_image_id = id;
    } else if (col === 'featured_image_off') {
      next.featured_image_off = v ? 1 : 0;
    } else {
      next[col] = _text(v, col);
    }
  }
  const changed = Object.keys(next).filter(col => (cur ? cur[col] : (col === 'featured_image_off' ? 0 : null)) !== next[col]);
  if (!changed.length) return _row(cur);
  if (!cur) {
    db.prepare(`INSERT INTO page_blog_meta (page_id, book_id, updated_by, updated_at) VALUES (?, ?, ?, ${NOW_ISO_SQL})`)
      .run(pid, bid, userEmail || null);
  }
  const sets = changed.map(col => `${col} = @${col}`).join(', ');
  const params = { page_id: pid, updated_by: userEmail || null };
  for (const col of changed) params[col] = next[col];
  db.prepare(`UPDATE page_blog_meta SET ${sets}, updated_by = @updated_by, updated_at = ${NOW_ISO_SQL} WHERE page_id = @page_id`).run(params);
  return _row(_stmtGet.get(pid));
}

module.exports = {
  BLOG_META_FIELDS, getBlogMeta, blogMetaUpdatedAt, listBlogMetaForBook, setBlogMeta,
  normalizeSlug, normalizeTags,
};
