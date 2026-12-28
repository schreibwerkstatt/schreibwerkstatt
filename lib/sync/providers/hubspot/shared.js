'use strict';
// Helfer des HubSpot-Adapters (../hubspot.js), die Import, Push, Pull und
// Bilder-Nachzug teilen: Post-Datum/-Titel, Bild-Cache, Push-Sperre
// (strukturell, fehlende Bilder, fehlende CTAs), Link uebernehmen, Bild-Spiegel,
// Verzeichnis-Titel.

const hubspot = require('../../../../db/hubspot');
const { postUpdatedAt } = require('../../../hubspot-client');
const { embedCtaKeys } = require('../../../hubspot-html');
const { hubspotLockedParts, hubspotImageSrcs, hubspotEmbeddableCtaKeys } = require('../../../blog-html');
const { mirrorRemoteImages, appImageRemoteMap, remoteImageKey } = require('../../image-mirror');
const bibliography = require('../../../bibliography');
const { bibliographyVisible } = bibliography;
const moduleLogger = require('../../../../logger');
const { getCachedMedia, putCachedMedia } = require('../../../../db/sync-media-cache');
const { hubspotContentHash } = require('./meta');

// Hosts, auf denen HubSpot Dateien ausliefert — dort liegende Bilder werden
// nicht erneut hochgeladen. Dazu jede Adresse unter `/hubfs/` bzw.
// `/hs-fs/hubfs/`: so liefert HubSpot den File-Manager auch auf der eigenen
// Domain des Blogs aus.
const HUBSPOT_FILE_HOST_RE = /(^|\.)(hubspotusercontent[\w-]*\.net|hubspot\.net|hubfs\.net|hs-sites\.com)$/i;
const HUBSPOT_FILE_PATH_RE = /^\/(hs-fs\/)?hubfs\//i;

function isHubspotHosted(url) {
  return HUBSPOT_FILE_HOST_RE.test(url.hostname) || HUBSPOT_FILE_PATH_RE.test(url.pathname);
}

// Datum eines Posts fuer Seitenname und Jahres-Kapitel.
function postDate(post) {
  return String(post?.publishDate || post?.created || post?.createdAt || post?.updated || '');
}

/** Post-Titel. `name` ist der Titel des Beitrags; `htmlTitle` der SEO-/Tab-
 *  Titel und traegt oft einen Zusatz wie « | Blogname» — nur Rueckfall. */
function postTitle(post) {
  return String(post?.name || post?.htmlTitle || '').trim();
}

// Bild-Cache einer Verbindung als `{ get, put }` (Push-Resolver und Spiegel).
function _mediaCache(hubId) {
  const owner = { hubId };
  return { get: (k) => getCachedMedia(owner, k), put: (k, v) => putCachedMedia(owner, k, v) };
}

/** Kennung der Sperre „Bild fehlt im Abschnitt" (Frontend: sync.locked.image_missing). */
const IMAGE_MISSING = 'image-missing';

/**
 * Bilder des Entwurfs, die der Abschnitt nicht traegt (weder als beim Ziel
 * gehostete Adresse noch als gespiegeltes Abschnittsbild mit Cache-Eintrag).
 * Ein Push ersetzte den Body und loeschte sie im Post. Typischer Fall: ein vor
 * dem Bild-Spiegel importierter Post (Bilder-Nachzug behebt das).
 */
async function missingImageCount(postBody, { html, bookId, hubId }) {
  const remote = await hubspotImageSrcs(postBody);
  if (!remote.length) return 0;
  const cache = _mediaCache(hubId);
  const local = appImageRemoteMap(html || '', { bookId, cacheGet: cache.get });
  return remote.filter(src => !local.has(remoteImageKey(src))).length;
}

/** Kennung der Sperre „CTA fehlt im Abschnitt" (Frontend: sync.locked.cta_missing). */
const CTA_MISSING = 'cta-missing';

/**
 * CTA-Bloecke mitten im Entwurf, die der Abschnitt nicht als Platzhalter
 * traegt (lib/hubspot-html/cta.js). Ein Push ersetzte den Body und loeschte
 * sie. Typischer Fall: ein Post, der vor den CTA-Platzhaltern importiert wurde
 * (der Nachzug „Bilder und CTAs nachholen" behebt das). Der Rand am Ende zaehlt
 * nicht — ihn erhaelt `update` ohnehin.
 */
async function missingCtaCount(postBody, { html }) {
  const remote = await hubspotEmbeddableCtaKeys(postBody);
  if (!remote.length) return 0;
  const local = embedCtaKeys(html || '');
  return remote.filter(k => !local.has(k)).length;
}

/** Strukturelle Sperre aus einem Post-Body (ohne Bildabgleich). Der Rand am
 *  Ende (CTA/Modul nach dem letzten Inhalt) sperrt nicht: `update` erhaelt ihn. */
async function structuralLocks(post) {
  return hubspotLockedParts(post?.postBody || '');
}

/** Sperre am Link setzen (ersetzt die bisherige). */
function _writeLocks(pageId, parts) {
  hubspot.setLockedBlocks(pageId, parts);
}

/** Link auf einen schon bestehenden Post schreiben (Wieder-Anschluss beim
 *  Import, unverknuepfter Entwurf gleichen Titels beim Push). `lastPushedAt` =
 *  Stand des Abschnitts, der als gemeinsamer Stand gilt; `conflict` → der User
 *  entscheidet im Diff. Die strukturelle Sperre kommt gleich mit. */
async function _adoptLink({ conn, pageId, post, lastPushedAt, conflict, defaultState = null }) {
  const locks = await structuralLocks(post);
  hubspot.upsertLink({
    pageId,
    hubId: conn.id,
    hubspotPostId: post.id,
    hubspotState: post.state || post.currentState || defaultState,
    hubspotCreatedAt: post.created || post.createdAt || post.publishDate || null,
    hubspotUpdatedAt: postUpdatedAt(post) || null,
    lastPushedAt: lastPushedAt || null,
    hubspotUrl: post.url || post.absoluteUrl || null,
    contentHash: hubspotContentHash(post) || null,
    previewKey: post.previewKey || null,
  });
  if (conflict) hubspot.setConflictState(pageId, 'detected');
  _writeLocks(pageId, locks);
}

/** Bilder eines zurueckgelesenen Stands in den Abschnitt spiegeln. */
async function _mirror({ html, pageId, bookId, hubId, previousHtml = '', signal = null, logger = null }) {
  return mirrorRemoteImages({
    html, pageId, bookId, previousHtml, signal, logger,
    cache: _mediaCache(hubId), logTag: 'HubSpot-Bilder',
  });
}

/** Verzeichnis-Titel dieses Abschnitts (Rueckfall beim Herausschneiden, falls
 *  HubSpot die Marker-Klasse strich). '' ohne Verzeichnis im Blog. */
async function _bibTitle(bookId, pageId, userEmail) {
  try {
    const bib = await bibliography.buildBibliography({ bookId, pageIds: [pageId], userEmail });
    return bib?.inBlog && bibliographyVisible(bib) ? String(bib.title || '') : '';
  } catch (e) {
    // Ohne Titel faellt nur der Rueckfall ohne Marker-Klasse weg; der Rest laeuft.
    moduleLogger.warn(`HubSpot: Verzeichnis-Titel für Abschnitt ${pageId} (Buch ${bookId}) nicht ermittelbar: ${e?.message || e}`);
    return '';
  }
}

module.exports = {
  isHubspotHosted, postDate, postTitle, _mediaCache, IMAGE_MISSING, missingImageCount,
  CTA_MISSING, missingCtaCount, structuralLocks, _writeLocks, _adoptLink, _mirror, _bibTitle,
};
