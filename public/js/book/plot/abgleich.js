// Plot-Werkstatt, «Plan gegen Text»: startet den Job plot-abgleich und zeigt, was der
// Text anders erzählt als der Plan. Die Prüfungen hängen als `abgleich` an den Beats
// (GET /plot) — hier wird nur gefiltert, sortiert und «so gewollt» umgeschaltet.
// Beobachtungen, keine Fehler: die Liste kennt darum keine Schweregrade.

import { fetchJson, escHtml } from '../../utils.js';
import { startPoll, runningJobStatus, isCancelledJob } from '../../cards/job-helpers.js';
import { isSelectedBook } from '../../cards/book-guard.js';
import { jobErrorText } from '../../i18n.js';

const RANG = { abweichung: 0, angedeutet: 1, nicht_gefunden: 2 };

export function abgleichState() {
  return {
    abgleichLoading: false,
    abgleichStatus: '',
    abgleichProgress: 0,
    abgleichShowGewollt: false,
    _abgleichJobId: null,
    _abgleichPollTimer: null,
  };
}

const imText = (a) => a.ergebnis === 'passt' || a.ergebnis === 'abweichung';

/** Pure: Beats → Befundliste und Zähler. `offen` = noch nie verglichen oder veraltet.
 *  Geplante Beats laufen getrennt: `schonImText` ist ein Angebot, kein Befund.
 *  `ohnePlan` = im Buch, aber ohne Beschreibung: dort gibt es nichts zu vergleichen. */
export function computeAbgleich(beats) {
  const alle = (beats || []).filter(b => b.status === 'im_buch' && !b.verworfen);
  const geplant = (beats || []).filter(b => b.status === 'geplant' && !b.verworfen);
  const geprueft = alle.filter(b => b.abgleich);
  const befunde = geprueft.filter(b => b.abgleich.ergebnis !== 'passt')
    .sort((a, b) => RANG[a.abgleich.ergebnis] - RANG[b.abgleich.ergebnis]);
  return {
    alle, geprueft: geprueft.length,
    passt: geprueft.length - befunde.length,
    offen: alle.filter(b => !b.abgleich || b.abgleich.veraltet).length,
    befunde: befunde.filter(b => !b.abgleich.gewollt),
    gewollt: befunde.filter(b => b.abgleich.gewollt),
    geplant,
    geplantOffen: geplant.filter(b => !b.abgleich || b.abgleich.veraltet).length,
    schonImText: geplant.filter(b => b.abgleich && !b.abgleich.veraltet && imText(b.abgleich)),
    ohnePlan: alle.filter(b => !String(b.beschreibung || '').trim()),
  };
}

export const abgleichMethods = {
  _abgleich() { return this._memo('abgleich', [this.beats], () => computeAbgleich(this.beats)); },
  abgleichBeats() { return this._abgleich().alle; },
  abgleichInfo() { return this._abgleich(); },
  abgleichRows() {
    const a = this._abgleich();
    return [...a.schonImText, ...a.befunde, ...(this.abgleichShowGewollt ? a.gewollt : [])];
  },

  // Der eine Satz zum Ergebnis: die Abweichung der KI, sonst ein fester Satz je Ergebnis.
  abgleichHinweis(beat) {
    const a = beat?.abgleich;
    if (!a) return '';
    const app = window.__app;
    if (a.satz) return a.satz;
    return app.t((a.ergebnis === 'passt' || a.ergebnis === 'abweichung' ? 'plot.abgleich.state.' : 'plot.abgleich.satz.') + a.ergebnis);
  },

  // «Als Idee festhalten» (book/idee-capture.js): am Abschnitt, in dem der Beat steht.
  abgleichIdeeSpec(beat) {
    const a = beat?.abgleich;
    return {
      kind: 'plot_abgleich',
      text: [`${beat?.titel || ''}: ${this.abgleichHinweis(beat)}`, a?.zitat ? `«${a.zitat}»` : ''].filter(Boolean).join('\n'),
      pageId: a?.page_id ?? null,
    };
  },

  // `geplant`: statt der Beats «im Buch» die geplanten im Text suchen (eigener Lauf).
  async confirmRunAbgleich({ geplant = false } = {}) {
    const app = window.__app;
    const a = this._abgleich();
    const offen = geplant ? a.geplantOffen : a.offen;
    if (this.abgleichLoading || !(geplant ? a.geplant : a.alle).length) return;
    const message = offen ? app.tn(geplant ? 'plot.abgleich.geplant.confirm' : 'plot.abgleich.confirm', offen)
      : app.t('plot.abgleich.confirmNone');
    if (!await app.appConfirm({ message, confirmLabel: app.t('plot.abgleich.confirmStart') })) return;
    return this.runAbgleich({ geplant });
  },

  async runAbgleich({ geplant = false } = {}) {
    const app = window.__app;
    if (this.abgleichLoading) return;
    const bookId = Alpine.store('nav').selectedBookId;
    this.setPlotView('checks'); // Fortschritt und Liste stehen dort
    this.abgleichLoading = true;
    this.abgleichStatus = '';
    this.abgleichProgress = 0;
    this.errorMessage = '';
    const ende = () => { this.abgleichLoading = false; this.abgleichStatus = ''; this._abgleichJobId = null; };
    try {
      const resp = await fetchJson('/jobs/plot-abgleich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: bookId, geplant }),
      });
      if (!isSelectedBook(bookId)) return;
      this._abgleichJobId = resp.jobId;
      startPoll(this, {
        timerProp: '_abgleichPollTimer',
        jobId: resp.jobId,
        progressProp: 'abgleichProgress',
        onProgress: (job) => {
          this.abgleichStatus = runningJobStatus(app.t.bind(app),
            job.statusText, job.tokensIn, job.tokensOut, job.maxTokensOut,
            job.progress, job.tokensPerSec, job.statusParams);
        },
        onDone: () => {
          ende();
          this.checksOpen.abgleich = true;
          return this.loadBoard({ silent: true }); // wartet selbst auf Drag und laufende Mutation
        },
        onError: (job) => {
          ende();
          // Was vor dem Abbruch fertig war, ist gespeichert.
          this.loadBoard({ silent: true });
          if (isCancelledJob(job)) { this.abgleichProgress = 0; this.abgleichStatus = escHtml(app.t('job.cancelled')); return; }
          this.errorMessage = jobErrorText(job, 'plot.error.abgleich');
        },
        onNotFound: ende,
      });
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      ende();
      this.errorMessage = app.t('plot.error.abgleich');
    }
  },

  async cancelAbgleich() {
    const id = this._abgleichJobId;
    if (id) await window.__app.cancelJob(id);
    this._clearAbgleichJob();
    this.loadBoard({ silent: true });
  },

  _clearAbgleichJob() {
    if (this._abgleichPollTimer) { clearInterval(this._abgleichPollTimer); this._abgleichPollTimer = null; }
    this.abgleichLoading = false;
    this.abgleichStatus = '';
    this.abgleichProgress = 0;
    this._abgleichJobId = null;
  },

  // «So gewollt» an/aus. Der Board-Zustand wird aus der Antwort nachgezogen: gewollt
  // zählt am Badge wie «passt» (db/plot/abgleich.js#mergeAbgleich).
  async setAbgleichGewollt(beat, gewollt) {
    if (!beat?.abgleich) return;
    const m = this._beginMutation();
    if (!m) return;
    try {
      await fetchJson(`/plot/beats/${beat.id}/abgleich`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gewollt }),
      });
      if (!m.ok()) return;
      this.beats = this.beats.map(b => {
        if (b.id !== beat.id || !b.abgleich) return b;
        const geprueft = b.abgleich.veraltet ? b.occ_geprueft : (gewollt ? 'passt' : b.abgleich.ergebnis);
        return { ...b, abgleich: { ...b.abgleich, gewollt }, occ_geprueft: geprueft };
      });
      this._memos = {};
      if (!this._abgleich().gewollt.length) this.abgleichShowGewollt = false;
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e);
    } finally { m.end(); }
  },
};
