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
//     styleMarks?: { enabled, cats, sentenceMax, repWindow, skipDialog },
//     repeatIgnore?: string[] }
// `styleMarks` übersteuert die Stilmarkierungen als Ganzes (an/aus, Kategorien,
// Schwellen, direkte Rede auslassen); Lesbarkeit ist ein eigener Schlüssel, obwohl sie global im selben
// JSON liegt — sie wird unabhängig davon übersteuert.
// `repeatIgnore` übersteuert nichts, sondern ergänzt: Grundformen («Kunst»,
// «gehen»), die der User in diesem Buch nicht als Wortwiederholung sehen will
// (Themenwörter), in lesbarer Schreibweise für die Liste
// unter «Ausgeschaltete Regeln»; verglichen wird ohne Gross/Klein (`repeatIgnoreKeys`). Nur die Stilmarkierungen lesen sie, nicht die Heatmap — deren
// Werte gelten für alle am Buch.

import { normalizeStyleMarkPrefs, STYLE_KINDS } from './style-analysis.js';

const _isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// Obergrenzen der Ignorier-Liste (Server-Cap des JSON: routes/mybooks.js).
export const REPEAT_IGNORE_MAX = 300;
export const REPEAT_IGNORE_WORD_MAX = 60;

/** Ignorier-Liste normalisieren: NFC, ohne Leeres und Doppelte (Gross/Klein
 *  gleich, die neueste Schreibweise gilt), Reihenfolge des Hinzufügens,
 *  höchstens REPEAT_IGNORE_MAX (die neuesten bleiben). */
export function normalizeRepeatIgnore(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Map();   // Vergleichsschlüssel → Schreibweise
  for (const v of raw) {
    if (typeof v !== 'string') continue;
    const w = v.normalize('NFC').trim();
    if (!w || w.length > REPEAT_IGNORE_WORD_MAX) continue;
    const k = w.toLowerCase();
    seen.delete(k);
    seen.set(k, w);
  }
  return [...seen.values()].slice(-REPEAT_IGNORE_MAX);
}

/** Vergleichsschlüssel einer Ignorier-Liste (Gross/Klein gleich) — für
 *  shared/style-analysis.js#analyzeStyleText `ignoreKeys`. Mit `repKey`
 *  (./repetition-key.js) zählt die Grundform mit: ein Wort, das vor dem Laden des
 *  Lexikons ignoriert wurde, steht als Wortform in der Liste («Häusern»).
 *  Klein Gespeichertes sagt nichts über die Wortart («fall» kann «der Fall» sein)
 *  und gilt darum wie ein Wort am Satzanfang — sonst fiele «fallen» mit weg. */
export function repeatIgnoreKeys(list, repKey = null) {
  const out = new Set();
  for (const w of normalizeRepeatIgnore(list)) {
    const k = w.toLowerCase();
    out.add(k);
    if (repKey) out.add(repKey(k, w, w[0] === k[0]));
  }
  return out;
}

/** Übersteuerung mit einem Wort mehr/weniger auf der Ignorier-Liste. */
export function withRepeatIgnore(aids, word, ignored) {
  const a = normalizeWritingAids(aids);
  const [added] = normalizeRepeatIgnore([word]);
  if (!added) return a;
  const k = added.toLowerCase();
  const list = (a.repeatIgnore || []).filter(w => w.toLowerCase() !== k);
  if (ignored) list.push(added);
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
    const { enabled, cats, sentenceMax, repWindow, skipDialog } = normalizeStyleMarkPrefs(src.styleMarks);
    out.styleMarks = { enabled, cats, sentenceMax, repWindow, skipDialog };
  }
  const ignore = normalizeRepeatIgnore(src.repeatIgnore);
  if (ignore.length) out.repeatIgnore = ignore;
  return out;
}

/** Teil-Änderung auf den Stand eines Buchs anwenden: `set` = Schlüssel → neuer
 *  Wert (`null` = wieder wie global; `styleMarks` darf ein Ausschnitt sein und
 *  ergänzt den Bestand), `repeatIgnore` = `{ word, ignored }`. Der Server
 *  rechnet damit auf seinem Stand: Geräte und schnelle Klicks nehmen sich
 *  nichts weg. */
export function patchWritingAids(current, { set, repeatIgnore } = {}) {
  const a = normalizeWritingAids(current);
  const out = { ...a };
  for (const k of ['nameAutocomplete', 'readability', 'styleMarks']) {
    if (!_isObj(set) || !(k in set)) continue;
    if (set[k] === null) delete out[k];
    else if (k === 'styleMarks' && _isObj(set[k]) && !a.styleMarks && typeof set[k].enabled !== 'boolean') {
      // Ausschnitt ohne Bestand (inzwischen «wie global» gestellt): bliebe eine
      // Übersteuerung mit lauter Vorgaben, also aus.
      continue;
    } else if (k === 'styleMarks' && _isObj(set[k]) && a.styleMarks) {
      out[k] = { ...a.styleMarks, ...set[k], cats: { ...a.styleMarks.cats, ...set[k].cats } };
    } else out[k] = set[k];
  }
  return repeatIgnore ? withRepeatIgnore(out, repeatIgnore.word, repeatIgnore.ignored !== false) : normalizeWritingAids(out);
}

/** Alles im Abschnitt ausgeblendet: jede Kategorie und die Lesbarkeit. */
export const SECTION_HIDE_ALL = 'all';
/** Was sich je Abschnitt ausblenden lässt (Tabelle page_style_hidden, `kind`). */
export const SECTION_HIDE_KINDS = Object.freeze([SECTION_HIDE_ALL, ...STYLE_KINDS, 'readability']);

/** Ausgeblendete Prüfungen eines Abschnitts: nur bekannte Werte, feste Folge. */
export function normalizeSectionHidden(raw) {
  return Array.isArray(raw) ? SECTION_HIDE_KINDS.filter(k => raw.includes(k)) : [];
}

/** Wirksame Stilmarkierungen im Abschnitt: die des Buchs (`resolveWritingAids`)
 *  ohne das dort Ausgeblendete. Nur abschalten, nie einschalten. */
export function stylePrefsInSection(prefs, hidden) {
  const off = normalizeSectionHidden(hidden);
  if (!off.length) return prefs;
  const all = off.includes(SECTION_HIDE_ALL);
  const cats = { ...prefs.cats };
  for (const k of STYLE_KINDS) if (off.includes(k)) cats[k] = false;
  return {
    ...prefs,
    cats,
    enabled: !all && prefs.enabled === true,
    readability: !all && !off.includes('readability') && prefs.readability === true,
  };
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
