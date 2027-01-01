# KI-Provider

Code: [lib/ai.js](../lib/ai.js). Drei Provider, ein Vertrag.

## Provider-Auswahl

Admin setzt `ai.provider` global in `app_settings` (`claude` (Default) | `ollama` | `openai-compat`). Pro User zieht ein zugewiesenes **KI-Profil** (`app_users.ai_profile_id`) das vor — siehe „Per-User-Zuweisung" weiter unten und „KI-Profile" am Ende.

### Auflösungs-Reihenfolge

`lib/ai.js#resolveProvider({ userEmail })`:

1. Provider des **eigenen KI-Zugangs** des Kontos (`ai_profiles.owner_email`), solange `ai.user_api.enabled` an ist — siehe „Eigener KI-Zugang"
2. Provider des zugewiesenen KI-Profils (`app_users.ai_profile_id`; NULL = folgt global)
3. `app_settings.ai.provider`
4. Hardcoded `'claude'`

`userEmail` kommt aus dem ALS-Context (Job-Queue: `runWithContext({ user: job.userEmail, … })`) oder explizit (Routes/SSE via `req.session.email`). Job-Pfade resolven den Provider einmalig am Job-Start (siehe `effectiveProvider` in `routes/jobs/review.js`, `kapitel.js`, `lektorat.js`, `synonyme.js`, `komplett/`). In-Flight-Override-Wechsel ändert den laufenden Job nicht.

### Per-User-Zuweisung

- Zugewiesen wird ein **Profil**, nicht bloss ein Provider-Name: es trägt Modell, Host, Kontextfenster, Klasse und optional einen eigenen Schlüssel. Was das Profil offen lässt, kommt weiter aus `app_settings` (siehe „KI-Profile").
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
| `ai.ollama.chat_temperature` | 0.7 (nur Anzeige) | – | Chat-Temperatur, siehe „Chat-Temperatur“ |
| `ai.ollama.context_window` | 32 000 | – | Per-Provider-Override |
| `ai.ollama.max_tokens_out` | 16 000 | – | |
| `ai.ollama.think` | `false` | – | Reasoning an/aus (top-level `think`-Flag); aus spart Output-Token |
| `ai.ollama.timeout_ms` | 1 800 000 | – | Hard-Timeout pro Call (fetch + Stream); ohne ihn blockiert ein hängendes Ollama wegen des Mutex jeden wartenden Job |
| `ai.openai-compat.host` | `http://localhost:8080` | `OPENAI_COMPAT_HOST` | OpenAI-kompatibler `/v1/chat/completions`-Endpoint |
| `ai.openai-compat.model` | `llama3.2` | `OPENAI_COMPAT_MODEL` | |
| `ai.openai-compat.api_key` | – | `OPENAI_COMPAT_API_KEY` | Optionaler Bearer-Token (encrypted); leer = kein `Authorization`-Header |
| `ai.openai-compat.temperature` | 0.7 | `OPENAI_COMPAT_TEMPERATURE` | Default `0.1` für Lock-Logik |
| `ai.openai-compat.chat_temperature` | 0.7 (nur Anzeige) | – | Chat-Temperatur, siehe „Chat-Temperatur“ |
| `ai.openai-compat.context_window` | 32 000 | – | |
| `ai.openai-compat.max_tokens_out` | 16 000 | – | |
| `ai.openai-compat.think` | `false` | – | Reasoning an/aus; aus sendet `chat_template_kwargs.enable_thinking=false`, an sendet nichts (Modell-Default; nötig für echtes OpenAI) und schaltet aufs Thinking-Sampling (siehe „Reasoning/Thinking") |
| `ai.openai-compat.think_temperature` | 0.6 | – | Temperatur bei `think=true`; ersetzt dann `temperature` und `ai.openai-compat.chat_temperature` |
| `ai.openai-compat.think_budget` | 8192 | – | Denk-Reserve: bei `think=true` auf jeden Call mit eigenem Output-Deckel addiert (gedeckelt durch `max_tokens_out`) |
| `ai.openai-compat.reasoning_budget` | 0 | – | Denkbudget pro Aufruf für Jobs der Stufe «stark» bei `think=true` (`reasoning_budget_tokens` + `enable_thinking`); 0 = Alias-/Server-Default (siehe „Reasoning/Thinking“) |
| `ai.openai-compat.cloud` | `false` | – | Provider-Klasse (siehe unten): `true` = gehostetes Frontier-Modell (z.B. Kimi/Moonshot, OpenAI) → volle Cloud-Prompts, Lektorat-Split, parallele Calls. Pro Profil überschreibbar |
| `ai.openai-compat.tools` | `true` | – | Function-Calling verfügbar? `false` = agentischer Buch-Chat läuft für diesen Endpunkt klassisch (siehe „Tool-Use") |
| `ai.openai-compat.max_parallel` | 1 | – | Max. gleichzeitige Calls je Endpunkt; eigener Bucket pro KI-Profil |
| `ai.openai-compat.timeout_ms` | 600 000 | – | Hard-Timeout pro Call; ohne ihn hält ein stummer Endpunkt den Job-Slot unbegrenzt |
| `ai.openai-compat.retry_max` | 3 | – | Retry-Versuche bei 408/429/5xx mit Exponential-Backoff |
| `ai.openai-compat.<feld>.tier.<stufe>` | leer / 0 / `inherit` (Stufe «max»: `think=off`, `timeout_ms=3600000`) | – | Felder einer Modellstufe (`model`, `context_window`, `max_tokens_out`, `timeout_ms`, `think`, `think_budget`, `reasoning_budget`, `think_temperature`), siehe „Modellstufen“ |
| `ai.openai-compat.tier.job.<typ>` | Komplett-Familie `max`, sonst `strong` | – | Zuordnung Job → Stufe, siehe „Modellstufen“ |
| `ai.chars_per_token` | provider-default (3 Claude / 4 lokal) | – | Tokenizer-Heuristik (Boot-frozen). Gesetzt gilt der Wert fuer **alle** Provider — leer lassen, wenn Claude und ein lokales Modell nebeneinander laufen |

| Provider | Streaming | Tool-Use | Caching |
|----------|-----------|----------|---------|
| `claude` | SSE | Ja (`callAIWithTools`, native `tool_use`-Blöcke) | `cache_control: ephemeral`, optional `ttl: '1h'` |
| `ollama` | NDJSON | Nein | Nein |
| `openai-compat` | OpenAI-SSE | Ja (OpenAI-Function-Calling, Schalter `ai.openai-compat.tools`) | Nein |

### Tool-Use

**Tool-Use ist eine Fähigkeits-, keine Klassenfrage.** SSoT ist `providerSupportsTools(provider)`
([lib/ai/config.js](../lib/ai/config.js)) — dieselbe Funktion lesen der Dispatch in
`lib/ai/core.js` **und** die Pfadwahl des agentischen Buch-Chats
([book-chat.js](../routes/jobs/chat/book-chat.js)#`_bookChatUseAgent`). Zwei
verschiedene Fragen an diesen zwei Stellen heissen: der Job wählt den agentischen
Pfad, und der erste Call wirft «Tool-Use nicht unterstützt».

Der Loop selbst ([agentic-chat/](../routes/jobs/agentic-chat/)) spricht **eine**
Sprache: die kanonische Anthropic-Form (`tools[{name, description, input_schema}]`,
Content-Blöcke `tool_use`/`tool_result`). Jeder Provider übersetzt selbst und liefert
sein Ergebnis wieder in dieser Form (`toolUses` / `stopReason` / `rawContentBlocks`);
die Übersetzung für OpenAI-Function-Calling liegt in
[lib/ai/tool-translate.js](../lib/ai/tool-translate.js) (rein, getestet in
`tests/unit/ai-tool-translate.test.js`). Vier Eigenheiten des openai-compat-Pfads:

- **Kein `response_format`** im Tool-Modus — ein erzwungenes JSON-Objekt drängt das
  Modell in eine JSON-Antwort statt in einen Werkzeug-Aufruf. Die Struktur der
  Endantwort erzwingt dort das `final_answer`-Werkzeug.
- **`stopReason` folgt dem Inhalt, nicht `finish_reason`:** viele Endpunkte melden
  `stop`, obwohl `tool_calls` im Delta standen — nach `finish_reason` gerechnet
  bräche der Loop die Recherche nach Runde 1 ab.
- **Text-Rettung:** schreibt ein Modell den Aufruf als Text (`[TOOL_CALLS][{…}]`,
  Code-Fence-JSON), wird er zum Tool-Use umgedeutet, sofern der Name im angebotenen
  Satz steht. Ohne das wäre das JSON-Fragment die «Antwort» des Agenten.
- **`tool_call_id` verbatim zurück** (Mistral validiert auf 9 alphanumerische
  Zeichen); Ersatz-IDs entstehen nur, wenn der Endpunkt gar keine liefert.

Lehnt ein Endpunkt Werkzeuge ab (400/404/422 mit eindeutiger Tool-Ablehnung, erkannt in
`_isToolsUnsupportedDetail`), trägt der Fehler den Code `AI_TOOLS_UNSUPPORTED` — der
Buch-Chat fällt damit auf den klassischen Pfad zurück (`fallbackJob` in
`makeAgenticChatJob`) statt den Job zu verlieren. Ein Kontextlängen-Fehler zählt **nie**
als Tool-Ablehnung, auch wenn er «functions» erwähnt («… tokens in the messages and
functions»), und der Rückfall greift nur, solange im Lauf noch kein Call geantwortet hat —
mitten im Lauf wäre er ein stiller Neustart auf anderem Weg. Ollama hat noch keinen Pfad:
`/api/chat` kann `tools`, aber in eigenem Wire-Format.

Beide entfernten Provider (`claude`, `openai-compat`) haben Hard-Timeout und Retry-Ladder; Details unter „Timeout + Retry“.

Ollama läuft über einen globalen **Mutex** (`withOllamaLock`) — VRAM-Schutz, parallele Calls würden das Modell abschmieren lassen. OpenAI-kompatibel läuft über eine **Semaphore** (`withOpenAICompatLock`) mit konfigurierbarer Obergrenze `ai.openai-compat.max_parallel` (Default 1). Beide führen einen eigenen Bucket **je KI-Profil** (siehe unten) — verschiedene Endpunkte vertragen verschiedene Last. Jobs laufen weiter parallel; die KI-Calls am Server sind auf die Semaphore-Grenze gedrosselt (bzw. bei Ollama seriell).

### Reasoning/„Thinking" (nur lokale Provider)

Viele lokale Modelle (Qwen3, DeepSeek-R1-Distill, Magistral …) denken per Default. Geparst wird nur `message.content` bzw. `delta.content`; die Spur kommt getrennt als `thinking`/`reasoning_content` und gelangt nie in den JSON-Parser. `ai.ollama.think` / `ai.openai-compat.think` (Default `false`) schalten das Denken pro Provider ab; per-Call gelesen → Admin-Änderung greift ohne Server-Restart. Bei openai-compat schlägt die Modellstufe des Jobs den globalen Schalter (`ai.openai-compat.think.tier.<stufe>` = `on`/`off`, `inherit` folgt ihm) — so denkt die Komplettanalyse (Stufe «max», Default `off`) nicht, während Chats und Lektorat auf «stark» dem globalen Wert folgen. Ein Profil kann `think` überschreiben — bei LiteLLM-Aliassen mit eigenem Denk-Modell (z.B. `qwen3.8-27b-think`) gehört auch das Modell dazu, sonst schaltet `enable_thinking=false` das Denken des Alias stumm ab.

- **Ollama:** top-level `think: <bool>` im `/api/chat`-Body (nicht in `options` — dort wird es ignoriert).
- **OpenAI-kompatibel:** bei `false` reicht der Body `chat_template_kwargs: { enable_thinking: false }` an die Jinja-Chat-Vorlage durch (vLLM/SGLang/llama.cpp; Server ohne dieses Kwarg ignorieren es folgenlos). Bei `true` wird das Feld **nicht** gesendet, damit echtes OpenAI (lehnt unbekannte Felder ab) nutzbar bleibt — und zwar nur mit `think=true` ohne Denkbudget: ohne Thinking gehen ausserdem `repeat_penalty` mit, mit Budget `reasoning_budget_tokens` samt `chat_template_kwargs`.

Mit `ai.openai-compat.think = true` stellt [lib/ai/openai-compat.js](../lib/ai/openai-compat.js) vier Dinge um (SSoT der Werte: `openaiCompatSampling` / `openaiCompatThinkBudget` in [lib/ai/config.js](../lib/ai/config.js)):

- **Sampling:** `think_temperature` (0.6; je Stufe überschreibbar) + `top_p` 0.95, **kein** `repeat_penalty`. Denkende Modelle laufen bei niedriger Temperatur in Endlosschleifen der Denkspur — und der Sicherheitsabbruch zählt Reasoning bewusst nicht mit, eine solche Schleife liefe also bis `max_tokens`. Die Repeat-Penalty bestraft ausserdem wörtliche Wiederholung, die Lektorat-Befunde brauchen (`korrektur` wiederholt `original` fast ganz). Ohne Thinking bleiben Temperatur und Penalty wie konfiguriert, weil die Penalty dort die Schleifen der grammar-constrained Extraktion bricht. Nur OpenAI-Standardfelder: `top_k` lehnte echtes OpenAI mit 400 ab.
- **Denkbudget pro Aufruf:** aus der Modellstufe des Jobs (Bag `reasoningBudget` aus `ai.openai-compat.reasoning_budget.tier.<stufe>`), für «stark» aus `ai.openai-compat.reasoning_budget` (`openaiCompatReasoningBudget`). Das Lektorat nimmt es in seine Cache-Version (`:rb=<n>`, `applyLektoratAiOverrides` in [lektorat-split.js](../routes/jobs/lektorat-split.js)). Ist es > 0, schickt der Call `reasoning_budget_tokens` **und** `chat_template_kwargs.enable_thinking=true`. Beide, weil ein LiteLLM-Alias (z.B. `qwen3.8-27b-think`) sein eigenes extra_body trägt und das des Clients es ganz ersetzt — ohne `enable_thinking` dächte das Modell gar nicht. Die Denk-Reserve ist mindestens so gross wie das Budget, solange `max_tokens_out` Platz lässt; ein Deckel, der schon am Cap liegt (Lektorat), bleibt dort — die Denkspur begrenzt dann allein das Budget. **Why:** Qwen 27B schöpft jedes Budget aus; am Alias-Default 2000 brach es ein 7K-Lektorat-Stück mitten im Prüfen ab (fast nur «grammatik», viele falsche Regeln), 4000 lieferte Dialogformat-, Tempus- und Kollokationsbefunde bei ~1,25× Laufzeit, 8000 ~3×.
- **Denk-Reserve:** Reasoning zählt in `max_tokens`. Jobs mit eigenem kleinem Deckel (Chat-Titel 120, Quellen-PDF 1000, Synonyme 2000, Verify/Judge 4000 …) verlören die Antwort sonst an die Denkspur und endeten als `truncated`. Darum `min(Deckel + think_budget, max_tokens_out)` (`think_budget` je Stufe überschreibbar); ungedeckelte Calls bleiben beim Provider-Cap.
- **Fortschritt:** das erste Reasoning-Delta meldet `onProgress({ thinking: true })` — derselbe Weg wie Claudes Thinking-Block, `aiCall` rückt den Balken in der Denkphase zeitbasiert vor. Der agentische Loop zeigt die Denkphase als `job.phase.agentThinking` (Werkzeug-Runde) bzw. `job.phase.aiThinking` (Synthese) und nimmt sie mit dem ersten Output zurück. Die `note` (letzte Zeile der Denkspur, im Werkzeug-Modus zum Ende der Denkphase) zeigt er nicht — Statuszeile und Rundennotiz kommen aus dem Satz neben den Aufrufen ([chat-tools.md](chat-tools.md)).
- **Synthese-Turn:** `callAIWithTools(…, { forceTool: 'final_answer' })` geht als benanntes `tool_choice` raus, die Werkzeugliste bleibt unverändert (Präfix-Cache des Servers). Lehnt der Endpunkt die benannte Form ab (400/404/422 vor dem ersten Token), läuft derselbe Call mit `tool_choice: 'auto'`. Claude ignoriert `forceTool`.
- **Tool-Call-Deltas:** zugeordnet über `index`, sonst `id`; ohne beide eröffnet nur ein Delta mit `name` einen neuen Aufruf, eine reine `arguments`-Fortsetzung hängt am laufenden.
- **Denkspur im Werkzeug-Loop:** sie wird kanonischer `thinking`-Block in `rawContentBlocks`, und [lib/ai/tool-translate.js](../lib/ai/tool-translate.js) gibt sie in der Folgerunde als `reasoning_content` am assistant-Turn zurück. Die Qwen3-Vorlage rendert sie innerhalb des laufenden Turns; das Modell baut über die Werkzeug-Schritte auf seiner Überlegung auf, statt sie nach jedem Ergebnis neu herzuleiten.

Gegated: [tests/unit/ai-openai-compat-think.test.mjs](../tests/unit/ai-openai-compat-think.test.mjs).

## Token-Budgets

Boot-Konstanten in `lib/ai.js` lesen den **Claude-Globalwert** beim Modul-Load:
- `MODEL_CONTEXT = ai.claude.context_window`, bei 0 aus dem globalen Claude-Modell abgeleitet (`_claudeModelContext`: Opus 4.7+/Sonnet 5+/Fable 1M, ältere 200K). Pro Call rechnet `_resolveClaudeContextWindow` am **effektiven** Modell (Job-Override vor global).
- `MAX_TOKENS_OUT = ai.claude.max_tokens_out`, bei 0 aus dem Modell abgeleitet (`_claudeModelMaxOut`). Job-spezifische Overrides per `Math.min` gedeckelt.
- `CHARS_PER_TOKEN`: die **Anzeige**-Rate (`page_stats.tok`, `book_stats_history.tok`, `page_revisions.tok`, `/config` → Frontend, Live-Token-Zähler) — eine Zahl pro Instanz, weil `page_stats` buchweit persistiert wird und nicht pro User verschiedene Umfänge zeigen darf. Sie folgt dem **global** eingestellten Provider, bei Claude der Rate **seines Modells** (`instanceCharsPerToken` in [lib/ai/chars-per-token.js](../lib/ai/chars-per-token.js): Klassik `3`, Opus 4.7–4.9 `2.5`, 5er-Generation `2.1`, lokal `4`, Override via `ai.chars_per_token`). Wechselt das globale Modell die Rate, rechnet eine Daten-Migration die gespeicherten `tok` neu (Muster: [0374-tok-model-rate.js](../db/migrations/0374-tok-model-rate.js)) — die Migration liest dieselbe Regel, weil sie `lib/ai` nicht laden kann. Die **Budget**-Rechnung nimmt die Rate des gefragten Providers (siehe `getContextConfigFor` unten).

Abgeleitet:
- `INPUT_BUDGET_TOKENS = MODEL_CONTEXT − MAX_TOKENS_OUT − contextSafetyMargin(MODEL_CONTEXT)`.
- `INPUT_BUDGET_CHARS = INPUT_BUDGET_TOKENS × Rate des globalen Claude-Modells` — das Token-Budget ist Claudes, also auch die Rate (nicht die des globalen Providers). Einziger Konsument: der Deckel der Chat-Werkzeug-Antworten.

`contextSafetyMargin(ctx) = max(2000, round(ctx × 0.03))` — **proportional zum Fenster**, weil der Fehler der Char→Token-Heuristik mit der Prompt-Länge mitwächst: bei 72 000 geschätzten Input-Tokens deckt ein absoluter Puffer von 2000 keine 3 % Abweichung ab, während 5 % dort 3600 Tokens sind. Untergrenze 2000 für kleine Fenster (3 % von 8000 wären wirkungslos). Konkret: 200 000 → 6000, 90 000 → 2700, 32 000 → 2000, 1 000 000 (Komplett-Override) → 30 000.

Hard-Check beim Boot **pro Provider**: `max_tokens_out + contextSafetyMargin(context_window) < context_window`, sonst Crash (verhindert lokale-Provider-400-Fehler durch `max_tokens > num_ctx`). Derselbe Check läuft für jede Modellstufe von openai-compat (`ai.openai-compat.max_tokens_out.tier.<stufe>` gegen das Fenster der Stufe bzw. das globale); Claude-Stufen klemmen ihren Output aufs Modell-Limit und warnen bei zu kleinem Fenster — Validierung und Budget-Rechnung lesen dieselbe Funktion, sonst divergieren sie. Der Frontend-Spiegel der Ableitung (`adminSettingsBudget` in [public/js/admin/admin-settings.js](../public/js/admin/admin-settings.js)) rechnet mit derselben Formel.

**Messen statt raten:** `npm run calibrate:tokens -- --book <id>` ([scripts/calibrate-chars-per-token.js](../scripts/calibrate-chars-per-token.js)) misst die tatsächliche Rate deutschen Buchtexts gegen `/v1/messages/count_tokens` (kostenlos, kein Inferenz-Call) und vergleicht sie mit der Annahme aus `_claudeCharsPerToken` — dieselbe Funktion, aus der die Budgets fallen, keine Kopie. Gemessen wird die **Differenz** zweier Probenlängen, damit der konstante Request-Overhead herausfällt. Liegt die Annahme ÜBER dem gemessenen Wert, passt weniger Text ins Fenster als gerechnet → Kontext-Overflow mitten im Job (Exit-Code 1). Nach jedem Modellwechsel laufen lassen: der Tokenizer der modernen Generation (Opus 4.7+/Sonnet 5+/Fable) produziert ~1×–1.35× so viele Tokens wie der ältere.

**Per-Provider via `getContextConfigFor(provider)`** ([lib/ai.js:968](../lib/ai.js#L968)): liefert `{ contextWindow, maxTokensOut, charsPerToken, safetyMargin, inputBudgetTokens, inputBudgetChars }` aus `ai.<provider>.context_window` + `ai.<provider>.max_tokens_out`. Fallback-Defaults: Claude aus dem effektiven Modell (`_claudeModelContext`), `ollama=32000`, `openai-compat=32000` (`PROVIDER_CONTEXT_DEFAULTS`). `charsPerToken` kommt **pro Provider** (`claude=3` bzw. modell-abhängig 2.5 für Opus 4.7–4.9 und 2.1 für die 5er-Generation, lokal `4`) und nicht aus der globalen Boot-Konstante — im Mischbetrieb (KI-Profile) bekäme ein Claude-Call sonst die Rate eines lokalen Tokenizers und damit ein um ein Drittel zu grosses Zeichenbudget. Ein explizit gesetztes `ai.chars_per_token` übersteuert weiterhin alle Provider. Die Regel liegt einmal in [lib/ai/chars-per-token.js](../lib/ai/chars-per-token.js) (Server, tok-Migration; Browser-Spiegel für die Admin-Vorschau gegated durch [admin-chars-per-token-drift.test.mjs](../tests/unit/admin-chars-per-token-drift.test.mjs)). Neue Code-Pfade mit auflösbarem `userEmail` nutzen den Helper.

Job-Grenzen skalieren automatisch, immer pro Provider über `chunkLimitsFor(provider)` ([loader.js](../routes/jobs/shared/loader.js)) — es gibt keine Boot-Grenzen daneben:
- `singlePass = 0.7 × inputBudgetChars` — bis hier geht ein Text am Stück durch. Darüber entscheidet `fitsSinglePass` (selbe Datei) für die Jobs, die den Text im Zusammenhang beurteilen (Kontinuität, Erzählprofil, kapitelübergreifende Beziehungen, Buch- und Kapitelbewertung, Exposé): am Stück, solange der **fertige** Prompt in `inputBudget` passt, nur Cloud-Klasse. Jobs, die Einzelfunde sammeln, und die Extraktion der Komplettanalyse bleiben bei der Schwelle bzw. ihrem eigenen Cap. Gegated: [komplett-single-pass-budget.test.js](../tests/integration/komplett-single-pass-budget.test.js).
- `perChunk  = 0.35 × inputBudgetChars`
- `BOOK_CHAT_TOKEN_BUDGET` Default + Tool-Result-Caps + Classic-Buch-Chat-Text-Budget.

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

**TTL nach Leserzahl wählen.** Ein 1h-Write kostet 2× den Input-Preis, ein 5-min-Write 1.25×, ein Read 0.1× (Opus 5.5 und Sonnet 5.5: 0.05×). Der 1h-Block lohnt sich nur, wenn mehrere Calls ihn lesen (Komplettanalyse: viele Pässe über denselben Buchblock, danach Erzählprofil und Kontinuität, [docs/komplett.md](komplett.md#caching--resume)). Zählt auch, **wer** liest: ein Block, der denselben Text trägt, aber als 5-min-Block ohne `sharedPrefix` mit Schema geht, ist für den Cache ein anderer Präfix und schreibt das Ganze neu. Im Abschnitts-Chat gehen alle Blöcke mit 5 min, auch der Kapitel-Block: über Gespräche hinweg wurde er auf Prod so gut wie nie gelesen, Folgefragen kommen meist innerhalb weniger Minuten ([chats.md](chats.md#abschnitts-chat)).

**Werkzeug-Pfad (`callAIWithTools`, nur Claude):** trägt der vorderste System-Block die 1h-TTL, bekommt auch das letzte **eigene** Werkzeug einen 1h-Breakpoint ([claude.js](../lib/ai/claude.js)#`_claudeTools`, nie auf einem Server-Werkzeug). Die Werkzeugliste eines Chats ist buchübergreifend gleich, der System-Prompt nicht — eine neue Session zu einem anderen Buch liest so wenigstens die Werkzeuge. Der Breakpoint zählt gegen die vier; die Nachrichten bekommen den Rest (letzte Nachricht + `cacheBreakpoint`-Markierung). `role: 'system'`-Nachrichten (`tool_removal`) tragen nie einen Breakpoint.

**`callAIChat(messages, ...)`** — Multi-Turn-Variante mit Messages-Array.

**`callAIWithTools(messages, system, tools, ...)`** — Tool-Use für `claude` und `openai-compat`; wirft für Provider ohne Tool-Pfad mit `err.code = 'AI_TOOLS_UNSUPPORTED'` (Fallback-Signal, siehe oben). `messages` ist immer die kanonische Anthropic-Form. Caller verwaltet Loop: bei `stopReason === 'tool_use'` Tool-Results als `tool_result`-Blocks anhängen und neu callen.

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

## Retries (nur Claude)

Transiente Fehler retryen mit Exp-Backoff (1s/2s/4s + Jitter, max `ai.claude.retry_max` = 3):
- HTTP 429 (Rate-Limit) — respektiert `retry-after`-Header.
- HTTP 529 (Overloaded).
- HTTP 503 mit `error.type === 'overloaded_error'` (Body-Typ-Detection via `_isOverloadedBody`).
- Stream-Event `overloaded_error` — nur retry wenn noch kein Text emittiert (sonst Output-Duplikat).
- Verbindungsaufbau-Fehler beim `fetch` vor jeder Antwort (`UND_ERR_CONNECT_TIMEOUT`, `ECONNRESET`, `ECONNREFUSED`, DNS `ENOTFOUND`/`EAI_AGAIN` u. a.): `connectError` in [lib/ai/shared.js](../lib/ai/shared.js) markiert sie mit `code: 'AI_CONNECT_FAILED'`, und Claude ruft `withOverloadRetry` mit `retryConnect: true`.

Nicht-retryable über diese Leiter: alle anderen Status-Codes, Nicht-Netzwerk-Fehler und Abrisse mitten im Stream (`AI_STREAM_INTERRUPTED`). Auf Job-Ebene stuft `retryOnTransientAi` ([routes/jobs/shared/ai.js](../routes/jobs/shared/ai.js)) zusätzlich `AI_TIMEOUT`, `AI_CONNECT_FAILED`, `AI_STREAM_INTERRUPTED` und Netzwerk-Ursachen in der `cause`-Kette (`_connErrorCode` aus [lib/ai/shared.js](../lib/ai/shared.js)) als transient ein — ein einmaliger Job-Versuch mehr für Jobs, die es einsetzen (u. a. `page-summaries`, siehe [inhaltsangaben.md](inhaltsangaben.md)).

## Timeouts (Claude)

Hard-Timeout via `ai.claude.timeout_ms` (Default 600 000 ms = 10 min). `_combineSignals` merged User-Cancel und Timeout in einen AbortController. Marker `state.timedOut` unterscheidet Timeout (`code: 'AI_TIMEOUT'`) von User-Cancel (`AbortError`).

**Ein abgebrochener Call ist bezahlt und wird gebucht** ([lib/ai/partial-usage.js](../lib/ai/partial-usage.js)): endet ein Claude-Stream nach `message_start` mit einem Fehler (Timeout, Abbruch, Stream-Fehler), hängt am Fehler `aiUsage` — Input und Cache exakt, Output geschätzt (sichtbarer Text oder Generierungszeit × Modell-Rate, das Grössere), gestartete Websuchen. Wer `callAI*` direkt ruft, holt ihn mit `takeAiUsage(err)` bzw. `bookOnFailure` ab; `aiCall`, der agentische Loop, die klassischen Chat-Pfade, der Faktencheck und der Titel-Call tun das. Ein Call, der vor `message_start` endet, meldet keinen Verbrauch und bleibt ungebucht.

## Provider-Fehler: i18n-Key, Detail ins Log

Kein Provider wirft rohen Server-Text als `err.message` — `failJob` legt die Message als `job.error` ab, das Frontend rendert `t(job.error, errorParams)`. Alle Fehlerpfade laufen über `providerError(key, { provider, status, detail })` ([lib/ai/shared.js](../lib/ai/shared.js)): technische Meldung vollständig ins Log und in `err.detail`, gekürzt als `detail`-Param in die Meldung.

| Key | Wann |
|---|---|
| `job.error.aiHttpError` | Nicht-2xx-Antwort, die nicht transient ist (`{ provider, status, detail }`) |
| `job.error.aiStreamError` | Fehler-Event/-Chunk im Stream (`{"error":…}` bzw. Claude `type: error`) |
| `job.error.aiRequestFailed` | fetch scheitert ohne Antwort: bei Claude mit Verbindungs-Klasse zusätzlich `code: 'AI_CONNECT_FAILED'` (von `connectError` gesetzt, retrybar), sonst ohne `code`; openai-compat/ollama melden Verbindungs-Klasse beim fetch als `error.*_UNREACHABLE` |
| `job.error.aiStreamInterrupted` | Verbindung mitten in der Antwort abgerissen; `code: 'AI_STREAM_INTERRUPTED'`, transient für `retryOnTransientAi` |
| `job.error.aiOverloaded` | 429/529/5xx nach erschöpfter Retry-Leiter (`code: 'AI_OVERLOADED'`) |

**Kein `err.status` an HTTP-Fehlern:** [lib/notify.js](../lib/notify.js) unterdrückt die Admin-Mail für 4xx-`status`; ein falsch konfiguriertes Modell (Provider-404) soll aber gemeldet werden. Der HTTP-Status steht in `i18nParams.status`.

## Unvollständiger Stream = `truncated`

Endet ein Stream ohne Endmarke, riss die Verbindung ab — der Text ist ein Teilstück, das `jsonrepair` sonst still zu „gültigem" JSON flickt. Alle drei Provider melden das als `truncated: true` (+ `incomplete: true`), damit der Aufrufer am Pflicht-`truncated`-Check wirft:

- **Claude:** weder `stop_reason` im `message_delta` noch `message_stop` gesehen (`_makeUsageAcc().result()`).
- **Ollama:** NDJSON-Stream endet ohne `done: true`-Chunk.
- **openai-compat:** weder `finish_reason` noch `data: [DONE]`.

## Fremde Schrift in der Antwort (lokal)

Qwen-Modelle driften gelegentlich mitten in einer deutschen oder englischen Antwort ins Chinesische — valides JSON mit unbrauchbarem Inhalt, kein Parse-Fehler. [lib/ai/foreign-script.js](../lib/ai/foreign-script.js)#`withScriptGuard` sitzt in [lib/ai/core.js](../lib/ai/core.js) um jeden ollama- und openai-compat-Call (auch Werkzeug-Modus): enthält die Antwort (Text + Werkzeug-Argumente) mindestens zwei Zeichen einer Schrift (Han, Kana, Hangul, Kyrillisch, Arabisch, Hebräisch, Thai, Devanagari), die **im Prompt nicht vorkommt**, wird der Call einmal wiederholt — im selben Lock, Tokens beider Versuche addiert. Bleibt die Schrift, kommt die Antwort mit `foreignScript: [...]` zurück und eine Warnung steht im Log; abgebrochen wird nicht. **Why Prompt statt Buchsprache:** russische Namen in einem deutschen Roman oder ein japanisches Zitat im Recherche-Chat stehen schon im Input und lösen nichts aus, und die Provider-Schicht braucht keine Buch-Einstellung. Griechisch fehlt bewusst (µ, α in Fachtexten). Abgeschnittene Antworten (`truncated`) wiederholt der Wächter nicht — die wirft der Aufrufer ohnehin. Gegated: [ai-foreign-script.test.mjs](../tests/unit/ai-foreign-script.test.mjs).

## Connection-Fehler (lokal)

`_connErrorCode` erkennt `ECONNREFUSED`/`ENOTFOUND`/`EHOSTUNREACH`/`ETIMEDOUT`/`EAI_AGAIN`/`ECONNRESET`/`ENETUNREACH` + node-fetch-`fetch failed`. Wirft i18n-keyed `error.OLLAMA_UNREACHABLE`/`error.OPENAI_COMPAT_UNREACHABLE` mit `i18nParams: { host, detail }`.

## Preflight: Input-Deckel vor dem Absenden

`assertPromptFitsContext` ([lib/ai/shared.js](../lib/ai/shared.js)) prüft **vor** jedem Call, ob geschätzter Input + Output-Cap + Sicherheitspuffer ins Kontextfenster passen:

```
estTokIn = promptChars / charsPerToken            // estimatePromptTokens(), zählt Prompt UND System-Blöcke
budget   = contextWindow − maxTokensOut − safetyMargin   // maxTokensOut = Cap DIESES Calls
estTokIn > budget  →  throw 'job.error.aiContextOverflow'
```

Der Wurf trägt `i18nParams: { provider, tokIn, window, maxOut, budget }` — die Meldung nennt die Zahlen und die drei Knöpfe (weniger Text, `ai.<provider>.context_window` höher, `ai.<provider>.max_tokens_out` tiefer).

Drei Aufrufer, ein Helfer:
- [routes/jobs/shared/ai.js](../routes/jobs/shared/ai.js)#`aiCall` — der Chokepoint, durch den alle Job-Calls laufen.
- `_callOllama` / `_callOpenAICompat` — defensiv, weil `callAIChat` aus den Chat-Jobs direkt in die Provider geht.

**Warum vorab:** ohne den Guard beantwortet llama.cpp/vLLM einen zu grossen Prompt mit `OpenAI-kompatibel 400: <Server-Text>` (kein Hinweis auf die Ursache), und Ollama kürzt still, weil es `num_ctx` selbst deckelt — der Job liefert dann ein Ergebnis über weniger Buch, als er behauptet. **Gekürzt wird darum nie automatisch**; der Job scheitert mit Ansage. Ist `contextWindow` unkonfiguriert, greift der Guard nicht (nicht raten).

Der Preflight **ersetzt den `truncated`-Check nicht** (siehe [JSON-Pflicht](#json-pflicht)): der eine deckt „Input zu gross", der andere „Output abgeschnitten".

## Sicherheits-Abbruch (lokal)

Während Streaming: wenn `estimatedOut > MAX_OUTPUT_RATIO × estimatedIn` (= 4×) → Abbruch + `truncated=true`. Schützt gegen Wiederholungs-Schleifen lokaler Modelle.

## Token-Tracking

Rückgabe enthält:
- `tokensIn` — Input-Tokens (inklusive Cache-Read + Cache-Creation bei Claude).
- `tokensOut` — generierte Output-Tokens.
- `cacheReadIn`, `cacheCreationIn` — Claude: aus `cache_read_input_tokens`/`cache_creation_input_tokens`. openai-compat: `cacheReadIn` aus `usage.prompt_tokens_details.cached_tokens` (Prompt-Cache von llama.cpp/LocalAI, LiteLLM reicht ihn durch; auf `tokensIn` gedeckelt), `cacheCreationIn` 0 — der lokale Server schreibt ohne eigene Zählung. Ollama: beide 0. Nur Log und Statistik; `costUsd` bepreist ausschliesslich Claude. **Why:** auf Prod (LocalAI, Qwen 27B) kam ein gleicher 68K-Präfix in 0,4 s statt 57 s an — ohne die Zahl stand jeder lokale Call als «kein Cache» im Log.
- `truncated: bool` — `stop_reason === 'max_tokens'` **oder** Stream ohne Endmarke (siehe [Unvollständiger Stream](#unvollständiger-stream--truncated)).
- `stopReason` (+ `stopDetails` bei `refusal`) — Claude: roher `stop_reason`; `model` ist nach einem Refusal-Fallback das bedienende Modell.
- `genDurationMs` — Generation-Dauer ohne Setup-Zeit.

Lokale Provider: bei vollständigem Cache-Hit (`prompt_eval_count=0`) Fallback auf Char-Schätzung, damit Anzeige nicht 0 wird. Während Streaming KEIN Schätzwert für `tokIn` — sonst weicht Job-Status vom finalen `usage` ab.

## Kosten: Ledger und Anthropic-Abrechnung

Zwei Kostenquellen mit getrennten Aufgaben:

- **Ledger** (`ai_cost_ledger`, [db/cost-ledger.js](../db/cost-ledger.js)) — pro Call mit dem Tarif aus [lib/pricing.js](../lib/pricing.js) eingefrorene USD, mit User, Buch und Job-Typ. Grundlage für Budget-Gate, Pro-User-Auswertung und `/metrics`. Eine Preisänderung in `PRICING` wirkt nur auf künftige Calls. Job-Läufe ohne KI-Call (Wortschatz-Scan, Anker, Redundanz) bekommen eine Zeile ohne Provider/Modell (0 USD) — sie trägt «letzter Lauf» über die `job_runs`-Aufbewahrung hinaus, zählt aber in keiner Modell-Statistik mit.
  Admin-Usage → **Users** schlüsselt das Ledger pro User nach Job-Typ auf (Chat je Session-Art `page`/`book`/`research`, [db/admin-usage.js](../db/admin-usage.js)#`userJobBreakdown`, Route `GET /admin/usage/breakdown`), dazu eine Matrix User × die sechs teuersten Job-Typen. Calls ohne User laufen als eigene Zeile mit, damit die Summe der Aufschlüsselung der Ledger-Summe entspricht. Admin-Konten sind in allen Usage-Auswertungen nur mit `?includeAdmins=1` enthalten; das UI schickt den Parameter per Default (Schalter „Admins einbeziehen"), weil Admin-Calls genauso auf der Rechnung stehen.
- **Anthropic-Abrechnung** (`anthropic_cost_daily`, [lib/anthropic-billing.js](../lib/anthropic-billing.js)) — die tatsächlich abgerechneten Tageskosten aus der Cost-Report-API der Admin-API, je UTC-Tag × Modell/Token-Art/Workspace, ohne User-Bezug. Referenzwert, keine Zuordnung: Admin-Usage → **Abrechnung** stellt beides gegenüber. Weicht es ab, ist `PRICING` veraltet oder im Workspace läuft Fremdverbrauch.

Konfiguration: `ai.claude.admin_api_key` (Admin-Key `sk-ant-admin01-…`, ENV `ANTHROPIC_ADMIN_KEY`; ein normaler API-Key wird von der API abgewiesen) und `ai.claude.billing.workspace_id` (leer = ganze Organisation, `default` = Default-Workspace). Der Workspace-Filter greift beim Lesen — gespeichert werden alle Workspaces. Abruf täglich 05:15 per Cron (Korrekturwoche; bei leerer Tabelle 90 Tage Erstbefüllung) oder von Hand im Tab (31 Tage). Der Sync **ersetzt** den abgerufenen Tagesbereich, weil Anthropic jüngste Tage nachträglich korrigiert; leere Tage bekommen eine 0-Zeile, damit „abgerufen, nichts angefallen" von „nie abgerufen" unterscheidbar bleibt.

## Provider-Unterschiede in Prompts

`_isLocal`-Flag aus [public/js/prompts/state.js](../public/js/prompts/state.js) wird in `configurePrompts` gesetzt. Lokale Modelle bekommen abgespeckte Prompts (kein POV-/Tempus-Block, keine Figuren-Beziehungen, kein Nachbarseiten-Kontext) — sparen Tokens, weil lokale Kontextfenster meist 32-128K statt 200K sind.

Schemas werden per `_rebuildLektoratSchema()`/`_rebuildKomplettSchemas()` provider-spezifisch neu gebaut **vor** `configureLocales`.

### Zwei Instanzen, weil der Provider pro User auflöst

`_isLocal` ist ein **Modul-Flag**, die Provider-Auflösung aber **pro User** (`resolveProvider`, s.o.). [lib/prompts-loader.js](../lib/prompts-loader.js) hält darum zwei getrennte Modulgraphen — `cloud` (claude) und `local` (ollama, bzw. openai-compat je nach Klassen-Schalter) — und konfiguriert jeden **einmal**. `getPrompts(userEmail)` wählt die Instanz zum effektiven Provider; `getPromptsForProvider(provider)` für Aufrufer, die ihn schon aufgelöst haben (Chat-Titel-Job).

Ohne diese Trennung bekäme im Mischbetrieb jeder User die Prompts des jeweils anderen Providers: ein lokales Modell die Cloud-Felder, die das `_isLocal`-Gating bewusst weglässt, weil kleine Modelle sie halluzinieren (`machtverhaltnis`, `naehe`, `aeusseres`/`stimme`/`hintergrund`/`arc`) — und Claude die Slim-Variante **ohne** die `JSON_ONLY`-Pflichtanweisung, womit bei Claude-Modellen ohne Structured-Output-Support keine Schicht mehr reines JSON erzwingt.

**Nicht pro Call umkonfigurieren:** die Job-Queue läuft parallel, und Konsumenten halten die Namespace-Referenz über `await`-Grenzen hinweg (`const prompts = await getPrompts(u)` … später `prompts.SCHEMA_X`). Ein Flip zwischendurch zöge ihnen den Boden weg.

Die Isolation trägt der ESM-Resolve-Hook [lib/prompts-variant-hooks.mjs](../lib/prompts-variant-hooks.mjs): er zieht die Varianten-Query vom Eltern- auf jedes Kindmodul. **Ein blosser Query-Cache-Buster genügt nicht** — er dupliziert nur die Einstiegsdatei, die Dependencies (und damit `state.js` mit `_isLocal`) blieben geteilt. Fehlt `module.register` (Node < 20.6), fällt der Loader mit Warnung auf **eine** Instanz nach globalem Provider zurück. Gegated: die `Provider-Varianten`-Tests in [tests/unit/prompts.test.mjs](../tests/unit/prompts.test.mjs).

`PROMPTS_VERSION` unterscheidet sich zwischen den Instanzen (Content-Hash über die gebauten Prompts). Das ist korrekt und braucht **keinen** Bump des Basis-Prefix: alle provider-partitionierten Cache-Tabellen führen `provider` im PRIMARY KEY, und jeder `cacheVersion`-String enthält zusätzlich `_modelName(effectiveProvider)`.

### Provider-Klasse (`cloud` vs. `local`) und der Schalter `ai.openai-compat.cloud`

Die Klassen-Entscheidung ist SSoT in `providerClass(provider)` ([lib/ai/config.js](../lib/ai/config.js)): `claude` → `cloud`, `ollama` → `local`, `openai-compat` → per Default `local` (llama.cpp/vLLM & Co), mit Admin-Toggle `ai.openai-compat.cloud = true` → `cloud` (gehostete Frontier-APIs wie Kimi/Moonshot oder OpenAI über denselben Endpoint-Typ). Per-Call gelesen → greift ohne Server-Restart; beim Flip wechselt `PROMPTS_VERSION` mit der Variante, Caches invalidieren dadurch automatisch.

Konsumenten der Klasse (nicht des Provider-Namens):
- **Prompt-Variante** — `promptVariantFor` in [lib/prompts-loader.js](../lib/prompts-loader.js) (volle Cloud-Prompts inkl. `JSON_ONLY` vs. Slim-Prompts).
- **Lektorat-Kontext + Split** — `_isLocalProvider` in [routes/jobs/lektorat-page.js](../routes/jobs/lektorat-page.js): Klasse `cloud` lädt Nachbarseiten-Kontext (letzter Absatz der Vorseite, erster der Folgeseite — reiner Lesekontext, Findings daraus verwirft [lektorat-context.js](../routes/jobs/lektorat-context.js)#`dropNeighbourFindings`)/Figuren-Beziehungen/POV-Block wieder und lässt den fokussierten Objektiv/Stil-Split zu (sofern `ai.lektorat_split` aktiv).
- **Call-Serialisierung** — `settledAll` in [routes/jobs/shared/ai.js](../routes/jobs/shared/ai.js): Klasse `cloud` fährt parallel statt seriell; die Obergrenze bleibt die `max_parallel`-Semaphore.
- **Komplettanalyse-Strategie** — die Pipeline entscheidet durchgehend an der Klasse (`isCloudModel` in [job-komplett.js](../routes/jobs/komplett/job-komplett.js), `providerClass(effectiveProvider)` in den Phasen): kombinierter Extraktions-Pass statt Pass-A/B-Split, Single-Pass für Kontinuität und Erzählprofil, Completeness-Gap-Pässe, Coverage-Feedback + Self-Audit, Szenen-Backfill, Alias-Cluster, Entity-Reconcile-Judge, Soziogramm-Refine, Attribut-Check, Verify-Filter, Remap-Rescue und das Buchtext-Preprocessing.
- **Kontinuität + Erzählprofil auf allen drei Schichten** — `/config` (`komplett.continuity`/`narrativeProfile`, [routes/proxies.js](../routes/proxies.js)), Karten-Gate (`requiresCloudModel` in [feature-registry.js](../public/js/cards/feature-registry.js), gelesen aus `$store.config.effectiveProviderClass`) und Route-Guard (`400 CONTINUITY_PROVIDER_UNSUPPORTED` / `NARRATIVE_PROFILE_PROVIDER_UNSUPPORTED` in [routes/jobs/komplett/index.js](../routes/jobs/komplett/index.js)) stellen **dieselbe** Frage. Weichen sie auseinander, ist die Karte sichtbar und der Knopf antwortet 400.
- **Klasse am effektiven Provider, nicht am globalen.** Die beiden Job-seitigen Gates (`settledAll`, `_isLocalProvider`) lösen über `effectiveProviderClass()` auf. An `ai.provider` gelesen führe der Mischbetrieb sonst genau in die Irre, für die es die Zwei-Instanzen-Prompt-Schicht überhaupt gibt: ein Claude-User liefe seriell, weil global Ollama eingestellt ist, und ein Ollama-User parallel in den VRAM-Überlauf.

Bewusst **nicht** klassen-, sondern provider-gegatet (`=== 'claude'`): Prompt-Caching (`cache_control`) inklusive Warmup-Reihenfolge, Tiered Routing (`extractTier` — Claude-Modellnamen + `effort`), `ai.claude.phase1_concurrency` und die aus dem Claude-Fenster abgeleitete Chunk-Obergrenze. Ein openai-compat-Frontier-Modell bekommt mit dem Schalter also die volle Prompt- und Strategie-Behandlung, aber keine Claude-API-Features. Recherche-Chat und Weltfakten-Faktencheck sind weder klassen- noch namens-gegatet, sondern am **Suchweg** ([lib/websearch/index.js](../lib/websearch/index.js)#`webSearchStatus`): Claude sucht über Anthropic oder SearXNG, jeder andere Provider mit Tool-Calling (`providerSupportsTools`) nur über SearXNG — Details [recherche-chat.md](recherche-chat.md#suchwege-und-verfügbarkeit).

### Per-Job-Konfiguration: der ALS-Bag `aiJob`

Job-Familien, die mit eigener Modell-/Fenster-Konfiguration laufen dürfen, setzen **einen** provider-skopierten Bag in den ALS-Context:

```js
bindJobOverride(provider, { model, contextWindow, maxTokensOut, timeoutMs, effort })
// openai-compat zusätzlich: { think, thinkBudget, reasoningBudget, thinkTemperature }
```

`bindJobOverride` ([lib/ai/config.js](../lib/ai/config.js)) **mischt** in den bestehenden Bag desselben Providers (ein Bag eines anderen Providers wird ersetzt). Die Modellstufe bindet die Queue beim Job-Start; Job-Module legen danach nur noch Effort oder Timeout dazu. Kein `setContext({ aiJob })` in Job-Modulen — das ersetzte die Stufe.

Gelesen wird er ausschliesslich über `jobOverride(provider, field)` ([lib/ai/config.js](../lib/ai/config.js)) — und **nur, wenn der anfragende Provider derselbe ist**. Ohne diese Grenze bekäme ein Call gegen einen anderen Provider fremde Modell-Parameter (dieselbe Falle, gegen die auch das Profil-Overlay abgesichert ist). Leerstring/0/null zählen als „nicht gesetzt" und fallen auf den globalen Wert zurück.

Präzedenz: **per-Call-Tier > Job-Bag > Profil > Instanz-Setting.**

| Setzer | Provider | Settings-Präfix |
|--------|----------|-----------------|
| `bindJobTier` ([shared/model-tier.js](../routes/jobs/shared/model-tier.js)), aufgerufen von der Queue beim Job-Start | `claude`, `openai-compat` | Modellstufe des Jobs: `model`, `contextWindow`, `maxTokensOut`, `timeoutMs`; openai-compat dazu `think`, `thinkBudget`, `reasoningBudget`, `thinkTemperature`, siehe unten |
| `_komplettAiOverrides` ([ai-overrides.js](../routes/jobs/komplett/ai-overrides.js)) | `claude`, `openai-compat` | Stufe sicherstellen (Prognose ausserhalb der Queue), dazu Claude: `ai.claude.effort.komplett` + `ai.claude.timeout_ms.komplett`; auf eigenem Stufen-Modell ohne Timeout mindestens 30 Min |
| `_applyBookChatAiOverrides` ([book-chat.js](../routes/jobs/chat/book-chat.js)) | `claude` | `ai.claude.effort.bookchat` (Modell, Fenster usw. aus der Stufe) |
| `applyLektoratAiOverrides` ([lektorat-split.js](../routes/jobs/lektorat-split.js)) | `claude`, `openai-compat` | openai-compat: Stufe sicherstellen, Denkbudget der Stufe als `:rb=<n>` in die Cache-Version. Claude: `ai.claude.effort.lektorat` (Default `medium`, nur wenn das Modell der Lektorat-Stufe adaptiv denkt; ohne Feld denkt Sonnet 5 auf `high` minutenlang stumm). Das effektive Modell fliesst in die Lektorat-cacheVersion und in `page_checks.model` |
| `applyTierAiOverrides` ([shared/model-tier.js](../routes/jobs/shared/model-tier.js)) | `claude`, `openai-compat` | Stufe sicherstellen (idempotent zur Queue) + optionale Bag-Felder (`extra`), Rückgabe = laufendes Modell |
| `applySynonymAiOverrides` ([synonyme.js](../routes/jobs/synonyme.js)) | `claude` | `ai.claude.effort.synonym` (Default `low`, nur wenn das Modell der Synonym-Stufe adaptiv denkt). Modell + Effort fliessen in die Synonym-cacheVersion |
| `applyReviewAiOverrides` → `applyEffortSetting` ([shared/model.js](../routes/jobs/shared/model.js)) | `claude` | `ai.claude.effort.review` (Default `high`, nur wenn das Modell adaptiv denkt) für Buch- und Kapitelbewertung. Ohne Feld gälte der Modell-Default, und der wechselt mit dem Modell (Opus 5.5: `medium`). Der Effort fliesst in die Review-cacheVersion |
| `applyEffortSetting` in [rueckblick.js](../routes/jobs/rueckblick.js) | `claude` | `ai.claude.effort.rueckblick` (Default `medium`, nur wenn das Modell der Stufe adaptiv denkt) für den Tagebuch-Rückblick — Verdichten braucht wenig Denk-Tiefe. Fliesst in die Rückblick-cacheVersion |
| `applyEffortSetting` in [plot.js](../routes/jobs/plot.js) | `claude` | `ai.claude.effort.plot` (Default `medium` = Modell-Default von Opus 5.5, nur wenn das Modell adaptiv denkt) für Plot-Konsistenzcheck und -Brainstorm. Explizit gesetzt, damit ein Modellwechsel die Denk-Tiefe nicht verschiebt |

Ollama hat bewusst keine Stufen: dort ist das Modell an das geladene Gewicht gebunden.

#### Modellstufen

Jeder Job läuft auf einer von vier Stufen — bei Claude und bei openai-compat, je mit eigener Zuordnung und eigener Konfiguration der Stufen (openai-compat siehe unten). Welcher Job auf welcher Stufe läuft, stellt der Admin pro Job ein (Admin → Einstellungen → Provider → Claude → «Zuordnung Job → Stufe», ein Schlüssel `ai.claude.tier.job.<typ>` je Job); die Liste der Jobs und ihre Vorbelegung steht **nur** in `JOB_TIER_CATALOG` ([lib/ai/job-tiers.js](../lib/ai/job-tiers.js)). Ein Job, der dort fehlt, läuft stark.

| Stufe | Konfiguration | Vorbelegt für |
|---|---|---|
| maximal | `ai.claude.{model,context_window,max_tokens_out,timeout_ms}.tier.max` (Modell leer) | keinen Job — für die teuersten Urteile (z.B. Fable), wenn der Admin sie umhängt |
| stark | `ai.claude.model` + globale `ai.claude.{context_window,max_tokens_out,timeout_ms}` | Lektorat, Komplettanalyse-Familie samt Extraktion (`komplett-extract`), Kontinuität und Nachprüfung, Erzählprofil, Faktencheck, Buch-/Kapitelbewertung, Exposé, Stil-/Autorenprofil, Titel-Varianten, Werkstätten, Abschnitts-, Ideen-, Plot- und Recherche-Chat — das Ergebnis ist ein Urteil oder kreativer Text, den der Autor direkt liest |
| standard | `….tier.standard` (Modell `claude-sonnet-5-5`) | Buch-Chat; `rueckblick`, `figur-alter`, `research-crosscheck`, `source-detect`, `struktur-check`, `book-map-label` — Zusammenfassen, Herausziehen, Abgleichen ohne literarisches Urteil; Chats: Wartezeit zählt, der User liest jede Antwort |
| leicht | `….tier.light` (Modell `claude-haiku-5-5`) | `synonym`, `geocode-resolve`, `stationen-vorschlag`, `schulweg-vorschlag`, `research-link`, `ideen-auto-check`, `finetune-export`, `figuren-naehe`, `source-pdf-draft`, `folder-import`, `chat-title`, `research-triage` — kurze mechanische Calls mit nachgelagerter Prüfung |

**Eine Stufe ohne Modell läuft wie «stark».** Fenster und Output-Cap einer Stufe ohne eigenen Wert kommen aus dem **Modell der Stufe** (`_claudeModelContext`/`_claudeModelMaxOut`), nicht aus den globalen Werten — die gehören zum starken Modell; der Output wird zusätzlich aufs Modell-Limit geklemmt. Timeout 0 = globaler `ai.claude.timeout_ms`. Bei eigenem Endpunkt (`usesOwnEndpoint`) greift keine Stufe; ein eigener Claude-Zugang tauscht nur den Key.

**Gebunden wird die Stufe zentral in der Queue** ([queue.js](../routes/jobs/shared/queue.js)#`_startJob` → `bindJobTier(job.type, job.provider)`), für jeden Job, bevor sein Modul läuft — kein Job-Modul kann die Zuordnung vergessen. `createJob` bucht dasselbe Modell in `job_runs.model` (`tierModel`). Job-Module mischen danach nur Effort/Timeout dazu (`bindJobOverride`), und `_modelName('claude')` liefert im Job das Stufen-Modell aus dem Bag — so trägt jede cacheVersion das laufende Modell, auch wenn der Admin einen Job umhängt. Ausserhalb der Queue (Prognose der Komplettanalyse, Eval-Skript) binden die Aufrufer die Stufe selbst (`_komplettAiOverrides(provider, jobType)`, `applyLektoratAiOverrides`).

**`research-triage` und `research-lookup` sind Stufen im Recherche-Chat, keine Job-Typen:** Einstufung der Frage und Antwort auf eine kleine Sachfrage ([recherche-chat.md](recherche-chat.md)); `research-lookup` ersetzt die Stufe des Jobs für diesen Lauf.

**Zwei weitere Einträge sind Einzel-Calls, keine Job-Typen:** `komplett-extract` (Extraktions-Calls der Komplettanalyse, [extract-plan.js](../routes/jobs/komplett/extract-plan.js)#`buildExtractTier`) und `chat-title` ([chat-title.js](../routes/jobs/chat-title.js)). Ihr Modell geht als Per-Call-Tier an `callAI`, damit der Rest des Jobs auf seinem Modell bleibt; Fenster und Output-Cap bleiben die des Jobs (der Output wird pro Call aufs Modell-Limit geklemmt). Die Extraktion setzt ihr Modell nur, wenn es vom Job-Modell abweicht — sonst bliebe die Phase-1-cacheVersion unverändert.

**openai-compat** (Admin → Provider → OpenAI-kompatibel → «Modellstufen»): dieselben vier Stufen, «stark» = die globalen `ai.openai-compat.*`-Werte. Jede andere Stufe trägt die Felder aus `OPENAI_COMPAT_TIER_FIELDS` ([lib/ai/job-tiers.js](../lib/ai/job-tiers.js)) als `ai.openai-compat.<feld>.tier.<stufe>`: `model`, `context_window`, `max_tokens_out`, `timeout_ms`, `think` (`inherit`/`on`/`off`), `think_budget` (Denk-Reserve), `reasoning_budget` (Denkbudget pro Aufruf), `think_temperature` — jedes Feld **einzeln** leer/0/`inherit` = globaler Wert, eine Stufe ohne Modell nutzt also das globale Modell mit eigenem Thinking. Ein lokales Modell denkt nicht über Effort, sondern über diese Felder; darum tragen sie die Stufe. Zuordnung `ai.openai-compat.tier.job.<typ>`, Vorbelegung `OPENAI_COMPAT_TIER_CATALOG`: Komplettanalyse-Familie auf «max» (deren Stufe ist vorbelegt mit `think=off` und `timeout_ms=3600000`, Begründung bei `openaiCompatDefaultTier`), alles andere «stark» — ohne Zutun verhält sich jeder Job wie ohne Stufen. Die zwei Einzel-Calls fehlen dort: ein Modellwechsel mitten im Job hiesse auf einem lokalen Server Gewichte tauschen; sie laufen auf der Stufe ihres Jobs. `_modelName('openai-compat')` liest das Stufen-Modell aus dem Bag (cacheVersion), der Boot-Check prüft je Stufe `max_tokens_out + Puffer < context_window`.

**KI-Profile mit eigenen Stufen** (nur openai-compat, Spalte `ai_profiles.tiers_json`, Feld `tiers` im Profil-Formular): je Stufe dieselben Felder. Aufgelöst in `_ocTierRaw` ([shared/model-tier.js](../routes/jobs/shared/model-tier.js)): Profil-Stufe vor Instanz-Stufe; **hat das Profil einen eigenen Host, gelten die Instanz-Stufen nicht** (ihre Modellnamen gehörten zu einem anderen Server), ein leeres Feld fällt dann auf die Profil-Basis. Die Zuordnung Job → Stufe bleibt instanzweit. Eigene Zugänge (`owner_email`) tragen keine Stufen. Wertebereich und Fenster je Stufe prüft [routes/admin-ai-profiles.js](../routes/admin-ai-profiles.js) beim Speichern. Gegated: [tests/unit/model-tier-openai-compat.test.mjs](../tests/unit/model-tier-openai-compat.test.mjs), Überführung der früheren Job-Overrides: Migration [0379](../db/migrations/0379-openai-compat-tiers.js).

Pflicht beim Anlegen eines neuen KI-Jobs: Zeile in `JOB_TIER_CATALOG` (Gruppe + Vorbelegung) und Label in `JOB_TYPE_LABELS`; das Admin-UI, die Registry und der openai-compat-Katalog ziehen daraus. Das Modell für die cacheVersion liefert `_modelName(effectiveProvider)` bzw. der Rückgabewert von `applyTierAiOverrides`.

### Timeout + Retry: geteilte Mechanik, provider-eigene Auslöser

`combineSignals` / `timeoutError` / `withOverloadRetry` / `parseRetryAfter` / `retryDelayMs` / `overloadError` liegen einmal in [lib/ai/shared.js](../lib/ai/shared.js) und werden von Claude **und** openai-compat benutzt (Ollama nutzt nur den Timeout). Der Timeout deckt fetch **und** jedes `reader.read()` im Stream und endet als `AI_TIMEOUT` mit i18n-Key `job.error.aiTimeout`. Ein Fehler-Chunk im Stream (`{"error":…}`) wirft `job.error.aiStreamError` mit der Server-Meldung als `detail`, statt still mit leerem Text zu enden (siehe [Provider-Fehler](#provider-fehler-i18n-key-detail-ins-log)). Provider-eigen bleibt nur, **welche** Antwort transient ist:

| Provider | Hard-Timeout | Retry-Versuche | transient |
|----------|--------------|----------------|-----------|
| `claude` | `ai.claude.timeout_ms` (600 000) | `ai.claude.retry_max` (3) | 429, 529, `overloaded_error` im Body, Verbindungsaufbau vor erster Antwort (`AI_CONNECT_FAILED`) |
| `openai-compat` | `ai.openai-compat.timeout_ms` (600 000) | `ai.openai-compat.retry_max` (3) | 408, 429, 500, 502, 503, 504 |
| `ollama` | `ai.ollama.timeout_ms` (1 800 000) | — (lokaler Mutex) | — |

Zwei Regeln gelten für beide: **wiederholt wird nur, was vor dem ersten Delta scheitert** (ein mitten im Stream abgerissener Call hat schon Text emittiert; den fängt `retryOnTransientAi` in [routes/jobs/shared/ai.js](../routes/jobs/shared/ai.js) auf Job-Ebene ab), und `state.timedOut` trennt Timeout von User-Abbruch — beides kommt sonst als `AbortError` an, und ein hängender Endpunkt verschwände als „vom User abgebrochen" statt als retrybares `AI_TIMEOUT`.

## KI-Profile: mehrere Modelle pro Provider, pro User zugewiesen

Die globalen `ai.<provider>.*`-Settings beschreiben **eine** Konfiguration je Provider. Ein Instanz-Betrieb braucht oft mehr: ein lokales llama.cpp **und** ein gehostetes Frontier-Modell laufen beide über `openai-compat`, mit verschiedenem Host, Key, Kontextfenster und verschiedener Klasse.

Dafür gibt es `ai_profiles` (Tabelle, Admin unter **Einstellungen → Provider → KI-Profile**, Routen `/admin/ai-profiles`). Ein Profil trägt einen Provider plus beliebig viele Parameter-Überschreibungen und wird im Benutzer-Tab einem User zugewiesen (`app_users.ai_profile_id`, `ON DELETE SET NULL`). **Es gibt keine zweite Zuweisungs-Achse daneben** — das Profil ersetzt den früheren `ai_provider_override`; Migration 271 überführt bestehende Overrides in gleichnamige Profile ohne eigene Parameter.

**NULL heisst global, nicht leer.** Jede Parameter-Spalte ist nullbar und fällt dann auf `ai.<provider>.<key>` zurück. Ein Profil trägt darum nur, was wirklich anders sein soll (oft nur `model`), und eine Änderung an der Instanz-Einstellung zieht weiterhin mit. Aufgelöst wird das an **einer** Stelle: `aiSetting(provider, key, { userEmail })` in [lib/ai/profile.js](../lib/ai/profile.js) — überall dort, wo früher `appSettings.get('ai.<provider>.<key>')` stand (Provider-Module, `getContextConfigFor`, `providerClass`, `_modelName`, die Semaphore). Der User kommt wie bei `resolveProvider` aus dem ALS-Context, sofern der Aufrufer ihn nicht mitgibt.

**Das Overlay greift nur beim eigenen Provider.** `aiSetting('ollama', 'model')` liefert für einen User mit openai-compat-Profil den globalen Ollama-Wert — sonst bekäme ein Call gegen einen anderen Provider die Parameter eines fremden Modells (etwa den Claude-Modellnamen als `model` an einen llama.cpp-Server).

Drei Folgen, die leicht übersehen werden:
- **Cache-Schlüssel.** `_modelName(provider)` ([routes/jobs/shared/model.js](../routes/jobs/shared/model.js)) geht in jeden `cacheVersion`-String und löst deshalb über das Profil auf. Der `provider`-Anteil im PRIMARY KEY der Cache-Tabellen unterscheidet zwei openai-compat-Profile ja nicht — ohne den Profil-Modellnamen träfen sie gegenseitig ihre Zeilen.
- **Semaphore je Endpunkt.** `withOpenAICompatLock` / `withOllamaLock` ([lib/ai/shared.js](../lib/ai/shared.js)) führen einen Bucket **pro Profil**. Ein gemeinsamer Zähler würde entweder den lokalen Server überfahren oder den gehosteten ausbremsen. Die Obergrenze liest `aiSettingByProfileKey` — gegen den Bucket, nicht gegen den ALS-Context: der Zähler wird beim Freiwerden eines Slots neu ausgewertet, und das passiert im Kontext eines fremden Calls.
- **Fenster-Validierung beim Speichern.** Der Boot-Check in [lib/ai/config.js](../lib/ai/config.js) prüft nur die globalen Keys. Ein Profil mit `max_tokens_out + Puffer >= context_window` würde das Input-Budget still auf den 2000-Token-Floor kollabieren lassen — deshalb scheitert es in [routes/admin-ai-profiles.js](../routes/admin-ai-profiles.js) beim Speichern mit `CONTEXT_WINDOW_TOO_SMALL`, und `getContextConfigFor` warnt zusätzlich im Log.

**Vorlagen beim Anlegen.** Das Formular bietet beim Anlegen (nicht beim Bearbeiten) erprobte Belegungen an — Liste an genau einem Ort: [public/js/admin/ai-profile-templates.js](../public/js/admin/ai-profile-templates.js) (`form` in der Form des Profil-Formulars, Label/Notiz als i18n-Key). Eine Vorlage ist ein Startpunkt, keine Verknüpfung: gespeichert wird das Formular. **Host und API-Key stehen nie in einer Vorlage** — sie gehören zur Installation und bleiben leer (= Instanz-Einstellung). Eine Vorlage kann auch Profil-Stufen belegen (`form.tiers`, Qwen: Thinking mit Denkbudget 4000 nur auf «standard», Basis ohne Thinking). Instanz-Einstellungen, die zur Vorlage gehören, aber kein Profilfeld sind (Qwen: Lektorat und Chats per Zuordnung Job → Stufe auf «standard», Timeout 30 Min), nennt die Notiz. Gegated: [tests/unit/ai-profile-templates.test.mjs](../tests/unit/ai-profile-templates.test.mjs), [tests/e2e-app/admin-ai-profile-template.spec.js](../tests/e2e-app/admin-ai-profile-template.spec.js).

Der API-Key liegt verschlüsselt (`enc:v1:`, [lib/crypto.js](../lib/crypto.js)) und verlässt den Server nie; die Admin-UI schickt beim Bearbeiten `__unchanged__`, wenn das Feld leer bleibt. `has_api_key` ist das einzige, was die Liste darüber verrät.

## Eigener KI-Zugang (Profil, Self-Service)

Ein Konto kann im Profil (**Profil → Reiter «KI-Zugang»**, `#profil/ai`) einen eigenen API-Zugang hinterlegen — **Claude** (nur der eigene Anthropic-Key; Modell, Tiers, Fenster und Effort kommen unverändert aus den Instanz-Einstellungen) oder **OpenAI-kompatibel** (Endpunkt + Modell, Key optional, Klassen-Schalter `cloud`). Ollama ist ausgenommen: ein lokaler Server ist aus Sicht der Instanz immer ein internes Ziel. Der Admin öffnet bzw. schliesst das Feature über `ai.user_api.enabled` (Einstellungen → Provider → KI-Profile, Default aus). Zu heisst: Reiter weg, gespeicherte Zugänge bleiben liegen, greifen aber nicht; Entfernen geht weiterhin.

Gespeichert wird der Zugang als **KI-Profil mit `owner_email`** (höchstens eins pro Konto, `ON DELETE CASCADE`). Damit gelten Cache-Trennung (`_modelName`), Semaphore-Bucket je Profil und Key-Auflösung (`aiApiKey`) ohne zweite Mechanik. Er steht in keiner Admin-Liste und ist nicht zuweisbar (`/admin/ai-profiles` und `PUT /admin/users/:email` behandeln ihn als nicht vorhanden); im Benutzer-Tab zeigt ein Hinweis „Eigener Zugang: <Provider>". Routen: `GET|PUT|DELETE /me/ai-access`, `GET /me/ai-access/usage` ([routes/me-ai-access.js](../routes/me-ai-access.js)); der Key geht nie zurück, nur `has_api_key`, und `__unchanged__` behält ihn — aber nur beim selben Provider.

Drei Invarianten, alle in [lib/ai/profile.js](../lib/ai/profile.js) bzw. [lib/ai/openai-compat.js](../lib/ai/openai-compat.js):
- **Kein Rückfall auf Host oder Key der Instanz.** `aiApiKey` liefert beim eigenen Zugang den eigenen Key oder `''`, nie `ai.<provider>.api_key`; `aiSetting(…, 'host')` erbt nie den Instanz-Host. **Why:** der Host kommt vom User — ein Rückfall schickte den Schlüssel des Betreibers an dessen Server bzw. den Key des Users ins interne Netz.
- **SSRF-Guard an zwei Stellen.** Beim Speichern `assertPublicUrl` (früh lesbar: `400 AI_ACCESS_HOST_BLOCKED`), bei jedem Call `safeFetch` mit `maxRedirects: 0` und ungelesenem Body (der Stream läuft wie gewohnt). Ein blockierter Host scheitert im Job als `error.AI_OWN_HOST_BLOCKED`.
- **Claude-Zugang tauscht nur den Key.** `aiSetting('claude', …)` liefert beim eigenen Zugang immer den Instanz-Wert (auch wenn die Zeile ein Modell trägt), `/me/ai-access` speichert für Claude weder Modell noch Fenster, und Job-Bag, Tier-Modell und Effort gelten wie ohne eigenen Zugang. **Why:** der User will die Konfiguration des Betreibers fahren, nur auf eigene Rechnung — dieselben Modellnamen gelten an derselben API.
- **Eigener Endpunkt: Instanz-Overrides gelten nicht.** `usesOwnEndpoint()` (eigener Zugang, Provider ≠ Claude) → `jobOverride` liefert nur `timeoutMs`, `_resolveClaudeModel`/`tierModel` ignorieren das Tier-Modell. Job-Modelle, Fenster und Effort beschreiben die Modelle der Instanz; an den Endpunkt des Users geschickt wären sie ein fremder Modellname.

Der eigene Zugang schlägt die Admin-Zuweisung. **Kosten:** das Ledger (`ai_cost_ledger`) bucht jeden Call mit `billed_to` = `instance` | `own`. Jobs übernehmen den Wert, den `job_runs.billed_to` beim Start festhält ([db/job-runs.js](../db/job-runs.js)#`startJobRun`, im ALS-Kontext des Jobs — ein Zugangswechsel mitten im Lauf ändert ihn nicht); Chat-Zeilen bestimmen ihn beim Buchen ([db/cost-ledger.js](../db/cost-ledger.js)#`billedTo`). `own` nur, wenn der Call über den Provider des eigenen Zugangs lief — Embeddings (`embed`) bleiben Instanz. Was die Kosten **der Instanz** meint, liest nur `instance`: Budget-Gate (`sumUsdSince`, auch nach dem Wechsel zurück), Anthropic-Abgleich (`claudeByDayModel`), `/metrics` und die Admin-Summen («Nutzung»: `usd` je User und gesamt, Aufschlüsselung je Job-Typ). Die eigenen Kosten stehen daneben als `ownUsd` (User-Liste, Kennzahl «Über eigene Schlüssel») und für den User im Profil unter dem Zugang (`GET /me/ai-access/usage`: laufender + voriger Monat je Funktion, Schätzung aus [lib/pricing.js](../lib/pricing.js)). Das harte Monatsbudget ([lib/budget.js](../lib/budget.js)#`enforceBudget`) blockt den eigenen Zugang nicht. Tests: [tests/unit/own-ai-access.test.js](../tests/unit/own-ai-access.test.js), [tests/unit/own-ai-access-billing.test.js](../tests/unit/own-ai-access-billing.test.js).

## Chat-Temperatur

`ai.ollama.chat_temperature` bzw. `ai.openai-compat.chat_temperature` (Admin → Provider-Panel, unter «Temperatur») überschreibt die Temperatur des Providers für Abschnitts- und Buch-Chat sowie den klassischen Weg von Plot- und Ideen-Chat ([lib/ai/config.js](../lib/ai/config.js)#`chatTemperature`). Wirksam nur mit gespeicherter DB-Zeile; der Registry-Default 0.7 ist Anzeige-Wert. Claude hat keinen solchen Key — Temperatur ist dort nicht einstellbar. Im Thinking-Modus von openai-compat gilt stattdessen `think_temperature`. Andere Job-Typen (Review, Lektorat, Komplett) bleiben deterministisch (Provider-Defaults: Ollama 0.2, openai-compat 0.1).
