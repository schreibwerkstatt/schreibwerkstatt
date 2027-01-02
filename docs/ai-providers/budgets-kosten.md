# KI-Provider: Tools, Denken, Token-Budgets, Kosten

Teil von [KI-Provider](../ai-providers.md).

## Tool-Use

**Tool-Use ist eine Fähigkeits-, keine Klassenfrage.** SSoT ist `providerSupportsTools(provider)`
([lib/ai/config.js](../../lib/ai/config.js)) — dieselbe Funktion lesen der Dispatch in
`lib/ai/core.js` **und** die Pfadwahl des agentischen Buch-Chats
([book-chat.js](../../routes/jobs/chat/book-chat.js)#`_bookChatUseAgent`). Zwei
verschiedene Fragen an diesen zwei Stellen heissen: der Job wählt den agentischen
Pfad, und der erste Call wirft «Tool-Use nicht unterstützt».

Der Loop selbst ([agentic-chat/](../../routes/jobs/agentic-chat)) spricht **eine**
Sprache: die kanonische Anthropic-Form (`tools[{name, description, input_schema}]`,
Content-Blöcke `tool_use`/`tool_result`). Jeder Provider übersetzt selbst und liefert
sein Ergebnis wieder in dieser Form (`toolUses` / `stopReason` / `rawContentBlocks`);
die Übersetzung für OpenAI-Function-Calling liegt in
[lib/ai/tool-translate.js](../../lib/ai/tool-translate.js) (rein, getestet in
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

Beide entfernten Provider (`claude`, `openai-compat`) haben Hard-Timeout und Retry-Ladder; Details unter [„Timeout + Retry“](instanzen-profile.md#timeout--retry-geteilte-mechanik-provider-eigene-auslöser).

Ollama läuft über einen globalen **Mutex** (`withOllamaLock`) — VRAM-Schutz, parallele Calls würden das Modell abschmieren lassen. OpenAI-kompatibel läuft über eine **Semaphore** (`withOpenAICompatLock`) mit konfigurierbarer Obergrenze `ai.openai-compat.max_parallel` (Default 1). Beide führen einen eigenen Bucket **je KI-Profil** ([KI-Profile](instanzen-profile.md)) — verschiedene Endpunkte vertragen verschiedene Last. Jobs laufen weiter parallel; die KI-Calls am Server sind auf die Semaphore-Grenze gedrosselt (bzw. bei Ollama seriell).

## Reasoning/„Thinking" (nur lokale Provider)

Viele lokale Modelle (Qwen3, DeepSeek-R1-Distill, Magistral …) denken per Default. Geparst wird nur `message.content` bzw. `delta.content`; die Spur kommt getrennt als `thinking`/`reasoning_content` und gelangt nie in den JSON-Parser. `ai.ollama.think` / `ai.openai-compat.think` (Default `false`) schalten das Denken pro Provider ab; per-Call gelesen → Admin-Änderung greift ohne Server-Restart. Bei openai-compat schlägt die Modellstufe des Jobs den globalen Schalter (`ai.openai-compat.think.tier.<stufe>` = `on`/`off`, `inherit` folgt ihm) — so denkt die Komplettanalyse (Stufe «max», Default `off`) nicht, während Chats und Lektorat auf «stark» dem globalen Wert folgen. Ein Profil kann `think` überschreiben — bei LiteLLM-Aliassen mit eigenem Denk-Modell (z.B. `qwen3.8-27b-think`) gehört auch das Modell dazu, sonst schaltet `enable_thinking=false` das Denken des Alias stumm ab.

- **Ollama:** top-level `think: <bool>` im `/api/chat`-Body (nicht in `options` — dort wird es ignoriert).
- **OpenAI-kompatibel:** bei `false` reicht der Body `chat_template_kwargs: { enable_thinking: false }` an die Jinja-Chat-Vorlage durch (vLLM/SGLang/llama.cpp; Server ohne dieses Kwarg ignorieren es folgenlos). Bei `true` wird das Feld **nicht** gesendet, damit echtes OpenAI (lehnt unbekannte Felder ab) nutzbar bleibt — und zwar nur mit `think=true` ohne Denkbudget: ohne Thinking gehen ausserdem `repeat_penalty` mit, mit Budget `reasoning_budget_tokens` samt `chat_template_kwargs`.

Mit `ai.openai-compat.think = true` stellt [lib/ai/openai-compat.js](../../lib/ai/openai-compat.js) vier Dinge um (SSoT der Werte: `openaiCompatSampling` / `openaiCompatThinkBudget` in [lib/ai/config.js](../../lib/ai/config.js)):

- **Sampling:** `think_temperature` (0.6; je Stufe überschreibbar) + `top_p` 0.95, **kein** `repeat_penalty`. Denkende Modelle laufen bei niedriger Temperatur in Endlosschleifen der Denkspur — und der Sicherheitsabbruch zählt Reasoning bewusst nicht mit, eine solche Schleife liefe also bis `max_tokens`. Die Repeat-Penalty bestraft ausserdem wörtliche Wiederholung, die Lektorat-Befunde brauchen (`korrektur` wiederholt `original` fast ganz). Ohne Thinking bleiben Temperatur und Penalty wie konfiguriert, weil die Penalty dort die Schleifen der grammar-constrained Extraktion bricht. Nur OpenAI-Standardfelder: `top_k` lehnte echtes OpenAI mit 400 ab.
- **Denkbudget pro Aufruf:** aus der Modellstufe des Jobs (Bag `reasoningBudget` aus `ai.openai-compat.reasoning_budget.tier.<stufe>`), für «stark» aus `ai.openai-compat.reasoning_budget` (`openaiCompatReasoningBudget`). Das Lektorat nimmt es in seine Cache-Version (`:rb=<n>`, `applyLektoratAiOverrides` in [lektorat-split.js](../../routes/jobs/lektorat-split.js)). Ist es > 0, schickt der Call `reasoning_budget_tokens` **und** `chat_template_kwargs.enable_thinking=true`. Beide, weil ein LiteLLM-Alias (z.B. `qwen3.8-27b-think`) sein eigenes extra_body trägt und das des Clients es ganz ersetzt — ohne `enable_thinking` dächte das Modell gar nicht. Die Denk-Reserve ist mindestens so gross wie das Budget, solange `max_tokens_out` Platz lässt; ein Deckel, der schon am Cap liegt (Lektorat), bleibt dort — die Denkspur begrenzt dann allein das Budget. **Why:** Qwen 27B schöpft jedes Budget aus; am Alias-Default 2000 brach es ein 7K-Lektorat-Stück mitten im Prüfen ab (fast nur «grammatik», viele falsche Regeln), 4000 lieferte Dialogformat-, Tempus- und Kollokationsbefunde bei ~1,25× Laufzeit, 8000 ~3×.
- **Denk-Reserve:** Reasoning zählt in `max_tokens`. Jobs mit eigenem kleinem Deckel (Chat-Titel 120, Quellen-PDF 1000, Synonyme 2000, Verify/Judge 4000 …) verlören die Antwort sonst an die Denkspur und endeten als `truncated`. Darum `min(Deckel + think_budget, max_tokens_out)` (`think_budget` je Stufe überschreibbar); ungedeckelte Calls bleiben beim Provider-Cap.
- **Fortschritt:** das erste Reasoning-Delta meldet `onProgress({ thinking: true })` — derselbe Weg wie Claudes Thinking-Block, `aiCall` rückt den Balken in der Denkphase zeitbasiert vor. Der agentische Loop zeigt die Denkphase als `job.phase.agentThinking` (Werkzeug-Runde) bzw. `job.phase.aiThinking` (Synthese) und nimmt sie mit dem ersten Output zurück. Die `note` (letzte Zeile der Denkspur, im Werkzeug-Modus zum Ende der Denkphase) zeigt er nicht — Statuszeile und Rundennotiz kommen aus dem Satz neben den Aufrufen ([chat-tools.md](../chat-tools.md)).
- **Synthese-Turn:** `callAIWithTools(…, { forceTool: 'final_answer' })` geht als benanntes `tool_choice` raus, die Werkzeugliste bleibt unverändert (Präfix-Cache des Servers). Lehnt der Endpunkt die benannte Form ab (400/404/422 vor dem ersten Token), läuft derselbe Call mit `tool_choice: 'auto'`. Claude ignoriert `forceTool`.
- **Tool-Call-Deltas:** zugeordnet über `index`, sonst `id`; ohne beide eröffnet nur ein Delta mit `name` einen neuen Aufruf, eine reine `arguments`-Fortsetzung hängt am laufenden.
- **Denkspur im Werkzeug-Loop:** sie wird kanonischer `thinking`-Block in `rawContentBlocks`, und [lib/ai/tool-translate.js](../../lib/ai/tool-translate.js) gibt sie in der Folgerunde als `reasoning_content` am assistant-Turn zurück. Die Qwen3-Vorlage rendert sie innerhalb des laufenden Turns; das Modell baut über die Werkzeug-Schritte auf seiner Überlegung auf, statt sie nach jedem Ergebnis neu herzuleiten.

Gegated: [tests/unit/ai-openai-compat-think.test.mjs](../../tests/unit/ai-openai-compat-think.test.mjs).

## Token-Budgets

Boot-Konstanten in `lib/ai.js` lesen den **Claude-Globalwert** beim Modul-Load:
- `MODEL_CONTEXT = ai.claude.context_window`, bei 0 aus dem globalen Claude-Modell abgeleitet (`_claudeModelContext`: Opus 4.7+/Sonnet 5+/Fable 1M, ältere 200K). Pro Call rechnet `_resolveClaudeContextWindow` am **effektiven** Modell (Job-Override vor global).
- `MAX_TOKENS_OUT = ai.claude.max_tokens_out`, bei 0 aus dem Modell abgeleitet (`_claudeModelMaxOut`). Job-spezifische Overrides per `Math.min` gedeckelt.
- `CHARS_PER_TOKEN`: die **Anzeige**-Rate (`page_stats.tok`, `book_stats_history.tok`, `page_revisions.tok`, `/config` → Frontend, Live-Token-Zähler) — eine Zahl pro Instanz, weil `page_stats` buchweit persistiert wird und nicht pro User verschiedene Umfänge zeigen darf. Sie folgt dem **global** eingestellten Provider, bei Claude der Rate **seines Modells** (`instanceCharsPerToken` in [lib/ai/chars-per-token.js](../../lib/ai/chars-per-token.js): Klassik `3`, Opus 4.7–4.9 `2.5`, 5er-Generation `2.1`, lokal `4`, Override via `ai.chars_per_token`). Wechselt das globale Modell die Rate, rechnet eine Daten-Migration die gespeicherten `tok` neu (Muster: [0374-tok-model-rate.js](../../db/migrations/0374-tok-model-rate.js)) — die Migration liest dieselbe Regel, weil sie `lib/ai` nicht laden kann. Die **Budget**-Rechnung nimmt die Rate des gefragten Providers (siehe `getContextConfigFor` unten).

Abgeleitet:
- `INPUT_BUDGET_TOKENS = MODEL_CONTEXT − MAX_TOKENS_OUT − contextSafetyMargin(MODEL_CONTEXT)`.
- `INPUT_BUDGET_CHARS = INPUT_BUDGET_TOKENS × Rate des globalen Claude-Modells` — das Token-Budget ist Claudes, also auch die Rate (nicht die des globalen Providers). Einziger Konsument: der Deckel der Chat-Werkzeug-Antworten.

`contextSafetyMargin(ctx) = max(2000, round(ctx × 0.03))` — **proportional zum Fenster**, weil der Fehler der Char→Token-Heuristik mit der Prompt-Länge mitwächst: bei 72 000 geschätzten Input-Tokens deckt ein absoluter Puffer von 2000 keine 3 % Abweichung ab, während 5 % dort 3600 Tokens sind. Untergrenze 2000 für kleine Fenster (3 % von 8000 wären wirkungslos). Konkret: 200 000 → 6000, 90 000 → 2700, 32 000 → 2000, 1 000 000 (Komplett-Override) → 30 000.

Hard-Check beim Boot **pro Provider**: `max_tokens_out + contextSafetyMargin(context_window) < context_window`, sonst Crash (verhindert lokale-Provider-400-Fehler durch `max_tokens > num_ctx`). Derselbe Check läuft für jede Modellstufe von openai-compat (`ai.openai-compat.max_tokens_out.tier.<stufe>` gegen das Fenster der Stufe bzw. das globale); Claude-Stufen klemmen ihren Output aufs Modell-Limit und warnen bei zu kleinem Fenster — Validierung und Budget-Rechnung lesen dieselbe Funktion, sonst divergieren sie. Der Frontend-Spiegel der Ableitung (`adminSettingsBudget` in [public/js/admin/admin-settings.js](../../public/js/admin/admin-settings.js)) rechnet mit derselben Formel.

**Messen statt raten:** `npm run calibrate:tokens -- --book <id>` ([scripts/calibrate-chars-per-token.js](../../scripts/calibrate-chars-per-token.js)) misst die tatsächliche Rate deutschen Buchtexts gegen `/v1/messages/count_tokens` (kostenlos, kein Inferenz-Call) und vergleicht sie mit der Annahme aus `_claudeCharsPerToken` — dieselbe Funktion, aus der die Budgets fallen, keine Kopie. Gemessen wird die **Differenz** zweier Probenlängen, damit der konstante Request-Overhead herausfällt. Liegt die Annahme ÜBER dem gemessenen Wert, passt weniger Text ins Fenster als gerechnet → Kontext-Overflow mitten im Job (Exit-Code 1). Nach jedem Modellwechsel laufen lassen: der Tokenizer der modernen Generation (Opus 4.7+/Sonnet 5+/Fable) produziert ~1×–1.35× so viele Tokens wie der ältere.

**Per-Provider via `getContextConfigFor(provider)`** ([lib/ai.js:968](../../lib/ai.js#L968)): liefert `{ contextWindow, maxTokensOut, charsPerToken, safetyMargin, inputBudgetTokens, inputBudgetChars }` aus `ai.<provider>.context_window` + `ai.<provider>.max_tokens_out`. Fallback-Defaults: Claude aus dem effektiven Modell (`_claudeModelContext`), `ollama=32000`, `openai-compat=32000` (`PROVIDER_CONTEXT_DEFAULTS`). `charsPerToken` kommt **pro Provider** (`claude=3` bzw. modell-abhängig 2.5 für Opus 4.7–4.9 und 2.1 für die 5er-Generation, lokal `4`) und nicht aus der globalen Boot-Konstante — im Mischbetrieb (KI-Profile) bekäme ein Claude-Call sonst die Rate eines lokalen Tokenizers und damit ein um ein Drittel zu grosses Zeichenbudget. Ein explizit gesetztes `ai.chars_per_token` übersteuert weiterhin alle Provider. Die Regel liegt einmal in [lib/ai/chars-per-token.js](../../lib/ai/chars-per-token.js) (Server, tok-Migration; Browser-Spiegel für die Admin-Vorschau gegated durch [admin-chars-per-token-drift.test.mjs](../../tests/unit/admin-chars-per-token-drift.test.mjs)). Neue Code-Pfade mit auflösbarem `userEmail` nutzen den Helper.

Job-Grenzen skalieren automatisch, immer pro Provider über `chunkLimitsFor(provider)` ([loader.js](../../routes/jobs/shared/loader.js)) — es gibt keine Boot-Grenzen daneben:
- `singlePass = 0.7 × inputBudgetChars` — bis hier geht ein Text am Stück durch. Darüber entscheidet `fitsSinglePass` (selbe Datei) für die Jobs, die den Text im Zusammenhang beurteilen (Kontinuität, Erzählprofil, kapitelübergreifende Beziehungen, Buch- und Kapitelbewertung, Exposé): am Stück, solange der **fertige** Prompt in `inputBudget` passt, nur Cloud-Klasse. Jobs, die Einzelfunde sammeln, und die Extraktion der Komplettanalyse bleiben bei der Schwelle bzw. ihrem eigenen Cap. Gegated: [komplett-single-pass-budget.test.js](../../tests/integration/komplett-single-pass-budget.test.js).
- `perChunk  = 0.35 × inputBudgetChars`
- `BOOK_CHAT_TOKEN_BUDGET` Default + Tool-Result-Caps + Classic-Buch-Chat-Text-Budget.

## Token-Tracking

Rückgabe enthält:
- `tokensIn` — Input-Tokens (inklusive Cache-Read + Cache-Creation bei Claude).
- `tokensOut` — generierte Output-Tokens.
- `cacheReadIn`, `cacheCreationIn` — Claude: aus `cache_read_input_tokens`/`cache_creation_input_tokens`. openai-compat: `cacheReadIn` aus `usage.prompt_tokens_details.cached_tokens` (Prompt-Cache von llama.cpp/LocalAI, LiteLLM reicht ihn durch; auf `tokensIn` gedeckelt), `cacheCreationIn` 0 — der lokale Server schreibt ohne eigene Zählung. Ollama: beide 0. Nur Log und Statistik; `costUsd` bepreist ausschliesslich Claude. **Why:** auf Prod (LocalAI, Qwen 27B) kam ein gleicher 68K-Präfix in 0,4 s statt 57 s an — ohne die Zahl stand jeder lokale Call als «kein Cache» im Log.
- `truncated: bool` — `stop_reason === 'max_tokens'` **oder** Stream ohne Endmarke (siehe [Unvollständiger Stream](fehler.md#unvollständiger-stream--truncated)).
- `stopReason` (+ `stopDetails` bei `refusal`) — Claude: roher `stop_reason`; `model` ist nach einem Refusal-Fallback das bedienende Modell.
- `genDurationMs` — Generation-Dauer ohne Setup-Zeit.

Lokale Provider: bei vollständigem Cache-Hit (`prompt_eval_count=0`) Fallback auf Char-Schätzung, damit Anzeige nicht 0 wird. Während Streaming KEIN Schätzwert für `tokIn` — sonst weicht Job-Status vom finalen `usage` ab.

## Kosten: Ledger und Anthropic-Abrechnung

Zwei Kostenquellen mit getrennten Aufgaben:

- **Ledger** (`ai_cost_ledger`, [db/cost-ledger.js](../../db/cost-ledger.js)) — pro Call mit dem Tarif aus [lib/pricing.js](../../lib/pricing.js) eingefrorene USD, mit User, Buch und Job-Typ. Grundlage für Budget-Gate, Pro-User-Auswertung und `/metrics`. Eine Preisänderung in `PRICING` wirkt nur auf künftige Calls. Job-Läufe ohne KI-Call (Wortschatz-Scan, Anker, Redundanz) bekommen eine Zeile ohne Provider/Modell (0 USD) — sie trägt «letzter Lauf» über die `job_runs`-Aufbewahrung hinaus, zählt aber in keiner Modell-Statistik mit.
  Admin-Usage → **Users** schlüsselt das Ledger pro User nach Job-Typ auf (Chat je Session-Art `page`/`book`/`research`, [db/admin-usage.js](../../db/admin-usage.js)#`userJobBreakdown`, Route `GET /admin/usage/breakdown`), dazu eine Matrix User × die sechs teuersten Job-Typen. Calls ohne User laufen als eigene Zeile mit, damit die Summe der Aufschlüsselung der Ledger-Summe entspricht. Admin-Konten sind in allen Usage-Auswertungen nur mit `?includeAdmins=1` enthalten; das UI schickt den Parameter per Default (Schalter „Admins einbeziehen"), weil Admin-Calls genauso auf der Rechnung stehen.
- **Anthropic-Abrechnung** (`anthropic_cost_daily`, [lib/anthropic-billing.js](../../lib/anthropic-billing.js)) — die tatsächlich abgerechneten Tageskosten aus der Cost-Report-API der Admin-API, je UTC-Tag × Modell/Token-Art/Workspace, ohne User-Bezug. Referenzwert, keine Zuordnung: Admin-Usage → **Abrechnung** stellt beides gegenüber. Weicht es ab, ist `PRICING` veraltet oder im Workspace läuft Fremdverbrauch.

Konfiguration: `ai.claude.admin_api_key` (Admin-Key `sk-ant-admin01-…`, ENV `ANTHROPIC_ADMIN_KEY`; ein normaler API-Key wird von der API abgewiesen) und `ai.claude.billing.workspace_id` (leer = ganze Organisation, `default` = Default-Workspace). Der Workspace-Filter greift beim Lesen — gespeichert werden alle Workspaces. Abruf täglich 05:15 per Cron (Korrekturwoche; bei leerer Tabelle 90 Tage Erstbefüllung) oder von Hand im Tab (31 Tage). Der Sync **ersetzt** den abgerufenen Tagesbereich, weil Anthropic jüngste Tage nachträglich korrigiert; leere Tage bekommen eine 0-Zeile, damit „abgerufen, nichts angefallen" von „nie abgerufen" unterscheidbar bleibt.
