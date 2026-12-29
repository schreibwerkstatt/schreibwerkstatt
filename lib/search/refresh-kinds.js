'use strict';
// Teil der Volltextsuche (Facade lib/search.js re-exportiert `refreshKindsForBook`).
//
// Index nachführen, nachdem ein Lauf den Katalog eines Buchs neu geschrieben hat. In
// Häppchen: Hunderte Schauplätze und Szenen am Stück hielten den Server an. Bestehende
// Zeilen werden ersetzt statt erst alle gelöscht — die Suche findet dazwischen alles.
const { db } = require('../../db/connection');
const { pacedWrites } = require('../yield-loop');
const { SOURCE_TABLES } = require('./prune');

const _UPSERT = { figure: 'upsertFigure', location: 'upsertLocation', scene: 'upsertScene', song: 'upsertSong' };

/** @param {string[]} kinds  Arten aus `_UPSERT`; alle User des Buchs. */
async function refreshKindsForBook(bookId, kinds) {
  const search = require('../search');
  for (const kind of kinds) {
    const upsert = search[_UPSERT[kind]];
    if (!upsert) throw new Error(`searchIndex: keine Nachführung für "${kind}"`);
    const [table, pk] = SOURCE_TABLES[kind];
    // Indexzeilen ohne Quellzeile gehören dazu: der Upsert entfernt sie.
    const ids = db.prepare(`SELECT ${pk} AS id FROM ${table} WHERE book_id = ?
      UNION SELECT entity_id FROM search_index WHERE kind = ? AND book_id = ?`).all(bookId, kind, bookId);
    await pacedWrites(db, ids, (r) => upsert(r.id));
  }
}

module.exports = { refreshKindsForBook };
