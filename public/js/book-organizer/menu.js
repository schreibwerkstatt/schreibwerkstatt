// Aktionsmenue einer Organizer-Zeile (⋯, Rechtsklick, Long-Press) — Mechanik
// aus action-menu.js, Markup in organizer-menu.html. Ziel = `{ kind, id }`,
// live aus dem Workstate aufgeloest: ein Rerender (Drag, Undo) ersetzt die
// Knoten-Objekte, die ID bleibt.
//   chapter → Oeffnen (nur Ein-Abschnitt-Kapitel), Umbenennen, Abschnitt/Unterkapitel
//             anlegen, Hoeher-/Tieferstufen, Loeschen
//   page    → Oeffnen, Umbenennen, In anderes Buch, Loeschen
// Jede Aktion steht nur im Menue, nicht zusaetzlich in der Zeile; Hoeher-/
// Tieferstufen gehen ausserdem per Alt+Shift+←/→ im Namensfeld, Umbenennen per
// Klick auf den Namen.
import { EVT } from '../events.js';
import { singleSectionOf, nameFieldSel } from './view.js';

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

  // Der eine Abschnitt eines Ein-Abschnitt-Kapitels, sonst null.
  orgMenuChapterPage() {
    return singleSectionOf(this.orgMenuChapter());
  },

  orgOpenPage(id) {
    const page = Alpine.store('nav').pages.find((p) => p.id === id);
    if (page) return window.__app.selectPage(page);
  },

  // Namensfeld der Zeile fokussieren, Name markiert. Erst nach dem Schliessen
  // des Menues, das den Fokus sonst noch haelt.
  orgStartRename(kind, id) {
    this.$nextTick(() => {
      const el = this._cardRoot()?.querySelector(nameFieldSel(kind, id));
      if (el) { el.focus(); el.select(); }
    });
  },
};
