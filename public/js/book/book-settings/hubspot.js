// Teil von bookSettingsMethods (siehe Facade book-settings.js).
import { fetchJson } from './_shared.js';
import {
  syncErrorText, postSyncJson, rehydrateSyncJobs, startSyncJob, deleteSyncConnection,
} from './sync-shared.js';

export const hubspotMethods = {

  // ─── HubSpot-Sync ────────────────────────────────────────────────────────
  // Sichtbar nur bei buchtyp === 'blog'. State im Card-Init: hubspotConnection,
  // hubspotForm, hubspotBusy/Action/Message/Error, hubspotBlogs, hubspotAuthors,
  // hubspotImportJobId, hubspotReconcileJobId, hubspotImagesJobId, hubspotPullJobId,
  // hubspotStatsJobId, hubspotCtaDraft. Was WordPress genauso macht,
  // steht in ./sync-shared.js.

  async loadHubspotStatus(bookId = this._selectedBookId()) {
    if (!bookId) return;
    try {
      const data = await fetchJson(`/hubspot/${bookId}/status`);
      if (!this._isFormBook(bookId)) return;
      this.hubspotConnection = data.connection || null;
      if (this.hubspotConnection) {
        this.hubspotForm.blogId   = this.hubspotConnection.blogId || '';
        this.hubspotForm.authorId = this.hubspotConnection.authorId || '';
        // Listen mit dem gespeicherten Token nachladen, damit die Comboboxen
        // den aktuellen Wert als Label zeigen können.
        this.loadHubspotLists();
      }
      this.hubspotCtaDraft = this.hubspotConnection?.defaultCta || '';
      const jobs = await rehydrateSyncJobs(bookId, ['hubspot-import', 'hubspot-reconcile', 'hubspot-images', 'hubspot-pull', 'hubspot-stats']);
      if (!this._isFormBook(bookId)) return;
      [this.hubspotImportJobId, this.hubspotReconcileJobId, this.hubspotImagesJobId, this.hubspotPullJobId, this.hubspotStatsJobId] = jobs;
    } catch (e) {
      console.error('[hubspot] Status laden fehlgeschlagen:', e);
    }
  },


  hubspotFormReady() {
    const hasToken = !!this.hubspotForm.token || !!this.hubspotConnection;
    return hasToken && !!this.hubspotForm.blogId && !!this.hubspotForm.authorId;
  },


  _setHubspotBusy(action) {
    this.hubspotBusy = !!action;
    this.hubspotAction = action || null;
    if (action) { this.hubspotMessage = ''; this.hubspotError = ''; }
  },


  // Token im Body: eingegebenes Token, sonst `__keep__` (= das gespeicherte).
  // Nie in der URL — eine Query landet in Verlauf und Proxy-Logs.
  _hubspotTokenBody() {
    if (this.hubspotForm.token) return { token: this.hubspotForm.token };
    return this.hubspotConnection ? { token: '__keep__' } : {};
  },


  hubspotBlogOptions() {
    return (this.hubspotBlogs || []).map(b => ({ value: b.id, label: b.name }));
  },


  hubspotAuthorOptions() {
    return (this.hubspotAuthors || []).map(a => ({
      value: a.id,
      label: a.email ? `${a.name} <${a.email}>` : a.name,
    }));
  },


  async testHubspotConnection() {
    const bookId = this._selectedBookId();
    if (!bookId) return;
    this._setHubspotBusy('test');
    try {
      await postSyncJson(`/hubspot/${bookId}/test`, this._hubspotTokenBody(), 'HUBSPOT_TEST_FAILED');
      if (!this._isFormBook(bookId)) return;
      this.hubspotMessage = window.__app.t('hubspot.connect.testOk');
      await this.loadHubspotLists();
    } catch (e) {
      if (this._isFormBook(bookId)) this.hubspotError = syncErrorText('hubspot', e.message);
    } finally {
      if (this._isFormBook(bookId)) this._setHubspotBusy(null);
    }
  },


  async loadHubspotLists() {
    const bookId = this._selectedBookId();
    if (!bookId) return;
    const body = this._hubspotTokenBody();
    try {
      const [blogs, authors] = await Promise.all([
        postSyncJson(`/hubspot/${bookId}/blogs`, body, 'HUBSPOT_LISTS_FAILED'),
        postSyncJson(`/hubspot/${bookId}/authors`, body, 'HUBSPOT_LISTS_FAILED'),
      ]);
      if (!this._isSelectedBook(bookId)) return;
      this.hubspotBlogs = blogs.blogs || [];
      this.hubspotAuthors = authors.authors || [];
    } catch (e) {
      if (this._isSelectedBook(bookId)) this.hubspotError = syncErrorText('hubspot', e.message);
    }
  },


  async saveHubspotConnection() {
    const bookId = this._selectedBookId();
    if (!bookId || !this.hubspotFormReady()) return;
    // Anderer Blog = Zielwechsel: der Server verwirft Verknuepfungen und
    // Import-Stand (db/hubspot.js#upsertConnection). Vorher sagen, was folgt.
    const prevBlog = this.hubspotConnection?.blogId;
    if (prevBlog && String(prevBlog) !== String(this.hubspotForm.blogId)) {
      const ok = await window.__app.appConfirm({
        message: window.__app.t('hubspot.connect.targetChangeConfirm'), danger: true,
      });
      if (!ok || !this._isFormBook(bookId)) return;
    }
    this._setHubspotBusy('save');
    try {
      const data = await postSyncJson(`/hubspot/${bookId}/connect`, {
        blogId: this.hubspotForm.blogId,
        authorId: this.hubspotForm.authorId,
        ...this._hubspotTokenBody(),
      }, 'HUBSPOT_SAVE_FAILED');
      if (!this._isFormBook(bookId)) return;
      this.hubspotConnection = data.connection;
      this.hubspotForm.token = '';
      this.hubspotMessage = window.__app.t(data.targetChanged ? 'hubspot.connect.targetChanged' : 'hubspot.connect.saved');
      // Links/Import-Stand verworfen → Badges im Buchorganizer neu laden.
      if (data.targetChanged) window.__hubspotCard?.loadLinks?.();
    } catch (e) {
      if (this._isFormBook(bookId)) this.hubspotError = syncErrorText('hubspot', e.message);
    } finally {
      if (this._isFormBook(bookId)) this._setHubspotBusy(null);
    }
  },


  async disconnectHubspot() {
    const bookId = this._selectedBookId();
    if (!bookId) return;
    if (!await window.__app.appConfirm({ message: window.__app.t('hubspot.connect.disconnectConfirm'), danger: true })) return;
    if (!this._isFormBook(bookId)) return;
    this._setHubspotBusy('disconnect');
    try {
      await deleteSyncConnection('/hubspot', bookId, 'HUBSPOT_DISCONNECT_FAILED');
      if (!this._isFormBook(bookId)) return;
      this.hubspotConnection = null;
      this.hubspotForm = { token: '', blogId: '', authorId: '' };
      this.hubspotBlogs = [];
      this.hubspotAuthors = [];
      this.hubspotMessage = window.__app.t('hubspot.connect.disconnected');
    } catch (e) {
      if (this._isFormBook(bookId)) this.hubspotError = syncErrorText('hubspot', e.message);
    } finally {
      if (this._isFormBook(bookId)) this._setHubspotBusy(null);
    }
  },


  async _startHubspotJob(type, failCode, jobProp, bookId = this._selectedBookId()) {
    if (!this._isFormBook(bookId) || this[jobProp]) return;
    try {
      const jobId = await startSyncJob(type, bookId, failCode);
      if (this._isFormBook(bookId)) this[jobProp] = jobId;
    } catch (e) {
      if (this._isFormBook(bookId)) this.hubspotError = syncErrorText('hubspot', e.message);
    }
  },


  // Wiederholbar: der erste Lauf importiert alles, jeder weitere holt neue
  // Posts nach (verknuepfte bleiben unberuehrt).
  startHubspotImport() {
    return this._startHubspotJob('hubspot-import', 'HUBSPOT_IMPORT_FAILED', 'hubspotImportJobId');
  },


  // Bilder-Nachzug: Posts, die vor dem Bild-Spiegel importiert wurden, bekommen
  // ihre Bilder (nur unveraenderte Abschnitte, routes/jobs/hubspot-sync.js).
  async startHubspotImages() {
    const bookId = this._selectedBookId();
    if (!await window.__app.appConfirm({ message: window.__app.t('hubspot.action.imagesConfirm') })) return;
    return this._startHubspotJob('hubspot-images', 'HUBSPOT_IMAGES_FAILED', 'hubspotImagesJobId', bookId);
  },


  // Delta-Pull: in HubSpot bearbeitete Entwürfe übernehmen (unveränderte
  // Abschnitte; beidseitig geändert → Konflikt) und neue Posts holen.
  startHubspotPull() {
    return this._startHubspotJob('hubspot-pull', 'HUBSPOT_PULL_FAILED', 'hubspotPullJobId');
  },


  // Aufrufzahlen je Post aus dem HubSpot-Reporting.
  startHubspotStats() {
    return this._startHubspotJob('hubspot-stats', 'HUBSPOT_STATS_FAILED', 'hubspotStatsJobId');
  },


  // Standard-CTA neuer Posts (leer = keine). Der Server prüft, dass es nur
  // CTA-Markup ist (lib/sync/providers/hubspot/cta-default.js).
  async saveHubspotDefaultCta() {
    const bookId = this._selectedBookId();
    if (!bookId || this.hubspotBusy) return;
    this._setHubspotBusy('cta');
    try {
      const res = await fetch(`/hubspot/${bookId}/default-cta`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cta: this.hubspotCtaDraft || '' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error_code || 'HUBSPOT_SAVE_FAILED');
      if (!this._isFormBook(bookId)) return;
      this.hubspotConnection = { ...this.hubspotConnection, defaultCta: data.defaultCta || '' };
      this.hubspotCtaDraft = data.defaultCta || '';
      this.hubspotMessage = window.__app.t('hubspot.cta.saved');
    } catch (e) {
      if (this._isFormBook(bookId)) this.hubspotError = syncErrorText('hubspot', e.message);
    } finally {
      if (this._isFormBook(bookId)) this._setHubspotBusy(null);
    }
  },


  async startHubspotReconcile() {
    const bookId = this._selectedBookId();
    if (!await window.__app.appConfirm({ message: window.__app.t('hubspot.action.reconcileConfirm') })) return;
    return this._startHubspotJob('hubspot-reconcile', 'HUBSPOT_RECONCILE_FAILED', 'hubspotReconcileJobId', bookId);
  },
};
