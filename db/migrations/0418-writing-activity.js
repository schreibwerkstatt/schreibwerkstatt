'use strict';
// Tageswerte der eigenen Textarbeit (docs/my-stats.md «Neu und gestrichen,
// Schreibort»): geschriebene und gestrichene Zeichen je Konto, Buch, App-Tag,
// Quelle (Editor/App) und Gerät. Eigene Tabelle statt Auswertung von
// page_revisions, weil deren Retention nach 24 h ausdünnt — die Zahl eines Tags
// schrumpfte sonst nachträglich. Geschrieben von db/writing-activity.js.
// CASCADE: reine Statistik des Kontos bzw. des Buchs.
//
// Altbestand: Netto-Deltas der noch vorhandenen Revisionen gegen ihre
// Vorgängerin (estimated = 1, Tag in UTC). Ohne Vorgängerin kein Wert — woher
// der Text stammt, ist dann nicht bekannt.

// Die Android-App sendet `main` wie das Web, ihr Label nennt das Gerät statt des
// Browsers (gleiche Regel: db/writing-activity.js#activitySource).
const BROWSERS = ['Edge', 'Opera', 'Firefox', 'Chrome', 'Chromium', 'Safari']
  .flatMap(b => [`'${b} (Android)'`, `'${b} · Android'`]).join(', ');
const ANDROID_APP = `source = 'main' AND (client = 'Android-App'
  OR ((client LIKE '_% (Android)' OR client LIKE '_% · Android') AND client NOT IN (${BROWSERS})))`;

module.exports = {
  version: 418,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS writing_activity (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        user_email    TEXT    NOT NULL REFERENCES app_users(email) ON DELETE CASCADE,
        book_id       INTEGER NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
        date          TEXT    NOT NULL,
        source        TEXT    NOT NULL,
        mobile        INTEGER NOT NULL DEFAULT 0 CHECK(mobile IN (0,1)),
        chars_added   INTEGER NOT NULL DEFAULT 0 CHECK(chars_added >= 0),
        chars_removed INTEGER NOT NULL DEFAULT 0 CHECK(chars_removed >= 0),
        saves         INTEGER NOT NULL DEFAULT 0 CHECK(saves >= 0),
        estimated     INTEGER NOT NULL DEFAULT 0 CHECK(estimated IN (0,1))
      )
    `);
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_writing_activity_key ON writing_activity(user_email, book_id, date, source, mobile, estimated)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_writing_activity_book ON writing_activity(book_id)');
    db.exec(`
      INSERT INTO writing_activity (user_email, book_id, date, source, mobile, chars_added, chars_removed, saves, estimated)
      SELECT user_email, book_id, substr(created_at, 1, 10),
             CASE WHEN ${ANDROID_APP} THEN 'androidapp' ELSE source END AS src,
             CASE WHEN client LIKE '%Android%' OR client LIKE '%iOS%' THEN 1 ELSE 0 END AS mob,
             SUM(MAX(chars - prev, 0)), SUM(MAX(prev - chars, 0)), COUNT(*), 1
        FROM (
          SELECT user_email, book_id, created_at, source, client, summary, chars,
                 LAG(chars) OVER (PARTITION BY page_id ORDER BY created_at, id) AS prev
            FROM page_revisions
           WHERE source <> 'offline'
        )
       WHERE user_email IS NOT NULL AND prev IS NOT NULL AND chars IS NOT NULL AND created_at IS NOT NULL
         AND source IN ('focus', 'main', 'book', 'macapp', 'chat-apply', 'lektorat-apply', 'conflict')
         AND (summary IS NULL OR summary NOT IN ('before split', 'before merge'))
       GROUP BY user_email, book_id, substr(created_at, 1, 10), src, mob
    `);
  },
};
