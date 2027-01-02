// wortschatzMethods — Wortschatz-Analyse (quantitative Stilistik pro Buch).
// Rein rückwärtsgewandt: liest den abgeleiteten Index (GET /lexicon/:book_id),
// stösst den Scan als Job an (POST /jobs/lexicon-scan) und schreibt nie in den
// Buchtext. Gespreadet in cards/wortschatz-card.js.
//
// Die Analyse-Version kommt vom Server (`thresholds.version`) — hier steht KEINE
// Kopie davon: eine Frontend-Kopie driftet unbemerkt gegen den Server.

import { formatNumber, fmtDateTime, fetchJson } from '../utils.js';
import { sameData } from '../utils/same-data.js';
import { startPoll, isCancelledJob } from '../cards/job-helpers.js';
import { tRaw, tFetchError } from '../i18n.js';
import { clearLoadFailed, isSelectedBook } from '../cards/book-guard.js';

// Keyness-Stufen (G²): signifikant ab 3,84 (p < 0,05), stark ab 15 (p < 0,0001).
const KEYNESS_SIGNIFICANT = 3.84;
const KEYNESS_STRONG = 15;

// Kein `get x()` in diesem gespreadeten Modul — Spread würde Getter beim Mount
// mit falschem `this` auslösen. Reine Getter leben inline im Karten-Literal.
export const wortschatzMethods = {
  /** `silent`: Tab-Rueckkehr — gleiche Daten nicht neu zuweisen (der Watcher
   *  baute sonst die Wortwolke neu auf), Fehler lassen den alten Stand stehen. */
  async loadWortschatz({ silent = false } = {}) {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId) { this.wortschatzData = null; return; }
    if (!silent) this.wortschatzLoadError = false;
    try {
      const r = await fetch('/lexicon/' + encodeURIComponent(bookId), { credentials: 'same-origin' });
      if (!isSelectedBook(bookId)) return;
      if (!r.ok) {
        if (!silent) { this.wortschatzData = null; this.wortschatzLoadError = true; }
        return false;
      }
      const data = await r.json();
      if (!isSelectedBook(bookId)) return;
      clearLoadFailed(this);
      if (silent && sameData(data, this.wortschatzData)) return;
      this.wortschatzData = data;
      this.wortschatzLoadError = false;
      this._wsMaybeAutoScan(bookId);
    } catch {
      if (!isSelectedBook(bookId)) return;
      if (!silent) { this.wortschatzData = null; this.wortschatzLoadError = true; }
      return false;
    }
  },

  // Passt der gespeicherte Stand nicht mehr zum Text (`outdated`: Text, Namen oder
  // Referenz geändert) oder zur Rechenregel (`stale`), misst die Karte selbst neu.
  // Ohne das klickte die Hauptnutzerin auf Prod in jedem zweiten Aufruf sofort
  // „Neu analysieren" — die Karte sagte nicht, ob die Zahlen zum Text passen.
  // Ein Scan dauert im Mittel 1,4 s. Nur mit Scan-Recht (`canScan`), höchstens
  // einmal je gespeichertem Stand und nicht öfter als einmal pro Minute: bleibt
  // der Stand nach dem Scan veraltet, darf daraus keine Schleife werden.
  _wsMaybeAutoScan(bookId) {
    const d = this.wortschatzData;
    if (!d?.stats || !d.canScan || this.wortschatzLoading) return;
    if (!d.outdated && !d.stale) return;
    const key = bookId + ':' + (d.stats.scanned_at || '');
    const now = Date.now();
    if (this._wsAutoScanKey === key || now - (this._wsAutoScanAt || 0) < 60000) return;
    this._wsAutoScanKey = key;
    this._wsAutoScanAt = now;
    this.runWortschatzScan({ auto: true });
  },

  // Scan anstossen. Manuell ausgelöst heisst „ich will jetzt eine Zahl sehen" —
  // der Server überspringt in diesem Pfad seinen Delta-Skip. `auto`: von
  // `_wsMaybeAutoScan` angestossen — der Status sagt dann, warum gemessen wird.
  async runWortschatzScan({ auto = false } = {}) {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || this.wortschatzLoading) return;
    this.wortschatzLoading = true;
    this.wortschatzStatus = window.__app?.t?.(auto ? 'wortschatz.autoRefresh' : 'wortschatz.running') || '';
    try {
      // Automatischer Scan beim Öffnen: Header markiert ihn für das Nutzungs-Event
      // (`job.queued` trigger=auto, lib/job-trigger.js), damit er nicht als Klick zählt.
      const j = await fetchJson('/jobs/lexicon-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(auto ? { 'X-Job-Trigger': 'auto' } : {}) },
        body: JSON.stringify({ book_id: bookId }),
      });
      if (!isSelectedBook(bookId)) { this.wortschatzLoading = false; this.wortschatzStatus = ''; return; }
      if (!j?.jobId) {
        this.wortschatzLoading = false;
        this.wortschatzStatus = tRaw('wortschatz.error');
        return;
      }
      this._pollWortschatz(j.jobId);
    } catch (e) {
      this.wortschatzLoading = false;
      if (!isSelectedBook(bookId)) { this.wortschatzStatus = ''; return; }
      this.wortschatzStatus = tRaw('common.errorColon') + tFetchError(e);
    }
  },

  /** Laufenden Job übernehmen (cards/card-job-runs.js): Neuladen, zurück zum Buch, anderer Tab. */
  _attachWortschatz(job) {
    this.wortschatzLoading = true;
    this.wortschatzProgress = job.progress || 0;
    this.wortschatzStatus = tRaw('wortschatz.running');
    this._pollWortschatz(job.id);
  },

  _pollWortschatz(jobId) {
    const failed = (job) => {
      this.wortschatzLoading = false;
      this.wortschatzStatus = isCancelledJob(job) ? tRaw('job.cancelled') : tRaw('wortschatz.error');
    };
    startPoll(this, {
      timerProp: '_wortschatzPollTimer',
      jobId,
      intervalMs: 1000,
      progressProp: 'wortschatzProgress',
      onDone: async () => {
        this.wortschatzLoading = false;
        this.wortschatzStatus = '';
        await this.loadWortschatz();
      },
      onError: failed,
      onNotFound: failed,
    });
  },

  // ── Formatierung ──────────────────────────────────────────────────────────
  // `null` wird zu „–", nicht zu „0". Der Unterschied ist fachlich: 0 heisst
  // „gemessen, Ergebnis null", null heisst „nicht messbar" (Text zu kurz für
  // MTLD/Heaps). Zahlen über die geteilte SSoT, nicht handgerollt.
  wsNum(v, decimals = 0) {
    return formatNumber(v == null ? null : Number(v), Alpine.store('shell').uiLocale, decimals);
  },

  // Wortformen einer Grundform („geht 40 · ging 30 · gegangen 12").
  wsForms(forms) {
    if (!Array.isArray(forms) || forms.length < 2) return '';
    return forms.map(([f, n]) => f + ' ' + this.wsNum(n)).join(', ');
  },

  wsPercent(v, decimals = 1) {
    if (v == null || !Number.isFinite(Number(v))) return '–';
    return this.wsNum(Number(v) * 100, decimals) + '%';
  },

  // Vergleichszeile „dein Median ist X" — nur wenn es überhaupt andere gescannte
  // Bücher gibt und die Kennzahl dort messbar war.
  wsPeer(key, decimals = 2, asPercent = false) {
    const p = this.wortschatzData?.peers;
    const v = p ? p[key] : null;
    if (v == null) return '';
    const shown = asPercent ? this.wsPercent(v, decimals) : this.wsNum(v, decimals);
    // Bücher, die zu DIESER Kennzahl beitrugen (db/lexicon.js#loadPeerStats).
    const books = p.counts?.[key] ?? p.books;
    return window.__app?.t?.('wortschatz.peerMedian', { value: shown, books }) || '';
  },

  // MATTR ist nur längenrobust, wenn das Fenster voll war. War der Text kürzer,
  // liefert der Server die einfache TTR — das muss sichtbar sein, sonst hält der
  // Autor eine nicht vergleichbare Zahl für vergleichbar.
  // Leeres Buch: MATTR ist „–", eine Fenster-Warnung („nur 0 Wörter") wäre dann
  // Unsinn — ohne Wert gibt es nichts, was nicht vergleichbar sein könnte.
  wsMattrIsRobust() {
    const s = this.wortschatzData?.stats;
    const win = this.wortschatzData?.thresholds?.mattrWindow;
    if (!s || !win || s.mattr == null) return true;
    return (s.mattr_window || 0) >= win;
  },

  // Warum MTLD „–" ist. Zwei verschiedene Gründe, zwei verschiedene Sätze: zu kurz
  // ist etwas anderes als „die Type-Token-Rate fällt nie unter die Schwelle"
  // (jedes Wort neu — kommt bei Listen und sehr kurzen, dichten Texten vor).
  wsMtldNote() {
    const d = this.wortschatzData;
    if (!d?.stats || d.stats.mtld != null) return '';
    const min = d.thresholds?.mtldMinTokens;
    const t = window.__app?.t;
    if (!t) return '';
    return (d.stats.tokens || 0) < (min || 0)
      ? t('wortschatz.kpi.mtldShort', { min })
      : t('wortschatz.kpi.mtldNone');
  },

  // Datums-Display Pflicht über tzOpts() (App-Zeitzone, nicht Browser-TZ).
  wsScannedAt() {
    const at = this.wortschatzData?.stats?.scanned_at;
    if (!at) return '';
    if (Number.isNaN(new Date(at).getTime())) return '';
    return fmtDateTime(at, Alpine.store('shell').uiLocale, {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
  },

  // Offenlegung des Deckels der Einmalwort-Liste: „300 von 4812". Ohne diese Zeile
  // liest sich ein Ausschnitt als Vollständigkeit — rund die Hälfte aller
  // Wortformen eines Buchs kommt genau einmal vor. Leerstring, solange die Liste
  // wirklich vollständig ist (dann gibt es nichts offenzulegen).
  wsHapaxCapped() {
    const total = this.wortschatzData?.stats?.hapax_listed;
    const shown = this.wortschatzHapax.length;
    if (total == null || !shown || total <= shown) return '';
    return window.__app?.t?.('wortschatz.hapax.capped', {
      shown: this.wsNum(shown), total: this.wsNum(total),
    }) || '';
  },

  // Keyness-Band für die Badge-Färbung. Positiv = in diesem Buch auffällig
  // häufig, negativ = auffällig gemieden. Unter |G²| 3,84 (p < 0,05, χ² mit einem
  // Freiheitsgrad) ist der Unterschied Rauschen — in BEIDE Richtungen dieselbe
  // Schwelle, sonst stünde −0,4 als „gemieden" da, während +2 neutral bliebe.
  wsKeynessClass(v) {
    // 0 heisst „exakt erwartete Rate" — weder auffällig häufig noch gemieden.
    if (v == null || Number(v) === 0) return '';
    const n = Number(v);
    if (Math.abs(n) < KEYNESS_SIGNIFICANT) return 'wortschatz-keyness--weak';
    if (n >= KEYNESS_STRONG) return 'wortschatz-keyness--high';
    if (n > 0) return 'wortschatz-keyness--mid';
    return 'wortschatz-keyness--neg';
  },

  // ── Kapitel-Band ──────────────────────────────────────────────────────────
  // Auffällig ist ein Kapitel, dessen Delta mehr als eine Standardabweichung über
  // dem Mittel der Delta-Einheiten liegt. Relativ, nicht absolut: Delta hat keinen
  // festen Normalbereich, es misst den Abstand zur Durchschnittseinheit DIESES Buchs.
  // Ein Block kurzer Kapitel (`delta_block`) zählt dabei einmal, nicht je Kapitel.
  wsDeltaOutlier(row) {
    if (row?.delta == null) return false;
    const vals = (this.wortschatzData?.chapters || [])
      .filter(c => c.delta != null && (!c.delta_block || c.delta_block.first === c.position))
      .map(c => c.delta);
    if (vals.length < 3) return false;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
    return sd > 0 && row.delta > mean + sd;
  },

  // Begründung des Deltas in Worten: welche häufigen Wörter das Kapitel öfter bzw.
  // seltener benutzt als der Rest. Ohne sie ist die Zahl eine Behauptung.
  // Bei einem Block steht die Blockspanne davor: die Begründung gilt für alle seine
  // Kapitel gemeinsam.
  wsDeltaReason(row) {
    const top = row?.delta_top || [];
    const more = top.filter(d => d.z > 0).map(d => d.term);
    const less = top.filter(d => d.z < 0).map(d => d.term);
    const t = window.__app?.t;
    if (!t || (!more.length && !less.length)) return '';
    const parts = [];
    const block = this.wsDeltaBlockLabel(row);
    if (block) parts.push(block);
    if (more.length) parts.push(t('wortschatz.chapters.more', { words: more.join(', ') }));
    if (less.length) parts.push(t('wortschatz.chapters.less', { words: less.join(', ') }));
    return parts.join(', ');
  },

  // Spanne eines Blocks als Kapitelnummern des Baums (app-ui.js#_kapitelNummer,
  // dieselbe Nummer wie in allen Auswertungs-Labels). `first`/`last` sind
  // Positionen unter den Kapiteln mit Text; ohne Baum-Nummer bleibt die Position.
  _wsBlockRange(b) {
    const rows = this.wortschatzData?.chapters || [];
    const num = (pos) => {
      const r = rows.find(c => c.position === pos);
      return (r && window.__app?._kapitelNummer?.(r.chapter_id)) || pos;
    };
    return { from: num(b.first), to: num(b.last) };
  },

  // „Kap. 12–14" für ein Kapitel, dessen Delta über einen Block kurzer
  // Nachbarkapitel gerechnet ist; sonst ''.
  wsDeltaBlockLabel(row) {
    const b = row?.delta_block;
    if (!b) return '';
    return window.__app?.t?.('wortschatz.chapters.block', this._wsBlockRange(b)) || '';
  },

  wsDeltaBlockTip(row) {
    const b = row?.delta_block;
    if (!b) return '';
    return window.__app?.t?.('wortschatz.chapters.blockTip', {
      ...this._wsBlockRange(b), chapters: b.chapters, words: this.wsNum(b.tokens),
    }) || '';
  },

  // Hinweis über der Tabelle: warum es (noch) kein Delta gibt, oder dass kurze
  // Kapitel für das Delta zu Blöcken zusammengefasst sind.
  wsDeltaNote() {
    const d = this.wortschatzData;
    const rows = d?.chapters || [];
    if (!rows.length) return '';
    const t = window.__app?.t;
    const params = { min: this.wsNum(d.thresholds?.deltaMinTokens), chapters: d.thresholds?.deltaMinChapters };
    if (!rows.some(c => c.delta != null)) return t?.('wortschatz.chapters.noDelta', params) || '';
    if (rows.some(c => c.delta_block)) return t?.('wortschatz.chapters.blockNote', params) || '';
    return '';
  },

  // ── Figuren-Idiolekt ──────────────────────────────────────────────────────
  wsIdiolectTerms(row) {
    return (row?.terms || []).map(t => t.term).join(', ');
  },

  // Abdeckung offenlegen: nur Rede mit eindeutiger Inquit-Formel ist zugeordnet.
  wsIdiolectCoverage() {
    const c = this.wortschatzData?.stats?.idiolect_coverage;
    if (c == null) return '';
    return window.__app?.t?.('wortschatz.figures.coverage', { pct: this.wsPercent(c, 0) }) || '';
  },

  wsOpenStil() {
    window.__app?.toggleStilCard?.();
  },

  // `term`: die Form an der Fundstelle — markiert ihre erste Stelle im Abschnitt.
  // `loose`: wie die Tabellen (x-entity-ref), Snippets aus Token suchen tolerant.
  wsGotoPage(pageId, term = '') {
    if (pageId == null) return;
    window.__app?.gotoPageById?.(Number(pageId), { snippet: term, loose: true });
  },
};
