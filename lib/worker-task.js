'use strict';
// Schwere Rechenarbeit neben dem Server ausführen (lib/CLAUDE.md «Server nie
// blockieren»). Der Server ist EIN Prozess für alle: was hier läuft, hält keinen
// anderen User an, und ein Speicherüberlauf beendet nur den Worker.
//
//   const { buffer, meta } = await runTask('renderPdf', [args], { signal });
//
// Die Aufgaben stehen in ./worker-task/tasks.js (Name → Modul, Spur, Speicher);
// der Worker-Rahmen ist ./worker-task/entry.js. Regeln für eine neue Aufgabe:
//   - Argumente und Ergebnis sind Daten: keine Funktionen, kein Signal, kein `req`.
//     Buffer kommen als Buffer an.
//   - `pure: true` (keine DB, keine Settings): der Worker bleibt eine Weile warm.
//     Alle übrigen laufen in einem frischen Worker mit eigener DB-Verbindung und
//     sehen damit den aktuellen Stand. Schreiben in die DB bleibt im Hauptprozess.
//   - Logger-Zeilen kommen im Kontext des Aufrufers an (Job, User, Buch).
//   - Diagramme rendert weiter der Hauptprozess (ein Chromium, `callMain`).
//
// Unter `node --test` laufen die Aufgaben im selben Thread (Stubs, `:memory:`-DB);
// WORKER_TASKS=on erzwingt den Worker (tests/integration/worker-task.test.js).

const path = require('node:path');
const { Worker, isMainThread } = require('node:worker_threads');
const { abortError, abortReason } = require('./abort');
const { TASKS } = require('./worker-task/tasks');
const { reviveBuffers, reviveError } = require('./worker-task/wire');
const { als } = require('./log-context');

const ENTRY = path.join(__dirname, 'worker-task', 'entry.js');
// Gleichzeitige Worker je Spur: `job` wartet im Hintergrund, `view` hat einen User
// vor dem Bildschirm und wartet darum nie hinter einem Scan, `save` speichert einen
// Abschnitt und wartet nie hinter einem Import. Der Server hat 4 GB.
const LANES = { job: 2, view: 2, pure: 2, save: 2 };
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const DEFAULT_HEAP_MB = 1024;
const WARM_IDLE_MS = 60 * 1000;

const _active = { job: 0, view: 0, pure: 0, save: 0 };
const _waiting = { job: [], view: [], pure: [], save: [] };
const _warm = [];
let _seq = 0;

function _inline() {
  if (process.env.WORKER_TASKS === 'on') return false;
  return !isMainThread || process.env.WORKER_TASKS === 'off'
    || !!process.env.NODE_TEST_CONTEXT || process.env.DB_PATH === ':memory:';
}

function _acquire(lane, signal) {
  if (_active[lane] < LANES[lane]) { _active[lane]++; return Promise.resolve(); }
  return new Promise((resolve, reject) => {
    const w = { resolve };
    w.onAbort = () => {
      const i = _waiting[lane].indexOf(w);
      if (i >= 0) { _waiting[lane].splice(i, 1); reject(abortReason(signal)); }
    };
    signal?.addEventListener('abort', w.onAbort, { once: true });
    w.done = () => signal?.removeEventListener('abort', w.onAbort);
    _waiting[lane].push(w);
  });
}

function _release(lane) {
  const next = _waiting[lane].shift();
  if (next) { next.done(); next.resolve(); } else _active[lane]--;
}

function _spawn(heapMb) {
  return new Worker(ENTRY, { resourceLimits: { maxOldGenerationSizeMb: heapMb } });
}

function _takeWarm() {
  const slot = _warm.pop();
  if (!slot) return null;
  clearTimeout(slot.timer);
  slot.worker.off('exit', slot.onExit);
  slot.worker.ref();
  return slot.worker;
}

function _keepWarm(worker) {
  const slot = { worker };
  const drop = () => { const i = _warm.indexOf(slot); if (i >= 0) _warm.splice(i, 1); };
  slot.onExit = drop;
  slot.timer = setTimeout(() => { drop(); worker.terminate(); }, WARM_IDLE_MS);
  slot.timer.unref();
  worker.once('exit', drop);
  worker.unref();
  _warm.push(slot);
}

// Dienste des Hauptprozesses, die ein Worker rufen darf.
const MAIN_CALLS = {
  renderCachedDiagram: (...a) => require('./diagram-cache').renderCachedDiagram(...a),
};

async function _answer(worker, msg) {
  let reply;
  try { reply = { type: 'reply', id: msg.id, value: await MAIN_CALLS[msg.name](...msg.args) }; }
  catch (e) { reply = { type: 'reply', id: msg.id, error: String(e?.message || e) }; }
  try { worker.postMessage(reply); } catch { /* Worker schon beendet */ }
}

function _forwardLog(entry, store) {
  const logger = require('../logger');
  const write = () => logger.log(entry);
  if (store) als.run(store, write); else write();
}

function _run(name, args, def, { signal, timeoutMs, onProgress }) {
  const store = als.getStore();
  const worker = (def.pure && _takeWarm()) || _spawn(def.heapMb || DEFAULT_HEAP_MB);
  const id = ++_seq;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value, keep) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      worker.removeAllListeners('message');
      worker.removeAllListeners('exit');
      worker.removeAllListeners('error');
      if (keep && def.pure) {
        worker.on('error', () => {});
        _keepWarm(worker);
      } else {
        worker.on('error', () => {});
        worker.terminate();
      }
      fn(value);
    };
    const onAbort = () => finish(reject, abortReason(signal));
    const timer = setTimeout(() => {
      const e = new Error(`Aufgabe «${name}» nach ${Math.round(timeoutMs / 1000)} s abgebrochen`);
      e.code = 'WORKER_TIMEOUT';
      finish(reject, e);
    }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.on('message', (msg) => {
      if (msg.type === 'log') return _forwardLog(msg.entry, store);
      if (msg.type === 'call') return void _answer(worker, msg);
      if (msg.id !== id) return;
      if (msg.type === 'progress') return onProgress?.(msg.value);
      if (msg.type === 'error') return finish(reject, reviveError(msg.error), true);
      if (msg.type === 'result') return finish(resolve, reviveBuffers(msg.value), true);
    });
    worker.on('error', (e) => finish(reject, e));
    worker.on('exit', (code) => finish(reject, Object.assign(new Error(`Aufgabe «${name}»: Worker beendet (Code ${code})`), { code: 'WORKER_EXIT' })));
    try { worker.postMessage({ type: 'run', id, name, args }); }
    catch (e) { finish(reject, e); }
  });
}

/** Aufgabe `name` mit `args` ausführen. `signal` bricht Warten und Rechnen ab. */
async function runTask(name, args = [], { signal = null, timeoutMs = DEFAULT_TIMEOUT_MS, onProgress = null } = {}) {
  const def = TASKS[name];
  if (!def) throw new Error(`Unbekannte Aufgabe: ${name}`);
  if (signal?.aborted) throw abortReason(signal);
  if (_inline()) return def.run(...args, { signal, onProgress: onProgress || (() => {}) });
  const lane = def.lane || (def.pure ? 'pure' : 'job');
  await _acquire(lane, signal);
  try { return await _run(name, args, def, { signal, timeoutMs, onProgress }); }
  finally { _release(lane); }
}

/** Belegung je Spur, für Tests und Diagnose. */
function taskState() {
  return { active: { ..._active }, waiting: Object.fromEntries(Object.entries(_waiting).map(([k, v]) => [k, v.length])), warm: _warm.length };
}

module.exports = { runTask, taskState, abortError };
