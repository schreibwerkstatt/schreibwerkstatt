'use strict';
// HubSpot: nach dem Push veroeffentlichen bzw. planen und am Post nachpruefen
// (Adapter-Methode `publish`, Facade lib/sync/providers/hubspot.js; Vertrag:
// routes/jobs/sync/push.js). Doku: docs/hubspot-sync.md → Eckdaten.

const { hubspotContentHash } = require('./meta');
const hubspot = require('../../../../db/hubspot');
const { postUpdatedAt } = require('../../../hubspot-client');
const { codedError } = require('../../request');
const moduleLogger = require('../../../../logger');

const _states = (post) => [post?.state, post?.currentState].map(s => String(s || '').toUpperCase());

/** Ist der Post geplant (geht zu `publishDate` von selbst live)? */
function isScheduledPost(post) {
  return _states(post).includes('SCHEDULED');
}

/** Ist der Post live (veroeffentlicht)? `state` bzw. `currentState` (v3 meldet
 *  je nach Endpunkt das eine oder andere, z.B. `PUBLISHED_OR_SCHEDULED` — dann
 *  entscheidet, ob das andere Feld `SCHEDULED` sagt). */
function isLivePost(post) {
  return !isScheduledPost(post) && _states(post).some(s => s.startsWith('PUBLISHED'));
}

/** Fehler beim Veroeffentlichen/Planen. Eine Ablehnung (4xx ausser Anmeldung,
 *  Rechte, Rate-Limit, 404) ist HubSpots Validierung — typisch fehlendes
 *  Beitragsbild oder Meta-Description — und wird `HUBSPOT_PUBLISH_REJECTED`
 *  mit HubSpots Meldung im Log; alles andere bleibt, wie es ist. */
function publishError(e, id) {
  const status = Number(e?.status) || 0;
  if (status >= 400 && status < 500 && ![401, 403, 404, 429].includes(status)) {
    let msg = '';
    try { msg = String(JSON.parse(e.body || '{}')?.message || ''); } catch { msg = String(e.body || ''); }
    moduleLogger.warn(`HubSpot: Veröffentlichen von Post ${id} abgelehnt (HTTP ${status}): ${msg.slice(0, 300)}`);
    return codedError('HUBSPOT_PUBLISH_REJECTED', { status, hubspotMessage: msg.slice(0, 300), cause: e });
  }
  return e;
}

/** Nach dem Push: veroeffentlichen bzw. planen und am Post nachpruefen.
 *  Ein schon live gewesener Post geht ueber `push-live` (Buffer → live); ein
 *  nie veroeffentlichter Entwurf braucht `PATCH state=PUBLISHED` — `push-live`
 *  uebernimmt dort nur den Buffer, der Post bliebe Entwurf. Planen geht fuer
 *  beide ueber den Schedule-Endpunkt. Erfolg zaehlt nur, wenn der Post danach
 *  den erwarteten Status traegt; sonst wirft es (push.js meldet
 *  `sync.publish.failed`, `published` zaehlt nicht). Laesst sich der Post
 *  nicht nachlesen, bleibt der Status am Link unangetastet (unbestaetigt). */
async function publishPost({ client, pageId, remote, publish }) {
  const id = remote?.id || hubspot.getLinkByPage(pageId)?.hubspot_post_id;
  if (!id) throw codedError('HUBSPOT_PUBLISH_UNSUPPORTED');
  const schedule = publish.mode === 'schedule';
  let wasLive;
  try { wasLive = isLivePost(await client.getPost(id)); }
  catch (e) {
    if (e?.name === 'AbortError') throw e;
    wasLive = isLivePost({ state: hubspot.getLinkByPage(pageId)?.hubspot_state });
  }
  try {
    if (schedule) await client.schedule(id, publish.at);
    else if (wasLive) await client.publishDraft(id);
    else {
      // Buffer zuerst in den Post, dann den Status: so geht der gepushte Text
      // live, egal ob HubSpot den Entwurf im Post oder im Buffer fuehrt.
      try { await client.publishDraft(id); }
      catch (e) {
        if (e?.name === 'AbortError') throw e;
        moduleLogger.warn(`HubSpot: push-live vor dem Veröffentlichen von Post ${id} fehlgeschlagen: ${e.code || e.message}`);
      }
      await client.setPostState(id, 'PUBLISHED');
    }
  } catch (e) {
    throw publishError(e, id);
  }
  // Live schalten/planen setzt drueben `updated` neu, am Entwurf ebenso.
  // Das ist kein fremder Edit: den neuen Entwurfs-Stempel als gesehen
  // merken, sonst meldete der naechste Push einen Konflikt.
  try {
    const draft = await client.getPostDraft(id);
    hubspot.setRemoteStamp(pageId, postUpdatedAt(draft), hubspotContentHash(draft) || null);
  } catch { /* bleibt der alte Stempel: schlimmstenfalls ein Konflikt zu viel */ }
  let post;
  try { post = await client.getPost(id); }
  catch (e) {
    if (e?.name === 'AbortError') throw e;
    moduleLogger.warn(`HubSpot: Post ${id} nach dem ${schedule ? 'Planen' : 'Veröffentlichen'} nicht lesbar (${e.code || e.message}) — Status unbestätigt, bleibt am Link`);
    throw codedError('HUBSPOT_PUBLISH_UNCONFIRMED', { cause: e });
  }
  const state = String(post?.state || post?.currentState || '').toUpperCase();
  hubspot.refreshLinkMeta(pageId, {
    hubspotState: state || null,
    hubspotUrl: post?.url || post?.absoluteUrl || null,
  });
  const ok = schedule ? (isScheduledPost(post) || (wasLive && isLivePost(post))) : isLivePost(post);
  if (!ok) {
    moduleLogger.warn(`HubSpot: Post ${id} nach dem ${schedule ? 'Planen' : 'Veröffentlichen'} im Status ${state || '?'}`);
    throw codedError('HUBSPOT_PUBLISH_NOT_APPLIED', { state });
  }
  return post;
}

module.exports = { publishPost, isLivePost, isScheduledPost, publishError };
