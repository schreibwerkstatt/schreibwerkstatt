// Plot-Werkstatt: Akt-CRUD, Reihenfolge, Farb-Picker, scoped Anlegen (geteilt
// vs. strang-eigen) und Hybrid-Akt-Fork/Unfork.

import { fetchJson } from '../../utils.js';
import { ACT_PALETTE } from './constants.js';
import { afterUnsaved } from '../../unsaved.js';

export const actsMethods = {
  async setActColor(act, key) {
    const farbe = ACT_PALETTE.includes(key) ? key : null;
    if (farbe === (act.farbe || null)) return;
    // Kein Schreiben während Undo/Redo/anderer Mutation (Record-Verlust).
    const m = this._beginMutation();
    if (!m) return;
    try {
      const updated = await fetchJson(`/plot/acts/${act.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ farbe }),
      });
      if (!m.ok()) return;
      this.acts = this.acts.map(a => (a.id === updated.id ? updated : a));
      this._memos = {};
      this._recordActFields(act.id, { farbe: act.farbe || null }, { farbe });
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e);
    } finally { m.end(); }
  },

  // ── Akte ─────────────────────────────────────────────────────────────────
  async addAct() {
    const app = window.__app;
    const name = (this.newActName || '').trim();
    if (!name) { this.errorMessage = app.t('plot.error.nameRequired'); return; }
    const m = this._beginMutation();
    if (!m) return;
    try {
      const act = await fetchJson('/plot/acts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: m.bookId, name }),
      });
      if (!m.ok()) return;
      this.acts = [...this.acts, act];
      this._recordCreate('act', act?.id);
      this.newActName = '';
      this.addingAct = false;
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e);
    } finally { m.end(); }
  },

  // Ein anderer offener Akt/Strang/Beat wird zuerst gespeichert (unsaved.js):
  // alle Akte teilen sich `actDraft`, und das Speichern beim Blur kommt erst
  // einen Frame später.
  // Kartenwurzel für alles nach einem `$nextTick`: `$root` sucht vom geklickten
  // Element aufwärts, und das hat das Umschalten auf die Eingabe schon entfernt.
  _plotRoot() { return this._plotRootEl || this.$root; },

  startEditAct(act) {
    if (!act || this.editingActId === act.id) return;
    return afterUnsaved(() => this._openActEdit(act));
  },
  _openActEdit(act) {
    this.editingActId = act.id;
    this.actDraft = act.name;
    // Die sichtbare Titel-Eingabe fokussieren (nur das aktive Board ist
    // gerendert; der Filter fängt eine versteckte Karte ab).
    this.$nextTick(() => {
      const inputs = [...(this._plotRoot()?.querySelectorAll('.plot-column-title-input') || [])];
      (inputs.find(el => el.offsetParent !== null) || inputs[0])?.focus();
    });
  },
  cancelEditAct() { this.editingActId = null; this.actDraft = ''; },

  // Der Spellcheck-Dispatcher wickelt das Feld beim Fokus in ein
  // <span class="lt-field-wrap"> — der DOM-Move feuert ein synchrones blur,
  // obwohl der Fokus unmittelbar danach wiederhergestellt wird. Würde blur
  // sofort speichern, liefe saveEditAct → cancelEditAct und das x-if blendete
  // das Input direkt beim ersten Klick wieder aus. Darum eine Frame deferren und
  // nur speichern, wenn der Fokus das Feld wirklich verlassen hat.
  onActBlur(act, ev) {
    const input = ev?.target || null;
    requestAnimationFrame(() => {
      if (input && document.activeElement === input) return;
      this.saveEditAct(act);
    });
  },

  async saveEditAct(act) {
    // Verspäteter Blur: `actDraft` gehört schon einem anderen Akt.
    if (this.editingActId !== act.id) return;
    const name = (this.actDraft || '').trim();
    // Leerer Name: verwerfen statt mit Fehler offen bleiben (wie commitEditThread).
    if (!name || name === act.name) { this.cancelEditAct(); return; }
    // Undo/Redo im Flight (Blur-Save kommt per rAF erst nach dem Klick an):
    // Entwurf offen lassen statt zwischen Pop und Gegen-Push zu schreiben —
    // der Record ginge sonst verloren und `busy` fiele mitten im Flight.
    const m = this._beginMutation();
    if (!m) return;
    try {
      const updated = await fetchJson(`/plot/acts/${act.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      if (!m.ok()) return;
      this.acts = this.acts.map(a => (a.id === updated.id ? updated : a));
      this._recordActFields(act.id, { name: act.name }, { name });
      if (this.editingActId === act.id) this.cancelEditAct();
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e);
    } finally { m.end(); }
  },

  // ── Archiv ─────────────────────────────────────────────────────────────────
  // Akt abschliessen: seine Beats sind ins Manuskript eingearbeitet, die Spalte
  // soll das Board nicht mehr füllen. Rein eine Sichtbarkeits-/Review-Achse —
  // die Beats bleiben unangetastet (Status, Kapitel, Verankerung, Kennzahlen).
  // Bewusst KEIN Confirm beim Archivieren: nichts geht verloren, der Weg zurück
  // ist derselbe Knopf (und Undo trägt es ohnehin).
  async toggleActArchive(act) {
    const next = act.archiviert ? 0 : 1;
    const m = this._beginMutation();
    if (!m) return;
    try {
      const updated = await fetchJson(`/plot/acts/${act.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archiviert: next }),
      });
      if (!m.ok()) return;
      this.acts = this.acts.map(a => (a.id === updated.id ? updated : a));
      this._memos = {};
      this._recordActFields(act.id, { archiviert: next ? 0 : 1 }, { archiviert: next });
      // Ein offener Beat-Edit in der gerade archivierten Spalte hätte keinen
      // sichtbaren Träger mehr (die Spalte verschwindet, solange das Archiv zu ist).
      if (next && !this.plotShowArchived && this.editingBeatId != null
          && this.beats.some(b => b.id === this.editingBeatId && b.act_id === act.id)) {
        this.cancelEditBeat();
      }
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e);
    } finally { m.end(); }
  },

  async deleteAct(act) {
    const app = window.__app;
    if (this.busy || this._inHistoryFlight) return;
    const beatCount = this.beatsForAct(act.id).length;
    if (!await app.appConfirm({
      message: app.t('plot.confirmDeleteAct', { name: act.name, n: beatCount }),
      confirmLabel: app.t('common.delete'),
      danger: true,
    })) return;
    const m = this._beginMutation();
    if (!m) return;
    try {
      await fetchJson(`/plot/acts/${act.id}`, { method: 'DELETE' });
      if (!m.ok()) return;
      // Hard-Delete samt Beats des Akts: bewusst nicht rückgängig machbar — ein
      // Snapshot trüge alle kaskadierten Beats samt Kanten und müsste jede ihrer
      // IDs umschreiben (plot/history.js) → Historie leeren.
      this._clearHistory();
      const gone = this.beats.filter(b => b.act_id === act.id).map(b => b.id);
      this.acts = this.acts.filter(a => a.id !== act.id);
      if (this.editingActId === act.id) this.cancelEditAct();
      // Server kaskadiert die Beats des Akts samt ihrer Kanten — lokal nachziehen.
      this._pruneBeatsLocal(gone);
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e, 'plot.error.delete');
    } finally { m.end(); }
  },

  // Akt-Reihenfolge per Pfeil-Button verschieben (a11y statt Drag der Spalten).
  // Position ist PRO SCOPE (geteilt vs. strang-eigen) — nur innerhalb desselben
  // thread_id-Scopes umsortieren, der andere Scope bleibt unberührt.
  // Gibt es in dieser Richtung einen sichtbaren Nachbarn?
  canMoveAct(act, dir) {
    if (!act) return false;
    const scope = act.thread_id ?? null;
    return (this.acts || []).some(a => (a.thread_id ?? null) === scope && this._actVisible(a) && (a.position - act.position) * dir > 0);
  },
  async moveAct(act, dir) {
    const scope = act.thread_id ?? null;
    const ordered = (this.acts || [])
      .filter(a => (a.thread_id ?? null) === scope)
      .sort((a, b) => a.position - b.position);
    const idx = ordered.findIndex(a => a.id === act.id);
    if (idx < 0) return;
    // Nächsten SICHTBAREN Nachbarn suchen: liegt ein archivierter Akt dazwischen,
    // wäre der Tausch mit ihm ein Klick ohne sichtbare Wirkung. Der übersprungene
    // Akt behält seinen Platz in der Sequenz (reiner Tausch der beiden Enden).
    let swap = idx + dir;
    while (swap >= 0 && swap < ordered.length && !this._actVisible(ordered[swap])) swap += dir;
    if (swap < 0 || swap >= ordered.length) return;
    const orderBefore = ordered.map(a => a.id); // Undo-Ziel (Reihenfolge dieses Scopes)
    const orderAfter = [...orderBefore];
    [orderAfter[idx], orderAfter[swap]] = [orderAfter[swap], orderAfter[idx]];
    // Kein Umsortieren während Undo/Redo oder einer anderen Mutation.
    const m = this._beginMutation();
    if (!m) return;
    // Unveränderlich umbauen (neue Objekte statt In-place-position), damit der
    // Snapshot bei einem PUT-Fehler den alten Stand unversehrt zurückgeben kann.
    const snapshot = this.acts;
    const pos = new Map(orderAfter.map((id, i) => [id, i]));
    this.acts = (this.acts || []).map(a => (pos.has(a.id) ? { ...a, position: pos.get(a.id) } : a));
    this._memos = {};
    try {
      await fetchJson('/plot/acts/order', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: m.bookId, order: orderAfter }),
      });
      if (!m.ok()) return;
      this._recordActOrder(orderBefore, orderAfter);
      this.errorMessage = '';
    } catch (e) {
      if (!m.ok()) return;
      this.acts = snapshot;
      this._memos = {};
      this.errorMessage = this._plotErrorText(e);
    } finally { m.end(); }
  },

  // ── Akt scoped hinzufügen (Grid: geteilt ODER strang-eigen) ─────────────────
  // addingActScope: false = aus, null = geteilter Akt, <threadId> = strang-eigen.
  // Datenattribut-Schlüssel fürs Fokussieren: 'shared' bzw. die Strang-ID.
  _addActScopeKey(threadId) { return threadId == null ? 'shared' : String(threadId); },

  startAddAct(threadId = null) {
    this.addingActScope = threadId;
    this.newActName = '';
    this.$nextTick(() => {
      const sel = `[data-add-act-scope="${this._addActScopeKey(threadId)}"] .plot-new-act-input`;
      this._plotRoot()?.querySelector(sel)?.focus();
    });
  },
  // Schliesst beide Hinzufügen-Zeilen (flach: addingAct, Grid: addingActScope).
  cancelAddAct() { this.addingAct = false; this.addingActScope = false; this.newActName = ''; },

  async addActScoped() {
    const app = window.__app;
    const threadId = this.addingActScope; // false darf hier nicht ankommen
    const name = (this.newActName || '').trim();
    if (!name) { this.errorMessage = app.t('plot.error.nameRequired'); return; }
    const m = this._beginMutation();
    if (!m) return;
    try {
      const act = await fetchJson('/plot/acts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: m.bookId, name, thread_id: threadId == null ? null : threadId }),
      });
      if (!m.ok()) return;
      this.acts = [...this.acts, act];
      this._memos = {};
      this._recordCreate('act', act?.id);
      this.newActName = '';
      this.addingActScope = false;
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e);
    } finally { m.end(); }
  },

  // ── Hybrid-Akte: eigene Aktstruktur eines Strangs an-/ausschalten ───────────
  // Aktivieren klont die geteilten Akte in den Strang (Server) und hängt dessen
  // Beats auf die Klone um — danach Board neu laden (act_id-Remap betrifft viele
  // Beats, lokales Spiegeln wäre fehleranfällig).
  async forkThreadActs(thread) {
    const app = window.__app;
    if (this.busy || this._inHistoryFlight) return;
    if (!this.sharedActs().length) { this.errorMessage = app.t('plot.thread.forkNoActs'); return; }
    if (!await app.appConfirm({
      message: app.t('plot.thread.confirmFork', { name: thread.name }),
      confirmLabel: app.t('plot.thread.ownActs'),
    })) return;
    const m = this._beginMutation();
    if (!m) return;
    try {
      await fetchJson(`/plot/threads/${thread.id}/fork-acts`, { method: 'POST' });
      if (!m.ok()) return;
      await this.loadBoard();
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e);
    } finally { m.end(); }
  },

  // Auflösen: Beats positionsweise zurück auf die geteilten Akte, eigene Akte weg.
  async unforkThreadActs(thread) {
    const app = window.__app;
    if (this.busy || this._inHistoryFlight) return;
    if (!await app.appConfirm({
      message: app.t('plot.thread.confirmUnfork', { name: thread.name }),
      confirmLabel: app.t('plot.thread.sharedActs'),
      danger: true,
    })) return;
    const m = this._beginMutation();
    if (!m) return;
    try {
      await fetchJson(`/plot/threads/${thread.id}/fork-acts`, { method: 'DELETE' });
      if (!m.ok()) return;
      await this.loadBoard();
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e);
    } finally { m.end(); }
  },
};
