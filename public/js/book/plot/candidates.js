// Plot-Werkstatt: «Wahrscheinlichste Stellen» im Popover des roten Badges. Ein Beat
// ohne Beleg bekommt beim Öffnen eine Live-Suche (GET /plot/beats/:id/candidates),
// damit der Autor nachsehen kann, statt selbst zu suchen. Kein Beleg: die Liste
// ändert weder Badge noch Zähler und lebt nur, solange das Popover offen ist.

import { fetchJson } from '../../utils.js';

export function candidatesState() {
  return {
    beatCandidates: [],
    // '' | 'loading' | 'done' | 'off' (keine semantische Suche) | 'error'
    beatCandidatesStatus: '',
    _beatCandidatesCtl: null,
  };
}

const HINT = {
  loading: 'plot.anchor.candidates.loading',
  off: 'plot.anchor.candidates.off',
  error: 'plot.anchor.candidates.error',
};

export const candidatesMethods = {
  async loadBeatCandidates(beat) {
    this.resetBeatCandidates();
    const ctl = new AbortController();
    this._beatCandidatesCtl = ctl;
    this.beatCandidatesStatus = 'loading';
    try {
      const r = await fetchJson(`/plot/beats/${beat.id}/candidates`, { signal: ctl.signal });
      if (ctl.signal.aborted) return;
      this.beatCandidates = r.candidates || [];
      this.beatCandidatesStatus = r.available ? 'done' : 'off';
    } catch {
      if (ctl.signal.aborted) return;
      this.beatCandidatesStatus = 'error';
    }
    // Inhalt gewachsen → Lage neu messen, dann den Fokus auf die erste Stelle.
    this.$nextTick(() => {
      if (ctl.signal.aborted) return;
      this.refineBeatOccPopover();
      if (this.$refs.occPopover) this.plotMenuFocusFirst(this.$refs.occPopover);
    });
  },

  resetBeatCandidates() {
    this._beatCandidatesCtl?.abort();
    this._beatCandidatesCtl = null;
    this.beatCandidates = [];
    this.beatCandidatesStatus = '';
  },

  beatCandidatesHint() {
    const key = HINT[this.beatCandidatesStatus]
      || (this.beatCandidates.length ? 'plot.anchor.candidates.hint' : 'plot.anchor.candidates.none');
    return window.__app.t(key);
  },
};
