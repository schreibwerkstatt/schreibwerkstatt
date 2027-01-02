// Plot-Werkstatt: Mutations-Guard (ein Ort für alle schreibenden Pfade) und
// Fehlertext aus dem `error_code` der Server-Antwort.
//
// Jede Board-Mutation läuft gleich: vorher prüfen, ob gerade etwas anderes
// schreibt (eigene Mutation, Undo/Redo im Flug), dann `busy` setzen, nach jedem
// `await` prüfen, ob die Antwort noch zu diesem Board gehört. Gehört sie nicht
// mehr dazu (Buchwechsel, Reset, Reload mit geleerter Historie), wird sie
// verworfen: kein Beat ins neue Buch, kein Undo-Record in dessen Historie.
//
// Der Regelfall läuft über `_runMutation({ request, apply, rollback, errorKey })`:
//
//   return this._runMutation({
//     request: (bookId) => sendJson(…),   // genau ein Request
//     apply: (row) => { … Board + Historie nachziehen … },  // nur, wenn noch gültig
//   });                                   // true = geschrieben und übernommen
//
// Mehrere Requests in Folge nehmen `_beginMutation()` selbst und prüfen `m.ok()`
// nach jedem `await`; `m.end()` im `finally`.
//
// Wer `busy` nicht selbst besitzt (Undo/Redo-Applier: der Kern setzt `busy`
// über `_historySetBusy`), nimmt `_runApplier(…)`, gleiche Form ohne `busy`;
// Plot-Chat-Übernahme (proposal-status.js) nur die Prüfung `_mutationScope()`.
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

import { sendJson } from '../../utils.js';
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

  // Ein Request mit allem drumherum: sperren, schreiben, Gültigkeit prüfen,
  // übernehmen, Fehler zeigen. false = gesperrt, gescheitert oder Board gewechselt.
  async _runMutation(spec) {
    const m = this._beginMutation();
    if (!m) return false;
    try { return await this._guardedWrite(m, spec); } finally { m.end(); }
  },
  _runApplier(spec) { return this._guardedWrite(this._mutationScope(), spec); },

  async _guardedWrite(scope, { request, apply, rollback, errorKey }) {
    try {
      const row = await request(scope.bookId);
      if (!scope.ok()) return false;
      // Vor `apply`: lädt es das Board neu, bleibt dessen Fehlermeldung stehen.
      this.errorMessage = '';
      await apply?.(row);
      return true;
    } catch (e) {
      if (!scope.ok()) return false;
      rollback?.();
      this.errorMessage = this._plotErrorText(e, errorKey);
      return false;
    }
  },

  // Felder einer Akt-/Strang-Zeile ändern (`list`: 'acts' | 'threads').
  _rowPatch(list, id, fields, apply) {
    return {
      request: () => sendJson(`/plot/${list}/${id}`, 'PATCH', fields),
      apply: (row) => {
        this[list] = (this[list] || []).map(x => (x.id === row.id ? row : x));
        this._memos = {};
        apply?.();
      },
    };
  },

  // Reihenfolge von Akten (ein Scope) oder Strängen setzen: sofort sichtbar, bei
  // einem Fehler zurück. Neue Objekte statt In-place-position, damit der Snapshot
  // den alten Stand unversehrt trägt.
  _rowOrder(list, ids, apply) {
    let snapshot;
    return {
      request: (bookId) => {
        snapshot = this[list];
        const pos = new Map((ids || []).map((id, i) => [id, i]));
        const rows = (this[list] || []).map(x => (pos.has(x.id) ? { ...x, position: pos.get(x.id) } : x));
        this[list] = list === 'threads' ? rows.sort((a, b) => a.position - b.position) : rows;
        this._memos = {};
        return sendJson(`/plot/${list}/order`, 'PUT', { book_id: bookId, order: ids });
      },
      apply,
      rollback: () => { this[list] = snapshot; this._memos = {}; },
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
