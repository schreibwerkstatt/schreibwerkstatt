'use strict';
// Quelle einem Buch zuordnen — der eine Weg fuer alle Routen, die zuordnen
// (POST /sources, /sources/:id/link, /sources/import, /sources/from-research,
// POST /capture).
//
// Warum ein eigener Helfer statt `linkSource` direkt: eine NEUE Zuordnung macht
// Quellen-Marker gueltig, die schon im Text des Buchs stehen (Seite aus einem
// anderen Buch kopiert, Quelle aus dem Buch genommen und wieder zugeordnet,
// „Vorhandene Quelle verwenden" der Quellen-Erkennung). Der Fund-Index hat sie
// beim Seiten-Write per Buch-Guard verworfen; ohne Nachziehen stuende die Quelle
// als „nicht zitiert" da und fehlte im Verzeichnis, bis die Seite wieder
// gespeichert wird.
//
// Zwei Schritte, weil die Zuordnung oft in einer Transaktion des Aufrufers
// steht (Anlegen + Zuordnen, Erfassen) und der Reindex async ist:
//   const linker = createBookLinker(bookId, email);
//   db.transaction(() => { … linker.link(sourceId) … })();
//   await linker.flush();          // nach dem Commit
// Eine frisch angelegte Quelle hat noch keine Marker (AUTOINCREMENT vergibt
// keine Id zweimal) — flush findet dann nichts und kostet eine Abfrage.

const { linkSource } = require('../db/sources');
const { reindexSourceMarkersSafe } = require('./cite-index');

function createBookLinker(bookId, email) {
  const added = [];
  return {
    /** Zuordnen (idempotent). @returns {boolean} true, wenn die Zuordnung neu war. */
    link(sourceId) {
      const isNew = linkSource(bookId, sourceId, email);
      if (isNew) added.push(sourceId);
      return isNew;
    },
    /** Fund-Index fuer alle neu zugeordneten Quellen nachziehen. Nie werfend. */
    async flush() {
      if (!added.length) return 0;
      return reindexSourceMarkersSafe(bookId, added.splice(0));
    },
  };
}

module.exports = { createBookLinker };
