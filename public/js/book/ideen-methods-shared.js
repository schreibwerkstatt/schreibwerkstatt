// Methoden, die Ideen-Karte (book/ideen.js) und Ideen-Board (ideen-board/*)
// wortgleich brauchen — EINE Definition, beide spreaden sie. Was je Oberflaeche
// verschieden ist (welche Plaketten nachgezogen werden, welcher Fehlertext),
// liefert die Karte ueber zwei Hooks:
//
//   _afterIdeenRemoved(rows)   — nach dem Loeschen (Zaehler, Memo, Historie)
//   _ideenErrorKey(kind)       — i18n-Key des Fehlers ('delete')
//
// `this` = die jeweilige Karten-Instanz (ideenCard bzw. ideenBoardCard).

import { deleteIdee as removeIdee } from '../repo/ideen-queue.js';
import { ideeStatus, ideeDueState } from './ideen-shared.js';
import { localIsoDate, formatIsoDay } from '../utils.js';
import { clipText } from '../utils/text-clip.js';
import { bookStill } from '../cards/book-guard.js';

export const ideenSharedMethods = {
  statusLabel(s) { return window.__app.t(`ideen.status.${s}`); },
  ideeStatus(idee) { return ideeStatus(idee); },

  // ── Fälligkeit (optional, `due_date` YYYY-MM-DD) ─────────────────────────
  // Plakette in Board (Raster + Liste) und Ideen-Karte: ein Kalendertag,
  // gegen «heute» in der App-Zeitzone gemessen (ideen-shared.js#ideeDueState).
  ideeDueState(idee) { return ideeDueState(idee, localIsoDate()); },
  ideeDueLabel(idee) {
    const app = window.__app;
    const state = this.ideeDueState(idee);
    if (!state) return '';
    if (state === 'today') return app.t('ideen.due.today');
    const date = formatIsoDay(idee.due_date, Alpine.store('shell').uiLocale);
    return app.t(state === 'overdue' ? 'ideen.due.overdue' : 'ideen.due.label', { date });
  },
  // Kurzform für die Spalte «Fällig» der Board-Liste: nur der Tag (der
  // Spaltenkopf sagt schon «Fällig»), Zustand über die Farbe, voller Text im Tooltip.
  ideeDueShort(idee) {
    if (!this.ideeDueState(idee)) return '';
    return formatIsoDay(idee.due_date, Alpine.store('shell').uiLocale, { day: 'numeric', month: 'short', year: 'numeric' });
  },

  // Nach Rueckfrage loeschen (Offline-Warteschlange in repo/ideen-queue.js).
  // true = geloescht.
  async deleteIdee(idee) {
    const still = bookStill();
    const app = window.__app;
    if (!idee) return false;
    if (!await app.appConfirm({
      message: app.t('ideen.confirmDelete', { name: clipText(String(idee.content || '').trim(), 80) }),
      confirmLabel: app.t('common.delete'),
      danger: true,
    })) return false;
    this.busy = true;
    try {
      await removeIdee(idee);
      if (!still()) return false;
      this.ideen = this.ideen.filter(i => i.id !== idee.id);
      this.errorMessage = '';
      this._afterIdeenRemoved?.([idee]);
      return true;
    } catch {
      if (!still()) return false;
      this.errorMessage = app.t(this._ideenErrorKey?.('delete') || 'ideen.error.delete');
      return false;
    } finally {
      this.busy = false;
    }
  },
};
