'use strict';
// Eingangspruefung fuer Quellen-Bodys, geteilt von routes/sources.js (Formular,
// Import) und routes/capture.js (Browser-Erweiterung).
//
// Warum vor der DB-Schicht: `db/sources.js#_values` waehlt bei einem Fremdwert
// stillschweigend den Default (csl_type → 'book'). Fuer die API ist ein 400 die
// ehrlichere Antwort — sonst speichert ein Client scheinbar erfolgreich einen
// Typ, den er nie zurueckbekommt.
//
// Kennungen (ISBN, DOI, Link, Werktitel) prueft lib/source-ids.js. Zwei
// Haltungen dazu, je nach Weg:
//   streng   Formular (POST/PUT /sources): 400 mit dem Feld — der User sitzt
//            davor und kann die Eingabe korrigieren.
//   tolerant Erfassen aus dem Browser und BibTeX/RIS-Import: der unbrauchbare
//            Wert faellt weg (`dropInvalidIdentifiers`), der Rest der Quelle
//            wird angelegt. Eine Webseite oder ein Fremd-Export mit kaputter
//            ISBN ist trotzdem ein brauchbarer Nachweis; ein 400 nach dem
//            Klick in der Erweiterung hinterliesse gar nichts.

const { CSL_TYPES, normalizePersons, str } = require('../db/sources/shared');
const { parseIssuedDate } = require('./issued-date');
const { badIdentifierFields, identifierError } = require('./source-ids');
const { isCorporateName } = require('./corporate-name');

const _PERSON_KEYS = ['family', 'given', 'literal'];

/** Ein Personen-Element: String oder Objekt, dessen Namensteile Strings (oder
 *  leer) sind. Ein Objekt als Namensteil wuerde sonst als „[object Object]"
 *  im Verzeichnis landen. */
function _personShapeOk(p) {
  if (typeof p === 'string') return true;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
  return _PERSON_KEYS.every(k => p[k] == null || typeof p[k] === 'string');
}

/** Feldpruefung. Gibt `null` (ok) oder den Fehler-Body zurueck.
 *  `identifiers: false` ueberspringt die Kennungen — der Aufrufer hat sie vorher
 *  mit dropInvalidIdentifiers bereinigt (tolerante Wege). */
function validateSourceBody(body, { identifiers = true } = {}) {
  if (body.csl_type !== undefined && !CSL_TYPES.includes(String(body.csl_type))) {
    return { error_code: 'INVALID_VALUE', params: { field: 'csl_type', allowed: CSL_TYPES.join(', ') } };
  }
  for (const key of ['authors', 'editors']) {
    const v = body[key];
    if (v === undefined || v === null) continue;
    if (!Array.isArray(v)) {
      return { error_code: 'INVALID_VALUE', params: { field: key, allowed: 'array' } };
    }
    if (!v.every(_personShapeOk)) {
      return { error_code: 'INVALID_VALUE', params: { field: key, allowed: 'string | {family, given} | {literal}' } };
    }
  }
  if (body.tags !== undefined && body.tags !== null) {
    if (!Array.isArray(body.tags) || body.tags.some(t => typeof t !== 'string')) {
      return { error_code: 'INVALID_VALUE', params: { field: 'tags', allowed: 'string[]' } };
    }
  }
  // Strikt: der String "0" waere in JS truthy und archivierte die Quelle.
  for (const key of ['archived', 'authors_et_al', 'editors_et_al']) {
    if (body[key] !== undefined && body[key] !== null && ![true, false, 0, 1].includes(body[key])) {
      return { error_code: 'INVALID_VALUE', params: { field: key, allowed: 'true, false, 0, 1' } };
    }
  }
  if (body.issued_date != null && String(body.issued_date).trim() && !parseIssuedDate(body.issued_date)) {
    return { error_code: 'INVALID_VALUE', params: { field: 'issued_date', allowed: 'YYYY-MM-DD | TT.MM.JJJJ' } };
  }
  if (identifiers) return identifierError(body);
  return null;
}

/** Tolerante Wege: Kopie des Bodys ohne unbrauchbare Kennungen (Feld → null)
 *  plus die Liste der verworfenen Felder (fuer das Log). */
function dropInvalidIdentifiers(body) {
  const dropped = badIdentifierFields(body);
  if (!dropped.length) return { body, dropped };
  const out = { ...body };
  for (const f of dropped) out[f] = null;
  return { body: out, dropped };
}

/** Personen, die ein Client schon in Vor-/Nachname zerlegt hat, obwohl der
 *  Name eine Koerperschaft ist (`{given: 'Contributors to Wikimedia', family:
 *  'projects'}` aus den Seiten-Metadaten der Erweiterung) → `{literal}`.
 *  Erkennung: public/js/sources/corporate-name.js (ueber lib/corporate-name.js).
 *
 *  Nur fuer Wege, deren Zerlegung kein Mensch gesehen hat (POST /capture) —
 *  NICHT in normalizePersons: im Formular hat der User Vor- und Nachname
 *  bewusst getrennt, und die Heuristik hielte auch «Mary Staff» oder
 *  «Hans Samt» fuer eine Organisation, ohne dass er es verhindern koennte. */
function literalizeCorporatePersons(list) {
  if (!Array.isArray(list)) return list;
  return list.map(p => {
    if (!p || typeof p !== 'object' || Array.isArray(p) || p.literal) return p;
    const parts = [p.given, p.family].filter(v => typeof v === 'string' && v.trim()).map(v => v.trim());
    if (typeof p.family !== 'string' || !parts.length) return p;
    const full = parts.join(' ');
    return isCorporateName(full) ? { literal: full } : p;
  });
}

/** Eine Quelle braucht mindestens einen Titel oder eine Person — sonst entsteht
 *  ein Verzeichniseintrag, der nichts benennt. Geprueft auf den Werten, die die
 *  DB-Schicht tatsaechlich speichert (db/sources/shared.js#normalizePersons):
 *  `authors: [" "]` oder `[{ family: {} }]` benennen niemanden. */
function hasSourceIdentity(src) {
  if (str(src.title)) return true;
  const persons = [
    ...normalizePersons(Array.isArray(src.authors) ? src.authors : []),
    ...normalizePersons(Array.isArray(src.editors) ? src.editors : []),
  ];
  return persons.length > 0;
}

module.exports = { validateSourceBody, dropInvalidIdentifiers, hasSourceIdentity, literalizeCorporatePersons };
