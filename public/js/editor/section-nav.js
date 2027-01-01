// Nächster/voriger Abschnitt per Tastatur im Notebook-Editor:
//   J / K                  — nur Leseansicht, ausserhalb von Eingabefeldern
//   Alt+Bild↓ / Alt+Bild↑  — Lese- und Bearbeiten-Ansicht, auch aus dem Text
//   B / Alt+Ende           — zurück zum vorher geöffneten Abschnitt; nochmals
//                            gedrückt wieder hierher (B nur Leseansicht)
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

/** Ist es das Kürzel für «zum vorher geöffneten Abschnitt»? */
export function isSectionBackKey(event, editMode) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return false;
  if (event.altKey) return event.key === 'End';
  return !editMode && !isTextEntry(event.target) && (event.key || '').toLowerCase() === 'b';
}

export const sectionNavMethods = {
  /** Nachbar eines Abschnitts: Buchreihenfolge, im Tagebuch nach Datum. */
  sectionNeighbor(delta, id) {
    return this.isTagebuch?.() ? this._diaryNeighbor(delta, id) : this._neighborSection(delta, id);
  },

  /** Der vor dem offenen zuletzt geöffnete Abschnitt (Liste «Zuletzt» der Palette). */
  previousSection() {
    const pages = this.$store.nav.pages || [];
    for (const id of this.recentPageIds || []) {
      if (id === this.currentPage?.id) continue;
      const page = pages.find(p => p.id === id);
      if (page) return page;
    }
    return null;
  },

  // Mit Lesestelle und Leiste, wie der Abschnitt verlassen wurde.
  goPreviousSection() {
    const target = this.previousSection();
    if (target) return this.selectPage(target, { restoreView: true });
  },

  _neighborSection(delta, id = this.currentPage?.id) {
    const pages = (this.$store.nav.tree || []).flatMap(item => item.pages || []);
    const idx = pages.findIndex(p => p.id === id);
    return idx < 0 ? null : pages[idx + delta] || null;
  },

  handleSectionNavHotkey(event) {
    const delta = sectionStepForKey(event, this.editMode);
    const back = !delta && isSectionBackKey(event, this.editMode);
    if ((!delta && !back) || event.defaultPrevented) return;
    if (!this.showEditorCard || !this.currentPage || this.focusActive) return;
    if (document.querySelector('dialog[open]')) return;
    event.preventDefault();
    // Gehaltene Taste: nicht durch das Buch rasen.
    if (event.repeat) return;
    if (back) { this.goPreviousSection(); return; }
    if (this.isTagebuch?.()) { this.diaryGo(delta); return; }
    const target = this._neighborSection(delta);
    if (target) this.selectPage(target);
  },
};
