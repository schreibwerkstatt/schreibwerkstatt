'use strict';
// Generelles Active Learning semantischer Konsumenten: echte Nutzerbewertungen
// (Relevanz, Beleg, Dublette) und die daraus abgeleiteten Kalibrierungsmodelle.
// Keine Manuskripttexte oder Suchfragen — nur Hashes und numerische Features.
// Feedback ist buchbezogen und reist im .swbook mit; Modelle sind konto- und
// modellversionsspezifisch, buchübergreifend und bei einem Import neu trainierbar.

module.exports = {
  version: 383,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS semantic_feedback (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        user_email    TEXT    NOT NULL REFERENCES app_users(email) ON DELETE CASCADE,
        book_id       INTEGER REFERENCES books(book_id) ON DELETE SET NULL,
        task          TEXT    NOT NULL,
        model_key     TEXT    NOT NULL,
        query_hash    TEXT    NOT NULL,
        target_hash   TEXT    NOT NULL,
        label         INTEGER NOT NULL CHECK(label IN (-1, 1)),
        origin        TEXT    NOT NULL DEFAULT 'explicit' CHECK(origin IN ('explicit', 'dismissal', 'merge')),
        features_json TEXT    NOT NULL,
        created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        UNIQUE(user_email, book_id, task, model_key, query_hash, target_hash)
      );
      CREATE INDEX IF NOT EXISTS idx_semantic_feedback_book ON semantic_feedback(book_id);
      CREATE INDEX IF NOT EXISTS idx_semantic_feedback_training
        ON semantic_feedback(user_email, task, model_key, id);

      CREATE TABLE IF NOT EXISTS semantic_learning_models (
        user_email    TEXT    NOT NULL REFERENCES app_users(email) ON DELETE CASCADE,
        task          TEXT    NOT NULL,
        model_key     TEXT    NOT NULL,
        active        INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0, 1)),
        weights_json  TEXT    NOT NULL DEFAULT '[]',
        means_json    TEXT    NOT NULL DEFAULT '[]',
        scales_json   TEXT    NOT NULL DEFAULT '[]',
        bias          REAL    NOT NULL DEFAULT 0,
        threshold     REAL    NOT NULL DEFAULT 0.5,
        metrics_json  TEXT    NOT NULL DEFAULT '{}',
        trained_at    TEXT    NOT NULL,
        PRIMARY KEY(user_email, task, model_key)
      );
      CREATE INDEX IF NOT EXISTS idx_semantic_learning_active
        ON semantic_learning_models(user_email, task, model_key, active);
    `);
  },
};
