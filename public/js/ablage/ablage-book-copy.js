// Ablage-Leiste: «In anderes Buch kopieren» (docs/ablage.md). Picker-Popover am
// Eintrag, Markup partials/ablage-book-copy.html. Kopiert auf dem Server
// (POST /stash/:book_id/:id/copy) — Bilder, Notiz und Quellen kommen dort mit.

import { tRaw } from '../i18n.js';
import { sendJson } from '../utils/net.js';
import { writableBookOptions } from '../book-options.js';
import { pickerPopoverMethods, pickerPopoverState } from '../picker-popover.js';
import { selectedBookId as _bookId } from '../cards/book-guard.js';
import { stashErrorMessage, stashToast } from './ablage-list.js';

export const ablageBookCopyState = () => ({
  ...pickerPopoverState(),
  bookCopyEntry: null,
  bookCopyTarget: '',
  bookCopyBusy: false,
});

export const ablageBookCopyMethods = {
  ...pickerPopoverMethods,

  ablageBookOptions() {
    const nav = window.Alpine.store('nav');
    return writableBookOptions(nav.books, nav.selectedBookId);
  },

  openBookCopy(entry) {
    if (!entry) return;
    this.bookCopyEntry = entry;
    this.bookCopyTarget = '';
    this._openPickerPopover(this.actionMenuAnchor(), 'ablageBookCopy', () => this.cancelBookCopy());
  },

  cancelBookCopy() {
    this.bookCopyEntry = null;
    this.bookCopyTarget = '';
    this._releasePickerPopover();
  },

  async applyBookCopy() {
    const entry = this.bookCopyEntry;
    const target = Number(this.bookCopyTarget);
    if (!entry || !target || this.bookCopyBusy) return;
    const book = this.ablageBookOptions().find((o) => Number(o.value) === target)?.label || '';
    this.bookCopyBusy = true;
    try {
      await sendJson(`/stash/${_bookId()}/${entry.id}/copy`, 'POST', { target_book_id: target });
      if (this.bookCopyEntry === entry) this.cancelBookCopy();
      stashToast(tRaw('ablage.copiedToBook', { book }), 'ok');
    } catch (e) {
      if (e?.status === 404) this.ablageEntries = this.ablageEntries.filter((x) => x.id !== entry.id);
      stashToast(stashErrorMessage(e, 'ablage.error.copyToBook'), 'err');
    } finally {
      this.bookCopyBusy = false;
    }
  },
};
