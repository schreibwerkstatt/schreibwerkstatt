# KI-Provider

Code: [lib/ai.js](../lib/ai.js). Drei Provider, ein Vertrag.

## Inhalt

Aufgeteilt nach Themen; nur die Datei öffnen, um die es geht.

- **[Tools, Denken, Token-Budgets, Kosten](ai-providers/budgets-kosten.md)** — Tool-Use · Reasoning/„Thinking" (nur lokale Provider) · Token-Budgets · Token-Tracking · Kosten: Ledger und Anthropic-Abrechnung
- **[Retries, Timeouts, Fehler, Deckel](ai-providers/fehler.md)** — Retries (nur Claude) · Timeouts (Claude) · Provider-Fehler: i18n-Key, Detail ins Log · Unvollständiger Stream = `truncated` · Fremde Schrift in der Antwort (lokal) · Connection-Fehler (lokal) · Preflight: Input-Deckel vor dem Absenden · Sicherheits-Abbruch (lokal)
- **[Provider-Klasse, Per-Job-Konfiguration, KI-Profile](ai-providers/instanzen-profile.md)** — Provider-Unterschiede in Prompts · KI-Profile: mehrere Modelle pro Provider, pro User zugewiesen · Eigener KI-Zugang (Profil, Self-Service) · Chat-Temperatur
- **[Regeln für lib/ai im Detail](ai-providers/modul-regeln.md)** — Regeln für `lib/ai/` im Detail

## Provider-Auswahl

Admin setzt `ai.provider` global in `app_settings` (`claude` (Default) | `ollama` | `openai-compat`). Pro User zieht ein zugewiesenes **KI-Profil** (`app_users.ai_profile_id`) das vor — siehe „Per-User-Zuweisung" weiter unten und „KI-Profile" am Ende.

### Auflösungs-Reihenfolge

`lib/ai.js#resolveProvider({ userEmail })`:

1. Provider des **eigenen KI-Zugangs** des Kontos (`ai_profiles.owner_email`), solange `ai.user_api.enabled` an ist — siehe [„Eigener KI-Zugang"](ai-providers/instanzen-profile.md#eigener-ki-zugang-profil-self-service)
2. Provider des zugewiesenen KI-Profils (`app_users.ai_profile_id`; NULL = folgt global)
3. `app_settings.ai.provider`
4. Hardcoded `'claude'`

`userEmail` kommt aus dem ALS-Context (Job-Queue: `runWithContext({ user: job.userEmail, … })`) oder explizit (Routes/SSE via `req.session.email`). Job-Pfade resolven den Provider einmalig am Job-Start (siehe `effectiveProvider` in `routes/jobs/review.js`, `kapitel.js`, `lektorat.js`, `synonyme.js`, `komplett/`). In-Flight-Override-Wechsel ändert den laufenden Job nicht.

### Per-User-Zuweisung

- Zugewiesen wird ein **Profil**, nicht bloss ein Provider-Name: es trägt Modell, Host, Kontextfenster, Klasse und optional einen eigenen Schlüssel. Was das Profil offen lässt, kommt weiter aus `app_settings` (siehe [„KI-Profile"](ai-providers/instanzen-profile.md#ki-profile-mehrere-modelle-pro-provider-pro-user-zugewiesen)).
- Admin weist es in der AdminUsersCard zu (Combobox `Global (…)` | Profilname · Provider). PUT `/admin/users/:email` mit `{ ai_profile_id: 7 | null }`; NULL/'' löst die Zuweisung.
- API-Guard: Profil, dessen effektive Konfiguration (Profil ODER global) keinen Host bzw. Schlüssel hat → `400 AI_PROVIDER_NOT_CONFIGURED`. Unbekannte ID → `404 AI_PROFILE_NOT_FOUND`.
- `GET /config` liefert den resolvten Provider read-only (`apiProvider`, `effectiveProvider`, `effectiveProviderClass`) plus die Modellnamen des effektiven Profils für die Frontend-Statuszeile.
- Self-Service gibt es nur als **eigenen KI-Zugang** mit eigenem Schlüssel (Admin-Freigabe `ai.user_api.enabled`); eine Admin-Zuweisung kann der User nicht ändern.

### Concurrency-Locks bleiben endpunkt-spezifisch

Locks serialisieren *pro Ziel-Endpunkt* (ein Bucket je KI-Profil, sonst der globale), nicht pro User. Ollama läuft über einen strikten Mutex (`withOllamaLock`) — VRAM verträgt keine Parallelität. OpenAI-kompatibel läuft über eine **Semaphore** (`withOpenAICompatLock`, `makeSemaphore` in [lib/ai/shared.js](../lib/ai/shared.js)) mit dynamisch gelesener Obergrenze `ai.openai-compat.max_parallel` (Default 1 = seriell wie Ollama, Admin-Setting, greift ohne Neustart). Höher setzen, wenn der lokale Server mehrere Slots verträgt (z.B. LocalAI); überzählige Calls warten in der Queue.

### Cache-Key-Erweiterung

`provider`-Spalte ist Pflicht-Teil des PRIMARY KEY in: `chapter_extract_cache`, `book_extract_cache`, `chapter_review_cache`, `book_review_cache`, `chapter_macro_review_cache`, `synonym_cache`, `lektorat_cache`. Ohne den Split würde Claude-Output an Ollama-User ausgeliefert. Migration 117 backfillt bestehende Eintraege mit dem zur Migrationszeit aktiven Globalwert.

Cache-Helpers (`db/schema.js`): `loadXxxCache(…, provider)` / `saveXxxCache(…, provider)`. Caller muessen den resolvten Provider durchreichen.

## Konfiguration: `app_settings` als SSoT

Alle KI-Konfig liegt in der `app_settings`-Tabelle. Admin-PUT via `/admin/settings`. `.env`-Vars sind nur **Boot-Spiegel**: beim ersten Start gespiegelt in `app_settings`, danach nie wieder gelesen (Mapping: [lib/app-settings.js:270-278](../lib/app-settings.js#L270-L278)). Änderungen am Setting per Admin-UI/PUT erfordern App-Restart (Werte werden beim Modul-Load gefrosted).

| Setting-Key | Default | Boot-Env | Bedeutung |
|-------------|---------|----------|-----------|
| `ai.provider` | `claude` | `API_PROVIDER` | Globaler Provider (`claude` \| `ollama` \| `openai-compat`) |
| `ai.claude.api_key` | – | `ANTHROPIC_API_KEY` | Pflicht bei Claude |
| `ai.claude.model` | `claude-sonnet-5-5` | `MODEL_NAME` | |
| `ai.claude.context_window` | 0 = aus Modell | `MODEL_CONTEXT` | Gesamtfenster (Input+Output); 0 → `_claudeModelContext` (moderne Generation 1M, ältere 200K) |
| `ai.claude.max_tokens_out` | 0 = aus Modell | `MODEL_TOKEN` | Output-Cap (`MAX_TOKENS_OUT`); 0 → `_claudeModelMaxOut` (128K bzw. 64K) |
| `ai.claude.retry_max` | 3 | – | Retry-Attempts bei 429/529 und Verbindungsaufbau-Fehlern vor der Antwort |
| `ai.claude.timeout_ms` | 600 000 | – | Hard-Timeout (10 min) |
| `ai.ollama.host` | `http://localhost:11434` | `OLLAMA_HOST` | |
| `ai.ollama.model` | `llama3.2` | `OLLAMA_MODEL` | |
| `ai.ollama.temperature` | 0.7 | `OLLAMA_TEMPERATURE` | Default `0.2` für Lock-Logik |
| `ai.ollama.chat_temperature` | 0.7 (nur Anzeige) | – | Chat-Temperatur, siehe [„Chat-Temperatur“](ai-providers/instanzen-profile.md#chat-temperatur) |
| `ai.ollama.context_window` | 32 000 | – | Per-Provider-Override |
| `ai.ollama.max_tokens_out` | 16 000 | – | |
| `ai.ollama.think` | `false` | – | Reasoning an/aus (top-level `think`-Flag); aus spart Output-Token |
| `ai.ollama.timeout_ms` | 1 800 000 | – | Hard-Timeout pro Call (fetch + Stream); ohne ihn blockiert ein hängendes Ollama wegen des Mutex jeden wartenden Job |
| `ai.openai-compat.host` | `http://localhost:8080` | `OPENAI_COMPAT_HOST` | OpenAI-kompatibler `/v1/chat/completions`-Endpoint |
| `ai.openai-compat.model` | `llama3.2` | `OPENAI_COMPAT_MODEL` | |
| `ai.openai-compat.api_key` | – | `OPENAI_COMPAT_API_KEY` | Optionaler Bearer-Token (encrypted); leer = kein `Authorization`-Header |
| `ai.openai-compat.temperature` | 0.7 | `OPENAI_COMPAT_TEMPERATURE` | Default `0.1` für Lock-Logik |
| `ai.openai-compat.chat_temperature` | 0.7 (nur Anzeige) | – | Chat-Temperatur, siehe [„Chat-Temperatur“](ai-providers/instanzen-profile.md#chat-temperatur) |
| `ai.openai-compat.context_window` | 32 000 | – | |
| `ai.openai-compat.max_tokens_out` | 16 000 | – | |
| `ai.openai-compat.think` | `false` | – | Reasoning an/aus; aus sendet `chat_template_kwargs.enable_thinking=false`, an sendet nichts (Modell-Default; nötig für echtes OpenAI) und schaltet aufs Thinking-Sampling (siehe „Reasoning/Thinking") |
| `ai.openai-compat.think_temperature` | 0.6 | – | Temperatur bei `think=true`; ersetzt dann `temperature` und `ai.openai-compat.chat_temperature` |
| `ai.openai-compat.think_budget` | 8192 | – | Denk-Reserve: bei `think=true` auf jeden Call mit eigenem Output-Deckel addiert (gedeckelt durch `max_tokens_out`) |
| `ai.openai-compat.reasoning_budget` | 0 | – | Denkbudget pro Aufruf für Jobs der Stufe «stark» bei `think=true` (`reasoning_budget_tokens` + `enable_thinking`); 0 = Alias-/Server-Default (siehe „Reasoning/Thinking“) |
| `ai.openai-compat.cloud` | `false` | – | Provider-Klasse (siehe [Instanzen und Profile](ai-providers/instanzen-profile.md)): `true` = gehostetes Frontier-Modell (z.B. Kimi/Moonshot, OpenAI) → volle Cloud-Prompts, Lektorat-Split, parallele Calls. Pro Profil überschreibbar |
| `ai.openai-compat.tools` | `true` | – | Function-Calling verfügbar? `false` = agentischer Buch-Chat läuft für diesen Endpunkt klassisch (siehe [„Tool-Use"](ai-providers/budgets-kosten.md#tool-use)) |
| `ai.openai-compat.max_parallel` | 1 | – | Max. gleichzeitige Calls je Endpunkt; eigener Bucket pro KI-Profil |
| `ai.openai-compat.timeout_ms` | 600 000 | – | Hard-Timeout pro Call; ohne ihn hält ein stummer Endpunkt den Job-Slot unbegrenzt |
| `ai.openai-compat.retry_max` | 3 | – | Retry-Versuche bei 408/429/5xx mit Exponential-Backoff |
| `ai.openai-compat.<feld>.tier.<stufe>` | leer / 0 / `inherit` (Stufe «max»: `think=off`, `timeout_ms=3600000`) | – | Felder einer Modellstufe (`model`, `context_window`, `max_tokens_out`, `timeout_ms`, `think`, `think_budget`, `reasoning_budget`, `think_temperature`), siehe [„Modellstufen“](ai-providers/instanzen-profile.md#modellstufen) |
| `ai.openai-compat.tier.job.<typ>` | Komplett-Familie `max`, sonst `strong` | – | Zuordnung Job → Stufe, siehe [„Modellstufen“](ai-providers/instanzen-profile.md#modellstufen) |
| `ai.chars_per_token` | provider-default (3 Claude / 4 lokal) | – | Tokenizer-Heuristik (Boot-frozen). Gesetzt gilt der Wert fuer **alle** Provider — leer lassen, wenn Claude und ein lokales Modell nebeneinander laufen |

| Provider | Streaming | Tool-Use | Caching |
|----------|-----------|----------|---------|
| `claude` | SSE | Ja (`callAIWithTools`, native `tool_use`-Blöcke) | `cache_control: ephemeral`, optional `ttl: '1h'` |
| `ollama` | NDJSON | Nein | Nein |
| `openai-compat` | OpenAI-SSE | Ja (OpenAI-Function-Calling, Schalter `ai.openai-compat.tools`) | Nein |

## API: callAI

```js
const { callAI } = require('../../lib/ai');

const { text, truncated, tokensIn, tokensOut, cacheReadIn, cacheCreationIn } = await callAI(
  userPrompt,
  systemPrompt,                          // String oder Array (s.u.)
  onProgress,                            // ({ chars, tokIn, delta }) => void
  maxTokensOverride,                     // optional, gedeckelt durch MODEL_TOKEN
  signal,                                // AbortController.signal
  provider,                              // optional, default API_PROVIDER
  jsonSchema,                            // optional: Grammar (lokal) bzw. Structured Outputs (Claude, s.u.)
);
```

**`systemPrompt` als Array** = mehrere Cache-Breakpoints (nur Claude):

```js
[{ text: bookText, ttl: '1h' }, { text: phaseSystem }]
// Claude: zwei cache_control-Blöcke (1h-Buch + 5min-Phase)
// Lokal:  zu einem String geflattet
```

Die TTLs müssen von vorne nach hinten **nicht steigen**: die API lehnt einen längeren TTL hinter einem kürzeren ab. Wer einen Block auf 5 min setzt, setzt darum alle dahinter mit.

**TTL nach Leserzahl wählen.** Ein 1h-Write kostet 2× den Input-Preis, ein 5-min-Write 1.25×, ein Read 0.1× (Opus 5.5 und Sonnet 5.5: 0.05×). Der 1h-Block lohnt sich nur, wenn mehrere Calls ihn lesen (Komplettanalyse: viele Pässe über denselben Buchblock, danach Erzählprofil und Kontinuität, [docs/komplett.md](komplett/single-multi.md#caching--resume)). Zählt auch, **wer** liest: ein Block, der denselben Text trägt, aber als 5-min-Block ohne `sharedPrefix` mit Schema geht, ist für den Cache ein anderer Präfix und schreibt das Ganze neu. Im Abschnitts-Chat gehen alle Blöcke mit 5 min, auch der Kapitel-Block: über Gespräche hinweg wurde er auf Prod so gut wie nie gelesen, Folgefragen kommen meist innerhalb weniger Minuten ([chats.md](chats/abschnitts-chat.md#abschnitts-chat)).

**Werkzeug-Pfad (`callAIWithTools`, nur Claude):** trägt der vorderste System-Block die 1h-TTL, bekommt auch das letzte **eigene** Werkzeug einen 1h-Breakpoint ([claude.js](../lib/ai/claude.js)#`_claudeTools`, nie auf einem Server-Werkzeug). Die Werkzeugliste eines Chats ist buchübergreifend gleich, der System-Prompt nicht — eine neue Session zu einem anderen Buch liest so wenigstens die Werkzeuge. Der Breakpoint zählt gegen die vier; die Nachrichten bekommen den Rest (letzte Nachricht + `cacheBreakpoint`-Markierung). `role: 'system'`-Nachrichten (`tool_removal`) tragen nie einen Breakpoint.

**`callAIChat(messages, ...)`** — Multi-Turn-Variante mit Messages-Array.

**`callAIWithTools(messages, system, tools, ...)`** — Tool-Use für `claude` und `openai-compat`; wirft für Provider ohne Tool-Pfad mit `err.code = 'AI_TOOLS_UNSUPPORTED'` (Fallback-Signal, siehe [Tool-Use](ai-providers/budgets-kosten.md#tool-use)). `messages` ist immer die kanonische Anthropic-Form. Caller verwaltet Loop: bei `stopReason === 'tool_use'` Tool-Results als `tool_result`-Blocks anhängen und neu callen.

## JSON-Pflicht

Jeder Systemprompt MUSS JSON-only erzwingen — `JSON_ONLY`-Konstante aus [public/js/prompts/state.js](../public/js/prompts/state.js).

Nach `callAI` ist Schema-Validierung Pflicht:

```js
const { text, truncated } = await callAI(...);
if (truncated) throw new Error('Output abgeschnitten — max_tokens erreicht.');
//                  ^^ IMMER vor parseJSON werfen, sonst liefert jsonrepair
//                     tolerant Partial-Daten (silent partial bug).

const parsed = parseJSON(text);
if (!parsed.fehler) throw new Error('Pflichtfeld `fehler` fehlt.');
```

`truncated`-Check zuerst, dann Parse, dann Pflichtfeld-Check. `aiCall` ([routes/jobs/shared/ai.js](../routes/jobs/shared/ai.js)) prüft zwischen Truncation und Parse zusätzlich `stopReason === 'refusal'` und wirft `job.error.aiRefusal` — eine Ablehnung liefert leeren oder abgebrochenen Text, der sonst als Parse-Fehler oder «Pflichtfeld fehlt» am Aufrufer ankäme. Ebenso `stopReason === 'schema_enforcement_failed'` (Opus/Sonnet 5.6: mit Structured Outputs kein schema-konformes Ergebnis) → `job.error.aiSchemaFailed`, weil `jsonrepair` aus dem Bruchstück sonst Teil-Daten machte. Die Extraktions-Pässe der Komplettanalyse senden kein Schema (geteilter Buchpräfix) und treffen den Fall nicht; ihre übrigen Schema-Calls brechen daran ab wie an jedem anderen harten KI-Fehler. Danach wirft ein leerer Text (auch bei `end_turn`) `job.error.aiEmpty` mit `stop` und `tokOut` statt eines Parse-Fehlers über 0 Zeichen; im Multi-Pass der Komplettanalyse ist das wie die Ablehnung ein nicht-fataler Chunk-Ausfall. Der Claude-Text-Pfad schickt dafür denselben Refusal-Fallback wie der Tool-Pfad ([chat-tools.md](chat-tools.md)); nach einem Modellwechsel mitten in der Antwort verwirft er den Text vor dem `fallback`-Block. Endet ein Text-Call anders als `end_turn` mit Text (und nicht durch `max_tokens`), loggt `_logUnusualStop` Grund, Textlänge und `stop_details`. Gegated: [tests/unit/claude-refusal.test.mjs](../tests/unit/claude-refusal.test.mjs) (jeder Fall für Text- und Werkzeug-Pfad).

## JSON-Parse-Fallback-Kette

`parseJSON(text)` in [lib/ai.js](../lib/ai.js):

1. Strip ```` ```json ```` -Fences, trim.
2. `JSON.parse()` direkt.
3. `extractBalancedJson()` — typ-sensitiver Stack, findet erstes balanciertes `{...}`.
4. `jsonrepair()` (toleranter Repairer).
5. `escapeUnescapedQuotes()` — escapet ASCII-`"` mitten in String-Werten (typisch: lokale Modelle vergessen Escape bei Anführungszeichen-Beispielen).
6. `jsonrepair(escaped)`.
7. Bei Fail: `_dumpParseFail` schreibt Rohtext in `ai_parse_fails/` (rotiert auf 50 Files) und loggt die Parser-Meldung; geworfen wird `job.error.parseFailed` (`code: 'AI_PARSE_FAILED'`, `i18nParams: { pos, len }`, Parser-Meldung + Ausschnitt in `err.detail`). Derselbe Key steht in der Notify-Skip-Liste (`mail.notify.skip_errors`, [lib/notify.js](../lib/notify.js)) — ein Parse-Fehler ist Modell-Drift, kein Crash für die Admin-Mail.

`parseJSONLenient(text, [stringFields])` — schluckt Parse-Fehler, extrahiert benannte String-Felder einzeln per Regex (akzeptiert ASCII + typografische + DE/CH/FR-Quotes). Für User-Prosa-Rettung statt Job-Fail.

## Grammar-Constrained Decoding (lokal)

Optionales 7. Argument `jsonSchema`:
- **OpenAI-kompatibel**: `response_format: { type: 'json_schema', json_schema: { strict: true, schema } }` → GBNF-Grammar erzwingt Schema-Konformität + korrekt escapete Strings.
- **Ollama**: `format: <schema>` mit demselben Effekt.
- **Claude**: Structured Outputs, mit Ausnahme für den 1h-Präfix — siehe nächster Abschnitt.

Fixt die "unescaped `"` im String"-Klasse von Bugs, die mistral-small3.2 ohne Schema produziert.

## Structured Outputs (Claude)

Bei einem Modell mit Structured-Output-Support (`_claudeSupportsStructuredOutputs` in [lib/ai/config.js](../lib/ai/config.js): Opus 4.7+/Sonnet 5/Fable/Haiku 4.5/Legacy-Opus 4.5/4.1 — **nicht** Sonnet 4.6/4.5) sendet `_callClaude` ([lib/ai/claude.js](../lib/ai/claude.js)) das `jsonSchema` als `output_config.format` (`type: 'json_schema'`), neben dem Effort im selben `output_config`-Objekt. Das garantiert schema-valides JSON (kein Prosa-Leak durch adaptive Thinking, kein `jsonrepair`-Partial). Lehnt die API das Format ab (400 mit Schema- oder Grammar-Hinweis → `AI_STRUCTURED_OUTPUT_UNSUPPORTED`), wiederholt `_callClaude` den Call **einmalig** ohne `output_config.format`, statt ihn non-retryable zu verwerfen.

Garantiert ist die Form, nicht der Feldinhalt: schliesst das Modell ein Textfeld mit «»» statt `"`, stehen JSON-Klammern und Modell-Kommentar im gespeicherten Text. Belegt nur bei Haiku in kurzen Prosa-Feldern; Inhaltsangaben und Finetune-Export schneiden den Rest über [lib/ai/schema-leak.js](../lib/ai/schema-leak.js) ab.

**Kein Schema, wenn der vorderste System-Block als geteilter 1h-Präfix markiert ist** (`{ sharedPrefix: true, ttl: '1h' }`, `_schemaOnlyInPrompt`). Das Schema bleibt dabei am Call — andere Provider brauchen es als Grammar, der Aufrufer für die Pflichtfeld-Prüfung —, nur Claude bekommt kein `output_config.format`. JSON erzwingen dort der Systemprompt (`JSON_ONLY` + Schema-Text) und der `truncated`-Check vor `parseJSON`. **Why:** Structured-Output-Schemas gehören zum Cache-Präfix. Lesen mehrere Pässe mit verschiedenen Schemas denselben 1h-Block (der Buchtext der Komplettanalyse), bricht jedes andere Schema den Cache, und jeder Pass schreibt den ganzen Block neu in den 1h-Cache (2× Input-Preis). Gemessen auf Prod: ~13 Buch-Writes pro Komplettanalyse-Lauf statt einem, rund 61 statt 18 USD pro Lauf. Die Regel hängt an der ausdrücklichen Markierung, nicht an der TTL: auch die `SYSTEM_*_BLOCKS` eines Buchs mit Autoren-Kontext beginnen mit einem 1h-Block (`_toCacheBlocks` in [public/js/prompts/core.js](../public/js/prompts/core.js)); ihre Calls (Lektorat, Review, Verify, F4-Urteil …) behalten Structured Outputs. Markiert sind nur der Buch- und der Kapiteltext-Block der Komplettanalyse. Gegated: [tests/unit/claude-shared-prefix-format.test.js](../tests/unit/claude-shared-prefix-format.test.js).

**Kein Schema, wenn es für die API zu gross ist:** Claude lehnt ein Schema ab rund 3000 Zeichen JSON ab («The compiled grammar is too large»), gleiche Teile zu teilen (`$defs`) hilft nicht. Gemessen am 28.12.2026 auf Opus 5.5: 2969 Zeichen angenommen, 3552 abgelehnt. Ein solcher Prompt markiert seinen vordersten System-Block mit `schemaInPrompt: true` (`_schemaInPrompt` in [public/js/prompts/core.js](../public/js/prompts/core.js); heute nur der Delta-Lauf der Komplettanalyse), sonst läuft jeder Call zuerst in die Ablehnung. Der Systemtext muss die Form dann vollständig beschreiben, der Aufrufer sie prüfen.

