'use strict';
// Zeitmessung je Pipeline-Segment fürs Job-Log.

/** Misst Wall-Clock pro Pipeline-Segment. `mark(label)` loggt die Dauer seit dem
 *  letzten Mark sofort (Live-Fortschritt + Lokalisierung, falls ein Job in einer
 *  Phase hängt) und sammelt sie für `summary()` (eine konsolidierte Zeile am
 *  Job-Ende). Date.now() konsistent mit _jobDurationFmt; Sekunden-Auflösung reicht
 *  für die mehrsekündigen Phasen. Parallel laufende Phasen (P2+P3) erscheinen
 *  als ein Segment mit ihrer gemeinsamen Wall-Clock-Dauer. */
function makePhaseTimer(log) {
  const segments = [];
  let last = Date.now();
  return {
    mark(label) {
      const now = Date.now();
      const secs = (now - last) / 1000;
      last = now;
      segments.push(`${label}=${secs.toFixed(1)}s`);
      log.info(`Phase «${label}» – ${secs.toFixed(1)}s`);
    },
    summary() { return segments.join(' '); },
  };
}

module.exports = {
  makePhaseTimer,
};
