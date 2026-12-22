'use strict';
// Gemeinsamer Speicher der Export-Profile (mehrere Profile pro Buch+User) —
// eine Fabrik für docx_export_profile (db/docx-export.js) und
// pdf_export_profile (db/pdf-export.js). Die Tabellen teilen Schlüssel,
// Scope-Regel und Standard-Logik; PDF hängt Bild-Spalten an (extraCols/extraRow).
//
// scope = (kind, book_id):
//   kind='book'         + book_id NOT NULL → buch-spezifisches Profil
//   kind='user_default' + book_id NULL     → buchunabhängige Vorlage
// bookId<=0 / null / undefined → user_default-Scope. Pro Scope max. ein
// Profil mit is_default=1. Config als JSON-String persistiert.

const { db } = require('./connection');
const { NOW_ISO_SQL } = require('./now');
const logger = require('../logger');

function exportProfileScope(bookId) {
  const id = parseInt(bookId);
  if (!Number.isInteger(id) || id <= 0) return { kind: 'user_default', bookId: null };
  return { kind: 'book', bookId: id };
}

/**
 * @param {object} o
 * @param {string} o.table              Tabellenname (fest verdrahtet, keine User-Eingabe)
 * @param {(cfg: object) => object} o.validateConfig
 * @param {() => object} o.defaultConfig  Rückfall für eine unlesbare config_json-Zeile
 * @param {string} [o.extraCols]        zusätzliche SELECT-Ausdrücke (mit führendem Komma)
 * @param {(r: object) => object} [o.extraRow]  zusätzliche Felder der Antwortzeile
 */
function makeExportProfileStore({ table, validateConfig, defaultConfig, extraCols = '', extraRow = () => ({}) }) {
  const cols = `id, book_id, kind, user_email, name, config_json, is_default${extraCols}, created_at, updated_at`;
  const order = 'ORDER BY is_default DESC, name COLLATE NOCASE ASC';

  const stmtListBook = db.prepare(
    `SELECT ${cols} FROM ${table} WHERE kind = 'book' AND book_id = ? AND user_email = ? ${order}`
  );
  const stmtListUserDefault = db.prepare(
    `SELECT ${cols} FROM ${table} WHERE kind = 'user_default' AND user_email = ? ${order}`
  );
  const stmtGet = db.prepare(`SELECT ${cols} FROM ${table} WHERE id = ?`);
  const stmtInsert = db.prepare(
    `INSERT INTO ${table} (book_id, kind, user_email, name, config_json, is_default, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ${NOW_ISO_SQL}, ${NOW_ISO_SQL})`
  );
  const stmtUpdate = db.prepare(
    `UPDATE ${table} SET name = ?, config_json = ?, updated_at = ${NOW_ISO_SQL} WHERE id = ?`
  );
  const stmtDelete = db.prepare(`DELETE FROM ${table} WHERE id = ?`);
  const stmtClearDefaultsBook = db.prepare(
    `UPDATE ${table} SET is_default = 0 WHERE kind = 'book' AND book_id = ? AND user_email = ?`
  );
  const stmtClearDefaultsUserDefault = db.prepare(
    `UPDATE ${table} SET is_default = 0 WHERE kind = 'user_default' AND user_email = ?`
  );
  const stmtSetDefaultForId = db.prepare(
    `UPDATE ${table} SET is_default = 1, updated_at = ${NOW_ISO_SQL} WHERE id = ?`
  );

  // Eine korrupte config_json-Zeile darf weder das Listing noch das Laden eines
  // Profils sprengen: Fallback auf die Default-Konfiguration + Warnung im Log.
  // Der nächste Speichervorgang überschreibt die Zeile mit gültigem JSON.
  function parseConfig(r) {
    try {
      return validateConfig(JSON.parse(r.config_json));
    } catch (e) {
      logger.warn(`${table} ${r.id}: config_json unlesbar (${e.message}) — Default-Konfiguration verwendet`);
      return defaultConfig();
    }
  }

  function row(r) {
    if (!r) return null;
    return {
      id: r.id,
      book_id: r.book_id,
      kind: r.kind,
      user_email: r.user_email,
      name: r.name,
      config: parseConfig(r),
      is_default: !!r.is_default,
      ...extraRow(r),
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  }

  function listProfiles(bookId, userEmail) {
    const s = exportProfileScope(bookId);
    const rows = s.kind === 'book'
      ? stmtListBook.all(s.bookId, userEmail)
      : stmtListUserDefault.all(userEmail);
    return rows.map(row);
  }

  function getProfile(id) {
    return row(stmtGet.get(parseInt(id)));
  }

  function createProfile(bookId, userEmail, name, config) {
    const s = exportProfileScope(bookId);
    const info = stmtInsert.run(s.bookId, s.kind, userEmail, name, JSON.stringify(config));
    return getProfile(info.lastInsertRowid);
  }

  function updateProfile(id, name, config) {
    stmtUpdate.run(name, JSON.stringify(config), parseInt(id));
    return getProfile(id);
  }

  function deleteProfile(id) {
    stmtDelete.run(parseInt(id));
  }

  const setDefaultTx = db.transaction((bookId, userEmail, id) => {
    const s = exportProfileScope(bookId);
    if (s.kind === 'book') stmtClearDefaultsBook.run(s.bookId, userEmail);
    else                   stmtClearDefaultsUserDefault.run(userEmail);
    stmtSetDefaultForId.run(parseInt(id));
  });

  function setDefault(bookId, userEmail, id) {
    setDefaultTx(bookId, userEmail, id);
    return getProfile(id);
  }

  return { listProfiles, getProfile, createProfile, updateProfile, deleteProfile, setDefault };
}

module.exports = { makeExportProfileStore, exportProfileScope };
