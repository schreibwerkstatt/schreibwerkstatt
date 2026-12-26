'use strict';
// HubSpot-Jobs neben Import/Push/Pull (routes/jobs/hubspot-sync.js):
//   hubspot-state  Abschnitte zurueckziehen (live → Entwurf) oder archivieren
//                  (zurueckziehen, im HubSpot-Dashboard archivieren, Verknuepfung
//                  loesen). Body: `page_ids`, `action: 'unpublish' | 'archive'`.
//   hubspot-stats  Aufrufzahlen je Post (Reporting-API) an die Links schreiben.
// Beide in der Sync-Kette des Buchs (push.js#serializedSync): ein Push dazwischen
// schriebe den Entwurf, dessen Stempel der Job gerade nachzieht.
// Doku: docs/hubspot-sync.md → «Zurückziehen und archivieren», «Aufrufzahlen».

const express = require('express');
const { updateJob, completeJob, makeJobLogger } = require('./shared');
const hubspot = require('../../db/hubspot');
const hubspotProvider = require('../../lib/sync/providers/hubspot');
const { isLivePost, isScheduledPost } = require('../../lib/sync/providers/hubspot/publish');
const { hubspotContentHash } = require('../../lib/sync/providers/hubspot/meta');
const { postUpdatedAt } = require('../../lib/hubspot-client');
const { newer } = require('../../lib/blog-merge');
const { codedError } = require('../../lib/sync/request');
const { errorI18n } = require('../../lib/sync/error-keys');
const { serializedSync, abortSignal, throwIfAborted, failSyncJob } = require('./sync/push');
const { mountSyncJobRoute } = require('./sync/routes');

const hubspotExtrasRouter = express.Router();

const STATE_ACTIONS = new Set(['unpublish', 'archive']);
function _stateOpts(body) {
  const a = String(body?.action || '');
  return STATE_ACTIONS.has(a) ? { mode: a } : false;
}

const _goesOut = (post) => isLivePost(post) || isScheduledPost(post);

/** Entwurf lesen; null, wenn er nicht lesbar ist (Abbruch wirft weiter). */
async function _readDraft(client, postId) {
  try { return await client.getPostDraft(postId); }
  catch (e) {
    if (e?.name === 'AbortError') throw e;
    return null;
  }
}

/** Entspricht der Entwurf dem Stand, den die App zuletzt gesehen hat? */
function _draftSeen(link, draft) {
  if (!link || !draft) return false;
  const hash = hubspotContentHash(draft);
  if (hash && link.content_hash) return hash === link.content_hash;
  const stamp = postUpdatedAt(draft);
  const seen = hubspotProvider.linkStamp(link);
  return !!(stamp && seen) && !newer(stamp, seen);
}

/** Live- oder geplanter Post zurueck in den Entwurf. Erfolg zaehlt erst, wenn
 *  der Post danach weder live noch geplant ist — `PATCH state=DRAFT` ist in HubSpots Doku nicht
 *  beschrieben, darum nachlesen statt der Antwort trauen. Liefert true, wenn
 *  zurueckgezogen wurde, false, wenn der Post schon Entwurf war. */
async function _unpublish(client, pageId, postId) {
  const before = await client.getPost(postId);
  if (!_goesOut(before)) {
    hubspot.refreshLinkMeta(pageId, { hubspotState: String(before?.state || 'DRAFT').toUpperCase() });
    return false;
  }
  const draftBefore = await _readDraft(client, postId);
  const unchanged = _draftSeen(hubspot.getLinkByPage(pageId), draftBefore);
  await client.patchPost(postId, { state: 'DRAFT' });
  const after = await client.getPost(postId);
  if (_goesOut(after)) throw codedError('HUBSPOT_UNPUBLISH_NOT_APPLIED');
  hubspot.refreshLinkMeta(pageId, { hubspotState: String(after?.state || 'DRAFT').toUpperCase() });
  // HubSpot setzt `updated` neu, der Inhalt bleibt: als gesehen merken, sonst
  // meldete der naechste Push einen Konflikt. Nur, wenn drueben niemand
  // geschrieben hat — sonst holte der Pull die fremde Bearbeitung nie, und der
  // naechste Push ueberschriebe sie ohne Konflikt.
  if (unchanged) {
    const draft = await _readDraft(client, postId);
    const hash = hubspotContentHash(draft);
    if (draft && hash === hubspotContentHash(draftBefore)) hubspot.setRemoteStamp(pageId, postUpdatedAt(draft), hash || null);
  }
  return true;
}

async function _archive(client, pageId, postId) {
  await _unpublish(client, pageId, postId);
  await client.patchPost(postId, { archivedInDashboard: true });
  const post = await client.getPost(postId);
  if (!post?.archivedInDashboard) throw codedError('HUBSPOT_ARCHIVE_NOT_APPLIED');
  // Der Abschnitt bleibt, nur die Verknuepfung faellt: ein spaeterer Push legt
  // einen neuen Entwurf an, statt in den archivierten Post zu schreiben.
  hubspot.deleteLink(pageId);
}

function runHubspotStateJob(jobId, bookId, userEmail, pageIds, opts) {
  return serializedSync(hubspotProvider, bookId, () => _runHubspotStateJob(jobId, bookId, userEmail, pageIds, opts));
}

async function _runHubspotStateJob(jobId, bookId, userEmail, pageIds, opts) {
  const logger = makeJobLogger(jobId);
  const action = opts?.mode;
  try {
    hubspotProvider.requireBook(bookId, userEmail);
    if (!STATE_ACTIONS.has(action)) throw codedError('HUBSPOT_STATE_INVALID');
    const conn = hubspotProvider.resolveConn(bookId);
    const client = hubspotProvider.client(conn, abortSignal(jobId));
    let done = 0;
    let skipped = 0;
    const errors = [];
    for (let i = 0; i < pageIds.length; i++) {
      throwIfAborted(jobId);
      const pageId = pageIds[i];
      updateJob(jobId, {
        statusText: 'job.hubspot.state.progress', statusParams: { done: i + 1, total: pageIds.length },
        progress: Math.round(((i + 1) / pageIds.length) * 95),
      });
      const link = hubspot.getLinkByPage(pageId);
      if (!link || link.hub_id !== conn.id) { skipped++; continue; }
      try {
        if (action === 'archive') {
          await _archive(client, pageId, link.hubspot_post_id);
          done++;
        } else if (await _unpublish(client, pageId, link.hubspot_post_id)) {
          done++;
        } else {
          skipped++;
        }
        logger.info(`HubSpot-${action}: Page ${pageId} (Post ${link.hubspot_post_id}) erledigt`);
      } catch (e) {
        if (e?.name === 'AbortError') throw e;
        if (e?.code === 'HUBSPOT_AUTH_FAILED') throw e;
        logger.warn(`HubSpot-${action}: Page ${pageId} (Post ${link.hubspot_post_id}) fehlgeschlagen: ${e.code || e.message}`);
        errors.push({ pageId, err: e });
      }
    }
    // Ein Auftrag, der fuer keinen Abschnitt durchging, ist ein Fehler — der
    // Toast nennt dann den Grund statt «fertig».
    if (errors.length && !done) throw errors[0].err;
    const warnings = errors.map(({ err }) => errorI18n(hubspotProvider, err.code, 'HUBSPOT_STATE_FAILED'));
    completeJob(jobId, {
      action, done, skipped, failed: errors.length,
      failedPageIds: errors.map(x => x.pageId),
      toastWarnings: warnings.map(w => ({ key: w.key, params: w.params || {} })),
    }, null, `${done} ${action} / ${errors.length} Fehler`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`HubSpot-${action || 'state'}-Fehler: ${e.code || e.message}`);
    failSyncJob(hubspotProvider, jobId, e, 'HUBSPOT_STATE_FAILED');
  }
}

function _ymd(d) {
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}
// Zeitraum `total` ueber die ganze Lebenszeit eines Blogs: Anfang weit genug
// zurueck, dass kein Post davor liegt (HubSpot gibt es seit 2006).
const STATS_START = '20060101';

function runHubspotStatsJob(jobId, bookId, userEmail) {
  return serializedSync(hubspotProvider, bookId, () => _runHubspotStatsJob(jobId, bookId, userEmail));
}

async function _runHubspotStatsJob(jobId, bookId, userEmail) {
  const logger = makeJobLogger(jobId);
  try {
    hubspotProvider.requireBook(bookId, userEmail);
    const conn = hubspotProvider.resolveConn(bookId);
    const client = hubspotProvider.client(conn, abortSignal(jobId));
    updateJob(jobId, { statusText: 'job.hubspot.stats.fetch', progress: 10 });
    let rows;
    try {
      rows = await client.blogPostViews({ start: STATS_START, end: _ymd(new Date()) });
    } catch (e) {
      // Das Reporting braucht einen eigenen Scope; ein Token nur fuer Blog-
      // Inhalte bekommt 403. Eigener Text mit Hinweis statt «Zugriff verweigert».
      if (e?.code === 'HUBSPOT_FORBIDDEN' || e?.status === 403) throw codedError('HUBSPOT_STATS_FORBIDDEN', { cause: e });
      throw e;
    }
    throwIfAborted(jobId);
    const views = new Map(rows.map(r => [r.id, r.views]));
    const updated = hubspot.setViews(conn.id, views);
    hubspot.touchStats(conn.id);
    logger.info(`HubSpot-Aufrufe: ${rows.length} Posts im Bericht, ${updated} Links aktualisiert`);
    completeJob(jobId, { posts: rows.length, updated }, null, `${updated} Links`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`HubSpot-Aufrufe-Fehler: ${e.code || e.message}`);
    failSyncJob(hubspotProvider, jobId, e, 'HUBSPOT_STATS_FAILED');
  }
}

mountSyncJobRoute(hubspotExtrasRouter, hubspotProvider, {
  type: 'hubspot-state', label: 'job.label.hubspotState', run: runHubspotStateJob,
  withPages: true, parseOpts: _stateOpts, optsInvalidCode: 'HUBSPOT_STATE_INVALID',
});
mountSyncJobRoute(hubspotExtrasRouter, hubspotProvider, {
  type: 'hubspot-stats', label: 'job.label.hubspotStats', run: runHubspotStatsJob,
});

module.exports = { hubspotExtrasRouter, runHubspotStateJob, runHubspotStatsJob };
