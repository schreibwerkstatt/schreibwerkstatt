'use strict';
// Satz-Slot: hoechstens EIN PDF-Satz gleichzeitig im Server-Prozess, geteilt vom
// PDF-Job (routes/jobs/pdf-export.js, Innenteil + Umschlag samt veraPDF/
// Ghostscript-Nachschritt) und dem Schnell-Export (GET /export/:scope/:id/pdf).
// Die Queue serialisiert nur bei `jobs.max_concurrent = 1`; ist der Wert hoeher
// oder kommt ein Schnell-Export dazu, liefen sonst mehrere Saetze parallel —
// jeder haelt Bilder, Schriften und das wachsende PDF im Speicher, und pdfkit
// setzt synchron. Wer wartet, kann per Signal abbrechen (Job-Abbruch bzw.
// Verbindungsabbruch des Clients).

const { abortError } = require('./http-util');

const RENDER_SLOTS = 1;
let _active = 0;
const _waiters = [];

function _acquire(signal) {
  if (signal?.aborted) return Promise.reject(abortError('job.cancelled'));
  if (_active < RENDER_SLOTS) { _active++; return Promise.resolve(); }
  return new Promise((resolve, reject) => {
    const waiter = { resolve, reject, signal, onAbort: null };
    if (signal) {
      waiter.onAbort = () => {
        const i = _waiters.indexOf(waiter);
        if (i >= 0) _waiters.splice(i, 1);
        reject(abortError('job.cancelled'));
      };
      signal.addEventListener('abort', waiter.onAbort, { once: true });
    }
    _waiters.push(waiter);
  });
}

function _release() {
  const next = _waiters.shift();
  if (next) {
    if (next.onAbort) next.signal.removeEventListener('abort', next.onAbort);
    next.resolve(); // Slot geht direkt weiter, Zaehler bleibt
    return;
  }
  _active = Math.max(0, _active - 1);
}

async function withRenderSlot(signal, fn) {
  await _acquire(signal);
  try { return await fn(); }
  finally { _release(); }
}

// Fuer Tests/Diagnose: belegte Slots + Wartende.
function renderSlotState() {
  return { active: _active, waiting: _waiters.length };
}

module.exports = { withRenderSlot, renderSlotState };
