// Teil von bookSettingsMethods (siehe Facade book-settings.js).
// Reiter «Schreibhilfen»: Namen vervollständigen, Lesbarkeit je Absatz und
// Stilmarkierungen des Notebook-Editors für dieses Buch abweichend von «Profil &
// Einstellungen». Gilt nur für den angemeldeten User (book_shelf.writing_aids,
// Regel: shared/writing-aids.js). Eigener Schreibpfad
// `PATCH /me/books/:book_id/writing-aids`, den der Kopf-Knopf mitschreibt
// (save-paths.js).
//
// Formularform: je Schalter 'global' | 'on' | 'off'; Stilmarkierungen
// 'global' | 'own' plus das ganze Prefs-Objekt (vorbefüllt mit der globalen
// Einstellung, damit «Eigene» dort beginnt, wo man herkommt).

import { fetchJson } from '../../utils/net.js';
import { tFetchError } from '../../i18n.js';
import { normalizeStyleMarkPrefs } from '../../shared/style-analysis.js';
import { normalizeWritingAids } from '../../shared/writing-aids.js';
import { patchBookWritingAids, rememberBookWritingAids } from '../../writing-aids.js';

const _tri = (v) => (v === true ? 'on' : v === false ? 'off' : 'global');
const _fromTri = (v) => (v === 'on' ? true : v === 'off' ? false : undefined);

function _globalStyleMarks() {
  return normalizeStyleMarkPrefs(window.Alpine?.store('shell')?.styleMarksGlobal);
}

export function emptyWritingAidsForm() {
  const { enabled, cats, sentenceMax, repWindow, skipDialog } = _globalStyleMarks();
  return {
    nameAutocomplete: 'global',
    readability: 'global',
    styleMarksMode: 'global',
    styleMarks: { enabled, cats: { ...cats }, sentenceMax, repWindow, skipDialog },
  };
}

export const writingAidsMethods = {
  _applyWritingAidsForm(aids) {
    const o = normalizeWritingAids(aids);
    const form = emptyWritingAidsForm();
    form.nameAutocomplete = _tri(o.nameAutocomplete);
    form.readability = _tri(o.readability);
    if (o.styleMarks) {
      form.styleMarksMode = 'own';
      form.styleMarks = { ...o.styleMarks, cats: { ...o.styleMarks.cats } };
    }
    this.bookAids = form;
    this.bookAidsLoaded = true;
    this._markClean('aids');
  },

  /** Formular → Übersteuerung (nur was nicht «wie global» ist). */
  _aidsSnapshot() {
    const f = this.bookAids || {};
    return normalizeWritingAids({
      nameAutocomplete: _fromTri(f.nameAutocomplete),
      readability: _fromTri(f.readability),
      styleMarks: f.styleMarksMode === 'own' ? f.styleMarks : undefined,
    });
  },

  /** Was gespeichert wird: jeder Schlüssel des Formulars, `null` = wie global.
   *  Die Ignorier-Liste der Wortwiederholung ist kein Feld des Reiters und bleibt
   *  auf dem Server unberührt. */
  _aidsPatch() {
    return { set: { nameAutocomplete: null, readability: null, styleMarks: null, ...this._aidsSnapshot() } };
  },

  async loadBookWritingAidsForm(bookId) {
    this.bookAidsLoaded = false;
    try {
      const data = await fetchJson(`/me/books/${encodeURIComponent(bookId)}/writing-aids`);
      // Auch für den Editor: frischer Stand des Buchs.
      rememberBookWritingAids(bookId, data?.writing_aids);
      if (!this._isFormBook(bookId)) return;
      this._applyWritingAidsForm(data?.writing_aids);
    } catch (e) {
      if (this._isFormBook(bookId)) this.aidsError = tFetchError(e);
    }
  },

  async saveWritingAids(bookId = this._formBookId) {
    if (!bookId || !this.bookAidsLoaded) return false;
    this.aidsSaving = true;
    this.aidsSaved = false;
    this.aidsError = '';
    const sent = this._snapKey('aids');
    try {
      const saved = await patchBookWritingAids(bookId, this._aidsPatch());
      if (this._isFormBook(bookId)) this._settleSave('aids', sent, () => this._applyWritingAidsForm(saved));
      this.aidsSaved = true;
      this._flash('aidsSaved');
      return true;
    } catch (e) {
      this.aidsError = tFetchError(e);
      return false;
    } finally {
      this.aidsSaving = false;
    }
  },

  /** Alles auf «wie global» (gespeichert wird über den Kopf-Knopf). */
  resetWritingAidsForm() {
    const form = emptyWritingAidsForm();
    this.bookAids = form;
  },

  writingAidsHasOverride() {
    return Object.keys(this._aidsSnapshot()).length > 0;
  },

  /** Optionen eines An/Aus-Schalters; «Wie global» nennt den globalen Wert. */
  writingAidsTriOptions(key) {
    const app = window.__app;
    const shell = window.Alpine?.store('shell');
    const globalOn = key === 'nameAutocomplete'
      ? shell?.nameAutocompleteGlobal === true
      : shell?.styleMarksGlobal?.readability === true;
    return [
      { value: 'global', label: app.t(globalOn ? 'writingAids.globalOn' : 'writingAids.globalOff') },
      { value: 'on', label: app.t('writingAids.on') },
      { value: 'off', label: app.t('writingAids.off') },
    ];
  },

  writingAidsStyleOptions() {
    const app = window.__app;
    const on = window.Alpine?.store('shell')?.styleMarksGlobal?.enabled === true;
    return [
      { value: 'global', label: app.t(on ? 'writingAids.globalOn' : 'writingAids.globalOff') },
      { value: 'own', label: app.t('writingAids.own') },
    ];
  },
};
