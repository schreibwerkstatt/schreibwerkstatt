// Soziogramm-Bedienung der Figuren-Karte: Schalter «Kapitel-Inseln» und
// «Begegnungen», Stand der Nähe-Einschätzung und der Job `figuren-naehe`.
// Gespreadet in figurenCard (State über soziogrammState(), Methoden hier).

import { startPoll, isCancelledJob } from '../cards/job-helpers.js';
import { tnRaw, tFetchError, jobErrorText, tLive } from '../i18n.js';
import { sendJson } from '../utils/net.js';
import { isSelectedBook } from '../cards/book-guard.js';


export const soziogrammState = () => ({
  soziogrammInseln: true,
  soziogrammBegegnungen: false,
  soziogrammNaeheLoading: false,
  soziogrammNaeheProgress: 0,
  soziogrammNaeheStatus: '',
  soziogrammNaeheError: false,
  _soziogrammNaehePollTimer: null,
  _soziogrammNaeheJobId: null,
});

export const soziogrammControlMethods = {
  // `keepJob` (Home): der Lauf geht weiter, nur die Schalter fallen zurück.
  _resetSoziogramm({ keepJob = false } = {}) {
    if (keepJob) { this.soziogrammInseln = true; this.soziogrammBegegnungen = false; return; }
    clearInterval(this._soziogrammNaehePollTimer);
    Object.assign(this, soziogrammState());
  },

  // Schalter (toggleSwitch, @toggle-change): Wert setzen, neu rechnen.
  setSoziogrammInseln(on) {
    this.soziogrammInseln = !!on;
    this.renderFigurGraph();
  },

  // Begegnungen brauchen den Szenen-Katalog; der lädt nur, wenn er noch fehlt.
  async setSoziogrammBegegnungen(on) {
    this.soziogrammBegegnungen = !!on;
    if (this.soziogrammBegegnungen && !Alpine.store('catalog').szenen?.length) {
      await window.__app.loadSzenen(Alpine.store('nav').selectedBookId);
    }
    this.renderFigurGraph();
  },

  // Beziehungen mit und ohne eingeschätzte Nähe (je Paar einmal gezählt, wie gezeichnet).
  soziogrammNaeheStand() {
    const figuren = Alpine.store('catalog').figuren || [];
    return this._memo('naeheStand', [figuren], () => {
      const ids = new Set(figuren.map(f => String(f.id)));
      let total = 0, offen = 0;
      for (const f of figuren) {
        for (const bz of (f.beziehungen || [])) {
          if (!ids.has(String(bz.figur_id))) continue;
          total++;
          if (bz.naehe == null) offen++;
        }
      }
      return { total, offen };
    });
  },

  async runFigurenNaehe() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || this.soziogrammNaeheLoading) return;
    const { offen } = this.soziogrammNaeheStand();
    this.soziogrammNaeheLoading = true;
    this.soziogrammNaeheProgress = 0;
    this.soziogrammNaeheStatus = tLive('graph.sozio.naeheRunning');
    this.soziogrammNaeheError = false;
    const finish = (status, error = false) => {
      this.soziogrammNaeheLoading = false;
      this.soziogrammNaeheProgress = 0;
      this.soziogrammNaeheStatus = status;
      this.soziogrammNaeheError = error;
    };
    try {
      // Alles offen eingeschätzt → ein erneuter Klick schätzt alle neu ein.
      const j = await sendJson('/jobs/figuren-naehe', 'POST', { book_id: bookId, alle: offen === 0 });
      if (!j?.jobId) throw new Error(tLive('graph.sozio.naeheError'));
      if (!isSelectedBook(bookId)) return;
      this._soziogrammNaeheJobId = j.jobId;
      startPoll(this, {
        timerProp: '_soziogrammNaehePollTimer',
        jobId: j.jobId,
        progressProp: 'soziogrammNaeheProgress',
        intervalMs: 1200,
        onDone: async (job) => {
          finish(tnRaw('graph.sozio.naeheDone', job?.result?.geschrieben ?? 0));
          await window.__app.loadFiguren(bookId);
        },
        // startPoll ruft onError auch für cancelled — das ist kein Fehler.
        onError: (job) => (isCancelledJob(job)
          ? finish(tLive('job.cancelled'))
          : finish(jobErrorText(job, 'graph.sozio.naeheError'), true)),
        onNotFound: () => finish(tLive('graph.sozio.naeheError'), true),
      });
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      finish(tFetchError(e), true);
    }
  },
};
