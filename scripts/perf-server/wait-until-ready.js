'use strict';
const { setTimeout: sleep } = require('timers/promises');

/** Wartet, bis der Server auf `/ping` antwortet. Scheitert der Start, ist der Prozess
 *  danach beendet: er hielte sonst Port und DB-Kopie. */
async function waitUntilReady(child, port, { timeoutMs = 60_000 } = {}) {
  for (const end = Date.now() + timeoutMs; Date.now() < end; await sleep(100)) {
    if (child.exitCode != null || child.signalCode) throw new Error(`Server beendete sich beim Start (${child.signalCode || `Code ${child.exitCode}`})`);
    try {
      const signal = AbortSignal.timeout(Math.max(1, end - Date.now()));
      if ((await fetch(`http://127.0.0.1:${port}/ping`, { signal })).ok) return;
    } catch { /* noch nicht bereit */ }
  }
  child.kill('SIGKILL');
  throw new Error(`Server startete nicht innerhalb ${Math.round(timeoutMs / 1000)} s`);
}

module.exports = { waitUntilReady };
