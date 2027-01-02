# Job-Regeln (`routes/jobs/`)

Gilt zusaetzlich zur Root-[CLAUDE.md](../../CLAUDE.md). Queue-Lifecycle: [docs/jobs.md](../../docs/jobs.md); Volltext der Regeln unten (Cache-Hash, Staleness, Modell-Klasse, Finetune, Chat-Jobs): [docs/jobs.md](../../docs/jobs.md#regeln-für-job-module-volltext). Provider-Verhalten, Profile und Retry: [lib/ai/CLAUDE.md](../../lib/ai/CLAUDE.md) + [docs/ai-providers.md](../../docs/ai-providers.md).

## Neuen KI-Job anlegen

1. Job-Datei in `routes/jobs/` anlegen (Muster: `routes/jobs/review.js`).
2. `runXxxJob`-Funktion + `router.post('/xxx', ...)`; Router in `routes/jobs.js` mounten.
3. Prompt-Builder im passenden Submodul unter `public/js/prompts/` (z.B. `prompts/komplett.js`, `prompts/review.js`) und in der Facade `public/js/prompts.js` re-exportieren. **Cache-Invalidierung ist automatisch:** `configurePrompts()` hängt an `PROMPTS_VERSION` (Basis `'21'` in `prompts/core.js`) einen Content-Hash über alle Locale-Prompts + die cache-gateten Schemas (`prompts.js#_promptsContentHash`); jede Wortlaut-/Schema-/`prompt-config.json`-Änderung verwirft `lektorat_cache`, Review-/`synonym_cache`-Caches und den Konsolidierungs-Checkpoint. **Ausnahme Phase-1-Extraktion** (`chapter_extract_cache`/`book_extract_cache`): hängt an der engeren `KOMPLETT_EXTRACT_VERSION` (`prompts.js#_komplettExtractHash`) — ein neuer Phase-1-Pass gehört dort hinein ([docs/komplett.md](../../docs/komplett/single-multi.md#caching--resume)). Basis-Prefix nur für einen **erzwungenen** Flush erhöhen; neue cache-gatete Schemas in `_promptsContentHash` aufnehmen.
4. Schema-Validierung nach `callAI` nicht vergessen.
5. Dedup im POST-Handler: `findActiveJobId(type, entityId, userEmail)` aus `routes/jobs/shared/` (**nicht** `runningJobs.get(...) && jobs.has(...)` — matcht auch fertige Jobs).
6. Logging-Context: `guardBook` im POST-Handler füllt den `book`-Slot; `setContext` nur ohne `guardBook` ([routes/CLAUDE.md](../CLAUDE.md)).
7. Typ-Label: `JOB_TYPE_LABELS` ([job-type-labels.js](../../public/js/job-type-labels.js)) auf einen platzhalterfreien `job.label.xxx`-Key mappen (beide Locales); ohne Eintrag steht in Statistik und Admin-Nutzung die rohe Typ-ID. Reiner Sub-Job eines Superjobs zusätzlich in `STATS_EXCLUDED_TYPES` ([shared/jobs.js](shared/jobs.js)). Gate: [job-type-labels.test.mjs](../../tests/unit/job-type-labels.test.mjs).
8. Modell-Klasse festlegen (nächster Abschnitt). Chat-Job → Zeile in `JOB_TIER_CATALOG` ([lib/ai/job-tiers.js](../../lib/ai/job-tiers.js)); die Queue bindet die Stufe beim Start, das Job-Modul nimmt für die cacheVersion `_modelName(effectiveProvider)` ([docs/ai-providers.md](../../docs/ai-providers/instanzen-profile.md#modellstufen)).

- **Job-Ergebnisse auf einem Seitenstand tragen `updatedAt: pd.updated_at`** (Staleness-Check). **Transiente, positionsbasierte Resultate (Lektorat-Findings):** der Client holt im `onDone` den aktuellen Stempel selbst (`contentRepo.loadPage(pageId, { fresh: true })`), **nie** gegen `currentPage.updated_at` (browserlokale Kopie); bei Mismatch refiltern über `sortByPosition(base, fehler)` (verwirft jedes Finding, dessen `original` per `findInHtml` fehlt), verworfen wird nur, wenn nichts überlebt oder die Prüfung nicht möglich war. Gate: [job-result-staleness.test.mjs](../../tests/unit/job-result-staleness.test.mjs). **Persistierte, textbasierte Resultate (Abschnitts-Chat `vorschlaege.original`):** nie im `onDone` verworfen, der Guard liegt am Apply-Zeitpunkt ([page-chat-apply.js](../../public/js/chat/page-chat-apply.js)#`_runChatReplacements`: `countInHtml` → `originalNotFound`/`originalAmbiguous`, No-Op → `crossesBlockBoundary`, `savePage(..., expectedUpdatedAt)` → 409). Im Notebook-Edit-Modus wird im Live-Editor ersetzt, nie auf den Server geschrieben. Details: [docs/chats.md](../../docs/chats/abschnitts-chat.md#abschnitts-chat).

## Modell-Klasse: was der Job protokolliert

Jeder Job-Typ — auch einer **ohne** KI — steht in genau einer Modell-Klasse. Sie bestimmt, was `createJob` in `job_runs.provider`/`model` schreibt; daraus lesen Job-Statistik, Admin-Nutzung, `/metrics`, Kosten-Ledger und die «Fertig»-Logzeile.

| Klasse | Wann | Ort | Protokolliert |
|---|---|---|---|
| Chat | ruft `callAI`/`aiCall`/agentische Schleife | `JOB_TIER_CATALOG` ([lib/ai/job-tiers.js](../../lib/ai/job-tiers.js)) | Provider des Users + Modell der Stufe |
| Embedding | arbeitet mit Vektoren (Index-Lauf oder Konsument) | `EMBED_JOB_TYPES` ([shared/jobs.js](shared/jobs.js)) | `embed` + `embed.model` |
| STT | Whisper-Transkription | `STT_JOB_TYPES` | `stt` + `stt.model` |
| ohne Modell | reine Rechnung, Export, Import, Sync, HTTP-Prüfung | `NO_AI_JOB_TYPES` | `NULL` (UI: «—») |

- **«Kein `callAI`» heisst nicht «kein Eintrag»:** ohne Klasse fällt ein Job in den Chat-Zweig (Default von `createJob`) und protokolliert das Instanz-Modell.
- **Modell zur Laufzeit nachziehen:** `setJobModel(jobId, provider, model)` vor `completeJob`; fällt ein hybrider Job ohne Backend auf lexikalisch zurück, setzt er `NULL`. **Gemischter Job** (Embedding und Chat-Call): Chat-Klasse.
- **Altläufe** einer neu eingeordneten Klasse per Daten-Migration korrigieren, nur Zeilen ohne Tokens (Muster [0366](../../db/migrations/0366-no-chat-job-provider.js)).

Gate: [job-model-class.test.js](../../tests/unit/job-model-class.test.js) — jeder Typ aus `JOB_TYPE_LABELS` in genau einer Klasse, Nicht-Chat-Klassen rufen kein `callAI`/`aiCall`.

## Abschnitte lesen

Ein KI-Pfad holt Abschnitte über **einen** Weg: `readSections(bookId, { pageIds | chapterId | all, userEmail, … })` aus [shared/section-reader.js](shared/section-reader.js) (Text mit Absätzen via `pageTextForAi`, Titel, Kapitelpfad, Stand; `withCompare`, HTML auf Wunsch). Buch-Jobs mit Single-/Multi-Pass lesen über `loadPageContents`; Prompt-Format: [shared/book-text-format.js](shared/book-text-format.js). Kein `contentStore.loadPage` + eigene HTML→Text-Wandlung daneben (Ausnahme: Vergleichsformen gegen gespeicherte oder indizierte Stände).

## Index- und Anker-Läufe

Chunks embetten und je Einheit schreiben nur über `embedAndPersist` ([embed-batch.js](embed-batch.js)); Einträge gegen den Text suchen und der Nacht-Cron dazu über `scanAnchorItems`/`enqueueAnchorScopes` ([anchor-run.js](anchor-run.js)). Schwellen und Schreibweg bleiben im Job.

## Two-Tier-Analyse

Single-Pass/Multi-Pass; die Grenzen liefert `chunkLimitsFor(provider)` ([shared/loader.js](shared/loader.js), `singlePass` 70 % / `perChunk` 35 % des Input-Budgets). Ein Job, der den Text im Zusammenhang **beurteilt**, vergleicht nicht selbst mit `singlePass`, sondern fragt `fitsSinglePass` mit dem fertigen Prompt ([docs/ai-providers.md](../../docs/ai-providers.md)).

## Komplettanalyse-Job

Phasen, Single-/Multi-Pass, Delta-Cache + Checkpoint, Cache-Versionierung, Verify, Nacht-Cron, Invarianten: **[docs/komplett.md](../../docs/komplett.md)**. Standalone-Kontinuitätscheck `POST /jobs/kontinuitaet` (`runKontinuitaetJob`) ebenda.

## Finetune-Export

Ziel: das Buch im Modell **internalisieren** für ein Leser-Modell ([docs/finetuning.md](../../docs/finetuning/leser-modell.md#leser-modell)), kein Werkstattwissen. **Bewertungsfelder sind nie Inhalt** (`figure_scenes.kommentar`/`wertung`, `chapter_reviews`; Ausnahme: Typ `editorFeedback`, Standard aus). **Jede Frage braucht ihre eigene Antwort**, keine Kreuzprodukte; Fragen zu einer Entität mit `unit` (`pushQA(id, q, a, { unit, sourceKey, voice })`), Grundfakten als Faktenkarten (`emitCard`, `samples/core-facts/`). Wiederholungen, Kritik-Filter, Längen, Mischung und Train/Val-Split regelt [finalize.js](finetune-export/finalize.js) zentral, nicht der Sampler; Vorgaben im Trainingsprofil (`EXPORT_DEFAULTS` in [finetune-profiles.js](../../public/js/book/finetune-profiles.js)), Regeln: [docs/finetuning.md](../../docs/finetuning/qualitaet.md#qualität-des-sets). Code: [finetune-export/](finetune-export/).

## Chat

Fünf unabhängige Chats (Root-Regel «Chat-Spezifikation Pflicht»), alle über die Job-Queue, Storage `chat_sessions.kind` + `chat_messages`. Vergleich: **[docs/chats.md](../../docs/chats.md)**; Jobs je Chat verbatim: [docs/jobs.md](../../docs/jobs.md#chat-jobs-je-kind).

| Chat | Route / `kind` | Besonderheit | Doku |
|---|---|---|---|
| Abschnitts-Chat | `/jobs/chat`, `page` | `vorschlaege` mit zeichengenauem `original`; Apply-Zeit-Guard (s. o.) | [chats.md](../../docs/chats/abschnitts-chat.md#abschnitts-chat) |
| Buch-Chat | `/jobs/book-chat`, `book` (`page_id IS NULL`, CHECK) | agentisch, read-only, nur Ideen via `propose_idee` | [chat-tools.md](../../docs/chat-tools.md), [chat-tools/CLAUDE.md](chat-tools/CLAUDE.md) |
| Recherche-Chat | `/jobs/research-chat`, `research` | agentisch + Web-Suche (`lib/websearch#webSearchStatus`), `propose_research_item` | [recherche-chat.md](../../docs/recherche-chat.md) |
| Plot-Chat | `/jobs/plot-chat`, `plot` | jeder Provider, `makeProposalChatJob` (`proposal-chat.js`), Vorschläge einzeln übernehmen | [plot-chat.md](../../docs/plot-chat.md) |
| Ideen-Chat | `/jobs/ideen-chat`, `ideen` | wie Plot-Chat (`ideen-chat.js`), «erledigt» nur mit Beleg (`lib/quote-verify.js`) | [ideen-chat.md](../../docs/ideen-chat.md) |
