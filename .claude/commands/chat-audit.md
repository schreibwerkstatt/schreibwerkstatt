---
description: Einen der fünf Chats Schicht für Schicht prüfen, wo eine gute Modellantwort verloren geht oder schlechter wird (nur lesend)
argument-hint: "<abschnitt | buch | recherche | plot | ideen> [Symptom]"
allowed-tools: Read, Grep, Glob, Bash(ssh github-runner@schreibwerkstatt.lan:*), Bash(node --test:*), Bash(git log:*), AskUserQuestion
---

Du prüfst: **$ARGUMENTS**. Fehlt der Chat, zuerst fragen; «der Chat» ist mehrdeutig.

Die Frage lautet nicht «ist das Modell gut?», sondern: **An welcher Schicht zwischen Frage und Anzeige geht etwas verloren?** Zuerst [docs/chats.md](../../docs/chats.md) und das Doc des Chats lesen, für die vier agentischen auch [docs/chat-tools.md](../../docs/chat-tools.md). Nur lesen; **keine Eval- und keine KI-Läufe** ohne Auftrag (kosten Geld).

## 1. Prod-Zahlen (`kind`: `page`, `book`, `research`, `plot`, `ideen`)

```bash
ssh github-runner@schreibwerkstatt.lan 'cd /opt/schreibwerkstatt; K=book; S=$(date -u -d "-60 days" +%F); q() { sqlite3 -readonly schreibwerkstatt.db "$@"; }
F="from chat_messages m join chat_sessions s on s.id=m.session_id"; W="s.kind=\"$K\" and m.created_at>\"$S\""
echo "-- Abschluss|Antworten|Daumen runter|Runden|Vorschlaege|USD"; q "select json_extract(m.context_info,\"\$.stop_reason\"), count(*), sum(m.feedback=-1), round(avg(json_extract(m.context_info,\"\$.iterations\")),1), sum(json_extract(m.context_info,\"\$.proposals\") is not null), round(sum(json_extract(m.context_info,\"\$.cost_usd\")),2) $F where m.role=\"assistant\" and $W group by 1"
echo "-- Werkzeug|Aufrufe|gescheitert|gekuerzt"; q "select json_extract(t.value,\"\$.name\"), count(*), sum(json_extract(t.value,\"\$.ok\")=0), sum(json_extract(t.value,\"\$.truncated\")=1) $F, json_each(m.context_info,\"\$.tool_calls\") t where $W group by 1 order by 3 desc, 2 desc limit 25"
echo "-- gescheiterte Laeufe"; q "select json_extract(m.context_info,\"\$.run_failed.error\"), count(*) $F where m.role=\"user\" and $W and json_extract(m.context_info,\"\$.run_failed\") is not null group by 1"'
```

Dazu 3–5 Verläufe mit auffälligem Abschluss ganz lesen. Es sind Texte echter Nutzer: im Bericht nur so viel zitieren, wie der Beleg braucht, nichts davon in Dateien oder ins Repo schreiben. Bei wenigen Antworten die Zahl nennen und keine Quote ableiten.

## 2. Schichten

| Schicht | Was dort kaputtgeht | Wo |
|---|---|---|
| Prompt | widersprüchliche oder doppelte Regeln; eine Pflicht steht nur im Prompt, nicht im Code | [public/js/prompts/](../../public/js/prompts/) |
| Verlauf | alte Themen oder überholte Buchstände werden als aktuell mitgeschickt | [agentic-chat/history.js](../../routes/jobs/agentic-chat/history.js), [page-chat-context.js](../../routes/jobs/chat/page-chat-context.js) |
| Erst-Kontext | falsche oder leere Vorauswahl, Budget schneidet das Wichtige ab | `pre_context`, [book-chat-retrieval.js](../../routes/jobs/chat/book-chat-retrieval.js) |
| Werkzeugwahl | zwei Werkzeuge für dieselbe Aufgabe; ein nötiges wird nicht angeboten oder nie gewählt | [chat-tools/](../../routes/jobs/chat-tools/), `tools_offered` gegen `tool_calls` |
| Werkzeug-Ergebnis | Fehler oder Kürzung kommt beim Modell nicht als solche an | [run-tools.js](../../routes/jobs/agentic-chat/run-tools.js) |
| Abschluss | Prosa statt Abschluss-Werkzeug, Deckel erreicht, dabei gehen Vorschläge verloren | `stop_reason`, [loop.js](../../routes/jobs/agentic-chat/loop.js) |
| Reparatur | stiller zweiter Lauf, tolerantes JSON, Rückfall auf den klassischen Pfad | [lib/ai/parse.js](../../lib/ai/parse.js), `fallbackJob` |
| Speichern | Nachbearbeitung ändert den Text; Kontextinfo passt nicht zur Antwort | `insertAssistantMessage` in [db/chat-sessions.js](../../db/chat-sessions.js) |
| Anzeige | Rendern oder Verlinken verändert die Antwort; Vorschlag nicht übernehmbar | [chat-render-methods.js](../../public/js/chat/chat-render-methods.js), `*-proposals.js` |

Je Schicht festhalten: in Ordnung mit Beleg, oder Befund mit Datei:Zeile **und** einem Beispiel aus Prod. Verdacht widerlegen, bevor er in den Bericht kommt ([pruefen.md](pruefen.md), Schritt 4).

## 3. Bericht

- Je Befund: Symptom → Schicht → Ursache → Fix, nach Häufigkeit sortiert. Befunde ohne Prod-Beispiel getrennt als Verdacht.
- **Fix im Code vor Fix im Prompt**: Was Pflicht ist, erzwingt der Code. Ein Prompt-Satz mehr ist die letzte Wahl.
- Je Fix prüfen, ob er den anderen vier Chats auch nützt, und die betroffenen einzeln nennen ([CLAUDE.md](../../CLAUDE.md), „Bevor du anfängst").
- Danach per `AskUserQuestion` fragen, was umgesetzt wird.
