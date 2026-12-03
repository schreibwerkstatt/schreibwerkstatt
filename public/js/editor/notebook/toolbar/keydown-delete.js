// editorToolbarCard: Backspace/Delete an Blockgrenzen und über Auswahlen (aus
// dem Keydown-Dispatcher toolbar/keydown.js). Warum der Editor das selbst macht:
// Chromium bäckt beim nativen Merge über eine Blockgrenze die berechneten
// CSS-Werte als Inline-`style` ein (docs/notebook-editor.md, „Löschen an
// Blockgrenzen"). `this` = Sub-Komponente (editorToolbarCard).
//
// `_kbTodoDelete`, `_kbFigureCaption` und `_kbBlockBoundary` laufen auch im
// Fokusmodus der SPA (Ausnahme am Focus-Hard-Stop); die listenfesten Merges
// (`mergeLines`) und `_kbRangeDelete` nur im Notebook.

import { getEditEl, placeCaretIn, findTodoLi, findFigcaption, findBlock, topLevelBlock, caretAtBlockStart, caretAtBlockEnd, MERGE_BLOCK_TAGS, ATOMIC_BLOCK_TAGS, BOUNDARY_WRAPPER_SEL, wrapperKids, kidEdgeLine } from './_shared.js';
import { TODO_TEXT_SEL, TODO_LIST_SEL } from '../../shared/todo-html.js';
import { mergeBlocksManually, caretEdge } from '../../shared/block-edge.js';
import {
  isListEl, promoteSubLists, prevListLine, nextListLine, caretAtLineEnd,
  mergeLines, deleteRangeClean, removeEmptyAncestors,
} from '../line-merge.js';

// Druckbares Zeichen, das eine Auswahl ersetzt. AltGr (Windows: Ctrl+Alt) und
// Option (Mac) erzeugen Zeichen wie `@`, Cmd/Ctrl allein ist ein Kürzel. Alt
// allein (Windows/Linux) ist ein Menü-Kürzel und erzeugt kein Zeichen — die
// Auswahl bleibt dann stehen. Eine Tottaste (`^`, `´`, `¨` — auf CH-Tastaturen
// Alltag) setzt das Zeichen erst mit der nächsten Taste zusammen, ersetzt die
// Auswahl aber schon jetzt: also ebenfalls vorher selbst löschen.
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
const isPrintable = (e) => {
  if (e.metaKey || (e.ctrlKey && !e.altKey)) return false;
  if (e.key === 'Dead') return true;
  if (e.key.length !== 1) return false;
  return !e.altKey || e.ctrlKey || IS_MAC || !!e.getModifierState?.('AltGraph');
};

// Äusserste Liste zwischen einer Listenzeile und ihrem Top-Level-Block (der
// Wrapper selbst, wenn er eine Liste ist). Checkbox-Listen haben eigene Handler.
function outermostList(li, top) {
  let list = null;
  for (let n = li.parentNode; n && n !== top.parentNode; n = n.parentNode) {
    if (isListEl(n)) list = n;
    else if (n.tagName !== 'LI') break;
  }
  return list && !list.matches(TODO_LIST_SEL) ? list : null;
}

// Zeile ohne Inhalt: nur Caret-Platzhalter bzw. Leerraum, kein Bild, keine
// Checkbox.
const isBlankLine = (el) => !(el?.textContent || '').trim() && !el?.querySelector?.('img, input');

// Eine Zeile (`line`: Block, Listenzeile oder `.todo-text`) aus ihrem Wrapper
// an `receiver` anhängen. Eine Checkbox-Zeile geht samt Checkbox, leer
// gewordene Hüllen bis `stop` (exklusive) ebenfalls.
function pullLine(receiver, line, stop) {
  const row = line.matches?.(TODO_TEXT_SEL) ? line.closest('li') : null;
  const holder = (row || line).parentNode;
  mergeLines(receiver, line);
  row?.remove();
  if (holder && holder !== stop) removeEmptyAncestors(holder, stop);
}

// Merge über eine Blockgrenze — mit einer Regel für den leeren Empfänger: trägt
// er nur den Caret-Platzhalter, verschwindet ER, statt die Quelle in seine Art
// umzuformen (leerer Absatz vor einer Überschrift, vor einem Zitat, vor einer
// Liste). Der Caret steht dann am Anfang der Quelle. Rückgabe: true = der
// Empfänger wurde entfernt, `merge` lief nicht.
function mergeOrDrop(receiver, source, merge) {
  if (!isBlankLine(receiver) || receiver.contains(source) || source.contains(receiver)) {
    merge(receiver, source);
    return false;
  }
  const row = receiver.matches?.(TODO_TEXT_SEL) ? receiver.closest('li') : receiver;
  const holder = row.parentNode;
  row.remove();
  const root = getEditEl();
  if (root && holder !== root) removeEmptyAncestors(holder, root);
  placeCaretIn(source);
  return true;
}

export const keydownDeleteMethods = {
  // Auswahl über eine Blockgrenze hinweg (Absatz ↔ Zitat, Absatz ↔ Verlaufs-
  // zeile, Listenzeilen) mit Backspace/Delete löschen oder mit einem Zeichen
  // überschreiben: selbst löschen und die Randblöcke zusammenführen
  // (line-merge.js#deleteRangeClean). Beim Überschreiben fügt danach der
  // Browser-Default das Zeichen am Caret ein — innerhalb eines Blocks ohne
  // Merge, also ohne Inline-`style`. Innerhalb eines Blocks: Default.
  _kbRangeDelete(e, app) {
    const del = e.key === 'Backspace' || e.key === 'Delete';
    if (!del && !isPrintable(e)) return false;
    const sel = document.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return false;
    const editEl = getEditEl();
    if (!editEl) return false;
    this._structStep(app);
    if (!deleteRangeClean(editEl)) return false;
    if (del) e.preventDefault();
    app._markEditDirty?.();
    return true;
  },

  // Enter, Shift+Enter und der Datumsstempel über einer Auswahl: die Auswahl
  // zuerst selbst löschen (über eine Blockgrenze per `deleteRangeClean`, sonst
  // im Block), danach laufen die Enter-Handler bzw. der Stempel mit leerer
  // Auswahl weiter. Der Browser-Default verschmölze die Randblöcke sonst mit
  // eingebackenem Inline-`style`, und die Struktur-Handler (Legende, Zitat,
  // Gedicht) prüfen nur den Anfang der Auswahl. Konsumiert die Taste nicht.
  _kbCollapseForInsert(e, app) {
    const enter = e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey;
    const stamp = (e.metaKey || e.ctrlKey) && !e.altKey && e.code === 'Semicolon';
    if (!enter && !stamp) return;
    const sel = document.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const editEl = getEditEl();
    const range = sel.getRangeAt(0);
    if (!editEl || !editEl.contains(range.startContainer) || !editEl.contains(range.endContainer)) return;
    this._structStep(app);
    if (!deleteRangeClean(editEl)) {
      range.deleteContents();
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    app._markEditDirty?.();
  },

  // Backspace/Delete-Sonderpfade: (a) per Klick markierte <hr> löschen; (b) einen
  // direkt angrenzenden atomaren Block (<hr>, <figure>) löschen — beide nehmen
  // keinen Caret auf, es gäbe sonst keinen Lösch-Pfad; (c) Absatz-Merge über
  // weiche Umbrüche hinweg selbst übernehmen (Browser zieht sonst nur die erste
  // Zeile hoch und macht aus dem Rest neue Absätze). Gibt false zurück, wenn
  // keiner dieser Fälle greift → normaler Browser-Default.
  _kbDeleteBlock(e, app) {
    if (e.key !== 'Backspace' && e.key !== 'Delete') return false;
    const editEl = getEditEl();
    // Per Klick markierte <hr> direkt entfernen (siehe editor-toolbar-card.js).
    const selectedHr = editEl?.querySelector('hr.hr-selected');
    if (selectedHr) {
      e.preventDefault();
      this._structStep(app);
      selectedHr.remove();
      app._markEditDirty?.();
      return true;
    }
    // Ein atomarer Block ist Direktkind von editEl; der Caret-Block kann tiefer
    // liegen (z.B. <li> in einer Liste). Nachbar daher auf der Ebene des
    // umschliessenden Top-Level-Childs suchen — aber nur, wenn der Caret auch
    // an dessen Rand steht (`outer`: erste Zeile bei Backspace, letzte bei
    // Delete). Aus Zeile 2 eines Zitats heraus ist das Bild darüber kein
    // Nachbar, dort verschmilzt Backspace die Zeilen.
    const edge = editEl ? caretEdge(e, editEl) : null;
    if (!edge?.outer) return false;
    const { block, top, back } = edge;
    const neighbour = back ? top.previousElementSibling : top.nextElementSibling;
    if (neighbour && ATOMIC_BLOCK_TAGS.has(neighbour.tagName)) {
      e.preventDefault();
      this._structStep(app);
      neighbour.remove();
      app._markEditDirty?.();
      return true;
    }
    // Absatz-Grenze löschen (Merge zweier Absätze) in zwei Fällen selbst:
    //   • der Quell-Absatz enthält weiche Umbrüche (<br>) — der Browser zöge nur
    //     dessen ERSTE Zeile hoch und beförderte den ersten <br> zu einer neuen
    //     Absatzgrenze, aus einem gelöschten Absatz würden so mehrere;
    //   • Überschrift ↔ Absatz — der Browser bäckt die Schriftgrösse/-stärke
    //     der Quelle als Inline-`style` in den Empfänger.
    // Gesamten Quell-Inhalt anhängen, weiche Umbrüche bleiben weich.
    if (neighbour && block.parentNode === editEl
        && MERGE_BLOCK_TAGS.has(block.tagName)
        && MERGE_BLOCK_TAGS.has(neighbour.tagName)) {
      const source = back ? block : neighbour;
      const own = source.querySelector('br') || block.tagName !== neighbour.tagName;
      if (own && (source.textContent || '').trim()) {
        e.preventDefault();
        this._structStep(app);
        mergeOrDrop(back ? neighbour : block, source, mergeBlocksManually);
        app._markEditDirty?.();
        return true;
      }
    }
    return false;
  },

  // Backspace/Delete in einer Checkbox-Liste (`ul.todo`). Der Browser-Default
  // behandelt die `<input>`-Checkbox wie ein Textzeichen: der erste Tastendruck
  // frisst sie, erst der nächste räumt die Zeile auf — dazwischen steht ein
  // `li.todo-item` ohne Checkbox. Am Listenanfang tut er dagegen gar nichts
  // (die Liste ist per Backspace nicht verlassbar), und über die Listengrenze
  // hinweg zieht er den Folgeabsatz samt Inline-`style`-Attribut in das
  // `.todo-text`-Span. Diese vier Fälle daher selbst übernehmen — die Checkbox
  // ist Struktur, nie Löschziel, und ein Tastendruck bewirkt genau einen
  // Schritt. Nicht-collapsed Selektionen übernimmt im Notebook `_kbRangeDelete`.
  _kbTodoDelete(e, app) {
    if (e.key !== 'Backspace' && e.key !== 'Delete') return false;
    const editEl = getEditEl();
    const sel = editEl ? document.getSelection() : null;
    if (!sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    if (!range.collapsed || !editEl.contains(range.startContainer)) return false;
    const li = findTodoLi(range.startContainer, editEl);
    return li
      ? this._kbTodoDeleteInside(e, app, range, li, editEl)
      : this._kbTodoDeleteAdjacent(e, app, range, editEl);
  },

  // Caret sitzt IN einer Checkbox-Zeile. Backspace am Zeilenanfang: mit der
  // Zeile darüber verschmelzen bzw. — in der ersten Zeile — die Liste in einen
  // Absatz davor verlassen. Delete am Zeilenende: die Zeile darunter hochziehen
  // (deren Checkbox verschwindet mit ihr, die eigene bleibt samt Häkchen) bzw.
  // in der letzten Zeile den Folgeabsatz hochziehen. Mitten im Text: Default.
  _kbTodoDeleteInside(e, app, range, li, editEl) {
    const span = li.querySelector(TODO_TEXT_SEL);
    if (!span) return false; // fremdes Markup — nicht anfassen
    if (e.key === 'Backspace') {
      if (!caretAtBlockStart(range, span)) return false;
      e.preventDefault();
      const prevLi = li.previousElementSibling;
      const prevSpan = prevLi?.querySelector(TODO_TEXT_SEL);
      // Zeile darüber ohne `.todo-text` (Alt-Markup): kein Ziel, No-Op statt
      // den Text vor die Liste zu setzen.
      if (prevLi && !prevSpan) return true;
      this._structStep(app);
      if (prevSpan) {
        this._mergeBlocksManually(prevSpan, span);
        li.remove();
      } else {
        // Erste Zeile → raus aus der Liste. Inhalt kommt aus dem `.todo-text`,
        // nicht aus der `li` — sonst wanderte die Checkbox in den Absatz.
        this._blockToParagraph(li, li.parentNode, span);
      }
      app._markEditDirty?.();
      return true;
    }
    // Caret vor der Checkbox (`(li, 0)`): Delete träfe die Checkbox, die
    // Struktur ist. Caret an den Textanfang; mit Text ist das alles (No-Op),
    // eine leere Zeile gilt als Zeilenende.
    if (!span.contains(range.startContainer) && range.comparePoint(span, 0) > 0) {
      e.preventDefault();
      placeCaretIn(span);
      if (!isBlankLine(span)) return true;
    } else if (!caretAtBlockEnd(range, span)) return false;
    e.preventDefault();
    const next = li.nextElementSibling;
    const nextSpan = next?.querySelector(TODO_TEXT_SEL);
    // Zeile darunter ohne `.todo-text` (Alt-Markup): No-Op statt sie zu
    // überspringen.
    if (next && !nextSpan) return true;
    // Letzte Zeile: nur absatz-artige Folgeblöcke hochziehen. Steht dahinter
    // etwas anderes (Liste, Gedicht, <hr>) bzw. nichts, bleibt es ein No-Op —
    // besser als der Default, der fremdes Markup ins Span schiebt.
    const after = nextSpan ? null : topLevelBlock(li, editEl).nextElementSibling;
    if (!nextSpan && (!after || !MERGE_BLOCK_TAGS.has(after.tagName))) return true;
    this._structStep(app);
    if (nextSpan) {
      this._mergeBlocksManually(span, nextSpan);
      next.remove();
    } else {
      this._mergeBlocksManually(span, after);
    }
    app._markEditDirty?.();
    return true;
  },

  // Caret in einem Absatz, der an eine Checkbox-Liste GRENZT — beide
  // Richtungen, denn der Default ist in beiden falsch: nach der Liste schiebt er
  // den Absatz mit einem Inline-`style` ins Span und lässt ihn als Block
  // verschwinden; vor der Liste frisst er die Checkbox der ersten Zeile.
  //   • Backspace am Anfang des Absatzes NACH der Liste → an die letzte Zeile
  //     anhängen (Gegenstück zu Delete am Ende der letzten Zeile).
  //   • Delete am Ende des Absatzes VOR der Liste → Inhalt der ersten Zeile in
  //     den Absatz ziehen. Die Checkbox fällt dabei weg, weil ein Absatz keine
  //     hat — dieselbe Semantik wie beim Verlassen der Liste per Backspace.
  _kbTodoDeleteAdjacent(e, app, range, editEl) {
    const block = findBlock(range.startContainer, editEl);
    if (!block || block.parentNode !== editEl || !MERGE_BLOCK_TAGS.has(block.tagName)) return false;
    const back = e.key === 'Backspace';
    if (!(back ? caretAtBlockStart(range, block) : caretAtBlockEnd(range, block))) return false;
    const ul = back ? block.previousElementSibling : block.nextElementSibling;
    if (!ul?.matches?.(TODO_LIST_SEL)) return false;
    const li = back ? ul.lastElementChild : ul.firstElementChild;
    const span = li?.querySelector(TODO_TEXT_SEL);
    if (!span) return false;
    e.preventDefault();
    this._structStep(app);
    if (back) {
      mergeOrDrop(span, block, mergeBlocksManually);
    } else if (!mergeOrDrop(block, span, mergeBlocksManually)) {
      li.remove();
      if (!ul.querySelector('li')) ul.remove();
    }
    app._markEditDirty?.();
    return true;
  },

  // Backspace/Delete in der `<figcaption>` eines Bildes. `<figure>` ist der
  // zweite Fall nach `ul.todo`, in dem ein Void-Element (`<img>`) direkt neben
  // dem Text steht — und der Default behandelt es genauso als Zeichen: bei
  // leerer Legende löscht Druck #1 die Legende, #2 das BILD (zurück bleibt ein
  // `<figure>` mit Rahmen ohne Inhalt), erst #3 räumt auf. Mit Text in der
  // Legende macht er aus der `<figcaption>` ein `<span style="…">` und steckt
  // danach dauerhaft fest. Beides ersetzt:
  //   • leere Legende + Backspace → ganzes `<figure>` weg (ein Druck), leerer
  //     Absatz an seiner Stelle. Das Bild ist der Inhalt, den man loswerden will.
  //   • Legende mit Text + Backspace am Anfang → No-Op. Links steht das Bild,
  //     kein Zeichen; erst den Legendentext löschen, dann greift der Fall oben.
  //     Verlustfrei und ohne Feststecken.
  //   • Delete am Ende der Legende → No-Op statt den Folgeblock hereinzuziehen.
  // Das Bild selbst löscht man von aussen: `_kbDeleteBlock` behandelt ein
  // angrenzendes `<figure>` wie eine `<hr>` (ATOMIC_BLOCK_TAGS).
  _kbFigureCaption(e, app) {
    if (e.key !== 'Backspace' && e.key !== 'Delete') return false;
    const editEl = getEditEl();
    const sel = editEl ? document.getSelection() : null;
    if (!sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    if (!range.collapsed || !editEl.contains(range.startContainer)) return false;
    const cap = findFigcaption(range.startContainer, editEl);
    if (!cap) return false;
    if (e.key === 'Delete') {
      if (!caretAtBlockEnd(range, cap)) return false;
      e.preventDefault();
      return true;
    }
    if (!caretAtBlockStart(range, cap)) return false;
    const fig = cap.closest('figure');
    if (!fig || !editEl.contains(fig)) return false;
    e.preventDefault();
    // Erst den Legendentext löschen. Im Focus-Editor nie das Bild: dort steht
    // es nur als gedimmtes Symbol, sein Verlust fiele nicht auf.
    if ((cap.textContent || '').trim() || app.focusActive) return true;
    this._structStep(app);
    const p = document.createElement('p');
    p.appendChild(document.createElement('br'));
    fig.parentNode.replaceChild(p, fig);
    placeCaretIn(p);
    app._markEditDirty?.();
    return true;
  },

  // Grenzen formatierter Wrapper-Blöcke (`blockquote`, `div.poem`, `pre`,
  // `ul`/`ol`) — siehe BOUNDARY_WRAPPER_SEL für das Warum: der Default bäckt
  // beim Merge über so eine Grenze die berechneten CSS-Werte als Inline-`style`
  // ein und lässt den Wrapper teils ganz verschwinden. Vier symmetrische Fälle,
  // je nachdem ob der Caret innerhalb des Wrappers oder im Nachbarabsatz sitzt.
  // Merges INNERHALB eines Wrappers (Zeile 2 auf Zeile 1) macht das Notebook
  // ebenfalls selbst: Chromium (ab 158) bäckt auch dort Inline-`style` ein. Im
  // Focus-Editor übernimmt diesen Fall `_kbFocusMerge`.
  _kbBlockBoundary(e, app) {
    if (e.key !== 'Backspace' && e.key !== 'Delete') return false;
    const editEl = getEditEl();
    const sel = editEl ? document.getSelection() : null;
    if (!sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    if (!range.collapsed || !editEl.contains(range.startContainer)) return false;
    const block = findBlock(range.startContainer, editEl);
    if (!block) return false;
    const top = topLevelBlock(block, editEl);
    if (top.matches?.(BOUNDARY_WRAPPER_SEL)) {
      const list = !app.focusActive && block.tagName === 'LI' ? outermostList(block, top) : null;
      if (list) return this._kbListLine(e, app, range, block, list, list !== top);
      return this._kbBoundaryInside(e, app, range, block, top);
    }
    if (block === top && MERGE_BLOCK_TAGS.has(block.tagName)) {
      return this._kbBoundaryOutside(e, app, range, block);
    }
    return false;
  },

  // Notebook: Caret in einer Zeile einer Aufzählung (beliebige Tiefe). Merges
  // laufen in Leserichtung über die Ebenen hinweg — angehängt wird an die
  // tiefste letzte Zeile darüber, nie hinter eine Unterliste; Unterlisten der
  // verschwindenden Zeile rücken an deren Stelle (line-merge.js#mergeLines).
  // Erste Zeile + Backspace verlässt die Liste, letzte Zeile + Delete zieht
  // den Folgeabsatz herein — wie bei den übrigen Wrappern.
  // `nested`: die Liste steckt in einem Wrapper (Liste im Zitat). Dann zieht
  // Delete auf der letzten Zeile nur einen Absatz im selben Wrapper herein; am
  // Rand des Wrappers bleibt es ein No-Op statt des Browser-Merges über die
  // Wrapper-Grenze (Inline-`style`).
  _kbListLine(e, app, range, li, list, nested = false) {
    if (e.key === 'Backspace') {
      if (!caretAtBlockStart(range, li)) return false;
      e.preventDefault();
      this._structStep(app);
      const prev = prevListLine(li);
      if (prev) mergeLines(prev, li);
      else this._blockToParagraph(li, list);
      app._markEditDirty?.();
      return true;
    }
    if (!caretAtLineEnd(range, li)) return false;
    const next = nextListLine(li);
    const after = next ? null : list.nextElementSibling;
    if (!next && (!after || !MERGE_BLOCK_TAGS.has(after.tagName))) {
      if (!nested) return false;
      e.preventDefault();
      return true;
    }
    e.preventDefault();
    this._structStep(app);
    mergeLines(li, next || after);
    app._markEditDirty?.();
    return true;
  },

  // Caret INNERHALB des Wrappers, in einem seiner Kind-Blöcke. Nachbar ist das
  // Geschwister-Kind davor bzw. dahinter — auch eine Liste: Backspace hängt an
  // deren tiefste letzte Zeile, Delete zieht deren erste Zeile herein
  // (`kidEdgeLine`). Ohne Nachbarn: Backspace am Anfang des ersten Kinds
  // verlässt den Wrapper (Inhalt wird zum Absatz davor) — dieselbe Regel wie in
  // der Checkbox-Liste; Delete am Ende des letzten Kinds zieht den Folgeabsatz
  // herein.
  _kbBoundaryInside(e, app, range, block, wrapper) {
    const kids = wrapperKids(wrapper);
    const idx = kids.indexOf(block);
    if (idx === -1) return false;
    const back = e.key === 'Backspace';
    if (!(back ? caretAtBlockStart(range, block) : caretAtBlockEnd(range, block))) return false;
    const nb = back ? kids[idx - 1] : kids[idx + 1];
    if (nb) return this._kbMergeInsideWrapper(e, app, block, nb, wrapper, back);
    if (back) {
      e.preventDefault();
      this._structStep(app);
      this._blockToParagraph(block, wrapper);
      app._markEditDirty?.();
      return true;
    }
    // Nichts bzw. kein absatz-artiger Block dahinter: durchfallen lassen. Einen
    // atomaren Nachbarn (<hr>, <figure>) hat `_kbDeleteBlock` bereits erledigt.
    const after = wrapper.nextElementSibling;
    if (!after || !MERGE_BLOCK_TAGS.has(after.tagName)) return false;
    e.preventDefault();
    this._structStep(app);
    mergeOrDrop(block, after, mergeBlocksManually);
    app._markEditDirty?.();
    return true;
  },

  // Zeile auf Zeile innerhalb desselben Wrappers (beide Modi): an die
  // Randzeile des Nachbar-Kinds `nb`. Hat es keine (Abbildung, Tabelle,
  // Verlauf im Zitat), bleibt es ein No-Op statt des Browser-Merges.
  _kbMergeInsideWrapper(e, app, block, nb, wrapper, back) {
    const line = kidEdgeLine(nb, back);
    e.preventDefault();
    if (!line) return true;
    this._structStep(app);
    if (back) mergeOrDrop(line, block, mergeLines);
    else mergeOrDrop(block, line, (r, s) => pullLine(r, s, wrapper));
    app._markEditDirty?.();
    return true;
  },

  // Caret in einem Top-Level-Absatz, der an einen Wrapper grenzt: Inhalt an
  // dessen letzte Zeile anhängen (Backspace) bzw. dessen erste Zeile
  // hereinziehen (Delete). Gegenstücke zu `_kbBoundaryInside`. Zeilen in
  // Leserichtung (`kidEdgeLine`): steht am Rand eine Liste, ist es deren
  // tiefste letzte bzw. erste Zeile; Unterlisten einer hereingezogenen Zeile
  // bleiben in der Liste (`mergeLines`).
  _kbBoundaryOutside(e, app, range, block) {
    const back = e.key === 'Backspace';
    if (!(back ? caretAtBlockStart(range, block) : caretAtBlockEnd(range, block))) return false;
    const wrapper = back ? block.previousElementSibling : block.nextElementSibling;
    if (!wrapper?.matches?.(BOUNDARY_WRAPPER_SEL)) return false;
    const kids = wrapperKids(wrapper);
    const kid = back ? kids[kids.length - 1] : kids[0];
    if (!kid) return false;
    const line = isListEl(wrapper) ? kidEdgeLine(wrapper, back) : kidEdgeLine(kid, back);
    e.preventDefault();
    if (!line) return true;
    this._structStep(app);
    if (back) {
      mergeOrDrop(line, block, mergeLines);
    } else {
      // Bei <pre> IST die Quelle der Wrapper, der damit schon weg ist.
      mergeOrDrop(block, line, (r, s) => pullLine(r, s, wrapper));
      if (wrapper.isConnected && !wrapper.children.length && !(wrapper.textContent || '').trim()) wrapper.remove();
    }
    app._markEditDirty?.();
    return true;
  },

  // Block aus seinem Wrapper lösen: der Inhalt wandert in einen `<p>` VOR dem
  // Wrapper, der Block verschwindet, ein leer gewordener Wrapper ebenfalls. Ist
  // der Block selbst der Wrapper (`<pre>`), wird er an seiner Stelle durch den
  // Absatz ersetzt. `contentEl` trennt „welcher Knoten wird entfernt" von
  // „woraus kommt der Inhalt" — in der Checkbox-Liste ist das die `<li>` bzw.
  // ihr `.todo-text`, damit die Checkbox nicht mitwandert. Unterlisten einer
  // Listenzeile rücken vorher an ihre Stelle (ein `<p>` trägt keine Liste).
  // Caret an den Absatz-Anfang, also dorthin, wo er vor dem Backspace stand.
  _blockToParagraph(block, wrapper, contentEl = block) {
    if (block.tagName === 'LI') promoteSubLists(block);
    const p = document.createElement('p');
    while (contentEl?.firstChild) p.appendChild(contentEl.firstChild);
    if (!p.childNodes.length) p.appendChild(document.createElement('br'));
    if (block === wrapper) {
      wrapper.parentNode.replaceChild(p, wrapper);
    } else {
      wrapper.parentNode.insertBefore(p, wrapper);
      block.remove();
      // Nur ein wirklich leerer Wrapper geht — eine Liste, Abbildung oder
      // Tabelle darin ist Inhalt, auch ohne Text-Block daneben.
      if (!wrapper.children.length && !(wrapper.textContent || '').trim()) wrapper.remove();
    }
    placeCaretIn(p);
  },

  // Verschmilzt `source` ans Ende von `receiver` (shared/block-edge.js).
  _mergeBlocksManually(receiver, source) {
    mergeBlocksManually(receiver, source);
  },
};
