'use strict';
// Orphan-Watchdog für Server-Prozesse, die von einem Runner oder Skript gestartet
// werden: stirbt der Starter per SIGKILL (z.B. OOM-Killer) oder ohne Cleanup,
// bekommt der Server kein Signal und bliebe sonst mit offenem Port und
// SQLite-DB-Handle unbegrenzt liegen.
//
// Zwei Erkennungswege, sobald aktiv:
//   1. process.ppid hat sich geändert (Reparenting auf PID 1 oder einen Subreaper):
//      erkennt den Tod des direkten Elternprozesses auch bei SIGKILL und ist nicht
//      anfällig für PID-Wiedervergabe. Der Server muss dafür direkt unter dem
//      Starter hängen (`exec` in Playwright-webServer-Kommandos, kein `sh` davor).
//   2. SW_PARENT_PID (falls gesetzt, > 1) ist nicht mehr lebendig (kill(pid, 0)
//      wirft ESRCH): deckt Zwischenschalen ab, die den Starter-Tod überleben.
//
// Beim Auslösen wird NICHT der lange Job-Drain aus lib/shutdown.js gefahren,
// sondern sofort geschlossen: der Starter ist tot, und ein neuer Lauf braucht Port
// und DB-Datei ohne Wartezeit. Winston-Logs bleiben deutsch.

const DEFAULT_INTERVAL_MS = 5000;

function isOn(v) { return v === '1' || v === 'true'; }
function isOff(v) { return v === '0' || v === 'false'; }

function shouldWatch(env = process.env, ppid = process.ppid) {
  if (!(ppid > 1)) return false; // von PID 1 (init/systemd im Container) gestartet
  if (env.INVOCATION_ID) return false; // systemd-Unit: gehört systemd, nicht einem Starter
  if (isOff(env.SW_PARENT_WATCHDOG)) return false;
  if (isOn(env.SW_PARENT_WATCHDOG)) return true;
  if (env.NODE_ENV === 'production') return false;
  const watchPid = Number(env.SW_PARENT_PID);
  if (Number.isInteger(watchPid) && watchPid > 1) return true;
  return String(env.LOCAL_DEV_MODE || '').toLowerCase() === 'true';
}

function defaultIsPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return Boolean(e) && e.code !== 'ESRCH'; // EPERM = existiert, fremder Benutzer
  }
}

function isOrphaned({ initialPpid, watchPid = 0, getPpid = () => process.ppid, isPidAlive = defaultIsPidAlive } = {}) {
  if (getPpid() !== initialPpid) return true;
  if (watchPid > 1 && !isPidAlive(watchPid)) return true;
  return false;
}

/** Einmal beim Server-Start aufrufen; liefert stop() (kein Watchdog → No-op).
 *  Der Timer ist unref(), damit er den Server nie selbst am Leben hält. */
function startParentWatchdog({
  server = null, db = null, exit = code => process.exit(code),
  env = process.env, getPpid = () => process.ppid, isPidAlive = defaultIsPidAlive,
  intervalMs = 0, logger = require('../logger'),
} = {}) {
  const initialPpid = getPpid();
  if (!shouldWatch(env, initialPpid)) return () => {};

  const watchPid = Number(env.SW_PARENT_PID) || 0;
  const ms = Math.max(20, Number(intervalMs) || Number(env.SW_PARENT_WATCHDOG_INTERVAL_MS) || DEFAULT_INTERVAL_MS);
  let stopped = false;

  const timer = setInterval(() => {
    if (stopped) return;
    let orphan = false;
    try {
      orphan = isOrphaned({ initialPpid, watchPid, getPpid, isPidAlive });
    } catch {
      return; // ein Lesefehler beim Prüfen darf keinen lebenden Server beenden
    }
    if (!orphan) return;
    stopped = true;
    clearInterval(timer);
    logger.warn(`Orphan-Watchdog: Starter-Prozess (PPID ${initialPpid}${watchPid > 1 ? `, SW_PARENT_PID ${watchPid}` : ''}) nicht mehr vorhanden – beende verwaisten Server sofort.`);
    if (server) {
      try { server.closeAllConnections?.(); } catch { /* Server bereits zu */ }
      try { server.close(); } catch { /* Server bereits zu */ }
    }
    if (db) {
      try { db.close(); } catch { /* DB bereits geschlossen */ }
    }
    exit(0);
  }, ms);
  timer.unref();

  return () => { stopped = true; clearInterval(timer); };
}

module.exports = { DEFAULT_INTERVAL_MS, shouldWatch, isOrphaned, startParentWatchdog };
