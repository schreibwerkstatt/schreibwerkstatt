'use strict';
// Kennungen einer Quelle pruefen: ISBN (Form + Pruefziffer), DOI (Form),
// Link (nur http/https) und der Werktitel, der keine blosse Webadresse sein darf.
//
// Ein Ort fuer die Frage „ist dieser Wert als Kennung brauchbar?" — gelesen von
// der Feldpruefung der Schreibwege (lib/source-validate.js: Formular, Erfassen
// aus dem Browser, BibTeX/RIS-Import) und vom PDF-Scan (lib/source-pdf-ident.js).
// Pure, ohne DB.

const { normalizeDoi, normalizeIsbn } = require('./source-lookup');
const { URL_MAX } = require('./research-validate');

/** Pruefziffer einer normalisierten ISBN (ohne Bindestriche, `X` gross).
 *  normalizeIsbn prueft nur die Form — eine zehnstellige Telefonnummer oder ein
 *  Platzhalter wie 1020304050 kaeme sonst durch. */
function isbnChecksumOk(isbn) {
  if (/^\d{9}[\dX]$/.test(isbn)) {
    let sum = 0;
    for (let i = 0; i < 10; i++) {
      const d = isbn[i] === 'X' ? 10 : Number(isbn[i]);
      sum += d * (10 - i);
    }
    return sum % 11 === 0;
  }
  if (/^\d{13}$/.test(isbn)) {
    let sum = 0;
    for (let i = 0; i < 13; i++) sum += Number(isbn[i]) * (i % 2 ? 3 : 1);
    return sum % 10 === 0;
  }
  return false;
}

/** ISBN-10/13 mit gueltiger Pruefziffer (Bindestriche/Leerzeichen erlaubt). */
function isValidIsbn(raw) {
  const isbn = normalizeIsbn(raw);
  return !!isbn && isbnChecksumOk(isbn);
}

/** DOI in der Form `10.NNNN/…` (auch als doi.org-Link oder mit `doi:`-Praefix). */
function isValidDoi(raw) {
  return !!normalizeDoi(raw);
}

/** Link nur als http(s) und hoechstens URL_MAX Zeichen — derselbe Deckel wie
 *  beim Erfassen und im Recherche-Board, damit keine Adresse beim Speichern
 *  gekuerzt werden muss. */
function isHttpUrl(raw) {
  const s = String(raw ?? '').trim();
  return s.length <= URL_MAX && /^https?:\/\/\S+$/i.test(s);
}

/** Werktitel, der nur eine Webadresse ist („https://example.org/#website") —
 *  ein Erfassungsfehler: der Name der Website gehoert dorthin, die Adresse in
 *  `url`. Mit Leerzeichen ist es ein Titel, der zufaellig mit http beginnt. */
function isBareUrlTitle(raw) {
  const s = String(raw ?? '').trim();
  return /^https?:\/\//i.test(s) && !/\s/.test(s);
}

// Fehlercode je unbrauchbarem Feld. `null`/leer ist immer brauchbar (= keine Angabe).
const _CHECKS = {
  isbn:            { bad: v => !isValidIsbn(v),    error_code: 'INVALID_ISBN' },
  doi:             { bad: v => !isValidDoi(v),     error_code: 'INVALID_DOI' },
  url:             { bad: v => !isHttpUrl(v),      error_code: 'INVALID_URL' },
  container_title: { bad: v => isBareUrlTitle(v),  error_code: 'CONTAINER_TITLE_URL' },
};
const ID_FIELDS = Object.keys(_CHECKS);

/** Felder aus ID_FIELDS, deren Wert gesetzt, aber unbrauchbar ist. */
function badIdentifierFields(body) {
  const out = [];
  for (const f of ID_FIELDS) {
    const v = body?.[f];
    if (v == null || !String(v).trim()) continue;
    if (_CHECKS[f].bad(v)) out.push(f);
  }
  return out;
}

/** Fehler-Body fuer das erste unbrauchbare Feld, oder null. */
function identifierError(body) {
  const [field] = badIdentifierFields(body);
  return field ? { error_code: _CHECKS[field].error_code, params: { field } } : null;
}

module.exports = {
  ID_FIELDS, isbnChecksumOk, isValidIsbn, isValidDoi, isHttpUrl, isBareUrlTitle,
  badIdentifierFields, identifierError,
};
