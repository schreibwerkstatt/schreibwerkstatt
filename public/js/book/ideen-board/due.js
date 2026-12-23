// Fälligkeit einer Idee im Ideen-Board setzen/entfernen: Picker-Popover am
// Trigger (Plakette auf Karte/Listenzeile oder Aktionsmenü), ein Datumsfeld,
// Schnellwahl «Heute»/«In einer Woche». Ein Schreibweg (`_patchIdee`), als
// `idee-fields`-Record in der Historie. Die Ideen-Karte zeigt die Fälligkeit
// nur an (ideen-methods-shared.js#ideeDueLabel).
// `this` = die ideenBoardCard-Instanz.

import { isoAddDays, isValidIsoDay } from '../../utils.js';

export const ideenBoardDue = {
  startDuePicker(ev, idee) {
    if (!idee) return;
    this._openPickerPopover(ev, 'ideenDuePopover', () => this.cancelDue());
    this.dueId = idee.id;
    this.dueDraft = idee.due_date || '';
  },
  cancelDue() {
    this.dueId = null;
    this.dueDraft = '';
    this._releasePickerPopover();
  },
  dueIdee() { return this._findIdee(this.dueId); },
  // Schnellwahl relativ zu heute (App-Zeitzone).
  dueQuick(days) { return isoAddDays(this.todayIso(), days); },
  // '' oder null entfernt den Termin. Unverändert → nur schliessen.
  async saveDue(value = this.dueDraft) {
    const idee = this.dueIdee();
    if (!idee) return;
    const next = value ? String(value) : null;
    if (next && !isValidIsoDay(next)) return;
    if ((idee.due_date || null) === next) { this.cancelDue(); return; }
    const before = this._findIdee(idee.id) || idee;
    const row = await this._patchIdee(idee, { due_date: next });
    if (row) {
      this._recordIdeeFields(before, row, ['due_date']);
      this.cancelDue();
    }
  },
};
