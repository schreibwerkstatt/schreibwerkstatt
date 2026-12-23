// Erzählperspektive und Erzählzeit: gespeicherter Wert (book_settings) → i18n-Key
// der Anzeige. Geteilt von den Bucheinstellungen (Auswahlfelder, Exposé-Eckdaten)
// und dem Word-Export des Exposés (lib/expose-docx.js über die ESM-Bridge).
// Die ausführlichen Prompt-Labels liegen getrennt in routes/jobs/narrative-labels.js.

export const POV_OPTIONS = [
  { value: 'ich',              key: 'book.settings.pov.ich' },
  { value: 'er_sie_personal',  key: 'book.settings.pov.er_personal' },
  { value: 'er_sie_auktorial', key: 'book.settings.pov.er_auktorial' },
  { value: 'du',               key: 'book.settings.pov.du' },
  { value: 'wir',              key: 'book.settings.pov.wir' },
  { value: 'gemischt',         key: 'book.settings.pov.gemischt' },
];

export const TEMPUS_OPTIONS = [
  { value: 'praeteritum', key: 'book.settings.tempus.praeteritum' },
  { value: 'praesens',    key: 'book.settings.tempus.praesens' },
  { value: 'gemischt',    key: 'book.settings.tempus.gemischt' },
];

/** i18n-Key der Erzählperspektive oder null (nicht gesetzt/unbekannt). */
export function povKey(value) {
  return POV_OPTIONS.find(o => o.value === value)?.key || null;
}
