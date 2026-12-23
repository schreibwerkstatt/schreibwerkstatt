// Formular der Stilmarkierungen (An/Aus, vier Kategorien, Satzlänge,
// Wiederholungsabstand) — ein Baustein für «Profil & Einstellungen»
// (user-settings-general.html, globale Einstellung) und die Bucheinstellungen
// (book-settings-aids.html, Übersteuerung je Buch). Markup:
// partials/style-marks-form.html.
//
// Verwendung: die Einbettungsstelle reicht einen Getter auf das Prefs-Objekt
// herein, das Formular schreibt per x-model direkt in dessen Felder:
//
//   <div x-data="styleMarksForm(() => userSettingsStyleMarks)">
//     <!-- @include style-marks-form -->
//   </div>

import { STYLE_KINDS, SENTENCE_MAX, REP_WINDOW } from './shared/style-analysis.js';

export function styleMarksFormData(getPrefs) {
  return {
    get sm() { return getPrefs(); },
    smKinds() { return STYLE_KINDS; },
    smLimits() { return { sentence: SENTENCE_MAX, rep: REP_WINDOW }; },
  };
}

export function registerStyleMarksForm() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('styleMarksForm', (getPrefs) => styleMarksFormData(getPrefs));
}
