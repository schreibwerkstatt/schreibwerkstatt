# DB-Regeln (`db/`)

Gilt zusaetzlich zur Root-[CLAUDE.md](../CLAUDE.md). Schema-ERD: [docs/erd.md](../docs/erd.md). Eine neue Tabelle mit Konto-Bezug braucht ausserdem einen `USER_REF_PLAN`-Eintrag — siehe [lib/CLAUDE.md](../lib/CLAUDE.md). Volltext (Modul-Inventar, Recreate-Muster, Figuren-/Beziehungstypen, Buch-Metadaten): [docs/db-regeln.md](../docs/db-regeln.md) — vor einer Änderung am Mechanismus selbst lesen.

- **DB-Timestamps: ISO+Z via `NOW_ISO_SQL`** — alle `*_at`-Spalten speichern ISO-8601 mit Z. In Code (INSERT/UPDATE in `db/*.js`, `routes/*.js`, `lib/*.js`): `${NOW_ISO_SQL}` aus [db/now.js](../db/now.js), **nie `datetime('now')` inline**. In Migrationen und CREATE-TABLE: Default `(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`. INSERTs liefern Timestamp-Spalten **explizit** (Spalte + `${NOW_ISO_SQL}`): der Default-Fallback liefert „YYYY-MM-DD HH:MM:SS" ohne Z, JS liest es als lokale Zeit. Reine Vergleichs-WHERE (`WHERE datetime(col) < datetime('now')`) darf `datetime('now')` behalten.

## Modul-Aufteilung

DB-Code lebt in [db/](../db/), **eine Domäne pro File** (Inventar: `ls db/`; [connection.js](../db/connection.js) setzt `PRAGMA foreign_keys = ON` global). [schema.js](../db/schema.js) ist **reine Facade** (nur Re-Exports, keine Logik): eine neue Funktion gehört ins passende Domänen-Modul und wird dort nur re-exportiert, eine neue Domäne bekommt ein neues Modul. Normalisierer mehrerer Schreibpfade (`requireUserEmail`, `toRefString`): [write-helpers.js](../db/write-helpers.js). Delta-Caches ([ai-caches.js](../db/ai-caches.js)) spec-gleich: `provider` im PRIMARY KEY, Signatur-Spalte, `requireUserEmail` im Schreibpfad. Schema-Übersicht vor neuen Tabellen: [docs/erd.md](../docs/erd.md) (Bridge-Pattern, FK- und ON-DELETE-Konventionen wiederverwenden).

### Relationale Integrität (Pflicht)

- **Jede neue Tabelle integriert sich via FK** ins Schema. Lose `*_id`-Spalten (`book_id`, `page_id`, `chapter_id`, `figure_id`, `location_id` …) ohne `REFERENCES` sind verboten. Ziele: `books(book_id)`, `pages(page_id)`, `chapters(chapter_id)`, `figures(id)` (**nicht** `figures.fig_id`), `locations(id)`, `figure_scenes(id)`, `chat_sessions(id)`, `continuity_*(id)`. Buchanlage nur über die Content-Store-Facade.
- **ON DELETE bewusst wählen:** `CASCADE` für Caches/Aggregationen (page_stats, chapter_reviews, figure_appearances, location_chapters, lektorat_time, page_figure_mentions, chat_sessions[kind=page], page_checks); Ausnahme `ideen.page_id`/`chapter_id` (CASCADE nur als Rückfallnetz: `deletePage`/`deleteChapter` lösen den Anker vorher, die Idee wird Buch-Idee, eine Pendenz verschwindet nie still). `SET NULL` für user-kuratierte Daten (figure_events, figure_scenes, `locations.erste_erwaehnung_page_id`, continuity_issue_chapters, page_checks.chapter_id, pages.chapter_id).
- **`SET NULL` NIE auf einer Spalte, die ein CHECK als gesetzt fordert** — die FK-Aktion verletzt den CHECK, die löschende Transaktion bricht ab (Seite, Kapitel, Buch, Konto); der Fehler zeigt sich nur beim Löschen. Gate: [migration-fk-smoke.test.js](../tests/unit/migration-fk-smoke.test.js).
- **Snapshot-Spalten verboten** (`chapter_name`, `kapitel`, `seite`, `page_name`, `book_name`): Namen zur Lesezeit per JOIN, Wahrheit in `pages.page_name`, `chapters.chapter_name`, `books.name`, `figures.name`. Ausnahmen: Snapshot-Fallback bei nullbarem FK (`continuity_issue_figures.figur_name`), Audit-Name in Deletion-Logs (`page_deletions.page_name`).
- **Index auf jede neue FK-Spalte** (`CREATE INDEX idx_xx_yy ON …`).

### Sentinel-freie Modellierung

Keine Sentinel-Werte (`page_id=0`, `page_name='__book__'`) als Diskriminator: explizite Spalte (`kind TEXT NOT NULL CHECK(kind IN ('page','book'))`) + `NULL` für nicht anwendbare Refs + CHECK, der die Kombination erzwingt (Beispiel `chat_sessions`).

### Migration hinzufügen

Neue Migration = **neue Datei** `db/migrations/NNNN-kurzname.js` (nächste fortlaufende vierstellige Nummer, Kleinbuchstaben/Ziffern/Bindestrich), Export `{ version: N, fkOff?: true, up(db) }`. Die `if (version < N)`-Blöcke in [migrations.js](../db/migrations.js) (bis 291) sind Legacy und wachsen nicht. Der Runner [migration-runner.js](../db/migration-runner.js) validiert (Dateipräfix == `version`, lückenlos, sonst Boot-Abbruch) und legt **eine Transaktion** um `up` + `foreign_key_check` + `UPDATE schema_version`; bei `fkOff: true` schaltet er `PRAGMA foreign_keys` vor/nach der Transaktion. `up` macht weder FK-Check noch Versions-Bump. Muster: [0292-user-email-fk-indexes.js](../db/migrations/0292-user-email-fk-indexes.js). Neue Tabellen `CREATE TABLE IF NOT EXISTS` mit FKs und ISO+Z-Defaults; `datetime('now')` ist in neuen Defaults und Statements verboten.

- **FK nachrüsten (Recreate, `fkOff: true`):** Orphans nullen/löschen → `DROP TABLE IF EXISTS xxx_new` → `CREATE TABLE xxx_new` mit FKs + Indexen → `INSERT … SELECT` → `DROP xxx` + `RENAME` → Indexe neu anlegen. Schritte: [docs/db-regeln.md](../docs/db-regeln.md#fk-migration-via-recreate-pattern).
- **Initial-Schema-Block** (oben in `migrations.js`) bleibt additiv (ALTER ADD COLUMN, neue Tabellen); FK-Anreicherung gehört in eigene Migrationen, sonst brechen Daten-Migrationen auf frischen DBs.
- **Fresh-DB-Fast-Path:** neue Installationen laden [squashed-schema.js](../db/squashed-schema.js) in einem `db.exec` und überspringen die Legacy-Kette. Drift-Gate: [squash-drift.test.mjs](../tests/unit/squash-drift.test.mjs).
- **Pflicht nach jeder neuen Migration: `npm run squash:regen`.** Wird eine Migration geändert, deren Nummer schon `SQUASHED_VERSION` ist, nimmt der Regen den Fast-Path und schreibt das alte Schema zurück: vorher `db/squashed-schema.js` auf den Stand vor der Migration zurücksetzen.
- **Buch-Tabelle (FK-Kette zu `books`): `.swbook`-Weg im selben Commit** — Standard eine Zeile in `WERK_TABLES` ([book-migration-data/werk.js](../db/book-migration-data/werk.js)) + Rundlauf-Fall, sonst begründete Ausnahme ([docs/book-migration.md](../docs/book-migration.md#neue-buchdaten)). Gate: [book-data-portability.test.js](../tests/unit/book-data-portability.test.js).
- **[docs/erd.md](../docs/erd.md) im selben Commit:** neue Tabelle = FK-Kante in die Übersicht + Tabelle in den passenden Abschnitt, Anmerkung nur für erklärungsbedürftige Spalten. Gate: [erd-drift.test.mjs](../tests/unit/erd-drift.test.mjs).

### Figuren- und Beziehungstypen

- **Neuer Figurentyp** (`figures.typ`): Rangliste SSoT in [figur-typen.js](../public/js/book/figur-typen.js) (ordnet jede Figurenliste und die Tier-Achse des Graphen); dazu `TYP_COLOR`/`TIER_COLOR` ([graph/constants.js](../public/js/graph/constants.js)), `--fig-hue` ([figuren.css](../public/css/entities/figuren.css)), Prompt-Enum (`komplett/schema-strings.js`), `figuren.type.<key>` in beiden Locales. **Ein Typ-Key ist eine Persistenz-Konstante:** ergänzen ja, umbenennen nein. Gate: [figur-typen.test.mjs](../tests/unit/figur-typen.test.mjs).
- **Neuer Beziehungstyp:** keine Schemaänderung (`figure_relations.typ` ist Freitext); SSoT `RELATION_TYPES` in [beziehung-typen.js](../public/js/book/beziehung-typen.js) (Kopfkommentar nennt Graph-Styling, Nähe-Standard, i18n). Gate: [beziehung-typen.test.mjs](../tests/unit/beziehung-typen.test.mjs). `from_fig_id`/`to_fig_id` sind INTEGER-FK auf `figures.id`; Schreib-/Lesepfade übersetzen TEXT-fig_id ↔ id per Lookup-Map ([figures.js](../db/figures.js) `saveFigurenToDb`, [routes/jobs/shared/queries.js](../routes/jobs/shared/queries.js)).

### Buch-Metadaten

Genau ein Ort je Feld: `book_settings` (`/booksettings`): Schreib-/Analyse-Kontext (Sprache, Buchtyp, Stil, Ziele, Zitierstil, Recherche); `book_publication` (`/publication`): alles, was nach aussen geht (Klappentext `description`, Titelei, Vita, Autorname, ISBN, Verlag, Cover/Autorfoto, Zielgruppe, Vergleichstitel, EPUB); Reihe + Bandnummer nur `book_series`/`book_series_members`. Vor jedem neuen Buchfeld **alle drei** prüfen; Exposé, PDF-/DOCX-Profile und Exporte **lesen** von dort. Ein neues Buchthema bekommt eine Zeile in `OWNERS` des Gates [book-meta-single-place.test.js](../tests/unit/book-meta-single-place.test.js).
