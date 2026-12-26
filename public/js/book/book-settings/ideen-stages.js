// Teil von bookSettingsMethods (siehe Facade book-settings.js).
// Reiter «Status & Ziele», Abschnitt «Ideen-Board»: welche Stufen das Buch
// verwendet (book_settings.ideen_stages, gilt für alle im Buch). `offen` und
// `erledigt` sind fest, das Formular trägt nur die zuschaltbaren. Eigener
// Schreibpfad `PUT /ideen/stages`, den der Kopf-Knopf mitschreibt
// (save-paths.js); gelesen aus derselben Antwort wie die übrigen
// Bucheinstellungen (settings.js#loadBookSettings).

import { EVT, sendJson } from './_shared.js';
import { tFetchError } from '../../i18n.js';
import { IDEE_OPTIONAL_STATUSES, normalizeIdeeStages } from '../ideen-shared.js';

/** Formularform: { in_arbeit: Boolean, verworfen: Boolean }. */
export function ideenStagesForm(stages = null) {
  const active = normalizeIdeeStages(stages);
  return Object.fromEntries(IDEE_OPTIONAL_STATUSES.map(s => [s, active.includes(s)]));
}

export const ideenStagesMethods = {
  ideenStageOptions() { return IDEE_OPTIONAL_STATUSES; },

  _applyIdeenStages(data) {
    this.bookIdeenStages = ideenStagesForm(data?.ideen_stages);
    this.bookIdeenStagesLoaded = true;
    this._markClean('ideen');
  },

  _ideenStagesSnapshot() {
    return IDEE_OPTIONAL_STATUSES.filter(s => this.bookIdeenStages?.[s]);
  },

  async saveIdeenStages(bookId = this._formBookId) {
    if (!bookId || !this.bookIdeenStagesLoaded) return false;
    this.ideenStagesSaving = true;
    this.ideenStagesSaved = false;
    this.ideenStagesError = '';
    const sent = this._snapKey('ideen');
    try {
      const data = await sendJson('/ideen/stages', 'PUT', { book_id: bookId, stages: this._ideenStagesSnapshot() });
      this._settleSave('ideen', sent);
      this.ideenStagesSaved = true;
      this._flash('ideenStagesSaved');
      // Die Ideen-Karte hält die Stufen je Buch (book/ideen.js#_onStagesChanged).
      window.dispatchEvent(new CustomEvent(EVT.IDEEN_STAGES_CHANGED,
        { detail: { bookId, stages: normalizeIdeeStages(data?.stages) } }));
      return true;
    } catch (e) {
      this.ideenStagesError = tFetchError(e);
      return false;
    } finally {
      this.ideenStagesSaving = false;
    }
  },
};
