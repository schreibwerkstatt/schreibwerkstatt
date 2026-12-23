'use strict';
// User-Custom-Dictionary fuer LanguageTool-Spellcheck und KI-Lektorat.
//
// Der LT-Proxy filtert beim Ausliefern (lib/languagetool-filter.js) — der
// Absatz-Cache haelt ungefilterte Treffer, darum braucht ein Add/Remove keine
// Cache-Invalidierung.
//
// Granularitaet:
//   - book_id = NULL  -> User-globaler Eintrag (alle Buecher)
//   - book_id > 0     -> nur fuer das jeweilige Buch (FK CASCADE bei Buchloeschung)
//   - lang = '*'      -> sprachuebergreifend
//   - lang = 'de-CH'  -> nur fuer diese Locale
//
// Case-insensitive Lookup: Speicherung in Original-Case — fuer Display und weil
// die Grossschreibung ein Nomen markiert (Genitiv, lib/dictionary-forms.js).
// Neue Eintraege werden NFC-normalisiert gespeichert (normWord).

const { db } = require('./connection');
const { NOW_ISO_SQL } = require('./now');
const { buildDictionary, genitiveStems, normWord } = require('../lib/dictionary-forms');

const _stmtList = db.prepare(
  `SELECT word, book_id, lang, created_at FROM user_dictionary
   WHERE user_email = ?
   ORDER BY created_at DESC`
);
const _stmtListForCheck = db.prepare(
  `SELECT word FROM user_dictionary
   WHERE user_email = ?
     AND (book_id IS NULL OR book_id = ?)
     AND (lang = '*' OR lang = ?)`
);
const _stmtInsert = db.prepare(
  `INSERT OR IGNORE INTO user_dictionary (user_email, book_id, word, lang, created_at)
   VALUES (?, ?, ?, ?, ${NOW_ISO_SQL})`
);
// Beim Umbenennen bleibt das Anlegedatum stehen: der Eintrag ist derselbe.
const _stmtInsertAt = db.prepare(
  `INSERT OR IGNORE INTO user_dictionary (user_email, book_id, word, lang, created_at)
   VALUES (?, ?, ?, ?, ?)`
);
const _stmtGet = db.prepare(
  `SELECT word, book_id, lang, created_at FROM user_dictionary
   WHERE user_email = ? AND book_id IS ? AND word = ? AND lang = ?`
);
const _stmtDelete = db.prepare(
  `DELETE FROM user_dictionary
   WHERE user_email = ? AND book_id IS ? AND word = ? AND lang = ?`
);

// Ein Eintrag ist ueberfluessig, wenn ein anderer ihn schon abdeckt: als
// Genitiv eines Nomens («Gislers» neben «Gisler») oder als Buch-Eintrag, den
// ein Eintrag fuer alle Buecher schon traegt. Abdecken kann nur ein Eintrag,
// der fuer dieselbe oder jede Sprache gilt.
function _coveredBy(entry, rows) {
  const lower = normWord(entry.word).toLowerCase();
  const stems = genitiveStems(lower);
  for (const o of rows) {
    if (o === entry) continue;
    if (o.book_id !== null && o.book_id !== entry.book_id) continue;
    if (o.lang !== '*' && o.lang !== entry.lang) continue;
    const w = normWord(o.word);
    const oLower = w.toLowerCase();
    // Gleiches Wort im selben Geltungsbereich (nur andere Schreibung) deckt
    // sich gegenseitig — keiner der beiden ist ueberfluessig.
    if (oLower === lower) {
      if (o.book_id === entry.book_id && o.lang === entry.lang) continue;
      return o.word;
    }
    if (/^\p{Lu}/u.test(w) && stems.includes(oLower)) return o.word;
  }
  return null;
}

/** Alle Eintraege des Users, je mit `covered_by` (abdeckender Eintrag oder null). */
function listForUser(userEmail) {
  if (!userEmail) return [];
  const rows = _stmtList.all(userEmail);
  return rows.map(r => ({ ...r, covered_by: _coveredBy(r, rows) }));
}

/** Abgleich-Struktur { words, nouns } (lib/dictionary-forms.js#buildDictionary). */
function getCheckDict(userEmail, bookId, lang) {
  if (!userEmail) return buildDictionary([]);
  const rows = _stmtListForCheck.all(userEmail, bookId || null, lang || 'auto');
  return buildDictionary(rows.map(r => r.word));
}

/** Legt an; true = neu, false = gab es schon oder leer. */
function add(userEmail, { word, bookId = 0, lang = '*' }) {
  const w = normWord(word);
  if (!userEmail || !w) return false;
  return _stmtInsert.run(userEmail, bookId || null, w, lang || '*').changes > 0;
}

/** Viele Woerter in einen Geltungsbereich, eine Transaktion. Liefert die Zahl neuer Eintraege. */
const addMany = db.transaction((userEmail, words, { bookId = 0, lang = '*' } = {}) => {
  let added = 0;
  for (const word of words) if (add(userEmail, { word, bookId, lang })) added++;
  return added;
});

function remove(userEmail, { word, bookId = 0, lang = '*' }) {
  if (!userEmail || !word) return 0;
  return _stmtDelete.run(userEmail, bookId || null, word, lang || '*').changes;
}

/**
 * Schreibweise und/oder Geltungsbereich eines Eintrags aendern. Gibt es das
 * Ziel schon, gehen beide in ihm auf (`merged`).
 * @returns {{ found: boolean, merged?: boolean }}
 */
const update = db.transaction((userEmail, from, to) => {
  const fromBook = from.bookId || null;
  const lang = from.lang || '*';
  const cur = userEmail && from.word ? _stmtGet.get(userEmail, fromBook, from.word, lang) : null;
  if (!cur) return { found: false };
  const word = normWord(to.word);
  const toBook = to.bookId || null;
  if (word === cur.word && toBook === cur.book_id) return { found: true, merged: false };
  _stmtDelete.run(userEmail, fromBook, cur.word, lang);
  const inserted = _stmtInsertAt.run(userEmail, toBook, word, lang, cur.created_at).changes > 0;
  return { found: true, merged: !inserted };
});

module.exports = { listForUser, getCheckDict, add, addMany, remove, update };
