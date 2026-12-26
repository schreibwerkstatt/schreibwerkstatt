'use strict';
// Stilprüfungen je Abschnitt ausblenden (docs/notebook-editor.md «Je Abschnitt
// ausblenden»): eine Zeile je Abschnitt, Person und ausgeblendeter Prüfung.
// `kind` = 'all', eine Kategorie der Stilmarkierungen oder 'readability'
// (public/js/shared/writing-aids.js#SECTION_HIDE_KINDS); kein CHECK, damit eine
// neue Kategorie keine Migration braucht. CASCADE: reine Ansicht der Person.
module.exports = {
  version: 422,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS page_style_hidden (
        page_id    INTEGER NOT NULL REFERENCES pages(page_id) ON DELETE CASCADE,
        user_email TEXT    NOT NULL REFERENCES app_users(email) ON DELETE CASCADE,
        kind       TEXT    NOT NULL,
        created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        PRIMARY KEY (page_id, user_email, kind)
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_page_style_hidden_user ON page_style_hidden(user_email)');
  },
};
