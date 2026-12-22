// editorToolbarCard: Tastatur an Aufzählungen (`ul`/`ol`, nicht die Checkbox-
// Liste) — nur Notebook, hinter dem Focus-Hard-Stop. `this` = Sub-Komponente
// (editorToolbarCard). DOM-Operationen in notebook/list-ops.js.
//   • `_kbListIndent`: Tab rückt ein, Shift+Tab rückt aus (auch über eine
//     Auswahl mehrerer Zeilen). Ohne Handler verliesse Tab das Edit-Feld.
//   • `_kbListEnter`: Enter teilt die Zeile selbst. Der Chromium-Default hängt
//     eine Unterliste unter die neue leere Zeile und erzeugt auf einer leeren
//     Unterzeile `ul > ul` (die Unterliste verliert ihren Punkt).
//   • `_kbListBackspace`: Backspace am Anfang der ersten Zeile einer Unterliste
//     rückt aus, statt mit dem Elternpunkt zu verschmelzen (Gegenstück zu Tab).
// Jede Struktur-Taste ist ein eigener Undo-Schritt (`historyStep`).

import { getEditEl, findBlock, caretAtBlockStart, collapsedRangeIn, historyStep, placeCaretIn, emptyParagraph, replaceBlockOutsideList } from './_shared.js';
import {
  isPlainListLine, parentListLine, indentListLine, outdentListLine, splitListLine,
  lineIsBlank, ownContentRange,
} from '../list-ops.js';
import { promoteSubLists } from '../line-merge.js';
import { isImeComposing } from '../../../utils/keys.js';

// Caret-Zeile: der Caret-Block, wenn er eine Aufzählungszeile ist.
function caretLine(range, editEl) {
  const block = range ? findBlock(range.startContainer, editEl) : null;
  return isPlainListLine(block) ? block : null;
}

// Ausgewählte Aufzählungszeilen in Dokumentordnung, ohne Zeilen, deren
// Elternpunkt selbst ausgewählt ist (der Teilbaum wandert mit ihm).
function selectedLines(range, editEl) {
  const start = caretLine({ startContainer: range.startContainer }, editEl);
  const end = caretLine({ startContainer: range.endContainer }, editEl);
  if (!start || !end) return [];
  // Nur Zeilen, deren EIGENER Inhalt die Auswahl schneidet — ein Elternpunkt,
  // in dessen Unterliste markiert ist, schneidet sie sonst auch.
  const ownHit = (li) => {
    const own = ownContentRange(li);
    return range.compareBoundaryPoints(Range.START_TO_END, own) > 0
      && range.compareBoundaryPoints(Range.END_TO_START, own) < 0;
  };
  const hit = Array.from(editEl.querySelectorAll('li'))
    .filter((li) => isPlainListLine(li) && (li === start || li === end || ownHit(li)));
  return hit.filter((li) => !hit.some((o) => o !== li && o.contains(li)));
}

// Caret bzw. Auswahl nach dem Umhängen wiederherstellen (DOM-Moves lassen die
// Range an verschobenen Knoten kollabieren).
function restore(sel, anchor) {
  const r = document.createRange();
  r.setStart(anchor.startContainer, anchor.startOffset);
  r.setEnd(anchor.endContainer, anchor.endOffset);
  sel.removeAllRanges();
  sel.addRange(r);
}

// Caret an den Anfang der Zeile, IN eine führende Formatierung: Firefox setzt
// ihn bei `(li, 0)` vor ein `<strong>`, das Getippte verlöre die Formatierung.
function caretToLineStart(li) {
  let n = li.firstChild;
  while (n?.nodeType === 1 && n.firstChild && !/^(BR|IMG|UL|OL)$/.test(n.tagName)
    && n.getAttribute('contenteditable') !== 'false') n = n.firstChild;
  if (n?.nodeType !== 3) { placeCaretIn(li); return; }
  const r = document.createRange();
  r.setStart(n, 0);
  r.collapse(true);
  const sel = document.getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
}

export const keydownListMethods = {
  _kbListIndent(e, app) {
    if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return false;
    const editEl = getEditEl();
    const sel = editEl ? document.getSelection() : null;
    if (!sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    if (!editEl.contains(range.startContainer) || !editEl.contains(range.endContainer)) return false;
    const lines = range.collapsed
      ? [caretLine(range, editEl)].filter(Boolean)
      : selectedLines(range, editEl);
    if (!lines.length) return false;
    // Ab hier gehört Tab der Liste — auch wenn nichts geht (erste Zeile, oberste
    // Ebene): der Fokus bleibt im Edit-Feld.
    e.preventDefault();
    const anchor = {
      startContainer: range.startContainer, startOffset: range.startOffset,
      endContainer: range.endContainer, endOffset: range.endOffset,
    };
    const can = e.shiftKey ? lines.some((li) => parentListLine(li)) : !!lines[0].previousElementSibling;
    if (!can) return true;
    historyStep(app);
    // Ausrücken von hinten: sonst würden die noch auszurückenden Folgezeilen
    // zur Unterliste der ersten.
    if (e.shiftKey) [...lines].reverse().forEach((li) => outdentListLine(li));
    else lines.forEach((li) => indentListLine(li));
    restore(sel, anchor);
    app._markEditDirty?.();
    return true;
  },

  _kbListEnter(e, app) {
    if (isImeComposing(e)) return false;
    if (!(e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey)) return false;
    const editEl = getEditEl();
    const range = collapsedRangeIn(editEl);
    const li = caretLine(range, editEl);
    if (!li) return false;
    e.preventDefault();
    historyStep(app);
    if (lineIsBlank(li)) {
      if (parentListLine(li)) {
        outdentListLine(li);
        placeCaretIn(li);
      } else {
        // Oberste Ebene: Liste an dieser Zeile verlassen. `replaceBlockOutsideList`
        // trennt sie auf und lässt eine `<ol>` dahinter weiterzählen.
        promoteSubLists(li);
        const p = emptyParagraph();
        replaceBlockOutsideList(editEl, li, p);
        placeCaretIn(p);
      }
    } else if (caretAtBlockStart(range, li)) {
      const blank = document.createElement('li');
      blank.appendChild(document.createElement('br'));
      li.parentNode.insertBefore(blank, li);
      const r = document.createRange();
      r.setStart(range.startContainer, range.startOffset);
      r.collapse(true);
      const sel = document.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    } else {
      caretToLineStart(splitListLine(li, range));
    }
    app._markEditDirty?.();
    return true;
  },

  _kbListBackspace(e, app) {
    if (e.key !== 'Backspace') return false;
    const editEl = getEditEl();
    const range = collapsedRangeIn(editEl);
    const li = caretLine(range, editEl);
    if (!li || li.previousElementSibling || !parentListLine(li) || !caretAtBlockStart(range, li)) return false;
    e.preventDefault();
    historyStep(app);
    outdentListLine(li);
    placeCaretIn(li);
    app._markEditDirty?.();
    return true;
  },
};
