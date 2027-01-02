# Die fünf Chats: Geteiltes aller fünf Chats

Teil von [Die fünf Chats](../chats.md).

## Geteiltes

Gilt, wo nicht anders vermerkt, für alle fünf Chats. Das Verhalten der Karten liefert `makeChatMethods` ([chat-base.js](../../public/js/chat/chat-base.js)); `<L>` steht unten für das Label des Chats (`is<L>SessionRunning` …).

### Antwort und Prompt

- **Anrede:** auf Deutsch immer «du», abweichende Anreden früherer Antworten gelten nicht. **Antwortsprache:** die der letzten Nachricht des Autors, nicht die des Prompts oder Buchs; Text fürs Manuskript bleibt in der Buchsprache. Beides in `chatAnredeRule` ([chat-anrede.js](../../public/js/prompts/chat-anrede.js)). **Why:** ohne Regel wechselte das Modell zwischen «du», «Sie» und «Ihr», lokale Modelle antworteten zu einem englischen Buch auf Deutsch. Gate: [chat-anrede.test.mjs](../../tests/unit/chat-anrede.test.mjs).
- **Schweizer Schreibung:** Region CH/LI und kein ß im ganzen Buch → Antwort und vom Modell formulierte Vorschlagsfelder gehen vor dem Speichern auf ss ([lib/swiss-spelling-book.js](../../lib/swiss-spelling-book.js)). Nie umgeschrieben wird Bestand (`original`, `before`, `labels`, URLs); ein Vorschlag, der dadurch nichts mehr ändert, fällt weg. Jede Speicherstelle einer Antwort ruft den Helfer. Das Lektorat bleibt bewusst aussen vor ([lib/swiss-spelling.js](../../lib/swiss-spelling.js)). Gates: [swiss-spelling-chat.test.mjs](../../tests/unit/swiss-spelling-chat.test.mjs), [swiss-spelling-chat-job.test.js](../../tests/unit/swiss-spelling-chat-job.test.js).
- **Temperatur:** nur lokale Provider; Abschnitts- und Buch-Chat, dazu der klassische Weg von Plot- und Ideen-Chat ([ai-providers.md](../ai-providers/instanzen-profile.md#chat-temperatur)).

**Figuren-Block** (Abschnitts-, Buch-, Recherche-Chat). `getFiguren` liefert Volldossiers, bei einem ausanalysierten Buch mehrere Hunderttausend Zeichen; ungekappt scheitert jeder Call am Preflight (`job.error.aiContextOverflow`).

- Gekappt wird nur in [figuren-block.js](../../public/js/prompts/figuren-block.js)#`buildFigurenBlock`: `voll` → `stamm` → `gekappt`. Mit Detail-Werkzeugen (Buch-Chat agentisch, Logik-Prüfung) statt `gekappt` die Stufe `gestuft`: vorderste Figuren mit Stammdaten, alle übrigen als Kurzzeile, damit keine unerwähnt bleibt. Deckel: ein Viertel des Input-Budgets (`figurenBlockChars`).
- **Der klassische Pfad reserviert den Deckel** im Textbudget, sonst nimmt der Buchtext den Platz. **Weggelassenes wird ausgewiesen**, sonst hält das Modell das gekappte Ensemble für das ganze.
- **Agentisch nie Volldossiers**: `get_figure_profile`/`get_figure_relations` führen zu den Details. Zusätzlich absolut gedeckelt (`AGENT_FIGUREN_MAX_CHARS`, [book-chat-agent.js](../../routes/jobs/chat/book-chat-agent.js)): auf einem 1M-Fenster griffe das Viertel nie, und der Block steht in jeder Runde im Prompt.
- **Abschnitts-Chat:** `jobs.page_chat.figuren_modus` = `voll` · `kompakt` · `ohne_listen` (Default: ohne Szenen- und Schauplatz-Listen, die bei 30 Kapitelfiguren drei Viertel des Prompts ausmachten). Jede Änderung messen mit `npm run eval:pagechat` ([README](../../eval/pagechat/README.md)); Grösse je Baustein: Log-Zeile «Prompt-Zeichen».

### Speichern und Titel

- **Storage:** `chat_sessions` (`kind`) + `chat_messages`. Jede Antwort geht über `insertAssistantMessage` ([db/chat-sessions.js](../../db/chat-sessions.js)): Nachricht und `last_message_at` in einer Transaktion, danach die Ledger-Zeile. `settleAiUsage` liefert den Verbrauch auch dann, wenn der Lauf nach dem KI-Call scheitert. Der `.swbook`-Export nimmt Abschnitts- und Buch-Chat mit ([book-migration.md](../book-migration.md)).
- **KI-Titel** ([chat-title.js](../../routes/jobs/chat-title.js)): einmal je Session, immer aus der **ersten** Frage samt Antwort; scheitert er, zeigt die Liste die Vorschau. Abschnitts-Chat: erst **nach** `completeJob` (`titlePending`), die Karte lädt die Historie nach, bis er da ist (`awaitPendingTitle`); die übrigen liefern ihn im Job-Result. Claude nutzt die Stufe `chat-title`, lokale Provider das Chat-Modell **ohne Thinking** (4–10 s für sechs Wörter).
- **Die Historie führt nur Sessions mit Nachrichten.** `_handleChatPost` speichert die Frage, bevor es die `jobId` liefert; `send<L>Message` frischt die Liste direkt danach auf, damit der laufende Chat darin steht. Nach dem Lauf macht das die Basis, nie die Chat-Config: eine aus der sichtbaren `sessionId` gebaute Zeile beschriebe das falsche Gespräch.
- **Löschen** bricht zuerst den laufenden oder wartenden Job der Session ab, sonst bezahlte er weiter KI-Calls.

### Läufe

**Ein Lauf gehört einer Session, nicht der Karte.** `loading`/`progress`/`status` liegen karten-global, darum:

- **Ladeanzeigen fragen `is<L>SessionRunning(id)`, nie `loading` allein.** Läufe, die die Karte nicht pollt (anderer Tab, früherer Besuch), kennt `is<L>SessionActive(id)` aus dem globalen Job-Snapshot; Fortschritt und Skelett bleiben am gepollten Lauf.
- **Das Job-Ende holt niemanden zurück:** `onDone` lädt den Server-Stand nur nach, wenn der User noch in der Session des Jobs steht. Ein Fehler aus dem fremden Lauf erscheint als `chat.errorElsewhere`.
- **Nur das jüngste Laden gilt:** `loadSession` zieht ein Token, ältere Antworten werden verworfen.
- **Senden, während anderswo ein Lauf steht:** es wird nirgends gesendet, der Text bleibt im Feld, [chat-run-guard.js](../../public/js/chat/chat-run-guard.js) erklärt den Grund. Scheitert ein Senden, nachdem der User gewechselt hat, merkt die Basis den Text für **seine** Session. Gate: [chat-send-without-session.test.mjs](../../tests/unit/chat-send-without-session.test.mjs).
- **Ein Lauf pro Session:** ein zweiter POST → `409 CHAT_JOB_RUNNING` + `jobId`, die Nachricht wird **nicht** gespeichert und bleibt im Feld, die Karte hängt sich an den laufenden Job. Dieselbe Nachricht (`client_msg_id`) bleibt idempotent `200 { jobId, existing: true }`.

**Nachtrag während des Laufs:** Enter schickt die Nachricht mit `nachtrag: true`. `_handleChatPost` ([chat/shared.js](../../routes/jobs/chat/shared.js)) bricht den Job ab, wartet bis er terminal ist (höchstens 10 s, sonst 409; eine späte alte Antwort stünde hinter der neuen Frage) und startet neu; `buildPendingTurn` verlangt Antwort auf **beide** Fragen. Läuft der Job in einem anderen Tab, bleibt es bei der Sperre. **Why:** auf Prod wurden Buch-Chat-Läufe nur abgebrochen, um die Frage zu ergänzen.

**«Erneut fragen»:** steht am Ende eine Frage ohne Antwort, geht sie mit `retry_of` neu raus; `_handleChatPost` löscht die alte vorher, nur wenn sie die letzte Nachricht ist. Der Buch-Chat bietet es auch an einer Antwort, die ein Deckel beendet hat: `supersedes` nimmt die abgelöste Antwort samt Frage aus dem Modell-Verlauf (sie stünde sonst als Vorlage da), im Gespräch bleibt sie sichtbar.

**Offene Frage + neue Nachricht:** schreibt der User stattdessen etwas Neues, geht die offene Frage mit ihm als **ein** User-Turn ans Modell (`splitCurrentTurn`, [queries.js](../../routes/jobs/shared/queries.js)), gekennzeichnet über [chat-pending-turn.js](../../public/js/prompts/chat-pending-turn.js), nicht im System-Prompt (Cache). Nur Fragen, die höchstens eine Stunde älter sind. Suche, Figurenabgleich und Sitzungstitel lesen sie mit; Kontext, der an der Nachricht hängt (`research_context`, «Erneut mit ganzem Buch»), gilt nur von der neuesten.

**Live über Geräte** ([chat-live.js](../../public/js/chat/chat-live.js)): ein anderswo weitergeführtes Gespräch erscheint von selbst, Auslöser sind Buch-Kanal ([live-sync.md](../live-sync.md)) und Job-Ende. Neu geladen wird nur bei anderen Nachrichten-IDs oder neuem Lauf; Entwurf und nicht gesendete Nachricht bleiben. Neuer Chat: `cardFlag` in der Config und `_bind<L>Live(signal)`. Gate: [chat-live.test.mjs](../../tests/unit/chat-live.test.mjs).

### Werkzeug-Verlauf

Die vier agentischen Chats und die Logik-Prüfung: unter jeder Antwort, immer zugeklappt. Ein Fragment ([chat-tool-log.html](../../public/partials/chat-tool-log.html) + [Zeile](../../public/partials/chat-tool-log-row.html)), Einträge aus [tool-log.js](../../public/js/chat/tool-log.js). Aufbau: Erst-Kontext · jede Runde mit Notiz, Tokens und Dauer (auch Antwort- und Abschluss-Runde) · je Aufruf Tätigkeit, Gegenstand, Ergebnis (ab drei gleichen eine Sammelzeile) · geprüfte Zitate.

- **Zustände:** «gekürzt» (das Modell sah nur einen Teil) · «übersprungen» (vom Loop nicht ausgeführt) · «abgelehnt» (Vorschlag fiel durch die Prüfung) · «wiederholt». Rot sind nur echte Werkzeugfehler.
- **Die Sicht entsteht beim Speichern** ([tool-view.js](../../routes/jobs/agentic-chat/tool-view.js)): `view = { subject, result, trunc? }` je `tool_calls`-Eintrag, IDs zu Namen aufgelöst ([db/chat-tool-refs.js](../../db/chat-tool-refs.js)), nur im Buch des Chats und nur bei erfolgreichem Aufruf. **Why:** Namen bleiben lesbar, auch wenn das Objekt später umbenannt oder gelöscht wird.
- **Runden-Protokoll:** `context_info.tool_rounds`; `note` ist der Satz neben den Aufrufen ([chat-tools.md](../chat-tools.md)), nie die Denk-Zusammenfassung des Providers. Serverseitige Websuchen stehen als `web_search` mit `server: true`.
- **Abbruch-Hinweis** ([chat-stop-note.html](../../public/partials/chat-stop-note.html), `_chatStopNote`): endet der Lauf an einem Deckel, steht sichtbar unter der Antwort, dass sie aus dem bisher Gesammelten entstand; ebenso, wenn ein angekündigter Vorschlag auch auf Nachfrage nicht kam (`missing_proposal`).
- **Gescheiterter Lauf:** der Teil-Verlauf hängt als `context_info.run_failed` an der **Frage** ([run-log.js](../../routes/jobs/agentic-chat/run-log.js), [chat-run-failed.html](../../public/partials/chat-run-failed.html)). **Why:** dort erreicht er nie den Modell-Verlauf, und es entsteht keine Platzhalter-Antwort.
- **Live** trägt der Job eine gedeckelte Kopie (`liveTools`, `liveRounds`), kein Vertragsfeld der nativen Clients.
- **Neues Werkzeug:** Label `chat.tool.<name>` in beiden Locales; in `tool-view.js` eine Trefferliste in `SEARCH_TOOLS`, ein ID-Argument in `ID_KEYS`, einen sichtbaren Filter in `FILTER_KEYS` (+ `chat.toolFilter.<key>`). Gate: [chat-tool-log.test.mjs](../../tests/unit/chat-tool-log.test.mjs).

### Bausteine der Karte

Jeder steht einmal als Fragment, den Adapter baut die Basis; kein Chat zeichnet ihn selbst.

| Baustein | Fragment | Zu wissen |
|---|---|---|
| Senden/Stopp | [chat-send-btn.html](../../public/partials/chat-send-btn.html), `<label>SendButton()` | `stop` (eigener Lauf, Feld leer) · `nachtrag` (eigener Lauf, Text im Feld) · `busy` (Karte lädt oder Lauf anderswo; nur dann ist das Feld gesperrt) · `send`. Kein zweiter Abbrechen-Knopf im Kopf |
| Leeres Gespräch | [chat-empty.html](../../public/partials/chat-empty.html), `<label>EmptyState()` | `cfg.emptyText` + `cfg.starters` (`<key>` = Auftrag, `<key>Label` = Knopf); Klick sendet sofort. Abschnitts-Chat ohne Beispiele, er hat die Schnellaufträge |
| Sitzungsliste | [chat-session-list.html](../../public/partials/chat-session-list.html) in [chat-history.html](../../public/partials/chat-history.html), `<label>SessionList()` | Lauf-Punkt auch für fremde Läufe, Löschen sperrt nur der eigene |
| Skelett, Fuss | [chat-skeleton.html](../../public/partials/chat-skeleton.html), [chat-msg-foot.html](../../public/partials/chat-msg-foot.html) | Fuss: Tokens + Feedback |
| Fortschritt | `x-job-progress` | `active: is<L>SessionRunning(…)` |
| Eingabefeld | — | `data-spellcheck="spelling"` |

- **Sofort senden** (Schnellauftrag, Beispielfrage) läuft über `send<L>Text`; ein Entwurf im Feld bleibt stehen.
- **Übergabe aus einer anderen Oberfläche** läuft über `prepare<L>Draft(text)` ([chat-draft.js](../../public/js/chat/chat-draft.js)): neue Session, Frage nur im Eingabefeld, **nicht gesendet** (ein Lauf kostet). Ein leeres Gespräch wird weiterbenutzt, ein laufendes nie. Lässt sich keines öffnen, bleibt das Feld leer (`chat.draftNoSession`), sonst ginge die Frage ins fremde Gespräch. **Why neue Session:** im laufenden Gespräch beantwortet das Modell die Frage im Kontext des alten Themas.

**Tastatur**

| Griff | Wirkung |
|---|---|
| ⌘/Strg+Shift+1 | Chat der offenen Karte öffnen → hineinspringen → schliessen und Fokus zurück. Abschnitts-Chat: [aside-hotkeys.js](../../public/js/editor/aside-hotkeys.js), Markierung kommt als Zitat mit. Buch-Chat: aus Karten ohne eigenen Chat, nie aus einem Editor (er schlösse ihn). [chat-open-hotkey.js](../../public/js/chat/chat-open-hotkey.js), [Gate](../../tests/e2e-app/chat-open-hotkey.spec.js) |
| Esc im Eingabefeld | Fokus zurück, der Chat bleibt offen (ausser Buch-Chat, der allein steht) |
| ⌘/Strg+Shift+O | Neues Gespräch; während eines Laufs ohne Wirkung. [chat-new-hotkey.js](../../public/js/chat/chat-new-hotkey.js), [Gate](../../tests/e2e-app/chat-new-hotkey.spec.js) |
| ⌘/Strg+Shift+Punkt | Chat-Panel vorübergehend breit (`toggleAsideZoom`), nicht im Buch-Chat |

### Messung

- **Feedback:** Daumen unter jeder gespeicherten Antwort ([chat-feedback.html](../../public/partials/chat-feedback.html)), `PATCH /chat/message/:id/feedback`, nur vom Besitzer der Session mit Buchzugriff. Der Finetuning-Export lässt Buch-Chat-Antworten mit `-1` weg ([finetuning.md](../finetuning.md)).
- **Wiederholte Fragen:** gleiche Frage desselben Users binnen 24 h in Buch und Chat-Art → `context_info.repeat_of` an der neuen Frage ([db/chat-quality.js](../../db/chat-quality.js)). Keine UI, blockiert nie.
- **Auswertung:** Admin-Nutzung → «Chat»: je Chat-Art Fehlerquote, Feedback, Wiederholungen, Kosten (`chatQualityStats`), darunter die bewerteten Antworten einzeln, **ohne Frage und Antwort**: die Admin-Nutzung zeigt keine Chat-Texte. `job_runs` der Chats haben eine eigene Frist (`app.chat_job_runs_retention_days`, Default 0 = nie löschen), weil ein gescheiterter Lauf sonst keine Spur hinterlässt.
