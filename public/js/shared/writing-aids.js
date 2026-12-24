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
//     styleMarks?: { enabled, cats, sentenceMax, repWindow },
//     repeatIgnore?: string[] }
// `styleMarks` übersteuert die Stilmarkierungen als Ganzes (an/aus, Kategorien,
// Schwellen); Lesbarkeit ist ein eigener Schlüssel, obwohl sie global im selben
// JSON liegt — sie wird unabhängig davon übersteuert.
// `repeatIgnore` übersteuert nichts, sondern ergänzt: Grundformen («kunst»,
// «board»), die der User in diesem Buch nicht als Wortwiederholung sehen will
// (Themenwörter). Nur die Stilmarkierungen lesen sie, nicht die Heatmap — deren
// Werte gelten für alle am Buch.

import { normalizeStyleMarkPrefs } from './style-analysis.js';

const _isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// Obergrenzen der Ignorier-Liste (Server-Cap des JSON: routes/mybooks.js).
export const REPEAT_IGNORE_MAX = 300;
export const REPEAT_IGNORE_WORD_MAX = 60;

/** Ignorier-Liste normalisieren: kleingeschrieben, NFC, ohne Leeres und
 *  Doppelte, Reihenfolge des Hinzufügens, höchstens REPEAT_IGNORE_MAX (die
 *  neuesten bleiben). */
export function normalizeRepeatIgnore(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  for (const v of raw) {
    if (typeof v !== 'string') continue;
    const k = v.normalize('NFC').trim().toLowerCase();
    if (!k || k.length > REPEAT_IGNORE_WORD_MAX) continue;
    seen.delete(k);
    seen.add(k);
  }
  return [...seen].slice(-REPEAT_IGNORE_MAX);
}

/** Übersteuerung mit einem Wort mehr/weniger auf der Ignorier-Liste. */
export function withRepeatIgnore(aids, key, ignored) {
  const a = normalizeWritingAids(aids);
  const k = normalizeRepeatIgnore([key])[0];
  if (!k) return a;
  const list = (a.repeatIgnore || []).filter(w => w !== k);
  if (ignored) list.push(k);
  const out = { ...a };
  delete out.repeatIgnore;
  return normalizeWritingAids(list.length ? { ...out, repeatIgnore: list } : out);
}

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
  const ignore = normalizeRepeatIgnore(src.repeatIgnore);
  if (ignore.length) out.repeatIgnore = ignore;
  return out;
}

/** Übersteuert die Übersteuerung überhaupt etwas? Die Ignorier-Liste zählt
 *  nicht: sie ergänzt, statt eine globale Einstellung zu ersetzen. */
export function hasWritingAids(raw) {
  return Object.keys(normalizeWritingAids(raw)).some(k => k !== 'repeatIgnore');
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
    repeatIgnore: o.repeatIgnore || [],
  };
}
