// Schreibhilfen des Notebook-Editors je Buch übersteuern: Namen vervollständigen,
// Lesbarkeit je Absatz, Stilmarkierungen. Global gelten die Benutzereinstellungen
// (app_users.name_autocomplete, app_users.style_marks); pro Buch und Person kann
// `book_shelf.writing_aids` einzelne davon übersteuern. Eine Regel für Browser
// und Server (db/book-shelf.js lädt das Modul über esmSync).
//
// Form der Übersteuerung — nur gesetzte Schlüssel übersteuern, ein fehlender
// Schlüssel heisst «wie global»:
//   { nameAutocomplete?: boolean,
//     readability?: boolean,
//     styleMarks?: { enabled, cats, sentenceMax, repWindow } }
// `styleMarks` übersteuert die Stilmarkierungen als Ganzes (an/aus, Kategorien,
// Schwellen); Lesbarkeit ist ein eigener Schlüssel, obwohl sie global im selben
// JSON liegt — sie wird unabhängig davon übersteuert.

import { normalizeStyleMarkPrefs } from './style-analysis.js';

const _isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** Übersteuerung normalisieren: unbekannte Schlüssel und ungültige Werte fallen
 *  weg; `{}` = nichts übersteuert. */
export function normalizeWritingAids(raw) {
  const src = _isObj(raw) ? raw : {};
  const out = {};
  if (typeof src.nameAutocomplete === 'boolean') out.nameAutocomplete = src.nameAutocomplete;
  if (typeof src.readability === 'boolean') out.readability = src.readability;
  if (_isObj(src.styleMarks)) {
    const { enabled, cats, sentenceMax, repWindow } = normalizeStyleMarkPrefs(src.styleMarks);
    out.styleMarks = { enabled, cats, sentenceMax, repWindow };
  }
  return out;
}

/** Übersteuert die Übersteuerung überhaupt etwas? */
export function hasWritingAids(raw) {
  return Object.keys(normalizeWritingAids(raw)).length > 0;
}

/** Wirksame Werte im Buch: globale Einstellung, darüber die des Buchs.
 *  `global` = { nameAutocomplete, styleMarks } wie in den Benutzereinstellungen. */
export function resolveWritingAids(global, override) {
  const g = normalizeStyleMarkPrefs(global?.styleMarks);
  const o = normalizeWritingAids(override);
  const styleMarks = normalizeStyleMarkPrefs({
    ...g,
    ...(o.styleMarks || {}),
    readability: o.readability ?? g.readability === true,
  });
  return {
    nameAutocomplete: o.nameAutocomplete ?? global?.nameAutocomplete === true,
    styleMarks,
  };
}
