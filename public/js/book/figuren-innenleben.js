// Innenleben in der Figuren-Karte: Muster unter Druck, Wissensstand und Sichten auf
// andere Figuren aus GET /figures/:id/innenleben, dazu der Start des Jobs
// `figur-innenleben`. Gespreadet in cards/figuren-card.js.

import { sameData } from '../utils/same-data.js';
import { fetchJson, sendJson } from '../utils.js';
import { tFetchError, jobErrorText, tLive } from '../i18n.js';
import { startPoll } from '../cards/job-helpers.js';
import { isSelectedBook } from '../cards/book-guard.js';

// Wie der Job (routes/jobs/figur-innenleben.js): Randfiguren werden nicht ausgewertet.
const TYPEN = new Set(['hauptfigur', 'antagonist', 'mentor', 'nebenfigur']);

export function figurenInnenlebenState() {
  return {
    figurInnenlebenData: null, // { figuren: { [fig_id]: { muster, wissen, sichten } }, scan }; null = nicht geladen
    figurInnenlebenLoading: false,
    figurInnenlebenProgress: 0,
    figurInnenlebenStatus: '',
    _figurInnenlebenPollTimer: null,
    _figurInnenlebenJobId: null,
  };
}

export const figurenInnenlebenMethods = {
  async loadFigurenInnenleben() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId) { this.figurInnenlebenData = null; return; }
    try {
      const data = await fetchJson(`/figures/${encodeURIComponent(bookId)}/innenleben`);
      if (isSelectedBook(bookId) && !sameData(this.figurInnenlebenData, data)) this.figurInnenlebenData = data;
    } catch { /* bisheriger Stand bleibt; den Buchwechsel leert der Karten-Reset */ }
  },

  _resetFigurInnenleben({ keepJob = false } = {}) {
    if (keepJob && this.figurInnenlebenLoading) { this.figurInnenlebenData = null; return; }
    if (this._figurInnenlebenPollTimer) clearInterval(this._figurInnenlebenPollTimer);
    Object.assign(this, figurenInnenlebenState());
  },

  figurInnenleben(f) {
    return this.figurInnenlebenData?.figuren?.[f?.id] || null;
  },

  figurInnenlebenZeigen(f) {
    return TYPEN.has(f?.typ) && this.figurInnenlebenData != null;
  },

  /** Muster und Wissen als eine Liste mit Schlüssel (x-for). */
  figurInnenlebenFakten(f, gruppe) {
    return (this.figurInnenleben(f)?.[gruppe] || []).map((x, i) => ({ ...x, key: `${gruppe}:${i}` }));
  },

  figurInnenlebenNaehe(n) {
    return n == null ? '' : tLive(`figuren.innenleben.naehe.${n < 0 ? 'm' : 'p'}${Math.abs(n)}`);
  },

  async runFigurInnenleben() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || this.figurInnenlebenLoading) return;
    const ok = await window.__app.appConfirm({ message: tLive('figuren.innenleben.confirm') });
    if (!ok || !isSelectedBook(bookId) || this.figurInnenlebenLoading) return;
    const finish = (status) => {
      this.figurInnenlebenLoading = false;
      this.figurInnenlebenProgress = 0;
      this.figurInnenlebenStatus = status;
    };
    this.figurInnenlebenLoading = true;
    this.figurInnenlebenStatus = tLive('job.phase.figurInnenlebenCollect');
    try {
      const j = await sendJson('/jobs/figur-innenleben', 'POST', { book_id: bookId });
      if (!j?.jobId) throw new Error(tLive('figuren.innenleben.fehler'));
      if (!isSelectedBook(bookId)) return;
      this._figurInnenlebenJobId = j.jobId;
      startPoll(this, {
        timerProp: '_figurInnenlebenPollTimer',
        jobId: j.jobId,
        progressProp: 'figurInnenlebenProgress',
        intervalMs: 2000,
        onDone: async (job) => {
          finish(tLive('figuren.innenleben.fertig', { fakten: job?.result?.fakten ?? 0, sichten: job?.result?.sichten ?? 0 }));
          await this.loadFigurenInnenleben();
        },
        onError: (job) => finish(jobErrorText(job, 'figuren.innenleben.fehler')),
        onNotFound: () => finish(tLive('figuren.innenleben.fehler')),
      });
    } catch (e) {
      if (isSelectedBook(bookId)) finish(tFetchError(e));
    }
  },
};
