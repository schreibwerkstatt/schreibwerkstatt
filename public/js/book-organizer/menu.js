// Aktionsmenue einer Organizer-Zeile (⋯, Rechtsklick, Long-Press) — Mechanik
// aus action-menu.js, Markup in organizer-menu.html. Ziel = `{ kind, id }`,
// live aus dem Workstate aufgeloest: ein Rerender (Drag, Undo) ersetzt die
// Knoten-Objekte, die ID bleibt.
//   chapter → Neuer Abschnitt, Neues Unterkapitel, Hoeher-/Tieferstufen, Loeschen
//   page    → In anderes Buch, Loeschen
// Jede Aktion steht nur im Menue, nicht zusaetzlich in der Zeile; Hoeher-/
// Tieferstufen gehen ausserdem per Alt+Shift+←/→ im Namensfeld.
import { EVT } from '../events.js';

const MENU_CLOSE_EVENTS = [EVT.BOOK_CHANGED, EVT.VIEW_RESET];

export const menuMethods = {
  // Im Namensfeld bleibt der native Rechtsklick (Kopieren/Einfuegen,
  // Rechtschreibung) — das Menue gehoert zur Zeile, nicht zum Textfeld.
  orgOpenMenu(ev, kind, id) {
    if (id == null) return;
    if (ev?.type === 'contextmenu' && ev.target?.closest?.('input, textarea')) return;
    this.openActionMenu(ev, `org:${kind}:${id}`, { kind, id }, { closeOn: MENU_CLOSE_EVENTS });
  },

  orgMenuChapter() {
    const t = this.actionMenuTarget;
    return t?.kind === 'chapter' ? this._findChapter(t.id)?.node || null : null;
  },

  orgMenuPage() {
    const t = this.actionMenuTarget;
    return t?.kind === 'page' ? this._findPage(t.id) || null : null;
  },
};
