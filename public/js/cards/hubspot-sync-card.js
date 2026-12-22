// Alpine.data('hubspotSyncCard') — HubSpot-Sync-Provider. Thin Wrapper über
// `createSyncCard` (sync/sync-core.js): Status-Modell, Push und Konflikt-Diff
// liegen dort und gelten für alle Provider.
//
// Re-Push aktualisiert den HubSpot-Draft-Buffer; die Live-Version drüben bleibt
// unverändert, bis der Buffer veröffentlicht wird (Push-Dialog «Pushen und
// veröffentlichen» oder in HubSpot). Trägt der Entwurf HubSpot-Module, CTAs,
// Formulare oder Bilder, die der Abschnitt nicht hat, sperrt der Server den
// Push (`locked_blocks`, Badge «nur im Blog», Tooltip `lockedTip`). Was die
// Sperre bewusst nicht erfasst (Inline-Formatierung), nennt der Push-Dialog
// (`pushNote`). Ein Edit am Draft in HubSpot fällt in der Vorab-Prüfung des
// Servers als Konflikt auf und wird nie still überschrieben.
//
// Headless display-contents-Anker, via `$hubspot`-Magic global erreichbar.

import { createSyncCard } from './sync/sync-core.js';
import { hubspotCardMethods } from './sync/hubspot-actions.js';

const hubspotSpec = {
  key: 'hubspot',
  endpointBase: '/hubspot',
  jobTypes: {
    push: 'hubspot-push',
    refresh: ['hubspot-import', 'hubspot-images', 'hubspot-pull'],
    links: ['hubspot-state', 'hubspot-stats'],
    reconcile: 'hubspot-reconcile',
  },
  pushErrorCode: 'HUBSPOT_PUSH_FAILED',
  liveUpdate: false,
  pushNote: 'hubspot.repush.warning',
  publishNote: 'hubspot.publish.needsTeaser',
  lockedTip: 'hubspot.status.lockedTip',
  remoteState(link) {
    return {
      DRAFT: 'draft', PUBLISHED: 'published', SCHEDULED: 'scheduled',
      PUBLISHED_OR_SCHEDULED: 'scheduled',
    }[String(link?.hubspot_state || '').toUpperCase()] || null;
  },
  // PUBLISHED: absolute Live-Post-URL. DRAFT/SCHEDULED: Vorschau-Link ohne
  // Login (`hs_preview=<previewKey>-<postId>` an der Post-URL), wenn HubSpot
  // den Vorschau-Schluessel geliefert hat; sonst die Editor-URL (`portalId`
  // liefert `/hubspot/:bookId/links` mit).
  viewUrl(page, providerMeta, link) {
    if (!link) return '';
    const state = String(link.hubspot_state || '').toUpperCase();
    if (state === 'PUBLISHED') return link.hubspot_url || '';
    if (link.preview_key && link.hubspot_url && link.hubspot_post_id) {
      const sep = link.hubspot_url.includes('?') ? '&' : '?';
      return `${link.hubspot_url}${sep}hs_preview=${encodeURIComponent(`${link.preview_key}-${link.hubspot_post_id}`)}`;
    }
    if (providerMeta?.portalId && link.hubspot_post_id) {
      return `https://app.hubspot.com/blog/${providerMeta.portalId}/editor/${link.hubspot_post_id}/content`;
    }
    return link.hubspot_url || '';
  },
  methods: hubspotCardMethods,
};

export function registerHubspotSyncCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('hubspotSyncCard', createSyncCard(hubspotSpec));
}
