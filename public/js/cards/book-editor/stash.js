// Bucheditor: Ablage (docs/ablage.md) — Markierung des aktiven Abschnitts
// ablegen und Passagen am Caret einfügen. Die Leiste selbst ist das geteilte
// Fragment `ablage-list` (cards/ablage-card.js, host 'bookEditor'), hier nur
// die Anbindung an Block, Verlauf und Save-Queue.
//
// Reihenfolge beim Ablegen wie im Notebook-Editor (editor/notebook/edit/stash.js):
// erst serverseitig ablegen, dann entfernen — scheitert das Ablegen, bleibt der
// Text stehen. Entfernen und Einfügen sind je ein Undo-Schritt. Reicht die
// Markierung über eine Absatzgrenze, löscht `deleteRangeClean` (derselbe Weg wie
// im Notebook-Editor): der Browser-Default bäckt dort Inline-`style` ein.
//
// Einfügen ohne Markierung im Abschnitt (Klick in die Liste, Aktionsmenü): an
// die zuletzt im aktiven Abschnitt gesetzte Stelle (`_rememberStashCaret`,
// bei jedem selectionchange), sonst ans Abschnittsende.
//
// Mutex mit der Kommentar-Leiste: beide belegen die rechte Spalte.

import { passageFromRange, pasteEventFor, rangeStillHolds } from '../../ablage/ablage-html.js';
import { stashNeedsNotebook } from '../../ablage/ablage-text.js';
import { postStash, stashErrorMessage, stashToast } from '../../ablage/ablage-list.js';
import { deleteRangeClean } from '../../editor/notebook/line-merge.js';

// Zuletzt gesetzte Stelle im aktiven Abschnitt: { pageId, range }. Bewusst
// ausserhalb des Alpine-States — eine Range hinter dem Reaktiv-Proxy wirft
// beim Methodenaufruf. Es gibt genau eine Bucheditor-Karte.
let _lastCaret = null;

// Range der aktuellen Auswahl, sofern sie ganz im Element liegt.
function rangeInside(el) {
  const sel = window.getSelection?.();
  if (!el || !sel?.rangeCount) return null;
  const r = sel.getRangeAt(0);
  return el.contains(r.commonAncestorContainer) ? r : null;
}

export const bookEditorStashMethods = {
  toggleAblagePanel() {
    this.ablageOpen = !this.ablageOpen;
    if (this.ablageOpen && this.commentRailVisible) this.toggleCommentRail();
  },

  // Kopf-Knopf aktiv: nicht-leere Markierung im aktiven Abschnitt. Gelesen bei
  // jedem selectionchange (stashSelTick), die Selection selbst ist nicht reaktiv.
  canMoveToStash() {
    void this.stashSelTick;
    if (this.activePageId == null || this._stashBusy || !this._canEdit()) return false;
    const r = rangeInside(this._blockEl(this.activePageId));
    return !!r && !r.collapsed;
  },

  // selectionchange (book-editor-card.js): Stelle im aktiven Abschnitt merken.
  _rememberStashCaret() {
    const pageId = this.activePageId;
    if (pageId == null) return;
    const r = rangeInside(this._blockEl(pageId));
    if (r) _lastCaret = { pageId, range: r.cloneRange() };
  },

  // Markierung ablegen (gemeinsamer Teil von Kopieren und Verschieben). Liefert, was
  // das Entfernen danach braucht, oder null (nichts markiert, Fehler gemeldet).
  async _stashSelection() {
    if (!this.canMoveToStash()) return null;
    const pageId = this.activePageId;
    const block = this._blockById(pageId);
    const el = this._blockEl(pageId);
    const live = rangeInside(el);
    const passage = passageFromRange(live);
    if (!block || !passage) return null;
    const kept = live.cloneRange();
    this._stashBusy = true;
    try {
      await postStash(Alpine.store('nav').selectedBookId, { html: passage.html, pageId });
    } catch (e) {
      stashToast(stashErrorMessage(e), 'err');
      return null;
    } finally {
      this._stashBusy = false;
    }
    return { pageId, block, el, kept, passage };
  },

  // Text und Markierung bleiben stehen.
  async copySelectionToStash() {
    if (await this._stashSelection()) stashToast(window.__app.t('ablage.added'), 'ok');
  },

  async moveSelectionToStash() {
    const stashed = await this._stashSelection();
    if (!stashed) return;
    const { pageId, block, el, kept, passage } = stashed;
    // Während des Requests verändert (getippt, Block gewechselt): nicht raten,
    // die Passage liegt in der Ablage, der Text bleibt stehen.
    if (this.activePageId !== pageId || !el.isConnected || !rangeStillHolds(kept, passage)) {
      stashToast(window.__app.t('ablage.movedKept'), 'warn');
      return;
    }
    el.focus({ preventScroll: true });
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(kept);
    this._historyPushNow(pageId);
    if (!deleteRangeClean(el)) document.execCommand('delete');
    block.html = el.innerHTML;
    this._markBlockDirty(block);
    this._historyPushNow(pageId);
    stashToast(window.__app.t('ablage.moved'), 'ok');
  },

  // Aus dem Panel (ablage-card.js#HOSTS.bookEditor): am Caret des aktiven
  // Abschnitts einfügen, über denselben Paste-Pfad wie Strg+V (Belege und
  // Querverweise bleiben, Strukturblöcke sperrt das Panel vorab).
  // Rückgabe: true = eingefügt.
  ablageInsertPassage(entry) {
    if (!entry?.html || stashNeedsNotebook(entry.html) || !this._canEdit()) return false;
    const pageId = this.activePageId;
    const block = this._blockById(pageId);
    const el = this._blockEl(pageId);
    if (!block || !el) return false;
    if (!rangeInside(el)) {
      // Markierung liegt im Panel: zuletzt gesetzte Stelle, sonst Abschnittsende.
      const last = _lastCaret?.pageId === pageId && el.contains(_lastCaret.range.startContainer)
        && el.contains(_lastCaret.range.endContainer) ? _lastCaret.range : null;
      el.focus({ preventScroll: true });
      const r = last ? last.cloneRange() : document.createRange();
      if (!last) {
        r.selectNodeContents(el);
        r.collapse(false);
      }
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    } else {
      el.focus({ preventScroll: true });
    }
    this.onBlockClipboard(block, pasteEventFor(entry.html, el), 'paste');
    return true;
  },
};
