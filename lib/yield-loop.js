'use strict';
// Lange Schleifen im Hauptprozess in kurze Stücke teilen (lib/CLAUDE.md «Server
// nie blockieren»): nach je SLICE_MS bekommen wartende Requests anderer User den
// Prozess. Gemessen wird Zeit, nicht Anzahl — ein Abschnitt kann 100 Zeichen oder
// 300 000 haben. Ein blosses `await` reicht nicht: es lässt nur Microtasks durch.

const SLICE_MS = 20;

// Pro Runde des Event-Loops kommt EIN Wartender weiter, der Reihe nach. Why: ein
// eigenes `setImmediate` je Aufrufer lässt alle in derselben Runde laufen — zehn
// Jobs zu je 20 ms hielten den Prozess dann doch 200 ms am Stück an (Nachtlauf).
const _waiting = [];
function _next() {
  const resolve = _waiting.shift();
  if (_waiting.length) setImmediate(_next);
  resolve();
}
function yieldToLoop() {
  return new Promise((resolve) => {
    _waiting.push(resolve);
    if (_waiting.length === 1) setImmediate(_next);
  });
}

/** `const pace = createPacer(); for (…) { await pace(); … }` */
function createPacer(sliceMs = SLICE_MS) {
  let until = performance.now() + sliceMs;
  return async function pace() {
    if (performance.now() < until) return;
    await yieldToLoop();
    until = performance.now() + sliceMs;
  };
}

/** `items.map(fn)` in Scheiben, für synchrone `fn` je Abschnitt (HTML → Text). */
async function mapPaced(items, fn) {
  const pace = createPacer();
  const out = [];
  for (const item of items) { await pace(); out.push(fn(item)); }
  return out;
}

/** Voneinander unabhängige Schreibschritte: `write(item)` je Eintrag, gebündelt in
 *  Transaktionen von höchstens SLICE_MS. Kein gemeinsames Rollback, und zwischen
 *  zwei Transaktionen schreiben andere — `write` prüft selbst, ob sein Ziel noch
 *  existiert. */
async function pacedWrites(db, items, write, { sliceMs = SLICE_MS } = {}) {
  let i = 0;
  const slice = db.transaction(() => {
    const until = performance.now() + sliceMs;
    do { write(items[i++]); } while (i < items.length && performance.now() < until);
  });
  while (i < items.length) {
    await yieldToLoop();
    slice();
  }
}

/** Ein Ablauf als Generator, der an jeder Pausenstelle `yield`t — einmal geschrieben,
 *  zweimal nutzbar: `runSteps` am Stück (Skript, Test), `runStepsPaced` im Server.
 *  Über ein `yield` hinweg bleibt weder eine Transaktion noch ein `iterate()` offen. */
function runSteps(steps) {
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
}
async function runStepsPaced(steps, sliceMs = SLICE_MS) {
  const pace = createPacer(sliceMs);
  let r = steps.next();
  while (!r.done) { await pace(); r = steps.next(); }
  return r.value;
}

module.exports = { createPacer, mapPaced, pacedWrites, runSteps, runStepsPaced, yieldToLoop, SLICE_MS };
