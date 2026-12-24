'use strict';
// Lauf-Historie eines KI-Jobs pro (Buch, User): eine Tabelle mit
// `id, book_id, user_email, created_at, <countCol>, result_json, model`.
// Insert beim Job-Complete, List/Get/Delete über die Routen der Werkstatt. Die
// Liste kommt ohne result_json (Spaltensparsamkeit bei vielen Einträgen) — die
// Zählspalte ist fürs Listen-Rendering denormalisiert; das Detail liefert den
// vollen JSON.
//
// Nutzer: Motiv-Brainstorm, Motiv- und Plot-Konsistenz. Läufe mit weiteren
// Spalten (Plot-Brainstorm mit Akt/Strang, Werkstatt, Quellen-Erkennung,
// Redundanz) behalten ihre eigenen Statements.

const { db } = require('./connection');
const { NOW_ISO_SQL } = require('./now');
const { parseJsonCol } = require('../lib/json-col');

/**
 * @param {object} spec
 * @param {string} spec.table     Tabellenname
 * @param {string} spec.countCol  Zählspalte (`konflikt_count`, `vorschlag_count`)
 * @param {string} spec.countArg  Name des Zähl-Felds im Insert-Argument (`konfliktCount`)
 */
function makeRunHistory({ table, countCol, countArg }) {
  const stmtInsert = db.prepare(`
    INSERT INTO ${table} (book_id, user_email, created_at, ${countCol}, result_json, model)
    VALUES (?, ?, ${NOW_ISO_SQL}, ?, ?, ?)
  `);
  const stmtList = db.prepare(`
    SELECT id, book_id, created_at, ${countCol}, model
      FROM ${table}
     WHERE book_id = ? AND user_email = ?
     ORDER BY created_at DESC, id DESC
  `);
  const stmtGet = db.prepare(`
    SELECT id, book_id, user_email, created_at, ${countCol}, result_json, model
      FROM ${table}
     WHERE id = ?
  `);
  const stmtDelete = db.prepare(`DELETE FROM ${table} WHERE id = ? AND user_email = ?`);

  return {
    insert(args) {
      const { bookId, userEmail, result, model = null } = args;
      const info = stmtInsert.run(
        parseInt(bookId), userEmail, parseInt(args[countArg]) || 0, JSON.stringify(result), model,
      );
      return info.lastInsertRowid;
    },
    list(bookId, userEmail) {
      return stmtList.all(parseInt(bookId), userEmail);
    },
    get(id) {
      const r = stmtGet.get(parseInt(id));
      if (!r) return null;
      return {
        id: r.id, book_id: r.book_id, user_email: r.user_email,
        created_at: r.created_at, [countCol]: r[countCol],
        result: parseJsonCol(r.result_json), model: r.model,
      };
    },
    remove(id, userEmail) {
      return stmtDelete.run(parseInt(id), userEmail).changes;
    },
  };
}

module.exports = { makeRunHistory };
