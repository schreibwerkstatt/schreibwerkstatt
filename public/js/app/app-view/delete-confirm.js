// Teil von appViewMethods (siehe Facade app-view.js).
// Lösch-Rückfragen für Abschnitt und Kapitel: EIN Wortlaut für alle Löschorte
// (Seitenleiste, Editor, Buchorganizer). Eigene Methoden, damit der Aufrufer erst
// fragen und danach seine Speicher-Sperre setzen kann
// (book-organizer/crud.js#deletePage).
//
// Hängen Leser-Links am Ziel, nennt die Rückfrage sie samt Kommentaren: beim
// Abschnitt kommen beide mit dem Wiederherstellen zurück, beim Kapitel nicht
// (docs/share-link.md «Löschen des Abschnitts»).
import { fetchJson } from './_shared.js';

// So lange darf die Nachfrage den Dialog aufhalten; danach fragt er ohne Zahlen.
const USAGE_TIMEOUT_MS = 2500;

export const deleteConfirmMethods = {
  confirmDeletePage(name = '', pageId = null) {
    return this._confirmDelete(this.t('bookOrganizer.confirmDeletePage', { name }), [['page', pageId]]);
  },

  /** Leeres Kapitel. */
  confirmDeleteChapter(name = '', chapterId = null) {
    return this._confirmDelete(this.t('bookOrganizer.confirmDeleteChapter', { name }), [['chapter', chapterId]]);
  },

  /** Kapitel mit genau einem Abschnitt: eine Zeile, ein Löschen für beides. */
  confirmDeleteSingleChapter(name = '', { chapterId = null, pageId = null } = {}) {
    return this._confirmDelete(this.t('pagetreeCtx.confirmDeleteSingleChapter', { name }), [['page', pageId], ['chapter', chapterId]]);
  },

  async _confirmDelete(message, targets) {
    const notes = await Promise.all(targets.map(([kind, id]) => this._shareLossNote(kind, id)));
    return this.appConfirm({
      message: [message, ...notes.filter(Boolean)].join('\n\n'),
      confirmLabel: this.t('common.delete'),
      cancelLabel: this.t('common.cancel'),
      danger: true,
    });
  },

  // '' ohne Leser-Link — und ebenso, wenn die Zahl nicht zu holen ist (offline,
  // Fehler): eine Rückfrage ohne Zusatz ist besser als keine.
  async _shareLossNote(kind, id) {
    if (!Number.isInteger(Number(id)) || Number(id) <= 0 || (typeof navigator !== 'undefined' && navigator.onLine === false)) return '';
    let usage = null;
    try {
      usage = await fetchJson(`/share/api/usage?kind=${kind}&id=${id}`, { signal: AbortSignal.timeout(USAGE_TIMEOUT_MS) });
    } catch { return ''; }
    if (!(usage?.links > 0)) return '';
    return this.t(`share.deleteNote.${kind}`, {
      links: this.tn('share.deleteNote.links', usage.links),
      comments: this.tn('share.deleteNote.comments', usage.comments || 0),
    });
  },
};
