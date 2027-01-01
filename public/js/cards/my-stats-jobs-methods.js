// Kachel «KI-Jobs» in «Meine Statistik» (partials/my-stats-jobs.html): eigene
// Läufe je Job-Typ (Dauer, Tokens, Fehler) über alle Bücher oder ein gewähltes,
// Drill-Down auf die letzten Läufe eines Typs. Gespreadet in
// Alpine.data('myStatsCard'). Daten: GET /jobs/stats, GET /jobs/runs — beide
// filtern serverseitig auf die Läufe des angemeldeten Users.

import { fetchJson, localIsoDate } from '../utils.js';
import { sameData } from '../utils/same-data.js';

export const myStatsJobsState = () => ({
  // '' = alle Bücher, sonst Buch-ID als String.
  myJobsBookId: '',
  myJobStats: null,
  myJobStatsLoading: false,
  // Laden gescheitert: Meldung statt Leerzustand («noch keine Jobs»).
  myJobStatsFailed: false,
  myJobsExpandedType: null,
  // Läufe je Typ für den aktuellen Buchfilter (Cache bis zum Filterwechsel).
  myJobRuns: {},
  // Typ, dessen Läufe gerade laden (null = keiner) — ein Flag pro Typ, sonst
  // beendete das schnellere Laden einer früher geöffneten Zeile das Skeleton.
  myJobRunsLoading: null,
  // Typ, dessen Läufe nicht geladen werden konnten (nicht in `myJobRuns`
  // gemerkt — erneutes Aufklappen fragt wieder).
  myJobRunsFailed: null,
});

export const myStatsJobsMethods = {
  _myJobsQuery() {
    return this.myJobsBookId ? `book_id=${encodeURIComponent(this.myJobsBookId)}` : '';
  },

  /** `silent`: Tab-Rueckkehr — aufgeklappte Zeile und ihre Laeufe bleiben,
   *  gleiche Zahlen werden verworfen, ein Fehler aendert nichts. */
  async loadMyJobStats({ silent = false } = {}) {
    const filter = this.myJobsBookId;
    if (!silent) {
      this.myJobStatsLoading = true;
      this.myJobsExpandedType = null;
      this.myJobRuns = {};
      this.myJobRunsLoading = null;
      this.myJobStatsFailed = false;
      this.myJobRunsFailed = null;
    }
    try {
      const q = this._myJobsQuery();
      const rows = await fetchJson(`/jobs/stats${q ? '?' + q : ''}`);
      if (filter !== this.myJobsBookId) return;
      this.myJobStatsFailed = false;
      if (!silent || !sameData(rows, this.myJobStats)) this.myJobStats = rows;
    } catch (e) {
      console.error('[myStats] Job-Statistiken laden fehlgeschlagen:', e);
      if (filter === this.myJobsBookId && !silent) {
        this.myJobStats = null;
        this.myJobStatsFailed = true;
      }
    } finally {
      if (filter === this.myJobsBookId && !silent) this.myJobStatsLoading = false;
    }
  },

  // Geltung der Kachel: job_runs wird nach Frist gelöscht, «gesamt» wäre falsch.
  myJobsSinceLabel() {
    const first = (this.myJobStats || []).map(r => r.firstRun).filter(Boolean).sort()[0];
    if (!first) return this.myStatsScope('lifetime');
    return window.__app.t('mystats.scope.since', { date: this.myStatsDateLabel(localIsoDate(new Date(first))) });
  },

  _myJobsBookName(bookId) {
    return (Alpine.store('nav').books || []).find(b => String(b.id) === String(bookId))?.name || '';
  },

  // Zeilen der sortierbaren Tabelle. Der Server liefert `typeLabel` als
  // i18n-Key und die Zahlenspalten zusätzlich vorformatiert; sortiert wird nach
  // dem, was der User SIEHT (übersetztes Label) bzw. nach dem Rohwert.
  myJobStatsRows() {
    return (this.myJobStats || []).map(r => ({
      ...r,
      typeName:  window.__app.t(r.typeLabel),
      avgTokens: r.avgTokensIn != null ? (r.avgTokensIn || 0) + (r.avgTokensOut || 0) : null,
    }));
  },

  // Drill-Down: Typ-Zeile aufklappen → letzte 20 Läufe nachladen. Cache pro
  // Typ; erneutes Klicken schliesst nur.
  async toggleMyJobRuns(type) {
    if (this.myJobsExpandedType === type) {
      this.myJobsExpandedType = null;
      return;
    }
    this.myJobsExpandedType = type;
    if (!this.myJobRuns[type]) await this.loadMyJobRuns(type);
  },

  async loadMyJobRuns(type) {
    const filter = this.myJobsBookId;
    this.myJobRunsLoading = type;
    this.myJobRunsFailed = null;
    try {
      const q = this._myJobsQuery();
      const runs = await fetchJson(`/jobs/runs?type=${encodeURIComponent(type)}&limit=20${q ? '&' + q : ''}`);
      if (filter !== this.myJobsBookId) return;
      this.myJobRuns = { ...this.myJobRuns, [type]: runs };
    } catch (e) {
      console.error('[myStats] Job-Läufe laden fehlgeschlagen:', e);
      if (filter === this.myJobsBookId) this.myJobRunsFailed = type;
    } finally {
      if (this.myJobRunsLoading === type) this.myJobRunsLoading = null;
    }
  },
};
