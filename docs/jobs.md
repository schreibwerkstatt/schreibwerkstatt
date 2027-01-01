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
