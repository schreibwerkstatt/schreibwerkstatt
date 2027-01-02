// HubSpot-eigene Methoden der Sync-Karte (gespreadet über `spec.methods` in
// sync-core.js#createSyncCard; Spec: cards/hubspot-sync-card.js):
//   - Aktionsmenü am Beitrag: zurückziehen (live → Entwurf) und archivieren
//     (zurückziehen, im HubSpot-Dashboard archivieren, Verknüpfung lösen).
//     Job `hubspot-state` (routes/jobs/hubspot-extras.js).
//   - Aufrufzahl je Beitrag (Job `hubspot-stats`, Spalte `views` am Link).
// Markup: partials/editor-sync-status.html.

import { EVT } from '../../events.js';
import { fmtDateTime } from '../../utils/date.js';

const LIVE = new Set(['PUBLISHED', 'PUBLISHED_OR_SCHEDULED', 'SCHEDULED']);

export const hubspotCardMethods = {
  /** Aktionen am verknüpften Beitrag: ['unpublish', 'archive'] bzw. Teilmenge. */
  remoteActions(page) {
    const link = page && this.connected ? this.linksMap[page.id] : null;
    if (!link || this.pushBusy[page.id] || !window.__app?.canEdit?.()) return [];
    const state = String(link.hubspot_state || '').toUpperCase();
    return LIVE.has(state) ? ['unpublish', 'archive'] : ['archive'];
  },

  async changeRemoteState(pageId, action) {
    const app = window.__app;
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || !app) return;
    const page = (Alpine.store('nav').pages || []).find(p => p.id === pageId) || { name: '' };
    const ok = await app.appConfirm({
      message: app.t(`hubspot.action.${action}Confirm`, { pageName: page.name || '' }),
      danger: action === 'archive',
    });
    if (!ok) return;
    try {
      const res = await fetch('/jobs/hubspot-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: bookId, page_ids: [pageId], action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error_code || 'HUBSPOT_STATE_FAILED');
      if (data.jobId) {
        window.dispatchEvent(new CustomEvent(EVT.JOB_ENQUEUED, { detail: { type: 'hubspot-state', jobId: data.jobId } }));
      }
    } catch (e) {
      console.error('[sync:hubspot] Status ändern fehlgeschlagen:', e);
      this._reportError(e?.message, 'HUBSPOT_STATE_FAILED');
    }
  },

  /** Aufrufe des Beitrags oder null (nie geladen / nicht verknüpft). */
  viewsFor(page) {
    const link = page && this.connected ? this.linksMap[page.id] : null;
    return link && link.views_at && link.views != null ? Number(link.views) : null;
  },
  viewsLabel(page) {
    const n = this.viewsFor(page);
    if (n == null) return '';
    return window.__app?.tn('hubspot.views.label', n) || '';
  },
  viewsTip(page) {
    const link = this.linksMap[page?.id];
    if (!link?.views_at) return '';
    return window.__app?.t('hubspot.views.tip', { at: fmtDateTime(link.views_at, Alpine.store('shell').uiLocale) }) || '';
  },
};
