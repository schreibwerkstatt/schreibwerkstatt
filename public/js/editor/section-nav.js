// Nächster/voriger Abschnitt per Tastatur im Notebook-Editor:
//   J / K                  — nur Leseansicht, ausserhalb von Eingabefeldern
//   Alt+Bild↓ / Alt+Bild↑  — Lese- und Bearbeiten-Ansicht, auch aus dem Text
// (Alt+J/K gehört den Lektorat-Befunden, shortcuts.js.) Reihenfolge = ganzer
// Seitenbaum über die Kapitelgrenzen, unabhängig von Suche und zugeklappten
// Kapiteln; im Tagebuch nach Datum wie die Pfeil-Knöpfe im Kopf (`diaryGo`).
// Ungespeichertes fragt `selectPage` selbst ab, wie beim Klick im Baum.
// Nicht im Focus-Editor und nicht hinter einem offenen Dialog.

import { isTextEntry } from '../utils/scroll-when-ready.js';

/** Schrittrichtung eines Tastendrucks: 1, -1 oder 0 (nicht unser Kürzel). */
export function sectionStepForKey(event, editMode) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return 0;
  if (event.altKey) return { PageDown: 1, PageUp: -1 }[event.key] || 0;
  if (editMode || isTextEntry(event.target)) return 0;
  return { j: 1, k: -1 }[(event.key || '').toLowerCase()] || 0;
}

export const sectionNavMethods = {
  _neighborSection(delta) {
    const pages = (this.$store.nav.tree || []).flatMap(item => item.pages || []);
    const idx = pages.findIndex(p => p.id === this.currentPage?.id);
    return idx < 0 ? null : pages[idx + delta] || null;
  },

  handleSectionNavHotkey(event) {
    const delta = sectionStepForKey(event, this.editMode);
    if (!delta || event.defaultPrevented) return;
    if (!this.showEditorCard || !this.currentPage || this.focusActive) return;
    if (document.querySelector('dialog[open]')) return;
    event.preventDefault();
    // Gehaltene Taste: nicht durch das Buch rasen.
    if (event.repeat) return;
    if (this.isTagebuch?.()) { this.diaryGo(delta); return; }
    const target = this._neighborSection(delta);
    if (target) this.selectPage(target);
  },
};
