// Alpine.data('shareLinksCard') — Sub-Komponente "Geteilte Links".
// Listet alle Share-Links des Users zum aktuellen Buch (Create/Revoke/Patch) +
// Unread-Badge via owner_last_seen_at. Der Buch-Owner sieht zusätzlich die Links
// anderer Mitarbeiter (`mine: false`, mit Ersteller), kann sie widerrufen und
// ihre Kommentare in den Leisten lesen und beantworten; Bearbeiten und
// Statistik bleiben beim Ersteller. Kommentare werden NICHT mehr in der Karte
// angezeigt: „Kommentare anzeigen" wechselt in die passende Editor-Ansicht
// (Seiten-Share → Notebook-Leseansicht, Buch-/Kapitel-Share → Bucheditor), wo die
// Kommentar-Leiste verankerte UND allgemeine Threads zeigt und voll bedienbar ist.

import { afterUnsaved } from '../unsaved.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { fetchJson, sendJson, localeTag, fmtDateTime } from '../utils.js';
import { tFetchError, tRaw } from '../i18n.js';
import { isoToZonedWall, zonedWallToIso } from '../utils/date.js';
import { copyText } from '../copy-button.js';
import { EVT } from '../events.js';
import { bookStreamOpen } from '../event-stream.js';
import { isSelectedBook, loadToken } from './book-guard.js';
import { shareChapterOptions, sharePageOptions } from './share-target-options.js';
import { statusRank } from '../redaktion/status.js';
import { openShareLinkComments } from './share-link-comments.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';

// Stufe, die ein abgeschlossenes Review anbietet (redaktionelle Kette,
// docs/bearbeitungsstand.md). Gesetzt wird sie nie automatisch.
const REVIEW_DONE_STATUS = 'gegengelesen';

// Takt des stillen Polls ohne Event-Stream, und Abstand, nach dem er trotz
// offenem Stream tickt: Aufrufe, Lesedauer und Fazit meldet kein Anstoss.
const POLL_MS = 5000;
const STREAM_SAFETY_MS = 30_000;

export function registerShareLinksCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('shareLinksCard', () => ({
    ...actionMenuState(),
    links: [],
    loadingLinks: false,
    loadError: '',
    // Create-Form-State
    createKind: 'page', // 'page' | 'chapter' | 'book'
    createPageId: '',
    createChapterId: '',
    createIntro: '',
    createExpiresAt: '',
    createShowToc: false,
    createShowPromo: true,
    // Review-Link (docs/share-link.md → „Review-Modus"): benannte Reviewer,
    // Änderungsvorschläge, «Review abschliessen» statt Sterne.
    createReview: false,
    createReviewers: [],
    creating: false,
    createError: '',
    // Edit-State
    editingToken: null,
    editIntro: '',
    editExpiresAt: '',
    editShowToc: false,
    editShowPromo: true,
    editReview: false,
    editReviewers: [],
    savingEdit: false,
    // Token des Links, dessen Abschnitte gerade auf «gegengelesen» gehen.
    markingReviewed: null,
    // Copy-Feedback
    copiedToken: null,
    _copiedTimer: null,
    _lifecycle: null,
    // Lade-Token (book-guard.js#loadToken) für loadLinks.
    _linksLoadSeq: 0,
    // Live-Poll: aktualisiert Counts/Unread der Links, während die Karte sichtbar ist
    _pollTimer: null,
    // Zeitpunkt des letzten geglückten Abrufs (Sicherheitsabstand des Polls)
    _lastLoadedAt: 0,
    // Aufgeklappte Statistik (Kapitel-Drop-off + Fazits) pro Link (Token oder null)
    expandedStatsToken: null,
    statsLoading: false,
    statsReadDepth: [],   // [{ chapter_id, chapter_name, avg_depth_pct, reached_views }]
    statsFeedback: [],    // [{ id, reader_name, rating, body, created_at, updated_at }]

    shareKindOptions() {
      const app = window.__app;
      return [
        { value: 'page',    label: app.t('share.create.page') },
        { value: 'chapter', label: app.t('share.create.chapter') },
        { value: 'book',    label: app.t('share.create.book') },
      ];
    },

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        name: 'shareLinks',
        showFlag: 'showShareLinksCard',
        load: () => this._loadAndPoll(),
        // Tab-Rueckkehr: derselbe stille In-place-Abgleich wie der Poll.
        wake: () => this._quietRefresh(),
        onShow: () => {
          this._applyPrefill();
          return this._loadAndPoll();
        },
        // Poll stoppen, sobald die Karte ausgeblendet wird.
        onHide: () => this._stopPolling(),
        resetState: {
          links: [],
          loadError: '',
          createError: '',
          createPageId: '',
          createChapterId: '',
        },
        timerKeys: ['_pollTimer'],
        extraListeners: [
          { type: EVT.SHARE_PREFILL, handler: (e) => {
              const d = e?.detail || {};
              if (d.kind === 'page') {
                this.createKind = 'page';
                this.createPageId = String(d.id || '');
              } else if (d.kind === 'chapter') {
                this.createKind = 'chapter';
                this.createChapterId = String(d.id || '');
              } else if (d.kind === 'book') {
                this.createKind = 'book';
              }
          } },
        ],
      });
    },

    _applyPrefill() {
      const pf = window.__app?._shareLinksPrefill;
      if (!pf) return;
      if (pf.kind === 'page') {
        this.createKind = 'page';
        this.createPageId = String(pf.id || '');
      } else if (pf.kind === 'chapter') {
        this.createKind = 'chapter';
        this.createChapterId = String(pf.id || '');
      } else if (pf.kind === 'book') {
        this.createKind = 'book';
      }
      window.__app._shareLinksPrefill = null;
    },

    destroy() {
      this.closeActionMenu();
      if (this._copiedTimer) { clearTimeout(this._copiedTimer); this._copiedTimer = null; }
      this._lifecycle?.destroy();
    },

    async loadLinks() {
      const bookId = Alpine.store('nav').selectedBookId;
      if (!bookId) return;
      const isCurrent = loadToken(this, '_linksLoadSeq', bookId);
      this.loadingLinks = true;
      this.loadError = '';
      this._lastLoadedAt = 0;
      try {
        const rows = await fetchJson(`/share/api/links?book_id=${encodeURIComponent(bookId)}`);
        if (!isCurrent()) return;
        this._lastLoadedAt = Date.now();
        this.links = Array.isArray(rows) ? rows : [];
        // Falls aktuelles Page-Target preselected werden soll
        if (!this.createPageId && window.__app?.currentPage?.id) {
          this.createPageId = String(window.__app.currentPage.id);
        }
      } catch (e) {
        if (isCurrent()) this.loadError = tFetchError(e);
      } finally {
        if (isCurrent.latest()) this.loadingLinks = false;
      }
    },

    // ── Live-Poll ─────────────────────────────────────────────────────────────
    // Erst-Load (mit Loading-State) plus Start des stillen Polls. Wird sowohl
    // beim Öffnen der Karte als auch nach Buchwechsel (Lifecycle cfg.load)
    // aufgerufen — `_startPolling` ist idempotent.
    async _loadAndPoll() {
      this._startPolling();
      return this.loadLinks();
    },

    _startPolling() {
      this._stopPolling();
      this._pollTimer = setInterval(() => {
        // Bei offenem Buch-Kanal kommen Kommentare und Link-Änderungen als
        // Anstoss (`wake`) — der Poll fährt nur den Sicherheitsabstand.
        if (bookStreamOpen(Alpine.store('nav').selectedBookId)
          && Date.now() - this._lastLoadedAt < STREAM_SAFETY_MS) return;
        this._quietRefresh();
      }, POLL_MS);
    },

    _stopPolling() {
      if (this._pollTimer) { clearInterval(this._pollTimer); this._pollTimer = null; }
    },

    // Stiller Refresh ohne Loading-Flicker: aktualisiert View-/Comment-/Unread-
    // Counts der Links in-place. Reviewer-Kommentare (Buch/Kapitel/Seite) tauchen
    // so als Unread-Badge beim Owner auf: über den Stream sofort, ohne ihn binnen ~5 s.
    async _quietRefresh() {
      if (typeof document !== 'undefined' && document.hidden) return;
      const bookId = Alpine.store('nav').selectedBookId;
      if (!bookId) return;
      let rows;
      try {
        rows = await fetchJson(`/share/api/links?book_id=${encodeURIComponent(bookId)}`);
      } catch { return; }
      if (!isSelectedBook(bookId)) return;
      if (!Array.isArray(rows)) return;
      this._lastLoadedAt = Date.now();
      const byToken = new Map(this.links.map(l => [l.token, l]));
      const sameSet = rows.length === this.links.length && rows.every(r => byToken.has(r.token));
      if (sameSet) {
        // In-place Merge → keine vollständige x-for-Neuzeichnung
        for (const r of rows) {
          const cur = byToken.get(r.token);
          if (!cur) continue;
          cur.view_count = r.view_count;
          cur.unique_views = r.unique_views;
          cur.avg_duration_ms = r.avg_duration_ms;
          cur.avg_max_scroll_pct = r.avg_max_scroll_pct;
          cur.avg_rating = r.avg_rating;
          cur.feedback_count = r.feedback_count;
          cur.comment_count = r.comment_count;
          cur.unread_count = r.unread_count;
          cur.creator_access = r.creator_access;
          cur.revoked_at = r.revoked_at;
          cur.mode = r.mode;
          cur.review = r.review;
        }
      } else {
        this.links = rows;
      }
    },

    linkUrl(token) {
      return `${location.origin}/share/${token}`;
    },

    linkStatus(link) {
      if (link.revoked_at) return 'revoked';
      // Ersteller hat die nötige Buchrolle verloren → für Leser bereits tot.
      if (link.creator_access === false) return 'revoked';
      if (link.expires_at && new Date(link.expires_at) < new Date()) return 'expired';
      return 'active';
    },

    // „Angelegt von …" nur an fremden Links (Buch-Owner-Sicht).
    creatorLabel(link) {
      if (link.mine !== false) return '';
      return window.__app.t('share.list.createdBy', { name: link.owner_display_name || link.owner_email || '' });
    },

    targetLabel(link) {
      const app = window.__app;
      if (link.kind === 'page') return link.page_name || app.t('share.target.pageFallback', { id: link.page_id });
      if (link.kind === 'book') return link.book_name || app.selectedBookName || app.t('share.target.book');
      return link.chapter_name || app.t('share.target.chapterFallback', { id: link.chapter_id });
    },

    // Flacher Sidebar-Baum (depth + parent_id) → Pfad-Labels, Einrückung und
    // Kapitel-Labels wie in den Filtern (share-target-options.js).
    pageOptions() {
      return sharePageOptions(Alpine.store('nav').tree || []);
    },

    chapterOptions() {
      return shareChapterOptions(Alpine.store('nav').tree || [], window.__app?._chapterLabelMap);
    },

    async createLink() {
      this.createError = '';
      const body = {
        kind: this.createKind,
        intro: this.createIntro || null,
        expires_at: zonedWallToIso(this.createExpiresAt) || null,
        show_toc: this.createKind !== 'page' && this.createShowToc,
        show_promo: this.createShowPromo,
        mode: this.createReview ? 'review' : 'leser',
        reviewers: this.createReview ? this.createReviewers : [],
      };
      if (this.createKind === 'page') {
        body.page_id = parseInt(this.createPageId, 10);
        if (!body.page_id) { this.createError = window.__app.t('share.error.pageRequired'); return; }
      } else if (this.createKind === 'chapter') {
        body.chapter_id = parseInt(this.createChapterId, 10);
        if (!body.chapter_id) { this.createError = window.__app.t('share.error.chapterRequired'); return; }
      } else {
        body.book_id = parseInt(Alpine.store('nav').selectedBookId, 10);
        if (!body.book_id) { this.createError = window.__app.t('share.error.bookRequired'); return; }
      }
      this.creating = true;
      try {
        const j = await sendJson('/share/api/links', 'POST', body);
        this.links = [j, ...this.links];
        this.createIntro = '';
        this.createExpiresAt = '';
        this.createShowToc = false;
        this.createShowPromo = true;
        this.createReview = false;
        this.createReviewers = [];
        window.__app.refreshShareLinkCounts();
        this._copyLinkUrl(j.token);
      } catch (e) {
        this.createError = this._createErrorText(e);
      } finally {
        this.creating = false;
      }
    },

    // Fehlertext beim Anlegen: die Share-Codes haben eigene, präzisere Texte
    // (`share.error.<CODE>`); sonst der allgemeine Request-Fehlertext.
    _createErrorText(e) {
      if (e?.code) {
        const key = 'share.error.' + e.code;
        const msg = tRaw(key);
        if (msg !== key) return msg;
      }
      return tFetchError(e);
    },

    // ── Aktionsmenue eines Links (⋯, Rechtsklick, Long-Press) ─────────────────
    // Ziel = Token, live aus `links` aufgeloest (Reload nach Widerrufen/Speichern
    // ersetzt die Objekte). Im URL-Feld und im Bearbeiten-Formular bleibt der
    // native Rechtsklick. Markup: share-links-menu.html.
    shareOpenMenu(ev, link) {
      if (!link?.token) return;
      if (ev?.type === 'contextmenu'
          && (this.editingToken === link.token || ev.target?.closest?.('input, textarea'))) return;
      this.openActionMenu(ev, `share:${link.token}`, link.token);
    },

    shareMenuLink() {
      return this.links.find(l => l.token === this.actionMenuTarget) || null;
    },

    shareMenuCanEdit(link) {
      return !!link && link.mine !== false && this.editingToken !== link.token && this.linkStatus(link) === 'active';
    },

    shareMenuCanRevoke(link) {
      return !!link && (this.linkStatus(link) === 'active' || (link.creator_access === false && !link.revoked_at));
    },

    ...actionMenuMethods,

    async revokeLink(token) {
      const ok = await window.__app.appConfirm({
        message: window.__app.t('share.revoke.confirm'),
        confirmLabel: window.__app.t('share.revoke'),
        danger: true,
      });
      if (!ok) return;
      try {
        await fetchJson(`/share/api/links/${encodeURIComponent(token)}`, { method: 'DELETE' });
        await this.loadLinks();
        window.__app.refreshShareLinkCounts();
      } catch (e) {
        this.loadError = tFetchError(e);
      }
    },

    startEdit(link) {
      return afterUnsaved(() => {
        this.editingToken = link.token;
        this.editIntro = link.intro || '';
        this.editExpiresAt = isoToZonedWall(link.expires_at);
        this.editShowToc = !!link.show_toc;
        this.editShowPromo = link.show_promo !== 0;
        this.editReview = link.mode === 'review';
        this.editReviewers = (link.review?.reviewers || []).map(r => r.name);
      });
    },

    cancelEdit() {
      this.editingToken = null;
      this.editIntro = '';
      this.editExpiresAt = '';
      this.editShowToc = false;
      this.editShowPromo = true;
      this.editReview = false;
      this.editReviewers = [];
    },

    async saveEdit(token) {
      if (this.savingEdit) return;
      this.savingEdit = true;
      try {
        await sendJson(`/share/api/links/${encodeURIComponent(token)}`, 'PATCH', {
          intro: this.editIntro || null,
          expires_at: zonedWallToIso(this.editExpiresAt) || null,
          show_toc: this.editShowToc,
          show_promo: this.editShowPromo,
          mode: this.editReview ? 'review' : 'leser',
          ...(this.editReview ? { reviewers: this.editReviewers } : {}),
        });
        await this.loadLinks();
        this.cancelEdit();
      } catch (e) {
        this.loadError = tFetchError(e);
      } finally {
        this.savingEdit = false;
      }
    },

    // „Kommentare anzeigen": in die passende Editor-Ansicht wechseln, wo die
    // Kommentar-Leiste verankerte UND allgemeine Threads zeigt + bedienbar macht.
    // Seiten-Share → Notebook-Leseansicht der Seite; Buch-/Kapitel-Share →
    // Bucheditor (ganzer Manuskript-Stream). Markiert den Link zugleich als gesehen.
    async showCommentsForLink(link) {
      const app = window.__app;
      if (!app) return;
      // Unread für diesen Link serverseitig als gesehen markieren (fire-and-forget)
      // + lokal nullen, damit das Badge sofort verschwindet.
      if (link.mine !== false) {
        fetch(`/share/api/links/${encodeURIComponent(link.token)}/comments?mark_seen=1`).catch(() => {});
        link.unread_count = 0;
      }
      app.refreshShareCommentCounts?.();
      const res = await openShareLinkComments(app, link);
      if (res.error) this.loadError = app.t('share.comments.pageGone');
    },

    // ── Review-Link: Stand + Status-Kopplung ──────────────────────────────────
    // Vorschläge der Reviewer-Eingabe: Namen aus den übrigen Review-Links des Buchs.
    reviewerPool() {
      const set = new Set();
      for (const l of this.links) for (const r of (l.review?.reviewers || [])) set.add(r.name);
      return [...set];
    },

    // Zeile «2/3 abgeschlossen · 1 offen · 2 Vorschläge».
    reviewSummary(link) {
      const r = link.review;
      if (!r) return '';
      const app = window.__app;
      const parts = [app.t('share.review.doneOf', { done: r.done, total: r.total })];
      if (r.openThreads) parts.push(app.tn('share.review.openThreads', r.openThreads));
      if (r.openSuggestions) parts.push(app.tn('share.review.openSuggestions', r.openSuggestions));
      return parts.join(', ');
    },

    // Aktuelle (schwächste) Stufe des Link-Ziels; Buch-Shares haben keins.
    _reviewScopeStatus(link) {
      const app = window.__app;
      if (link.kind === 'page') return Alpine.store('badges').editStatus?.[String(link.page_id)]?.status || null;
      if (link.kind === 'chapter') return app?.chapterEditStatus?.({ type: 'chapter', id: link.chapter_id })?.status || null;
      return undefined;
    },

    // «Als gegengelesen markieren» anbieten: Review vollständig (alle Reviewer
    // fertig, nichts offen), redaktionelles Buch, Ziel noch unter der Stufe.
    canMarkReviewed(link) {
      const app = window.__app;
      if (!link.review?.complete || link.mine === false || link.kind === 'book') return false;
      if (!app?.isJournalistischesBuch?.() || !app?.canEdit?.()) return false;
      const cur = this._reviewScopeStatus(link);
      return statusRank(cur) < statusRank(REVIEW_DONE_STATUS);
    },

    async markReviewed(link) {
      const app = window.__app;
      if (this.markingReviewed || !this.canMarkReviewed(link)) return;
      this.markingReviewed = link.token;
      try {
        if (link.kind === 'page') await app.setPageEditStatus(link.page_id, REVIEW_DONE_STATUS);
        else await app.setChapterEditStatus(link.chapter_id, REVIEW_DONE_STATUS);
      } finally {
        this.markingReviewed = null;
      }
    },

    async copyLink(token) {
      if (!await this._copyLinkUrl(token)) this.loadError = window.__app.t('common.copyFailed');
    },

    // «Kopiert» steht nur da, wenn der Link wirklich in der Zwischenablage liegt.
    async _copyLinkUrl(token) {
      if (!await copyText(this.linkUrl(token))) return false;
      this.copiedToken = token;
      if (this._copiedTimer) clearTimeout(this._copiedTimer);
      this._copiedTimer = setTimeout(() => { this.copiedToken = null; }, 2500);
      return true;
    },

    formatExpires(iso) {
      return fmtDateTime(iso, Alpine.store('shell').uiLocale);
    },

    // Erstellungs-Datum (gleiches Format wie formatExpires).
    formatCreated(iso) {
      return this.formatExpires(iso);
    },

    // Durchschnittliche Lesedauer als kompakter Text: „2m 18s" / „45s" / „1h 3m".
    // Leerer String, wenn (noch) keine Dauer erfasst wurde (z. B. nur Bot-Aufrufe
    // ohne JS) — die Zeile wird dann ausgeblendet.
    formatDwell(ms) {
      if (!ms || ms <= 0) return '';
      const totalSec = Math.round(ms / 1000);
      const h = Math.floor(totalSec / 3600);
      const m = Math.floor((totalSec % 3600) / 60);
      const s = totalSec % 60;
      if (h > 0) return `${h}h ${m}m`;
      if (m > 0) return `${m}m ${s}s`;
      return `${s}s`;
    },

    // Gesamt-Lesetiefe als „Ø 62 % gelesen" (leer wenn nichts erfasst).
    formatScroll(pct) {
      if (pct == null || pct < 0) return '';
      return window.__app.t('share.readdepth.avg', { pct: Math.round(pct) });
    },

    // Durchschnitts-Sterne als voll/leer-Reihe (Anzeige) — z. B. für avg_rating 3.6
    // → 4 volle (gerundet) für die kompakte Zeile; die genaue Zahl steht daneben.
    ratingStars(avg) {
      const n = Math.round(avg || 0);
      return '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
    },

    // Statistik-Panel eines Links auf-/zuklappen. Beim Öffnen Kapitel-Drop-off +
    // Fazits nachladen (on-demand, nicht im Poll — teurer JOIN/Scan).
    async toggleStats(link) {
      if (this.expandedStatsToken === link.token) { this.expandedStatsToken = null; return; }
      this.expandedStatsToken = link.token;
      this.statsReadDepth = [];
      this.statsFeedback = [];
      this.statsLoading = true;
      try {
        const [depth, fb] = await Promise.all([
          fetchJson(`/share/api/links/${encodeURIComponent(link.token)}/read-depth`).catch(() => ({ chapters: [] })),
          fetchJson(`/share/api/links/${encodeURIComponent(link.token)}/feedback`).catch(() => ({ feedback: [] })),
        ]);
        // Inzwischen ein anderer Link aufgeklappt: dessen Zahlen stehen lassen.
        if (this.expandedStatsToken !== link.token) return;
        this.statsReadDepth = Array.isArray(depth?.chapters) ? depth.chapters : [];
        this.statsFeedback = Array.isArray(fb?.feedback) ? fb.feedback : [];
      } finally {
        if (this.expandedStatsToken === link.token) this.statsLoading = false;
      }
    },

    // Ein-Fazit-Sterne (voll/leer) für die Detail-Liste.
    feedbackStars(rating) {
      const n = Math.max(0, Math.min(5, rating || 0));
      return '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
    },

    // Restgültigkeit als ein lesbarer Satz pro Link-Zustand:
    //  - widerrufen → '' (Status-Badge zeigt es bereits)
    //  - kein Ablauf → „Unbegrenzt gültig"
    //  - abgelaufen → „Abgelaufen am {date}"
    //  - aktiv mit Ablauf → „Läuft {rel} ab ({date})", rel = lokalisierte Restzeit
    validityLabel(link) {
      const app = window.__app;
      if (!app) return '';
      if (link.revoked_at) return '';
      if (!link.expires_at) return app.t('share.expires.unlimited');
      const exp = new Date(link.expires_at);
      const date = this.formatExpires(link.expires_at);
      if (isNaN(exp.getTime())) return '';
      if (exp <= new Date()) return app.t('share.expires.expiredAt', { date });
      return app.t('share.expires.remaining', { rel: this._relFuture(exp), date });
    },

    // Lokalisierte Restzeit in die Zukunft („in 3 Tagen"/„in 5 Stunden") via
    // Intl.RelativeTimeFormat. Unter 1 Minute auf 1 geklemmt, damit nie
    // „in 0 Minuten" erscheint.
    _relFuture(d) {
      const tag = localeTag(Alpine.store('shell').uiLocale);
      const rtf = new Intl.RelativeTimeFormat(tag, { numeric: 'auto' });
      const diffMin = Math.round((d.getTime() - Date.now()) / 60000);
      if (diffMin < 60) return rtf.format(Math.max(diffMin, 1), 'minute');
      const diffH = Math.round(diffMin / 60);
      if (diffH < 24) return rtf.format(diffH, 'hour');
      return rtf.format(Math.round(diffH / 24), 'day');
    },
  }));
}
