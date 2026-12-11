'use strict';
// Buchwissen für grosse Bücher (docs/inhaltsangaben.md):
//
// 1. `page_summaries` — nüchterne Inhaltsangabe je Abschnitt, pro BUCH (nicht pro
//    User: sie gibt nur den Text wieder, wie der Embedding-Index). `content_sig`
//    ist die Signatur des Abschnittstexts zum Zeitpunkt der Zusammenfassung
//    (sha1 des Prompt-Texts) — weicht sie ab, ist die Angabe veraltet und der
//    Nachtlauf fasst neu zusammen. CASCADE: reine Ableitung des Texts.
//
// 2. `semantic_chunks` bekommt das Kind `summary` (FK page_summaries). CHECK und
//    generierte `entity_id` hängen an der Spaltenliste → Recreate mit
//    Datenübernahme (Vektoren und IDs bleiben, kein Reindex).
module.exports = {
  version: 386,
  fkOff: true,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS page_summaries (
        page_id     INTEGER PRIMARY KEY REFERENCES pages(page_id) ON DELETE CASCADE,
        book_id     INTEGER NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
        content_sig TEXT    NOT NULL,
        inhalt      TEXT    NOT NULL,
        model       TEXT    NOT NULL,
        created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_page_summaries_book ON page_summaries(book_id)');

    db.exec('DROP TABLE IF EXISTS semantic_chunks_new');
    db.exec(`
      CREATE TABLE semantic_chunks_new (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        kind          TEXT    NOT NULL CHECK(kind IN ('page','scene','figure','research','location','fact','summary')),
        book_id       INTEGER NOT NULL REFERENCES books(book_id)       ON DELETE CASCADE,
        page_id       INTEGER REFERENCES pages(page_id)                ON DELETE CASCADE,
        scene_id      INTEGER REFERENCES figure_scenes(id)             ON DELETE CASCADE,
        figure_id     INTEGER REFERENCES figures(id)                   ON DELETE CASCADE,
        research_item_id INTEGER REFERENCES research_items(id)         ON DELETE CASCADE,
        location_id   INTEGER REFERENCES locations(id)                 ON DELETE CASCADE,
        world_fact_id INTEGER REFERENCES world_facts(id)               ON DELETE CASCADE,
        summary_page_id INTEGER REFERENCES page_summaries(page_id)     ON DELETE CASCADE,
        entity_id     INTEGER GENERATED ALWAYS AS (COALESCE(page_id, scene_id, figure_id, research_item_id, location_id, world_fact_id, summary_page_id)) VIRTUAL,
        chunk_ix      INTEGER NOT NULL DEFAULT 0,
        content_hash  TEXT    NOT NULL,
        model         TEXT    NOT NULL,
        dim           INTEGER NOT NULL,
        vector        BLOB    NOT NULL,
        text          TEXT    NOT NULL,
        created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        CHECK (
          (CASE WHEN page_id IS NOT NULL THEN 1 ELSE 0 END
         + CASE WHEN scene_id IS NOT NULL THEN 1 ELSE 0 END
         + CASE WHEN figure_id IS NOT NULL THEN 1 ELSE 0 END
         + CASE WHEN research_item_id IS NOT NULL THEN 1 ELSE 0 END
         + CASE WHEN location_id IS NOT NULL THEN 1 ELSE 0 END
         + CASE WHEN world_fact_id IS NOT NULL THEN 1 ELSE 0 END
         + CASE WHEN summary_page_id IS NOT NULL THEN 1 ELSE 0 END) = 1
          AND (
            (kind = 'page'     AND page_id          IS NOT NULL) OR
            (kind = 'scene'    AND scene_id         IS NOT NULL) OR
            (kind = 'figure'   AND figure_id        IS NOT NULL) OR
            (kind = 'research' AND research_item_id IS NOT NULL) OR
            (kind = 'location' AND location_id      IS NOT NULL) OR
            (kind = 'fact'     AND world_fact_id    IS NOT NULL) OR
            (kind = 'summary'  AND summary_page_id  IS NOT NULL)
          )
        )
      )
    `);
    db.exec(`
      INSERT INTO semantic_chunks_new
        (id, kind, book_id, page_id, scene_id, figure_id, research_item_id, location_id, world_fact_id,
         chunk_ix, content_hash, model, dim, vector, text, created_at)
      SELECT id, kind, book_id, page_id, scene_id, figure_id, research_item_id, location_id, world_fact_id,
             chunk_ix, content_hash, model, dim, vector, text, created_at
        FROM semantic_chunks
    `);
    db.exec('DROP TABLE semantic_chunks');
    db.exec('ALTER TABLE semantic_chunks_new RENAME TO semantic_chunks');
    db.exec('CREATE UNIQUE INDEX idx_semchunk_uniq ON semantic_chunks(kind, entity_id, chunk_ix, model)');
    db.exec('CREATE INDEX idx_semchunk_book ON semantic_chunks(book_id, kind)');
    db.exec('CREATE INDEX idx_semchunk_page ON semantic_chunks(page_id)');
    db.exec('CREATE INDEX idx_semchunk_scene ON semantic_chunks(scene_id)');
    db.exec('CREATE INDEX idx_semchunk_figure ON semantic_chunks(figure_id)');
    db.exec('CREATE INDEX idx_semchunk_research ON semantic_chunks(research_item_id)');
    db.exec('CREATE INDEX idx_semchunk_location ON semantic_chunks(location_id)');
    db.exec('CREATE INDEX idx_semchunk_fact ON semantic_chunks(world_fact_id)');
    db.exec('CREATE INDEX idx_semchunk_summary ON semantic_chunks(summary_page_id)');
  },
};
