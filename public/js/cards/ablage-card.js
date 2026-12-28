// Alpine.data('ablageList') — Leiste «Ablage» (docs/ablage.md): Passagen, die
// aus dem Text genommen und für später aufgehoben wurden, je Buch und für alle
// Mitautoren. Eine Komponente, zwei Einbettungen:
//   host 'notebook'   — Leisten-Slot neben dem Notebook-Editor
//                       (partials/ablage.html, asideSlot === 'ablage')
//   host 'bookEditor' — Panel in der Bucheditor-Karte (partials/book-editor.html,
//                       `ablageOpen` der Karte, rechte Spalte statt Kommentaren)
// Liste, Laden, Suche, Notiz, Live-Abgleich, Löschen: ablage/ablage-list.js.
// Kopieren, Einfügen in die Leiste und Ziehen: ablage/ablage-dnd.js.
// Hier nur der Adapter auf den jeweiligen Editor — ob und wie an der
// Cursor-Position eingefügt wird. Einfügen: HTML holen (die Liste trägt keins),
// über den Host einfügen, danach den Vermerk «eingefügt» setzen. Der Focus-Editor hat keine Ablage (stabilisiert; im
// Fokusmodus ist die Leiste ausgeblendet).

import { ablageListState, ablageListMethods } from '../ablage/ablage-list.js';
import { ablageDndState, ablageDndMethods } from '../ablage/ablage-dnd.js';
import { installPassageTransfer } from '../ablage/ablage-transfer.js';
import { selectedBookId } from './book-guard.js';
import { stashNeedsNotebook } from '../ablage/ablage-text.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { EVT } from '../events.js';
import { watchFilterUsage } from '../filter-usage.js';

const HOSTS = {
  notebook: {
    canInsert() {
      const app = window.__app;
      if (!app?.editMode || app.focusActive || !app.currentPage) return { ok: false, reason: 'ablage.insertNeedsEdit' };
      if (!app.canEdit?.()) return { ok: false, reason: 'ablage.insertNoRight' };
      return { ok: true };
    },
    insert: (entry) => window.__app?.insertStashPassage(entry),
    // Einfüge-Ziel: Buch + offener Abschnitt.
    target: () => `${selectedBookId()}|${window.__app?.currentPage?.id ?? ''}`,
  },
  bookEditor: {
    canInsert(entry) {
      const card = window.__bookEditorCard;
      if (!card?._canEdit?.()) return { ok: false, reason: 'ablage.insertNoRight' };
      if (card.activePageId == null) return { ok: false, reason: 'ablage.insertNeedsBlock' };
      const needsNotebook = typeof entry?.html === 'string' ? stashNeedsNotebook(entry.html) : !!entry?.needs_notebook;
      if (needsNotebook) return { ok: false, reason: 'ablage.insertNeedsNotebook' };
      return { ok: true };
    },
    insert: (entry) => window.__bookEditorCard?.ablageInsertPassage(entry),
    // Einfüge-Ziel: das Buch (der aktive Beitrag darf wechseln, die Passage
    // landet dann an dessen Cursor — im selben Buch).
    target: () => String(selectedBookId()),
  },
};

export function registerAblageCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  installPassageTransfer();
  window.Alpine.data('ablageList', ({ host = 'notebook' } = {}) => ({
    host,
    ...ablageListState(),
    ...ablageDndState(),
    ...actionMenuState(),
    _abortCtrl: null,

    init() {
      this._abortCtrl = new AbortController();
      watchFilterUsage(this, this, [{ scope: 'ablage', defaults: { ablageQuery: '' } }]);
      this._ablageListen(this._abortCtrl.signal);
      if (this.host === 'notebook') this._ablageListenPaste(this.$el, this._abortCtrl.signal);
    },
    destroy() {
      this._abortCtrl?.abort();
      this._ablageAbort?.abort();
    },

    ...ablageListMethods,
    ...ablageDndMethods,
    ...actionMenuMethods,

    ablageCanEdit() {
      return !!window.__app?.canEdit?.();
    },
    ablageCanInsert(entry) {
      return (HOSTS[this.host] || HOSTS.notebook).canInsert(entry);
    },
    async ablageInsert(entry) {
      if (!entry || this.ablageBusyId || !this.ablageCanInsert(entry).ok) return false;
      this.ablageBusyId = entry.id;
      const hostImpl = HOSTS[this.host] || HOSTS.notebook;
      // Ziel vor dem Fetch merken: wechselt währenddessen das Buch (bzw. im
      // Notebook der Abschnitt), gehört die Passage nicht ins neue Ziel.
      const target = hostImpl.target();
      try {
        const html = await this.ablageHtml(entry);
        if (html == null || hostImpl.target() !== target || !this.ablageCanInsert({ ...entry, html }).ok) return false;
        const done = hostImpl.insert({ ...entry, html });
        if (done) this.ablageMarkInserted(entry);
        return !!done;
      } finally {
        this.ablageBusyId = null;
      }
    },
    openAblageMenu(event, entry) {
      this.ablagePrefetch(entry);
      this.openActionMenu(event, 'ablage:' + entry.id, entry, { closeOn: [EVT.BOOK_CHANGED] });
    },
  }));
}
