// Wiederholung einer gescheiterten Pruefung, ohne dass getippt wird — sonst
// bliebe die Plakette nach einem kurzen LT-Ausfall (Neustart, Netz) auf
// «Fehler» stehen, bis der User den Text aendert.

const RETRY_DELAYS_MS = [3000, 10000, 30000, 60000];

// 4xx ausser 408/429 kommt bei unveraendertem Zustand wieder (401 meldet der
// fetch-Wrapper als abgelaufene Sitzung); Netzfehler und 5xx gehen vorbei.
// Fehler ohne `lt_http_<status>` (Netz, eigene checkText-Deps nativer Clients)
// gelten als voruebergehend.
export function isRetryable(err) {
  const m = /^lt_http_(\d+)$/.exec(err?.message || '');
  if (!m) return true;
  const st = Number(m[1]);
  return st >= 500 || st === 408 || st === 429;
}

export function createRetry(run, delays = RETRY_DELAYS_MS) {
  let timer = null;
  let count = 0;
  function cancel() {
    if (timer) { clearTimeout(timer); timer = null; }
  }
  return {
    // Nach einem Fehler: naechster Versuch mit wachsendem Abstand.
    schedule(err) {
      cancel();
      if (!isRetryable(err)) return;
      const ms = delays[Math.min(count, delays.length - 1)];
      count++;
      timer = setTimeout(() => { timer = null; run(); }, ms);
    },
    cancel,
    // Nach einer Antwort: der naechste Fehler beginnt wieder beim kurzen Abstand.
    reset() { count = 0; },
  };
}
