// Bucheditor: Ablage (docs/ablage.md) — Markierung des aktiven Abschnitts
// ablegen und Passagen am Caret einfügen. Die Leiste selbst ist das geteilte
// Fragment `ablage-list` (cards/ablage-card.js, host 'bookEditor'), hier nur
// die Anbindung an Block, Verlauf und Save-Queue.
//
// Reihenfolge beim Ablegen wie im Notebook-Editor (editor/notebook/edit/stash.js):
// erst serverseitig ablegen, dann entfernen — scheitert das Ablegen, bleibt der
// Text stehen. Entfernen und Einfügen sind je ein Undo-Schritt.
//
// Mutex mit der Kommentar-Leiste: beide belegen die rechte Spalte.

import { passageFromRange, pasteEventFor, stashNeedsNotebook } from '../../ablage/ablage-html.js';
import { postStash, stashErrorMessage, stashToast } from '../../ablage/ablage-list.js';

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

  async moveSelectionToStash() {
    if (!this.canMoveToStash()) return;
    const pageId = this.activePageId;
    const block = this._blockById(pageId);
    const el = this._blockEl(pageId);
    const live = rangeInside(el);
    const passage = passageFromRange(live);
    if (!block || !passage) return;
    const kept = live.cloneRange();
    this._stashBusy = true;
    try {
      await postStash(Alpine.store('nav').selectedBookId, { html: passage.html, pageId });
    } catch (e) {
      stashToast(stashErrorMessage(e), 'err');
      return;
    } finally {
      this._stashBusy = false;
    }
    // Während des Requests verändert (getippt, Block gewechselt): nicht raten,
    // die Passage liegt in der Ablage, der Text bleibt stehen.
    if (this.activePageId !== pageId || !el.isConnected || kept.toString() !== passage.text) {
      stashToast(window.__app.t('ablage.movedKept'), 'warn');
      return;
    }
    el.focus({ preventScroll: true });
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(kept);
    this._historyPushNow(pageId);
    document.execCommand('delete');
    block.html = el.innerHTML;
    this._markBlockDirty(block);
    this._historyPushNow(pageId);
    stashToast(window.__app.t('ablage.moved'), 'ok');
  },

  // Aus dem Panel (ablage-card.js#HOSTS.bookEditor): am Caret des aktiven
  // Abschnitts einfügen, über denselben Paste-Pfad wie Strg+V (Belege und
  // Querverweise bleiben, Strukturblöcke sperrt das Panel vorab).
  ablageInsertPassage(entry) {
    if (!entry?.html || stashNeedsNotebook(entry.html) || !this._canEdit()) return;
    const block = this._blockById(this.activePageId);
    const el = this._blockEl(this.activePageId);
    if (!block || !el) return;
    if (!rangeInside(el)) {
      // Fokus lag im Panel: Caret ans Ende des Abschnitts.
      el.focus({ preventScroll: true });
      const r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    } else {
      el.focus({ preventScroll: true });
    }
    this.onBlockClipboard(block, pasteEventFor(entry.html, el), 'paste');
  },
};
