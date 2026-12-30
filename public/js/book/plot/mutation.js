// Plot-Werkstatt: Mutations-Guard (ein Ort für alle schreibenden Pfade) und
// Fehlertext aus dem `error_code` der Server-Antwort.
//
// Jede Board-Mutation läuft gleich: vorher prüfen, ob gerade etwas anderes
// schreibt (eigene Mutation, Undo/Redo im Flug), dann `busy` setzen, nach jedem
// `await` prüfen, ob die Antwort noch zu diesem Board gehört. Gehört sie nicht
// mehr dazu (Buchwechsel, Reset, Reload mit geleerter Historie), wird sie
// verworfen: kein Beat ins neue Buch, kein Undo-Record in dessen Historie.
//
//   const m = this._beginMutation();
//   if (!m) return;
//   try {
//     const row = await fetchJson(…);
//     if (!m.ok()) return;
//     … Board + Historie nachziehen …
//   } catch (e) { if (m.ok()) this.errorMessage = this._plotErrorText(e); }
//   finally { m.end(); }
//
// Wer `busy` nicht selbst besitzt (Undo/Redo-Applier: der Kern setzt `busy`
// über `_historySetBusy`; Plot-Chat-Übernahme: proposal-status.js), nimmt
// `_mutationScope()` — nur die Gültigkeitsprüfung, ohne `busy`.
//
// Gültig heisst: dasselbe Buch und dieselbe Historien-Epoche wie beim Start.
// Die Epoche zählt jedes `_clearHistory` (resetPlot, Board-Reload, Akt-/Strang-
// Löschen); eine Antwort, die über einen solchen Schnitt hinweg ankommt, passt
// nicht mehr zum Board, das jetzt im State steht.
//
// Stiller Reload bei Tab-Rückkehr (`loadBoard({ silent: true })`) wartet, bis
// keine Mutation, kein Undo/Redo und kein Drag mehr läuft (`_pendingWake`), und
// läuft danach genau einmal. War er schon unterwegs, als das Schreiben begann,
// erkennt er das an `_boardWrites` (zählt Beginn und Ende jedes Schreibens) und
// holt frisch, statt den neuen Stand mit der älteren Antwort zu überschreiben.

import { isSelectedBook } from '../../cards/book-guard.js';

export const mutationMethods = {
  _mutationScope() {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    const epoch = this._historyEpoch || 0;
    return {
      bookId,
      ok: () => isSelectedBook(bookId) && (this._historyEpoch || 0) === epoch,
    };
  },

  // null = gerade gesperrt (Aufrufer kehrt still zurück). Sonst ein Token mit
  // ok() und end(); end() gibt `busy` nur frei, wenn das Token noch die laufende
  // Mutation ist — nach einem Buchwechsel gehört `busy` evtl. schon einer
  // Mutation im neuen Buch.
  _beginMutation() {
    if (this.busy || this._inHistoryFlight) return null;
    const scope = this._mutationScope();
    // Zahl statt Objekt-Identität: Alpine legt einen Proxy um jedes Objekt, das in
    // den Karten-State geschrieben wird — `this._activeMutation === token` wäre nie wahr.
    const seq = (this._mutationSeq || 0) + 1;
    this._mutationSeq = seq;
    this._activeMutation = seq;
    this._boardWrites = (this._boardWrites || 0) + 1;
    this.busy = true;
    return {
      ...scope,
      end: () => {
        if (this._activeMutation !== seq) return;
        this._activeMutation = null;
        this._boardWrites = (this._boardWrites || 0) + 1;
        this.busy = false;
        this._flushPendingWake();
      },
    };
  },

  // Läuft gerade etwas, das ein stiller Reload überschreiben würde?
  _boardWriteActive() {
    return !!(this.busy || this._inHistoryFlight || this._dragBeatId != null);
  },

  // Aufgeschobenen stillen Reload nachholen, sobald nichts mehr schreibt.
  _flushPendingWake() {
    if (!this._pendingWake || this._boardWriteActive()) return;
    this._pendingWake = false;
    this.loadBoard({ silent: true });
  },

  // Fehlertext einer Board-Mutation: `plot.error.<CODE>` (Plot-eigener Wortlaut),
  // sonst `error.<CODE>` (globaler Katalog), sonst der Fallback. Ein neuer
  // Server-Code braucht so nur einen i18n-Key, keinen Code hier.
  _plotErrorText(e, fallbackKey = 'plot.error.save') {
    const app = window.__app;
    const code = e?.code || e?.body?.error_code || null;
    const params = e?.body?.params || {};
    if (code) {
      for (const key of [`plot.error.${code}`, `error.${code}`]) {
        const msg = app.t(key, params);
        if (msg && msg !== key) return msg;
      }
    }
    return app.t(fallbackKey);
  },
};
