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
import { clearLoadFailed, loadToken } from './book-guard.js';
import { shareChapterOptions, sharePageOptions } from './share-target-options.js';
import { statusRank } from '../redaktion/status.js';
import { openShareLinkComments } from './share-link-comments.js';
import { shareStatsMethods } from './share-links-stats.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { nameKey } from '../shared/fold-sharp-s.js';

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
    // Anlegen ist ein Buch-gebundener Schreibvorgang; die Nummer schützt Fehler
    // und Busy-Ende gegen einen Buchwechsel oder ein zweites Anlegen.
    _createSeq: 0,
    // Edit-State
    editingToken: null,
    editIntro: '',
    editExpiresAt: '',
    editShowToc: false,
    editShowPromo: true,
    editReview: false,
    editReviewers: [],
    editKnownReviewerIds: [], // Reviewer beim Öffnen; nur sie kann das Speichern entfernen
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
    _statsLoadSeq: 0,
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
        // Der Rueckweg von «Schliessen» gilt nur fuer diesen Besuch der Karte.
        onHide: () => {
          this._stopPolling();
          if (window.__app) window.__app._shareReturn = null;
        },
        resetState: {
          links: [],
          loadError: '',
          createError: '',
          creating: false,
          createPageId: '',
          createChapterId: '',
        },
        timerKeys: ['_pollTimer'],
        extraListeners: [
          { type: EVT.SHARE_PREFILL, handler: (e) => this._applyPrefill(e?.detail) },
        ],
      });
    },

    // Ziel aus «Teilen» an Abschnitt, Kapitel oder Buch. Gilt einmal: geraeumt
    // wird auch, wenn die Karte schon offen war und das Ziel per Event kam.
    _applyPrefill(detail = null) {
      const pf = detail || window.__app?._shareLinksPrefill;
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
        clearLoadFailed(this);
        this._lastLoadedAt = Date.now();
        this.links = Array.isArray(rows) ? rows : [];
        // Falls aktuelles Page-Target preselected werden soll
        if (!this.createPageId && window.__app?.currentPage?.id) {
          this.createPageId = String(window.__app.currentPage.id);
        }
      } catch (e) {
        if (!isCurrent()) return;
        this.loadError = tFetchError(e);
        return false;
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
      // Ein laufendes loadLinks bringt den neueren Stand; sein Lade-Token nicht überholen.
      if (this.loadingLinks) return;
      const bookId = Alpine.store('nav').selectedBookId;
      if (!bookId) return;
      const isCurrent = loadToken(this, '_linksLoadSeq', bookId);
      let rows;
      try {
        rows = await fetchJson(`/share/api/links?book_id=${encodeURIComponent(bookId)}`);
      } catch { return; }
      if (!isCurrent()) return;
      if (!Array.isArray(rows)) return;
      clearLoadFailed(this);
      this._lastLoadedAt = Date.now();
      const byToken = new Map(this.links.map(l => [l.token, l]));
      const sameSet = rows.length === this.links.length && rows.every(r => byToken.has(r.token));
      if (sameSet) {
        // In-place Merge → keine vollständige x-for-Neuzeichnung
        for (const r of rows) {
          const cur = byToken.get(r.token);
          Object.assign(cur, r);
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

    // Flacher Seitenbaum (depth + parent_id) → Pfad-Labels, Einrückung und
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
      const isCurrent = loadToken(this, '_createSeq');
      try {
        const j = await sendJson('/share/api/links', 'POST', body);
        if (!isCurrent()) return;
        // Jeder vor dem bestätigten POST gestartete Lesevorgang kann den neuen
        // Link noch nicht kennen und darf ihn nicht wieder aus der Liste nehmen.
        const reconcile = this.loadingLinks;
        this._linksLoadSeq += 1;
        this.loadingLinks = false;
        this.links = [j, ...this.links.filter(l => l.token !== j.token)];
        this.createIntro = '';
        this.createExpiresAt = '';
        this.createShowToc = false;
        this.createShowPromo = true;
        this.createReview = false;
        this.createReviewers = [];
        window.__app.refreshShareLinkCounts();
        // Ein entwerteter Gesamt-Load wird still ersetzt; ein stiller Abgleich
        // braucht keinen zweiten Request, der reguläre Poll holt den Rest nach.
        if (reconcile) this._quietRefresh();
        this._copyLinkUrl(j.token);
      } catch (e) {
        if (isCurrent()) this.createError = this._createErrorText(e);
      } finally {
        if (isCurrent.latest()) this.creating = false;
      }
    },

    // Fehlertext beim Anlegen und Speichern: die Share-Codes haben eigene, präzisere Texte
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
    ...shareStatsMethods,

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
        this.editKnownReviewerIds = (link.review?.reviewers || []).map(r => r.id);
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

    // Reviewer mit Stand (Name gewählt oder abgeschlossen), die das Speichern
    // entfernt. Aktueller Stand aus `links`: wer seit dem Öffnen gewählt hat, zählt.
    _droppedReviewers(token) {
      if (!this.editReview) return [];
      const kept = new Set(this.editReviewers.map(nameKey));
      const link = this.links.find(l => l.token === token);
      return (link?.review?.reviewers || []).filter(r => (r.claimed || r.done)
        && this.editKnownReviewerIds.includes(r.id) && !kept.has(nameKey(r.name)));
    },

    async saveEdit(token) {
      if (this.savingEdit) return;
      this.savingEdit = true;
      try {
        const dropped = this._droppedReviewers(token);
        if (dropped.length) {
          const app = window.__app;
          const ok = await app.appConfirm({
            message: app.t('share.review.confirmDrop', { names: dropped.map(r => r.name).join(', ') }),
            confirmLabel: app.t('common.remove'),
            danger: true,
          });
          if (!ok) return;
        }
        await sendJson(`/share/api/links/${encodeURIComponent(token)}`, 'PATCH', {
          intro: this.editIntro || null,
          expires_at: zonedWallToIso(this.editExpiresAt) || null,
          show_toc: this.editShowToc,
          show_promo: this.editShowPromo,
          mode: this.editReview ? 'review' : 'leser',
          ...(this.editReview ? { reviewers: this.editReviewers, known_reviewer_ids: this.editKnownReviewerIds } : {}),
        });
        await this.loadLinks();
        this.cancelEdit();
      } catch (e) {
        this.loadError = this._createErrorText(e);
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
      const res = await openShareLinkComments(app, link);
      if (res.error) { this.loadError = app.t('share.comments.pageGone'); return; }
      if (!res.ok) return;
      // Erst nach bestätigtem Öffnen als gesehen markieren: bei abgebrochenem
      // Wechsel oder im Edit-Modus bleibt der Ungelesen-Zähler bestehen.
      if (link.mine !== false) {
        fetch(`/share/api/links/${encodeURIComponent(link.token)}/comments?mark_seen=1`).catch(() => {});
        link.unread_count = 0;
      }
      app.refreshShareCommentCounts?.();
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
