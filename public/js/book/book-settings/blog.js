// Teil von bookSettingsMethods (siehe Facade book-settings.js).
import { fetchJson } from './_shared.js';
import {
  syncErrorText, rehydrateSyncJobs, startSyncJob, deleteSyncConnection, postSyncJson,
} from './sync-shared.js';

/** Blog-URL in der Form, die der Server speichert (lib/wp-client.js#validateBaseUrl:
 *  Origin + Pfad ohne Schrägstrich am Ende) — sonst gälte schon ein `/` am Ende
 *  als Zielwechsel. */
function normalizeBlogUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    return u.origin + u.pathname.replace(/\/+$/, '');
  } catch { return String(raw || '').trim(); }
}

/** Fehlertext für Test/Connect. Eine weiterleitende Blog-URL nennt die Adresse,
 *  auf die WordPress umleitet (`location` aus der Antwort). */
function blogErrorText(e) {
  if (e?.message === 'BLOG_REDIRECT' && e.location) {
    return window.__app.t('blog.error.BLOG_REDIRECT_TO', { location: e.location });
  }
  return syncErrorText('blog', e?.message);
}

export const blogMethods = {

  // ── Blog-Sync (WordPress) ─────────────────────────────────────────────────
  // Methoden für den Blog-Verbindungs-Tab im BookSettings-Card. Sichtbar nur bei
  // buchtyp === 'blog'. State lebt im Card-Init (blogForm, blogConnection,
  // blogBusy, blogAction, blogMessage, blogError, blogImportJobId,
  // blogPullJobId, blogReconcileJobId). Was HubSpot genauso macht, steht in
  // ./sync-shared.js.

  async loadBlogStatus(bookId = this._selectedBookId()) {
    if (!bookId) return;
    try {
      const data = await fetchJson(`/blog/${bookId}/status`);
      if (!this._isFormBook(bookId)) return;
      this.blogConnection = data.connection || null;
      if (this.blogConnection) {
        this.blogForm.baseUrl       = this.blogConnection.baseUrl || '';
        this.blogForm.username      = this.blogConnection.username || '';
        this.blogForm.defaultStatus = this.blogConnection.defaultStatus || 'draft';
      }
      const jobs = await rehydrateSyncJobs(bookId, ['blog-import', 'blog-pull', 'blog-reconcile', 'blog-repull']);
      if (!this._isFormBook(bookId)) return;
      [this.blogImportJobId, this.blogPullJobId, this.blogReconcileJobId, this.blogRepullJobId] = jobs;
    } catch (e) {
      console.error('[blog] Status laden fehlgeschlagen:', e);
    }
  },


  blogStatusOptions() {
    const app = window.__app;
    return [
      { value: 'draft',   label: app.t('blog.status.draft') },
      { value: 'publish', label: app.t('blog.status.publish') },
      { value: 'private', label: app.t('blog.status.private') },
    ];
  },


  /** Neues Passwort nötig? Ohne Verbindung immer; mit Verbindung, sobald URL
   *  oder Benutzer vom gespeicherten Ziel abweichen — das gespeicherte Passwort
   *  geht nur an dasselbe Ziel (routes/blog.js#_effectivePassword). */
  blogPasswordRequired() {
    const c = this.blogConnection;
    if (!c) return true;
    return normalizeBlogUrl(this.blogForm.baseUrl) !== normalizeBlogUrl(c.baseUrl)
      || String(this.blogForm.username || '').trim() !== String(c.username || '');
  },


  blogFormReady() {
    return !!(this.blogForm.baseUrl && this.blogForm.username
              && (this.blogForm.password || !this.blogPasswordRequired()));
  },


  _setBlogBusy(action) {
    this.blogBusy = !!action;
    this.blogAction = action || null;
    if (action) { this.blogMessage = ''; this.blogError = ''; this.blogTestWarning = ''; }
  },


  async testBlogConnection() {
    const bookId = this._selectedBookId();
    if (!bookId || !this.blogFormReady()) return;
    this._setBlogBusy('test');
    try {
      // Leeres Feld bei gespeicherter Verbindung: der Server testet das
      // gespeicherte Passwort (nur gegen dieselbe URL + denselben Benutzer).
      const data = await postSyncJson(`/blog/${bookId}/test`, {
        baseUrl: this.blogForm.baseUrl.trim(),
        username: this.blogForm.username.trim(),
        password: this.blogForm.password || (this.blogConnection ? '__keep__' : ''),
        defaultStatus: this.blogForm.defaultStatus || 'draft',
      }, 'BLOG_TEST_FAILED');
      if (!this._isFormBook(bookId)) return;
      this.blogMessage = window.__app.t('blog.connect.testOk', { name: data.name || this.blogForm.username });
      // Fehlende Rechte für Bild-Upload bzw. Veröffentlichen: kein Fehler, aber
      // der Push wird daran scheitern (routes/blog.js, `warnings`).
      const warnings = Array.isArray(data.warnings) ? data.warnings : [];
      this.blogTestWarning = warnings.map(w => window.__app.t(`blog.connect.warning.${w}`)).join(' ');
    } catch (e) {
      if (this._isFormBook(bookId)) this.blogError = blogErrorText(e);
    } finally {
      if (this._isFormBook(bookId)) this._setBlogBusy(null);
    }
  },


  async saveBlogConnection() {
    const bookId = this._selectedBookId();
    if (!bookId || !this.blogFormReady()) return;
    // Andere Blog-URL = anderes Ziel: der Server verwirft Verknüpfungen und
    // Import-Stand (db/blogs.js#upsertConnection). Vorher sagen, was folgt.
    const prevUrl = this.blogConnection?.baseUrl;
    if (prevUrl && normalizeBlogUrl(this.blogForm.baseUrl) !== normalizeBlogUrl(prevUrl)) {
      const ok = await window.__app.appConfirm({
        message: window.__app.t('blog.connect.targetChangeConfirm', { from: prevUrl, to: normalizeBlogUrl(this.blogForm.baseUrl) }),
        danger: true,
      });
      if (!ok || !this._isFormBook(bookId)) return;
    }
    this._setBlogBusy('save');
    try {
      const body = {
        baseUrl: this.blogForm.baseUrl.trim(),
        username: this.blogForm.username.trim(),
        defaultStatus: this.blogForm.defaultStatus || 'draft',
      };
      if (this.blogForm.password) body.password = this.blogForm.password;
      else if (this.blogConnection) body.password = '__keep__';
      const data = await postSyncJson(`/blog/${bookId}/connect`, body, 'BLOG_SAVE_FAILED');
      if (!this._isFormBook(bookId)) return;
      this.blogConnection = data.connection;
      this.blogForm.password = '';
      this.blogMessage = window.__app.t(data.connection?.targetChanged ? 'blog.connect.targetChanged' : 'blog.connect.saved');
      // Links/Import-Stand verworfen → Badges im Buchorganizer neu laden.
      if (data.connection?.targetChanged) window.__blogCard?.loadLinks?.();
    } catch (e) {
      if (this._isFormBook(bookId)) this.blogError = blogErrorText(e);
    } finally {
      if (this._isFormBook(bookId)) this._setBlogBusy(null);
    }
  },


  async disconnectBlog() {
    const bookId = this._selectedBookId();
    if (!bookId) return;
    if (!await window.__app.appConfirm({ message: window.__app.t('blog.connect.disconnectConfirm'), danger: true })) return;
    if (!this._isFormBook(bookId)) return;
    this._setBlogBusy('disconnect');
    try {
      await deleteSyncConnection('/blog', bookId, 'BLOG_DISCONNECT_FAILED');
      if (!this._isFormBook(bookId)) return;
      this.blogConnection = null;
      this.blogForm.password = '';
      this.blogMessage = window.__app.t('blog.connect.disconnected');
    } catch (e) {
      if (this._isFormBook(bookId)) this.blogError = syncErrorText('blog', e.message);
    } finally {
      if (this._isFormBook(bookId)) this._setBlogBusy(null);
    }
  },


  async _startBlogJob(type, failCode, jobProp, bookId = this._selectedBookId()) {
    if (!this._isFormBook(bookId) || this[jobProp]) return;
    try {
      const jobId = await startSyncJob(type, bookId, failCode);
      if (this._isFormBook(bookId)) this[jobProp] = jobId;
    } catch (e) {
      if (this._isFormBook(bookId)) this.blogError = syncErrorText('blog', e.message);
    }
  },


  startBlogImport() {
    return this._startBlogJob('blog-import', 'BLOG_IMPORT_FAILED', 'blogImportJobId');
  },


  startBlogPull() {
    return this._startBlogJob('blog-pull', 'BLOG_PULL_FAILED', 'blogPullJobId');
  },


  async startBlogReconcile() {
    const bookId = this._selectedBookId();
    if (!await window.__app.appConfirm({ message: window.__app.t('blog.action.reconcileConfirm') })) return;
    return this._startBlogJob('blog-reconcile', 'BLOG_RECONCILE_FAILED', 'blogReconcileJobId', bookId);
  },


  // Reparatur: verknüpfte Abschnitte, die seit dem letzten Abgleich lokal
  // unverändert sind, noch einmal aus WordPress einlesen (Absätze alter
  // Classic-Posts, Titel). Bearbeitete Abschnitte bleiben, wie sie sind.
  async startBlogRepull() {
    const bookId = this._selectedBookId();
    if (!await window.__app.appConfirm({ message: window.__app.t('blog.action.repullConfirm') })) return;
    return this._startBlogJob('blog-repull', 'BLOG_REPULL_FAILED', 'blogRepullJobId', bookId);
  },
};
