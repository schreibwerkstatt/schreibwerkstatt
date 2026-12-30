// redundanzMethods — Redundanz-Radar (buchweite Doppelungs-Suche über dem
// Embedding-Index, docs/redundanz.md). Rein rückwärtsgewandt: findet quasi-
// doppelte Seiten-Passagen, schreibt nie in den Buchtext. Der Vergleich läuft
// server-seitig als Job (POST /jobs/redundancy); diese Methoden triggern ihn,
// hängen sich an einen laufenden Job wieder an, laden das zuletzt gespeicherte
// Ergebnis (GET /redundancy/:book_id) und pflegen die ignorierten Paare.
// Gespreadet in cards/redundanz-card.js.

import { startPoll, isCancelledJob } from '../cards/job-helpers.js';
import { tRaw, tFetchError } from '../i18n.js';
import { fmtDateTime } from '../utils/date.js';
import { fetchJson, sendJson } from '../utils/net.js';
import { mergeFigurPair, figurMergeMessage } from './figur-merge.js';
import { isSelectedBook } from '../cards/book-guard.js';
import { submitSemanticFeedback } from '../semantic-feedback.js';

// Fallback-Bänder (bge-m3-Cosinus), falls /config noch nicht geladen ist. Die
// massgeblichen Werte stehen in Alpine.store('config').redundancyThresholds
// (App-Settings redundancy.*, im Admin-Semantik-Tab modellabhängig justierbar).
// Der Server rechnet immer mit dem Band «locker»; die strengeren Bänder sind
// ein Filter hier in der Karte, ohne neuen Lauf.
const THRESHOLDS = { strict: 0.88, medium: 0.82, loose: 0.76 };

const pairKey = (kind, pair) => `${kind}:${pair.a_id}:${pair.b_id}`;

// Kein `get x()` in diesem gespreadeten Modul — Spread würde Getter beim Mount
// sofort mit falschem `this` auslösen (Karte mountet nicht). Reine Getter
// (redundanzAvailable, redundanzHasIndex) leben inline im Karten-Literal.
export const redundanzMethods = {
  _redundanzBands() {
    return this.$store?.config?.redundancyThresholds || THRESHOLDS;
  },

  redundanzThresholdValue() {
    const t = this._redundanzBands();
    return t[this.redundanzThreshold] ?? t.medium ?? THRESHOLDS.medium;
  },

  // Band wählen = Filter über dem gespeicherten Ergebnis, kein neuer Lauf.
  setRedundanzThreshold(band) {
    if (!THRESHOLDS[band] || band === this.redundanzThreshold) return;
    this.redundanzThreshold = band;
    this.redundanzOpen = {};
  },

  // Paar liegt im gewählten Band.
  _redundanzInBand(pair) {
    return Number(pair?.score) >= Number(this.redundanzThresholdValue()) - 1e-9;
  },

  // Gewähltes Band liegt unter der Schwelle des Laufs (Lauf von früher oder mit
  // einer inzwischen gesenkten Band-Schwelle): die Liste kann nicht zeigen, was
  // das Band verspricht → Hinweis «neu prüfen».
  redundanzBandBelowRun() {
    const r = this.redundanzResult;
    return !!r && r.threshold != null && Number(this.redundanzThresholdValue()) < Number(r.threshold) - 1e-9;
  },

  _redundanzApplyResult(result) {
    this.redundanzResult = result || null;
    this.redundanzChangedSinceRun = false;
    this.redundanzOpen = {};
    this.redundanzShowHidden = false;
    if (typeof result?.skipAdjacent === 'boolean') this.redundanzSkipAdjacent = result.skipAdjacent;
  },

  // Beim Öffnen: Index-Stand, letztes Ergebnis und laufende Jobs parallel.
  async loadRedundanz() {
    await Promise.all([
      this.loadRedundanzIndexStatus(),
      this.loadRedundanzLast(),
      this._redundanzReattach(),
    ]);
  },

  // Index-Frische fürs aktuelle Buch (ob ein Semantik-Index existiert und wie
  // viele Einträge sich seit dem letzten Lauf geändert haben).
  async loadRedundanzIndexStatus() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || !this.$store.config?.semanticSearchEnabled) { this.redundanzIndexInfo = null; return; }
    try {
      const r = await fetch('/search/semantic/status?book_id=' + encodeURIComponent(bookId), { credentials: 'same-origin' });
      if (!isSelectedBook(bookId)) return;
      if (!r.ok) { this.redundanzIndexInfo = null; return; }
      const j = await r.json();
      if (!isSelectedBook(bookId)) return;
      this.redundanzIndexInfo = j.enabled ? j : null;
    } catch { if (isSelectedBook(bookId)) this.redundanzIndexInfo = null; }
  },

  // Zuletzt gespeichertes Ergebnis dieses Users. Läuft gerade ein Job, gewinnt
  // dessen Ergebnis (der Poller setzt es später).
  async loadRedundanzLast() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || !this.redundanzAvailable) return;
    try {
      const j = await fetchJson('/redundancy/' + encodeURIComponent(bookId));
      if (!isSelectedBook(bookId)) return;
      this.redundanzDismissedCount = j.dismissedCount || 0;
      if (!this.redundanzLoading && !this.redundanzResult && j.result) {
        this._redundanzApplyResult(j.result);
        this.redundanzChangedSinceRun = !!j.changedSinceRun;
      }
    } catch (e) {
      console.error('[redundanz] letztes Ergebnis:', e);
    }
  },

  // Läuft serverseitig schon ein Radar- oder Index-Job (Reload, Klick auf die
  // Job-Anzeige, Buchwechsel hin und zurück), den Poller wieder anhängen statt
  // eine leere Karte zu zeigen.
  async _redundanzReattach() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId) return;
    const active = (type) => fetchJson(`/jobs/active?type=${type}&book_id=${encodeURIComponent(bookId)}`)
      .then(j => j?.jobId || null).catch(() => null);
    const [scanJob, indexJob] = await Promise.all([active('redundancy'), active('embed-index')]);
    if (!isSelectedBook(bookId)) return;
    if (scanJob && !this._redundanzPollTimer) {
      this.redundanzLoading = true;
      this.redundanzProgress = 0;
      this.redundanzStatus = tRaw('redundanz.alreadyRunning');
      this._pollRedundanz(scanJob);
    }
    if (indexJob && !this._redundanzIndexPollTimer) {
      this.redundanzIndexing = true;
      this._pollRedundanzIndex(indexJob);
    }
  },

  // Analyse starten: Job anstossen + pollen. Kein Auto-Run beim Öffnen (teuer).
  async runRedundanz() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || this.redundanzLoading) return;
    this.redundanzLoading = true;
    this.redundanzProgress = 0;
    this.redundanzStatus = tRaw('redundanz.running');
    try {
      // Ohne Schwelle: der Server rechnet mit dem Band «locker», die Karte filtert.
      const j = await sendJson('/jobs/redundancy', 'POST', {
        book_id: bookId,
        skip_adjacent: !!this.redundanzSkipAdjacent,
      });
      // Buch während des POST gewechselt: den Job des alten Buches nicht in der
      // (schon zurückgesetzten) Anzeige des neuen pollen — und den Lade-Marker
      // nicht stehen lassen, sofern dort kein eigener Lauf pollt.
      if (!isSelectedBook(bookId)) { if (!this._redundanzPollTimer) this.redundanzLoading = false; return; }
      if (!j?.jobId) {
        this.redundanzLoading = false;
        this.redundanzStatus = tRaw('redundanz.error');
        return;
      }
      // Ein Lauf pro Buch: läuft schon einer, kommt dessen Job zurück.
      if (j.existing) this.redundanzStatus = tRaw('redundanz.alreadyRunning');
      this._pollRedundanz(j.jobId);
    } catch (e) {
      if (!isSelectedBook(bookId)) { if (!this._redundanzPollTimer) this.redundanzLoading = false; return; }
      this.redundanzLoading = false;
      this.redundanzStatus = e.code === 'EMBED_DISABLED' ? tRaw('redundanz.needBackend')
        : e.status ? tRaw('redundanz.error')
        : tRaw('common.errorColon') + tFetchError(e);
    }
  },

  _pollRedundanz(jobId) {
    const failed = (job) => {
      this.redundanzLoading = false;
      this.redundanzStatus = isCancelledJob(job) ? tRaw('job.cancelled') : tRaw('redundanz.error');
    };
    startPoll(this, {
      timerProp: '_redundanzPollTimer',
      jobId,
      intervalMs: 1000,
      progressProp: 'redundanzProgress',
      onDone: (j) => {
        this.redundanzLoading = false;
        this.redundanzProgress = 100;
        this._redundanzApplyResult(j.result || { pairs: [] });
        this.redundanzStatus = '';
      },
      onError: failed,
      onNotFound: failed,
    });
  },

  // Semantik-Index direkt aus der Karte bauen bzw. aktualisieren (derselbe Job
  // wie in der Such-Karte).
  async buildRedundanzIndex() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || this.redundanzIndexing) return;
    this.redundanzIndexing = true;
    this.redundanzStatus = '';
    try {
      const j = await sendJson('/jobs/embed-index', 'POST', { book_id: bookId });
      if (!isSelectedBook(bookId)) { if (!this._redundanzIndexPollTimer) this.redundanzIndexing = false; return; }
      if (!j?.jobId) {
        this.redundanzIndexing = false;
        this.redundanzStatus = tRaw('redundanz.indexError');
        return;
      }
      this._pollRedundanzIndex(j.jobId);
    } catch {
      if (!isSelectedBook(bookId)) { if (!this._redundanzIndexPollTimer) this.redundanzIndexing = false; return; }
      this.redundanzIndexing = false;
      this.redundanzStatus = tRaw('redundanz.indexError');
    }
  },

  _pollRedundanzIndex(jobId) {
    const failed = (job) => {
      this.redundanzIndexing = false;
      this.redundanzStatus = isCancelledJob(job) ? tRaw('job.cancelled') : tRaw('redundanz.indexError');
    };
    startPoll(this, {
      timerProp: '_redundanzIndexPollTimer',
      jobId,
      intervalMs: 1200,
      progressProp: 'redundanzIndexProgress',
      onDone: async () => {
        this.redundanzIndexing = false;
        await this.loadRedundanzIndexStatus();
      },
      onError: failed,
      onNotFound: failed,
    });
  },

  // ── Anzeige ──────────────────────────────────────────────────────────────

  // Seite noch im aktuellen Buch? Seiten, die seit dem Lauf gelöscht oder
  // verschoben wurden, fallen aus der Anzeige eines gespeicherten Ergebnisses.
  // Ist die Navigationsliste (noch) leer, wird nichts ausgeblendet.
  _redundanzPageKnown(pageId) {
    const pages = Alpine.store('nav').pages || [];
    return !pages.length || pages.some(p => String(p.id) === String(pageId));
  },

  // Abschnittspaare im gewählten Band. Ignorierte Paare und Figuren, die es
  // nicht mehr gibt, filtert schon der Server (lib/redundancy-view.js); hier
  // bleibt der Abgleich mit der Navigationsliste für Änderungen seit dem Laden.
  redundanzVisiblePairs() {
    const r = this.redundanzResult;
    const list = this.redundanzShowHidden ? [...(r?.pairs || []), ...(r?.hiddenPairs || [])] : (r?.pairs || []);
    return list.filter(p => this._redundanzInBand(p)
      && this._redundanzPageKnown(p.a_id) && this._redundanzPageKnown(p.b_id));
  },
  redundanzVisibleFigurePairs() {
    const f = this.redundanzResult?.figures;
    return this.redundanzShowHidden ? [...(f?.pairs || []), ...(f?.hiddenPairs || [])] : (f?.pairs || []);
  },
  // Vom Lernmodell abgelehnte Paare (Seiten + Figuren): bleiben bewertbar, damit
  // das Modell eigene falsch Negative korrigieren kann.
  redundanzHiddenCount() {
    const r = this.redundanzResult;
    return (r?.hiddenPairs || []).filter(p => this._redundanzInBand(p)).length + (r?.figures?.hiddenPairs || []).length;
  },
  // Sichtbare Abschnittspaare im Band (ohne die ausgeblendeten) — Zahl der Kopfzeile.
  redundanzFoundCount() {
    return (this.redundanzResult?.pairs || []).filter(p => this._redundanzInBand(p)
      && this._redundanzPageKnown(p.a_id) && this._redundanzPageKnown(p.b_id)).length;
  },
  redundanzIsHidden(pair) {
    const r = this.redundanzResult;
    return (r?.hiddenPairs || []).includes(pair) || (r?.figures?.hiddenPairs || []).includes(pair);
  },

  // Aktuellen Seitennamen zur page_id aus dem Nav-Store auflösen (drift-frei,
  // keine Snapshot-Namen im Job-Ergebnis). Fallback: „Seite #id".
  redundanzPageName(pageId) {
    const p = (Alpine.store('nav').pages || []).find(x => String(x.id) === String(pageId));
    if (p) return p.name || p.page_name || ('#' + pageId);
    return tRaw('redundanz.pageFallback', { id: pageId });
  },

  // «Als Pendenz festhalten» (book/idee-capture.js) für ein Abschnittspaar:
  // Idee an Abschnitt A, Text nennt B und zitiert den Anfang von A.
  redundanzIdeeSpec(pair) {
    const snippet = String(pair?.a_text || pair?.a_snippet || '').trim();
    const head = tRaw('ideen.capture.redundancyText', { other: this.redundanzPageName(pair?.b_id) });
    return {
      kind: 'redundancy',
      ref: `pages:${pair?.a_id}:${pair?.b_id}`,
      text: [head, snippet.length > 300 ? snippet.slice(0, 299).trimEnd() + '…' : snippet].filter(Boolean).join('\n'),
      pageId: pair?.a_id ?? null,
    };
  },

  // Score-Band für die Badge-Färbung, an denselben (modellabhängigen) Schwellen
  // wie die Bänder der Karte: ab „streng" kräftig, ab „mittel" mittel.
  redundanzScoreClass(score) {
    const t = this._redundanzBands();
    if (score >= t.strict) return 'badge-err';
    if (score >= t.medium) return 'badge-warn';
    return 'badge-ok';
  },

  // Passage auf- und zuklappen (key = Paar + Seite a/b).
  redundanzIsOpen(key) { return !!this.redundanzOpen[key]; },
  toggleRedundanzOpen(key) {
    this.redundanzOpen = { ...this.redundanzOpen, [key]: !this.redundanzOpen[key] };
  },

  // Lauf-Zeile: wirksame Schwelle (Band, nie unter der des Laufs) + Zeitpunkt.
  redundanzRunInfo() {
    const r = this.redundanzResult;
    if (!r) return '';
    const date = r.createdAt
      ? fmtDateTime(r.createdAt, Alpine.store('shell').uiLocale)
      : '';
    const shown = Math.max(Number(this.redundanzThresholdValue()), Number(r.threshold) || 0);
    return tRaw('redundanz.meta.run', { threshold: shown.toFixed(2), date });
  },

  // Text oder Figuren haben sich seit dem gespeicherten Lauf geändert → neu prüfen.
  // Der Server vergleicht den Inhalt, nicht den Index-Stempel (den setzt der
  // Nacht-Reindex auch ohne Änderung neu).
  redundanzResultOutdated() {
    return !!(this.redundanzResult && this.redundanzChangedSinceRun);
  },

  // Einträge, die seit dem letzten Index-Lauf geändert wurden.
  redundanzIndexStaleCount() {
    return this.redundanzIndexInfo?.indexed ? (this.redundanzIndexInfo.staleCount || 0) : 0;
  },

  // ── Ignorieren ───────────────────────────────────────────────────────────

  // Negatives Feedback am Paar nutzt zusätzlich den bestehenden Dismissal-Pfad:
  // sofortige Sichtbarkeit, Dismissal-Historie und Lernlabel bleiben konsistent.
  async onSemanticFeedbackChanged(event) {
    const detail = event.detail || {};
    if (detail.label !== -1 || detail.feedback?.task !== 'redundancy') return;
    // Objektidentität statt Text-Hash: mehrere Paare können exakt dieselben
    // Passagen oder Namen tragen. Ein Hash-Fallback könnte das erste statt des
    // tatsächlich bewerteten Paars ignorieren.
    const feedback = detail.feedback;
    const r = this.redundanzResult;
    const pagePair = [...(r?.pairs || []), ...(r?.hiddenPairs || [])].find(p => p.feedback === feedback);
    if (pagePair) return this.dismissRedundanzPair('page', pagePair);
    const figurePair = [...(r?.figures?.pairs || []), ...(r?.figures?.hiddenPairs || [])].find(p => p.feedback === feedback);
    if (figurePair) return this.dismissRedundanzPair('figure', figurePair);
  },

  async dismissRedundanzPair(kind, pair) {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || !this.redundanzResult) return;
    const key = pairKey(kind, pair);
    if (this.redundanzBusyKey) return;
    this.redundanzBusyKey = key;
    try {
      const j = await sendJson(`/redundancy/${encodeURIComponent(bookId)}/dismissals`, 'POST',
        { kind, a_id: pair.a_id, b_id: pair.b_id, feedback: pair.feedback || null });
      if (!isSelectedBook(bookId) || !this.redundanzResult) return;
      this.redundanzDismissedCount = j.dismissedCount ?? this.redundanzDismissedCount + 1;
      const drop = (list) => (list || []).filter(p => pairKey(kind, p) !== key);
      // totalFound zählt nur die sichtbare Liste; ein ausgeblendetes Paar zählt dort nicht mit.
      const counted = (src) => (src?.pairs || []).some(p => pairKey(kind, p) === key) ? 1 : 0;
      if (kind === 'page') {
        const r = this.redundanzResult;
        this.redundanzResult = {
          ...r,
          pairs: drop(r.pairs), hiddenPairs: drop(r.hiddenPairs),
          totalFound: Math.max(0, (r.totalFound || 0) - counted(r)),
        };
      } else {
        const f = this.redundanzResult.figures || {};
        this.redundanzResult = {
          ...this.redundanzResult,
          figures: { ...f, pairs: drop(f.pairs), hiddenPairs: drop(f.hiddenPairs), totalFound: Math.max(0, (f.totalFound || 0) - counted(f)) },
        };
      }
    } catch (e) {
      console.error('[redundanz] ignorieren:', e);
      if (isSelectedBook(bookId)) this.redundanzStatus = tRaw('redundanz.dismissError');
    } finally {
      this.redundanzBusyKey = null;
    }
  },

  // Alle ignorierten Paare wieder anzeigen — wirkt ab dem nächsten Lauf.
  async resetRedundanzDismissals() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || !this.redundanzDismissedCount) return;
    try {
      await fetchJson(`/redundancy/${encodeURIComponent(bookId)}/dismissals`, { method: 'DELETE' });
      if (!isSelectedBook(bookId)) return;
      this.redundanzDismissedCount = 0;
      this.redundanzStatus = tRaw('redundanz.dismissed.resetDone');
    } catch (e) {
      console.error('[redundanz] zurücksetzen:', e);
      if (isSelectedBook(bookId)) this.redundanzStatus = tRaw('redundanz.dismissError');
    }
  },

  // Figuren-Dubletten (zweiter Ergebnis-Abschnitt) ──────────────────────────
  // Figurennamen drift-frei aus dem Katalog-Store auflösen (kein Snapshot-Name
  // aus dem Job-Ergebnis); Fallback: der zum Analysezeitpunkt gespeicherte Name.
  // Voller Name statt Kurzname: bei Dubletten ist genau der Unterschied gefragt.
  redundanzFigurName(figId, fallback) {
    const f = (Alpine.store('catalog')?.figuren || []).find(x => String(x.id) === String(figId));
    return f?.name || fallback || ('#' + figId);
  },

  // Badge-Text für die Art des Fundes (alias = namensverschieden, das
  // nicht-triviale Signal; duplicate = namensgleich/-überlappend).
  redundanzDupeKindLabel(kind) {
    return tRaw('redundanz.fig.kind.' + (kind === 'alias' ? 'alias' : 'duplicate'));
  },

  // Zusammenführen eines Figuren-Paars ──────────────────────────────────────
  // Der Knopf klappt eine Richtungswahl auf («welche Figur bleibt?»); erst die
  // Wahl löst Bestätigung + Merge aus (book/figur-merge.js). Gemergt wird über die
  // Zeilen-IDs des Laufs (a_id/b_id), nicht über die fig_id — die vergibt jede
  // Komplettanalyse neu.
  toggleRedundanzMerge(pair) {
    const key = pairKey('figure', pair);
    this.redundanzMergeKey = this.redundanzMergeKey === key ? null : key;
  },
  redundanzMergeOpen(pair) { return this.redundanzMergeKey === pairKey('figure', pair); },

  async redundanzMergeKeep(pair, keepSide) {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || !this.redundanzResult || this.redundanzBusyKey) return;
    const keep = keepSide === 'a' ? 'a' : 'b';
    const drop = keep === 'a' ? 'b' : 'a';
    const side = (s) => ({ rowId: pair[s + '_id'], name: this.redundanzFigurName(pair[s + '_fig_id'], pair[s + '_name']) });
    const source = side(drop), target = side(keep);
    const key = pairKey('figure', pair);
    this.redundanzBusyKey = key;
    try {
      const data = await mergeFigurPair(bookId, source, target);
      if (!data || !isSelectedBook(bookId)) return;
      // Merge ist eine starke positive Dubletten-Entscheidung für genau dieses Paar.
      // Ein Lernfehler darf den bereits erfolgten Merge nicht als Fehler melden.
      if (pair.feedback) {
        try { await submitSemanticFeedback(bookId, pair.feedback, 1, 'merge'); }
        catch (e) { console.warn('[redundanz] Merge-Feedback nicht gespeichert:', e); }
      }
      // Die Quelle gibt es nicht mehr: jedes Paar mit ihr ist erledigt.
      const gone = source.rowId;
      const f = this.redundanzResult.figures || {};
      const alive = p => p.a_id !== gone && p.b_id !== gone;
      const pairs = (f.pairs || []).filter(alive);
      this.redundanzResult = {
        ...this.redundanzResult,
        figures: {
          ...f, pairs, hiddenPairs: (f.hiddenPairs || []).filter(alive),
          totalFound: Math.max(0, (f.totalFound || 0) - ((f.pairs || []).length - pairs.length)),
        },
      };
      this.redundanzMergeKey = null;
      this.redundanzStatus = figurMergeMessage(data, source, target);
    } catch (e) {
      console.error('[redundanz] zusammenführen:', e);
      this.redundanzStatus = tFetchError(e) || tRaw('redundanz.mergeError');
    } finally {
      this.redundanzBusyKey = null;
    }
  },
};
