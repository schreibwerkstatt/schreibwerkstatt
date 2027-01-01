// Alpine.data('kapitelReviewCard') — Sub-Komponente der Kapitel-Bewertung.
// Per-Kapitel-Job-State: jeder Run/Reconnect schreibt in seinen eigenen Slot.
// Getter (`kapitelReviewLoading/Progress/Status/Out`) lesen den Slot des
// aktuell angezeigten Kapitels — beim Wechsel auf ein anderes Kapitel sieht
// der User dort sein eigenes Loading/Output, nicht den Status eines parallel
// laufenden Reviews.

import { fetchJson, escHtml, renderStars, noteTip } from '../utils.js';
import { renderReviewHtml, chapterReviewAxesFor, reviewIdeeCaptureMethods } from '../book/review.js';
import { startPoll, runningJobStatus, isCancelledJob } from './job-helpers.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { contentRepo } from '../repo/content.js';
import { memoMethods } from './card-memo.js';
import { tileFormatMethods } from './tile-format.js';
import { kapitelDashboardMethods, initialKapitelDashboardState } from './kapitel-dashboard.js';
import { lsSet } from '../safe-storage.js';
import { EVT } from '../events.js';
import { isSelectedBook, loadToken } from './book-guard.js';
import { tFetchError, jobErrorText } from '../i18n.js';
import { runRowAdapter } from '../run-history.js';

function emptySlot() {
  return { loading: false, progress: 0, status: '', out: '', jobId: null, pollTimer: null };
}

export function registerKapitelReviewCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('kapitelReviewCard', () => ({
    ...memoMethods,
    ...tileFormatMethods,
    ...kapitelDashboardMethods,
    // Dashboard-Kacheln: SSoT des Startzustands ist
    // initialKapitelDashboardState() — dieselbe Quelle, die
    // resetKapitelDashboard() beim Buchwechsel zurueckschreibt.
    ...initialKapitelDashboardState(),
    // Memo-Speicher des geteilten `_memo`-Helpers (cards/card-memo.js).
    _memos: {},

    // kapitelReviewChapterId lebt am Root (Hash-Router + Sidebar lesen es).
    kapitelReviewHistory: {},
    // Lade-Token (book-guard.js#loadToken) für loadKapitelReviewHistory.
    _kapitelHistoryLoadSeq: 0,
    selectedKapitelReviewId: null,
    _kapitelReviewByChapter: {}, // { [chapterId]: emptySlot() }
    // Per-Kapitel-Flag „Sub-Kapitel mitbewerten" (default true wenn Subs vorhanden).
    _includeSubchaptersByChapter: {},
    // Per-Sub-Kapitel Collapse-State in der Sub-Kapitel-Section
    // (default offen, User kann pro Sub zuklappen).
    _subOpenByChapter: {},
    _lifecycle: null,

    init() {
      // Backstop für Done-Events ohne lokalen per-Slot-Poller (z.B. Job lief in
      // anderem Tab oder Slot wurde durch Buchwechsel zerstört). Lädt History
      // neu, damit der Eintrag in der Card auftaucht.
      const onJobFinished = (e) => {
        const d = e.detail;
        if (d?.job?.status !== 'done') return;
        const bookId = Alpine.store('nav').selectedBookId;
        if (!bookId || String(d.bookId) !== String(bookId)) return;
        if (d.type === 'chapter-review') this.loadKapitelReviewHistory(bookId);
        // Ein Lektoratslauf (Einzelseite oder Stapel) verschiebt Abdeckung,
        // Befundzahl und Fehlertypen — die Dashboard-Kacheln zeigen sonst den
        // Stand von vor dem Lauf. Figuren/Orte/Szenen brauchen keinen Reload:
        // sie kommen reaktiv aus dem Catalog-Store.
        if ((d.type === 'check' || d.type === 'batch-check') && window.__app.showKapitelReviewCard) {
          this.loadKapitelDashboard(bookId, { fresh: true });
        }
      };

      const onJobReconnect = (e) => {
        const d = e.detail;
        if (d?.type !== 'kapitel-review') return;
        const chapterId = d.extra?.chapterId;
        if (!chapterId) return;
        const root = window.__app;
        const slot = this._ensureSlot(chapterId);
        slot.loading = true;
        slot.progress = d.job.progress || 0;
        slot.out = '';
        slot.status = this._formatStatus(
          d.job.statusText ? root.t(d.job.statusText, d.job.statusParams) : root.t('common.analysisRunning'),
          true,
        );
        // Reconnect zeigt das wiedergefundene Kapitel auch an.
        root.kapitelReviewChapterId = String(chapterId);
        this.startKapitelReviewPoll(d.jobId, chapterId);
      };

      const reset = (ctx, { keepRuns = false } = {}) => {
        if (!keepRuns) ctx._clearAllPollTimers();
        ctx.resetKapitelDashboard();
        ctx._kapitelReviewByChapter = keepRuns
          ? Object.fromEntries(Object.entries(ctx._kapitelReviewByChapter).filter(([, slot]) => slot.loading))
          : {};
        window.__app.kapitelReviewChapterId = '';
        ctx.selectedKapitelReviewId = null;
        ctx.kapitelReviewHistory = {};
      };

      this._lifecycle = setupCardLifecycle(this, {
        name: 'kapitelReview',
        showFlag: 'showKapitelReviewCard',
        timerKeys: [],
        showNeedsBookId: false,
        onShow: () => this._openKapitelReview(),
        onHide: () => { this.selectedKapitelReviewId = null; },
        load: (root) => this.loadKapitelReviewHistory(Alpine.store('nav').selectedBookId),
        // Buchwechsel: alles verwerfen — und, wenn die Karte dabei offen
        // bleibt (`_maybeOpenBookOverview` laesst sie stehen), gleich fuer das
        // neue Buch wieder aufbauen. Ohne das zweite Stueck steht der User vor
        // einer leeren Karte: der Show-Watcher feuert nicht mehr (Flag war
        // schon true), und weder Historie noch Dashboard laden von selbst.
        onBookChanged: async (e, ctx) => {
          reset(ctx);
          if (window.__app.showKapitelReviewCard && Alpine.store('nav').selectedBookId) {
            await ctx._openKapitelReview();
          }
        },
        // Home: laufende Bewertungen behalten Anzeige und Poller.
        onViewReset:   (e, ctx) => reset(ctx, { keepRuns: true }),
        extraListeners: [
          { type: EVT.JOB_RECONNECT,         handler: onJobReconnect },
          { type: EVT.JOB_FINISHED,          handler: onJobFinished },
        ],
      });
      // Bewertungen sind beim Betreten eines Kapitels immer zugeklappt.
      this.$watch(() => window.__app.kapitelReviewChapterId, () => { this.selectedKapitelReviewId = null; });
    },

    destroy() {
      this._clearAllPollTimers();
      this._lifecycle?.destroy();
    },

    // --- Per-Kapitel-Slot-Zugriff ----------------------------------------

    _slotFor(chapterId) {
      const id = String(chapterId || '');
      return id ? (this._kapitelReviewByChapter[id] || null) : null;
    },
    _ensureSlot(chapterId) {
      const id = String(chapterId || '');
      if (!id) return null;
      if (!this._kapitelReviewByChapter[id]) this._kapitelReviewByChapter[id] = emptySlot();
      return this._kapitelReviewByChapter[id];
    },
    _currentSlot() {
      // Read-only: kein Slot anlegen beim Lesen (würde Render-Side-Effects erzeugen).
      return this._slotFor(window.__app.kapitelReviewChapterId) || emptySlot();
    },
    _clearAllPollTimers() {
      for (const slot of Object.values(this._kapitelReviewByChapter || {})) {
        if (slot.pollTimer) { clearInterval(slot.pollTimer); slot.pollTimer = null; }
      }
    },
    _formatStatus(msg, spinner = false) {
      const safe = escHtml(msg);
      return spinner ? `<span class="spinner"></span>${safe}` : safe;
    },
    _errorStatus(msg) {
      return `<span class="error-msg">${escHtml(window.__app.t('common.errorColon'))}${escHtml(msg)}</span>`;
    },

    get kapitelReviewLoading()  { return this._currentSlot().loading; },
    get kapitelReviewProgress() { return this._currentSlot().progress; },
    get kapitelReviewStatus()   { return this._currentSlot().status; },
    get kapitelReviewOut()      { return this._currentSlot().out; },

    _lsKeyKapitelReview(chapterId, bookId = Alpine.store('nav').selectedBookId) {
      return `lektorat_chapter_review_job_${bookId}_${chapterId}`;
    },

    renderStars(note) { return renderStars(note); },
    noteTip(note) { return noteTip(note); },

    ...reviewIdeeCaptureMethods,
    _renderKapitelReviewHtml(r) {
      return renderReviewHtml(r, chapterReviewAxesFor(r), (k, p) => window.__app.t(k, p), { capture: window.__app.canEdit() });
    },

    startKapitelReviewPoll(jobId, chapterId) {
      const root = window.__app;
      const slot = this._ensureSlot(chapterId);
      if (!slot) return;
      slot.jobId = jobId;
      startPoll(slot, {
        timerProp: 'pollTimer',
        jobId,
        lsKey: this._lsKeyKapitelReview(chapterId),
        progressProp: 'progress',
        onProgress: (job) => {
          slot.status = runningJobStatus(
            (k, p) => root.t(k, p),
            job.statusText, job.tokensIn, job.tokensOut, job.maxTokensOut,
            job.progress, job.tokensPerSec, job.statusParams,
          );
        },
        onNotFound: () => {
          slot.loading = false;
          slot.status = this._formatStatus(root.t('job.interrupted'));
        },
        // Fehler in die Statuszeile, nicht in den Ergebnis-Slot: die letzte
        // gespeicherte Bewertung bleibt darunter sichtbar.
        onError: (job) => {
          slot.loading = false;
          if (isCancelledJob(job)) {
            slot.progress = 0;
            slot.status = this._formatStatus(root.t('job.cancelled'));
            return;
          }
          slot.status = this._errorStatus(jobErrorText(job));
        },
        // Das Ergebnis steht nach dem Reload als oberste, zugeklappte Zeile im
        // Verlauf. `slot.out` nur als Rückfall, wenn der Verlauf nicht lädt —
        // sonst stünde dieselbe Bewertung zweimal in der Karte.
        onDone: async (job) => {
          slot.loading = false;
          if (job.result?.empty) {
            slot.status = this._formatStatus(root.t('kapitelReview.noPages'));
            return;
          }
          const r = job.result?.review;
          if (r) {
            slot.out = '';
            setTimeout(() => { slot.progress = 0; }, 400);
            slot.status = this._formatStatus(root.t('kapitelReview.pagesAnalyzed', { n: job.result.pageCount || '?' }));
            const bookId = Alpine.store('nav').selectedBookId;
            const loaded = bookId && await this.loadKapitelReviewHistory(bookId);
            if (loaded === null) return; // überholt: der jüngere Load zeigt sie
            if (!loaded || !this.kapitelReviewHistory?.[String(chapterId)]?.length) {
              slot.out = this._renderKapitelReviewHtml(r);
            }
          }
        },
      });
    },

    // Abbrechen des Laufs im gewählten Kapitel (x-job-progress). Die Job-ID
    // steht im Kapitel-Slot, nicht auf der Karte — darum kein `timer`.
    async cancelKapitelReview() {
      const jobId = this._currentSlot().jobId;
      if (jobId) await window.__app.cancelJob(jobId);
    },

    // true = frisch geladen, null = von einem jüngeren Load (oder Buchwechsel)
    // überholt, false = fehlgeschlagen. Ein Fehlschlag lässt den bisherigen Verlauf stehen
    // (der Buchwechsel leert ihn im Reset).
    async loadKapitelReviewHistory(bookId) {
      const isCurrent = loadToken(this, '_kapitelHistoryLoadSeq', bookId);
      try {
        const history = await fetchJson('/history/chapter-reviews/' + bookId) || {};
        if (!isCurrent()) return null;
        this.kapitelReviewHistory = history;
        return true;
      } catch (e) {
        console.error('[loadKapitelReviewHistory]', e);
      }
      return isCurrent() ? false : null;
    },

    // Wird beim Öffnen der Karte (über den $watch) aufgerufen — setzt ein
    // Default-Kapitel und lädt die History.
    async _openKapitelReview() {
      const root = window.__app;
      const current = root.kapitelReviewChapterId;
      // Gültig = irgendein Kapitel im Tree (auch 0-seitige), damit ein per
      // Sidebar/Hash gezielt gewähltes neues Kapitel nicht überschrieben wird.
      const tree = Alpine.store('nav').tree || [];
      const stillValid = current && tree.some(i =>
        i.type === 'chapter' && !i.solo && String(i.id) === String(current)
      );
      if (!stillValid) {
        const eligible = root.kapitelReviewChapterOptions();
        root.kapitelReviewChapterId = eligible.length ? String(eligible[0].id) : '';
      }
      const bookId = Alpine.store('nav').selectedBookId;
      if (bookId) {
        await Promise.all([
          this.loadKapitelReviewHistory(bookId),
          this.loadKapitelDashboard(bookId),
        ]);
      }
    },

    async runKapitelReview() {
      const root = window.__app;
      const bookId = Alpine.store('nav').selectedBookId;
      const chapterId = root.kapitelReviewChapterId;
      if (!chapterId) return;
      const includeSubchapters = this.kapitelReviewIncludeSubchapters(chapterId);
      const slot = this._ensureSlot(chapterId);
      slot.loading = true;
      slot.progress = 0;
      slot.out = '';
      slot.status = this._formatStatus(root.t('kapitelReview.starting'), true);
      root.showKapitelReviewCard = true;
      try {
        const { jobId } = await fetchJson('/jobs/chapter-review', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            book_id: parseInt(bookId),
            chapter_id: parseInt(chapterId),
            include_subchapters: includeSubchapters,
          }),
        });
        lsSet(this._lsKeyKapitelReview(chapterId, bookId), jobId);
        if (!isSelectedBook(bookId)) return;
        this.startKapitelReviewPoll(jobId, chapterId);
      } catch (e) {
        if (!isSelectedBook(bookId)) return;
        console.error('[runKapitelReview]', e);
        slot.status = this._errorStatus(e.body ? root.tError(e.body) : e.message);
        slot.loading = false;
      }
    },

    // True wenn das Kapitel mindestens ein direktes Sub-Kapitel hat. Liest
    // den `hasChildren`-Flag aus dem Tree (tree.js setzt ihn aus childCountMap).
    kapitelReviewHasSubchapters(chapterId) {
      if (!chapterId) return false;
      const tree = Alpine.store('nav').tree || [];
      const ch = tree.find(it =>
        it.type === 'chapter' && !it.solo && String(it.id) === String(chapterId),
      );
      return !!ch?.hasChildren;
    },

    // Liefert alle Nachfahren-Kapitel-IDs (inkl. Self), basierend auf
    // Alpine.store('nav').tree-parent_id-Kette. Genutzt fuer Stats-Aggregation und Default-Flag.
    _kapitelReviewDescendantIds(chapterId) {
      const tree = Alpine.store('nav').tree || [];
      const ids = new Set([String(chapterId)]);
      let added = true;
      while (added) {
        added = false;
        for (const it of tree) {
          if (it.type !== 'chapter' || it.solo) continue;
          if (ids.has(String(it.parent_id)) && !ids.has(String(it.id))) {
            ids.add(String(it.id));
            added = true;
          }
        }
      }
      return ids;
    },

    // Per-Kapitel-Flag mit Auto-Default: hat Kapitel Sub-Kapitel → true, sonst false.
    kapitelReviewIncludeSubchapters(chapterId) {
      const key = String(chapterId || '');
      if (!key) return false;
      if (key in this._includeSubchaptersByChapter) return this._includeSubchaptersByChapter[key];
      return this.kapitelReviewHasSubchapters(chapterId);
    },

    setKapitelReviewIncludeSubchapters(chapterId, value) {
      const key = String(chapterId || '');
      if (!key) return;
      this._includeSubchaptersByChapter = {
        ...this._includeSubchaptersByChapter,
        [key]: !!value,
      };
    },

    // Page-Count fuers Run-Label: direkte Seiten oder inkl. Sub-Kapitel.
    kapitelReviewEffectivePageCount(chapterId) {
      const id = chapterId || window.__app.kapitelReviewChapterId;
      if (!id) return 0;
      const tree = Alpine.store('nav').tree || [];
      if (!this.kapitelReviewIncludeSubchapters(id)) {
        const ch = tree.find(i => i.type === 'chapter' && !i.solo && String(i.id) === String(id));
        return ch?.pages?.length || 0;
      }
      const ids = this._kapitelReviewDescendantIds(id);
      let n = 0;
      for (const it of tree) {
        if (it.type !== 'chapter' || it.solo) continue;
        if (ids.has(String(it.id))) n += it.pages?.length || 0;
      }
      return n;
    },

    async deleteKapitelReview(id) {
      const root = window.__app;
      if (!await root.appConfirm({
        message: root.t('kapitelReview.deleteConfirm'),
        confirmLabel: root.t('common.delete'),
        danger: true,
      })) return;
      try {
        await fetchJson('/history/chapter-review/' + id, { method: 'DELETE' });
        if (Alpine.store('nav').selectedBookId) await this.loadKapitelReviewHistory(Alpine.store('nav').selectedBookId);
      } catch (e) {
        console.error('[deleteKapitelReview]', e);
      }
    },

    // Direkte + transitiv geerbte Sub-Kapitel des aktiven Kapitels, in Tree-
    // Order (DFS), jedes mit `depthOffset` relativ zum Parent (1, 2, …) und
    // den eigenen Pages aus Alpine.store('nav').tree.
    kapitelReviewSubchapterTree(chapterId) {
      const id = chapterId || window.__app.kapitelReviewChapterId;
      if (!id) return [];
      const tree = Alpine.store('nav').tree || [];
      const byParent = new Map();
      for (const it of tree) {
        if (it.type !== 'chapter' || it.solo) continue;
        const pk = String(it.parent_id || '');
        if (!byParent.has(pk)) byParent.set(pk, []);
        byParent.get(pk).push(it);
      }
      const result = [];
      const walk = (parentKey, depthOffset) => {
        const kids = byParent.get(parentKey) || [];
        for (const k of kids) {
          result.push({
            id: k.id,
            name: k.name,
            depthOffset,
            pages: k.pages || [],
            hasChildren: !!byParent.get(String(k.id))?.length,
          });
          walk(String(k.id), depthOffset + 1);
        }
      };
      walk(String(id), 1);
      return result;
    },

    isSubchapterOpen(subId) {
      const k = String(subId || '');
      if (!k) return false;
      return k in this._subOpenByChapter ? !!this._subOpenByChapter[k] : true;
    },

    toggleSubchapterOpen(subId) {
      const k = String(subId || '');
      if (!k) return;
      const current = this.isSubchapterOpen(k);
      this._subOpenByChapter = { ...this._subOpenByChapter, [k]: !current };
    },

    kapitelReviewSelectedChapter() {
      if (!window.__app.kapitelReviewChapterId) return null;
      return (Alpine.store('nav').tree || []).find(i =>
        i.type === 'chapter' && !i.solo && String(i.id) === String(window.__app.kapitelReviewChapterId)
      ) || null;
    },

    // Jüngste Seitenänderung im Bewertungs-Umfang — wie die Kennzahlen daneben
    // inkl. Sub-Kapitel, wenn der Schalter an ist.
    kapitelReviewLastEditAt() {
      const ch = this.kapitelReviewSelectedChapter();
      if (!ch) return null;
      const ids = this.kapitelReviewIncludeSubchapters(ch.id)
        ? this._kapitelReviewDescendantIds(ch.id)
        : new Set([String(ch.id)]);
      let max = 0;
      for (const it of Alpine.store('nav').tree || []) {
        if (it.type !== 'chapter' || it.solo || !ids.has(String(it.id))) continue;
        for (const p of it.pages || []) {
          const t = p.updated_at ? new Date(p.updated_at).getTime() : 0;
          if (t > max) max = t;
        }
      }
      return max ? new Date(max).toISOString() : null;
    },

    kapitelReviewChapterStats() {
      const ch = this.kapitelReviewSelectedChapter();
      if (!ch) return null;
      const root = window.__app;
      const ests = root.tokEsts || {};
      const tree = Alpine.store('nav').tree || [];
      const includeSubs = this.kapitelReviewIncludeSubchapters(ch.id);
      const chapterIds = includeSubs
        ? this._kapitelReviewDescendantIds(ch.id)
        : new Set([String(ch.id)]);
      let chars = 0, words = 0, tok = 0, any = false;
      for (const it of tree) {
        if (it.type !== 'chapter' || it.solo) continue;
        if (!chapterIds.has(String(it.id))) continue;
        for (const p of it.pages || []) {
          const e = ests[p.id];
          if (!e) continue;
          any = true;
          chars += e.chars || 0;
          words += e.words || 0;
          tok   += e.tok   || 0;
        }
      }
      return any ? { chars, words, tok } : null;
    },

    kapitelReviewCurrentHistory() {
      if (!window.__app.kapitelReviewChapterId) return [];
      return this.kapitelReviewHistory?.[String(window.__app.kapitelReviewChapterId)] || [];
    },

    // Notendifferenz eines History-Eintrags gegenüber dem chronologisch
    // vorherigen Run desselben Kapitels. Die Liste ist newest-first, der
    // Vorgänger liegt also bei index+1. null, wenn kein Vorgänger existiert,
    // eine Note fehlt, die Note unverändert ist oder die beiden Läufe nicht
    // vergleichbar sind (anderer Umfang „Inkl. Sub-Kapitel" oder anderes Modell).
    kapitelReviewNoteDelta(index) {
      const list = this.kapitelReviewCurrentHistory();
      const cur = list[index];
      const prev = list[index + 1];
      const a = cur?.review_json?.gesamtnote;
      const b = prev?.review_json?.gesamtnote;
      if (typeof a !== 'number' || typeof b !== 'number') return null;
      if (cur.model !== prev.model) return null;
      if (cur.review_json.includeSubchapters !== prev.review_json.includeSubchapters) return null;
      const d = Math.round((a - b) * 100) / 100;
      return d === 0 ? null : d;
    },

    // Adapter für run-history-row.html (Liste aller Läufe des Kapitels).
    kapitelReviewRunRow() {
      return runRowAdapter(this, {
        date: (e) => e.reviewed_at,
        isOpen(e) { return this.selectedKapitelReviewId === e.id; },
        toggle(e) { this.selectedKapitelReviewId = this.selectedKapitelReviewId === e.id ? null : e.id; },
        remove(e) { return this.deleteKapitelReview(e.id); },
        badges(e) {
          const d = this.kapitelReviewNoteDelta(this.kapitelReviewCurrentHistory().findIndex(x => x.id === e.id));
          const num = d === null ? '' : this._numFmt({ minimumFractionDigits: 1, maximumFractionDigits: 2 }).format(Math.abs(d));
          return [{ stars: e.review_json?.gesamtnote, tip: noteTip(e.review_json?.gesamtnote) },
            d === null ? null : { text: (d > 0 ? '+' : '−') + num, cls: `badge review-trend ${d > 0 ? 'badge-ok' : 'badge-err'}`, tip: window.__app.t('kapitelReview.trendTip') },
            { text: this.kapitelReviewScopeLabel(e) }];
        },
      });
    },

    // Jüngste gespeicherte Bewertung (Beschriftung des Bewerten-Knopfs).
    kapitelReviewLatest() {
      const entry = this.kapitelReviewCurrentHistory()[0];
      return entry?.review_json ? entry : null;
    },

    // Kennzeichen des Umfangs eines Laufs, '' wenn ohne Belang (Kapitel ohne
    // Sub-Kapitel) oder unbekannt (Läufe, die den Umfang noch nicht speicherten).
    kapitelReviewScopeLabel(entry) {
      const inc = entry?.review_json?.includeSubchapters;
      if (inc === true) return window.__app.t('kapitelReview.scopeWithSubs');
      if (inc === false && this.kapitelReviewHasSubchapters(entry.chapter_id)) {
        return window.__app.t('kapitelReview.scopeOwnOnly');
      }
      return '';
    },

    // Schnell eine Seite im aktuellen Kapitel anlegen — Baum + Flat-Liste lokal
    // einhängen, dann zur neuen Seite springen.
    async createKapitelPage() {
      const root = window.__app;
      const chapter = this.kapitelReviewSelectedChapter();
      const title = (root.newPageTitle || '').trim();
      if (!chapter || !title || root.newPageCreating) return;
      const bookId = Alpine.store('nav').selectedBookId;
      root.newPageCreating = true;
      root.newPageError = '';
      try {
        const created = await contentRepo.createPage({
          chapter_id: parseInt(chapter.id),
          name: title,
          html: '<p></p>',
        });
        if (!isSelectedBook(bookId)) return;
        root.newPageTitle = '';
        if (!created?.id) return;
        const item = root._findTreeChapter(chapter.id);
        if (!item) return;
        const newPage = root._insertCreatedPageIntoTree(item, created);
        await root.openNewSectionForWriting(newPage);
      } catch (e) {
        console.error('[createKapitelPage]', e);
        root.newPageError = tFetchError(e);
      } finally {
        root.newPageCreating = false;
      }
    },

    // Neues Kapitel direkt unter dem aktuell angezeigten Kapitel einhängen
    // und sofort zum neuen Kapitel navigieren, damit der User dort eine
    // erste Seite anlegen kann.
    async createSiblingChapter() {
      const root = window.__app;
      const current = this.kapitelReviewSelectedChapter();
      if (!current || root.newChapterCreating) return;
      const created = await root.createChapter({ afterChapterId: current.id });
      if (!created) return;
      root.kapitelReviewChapterId = String(created.id);
    },
  }));
}
