// Load-Pipeline + Memo-Helper.
// `loadBookOverview` holt alle Tile-Daten in einer gebündelten Antwort (/overview)
// und schreibt das Resultat in den State. `_checkBookStatsStaleness` läuft
// anschliessend silent im Hintergrund; `resetBookOverview` setzt State + Memos
// beim Buchwechsel auf den Initialstand zurück.
import { fetchJsonRetry as fetchJsonRetryBase } from '../utils.js';
import { komplettHiddenFor } from '../cards/feature-registry.js';
import { memoMethods } from '../cards/card-memo.js';
import { isSelectedBook } from '../cards/book-guard.js';
import { chapterIndex, isChapterExcluded } from '../book/chapter-excluded.js';
import { applyOverviewData, applyCatalog, catalogRefs } from './apply-bundle.js';

const fetchJsonRetry = (url, opts) => fetchJsonRetryBase(url, opts, 'bookOverview');

// Recent-Kachel: angezeigt werden höchstens so viele. Der Server liefert mehr
// (routes/overview.js#RECENT_LIMIT) — er kennt auch Abschnitte, die inzwischen
// gelöscht oder in ein anderes Buch verschoben sind; die fallen beim Abgleich
// mit nav.pages heraus, und die Liste bliebe sonst kürzer.
export const RECENT_SHOW_LIMIT = 5;

// Laufender Load je Karten-Instanz. Ausserhalb des Alpine-State: ein Promise im
// reaktiven Proxy wird beim `await` mit dem Proxy als `this` aufgerufen und
// wirft (gleiche Begründung wie bookscope.js#_dailyProgressInflight). WeakMap,
// damit eine zerstörte Karte nichts festhält. Schlüssel ist der rohe Kontext
// (Alpine.raw), sonst trüge jeder Aufruf über einen anderen Proxy einen
// eigenen Eintrag.
const _inflightMap = new WeakMap();
const _raw = (ctx) => (typeof Alpine !== 'undefined' && Alpine.raw ? Alpine.raw(ctx) : ctx);
const _inflight = {
  get: (ctx) => _inflightMap.get(_raw(ctx)),
  set: (ctx, p) => _inflightMap.set(_raw(ctx), p),
  delete: (ctx) => _inflightMap.delete(_raw(ctx)),
};

// Bereits geladener Katalog (Alpine.store('catalog')) für das aktuelle Buch, oder
// null. Der Katalog wird beim Buchwechsel geleert (app-view/bookscope.js#
// _resetBookScopedState) und nur von Ladern mit Buchwechsel-Guard befüllt —
// ein nicht-leerer Katalog gehört also zum offenen Buch. Leer heisst „nicht
// geladen" ODER „keine Einträge"; beides führt zum eigenen Fetch.
function _catalogList(name) {
  try {
    const list = (typeof Alpine !== 'undefined') ? Alpine.store('catalog')?.[name] : null;
    return Array.isArray(list) && list.length ? list : null;
  } catch { return null; }
}


// Teile der gebündelten Antwort (routes/overview.js), Wert = `guarded`: ein
// Ausfall zieht den Fehler-Banner, ein fehlendes Recht wird als `forbidden`
// vermerkt. Die übrigen sind optionale Planungswerkzeuge bzw. Zusatzsignale —
// ihr Fehlen ist normal (nie geplant, kein Scan, Betrachter ohne Editor-Recht),
// darum still: das Tile bleibt via x-if einfach aus.
export const OVERVIEW_PARTS = {
  coverage: true, heat: true, review: true, recent: true,
  figuren: true, szenen: true, orte: true, songs: true,
  lektorat: true, writing: true, rueckblick: true,
  plot: false, motifs: false, lexicon: false, ideen: false, bookChat: false, submissions: false,
};

// Fehler-Schlüssel, nach denen die Analyse-Zählkacheln (Figuren/Szenen/Orte)
// leer sein können, ohne dass die Komplettanalyse fehlt: das ganze Bündel oder
// einer der drei Teile (readOverviewBundle).
const ANALYSIS_PARTS = ['overview', 'figuren', 'szenen', 'orte'];

/** Pure: gebündelte Antwort `{ parts }` in Tile-Daten + Fehler-/Rechte-Listen.
 *  `bundle === null` (Request ganz ausgefallen) → ein Eintrag `overview` im
 *  Banner. `errored` trägt jeden ausgefallenen Teil, auch die stillen. Ein fehlender Teil (per `skip` ausgelassen, ohne Tile für dieses
 *  Buch) ist weder Fehler noch Recht. */
export function readOverviewBundle(bundle) {
  const data = {};
  const failed = [];
  const forbidden = [];
  const errored = [];
  if (!bundle || typeof bundle !== 'object' || !bundle.parts) {
    return { data, failed: ['overview'], forbidden, errored: Object.keys(OVERVIEW_PARTS) };
  }
  for (const [key, guarded] of Object.entries(OVERVIEW_PARTS)) {
    const part = bundle.parts[key];
    if (!part) continue;
    if (part.forbidden) { if (guarded) forbidden.push(key); continue; }
    if (part.error) { errored.push(key); if (guarded) failed.push(key); continue; }
    data[key] = part.data;
  }
  return { data, failed, forbidden, errored };
}

// Initialer Tile-State der Karte. SSoT für BEIDE Seiten: die Card-Registrierung
// spreadet das Objekt als Startzustand, `resetBookOverview` weist es beim
// Buchwechsel erneut zu. Vorher waren das zwei handgepflegte Listen mit je 19
// Feldern, die synchron bleiben mussten.
export function initialOverviewState() {
  return {
    overviewLoading: false,
    overviewBookId: null,
    // Buch, zu dem die angezeigten Tile-Daten gehören. Weicht beim Buchwechsel
    // von `overviewBookId` ab, bis der neue Load zugewiesen hat.
    overviewDataBookId: null,
    overviewStats: [],
    overviewCoverage: null,
    overviewHeat: null,
    overviewLastReview: null,
    overviewPrevReview: null,
    overviewRecent: [],
    overviewFiguren: [],
    overviewSzenen: [],
    overviewOrte: [],
    overviewSongs: [],
    // Analyse-Einträge vorhanden, auch solche «nicht mehr im Text».
    overviewAnalysisSeen: false,
    overviewLektoratTime: null,
    overviewWritingTime: null, // eigene Schreibzeit { total_seconds, daily }
    overviewIsFinished: false,
    overviewDailyGoalChars: null,
    overviewGoalTargetChars: null,
    overviewGoalDeadline: null,
    overviewBuchtyp: null,
    overviewRueckblickCoverage: null,
    overviewPlot: null,
    overviewIdeen: null,      // eigene Ideen des Buchs (Ideen-Tile); null = nicht ladbar (forbidden)
    overviewBookChatSessions: null, // Zahl eigener Buch-Chat-Gespräche («Nächste Schritte»); null = unbekannt
    overviewSubmissions: null, // { due, latest } fällige Einreichungen; null = unbekannt
    overviewMotifs: null,
    overviewLexiconData: null,
    overviewLoadErrors: [],
    // Teile, die als `forbidden` kamen (fehlendes Recht, kein Fehler).
    overviewForbidden: [],
  };
}

// Buch während des Loads gewechselt? Ohne App-Wurzel (Unit-Tests der Methoden)
// gibt es keine Buchwahl, dann entscheidet allein die Laufnummer.
function _switchedAway(bookId) {
  return typeof window !== 'undefined' && !!window.Alpine && !isSelectedBook(bookId);
}

// True, wenn nav.pages zum Buch `bookId` gehört und nicht leer ist. Primär
// über `_treeBookId` (gesetzt direkt nach dem Baum-Bau in tree/load.js), sonst
// über die book_id der Seiten selbst.
export function treeBelongsTo(app, bookId) {
  const pages = Alpine.store('nav').pages || [];
  if (!pages.length) return false;
  const treeBook = app?._treeBookId;
  if (treeBook != null) return String(treeBook) === String(bookId);
  return pages.every(p => p.book_id == null || String(p.book_id) === String(bookId));
}

export const loadMethods = {
  // `_memo(key, deps, fn)` — geteilter Helper (cards/card-memo.js). Cache-Hit
  // nur, wenn ALLE Source-Refs (deps) identisch zur letzten Compute sind.
  // Wichtig für Tiles, die zusätzlich zu `overviewXxx` auch
  // `Alpine.store('nav').tree`/`app.figuren` lesen — sonst wird ein Compute mit
  // leerem `tree` (während loadPages noch läuft) als `null` gecached und das
  // Tile bleibt aus, obwohl `tree` danach befüllt wird (Haupt-Source-Ref
  // unverändert). Memos, die lokalisierte Strings backen, führen zusätzlich
  // `_uiLocale()` in den Deps.
  ...memoMethods,

  async loadBookOverview(bookId, opts = {}) {
    if (!bookId) return;
    // Dedupe: laufender Load fürs gleiche Buch wird nicht verdoppelt. Ein
    // ausdrücklicher Refresh (`fresh`) während des Loads wird aber gemerkt und
    // läuft danach einmal — der laufende Load kann den Stand vor der Änderung
    // tragen (und hat ggf. den Katalog-Cache benutzt). Buchwechsel setzt
    // _loadingBookId auf die neue ID; In-flight-Antworten fürs alte Buch fallen
    // durch den overviewBookId-Guard raus, ein gemerkter Refresh verfällt.
    // Der zweite Aufruf bekommt den laufenden Load zurück, nicht ein sofort
    // aufgelöstes Promise: Wer darauf wartet (Kartenwechsel-Überblendung via
    // settleShowLoads), soll die Übersicht geladen statt leer einblenden.
    if (this._loadingBookId != null && String(this._loadingBookId) === String(bookId)) {
      if (opts.fresh) this._pendingFreshLoad = { bookId, opts: { ...opts } };
      return _inflight.get(this) || undefined;
    }
    if (this._pendingFreshLoad && String(this._pendingFreshLoad.bookId) !== String(bookId)) {
      this._pendingFreshLoad = null;
    }
    const run = this._loadBookOverviewOnce(bookId, opts);
    _inflight.set(this, run);
    try { await run; }
    finally { if (_inflight.get(this) === run) _inflight.delete(this); }
    const pending = this._pendingFreshLoad;
    if (pending && this._loadingBookId == null
        && String(pending.bookId) === String(bookId)
        && String(this.overviewBookId) === String(bookId)) {
      this._pendingFreshLoad = null;
      await this.loadBookOverview(bookId, pending.opts);
    }
  },

  async _loadBookOverviewOnce(bookId, opts) {
    this._loadingBookId = bookId;
    // Laufnummer: bei A→B→A trägt der erste A-Load dieselbe Buch-ID wie der
    // zweite und überschriebe dessen frischere Antwort.
    const seq = this._overviewLoadSeq = (this._overviewLoadSeq || 0) + 1;
    const isLatest = () => this._overviewLoadSeq === seq;
    // `opts.silent` (Tab-Rueckkehr): kein Spinner, und der Fehler-Banner bleibt
    // bis zur Antwort stehen, statt kurz zu verschwinden.
    if (!opts.silent) this.overviewLoading = true;
    this.overviewBookId = bookId;
    // Fehlerstand des vorigen Loads verwerfen: der Banner gilt dem laufenden.
    if (!opts.silent) this.overviewLoadErrors = [];
    // Ausgefallene Teile sammeln (nach dem einen Retry aus fetchJsonRetry), statt
    // sie still zu schlucken — die Overview zeigt danach einen dezenten Hinweis +
    // Retry, damit ein ausgefallenes Tile nicht als „keine Daten" missverstanden wird.
    const failed = [];
    const forbidden = [];
    // Figuren, Schauplätze, Szenen: liegt der Katalog fürs offene Buch schon vor
    // (loadPages lädt die Figuren, Orte-/Szenen-Karte und Palette den Rest), dieselbe
    // Antwort wiederverwenden statt erneut zu holen (`skip`). Der ausdrückliche
    // Refresh (`fresh`) fragt immer den Server.
    const cachedFiguren = opts.fresh ? null : _catalogList('figuren');
    const cachedOrte = opts.fresh ? null : _catalogList('orte');
    const cachedSzenen = opts.fresh ? null : _catalogList('szenen');
    const skip = [cachedFiguren && 'figuren', cachedOrte && 'orte', cachedSzenen && 'szenen'].filter(Boolean);
    const refs = catalogRefs();
    try {
      // Alle Tile-Daten in EINER Antwort (routes/overview.js); Snapshot-Verlauf +
      // Buch-Einstellungen parallel aus dem geteilten Loader.
      const [shared, bundle] = await Promise.all([
        this._loadSharedBookStats(bookId, opts),
        fetchJsonRetry(`/overview/${bookId}${skip.length ? `?skip=${skip.join(',')}` : ''}`).catch((e) => {
          console.warn('[bookOverview] overview fehlgeschlagen', e);
          return null;
        }),
      ]);
      if (!isLatest() || this.overviewBookId !== bookId || _switchedAway(bookId)) return;
      // Antwort aus der Offline-Ablage (public/sw-domain.js): zeigt die Karte das
      // Buch schon, ist deren Stand nie älter und bleibt. Ein Hinweis nur mit Netz
      // (der Server war zu langsam) — offline ist das der erwartete Zustand.
      const stored = !!bundle?.fallback;
      const keep = stored && String(this.overviewDataBookId ?? '') === String(bookId) && !!this.overviewCoverage;
      const sameBook = String(this.overviewDataBookId ?? '') === String(bookId);
      const read = readOverviewBundle(keep ? null : bundle);
      if (keep && navigator.onLine === false) read.failed = [];
      failed.push(...(shared?.failed || []), ...read.failed);
      forbidden.push(...read.forbidden);
      const data = { ...read.data };
      if (stored) {
        // Beim ersten Öffnen füllt sie die Kacheln, ein geladener Katalog gewinnt.
        for (const key of ['figuren', 'orte', 'szenen']) {
          const held = _catalogList(key);
          if (held) { data[key] = { [key]: held }; delete read.data[key]; }
        }
      }
      applyCatalog(bookId, read.data, refs);
      if (cachedFiguren) data.figuren = { figuren: cachedFiguren };
      if (cachedSzenen) data.szenen = { szenen: cachedSzenen };
      if (cachedOrte) data.orte = { orte: cachedOrte };
      // Aus dem Katalog bediente Teile sind auch bei ausgefallenem Bündel da.
      applyOverviewData(this, {
        bookId, data, shared, errored: read.errored.filter(k => !skip.includes(k)),
      });
      this._memos = {};
      this.overviewLoadErrors = failed;
      // Ohne frisches Bündel gelten die zuletzt gemeldeten Sperren weiter.
      if (!sameBook || (bundle && !keep)) this.overviewForbidden = forbidden;
    } catch (e) {
      console.error('[loadBookOverview]', e);
      // Unerwarteter Fehler beim Zuweisen: Hinweis + Retry zeigen, statt den
      // Fehlerstand des vorigen Loads (oder gar keinen) stehen zu lassen.
      if (isLatest() && this.overviewBookId === bookId) this.overviewLoadErrors = [...failed, 'unexpected'];
    } finally {
      if (isLatest()) {
        this._loadingBookId = null;
        this.overviewLoading = false;
      }
    }
    // Background-Auto-Sync: vergleiche pages[].updated_at gegen page_stats-Cache.
    // Wenn Seiten seit dem letzten Sync editiert wurden → /sync/book im Hintergrund,
    // danach Overview-Tiles refreshen. Silent (kein Spinner / Status).
    this._checkBookStatsStaleness(bookId);
  },

  // Snapshot-Verlauf + Buch-Einstellungen kommen aus dem GETEILTEN Loader
  // (app-view/bookscope.js#loadDailyProgress) — es sind exakt die zwei
  // Antworten, die auch der Header-Donut braucht. `reuse` beim normalen
  // Oeffnen, frisch beim ausdruecklichen Refresh (Knopf / Re-Klick auf die
  // Karte). Was sich waehrend der Sitzung am Umfang aendert, faengt ohnehin
  // der Staleness-Check unten ab, nicht ein erneuter Fetch derselben Liste.
  //
  // Fallback auf eigene Fetches, solange kein App-Root steht: die Karte darf
  // sich nicht darauf verlassen, und die Unit-Tests mounten die Methoden ohne
  // Wurzel.
  async _loadSharedBookStats(bookId, { fresh = false } = {}) {
    const app = typeof window !== 'undefined' ? window.__app : null;
    if (app?.loadDailyProgress) return app.loadDailyProgress(bookId, { reuse: !fresh });
    const failed = [];
    const grab = (key, fallback) => (e) => {
      failed.push(key);
      console.warn(`[bookOverview] ${key} fehlgeschlagen`, e);
      return fallback;
    };
    const [stats, settings] = await Promise.all([
      fetchJsonRetry(`/history/book-stats/${bookId}`).catch(grab('stats', [])),
      fetchJsonRetry(`/booksettings/${bookId}`).catch(grab('settings', null)),
    ]);
    return { stats: Array.isArray(stats) ? stats : [], settings: settings || null, failed };
  },

  // True, sobald die Karte zerstört wurde (Lifecycle-AbortController). Die
  // Hintergrund-Kette unten prüft das an jedem await-Punkt, damit ein Unmount
  // während des Wartens keinen /sync/book mehr nachschiebt.
  _overviewAborted() {
    return this._lifecycle?.signal?.aborted === true;
  },

  // Silent background staleness check + auto-sync. Re-Entry-sicher via _staleCheckBookId
  // und _statsSyncBookId. Während des Post-Sync-Reloads bleibt _statsSyncBookId gesetzt,
  // damit der rekursive Check sofort returnt (kein Loop).
  //
  // Das Stale-Urteil fällt der Server (`POST /history/stats-stale`) — SSoT über
  // page_stats + book_stats_history. Der Client liefert nur seine autoritative
  // Content-Store-Seitenliste ({ id, updated_at }).
  async _checkBookStatsStaleness(bookId) {
    if (!bookId) return;
    if (typeof window === 'undefined') return;
    const app = window.__app;
    if (!app) return;
    // Ohne Schreibrecht kein Abgleich: /sync/book verlangt editor und antwortete
    // nur mit 403 — Stale-POST samt Seitenliste wären umsonst geschickt.
    if (typeof app.canEdit === 'function' && !app.canEdit()) return;
    if (this._statsSyncBookId === bookId) return;
    if (this._staleCheckBookId === bookId) return;
    this._staleCheckBookId = bookId;
    try {
      // Nach Buchwechsel steht in nav.pages noch der Baum des VORIGEN Buchs,
      // bis loadPages den neuen gebaut hat. Kurz pollen, bis der Baum zum
      // aktuellen Buch gehört, dann aufgeben — mit fremden Seiten-IDs fiele das
      // Server-Urteil zwangsläufig auf „stale" und stiesse einen unnötigen
      // /sync/book an.
      for (let i = 0; i < 30 && !treeBelongsTo(app, bookId); i++) {
        await new Promise(r => setTimeout(r, 100));
        if (this._overviewAborted()) return;
        if (!isSelectedBook(bookId)) return;
      }
      if (!treeBelongsTo(app, bookId)) return;
      const pages = Alpine.store('nav').pages || [];
      const payload = pages.map(p => ({ id: p.id, updated_at: p.updated_at }));
      const verdict = await fetchJsonRetry(`/history/stats-stale/${bookId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pages: payload }),
      }).catch(() => null);
      if (!verdict?.stale) return;
      if (this._overviewAborted()) return;
      if (!isSelectedBook(bookId)) return;
      this._statsSyncBookId = bookId;
      try {
        const res = await fetch(`/sync/book/${bookId}`, { method: 'POST' });
        if (!res.ok) return;
        if (this._overviewAborted()) return;
        if (!app.showBookOverviewCard || !isSelectedBook(bookId)) return;
        // Gezielter Reload: nur die stats-abhängigen Tiles + tokEsts, NICHT alle
        // Endpoints — Figuren/Orte/Szenen/Reviews/… ändert ein Stats-Sync nicht.
        await this._reloadStatsTiles(bookId, pages, app);
      } finally {
        if (this._statsSyncBookId === bookId) this._statsSyncBookId = null;
      }
    } catch (e) {
      console.warn('[bookOverview] staleness auto-sync failed', e);
    } finally {
      if (this._staleCheckBookId === bookId) this._staleCheckBookId = null;
    }
  },

  // Refresh nach Auto-Sync: nur Snapshot-Verlauf + Coverage neu holen und tokEsts
  // aktualisieren. tokEsts REASSIGN (nicht Index-Assign): book-overview-Methoden
  // memoizen mit der tokEsts-Ref als Source — dieselbe Referenz behalten hiesse
  // Cache-Hit → stale Compute (Streak-Heatmap: heutige Cell fehlt). Reassign
  // triggert Memo-Invalidate. Gleicher tokEsts-Pfad wie syncBookStats in bookstats.js.
  async _reloadStatsTiles(bookId, pages, app) {
    const [stats, coverage, fresh] = await Promise.all([
      fetchJsonRetry(`/history/book-stats/${bookId}`).catch(() => null),
      fetchJsonRetry(`/history/coverage/${bookId}`).catch(() => null),
      fetchJsonRetry(`/history/page-stats/${bookId}`).catch(() => null),
    ]);
    if (this._overviewAborted()) return;
    if (this.overviewBookId !== bookId || !isSelectedBook(bookId)) return;
    if (Array.isArray(stats)) {
      this.overviewStats = stats;
      // Der Header-Donut liest dieselbe Zeitreihe aus dem geteilten Store.
      // Ohne dieses Nachziehen zeigte er nach dem Hintergrund-Sync weiter den
      // Stand von davor, waehrend die Kachel daneben schon den neuen hatte.
      app.publishDailyProgressStats?.(bookId, stats);
    }
    if (coverage) this.overviewCoverage = coverage;
    if (fresh) {
      const updated = { ...app.tokEsts };
      // Seitenliste von jetzt: wer während des Abgleichs gespeichert hat, trägt
      // einen neueren Zeitstempel und behält seinen Live-Wert.
      for (const p of Alpine.store('nav').pages || pages) {
        const c = fresh[p.id];
        if (c && c.updated_at === p.updated_at) {
          updated[p.id] = { tok: c.tok, words: c.words, chars: c.chars };
        }
      }
      app.tokEsts = updated;
    }
    // Der Nachzug hat geholt, was vorher ausgefallen war.
    const recovered = [Array.isArray(stats) && 'stats', coverage && 'coverage'];
    this.overviewLoadErrors = (this.overviewLoadErrors || []).filter(k => !recovered.includes(k));
    this._memos = {};
  },

  // Tagebücher (buchtyp 'tagebuch') sind Ich-Perspektive + datierte Einträge ohne
  // Ensemble/Dramaturgie — die narrativen Analyse-Tiles (Figuren-/Schauplatz-Matrix,
  // Szenen-Wertung, Kapitel-Verteilung/-Findings) sind dort bedeutungslos und werden
  // ausgeblendet. Schreibstats/Streak, Lektorat, Bewertung, Recent und die
  // Figuren-/Orte-Top-Listen bleiben.
  overviewIsTagebuch() {
    return this.overviewBuchtyp === 'tagebuch';
  },

  // True, wenn das Buch Seiten hat, die Komplettanalyse (Figuren/Schauplätze/
  // Szenen) aber noch nie gelaufen ist — dann zeigt die Overview ein einzelnes
  // CTA-Tile statt drei leerer Zählkacheln kommentarlos auszublenden. Tagebücher
  // sind ausgenommen: dort sind die Zählkacheln ausgeblendet, die Analyse ist
  // optional (Figuren/Orte als Rückblick-Kontext) und kein Pflichtschritt; Buchtypen, in
  // denen die Komplettanalyse gar nicht angeboten wird (Ressort), ebenfalls —
  // ein Handlungsaufruf ohne erreichbares Ziel wäre eine Sackgasse.
  overviewNeedsAnalysis() {
    if (this.overviewIsTagebuch()) return false;
    // Ohne Leserecht auf die Analyse-Ergebnisse (Betrachter: `forbidden`) sind die
    // Zählkacheln nicht leer, sondern unsichtbar — kein Handlungsaufruf.
    if ((this.overviewForbidden || []).length) return false;
    // Ausgefallener Teil (oder ganzes Bündel): leere Listen sind dann kein
    // Befund, und der Klick startete eine teure Analyse für ein längst
    // analysiertes Buch. Der Fehler-Banner trägt diese Lage.
    const errors = this.overviewLoadErrors || [];
    if (ANALYSIS_PARTS.some(k => errors.includes(k))) return false;
    if (komplettHiddenFor(this.overviewBuchtyp)) return false;
    if (!(Alpine.store('nav').pages || []).length) return false;
    // Schon gelaufen, auch wenn sie nichts fand oder alles aus dem Text fiel.
    if (Alpine.store('jobs')?.alleAktualisierenLastRunAt || this.overviewAnalysisSeen) return false;
    // Rohzahl der Szenen: ob die Analyse lief, nicht was die Kachel zählt
    // (die lässt ausgeschlossene Kapitel weg).
    return this.overviewFigurenCount() === 0
      && (this.overviewSzenen || []).length === 0
      && this.overviewOrteCount() === 0;
  },

  // Buch fertig geladen und ohne einen Abschnitt: Leerhinweis statt Null-Kachel.
  // overviewLatest() liefert hier bewusst die Live-Null, taugt also nicht als Signal.
  overviewIsEmptyBook() {
    if (this.overviewLoading) return false;
    const app = window.__app;
    if (app?.treeLoading) return false;
    // Baum nicht geladen (Fehler beim Buchwechsel) ist kein leeres Buch.
    if (String(app?._treeBookId ?? '') !== String(Alpine.store('nav').selectedBookId ?? '')) return false;
    return (Alpine.store('nav').pages || []).length === 0;
  },

  // True, solange das Grid noch die Daten eines anderen Buchs zeigt
  // (Buchwechsel, Load läuft). Refresh desselben Buchs zählt nicht.
  overviewShowsOtherBook() {
    return this.overviewLoading && this.overviewDataBookId !== this.overviewBookId;
  },

  resetBookOverview() {
    Object.assign(this, initialOverviewState());
    this._memos = {};
  },

  // Rollup-Helfer: alle per-Kapitel-Tiles aggregieren Sub-Kapitel auf ihr
  // Wurzel-Kapitel (Top-Level, depth=1). Tree ist flach + depth-annotiert
  // (siehe tree.js#loadPages). Solo-Wrapper (Spezialseiten ohne Kapitel)
  // ausgeklammert — verzerren sonst Median/Skalierung. Name-Map als
  // Fallback NUR für Server-Rows, die gar keine `chapter_id` liefern
  // (Backfill-Lücken), und nur für eindeutige Namen. Eine vorhandene ID, die
  // nicht aufgeht (ausgeschlossen, gelöscht), fällt nie auf den Namen zurück.
  //
  // Von Export und Analyse ausgeschlossene Kapitel (`excluded`, kaskadiert auf
  // alle Unterkapitel wie lib/load-contents.js#_excludedChapterIds) zählen in
  // keiner Kapitel-Kachel: sie fehlen in `roots`, und `rootOf`/`rootOfName`
  // liefern für sie `null` — Verteilung, Präsenz-Matrizen, Findings,
  // Lektoratszeit und alle Mediane sehen sie nicht. `anyRootOf` ignoriert den
  // Ausschluss (Hero: die Gliederung des Buchs zählt alle Kapitel).
  //
  // `excluded` wird im Baum in place umgeschaltet (tree-context-menu.js#
  // setChapterExcluded), ohne `tree` neu zuzuweisen — darum steckt die Menge
  // der ausgeschlossenen IDs als Signatur in den Deps. Dasselbe gilt für
  // Umhängen und Umbenennen im Buchorganizer: Baum-Revision (`_treeRev`) und
  // Kapitel-Labels stehen darum daneben. Konsumenten-Memos führen das
  // Rollup-Objekt selbst als Dep.
  _chapterRollup() {
    const tree = Alpine.store('nav').tree || [];
    let exSig = '';
    for (const i of tree) if (i.type === 'chapter' && i.excluded) exSig += i.id + ',';
    const app = window.__app;
    return this._memo('rollup', [tree, exSig, app?._treeRev, app?._chapterLabelMap], () => {
      const byId = chapterIndex(tree);
      const chs = [...byId.values()];
      // Nur eindeutige Namen: «Einleitung» in Teil I und Teil II sind zwei Orte,
      // ein Name→Kapitel-Treffer müsste raten (docs/chapter-hierarchy.md).
      const byName = new Map();
      const dupNames = new Set();
      for (const c of chs) {
        if (byName.has(c.name)) dupNames.add(c.name);
        else byName.set(c.name, c);
      }
      for (const n of dupNames) byName.delete(n);
      const rootCache = new Map();
      const exCache = new Map();
      const anyRootOf = (id) => {
        if (id == null) return null;
        const key = String(id);
        if (rootCache.has(key)) return rootCache.get(key);
        let cur = byId.get(key);
        const path = [key];
        // Deckel wie isExcluded: ein Zyklus in parent_id hängt sonst die Karte.
        for (let guard = 0; cur?.parent_id != null && guard < 64; guard++) {
          const pid = String(cur.parent_id);
          path.push(pid);
          cur = byId.get(pid);
        }
        for (const k of path) rootCache.set(k, cur || null);
        return cur || null;
      };
      const isExcluded = (id) => {
        if (id == null) return false;
        const key = String(id);
        if (!exCache.has(key)) exCache.set(key, isChapterExcluded(byId.get(key), byId));
        return exCache.get(key);
      };
      const rootOf = (id) => (isExcluded(id) ? null : anyRootOf(id));
      const rootOfName = (name) => {
        if (!name) return null;
        const ch = byName.get(name);
        return ch ? rootOf(ch.id) : null;
      };
      // Fundstelle in einem ausgeschlossenen Kapitel? Für Zählungen ohne
      // Kapitel-Zeilen (Top-Listen): dieselbe ID-vor-Name-Regel wie rootOf/rootOfName.
      const isExcludedRef = (id, name) => {
        if (id != null) return isExcluded(id);
        const ch = name ? byName.get(name) : null;
        return ch ? isExcluded(ch.id) : false;
      };
      // Root = ohne parent_id. Stabiler als depth===1 (legacy/tree-Fixtures
      // ohne depth-Annotation funktionieren weiter; Tree-Walker setzt depth=1
      // genau dann, wenn parent_id === null).
      const roots = chs.filter(c => c.parent_id == null && !c.excluded);
      return { roots, rootOf, rootOfName, anyRootOf, isExcluded, isExcludedRef };
    });
  },
};
