// Alpine.store('kontinuitaet') — die Kontinuitäts-Befunde des offenen Buchs für
// alle, die sie ausserhalb der Karte brauchen: Knopf mit Anzahl im Kopf des
// Notebook-Editors, Leiste daneben, Palette. Quelle ist dieselbe Route wie für die
// Karte; lädt die Karte, übergibt sie ihr Ergebnis hier (`accept`), und beide
// halten dasselbe Objekt — «erledigt» an einem Ort gilt sofort am anderen.
//
// Geladen wird beim ersten Abschnitt eines Buchs (`ensure`, app-view/badges.js),
// beim Öffnen der Leiste und nach einem Lauf, der Befunde schreibt
// (app-jobs-core.js#_onJobFinished), nicht beim Start der App.
//
// «Im Abschnitt» heisst: Stelle A oder B ist dort verankert (page_a_id/page_b_id).

import { fetchJson } from '../utils.js';
import { isSelectedBook, selectedBookId } from './book-guard.js';

export const isOpenIssue = (i) => !i.resolved && !i.dismissed && !i.discarded;
export const issueOnPage = (i, pageId) => pageId != null && (i.page_a_id === pageId || i.page_b_id === pageId);

export const kontinuitaetStore = {
  bookId: null,
  result: null,
  _seq: 0,

  /** Befunde des gewählten Buchs; die eines anderen zählen nicht. */
  issues() {
    return isSelectedBook(this.bookId) ? (this.result?.issues || []) : [];
  },
  openCount(pageId) {
    return this.issues().filter(i => isOpenIssue(i) && issueOnPage(i, pageId)).length;
  },
  /** Offene Befunde, deren Stellen in keinem Abschnitt verankert sind. */
  unplacedCount() {
    return this.issues().filter(i => isOpenIssue(i) && i.page_a_id == null && i.page_b_id == null).length;
  },

  accept(bookId, data) {
    this._seq += 1;
    this.bookId = bookId;
    this.result = data || null;
  },

  ensure() {
    if (this.bookId != null && isSelectedBook(this.bookId)) return null;
    return this.load();
  },

  /** false = nicht geladen; der bisherige Stand bleibt stehen. */
  async load() {
    const bookId = selectedBookId();
    if (!bookId) return true;
    const nr = this._seq += 1;
    try {
      const data = await fetchJson('/jobs/kontinuitaet/' + bookId);
      if (nr === this._seq && isSelectedBook(bookId)) this.accept(bookId, data);
      return true;
    } catch (e) {
      console.error('[kontinuitaet-store]', e);
      return false;
    }
  },

  /** Andere Sitzung oder anderes Buch: der alte Stand ist niemandes Befund mehr. */
  reset() {
    this._seq += 1;
    this.bookId = null;
    this.result = null;
  },
};

export function registerKontinuitaetStore() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.store('kontinuitaet', { ...kontinuitaetStore });
}
