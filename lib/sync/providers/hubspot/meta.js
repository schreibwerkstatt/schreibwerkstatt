'use strict';
// Blog-Daten (db/blog-meta.js) ↔ HubSpot-Post-Felder. Teil des Adapters
// ../hubspot.js; Regeln: docs/hubspot-sync.md#blog-daten.
//
//   App                         HubSpot
//   seoTitle   (leer = Titel)   htmlTitle
//   metaDescription (leer = Teaser) metaDescription
//   slug                        slug (beim Anlegen sonst aus dem Titel)
//   tags (Namen)                tagIds (fehlende Tags legt der Push an)
//   featuredImage + Alt         featuredImage, featuredImageAltText, useFeaturedImage
//   featuredImageOff            useFeaturedImage: false
//
// Ein leeres Feld schickt der Push nicht: drueben bleibt, was dort steht.
// Zurueck (Import, Pull, „HubSpot uebernehmen") schreibt `applyRemoteMeta` die
// Werte des Posts in die Blog-Daten — nur, was vom App-Standard abweicht
// (SEO-Titel ≠ Titel, Meta-Description ≠ Teaser), sonst ueberschriebe ein
// spaeterer Teaser-Edit die Meta-Description nie mehr.

const crypto = require('crypto');
const { getBlogMeta, setBlogMeta } = require('../../../../db/blog-meta');
const { getHeadline } = require('../../../../db/headline');
const { mirrorRemoteImages } = require('../../image-mirror');

const pageImageSrc = (id) => `/content/page-image/${id}`;
const PAGE_IMAGE_RE = /^\/content\/page-image\/(\d+)$/;

/**
 * Fingerabdruck eines Post-/Entwurfs-Objekts: Text, Titel und alle Blog-Daten.
 * Veroeffentlichen oder Planen bewegt `updated`, aber nichts davon — gleicher
 * Fingerabdruck heisst „drueben hat niemand etwas geaendert". '' = nicht
 * bestimmbar (Objekt ohne `postBody`), dann entscheidet der Stempel allein.
 */
function hubspotContentHash(post) {
  if (!post || post.postBody == null) return '';
  const s = (v) => String(v ?? '').replace(/\r\n?/g, '\n').trim();
  const tags = (Array.isArray(post.tagIds) ? post.tagIds : []).map(String).sort();
  return crypto.createHash('sha256').update(JSON.stringify([
    s(post.postBody), s(post.name), s(post.htmlTitle), s(post.postSummary), s(post.metaDescription),
    s(post.slug), tags, s(post.featuredImage), s(post.featuredImageAltText), post.useFeaturedImage !== false,
  ])).digest('hex');
}

/** Tag-Index des Portals (Name klein → ID, ID → Name), einmal je Job. */
async function _tagIndex(client, state) {
  if (state && state.tagIndex) return state.tagIndex;
  const byName = new Map();
  const byId = new Map();
  for (const t of await client.listTags()) {
    if (!t || t.id == null || !t.name || t.deletedAt) continue;
    const id = String(t.id);
    byId.set(id, String(t.name));
    const k = String(t.name).toLocaleLowerCase();
    if (!byName.has(k)) byName.set(k, id);
  }
  const idx = { byName, byId };
  if (state) state.tagIndex = idx;
  return idx;
}

/** Tag-Namen → IDs; fehlende Tags legt der Push an (Scope `content`). */
async function resolveTagIds(client, state, names, logger = null) {
  if (!Array.isArray(names) || !names.length) return [];
  const idx = await _tagIndex(client, state);
  const ids = [];
  for (const name of names) {
    const k = String(name).toLocaleLowerCase();
    let id = idx.byName.get(k);
    if (!id) {
      const created = await client.createTag(name);
      if (created?.id == null) throw Object.assign(new Error('HUBSPOT_TAG_FAILED'), { code: 'HUBSPOT_TAG_FAILED' });
      id = String(created.id);
      idx.byName.set(k, id);
      idx.byId.set(id, String(name));
      logger?.info?.(`HubSpot-Push: Tag "${name}" angelegt (${id})`);
    }
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Tag-IDs → Namen (Zuruecklesen). Unbekannte IDs fallen weg. */
async function tagNamesOf(client, state, tagIds) {
  if (!Array.isArray(tagIds) || !tagIds.length) return [];
  const idx = await _tagIndex(client, state);
  return tagIds.map(id => idx.byId.get(String(id))).filter(Boolean);
}

/**
 * Felder fuer Create/Update aus Blog-Daten und Titel. `metaDescription` ist
 * schon aufgeloest (Blog-Daten, sonst Teaser — routes/jobs/sync/push.js);
 * `featured` das hochgeladene Beitragsbild (`{ src }`) oder null; `tagIds` die
 * aufgeloesten IDs. Was leer ist, fehlt im Ergebnis.
 */
function metaFields({ meta = null, title = '', metaDescription = '', featured = null, tagIds = [] }) {
  const out = { htmlTitle: String(meta?.seoTitle || '').trim() || title };
  const desc = String(metaDescription || '').trim();
  if (desc) out.metaDescription = desc;
  if (tagIds.length) out.tagIds = tagIds;
  if (featured?.src) {
    out.featuredImage = featured.src;
    out.featuredImageAltText = String(meta?.featuredImageAlt || '');
    out.useFeaturedImage = true;
  } else if (meta?.featuredImageOff) {
    out.useFeaturedImage = false;
  }
  return out;
}

/**
 * Blog-Daten fuer den Push vorbereiten: Beitragsbild hochladen (ueber den
 * Bild-Resolver des Pushs, also mit Bild-Cache — ein gespiegeltes Beitragsbild
 * bekommt seine Original-Adresse zurueck) und Tags aufloesen. Ein Beitragsbild,
 * das sich nicht hochladen laesst, fehlt (Warnung im Log), der Push laeuft.
 */
async function prepareMeta({ client, state, meta, logger = null }) {
  if (!meta) return { featured: null, tagIds: [] };
  let featured = null;
  if (meta.featuredImageId && !meta.featuredImageOff && typeof state.resolveImage === 'function') {
    const r = await state.resolveImage(pageImageSrc(meta.featuredImageId), { alt: meta.featuredImageAlt || '' });
    if (r?.src) featured = r;
    else logger?.warn?.(`HubSpot-Push: Beitragsbild ${meta.featuredImageId} nicht hochgeladen, Post ohne neues Beitragsbild`);
  }
  const tagIds = await resolveTagIds(client, state, meta.tags || [], logger);
  return { featured, tagIds };
}

/**
 * Blog-Daten eines Abschnitts aus einem Post setzen (Import, Pull, „HubSpot
 * uebernehmen"). Das Beitragsbild wird wie die Bilder im Text gespiegelt
 * (Abschnittsbild + Bild-Cache auf die Original-Adresse), ein schon
 * gespiegeltes wiederverwendet. `client` fuer die Tag-Namen; ohne Client
 * bleiben die Tags unangetastet. Liefert die neue Zeile oder null.
 */
async function applyRemoteMeta({
  pageId, bookId, post, userEmail = null, client = null, state = null,
  cache = null, signal = null, logger = null, fetchImpl = null,
}) {
  if (!post || !pageId) return null;
  const cur = getBlogMeta(pageId);
  const hl = getHeadline(pageId);
  const patch = {};
  const name = String(post.name || '').trim();
  const html = String(post.htmlTitle || '').trim();
  patch.seoTitle = html && html !== name ? html : '';
  const desc = String(post.metaDescription || '').trim();
  const teaser = String(hl?.teaser || '').replace(/\s+/g, ' ').trim();
  patch.metaDescription = desc && desc !== teaser ? desc : '';
  if (post.slug != null) patch.slug = String(post.slug || '');
  if (client) {
    try { patch.tags = await tagNamesOf(client, state, post.tagIds || []); }
    catch (e) { logger?.warn?.(`HubSpot: Tag-Namen fuer Post ${post.id} nicht lesbar: ${e.code || e.message}`); }
  }
  const img = String(post.featuredImage || '').trim();
  if (post.useFeaturedImage === false) {
    patch.featuredImageOff = true;
  } else if (/^https?:\/\//i.test(img)) {
    patch.featuredImageOff = false;
    patch.featuredImageAlt = String(post.featuredImageAltText || '');
    const previousHtml = cur?.featuredImageId ? `<img src="${pageImageSrc(cur.featuredImageId)}">` : '';
    try {
      const m = await mirrorRemoteImages({
        html: `<p><img src="${img.replace(/"/g, '&quot;')}" alt=""></p>`,
        pageId, bookId, previousHtml, cache, signal, logger, logTag: 'HubSpot-Beitragsbild', fetchImpl,
      });
      const src = /src="([^"]+)"/.exec(m.html)?.[1] || '';
      const pm = PAGE_IMAGE_RE.exec(src);
      if (pm) patch.featuredImageId = parseInt(pm[1], 10);
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      logger?.warn?.(`HubSpot: Beitragsbild von Post ${post.id} nicht uebernommen: ${e.message}`);
    }
  } else if (!img) {
    patch.featuredImageId = null;
  }
  return setBlogMeta(pageId, bookId, patch, userEmail);
}

module.exports = {
  hubspotContentHash, resolveTagIds, tagNamesOf, metaFields, prepareMeta, applyRemoteMeta,
};
