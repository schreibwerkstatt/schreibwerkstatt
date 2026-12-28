'use strict';
// HubSpot-Sync-Jobs: Import (alle PUBLISHED-Posts des konfigurierten Autors +
// Blogs in Jahres-Kapitel; wiederholbar, holt neue Posts nach), selektiver
// Push, Abgleich.
// Mapping 1 Buch == 1 Blog, 1 Post == 1 Page.
//
// Push, Abgleich und die POST-Routen teilen sich beide Blog-Syncs
// (routes/jobs/sync/, Adapter lib/sync/providers/hubspot.js): Erst-Push legt
// einen DRAFT-Post an, Re-Push aktualisiert den Draft-Buffer — nach einer
// Vorab-Pruefung gegen diesen Buffer, die einen Edit in HubSpot als Konflikt
// meldet, statt ihn zu ueberschreiben. Hier stehen der Import und der
// Bilder-Nachzug (Posts, die vor dem Bild-Spiegel importiert wurden).

const express = require('express');
const { updateJob, completeJob, makeJobLogger } = require('./shared');
const hubspot = require('../../db/hubspot');
const { seedImportBaseline } = require('../../lib/import-baseline');
const hubspotProvider = require('../../lib/sync/providers/hubspot');
const { relinkToastWarnings } = require('../../lib/sync/relink');
const { createLinkedPageFromHubspotPost, buildRelinkIndex, postDate, missingImageCount, missingCtaCount, structuralLocks, IMAGE_MISSING, CTA_MISSING } = hubspotProvider;
const contentStore = require('../../lib/content-store');
const { localEditAt } = require('../../lib/sync/local-stamp');
const { newer, syncPoint, classifyPull } = require('../../lib/blog-merge');
const { metaUpdatedAt } = require('../../lib/sync/local-stamp');
const { hubspotContentHash } = require('../../lib/sync/providers/hubspot/meta');
const { isHubspotGone, postUpdatedAt } = require('../../lib/hubspot-client');
const { runSyncPushJob, serializedSync, abortSignal, throwIfAborted, failSyncJob } = require('./sync/push');
const { runSyncReconcileJob } = require('./sync/reconcile');
const { mountSyncJobRoute } = require('./sync/routes');

const hubspotSyncRouter = express.Router();

// In der Sync-Kette des Buchs: nie gleichzeitig mit einem Push (routes/jobs/sync/push.js#serializedSync).
function runHubspotImportJob(jobId, bookId, userEmail) {
  return serializedSync(hubspotProvider, bookId, () => _runHubspotImportJob(jobId, bookId, userEmail));
}

/**
 * Neue Posts des Blogs uebernehmen (Import und Delta-Pull): alle
 * veroeffentlichten Posts des konfigurierten Autors puffern, aufsteigend nach
 * Datum anlegen; verknuepfte ueberspringen, unverknuepfte Abschnitte gleichen
 * Namens wieder verknuepfen. `onProgress(done, total)` optional.
 */
async function importNewPosts({ jobId, conn, client, bookId, userEmail, logger, metaState, onProgress = null }) {
  // HubSpot liefert newest-first; ungesteuert laegen Jahres-Kapitel und Seiten
  // reverse-chronologisch. Autor und Status prueft der Job selbst (die Filter-
  // Parameter gehen nur als Vorauswahl mit) — so laesst sich zaehlen, was ein
  // anderer Autor geschrieben hat.
  const posts = [];
  let otherAuthor = 0;
  for await (const post of client.iteratePosts({ blogId: conn.blogId, state: 'PUBLISHED' })) {
    throwIfAborted(jobId);
    const state = String(post?.state || post?.currentState || 'PUBLISHED');
    if (state !== 'PUBLISHED') continue;
    if (post.blogAuthorId != null && String(post.blogAuthorId) !== String(conn.authorId)) {
      otherAuthor++;
      continue;
    }
    posts.push(post);
  }
  posts.sort((a, b) => postDate(a).localeCompare(postDate(b)));

  let relink = null;
  let imported = 0;
  let skipped = 0;
  let relinked = 0;
  let relinkConflicts = 0;
  const chapterCache = new Map();
  for (let i = 0; i < posts.length; i++) {
    throwIfAborted(jobId);
    const post = posts[i];
    // Wiederverknuepfen braucht den Bestand erst, wenn ein Post fehlt.
    if (!hubspot.getLinkByPost(conn.id, post.id) && !relink) relink = await buildRelinkIndex({ conn, bookId });
    const created = await createLinkedPageFromHubspotPost({
      conn, bookId, post, chapterCache, userEmail, logger, relink, signal: abortSignal(jobId), metaState,
    });
    if (!created) {
      skipped++;
    } else if (created.relinked) {
      relinked++;
      if (created.conflict) relinkConflicts++;
      logger.info(`HubSpot-Import: Post ${post.id} -> bestehende Page ${created.id} "${created.name}" wieder verknuepft${created.conflict ? ' (Konflikt: Text weicht ab)' : ''}`);
    } else {
      logger.info(`HubSpot-Import: Post ${post.id} -> Page ${created.id} "${created.name}"`);
      imported++;
    }
    onProgress?.(i + 1, posts.length);
  }
  return { imported, skipped, relinked, relinkConflicts, otherAuthor, total: posts.length };
}

async function _runHubspotImportJob(jobId, bookId, userEmail) {
  const logger = makeJobLogger(jobId);
  try {
    hubspotProvider.requireBook(bookId, userEmail);
    const conn = hubspotProvider.resolveConn(bookId);
    const client = hubspotProvider.client(conn, abortSignal(jobId));

    updateJob(jobId, { statusText: 'job.hubspot.import.fetch', progress: 1 });
    // Tag-Index des Portals einmal je Lauf (Blog-Daten, lib/sync/providers/hubspot/meta.js).
    const metaState = {};
    const r = await importNewPosts({
      jobId, conn, client, bookId, userEmail, logger, metaState,
      onProgress: (done, total) => updateJob(jobId, {
        statusText: 'job.hubspot.import.progress',
        statusParams: { done, total },
        progress: Math.min(98, 2 + Math.round((done / total) * 95)),
      }),
    });

    hubspot.markInitialImportDone(conn.id);
    if (r.imported > 0) await seedImportBaseline(bookId, userEmail, logger, 'HubSpot-Import');

    logger.info(`HubSpot-Import: ${r.imported} importiert, ${r.relinked} wieder verknuepft (${r.relinkConflicts} Konflikt), ${r.skipped} bereits verknuepft, ${r.otherAuthor} von anderem Autor.`);
    completeJob(jobId, {
      imported: r.imported, skipped: r.skipped, relinked: r.relinked, relinkConflicts: r.relinkConflicts,
      otherAuthor: r.otherAuthor, totalCount: r.total,
      // Beitraege anderer Autoren bleiben draussen (das Buch ist das Archiv des
      // eingestellten Autors) — der Toast sagt aber, dass es sie gibt.
      toastWarnings: [
        ...relinkToastWarnings(r.relinkConflicts),
        ...(r.otherAuthor > 0 ? [{ key: 'hubspot.import.otherAuthor', n: r.otherAuthor }] : []),
      ],
    }, null, `${r.imported} Posts importiert`);
  } catch (e) {
    if (e.name !== 'AbortError') makeJobLogger(jobId).error(`HubSpot-Import-Fehler: ${e.code || e.message}`);
    // Fehlertext als i18n-Key (hubspot.error.<CODE>), nicht als roher Code.
    failSyncJob(hubspotProvider, jobId, e, 'HUBSPOT_IMPORT_FAILED');
  }
}

// ── Bilder-Nachzug ──────────────────────────────────────────────────────────
// Posts, die importiert wurden, bevor der Import Bilder spiegelte, tragen im
// Abschnitt keine Bilder; ein Push loeschte sie im Entwurf (darum die Sperre
// `image-missing`). Der Nachzug liest je verknuepftem Abschnitt den Entwurf
// und zieht ihn neu (`applyRemote`: Inhalt + gespiegelte Bilder, Block-IDs
// bleiben) — aber nur, wo es sicher ist:
//   - Abschnitt seit dem Sync-Punkt unveraendert, kein offener Konflikt
//     (Save mit expected_updated_at; ein Save dazwischen gewinnt)
//   - Entwurf seit dem gesehenen Stand unveraendert, sonst Konflikt setzen —
//     der Diff entscheidet (und spiegelt beim Uebernehmen ebenfalls)
//   - nur Abschnitte, denen tatsaechlich Bilder oder CTA-Platzhalter fehlen
//     (CTAs mitten im Post, lib/hubspot-html/cta.js)
// Abschnitte mit lokalen Aenderungen bleiben unangetastet und bekommen die
// Bildsperre, damit kein Push die Bilder loescht. Revision: savePage legt eine
// Baseline an, der alte Stand bleibt wiederherstellbar.
// Ebenfalls in der Sync-Kette: ein paralleler Push schriebe den Entwurf, den
// der Nachzug eben gelesen hat, und `markLinkPulled` setzte danach den alten
// Entwurfs-Stempel zurueck — der naechste Push meldete einen Schein-Konflikt.
function runHubspotImageRepairJob(jobId, bookId, userEmail) {
  return serializedSync(hubspotProvider, bookId, () => _runHubspotImageRepairJob(jobId, bookId, userEmail));
}

async function _runHubspotImageRepairJob(jobId, bookId, userEmail) {
  const logger = makeJobLogger(jobId);
  try {
    hubspotProvider.requireBook(bookId, userEmail);
    const conn = hubspotProvider.resolveConn(bookId);
    const signal = abortSignal(jobId);
    const client = hubspotProvider.client(conn, signal);
    const links = hubspot.listLinksForConnection(conn.id);
    const repaired = [];
    const skipped = [];
    let images = 0;
    let ctas = 0;
    const skip = (pageId, reason) => skipped.push({ pageId, reason });

    for (let i = 0; i < links.length; i++) {
      throwIfAborted(jobId);
      const link = hubspot.getLinkByPage(links[i].page_id);
      updateJob(jobId, {
        statusText: 'job.hubspot.images.progress',
        statusParams: { done: i + 1, total: links.length },
        progress: Math.min(98, 2 + Math.round(((i + 1) / Math.max(1, links.length)) * 95)),
      });
      if (!link) continue;
      const pageId = link.page_id;
      if (link.conflict_state === 'detected') { skip(pageId, 'CONFLICT'); continue; }
      const pageRow = await contentStore.loadPage(pageId).catch(() => null);
      if (!pageRow || Number(pageRow.book_id) !== Number(bookId)) { skip(pageId, 'PAGE_NOT_FOUND'); continue; }
      const html = pageRow.html || pageRow.body_html || '';

      let draft;
      try {
        draft = await client.getPostDraft(link.hubspot_post_id);
      } catch (e) {
        if (signal?.aborted) throw e;
        skip(pageId, isHubspotGone(e) ? 'REMOTE_GONE' : (e.code || 'HUBSPOT_FETCH_FAILED'));
        continue;
      }
      if (hubspotProvider.isGone(draft)) { skip(pageId, 'REMOTE_GONE'); continue; }
      const missing = await missingImageCount(draft.postBody || '', { html, bookId, hubId: conn.id });
      const missingCtas = await missingCtaCount(draft.postBody || '', { html });
      if (!missing && !missingCtas) {
        // Nichts fehlt (mehr): eine alte Bild-/CTA-Sperre faellt, die
        // strukturelle kommt frisch vom Entwurf.
        hubspot.setLockedBlocks(pageId, await structuralLocks(draft));
        continue;
      }
      const missingLocks = [...(missing ? [IMAGE_MISSING] : []), ...(missingCtas ? [CTA_MISSING] : [])];

      const localChanged = newer(localEditAt(pageId, pageRow.updated_at), syncPoint(link));
      const seen = hubspotProvider.linkStamp(link);
      const now = hubspotProvider.remoteStamp(draft);
      if (seen && now && newer(now, seen)) {
        hubspot.setConflictState(pageId, 'detected');
        skip(pageId, 'CONFLICT');
        continue;
      }
      if (localChanged) {
        hubspot.setLockedBlocks(pageId, [...await structuralLocks(draft), ...missingLocks]);
        skip(pageId, 'LOCAL_CHANGES');
        continue;
      }
      let applied;
      try {
        applied = await hubspotProvider.applyRemote({
          pageId, bookId, pageRow, remote: draft, userEmail, logger, signal,
          expectedUpdatedAt: pageRow.updated_at, source: 'import',
        });
      } catch (e) {
        if (e?.name === 'AbortError') throw e;
        if (e?.code === 'PAGE_CONFLICT') { skip(pageId, 'LOCAL_CHANGES'); continue; }
        throw e;
      }
      await hubspotProvider.db.markLinkPulled(pageId, draft, applied?.syncedAt || null);
      images += missing;
      ctas += missingCtas;
      repaired.push(pageId);
      logger.info(`HubSpot-Bilder: Page ${pageId} aus Post ${link.hubspot_post_id} neu gezogen (${missing} Bilder, ${missingCtas} CTAs fehlten)`);
    }

    const localChanges = skipped.filter(x => x.reason === 'LOCAL_CHANGES').length;
    logger.info(`HubSpot-Bilder: ${repaired.length} Abschnitte nachgezogen, ${skipped.length} übersprungen (${localChanges} mit lokalen Änderungen).`);
    completeJob(jobId, {
      repaired: repaired.length, images, ctas, skipped,
      toastWarnings: localChanges > 0 ? [{ key: 'hubspot.images.localChanges', n: localChanges }] : [],
    }, null, `${repaired.length} Abschnitte nachgezogen`);
  } catch (e) {
    if (e.name !== 'AbortError') makeJobLogger(jobId).error(`HubSpot-Bilder-Nachzug-Fehler: ${e.code || e.message}`);
    failSyncJob(hubspotProvider, jobId, e, 'HUBSPOT_IMPORT_FAILED');
  }
}

// ── Delta-Pull ──────────────────────────────────────────────────────────────
// Aenderungen aus HubSpot in die App (docs/hubspot-sync.md#delta-pull), wie der
// WordPress-Pull: je verknuepftem Abschnitt den ENTWURF lesen (den der Push
// ueberschreibt) und nach lib/blog-merge.js#classifyPull entscheiden —
//   'update'   drueben neuer, Abschnitt seit dem Sync-Punkt unveraendert →
//              uebernehmen (Text, Bilder, Titel, Lead, Blog-Daten; Save mit
//              expected_updated_at, ein Save dazwischen wird Konflikt)
//   'conflict' beide Seiten geaendert → Konflikt-Diff
//   'seen'     nur der Stempel bewegt (gleicher Fingerabdruck: veroeffentlicht,
//              geplant) → Stempel als gesehen
// Danach neue Posts wie der Import. Geloeschte Posts entfernt der Abgleich,
// nicht der Pull. Laeuft von Hand und naechtlich (routes/jobs/sync/nightly.js).
function runHubspotPullJob(jobId, bookId, userEmail) {
  return serializedSync(hubspotProvider, bookId, () => _runHubspotPullJob(jobId, bookId, userEmail));
}

async function _runHubspotPullJob(jobId, bookId, userEmail) {
  const logger = makeJobLogger(jobId);
  try {
    hubspotProvider.requireBook(bookId, userEmail);
    const conn = hubspotProvider.resolveConn(bookId);
    if (!conn.initialImportDoneAt) throw Object.assign(new Error('HUBSPOT_IMPORT_FIRST'), { code: 'HUBSPOT_IMPORT_FIRST' });
    const client = hubspotProvider.client(conn, abortSignal(jobId));
    const startedAt = new Date().toISOString();
    const metaState = {};
    const links = hubspot.listLinksForConnection(conn.id);
    let updated = 0;
    let conflicts = 0;
    let skipped = 0;
    let failed = 0;
    const renamed = [];

    for (let i = 0; i < links.length; i++) {
      throwIfAborted(jobId);
      const link = links[i];
      const pageId = link.page_id;
      updateJob(jobId, {
        statusText: 'job.hubspot.pull.progress', statusParams: { done: i + 1, total: links.length },
        progress: Math.min(80, 2 + Math.round(((i + 1) / Math.max(1, links.length)) * 78)),
      });
      if (link.conflict_state === 'detected') { conflicts++; continue; }
      let draft;
      try {
        draft = await client.getPostDraft(link.hubspot_post_id);
      } catch (e) {
        if (e?.name === 'AbortError') throw e;
        if (e?.code === 'HUBSPOT_AUTH_FAILED' || e?.code === 'HUBSPOT_FORBIDDEN') throw e;
        // Geloescht (isHubspotGone) oder nicht lesbar: der Abgleich entscheidet.
        logger.warn(`HubSpot-Pull: Post ${link.hubspot_post_id} (Page ${pageId}) nicht lesbar: ${e.code || e.message}`);
        failed++;
        continue;
      }
      if (!draft || hubspotProvider.isGone(draft)) { skipped++; continue; }
      const pageRow = await contentStore.loadPage(pageId).catch(() => null);
      if (!pageRow) { skipped++; continue; }
      const stamp = postUpdatedAt(draft);
      const action = classifyPull({
        hasLink: true,
        wpModifiedAt: stamp,
        linkModifiedAt: hubspotProvider.linkStamp(link),
        pageUpdatedAt: pageRow.updated_at,
        headlineUpdatedAt: metaUpdatedAt(pageId),
        lastPulledAt: link.last_pulled_at,
        lastPushedAt: link.last_pushed_at,
        remoteHash: hubspotContentHash(draft),
        linkHash: link.content_hash,
      });
      if (action === 'seen') {
        hubspot.markRemoteSeen(pageId, { remoteUpdatedAt: stamp, previewKey: draft.previewKey || null });
        skipped++;
        continue;
      }
      if (action === 'conflict') {
        hubspot.setConflictState(pageId, 'detected');
        logger.info(`HubSpot-Pull: Page ${pageId} "${pageRow.name}" (Post ${link.hubspot_post_id}) beidseitig geaendert, Konflikt gesetzt`);
        conflicts++;
        continue;
      }
      if (action !== 'update') { skipped++; continue; }
      let applied;
      try {
        applied = await hubspotProvider.applyRemote({
          pageId, bookId, pageRow, remote: draft, userEmail, expectedUpdatedAt: pageRow.updated_at,
          logger, signal: abortSignal(jobId), metaState,
        });
      } catch (e) {
        if (e?.code !== 'PAGE_CONFLICT') throw e;
        hubspot.setConflictState(pageId, 'detected');
        logger.info(`HubSpot-Pull: Page ${pageId} "${pageRow.name}" waehrend des Pulls lokal geaendert – Konflikt statt Ueberschreiben`);
        conflicts++;
        continue;
      }
      await hubspotProvider.db.markLinkPulled(pageId, draft, applied?.syncedAt || null);
      if (applied?.name) renamed.push({ pageId, name: applied.name });
      logger.info(`HubSpot-Pull: Page ${pageId} "${applied?.name || pageRow.name}" aus Post ${link.hubspot_post_id} aktualisiert`);
      updated++;
    }

    updateJob(jobId, { statusText: 'job.hubspot.import.fetch', progress: 82 });
    const r = await importNewPosts({ jobId, conn, client, bookId, userEmail, logger, metaState });
    if (r.imported > 0) await seedImportBaseline(bookId, userEmail, logger, 'HubSpot-Pull');
    hubspot.touchPull(conn.id, startedAt);

    logger.info(`HubSpot-Pull: ${updated} aktualisiert, ${r.imported} neu, ${conflicts} Konflikt, ${failed} nicht lesbar, ${skipped} unveraendert.`);
    completeJob(jobId, {
      updated, created: r.imported, relinked: r.relinked, conflicts: conflicts + r.relinkConflicts, skipped, failed, renamed,
      toastWarnings: [
        ...relinkToastWarnings(r.relinkConflicts),
        ...(failed > 0 ? [{ key: 'hubspot.pull.failed', n: failed }] : []),
      ],
    }, null, `${updated} aktualisiert / ${r.imported} neu / ${conflicts} Konflikt`);
  } catch (e) {
    if (e.name !== 'AbortError') makeJobLogger(jobId).error(`HubSpot-Pull-Fehler: ${e.code || e.message}`);
    failSyncJob(hubspotProvider, jobId, e, 'HUBSPOT_PULL_FAILED');
  }
}

function runHubspotPushJob(jobId, bookId, userEmail, pageIds, publish = null) {
  return runSyncPushJob(hubspotProvider, jobId, bookId, userEmail, pageIds, publish);
}

function runHubspotReconcileJob(jobId, bookId, userEmail) {
  return runSyncReconcileJob(hubspotProvider, jobId, bookId, userEmail);
}

mountSyncJobRoute(hubspotSyncRouter, hubspotProvider, {
  type: 'hubspot-import', label: 'job.label.hubspotImport', run: runHubspotImportJob,
  bookExclusive: ['hubspot-import', 'hubspot-images', 'hubspot-pull'],
});
mountSyncJobRoute(hubspotSyncRouter, hubspotProvider, {
  type: 'hubspot-images', label: 'job.label.hubspotImages', run: runHubspotImageRepairJob,
  bookExclusive: ['hubspot-import', 'hubspot-images', 'hubspot-pull'],
});
mountSyncJobRoute(hubspotSyncRouter, hubspotProvider, {
  type: 'hubspot-pull', label: 'job.label.hubspotPull', run: runHubspotPullJob,
  bookExclusive: ['hubspot-import', 'hubspot-images', 'hubspot-pull'],
});
mountSyncJobRoute(hubspotSyncRouter, hubspotProvider, {
  type: 'hubspot-reconcile', label: 'job.label.hubspotReconcile', run: runHubspotReconcileJob,
});
mountSyncJobRoute(hubspotSyncRouter, hubspotProvider, {
  type: 'hubspot-push', label: 'job.label.hubspotPushCount', run: runHubspotPushJob, withPages: true,
});

module.exports = { hubspotSyncRouter, importNewPosts, runHubspotImportJob, runHubspotPullJob, runHubspotImageRepairJob, runHubspotPushJob, runHubspotReconcileJob };
