// Motiv-Werkstatt — KI-Motiverkennung (Ist-Index). Stösst den motif-scan-Job an
// und pollt ihn; bei Abschluss den Graph neu laden (Fundstellen → Knotengrösse).

import { fetchJson } from '../../utils.js';
import { startPoll } from '../../cards/job-helpers.js';
import { dragIdle } from '../../sortable-dnd.js';
import { isSelectedBook } from '../../cards/book-guard.js';

export const scanMethods = {
  // Ist die semantische Erkennung aktiv? (Embedding-Backend an — /config).
  // Ist sie aus, findet der Scan nur wörtliche Trigger; das Panel warnt dann.
  semanticActive() {
    return !!this.$store.config?.semanticSearchEnabled;
  },

  // Embedding-Index des Buches aktualisieren, damit der semantische Scan frische
  // Vektoren sieht (neu geschriebener Text). Nach Abschluss automatisch rescannen.
  // Lief schon ein Index-Lauf, meldet der Server `rerunQueued`: der laufende Lauf
  // sieht die jüngsten Änderungen nicht, ein Folgelauf ist vorgemerkt. Dann nach
  // dem Ende erneut anfordern (liefert den Folgelauf) und erst nach DEM scannen —
  // sonst läse der Scan einen Index, der gleich wieder ersetzt wird.
  async refreshEmbedIndex() {
    const bookId = this.$store.nav.selectedBookId;
    if (!bookId || this.indexing) return;
    this.indexing = true;
    this.errorMessage = '';
    await this._followEmbedIndex(bookId, 0, this.motifs.length > 0);
  },

  // `scan`: beim Start festgehalten — die Startseite leert die Motivliste, der Lauf geht weiter.
  async _followEmbedIndex(bookId, round, scan) {
    const fail = () => { this.indexing = false; this.errorMessage = window.__app.t('motiv.error.index'); };
    let r;
    try {
      r = await fetchJson('/jobs/embed-index', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: bookId }),
      });
    } catch (e) { if (isSelectedBook(bookId)) fail(); return; }
    // Buch während des POST gewechselt → nicht mehr nachfassen (Reset lief schon).
    if (!isSelectedBook(bookId)) return;
    startPoll(this, {
      timerProp: '_embedPollTimer',
      jobId: r.jobId,
      onDone: async () => {
        // Deckel gegen Dauerschleife bei laufend neu vorgemerkten Folgeläufen.
        if (r.rerunQueued && round < 3) { await this._followEmbedIndex(bookId, round + 1, scan); return; }
        this.indexing = false;
        this.embedIndexStale = false;
        // Der Scan gehört zum indizierten Buch — nicht zu einem inzwischen gewählten.
        if (isSelectedBook(bookId) && scan) await this._startScan({});
      },
      onNotFound: () => { this.indexing = false; },
      onError: fail,
    });
  },

  async runScan() {
    if (!this.motifs.length) { this.errorMessage = window.__app.t('motiv.scan.noMotifs'); return; }
    await this._startScan({});
  },

  // Nur ein Motiv neu suchen (nach einer Trigger-Änderung): derselbe Job mit
  // `motif_id`, dieselbe Fortschrittsleiste. Danach Board + Fundstellen frisch.
  // Der Hinweis «Fundstellen zeigen alten Stand» fällt erst, wenn der Scan
  // wirklich durchlief — nicht schon, weil der Knopf gedrückt wurde (lief schon
  // ein anderer Scan oder scheiterte der Start, gilt er weiter).
  async scanMotif(id) {
    if (!id) return;
    await this._startScan({ motif_id: id }, {
      onDone: () => { if (this.triggerRescanMotifId === id) this.triggerRescanMotifId = null; },
    });
  },

  _startScan(extra, opts) { return this._runMotivJob(this._scanSpec(extra, opts)); },

  _scanSpec(extra = {}, { onDone: afterDone = null } = {}) {
    return {
      path: '/jobs/motif-scan', body: extra,
      busyProp: 'scanning', progressProp: 'scanProgress', statusProp: 'scanStatus',
      jobIdProp: 'motivScanJobId', timerProp: '_scanPollTimer', errorKey: 'motiv.error.scan',
      onDone: async (_job, bookId) => {
        if (isSelectedBook(bookId)) afterDone?.();
        await dragIdle(); // Lauf fertig, waehrend eine Karte gegriffen ist
        await this.loadBoard();
        if (this.selectedMotifId) this.selectMotif(this.selectedMotifId);
      },
    };
  },
};
