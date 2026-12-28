// Alpine.data('searchCard') — Volltextsuche.
// Liest aus FTS5 ueber GET /search. Filter: Kind-Multiselect + Buch-Scope
// (aktuelles Buch oder alle sichtbaren). Treffer-Klick navigiert via Hash-
// Router (Seite/Kapitel) oder oeffnet die zugehoerige Karte (Figur/Ort).
// Ohne Verbindung durchsucht sie stattdessen die auf dem Geraet abgelegten
// Abschnitte des aktuellen Buchs (shared/offline-search.js).

import { setupCardLifecycle, isWakeRefresh } from './card-lifecycle.js';
import { syncFilterUsage } from '../filter-usage.js';
import { formatRelativeShort } from '../utils.js';
import { startPoll } from './job-helpers.js';
import { tRaw, tErrorRaw } from '../i18n.js';
import { searchOfflineBook } from '../shared/offline-search.js';
import { isOfflineRejection } from '../app/boot/net-required.js';
import { isOffline } from '../app/boot/reachability.js';
import { activateSearchHit, firstSummaryPerPage, hitStage } from './search-hit.js';
import { EVT } from '../events.js';

const DEBOUNCE_MS = 220;
// Volltext-Treffer pro Seite; weitere über «Mehr laden» (Server meldet `more`).
const FTS_PAGE_SIZE = 50;
const DEFAULT_KINDS = ['page', 'chapter'];
const ALL_KINDS = ['page', 'chapter', 'book', 'figure', 'location', 'scene', 'idea', 'research', 'beat'];
// Semantische Suche kennt nur die indizierten Kinds (Embedding-Index).
const SEMANTIC_KINDS = ['page', 'scene', 'figure', 'location', 'fact', 'research'];
// Treffer-Sortierung der Volltextsuche (Server: lib/search/sort.js). Die
// Semantik ordnet immer nach Nähe, die Offline-Suche nach Relevanz.
const FTS_SORTS = ['relevance', 'title_asc', 'title_desc', 'created', 'updated', 'book_order'];

// Fehlercode der semantischen Route → i18n-Key. Rohe HTTP-Status oder
// Exception-Texte erreichen den User nie.
const SEMANTIC_ERROR_KEYS = {
  EMBED_UNAVAILABLE: 'search.semantic.unavailable',
  LIKE_ENTITY_NOT_FOUND: 'search.semantic.entityNotFound',
};

export function registerSearchCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('searchCard', () => ({
    q: '',
    hits: [],
    fallback: false,
    more: false, // Server: hinter der geladenen Liste liegen weitere Volltext-Treffer
    truncated: 0, // Server: Sortierung lief nur über so viele (die relevantesten) Treffer; 0 = alle
    loadingMore: false,
    loading: false,
    errorMessage: '',
    notIndexed: false, // Server: Embedding-Index fehlt/unvollständig → Hinweis statt „keine Treffer“
    lexicalFallback: false, // Server: Bedeutungssuche ausgefallen, Treffer stammen aus der Wortsuche
    offlineInfo: null, // Offline-Suche lief: { covered, total, noTree } — Hinweis über der Liste
    activeKinds: [...DEFAULT_KINDS],
    scopeMode: 'book', // 'book' | 'all'
    mode: 'fts', // 'fts' | 'semantic'
    sortBy: 'relevance', // FTS_SORTS
    likeEntity: null, // { kind, id, label } — „ähnliche Stellen zu dieser Entität"
    indexing: false,
    indexStatus: '',
    indexInfo: null, // { indexed, lastIndexedAt, staleCount, total, staleModelChunks } vom /semantic/status
    _indexPollTimer: null,
    // Inhaltsangaben je Abschnitt (Job page-summaries); Stand kommt mit indexInfo.summaries.
    summarizing: false,
    summaryStatus: '',
    _summaryPollTimer: null,
    _debounceTimer: null,
    _abortCtrl: null,
    _searchSeq: 0,
    _lifecycle: null,

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        name: 'search',
        showFlag: 'showSearchCard',
        filterUsage: [{ scope: 'search', defaults: { activeKinds: DEFAULT_KINDS, scopeMode: 'book', sortBy: 'relevance' } }],
        showNeedsBookId: false,
        onShow: async () => {
          // Scope aus dem Hash-Router-Spiegel wiederherstellen (Deep-Link/Reload):
          // #book/:id/suche → 'book', #search → 'all'.
          const s = Alpine.store('nav').searchScope;
          if (s === 'all' || s === 'book') { this.scopeMode = s; syncFilterUsage('search'); }
          await this.$nextTick();
          const input = this.$el?.querySelector('.search-q');
          if (input) input.focus();
          if (this.q && !this.hits.length) this.runSearch();
          if (this.semanticAvailable) this.loadIndexStatus();
        },
        onBookChanged: () => {
          // Semantik ist immer buch-skopiert (unabhängig von scopeMode): Treffer
          // und „ähnliche Stellen zu X" gehören zum vorigen Buch. Die Quell-
          // Entität existiert im neuen Buch nicht → likeEntity verwerfen.
          // Ohne neues Buch fällt der Modus über den semanticAvailable-Watch
          // auf FTS zurück.
          if (this.mode === 'semantic') {
            this.likeEntity = null;
            this.notIndexed = false;
            this.runSearch();
          } else if (this.scopeMode === 'book') {
            this.runSearch();
          }
          // Index-Status ist buch-skopiert: laufenden Poll des vorigen Buches
          // stoppen und die Build-Anzeige (indexing/indexStatus) zurücksetzen,
          // sonst bleibt der Status des alten Buches stehen bzw. der alte Job
          // schreibt sein Ergebnis dem neuen Buch zu.
          if (this._indexPollTimer) { clearTimeout(this._indexPollTimer); this._indexPollTimer = null; }
          if (this._summaryPollTimer) { clearTimeout(this._summaryPollTimer); this._summaryPollTimer = null; }
          this.summarizing = false;
          this.summaryStatus = '';
          this.indexing = false;
          this.indexStatus = '';
          this.indexInfo = null;
          if (this.semanticAvailable) this.loadIndexStatus();
        },
        onViewReset: () => this.resetSearch(),
        extraListeners: [{
          type: EVT.CARD_REFRESH,
          // Tab-Rueckkehr: Treffer stehen lassen — ein neuer Lauf verwirft die
          // per „Mehr laden" nachgeholten Seiten.
          handler: (e) => { if (e?.detail?.name === 'search' && !isWakeRefresh(e)) this.runSearch(); },
        }, {
          // Palette «Alle Treffer in der Suche» (openSearchWithQuery).
          type: EVT.SEARCH_QUERY,
          handler: (e) => {
            const d = e?.detail;
            if (d?.q) this.runQuery(d.q, d.kinds);
          },
        }, {
          // Root/Entity-Karten stossen „ähnliche Stellen zu X" an (findSimilar).
          type: EVT.SEARCH_SIMILAR,
          handler: (e) => {
            const d = e?.detail;
            if (d?.kind && d?.id) this.runSimilarToEntity(d.kind, d.id, d.label || '');
          },
        }],
      });

      // Effektiven Scope in den nav-Store spiegeln, damit der Hash-Router zwischen
      // #book/:id/suche und #search wählt. Semantik ist immer buch-skopiert.
      this.$watch(
        () => (this.mode === 'semantic' || this.scopeMode === 'book') ? 'book' : 'all',
        (v) => { Alpine.store('nav').searchScope = v; },
      );
      // Semantik-Modus ohne Grundlage (Buch abgewählt, Backend im Admin
      // abgeschaltet) → zurück auf FTS, statt in einem Modus ohne Umschalter
      // (die Modus-Zeile hängt an semanticAvailable) hängenzubleiben.
      this.$watch(() => this.semanticAvailable, (ok) => {
        if (!ok && this.mode === 'semantic') this.setMode('fts');
      });
    },

    destroy() {
      this._lifecycle?.destroy();
      if (this._debounceTimer) clearTimeout(this._debounceTimer);
      if (this._indexPollTimer) clearTimeout(this._indexPollTimer);
      if (this._summaryPollTimer) clearTimeout(this._summaryPollTimer);
      this._abortCtrl?.abort();
    },

    resetSearch() {
      this.q = '';
      this.hits = [];
      this.fallback = false;
      this.errorMessage = '';
      this.notIndexed = false;
      this.loading = false;
      this.likeEntity = null;
    },

    // Semantik-Suche ist verfügbar, wenn das Backend konfiguriert ist UND ein Buch
    // gewählt ist (Vektoren leben pro Buch).
    get semanticAvailable() {
      return !!this.$store.config?.semanticSearchEnabled && !!Alpine.store('nav').selectedBookId;
    },

    setMode(m) {
      if (m === this.mode) return;
      if (m === 'semantic' && !this.semanticAvailable) return;
      this.mode = m;
      this.likeEntity = null;
      this.notIndexed = false;
      this.activeKinds = m === 'semantic' ? [...SEMANTIC_KINDS] : [...DEFAULT_KINDS]; syncFilterUsage('search');
      if (m === 'semantic') this.loadIndexStatus();
      this.runSearch();
    },

    // Index-Frische fürs aktuelle Buch laden (letzter Index-Lauf + wie viele
    // Einträge seither geändert). Reiner Lese-Status, kein Embedding-Call.
    async loadIndexStatus() {
      const bookId = Alpine.store('nav').selectedBookId;
      if (!bookId || !this.$store.config?.semanticSearchEnabled) return;
      // Späte Antwort für ein inzwischen abgewähltes Buch verwerfen — sonst
      // zeigte die Karte den Index-Stand des vorigen Buches.
      const stale = () => Alpine.store('nav').selectedBookId !== bookId;
      try {
        const r = await fetch('/search/semantic/status?book_id=' + encodeURIComponent(bookId), { credentials: 'same-origin' });
        if (stale()) return;
        if (!r.ok) { this.indexInfo = null; return; }
        const j = await r.json();
        if (stale()) return;
        this.indexInfo = j.enabled ? j : null;
      } catch { if (!stale()) this.indexInfo = null; }
    },

    // Dezenter Hinweis, welche Qualitäts-Stufen serverseitig aktiv sind (Hybrid-
    // Fusion / Reranking). Leer, wenn keine aktiv oder nicht im Semantik-Modus.
    get semanticEnhancedLabel() {
      if (this.mode !== 'semantic') return '';
      const c = Alpine.store('config');
      const parts = [];
      if (c?.semanticHybrid) parts.push(tRaw('search.semantic.hybrid'));
      if (c?.semanticRerank) parts.push(tRaw('search.semantic.rerank'));
      return parts.join(', ');
    },

    // Formatierte „zuletzt aktualisiert vor …"-Angabe (TZ-aware via utils).
    get indexLastLabel() {
      if (!this.indexInfo?.lastIndexedAt) return '';
      return formatRelativeShort(this.indexInfo.lastIndexedAt, Alpine.store('shell').uiLocale);
    },

    kindOptions() {
      return this.mode === 'semantic' ? SEMANTIC_KINDS : ALL_KINDS;
    },

    isKindActive(k) {
      return this.activeKinds.includes(k);
    },

    toggleKind(k) {
      const i = this.activeKinds.indexOf(k);
      if (i >= 0) this.activeKinds.splice(i, 1);
      else this.activeKinds.push(k);
      if (!this.activeKinds.length) this.activeKinds = [...DEFAULT_KINDS];
      this.runSearch();
    },

    sortOptions() {
      return FTS_SORTS.map(v => ({ value: v, label: tRaw('search.sort.' + v) }));
    },

    // Sortieren nur, wo der Server sortiert: Volltext mit Verbindung.
    get sortAvailable() {
      return this.mode === 'fts' && !this.offlineInfo;
    },

    setSort(v) {
      const next = FTS_SORTS.includes(v) ? v : 'relevance';
      if (next === this.sortBy) return;
      this.sortBy = next;
      this.runSearch();
    },

    toggleScope() {
      this.scopeMode = this.scopeMode === 'book' ? 'all' : 'book';
      this.runSearch();
    },

    onInput() {
      if (this._debounceTimer) clearTimeout(this._debounceTimer);
      this._debounceTimer = setTimeout(() => this.runSearch(), DEBOUNCE_MS);
    },

    async runSearch() {
      this.more = false;
      this.truncated = 0;
      this.loadingMore = false;
      if (this.mode === 'semantic') return this.likeEntity ? this.runSemantic({ like: this.likeEntity }) : this.runSemantic();
      const query = (this.q || '').trim();
      if (query.length < 2) {
        // Eine noch laufende Suche zum längeren Text verwerfen: ohne neue
        // Sequenz bestünde ihre Antwort den Race-Check und füllte die Liste.
        this._searchSeq += 1;
        this._abortCtrl?.abort();
        this.hits = [];
        this.fallback = false;
        this.errorMessage = '';
        this.offlineInfo = null;
        this.loading = false;
        return;
      }
      this._searchSeq += 1;
      const seq = this._searchSeq;
      this._abortCtrl?.abort();
      const ctrl = new AbortController();
      this._abortCtrl = ctrl;
      this.loading = true;
      this.errorMessage = '';

      const params = this._ftsParams(query);

      if (isOffline()) return this._runOfflineSearch(query, seq);
      this.offlineInfo = null;
      try {
        const r = await fetch('/search?' + params.toString(), {
          credentials: 'same-origin',
          signal: ctrl.signal,
        });
        if (seq !== this._searchSeq) return; // raced
        if (!r.ok) {
          // QUERY_TOO_LONG o.ä. sagt dem User mehr als „fehlgeschlagen".
          const j = await r.json().catch(() => ({}));
          if (seq !== this._searchSeq) return;
          this.errorMessage = j.error_code && j.error_code !== 'SEARCH_FAILED'
            ? tErrorRaw(j) : tRaw('search.failed');
          this.hits = [];
          this.fallback = false;
          return;
        }
        const data = await r.json();
        this.hits = Array.isArray(data.hits) ? data.hits : [];
        this.fallback = !!data.fallback;
        this.more = !!data.more;
        this.truncated = Number(data.truncated) || 0;
      } catch (e) {
        if (e.name === 'AbortError') return;
        if (seq !== this._searchSeq) return;
        // Netz weg (navigator.onLine sagte noch „online"): lokal weitersuchen.
        if (e instanceof TypeError || isOfflineRejection(e)) return await this._runOfflineSearch(query, seq);
        this.errorMessage = tRaw('search.failed');
        this.hits = [];
      } finally {
        if (seq === this._searchSeq) this.loading = false;
      }
    },

    _ftsParams(query) {
      const params = new URLSearchParams({
        q: query,
        kind: this.activeKinds.join(','),
        limit: String(FTS_PAGE_SIZE),
      });
      if (this.sortBy !== 'relevance') {
        params.set('sort', this.sortBy);
        params.set('locale', Alpine.store('shell').uiLocale || 'de');
      }
      const bookId = Alpine.store('nav').selectedBookId;
      if (this.scopeMode === 'book' && bookId) params.set('book_id', String(bookId));
      return params;
    },

    // Nächste Seite der Volltext-Treffer anhängen. Eine neue Suche dazwischen
    // (anderer _searchSeq) verwirft die Antwort.
    async loadMore() {
      if (this.mode !== 'fts' || !this.more || this.loadingMore || this.loading) return;
      const query = (this.q || '').trim();
      const seq = this._searchSeq;
      const params = this._ftsParams(query);
      params.set('offset', String(this.hits.length));
      this.loadingMore = true;
      try {
        const r = await fetch('/search?' + params.toString(), {
          credentials: 'same-origin',
          signal: this._abortCtrl?.signal,
        });
        if (seq !== this._searchSeq) return;
        if (!r.ok) { this.errorMessage = tRaw('search.failed'); this.more = false; return; }
        const data = await r.json();
        if (seq !== this._searchSeq) return;
        const seen = new Set(this.hits.map(h => h.kind + ':' + h.entity_id));
        const next = (Array.isArray(data.hits) ? data.hits : []).filter(h => !seen.has(h.kind + ':' + h.entity_id));
        this.hits = this.hits.concat(next);
        this.more = !!data.more && next.length > 0;
      } catch (e) {
        if (e.name === 'AbortError' || seq !== this._searchSeq) return;
        this.errorMessage = tRaw('search.failed');
        this.more = false;
      } finally {
        if (seq === this._searchSeq) this.loadingMore = false;
      }
    },

    // Offline: nur Abschnitte + Kapitel des aktuellen Buchs, aus dem Cache.
    // Über alle Bücher zu suchen ginge nur über Bücher, die zufällig lokal
    // liegen — das wäre eine stille Teilantwort auf „alle Bücher".
    async _runOfflineSearch(query, seq) {
      const bookId = Alpine.store('nav').selectedBookId;
      try {
        const res = await searchOfflineBook(bookId, query, { kinds: this.activeKinds, limit: 50 });
        if (seq !== this._searchSeq) return;
        this.hits = res.hits;
        this.fallback = false;
        this.errorMessage = '';
        this.offlineInfo = { covered: res.covered, total: res.total, noTree: res.noTree, unsupported: res.unsupportedKinds || [] };
      } catch {
        if (seq !== this._searchSeq) return;
        this.hits = [];
        this.errorMessage = tRaw('search.failed');
      } finally {
        if (seq === this._searchSeq) this.loading = false;
      }
    },

    offlineHint() {
      const i = this.offlineInfo;
      if (!i) return '';
      let base;
      if (i.noTree || !i.covered) base = tRaw('search.offline.none');
      else if (i.covered < i.total) base = tRaw('search.offline.partial', { covered: i.covered, total: i.total });
      else base = tRaw('search.offline.full');
      // Gewählte Arten, die nur die Serversuche kennt (Figuren, Orte, Ideen …).
      return i.unsupported?.length ? `${base} ${tRaw('search.offline.kindsSkipped')}` : base;
    },

    // Semantische Suche (Embedding-basiert, immer buch-skopiert). Zwei Modi:
    // Freitext (q) oder „ähnliche Stellen zu Entität" (opts.like = {kind,id,label}).
    async runSemantic({ like = null } = {}) {
      this.more = false;
      const bookId = Alpine.store('nav').selectedBookId;
      if (!this.$store.config?.semanticSearchEnabled || !bookId) {
        this.hits = []; this.notIndexed = false; this.loading = false; return;
      }
      const query = (this.q || '').trim();
      if (!like && query.length < 2) {
        this.hits = []; this.errorMessage = ''; this.notIndexed = false; this.loading = false; return;
      }
      this._searchSeq += 1;
      const seq = this._searchSeq;
      this._abortCtrl?.abort();
      const ctrl = new AbortController();
      this._abortCtrl = ctrl;
      this.loading = true;
      this.errorMessage = '';
      this.lexicalFallback = false;

      const params = new URLSearchParams({ book_id: String(bookId), kind: this.activeKinds.join(','), limit: '30' });
      if (like) { params.set('like_kind', like.kind); params.set('like_id', String(like.id)); }
      else params.set('q', query);

      try {
        const r = await fetch('/search/semantic?' + params.toString(), { credentials: 'same-origin', signal: ctrl.signal });
        if (seq !== this._searchSeq) return;
        if (!r.ok) {
          const j = await r.json().catch(() => ({}));
          const own = SEMANTIC_ERROR_KEYS[j.error_code];
          this.errorMessage = own ? tRaw(own)
            : j.error_code ? tErrorRaw(j) : tRaw('search.semantic.failed');
          this.hits = []; this.notIndexed = false; return;
        }
        const data = await r.json();
        this.hits = firstSummaryPerPage(Array.isArray(data.hits) ? data.hits : []);
        this.notIndexed = !!data.notIndexed;
        this.lexicalFallback = !!data.lexicalFallback;
        this.fallback = false;
      } catch (e) {
        if (e.name === 'AbortError') return;
        if (seq !== this._searchSeq) return;
        this.errorMessage = tRaw(isOfflineRejection(e) ? 'search.semantic.offline' : 'search.semantic.failed');
        this.hits = [];
      } finally {
        if (seq === this._searchSeq) this.loading = false;
      }
    },

    // Volltext mit vorgegebener Anfrage + Arten im aktuellen Buch (aus der Palette).
    runQuery(q, kinds) {
      this.mode = 'fts';
      this.likeEntity = null;
      this.notIndexed = false;
      this.q = String(q || '');
      const valid = (kinds || []).filter(k => ALL_KINDS.includes(k));
      this.activeKinds = valid.length ? valid : [...DEFAULT_KINDS];
      if (Alpine.store('nav').selectedBookId) this.scopeMode = 'book';
      syncFilterUsage('search'); this.runSearch();
    },

    // „Ähnliche Stellen zu dieser Figur/Szene/Seite" — von Entity-Karten via
    // window-Event 'search:similar' angestossen (Root öffnet vorher die Karte).
    runSimilarToEntity(kind, id, label) {
      if (!this.semanticAvailable) return;
      this.mode = 'semantic';
      this.q = '';
      this.activeKinds = [...SEMANTIC_KINDS]; syncFilterUsage('search');
      this.likeEntity = { kind, id, label: label || '' };
      this.runSemantic({ like: this.likeEntity });
    },

    clearLike() {
      this.likeEntity = null;
      this.hits = [];
      this.notIndexed = false;
    },

    // Embedding-Index für das aktuelle Buch (neu) aufbauen. Delta-Cache im Job
    // embeddet nur geänderte Chunks neu; Erstlauf kann dauern.
    async buildIndex() {
      const bookId = Alpine.store('nav').selectedBookId;
      if (!bookId || this.indexing) return;
      this.indexing = true;
      this.indexStatus = tRaw('search.semantic.indexStarting');
      try {
        const r = await fetch('/jobs/embed-index', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ book_id: bookId }),
        });
        const j = await r.json().catch(() => ({}));
        // Buch während des POST gewechselt: onBookChanged hat die Build-Anzeige
        // schon zurückgesetzt; der Job läuft serverseitig für das alte Buch
        // weiter, sein Fortschritt gehört aber nicht in die Anzeige des neuen.
        if (Alpine.store('nav').selectedBookId !== bookId) return;
        if (!r.ok || !j.jobId) {
          this.indexing = false;
          this.indexStatus = tRaw('search.semantic.indexError');
          return;
        }
        this._pollIndex(j.jobId);
      } catch {
        if (Alpine.store('nav').selectedBookId !== bookId) return;
        this.indexing = false;
        this.indexStatus = tRaw('search.semantic.indexError');
      }
    },

    _pollIndex(jobId) {
      startPoll(this, {
        timerProp: '_indexPollTimer',
        jobId,
        intervalMs: 1200,
        onProgress: (j) => { this.indexStatus = `${j.progress || 0}%`; },
        onDone: () => {
          this.indexing = false;
          this.indexStatus = tRaw('search.semantic.indexDone');
          this.loadIndexStatus();
        },
        onError: () => this._indexFailed(),
        onNotFound: () => this._indexFailed(),
      });
    },

    // Inhaltsangaben je Abschnitt erstellen (nur fehlende/geänderte, gedeckelt je
    // Lauf). Der Job reiht danach selbst einen Index-Lauf ein.
    async buildSummaries() {
      const bookId = Alpine.store('nav').selectedBookId;
      if (!bookId || this.summarizing) return;
      this.summarizing = true;
      this.summaryStatus = tRaw('search.summaries.starting');
      const failed = () => { this.summarizing = false; this.summaryStatus = tRaw('search.summaries.error'); };
      try {
        const r = await fetch('/jobs/page-summaries', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ book_id: bookId }),
        });
        const j = await r.json().catch(() => ({}));
        if (Alpine.store('nav').selectedBookId !== bookId) return;
        // Ein Lauf je Buch: den eines anderen (Nachtlauf, Mitautor) kann diese Karte
        // nicht verfolgen — Hinweis statt Fehler.
        if (r.status === 409 && j.error_code === 'SUMMARIES_RUNNING') {
          this.summarizing = false;
          this.summaryStatus = tRaw('error.SUMMARIES_RUNNING');
          return;
        }
        if (!r.ok || !j.jobId) return failed();
        startPoll(this, {
          timerProp: '_summaryPollTimer',
          jobId: j.jobId,
          intervalMs: 1500,
          onProgress: (p) => { this.summaryStatus = `${p.progress || 0}%`; },
          onDone: (job) => {
            this.summarizing = false;
            this.summaryStatus = tRaw('search.summaries.done');
            // Der Job hat einen Index-Lauf für die neuen Angaben eingereiht:
            // ihm folgen, der Stand wird erst nach dessen Ende geladen.
            const indexJobId = job?.result?.indexJobId;
            if (indexJobId && !this.indexing) {
              this.indexing = true;
              this.indexStatus = tRaw('search.semantic.indexStarting');
              this._pollIndex(indexJobId);
            } else {
              this.loadIndexStatus();
            }
          },
          onError: failed,
          onNotFound: failed,
        });
      } catch {
        if (Alpine.store('nav').selectedBookId === bookId) failed();
      }
    },

    _indexFailed() {
      this.indexing = false;
      this.indexStatus = tRaw('search.semantic.indexError');
    },

    hitKindLabel(kind) {
      return tRaw('search.kind.' + kind);
    },

    // Stufen-Plakette (Ideen, Recherche, Beats) — geteilt mit der Palette.
    hitStage,

    // Treffer-Aktivierung: geteilt mit der Command-Palette (search-hit.js).
    async activateHit(hit) {
      try {
        await activateSearchHit(window.__app, hit);
      } catch (e) {
        console.error('[search activate]', e);
      }
    },
  }));
}
