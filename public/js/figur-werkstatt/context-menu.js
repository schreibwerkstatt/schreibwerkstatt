// Rechtsklick-/Long-Press-Menü auf Mindmap-Knoten: Brainstorm/Rename/AddChild/AddSibling/Delete,
// und auf Einträgen der Figurenliste (⋯, Rechtsklick, Long-Press): Konsistenz-Check, Löschen.
// Die Aktionen lesen das Ziel synchron vorne (das Menue schliesst nach dem Eintrag und leert es).

import { TEXT_FIELD_SEL } from '../action-menu.js';

export const contextMenuMethods = {
  // Rechtsklick auf einen Knoten (Long-Press loest via `x-long-press` am
  // Container ebenfalls `contextmenu` aus). Mechanik aus action-menu.js,
  // Ziel = Knoten-ID.
  _onMindmapContextMenu(ev) {
    // Umbenennen-Feld: natives Menü, die Auswahl bleibt.
    if (ev.target.closest?.(TEXT_FIELD_SEL)) return;
    const target = ev.target.closest?.('jmnode');
    const nodeId = target?.getAttribute('nodeid');
    if (!nodeId) { this.closeActionMenu(); return; }
    this._selectNodeQuiet(nodeId);
    this.selectedKnotenId = nodeId;
    this.openActionMenu(ev, `mindmap:${nodeId}`, nodeId, { mark: false });
  },

  // Menü-Kopf: Name des Knotens, auf den die Einträge wirken.
  mindmapMenuTitle() {
    const id = this.actionMenuTarget;
    return (id && this._jm?.get_node(id)?.topic) || '';
  },

  ctxRename() {
    const id = this.actionMenuTarget;
    if (!id || !this._jm) return;
    try { this._jm.begin_edit(id); } catch {}
  },

  // Gleicher Weg wie Tab/Enter (mindmap.js#_addNodeAt).
  ctxAddChild() {
    this._addNodeAt(this.actionMenuTarget, 'child');
  },

  ctxAddSibling() {
    this._addNodeAt(this.actionMenuTarget, 'sibling');
  },

  canAddSibling(id) {
    const node = id && this._jm?.get_node?.(id);
    return !!node && !node.isroot;
  },

  // Gleicher Weg wie die Entf-Taste: Kerne gesperrt, Teilbaum mit Rückfrage
  // (history.js#_requestDeleteNode).
  ctxDelete() {
    const id = this.actionMenuTarget;
    this._requestDeleteNode(id);
  },

  // Figurenliste: Ziel = Draft-ID, aufgelöst über menuDraft() (live).
  openDraftMenu(ev, d) {
    if (!d) return;
    this.openActionMenu(ev, `draft:${d.id}`, d.id);
  },

  menuDraft() {
    if (!this.actionMenuKey?.startsWith('draft:')) return null;
    return this.drafts.find(d => d.id === this.actionMenuTarget) || null;
  },

  // «Bearbeiten»: Figur öffnen (mit Auto-Save wie beim Klick in die Liste), Cursor
  // ins Namensfeld.
  async draftMenuEdit() {
    const id = this.actionMenuTarget;
    const root = this._werkstattRootEl;
    if (!id) return;
    if (this.selectedDraftId !== id) await this.selectDraft(id);
    if (this.selectedDraftId !== id) return;
    this.$nextTick(() => root?.querySelector('input[id^="werkstatt-name-"]')?.focus());
  },

  // Verknüpfen öffnet den Picker am Menü-Anker, eine bestehende Verknüpfung löst sich.
  draftMenuLink() {
    return this.startLinkHint({ currentTarget: this.actionMenuAnchor() }, this.menuDraft());
  },
  async draftMenuUnlink() {
    const id = this.actionMenuTarget;
    if (!id) return;
    if (this.selectedDraftId !== id) await this.selectDraft(id);
    if (this.selectedDraftId === id) await this.runLinkFigure(null);
  },

  // Der Check läuft auf der ausgewählten Figur: erst wechseln (mit Auto-Save
  // wie beim Klick in die Liste), dann starten.
  async draftMenuConsistency() {
    const id = this.actionMenuTarget;
    if (!id) return;
    if (this.selectedDraftId !== id) await this.selectDraft(id);
    if (this.selectedDraftId === id) this.runConsistency();
  },

  draftMenuDelete() {
    const id = this.actionMenuTarget;
    if (id) this.requestDelete(id);
  },

  ctxBrainstorm() {
    if (this.brainstormLoading) return;
    this.runBrainstorm();
  },
};
