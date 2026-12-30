'use strict';
// share_link_reviewers.done_token: welcher Browser die Schlussnotiz geschrieben hat.
// Einen Namen darf ein anderer Browser übernehmen (db/share-review.js); die Notiz ist
// für den Autor bestimmt und geht nur an den zurück, der sie geschrieben hat.
// Bei Bestandsnotizen ist dieser Browser nicht rekonstruierbar: done_token bleibt NULL,
// damit eine frühere Namensübernahme die Notiz nicht an den falschen Browser ausliefert.
module.exports = {
  version: 438,
  up(db) {
    const cols = new Set(db.prepare('PRAGMA table_info(share_link_reviewers)').all().map(c => c.name));
    if (cols.has('done_token')) return;
    db.exec('ALTER TABLE share_link_reviewers ADD COLUMN done_token TEXT');
  },
};
