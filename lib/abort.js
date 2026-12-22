'use strict';
// Abbruch-Fehler — einziger Ort dafür im Server-Code.
//
// Ein Abbruch ist kein Fehler (failJob setzt `cancelled`), erkannt wird er überall
// am Namen `AbortError` — so wie fetch ihn selbst wirft. Darum bauen alle Pfade
// ihn hier statt mit eigenem `new Error(...); e.name = 'AbortError'` oder
// `new DOMException('Aborted', 'AbortError')`.
//
// Konsumenten: lib/http-util.js (Timeout, Sleep), KI-Drosselung (lib/ai/shared.js),
// PDF-Render, Quellen-/URL-Abruf, Lern-Läufe, Job-Schleifen unter routes/jobs/.

/** AbortError mit optionaler Meldung und Ursache. */
function abortError(msg = 'aborted', cause) {
  const e = new Error(msg);
  e.name = 'AbortError';
  if (cause !== undefined) e.cause = cause;
  return e;
}

/** `e` selbst, wenn es schon ein AbortError ist, sonst ein AbortError mit `e` als Ursache. */
function asAbortError(e, msg) {
  return e?.name === 'AbortError' ? e : abortError(msg, e);
}

/** Abbruch-Grund eines Signals: `signal.reason`, wenn das ein Error ist (Default von
 *  `abort()` ist eine DOMException 'AbortError', ein Timeout trägt seinen `code`),
 *  sonst ein AbortError. */
function abortReason(signal, msg) {
  const r = signal?.reason;
  return r instanceof Error ? r : abortError(msg);
}

/** Wirft einen AbortError, sobald `signal` abgebrochen ist. */
function throwIfAborted(signal, msg) {
  if (signal?.aborted) throw abortError(msg);
}

module.exports = { abortError, asAbortError, abortReason, throwIfAborted };
