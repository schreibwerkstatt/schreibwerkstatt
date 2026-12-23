// Alpine.data('ablageList') — Leiste «Ablage» (docs/ablage.md): Passagen, die
// aus dem Text genommen und für später aufgehoben wurden, je Buch und für alle
// Mitautoren. Eine Komponente, zwei Einbettungen:
//   host 'notebook'   — Leisten-Slot neben dem Notebook-Editor
//                       (partials/ablage.html, asideSlot === 'ablage')
//   host 'bookEditor' — Panel in der Bucheditor-Karte (partials/book-editor.html,
//                       `ablageOpen` der Karte, rechte Spalte statt Kommentaren)
// Liste, Laden, Suche, Notiz, Live-Abgleich, Löschen: ablage/ablage-list.js.
// Hier nur der Adapter auf den jeweiligen Editor — ob und wie an der
// Cursor-Position eingefügt wird. Einfügen: HTML holen (die Liste trägt keins),
// über den Host einfügen, danach den Vermerk «eingefügt» setzen. Der Focus-Editor hat keine Ablage (stabilisiert; im
// Fokusmodus ist die Leiste ausgeblendet).

import { ablageListState, ablageListMethods } from '../ablage/ablage-list.js';
import { stashNeedsNotebook } from '../ablage/ablage-text.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { EVT } from '../events.js';

const HOSTS = {
  notebook: {
    canInsert() {
      const app = window.__app;
      if (!app?.editMode || app.focusActive || !app.currentPage) return { ok: false, reason: 'ablage.insertNeedsEdit' };
      if (!app.canEdit?.()) return { ok: false, reason: 'ablage.insertNoRight' };
      return { ok: true };
    },
    insert: (entry) => window.__app?.insertStashPassage(entry),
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
  },
};

export function registerAblageCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('ablageList', ({ host = 'notebook' } = {}) => ({
    host,
    ...ablageListState(),
    ...actionMenuState(),
    _abortCtrl: null,

    init() {
      this._abortCtrl = new AbortController();
      this._ablageListen(this._abortCtrl.signal);
    },
    destroy() {
      this._abortCtrl?.abort();
      this._ablageAbort?.abort();
    },

    ...ablageListMethods,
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
      try {
        const html = await this.ablageHtml(entry);
        if (html == null || !this.ablageCanInsert({ ...entry, html }).ok) return false;
        const done = (HOSTS[this.host] || HOSTS.notebook).insert({ ...entry, html });
        if (done) this.ablageMarkInserted(entry);
        return !!done;
      } finally {
        this.ablageBusyId = null;
      }
    },
    openAblageMenu(event, entry) {
      this.openActionMenu(event, 'ablage:' + entry.id, entry, { closeOn: [EVT.BOOK_CHANGED] });
    },
  }));
}
