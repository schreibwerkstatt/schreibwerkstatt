'use strict';
// Sync-Adapter HubSpot. Gegenstueck zu ./wordpress.js — dieselbe Form, nur was
// HubSpot anders macht. Vertrag: routes/jobs/sync/push.js (Kopfkommentar).
//
// Unterschiede zu WordPress:
//   - Push schreibt den Draft-Buffer (Erst-Push: neuer DRAFT-Post). Live
//     aendert sich erst, wenn der User in HubSpot publiziert.
//   - Vorab-Pruefung und Konflikt-Diff lesen den DRAFT (`…/draft`), weil der
//     Push genau den ueberschreibt; der Abgleich liest den Post selbst (Status,
//     Live-URL).
//   - Kein Delta-Pull. „HubSpot uebernehmen" im Konflikt-Diff ist der einzige
//     Weg zurueck — er laeuft durch dieselbe Allowlist wie der Import und
//     schneidet heraus, was der Push selbst angehaengt hat (Lead, Verzeichnis).
//   - Bilder: Import und „HubSpot uebernehmen" spiegeln sie als Abschnittsbilder
//     (lib/sync/image-mirror.js); der Bild-Cache merkt sich die Original-Adresse,
//     ein Push setzt sie wieder ein.
//   - Push-Sperre (`locked_blocks`): der Entwurf traegt etwas, das die App nicht
//     uebernimmt (CTA, Formular, Embed, HubL-Modul — hubspotLockedParts; der Rand am Ende bleibt), oder
//     ein Bild, das im Abschnitt fehlt. Ein Push loeschte es im Entwurf. Gemessen
//     wird immer am ENTWURF — auch im Abgleich (`refreshLocks`), der fuer Status
//     und URL den Live-Post liest.

const hubspot = require('../../../db/hubspot');
const contentStore = require('../../content-store');
const { createHubspotClient, postUpdatedAt, isHubspotGone } = require('../../hubspot-client');
const { hubspotToAppHtml, appToHubspotHtml, hubspotPreservedTail, hubspotCtaKeys } = require('../../blog-html');
const { appImageRemoteMap, remoteImageKey, remoteImageAlive } = require('../image-mirror');
const { makeImageResolver, resolveImagesInTree } = require('../image-resolver');
const { leadHtml } = require('../../headline-render');
const { bibliographySectionHtml } = require('../../bibliography');
const { publishPost, isLivePost } = require('./hubspot/publish');
const { getHeadline, setHeadline } = require('../../../db/headline');
const { planPulledTitle, importedPageName } = require('../../blog-title');
const { createLinkedPage, yearOf } = require('../../blog-pull');
const { latest } = require('../../blog-merge');
const { localEditAt } = require('../local-stamp');
const { hubspotContentHash, metaFields, prepareMeta, applyRemoteMeta } = require('./hubspot/meta');
const { withDefaultCta } = require('./hubspot/cta-default');
const { carryBlockIds } = require('../../html-clean');
const { assertBlogBook } = require('../../buchtyp');
const { codedError, isNotFound } = require('../request');
const { clearCachedMedia } = require('../../../db/sync-media-cache');
const { buildRelinkIndex: buildSharedRelinkIndex, relinkPage, plainText } = require('../relink');
const { parseHTML } = require('linkedom');

const { escText: _escText } = require('../../esm-bridge').escapeSync();
const {
  isHubspotHosted, postDate, postTitle, _mediaCache, IMAGE_MISSING, missingImageCount,
  CTA_MISSING, missingCtaCount, structuralLocks, _writeLocks, _adoptLink, _mirror, _bibTitle,
} = require('./hubspot/shared');

const hubspotProvider = {
  key: 'hubspot',
  prefix: 'HUBSPOT',
  logTag: 'HubSpot',
  remoteLabel: 'Post',
  jobTypes: { import: 'hubspot-import', push: 'hubspot-push', reconcile: 'hubspot-reconcile' },
  errorKeys: [
    'HUBSPOT_TOKEN_REQUIRED', 'HUBSPOT_IMPORT_FIRST', 'HUBSPOT_UNPUBLISH_NOT_APPLIED',
    'HUBSPOT_ARCHIVE_NOT_APPLIED', 'HUBSPOT_STATE_INVALID', 'HUBSPOT_STATS_FORBIDDEN',
  ],
  pushErrorKeys: [
    'HUBSPOT_CONFLICT', 'HUBSPOT_REMOTE_GONE', 'HUBSPOT_AUTH_FAILED', 'HUBSPOT_FORBIDDEN',
    'HUBSPOT_RATE_LIMIT', 'HUBSPOT_UPSTREAM', 'HUBSPOT_TIMEOUT', 'HUBSPOT_FETCH_FAILED', 'HUBSPOT_PUSH_FAILED',
    'HUBSPOT_PUBLISH_NEEDS_TEASER', 'HUBSPOT_PUBLISH_INVALID', 'HUBSPOT_PUBLISH_UNSUPPORTED', 'HUBSPOT_SCHEDULE_INVALID',
    'HUBSPOT_PUBLISH_REJECTED', 'HUBSPOT_PUBLISH_NOT_APPLIED', 'HUBSPOT_PUBLISH_UNCONFIRMED',
    'HUBSPOT_UNSUPPORTED_BLOCKS', 'HUBSPOT_TAG_FAILED',
  ],
  // HubSpot veroeffentlicht nur mit Meta-Description; die kommt aus dem Teaser.
  publishNeedsTeaser: true,

  requireBook(bookId, userEmail) {
    return assertBlogBook(bookId, userEmail, 'HUBSPOT_REQUIRES_BLOG_TYPE');
  },
  resolveConn(bookId) {
    const conn = hubspot.getConnection(bookId);
    if (!conn) throw codedError('HUBSPOT_NOT_CONNECTED');
    return conn;
  },
  client(conn, signal = null) {
    return createHubspotClient({ token: conn.token, signal });
  },

  // ── Links ────────────────────────────────────────────────────────────────
  db: {
    clearMediaCache: (connId) => clearCachedMedia({ hubId: connId }),
    getConnection: hubspot.getConnection,
    getConnectionPublic: hubspot.getConnectionPublic,
    deleteConnection: hubspot.deleteConnection,
    listLinks: hubspot.listLinksForConnection,
    getLinkByPage: hubspot.getLinkByPage,
    deleteLink: hubspot.deleteLink,
    setConflictState: hubspot.setConflictState,
    // `remote`: der im Diff gezeigte Stand — sein Fingerabdruck gilt als gesehen.
    markConflictResolvedApp: (pageId, stamp, remote = null) => {
      hubspot.markConflictResolvedApp(pageId, stamp, remote ? hubspotContentHash(remote) : null);
    },
    // `syncedAt`: Stempel der eigenen Writes aus applyRemote (sonst „jetzt").
    // Nach „HubSpot uebernehmen" traegt der Abschnitt die Bilder des Entwurfs
    // (gespiegelt bzw. mit Original-Adresse) — nur die strukturelle Sperre bleibt.
    markLinkPulled: async (pageId, remote, syncedAt = null) => {
      const locks = await structuralLocks(remote);
      hubspot.markLinkPulled(pageId, {
        remoteUpdatedAt: postUpdatedAt(remote), pulledAt: syncedAt,
        contentHash: hubspotContentHash(remote), previewKey: remote?.previewKey || null,
      });
      _writeLocks(pageId, locks);
    },
    // Abgleich liest den Live-Post: nur Status und URL. Die Sperre misst
    // `refreshLocks` am Entwurf (den der Push ueberschreibt).
    refreshLinkMeta: (pageId, remote) => {
      return hubspot.refreshLinkMeta(pageId, {
        hubspotState: remote.state || remote.currentState || null,
        hubspotUrl: remote.url || remote.absoluteUrl || null,
        previewKey: remote.previewKey || null,
      });
    },
    setLockedParts: (pageId, parts) => hubspot.setLockedBlocks(pageId, parts),
  },
  linkConnId: (link) => link.hub_id,
  remoteId: (link) => link.hubspot_post_id,
  // Zuletzt gesehener Draft-Stempel. Links ohne Stempel (Import vor Migration
  // 330) fallen auf ihren Sync-Punkt zurueck: das ist der Moment, in dem der
  // Abschnitt den Post-Stand uebernahm (Import = Anlage der Seite) — ein Draft,
  // der danach geaendert wurde, ist ein Konflikt, kein stiller Ueberschrieb.
  // Ein zu alter Rueckfall-Stempel meldet schlimmstenfalls einen Konflikt
  // zu viel, nie einen zu wenig.
  linkStamp: (link) => link.hubspot_updated_at || latest(link.last_pulled_at, link.last_pushed_at) || null,
  remoteStamp: postUpdatedAt,
  /** Vorab-Pruefung (push.js): Entwurfs-Stempel juenger, Fingerabdruck aber
   *  gleich dem gesehenen (Text und Blog-Daten unveraendert — drueben nur
   *  veroeffentlicht oder geplant) → Stempel als gesehen, kein Konflikt. Ohne
   *  Fingerabdruck am Link entscheidet der Stempel allein. */
  remoteUnchanged(remote, link) {
    const h = hubspotContentHash(remote);
    if (!h || !link?.content_hash || h !== link.content_hash) return false;
    hubspot.markRemoteSeen(link.page_id, { remoteUpdatedAt: postUpdatedAt(remote), previewKey: remote?.previewKey || null });
    return true;
  },

  // ── Remote lesen ─────────────────────────────────────────────────────────
  // Der Abgleich liest den Post (Status, Live-URL). Dessen 404 ist leer und
  // sagt nicht, ob der Beitrag fehlt oder der Pfad: dann entscheidet der
  // Entwurfs-Endpunkt, dessen 404 `isHubspotGone` erkennt.
  async fetchRemote(client, link, purpose) {
    const id = link.hubspot_post_id;
    if (purpose !== 'reconcile') return client.getPostDraft(id);
    try {
      return await client.getPost(id);
    } catch (e) {
      if (!isNotFound(e)) throw e;
      await client.getPostDraft(id);
      throw e;
    }
  },
  isGone: (post) => !!(post?.archived || post?.archivedAt),
  isGoneError: isHubspotGone,
  // Was ein Push im Entwurf loeschte: Strukturelles (hubspotLockedParts) und
  // Bilder, die im Abschnitt fehlen (nur mit `html`, also in der Vorab-Pruefung).
  // Bild-Cache: der des Links, sonst der Verbindung des Buchs (ein noch
  // unverknuepfter Entwurf beim Push).
  async lossyParts(post, { html = null, bookId = null, pageId = null } = {}) {
    const parts = await structuralLocks(post);
    if (html != null && bookId) {
      const hubId = (pageId ? hubspot.getLinkByPage(pageId)?.hub_id : null)
        ?? hubspot.getConnectionPublic(bookId)?.id ?? null;
      if (hubId && await missingImageCount(post?.postBody || '', { html, bookId, hubId }) > 0) {
        parts.push(IMAGE_MISSING);
      }
    }
    if (html != null && await missingCtaCount(post?.postBody || '', { html }) > 0) parts.push(CTA_MISSING);
    return parts;
  },
  // Abgleich und Statuspruefung beim Oeffnen (routes/jobs/sync/reconcile.js#
  // refreshLink): Sperre am Entwurf und am aktuellen Abschnitt neu messen —
  // dieselbe Rechnung wie in der Vorab-Pruefung. Sonst hielte ein gesperrter
  // Abschnitt seine Sperre fuer immer (der Push-Knopf fehlt, die Vorab-Pruefung
  // laeuft nie), und eine CTA nur im Live-Post sperrte faelschlich.
  async refreshLocks(client, link) {
    const draft = await client.getPostDraft(link.hubspot_post_id);
    if (!draft || hubspotProvider.isGone(draft)) return;
    const pageRow = await contentStore.loadPage(link.page_id).catch(() => null);
    if (!pageRow) return;
    const parts = await hubspotProvider.lossyParts(draft, {
      html: pageRow.html || pageRow.body_html || '', bookId: pageRow.book_id, pageId: link.page_id,
    });
    _writeLocks(link.page_id, parts);
  },
  // Konflikt-Diff: was „HubSpot uebernehmen" schreiben wuerde. Bilder, die der
  // Abschnitt schon traegt, zeigt der Diff mit ihrer lokalen Adresse (die CSP
  // laesst das HubSpot-CDN nicht zu); neue behalten die Ziel-Adresse.
  async remoteView(draft, { pageHtml = '', bookId = null, hubId = null } = {}) {
    let html = await hubspotToAppHtml(draft.postBody || '', { images: true });
    if (hubId && bookId && html.indexOf('<img') !== -1) {
      const known = appImageRemoteMap(pageHtml, { bookId, cacheGet: _mediaCache(hubId).get });
      html = html.replace(/(<img\b[^>]*\bsrc=")([^"]+)(")/g, (m, a, src, b) => {
        const local = known.get(remoteImageKey(src.replace(/&amp;/g, '&')));
        return local ? `${a}${local}${b}` : m;
      });
    }
    return { title: postTitle(draft), html, modifiedAt: postUpdatedAt(draft) };
  },
  // „HubSpot uebernehmen": Body durch die Import-Allowlist ohne die Push-
  // Zusaetze (Lead → Titel-Werkstatt, Verzeichnis entfaellt), Block-IDs des
  // bisherigen Stands mitnehmen (Querverweise, Kommentar-Anker), Titel nach
  // der gemeinsamen Regel (lib/blog-title.js).
  // `metaState`: geteilter Zustand eines Laufs (Tag-Index), sonst je Aufruf neu.
  async applyRemote({ pageId, bookId, pageRow, remote, userEmail, expectedUpdatedAt = null, source = null, logger = null, signal = null, metaState = null }) {
    const hl = getHeadline(pageId);
    const plan = planPulledTitle({
      currentName: pageRow?.name || '', hl, remoteTitle: postTitle(remote), postDay: postDate(remote).slice(0, 10),
    });
    const stats = {};
    const raw = await hubspotToAppHtml(remote.postBody || '', {
      stats, lead: hl?.lead || '', bibTitle: await _bibTitle(bookId, pageId, userEmail), images: true,
    }) || '<p></p>';
    const link = hubspot.getLinkByPage(pageId);
    const previousHtml = pageRow?.html || pageRow?.body_html || '';
    const { html } = link
      ? await _mirror({ html: raw, pageId, bookId, hubId: link.hub_id, previousHtml, signal, logger })
      : { html: raw };
    const patch = { ...plan.headlinePatch };
    if (stats.lead !== undefined && stats.lead !== String(hl?.lead || '').trim()) patch.lead = stats.lead;
    const saved = await contentStore.savePage(pageId, {
      html: carryBlockIds(previousHtml, html),
      ...(plan.name ? { name: plan.name } : {}),
      ...(expectedUpdatedAt ? { expected_updated_at: expectedUpdatedAt } : {}),
      ...(source ? { source } : {}),
    }, null);
    if (Object.keys(patch).length) setHeadline(pageId, bookId, patch, userEmail);
    // Blog-Daten (Beitragsbild, Tags, SEO-Felder, Slug) aus dem Entwurf.
    await hubspotProvider.pullMeta({ pageId, bookId, post: remote, userEmail, hubId: link?.hub_id, state: metaState, signal, logger });
    return { name: plan.name || null, syncedAt: localEditAt(pageId, saved?.updated_at) };
  },
  // portalId baut die Editor-URL eines Drafts. Verbindungen von vor Migration
  // 150 haben keinen: einmal per me() nachholen (routes/hubspot.js).
  async linksMeta(conn) {
    return { blogId: conn.blogId, portalId: conn.portalId || null };
  },

  // ── Push ─────────────────────────────────────────────────────────────────
  async preparePush({ conn, client, bookId, signal, logger }) {
    // Autorname: HubSpot v3 setzt den Autor auf neuen Posts nur zuverlaessig,
    // wenn der Name zusaetzlich zu `blogAuthorId` mitgeht.
    let authorName;
    try {
      const authors = await client.listAuthors();
      const row = (authors || []).find(a => String(a.id) === String(conn.authorId));
      authorName = (row?.fullName || row?.displayName || row?.name || '').trim() || undefined;
    } catch (e) {
      logger.warn(`HubSpot-Author-Name nicht auflösbar: ${e.code || e.message}`);
    }
    // File-Manager-Cache je Verbindung (db/sync-media-cache.js): kein erneuter
    // Upload desselben Bildes bei jedem Push.
    const resolveImage = makeImageResolver({
      bookId, signal, logger, logTag: 'HubSpot-Media',
      cache: _mediaCache(conn.id),
      isHosted: isHubspotHosted,
      async upload({ data, filename, mimeType }) {
        const file = await client.uploadFile({ data, filename, mimeType });
        return file?.url ? { src: file.url, id: file.id ?? null } : null;
      },
    });
    return { authorName, resolveImage };
  },
  // Lead als erster Absatz (Klasse `ms-head__lead`), dann Seite und ggf.
  // Verzeichnis (jeder Block mit `sw-bibliography`). Die Marker bleiben im
  // Post, damit „HubSpot uebernehmen" beides wieder herausschneidet.
  async render({ appHtml, bib, hl, state }) {
    const bibSection = bib.inBlog ? bibliographySectionHtml(bib, { list: true, marker: true }) : '';
    const { document } = parseHTML(`<!doctype html><html><body><div id="r">${leadHtml({ hl })}${appHtml}${bibSection}</div></body></html>`);
    const root = document.getElementById('r');
    await resolveImagesInTree(root, state.resolveImage);
    return await appToHubspotHtml(root.innerHTML, { images: true }) || '<p></p>';
  },
  // `name` ist der Post-Titel, `htmlTitle` der Seitentitel (Browser-Tab,
  // Suchergebnis): SEO-Titel der Blog-Daten, sonst der Titel — beide gehen
  // jedes Mal mit, sonst bliebe einer auf dem Stand des Erst-Pushs. Teaser →
  // `postSummary`. Meta-Description, Tags und Beitragsbild aus den Blog-Daten
  // (./hubspot/meta.js#metaFields), Leeres geht nicht mit.
  _titleFields({ title, teaser, metaDescription, meta = null, prepared = null }) {
    return {
      name: title,
      ...metaFields({ meta, title, metaDescription, featured: prepared?.featured, tagIds: prepared?.tagIds || [] }),
      ...(teaser ? { postSummary: _escText(teaser) } : {}),
    };
  },
  // Blog-Daten vorbereiten: Beitragsbild hochladen, Tags aufloesen.
  prepareMeta: ({ client, state, meta, logger }) => prepareMeta({ client, state, meta, logger }),
  /** Blog-Daten aus einem Post zuruecklesen (Import, Pull, „uebernehmen"). */
  async pullMeta({ pageId, bookId, post, userEmail = null, hubId = null, state = null, signal = null, logger = null }) {
    const conn = hubspot.getConnection(bookId);
    if (!conn) return null;
    try {
      return await applyRemoteMeta({
        pageId, bookId, post, userEmail, client: hubspotProvider.client(conn, signal), state,
        cache: _mediaCache(hubId ?? conn.id), signal, logger,
      });
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      logger?.warn?.(`HubSpot: Blog-Daten von Post ${post?.id} nicht übernommen: ${e.code || e.message}`);
      return null;
    }
  },
  // Slug beim Anlegen (Blog-Daten oder aus dem Titel), beim Update nur aus den
  // Blog-Daten. Neue Posts bekommen die Standard-CTA der Verbindung am Ende.
  create({ client, conn, state, title, body, teaser, metaDescription, slug, meta = null, prepared = null }) {
    const s = String(slug || '').trim();
    return client.createPost({
      ...hubspotProvider._titleFields({ title, teaser, metaDescription, meta, prepared }),
      postBody: withDefaultCta(body, conn.defaultCta),
      contentGroupId: conn.blogId,
      blogAuthorId: conn.authorId,
      ...(state.authorName ? { authorName: state.authorName } : {}),
      ...(s ? { slug: s } : {}),
      state: 'DRAFT',
    });
  },
  // Rand am Ende des bisherigen Entwurfs (CTA, Modul) bleibt woertlich stehen —
  // ohne die CTAs, die der Body schon aus seinen Platzhaltern schreibt.
  async update({ client, link, title, body, teaser, metaDescription, slug, meta = null, prepared = null, current = null }) {
    const tail = await hubspotPreservedTail(current?.postBody || '', { skipKeys: await hubspotCtaKeys(body) });
    const s = String(slug || '').trim();
    return client.updatePostDraft(link.hubspot_post_id, {
      ...hubspotProvider._titleFields({ title, teaser, metaDescription, meta, prepared }),
      ...(s ? { slug: s } : {}),
      postBody: tail ? `${body}${tail}` : body,
    });
  },
  /**
   * Vor einem Create: gibt es im Blog schon einen unverknuepften DRAFT mit
   * diesem Titel vom konfigurierten Autor? Das ist der Post eines frueheren
   * Pushs, dessen Antwort verloren ging (Timeout), oder eines Abschnitts, dessen
   * Link mit dem Trennen der Verbindung wegfiel. Liefert den Post (dann
   * aktualisieren statt neu anlegen) oder null. Fehler → null (dann legt der
   * Push wie bisher an).
   */
  async findExistingRemote({ client, conn, title, logger = null }) {
    const name = String(title || '').trim();
    if (!name) return null;
    try {
      const hits = await client.findPostsByName({ blogId: conn.blogId, name, state: 'DRAFT' });
      return hits.find(p => String(p.blogAuthorId || conn.authorId) === String(conn.authorId)
        && !hubspot.getLinkByPost(conn.id, p.id)) || null;
    } catch (e) {
      logger?.warn?.(`HubSpot-Push: Suche nach bestehendem Draft "${name}" fehlgeschlagen: ${e.code || e.message}`);
      return null;
    }
  },
  // Link-Form eines gefundenen Posts fuer `update` (push.js, nach findExistingRemote).
  linkFromRemote: (post) => ({ hubspot_post_id: post.id, hubspot_state: post.state || post.currentState || null }),
  // Hat der gefundene Entwurf anderen Text als der Abschnitt? Verglichen wird
  // Klartext nach der Import-Allowlist, ohne die Push-Zusaetze (Lead,
  // Verzeichnis) — ein frueher aus der App gepushter Entwurf ist so gleich.
  async remoteDiffers(post, { appHtml = '', hl = null, bookId = null, pageId = null, userEmail = null } = {}) {
    const back = await hubspotToAppHtml(post?.postBody || '', {
      lead: hl?.lead || '', bibTitle: await _bibTitle(bookId, pageId, userEmail),
    });
    return plainText(back) !== plainText(appHtml);
  },
  // Gefundenen Entwurf als Link anhaengen, ohne zu schreiben (push.js#_claimExisting).
  async adoptRemote({ pageId, conn, remote, pageRow, conflict }) {
    await _adoptLink({ conn, pageId, post: remote, lastPushedAt: pageRow?.updated_at, conflict, defaultState: 'DRAFT' });
  },
  // `pushedAt`: Sync-Punkt aus der Push-Schleife (vor dem Lesen der Seite).
  linkAfterPush({ pageId, conn, remote, link, pushedAt }) {
    hubspot.upsertLink({
      pageId,
      hubId: conn.id,
      hubspotPostId: remote?.id || link?.hubspot_post_id,
      // Der Draft-PATCH antwortet mit dem Post; ein publizierter Post bleibt
      // PUBLISHED (der Buffer ist nur vorgemerkt).
      hubspotState: remote?.state || remote?.currentState || link?.hubspot_state || 'DRAFT',
      hubspotCreatedAt: remote?.created || remote?.createdAt || link?.hubspot_created_at || null,
      hubspotUpdatedAt: postUpdatedAt(remote) || null,
      lastPushedAt: pushedAt || new Date().toISOString(),
      hubspotUrl: remote?.url || remote?.absoluteUrl || null,
      contentHash: hubspotContentHash(remote) || null,
      previewKey: remote?.previewKey || null,
    });
  },
  touchPush: (conn) => hubspot.touchPush(conn.id),

  // Veroeffentlichen/Planen samt Nachpruefung: ./hubspot/publish.js.
  publish: (args) => publishPost(args),

  // Bild-Cache beim Abgleich einzeln pruefen (routes/jobs/sync/reconcile.js):
  // nur geloeschte Dateien fliegen raus, statt alles neu hochzuladen. Mit
  // Datei-ID (eigener Upload) ueber den File-Manager; ohne (gespiegeltes Bild,
  // der Cache kennt nur die Original-Adresse) ueber die Adresse selbst — sonst
  // setzte jeder Push weiter eine tote Adresse ein.
  mediaOwner: (conn) => ({ hubId: conn.id }),
  async mediaExists(client, entry) {
    if (entry?.id) {
      // Datei-404 ist leer wie die des Posts. Ein falsch verworfener Eintrag
      // kostet nur einen erneuten Upload dieses Bilds, darum zaehlt hier jede 404.
      let file;
      try { file = await client.getFile(entry.id); }
      catch (e) { if (isNotFound(e)) return false; throw e; }
      return !(file?.archived || file?.archivedAt);
    }
    return entry?.src ? remoteImageAlive(entry.src) : null;
  },
};

// ── Import ───────────────────────────────────────────────────────────────────

// Wieder-Anschluss: gemeinsame Logik beider Anbieter in lib/sync/relink.js.
// Hier steht nur, was HubSpot liefert (Titel, Tag, App-HTML, Link-Schreiber).
function _relinkKey(post) {
  return { title: postTitle(post), day: postDate(post).slice(0, 10), fallbackName: post.slug || `Post ${post.id}` };
}

/** Bestand fuer einen Import-Lauf; `take(post)` liefert den Abschnitt oder null. */
async function buildRelinkIndex({ bookId }) {
  const index = await buildSharedRelinkIndex({ bookId });
  return { take: (post) => index.take(_relinkKey(post)) };
}

async function _relinkPage({ conn, page, post, logger = null }) {
  return relinkPage({
    page, logger, label: `HubSpot: Post ${post.id}`,
    remoteAppHtml: await hubspotToAppHtml(post.postBody || ''),
    writeLink: ({ row, conflict }) => _adoptLink({
      conn, pageId: page.id, post, lastPushedAt: row.updated_at, conflict, defaultState: 'PUBLISHED',
    }),
  });
}

/** HubSpot-Post → Seite + Link (Import), idempotent und race-fest ueber
 *  lib/blog-pull.js#createLinkedPage. Mit `relink` (buildRelinkIndex) wird ein
 *  passender unverknuepfter Abschnitt verknuepft statt neu angelegt. */
async function createLinkedPageFromHubspotPost({ conn, bookId, post, chapterCache, userEmail, logger, relink = null, signal = null, metaState = null }) {
  if (hubspot.getLinkByPost(conn.id, post.id)) return null;
  const existing = relink ? relink.take(post) : null;
  if (existing) {
    const relinked = await _relinkPage({ conn, page: existing, post, logger });
    if (relinked) return relinked;
  }
  const locks = await structuralLocks(post);
  return createLinkedPage({
    bookId, chapterCache, userEmail, logger,
    label: `HubSpot: Post ${post.id}`,
    year: yearOf(postDate(post)),
    isLinked: () => !!hubspot.getLinkByPost(conn.id, post.id),
    async createPage(chapterId) {
      const titel = postTitle(post);
      const name = importedPageName(titel, postDate(post).slice(0, 10), post.slug || `Post ${post.id}`);
      // Post-Titel auch in die Titel-Werkstatt (wie beim WordPress-Import,
      // lib/blog-pull.js#createPageFromPost). Ihr Stempel zaehlt in die
      // Sync-Baseline unten (`link`).
      // Blog-Daten des Posts ebenso, VOR dem Link: sonst zaehlten sie als lokaler Edit.
      const withHeadline = async (page) => {
        if (titel && page?.id) setHeadline(page.id, bookId, { titel }, userEmail);
        if (page?.id) await hubspotProvider.pullMeta({ pageId: page.id, bookId, post, userEmail, hubId: conn.id, state: metaState, signal, logger });
        return page;
      };
      const html = await hubspotToAppHtml(post.postBody || '', { images: true }) || '<p></p>';
      // Ohne Bild direkt anlegen; mit Bild erst ohne Bilder anlegen (das
      // Abschnittsbild braucht die page_id), dann gespiegelt speichern.
      const hasImages = html.indexOf('<img') !== -1;
      const created = await contentStore.createPage({
        book_id: bookId, chapter_id: chapterId, name,
        html: hasImages ? (await hubspotToAppHtml(post.postBody || '') || '<p></p>') : html,
      }, null);
      if (!hasImages || !created?.id) return withHeadline({ ...created, name });
      try {
        const m = await _mirror({ html, pageId: created.id, bookId, hubId: conn.id, logger, signal });
        const saved = await contentStore.savePage(created.id, { html: m.html, source: 'import' }, null);
        if (m.mirrored || m.failed) logger?.info?.(`HubSpot-Import: Post ${post.id} — ${m.mirrored} Bilder übernommen, ${m.failed} nicht ladbar`);
        return withHeadline({ ...created, ...(saved || {}), id: created.id, name });
      } catch (e) {
        if (e?.name === 'AbortError') throw e;
        logger?.warn?.(`HubSpot-Import: Bilder für Post ${post.id} nicht übernommen: ${e.message}`);
        return withHeadline({ ...created, name });
      }
    },
    link: (created) => {
      hubspot.upsertLink({
        pageId: created.id,
        hubId: conn.id,
        hubspotPostId: post.id,
        hubspotState: post.state || 'PUBLISHED',
        hubspotCreatedAt: post.created || post.createdAt || post.publishDate || null,
        // Stempel des importierten Stands: Vorab-Pruefung meldet einen spaeteren
        // Edit in HubSpot als Konflikt.
        hubspotUpdatedAt: postUpdatedAt(post) || null,
        // Sync-Baseline = juengster eigener Write (Page oder Titel-Werkstatt).
        // Sonst zaehlte die Anlage selbst als lokaler Edit (Status faelschlich
        // „push-needed").
        lastPushedAt: localEditAt(created.id, created.updated_at),
        hubspotUrl: post.url || post.absoluteUrl || null,
        contentHash: hubspotContentHash(post) || null,
        previewKey: post.previewKey || null,
      });
      // Push-Sperre gleich beim Anlegen merken (Badge vor dem ersten Push).
      _writeLocks(created.id, locks);
    },
  });
}

module.exports = hubspotProvider;
module.exports.createLinkedPageFromHubspotPost = createLinkedPageFromHubspotPost;
module.exports.buildRelinkIndex = buildRelinkIndex;
module.exports.isHubspotHosted = isHubspotHosted;
module.exports.postTitle = postTitle;
module.exports.postDate = postDate;
module.exports.missingImageCount = missingImageCount;
module.exports.missingCtaCount = missingCtaCount;
module.exports.CTA_MISSING = CTA_MISSING;
module.exports.structuralLocks = structuralLocks;
module.exports.IMAGE_MISSING = IMAGE_MISSING;
module.exports.isLivePost = isLivePost;
