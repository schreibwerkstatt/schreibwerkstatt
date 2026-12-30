// Bubble «In anderen Abschnitt» (docs/ablage.md): die Markierung ans Ende eines
// gewählten Abschnitts verschieben oder kopieren, ohne den offenen zu verlassen.
// Notebook-only. Reihenfolge wie bei der Ablage: erst am Ziel speichern, dann hier
// entfernen (edit/stash.js#takePassageOut) — scheitert das Speichern, bleibt der
// Text stehen.

import { getEditEl } from '../../utils.js';
import { tFetchError, tRaw } from '../../../i18n.js';
import { passageFromRange } from '../../../ablage/ablage-html.js';
import { stashToast } from '../../../ablage/ablage-list.js';
import { appendPassage } from '../../../ablage/passage-append.js';
import { buildLaneOrder } from '../../../book/ideen-board/model.js';
import { pickerPopoverMethods, pickerPopoverState } from '../../../picker-popover.js';

// Laufende Auswahl { editEl, pageId, kept, passage }. Ausserhalb des Alpine-States:
// eine Range hinter dem Reaktiv-Proxy wirft beim Methodenaufruf.
let _picked = null;

export const toSectionState = () => ({
  ...pickerPopoverState(),
  toSectionText: null,   // Klartext der Markierung, null = Picker zu
  toSectionKey: '',
  toSectionBusy: false,
});

/** Abschnitte des Buchs in Buchreihenfolge, ohne den offenen. */
export function sectionOptions(tree, currentId) {
  return buildLaneOrder(tree)
    .filter((l) => l.kind === 'page' && String(l.id) !== String(currentId))
    .map((l) => ({ value: String(l.id), label: l.merged || !l.chapterLabel ? l.label : `${l.chapterLabel} / ${l.label}` }));
}

export const toSectionMethods = {
  ...pickerPopoverMethods,

  toSectionOptions() {
    return sectionOptions(window.Alpine.store('nav').tree, window.__app?.currentPage?.id);
  },

  openToSection(ev) {
    const app = window.__app;
    const editEl = getEditEl();
    const sel = document.getSelection();
    if (!app?.editMode || app.focusActive || !editEl || !sel?.rangeCount || this.toSectionBusy) return;
    const range = sel.getRangeAt(0);
    if (!editEl.contains(range.startContainer) || !editEl.contains(range.endContainer)) return;
    const passage = passageFromRange(range);
    if (!passage) return;
    _picked = { editEl, pageId: app.currentPage?.id, kept: range.cloneRange(), passage };
    this.toSectionText = passage.text.trim();
    this.toSectionKey = '';
    this._openPickerPopover(ev, 'toSectionPicker', () => this.cancelToSection());
  },

  cancelToSection() {
    if (this.toSectionText === null) return;
    this.toSectionText = null;
    _picked = null;
    this._releasePickerPopover();
  },

  async applyToSection({ move }) {
    const app = window.__app;
    const picked = _picked;
    if (!picked || !this.toSectionKey || this.toSectionBusy) return;
    if (move && !app.passageStillThere(picked)) {
      this.cancelToSection();
      stashToast(tRaw('ablage.toSectionChanged'), 'warn');
      return;
    }
    const target = this.toSectionOptions().find((o) => o.value === this.toSectionKey);
    const page = (window.Alpine.store('nav').pages || []).find((p) => String(p.id) === this.toSectionKey);
    if (!target || !page) return;
    const name = page.name || target.label;
    this.toSectionBusy = true;
    let saved;
    try {
      saved = await appendPassage(page.id, picked.passage.html);
    } catch (e) {
      stashToast(tFetchError(e, { fallback: 'ablage.error.toSection' }), 'err');
      return;
    } finally {
      this.toSectionBusy = false;
    }
    if (_picked === picked) this.cancelToSection();
    app._syncPageStatsAfterSave?.(saved, saved.html);
    if (!move) stashToast(tRaw('ablage.toSectionCopied', { name }), 'ok');
    else if (app.takePassageOut(picked)) stashToast(tRaw('ablage.toSectionMoved', { name }), 'ok');
    else stashToast(tRaw('ablage.toSectionKept', { name }), 'warn');
  },
};
