// editorToolbarCard: Löschen und Überschreiben über `beforeinput` — nur im
// Notebook (`.page-content-view--editing`, delegiert aus editor-toolbar-card.js).
// `this` = Sub-Komponente (editorToolbarCard).
//
// Warum zusätzlich zum Keydown-Dispatcher: der Dispatcher steigt bei jeder
// IME-Taste aus (`isImeComposing`, keyCode 229), und manche Eingaben haben gar
// keine Taste. Unbemerkt liefen sonst nativ — mit dem Merge über eine
// Blockgrenze, der berechnete CSS-Werte als Inline-`style` einbäckt
// (docs/notebook-editor.md, „Löschen an Blockgrenzen"):
//   • Android-Bildschirmtastaturen (keydown `Unidentified`/229, gelöscht wird
//     per `deleteContentBackward`),
//   • Löschen/Ausschneiden aus dem Kontextmenü, Ersetzungen von Autokorrektur
//     und Rechtschreibprüfung (`insertReplacementText`),
//   • eine IME-Komposition, die über einer Auswahl beginnt (`compositionstart`
//     — `insertCompositionText` ist nicht abbrechbar, und Chromium löscht die
//     Auswahl ohne eigenes `beforeinput`).
// Was keydown schon erledigt hat, erreicht `beforeinput` nicht (preventDefault);
// was er dem Browser liess, läuft hier durch dieselbe Kette im selben Zustand
// und fällt wieder durch. Darum bleibt keydown für Hardware-Tasten der erste
// Griff: WebKit feuert am Rand des Edit-Felds (Backspace am Anfang des ersten,
// Delete am Ende des letzten Blocks) gar kein `beforeinput`, und ein druckbares
// Zeichen über einer Auswahl setzt dort der Browser-Default — WebKit verwürfe
// das Zeichen, wenn ein `beforeinput`-Handler vorher das DOM umbaut.

import { getEditEl, findBlock, caretAtBlockStart, caretAtBlockEnd, caretRangeIn, clearHrSelected } from './_shared.js';

const BACKWARD = new Set(['deleteContentBackward', 'deleteWordBackward', 'deleteSoftLineBackward', 'deleteHardLineBackward']);
const FORWARD = new Set(['deleteContentForward', 'deleteWordForward', 'deleteSoftLineForward', 'deleteHardLineForward']);
// Löschen ohne Richtung — wirkt nur auf eine Auswahl. `deleteByDrag` fehlt
// bewusst: das Gegenstück `insertFromDrop` setzt an einer Stelle ein, die der
// Browser vor dem Löschen berechnet hat.
const RANGE_ONLY = new Set(['deleteByCut', 'deleteContent', 'deleteEntireSoftLine', 'deleteByComposition']);
// Einfügen, das eine Auswahl ersetzt. `insertFromPaste` fehlt: das Einfügen
// besitzt `_onEditPaste` (edit/input.js), der die Auswahl selbst löscht.
const INSERT = {
  insertText: (text) => text && document.execCommand('insertText', false, text),
  insertReplacementText: (text) => text && document.execCommand('insertText', false, text),
  insertParagraph: () => document.execCommand('insertParagraph'),
  insertLineBreak: () => document.execCommand('insertLineBreak'),
};

// Lösch-Absicht in der Form, die die Handler der Lösch-Kette lesen (`key` +
// `preventDefault`, siehe toolbar/keydown-delete.js). Wortweises und
// zeilenweises Löschen wirkt an einer Blockgrenze wie ein Zeichen — wie
// Strg/Alt/Cmd+Backspace dort auf dem Keydown-Weg.
function deleteIntent(e, key) {
  return { key, inputType: e.inputType, preventDefault: () => e.preventDefault() };
}

// Reicht `range` über eine Blockgrenze? Ein Ende an der Wurzel selbst (Firefox,
// Strg+A) zählt mit — dort entscheidet `deleteRangeClean`.
export function crossesBlocks(range, root) {
  if (!range || range.collapsed || !root) return false;
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return false;
  if (range.startContainer === root || range.endContainer === root) return true;
  const a = findBlock(range.startContainer, root);
  const b = findBlock(range.endContainer, root);
  return !!a && !!b && a !== b;
}

// Erste Ziel-Range des Events als Live-Range, wenn sie über eine Blockgrenze
// reicht — sonst null. Android löscht teils per `deleteSurroundingText` an einer
// Stelle, die nicht am Caret anliegt (Autokorrektur zurücknehmen).
function crossingTargetRange(e, root) {
  const tr = e.getTargetRanges?.()[0];
  if (!tr || tr.collapsed) return null;
  const r = document.createRange();
  try {
    r.setStart(tr.startContainer, tr.startOffset);
    r.setEnd(tr.endContainer, tr.endOffset);
  } catch { return null; }
  return crossesBlocks(r, root) ? r : null;
}

// Text der Zeile vor bzw. hinter einem Textknoten darin.
function sideText(line, node, before) {
  const r = document.createRange();
  r.selectNodeContents(line);
  if (before) r.setEndBefore(node); else r.setStartAfter(node);
  return r.toString();
}
const textBefore = (line, node) => sideText(line, node, true);
const textAfter = (line, node) => sideText(line, node, false);

function selectRange(range) {
  const sel = document.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

export const beforeInputMethods = {
  _onEditBeforeInput(e) {
    const app = window.__app;
    if (!app?.editMode || app.focusActive || e.defaultPrevented) return;
    // Offenes Slash-Menü: die Tastatur gehört ihm (`_kbSlashNav`).
    // Ein Zeichen ohne Taste (Emoji-Auswahl, Diktat des Systems) schliesst es wie
    // ein Kürzel: «/» + Getipptes wird Text, das Zeichen kommt dahinter — selbst
    // gesetzt, weil sich das DOM davor geändert hat. Eine Komposition übernimmt
    // `_onEditCompositionEnd` in den Filter.
    if (this.slashShow) {
      if (e.isComposing || !e.cancelable || !INSERT[e.inputType]) return;
      const text = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
      const multi = !!this._slashLines;
      this._closeSlash({ literal: true });
      if (!multi) {
        e.preventDefault();
        INSERT[e.inputType](text);
        app._markEditDirty?.();
        return;
      }
    }
    const editEl = getEditEl();
    const range = caretRangeIn(editEl);
    if (!range) return;
    const type = e.inputType || '';
    // Jede Eingabe ausser Löschen hebt die Klick-Markierung einer <hr> auf —
    // Gegenstück zum Keydown-Dispatcher, der Android-Tasten nicht sieht.
    if (!type.startsWith('delete')) {
      clearHrSelected(editEl);
    }
    // Eine laufende Komposition gehört der IME, ein nicht abbrechbares Event
    // liefe nach jedem Umbau trotzdem nativ weiter.
    if (e.isComposing || !e.cancelable) return;
    if (BACKWARD.has(type) || FORWARD.has(type)) {
      this._biDelete(e, app, editEl, range, BACKWARD.has(type) ? 'Backspace' : 'Delete');
    } else if (RANGE_ONLY.has(type)) {
      if (crossesBlocks(range, editEl)) this._kbRangeDelete(deleteIntent(e, 'Delete'), app);
    } else if (INSERT[type]) {
      this._biInsert(e, app, editEl, range);
    }
  },

  // Backspace/Delete-Absicht: zuerst die Kette wie auf dem Keydown-Weg (Auswahl
  // über eine Blockgrenze, Caret an einer Grenze). Lässt sie es dem Browser und
  // reicht die Ziel-Range des Events über eine Blockgrenze, ohne dass der Caret
  // an dieser Grenze steht, löscht der Editor diese Range selbst — steht er
  // dort, ist es der Ein-Schritt-Merge, den die Kette bewusst nativ lässt.
  _biDelete(e, app, editEl, range, key) {
    const intent = deleteIntent(e, key);
    // Auswahl innerhalb eines Blocks: Default, ohne die Kette (deren
    // `_kbRangeDelete` friert sonst einen Undo-Schritt ein, den keydown für
    // dieselbe Taste schon eingefroren hat).
    if (!range.collapsed) {
      if (crossesBlocks(range, editEl)) this._kbRangeDelete(intent, app);
      return;
    }
    if (this._kbProtectedNeighbour(intent, app) || this._kbNotebookDelete(intent, app)) return;
    const target = crossingTargetRange(e, editEl);
    if (!target) return;
    const block = findBlock(range.startContainer, editEl);
    if (block && (key === 'Backspace' ? caretAtBlockStart(range, block) : caretAtBlockEnd(range, block))) return;
    const caret = range.cloneRange();
    selectRange(target);
    if (!this._kbRangeDelete(intent, app)) selectRange(caret);
  },

  // Einfügen über eine Auswahl, die eine Blockgrenze überspannt (auch die
  // Ziel-Range einer Ersetzung bei leerer Auswahl): die Auswahl selbst löschen
  // (`_collapseForInsert`, wie Enter über einer Auswahl), dann den Inhalt am
  // Caret einsetzen — innerhalb eines Blocks, ohne Merge. Selbst einsetzen
  // statt den Default weiterlaufen zu lassen: WebKit verwirft das Zeichen, wenn
  // der Handler das DOM umgebaut hat. Innerhalb eines Blocks: Default.
  _biInsert(e, app, editEl, range) {
    let target = range.collapsed ? null : range;
    if (!target) target = crossingTargetRange(e, editEl);
    if (!crossesBlocks(target, editEl)) return;
    if (target !== range) selectRange(target);
    e.preventDefault();
    this._collapseForInsert(app);
    INSERT[e.inputType](e.data ?? e.dataTransfer?.getData('text/plain') ?? '');
    app._markEditDirty?.();
  },

  // IME-Komposition über einer Auswahl, die eine Blockgrenze überspannt: die
  // Auswahl vorher selbst löschen. Die Komposition läuft danach nativ am Caret
  // weiter, innerhalb eines Blocks.
  _onEditCompositionStart() {
    const app = window.__app;
    if (!app?.editMode || app.focusActive) return;
    const editEl = getEditEl();
    // Offenes Slash-Menü: die Komposition (Tottaste ¨ + U) gilt dem Filter. Sie
    // läuft nativ in den Text; `_onEditCompositionEnd` nimmt sie dort wieder
    // heraus. Eine Markierung vorher aufheben, sonst ersetzte sie sie — die
    // Zeilen kennt das Menü (`_slashLines`).
    if (this.slashShow) {
      const sel = document.getSelection();
      if (sel?.rangeCount && !sel.isCollapsed) sel.collapseToEnd();
      const line = findBlock(sel?.anchorNode, editEl);
      this._slashIme = line ? { line, text: line.textContent } : null;
      return;
    }
    if (!crossesBlocks(caretRangeIn(editEl), editEl)) return;
    this._collapseForInsert(app);
  },

  // Komposition bei offenem Slash-Menü beendet: das Zusammengesetzte aus dem
  // Text nehmen und in den Filter geben. Nur wenn die Zeile danach wieder genau
  // so lautet wie vorher — Android-Tastaturen nehmen auch das Wort davor in die
  // Komposition. Sonst bleibt der Text stehen, und das Menü geht zu.
  _onEditCompositionEnd(e) {
    const ime = this._slashIme;
    this._slashIme = null;
    if (!this.slashShow || !e.data) return;
    const sel = document.getSelection();
    const node = sel?.anchorNode;
    const from = (sel?.anchorOffset ?? 0) - e.data.length;
    const rest = node?.nodeType === 3 && from >= 0 && node.data.slice(from, from + e.data.length) === e.data
      ? node.data.slice(0, from) + node.data.slice(from + e.data.length) : null;
    const lineRest = ime?.line.contains(node) && rest !== null
      ? textBefore(ime.line, node) + rest + textAfter(ime.line, node) : null;
    if (lineRest === null || lineRest !== ime.text) { this._closeSlash(); return; }
    if (rest) {
      node.data = rest;
      sel.collapse(node, from);
    } else {
      const parent = node.parentNode;
      node.remove();
      if (!parent.childNodes.length) parent.appendChild(document.createElement('br'));
      sel.collapse(parent, 0);
    }
    this.slashQuery += e.data;
    this.slashIdx = 0;
    if (!this._slashLines && !this.slashItems().length) this._closeSlash({ literal: true });
  },
};
