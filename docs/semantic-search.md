# Semantische Suche (Embeddings)

Kontobezogenes Active Learning aus explizitem Treffer-Feedback für Suche, Beats, Motive und Redundanz-Radar: [semantic-learning.md](semantic-learning.md).

Bedeutungs-basierte Suche über ein Buch: Seiten, Szenen, Figuren, Schauplätze, Weltfakten und Recherche-Schnipsel (inkl. des extrahierten Volltexts hochgeladener PDFs) werden in Chunks zerlegt, über einen **self-hosted, OpenAI-kompatiblen `/v1/embeddings`-Endpunkt** (z.B. LocalAI, llama.cpp) in Float32-Vektoren übersetzt und per Cosinus-Ähnlichkeit durchsucht. **Rein rückwärtsgewandt** — liest bestehende Inhalte, schreibt nie in den Buchtext (analog Recherche-/Buch-Chat).

Der Index ist ein **reiner Ableitungs-Index** (wie FTS5): jederzeit aus den Quelltabellen neu berechenbar. Host/Model/Key liegen in `app_settings` (`embed.*`) und verlassen den Server nie.

## Inhalt

Aufgeteilt nach Themen; nur die Datei öffnen, um die es geht.

- **[Trefferqualität: die drei Stufen](semantic-search/trefferqualitaet.md)** — Trefferqualität — die drei Stufen des Freitext-Pfads
- **[Einstiegspunkte und Fragen jenseits der Trefferliste](semantic-search/einstiegspunkte.md)** — Einstiegspunkte · Zwei Fragen jenseits der Trefferliste
- **[Index-Job und Query](semantic-search/pipeline.md)** — Pipeline

## Freischalten

Admin → Einstellungen → Tab **„Semantik"** ([admin-settings-embed.html](../public/partials/admin-settings-embed.html)). Settings-Keys (Defaults in [lib/app-settings.js](../lib/app-settings.js)):

| Key | Default | Bedeutung |
|-----|---------|-----------|
| `embed.enabled` | `false` | Kill-Switch |
| `embed.host` | `''` | Basis-URL des Embedding-Endpunkts (ohne `/v1`) |
| `embed.model` | `bge-m3` | Embedding-Modell (steht im Chunk-Key → Modellwechsel = Reindex) |
| `embed.dim` | `1024` | Vektor-Dimension (muss zum Modell passen) |
| `embed.timeout_ms` | `60000` | HTTP-Timeout pro Batch im Index-Lauf |
| `embed.query_timeout_ms` | `30000` | HTTP-Timeout einer Anfrage-Einbettung (Suche, Chat-Kontext, Anker) |
| `embed.autoindex_delay_s` | `900` | Sekunden Ruhe nach einer Buch-Änderung bis zum Auto-Index (`0` = nur Nacht-Cron) |
| `embed.api_key` | `''` | optionaler Bearer-Token |

**Gate:** `embed.isEnabled()` = `embed.enabled === true` **und** `embed.host` gesetzt ([lib/embed.js](../lib/embed.js)#`isEnabled`). Das `/config` exponiert daraus `semanticSearch.enabled` ([routes/proxies.js](../routes/proxies.js)), das Frontend spiegelt es nach `Alpine.store('config').semanticSearchEnabled` ([app-init.js](../public/js/app/app-init.js)). Zusätzlich verlangen die UI-Einstiege ein **gewähltes Buch** (`semanticAvailable`-Getter in [search-card.js](../public/js/cards/search-card.js)) — Vektoren leben pro Buch.

## Datenmodell — `semantic_chunks`

Migrationen **240** + **251** + **259** ([db/migrations.js](../db/migrations.js)) + **306** ([db/migrations/0306-semantic-locations-facts-state.js](../db/migrations/0306-semantic-locations-facts-state.js)) + **386** ([db/migrations/0386-page-summaries.js](../db/migrations/0386-page-summaries.js)). Polymorph nach `kind` (`page`/`scene`/`figure`/`research`/`location`/`fact`/`summary`), modelliert wie `motif_occurrences` — **typisierte FK-Spalten statt einer untypisierten Ref**, sodass die DB die Referenz selbst durchsetzt:

- `kind` (`CHECK` auf die sieben Werte) plus je eine nullable FK-Spalte: `page_id` → `pages(page_id)`, `scene_id` → `figure_scenes(id)`, `figure_id` → `figures(id)`, `research_item_id` → `research_items(id)`, `location_id` → `locations(id)`, `world_fact_id` → `world_facts(id)`, `summary_page_id` → `page_summaries(page_id)`, alle **ON DELETE CASCADE**. Ein `CHECK` erzwingt, dass genau eine Spalte gesetzt ist und sie zu `kind` passt (sentinel-frei).
- `entity_id` ist eine **`GENERATED … VIRTUAL`-Spalte** (`COALESCE` der sieben FK-Spalten). Alle Lesepfade fragen polymorph darüber ab (`WHERE kind = ? AND entity_id = ?`, `COUNT(DISTINCT entity_id)`, `JOIN figures ON f.id = sc.entity_id`); geschrieben wird ausschliesslich über die typisierten Spalten (`_entityCols()` in [db/semantic-chunks.js](../db/semantic-chunks.js) ist der einzige Übersetzer). Abgeleitet statt dupliziert → kann nicht abdriften.
- `book_id` → `books(book_id)` **ON DELETE CASCADE**, `chunk_ix`, `content_hash`, `model`, `dim`, `vector BLOB` (Float32 LE), `text`.
- `UNIQUE(kind, entity_id, chunk_ix, model)` als benannter Index `idx_semchunk_uniq` (Table-Constraints können keine generierte Spalte referenzieren) — Mehr-Modell-Koexistenz, Query filtert aufs aktive Modell.
- Weitere Indexe: `idx_semchunk_book(book_id, kind)` + je einer auf `page_id`/`scene_id`/`figure_id`/`research_item_id` (FK-Deckung für den CASCADE-Scan).

**`kind='research'` — warum im Buch-Index und nicht in einer eigenen Tabelle.** `research_items` ist buchgebunden wie Seite/Szene/Figur; eine zweite Tabelle wäre eine Kopie mit anderem FK. Der User-Pool `sources` bekam dagegen `source_semantic_chunks`, weil Quellen **personen**-gebunden sind (kein `book_id`) — das ist der Unterschied, an dem die Entscheidung hängt, nicht „PDF ja/nein". Indexgut ist `title + body + doc_text` am Stück; bei einem Dokument-Eintrag ist der PDF-Volltext der weitaus grösste Anteil. **Archivierte Einträge werden mitindexiert** — der FTS5-Index tut es auch, und die Hybrid-Fusion mischt beide Ranglisten: ein einseitiger Filter liesse FTS-Kandidaten ohne semantisches Gegenstück auftauchen.

**Chat-Verläufe liegen nicht hier**, sondern in `chat_semantic_chunks` (pro User, kein Buchinhalt) — gleicher Endpunkt, eigener Job `chat-embed-index`; siehe [chats.md](chats.md#suche-im-verlauf).

**Frische nach einem PDF-Upload:** `POST /research/:id/doc` ruft `enqueueEmbedIndexJob(bookId)` ([routes/jobs/embed-index.js](../routes/jobs/embed-index.js)) — non-fatal, dedupt gegen einen laufenden Job des Buchs. Ohne das bliebe ein frisch hochgeladenes PDF bis zum Nacht-Cron nur per Wortmatch auffindbar. Der Delta-Cache macht den Lauf billig: nur die Chunks des neuen Dokuments werden embeddet. Anlegen und Text-Änderungen von Recherche-Notizen (`POST /research`, `PATCH /research/:id` mit Titel/Inhalt/Quelle/URLs, übernommene Vorschläge des Recherche-Chats) stossen den entprellten Auto-Index an (`scheduleAutoIndex`, wie das Speichern eines Abschnitts); Schalter wie Anheften, Archiv, Status und Tags nicht — sie stehen nicht im Index.

**`semantic_index_state`** (`book_id` + `model` als PK, `indexed_at`; CASCADE mit dem Buch) hält den **Beginn** des letzten **vollständigen** Laufs — was nach dem Sammeln geändert wurde, steht nicht im Index und zählt darum im `updated_at > indexed_at`-Vergleich als veraltet. `indexState(bookId)` ([lib/semantic-retrieval.js](../lib/semantic-retrieval.js)) liefert `{ ready, lastIndexedAt }` für Konsumenten, die frische Inhalte neben dem Index ergänzen. Quelle für `indexReady` und für `lastIndexedAt`/`staleCount` der Such-Karte (`indexStatus`).

**Cleanup:** Der Entity-Delete cascadet in der DB. Die expliziten Hooks in [db/pages.js](../db/pages.js) (`remove('page', …)`) und [routes/figures.js](../routes/figures.js) (`remove('scene'/'figure', …)`) bleiben als sofortige Freigabe im selben Transaktionsschritt. Eine in ein anderes Buch **verschobene Seite** nimmt ihre Chunks mit (`MOVE_WITH_PAGE` in [localdb-move.js](../lib/content-store/backends/localdb-move.js) führt die `book_id` nach) — der Text ist derselbe, der Auto-Index des Zielbuchs übernimmt die Vektoren über den Delta-Cache. `pruneMissing()` deckt den Fall ab, den kein FK sieht: die Entität existiert noch, ist aber nicht mehr indizierbar (stale-Figur/-Schauplatz).

## Nacht-Cron

`reindexAllBooks()` ([routes/jobs/embed-index.js](../routes/jobs/embed-index.js), eingehängt in [lib/cron.js](../lib/cron.js)) reiht pro Buch (`contentStore.listBooks`) einen `embed-index`-Job ein (Dedup gegen laufende Jobs). Die Folge-Scans (Motiv-Scan, Beat-/Figuren-Anker, Redundanz-Radar) laufen je (Buch, Nutzer), dem die gescannten Daten gehören (Motive, Werkstatt-Figuren, Beats, frühere Läufe); vor jedem Nachtlauf prüft der Cron, ob dieser Nutzer noch die Mindestrolle des manuellen Starts hat (`hasBookRole` in [db/book-access.js](../db/book-access.js)) — wem der Zugriff entzogen wurde, für den läuft nichts mehr. Der Delta-Cache hält den Reindex billig: bereits indizierte Bücher embedden nur seit gestern geänderte Chunks neu, nie-indizierte Bücher bekommen ihren Erst-Index. **Motiv-Scan, Beat- und Figuren-Anker starten erst, wenn jeder Index-Lauf durch ist** (`whenIndexIdle` pro Buch): die Queue arbeitet mehrere Jobs parallel ab, und ein Scan im zweiten Slot läse sonst einen halb gebauten Index und ersetzte seine Fundstellen durch ein Teilergebnis. Der **Quellen-Index** (`source-embed-index`) startet ebenfalls erst, wenn alle Buch-Läufe durch sind — beide teilen sich dasselbe Embedding-Backend. Suche und Buchlandkarte finden einen laufenden Index-Lauf über `GET /jobs/active?type=embed-index&book_id=…` (System-Job, gesucht ohne User, dafür mit Buch-ACL `viewer`). In der Job-Leiste erscheint jeder Lauf bei allen Usern mit Zugriff aufs Buch, ohne Abbrechen-Knopf.

## Pflicht-Invarianten

- **Nie generativ** — die semantische Suche findet nur Bestehendes, schreibt nie in den Buchtext.
- **Reiner Ableitungs-Index** — keine Wahrheit in `semantic_chunks`; jederzeit via `embed-index` neu berechenbar.
- **Query filtert aufs aktive Modell** (`embed.model`). Modellwechsel im Admin → alte Modell-Chunks bleiben liegen, bis der nächste vollständige Lauf unter dem neuen Modell sie über `clearForeignModels` räumt. Bis dahin meldet `indexReady` „kein Index".
- **„Kein Treffer" heisst nur mit `indexReady` „kommt nicht vor"** — wer aus einer leeren Trefferliste gespeicherte Fundstellen ableitet oder ersetzt (Motiv-Scan, Beat-/Figuren-Anker), prüft vorher `indexReady(bookId)` und lässt die Daten sonst unangetastet.
- **Ein Index-Lauf pro Buch** — Läufe sind System-Jobs, angefordert wird ausschliesslich über `enqueueEmbedIndexJob` (Folgelauf statt Parallel-Lauf).
- **Host/Model/Key nie im `/config`** — nur der abgeleitete Bool `semanticSearch.enabled` geht ans Frontend.
- **Kennzahlen über der Wolke rechnen im Vollraum** — die 2D-Projektion der Buchlandkarte ist eine Anzeige, keine Datenquelle. Wer eine neue Kennzahl ergänzt, nimmt die Original-Vektoren.
- **Kein Befund ohne Nulltest** — Bruchstellen, Echos und Teilungen der Buchlandkarte melden nur, was ein gleichförmiges oder ungeordnetes Buch nicht ebenso hervorbrächte (Permutations-, Robust-z- bzw. Referenz-Wolken-Test). Eine Top-K-Liste ohne Schwelle füllte sich in jedem Buch.
- **`embed.dim` muss zum Modell passen** — Vektoren ungleicher Länge ranken nie als Treffer (die Suche überspringt sie).
