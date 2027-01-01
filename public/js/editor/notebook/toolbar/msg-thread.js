// editorToolbarCard: Nachrichtenverlauf (div.msg-thread) im Notebook-Editor —
// Tastatur (Enter/Tab/Backspace/Delete) und die schwebende Zeilenleiste
// (Eingang/Ausgang/Absender/Hinweis). `this` = Sub-Komponente (editorToolbarCard).
//
// Der Focus-Editor nutzt Enter und die Merges mit (Dispatcher-Ausnahme am
// Focus-Hard-Stop in keydown.js); Tab, die Zeilenleiste und der Kurzweg
// «Name:» + Enter bleiben Notebook —
// der Focus-Editor zeigt die Zeilenarten nicht, ein Seitenwechsel per Tab
// bliebe dort unsichtbar. Die Leiste ist im Template auf `!$app.focusActive`
// gegated. Der Bucheditor stellt den Verlauf dar, bedient ihn aber nicht.
//
// Warum Merges hier selbst gemacht werden: die Zeilen eines Verlaufs tragen
// unterschiedliche Klassen (rechts-/linksbündig, Absender klein). Chromium bäckt
// beim nativen Merge zweier solcher Absätze die berechneten CSS-Werte der
// Quellzeile als Inline-`style` ein — dieselbe Eigenheit wie an den
// Wrapper-Grenzen (docs/notebook-editor.md, Invarianten 17+18).
// Markup ausschliesslich über die SSoT messages/msg-html.js.

import { getEditEl, placeCaretIn, caretAtBlockStart, caretAtBlockEnd, historyStep } from './_shared.js';
import {
  closestMsgLine, msgKind, setMsgKind, toggleMsgSide, nextLineKind, createMsgLine,
  msgNameFromTyped, isEmptyMsgLine, isMsgThreadEl, MSG_THREAD_CLASS,
} from '../../../messages/msg-html.js';
import { dropEmptyInline } from '../split-html.js';
import { mergeBlocksManually } from '../../shared/block-edge.js';
import { joinThreadsAtCaret } from '../line-merge.js';
import { msgUnwrapTargets } from './msg-convert.js';

const BAR_GAP = 4;

// Inline-Formate, die Enter am Zeilenende als Tippstil in die neue Zeile
// mitnimmt (kursive Nachricht schreibt kursiv weiter), je mit ihrem Befehl.
const CARRY_CMDS = { I: 'italic', EM: 'italic', B: 'bold', STRONG: 'bold', U: 'underline', S: 'strikeThrough' };

// Befehle der Formathüllen zwischen Caret und Zeile, ohne Doppelte. Steht
// der Caret hinter einem Element (`<p><i>du</i>|</p>`, z.B. nach Ende-Taste),
// zählt dessen tiefstes letztes Kind — dort tippt der Default weiter.
function formatCmdsAt(range, line) {
  let node = range.startContainer;
  if (node.nodeType === 1 && range.startOffset > 0) {
    node = node.childNodes[range.startOffset - 1];
    while (node?.lastChild) node = node.lastChild;
  }
  const cmds = [];
  for (let n = node; n && n !== line; n = n.parentNode) {
    const cmd = n.nodeType === 1 ? CARRY_CMDS[n.tagName] : null;
    if (cmd && !cmds.includes(cmd)) cmds.push(cmd);
  }
  return cmds;
}

function caretLine() {
  const editEl = getEditEl();
  const sel = editEl ? document.getSelection() : null;
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!editEl.contains(range.startContainer)) return null;
  const line = closestMsgLine(range.startContainer, editEl);
  return line ? { editEl, sel, range, line } : null;
}


export const msgThreadMethods = {
  // Dispatcher-Einstieg. true = Event konsumiert.
  _kbMsgThread(e, app) {
    if (e.key === 'Enter' && !e.shiftKey) return this._kbMsgEnter(e, app);
    if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) return this._kbMsgTab(e, app);
    if (e.key === 'Backspace' || e.key === 'Delete') return this._kbMsgMerge(e, app);
    return false;
  },

  // Enter auf einer leeren Zeile verlässt den Verlauf (wie im Gedicht); steht
  // die leere Zeile mittendrin, teilt sie ihn — dazwischen entsteht ein
  // Erzählabsatz. Sonst: Zeile am Caret teilen, die neue Zeile bekommt die Art
  // aus `nextLineKind` (am Zeilenanfang: die Art der Zeile, deren Text wandert).
  _kbMsgEnter(e, app) {
    const hit = caretLine();
    if (!hit) return false;
    const { line, range } = hit;
    e.preventDefault();
    const thread = line.parentNode;
    // Eigener Undo-Schritt (_shared.js#historyStep).
    historyStep(app);
    if (range.collapsed && isEmptyMsgLine(line)) {
      const out = document.createElement('p');
      out.appendChild(document.createElement('br'));
      const rest = [];
      for (let n = line.nextElementSibling; n; n = n.nextElementSibling) rest.push(n);
      line.remove();
      thread.parentNode.insertBefore(out, thread.nextSibling);
      if (rest.length) {
        const tail = document.createElement('div');
        tail.className = MSG_THREAD_CLASS;
        rest.forEach((n) => tail.appendChild(n));
        out.insertAdjacentElement('afterend', tail);
      }
      if (!thread.children.length) thread.remove();
      placeCaretIn(out);
      app._markEditDirty?.();
      return true;
    }
    if (!range.collapsed) range.deleteContents();
    const name = this._typedMsgName(line, range, app);
    const atStart = caretAtBlockStart(range, line);
    // Am Zeilenende geschnitten: die Formatierung am Caret (kursive Nachricht)
    // schreibt in der neuen Zeile weiter, wie Enter im normalen Absatz. Als
    // Tippstil des Browsers, nicht als leere Hülle — `<i><br></i>` hält den
    // Caret in Chromium nicht, das erste Zeichen landete davor.
    const carry = caretAtBlockEnd(range, line) ? formatCmdsAt(range, line) : [];
    const tailRange = document.createRange();
    tailRange.setStart(range.startContainer, range.startOffset);
    tailRange.setEnd(line, line.childNodes.length);
    const frag = tailRange.extractContents();
    const next = createMsgLine(atStart ? msgKind(line) : nextLineKind(line));
    next.replaceChildren(frag);
    // Ein Schnitt am Rand einer Formatierung lässt leere Hüllen zurück
    // (`<em></em>`); weg damit. Beide Hälften brauchen einen Caret-Slot, wenn
    // der Schnitt am Rand lag — sonst fehlt der Zeile die Höhe.
    dropEmptyInline(line);
    dropEmptyInline(next);
    if (isEmptyMsgLine(next)) next.replaceChildren(document.createElement('br'));
    if (isEmptyMsgLine(line)) line.replaceChildren(document.createElement('br'));
    line.insertAdjacentElement('afterend', next);
    placeCaretIn(next);
    if (isEmptyMsgLine(next)) carry.forEach((cmd) => document.execCommand(cmd, false, null));
    if (name) {
      // Eigener Undo-Schritt VOR der Umwandlung: Cmd+Z nimmt nur sie zurück,
      // «Name:» steht danach wieder als Nachricht da, die neue Zeile bleibt.
      app._historyPushNow?.();
      line.replaceChildren(document.createTextNode(name));
      setMsgKind(line, 'name');
    }
    app._markEditDirty?.();
    this._updateMsgBar();
    return true;
  },

  // Kurzweg zum Absender: eine Nachricht, die nur aus «Name:» besteht, wird beim
  // Enter am Zeilenende zur Absenderzeile (Doppelpunkt fällt weg). Nur Notebook —
  // der Focus-Editor zeigt keine Zeilenarten, dort verschwände bloss der
  // Doppelpunkt. Nur reiner Text: eine formatierte oder verlinkte Zeile bleibt.
  // Die neue Zeile behält die Seite der getippten (nextLineKind), der Absender
  // steht damit auf der Seite, auf der er getippt wurde.
  _typedMsgName(line, range, app) {
    if (app.focusActive) return null;
    const kind = msgKind(line);
    if (kind !== 'in' && kind !== 'out') return null;
    if (!caretAtBlockEnd(range, line) || line.querySelector(':not(br)')) return null;
    return msgNameFromTyped(line.textContent);
  },

  // Tab / Shift+Tab: Seite wechseln (Eingang ↔ Ausgang, siehe toggleMsgSide).
  // Markierte Zeilen wechseln alle ihre Seite; Absender und Hinweise bleiben
  // dabei stehen (nur die Caret-Zeile allein macht aus ihnen eine Nachricht).
  // Eigener Undo-Schritt wie Enter. Ausserhalb eines Verlaufs bleibt Tab beim
  // Browser.
  _kbMsgTab(e, app) {
    if (app.focusActive) return false;
    const hit = caretLine();
    if (!hit) return false;
    e.preventDefault();
    const picked = hit.range.collapsed ? [] : msgUnwrapTargets(hit.range, hit.editEl);
    const lines = picked.length ? picked : [hit.line];
    historyStep(app);
    for (const line of lines) {
      const kind = msgKind(line);
      if (lines.length > 1 && kind !== 'in' && kind !== 'out') continue;
      setMsgKind(line, toggleMsgSide(kind));
    }
    app._markEditDirty?.();
    this._updateMsgBar();
    return true;
  },

  // Backspace am Zeilenanfang / Delete am Zeilenende INNERHALB des Verlaufs:
  // selbst verschmelzen, die empfangende Zeile behält ihre Art. Die Grenzen des
  // Verlaufs (erste Zeile, letzte Zeile) bedient `_kbBlockBoundary` — ausser dort
  // grenzt direkt ein weiterer Verlauf an (Notebook): dann verbindet der Griff
  // die beiden, ohne Zeilen zu verschmelzen (sonst rutschte dessen Absender in
  // die Nachricht davor).
  _kbMsgMerge(e, app) {
    const hit = caretLine();
    if (!hit || !hit.range.collapsed) return false;
    const { line, range } = hit;
    const back = e.key === 'Backspace';
    const outer = back ? line.previousElementSibling : line.nextElementSibling;
    const beside = back ? line.parentNode.previousElementSibling : line.parentNode.nextElementSibling;
    if (!app.focusActive && !outer && isMsgThreadEl(beside)
        && (back ? caretAtBlockStart(range, line) : caretAtBlockEnd(range, line))) {
      e.preventDefault();
      historyStep(app);
      joinThreadsAtCaret(hit.editEl);
      app._markEditDirty?.();
      this._updateMsgBar();
      return true;
    }
    if (back) {
      const prev = line.previousElementSibling;
      if (!prev || !caretAtBlockStart(range, line)) return false;
      e.preventDefault();
      historyStep(app);
      mergeBlocksManually(prev, line);
    } else {
      const next = line.nextElementSibling;
      if (!next || !caretAtBlockEnd(range, line)) return false;
      e.preventDefault();
      historyStep(app);
      mergeBlocksManually(line, next);
    }
    app._markEditDirty?.();
    this._updateMsgBar();
    return true;
  },

  // Focus-Editor: Auswahl über mehrere Zeilen (ein Ende im Verlauf) wie im
  // Notebook selbst löschen. Der Browser-Default bäckt Schriftart und Farbe als
  // Inline-`style` ein, und Enter über der Auswahl liesse eine leere Nachricht
  // zurück. true = Taste konsumiert; bei Enter läuft die Kette mit leerer
  // Auswahl weiter.
  _kbFocusMsgRange(e, app) {
    const editEl = getEditEl();
    const sel = editEl ? document.getSelection() : null;
    if (!sel?.rangeCount || sel.isCollapsed) return false;
    const { startContainer, endContainer } = sel.getRangeAt(0);
    if (!closestMsgLine(startContainer, editEl) && !closestMsgLine(endContainer, editEl)) return false;
    if (e.key === 'Enter') { this._kbCollapseForInsert(e, app); return false; }
    return this._kbRangeDelete(e, app);
  },

  // ── Zeilenleiste ─────────────────────────────────────────────────────────

  // Leiste zeigen, solange der Caret in einer Verlaufszeile steht. Verankert
  // rechts über dem Verlauf (nicht über der Zeile — sie soll keinen Text
  // verdecken); läuft der Verlauf oben aus dem Bild, bleibt sie am oberen Rand.
  _updateMsgBar() {
    const app = window.__app;
    const hit = app?.editMode && !app.focusActive ? caretLine() : null;
    if (!hit) {
      if (this.msgBarShow) this.msgBarShow = false;
      this._msgLine = null;
      return;
    }
    this._msgLine = hit.line;
    this.msgBarKind = msgKind(hit.line);
    this.msgBarMulti = !hit.range.collapsed && msgUnwrapTargets(hit.range, hit.editEl).length > 1;
    const rect = hit.line.parentNode.getBoundingClientRect();
    const bar = this.$refs?.msgBar;
    const h = bar?.offsetHeight || 32;
    const vv = window.visualViewport;
    const bandTop = vv ? vv.offsetTop : 0;
    const top = Math.min(
      Math.max(rect.top - h - BAR_GAP, bandTop + BAR_GAP),
      rect.bottom - h,
    );
    this.msgBarX = Math.round(rect.right);
    this.msgBarY = Math.round(top);
    this.msgBarShow = true;
  },

  // Täte Tab jetzt dasselbe wie der Knopf `kind`? Nur dann nennt der Klick das
  // Kürzel. Mehrere Zeilen: Tab dreht jede einzeln, der Knopf setzt alle gleich.
  msgTabDoes(kind) {
    return !this.msgBarMulti && toggleMsgSide(this.msgBarKind) === kind;
  },

  // Klick in der Leiste. Die Knöpfe tragen @mousedown.prevent: Fokus und Caret
  // bleiben im Editor, weitergeschrieben wird ohne neuen Klick.
  // Markierte Zeilen bekommen alle die gewählte Art. Eigener Undo-Schritt.
  setMsgLineKind(kind) {
    const line = this._msgLine;
    if (!line?.isConnected) return;
    const app = window.__app;
    const editEl = getEditEl();
    const sel = document.getSelection();
    const range = sel?.rangeCount ? sel.getRangeAt(0) : null;
    const lines = range && !range.collapsed && editEl ? msgUnwrapTargets(range, editEl) : [];
    historyStep(app);
    for (const l of lines.length ? lines : [line]) setMsgKind(l, kind);
    this.msgBarKind = kind;
    app?._markEditDirty?.();
  },
};
