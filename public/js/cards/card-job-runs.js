// KI-Läufe einer Karte: Poller und Laufanzeige leben und enden zusammen. Teil von
// setupCardLifecycle (`jobRuns`), eigene Verdrahtung je Karte ist nicht nötig.
//
// **Why:** räumt nur der Poller, bleibt «läuft …» samt gesperrtem Startknopf für
// immer stehen; räumt nur die Anzeige, schreibt der Poller sein Ergebnis in eine
// Karte, die davon nichts weiss.
//
// Spec je Lauf:
//   type    Job-Typ in der Warteschlange
//   timer   Feld des Poller-Handles (startPoll `timerProp`)
//   idle    Felder der Laufanzeige in Ruhe, z. B. { xRunning: false, xProgress: 0 }
//   scope   'book' (Default) | 'user': ein Lauf des Users überlebt den Buchwechsel
//   attach  (job) => …: laufenden Job übernehmen (Anzeige setzen, Poller starten).
//           Ohne `attach` hängt sich nichts wieder an.

import { isJobFinished } from './job-helpers.js';

/** Laufender oder wartender Job dieses Typs aus der Warteschlange, sonst null. */
export function queuedJob(type, bookId, match = null) {
  const items = globalThis.Alpine?.store?.('jobs')?.jobQueueItems;
  if (!Array.isArray(items)) return null;
  return items.find((j) => j.type === type && !isJobFinished(j.id)
    && (j.status == null || j.status === 'queued' || j.status === 'running')
    && (bookId === null || String(j.bookId) === String(bookId))
    && (!match || match(j))) || null;
}

export function createJobRuns(ctx, specs = [], isOpen = () => true) {
  const queued = (run) => {
    if (run.scope === 'user') return queuedJob(run.type, null);
    const bookId = globalThis.Alpine?.store?.('nav')?.selectedBookId;
    return bookId ? queuedJob(run.type, bookId) : null;
  };
  const stop = (run) => { if (ctx[run.timer]) { clearInterval(ctx[run.timer]); ctx[run.timer] = null; } };
  // Läuft er noch? Poller, oder die Startanfrage ist unterwegs (Lauf-Flag steht).
  const running = (run) => !!ctx[run.timer]
    || Object.entries(run.idle).some(([k, v]) => v === false && ctx[k] === true);
  const attach = () => {
    if (!isOpen()) return;
    for (const run of specs) {
      // Auch nicht, solange die eigene Startanfrage unterwegs ist: die Warteschlange
      // meldet den Job oft vor der Antwort, der Start hängt seinen Poller selbst an.
      if (!run.attach || running(run)) continue;
      const job = queued(run);
      if (job) run.attach(job);
    }
  };
  // Die Warteschlange kommt nach dem Öffnen (Neuladen) oder aus einem anderen Tab.
  for (const run of specs) if (run.attach) ctx.$watch(() => (isOpen() ? queued(run)?.id : null), (id) => { if (id) attach(); });
  return {
    keys: specs.flatMap((r) => Object.keys(r.idle)),
    attach,
    // Startseite: ein laufender Lauf behält seine Anzeige, eine Restmeldung
    // («Abgebrochen») verschwindet.
    settle() { for (const run of specs) if (!running(run)) Object.assign(ctx, run.idle); },
    leaveBook() {
      for (const run of specs) {
        if (run.scope === 'user') continue;
        stop(run);
        Object.assign(ctx, run.idle);
      }
    },
    destroy() { specs.forEach(stop); },
  };
}
