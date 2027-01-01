// editorToolbarCard: Bubble-Toolbar (Inline-Formate auf Selektion).
// `this` = Sub-Komponente (editorToolbarCard), Root-Zugriffe via window.__app.
// Im Fokus-Modus deaktiviert (Guards + `!$app.focusActive` im Template).
//
// Bubble-Ablauf (docs/notebook-editor.md, «Toolbar»):
//   • `selectionchange`, Scroll und visualViewport melden sich nur an
//     (`_scheduleBubble`); gerechnet wird höchstens einmal je Frame.
//   • Solange die Maus zieht oder Shift+Pfeil markiert, bleibt sie aus — sie
//     erscheint, wenn die Markierung steht (bubble-gesture.js).
//   • Wo sie hängt, entscheidet toolbar/bubble-anchor.js; liegt die Markierung
//     ausserhalb des sichtbaren Bandes oder des Schreibfelds, bleibt sie aus.
//   • Solange Text gezogen wird, bleibt sie aus (sie finge den Drop ab);
//     verschiebt sich das Layout ohne Scroll, zieht sie nach (bubble-layout.js).
//   • Tastatur: Alt+F10 im Editor springt hinein, ←/→/Pos1/Ende wandern,
//     Enter/Leertaste lösen auf der Markierung aus, Esc und Tab kehren mit ihr
//     in den Editor zurück; Esc im Editor blendet sie für diese Markierung aus.

import { getEditEl, caretRangeIn, applyInlineCommand, historyStep } from './_shared.js';
import { restoreEditorRange } from './caret-panel.js';
import { visibleBand } from '../../../viewport-band.js';
import { isImeComposing } from '../../../utils/keys.js';
import { normalizeSynonymWord } from '../../shared/synonym-text.js';
import { msgConvertTargets, msgUnwrapTargets } from './msg-convert.js';
import { slashConvertTargets } from './slash-convert.js';
import { bubbleAnchor } from './bubble-anchor.js';
import { clipBand, watchBubbleLayout } from './bubble-layout.js';
import { bubbleButtons, bubblePlace, roveBubble, sameRange, selForward, whenBubbleMeasured } from './bubble-place.js';
import { inlineInert } from './inline-inert.js';

function commandState(cmd) {
  try { return document.queryCommandState(cmd); } catch { return false; }
}

export const bubbleMethods = {
  /** Neuzeichnen anmelden: höchstens eins je Frame. `flags: false` (Scroll,
   *  Tastatur): nur Position — die Knopf-Zustände hängen an der Markierung,
   *  nicht an der Lage. */
  _scheduleBubble({ flags = true } = {}) {
    if (flags) this._bubbleFlagsDue = true;
    if (this._bubbleRaf) return;
    if (typeof requestAnimationFrame !== 'function') { this._runBubbleUpdate(); return; }
    this._bubbleRaf = requestAnimationFrame(() => this._runBubbleUpdate());
  },

  _runBubbleUpdate() {
    this._bubbleRaf = 0;
    const flags = this._bubbleFlagsDue;
    this._bubbleFlagsDue = false;
    this._updateBubble({ flags });
  },

  _hideBubble() {
    if (this.bubbleShow) this.bubbleShow = false;
  },

  /** Solange die Bubble steht, auf Layoutwechsel hören ($watch auf bubbleShow). */
  _syncBubbleWatch() {
    this._bubbleUnwatch?.();
    this._bubbleUnwatch = this.bubbleShow
      ? watchBubbleLayout(getEditEl(), () => this._scheduleBubble({ flags: false }))
      : null;
  },

  _bubbleHasFocus() {
    const el = this.$refs?.bubble;
    return !!el && el.contains(document.activeElement);
  },

  _updateBubble({ flags = true } = {}) {
    const app = window.__app;
    if (!app?.editMode || app.focusActive) { this._hideBubble(); return; }
    // Slash-Menü über den markierten Zeilen: es steht an derselben Stelle.
    if (this.slashShow) { this._hideBubble(); return; }
    // Fokus in der Bubble (Alt+F10): sie bleibt, wie sie ist.
    if (this._bubbleHasFocus()) return;
    if (this._bubbleGesture?.busy) { this._hideBubble(); return; }
    const sel = document.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      this._bubbleDismissed = null;
      this._hideBubble();
      return;
    }
    const editEl = getEditEl();
    const range = caretRangeIn(editEl);
    if (!range) { this._hideBubble(); return; }
    // Mit Esc für genau diese Markierung ausgeblendet.
    if (this._bubbleDismissed) {
      if (sameRange(this._bubbleDismissed, range)) { this._hideBubble(); return; }
      this._bubbleDismissed = null;
    }
    const band = clipBand(editEl, visibleBand());
    const anchor = band && bubbleAnchor(Array.from(range.getClientRects()), band, {
      forward: selForward(sel, range),
      touch: !!this._bubbleGesture?.touch,
    });
    if (!anchor) { this._hideBubble(); return; }
    const wasShown = this.bubbleShow;
    const changed = (flags || !wasShown) ? this._refreshBubbleFlags(sel, range, editEl) : false;
    this._bubbleAnchor = anchor;
    this._placeBubble();
    this.bubbleShow = true;
    // Breite ändert sich mit den Knöpfen: im nächsten Frame gemessen.
    if ((!wasShown || changed) && typeof requestAnimationFrame === 'function') {
      whenBubbleMeasured(() => this.$refs?.bubble, () => this.bubbleShow, () => this._placeBubble());
    }
  },

  /** Knopf-Zustände aus der Markierung. Liefert, ob sich die Knopfreihe
   *  geändert hat (dann neu messen). */
  _refreshBubbleFlags(sel, range, editEl) {
    const row = () => [this.bubbleSingleWord, this.bubbleMsgOk, this.bubbleMsgUnwrapOk, this.bubbleConvertOk].join('|');
    const before = row();
    // Dieselbe Regel wie die Aktion (synonyme.js#openSynonymForCurrentSelection).
    this.bubbleSingleWord = !!normalizeSynonymWord(sel.toString());
    this.bubbleMsgOk = msgConvertTargets(range, editEl).length > 0;
    this.bubbleMsgUnwrapOk = msgUnwrapTargets(range, editEl).length > 0;
    this.bubbleConvertOk = slashConvertTargets(range, editEl, 2).length > 1;
    this.bubbleBoldInert = inlineInert('bold', range, editEl);
    this.bubbleItalicInert = inlineInert('italic', range, editEl);
    this.bubbleBold = !this.bubbleBoldInert && commandState('bold');
    this.bubbleItalic = !this.bubbleItalicInert && commandState('italic');
    return before !== row();
  },

  _placeBubble() {
    if (!this._bubbleAnchor) return;
    const { left, top, tipSide } = bubblePlace(this._bubbleAnchor, this.$refs?.bubble);
    this.bubbleX = left;
    this.bubbleY = top;
    this.bubbleTipSide = tipSide;
  },

  _applyInline(command) {
    const editEl = getEditEl();
    if (!editEl) return;
    editEl.focus();
    // Ohne Inline-`style` (CSS-kursives Zitat, fette Überschrift), siehe
    // toolbar/_shared.js#applyInlineCommand.
    historyStep();
    if (!applyInlineCommand(editEl, command)) return;
    window.__app?._markEditDirty?.();
    // Die Markierung bleibt oft dieselbe (kein selectionchange) — der
    // Fett/Kursiv-Zustand der Knöpfe aber nicht.
    this._scheduleBubble();
  },

  toolbarBold()   { if (!this.bubbleBoldInert) this._applyInline('bold'); },
  toolbarItalic() { if (!this.bubbleItalicInert) this._applyInline('italic'); },

  // ── Bubble: Tastatur ──────────────────────────────────────────────────
  // Aus dem Keydown-Dispatcher (toolbar/keydown.js), Fokus im Editor.
  // Alt+F10 (Konvention für Editor-Werkzeugleisten) springt in die Bubble,
  // Esc blendet sie für die aktuelle Markierung aus.
  _kbBubble(e) {
    if (e.key === 'F10' && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      if (!this.bubbleShow) return false;
      e.preventDefault();
      this._focusBubble();
      return true;
    }
    if (e.key === 'Escape' && this.bubbleShow && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      const range = caretRangeIn(getEditEl());
      if (!range || range.collapsed) return false;
      e.preventDefault();
      // Ein Esc gehört der Bubble, nicht noch einem Fenster-Griff darunter.
      e.stopPropagation();
      this._bubbleDismissed = range.cloneRange();
      this._hideBubble();
      return true;
    }
    return false;
  },

  _focusBubble() {
    const btns = bubbleButtons(this.$refs?.bubble);
    if (!btns.length) return;
    this._bubbleKbRange = caretRangeIn(getEditEl())?.cloneRange() || null;
    btns[0].focus();
  },

  /** Zurück in den Editor, die Markierung von vor Alt+F10 wieder gesetzt. */
  _bubbleReturn() {
    const range = this._bubbleKbRange;
    this._bubbleKbRange = null;
    restoreEditorRange(range, { force: true });
  },

  _onBubbleKeydown(e) {
    if (isImeComposing(e)) return;
    const btns = bubbleButtons(this.$refs?.bubble);
    const i = btns.indexOf(document.activeElement);
    if (i < 0) return;
    if (roveBubble(e, btns)) return;
    // Enter/Leertaste: erst die Markierung im Editor zurück, dann wirkt der
    // Knopf darauf (seine Aktion liest die Selektion des Dokuments).
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const btn = btns[i];
      this._bubbleReturn();
      btn.click();
      return;
    }
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      this._bubbleReturn();
    }
  },
};
