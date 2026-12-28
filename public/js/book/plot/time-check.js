// Plot-Werkstatt: Zeit-Messung (deterministisch, kein KI-Lauf). Der Server
// stellt datierte Beats gegen Geburtsjahre, Buchspanne und Board-Reihenfolge
// (GET /plot/time-check, pure Logik in lib/plot-time-consistency.js). Kein Job,
// kein Polling, keine Kosten — die Befunde kommen mit jedem Board-Load mit und
// werden nach jeder Beat-Mutation frisch geholt.
//
// Der Befund-Text lebt in den Locales (plot.check.<code>), nicht im Payload:
// der Server liefert `code` + `params`, der Betrachter bestimmt die Sprache.

import { fetchJson } from '../../utils.js';
import { befundSeverityClass } from '../../utils/befund-severity.js';
import { loadToken } from '../../cards/book-guard.js';

export const timeCheckMethods = {
  // Jede Beat-Mutation löst eine Messung aus; zwei kurz hintereinander dürfen
  // sich nicht überholen (Sequenz-Token wie loadBoard) — sonst gewänne die
  // langsamere, ältere Antwort mit Befunden zum vorigen Stand.
  async loadTimeChecks() {
    const bookId = Alpine.store('nav').selectedBookId;
    const isCurrent = loadToken(this, '_timeCheckSeq', bookId);
    if (!bookId) { this.timeChecks = []; return; }
    // Zeitvorschläge hängen an denselben Auslösern (Zeit, Verworfen, Board-Load).
    this.loadZeitVorschlaege?.();
    try {
      const data = await fetchJson(`/plot/time-check?book_id=${bookId}`);
      if (!isCurrent()) return;
      this.timeChecks = Array.isArray(data.befunde) ? data.befunde : [];
    } catch (e) {
      if (!isCurrent()) return;
      // Non-fatal: die Messung ist eine Zusatzsicht, kein Board-Blocker.
      this.timeChecks = [];
    }
  },

  // Reiter «Prüfen»: offene Befunde am Reiter. Zeitvorschläge zählen nicht mit (Angebote,
  // keine Befunde), KI-Konflikte auch nicht (Stand eines Laufs, nicht des Boards).
  plotCheckCount() { return this.timeChecks.length + this.abgleichInfo().befunde.length; },

  plotChecksEmpty() {
    return !this.threads.length && !this.timeChecks.length && !this.zeitReviewList().length && !this.figureCoverageRelevant()
      && !this.abgleichInfo().geprueft && !this.abgleichInfo().geplant.length && !this.abgleichInfo().ohnePlan.length && !this.abgleichLoading
      && !this.consistencyResult && !this.consistencyLoading && !this.consistencyRuns.length;
  },

  timeCheckText(f) {
    return window.__app.t('plot.check.' + f.code, f.params || {}) || f.code;
  },

  // `schwach` heisst hier „leichter Befund". Die geteilte Palette kodiert unter
  // `severity-tag--schwach` aber Beleg-STÄRKE (schwach = rot) — darum über die
  // gemeinsame Befund-Zuordnung (utils/befund-severity.js) abbilden.
  timeCheckSeverityClass(f) {
    return befundSeverityClass(f && f.schwere);
  },
};
