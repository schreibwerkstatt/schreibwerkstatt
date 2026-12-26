// Stilmarken eines Abschnitts der Reihe nach durchgehen (Notebook-Editor,
// «Stil»-Menü der Seiten-Toolbar). Zählt und springt über den GANZEN Abschnitt,
// nicht nur das Sichtband: gerechnet wird darum nur beim Öffnen des Menüs und
// je Sprung, nie beim Tippen (docs/notebook-editor.md «Stellen durchgehen»).
//
// Reihenfolge und Ziel sind pur (`walkOrder`, `walkFromCaret`, `walkStep`);
// `styleWalkMethods` spreadet die Karte editorStyleMarksCard.

import { collectStyleMarks } from './style-marks.js';
import { NORMAL_SELECTOR } from '../shared/active-editor.js';
import { scrollWindowToRange } from '../../share-anchor.js';

/** Alle Kategorien zugleich. */
export const WALK_ALL = 'all';

// Beginnt ein langer Satz mit einer Wort-Marke, kommt der Satz zuerst.
const _tie = (kind) => (kind === 'long' ? 0 : 1);
const _cmp = (a, b) => (a.hit.start - b.hit.start) || (_tie(a.kind) - _tie(b.kind));

/** Marken der Kategorie `kind` (oder alle) in Leserichtung. */
export function walkOrder(marks, kind = WALK_ALL) {
  return marks.filter(m => kind === WALK_ALL || m.kind === kind).sort(_cmp);
}

/** Index der nächsten Marke vor (`dir` −1) oder nach (+1) `mark`; am Ende geht
 *  es am anderen Ende weiter. `mark` muss nicht mehr in der Liste stehen
 *  (ignoriertes Wort). −1 bei leerer Liste. */
export function walkStep(list, mark, dir = 1) {
  if (!list.length) return -1;
  if (dir > 0) return Math.max(0, list.findIndex(m => _cmp(m, mark) > 0));
  const i = list.findLastIndex(m => _cmp(m, mark) < 0);
  return i < 0 ? list.length - 1 : i;
}

/** Index der ersten Marke ab dem Caret. Eine Wort-Marke, in der er steht, zählt
 *  mit; ein langer Satz nur, wenn der Caret an oder vor seinem Anfang steht. */
export function walkFromCaret(list, node, offset) {
  if (!list.length) return -1;
  const i = list.findIndex((m) => {
    const pos = m.range.comparePoint(node, offset);
    if (pos !== 0 || m.kind !== 'long') return pos <= 0;
    return m.range.startContainer === node && m.range.startOffset === offset;
  });
  return Math.max(0, i);
}

/** Stelle in die Mitte des Editors holen, wenn sie nicht gut sichtbar ist. */
function _reveal(editEl, range) {
  const r = range.getBoundingClientRect();
  const box = editEl.getBoundingClientRect();
  if (editEl.scrollHeight > editEl.clientHeight + 1) {
    // Rand oben und unten: dort muss der Popover noch Platz finden.
    const pad = Math.min(160, box.height / 4);
    if (r.top < box.top + pad || r.top > box.bottom - pad) {
      editEl.scrollTop += r.top - box.top - box.height / 3;
    }
  }
  const now = range.getBoundingClientRect();
  if (now.top < 80 || now.top > window.innerHeight - 160) scrollWindowToRange(range, window.innerHeight / 3);
}

export const styleWalkMethods = {
  /** Marken des ganzen Abschnitts (frisch gerechnet, nichts gezeichnet). */
  _walkMarks(kind) {
    const editEl = document.querySelector(NORMAL_SELECTOR);
    if (!editEl || !this._wanted() || !this._prefs()?.enabled) return [];
    return walkOrder(collectStyleMarks(editEl, this._analysisOpts()), kind);
  },

  /** Anzahl je Kategorie und gesamt (`all`). */
  styleWalkCounts() {
    const counts = { [WALK_ALL]: 0 };
    for (const m of this._walkMarks()) {
      counts[m.kind] = (counts[m.kind] || 0) + 1;
      counts[WALK_ALL]++;
    }
    return counts;
  },

  /** Durchgang ab dem Caret beginnen bzw. fortsetzen. */
  styleWalkStart(kind = WALK_ALL) {
    const list = this._walkMarks(kind);
    const sel = window.getSelection();
    const editEl = document.querySelector(NORMAL_SELECTOR);
    const inside = !!sel?.focusNode && !!editEl?.contains(sel.focusNode);
    this._walkOpen(list, inside ? walkFromCaret(list, sel.focusNode, sel.focusOffset) : (list.length ? 0 : -1), kind);
  },

  /** Von `mark` aus zur nächsten (+1) oder vorherigen (−1) Stelle. */
  styleWalkNext(mark, kind, dir = 1) {
    const list = this._walkMarks(kind);
    this._walkOpen(list, walkStep(list, mark, dir), kind);
  },

  _walkOpen(list, index, kind) {
    const mark = list[index];
    const editEl = document.querySelector(NORMAL_SELECTOR);
    if (!mark || !editEl) { this.closeStyleTip(); return; }
    this.closeStyleTip();
    editEl.focus({ preventScroll: true });
    window.getSelection()?.collapse(mark.range.startContainer, mark.range.startOffset);
    _reveal(editEl, mark.range);
    this._openTip(mark, { keyboard: true, walk: { kind, index, total: list.length } });
  },
};
