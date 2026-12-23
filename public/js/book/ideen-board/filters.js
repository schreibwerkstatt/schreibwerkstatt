// Filter-Ableitungen des Ideen-Boards: der Filter-Satz, den Raster, Liste und
// revealIdee teilen (model.js#makeIdeeFilter), und die Zahlen der drei
// Prüf-Chips («Scheint eingelöst», «Potenziell veraltet», «Überfällig»).
// Gespreadet in ideenBoardActions (actions.js); `this` = die ideenBoardCard-Instanz.

import { localIsoDate } from '../../utils.js';
import { isOpenIdee, isIdeeOverdue } from '../ideen-shared.js';

export const ideenBoardFilters = {
  // Der Filter-Satz, den Raster, Liste und revealIdee teilen (model.js#makeIdeeFilter),
  // samt seinen Memo-Deps — EINE Stelle, damit ein neuer Filter nicht in einer
  // der drei fehlt. `today` gehört dazu: um Mitternacht kippt «überfällig».
  _filterArgs() {
    return {
      laneOrder: this.laneOrder,
      filterChapterId: this.filterChapterId,
      showErledigt: this.showErledigt,
      showVerworfen: this.showVerworfen,
      query: this.query,
      onlyHints: this.onlyHints,
      onlyStale: this.onlyStale,
      isStale: (i) => this.isOutdatedIdee(i),
      onlyOverdue: this.onlyOverdue,
      today: this.todayIso(),
    };
  },
  _filterDeps() {
    return [this.ideen, this.laneOrder, this.filterChapterId, this.showErledigt, this.showVerworfen, this.query, this.onlyHints,
      this.onlyStale, this.rewrittenIds, this.onlyOverdue, this.todayIso()];
  },
  // Heute in der App-Zeitzone (Fälligkeit ist ein Kalendertag, kein Zeitpunkt).
  todayIso() { return localIsoDate(); },
  // Offene Ideen mit Hinweis des Auto-Erledigt-Checks — Zahl am Filter-Chip
  // «Scheint eingelöst». Über den ganzen Bestand, nicht die gefilterte Sicht.
  hintCount() {
    return this._memo('hintCount', [this.ideen],
      () => (this.ideen || []).filter(i => i.check_hint && isOpenIdee(i)).length);
  },
  // Der Chip bleibt stehen, solange er an ist — auch wenn das letzte Abhaken
  // den Vorrat geleert hat, sonst liesse er sich nicht mehr ausschalten.
  toggleOnlyHints() { this.onlyHints = !this.onlyHints; },
  // Offene Ideen, die liegengeblieben sind oder deren Abschnitt seither stark
  // umgeschrieben wurde — Zahl am Filter-Chip «Potenziell veraltet». Ganzer
  // Bestand wie hintCount; gleiche Bleibe-Regel für den Chip.
  staleCount() {
    return this._memo('staleCount', [this.ideen, this.rewrittenIds],
      () => (this.ideen || []).filter(i => this.isOutdatedIdee(i)).length);
  },
  toggleOnlyStale() { this.onlyStale = !this.onlyStale; },
  // Offene Ideen mit Fälligkeit vor heute — Zahl am Filter-Chip «Überfällig».
  // Ganzer Bestand, gleiche Bleibe-Regel wie die beiden Chips davor.
  overdueCount() {
    const today = this.todayIso();
    return this._memo('overdueCount', [this.ideen, today],
      () => (this.ideen || []).filter(i => isIdeeOverdue(i, today)).length);
  },
  toggleOnlyOverdue() { this.onlyOverdue = !this.onlyOverdue; },
};
