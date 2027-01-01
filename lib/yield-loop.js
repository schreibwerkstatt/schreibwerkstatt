'use strict';
// Lange Schleifen im Hauptprozess in kurze Stücke teilen (lib/CLAUDE.md «Server
// nie blockieren»): nach je SLICE_MS bekommen wartende Requests anderer User den
// Prozess. Gemessen wird Zeit, nicht Anzahl — ein Abschnitt kann 100 Zeichen oder
// 300 000 haben. Ein blosses `await` reicht nicht: es lässt nur Microtasks durch.

const { setImmediate: yieldToLoop } = require('timers/promises');

const SLICE_MS = 20;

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

module.exports = { createPacer, mapPaced, pacedWrites, yieldToLoop, SLICE_MS };
