# ERD — schreibwerkstatt

Übersicht der Beziehungen und, je Tabelle, was die Spalten bedeuten, sofern Name und Typ es nicht sagen. Spalten, Typen und `ON DELETE` stehen im Schema: [db/squashed-schema.js](../db/squashed-schema.js).

> **Pflege.** Neue Tabelle: FK-Kante in die Übersicht und Tabelle in den passenden Abschnitt, mit Anmerkung nur für erklärungsbedürftige Spalten. Gegated: [erd-drift.test.mjs](../tests/unit/erd-drift.test.mjs) (jede Tabelle genannt, keine gelöschte). Migrations-Regeln: [db/CLAUDE.md](../db/CLAUDE.md).

---

## 1 · Übersicht der FK-Kanten

```mermaid
erDiagram
  books ||--o{ chapters              : has
  books ||--o{ pages                 : has
  books ||--o{ page_deletions        : logs
  chapters |o--o{ page_deletions     : trashed_from
  chapters ||--o{ pages              : groups
  chapters ||--o{ chapters           : "parent (max 3 levels)"

  books ||--o{ figures               : has
  books ||--o{ locations             : has
  books ||--o{ figure_scenes         : has
  books ||--o{ songs                 : has
  books ||--o{ world_facts           : has
  books ||--o{ world_facts_scan      : has
  books ||--o{ world_fact_verdicts   : has
  books ||--o{ world_fact_suppressions : has
  books ||--o{ figure_relations      : has
  books ||--o{ figure_relation_suppressions : has
  books ||--o{ relation_check_dismissals : has
  books ||--o{ zeitstrahl_events     : has
  books ||--o{ continuity_checks     : has
  books ||--o{ continuity_issues     : has
  books ||--o{ chapter_narrative_profile : has
  books ||--o{ book_reviews          : has
  books ||--o{ book_exposes          : has
  books ||--o{ expose_synopsis_cache : has
  books ||--o{ chapter_reviews       : has
  books ||--o{ book_stats_history    : has
  books ||--o{ page_stats            : has
  books ||--|| book_settings         : has
  books ||--o{ job_checkpoints       : has
  books ||--o{ job_runs              : has
  books ||--o{ ai_cost_ledger        : has
  books ||--o{ chat_sessions         : has
  books ||--o{ ideen                 : has
  ideen ||--o{ idea_links            : links
  ideen ||--o{ idea_sources          : "stammt aus"
  ideen ||--o| idee_check_hints      : hint
  pages ||--o{ idee_check_hints      : beleg
  pages ||--o{ idee_check_baselines  : baseline
  app_users ||--o{ idee_check_baselines : owns
  research_items ||--o{ idea_links   : "linked from"
  plot_beats ||--o{ idea_links       : "linked from"
  motifs ||--o{ idea_links           : "linked from"
  draft_figures ||--o{ idea_links    : "linked from"
  plot_threads ||--o{ idea_links     : "linked from"
  books ||--o{ book_source_links     : uses
  sources ||--o{ book_source_links   : "used by"
  sources ||--o{ source_tags         : tagged
  sources ||--o{ source_citations    : "cited in"
  pages ||--o{ source_citations      : cites
  books ||--o{ source_detect_runs    : "detection runs"
  chapters ||--o{ source_detect_runs : "scoped to"
  sources ||--o{ source_semantic_chunks : "PDF text embedded"
  pages ||--o{ xref_anchors          : "numbers"
  pages ||--o{ xref_links            : "refers from"
  chapters ||--o{ xref_links         : "referred to"
  books ||--o{ pdf_export_profile    : has
  books ||--o{ docx_export_profile   : has
  books ||--|| book_publication      : has
  book_series ||--o{ book_series_members : "Bände"
  books ||--o| book_series_members   : "Band in Reihe"
  books ||--o{ user_page_usage       : has
  books ||--o{ usage_events          : "context of"
  books ||--o{ finetune_exports      : "trained from"
  finetune_exports ||--o{ finetune_export_files : contains
  books ||--o{ book_access           : has
  books ||--o{ book_shelf            : "shelved by"
  books ||--o{ komplett_scope        : "run scope"
  pages ||--o{ komplett_page_state   : "analysed text"
  books ||--o{ analysis_stand        : "analysed at"
  books ||--o{ ai_proposals          : "open style suggestion"
  books ||--o{ book_share_invites    : has
  books ||--o{ page_locks            : locks
  books ||--o{ writing_time          : has
  books ||--o{ writing_hour          : has
  books ||--o{ writing_session       : has
  books ||--o{ writing_sprints       : has
  books ||--o{ writing_activity      : has
  books ||--o{ lektorat_time         : has
  books ||--o{ stt_time              : has
  books ||--o{ chapter_extract_cache : has
  books ||--o{ book_extract_cache    : has
  books ||--o{ chapter_review_cache  : has
  books ||--o{ book_review_cache     : has
  books ||--o{ ungrouped_review_cache : has
  books ||--o{ ungrouped_extract_cache : has
  books ||--o{ chapter_macro_review_cache : has
  books ||--o{ tagebuch_rueckblick_cache : has
  books ||--o{ tagebuch_rueckblicke  : has
  books ||--o{ lektorat_cache        : has
  books ||--o{ finetune_ai_cache     : has
  books ||--o{ draft_figures         : has
  books ||--o{ werkstatt_runs        : has
  books ||--o{ storylines            : has
  storylines ||--o{ zeitstrahl_events : groups
  storylines ||--o{ figure_events     : groups
  books ||--o{ plot_acts             : has
  books ||--o{ plot_beats            : has
  books ||--o{ plot_threads          : has
  plot_acts ||--o{ plot_beats        : groups
  plot_threads ||--o{ plot_acts      : "own acts (hybrid)"
  plot_threads ||--o| plot_beats     : "beat in lane"
  figures ||--o| plot_threads        : "thread of figure"
  draft_figures ||--o| plot_threads  : "thread of draft figure"
  chapters ||--o| plot_threads       : "thread chapter"
  chapters ||--o| plot_beats         : "beat lands in"
  books ||--o{ plot_consistency_runs : has
  books ||--o{ plot_brainstorm_runs  : has
  plot_acts ||--o| plot_brainstorm_runs : "for act"
  plot_threads ||--o| plot_brainstorm_runs : "for thread"
  books ||--o{ themes                : has
  books ||--o{ motifs                : has
  books ||--o{ motif_graph_layout    : has
  books ||--o{ motif_brainstorm_runs : has
  books ||--o{ motif_consistency_runs : has
  themes ||--o{ motifs               : clusters
  motifs ||--o{ motif_relations      : "motif ↔ motif"
  motifs ||--o{ motif_figures        : "soll figure"
  motifs ||--o{ motif_draft_figures  : "soll draft figure"
  motifs ||--o{ motif_beats          : "soll beat"
  motifs ||--o{ motif_chapters       : "soll chapter"
  motifs ||--o{ motif_pages          : "soll page"
  motifs ||--o{ motif_occurrences    : "detected (ist)"
  books ||--o| book_lexicon          : "wortschatz (ist)"
  books ||--o{ lexicon_terms         : "top terms"
  books ||--o{ lexicon_ngrams        : "top phrases"
  pages ||--o{ lexicon_terms         : "first occurrence"
  pages ||--o{ lexicon_ngrams        : "first occurrence"
  books ||--o{ chapter_lexicon       : "kapitel-band"
  chapters ||--o| chapter_lexicon    : "wortschatz je kapitel"
  books ||--o{ figure_idiolect       : "idiolekt"
  figures ||--o| figure_idiolect     : "rede der figur"
  plot_beats ||--o{ plot_beat_figures : has
  plot_beats ||--o{ plot_beat_locations : "spielt-an"
  locations  ||--o{ plot_beat_locations : "schauplatz-von"
  figures ||--o{ plot_beat_figures   : "appears in beat"
  plot_beats ||--o{ plot_beat_draft_figures : has
  draft_figures ||--o{ plot_beat_draft_figures : "appears in beat"
  plot_beats ||--o{ plot_beat_relations : "causal/setup edge"
  books ||--o{ plot_beat_abgleich     : has
  plot_beats ||--o| plot_beat_abgleich : "plan vs. text"
  pages ||--o{ plot_beat_abgleich     : "belegt in"
  plot_beats ||--o{ plot_beat_abgleich_stellen : "hängt an"
  pages ||--o{ plot_beat_abgleich_stellen : "geprüft in"
  draft_figures ||--o{ motif_draft_figures : "soll"
  book_categories |o--o{ books         : groups
  books ||--o| blog_connections      : "wp-link"
  blog_connections ||--o{ blog_page_links : "has"
  pages ||--o| blog_page_links       : "wp-mirror"
  blog_connections ||--o{ blog_link_tombstones : "gone"
  pages ||--o| blog_link_tombstones  : "wp-gone"
  books ||--o| hubspot_connections   : "hubspot-link"
  hubspot_connections ||--o{ hubspot_page_links : "has"
  pages ||--o| hubspot_page_links    : "hubspot-mirror"
  blog_connections ||--o{ sync_media_cache : "media"
  hubspot_connections ||--o{ sync_media_cache : "media"

  books ||--o{ share_links           : has
  pages |o--o{ share_links           : "shared as page"
  page_deletions |o--o{ share_links  : "parked with trash"
  chapters ||--o{ share_links        : "shared as chapter"
  app_users ||--o{ share_links       : owns
  share_links ||--o{ share_comments  : has
  books ||--o{ review_imports : "word review"
  review_imports ||--o{ share_comments : "imported"
  app_users ||--o{ review_imports : "imported by"
  share_links ||--o{ share_views      : "access log"
  share_links ||--o{ share_feedback   : "overall feedback"
  share_links ||--o{ share_link_reviewers : "review reviewers"
  chapters |o--o{ share_link_reviewers : "review position/marker"
  share_views ||--o{ share_view_sections : "per-chapter depth"
  chapters ||--o{ share_view_sections : "read depth"

  book_categories ||--o{ book_categories : parent

  draft_figures ||--o{ werkstatt_runs : "ki-history"
  draft_figures ||--o{ draft_figure_occurrences : "bogen-ist"

  pages ||--o{ page_checks           : has
  pages ||--|| page_textsorte        : has
  pages ||--|| page_structure_checks : has
  pages ||--|| page_editorial_status : has
  pages ||--o{ page_editorial_status_events : has
  pages ||--|| page_headline        : has
  pages ||--o{ page_headline_variants : has
  pages ||--o| page_blog_meta       : "blog data"
  page_images ||--o{ page_blog_meta : "featured image"
  pages ||--|| page_stats            : has
  pages ||--o{ chat_sessions         : has
  pages ||--o{ page_figure_mentions  : has
  pages ||--o{ figure_page_belege    : has
  pages ||--o{ page_location_mentions : has
  pages ||--o{ page_song_mentions    : has
  pages ||--o{ figure_events         : at
  pages ||--o{ figure_scenes         : at
  pages ||--o{ zeitstrahl_event_pages: at
  pages ||--o{ world_fact_pages      : belegt
  pages ||--o{ ideen                 : at
  pages ||--o{ lektorat_time         : on
  pages ||--o{ lektorat_cache        : cached
  pages ||--o{ locations             : firstMention
  pages ||--o{ songs                 : firstMention
  pages ||--o{ figures               : firstMention
  pages ||--|| page_locks            : locked
  pages |o--o{ page_images           : "embedded images"
  book_stash |o--o{ page_images      : "own copies"
  pages ||--o{ page_revisions        : has
  pages ||--o{ page_style_hidden     : "checks hidden"
  books ||--o{ page_revisions        : has
  books ||--o{ book_stash            : stashes
  pages |o--o{ book_stash            : "cut from"
  app_users |o--o{ book_stash        : "stashed by"
  books ||--|| book_order            : has
  pages ||--o{ user_page_usage       : "recency of"

  pages         ||--o{ semantic_chunks : "ist (kind=page)"
  figure_scenes ||--o{ semantic_chunks : "ist (kind=scene)"
  figures       ||--o{ semantic_chunks : "ist (kind=figure)"
  research_items ||--o{ semantic_chunks : "ist (kind=research)"
  locations     ||--o{ semantic_chunks : "ist (kind=location)"
  world_facts   ||--o{ semantic_chunks : "ist (kind=fact)"
  page_summaries ||--o{ semantic_chunks : "ist (kind=summary)"
  pages         ||--o| page_summaries : "Inhaltsangabe"
  books         ||--o{ page_summaries : has
  books         ||--o{ semantic_index_state : "letzter vollständiger Index-Lauf"
  app_users     ||--o{ semantic_feedback : "Nutzerbewertungen semantischer Treffer"
  books         ||--o{ semantic_feedback : "buchbezogen (SET NULL)"
  app_users     ||--o{ semantic_learning_models : "Kalibrierung je (user,task,model_key)"
  books         ||--o{ redundancy_runs : "letzter Redundanz-Radar-Lauf"
  app_users     ||--o{ redundancy_runs : "pro User"
  books         ||--o{ redundancy_dismissals : "ignorierte Paare"
  app_users     ||--o{ redundancy_dismissals : "pro User"
  pages         ||--o{ redundancy_dismissals : "Seitenpaar (kind=page)"
  figures       ||--o{ redundancy_dismissals : "Figurenpaar (kind=figure)"
  research_items ||--|| interview_transcripts : "ist (kind=transcript)"
  interview_transcripts ||--o{ interview_segments : has
  interview_transcripts ||--o{ interview_speakers : has
  sources ||--o{ interview_speakers   : "O-Ton-Quelle"

  app_users ||--o{ book_access       : grants
  app_users ||--o{ usage_events      : "acts in"
  app_users ||--o{ finetune_exports  : exports
  app_users ||--o{ book_shelf        : "pins/archives"
  app_users ||--o{ komplett_scope    : "chooses run scope"
  app_users ||--o{ komplett_page_state : "catalogue of"
  app_users ||--o{ analysis_stand    : "analysis of"
  app_users ||--o{ page_style_hidden : "hides checks"
  app_users ||--|| author_profile    : "own style profile"
  app_users ||--o{ ai_proposals      : "open AI suggestion"
  app_users ||--o{ page_locks        : holds
  app_users ||--o{ research_items    : "sets status (status_by)"
  app_users ||--o{ page_presence     : pings
  app_users ||--o{ book_presence     : pings
  app_users ||--o{ app_users_devices : "owns devices"
  app_users ||--o{ budget_alerts     : dedupes
  app_users ||--o{ user_dictionary   : owns
  app_users ||--o{ js_errors         : logs
  app_users ||--|| user_credentials  : "local password hash"
  app_users ||--o{ user_password_tokens : "set/reset links"
  ai_profiles ||--o{ app_users       : "assigned to"
  app_users ||--o| ai_profiles       : "own API access"
  books     ||--o{ user_dictionary   : "scoped (NULL=global)"
  app_users ||--o{ languagetool_disabled_rules : "switched off"
  books     ||--o{ languagetool_disabled_rules : "scoped (NULL=global)"

  user_invites ||--o{ registration_requests : "linked invite"
  pages ||--o{ page_presence         : "online viewers"
  pages ||--o{ book_presence         : "current page"
  books ||--o{ page_presence         : has
  books ||--o{ book_presence         : "open on devices"
  app_users_devices ||--o{ page_presence : "pinged from"
  app_users_devices ||--o{ book_presence : "pinged from"
  app_users_devices ||--o{ pages         : "last edited from"

  chapters ||--o{ figure_appearances     : has
  chapters ||--o{ figure_events          : at
  chapters ||--o{ figure_scenes          : at
  chapters ||--o{ location_chapters      : has
  chapters ||--o{ continuity_issue_chapters : ref
  chapters ||--o{ zeitstrahl_event_chapters : at
  chapters ||--o{ chapter_reviews        : has
  chapters ||--o{ chapter_extract_cache  : cached
  chapters ||--o{ chapter_review_cache   : cached
  chapters ||--o{ chapter_macro_review_cache : cached
  chapters ||--o{ ideen                  : at
  chapters ||--o{ pages                  : groups
  chapters ||--o{ page_checks            : ref

  figures ||--o{ figure_tags             : tagged
  figures ||--o{ figure_appearances      : appears
  figures ||--o{ figure_events           : has
  figures ||--o{ scene_figures           : in
  figures ||--o{ location_figures        : at
  figures ||--o{ song_figures            : likes
  figures ||--o{ page_figure_mentions    : mentioned
  figures ||--o{ figure_page_belege      : "evidence (unnamed)"
  locations ||--o{ page_location_mentions : mentioned
  songs ||--o{ page_song_mentions        : mentioned
  figures ||--o{ continuity_issue_figures: ref
  figures ||--o{ zeitstrahl_event_figures: ref
  figures ||--o{ figure_relations        : from
  figures ||--o{ figure_relations        : to
  figures ||--o{ figure_relation_suppressions : from
  figures ||--o{ figure_relation_suppressions : to
  relation_check_dismissals ||--o{ relation_check_dismissal_figures : has
  figures ||--o{ relation_check_dismissal_figures : ref
  figures ||--o{ draft_figures           : "imported as"
  figures ||--o| figure_ages             : "age index"
  figures ||--o{ figure_inner_facts      : "inner life"
  pages   ||--o{ figure_inner_facts      : "from / until (SET NULL)"
  figures ||--o{ figure_views            : "view of (figure_id, other_id)"
  figure_views ||--o{ figure_view_steps  : course
  pages   ||--o{ figure_view_steps       : "turning point (SET NULL)"
  books   ||--o{ figure_inner_facts      : has
  books   ||--o{ figure_views            : has
  books   ||--o{ figure_inner_scans      : "scan head (CASCADE)"
  figures ||--o| figure_school_paths     : "school path"
  figures ||--o{ figure_jobs             : "career"
  figures ||--o{ figure_hobbies          : "hobby"
  pages   ||--o{ figure_jobs             : "evidence"
  pages   ||--o{ figure_hobbies          : "evidence"
  figures ||--o{ figure_age_belege       : "age evidence"
  figures ||--o{ figure_aliases          : "alias"

  locations ||--o{ scene_locations       : in
  locations ||--o{ location_figures      : has
  locations ||--o{ location_chapters     : at
  locations ||--o{ location_aliases      : "alias"
  locations ||--o{ locations             : parent
  locations ||--o{ locations             : "ki_parent (Analyse)"
  figures ||--o{ figures                 : "übernommen aus Vorband"
  locations ||--o{ locations             : "übernommen aus Vorband"

  songs ||--o{ song_figures              : has
  songs ||--o{ song_chapters             : at

  figure_scenes ||--o{ scene_figures     : has
  figure_scenes ||--o{ scene_locations   : has
  chapters ||--o{ song_chapters          : has

  zeitstrahl_events ||--o{ zeitstrahl_event_chapters : refs
  zeitstrahl_events ||--o{ zeitstrahl_event_pages    : refs
  zeitstrahl_events ||--o{ zeitstrahl_event_figures  : refs

  continuity_checks ||--o{ continuity_issues          : has
  continuity_issues ||--o{ continuity_issue_figures   : refs
  continuity_issues ||--o{ continuity_issue_chapters  : refs
  pages ||--o{ continuity_issues                      : "anchors stelle_a/b"

  chat_sessions ||--o{ chat_messages     : has
  chat_sessions ||--o{ chat_images       : "generated in chat"
  chat_messages ||--o{ chat_semantic_chunks : "round embedded"

  books     ||--o{ book_snapshots : has
  books     ||--o{ book_submissions : has
  book_snapshots |o--o{ book_submissions : "froze text of"
  book_submissions ||--o{ book_submission_events : "history"
  book_snapshots |o--o{ book_submission_events : "froze text of"
  books     ||--o{ name_guard_ignores : has
  books             ||--o{ research_items      : has
  research_items    ||--o{ research_item_tags  : tagged
  research_items    ||--o{ research_item_urls  : urls
  research_items    ||--o{ research_item_links : links
  research_items    ||--o{ research_item_findings : "crosscheck findings"
  books             ||--o{ research_item_findings : has
  pages             ||--o{ research_item_findings : "finding at"
  chapters          ||--o{ research_item_links : "linked (chapter)"
  pages             ||--o{ research_item_links : "linked (page)"
  figures           ||--o{ research_item_links : "linked (figure)"
  locations         ||--o{ research_item_links : "linked (location)"
  figure_scenes     ||--o{ research_item_links : "linked (scene)"
  plot_beats        ||--o{ research_item_links : "linked (beat)"
  plot_threads      ||--o{ research_item_links : "linked (thread)"
  world_facts ||--o{ world_fact_pages : "belegt in"
  world_facts ||--o{ world_fact_chapters : in
  chapters  ||--o{ world_fact_chapters : tagged
  world_facts ||--o{ world_fact_suppressions : "ersetzt (SET NULL)"
  books ||--o{ figure_age_scans : "scan head (CASCADE)"
  chapters                   ||--o{ chapter_narrative_profile : profiles
  chapter_narrative_profile  ||--o{ chapter_narrative_themes  : themes
  books                      ||--o{ narrative_report           : has
  app_users                  ||--o{ narrative_report           : authors
  plot_beats        ||--o{ plot_beat_occurrences      : "detected (ist)"
  pages             ||--o{ plot_beat_occurrences      : ist
  figure_scenes     ||--o{ plot_beat_occurrences      : ist
  books             ||--o{ plot_beat_relations        : has
  books    ||--o{ motif_brainstorm_cache : has
  figures  ||--o{ motif_figures     : "soll"
  plot_beats ||--o{ motif_beats     : "soll"
  chapters ||--o{ motif_chapters    : "soll"
  pages    ||--o{ motif_pages       : "soll"
  pages    ||--o{ motif_occurrences : "ist"
  figure_scenes ||--o{ motif_occurrences : "ist"
  share_comments   ||--o{ share_comments    : "reply (parent_id)"
  app_users        ||--o{ share_comments    : "authored reply"
  app_users        ||--o{ api_tokens        : owns
  app_users        ||--o{ device_tokens     : owns
```

---

## 2 · Buch-Hierarchie + Lektorat-Kern

- **books**: `owner_email` Erst-Backfiller / book_access-Bridge
- **chapters**: `parent_chapter_id` NULL = top-level, max Tiefe 3 · `excluded` 1 = aus Export/Bewertung/Komplettanalyse ausgeschlossen (Lektorat/Fassungen bleiben), kaskadiert auf Unterkapitel · `created_at` Anlage; Bestand vor 381 geschaetzt (aeltester Abschnitt oder updated_at)
- **pages**: `dirty` Konflikterkennung Sync-Pull · `last_editor_email` Letzter Body-Autor; Quelle fuer Tree-/Toast-Hinweise · `last_editor_device_id` ON DELETE SET NULL; Geraet des letzten Body-Edits, geraete-bewusster /changes-Feed · `last_save_id` Client-Kennung des Saves, der body_html schrieb; Eigen-Save-Erkennung bei verlorener Antwort, Body-Write ohne Kennung setzt NULL · `created_at` Anlage; Bestand vor 381 geschaetzt (aelteste Revision oder updated_at)
- **page_deletions**: `page_id` geloeschte Seite (kein FK, da Seite bereits geloescht) · `page_name` Name zum Zeitpunkt des Deletes · `deleted_at` ISO-8601; Cursor fuer /changes-Feed · `deleted_by_email` Loeschender User · `device_id` Geraet des Loeschers · `body_html` Papierkorb: Inhalt beim Loeschen (NULL = nicht wiederherstellbar) · `chapter_id` ON DELETE SET NULL; Kapitel beim Loeschen · `images_json` Papierkorb: referenzierte Bild-BLOBs als base64 · `restored_at` ISO-8601; gesetzt nach Wiederherstellung
- **page_stats**: `sentence_lens` Satzlaengen in Leserichtung · `opener_counts` erstes Wort je Satz + Nachbar-Wiederholungen · `metrics_at` Zeitpunkt der letzten Stil-Berechnung · `metrics_src` pages.updated_at des gemessenen Texts (veraltet, wenn abweichend)
- **book_stash**: `page_id` Herkunfts-Abschnitt · `user_email` wer abgelegt hat · `html` bereinigte Passage (cleanPageHtml, ohne data-bid) · `note` Notiz des Autors, NULL = keine · `inserted_at` zuletzt eingefügt, NULL = nie · `deleted_at` gelöscht (rückgängig machbar), der Nachtlauf räumt; NULL = liegt in der Ablage
- **page_revisions**: `source` focus|main|book|chat-apply|lektorat-apply|import|conflict|macapp|split|restore|review|offline|merge · `client` Browser·OS bzw. nativer Client · `pinned` angeheftet = von der Retention ausgenommen · `label` Name einer angehefteten Revision · `canon_hash` SHA-1 der kanonischen Form (Dedup); Alt-Zeilen NULL
- **page_images**: `page_id` ON DELETE CASCADE; NULL = Bild einer Ablage-Passage · `stash_id` book_stash, ON DELETE CASCADE; CHECK genau eins von page_id/stash_id
- **book_order**: `order_json` [{type, id, children?}], SSoT Kapitel+Seiten-Reihenfolge
- **page_checks**: `words` Wortzahl des geprüften Stands (Nenner der Fehlerdichte), NULL vor 354
- **page_textsorte**: `textsorte` Override der Buch-Textsorte für genau diesen Beitrag
- **page_structure_checks**: `textsorte` Textsorte, gegen deren Soll-Katalog geprüft wurde · `gesamturteil` traegt|lueckenhaft|verfehlt · `result_json` Regel-für-Regel-Befund + fehlende W-Fragen + Zusammenfassung · `content_sig` Text+Textsorte+Prompt-Stand — Delta-Skip und Stale-Erkennung
- **page_headline**: `dachzeile` Zeile ueber dem Titel · `titel` Schlagzeile — Quelle fuer den Blog-Push · `teaser` Anreisser — Quelle fuer WP-excerpt · `updated_by` app_users(email)
- **page_blog_meta**: `seo_title` Seitentitel (HubSpot htmlTitle), leer = Titel · `meta_description` Meta-Description, leer = Teaser · `slug` Adresse des Beitrags · `tags` JSON-Array der Tag-Namen · `featured_image_id` page_images(id), ON DELETE SET NULL — Beitragsbild · `featured_image_off` 1 = Beitrag bewusst ohne Beitragsbild · `updated_by` app_users(email)
- **page_headline_variants**: `feld` dachzeile|titel|lead|teaser (CHECK) · `text` Kandidat, wird durch Uebernehmen geltender Stand · `herkunft` user|ki (CHECK) · `created_by` app_users(email)
- **page_editorial_status**: `status` Redaktions- ODER Manuskript-Kette, je Buchtyp (CHECK: Vereinigung) · `note` Freitext, max. 500 Zeichen · `content_updated_at` pages.updated_at beim Setzen — Anker der Stale-Erkennung · `updated_by` app_users(email)
- **page_editorial_status_events**: `status` neue Stufe, NULL = entfernt (CHECK wie page_editorial_status) · `at` Zeitpunkt des Wechsels — Quelle der Zeitreihe in der Buchstatistik
- **ideen**: `page_id` hoechstens einer mit chapter_id — beide NULL = Buch-Idee · `chapter_id` hoechstens einer mit page_id · `status` offen|in_arbeit|erledigt|verworfen — eine Spalte, ein CHECK · `sort_order` manuelle Reihenfolge in der Board-Zelle (Bahn × Stufe), 0 = nie einsortiert · `anchored_at` seit wann am aktuellen Ort (Anlage bzw. letzter Ortswechsel) — Veraltet-Signal · `due_date` optionales Faelligkeitsdatum YYYY-MM-DD, NULL = ohne Termin · `passage_quote` markierter Wortlaut im Abschnitt, NULL = ohne Stelle · `passage_bid` Block-ID (data-bid), in der die Stelle beginnt · `passage_start` Zeichenposition im Block
- **idea_sources**: `idea_id` ON DELETE CASCADE — keine Zeile = von Hand; mehrere nach dem Zusammenfuehren · `kind` chat_*|chapter_review|book_review|continuity|redundancy|narrative_profile|…|analysis_text — geprueft im Server, kein CHECK · `ref` Befund-Schluessel, nur Dubletten-Sperre (je Person, Buch, kind; per JOIN auf ideen)
- **idea_links**: partielle UNIQUE-Indexe je Ziel-Art: dieselbe Kante nur einmal · `target_kind` research|beat|motif|draft|thread · `research_id` genau eins gesetzt passend zu target_kind · `draft_figure_id` ON DELETE CASCADE (Werkstatt-Figur) · `thread_id` ON DELETE CASCADE (Plot-Strang)
- **idee_check_hints**: `idee_id` ON DELETE CASCADE — ein Hinweis je Idee · `page_id` ON DELETE CASCADE — Abschnitt des Belegs · `beleg` geprüftes Zitat, das die Pendenz einlöst (Auto-Erledigt-Check)
- **idee_check_baselines**: `text` Klartext beim letzten Check — Mass für «grössere Änderung»
- **book_settings**: `stilprofil` KI-destilliertes, editierbares Autorenstil-Profil (Imitations-/Bewertungs-Referenz) · `is_finished` blendet Schreib-Tracking aus · `allow_lektor_book_chat` Lektor darf Buch-Chat (Default 0) · `daily_goal_chars` Tagesziel Zeichen (NULL = Default 1500) · `goal_target_chars` Schreibziel Gesamt-Zeichen (NULL = kein Ziel) → Deadline-Projektion · `goal_deadline` Abgabedatum YYYY-MM-DD (NULL = keine Deadline) · `entities_enabled` Figuren/Orte-Highlights + Szenen/Ereignisse-Panel im Notebook-Editor · `orte_real` Orte sind reale Schauplätze → Geo-Karte in der Orte-Karte · `schauplatz_land` ISO-3166-1-alpha-2 Haupt-Schauplatzland (Geocode-Bias + KI-Land-Fallback) · `zeitlinie_real` Roman hat echte kalendarische Zeitlinie → Jahres-Stand in der Ereignisse-Ansicht · `weltfakten_real_pruefen` Opt-in: Welt-Fakten gegen reale Faktenlage prüfen (Faktencheck-Job, Web-Suche) · `exclude_from_stats` Buch vollständig aus „Meine Statistik\" ausnehmen (Testbücher) · `citation_style` apa7|chicago-ad|numeric — buchweit für ALLE Ausgabewege (PDF/DOCX/WordPress/HubSpot), nie pro Exportprofil · `bibliography_enabled` Quellenverzeichnis am Ende der gerenderten Einheit ausgeben · `bibliography_title` Überschrift des Verzeichnisses (NULL = Sprach-Default des Renderers) · `bibliography_scope` cited = nur belegte Quellen | all = auch unzitierte · `bibliography_in_blog` Verzeichnis an Blog-/HubSpot-Posts anhängen (dort ist die Einheit die Seite = ein Post) · `citation_notes` inline = Kurzbeleg im Fliesstext | endnotes = Anmerkungsapparat pro Kapitel | footnotes = Apparat am Seitenfuss (PDF/Word; übrige Formate zeigen den Kapitelapparat) · `textsorte` vorherrschende journalistische Textsorte (nachricht|bericht|reportage|interview|portraet|feature|kommentar|glosse|rezension) — Default für jede Seite ohne eigenen Override · `figure_numbering` Abbildungen kapitelweise nummerieren („Abb. 3.2\") — buchweit, nie pro Exportprofil · `table_numbering` Tabellen kapitelweise nummerieren („Tab. 3.2\") — eigener Zähler neben den Abbildungen · `research_profile` Freitext-Steuerung des Recherche-Chats (Fachgebiet, Quellenarten, Zitierwünsche) — geht als VORRANGIGE ANGABEN in dessen System-Prompt · `research_domains` Domain-Eingrenzung der Web-Suche, eine pro Zeile (NULL/leer = offenes Web) → `allowed_domains` am web_search-Werkzeug · `ideen_stages` aktive Ideen-Stufen, Komma-Text in kanonischer Reihenfolge (offen + erledigt immer; in_arbeit/verworfen zuschaltbar; NULL = alle vier) · `schulsystem_json` Schulsystem des Buchs (Vorlage, Einschulungsalter, Stichtag, Schuljahresbeginn, Jahre je Stufe, Standardweg; NULL = keins) — normalisiert über public/js/book/school-path.js · `handlungsjahr` Jahr, in dem die Handlung (überwiegend) spielt — Angabe des Autors, NULL = keine; Bezugsjahr im Buchkontext der Prompts, Klassenstufe zur Handlungszeit im Steckbrief · `gender_schreibweise` gewollte Gender-Schreibweise (stern|doppelpunkt|paarform|neutral|maskulinum), NULL = nicht vorgegeben · `ansprache` Anrede der Leser (du|sie), NULL = keine Vorgabe · `mundart_dialoge` 1 = Mundart in wörtlicher Rede gewollt (keine Fehler)
- **book_snapshots**: `seq` fortlaufende Fassungsnummer pro Buch · `kind` manual | auto_backup (vor Restore) | auto_finish (Fertig-Markieren) · `content_json` buildBookJson-Output ({book, tree:[node…]}) mit Seiten-HTML inline · `extras_json` collectExtras (Analyse + Lektorat) — eingefrorener Stand, nicht restauriert · `extras_summary` Zähl-Übersicht aus extras_json für den Reader (beim Capture berechnet) · `publication_json` eingefrorene book_publication (Titelei/epub_*/Cover+Foto base64) für Fassungs-Export + Restore · `lektorat_metrics` verdichtete Lektorat-Kennzahl beim Capture (JSON {open,applied,all}×{total,byTyp}) für den Fehlerdichte-Trend in der Heatmap-Karte · `published_at` NULL = nicht veröffentlicht; sonst Zeitpunkt der Auflage-Markierung (Publikations-Anker + Lösch-Schutz) · `restored_at` letzter Restore des Buchs auf diese Fassung — Drift-Baseline
- **name_guard_ignores**: UNIQUE(book_id, user_email, variant) · `canonical` Stammname (Display/Kontext) · `variant` unterdrueckte Schreibvariante
- **research_items**: `user_email` Ersteller-Attribution (kein Sichtbarkeits-Scope; buchweit geteilt) · `kind` note|link|quote|fact|image|document|transcript · `source` Quellen-/Zitatnachweis · `image` bei kind=image, sharp-normalisiert · `doc` bei kind=document, Original-PDF · `doc_mime` application/pdf · `doc_name` Original-Dateiname · `doc_text` extrahierter Plain-Text (FTS + KI-Verknuepfung) · `doc_chars` Laenge von doc_text — == MAX_TEXT_CHARS heisst: Volltext gedeckelt · `status` offen|in_arbeit|eingearbeitet|verworfen — Einarbeitungs-Achse (Spalten des Status-Boards); NEBEN archived, nicht darin · `status_at` wann der Status zuletzt gesetzt wurde (ISO+Z) · `status_by` app_users(email), ON DELETE SET NULL — wer ihn gesetzt hat · `sort_order` Position in der Status-Spalte, 0 = nie einsortiert
- **interview_transcripts**: `item_id` research_items(id) · `audio` Original-Aufnahme, loeschbar ohne den Wortlaut zu verlieren · `status` pending|running|ready|error (CHECK) · `fehler` Grund bei status=error, an der Zeile statt nur im Job-Log · `diarisiert` 0|1 — ob das Backend Sprecher geliefert hat
- **interview_segments**: `item_id` interview_transcripts(item_id) · `idx` Reihenfolge im Gespraech (Full-Replace pro Lauf) · `start_s` Zeitmarke — Stellenangabe eines O-Tons · `speaker` roher Schluessel des Backends, z.B. SPEAKER_01
- **interview_speakers**: `speaker` Schluessel aus den Segmenten · `label` Anzeigename der Person · `source_id` sources(id), ON DELETE SET NULL — die O-Ton-Quelle
- **research_item_urls**: `label` optionaler Anzeigetext · `checked_at` letzte Link-Pruefung (Job research-link-check) · `check_ok` 1|0, NULL = nie geprueft · `check_code` HTTP-Status; NULL bei Netz-/Timeout-Fehler · `check_error` Fehlergrund ohne HTTP-Status
- **research_item_findings**: `item_id` research_items(id) · `page_id` pages(page_id), ON DELETE CASCADE — Befund ohne Stelle ist gegenstandslos · `typ` widerspruch|zitat — Job research-crosscheck · `stelle` woertlicher Ausschnitt der Manuskriptstelle (gegen den Seitentext geprueft)
- **research_item_links**: UNIQUE(item_id, target_kind, COALESCE(alle *_id,0)) · `target_kind` chapter|page|figure|location|scene|beat|thread · `chapter_id` genau eins gesetzt passend zu target_kind
- **sources**: `owner_email` Besitzer der Bibliothek (kein FK, wie alle E-Mail-Spalten); Schreibrecht liegt allein beim Besitzer · `csl_type` book|chapter|article|newspaper|website|thesis|report|legal|interview|film|dataset|other (CSL-Vokabular; newspaper = Zeitungs-/Magazinartikel) · `citekey` Zitierschlüssel, UNIQUE pro Bibliothek/owner_email (NULL beliebig oft) · `authors` JSON [{family, given}|{literal}] nach CSL-JSON · `editors` gleiche Form wie authors · `container_title` Sammelband/Zeitschrift/Website · `year` TEXT, nicht INTEGER: 'o. J.', '2019/2021', 'im Druck'. Ist issued_date gesetzt, folgt year dessen Jahr · `issued_date` Genaues Erscheinungsdatum, ISO-partiell YYYY|YYYY-MM|YYYY-MM-DD (Zeitung, Web, Bericht) · `accessed_at` Abrufdatum bei Online-Quellen · `oton_role` O-Ton: Funktion der sprechenden Person („Stadtpräsidentin\") · `oton_channel` O-Ton: persoenlich|telefon|video|mail|medienkonferenz|andere · `oton_date` O-Ton: Datum des Gesprächs · `oton_auth` O-Ton: Zitatautorisierung — keine|ausstehend|freigegeben|abgelehnt. Nicht freigegeben + im Text belegt = Warnung · `doc` Optional: Original-PDF (User-Pool). Anlegen/Aendern nur Besitzer; Lesen ab Buch-Viewer, sobald verknüpft · `doc_name` Dateiname beim Upload (gekürzt) · `doc_text` Extrahierter Plain-Text via lib/pdf-extract.js — Basis des semantischen Index · `doc_pages` Seitenzahl des Original-PDFs (Anzeige) · `doc_chars` Laenge von doc_text — == MAX_TEXT_CHARS heisst: Volltext gedeckelt, der Index kennt nur den Anfang · `doc_content_hash` sha256 des Original-PDFs — identischer Re-Upload ueberspringt Extraktion + Index-Job · `doc_indexed_at` Timestamp des letzten Embedding-Laufs; setSourceDoc nullt ihn. Stale = null ODER < updated_at
- **book_source_links**: M:N Buch ↔ Pool-Quelle. Entknüpfen ist eine Buch-Operation (ab 'editor'), Löschen im Pool trifft alle Bücher und kann nur der Besitzer. · `added_by` wer die Quelle diesem Buch hinzugefügt hat (Attribution, kein FK)
- **source_tags**: Schlagworte am Bibliothekseintrag (gelten in allen Büchern der Quelle, setzen nur der Besitzer). Kein Tag-Stamm: die Schlagwort-Liste eines Users ist die DISTINCT-Menge über seine Quellen. · `tag` COLLATE NOCASE — „ZHAW“ und „zhaw“ sind dasselbe Schlagwort
- **source_citations**: Reiner Ableitungs-Index: Wahrheit ist der Quellen-Marker im Seiten-HTML. Full-Replace pro Seiten-Write (Muster page_figure_mentions). Kein book_id — Buch-Abfragen laufen über den JOIN auf pages. · `count` Nennungen dieser Quelle auf der Seite · `first_offset` Textoffset der ersten Nennung (Reihenfolge für numerischen Zitierstil) · `quote_chars` Zeichen wörtlich übernommenen Textes (blockquote[data-src], ohne die Chip-Texte) → Zitat-Anteil · `paraphrase_count` Nennungen mit data-mode=paraphrase (Teilmenge von count) → „vgl.“-Anteil
- **source_detect_runs**: Historie des Jobs `source-detect`. Bewusst OHNE Bibliotheks-Status am Fund („schon erfasst"/„zugeordnet"): der altert und wird bei jedem Lesen neu gerechnet. CHECK(scope <> 'book' OR scope_chapter_id IS NULL). · `user_email` Auslöser des Laufs (kein FK, wie alle E-Mail-Spalten); die Funde sind seine Bibliotheks-Perspektive · `scope` CHECK: book | chapter — WAS durchsucht wurde · `scope_chapter_id` ON DELETE SET NULL — nur bei scope=chapter; genullt bleibt der Lauf lesbar · `found_count` denormalisiert fürs Listen-Rendering (Liste lädt result_json nicht) · `verified_count` davon im Register bestätigt · `result_json` { vorschlaege[] } — unbestätigter Modell-Output, kein Katalog
- **source_semantic_chunks**: User-skopierter Pendant zu `semantic_chunks` — Quellen gehören dem User (sources.owner_email), keinem Buch. Filter owner_email + model; UNIQUE(source_id, chunk_ix, model). job source-embed-index pflegt, Nacht-Cron reindiziert. Reiner Ableitungs-Index, jederzeit neu berechenbar. · `source_id` ON DELETE CASCADE — Quelle gelöscht → Vektoren weg · `owner_email` Denormalisiert (Quellenbesitzer) für billige User-Scopes ohne JOIN · `chunk_ix` Chunk-Reihenfolge innerhalb der Quelle (Text in chunk_ix-Erwartung) · `content_hash` Delta-Cache-Key — unveränderte Chunks behalten ihren Vektor · `model` Aktives Embedding-Modell (Modellwechsel → Neu-Embedden) · `dim` Vektor-Dimension (Modell-spezifisch) · `vector` Float32-BLOB (lib/embed-chunk.js de/serialisiert) · `text` Chunk-Text roh (Snippet-Quelle für Trefferanzeige)
- **xref_anchors**: Reiner Ableitungs-Index der nummerierbaren Ziele. Kapitel stehen NICHT hier — chapters.chapter_id ist selbst der stabile Zeiger. Abbildung und Tabelle zählen GETRENNT (xref-number.js): „Abb. 3.1" und „Tab. 3.1" stehen im Fachbuch nebeneinander. · `kind` CHECK: figure | table · `bid` data-bid des Ziel-Blocks (ensureBlockIds), kein eigenes Anker-Attribut · `ord` Position innerhalb der Seite, über beide Typen hinweg; die buchweite Nummer entsteht erst beim Rendern · `caption` figcaption (Abbildung) bzw. caption (Tabelle) als Klartext
- **xref_links**: Sentinel-frei: kind-Diskriminator + je Typ eine echte Zielspalte, CHECK erzwingt die Kombination. Eindeutigkeit über zwei partielle UNIQUE-Indexe statt PK. · `page_id` ON DELETE CASCADE — Seite, die verweist · `kind` CHECK: chapter | figure | table · `chapter_id` ON DELETE CASCADE — nur bei kind=chapter, sonst NULL · `anchor_bid` nur bei kind=figure|table, sonst NULL; bewusst kein FK auf xref_anchors

Ohne Anmerkung: `book_categories`, `research_item_tags`.

---

## 3 · Figuren + Beziehungen

- **figures**: `fig_id` stable text-id from AI · `arc` JSON {typ, anfang, wendepunkte[], ende} · `stale` 1 = in letzter Komplettanalyse nicht mehr erkannt; Reconcile behält id + markiert statt zu löschen · `manually_edited` 1 = mindestens ein Stammdatenfeld vom Autor geändert (Details: manual_fields) · `manual_fields` JSON-Array der vom Autor geänderten Felder (db/figures/fields.js) → Analyse überschreibt nur diese nicht · `ki_werte` JSON Feld → letzter Analysewert der geschützten Felder («Analyse-Werte übernehmen») · `ki_name` Name aus der letzten Komplettanalyse; Cross-Run-Match laeuft ueber COALESCE(ki_name, name) · `ki_geschlecht` Geschlecht aus der letzten Komplettanalyse; Indizien-Vergleich, wenn der Autor das Feld geändert hat · `ki_geburtstag` Geburtsdatum aus der letzten Komplettanalyse; Indizien-Vergleich, wenn der Autor das Feld geändert hat · `origin_figure_id` SET NULL — Figur im Vorband, aus der diese per «Aus Vorband übernehmen» kopiert wurde · `ist_erzaehler` Ich-Erzählstimme (Analyse, Autor kann korrigieren); Alters-Analyse ordnet Ich-Sätze zu · `verstorben` setzt nur der Autor; ein todestag heisst immer 1 · `todestag` freies Datum wie geburtstag; lib/figure-death.js · `weitere_namen` JSON-Array weiterer Ruf-/Spitznamen aus der Analyse; nicht figure_aliases (Autor-bestätigt) · `namenlos` 1 = Name ist eine Umschreibung, 0 = Eigenname, NULL = von der Analyse nicht gesagt (dann aus dem Namen abgeleitet)
- **figure_aliases**: `alias` Anzeigeform, UNIQUE(figure_id, alias); beim Merge aus Name/Kurzname der Quelle
- **figure_relations**: `typ` freie Bezeichnung · `naehe` emotionale Naehe -2..2, NULL = nicht eingeschaetzt (Soziogramm: Typ-Standard) · `user_email` UNIQUE(book_id, from_fig_id, to_fig_id, typ, user_email) · `origin` ki|manual — Komplettanalyse baut nur 'ki' neu auf; 'manual' ueberlebt und sperrt sein Paar fuer KI-Kanten · `manual_fields` JSON-Array der geschützten Felder (paar/beschreibung/machtverhaltnis/naehe), NULL bei origin=manual = alle
- **figure_relation_suppressions**: `from_fig_id` kanonisch: kleinere figures.id · `typ` beim Tauschen auf das Inverse gedreht (wie relationKey)
- **relation_check_dismissals**: `rule` Regel der Beziehungspruefung · `signature` Art der Quellen: Beziehungstypen, event, bio.<feld> · `figure_count` weniger Bruecken-Zeilen = Marke wirkt nicht mehr
- **figure_ages**: `figure_id` ON DELETE CASCADE — eine Zeile pro Figur · `alter_von` Altersspanne im Buch (Textangabe, sonst gerechnet) · `gerechnet` Alter am ANKERJAHR der Figur (jahr_im_roman − geburtsjahr), nicht am Buchende · `geburtsjahr_quelle` CHECK IN ('kuratiert','text','zeitstrahl') · `quelle` CHECK IN ('text','geburtsjahr','zeitstrahl') · `widerspruch_json` JSON [{typ, a, b, zitat, page_id}] — Steckbrief vs. Text, Alter sinkt, Text vs. Rechnung
- **figure_school_paths**: `figure_id` ON DELETE CASCADE — eine Zeile pro Figur · `weg` Weg-Key des Buch-Schulsystems (NULL = Standardweg) · `einschulung_jahr` Override; NULL = aus Geburt + Stichtag gerechnet · `repetitionen_json` JSON [{stufe, klasse}] · `source` CHECK IN ('autor','ki') oder NULL — wer die Felder gesetzt hat · `vorschlag_json` offener KI-Vorschlag mit Beleg (Job schulweg-vorschlag schreibt nur hier) · `klassenangaben_json` JSON [{jahr, monat, stufe, klasse, zitat, page_id}] — ausdrückliche Klassenangaben aus dem Text (Job), gegen die Rechnung geprüft beim Lesen
- **figure_jobs**: `status` CHECK IN ('aktiv','vorschlag') — Job schreibt nur 'vorschlag', ersetzt nur diese · `source` CHECK IN ('autor','ki') · `art` CHECK IN ('ausbildung','beruf') · `von_jahr` NULL = Beginn unbekannt · `von_monat` 1-12 oder NULL · `bis_jahr` NULL = laeuft noch / Ende unbekannt · `bis_monat` 1-12 oder NULL · `zitat` Beleg (Vorschlag) · `page_id` ON DELETE SET NULL — Beleg-Sprungziel
- **figure_hobbies**: `status` CHECK IN ('aktiv','vorschlag') · `source` CHECK IN ('autor','ki')
- **figure_age_belege**: `art` CHECK IN ('alter','geburtsjahr','todesjahr') · `zitat` woertlich, vor dem Schreiben im Seitentext nachgeschlagen · `page_id` SET NULL — Sprungziel · `unsicher` 1 = Modell meldet die Stelle selbst als unsicher
- **figure_age_scans**: `content_sig` Buchstand + Figurenstamm + Analyse-Version → Delta-Skip · `embed_used` 1 = semantische Nachlese lief mit
- **figure_inner_facts**: `art` CHECK IN ('abwehr','ausloeser','scham','koerpersprache' = Muster; 'weiss','irrtum','geheimnis','selbsttaeuschung' = Wissen) · `zitat` vor dem Schreiben im Abschnitt geprüft · `page_id` ab wann · `bis_page_id` ab wann nicht mehr (Irrtum aufgeklärt, Geheimnis enthüllt)
- **figure_views**: gerichtet, `figure_id` über `other_id`, UNIQUE je Paar · `naehe` −2 … +2
- **figure_view_steps**: Verlauf einer Sicht, `page_id` Wendepunkt
- **figure_inner_scans**: PK (`book_id`, `user_email`) · `scanned_at` Lesezeitpunkt des Laufs
- **figure_events**: `datum` Original-Notation · `story_tag` relative Story-Zeit · `datum_unsicher` 1 = Jahr aus Kontext abgeleitet · `subtyp` geburt|tod|reise|… Whitelist · `manually_edited` Schutz vor Re-Run-Overwrite
- **figure_page_belege**: `quelle` analyse = von der Komplettanalyse genannt, semantik = Vermutung der Bedeutungssuche
- **figure_scenes**: `stale` 1 = im letzten Komplettanalyse-Lauf nicht mehr erkannt (statt Löschen → FK-Refs überleben)
- **locations**: `land` ISO-3166-1-alpha-2 (KI-extrahiert/User-kuratiert, nullbar) · `lat` Geo-Breite (nur bei orte_real, nullbar) · `lng` Geo-Länge (nur bei orte_real, nullbar) · `geo_query` Geocode-Resolve-Cache: KI-aufgelöster Toponym (''=fiktiv, NULL=nie aufgelöst) · `geo_land` Geocode-Resolve-Cache: ISO-2-Land für den Geocoder-Bias · `geo_fallback` Gemeinde, auf die der Geocoder ausweichen musste (lat/lng nur Gemeinde); NULL = genau/von Hand · `stale` 1 = im letzten Komplettanalyse-Lauf nicht mehr erkannt (statt Löschen → FK-Refs überleben) · `parent_id` übergeordneter Schauplatz (SET NULL): Analyse-Vorschlag, bis der Autor ihn setzt (manual_fields «parent») · `manually_edited` 1 = mindestens ein Stammdatenfeld vom Autor korrigiert (Details: manual_fields) · `manual_fields` JSON-Array der vom Autor geschützten Felder (name/typ/beschreibung/stimmung/land/parent) → Analyse überschreibt nur diese nicht · `manually_created` 1 = vom Autor angelegt → Analyse markiert nie stale · `ki_name` zuletzt von der Analyse gelieferter Name (Match-Schlüssel nach Umbenennung) · `ki_typ` zuletzt von der Analyse gelieferter Typ («Analyse-Werte übernehmen») · `ki_beschreibung` zuletzt von der Analyse gelieferte Beschreibung · `ki_stimmung` zuletzt von der Analyse gelieferte Stimmung · `ki_land` zuletzt von der Analyse geliefertes Land · `ki_parent_id` SET NULL — zuletzt von der Analyse gelieferter Elternort · `origin_location_id` SET NULL — Ort im Vorband, aus dem dieser per «Aus Vorband übernehmen» kopiert wurde
- **location_aliases**: `alias` Anzeigeform, UNIQUE(location_id, alias); beim Merge aus Name/ki_name der Quelle
- **songs**: `art` song|album|interpret (NULL = vor Mig 400, gilt als song) · `kontext_typ` hört|spielt|erwähnt|leitmotiv|diegetisch
- **song_figures**: `kontext_typ` Override pro Figur (z.B. hört vs. spielt)
- **world_facts**: `seite_label` unscharfer KI-Seiten-String, keine FK · `manually_edited` vom Autor angelegt/bearbeitet → Full-Replace der Analyse lässt die Zeile stehen, baut ihre Belege neu · `manual_fields` JSON-Array der geschützten Felder (fakt/subjekt/kategorie/kapitel), NULL bei gepflegter Zeile = alle
- **world_fact_chapters**: `manual` vom Autor gesetzt — bleibt beim Neubau der Brücken durch die Analyse stehen
- **world_fact_pages**: `page_id` ON DELETE CASCADE — jeder Abschnitt, der die Aussage belegt
- **world_facts_scan**: `user_email` UNIQUE(book_id, IFNULL(user_email,'')) · `scanned_at` Fakten-Index erhoben (leer ≠ nie analysiert)
- **world_fact_verdicts**: `fact_key` normalisiert subjekt: fakt — überdauert den Full-Replace · `urteil` korrekt|falsch|unklar (Faktencheck)
- **world_fact_suppressions**: `user_email` UNIQUE(book_id, IFNULL(user_email,''), fact_key) · `fact_key` Aussage-Schlüssel der verworfenen Analyse-Aussage · `fakt` Wortlaut — Embedding-Abgleich gegen Umformulierungen · `replaced_by` → world_facts SET NULL — gepflegter Ersatz, erbt die Kapitel

Ohne Anmerkung: `figure_tags`, `relation_check_dismissal_figures`, `figure_appearances`, `page_figure_mentions`, `page_location_mentions`, `page_song_mentions`, `scene_figures`, `scene_locations`, `location_figures`, `location_chapters`, `song_chapters`.

### 3a · Figuren-Werkstatt (isoliert, kein Promotion-Pfad zu `figures`)

- **draft_figures**: `archetype` z.B. protagonist, antagonist, frei · `mindmap_json` jsMind-Baum: { meta, format, data:{ id, topic, children } } · `source_figure_id` ON DELETE SET NULL — Referenz auf figures(id), wenn Draft via Import erzeugt oder nachträglich verknüpft wurde; UNIQUE je (user_email, source_figure_id)
- **draft_figure_occurrences**: `draft_id` CASCADE — verankerte Werkstatt-Figur · `kern` want|need|wound|lie|bogen|konflikt — psychologischer Kern · `kind` page|scene — sentinel-frei via CHECK · `page_id` CASCADE, nullbar (kind=page) · `scene_id` CASCADE, nullbar (kind=scene) · `score` Retrieval-Score (semantisch) · `source` semantic|trigger
- **werkstatt_runs**: `book_id` ON DELETE CASCADE — History-Reset-Pfad · `kind` CHECK IN ('brainstorm','consistency') · `knoten_id` nullable: nur Brainstorm referenziert einen Mindmap-Knoten · `knoten_pfad` nullable: aufgelöster i18n-Pfad zur Lauf-Zeit · `result_json` vollständiges Job-Result (vorschlaege oder { konflikte, fazit })

`draft_figures` lebt parallel zu `figures`. `source_figure_id` referenziert die Quell-Figur, wenn der Draft via `POST /draft-figures/:book_id/import` aus dem Figuren-Katalog erzeugt wurde — `ON DELETE SET NULL` schützt User-kuratierte Mindmap-Arbeit, wenn die Quell-Figur (z.B. durch Komplettanalyse-Reextraktion) verschwindet. Werkstatt-Jobs (Brainstorm/Consistency) blenden die Quell-Figur per `source_figure_id` aus dem Buch-Kontext aus, damit sie sich nicht selbst widerspricht. Es gibt weiterhin keinen Promotion-Pfad zurück nach `figures` — der Import ist einseitig.

`werkstatt_runs` historisiert jeden KI-Lauf (Brainstorm + Consistency-Check) als kompletten Result-JSON. `ON DELETE CASCADE` auf `draft_id`: Run-Historie stirbt mit dem Draft. `book_id` redundant für den `DELETE /history/book/:id`-Reset-Pfad (per User). Frontend zeigt zwei klappbare Sektionen pro Draft; Klick lädt den Lauf wie einen Live-Run, Apply (Brainstorm) prüft client-seitig, ob `knoten_id` noch in der aktuellen Mindmap existiert.

---

## 4 · Continuity & Zeitstrahl

- **continuity_issues**: `book_id` denormalisiert · `user_email` denormalisiert · `quelle` Beleg-URL des Faktencheck-Befunds (typ=faktenfehler); NULL bei allen anderen Typen · `resolved` erledigt-Flag; gilt nur fuer diesen Lauf (wird nicht uebernommen) · `dismissed` kein Fehler (Fehlalarm) bzw. Pipeline-Verwurf; Autoren-dismissed uebernehmen spaetere Laeufe (lib/continuity-carryover.js) · `discard_reason` entwarnung|zitat|verify — von der Pipeline verworfen (dann dismissed=1, keine Triage-Uebernahme); NULL = kein Verwurf · `discard_detail` Begruendung des Verwurfs (Verify-grund) oder NULL · `page_a_id` SET NULL — Seite von stelle_a (Zitat bzw. zitierter Fakt im Text gefunden) · `page_b_id` SET NULL — Seite von stelle_b · `recheck_verdict` Urteil der Einzel-Nachprüfung: behoben|teilweise|weiterhin|unbelegt (NULL = nie nachgeprüft) · `recheck_reason` Begründung des Modells · `recheck_beleg` Beleg-Zitat des Modells · `recheck_at` Zeitpunkt des Urteils (ISO+Z) · `missing_since` offener Befund des Vorlaufs, den dieser Lauf nicht mehr meldete (mitgeführt); erster Lauf ohne Meldung (ISO+Z); NULL = selbst gemeldet
- **continuity_issue_figures**: `figure_id` SET NULL — nullable Snapshot
- **chapter_narrative_profile**: `perspektive` POV-Key (ich/er_sie_personal/...) · `erzaehler_figur` Klarname-Fallback wenn keine FK · `pov_abweichung` weicht von deklarierter Soll-Perspektive ab · `intensitaet` ungenutzt: Bestandswerte
- **chapter_narrative_themes**: `thema` ungenutzt: Bestandszeilen, wird nicht mehr geschrieben · `typ` thema|motiv|symbol · `belege` JSON-Array wörtlicher Zitate
- **narrative_report**: `user_email` SET NULL, UNIQUE(book_id, user_email) · `report_json` ungenutzt: Bestandszeilen, wird nicht mehr geschrieben
- **storylines**: `name` UNIQUE(book_id, name) · `farbe` Hex #RRGGBB (Phase 3)
- **zeitstrahl_events**: `datum` Original-Notation · `story_tag` relative Story-Zeit · `datum_unsicher` 1 = Jahr aus Kontext abgeleitet · `subtyp` geburt|tod|reise|… Whitelist · `manually_edited` Schutz vor Re-Run-Overwrite · `ki_key` Vergleichsschluessel des KI-Stands · `manual_fields` JSON-Array der geschützten Felder, NULL bei gepflegter Zeile = alle
- **plot_acts**: `farbe` optionaler Akzent · `thread_id` NULL=geteilt, sonst strang-eigener Akt (Hybrid) · `archiviert` 0/1 abgeschlossen (Beats eingearbeitet) → raus aus den Board-Spalten · `position` Spalten-Reihenfolge (pro Scope)
- **plot_threads**: `farbe` optionaler Akzent · `figure_id` SET NULL — gebundene Katalog-Figur · `draft_figure_id` SET NULL — gebundene Werkstatt-Figur · `chapter_id` SET NULL — gebundenes Kapitel (Beats erben es) · `position` Zeilen-Reihenfolge
- **plot_beats**: `act_id` CASCADE — Spalte · `thread_id` SET NULL — Strang/Zeile · `status` geplant|im_buch — Idee vs. eingearbeitet · `verworfen` 0/1 — eigene Verwerfen-Achse (nicht im Status) · `chapter_id` SET NULL — landet in Kapitel · `intensitaet` 1-5, optional — geplante Spannung · `zeit` erzaehlte Zeit, Freitext (\"Sommer 1987\") — Jahr via yearFromString · `sort_order` Reihenfolge in Zelle (Akt × Strang) · `content_updated_at` nur titel/beschreibung/status/verworfen — Stale-Basis der Beat-Verankerung
- **plot_consistency_runs**: `konflikt_count` denormalisiert fürs Listen-Rendering · `result_json` konflikte + fazit
- **plot_brainstorm_runs**: `vorschlag_count` denormalisiert fürs Listen-Rendering
- **plot_beat_occurrences**: `beat_id` CASCADE — verankerter Beat · `kind` page|scene — sentinel-frei via CHECK · `page_id` CASCADE, nullbar (kind=page) · `scene_id` CASCADE, nullbar (kind=scene) · `score` Retrieval-Score (semantisch) · `rerank_score` Cross-Encoder-Wert, nullbar — abgestufte Bestätigung (plot.anchor.confirm_min_rerank) · `source` semantic|trigger · `learning_json` Active-Learning-Metadaten (Hashes + numerische Features), nullbar · `hidden` vom gelernten Gate verworfen: zählt nie als Beleg, im Popover/Detail korrigierbar
- **plot_beat_abgleich**: `beat_id` FK plot_beats, CASCADE (eine Prüfung je Beat) · `page_id` CASCADE, nullbar (nicht_gefunden) · `ergebnis` passt|abweichung|angedeutet|nicht_gefunden (CHECK) · `satz` geplant X, erzählt Y, nullbar · `zitat` wörtlich aus dem Abschnitt, nullbar · `gewollt` vom Autor abgenickt · `beat_sig` Titel + Beschreibung beim Prüfen · `page_sig` Abschnittstext beim Prüfen, nullbar · `geprueft_at` Stand vor dem Lesen
- **plot_beat_abgleich_stellen**: `beat_id` FK plot_beats, CASCADE · `page_id` FK pages, CASCADE (weiterer verglichener Abschnitt) · `page_sig` Abschnittstext beim Prüfen
- **plot_beat_relations**: `typ` Freitext (kuratiert): bereitet-vor|zahlt-ein|fuehrt-zu|motiviert|blockiert|spiegelt

Ohne Anmerkung: `continuity_checks`, `continuity_issue_chapters`, `zeitstrahl_event_chapters`, `zeitstrahl_event_pages`, `zeitstrahl_event_figures`, `plot_beat_figures`, `plot_beat_draft_figures`, `plot_beat_locations`.

**Plot-Werkstatt (Beat-Board).** Planendes Pendant zur rückwärtsgewandten Szenen-/Ereignis-Analyse: `plot_acts` sind die Spalten (Akte/Phasen, geordnet via `position`), `plot_beats` die Karten darin (Handlungspunkte, geordnet via `sort_order`). Optionale zweite Ordnungsachse sind die Handlungsstränge (`plot_threads`, Swimlanes, geordnet via `position`) — das Board wird ein Raster Akte × Stränge, ein Beat sitzt in der Zelle (`act_id`, `thread_id`). `thread_id` (SET NULL) ist die Strang-Zuordnung (NULL = „ohne Strang"-Lane; null Stränge = flaches Board); ein Strang ist optional an eine Katalog-Figur (`figure_id`) ODER Werkstatt-Figur (`draft_figure_id`) gebunden (beide SET NULL — Hauptfigur-Strang). `status` ist binär (`geplant` = Idee ↔ `im_buch` = eingearbeitet); `verworfen` (0/1) ist eine eigene, orthogonale Achse (ausgemustert, bleibt bei Status-Wechsel erhalten); `chapter_id` (SET NULL) verknüpft einen Beat mit dem Zielkapitel; `plot_beat_figures` ist die M:M-Brücke zu beteiligten Katalog-Figuren (`figures`), `plot_beat_draft_figures` die parallele M:M-Brücke zu Werkstatt-Figuren (`draft_figures`, vorwärts-entwickelt, evtl. noch nicht im Manuskript) — beide CASCADE auf Beat- und Figur-Seite. Pro Buch + User skopiert. KI assistiert ausschliesslich planend/überwachend (Brainstorm + Consistency gegen Buchrealität, beide kennen Katalog- **und** Werkstatt-Figuren), nie generativ in den Text. `plot_consistency_runs` historisiert jede Konsistenz-Prüfung als kompletten Result-JSON (`konflikte` + `fazit`, `konflikt_count` denormalisiert fürs Listen-Rendering) — `ON DELETE CASCADE` auf `book_id`, pro (Buch, User) skopiert; das Frontend zeigt einen klappbaren Prüfungs-Verlauf, Klick lädt einen Lauf wie ein Live-Resultat ins Consistency-Panel. `plot_brainstorm_runs` historisiert analog jeden Brainstorm-Lauf (`result_json` = `vorschlaege`, `vorschlag_count` denormalisiert), zusätzlich pro `act_id`/`thread_id` (beide **SET NULL** — ein gelöschter Akt/Strang entkoppelt den Lauf nur, der Name kommt zur Lesezeit per JOIN, kein Snapshot); Klick lädt die Vorschläge zurück ins Inline-Panel des Akts/der Zelle. `plot_beat_occurrences` ist der abgeleitete **Ist**-Index der Beat-Verankerung (Pendant zu `motif_occurrences`): wo ein geplanter Beat semantisch/wörtlich im Buchtext auftaucht (Job `beat-anchor`, hybrid aus Embedding-Cosinus über `titel`+`beschreibung` + optionalem FTS auf die Titel-Begriffe; `kind` page/scene sentinel-frei via CHECK, Full-Replace pro Beat je Lauf, CASCADE an Beat + Buch). Der Soll-Ist-Abgleich (`status` vs. Fundstellen-Dichte) treibt das Drift-Badge auf der Beat-Karte (`im_buch` ohne Fund = Drift, `geplant` mit Fund = evtl. schon geschrieben → Promotion-Vorschlag). `plot_beat_relations` modelliert gerichtete Beat-zu-Beat-Kanten (`from_beat_id --typ--> to_beat_id`, `typ` Freitext mit kuratierten Vorschlägen: Kausalität `fuehrt-zu`/`motiviert`/`blockiert`/`spiegelt` + Setup/Payoff `bereitet-vor`/`zahlt-ein`) — beide Beats CASCADE, pro Buch + User skopiert, UNIQUE gegen Duplikat-Kanten. Der Consistency-Check liest sie als Kontext, um hängende Setups/Payoffs, Wirkung-vor-Ursache und `im_buch`-Beats, die auf noch geplante Beats bauen, zu erkennen.

### 4a · Motiv-Werkstatt (Themen & Motive als Konstellation)

- **themes**: `farbe` optionaler Akzent (Cluster-Farbe)
- **motifs**: `theme_id` SET NULL — Thema löschen lässt Motiv stehen · `beschreibung` semantische Query-Basis der Erkennung · `trigger_terms` JSON-Array wörtlicher Trigger (FTS-Teil)
- **motif_relations**: `typ` Freitext: verstärkt|kontrastiert|spiegelt
- **motif_occurrences**: `kind` page|scene (CHECK) · `page_id` CASCADE, nullable — bei kind=page · `scene_id` CASCADE, nullable — bei kind=scene · `rerank_score` Cross-Encoder-Wert, nullbar — geschichtete Dichte-Anzeige + Belegstellen-Auswahl · `source` semantic|trigger (CHECK) · `learning_json` Active-Learning-Metadaten (Hashes + numerische Features), nullbar · `hidden` vom gelernten Gate verworfen: zählt nie als Beleg, im Popover/Detail korrigierbar
- **motif_graph_layout**: `user_email` UNIQUE(book_id,user_email) · `positions_json` node_id → {x, y} (View-Präferenz)
- **motif_brainstorm_runs**: `vorschlag_count` denormalisiert fürs Listen-Rendering · `result_json` { vorschlaege[] }
- **motif_consistency_runs**: `konflikt_count` denormalisiert fürs Listen-Rendering · `result_json` konflikte + fazit + scanned
- **motif_brainstorm_cache**: `provider` PK — kein Cross-Provider-Bleeding · `chunk_key` PK — opake Cache-Adresse · `pages_sig` Delta-Signatur (nicht im PK) · `result_json` roher Modell-Output (vor Dedup)

Ohne Anmerkung: `motif_figures`, `motif_draft_figures`, `motif_beats`, `motif_chapters`, `motif_pages`.

**Motiv-Werkstatt (Themen & Motive).** Planendes **und** überwachendes Pendant zur rückwärtsgewandten Textarbeit, visualisiert als kraftgerichtete Konstellation (vis-network). `themes` sind abstrakte Cluster, `motifs` die zentrale Nabe (jedes optional einem Thema zugeordnet, `theme_id` SET NULL). `motif_relations` sind die gerichteten Motiv-↔-Motiv-Kanten mit Freitext-`typ` (verstärkt/kontrastiert/spiegelt) — analog `figure_relations`. Fünf **Soll**-Brücken verknüpfen ein Motiv mit `figures`/`draft_figures`/`plot_beats`/`chapters`/`pages` (wo es laut Plan tragen soll; alle CASCADE beidseitig) — Figuren kommen sowohl aus dem Komplettanalyse-Katalog (`motif_figures`→`figures`) als auch aus den Plotwerkstatt-Drafts (`motif_draft_figures`→`draft_figures`). `motif_occurrences` ist der abgeleitete **Ist**-Index: wo die KI-Motiverkennung (Job `motif-scan`, hybrid aus Embedding-Cosinus + wörtlichem FTS über `trigger_terms`) das Motiv real im Text findet (`kind` page/scene, sentinel-frei via CHECK, Full-Replace pro Motiv je Scan). Der Soll-Ist-Abgleich (Bridges vs. Occurrences) treibt Knotengrösse (Ist-Dichte) und Geist-Knoten (geplant, aber fehlt) im Graphen. `motif_graph_layout` persistiert die von Hand gezogene Knoten-Anordnung als JSON-Blob (`node_id → {x,y}`, ein Row je Buch+User) — reine View-Präferenz, kein Row-pro-Knoten (node_id ist ein Render-Token, kein FK-Ziel). `motif_brainstorm_runs` historisiert die KI-Brainstorm-Läufe (Job `motif-brainstorm`) pro Buch+User (`result_json` = `{ vorschlaege[] }`, `vorschlag_count` denormalisiert fürs Listen-Rendering) — der Autor öffnet einen Lauf später wieder und übernimmt/verwirft die Vorschläge, analog `plot_consistency_runs`/`werkstatt_runs`. `motif_consistency_runs` historisiert die KI-Konsistenz-Prüfungen (Job `motif-consistency`) im selben Muster (`result_json` = `{ konflikte[], fazit, scanned }`, `konflikt_count` denormalisiert) — Spiegel von `plot_consistency_runs`. **Nur die KI-Schicht ist historisiert:** die deterministischen Befunde (`GET /motifs/consistency`, `lib/motif-consistency.js` — Kanten gegen Ist-Verteilung) sind eine Messung auf dem aktuellen Stand und werden bei jedem Board-Load frisch gerechnet; sie zu persistieren hiesse, eine Momentaufnahme neben ihrer eigenen Quelle zu führen. Das `scanned`-Flag im Result hält fest, ob zum Prüfzeitpunkt überhaupt ein Ist-Index vorlag — ohne ihn urteilte die KI nur über Katalog und Beziehungen. Pro Buch + User skopiert. Rein planend/überwachend, nie generativ in den Text.

---

## 5 · Chat, Reviews, Jobs, Caches, User, Export

- **chat_sessions**: `kind` page|book|research|plot|ideen · `page_id` NULL bei kind=book/research/plot/ideen · `title` KI-Titel für History-Eintrag (NULL → Vorschau-Fallback)
- **chat_messages**: `role` user|assistant · `context_info` JSON; an User-Nachrichten ggf. repeat_of (Wiederholung binnen 24h) · `provider` claude|ollama|llama · `cache_read_in` Claude prompt-cache hit (lokal: 0) · `cache_creation_in` Claude prompt-cache write, alle TTLs (lokal: 0) · `cache_creation_1h_in` 1h-TTL-Anteil von cache_creation_in (2x-Tarif) · `web_searches` Anzahl Anthropic-Web-Suchen (nur Recherche-Chat; Server-Tool-Kostenposten) · `feedback` 1|-1|NULL, Daumen hoch/runter (nur assistant)
- **chat_messages_fts**: Gepflegt ausschliesslich per Trigger chat_messages_fts_ai/_ad/_au (auch bei FK-CASCADE und Import). Wortlaut-Hälfte der Verlaufssuche (lib/chat-search.js). · `content` FTS5 External Content auf chat_messages (content_rowid=id) — unicode61 remove_diacritics 2
- **chat_semantic_chunks**: Bedeutungs-Hälfte der Verlaufssuche (Abschnitts- + Buch-Chat). Eigene Tabelle statt kind in semantic_chunks: Chats sind pro User und kein Buchinhalt. UNIQUE(message_id, chunk_ix, model). Job chat-embed-index, Nacht-Cron. · `message_id` Antwort der Runde · `chunk_ix` Chunk-Reihenfolge innerhalb der Runde · `model` Aktives Embedding-Modell (Modellwechsel → Runde wieder offen) · `vector` Float32-BLOB (lib/embed-chunk.js) · `text` Chunk-Text (Frage + Antwort), Snippet-Quelle
- **book_submissions**: `recipient` Agentur/Verlag/Wettbewerb (Name) · `kind` agentur|verlag|wettbewerb|stipendium|sonstiges · `status` geplant|gesendet|angefordert|zusage|absage|keine_antwort|zurueckgezogen · `materials` JSON-Liste der Unterlagen · `sent_on` Kalendertag YYYY-MM-DD · `follow_up_on` Kalendertag YYYY-MM-DD · `response_on` Kalendertag YYYY-MM-DD · `snapshot_id` book_snapshots, ON DELETE SET NULL — Text, der hinausging · `cover_letter` Anschreiben an diesen Empfänger (KI-Entwurf/Autorfassung) · `leseprobe_unit` chapters|normseiten, verlangte Leseprobe (Mig 412, NULL = keine Vorgabe) · `leseprobe_n` 1–5000, Umfang der verlangten Leseprobe · `deadline_on` Einsendeschluss, Kalendertag YYYY-MM-DD · `url` Ausschreibung/Einsendebedingungen (http/https) · `email` Einsendeadresse
- **book_submission_events**: `submission_id` book_submissions · `kind` Status der Einreichung oder nachgefasst|nachgereicht|notiz · `on_date` Kalendertag YYYY-MM-DD · `snapshot_id` book_snapshots, ON DELETE SET NULL — Text, der bei diesem Schritt hinausging
- **book_exposes**: `profil` narrativ|sachlich · `basis` single|multi · `sig` Eingabe-Signatur: gleich → kein zweiter Lauf · `result_json` KI-Fassung: Logline, Kurzinhalt/Synopse bzw. Kurzbeschreibung/Gliederung, Liste [{fig_id|chapter_id, text}], Klappentext-Vorschlag · `edited_json` Autorfassung (NULL = KI-Fassung) · `checked_at` zuletzt mit unveränderter Eingabe bestätigt (Mig 417, NULL = created_at)
- **expose_synopsis_cache**: `book_id` FK ON DELETE CASCADE · `user_email` FK ON DELETE CASCADE · `sig` Signatur des gesendeten Prompts (traegt den Kapiteltext) · `inhalt_json` interne Inhaltsangabe je Kapitel(-Teil)
- **book_stats_history**: `mattr` nullable — Wortschatz-Scan, nur mit vollem Fenster · `mtld` nullable — Wortschatz-Scan · `lex_density` nullable — Wortschatz-Scan · `hapax_ratio` nullable — Wortschatz-Scan · `imported_chars` kumulativer Import-Zuwachs · `imported_words` kumulativer Import-Zuwachs · `imported_pages` kumulativer Import-Zuwachs
- **job_runs**: `status` queued|running|done|error|cancelled · `cache_read_in` Claude prompt-cache hit (lokal: 0) · `cache_creation_in` Claude prompt-cache write, alle TTLs (lokal: 0) · `cache_creation_1h_in` 1h-TTL-Anteil von cache_creation_in (2x-Tarif) · `provider` claude|ollama|openai-compat; embed = Embedding-Lauf (embed.model) · `error_params` i18n-Params zum error-Key · `web_searches` Anthropic-Web-Suchen des Laufs (Faktencheck) → Ledger · `billed_to` instance|own — beim Start festgehalten (eigener KI-Zugang) → Ledger
- **ai_cost_ledger**: `ts` ISO+Z, Call-Abschluss · `source` job|chat · `type` Job-Typ oder Chat-Kind · `provider` claude|ollama|openai-compat; embed = Embedding-Lauf (embed.model) · `web_searches` Anzahl Anthropic-Web-Suchen (Server-Tool-Kostenposten, ~$10/1k) · `usd` eingefroren zur Call-Zeit (inkl. Web-Such-Kosten) · `source_ref` UNIQUE: job:<job_id> | chatmsg:<id> · `billed_to` instance|own — own = eigener KI-Zugang; Budget, /metrics, Anthropic-Abgleich zählen nur instance
- **anthropic_cost_daily**: `day` UTC YYYY-MM-DD (Bucket der Cost-Report-API) · `workspace_id` NULL = Default-Workspace · `model` NULL bei Nicht-Token-Kosten · `cost_type` tokens|web_search|code_execution|session_usage · `service_tier` standard|batch · `context_window` 0-200k|200k-1M · `usd` abgerechnet (API liefert Cent-Strings)
- **tagebuch_rueckblicke**: `entry_count` Anzahl datierter Einträge zum Generierungszeitpunkt (Aktualitäts-Hinweis); Legacy NULL · `checked_at` Stand: wann der letzte Lauf die Einträge las (Erstellung oder Bestätigung als unverändert); NULL = Altzeile
- **languagetool_para_cache**: `content_hash` sha1 ueber den Absatz-Text · `lang` LT-Locale-Tag (de-CH, en-US, auto) · `picky` picky-Mode an/aus · `matches_json` UNGEFILTERTE LT-Matches, Offsets relativ zum Absatz
- **user_dictionary**: `user_email` CASCADE auf app_users · `book_id` NULL = global, sonst pro Buch; CASCADE auf books · `word` User-spezifisches Wort · `lang` * = alle Sprachen, sonst Locale-Tag
- **languagetool_disabled_rules**: `user_email` CASCADE auf app_users · `book_id` NULL = alle Buecher, sonst pro Buch; CASCADE auf books · `rule_label` LT-Regelbeschreibung fuer die Einstellungs-Liste
- **ai_profiles**: `name` UNIQUE; Anzeigename in Admin + User-Zuweisung · `provider` CHECK in ('claude','ollama','openai-compat') · `model` NULL = globales ai.<provider>.model · `host` NULL = global; nur ollama/openai-compat · `api_key` enc:v1:… (lib/crypto); NULL = globaler Key · `cloud` 0|1|NULL — Provider-Klasse (lib/ai/config.js#providerClass) · `temperature` NULL = global · `context_window` NULL = global · `max_tokens_out` NULL = global · `repeat_penalty` NULL = global · `think` 0|1|NULL = global · `max_parallel` NULL = global; eigener Semaphore-Bucket je Profil · `tiers_json` Modellstufen eines openai-compat-Profils (JSON je Stufe, db/ai-profiles.js#normalizeTiers); NULL = Instanz-Stufen · `created_by` app_users(email) ON DELETE SET NULL · `owner_email` app_users(email) ON DELETE CASCADE; UNIQUE; NULL = Admin-Profil, sonst eigener Zugang des Kontos
- **app_users**: `email` lowercase-normalisiert · `global_role` admin | user (Default user) · `status` invited | active | suspended | deleted · `language` UI-Sprache (de | en) · `can_invite_users` Default 1; Admin entzieht bei Missbrauch · `theme` auto | light | dark · `default_language` Buch-Default (de | en) · `default_region` Buch-Default (CH | DE | US | GB) · `focus_granularity` paragraph | sentence | window-3 | typewriter-only · `daily_goal_minutes` persoenliches Tagesziel (min); NULL = aus · `monthly_budget_usd` NULL = kein numerisches Limit · `budget_mode` none | soft | hard (Default none) · `ai_profile_id` ai_profiles(id) ON DELETE SET NULL; NULL = folgt global ai.provider · `onboarding_state` JSON { welcomeDismissed, completed }; NULL = frisch (Mig 241) · `changelog_seen_version` zuletzt gelesene Release-Notiz; NULL = nie (Mig 278) · `ideen_auto_check` Auto-Erledigt-Check nach dem Speichern (Mig 359, Default 1) · `overview_tools_collapsed` Werkzeug-Kachel der Buch-Übersicht eingeklappt (Mig 395, Default 0) · `name_autocomplete` Namens-Autovervollständigung im Notebook-Editor (Mig 407, Default 0) · `style_marks` Live-Stilmarkierungen im Notebook-Editor (Mig 409, NULL = aus) · `contact_json` JSON {name, address, email, phone, website}, Kontakt für Einreichungen (Mig 411, NULL = nie gesetzt) · `layout_json` Fensteraufteilung: Breiten, Höhenteilung, Seitenbaum ausgeblendet (Mig 442, NULL = Default)
- **user_invites**: `global_role` admin | user · `accepted_at` NULL = noch offen · `language` de|en — Mailsprache + Startsprache des Kontos (Mig 389)
- **user_credentials**: `user_email` app_users(email) CASCADE — 1:1, nur bei auth.method='local' · `password_hash` scrypt$N$r$p$salt$hash; Parameter im String (lib/password.js) · `must_change` 1 = vom Admin vergebenes Initialpasswort (Mig 290) · `updated_by` app_users(email) ON DELETE SET NULL; NULL = User selbst
- **user_password_tokens**: `user_email` app_users(email) CASCADE · `token_hash` UNIQUE; SHA-256 des Tokens, nie der Klartext · `purpose` set | reset · `created_by` app_users(email) ON DELETE SET NULL; NULL = Selbstbedienung · `used_at` NULL = offen; gesetzt = verbraucht/entwertet (Mig 290)
- **user_sessions_audit**: `event` login | logout | login-denied | suspended | reactivated | role-changed | deleted | budget-changed | usage-viewed | ai-provider-changed | self-deleted | demo-reset | password-set | password-removed | password-link-sent | password-reset-requested · `meta_json` JSON-Encoded Detail (method, from/to-Rolle, ...)
- **book_access**: `book_id` books(book_id) CASCADE · `user_email` app_users(email) CASCADE · `role` owner | editor | lektor | viewer
- **book_shelf**: `book_id` books(book_id) CASCADE · `user_email` app_users(email) CASCADE · `pinned_at` NULL = nicht angeheftet · `archived_at` NULL = nicht archiviert · `last_opened_at` NULL = nie offen gehabt; groesster Stempel = Startbuch · `writing_aids` JSON Schreibhilfen je Buch; NULL = wie global
- **page_style_hidden**: `page_id` pages(page_id) CASCADE · `user_email` app_users(email) CASCADE · `kind` all | filler | weak | long | repeat | readability
- **analysis_stand**: `book_id` books(book_id) CASCADE · `user_email` app_users(email) CASCADE · `bereich` figuren | orte | szenen | ereignisse | songs | fakten | erzaehlprofil · `analysed_at` letzte vollständige Auswertung, nie Handänderung · `delta` 1 = Lauf «Nur Änderungen»
- **komplett_page_state**: `page_id` pages(page_id) CASCADE · `user_email` app_users(email) CASCADE · `text_hash` Text, den die Analyse zuletzt ausgewertet hat; '' = nie vollständig
- **komplett_scope**: `book_id` books(book_id) CASCADE · `user_email` app_users(email) CASCADE · `scope_json` zuletzt gestarteter Lauf-Umfang; gegen lib/komplett-scope.js normalisiert
- **author_profile**: `user_email` app_users(email) CASCADE — 1:1 zum Konto, NICHT zum Buch · `profil_text` gedeuteter Autorenstil ueber die eigenen Buecher; editierbar · `konstanten` JSON [{aspekt, beleg}] — was ueber alle Buecher haelt · `entwicklung` JSON [{aspekt, richtung, beleg}] — was sich verschiebt · `basis_json` welche Buecher gingen ein (Nachweis des Stands) · `basis_sig` Signatur der Basis; abweichend ⇒ Text ist veraltet · `edited` 0|1 — vom Autor angefasst; ein Lauf ersetzt ihn nie ohne «Übernehmen»
- **ai_proposals**: `kind` autorenprofil | stilprofil — CHECK: autorenprofil ohne, stilprofil mit book_id · `user_email` app_users(email) CASCADE — wer den Lauf gestartet hat · `book_id` books(book_id) CASCADE, NULL = kontobezogen (Autorenprofil) · `payload_json` Job-Ergebnis bis «Übernehmen»/«Verwerfen»; UNIQUE (kind, user_email, IFNULL(book_id,0))
- **book_share_invites**: `book_id` books(book_id) CASCADE · `role` editor | lektor | viewer · `accepted_at` NULL = noch offen
- **page_locks**: `page_id` pages(page_id) CASCADE · `book_id` books(book_id) CASCADE · `locked_by_email` app_users(email) CASCADE · `reason` lektorat | edit · `expires_at` TTL 30 min, Heartbeat verlängert
- **page_presence**: `page_id` pages(page_id) CASCADE · `user_email` app_users(email) CASCADE · `device_id` app_users_devices(device_id) CASCADE · `book_id` books(book_id) CASCADE
- **book_presence**: `book_id` books(book_id) CASCADE · `user_email` app_users(email) CASCADE · `device_id` app_users_devices(device_id) CASCADE · `page_id` pages(page_id) SET NULL — aktuell offene Seite (page-scoped)
- **app_users_devices**: `user_email` app_users(email) CASCADE · `label` Auto-Label aus UA (z.B. 'Chrome · macOS')
- **budget_alerts**: `email` app_users(email) CASCADE · `period` YYYY-MM (UTC) — 1 Mail pro User pro Monat
- **registration_requests**: `source` automatisch: utm_*/ref oder externer Referer · `source_note` Selbstauskunft im Formular · `status` pending | approved | denied | expired · `invite_id` user_invites(id) SET NULL · `language` de|en — Sprache des Formulars, Mailsprache (Mig 389)
- **finetune_exports**: `fingerprint` Buchstand beim Export — veraltet, wenn abweichend
- **finetune_export_files**: `kind` train|val|all|eval|val-facts|val-writing|val-persona|val-refusal|val-editor · `data_gz` JSONL gzip-komprimiert · `bytes` entpackte Grösse
- **js_errors**: `user_email` app_users(email) SET NULL
- **writing_hour**: `user_email` UNIQUE mit book_id, date, hour · `date` App-Tag; NULL = vor Migration 415, Tag unbekannt
- **writing_sprints**: `seconds` Wanduhr Start→Ende, serverseitig gerechnet · `planned_seconds` Zeitziel, NULL = keins · `goal_chars` Zeichenziel, NULL = keins · `chars_start` Live-Summe des Buchs beim Start · `chars_end` Live-Summe des Buchs beim Ende
- **writing_activity**: `date` App-Tag; geschaetzte Zeilen: UTC-Tag · `source` Quelle wie page_revisions.source · `mobile` 1 = Handy/Tablet · `chars_added` Zeichen neuer Woerter · `chars_removed` Zeichen weggefallener Woerter · `estimated` 1 = Altbestand aus Revisionen, Netto-Deltas
- **pdf_export_profile**: `kind` book|user_default · `book_id` NULL bei user_default
- **docx_export_profile**: `kind` book|user_default · `book_id` NULL bei user_default
- **book_series**: `name` Reihentitel (EPUB belongs-to-collection, einziger Ort — book_publication führt keine Reihe); kein Besitzer-Konto — Rechte aus den Bänden
- **book_series_members**: `book_id` CASCADE, UNIQUE — ein Buch in höchstens einer Reihe · `position` Band-Nummer ≥ 1 (EPUB group-position)
- **book_publication**: `author_file_as` Sortiername Hauptautor (file-as) · `co_authors` JSON [{name, file_as}] → zus. dc:creator · `extra_sections` JSON freie Vor-/Nachsatz-Seiten · `epub_css_style` Schriftfamilie serif|sans|georgia|… · `description` Klappentext — einziger Ort (EPUB, PDF-Umschlag, Exposé, Content-Store-Buchform) · `zielgruppe` Freitext (Exposé, Buchhandel) · `vergleichstitel` Freitext, eine pro Zeile (Exposé) · `keywords` dc:subject, kommagetrennt · `epub_font_size` small|normal|large · `epub_line_height` tight|normal|relaxed · `epub_paragraph_style` indent|spaced · `epub_indent_size` small|medium|large · `epub_scene_separator` line|asterism|stars|blank|fleuron · `epub_titlepage_mode` generated|cover|none · `epub_chapter_numbering` none|arabic|roman|word · `epub_chapter_numbering_mode` flat|nested · `epub_unnumbered_chapter_ids` JSON-Array Kapitel-IDs ohne Nummer · `epub_translator` dc:contributor trl · `epub_illustrator` dc:contributor ill · `epub_editor_name` dc:contributor edt · `epub_uuid` OPF identifier · `epub_imprint_position` front|back · `epub_chapter_title_style` z.B. centered-large · `epub_heading_font` match|eigener Heading-Font · `epub_heading_scale` normal|… · `epub_cover_fit` contain|… · `epub_numerals` default|… · `epub_chapter_rule` 0|1 dekorativer Strich · `epub_chapter_number_divider` 0|1 Strich Nr↔Titel · `epub_msg_style` plain|bubbles Nachrichtenverlauf · `epub_rule_style` single|double|dotted|dashed|stars|asterism|diamond|dots · `epub_rule_weight` hairline|thin|medium|thick · `epub_rule_width` auto|short|third|full · `epub_rule_position` below|above|both · `epub_number_prefix` none|chapter|part|custom · `epub_number_prefix_text` eigener Praefix · `epub_number_case` normal|uppercase|smallcaps · `epub_number_tracking` 0|1 Sperrung Nummer · `epub_number_size_pct` 40-100 % der Titelgroesse · `epub_sub_title_align` left|center · `epub_page_title_align` left|center · `interior_page_count` Innenteil-Seitenzahl (Rückenbreite, KDP-Bundsteg); Job setzt nach Ganzbuch-Export, NULL = ungezählt · `interior_page_setup` Fingerabdruck der Satz-Einstellungen, mit denen interior_page_count gezählt wurde; NULL = unbekannt/von Hand · `spine_text` Rückentitel des Umschlags, leer = Buchtitel
- **mermaid_cache**: `code_hash` sha1(Render-Version+Theme+Quelltext)
- **app_settings**: `encrypted` AES-256-GCM bei 1
- **search_index**: `kind` UNINDEXED — book|chapter|page|figure|location|scene|idea|song|research|beat · `entity_id` UNINDEXED — rowid aus (kind, entity_id) abgeleitet · `user_email` UNINDEXED — gesetzt bei Daten pro User (figure|location|scene|idea|song|beat) · `body` FTS5 — unicode61 remove_diacritics 2 tokenchars _
- **search_trigram**: `title` FTS5 — trigram remove_diacritics 1
- **semantic_chunks**: `kind` page | scene | figure | research | location | fact | summary (CHECK) · `book_id` → books ON DELETE CASCADE · `page_id` → pages CASCADE — nur bei kind=page · `scene_id` → figure_scenes CASCADE — nur bei kind=scene · `figure_id` → figures CASCADE — nur bei kind=figure · `research_item_id` → research_items CASCADE — nur bei kind=research (Titel+Inhalt+PDF-Volltext) · `location_id` → locations CASCADE — nur bei kind=location (Name+Typ+Beschreibung+Stimmung) · `world_fact_id` → world_facts CASCADE — nur bei kind=fact (Kategorie+Subjekt+Fakt) · `summary_page_id` → page_summaries CASCADE — nur bei kind=summary (Inhaltsangabe eines Abschnitts) · `entity_id` GENERATED VIRTUAL = COALESCE(page_id, scene_id, figure_id, research_item_id, location_id, world_fact_id, summary_page_id) — polymorpher Lesezugriff · `model` Mehr-Modell-Koexistenz · `vector` Float32-Embedding
- **page_summaries**: `page_id` → pages ON DELETE CASCADE — eine Inhaltsangabe je Abschnitt, pro Buch (nicht pro User) · `book_id` → books ON DELETE CASCADE · `content_sig` page_stats.content_sig beim Zusammenfassen — Abweichung = veraltet · `inhalt` nüchterne Inhaltsangabe (KI, Stufe light)
- **semantic_index_state**: `book_id` → books ON DELETE CASCADE · `model` Embedding-Modell des Laufs · `indexed_at` Ende des letzten VOLLSTÄNDIGEN Index-Laufs — abgebrochene Läufe schreiben nichts
- **semantic_feedback**: `user_email` → app_users ON DELETE CASCADE · `book_id` → books ON DELETE SET NULL, nullbar · `task` search|beat|motif|redundancy · `model_key` Embedding-/Rerank-Modellversion · `query_hash` Hash der Suchfrage — kein Klartext · `target_hash` Hash der bewerteten Stelle — kein Manuskripttext · `label` 1|−1 (CHECK) — echte Nutzerbewertung · `origin` explicit|dismissal|merge (CHECK) · `features_json` numerische Features (Cosinus, Rerank, …) · `updated_at` UNIQUE(user_email,book_id,task,model_key,query_hash,target_hash)
- **semantic_learning_models**: `user_email` → app_users ON DELETE CASCADE · `task` semantischer Konsument · `model_key` Modellversion — Kalibrierung gilt je Modell · `active` 0|1 (CHECK) — aktives Modell je (user,task,model_key) · `weights_json` trainierte Gewichte · `means_json` Feature-Mittelwerte (Standardisierung) · `scales_json` Feature-Skalen · `threshold` Entscheidungsschwelle · `metrics_json` Trainings-Metriken
- **redundancy_runs**: `book_id` → books ON DELETE CASCADE · `user_email` → app_users ON DELETE CASCADE · `threshold` Cosinus-Schwelle des Laufs · `result_json` Paare (IDs + Passagentext), Figuren-Dubletten, Index-Stand — keine Namen
- **redundancy_dismissals**: `book_id` → books ON DELETE CASCADE · `user_email` → app_users ON DELETE CASCADE · `kind` page|figure · `page_a_id` → pages ON DELETE CASCADE; kind=page, a < b · `page_b_id` → pages ON DELETE CASCADE · `figure_a_id` → figures ON DELETE CASCADE; kind=figure, a < b · `figure_b_id` → figures ON DELETE CASCADE
- **blog_connections**: `book_id` UNIQUE — 1 Blog pro Buch · `password_enc` AES via lib/crypto.js · `default_status` draft|publish|private · `initial_import_done_at` NULL = noch nie importiert
- **blog_page_links**: `page_id` FK pages(page_id) ON DELETE CASCADE · `blog_id` FK blog_connections(id) ON DELETE CASCADE · `wp_modified_at` last seen wp.modified_gmt · `wp_status` publish|draft|private · `conflict_state` detected|resolved-app|resolved-wp · `locked_blocks` nicht uebernehmbare WP-Elemente, kommagetrennt; NULL = frei (Push-Sperre) · `excerpt_from_app` 1 = letzter Push setzte den Auszug aus dem Teaser; nur dann leert ein leerer Teaser ihn · `wp_content_hash` Hash des gesehenen Inhalts (content.raw + Titel + Auszug); gleich = nur Status bewegt, kein Konflikt; NULL = unbekannt
- **blog_link_tombstones**: `page_id` FK pages(page_id) ON DELETE CASCADE · `blog_id` FK blog_connections(id) ON DELETE CASCADE; UNIQUE(blog_id, wp_post_id) · `wp_post_id` Beitrag drueben geloescht/Papierkorb — wiederhergestellt → Abschnitt wieder angeknuepft · `wp_modified_at` zuletzt gesehener Stand vor dem Entknuepfen · `wp_content_hash` gesehener Inhalt vor dem Entknuepfen
- **hubspot_connections**: `book_id` UNIQUE — 1 HubSpot-Blog pro Buch · `token_enc` AES-PAT via lib/crypto.js · `blog_id` HubSpot contentGroupId · `author_id` HubSpot blogAuthorId · `portal_id` HubSpot HubID (me().portalId) für Editor-URLs · `initial_import_done_at` NULL = noch nie importiert · `default_cta` HubL-CTA, die jeder neu angelegte Post am Ende bekommt · `last_pull_at` letzter Delta-Pull · `last_stats_at` letzter Abruf der Aufrufzahlen
- **hubspot_page_links**: `page_id` FK pages(page_id) ON DELETE CASCADE · `hub_id` FK hubspot_connections(id) ON DELETE CASCADE · `hubspot_post_id` UNIQUE(hub_id, hubspot_post_id) · `hubspot_state` DRAFT|PUBLISHED|… · `hubspot_url` absolute Post-URL aus createPost-Response · `hubspot_updated_at` zuletzt gesehener Draft-updated (Push-Vorab-Pruefung) · `last_pulled_at` Sync-Punkt nach Konflikt-Aufloesung 'HubSpot uebernehmen' · `conflict_state` NULL|detected|resolved-app|resolved-remote (CHECK) · `locked_blocks` Push-Sperre: nicht uebernehmbare Entwurfs-Elemente / fehlende Bilder, NULL=pushbar · `content_hash` Fingerabdruck des gesehenen Entwurfs (Text + Blog-Daten) · `preview_key` Vorschau-Schluessel (Entwurfs-Link ohne Login) · `views` Aufrufe laut HubSpot-Analytics · `views_at` Stand der Aufrufzahl
- **sync_media_cache**: `blog_id` FK blog_connections(id) ON DELETE CASCADE — XOR hub_id (CHECK) · `hub_id` FK hubspot_connections(id) ON DELETE CASCADE · `src_key` sha256:<bytes> | url:<adresse>; UNIQUE je Verbindung · `remote_src` Adresse beim Ziel (Mediathek/File-Manager) · `remote_id` WP-Attachment- bzw. HubSpot-File-ID
- **share_links**: `token` 22-Zeichen base64url · `kind` page|chapter|book (CHECK) · `page_id` FK pages(page_id) — nur bei kind='page'; NULL, solange der Abschnitt im Papierkorb liegt · `page_deletion_id` FK page_deletions(id) ON DELETE CASCADE — kind='page' im Papierkorb; CHECK genau eines von page_id/page_deletion_id · `chapter_id` FK chapters(chapter_id) — nur bei kind='chapter'; bei kind='book' beide NULL · `book_id` FK books(book_id) ON DELETE CASCADE · `owner_email` FK app_users(email) ON DELETE CASCADE · `intro` Plaintext-Vorwort fuer Reader · `expires_at` ISO-Timestamp oder NULL = nie · `revoked_at` Soft-Delete-Marker · `view_count` schneller Gesamtzaehler, +1 pro GET · `owner_last_seen_at` Unread-Tracking · `show_toc` 0|1 — Inhaltsverzeichnis im Reader (nur kind page!=) · `show_promo` Default 1 — dezenter App-Hinweis im Reader (Footer + nach erstem Kommentar) · `mode` leser|review (CHECK), Default leser — Review: benannte Reviewer, Vorschlaege
- **share_comments**: `share_token` FK share_links(token) ON DELETE CASCADE — Herkunft Link-Leser; CHECK genau eines von share_token/import_id · `import_id` FK review_imports(id) ON DELETE CASCADE — Herkunft Word-Rücklauf · `parent_id` Self-FK share_comments(id) ON DELETE CASCADE — NULL=Root, sonst Reply · `reader_name` max 80 Zeichen, nullable (Leser) · `reader_email` optionale Leser-Mail (kein Account), nullable — Reply-Benachrichtigung · `reader_token` opaker Per-Browser-Token (Self-Erkennung) · `author_email` FK app_users(email) ON DELETE SET NULL — gesetzt bei Owner-Antwort · `is_author` 0|1 — Autor hat geschrieben; bleibt nach Konto-Loeschung wahr · `body` max 4000 Zeichen · `edited_at` gesetzt, wenn Leser den eigenen Kommentar nachtraeglich bearbeitet hat · `anchor_bid` data-bid des verankerten Blocks, NULL=allgemein · `anchor_quote` markierter Text (Re-Anchor + Anzeige) · `anchor_start` Offset-Hinweis im Block · `anchor_end` Offset-Hinweis im Block · `resolved_at` Owner-Resolve-Marker (nur Root) · `ip_hash` SHA-256(ip + Server-Salt) fuer Rate-Limit · `suggestion_text` Review: Ersatztext fuer die verankerte Stelle, leer=Streichung, NULL=Kommentar · `suggestion_state` open|accepted|rejected (CHECK), NULL ohne Vorschlag · `suggestion_decided_at` Entscheid des Owners · `suggestion_kind` replace|insert_after|insert_before|delete_block (CHECK), NULL=replace
- **review_imports**: `book_id` FK books(book_id) ON DELETE CASCADE · `created_by` FK app_users(email) ON DELETE SET NULL · `filename` Name der importierten DOCX-Datei · `suggestion_count` angelegte Vorschläge · `comment_count` angelegte Word-Kommentare · `unmatched_count` nicht zuordenbare Änderungen · `report_json` Import-Bericht (nicht zuordenbare Stellen)
- **share_link_reviewers**: `share_token` FK share_links(token) ON DELETE CASCADE; UNIQUE(share_token, name NOCASE) · `name` Reviewer-Name (kein Konto) · `reader_token` Browser, der den Namen beansprucht hat · `done_at` «Review abschliessen» · `done_token` Browser, der die Schlussnotiz geschrieben hat · `pos_bid` zuletzt gelesener Block (data-bid) · `pos_off` Anteil im Block 0-1 · `pos_pct` Anteil des Texts 0-100 · `pos_chapter_id` FK chapters(chapter_id) ON DELETE SET NULL · `pos_at` zuletzt gelesen am · `mark_bid` Marker «Bis hier geprüft» (data-bid) · `mark_pct` Anteil des Texts 0-100 · `mark_chapter_id` FK chapters(chapter_id) ON DELETE SET NULL · `mark_at` Marker gesetzt am
- **share_views**: `share_token` FK share_links(token) ON DELETE CASCADE · `ip_hash` SHA-256(ip + Server-Salt), nullable — eindeutige Besucher · `duration_ms` Lesedauer via Beacon, nullable (MAX-Merge) · `max_scroll_pct` Gesamt-Lesetiefe 0-100 via Beacon, nullable (MAX-Merge)
- **share_view_sections**: `view_id` FK share_views(id) ON DELETE CASCADE · `chapter_id` FK chapters(chapter_id) ON DELETE CASCADE · `depth_pct` erreichte Lesetiefe 0-100 in diesem Kapitel (MAX-Merge), UNIQUE(view_id,chapter_id)
- **share_feedback**: `share_token` FK share_links(token) ON DELETE CASCADE · `reader_token` opaker Per-Browser-Token, UNIQUE(share_token,reader_token) — 1 Fazit/Leser · `rating` Sternewertung 1-5 · `body` optionales Freitext-Fazit, max 4000 · `ip_hash` SHA-256(ip + Server-Salt)
- **api_tokens**: `admin_email` FK app_users(email) ON DELETE CASCADE · `token_hash` SHA-256 des Plain-Tokens · `display_name` Label fuer Admin-UI · `scopes` Komma-Liste, aktuell nur 'metrics:read' · `last_used_at` ISO bei jedem erfolgreichen Scrape · `expires_at` ISO oder NULL = nie · `revoked_at` Soft-Revoke-Marker
- **device_tokens**: `user_email` FK app_users(email) ON DELETE CASCADE · `token_hash` SHA-256 des Plain-Tokens (swd_…) · `device_name` Label fuer User-UI · `scopes` Komma-Liste, content:write' · `last_used_at` ISO bei jedem Request · `client_version` vom Client per X-Client-Version gemeldet · `use_count` Zugriffszaehler, +1 bei jedem Request · `expires_at` ISO oder NULL = nie · `revoked_at` Soft-Revoke-Marker

Ohne Anmerkung: `chat_images`, `book_reviews`, `chapter_reviews`, `job_checkpoints`, `chapter_extract_cache`, `book_extract_cache`, `chapter_review_cache`, `book_review_cache`, `ungrouped_review_cache`, `ungrouped_extract_cache`, `chapter_macro_review_cache`, `tagebuch_rueckblick_cache`, `synonym_cache`, `lektorat_cache`, `finetune_ai_cache`, `user_activity`, `user_feature_usage`, `user_page_usage`, `usage_events`, `merge_telemetry`, `writing_time`, `writing_session`, `lektorat_time`, `stt_time`, `font_cache`, `app_settings_audit`, `search_meta`.

---

### Wortschatz-Analyse (abgeleitet, Full-Replace pro Scan)

- **book_lexicon**: `book_id` FK books, CASCADE — 1:1 zum Buch · `lexicon_version` Rechenregel-Version (LEXICON_VERSION) · `language` de|en — Sprache DIESES Scans; Referenz + Vergleichs-Mediane nur gleicher Sprache · `content_sig` Hash Seiten+Reihenfolge — Textstand, geht in input_sig der ANDEREN Buecher · `input_sig` Hash Text+Namen+Referenz-Textstaende → Delta-Skip · `lemma_types` nullable — Grundformen (nur de), NULL ohne Formenlexikon · `hapax_listed` nullable — Einmalwoerter NACH den Listenfiltern (Deckel offenlegen) · `mattr_window` < 1000 ⇒ Wert ist einfache TTR, nicht laengenrobust · `mtld` nullable — erst ab 100 Token · `lemma_mattr` nullable — MATTR ueber die Grundformen (nur de) · `lemma_mtld` nullable — MTLD ueber die Grundformen (nur de) · `heaps_beta` nullable — erst ab 200 Token · `idiolect_coverage` nullable — Anteil der Rede, der einer Figur zugeordnet ist · `freq_json` Terme ab Mindesthaeufigkeit als Referenzkorpus fuer ANDERE Buecher
- **lexicon_terms**: `term` UNIQUE(book_id, term) · `kind` CHECK freq|key|hapax — Auswahlachse der Zeile · `chapter_spread` in wie vielen Kapiteln · `keyness` nullable — Log-Likelihood vs. andere Buecher · `first_page_id` SET NULL — Sprungziel · `novel` nullable 0|1 — Einmalwort, in anderen Buechern nie · `sort_rank` nullable — Rang der Einmalwort-Auswahl · `forms_json` nullable — haeufigste Wortformen der Grundform [[form, count]] · `first_form` nullable — Wortform der ersten Fundstelle (Sprungziel-Snippet)
- **lexicon_ngrams**: `phrase` UNIQUE(book_id, phrase) · `log_dice` Kohaesion der Bestandteile · `first_page_id` SET NULL — Sprungziel
- **chapter_lexicon**: `chapter_id` FK chapters, CASCADE · `position` Buchreihenfolge zum Scanzeitpunkt · `delta` nullable — Burrows's Delta gegen das Durchschnittskapitel · `delta_top_json` nullable — staerkste Merkmale [{term, z}]
- **figure_idiolect**: `figure_id` FK figures, CASCADE · `terms_json` typische Woerter [{term, count, keyness}]
