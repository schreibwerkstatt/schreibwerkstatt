# Job-Queue

Vertrag für Hintergrund-Jobs (alle KI-Analysen und alle fünf Chats). Code: [routes/jobs/shared/](../routes/jobs/shared/), Karten: [public/js/cards/job-helpers.js](../public/js/cards/job-helpers.js).

## Lifecycle

```
queued → running → done | error | cancelled
                    └── 2 h später aus Memory entfernt
```

- In-Memory `Map<jobId, job>` ([state.js](../routes/jobs/shared/state.js)) — Job-Daten leben in Prozess-RAM, kein DB-Persist (DB nur für `job_runs`-History via `db/schema.startJobRun`/`endJobRun`).
- Concurrency: zwei Spuren in **einer** FIFO `jobQueue` ([queue.js](../routes/jobs/shared/queue.js)#`drainQueue`):
  - **Allgemeine Slots** `jobs.max_concurrent` (App-Setting, Default **1**, Env-Bootstrap `MAX_CONCURRENT_JOBS`) — jeder Job-Typ, FIFO. Default 1, weil lange Analysen nacheinander laufen sollen und lokale Provider ihre Calls ohnehin serialisieren.
  - **Reservierte Slots** `jobs.interactive_slots` (Default **2**, 0 = keine Reserve) — nur für kurze interaktive Typen (`INTERACTIVE_JOB_TYPES` in [state.js](../routes/jobs/shared/state.js): die fünf Chats + `synonym`). Ein interaktiver Job nimmt zuerst einen reservierten, dann einen allgemeinen Slot; ein schwerer Job nur einen allgemeinen. **Why:** eine stundenlange Komplettanalyse im allgemeinen Slot hielt sonst jeden Chat-Turn aller User an.
  - FIFO gilt **innerhalb jeder Spur**: der Scan läuft in Einreihungs-Reihenfolge, ein Job überholt nur Einträge, die selbst gerade keinen Slot bekommen. Die Warteposition (`job.queuedPos`) zählt in der eigenen Spur (`queuePosition`).
  - Ein neuer Typ kommt nur in `INTERACTIVE_JOB_TYPES`, wenn er wenige, kurze KI-Calls macht — ein langer Job dort blockiert genau die Spur, die er freihalten soll.
  - Lokale Provider (Ollama-Mutex, openai-compat-Semaphor) serialisieren weiterhin pro **Call**: ein Chat in der Reserve wartet höchstens auf den gerade laufenden Call der Analyse, nicht auf den ganzen Job.
- Cleanup: `_scheduleJobCleanup` löscht terminale Jobs nach 2 h aus `jobs`-Map und `runningJobs`-Map.
- AbortController pro Job (`jobAbortControllers.get(id)`) — `cancelJob` triggert `.abort()`, KI-Calls hören via `signal`-Param.
- **Abbruch ist terminal:** `cancelJob` auf einen laufenden Job setzt `job.cancelled` + `.abort()`. Erreicht der Job trotzdem `completeJob`, endet er als `cancelled` (über `failJob`), nicht als `done` — der User hat «Abbrechen» gesehen. Bis zu seinem Ende zeigen Job-Leiste und Karte `job.cancelling` («Wird abgebrochen …», `serialize.js#_liveStatus`). Schleifen ohne eigenen `signal`-Weg (Importe) prüfen pro Element `throwIfCancelled(jobId)`. Ein Import, der im Modus `new-book` ein Buch angelegt hat, nimmt es bei Abbruch oder Fehler während der Anlage wieder zurück (`lib/book-create.js#discardImportedBook`); ist die Gliederung vollständig angelegt, nicht mehr.
- **Timeout ist kein Abbruch:** [lib/http-util.js](../lib/http-util.js) wirft einen Netz-Timeout als `AbortError` mit String-`code`; `failJob` verbucht ihn als `error` (`job.error.networkTimeout`), solange der User den Job nicht abgebrochen hat.
- **Genau ein Ende:** `completeJob`/`failJob` auf einem beendeten Job werden ignoriert und geloggt. Kehrt die Job-Funktion zurück, ohne den Job zu beenden, verbucht ihn die Queue als `job.error.noResult` — `enqueueJob` braucht darum eine Funktion, die das Promise des Laufs **zurückgibt**.
- **`DELETE /jobs/:id`:** beendeter eigener Job → `200 { ok, status }`, fremder oder unbekannter → `404`.
- **Import-Puffer** ([lib/import-buffers.js](../lib/import-buffers.js)): `isLive: isJobActive` — Puffer eines Jobs, der nicht mehr wartet oder läuft (z.B. in der Warteschlange abgebrochen, Worker startet nie), zählen bei `admissionError` nicht mehr und werden entfernt.

## Job-Schema

```js
{
  id, type, bookId, dedupId, userEmail,
  label, labelParams,                       // i18n-Key + Params für UI-Liste
  provider, model,
  status: 'queued'|'running'|'done'|'error'|'cancelled',
  progress: 0..100,
  statusText, statusParams,                  // i18n-Key für aktuelle Phase
  tokensIn, tokensOut, cacheReadIn, cacheCreationIn, tokensPerSec,
  maxTokensOut,
  result, error, errorParams,
  startedAt, endedAt, cancelled,
}
```

## API: einen neuen Job-Typ anlegen

1. **Route-Handler** (`routes/jobs/<type>.js`) als Express-Router.
2. **Dedup-Check** mit `findActiveJobId(type, entityId, userEmail)` — NICHT `runningJobs.get(...) && jobs.has(...)`, das matcht auch fertige Jobs in der 2-h-Cleanup-Phase.
3. **`createJob(type, bookId, userEmail, label, labelParams?, dedupId?)`** liefert `jobId` und reserviert den Dedup-Slot (`runningJobs.set(jobKey, jobId)`). `provider`/`model` setzt er aus der Modell-Klasse des Typs — Pflicht für jeden Job, auch ohne KI: [routes/jobs/CLAUDE.md](../routes/jobs/CLAUDE.md#modell-klasse-was-der-job-protokolliert).
4. **`enqueueJob(jobId, async () => runMyJob(jobId, …))`** stellt in die FIFO-Queue. Worker setzt `status='running'` + `startedAt` automatisch.
5. **Im Job-Body**:
   - `updateJob(id, { statusText: 'job.phase.foo', statusParams: {...}, progress: N })` für Phasen-Updates. `statusText` als i18n-Key (siehe [docs/i18n.md](i18n.md)).
   - `aiCall(...)` aus `shared/ai.js` für KI-Calls — kümmert sich um Token-Tracking und Progress-Callbacks.
   - `signal: jobAbortControllers.get(jobId).signal` an `aiCall` durchreichen für Cancel-Support.
6. **Terminal**:
   - Erfolg: `completeJob(id, result, tokensPerSec?, detail?)` → `status='done'`, schreibt `endJobRun`, loggt zentral.
   - Fehler: `failJob(id, err)` → `status='error'` (oder `'cancelled'` wenn `err.name==='AbortError'` oder `job.cancelled`).
   - **i18n-Fehler**: `throw i18nError('error.MY_KEY', { foo: 42 })` — `failJob` extrahiert `i18nParams` als `errorParams` für Frontend `t(key, params)`.
7. **Router mounten** in [routes/jobs.js](../routes/jobs.js).

Beispiel: [routes/jobs/lektorat.js](../routes/jobs/lektorat.js) (Single-Page-Job), [routes/jobs/komplett/](../routes/jobs/komplett/) (Multi-Phase mit Checkpoints — Details: [docs/komplett.md](komplett.md)).

## Dedup

Key: `${type}:${dedupId ?? bookId}:${userEmail}`.

- Default-Dedup: ein Job pro (`type`, `bookId`, `userEmail`) gleichzeitig.
- Pro-Entity: `dedupId` setzen für Sub-Targets (z.B. Lektorat pro `pageId`, Kapitel-Review pro `chapterId`).
- `findActiveJobId` = Dedup eines neuen Starts: wartende und laufende Jobs, **ohne** abgebrochene, die noch auslaufen. Ein Neustart nach «Abbrechen» ist damit ein eigener Job; die Queue startet ihn erst, wenn die Funktion des Vorgängers mit demselben Schlüssel durch ist (`queue.js`, `_runningKeys`) — zwei Läufe desselben Schlüssels überlappen nie.
- `findOccupyingJobId` = Sperre, zählt auslaufende Jobs mit, weil sie bis zu ihrem Ende schreiben können: Vorbedingungen gegen einen **anderen** Job-Typ (Komplettanalyse ↔ Prüf-Jobs), die Chats und `GET /jobs/active`.
- **Pro Buch statt pro User:** Jobs, die geteilte Buch-Ressourcen schreiben, dedupen zusätzlich buchweit. Import und Pull der Blog-Syncs (WordPress `blog-import`/`blog-pull`, HubSpot `hubspot-import`; [routes/jobs/sync/routes.js](../routes/jobs/sync/routes.js)#`activeBookJob`): läuft für das Buch schon einer davon (egal von wem), antwortet die Route `409 BLOG_SYNC_RUNNING` bzw. `409 HUBSPOT_SYNC_RUNNING` — die fremde Job-ID taugt nicht, weil `GET /jobs/:id` nur eigene Jobs zeigt.
- **Dedup pro Auswahl:** Push-Jobs der Blog-Syncs dedupen über `createJob(…, dedupId)` mit `<book>:<sortierte page_ids>` — ein Push für **andere** Abschnitte ist ein eigener Job, nicht der laufende.
- **Job-Log-Puffer** ([lib/job-log-buffer.js](../lib/job-log-buffer.js)): `createJob` öffnet ihn, `completeJob`/`failJob`/`cancelJob` räumen ihn. Log-Zeilen mit der jobId eines beendeten Jobs (Fire-and-forget-Nachlauf mit geerbtem ALS-Context) werden verworfen; offene Puffer sind gedeckelt.

## Frontend-Integration

**Polling** mit `startPoll(ctx, config)` aus [public/js/cards/job-helpers.js](../public/js/cards/job-helpers.js):

```js
startPoll(this, {
  timerProp: '_myPollTimer',
  jobId,
  progressProp: 'myProgress',
  lsKey: 'myJob:' + bookId,            // optional: localStorage cleanup bei terminal
  onProgress: (job) => { /* statusText, tokens */ },
  onDone:     (job) => { /* job.result */ },
  onError:    (job) => { /* job.error, job.errorParams */ },
  onNotFound: ()    => { /* 404/403 → job lost or book access revoked */ },
});
```

**Lesezugriff `GET /jobs/:id`** ([shared/router.js](../routes/jobs/shared/router.js)): nur der Starter (`job.userEmail`) sieht seinen Job, fremde Jobs antworten wie unbekannte (`404 JOB_NOT_FOUND`) — Status und `result` tragen Buchinhalte. Hat der Job ein Buch (`job.bookId`), prüft die Route zusätzlich über `guardBook(…, 'viewer')`, ob der Zugriff seit dem Start entzogen wurde (`403 NO_BOOK_ACCESS`); Jobs ohne Buch (Import vor der Buchanlage, Autorenprofil, Quellen-Index) brauchen nur die E-Mail. `startPoll` behandelt 403 wie 404: Poll stoppt, `onNotFound`.

**Push-Kanal (SSE):** der Job-Kanal des gemeinsamen Event-Streams `GET /events/stream` ([routes/events/stream.js](../routes/events/stream.js), Kanal [shared/stream.js](../routes/jobs/shared/stream.js)`#attachJobChannel`; der zweite Kanal ist das Buch-Abo der Collab-Schicht, siehe [clients.md](clients.md)) pusht die Jobs, die der Session-User sehen darf (`isJobVisibleTo`: eigene plus die Buch-System-Jobs `embed-index`/`chat-embed-index` seiner Bücher, dort `canCancel: false`; dieselbe Regel gilt für `/jobs/queue`) — Event `job` (Snapshot wie `/jobs/:id`, **ohne** `result`) und `queue` (dieselbe Liste wie `/jobs/queue`, direkt nach dem Connect und nach jeder Änderung). Quelle ist der Bus in [shared/events.js](../routes/jobs/shared/events.js), gefeuert ausschliesslich aus dem Lifecycle (`enqueueJob`/Start, `updateJob`, `completeJob`, `failJob`, `cancelJob`) — ein Job-Modul, das den Job-Zustand an diesen Funktionen vorbei mutiert, erscheint nicht im Stream. Progress wird pro Verbindung gedrosselt (`FLUSH_MS`), Terminal-Status flusht sofort. Die Client-Form eines Jobs baut [shared/serialize.js](../routes/jobs/shared/serialize.js) für Poll- und Push-Pfad gemeinsam.

Client: [public/js/event-stream.js](../public/js/event-stream.js), eine EventSource pro Tab für beide Kanäle, gestartet von `_startJobQueuePoll`; ein Buchwechsel baut sie neu auf (Buch-Abo steckt in der URL), Job-Abonnenten holen dann wie nach jedem Reconnect nach. **Der Stream beschleunigt, er ersetzt das Polling nicht:** `startPoll` und der Queue-Footer pollen weiter, solange er nicht offen ist, und fahren bei offenem Stream nur einen Sicherheits-Tick (30 s). `startPoll` tickt einmal sofort (Job, der vor dem Abonnieren schon fertig war), übernimmt Progress direkt aus dem Snapshot und holt Terminal-Status samt `result` über einen normalen `/jobs/:id`-Tick; nach einem Reconnect bekommen Abonnenten `null` = nachholen. Session-Ablauf: 401 → EventSource `CLOSED` → Polling im Normaltakt trifft den 401 im zentralen fetch-Wrapper. Job-Poller gehen deshalb **immer** über `startPoll`, keine eigene `/jobs/:id`-Schleife. Einzige Ausnahme ist der Default-`lookupAi` im Synonym-Controller ([editor-synonyme/controller.js](../public/js/cards/editor-synonyme/controller.js)): er liegt im Mac-OTA-Bundle, darf `job-helpers.js` nicht importieren und wird in der SPA nicht gemountet. Native Clients brauchen ihn nicht — Polling bleibt vollwertig.

**Status-HTML** mit `runningJobStatus(translate, statusText, tokIn, tokOut, maxTokOut, progress, tps, statusParams)` — produziert `<span class="spinner">` + i18n-Label + Token-Info.

**Job-Feature-Karten**: `createCardJobFeature(cfg)` aus [public/js/cards/job-feature-card.js](../public/js/cards/job-feature-card.js) verdrahtet Start/Reconnect/Polling automatisch.

## Reconnect & Persistence-Lücke

Server-Restart verliert In-Memory-Jobs; die Queue kennt kein Wieder-Einreihen. Beim Stopp ([lib/shutdown.js](../lib/shutdown.js)) startet die Queue nichts mehr (`stopQueue`), laufende Jobs bekommen 15 s zum Fertigwerden und werden danach wie ein User-Abbruch über ihren AbortController beendet (`cancelled`, `job_runs` abgeschlossen); Wartende und Abgebrochene startet niemand neu, die übrigen `job_runs` räumt `cleanupStuckJobRuns` beim Boot auf. Mitigation:
- `localStorage` per Card hält `lsKey: jobId` während der Job läuft. Bei `onNotFound` (404/403) → cleanup. Nach dem Neuladen nimmt `_reconnectJob` wartende und laufende Jobs wieder auf; der Schlüssel fällt nur bei 403/404 oder beendetem Job, nicht bei Netzfehler oder 5xx.
- `checkPendingJobs()` (Root, [public/js/app/app-jobs-core.js](../public/js/app/app-jobs-core.js)) liest `/jobs/queue` beim Login und dispatched `job:reconnect` `{ type, jobId, job, extra? }` → Karten übernehmen Loading-State + starten Polling. Karten mit `jobRuns` ([state-modell.md](state-modell.md)) hängen sich beim Einblenden selbst an einen laufenden Job aus der Warteschlange.

## Events am `window`

| Event | Detail | Zweck |
|-------|--------|-------|
| `job:reconnect` | `{ type, jobId, job, extra? }` | Reconnect nach Login/Reload |
| `job:finished` | `{ type, jobId, job, dedupId, bookId }` | Idempotente Seitenbaum/History-Updates auch ohne Per-Card-Poller (Reload-Lücke). Konsumenten **müssen idempotent sein** — fired auch parallel zum onDone. |

## Status-Texte (i18n)

`statusText` ist immer i18n-Key (z.B. `'job.phase.aiReply'`). Dynamische Werte als `statusParams`-Objekt.

```js
updateJob(id, { statusText: 'job.phase.processingChapter', statusParams: { i: 3, n: 12 }, progress: 45 });
```

`updateJob` mit nur `statusText` setzt `statusParams=null` automatisch — Platzhalter aus älterer Phase wirken nicht nach.

## Fehler

```js
throw i18nError('error.OLLAMA_UNREACHABLE', { host, detail });
```

Frontend rendert `t(job.error, job.errorParams)`. Sentinel-Key `'job.cancelled'` für AbortError.

`statusParams`-Reset, `errorParams`-Forward und `cancelled`-Flag sind in [shared/jobs.js](../routes/jobs/shared/jobs.js) zentralisiert — keine Duplikation in Job-Modulen.

**Log:** `err.message` ist nur der i18n-Key. Geworfene Fehler loggt `failJob` zentral mit Params; eine Stelle, die einen i18nError **schluckt** (Soft-Fail mit Fallback, `settledAll`-`reason`), schreibt `${i18nErrText(e)}` statt `${e.message}` — sonst fehlen im Log genau die Angaben, die den Fehler eingrenzen (Kapitel, Token-Deckel, fehlende Feldliste). Nicht-i18n-Fehler kommen unverändert zurück; Werte > 200 Zeichen werden gekappt.

## Job-Typen (Inventar)

`check`, `batch-check`, `komplett-analyse`, `komplett-delta`, `review`, `chapter-review`, `book-chat`, `chat`, `synonym`, `finetune-export`, `pdf-export`, `kontinuitaet`. Label-Keys in `JOB_TYPE_LABELS` ([public/js/job-type-labels.js](../public/js/job-type-labels.js)) — eine Tabelle für Job-Statistik, Admin-Nutzung und «Eigener KI-Zugang».

`STATS_EXCLUDED_TYPES` listet Sub-Jobs der Komplettanalyse, die nicht in der Statistik erscheinen.

## Regeln für Job-Module (Volltext)

Volltext zu [routes/jobs/CLAUDE.md](../routes/jobs/CLAUDE.md): die Kurzregeln dort gelten immer; hier stehen die ausführlichen Fassungen.

### Neuen KI-Job anlegen: Prompt-Cache-Invalidierung, Typ-Label, Modellstufe

4. Prompt-Builder im passenden Submodul unter `public/js/prompts/` ergänzen (z.B. `prompts/komplett.js` für Pipeline-Prompts, `prompts/review.js` für Bewertungen) und in der Facade `public/js/prompts.js` re-exportieren — **Cache-Invalidierung passiert automatisch**: `configurePrompts()` hängt an `PROMPTS_VERSION` (Basis `'21'` in `prompts/core.js`) einen Content-Hash über alle gebauten Locale-Prompts (inkl. eingebettetem Komplett-Schema) + die cache-gateten Schemas (Lektorat/Review/Synonym/Komplett, in `prompts.js#_promptsContentHash`). Jede Wortlaut-, Schema- oder `prompt-config.json`-Änderung verschiebt den Hash → alte `chapter_review_cache`/`book_review_cache` (Buchbewertung), `chapter_macro_review_cache` (Kapitelbewertung), `synonym_cache`, `lektorat_cache` und der Konsolidierungs-Checkpoint der Komplettanalyse matchen nicht mehr. **Ausnahme Phase-1-Extraktion** (`chapter_extract_cache`/`book_extract_cache`, Phase-1-Checkpoint): sie hängt an der engeren `KOMPLETT_EXTRACT_VERSION` (Hash nur über die Extraktions-Prompts/-Schemas, `prompts.js#_komplettExtractHash`) — ein neuer Phase-1-Pass mit eigenem `SYSTEM_*`-Prompt oder Schema gehört dort hinein; Details [docs/komplett.md](komplett/single-multi.md#caching--resume). Den Basis-Prefix nur erhöhen, wenn ein **erzwungener** Flush ohne Inhaltsänderung nötig ist. Neue cache-gatete Schemas in `_promptsContentHash` aufnehmen.

### Job-Ergebnisse mit `updatedAt`-Staleness-Check

- **Job-Ergebnisse mit `updatedAt`-Staleness-Check** — Server-Jobs, deren Resultate auf einem Snapshot des Seitenstands operieren, liefern `updatedAt: pd.updated_at`. Zwei Guard-Modelle, je nach Persistenz des Resultats:
- **Transiente, positionsbasierte Resultate (Lektorat-Findings):** Der Client holt im `onDone` den **aktuellen Stempel selbst** (`contentRepo.loadPage(pageId, { fresh: true })`) und vergleicht ihn mit `r.updatedAt`. **Nicht gegen `currentPage.updated_at` vergleichen** — das ist eine browserlokale Kopie, die nur vorrückt, wenn `_refetchCurrentPage` lief; die dafür nötige Voraussetzung (5s-Collab-Poll, gegated auf einen 40s-Buch-Device-Ping) fehlt genau dann, wenn ein Zweitgerät (Mac-/Android-Client) offline schrieb und beim Reconnect nur pusht. Bei Mismatch wird **nicht pauschal verworfen, sondern refiltert**: frischen Stand über `_refetchCurrentPage` ziehen und die Findings mit `sortByPosition(base, fehler)` darauf ansetzen — die Funktion **ist** der Survivor-Filter (sie verwirft jedes Finding, dessen `original` per `findInHtml` im übergebenen HTML fehlt, und berechnet die Position daraus). Übrig bleibt die Teilmenge, deren Positionen auf den *aktuellen* Text zeigen; der User sieht, wie viele Befunde hinfällig wurden. **Verworfen wird nur**, wenn nichts überlebt oder die Verifikation nicht möglich war (offline/SW-Fehler → Fallback auf den lokalen Vergleich, kein ungeprüftes Weiterarbeiten auf dem Snapshot). Contract gegated durch [tests/unit/job-result-staleness.test.mjs](../tests/unit/job-result-staleness.test.mjs).
- **Persistierte, textbasierte Resultate (Abschnitts-Chat `vorschlaege.original`, in `chat_messages` gespeichert):** werden **nicht** im `onDone` verworfen (sie leben in der DB und würden bei Session-Reload wiederkehren). Guard liegt stattdessen am **Apply-Zeitpunkt** ([public/js/chat/page-chat-apply.js](../public/js/chat/page-chat-apply.js)#`_runChatReplacements`): frischer Reload → `countInHtml` (0 → `originalNotFound`, >1 → `originalAmbiguous`, kein Blind-Ersatz der falschen Fundstelle) → `replaceInHtml`-No-Op-Check (Block-Grenzen-Vorschlag → `crossesBlockBoundary` statt still-falscher Erfolg) → `savePage(..., expectedUpdatedAt)` (409 bei Fremd-Write dazwischen); der zweite Load in `_loadApplyAndSave` prüft die Mehrdeutigkeit erneut (`checkAmbiguous`). Beim Erzeugen markiert der Job nur, ob die Stelle im damaligen Text stand (`match`), verworfen wird nichts. Im Notebook-Edit-Modus wird nicht auf den Server geschrieben, sondern im Live-Editor ersetzt (`_applyTextReplacement`, gleiche Guards) — ein Server-Write überschriebe der nächste Autosave. Details: [docs/chats.md](chats/abschnitts-chat.md#abschnitts-chat).

### Typ-Label und Modellstufe (Schritte 8 und 9)

8. Typ-Label: neuen Job-Typ in `JOB_TYPE_LABELS` ([public/js/job-type-labels.js](../public/js/job-type-labels.js)) auf einen platzhalterfreien `job.label.xxx`-i18n-Key mappen (Key in **beiden** Locales anlegen) — die eine Tabelle beschriftet den Typ in der Job-Statistik («Meine Statistik», Kachel «KI-Jobs»), in der Admin-Nutzung und im Kostenblock «Eigener KI-Zugang»; ohne Eintrag steht dort die rohe Typ-ID. Keine eigene Key-Liste je Ansicht daneben (gegated: [job-type-labels.test.mjs](../tests/unit/job-type-labels.test.mjs)). Reiner Sub-Job eines Superjobs (wie die komplett-analyse-Sub-Typen) → zusätzlich in `STATS_EXCLUDED_TYPES` ([shared/jobs.js](../routes/jobs/shared/jobs.js)), damit er in der Job-Statistik nicht als eigene Zeile erscheint.
9. Modell-Klasse festlegen (siehe nächster Abschnitt). Chat-Job → Modellstufe: Zeile in `JOB_TIER_CATALOG` ([lib/ai/job-tiers.js](../lib/ai/job-tiers.js), Gruppe + Vorbelegung) — daraus entstehen Setting-Key und Admin-Zeile; die Queue bindet die Stufe beim Start, das Job-Modul nimmt für die cacheVersion `_modelName(effectiveProvider)` ([docs/ai-providers.md](ai-providers/instanzen-profile.md#modellstufen))

### Modell-Klasse: Details

- **«Kein `callAI`» heisst nicht «kein Eintrag»:** ohne Klasse fällt ein Job in den Chat-Zweig und protokolliert das Instanz-Modell, obwohl er es nie aufruft.
- **Modell zur Laufzeit nachziehen:** liest der Job seine Konfiguration erst beim Start (`embed.getConfig()`), ruft er danach `setJobModel(jobId, provider, model)` — vor `completeJob`, weil `endJobRun` das Ledger aus der `job_runs`-Zeile schreibt. Fällt ein hybrider Job ohne Backend auf rein lexikalisch zurück (Motiv-Scan, Beat-Anker), setzt er `NULL`.
- **Gemischter Job** (Embedding-Suche **und** Chat-Call im selben Lauf): Chat-Klasse — der Chat-Call kostet, die Tokens hängen am Chat-Modell.
- **Altläufe** einer neu eingeordneten Klasse per Daten-Migration korrigieren, nur Zeilen ohne Tokens (Muster [0366](../db/migrations/0366-no-chat-job-provider.js)).

**Why:** der Chat-Zweig ist der Default von `createJob` — ein Job, der ihn nicht braucht, muss das aktiv sagen, sonst zählt jeder seiner Läufe als Lauf des Instanz-Modells. Gegated: [tests/unit/job-model-class.test.js](../tests/unit/job-model-class.test.js) — jeder Typ aus `JOB_TYPE_LABELS` in genau einer Klasse, und Nicht-Chat-Klassen rufen kein `callAI`/`aiCall`.

### Abschnitte lesen

Ein KI-Pfad holt Abschnitte über **einen** Weg: `readSections(bookId, { pageIds | chapterId | all, userEmail, … })` aus [shared/section-reader.js](../routes/jobs/shared/section-reader.js) — Text mit Absätzen (`pageTextForAi`), Titel, Kapitelpfad, Stand; auf Wunsch die einzeilige Vergleichsform (`withCompare`) und das HTML. Buch-Jobs mit Single-/Multi-Pass lesen über `loadPageContents` (gleiche Textfunktion, dazu Vorfilter und Gruppen); für den Prompt formatiert [shared/book-text-format.js](../routes/jobs/shared/book-text-format.js). Fachlicher Kontext (Figuren, Ideen, Welt-Fakten, Bewertungen) kommt aus den eigenen Loadern der Jobs, nicht aus dem Leser. Kein `contentStore.loadPage` + eigene HTML→Text-Wandlung für Prompt-Text daneben. Ausgenommen sind Vergleichsformen gegen gespeicherte oder indizierte Stände (Offsets von `quote_passage` gegen den Suchindex, Beleg-Abgleich im Ideen-Chat).

### Two-Tier-Analyse

Jobs in `routes/jobs/` verwenden ein Single-Pass/Multi-Pass-Muster. Die Grenzen liefert `chunkLimitsFor(provider)` aus `routes/jobs/shared/loader.js` — `singlePass` und `perChunk` skalieren aus dem Input-Budget des gefragten Providers (70% / 35%), mit dessen Zeichen/Token-Rate. Ein Job, der den Text im Zusammenhang **beurteilt**, vergleicht nicht selbst mit `singlePass`, sondern fragt `fitsSinglePass` mit dem fertigen Prompt ([docs/ai-providers.md](ai-providers.md)).

### Finetune-Export

Ziel: Buch im Modell **internalisieren** (Stil, Welt, Figuren, Fakten, Plot) für ein **Leser-Modell** — das Buch spricht mit Lesern ([docs/finetuning.md](finetuning/leser-modell.md#leser-modell)); Werkstattwissen (Lektorat, Buch-Chat, Abschnitts-Gliederung) gehört nicht hinein. **Bewertungsfelder sind nie Inhalt:** `figure_scenes.kommentar`/`wertung` und `chapter_reviews` fliessen in keine Antwort und keinen Prompt — Inhalt kommt aus Ereignissen, Beschreibungen oder Buchtext, sonst entfällt die Aufgabe (Ausnahme: der ausdrücklich benannte Typ `editorFeedback`, Standard aus). Jede Quelle wird genutzt, aber **jede Frage braucht ihre eigene Antwort**: keine Kreuzprodukte (Figur × Ort × Ereignis), die alle mit derselben Karte antworten, Fragen zu einer Entität mit `unit` (`pushQA(id, q, a, { unit, sourceKey, voice })`). Grundfakten (Figur, Beziehung in beiden Richtungen, Ereignis-Facetten, Kapitelinhalt) entstehen als Faktenkarten mit Varianten in `samples/core-facts/` (`emitCard`), nicht als weitere Einzelfragen im Buchwissen. Erzählaufgaben nur mit Buchtext als Ziel, Orte in Fragen ohne geratene Präposition. Wiederholungen, Kritik-Filter, Antwortlängen, Absatz-Budget, Mischung nach Antwort-Tokens und den Train/Val-Split nach Einheiten regelt [finalize.js](../routes/jobs/finetune-export/finalize.js) zentral, nicht der Sampler; die Vorgaben dazu stehen im Trainingsprofil (`EXPORT_DEFAULTS` in [finetune-profiles.js](../public/js/book/finetune-profiles.js)) — Regeln und Begründung: [docs/finetuning.md](finetuning/qualitaet.md#qualität-des-sets). Code: [routes/jobs/finetune-export/](../routes/jobs/finetune-export/).

### Chat-Jobs je kind

Fünf unabhängige Chats — Übersicht + Vergleichstabelle in **[docs/chats.md](chats.md)**, Harte Regel „Chat-Spezifikation Pflicht" weiter oben. Alle fünf nutzen die Job-Queue und teilen `chat_sessions.kind` + `chat_messages` als Storage.

- **Abschnitts-Chat** (`/jobs/chat`, `kind='page'`): klassisch, neben dem Editor. Antwortformat enthält `vorschlaege` mit zeichengenauem `original` für Textersetzung (Apply-Zeit-Guard: Ambiguitäts-/Block-Grenzen-/No-Op-Check + `expectedUpdatedAt`-409, siehe Harte Regel „Job-Ergebnisse mit `updatedAt`-Staleness-Check").
- **Buch-Chat** (`/jobs/book-chat`, `kind='book'` mit `page_id IS NULL`, CHECK-Constraint erzwingt die Kombination): agentisch mit dem gemeinsamen Werkzeug-Katalog (Spalte `book`), keine Text-Vorschläge — einzig Ideen am Abschnitt oder Kapitel über das Werkzeug `propose_idee` (Handler geteilt mit Plot- und Ideen-Chat in `idee-create-proposal.js`; User erfasst einzeln). Werkzeuge: [docs/chat-tools.md](chat-tools.md), Regeln für neue: [chat-tools/CLAUDE.md](../routes/jobs/chat-tools/CLAUDE.md).
- **Recherche-Chat** (`/jobs/research-chat`, `kind='research'`, buchweit + pro User): agentisch mit Web-Suche (Suchweg aus `lib/websearch#webSearchStatus`: Claude über Anthropic oder SearXNG, andere Provider mit Tool-Calling über SearXNG), Panel in der Recherche-Karte. Lese-Werkzeuge aus dem gemeinsamen Katalog (Spalte `research`); schlägt `propose_research_item` vor (User bestätigt → `POST /research/chat-proposal`; mit `item_id` Änderungen an bestehenden Einträgen → `POST /research/chat-proposal/apply`), schreibt nie in den Buchtext. Details: [docs/recherche-chat.md](recherche-chat.md).
- **Plot-Chat** (`/jobs/plot-chat`, `kind='plot'`, buchweit + pro User): jeder Provider (agentisch mit Werkzeug-Protokoll, sonst klassischer JSON-Call mit denselben Vorschlags-Handlern; beide Pfade + Weiche aus `makeProposalChatJob` in `proposal-chat.js`, `plot-chat.js` liefert Kontext und Prompt-Bausteine), Panel in der Plot-Werkstatt. Lese-Werkzeuge aus dem gemeinsamen Katalog (Spalte `plot`) + `propose_*`-Werkzeuge, die nur sammeln; der User übernimmt jeden Vorschlag einzeln über die `/plot`-Routen, Prüfpunkte (`propose_idee` → `idee_create`, Handler geteilt mit dem Ideen-Chat in `idee-create-proposal.js`) über `POST /ideen`. Details: [docs/plot-chat.md](plot-chat.md).
- **Ideen-Chat** (`/jobs/ideen-chat`, `kind='ideen'`, buchweit + pro User): gleiche zwei Pfade wie der Plot-Chat (`makeProposalChatJob`, konfiguriert in `ideen-chat.js`), Panel im Ideen-Board. Lese-Werkzeuge aus dem gemeinsamen Katalog (Spalte `ideen`) + `propose_idee`/`propose_idee_link`; ein «erledigt» braucht einen Beleg, den der Handler gegen den Abschnittstext prüft (`lib/quote-verify.js`). Der User übernimmt jeden Vorschlag einzeln über die `/ideen`-Routen. Details: [docs/ideen-chat.md](ideen-chat.md).
