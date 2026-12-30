'use strict';
// «Stand» der Karten aus der Komplettanalyse (docs/komplett.md «Stand je Bereich»): wann die
// KI einen Bereich zuletzt vollständig ausgewertet hat, mit welchem Modell und ob in einem
// Delta-Lauf. Die `updated_at` der Einträge taugen dafür nicht: jede Handänderung setzt sie.
//
// Bestand: aus dem letzten fertigen Lauf. job_runs wird nach einer Frist gelöscht, das
// Kostenbuch bleibt; dessen Zeilen kennen aber keinen Status, darum zählen dort nur Läufe
// vor der ältesten job_runs-Zeile (wie db/job-runs.js#lastDoneJobRun). Den Umfang eines
// alten Laufs kennt niemand: er gilt für alle Bereiche. Das Erzählprofil entstand oft als Teil
// der Komplettanalyse: ohne eigenen Lauf zählt das jüngste Kapitelprofil (keine Handänderung).
const KATALOG = ['figuren', 'orte', 'szenen', 'ereignisse', 'songs', 'fakten'];

module.exports = {
  version: 436,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS analysis_stand (
        book_id     INTEGER NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
        user_email  TEXT    NOT NULL REFERENCES app_users(email) ON DELETE CASCADE,
        bereich     TEXT    NOT NULL CHECK(bereich IN ('figuren', 'orte', 'szenen', 'ereignisse', 'songs', 'fakten', 'erzaehlprofil')),
        analysed_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        model       TEXT,
        delta       INTEGER NOT NULL DEFAULT 0 CHECK(delta IN (0, 1)),
        PRIMARY KEY (book_id, user_email, bereich)
      )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_analysis_stand_user ON analysis_stand(user_email)');

    const runs = db.prepare(`
      SELECT type, book_id, user_email, ended_at AS at, model FROM job_runs
       WHERE status = 'done' AND ended_at IS NOT NULL AND type IN ('komplett-analyse', 'komplett-delta', 'erzaehlprofil')
         AND book_id IN (SELECT book_id FROM books) AND user_email IN (SELECT email FROM app_users)
      UNION ALL
      SELECT type, book_id, user_email, ts AS at, model FROM ai_cost_ledger
       WHERE source = 'job' AND type IN ('komplett-analyse', 'komplett-delta', 'erzaehlprofil')
         AND ts < COALESCE((SELECT MIN(queued_at) FROM job_runs), '9999')
         AND book_id IN (SELECT book_id FROM books) AND user_email IN (SELECT email FROM app_users)
       ORDER BY at`).all();
    const set = db.prepare(`
      INSERT INTO analysis_stand (book_id, user_email, bereich, analysed_at, model, delta) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(book_id, user_email, bereich) DO UPDATE
        SET analysed_at = excluded.analysed_at, model = excluded.model, delta = excluded.delta`);
    for (const r of runs) {
      for (const bereich of r.type === 'erzaehlprofil' ? ['erzaehlprofil'] : KATALOG) {
        set.run(r.book_id, r.user_email, bereich, r.at, r.model || null, r.type === 'komplett-delta' ? 1 : 0);
      }
    }
    db.exec(`
      INSERT INTO analysis_stand (book_id, user_email, bereich, analysed_at)
      SELECT book_id, user_email, 'erzaehlprofil', MAX(updated_at) FROM chapter_narrative_profile
       WHERE updated_at IS NOT NULL
         AND book_id IN (SELECT book_id FROM books) AND user_email IN (SELECT email FROM app_users)
       GROUP BY book_id, user_email
      ON CONFLICT(book_id, user_email, bereich) DO UPDATE
        SET analysed_at = excluded.analysed_at, model = NULL, delta = 0 WHERE excluded.analysed_at > analysis_stand.analysed_at`);
  },
};
