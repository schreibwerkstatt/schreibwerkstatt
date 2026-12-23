// Alpine.data('wortschatzCard') — Wortschatz-Analyse (quantitative Stilistik).
// Job-Polling implementiert die Karte selbst (manueller Flow, wie redundanzCard).
// Fachlicher State lebt hier; der showWortschatzCard-Flag bleibt im Root
// (Hash-Router, Exklusivität).

import { wortschatzMethods } from '../book/wortschatz.js';
import { wortschatzCloudMethods } from '../book/wortschatz-cloud.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { CARD_REQUEST } from './card-request.js';
import { trackUsageEvent } from '../usage-event.js';

// Stabile Leer-Referenz: ein frisch gebautes `[]` bei jedem Getter-Aufruf würde
// den Memo-Vergleich unten immer verfehlen.
const EMPTY_ROWS = [];

export function registerWortschatzCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('wortschatzCard', () => ({
    // Serverantwort von GET /lexicon/:book_id:
    // { stats, terms, hapax, ngrams, peers, stale, thresholds }
    wortschatzData: null,
    wortschatzLoading: false,
    wortschatzProgress: 0,
    wortschatzStatus: '',
    wortschatzLoadError: false,
    // Aktiver Reiter: 'terms' | 'phrases' | 'hapax' | 'cloud' | 'chapters' | 'figures'
    wortschatzTab: 'terms',
    // Wortwolke (vierter Reiter, siehe book/wortschatz-cloud.js).
    // 'freq' = Häufigkeit, 'key' = Keyness.
    wsCloudMode: 'freq',
    // Von d3-cloud platzierte Wörter (x/y/rotate/size). Leer, solange nicht gebaut.
    wsCloudLayout: [],
    wsCloudBuilding: false,
    wsCloudError: false,
    // Wie viele Wörter d3-cloud mangels Platz weglassen musste.
    wsCloudDropped: 0,
    // Lauf-Nummer: verwirft Ergebnisse überholter bzw. abgebrochener Läufe.
    _wsCloudRun: 0,
    _wortschatzPollTimer: null,
    // Selbst-Auffrischen (book/wortschatz.js#_wsMaybeAutoScan): Stand und Zeit des
    // letzten automatischen Scans, gegen Wiederholung.
    _wsAutoScanKey: null,
    _wsAutoScanAt: 0,
    // Memo der Einmalwort-Zeilen (Wortlänge angereichert). Der Getter läuft pro
    // Render mehrfach — ohne Cache baut er bei jedem Aufruf ein neues Array und
    // die sortableTable sortiert jedes Mal neu.
    _hapaxSrc: null,
    _hapaxRows: [],
    _lifecycle: null,

    // Getter inline (nicht in wortschatzMethods gespreadet — Spread-Getter-Falle).
    get wortschatzHasResult() {
      return !!this.wortschatzData?.stats;
    },
    get wortschatzTerms() {
      return this.wortschatzData?.terms || [];
    },
    get wortschatzNgrams() {
      return this.wortschatzData?.ngrams || [];
    },
    get wortschatzChapters() {
      return this.wortschatzData?.chapters || EMPTY_ROWS;
    },
    get wortschatzIdiolect() {
      return this.wortschatzData?.idiolect || EMPTY_ROWS;
    },
    // Vergleiche mit den übrigen Büchern sieht nur der Besitzer (routes/lexicon.js).
    get wortschatzIsOwner() {
      return this.wortschatzData?.isOwner !== false;
    },
    // Einmalwörter mit Wortlänge als eigenem Feld: sie ist die einzige Zahl, nach
    // der sich diese Liste sortieren lässt — die Häufigkeit ist per Definition
    // überall 1.
    get wortschatzHapax() {
      const src = this.wortschatzData?.hapax;
      if (!src) return EMPTY_ROWS;
      if (this._hapaxSrc !== src) {
        this._hapaxSrc = src;
        // Codepoints, nicht UTF-16-Einheiten — wie SQLites length() im Lesepfad.
        this._hapaxRows = src.map(h => ({ ...h, len: [...h.term].length }));
      }
      return this._hapaxRows;
    },
    // Streuungs-Spalte nur mit Kapitel-Band: ohne ein Kapitel mit Text zählt jede
    // Zeile dieselbe eine Einheit („ohne Kapitel") — eine Spalte voller 1.
    get wortschatzHasSpread() {
      return this.wortschatzChapters.length > 0;
    },
    // Keyness-Spalte nur zeigen, wenn es überhaupt ein Referenzkorpus gab —
    // eine Spalte voller „–" ist keine Information, sondern Rauschen.
    get wortschatzHasKeyness() {
      return this.wortschatzTerms.some(t => t.keyness != null);
    },

    init() {
      const doReset = (ctx) => {
        if (ctx._wortschatzPollTimer) { clearTimeout(ctx._wortschatzPollTimer); ctx._wortschatzPollTimer = null; }
        ctx.wortschatzData = null;
        ctx._hapaxSrc = null;
        ctx._hapaxRows = [];
        ctx.wortschatzLoading = false;
        ctx.wortschatzProgress = 0;
        ctx.wortschatzStatus = '';
        ctx.wortschatzLoadError = false;
        ctx._wsCloudStop();
        ctx.wsCloudLayout = [];
        ctx.wsCloudBuilding = false;
        ctx.wsCloudError = false;
        ctx.wsCloudDropped = 0;
      };

      // Die Wolke wird nur gebaut, wenn ihr Reiter offen ist — der Layout-Lauf
      // misst jedes Wort einzeln auf einem Canvas und ist zu teuer, um ihn bei
      // jedem Kartenöffnen mitlaufen zu lassen.
      this.$watch('wortschatzTab', (tab) => {
        // Welche Reiter genutzt werden (docs/usage-events.md, `wortschatz.tab`).
        trackUsageEvent('wortschatz.tab', { tab });
        if (tab === 'cloud') this.wsBuildCloud();
      });
      // Nach einem Scan/Reload zeigt die offene Wolke sonst den alten Stand.
      this.$watch('wortschatzData', () => { if (this.wortschatzTab === 'cloud') this.wsBuildCloud(); });

      this._lifecycle = setupCardLifecycle(this, {
        name: 'wortschatz',
        showFlag: 'showWortschatzCard',
        tabRequest: { key: CARD_REQUEST.WORTSCHATZ_TAB, apply: (tab) => { this.wortschatzTab = tab; }, current: () => this.wortschatzTab },
        timerKeys: ['_wortschatzPollTimer'],
        onShow: async () => { await this.loadWortschatz(); },
        onBookChanged: async (e, ctx, root) => {
          doReset(ctx);
          if (root.showWortschatzCard) await ctx.loadWortschatz();
        },
        onViewReset: (e, ctx) => doReset(ctx),
        onCardRefresh: async (e, ctx) => { await ctx.loadWortschatz(); },
        wake: (e, ctx) => ctx.loadWortschatz({ silent: true }),
      });
    },

    destroy() {
      this._wsCloudStop();
      this._lifecycle?.destroy();
    },

    ...wortschatzMethods,
    ...wortschatzCloudMethods,
  }));
}
