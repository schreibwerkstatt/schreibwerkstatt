// Plot-Werkstatt: Strang-CRUD (Swimlanes) — Anlegen, Bearbeiten inkl.
// exklusiver Figuren-Bindung, Farb-Picker, Löschen, Reihenfolge.

import { sendJson } from '../../utils.js';
import { ACT_PALETTE } from './constants.js';
import { afterUnsaved } from '../../unsaved.js';

export const threadsMethods = {
  cancelAddThread() { this.addingThread = false; this.newThreadName = ''; },

  async addThread() {
    const app = window.__app;
    const name = (this.newThreadName || '').trim();
    if (!name) { this.errorMessage = app.t('plot.error.nameRequired'); return; }
    return this._runMutation({
      request: (bookId) => sendJson('/plot/threads', 'POST', { book_id: bookId, name }),
      apply: (thread) => {
        this.threads = [...this.threads, thread];
        this._memos = {};
        this._recordCreate('thread', thread?.id);
        this.cancelAddThread();
        // Die neue Zeile steht unten im Raster, oft ausserhalb des Bildes.
        this._revealThread?.(thread?.id, { scroll: true });
      },
    });
  },

  // Ein anderer offener Strang/Akt/Beat wird zuerst gespeichert (unsaved.js).
  startEditThread(thread) {
    if (!thread || this.editingThreadId === thread.id) return;
    return afterUnsaved(() => this._openThreadEdit(thread));
  },
  _openThreadEdit(thread) {
    this.editingThreadId = thread.id;
    this.threadDraft = {
      name: thread.name || '',
      farbe: thread.farbe || null,
      // Katalog-Bindung wird als TEXT-fig_id geführt (matcht $store.catalog.figuren),
      // Werkstatt-Bindung als INTEGER draft_figures.id.
      figure_id: thread.fig_id || '',
      draft_figure_id: thread.draft_figure_id || '',
      chapter_id: thread.chapter_id || '',
    };
    this.$nextTick(() => { this._plotRoot()?.querySelector('.plot-thread-name-input')?.focus(); });
  },
  cancelEditThread() { this.editingThreadId = null; },

  // Enter, Cmd/Ctrl+S (`$editKeys`) und Klick ausserhalb: speichern und schliessen.
  // Guard: der Klick, der einen anderen Strang öffnet, darf diesen nicht mehr
  // speichern; leerer Name → verwerfen statt mit Fehler offen bleiben.
  commitEditThread(thread) {
    if (this.editingThreadId !== thread.id || this.busy) return;
    if (!(this.threadDraft.name || '').trim()) { this.cancelEditThread(); return; }
    return this.saveEditThread(thread);
  },

  async saveEditThread(thread) {
    const app = window.__app;
    const name = (this.threadDraft.name || '').trim();
    if (!name) { this.errorMessage = app.t('plot.error.nameRequired'); return; }
    // Undo-Ausgangsstand in PATCH-Form: die Katalog-Bindung wird nach aussen als
    // TEXT-fig_id geführt (thread.fig_id), der Server erwartet sie als figure_id.
    const before = {
      name: thread.name || '',
      farbe: thread.farbe || null,
      figure_id: thread.fig_id || null,
      draft_figure_id: thread.draft_figure_id || null,
      chapter_id: thread.chapter_id || null,
    };
    const after = {
      name,
      farbe: this.threadDraft.farbe || null,
      figure_id: this.threadDraft.figure_id || null,
      draft_figure_id: this.threadDraft.draft_figure_id || null,
      chapter_id: this.threadDraft.chapter_id ? parseInt(this.threadDraft.chapter_id) : null,
    };
    // Unverändert → kein PATCH, kein Record (der leerte sonst den Redo-Stack
    // und das nächste Strg+Z täte sichtbar nichts) — wie saveEditAct/saveEditBeat.
    if (Object.keys(after).every(k => after[k] === before[k])) { this.cancelEditThread(); return; }
    return this._runMutation(this._rowPatch('threads', thread.id, after, () => {
      this._recordThreadFields(thread.id, before, after);
      this.editingThreadId = null;
    }));
  },

  async setThreadColor(thread, key) {
    const farbe = ACT_PALETTE.includes(key) ? key : null;
    if (farbe === (thread.farbe || null)) return;
    return this._runMutation(this._rowPatch('threads', thread.id, { farbe },
      () => this._recordThreadFields(thread.id, { farbe: thread.farbe || null }, { farbe })));
  },

  async deleteThread(thread) {
    const app = window.__app;
    if (this.busy || this._inHistoryFlight) return;
    const beatCount = (this.beats || []).filter(b => b.thread_id === thread.id).length;
    if (!await app.appConfirm({
      message: app.t('plot.thread.confirmDelete', { name: thread.name, n: beatCount }),
      confirmLabel: app.t('common.delete'),
      danger: true,
    })) return;
    // Eigene Aktstruktur? Dann hängt der Server die Beats auf die geteilten Akte
    // um bzw. befördert die eigenen Akte zu geteilten (act_id-Remap über viele
    // Beats) — wie beim Fork neu laden statt lokal raten.
    const hadOwnActs = this._threadHasOwn(thread.id);
    return this._runMutation({
      errorKey: 'plot.error.delete',
      request: () => sendJson(`/plot/threads/${thread.id}`, 'DELETE'),
      apply: async () => {
        // Bewusst nicht rückgängig machbar (Begründung in plot/history.js): ein
        // Snapshot müsste Bindungen, die Strang-Zuordnung jedes Beats und ggf. die
        // eigene Aktstruktur tragen und all ihre IDs neu vergeben → Historie leeren.
        this._clearHistory();
        if (this.editingThreadId === thread.id) this.editingThreadId = null;
        if (this.isActionMenuOpen(`thread:${thread.id}`)) this.closeActionMenu();
        if (hadOwnActs) { await this.loadBoard(); return; }
        this.threads = this.threads.filter(t => t.id !== thread.id);
        // Server setzt thread_id der Beats auf NULL (SET NULL) — lokal spiegeln,
        // die Beats fallen in die „ohne Strang"-Lane.
        this.beats = this.beats.map(b => (b.thread_id === thread.id ? { ...b, thread_id: null } : b));
        this._memos = {};
      },
    });
  },

  // Strang-Reihenfolge per Pfeil-Button (a11y, analog moveAct).
  canMoveThread(thread, dir) {
    return !!thread && this.threads.some(t => (t.position - thread.position) * dir > 0);
  },
  async moveThread(thread, dir) {
    const ordered = [...this.threads].sort((a, b) => a.position - b.position);
    const idx = ordered.findIndex(t => t.id === thread.id);
    const swap = idx + dir;
    if (idx < 0 || swap < 0 || swap >= ordered.length) return;
    const orderBefore = ordered.map(t => t.id); // Undo-Ziel
    const orderAfter = [...orderBefore];
    [orderAfter[idx], orderAfter[swap]] = [orderAfter[swap], orderAfter[idx]];
    return this._runMutation(this._rowOrder('threads', orderAfter,
      () => this._recordThreadOrder(orderBefore, orderAfter)));
  },
};
