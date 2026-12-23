// Ablage im Notebook-Editor (docs/ablage.md): Markierung «In Ablage verschieben»
// (Bubble) und eine abgelegte Passage an der Cursor-Position einfügen (Leiste
// «Ablage», cards/ablage-card.js). Notebook-only — im Fokusmodus fasst keiner
// der beiden Wege etwas an (Focus-Editor stabilisiert, docs/stabilisiert.md).
//
// Verschieben: ERST ablegen (POST), DANN im Text entfernen. Scheitert das
// Ablegen, bleibt der Text stehen. Hat sich die Markierung während des Requests
// verändert (weitergetippt, Seite gewechselt, Remote-Merge), bleibt der Text
// ebenfalls stehen — die Passage liegt dann trotzdem in der Ablage, der Hinweis
// sagt es. Entfernen ist ein eigener Undo-Schritt; Undo holt den Text zurück,
// die Passage bleibt in der Ablage.
//
// Einfügen läuft über den Paste-Pfad (`_onEditPaste`) mit der editor-eigenen
// Clipboard-Fassung — eigener Undo-Schritt, eine Markierung wird ersetzt,
// Blockgrenzen/atomare Blöcke/Bildkopien wie beim Einfügen aus der Zwischenablage.

import { editorHost } from './_shared.js';
import { deleteRangeClean } from '../line-merge.js';
import { passageFromRange, pasteEventFor } from '../../../ablage/ablage-html.js';
import { postStash, stashErrorMessage, stashToast } from '../../../ablage/ablage-list.js';
import { tRaw } from '../../../i18n.js';

function _rangeIn(editEl) {
  const sel = document.getSelection();
  if (!editEl || !sel?.rangeCount) return null;
  const range = sel.getRangeAt(0);
  return editEl.contains(range.startContainer) && editEl.contains(range.endContainer) ? range : null;
}

export const stashMethods = {
  async moveSelectionToStash() {
    const app = editorHost();
    if (!app?.editMode || app.focusActive || this._stashBusy) return;
    const editEl = this._getEditEl();
    const range = _rangeIn(editEl);
    if (!range || range.collapsed) return;
    const passage = passageFromRange(range);
    if (!passage) return;
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    const pageId = app.currentPage?.id;
    // Live-Range: wird jede Änderung im markierten Bereich mitgehen — darüber
    // erkennt der Rückweg, ob noch dieselbe Passage dasteht.
    const kept = range.cloneRange();
    this._stashBusy = true;
    try {
      await postStash(bookId, { html: passage.html, pageId: Number.isInteger(pageId) ? pageId : null });
    } catch (e) {
      stashToast(stashErrorMessage(e), 'err');
      return;
    } finally {
      this._stashBusy = false;
    }
    const same = app.editMode && !app.focusActive && app.currentPage?.id === pageId
      && this._getEditEl() === editEl && kept.startContainer.isConnected
      && editEl.contains(kept.startContainer) && kept.toString() === passage.text;
    if (!same) {
      stashToast(tRaw('ablage.movedKept'), 'warn');
      return;
    }
    editEl.focus({ preventScroll: true });
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(kept);
    this._historyPushNow?.();
    if (!deleteRangeClean(editEl)) document.execCommand('delete');
    this._markEditDirty();
    this._historyPushNow?.();
    stashToast(tRaw('ablage.moved'), 'ok');
  },

  // Aus der Leiste. Ohne Caret im Text: an die zuletzt gemerkte Stelle
  // (aside-hotkeys.js#returnFromAside), sonst ans Ende.
  insertStashPassage(entry) {
    const app = editorHost();
    if (!entry?.html || !app?.editMode || app.focusActive) return false;
    const editEl = this._getEditEl();
    if (!editEl) return false;
    if (!_rangeIn(editEl)) app.returnFromAside?.();
    if (!_rangeIn(editEl)) {
      const end = document.createRange();
      end.selectNodeContents(editEl);
      end.collapse(false);
      const sel = document.getSelection();
      sel.removeAllRanges();
      sel.addRange(end);
    }
    editEl.focus({ preventScroll: true });
    this._onEditPaste(pasteEventFor(entry.html));
    return true;
  },
};
