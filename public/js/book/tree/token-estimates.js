// Umfang-Schaetzwerte (Zeichen/Woerter/Tokens) der Seitenbaum-Plaketten und der
// Σ-Zeile: Server-Backfill fuer das ganze Buch plus Nachreichen fuer sichtbare
// Zeilen. Aufrufer: tree/load.js#loadPages, tree/catchup.js#_catchUpTree.
// `this` = die Alpine-Komponente.

// Nachreich-Abruf der Umfang-Plaketten (_setupStatsObserver): Wiederholungen
// nach einem Fehlschlag, bevor die Zeilen bis zum naechsten Buch-Load warten.
const STATS_RETRY_MAX = 5;
// Buendelung der Nachzuege nach fremden Saves (_refreshTokEstsFor): der volle
// Collab-Poll tickt alle 5 s, Tab-Kanal und Event-Stream dazwischen — ein
// Request je Fenster reicht.
export const TOK_EST_REFRESH_DEBOUNCE_MS = 1000;

export const treeTokenEstimateMethods = {
  // Token-Estimates befüllen die Seitenbaum-Badges + Σ-Totals. Strategie:
  //   1) Server-Backfill (`POST /sync/page-stats/:bookId`) — ein einzelner
  //      Request, Server berechnet fehlende Stats aus den Seiten und
  //      persistiert sie in `page_stats`. Erspart 429 Browser-Roundtrips bei
  //      einem grossen Buch.
  //   2) IntersectionObserver auf den Seitenbaum-Items — fehlende Stats für
  //      sichtbare Seiten werden bevorzugt nachgereicht (ids-Lazy-Pfad
  //      derselben Route), damit Badges ohne Warten auf den Vollabgleich
  //      erscheinen, sobald der User scrollt.
  // Beide Pfade sind idempotent; der Generations-Counter `_tokenEstGen`
  // verwirft Resultate aus alten Buch-Läufen.
  async loadTokenEstimates(gen, signal) {
    if (this._tokenEstGen !== gen) return;
    if (signal?.aborted) return;
    const bookId = this.$store.nav.selectedBookId;
    if (!bookId || !this.$store.nav.pages.length) return;
    const missing = this.$store.nav.pages.some(p => !this.tokEsts[p.id]);
    // Alles da: auch den Observer eines frueheren Laufs abbauen (Buchwechsel).
    if (!missing) { this._teardownStatsObserver(); return; }

    this._setupStatsObserver(bookId, gen);

    try {
      const r = await fetch('/sync/page-stats/' + bookId, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal,
      });
      if (!r.ok) return;
      const data = await r.json();
      if (this._tokenEstGen !== gen) return;
      if (data && data.stats) this.tokEsts = { ...this.tokEsts, ...data.stats };
      // Bulk hat alles gefüllt → der Observer hat nichts mehr nachzureichen.
      if (!this.$store.nav.pages.some(p => !this.tokEsts[p.id])) this._teardownStatsObserver();
    } catch { /* Observer-Pfad übernimmt sukzessive */ }
  },

  _setupStatsObserver(bookId, gen) {
    this._teardownStatsObserver();
    if (typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return;

    const state = { queue: new Set(), flushTimer: null, failures: 0 };

    // Die Zeilen sind beim Einreihen schon abgemeldet (unten) — scheitert der
    // Abruf, kaemen sie nie wieder. Darum zurueck in die Warteschlange und mit
    // wachsender Pause erneut, gedeckelt (offline nicht endlos pollen).
    const retry = (ids) => {
      if (this._tokenEstGen !== gen || state.failures >= STATS_RETRY_MAX) return;
      state.failures++;
      for (const id of ids) state.queue.add(id);
      if (!state.flushTimer) {
        state.flushTimer = setTimeout(flush, Math.min(30_000, 1000 * 2 ** state.failures));
      }
    };

    const flush = async () => {
      state.flushTimer = null;
      if (this._tokenEstGen !== gen) return;
      if (!state.queue.size) return;
      const ids = [...state.queue];
      state.queue.clear();
      try {
        const r = await fetch('/sync/page-stats/' + bookId, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids }),
        });
        if (!r.ok) { retry(ids); return; }
        const data = await r.json();
        if (this._tokenEstGen !== gen) return;
        state.failures = 0;
        if (data && data.stats) this.tokEsts = { ...this.tokEsts, ...data.stats };
      } catch { retry(ids); }
    };

    const io = new IntersectionObserver((entries) => {
      if (this._tokenEstGen !== gen) return;
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const id = parseInt(e.target.dataset.pageId, 10);
        if (!id || this.tokEsts[id]) { io.unobserve(e.target); continue; }
        state.queue.add(id);
        io.unobserve(e.target);
      }
      if (state.queue.size && !state.flushTimer) state.flushTimer = setTimeout(flush, 200);
    }, { rootMargin: '200px 0px' });

    const observe = (node) => {
      if (!(node instanceof Element)) return;
      if (node.matches?.('.page-item[data-page-id]')) io.observe(node);
      node.querySelectorAll?.('.page-item[data-page-id]').forEach(n => io.observe(n));
    };
    // Auf `#partial-sidebar` einengen, damit der MutationObserver nicht auf
    // Editor-/Karten-Renderings reagiert. Fallback document.body falls Mount
    // (noch) nicht existiert.
    const root = document.getElementById('partial-sidebar') || document.body;
    observe(root);

    const mo = new MutationObserver(muts => {
      for (const m of muts) for (const node of m.addedNodes) observe(node);
    });
    mo.observe(root, { childList: true, subtree: true });

    this._statsObserver = io;
    this._statsObserverMutation = mo;
    this._statsObserverState = state;
  },

  // Schaetzwerte einzelner Abschnitte nach einem fremden Save frisch holen
  // (Mac-Client, zweites Geraet, anderer Tab). Aufrufer: app-collab.js#
  // _applyCollabChanges — dort landen voller Poll, Event-Stream und Tab-Kanal.
  // Der Server rechnet veraltete page_stats dabei nach (routes/sync.js,
  // Lazy-Pfad). Die alten Werte bleiben bis zur Antwort stehen: ein geloeschter
  // Eintrag liesse Heute-Ring und Σ-Zeile kurz auf den Snapshot zurueckfallen.
  _refreshTokEstsFor(pageIds) {
    const ids = (pageIds || []).map(Number).filter(Boolean);
    if (!ids.length) return;
    if (!this._tokEstRefreshIds) this._tokEstRefreshIds = new Set();
    for (const id of ids) this._tokEstRefreshIds.add(id);
    if (this._tokEstRefreshTimer) return;
    this._tokEstRefreshTimer = setTimeout(async () => {
      this._tokEstRefreshTimer = null;
      const batch = [...(this._tokEstRefreshIds || [])];
      this._tokEstRefreshIds = new Set();
      const bookId = this.$store.nav.selectedBookId;
      const gen = this._tokenEstGen;
      if (!bookId || !batch.length) return;
      try {
        const r = await fetch('/sync/page-stats/' + bookId, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: batch }),
        });
        if (!r.ok) return;
        const data = await r.json();
        if (this._tokenEstGen !== gen) return;
        // Reassign, nicht Index-Assign: Memos mit der tokEsts-Referenz als
        // Quelle (Buch-Uebersicht) muessen invalidieren.
        if (data?.stats) this.tokEsts = { ...this.tokEsts, ...data.stats };
      } catch { /* naechster fremder Save oder Nachzug holt es */ }
    }, TOK_EST_REFRESH_DEBOUNCE_MS);
  },

  _teardownStatsObserver() {
    if (this._statsObserver) { this._statsObserver.disconnect(); this._statsObserver = null; }
    if (this._statsObserverMutation) { this._statsObserverMutation.disconnect(); this._statsObserverMutation = null; }
    if (this._statsObserverState?.flushTimer) clearTimeout(this._statsObserverState.flushTimer);
    this._statsObserverState = null;
  },

};
