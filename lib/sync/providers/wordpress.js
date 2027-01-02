'use strict';
// Sync-Adapter WordPress. Die generischen Teile — Push-Schleife, Abgleich,
// Job-Routen, /status|/links|/remote|/resolve — liegen in lib/sync/,
// routes/jobs/sync/ und routes/sync-router.js; hier steht nur, was WordPress
// anders macht. Vertrag der Adapter: routes/jobs/sync/push.js (Kopfkommentar).

const blogs = require('../../../db/blogs');
const { createWpClient, isWpGone } = require('../../wp-client');
const { appToWpHtmlWithMedia } = require('../../wp-html');
const { wpToAppHtml, wpLossyBlocks } = require('../../blog-html');
const { makeImageResolver } = require('../../wp-media');
const { applyPostToPage } = require('../../blog-pull');
const { wpTitleText } = require('../../blog-title');
const { assertBlogBook } = require('../../buchtyp');
const { codedError } = require('../request');
const { plainText } = require('../relink');
const { wpContentHash, sameRemoteContent } = require('../../blog-merge');
const { slugify } = require('../../slug');
const { getCachedMedia, putCachedMedia, clearCachedMedia } = require('../../../db/sync-media-cache');

function remoteStamp(post) {
  return String(post?.modified_gmt || post?.date_gmt || '');
}

const wordpress = {
  key: 'blog',
  prefix: 'BLOG',
  logTag: 'Blog',
  remoteLabel: 'WP-Post',
  jobTypes: { import: 'blog-import', pull: 'blog-pull', push: 'blog-push', reconcile: 'blog-reconcile' },
  // Fehlercodes des Push mit eigenem `blog.error.*`-Text; alle anderen
  // erscheinen als BLOG_PUSH_FAILED.
  pushErrorKeys: [
    'BLOG_CONFLICT', 'BLOG_REMOTE_GONE', 'BLOG_AUTH_FAILED', 'BLOG_FORBIDDEN', 'BLOG_UNSUPPORTED_BLOCKS',
    'BLOG_RATE_LIMIT', 'BLOG_UPSTREAM', 'BLOG_TIMEOUT', 'BLOG_FETCH_FAILED', 'BLOG_PUSH_FAILED',
    'BLOG_REDIRECT', 'BLOG_PUBLISH_INVALID', 'BLOG_PUBLISH_UNSUPPORTED',
  ],
  // Weitere Codes mit eigenem Text fuer Import/Pull/Neu-Einlesen (failSyncJob).
  errorKeys: ['BLOG_ALREADY_IMPORTED', 'BLOG_IMPORT_FIRST', 'BLOG_INVALID_RESPONSE'],

  requireBook(bookId, userEmail) {
    return assertBlogBook(bookId, userEmail, 'BLOG_REQUIRES_BLOG_TYPE');
  },
  resolveConn(bookId) {
    const conn = blogs.getConnection(bookId);
    if (!conn) throw codedError('BLOG_NOT_CONNECTED');
    return conn;
  },
  client(conn, signal = null) {
    return createWpClient({
      baseUrl: conn.baseUrl, username: conn.username, password: conn.password, signal,
    });
  },

  // ── Links ────────────────────────────────────────────────────────────────
  db: {
    clearMediaCache: (connId) => clearCachedMedia({ blogId: connId }),
    getConnection: blogs.getConnection,
    getConnectionPublic: blogs.getConnectionPublic,
    deleteConnection: blogs.deleteConnection,
    listLinks: blogs.listLinksForBlog,
    getLinkByPage: blogs.getLinkByPage,
    // Nur fuer „Beitrag drueben weg" (Vorab-Pruefung, Push, Abgleich): mit
    // Grabstein, damit ein wiederhergestellter Beitrag wieder anknuepft (reclaimLink,
    // lib/blog-pull.js#createLinkedPageFromPost).
    deleteLink: blogs.retireLink,
    setConflictState: blogs.setConflictState,
    // `remote`: der im Diff gezeigte Stand — sein Inhalts-Hash gilt als gesehen.
    markConflictResolvedApp: (pageId, stamp, remote = null) => {
      blogs.markConflictResolvedApp(pageId, stamp, remote ? wpContentHash(remote) : null);
    },
    markLinkPulled: async (pageId, remote, pulledAt = null) => {
      const locks = await wpLossyBlocks(remote?.content?.raw || '');
      blogs.markLinkPulled(pageId, {
        wpModifiedAt: remoteStamp(remote), wpStatus: remote.status || null, wpSlug: remote.slug || null, pulledAt,
        wpContentHash: wpContentHash(remote),
      });
      blogs.setLockedBlocks(pageId, locks);
    },
    // Abgleich: Status/Slug und die Push-Sperre nachziehen, dazu Inhalts-Hash
    // nachtragen bzw. einen nur bewegten Stempel als gesehen nehmen
    // (blogs.markRemoteChecked) — so bekommt auch Altbestand ohne Hash einen.
    refreshLinkMeta: async (pageId, remote) => {
      blogs.setLockedBlocks(pageId, await wpLossyBlocks(remote?.content?.raw || ''));
      blogs.markRemoteChecked(pageId, { wpModifiedAt: remoteStamp(remote), wpContentHash: wpContentHash(remote) });
      return blogs.refreshLinkMeta(pageId, { wpStatus: remote.status || null, wpSlug: remote.slug || null });
    },
    setLockedParts: blogs.setLockedBlocks,
  },
  linkConnId: (link) => link.blog_id,
  remoteId: (link) => link.wp_post_id,
  linkStamp: (link) => link.wp_modified_at,
  remoteStamp,
  /** Vorab-Pruefung des Pushs (push.js): Remote-Stempel juenger, Inhalt aber
   *  gleich (Hash am Link, lib/blog-merge.js#wpContentHash) — drueben wurde nur
   *  veroeffentlicht oder der Status geaendert. Dann den Stempel als gesehen
   *  uebernehmen und true liefern: kein Konflikt. Ohne Hash am Link (Altbestand)
   *  false, der Stempel entscheidet wie bisher. */
  remoteUnchanged(remote, link) {
    if (!sameRemoteContent(wpContentHash(remote), link?.wp_content_hash)) return false;
    blogs.markRemoteSeen(link.page_id, {
      wpModifiedAt: remoteStamp(remote), wpStatus: remote?.status || null, wpSlug: remote?.slug || null,
    });
    return true;
  },

  // ── Remote lesen ─────────────────────────────────────────────────────────
  fetchRemote: (client, link) => client.getPost(link.wp_post_id),
  // Im Papierkorb heisst in WordPress: weg. Die REST-API liefert den Post mit
  // context=edit weiter aus — ohne diese Pruefung fiele er nie als verwaist auf.
  isGone: (post) => post?.status === 'trash',
  // Fehler beim Lesen = geloescht? Nur mit WordPress' eigenem 404-Code, nicht bei
  // jedem 404 (siehe lib/wp-client.js#isWpGone).
  isGoneError: isWpGone,
  // Was der Import nicht uebernimmt, loeschte ein Push im Live-Blog (siehe
  // lib/wp-html.js#wpLossyBlocks).
  lossyParts: (post) => wpLossyBlocks(post?.content?.raw || ''),
  // `conn`: relative Bildadressen gegen die Blog-URL der Verbindung aufloesen,
  // wie der Pull (lib/blog-pull.js#_postBase) — sonst zeigte der Diff bei einem
  // Blog im Unterordner andere Bilder, als „WordPress uebernehmen" schreibt.
  async remoteView(post, { conn = null } = {}) {
    let baseUrl = conn?.baseUrl || null;
    if (!baseUrl) {
      try { baseUrl = post?.link ? new URL(post.link).origin : null; } catch { /* ohne Permalink */ }
    }
    return {
      title: wpTitleText(post.title),
      // Dieselbe Umsetzung wie der Pull (Classic-Absaetze, relative Bilder):
      // der Diff zeigt, was „WordPress uebernehmen" schreiben wuerde.
      html: await wpToAppHtml((post.content && (post.content.raw || post.content.rendered)) || '', null, { baseUrl }),
      modifiedAt: remoteStamp(post),
    };
  },
  // `expectedUpdatedAt`: Abschnittsstand des Konflikt-Diffs — ein Save
  // dazwischen wirft PAGE_CONFLICT statt still ueberschrieben zu werden.
  async applyRemote({ pageId, bookId, pageRow, remote, userEmail, conn = null, expectedUpdatedAt = null }) {
    return applyPostToPage({ pageId, bookId, pageRow, post: remote, userEmail, baseUrl: conn?.baseUrl || null, expectedUpdatedAt });
  },
  async linksMeta(conn) {
    return { baseUrl: conn.baseUrl };
  },

  // ── Push ─────────────────────────────────────────────────────────────────
  preparePush({ conn, client, bookId, signal, logger }) {
    let blogOrigin = '';
    try { blogOrigin = new URL(conn.baseUrl).origin; } catch { /* validiert beim Connect */ }
    // Mediathek-Cache je Verbindung: ein Bild, das schon hochgeladen ist, wird
    // nicht bei jedem Push erneut hochgeladen (db/sync-media-cache.js).
    const owner = { blogId: conn.id };
    const cache = { get: (k) => getCachedMedia(owner, k), put: (k, v) => putCachedMedia(owner, k, v) };
    return { resolveImage: makeImageResolver({ wp: client, blogOrigin, bookId, cache, signal, logger }) };
  },
  // Lead als markierter erster Block, Verzeichnis als markierter Anhang — beides
  // holt der Pull wieder heraus (lib/wp-html.js). Nur bei aktiviertem Blog-Anhang.
  render({ appHtml, bib, hl, state }) {
    const lead = String(hl?.lead || '').trim();
    return appToWpHtmlWithMedia(appHtml, {
      resolveImage: state.resolveImage,
      bibliography: bib.inBlog ? bib : null,
      lead: lead || null,
    });
  },
  // Titel geht bei Create UND Update mit (eine Umbenennung in der App soll
  // ankommen; ein drueben geaenderter Titel faellt vorher als Konflikt auf).
  // Teaser → excerpt (Theme-Anrisstext; SEO-Plugins nehmen ihn als Meta-
  // Description, wenn keine eigene gesetzt ist), nur wenn gesetzt. `slug` nur
  // beim Anlegen: eine spaetere Aenderung braeche veroeffentlichte Links.
  create({ client, conn, title, body, teaser, slug, prepared = null }) {
    return client.createPost({
      title, content: body, status: conn.defaultStatus,
      ...(teaser ? { excerpt: teaser } : {}),
      ...(slug ? { slug } : {}),
      ...wordpress._metaFields(prepared),
    });
  },
  // Blog-Daten (docs/blog-sync/inhalt.md#blog-daten): Tags und Beitragsbild. SEO-Titel
  // und Meta-Description kennt WordPress ohne SEO-Plugin nicht — sie gehen
  // nicht mit. Leeres bleibt drueben stehen.
  _metaFields(prepared) {
    return {
      ...(prepared?.tagIds?.length ? { tags: prepared.tagIds } : {}),
      ...(prepared?.featuredMediaId != null ? { featured_media: prepared.featuredMediaId } : {}),
      ...(prepared?.featuredOff ? { featured_media: 0 } : {}),
    };
  },
  // Beitragsbild in die Mediathek (ueber den Bild-Resolver des Pushs, mit
  // Bild-Cache), Tag-Namen zu IDs. Ein Bild ohne Mediathek-ID (schon im Blog
  // gehostet, aber nie von der App hochgeladen) bleibt drueben unveraendert.
  async prepareMeta({ client, state, meta, logger }) {
    if (!meta) return null;
    let featuredMediaId = null;
    if (meta.featuredImageId && !meta.featuredImageOff && typeof state.resolveImage === 'function') {
      const r = await state.resolveImage(`/content/page-image/${meta.featuredImageId}`, { alt: meta.featuredImageAlt || '' });
      if (r?.id != null) featuredMediaId = r.id;
      else logger?.warn?.(`Blog-Push: Beitragsbild ${meta.featuredImageId} ohne Mediathek-ID, Beitragsbild bleibt unveraendert`);
    }
    const tagIds = meta.tags?.length ? await client.resolveTags(meta.tags) : [];
    return { featuredMediaId, featuredOff: !!meta.featuredImageOff, tagIds };
  },
  // Leerer Teaser leert den Auszug nur, wenn ihn die App gesetzt hatte
  // (`excerpt_from_app`) — ein in WordPress gepflegter Auszug gehoert WordPress.
  // `slug` nur, wenn die Blog-Daten einen tragen (push.js).
  update({ client, link, title, body, teaser, slug, prepared = null }) {
    const excerpt = teaser || (link?.excerpt_from_app ? '' : null);
    return client.updatePost(link.wp_post_id, {
      content: body,
      ...(title ? { title } : {}),
      ...(excerpt !== null ? { excerpt } : {}),
      ...(slug ? { slug } : {}),
      ...wordpress._metaFields(prepared),
    });
  },
  // `pushedAt`: Sync-Punkt aus der Push-Schleife (vor dem Lesen der Seite).
  // `teaser`: was der Push als Auszug geschickt hat → `excerpt_from_app`.
  linkAfterPush({ pageId, conn, remote, pushedAt, teaser = '' }) {
    blogs.upsertLink({
      pageId,
      blogId: conn.id,
      wpPostId: remote.id,
      wpModifiedAt: remoteStamp(remote),
      wpStatus: remote.status || null,
      wpSlug: remote.slug || null,
      lastPushedAt: pushedAt || new Date().toISOString(),
      excerptFromApp: !!teaser,
      wpContentHash: wpContentHash(remote),
    });
  },

  /** Abschnitt ohne Link mit Grabstein (Beitrag war geloescht/im Papierkorb):
   *  lebt der Beitrag wieder, kommt der alte Link zurueck. Endgueltig geloescht
   *  → Grabstein weg, der Push legt neu an. Noch im Papierkorb → wie bisher neu
   *  anlegen (der Grabstein faellt mit dem neuen Link). Andere Fehler wirft er:
   *  bei unklarem Zustand wird nicht angelegt. */
  async reclaimLink({ client, conn, pageId, logger }) {
    const t = blogs.getTombstoneByPage(pageId);
    if (!t) return null;
    if (t.blog_id !== conn.id) { blogs.deleteTombstone(pageId); return null; }
    let post;
    try {
      post = await client.getPost(t.wp_post_id);
    } catch (e) {
      if (isWpGone(e)) { blogs.deleteTombstone(pageId); return null; }
      throw e;
    }
    if (!post || post.status === 'trash') return null;
    logger?.info?.(`Blog-Push: Page ${pageId} -> WP-Post ${t.wp_post_id} wiederhergestellt, Link zurueckgeholt`);
    return blogs.restoreLinkFromTombstone(pageId, { wpStatus: post.status || null, wpSlug: post.slug || null });
  },
  touchPush: (conn) => blogs.touchPush(conn.id),

  /** Kein Doppel-Post nach verlorener Create-Antwort (push.js, Vertrag oben):
   *  der Push schickt beim Anlegen den Slug des Titels mit (`slugify`, wie
   *  push.js). Ein Post mit genau diesem Slug, der in dieser Verbindung an
   *  keinem Abschnitt haengt und in keinem Grabstein steht, ist der Kandidat.
   *  Exakter Slug genuegt: ein Entwurf behaelt ihn auch bei Kollision, ein
   *  veroeffentlichter bekaeme `-2` — der eigene, schon verlinkte Beitrag mit
   *  dem Grund-Slug faellt dann ueber den Link-Filter heraus. Kein Autor-Filter:
   *  die Benutzer-ID kostete einen zusaetzlichen Request je Push; der Text-
   *  vergleich (`remoteDiffers`) schuetzt einen fremden Beitrag ohnehin.
   *  Suche gescheitert → null (Push legt an wie bisher). */
  // `slug`: der Slug, den der Create schickt (Blog-Daten), sonst der des Titels.
  async findExistingRemote({ client, conn, title, slug: given = '', logger = null }) {
    const slug = String(given || '').trim() || slugify(String(title || '').trim());
    if (!slug || typeof client.findPostsBySlug !== 'function') return null;
    try {
      const hits = await client.findPostsBySlug(slug);
      return hits.find(p => p && p.slug === slug
        && !blogs.getLinkByPost(conn.id, p.id)
        && !blogs.getTombstoneByPost(conn.id, p.id)) || null;
    } catch (e) {
      logger?.warn?.(`Blog-Push: Suche nach bestehendem Post "${slug}" fehlgeschlagen: ${e.code || e.message}`);
      return null;
    }
  },
  // Link-Form eines gefundenen Posts fuer `update` (push.js, nach findExistingRemote).
  linkFromRemote: (post) => ({ wp_post_id: post.id, excerpt_from_app: 0 }),
  // Hat der gefundene Post anderen Text als der Abschnitt? Klartext nach dem
  // Pull-Weg (wpToAppHtml nimmt Lead und Verzeichnis wieder heraus) — ein aus
  // der App angelegter Post ist so gleich.
  async remoteDiffers(post, { appHtml = '' } = {}) {
    const back = await wpToAppHtml((post?.content && (post.content.raw || post.content.rendered)) || '');
    return plainText(back) !== plainText(appHtml);
  },
  // Gefundenen Post als Link anhaengen, ohne zu schreiben (push.js#_claimExisting).
  async adoptRemote({ pageId, conn, remote, pageRow, conflict }) {
    const locks = await wpLossyBlocks(remote?.content?.raw || '');
    blogs.upsertLink({
      pageId,
      blogId: conn.id,
      wpPostId: remote.id,
      wpModifiedAt: remoteStamp(remote),
      wpStatus: remote.status || null,
      wpSlug: remote.slug || null,
      lastPushedAt: pageRow?.updated_at || null,
      conflictState: conflict ? 'detected' : null,
      wpContentHash: wpContentHash(remote),
    });
    blogs.setLockedBlocks(pageId, locks);
  },

  /** Nach dem Push veroeffentlichen (`status: publish`) oder planen
   *  (`status: future` + `date_gmt`). WordPress aendert dabei `modified_gmt`:
   *  der neue Stempel wird der gesehene Stand, sonst meldete der naechste Push
   *  den eigenen Statuswechsel als Konflikt. */
  async publish({ client, pageId, remote, publish }) {
    const id = remote?.id || blogs.getLinkByPage(pageId)?.wp_post_id;
    if (!id) throw codedError('BLOG_PUBLISH_UNSUPPORTED');
    const payload = publish.mode === 'schedule'
      ? { status: 'future', date_gmt: String(publish.at).replace(/\.\d{3}Z$|Z$/, '') }
      : { status: 'publish' };
    const post = await client.updatePost(id, payload);
    blogs.markLinkPublished(pageId, {
      wpStatus: post?.status || payload.status,
      wpSlug: post?.slug || null,
      wpModifiedAt: remoteStamp(post) || null,
    });
    return post;
  },

  // Bild-Cache beim Abgleich einzeln pruefen (routes/jobs/sync/reconcile.js).
  mediaOwner: (conn) => ({ blogId: conn.id }),
  async mediaExists(client, entry) {
    if (!entry?.id) return null;
    const media = await client.getMedia(entry.id);
    return media?.status !== 'trash';
  },
};

module.exports = wordpress;
