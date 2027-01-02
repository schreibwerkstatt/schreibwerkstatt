# KI-Provider: Retries, Timeouts, Fehler, Deckel

Teil von [KI-Provider](../ai-providers.md).

## Retries (nur Claude)

Transiente Fehler retryen mit Exp-Backoff (1s/2s/4s + Jitter, max `ai.claude.retry_max` = 3):
- HTTP 429 (Rate-Limit) — respektiert `retry-after`-Header.
- HTTP 529 (Overloaded).
- HTTP 503 mit `error.type === 'overloaded_error'` (Body-Typ-Detection via `_isOverloadedBody`).
- Stream-Event `overloaded_error` — nur retry wenn noch kein Text emittiert (sonst Output-Duplikat).
- Verbindungsaufbau-Fehler beim `fetch` vor jeder Antwort (`UND_ERR_CONNECT_TIMEOUT`, `ECONNRESET`, `ECONNREFUSED`, DNS `ENOTFOUND`/`EAI_AGAIN` u. a.): `connectError` in [lib/ai/shared.js](../../lib/ai/shared.js) markiert sie mit `code: 'AI_CONNECT_FAILED'`, und Claude ruft `withOverloadRetry` mit `retryConnect: true`.

Nicht-retryable über diese Leiter: alle anderen Status-Codes, Nicht-Netzwerk-Fehler und Abrisse mitten im Stream (`AI_STREAM_INTERRUPTED`). Auf Job-Ebene stuft `retryOnTransientAi` ([routes/jobs/shared/ai.js](../../routes/jobs/shared/ai.js)) zusätzlich `AI_TIMEOUT`, `AI_CONNECT_FAILED`, `AI_STREAM_INTERRUPTED` und Netzwerk-Ursachen in der `cause`-Kette (`_connErrorCode` aus [lib/ai/shared.js](../../lib/ai/shared.js)) als transient ein — ein einmaliger Job-Versuch mehr für Jobs, die es einsetzen (u. a. `page-summaries`, siehe [inhaltsangaben.md](../inhaltsangaben.md)).

## Timeouts (Claude)

Hard-Timeout via `ai.claude.timeout_ms` (Default 600 000 ms = 10 min). `_combineSignals` merged User-Cancel und Timeout in einen AbortController. Marker `state.timedOut` unterscheidet Timeout (`code: 'AI_TIMEOUT'`) von User-Cancel (`AbortError`).

**Ein abgebrochener Call ist bezahlt und wird gebucht** ([lib/ai/partial-usage.js](../../lib/ai/partial-usage.js)): endet ein Claude-Stream nach `message_start` mit einem Fehler (Timeout, Abbruch, Stream-Fehler), hängt am Fehler `aiUsage` — Input und Cache exakt, Output geschätzt (sichtbarer Text oder Generierungszeit × Modell-Rate, das Grössere), gestartete Websuchen. Wer `callAI*` direkt ruft, holt ihn mit `takeAiUsage(err)` bzw. `bookOnFailure` ab; `aiCall`, der agentische Loop, die klassischen Chat-Pfade, der Faktencheck und der Titel-Call tun das. Ein Call, der vor `message_start` endet, meldet keinen Verbrauch und bleibt ungebucht.

## Provider-Fehler: i18n-Key, Detail ins Log

Kein Provider wirft rohen Server-Text als `err.message` — `failJob` legt die Message als `job.error` ab, das Frontend rendert `t(job.error, errorParams)`. Alle Fehlerpfade laufen über `providerError(key, { provider, status, detail })` ([lib/ai/shared.js](../../lib/ai/shared.js)): technische Meldung vollständig ins Log und in `err.detail`, gekürzt als `detail`-Param in die Meldung.

| Key | Wann |
|---|---|
| `job.error.aiHttpError` | Nicht-2xx-Antwort, die nicht transient ist (`{ provider, status, detail }`) |
| `job.error.aiStreamError` | Fehler-Event/-Chunk im Stream (`{"error":…}` bzw. Claude `type: error`) |
| `job.error.aiRequestFailed` | fetch scheitert ohne Antwort: bei Claude mit Verbindungs-Klasse zusätzlich `code: 'AI_CONNECT_FAILED'` (von `connectError` gesetzt, retrybar), sonst ohne `code`; openai-compat/ollama melden Verbindungs-Klasse beim fetch als `error.*_UNREACHABLE` |
| `job.error.aiStreamInterrupted` | Verbindung mitten in der Antwort abgerissen; `code: 'AI_STREAM_INTERRUPTED'`, transient für `retryOnTransientAi` |
| `job.error.aiOverloaded` | 429/529/5xx nach erschöpfter Retry-Leiter (`code: 'AI_OVERLOADED'`) |

**Kein `err.status` an HTTP-Fehlern:** [lib/notify.js](../../lib/notify.js) unterdrückt die Admin-Mail für 4xx-`status`; ein falsch konfiguriertes Modell (Provider-404) soll aber gemeldet werden. Der HTTP-Status steht in `i18nParams.status`.

## Unvollständiger Stream = `truncated`

Endet ein Stream ohne Endmarke, riss die Verbindung ab — der Text ist ein Teilstück, das `jsonrepair` sonst still zu „gültigem" JSON flickt. Alle drei Provider melden das als `truncated: true` (+ `incomplete: true`), damit der Aufrufer am Pflicht-`truncated`-Check wirft:

- **Claude:** weder `stop_reason` im `message_delta` noch `message_stop` gesehen (`_makeUsageAcc().result()`).
- **Ollama:** NDJSON-Stream endet ohne `done: true`-Chunk.
- **openai-compat:** weder `finish_reason` noch `data: [DONE]`.

## Fremde Schrift in der Antwort (lokal)

Qwen-Modelle driften gelegentlich mitten in einer deutschen oder englischen Antwort ins Chinesische — valides JSON mit unbrauchbarem Inhalt, kein Parse-Fehler. [lib/ai/foreign-script.js](../../lib/ai/foreign-script.js)#`withScriptGuard` sitzt in [lib/ai/core.js](../../lib/ai/core.js) um jeden ollama- und openai-compat-Call (auch Werkzeug-Modus): enthält die Antwort (Text + Werkzeug-Argumente) mindestens zwei Zeichen einer Schrift (Han, Kana, Hangul, Kyrillisch, Arabisch, Hebräisch, Thai, Devanagari), die **im Prompt nicht vorkommt**, wird der Call einmal wiederholt — im selben Lock, Tokens beider Versuche addiert. Bleibt die Schrift, kommt die Antwort mit `foreignScript: [...]` zurück und eine Warnung steht im Log; abgebrochen wird nicht. **Why Prompt statt Buchsprache:** russische Namen in einem deutschen Roman oder ein japanisches Zitat im Recherche-Chat stehen schon im Input und lösen nichts aus, und die Provider-Schicht braucht keine Buch-Einstellung. Griechisch fehlt bewusst (µ, α in Fachtexten). Abgeschnittene Antworten (`truncated`) wiederholt der Wächter nicht — die wirft der Aufrufer ohnehin. Gegated: [ai-foreign-script.test.mjs](../../tests/unit/ai-foreign-script.test.mjs).

## Connection-Fehler (lokal)

`_connErrorCode` erkennt `ECONNREFUSED`/`ENOTFOUND`/`EHOSTUNREACH`/`ETIMEDOUT`/`EAI_AGAIN`/`ECONNRESET`/`ENETUNREACH` + node-fetch-`fetch failed`. Wirft i18n-keyed `error.OLLAMA_UNREACHABLE`/`error.OPENAI_COMPAT_UNREACHABLE` mit `i18nParams: { host, detail }`.

## Preflight: Input-Deckel vor dem Absenden

`assertPromptFitsContext` ([lib/ai/shared.js](../../lib/ai/shared.js)) prüft **vor** jedem Call, ob geschätzter Input + Output-Cap + Sicherheitspuffer ins Kontextfenster passen:

```
estTokIn = promptChars / charsPerToken            // estimatePromptTokens(), zählt Prompt UND System-Blöcke
budget   = contextWindow − maxTokensOut − safetyMargin   // maxTokensOut = Cap DIESES Calls
estTokIn > budget  →  throw 'job.error.aiContextOverflow'
```

Der Wurf trägt `i18nParams: { provider, tokIn, window, maxOut, budget }` — die Meldung nennt die Zahlen und die drei Knöpfe (weniger Text, `ai.<provider>.context_window` höher, `ai.<provider>.max_tokens_out` tiefer).

Drei Aufrufer, ein Helfer:
- [routes/jobs/shared/ai.js](../../routes/jobs/shared/ai.js)#`aiCall` — der Chokepoint, durch den alle Job-Calls laufen.
- `_callOllama` / `_callOpenAICompat` — defensiv, weil `callAIChat` aus den Chat-Jobs direkt in die Provider geht.

**Warum vorab:** ohne den Guard beantwortet llama.cpp/vLLM einen zu grossen Prompt mit `OpenAI-kompatibel 400: <Server-Text>` (kein Hinweis auf die Ursache), und Ollama kürzt still, weil es `num_ctx` selbst deckelt — der Job liefert dann ein Ergebnis über weniger Buch, als er behauptet. **Gekürzt wird darum nie automatisch**; der Job scheitert mit Ansage. Ist `contextWindow` unkonfiguriert, greift der Guard nicht (nicht raten).

Der Preflight **ersetzt den `truncated`-Check nicht** (siehe [JSON-Pflicht](../ai-providers.md#json-pflicht)): der eine deckt „Input zu gross", der andere „Output abgeschnitten".

## Sicherheits-Abbruch (lokal)

Während Streaming: wenn `estimatedOut > MAX_OUTPUT_RATIO × estimatedIn` (= 4×) → Abbruch + `truncated=true`. Schützt gegen Wiederholungs-Schleifen lokaler Modelle.
