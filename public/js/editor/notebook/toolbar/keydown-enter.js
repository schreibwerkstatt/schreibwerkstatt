// editorToolbarCard: Enter-Sonderregeln (aus dem Keydown-Dispatcher
// toolbar/keydown.js). `this` = Sub-Komponente (editorToolbarCard).
//   • `_kbTodoEnter`, `_kbPoemEnter` (Checkbox-Liste, Gedicht) laufen VOR dem
//     Focus-Hard-Stop, also auch im Fokusmodus der SPA — dort legt Enter eine
//     neue leere Zeile hinter der aktuellen an (keine Teilung am Caret), und
//     eine leere Zeile verlässt den Block nach hinten, die Folgezeilen bleiben
//     darin; siehe die `focusActive`-Zweige.
//   • `_kbFigureEnter`, `_kbQuoteEnter`, `_kbPreEnter`, `_kbHeadingStartEnter`
//     (Legende, Zitat, Code-Block, Zwischentitel) nur im Notebook, hinter dem
//     Focus-Hard-Stop.

import {
  getEditEl, placeCaretIn, placeCaretAtEnd, findTodoLi, findPoemP, findFigcaption, findAncestor, caretAtBlockStart,
  _brLeftOfCaret, historyStep, isBlankLine, emptyParagraph, caretRangeIn,
} from './_shared.js';
import { createTodoItem, TODO_TEXT_SEL, TODO_ITEM_SEL } from '../../shared/todo-html.js';
import { setTodoBoxes } from './todo-toggle.js';
import { dropEmptyInline } from '../split-html.js';
import { splitWrapperAtLine } from '../line-merge.js';

// Kinder, die eine Zeile im Zitat bilden (Block), statt in einer zu stehen.
const QUOTE_BLOCK_CHILD = /^(P|H[1-6]|UL|OL|BLOCKQUOTE|PRE|DIV|FIGURE|TABLE|HR)$/;
const hasBareInline = (bq) => Array.from(bq.childNodes).some((n) => (n.nodeType === 3 ? n.data.trim()
  : n.nodeType === 1 && !QUOTE_BLOCK_CHILD.test(n.tagName)));

// Lose Inline-Läufe eines Zitats je in ein `<p>` fassen. Der Caret bleibt an
// seinem Textknoten — Verschieben setzte die Range sonst auf den Elternknoten.
function wrapBareInline(bq, sel) {
  const r = sel.getRangeAt(0);
  const at = [r.startContainer, r.startOffset];
  let run = null;
  for (const n of Array.from(bq.childNodes)) {
    if (n.nodeType === 1 && QUOTE_BLOCK_CHILD.test(n.tagName)) { run = null; continue; }
    if (!run) {
      if (n.nodeType === 3 && !n.data.trim()) { n.remove(); continue; }
      run = document.createElement('p');
      bq.insertBefore(run, n);
    }
    run.appendChild(n);
  }
  if (bq.contains(at[0]) && at[0] !== bq) {
    const nr = document.createRange();
    nr.setStart(at[0], Math.min(at[1], at[0].nodeType === 3 ? at[0].length : at[0].childNodes.length));
    nr.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nr);
  } else {
    // Caret stand direkt im Zitat (zwischen Kindern): ans Ende der letzten Zeile.
    const last = bq.lastElementChild;
    if (last) placeCaretAtEnd(last, sel);
  }
}

// Leere letzte Zeile eines Code-Blocks aus Import/Paste: dort trennen `\n`
// statt `<br>` die Zeilen, eine Leerzeile vor dem Caret ist dann `\n\n`.
function blankNewlineLine(range, pre) {
  const before = document.createRange();
  before.setStart(pre, 0);
  before.setEnd(range.startContainer, range.startOffset);
  return /\n\n$/.test(before.toString());
}

// Jede Struktur-Taste ist ein eigener Undo-Schritt (toolbar/_shared.js#
// historyStep): Cmd+Z nimmt genau diese Umwandlung zurück — weder das Getippte
// davor noch das danach.
export const keydownEnterMethods = {
  // Cmd/Strg+Umschalt+Enter in Checkbox-Zeilen (nur Notebook): Haken setzen
  // bzw. entfernen — die Checkbox im contenteditable ist nicht fokussierbar,
  // ohne Kürzel ginge es nur mit der Maus. Eine Auswahl über mehrere Zeilen
  // schaltet alle gemeinsam: ist eine offen, werden alle abgehakt, sonst alle
  // geöffnet. Läuft vor `_kbSoftBreak` (der nimmt sonst jedes Umschalt+Enter)
  // und stoppt die Propagation: das globale Strg+Enter («Lektorat starten»,
  // index.html) feuert über Alpines `.ctrl`-Modifier auch mit Umschalt.
  // Ausserhalb einer Checkbox-Zeile bleibt die Taste, was sie war.
  _kbTodoToggle(e, app) {
    if (!(e.key === 'Enter' && e.shiftKey && (e.metaKey || e.ctrlKey) && !e.altKey)) return false;
    if (app.focusActive) return false;
    const editEl = getEditEl();
    const range = editEl ? caretRangeIn(editEl) : null;
    if (!range) return false;
    const boxes = [...editEl.querySelectorAll(TODO_ITEM_SEL)]
      .filter((li) => li.contains(range.startContainer) || range.intersectsNode(li))
      .map((li) => li.querySelector(':scope > input[type="checkbox"]'))
      .filter(Boolean);
    if (!boxes.length) return false;
    e.preventDefault();
    e.stopPropagation();
    setTodoBoxes(boxes, boxes.some((b) => !b.hasAttribute('checked')), app);
    return true;
  },

  // Enter in einer Checkbox-Zeile.
  //   • Eine Auswahl hat im Notebook schon `_kbCollapseForInsert` (läuft vorher
  //     im Dispatcher) zum Caret gelöscht; im Fokusmodus bleibt sie stehen.
  //   • Leere Zeile: Liste dort teilen — ein Absatz steht zwischen den Hälften
  //     (letzte Zeile: Liste verlassen).
  //   • Caret am Zeilenanfang: neue leere Zeile DARÜBER, der Text bleibt.
  //   • Sonst: Zeile am Caret teilen, der Rest wandert in die neue Zeile.
  // Markup ausschliesslich über editor/shared/todo-html.js.
  _kbTodoEnter(e, app) {
    if (!(e.key === 'Enter' && !e.shiftKey)) return false;
    const editEl = getEditEl();
    const sel = editEl ? document.getSelection() : null;
    if (!sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    const li = findTodoLi(range.startContainer, editEl);
    if (!li) return false;
    e.preventDefault();
    historyStep(app);
    const span = li.querySelector(TODO_TEXT_SEL);
    if (isBlankLine(span || li)) {
      placeCaretIn(splitWrapperAtLine(li, li.parentNode, { keepTail: !app.focusActive }));
    } else if (app.focusActive || !span) {
      const newLi = createTodoItem();
      li.parentNode.insertBefore(newLi, li.nextSibling);
      placeCaretIn(newLi.querySelector(TODO_TEXT_SEL));
    } else if (caretAtBlockStart(range, span)) {
      li.parentNode.insertBefore(createTodoItem(), li);
      placeCaretIn(span);
    } else {
      const tailRange = document.createRange();
      tailRange.setStart(range.startContainer, range.startOffset);
      tailRange.setEnd(span, span.childNodes.length);
      const frag = tailRange.extractContents();
      const newLi = createTodoItem();
      const newSpan = newLi.querySelector(TODO_TEXT_SEL);
      newSpan.replaceChildren(frag);
      // Ein Schnitt am Rand einer Formatierung lässt leere Hüllen zurück; beide
      // Hälften brauchen dann einen Caret-Slot.
      dropEmptyInline(span);
      dropEmptyInline(newSpan);
      if (isBlankLine(newSpan)) newSpan.replaceChildren(document.createElement('br'));
      if (isBlankLine(span)) span.replaceChildren(document.createElement('br'));
      li.parentNode.insertBefore(newLi, li.nextSibling);
      placeCaretIn(newSpan);
    }
    app._markEditDirty?.();
    return true;
  },

  // Enter auf einer leeren Gedichtzeile (`div.poem > p`): Gedicht dort teilen,
  // ein Absatz steht zwischen den Hälften; auf der letzten Zeile verlässt es das
  // Gedicht. Der erste Enter auf einer Textzeile erzeugt per Browser-Default die
  // leere Zeile, der zweite trifft sie — wie in Checkbox-Liste und Verlauf.
  _kbPoemEnter(e, app) {
    if (!(e.key === 'Enter' && !e.shiftKey)) return false;
    const editEl = getEditEl();
    const sel = editEl ? document.getSelection() : null;
    if (!sel || sel.rangeCount === 0) return false;
    const p = findPoemP(sel.getRangeAt(0).startContainer, editEl);
    if (!p || (p.textContent || '').trim()) return false;
    e.preventDefault();
    historyStep(app);
    placeCaretIn(splitWrapperAtLine(p, p.parentNode, { keepTail: !app.focusActive }));
    app._markEditDirty?.();
    return true;
  },

  // Enter in der Bildunterschrift (`<figure> > <figcaption>`): verlässt die
  // Abbildung nach hinten. Der Default teilte die Legende in eine zweite
  // `<figcaption>` — eine Abbildung hat aber genau eine. Ziel ist ein leerer
  // Absatz direkt hinter dem `<figure>` (den `ensureSlotAfter` beim Einfügen
  // meist schon angelegt hat), sonst ein neuer. Der Legendentext bleibt, wie er
  // ist; einen Zeilenumbruch darin gibt es mit Shift+Enter (`_kbSoftBreak`).
  // Notebook-only: hängt hinter dem Focus-Hard-Stop.
  _kbFigureEnter(e, app) {
    if (!(e.key === 'Enter' && !e.shiftKey)) return false;
    const editEl = getEditEl();
    const sel = editEl ? document.getSelection() : null;
    if (!sel || sel.rangeCount === 0) return false;
    const cap = findFigcaption(sel.getRangeAt(0).startContainer, editEl);
    const fig = cap?.closest('figure');
    if (!fig || !editEl.contains(fig)) return false;
    e.preventDefault();
    historyStep(app);
    let next = fig.nextElementSibling;
    if (!(next?.tagName === 'P' && isBlankLine(next))) {
      next = emptyParagraph();
      fig.insertAdjacentElement('afterend', next);
    }
    placeCaretIn(next);
    app._markEditDirty?.();
    return true;
  },

  // Enter auf einer leeren Zitatzeile (`blockquote > p`): Zitat dort teilen bzw.
  // auf der letzten Zeile verlassen — dieselbe Doppel-Enter-Regel wie Gedicht,
  // Checkbox-Liste und Verlauf. Der Browser-Default hängt im `<blockquote>`
  // sonst endlos leere Absätze an. Die Hälfte dahinter behält den Quellen-
  // Zeiger (`data-src`, splitWrapperAtLine). Notebook-only: hinter dem
  // Focus-Hard-Stop.
  // Ein Zitat aus Import-Markup trägt seinen Text oft ohne `<p>`
  // (`<blockquote>Text</blockquote>`): der Browser-Default teilte dann das
  // Zitat selbst, jede Zeile würde ein eigenes. Vorher die losen Inline-Läufe
  // in Absätze fassen, danach greift dieselbe Regel wie sonst.
  _kbQuoteEnter(e, app) {
    if (!(e.key === 'Enter' && !e.shiftKey)) return false;
    const editEl = getEditEl();
    const sel = editEl ? document.getSelection() : null;
    if (!sel || sel.rangeCount === 0) return false;
    // Ein Tastendruck = ein Undo-Schritt, auch wenn erst die losen Läufe gefasst
    // und dann geteilt wird.
    const bare = findAncestor(sel.getRangeAt(0).startContainer, editEl, 'blockquote');
    const wrap = !!bare && hasBareInline(bare);
    if (wrap) {
      historyStep(app);
      wrapBareInline(bare, sel);
      app._markEditDirty?.();
    }
    const p = findAncestor(sel.getRangeAt(0).startContainer, editEl, 'blockquote > p');
    if (!p || !isBlankLine(p)) return false;
    e.preventDefault();
    if (!wrap) historyStep(app);
    placeCaretIn(splitWrapperAtLine(p, p.parentNode));
    app._markEditDirty?.();
    return true;
  },

  // Enter auf der leeren letzten Zeile eines Code-Blocks (`<pre>`, Import-/Paste-
  // Markup): die Leerzeile fällt weg, ein Absatz hinter dem Block nimmt den
  // Caret. Leerzeilen mitten im Code bleiben (dort ist Enter ein Umbruch). Die
  // Leerzeile ist ein `<br>` (im Editor getippt) oder `\n\n` (Import/Paste).
  // Diagramme sind `contenteditable=false` und erreichen den Handler nicht.
  _kbPreEnter(e, app) {
    if (!(e.key === 'Enter' && !e.shiftKey)) return false;
    const editEl = getEditEl();
    const sel = editEl ? document.getSelection() : null;
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
    const range = sel.getRangeAt(0);
    const pre = findAncestor(range.startContainer, editEl, 'pre');
    if (!pre || !(_brLeftOfCaret(sel) || blankNewlineLine(range, pre))) return false;
    const after = document.createRange();
    after.setStart(range.startContainer, range.startOffset);
    after.setEnd(pre, pre.childNodes.length);
    if (after.toString().trim()) return false;
    e.preventDefault();
    historyStep(app);
    after.deleteContents();
    // Leerzeile (das <br> links vom Caret) samt Leerraum am Ende entfernen —
    // auch innerhalb eines `<code>` (übliches Import-Markup `<pre><code>`).
    const tailHost = pre.lastElementChild?.tagName === 'CODE' && !pre.lastElementChild.nextSibling
      ? pre.lastElementChild : pre;
    for (let n = tailHost.lastChild; n && (n.nodeName === 'BR' || (n.nodeType === 3 && !n.data.trim())); n = tailHost.lastChild) {
      n.remove();
    }
    // `\n`-Zeilen: die Leerzeile(n) am Ende des letzten Textknotens.
    const tail = tailHost.lastChild;
    if (tail?.nodeType === 3) tail.data = tail.data.replace(/\n\s*$/, '');
    const out = emptyParagraph();
    pre.insertAdjacentElement('afterend', out);
    if (!(pre.textContent || '').trim()) pre.remove();
    placeCaretIn(out);
    app._markEditDirty?.();
    return true;
  },

  // Enter am Anfang eines Zwischentitels mit Text: davor entsteht ein leerer
  // ABSATZ, der Caret bleibt am Titelanfang. Der Default legte dort einen leeren
  // Titel an — Gliederung ohne Text, die im Export als leere Überschrift landet.
  // Wer am Titelanfang Enter drückt, will Platz für Text davor. Enter mitten im
  // Titel teilt ihn weiterhin (Default), am Titelende entsteht ohnehin ein
  // Absatz (`defaultParagraphSeparator`). Notebook-only: hinter dem
  // Focus-Hard-Stop.
  _kbHeadingStartEnter(e, app) {
    if (!(e.key === 'Enter' && !e.shiftKey)) return false;
    const editEl = getEditEl();
    const sel = editEl ? document.getSelection() : null;
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
    const range = sel.getRangeAt(0);
    const h = findAncestor(range.startContainer, editEl, 'h1,h2,h3,h4,h5,h6');
    if (!h || isBlankLine(h) || !caretAtBlockStart(range, h)) return false;
    e.preventDefault();
    historyStep(app);
    h.insertAdjacentElement('beforebegin', emptyParagraph());
    placeCaretIn(h);
    app._markEditDirty?.();
    return true;
  },
};
