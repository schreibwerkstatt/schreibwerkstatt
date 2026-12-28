'use strict';
// Blog-Sync-Jobs (WordPress): einmaliger Initial-Import, manueller Delta-Pull,
// selektiver Push, Abgleich. Mapping 1 Blog == 1 Buch, 1 WP-Post == 1 Page.
// Block-Editor-HTML round-trips via lib/wp-html.js (Gutenberg-Block-Markup).
// Konflikt-Strategie: Timestamp-LWW (docs/blog-sync.md).
//
// Import und Pull sind WordPress-spezifisch und stehen hier. Push, Abgleich und
// die POST-Routen teilen sich beide Blog-Syncs (routes/jobs/sync/, Adapter
// lib/sync/providers/wordpress.js). Import + Pull schreiben Seiten und Links
// eines Buchs und laufen darum pro BUCH exklusiv (nicht pro User).

const express = require('express');
const { updateJob, completeJob, makeJobLogger } = require('./shared');
const blogs = require('../../db/blogs');
const contentStore = require('../../lib/content-store');
const { classifyPull, wpContentHash } = require('../../lib/blog-merge');
const {
  applyPostToPage, createLinkedPageFromPost, postYear, pullCursor, repullPages,
} = require('../../lib/blog-pull');
const { buildRelinkIndex, relinkToastWarnings } = require('../../lib/sync/relink');
const { seedImportBaseline } = require('../../lib/import-baseline');
const { metaUpdatedAt } = require('../../lib/sync/local-stamp');
const { wpLossyBlocks } = require('../../lib/blog-html');
const wordpress = require('../../lib/sync/providers/wordpress');
const { runSyncPushJob, serializedSync, abortSignal, throwIfAborted, failSyncJob } = require('./sync/push');
const { runSyncReconcileJob } = require('./sync/reconcile');
const { mountSyncJobRoute, activeBookJob } = require('./sync/routes');

const blogSyncRouter = express.Router();

// Job-Typen, die Seiten + Links eines Buchs anlegen: pro Buch exklusiv.
const BOOK_EXCLUSIVE_TYPES = ['blog-import', 'blog-pull', 'blog-repull'];

/** Aktiver (queued/running) Import/Pull fuer dieses Buch, egal von wem. */
function _activeBookSyncJob(bookId) {
  return activeBookJob(bookId, BOOK_EXCLUSIVE_TYPES);
}

/** Eine Seite der Post-Liste. Jenseits der letzten Seite antwortet WordPress
 *  400 (`rest_post_invalid_page_number`) — das passiert, wenn waehrend des
 *  Laufs drueben Posts geloescht werden und `X-WP-TotalPages` schrumpft. Das ist
 *  das Ende der Liste, kein Fehler des ganzen Laufs. */
async function _listPage(wp, args) {
  try {
    return await wp.listPosts(args);
  } catch (e) {
    if (args.page > 1 && /_HTTP_400$/.test(String(e?.code || ''))) {
      return { posts: [], totalPages: args.page - 1, total: 0, endOfList: true };
    }
    throw e;
  }
}

/** IDs aller Posts (ausser Papierkorb), die der Lauf nicht gelesen hat —
 *  Nachlese des Imports. Nur `id` je Post, paginiert wie die Liste. */
async function _missingPostIds(wp, seenIds, jobId) {
  const all = [];
  let page = 1;
  let totalPages = 1;
  do {
    throwIfAborted(jobId);
    const { posts, totalPages: tp } = await _listPage(wp, { page, perPage: 100, fields: 'id' });
    totalPages = tp || 1;
    for (const p of posts) all.push(Number(p.id));
    page++;
  } while (page <= totalPages);
  return [...new Set(all)].filter(id => Number.isInteger(id) && !seenIds.has(id));
}

// In der Sync-Kette des Buchs: nie gleichzeitig mit einem Push (routes/jobs/sync/push.js#serializedSync).
function runBlogImportJob(jobId, bookId, userEmail) {
  return serializedSync(wordpress, bookId, () => _runBlogImportJob(jobId, bookId, userEmail));
}

async function _runBlogImportJob(jobId, bookId, userEmail) {
  const logger = makeJobLogger(jobId);
  try {
    wordpress.requireBook(bookId, userEmail);
    const conn = wordpress.resolveConn(bookId);
    if (conn.initialImportDoneAt) {
      throw Object.assign(new Error('BLOG_ALREADY_IMPORTED'), { code: 'BLOG_ALREADY_IMPORTED' });
    }
    const wp = wordpress.client(conn, abortSignal(jobId));

    updateJob(jobId, { statusText: 'job.blog.import.fetchPage', statusParams: { page: 1 }, progress: 1 });
    const startedAt = new Date().toISOString();
    let page = 1;
    let totalPages = 1;
    let totalCount = 0;
    let imported = 0;
    let processed = 0;
    let skipped = 0;
    let relinked = 0;
    let relinkConflicts = 0;
    const chapterCache = new Map();
    // Unverlinkte Abschnitte desselben Buchs (nach Zielwechsel oder Trennen):
    // passende Posts haengen sich daran, statt eine Dublette anzulegen.
    const relink = await buildRelinkIndex({ bookId });
    // Zaehlt Quellen-Chips, die ohne `data-src` zurueckkamen (KSES, siehe
    // lib/wp-html.js#_degradeCitesWithoutPointer) und darum zu Klartext wurden.
    const citeStats = {};

    const seenIds = new Set();
    async function importPost(post) {
      throwIfAborted(jobId);
      seenIds.add(Number(post.id));
      // Fortschritt je verarbeitetem Beitrag, nicht nur je neu angelegtem:
      // beim Wieder-Anschluss eines bestehenden Buchs stand der Balken sonst still.
      processed++;
      updateJob(jobId, {
        statusText: 'job.blog.import.progress',
        statusParams: { done: processed, total: Math.max(totalCount, processed) },
        progress: Math.min(98, Math.round((processed / Math.max(1, totalCount, processed)) * 95) + 1),
      });
      // Idempotenz: ein abgebrochener Import hinterlaesst verlinkte Posts ohne
      // `initial_import_done_at`. Der naechste Lauf ueberspringt sie, statt an
      // UNIQUE(blog_id, wp_post_id) zu scheitern (und davor eine verwaiste
      // Seite anzulegen).
      const created = await createLinkedPageFromPost({
        conn, bookId, post, chapterCache, userEmail, citeStats, logger, relink,
        wpModifiedAt: post.modified_gmt || post.date_gmt || '',
      });
      if (!created) {
        skipped++;
        return;
      }
      if (created.relinked) {
        relinked++;
        if (created.conflict) relinkConflicts++;
        logger.info(`Blog-Import: WP-Post ${post.id} -> bestehende Page ${created.id} "${created.name}" wieder verknuepft${created.conflict ? ' (Inhalt weicht ab, Konflikt)' : ''}`);
        return;
      }
      logger.info(`Blog-Import: WP-Post ${post.id} -> Page ${created.id} "${created.name}" (Kapitel ${postYear(post)})`);
      imported++;
    }

    do {
      throwIfAborted(jobId);
      const { posts, totalPages: tp, total } = await _listPage(wp, { page, perPage: 100 });
      totalPages = tp || 1;
      if (page === 1) totalCount = total;
      for (const post of posts) await importPost(post);
      page++;
    } while (page <= totalPages);

    // Nachlese: die Liste blaettert per Offset. Kommt waehrend des Laufs ein
    // schon gelesener Post in den Papierkorb, rutscht alles eine Position nach
    // vorn, und der erste Post der naechsten Seite wird nie gelesen. Fehlen
    // gegenueber der Gesamtzahl der ersten Seite Posts, einmal alle IDs holen
    // und die ungelesenen gezielt nachladen.
    if (seenIds.size < totalCount) {
      const missing = await _missingPostIds(wp, seenIds, jobId);
      if (missing.length) logger.info(`Blog-Import: Nachlese — ${missing.length} beim Blaettern uebersprungene Post(s) werden nachgeladen`);
      for (let i = 0; i < missing.length; i += 100) {
        throwIfAborted(jobId);
        const { posts } = await wp.listPosts({ page: 1, perPage: 100, include: missing.slice(i, i + 100) });
        for (const post of posts) if (!seenIds.has(Number(post.id))) await importPost(post);
      }
    }

    blogs.markInitialImportDone(conn.id);
    blogs.touchPull(conn.id, startedAt);

    // Vortags-Baseline (Donut braucht prevChars vor heute, sonst Schreiben am
    // Import-Tag = 0). Analog folder-import.
    if (imported > 0) await seedImportBaseline(bookId, userEmail, logger, 'Blog-Import');
    if (relinked) logger.info(`Blog-Import: ${relinked} bestehende Abschnitte wieder verknuepft, davon ${relinkConflicts} mit abweichendem Inhalt.`);

    if (citeStats.citesDegraded) {
      logger.warn(`Blog-Import: ${citeStats.citesDegraded} Quellenangabe(n) ohne Zeiger — als Klartext uebernommen (WP-Benutzer ohne unfiltered_html?).`);
    }
    logger.info(`Initial-Import: ${imported} Posts importiert, ${skipped} bereits verlinkt.`);
    completeJob(jobId, { imported, skipped, relinked, relinkConflicts, totalCount, citesDegraded: citeStats.citesDegraded || 0, toastWarnings: relinkToastWarnings(relinkConflicts) }, null,
      `${imported} Posts importiert`);
  } catch (e) {
    if (e.name !== 'AbortError') makeJobLogger(jobId).error(`Blog-Import-Fehler: ${e.message}`);
    // Code → `blog.error.<CODE>` (z.B. BLOG_ALREADY_IMPORTED, BLOG_AUTH_FAILED).
    failSyncJob(wordpress, jobId, e, 'BLOG_IMPORT_FAILED');
  }
}

// In der Sync-Kette des Buchs: nie gleichzeitig mit einem Push (routes/jobs/sync/push.js#serializedSync).
function runBlogPullJob(jobId, bookId, userEmail) {
  return serializedSync(wordpress, bookId, () => _runBlogPullJob(jobId, bookId, userEmail));
}

async function _runBlogPullJob(jobId, bookId, userEmail) {
  const logger = makeJobLogger(jobId);
  try {
    wordpress.requireBook(bookId, userEmail);
    const conn = wordpress.resolveConn(bookId);
    if (!conn.initialImportDoneAt) {
      throw Object.assign(new Error('BLOG_IMPORT_FIRST'), { code: 'BLOG_IMPORT_FIRST' });
    }
    const wp = wordpress.client(conn, abortSignal(jobId));

    updateJob(jobId, { statusText: 'job.blog.pull.fetch', progress: 1 });
    const startedAt = new Date().toISOString();
    // Ab wann fragen: frueherer von App-Start des letzten Laufs und juengstem
    // gesehenen WordPress-Stempel minus Marge (lib/blog-pull.js#pullCursor).
    const modifiedAfter = pullCursor({
      lastPullAt: conn.lastPullAt,
      maxSeenModifiedGmt: blogs.maxLinkModifiedAt(conn.id),
    });

    let page = 1;
    let totalPages = 1;
    let updated = 0;
    let created = 0;
    let conflicts = 0;
    let skipped = 0;
    let relinked = 0;
    // Wieder-Anschluss auch beim Pull-Create (lib/sync/relink.js): erst gebaut,
    // wenn der erste unverlinkte Post kommt.
    let relink = null;
    const renamed = []; // [{ pageId, name }] — Frontend zieht Tree + offenen Titel nach
    const chapterCache = new Map();
    // Siehe runBlogImportJob: Chips, die KSES den Zeiger genommen hat.
    const citeStats = {};

    do {
      throwIfAborted(jobId);
      const { posts, totalPages: tp } = await _listPage(wp, { page, perPage: 100, modifiedAfter });
      totalPages = tp || 1;

      for (const post of posts) {
        throwIfAborted(jobId);
        const link = blogs.getLinkByPost(conn.id, post.id);
        const wpModified = post.modified_gmt || post.date_gmt || '';

        if (!link) {
          if (!relink) relink = await buildRelinkIndex({ bookId });
          const createdPage = await createLinkedPageFromPost({
            conn, bookId, post, chapterCache, userEmail, citeStats, logger, relink, wpModifiedAt: wpModified,
          });
          if (!createdPage) {
            skipped++;
            continue;
          }
          if (createdPage.relinked) {
            relinked++;
            if (createdPage.conflict) conflicts++;
            logger.info(`Blog-Pull: WP-Post ${post.id} -> bestehende Page ${createdPage.id} "${createdPage.name}" wieder verknuepft${createdPage.conflict ? ' (Inhalt weicht ab, Konflikt)' : ''}`);
            continue;
          }
          logger.info(`Blog-Pull: WP-Post ${post.id} -> Page ${createdPage.id} "${createdPage.name}" neu angelegt`);
          created++;
          continue;
        }

        // Push-Sperre nachfuehren: drueben eine Galerie eingefuegt (oder wieder
        // entfernt) aendert, ob die App den Beitrag schreiben darf.
        blogs.setLockedBlocks(link.page_id, await wpLossyBlocks(post?.content?.raw || ''));
        // Status/Slug bei JEDEM gesehenen Post nachziehen, auch ohne Inhalts-
        // aenderung: „in WordPress veroeffentlicht" soll in der App ankommen.
        blogs.refreshLinkMeta(link.page_id, { wpStatus: post.status || null, wpSlug: post.slug || null });
        // Offener Konflikt (z.B. Wieder-Anschluss mit abweichendem Inhalt): der
        // User entscheidet im Diff. Ein Update hier ueberschriebe die lokale
        // Fassung und markLinkPulled raeumte den Konflikt still ab.
        if (link.conflict_state === 'detected') {
          logger.info(`Blog-Pull: Page ${link.page_id} (WP-Post ${post.id}) hat einen offenen Konflikt, uebersprungen`);
          conflicts++;
          continue;
        }
        const pageRow = await contentStore.loadPage(link.page_id).catch(() => null);
        if (!pageRow) {
          logger.warn(`Blog-Pull: Page ${link.page_id} (WP-Post ${post.id}) nicht gefunden, uebersprungen`);
          skipped++;
          continue;
        }
        const action = classifyPull({
          hasLink: true,
          wpModifiedAt: wpModified,
          linkModifiedAt: link.wp_modified_at,
          pageUpdatedAt: pageRow.updated_at,
          headlineUpdatedAt: metaUpdatedAt(link.page_id),
          lastPulledAt: link.last_pulled_at,
          lastPushedAt: link.last_pushed_at,
          // Gleicher Inhalt trotz neuerem Stempel (nur veroeffentlicht/Status
          // geaendert) → 'seen' statt Konflikt bzw. Neu-Schreiben.
          remoteHash: wpContentHash(post),
          linkHash: link.wp_content_hash,
        });

        if (action === 'seen') {
          blogs.markRemoteSeen(link.page_id, { wpModifiedAt: wpModified, wpStatus: post.status || null, wpSlug: post.slug || null });
          skipped++;
          continue;
        }
        if (action === 'conflict') {
          blogs.setConflictState(link.page_id, 'detected');
          logger.info(`Blog-Pull: Page ${link.page_id} "${pageRow.name}" (WP-Post ${post.id}) Konflikt erkannt`);
          conflicts++;
          continue;
        }
        if (action === 'update') {
          let newName;
          let syncedAt;
          try {
            // Stempel, auf dem classifyPull entschieden hat: speichert jemand die
            // Seite dazwischen, wirft savePage 409 statt seine Aenderung zu
            // ueberschreiben — das ist dann ein Konflikt wie oben.
            ({ name: newName, syncedAt } = await applyPostToPage({
              pageId: link.page_id, bookId, pageRow, post, userEmail, citeStats,
              expectedUpdatedAt: pageRow.updated_at, baseUrl: conn.baseUrl,
            }));
          } catch (e) {
            if (e?.code !== 'PAGE_CONFLICT') throw e;
            blogs.setConflictState(link.page_id, 'detected');
            logger.info(`Blog-Pull: Page ${link.page_id} "${pageRow.name}" (WP-Post ${post.id}) waehrend des Pulls lokal geaendert – Konflikt statt Ueberschreiben`);
            conflicts++;
            continue;
          }
          if (newName) renamed.push({ pageId: link.page_id, name: newName });
          blogs.markLinkPulled(link.page_id, {
            wpModifiedAt: wpModified,
            wpStatus: post.status || null,
            wpSlug: post.slug || null,
            pulledAt: syncedAt,
            wpContentHash: wpContentHash(post),
          });
          logger.info(`Blog-Pull: Page ${link.page_id} "${newName || pageRow.name}" aus WP-Post ${post.id} aktualisiert`);
          updated++;
          continue;
        }
        skipped++;
      }
      page++;
    } while (page <= totalPages);

    blogs.touchPull(conn.id, startedAt);
    if (citeStats.citesDegraded) {
      logger.warn(`Blog-Pull: ${citeStats.citesDegraded} Quellenangabe(n) ohne Zeiger — als Klartext uebernommen (WP-Benutzer ohne unfiltered_html?).`);
    }
    logger.info(`Pull: ${updated} aktualisiert, ${created} neu, ${conflicts} Konflikt, ${skipped} unverändert.`);
    completeJob(jobId, { updated, created, relinked, conflicts, skipped, renamed, citesDegraded: citeStats.citesDegraded || 0 }, null,
      `${updated} aktualisiert / ${created} neu / ${conflicts} Konflikt`);
  } catch (e) {
    if (e.name !== 'AbortError') makeJobLogger(jobId).error(`Blog-Pull-Fehler: ${e.message}`);
    failSyncJob(wordpress, jobId, e, 'BLOG_PULL_FAILED');
  }
}

function runBlogPushJob(jobId, bookId, userEmail, pageIds, publish = null) {
  return runSyncPushJob(wordpress, jobId, bookId, userEmail, pageIds, publish);
}

function runBlogReconcileJob(jobId, bookId, userEmail) {
  return runSyncReconcileJob(wordpress, jobId, bookId, userEmail);
}

/**
 * Reparatur «Unbearbeitete neu einlesen»: jeder verknuepfte Abschnitt, der seit
 * dem letzten Abgleich lokal unveraendert ist, bekommt den WordPress-Stand neu
 * (lib/blog-pull.js#repullPages — Revision davor, Konflikt-/Lokal-Schutz). Fuer
 * Abschnitte, die ein aelterer Import beschaedigt hat (Classic-Absaetze,
 * HTML-Codes im Titel). Uebersprungene zaehlen in den gelben Toast.
 */
// In der Sync-Kette des Buchs: nie gleichzeitig mit einem Push (routes/jobs/sync/push.js#serializedSync).
function runBlogRepullJob(jobId, bookId, userEmail) {
  return serializedSync(wordpress, bookId, () => _runBlogRepullJob(jobId, bookId, userEmail));
}

async function _runBlogRepullJob(jobId, bookId, userEmail) {
  const logger = makeJobLogger(jobId);
  try {
    wordpress.requireBook(bookId, userEmail);
    const conn = wordpress.resolveConn(bookId);
    const pageIds = blogs.listLinksForBlog(conn.id).map(l => l.page_id);
    updateJob(jobId, { statusText: 'job.blog.repull.progress', statusParams: { current: 0, total: pageIds.length }, progress: 1 });
    const out = await repullPages({
      bookId, pageIds, userEmail, logger, signal: abortSignal(jobId),
      onProgress: (current, total) => updateJob(jobId, {
        statusText: 'job.blog.repull.progress', statusParams: { current, total },
        progress: Math.min(98, 1 + Math.round((current / Math.max(1, total)) * 97)),
      }),
    });
    const skippedLocal = out.skipped.filter(x => x.reason === 'LOCAL_CHANGES' || x.reason === 'CONFLICT').length;
    logger.info(`Blog-Reparatur: ${out.repulled.length} neu eingelesen, ${out.skipped.length} uebersprungen (${skippedLocal} lokal bearbeitet/Konflikt).`);
    completeJob(jobId, {
      repulled: out.repulled.length, skipped: out.skipped, renamed: out.renamed,
      toastWarnings: skippedLocal ? [{ key: 'sync.repull.skipped', n: skippedLocal }] : [],
    }, null, `${out.repulled.length} neu eingelesen`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Blog-Reparatur-Fehler: ${e.code || e.message}`);
    failSyncJob(wordpress, jobId, e, 'BLOG_REPULL_FAILED');
  }
}

mountSyncJobRoute(blogSyncRouter, wordpress, {
  type: 'blog-import', label: 'job.label.blogImport', run: runBlogImportJob, bookExclusive: BOOK_EXCLUSIVE_TYPES,
});
mountSyncJobRoute(blogSyncRouter, wordpress, {
  type: 'blog-pull', label: 'job.label.blogPull', run: runBlogPullJob, bookExclusive: BOOK_EXCLUSIVE_TYPES,
});
mountSyncJobRoute(blogSyncRouter, wordpress, {
  type: 'blog-reconcile', label: 'job.label.blogReconcile', run: runBlogReconcileJob,
});
mountSyncJobRoute(blogSyncRouter, wordpress, {
  type: 'blog-repull', label: 'job.label.blogRepull', run: runBlogRepullJob, bookExclusive: BOOK_EXCLUSIVE_TYPES,
});
mountSyncJobRoute(blogSyncRouter, wordpress, {
  type: 'blog-push', label: 'job.label.blogPushCount', run: runBlogPushJob, withPages: true,
});

module.exports = { blogSyncRouter, runBlogImportJob, runBlogPullJob, runBlogPushJob, runBlogReconcileJob, runBlogRepullJob, _activeBookSyncJob, _listPage };
