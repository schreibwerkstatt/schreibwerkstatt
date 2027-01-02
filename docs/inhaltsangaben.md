# Inhaltsangaben je Abschnitt

Eine nüchterne Inhaltsangabe pro Abschnitt (≤ 60 Wörter: was geschieht, wer, wo) — die Ebene zwischen Gliederung und Volltext. Sie macht ein grosses Buch überblickbar, ohne es zu lesen: der Buch-Chat sieht über `list_chapters` mit `inhalt=true` die Handlung eines ganzen Kapitels in einer Antwort, und der Bedeutungs-Index findet als Kind `summary` ein Geschehen, das der Text nur umschreibt.

| Schicht | Ort |
|---|---|
| Tabelle | `page_summaries` (Migration [0386](../db/migrations/0386-page-summaries.js)): `page_id` PK + FK CASCADE, `book_id`, `content_sig`, `inhalt`, `model`, `updated_at` = Stand des Abschnitts (`pages.updated_at`), den die Angabe beschreibt |
| DB-Modul | [db/page-summaries.js](../db/page-summaries.js) — Kandidaten, Signaturen, Upsert mit Buch-Guard, Stand für die Karte |
| Job | [routes/jobs/page-summaries.js](../routes/jobs/page-summaries.js) (`POST /jobs/page-summaries`, `summarizeAllBooks` für den Nacht-Cron) |
| Prompt + Schema | [public/js/prompts/inhaltsangabe.js](../public/js/prompts/inhaltsangabe.js), System `SYSTEM_INHALTSANGABE_BLOCKS` ([core.js](../public/js/prompts/core.js)) |
| Index | Kind `summary` in [embed-index.js](../routes/jobs/embed-index.js) / [semantic-chunks.js](../db/semantic-chunks.js) — [semantic-search.md](semantic-search.md) |
| Lesen im Chat | `list_chapters` (`inhalt`), `search_similar` (`summary`) — [chat-tools.md](chat-tools.md) |
| Verlauf (alle Leser) | [lib/handlungsverlauf.js](../lib/handlungsverlauf.js) (Angaben in Lesereihenfolge samt Kapitelpfad) + Prompt-Form [public/js/prompts/handlungsverlauf.js](../public/js/prompts/handlungsverlauf.js) (Kürzung nach Nähe zum Fokus, Nachbar-Block) |
| UI | Such-Karte, Modus «Bedeutung»: Knopf «Inhaltsangaben erstellen» (nur bei fälligen Abschnitten) und Stand `done/total` aus `GET /search/semantic/status` (`summaries`) |
| UI lesend | `GET /search/summaries?book_id` (Rolle viewer) → `{ summaries: { page_id: { inhalt, stale, verbatim? } } }`, geladen beim ersten Hover über die Gliederung ([tree/summaries.js](../public/js/book/tree/summaries.js), 10 min frisch) |

## Wer die Angaben liest

| Leser | Was |
|---|---|
| Gliederung (Seitenbaum) | Tooltip am Abschnittsnamen; Schalter in der Suchzeile (`tree.showSummaries`) zeigt sie stattdessen als zweizeilige Unterzeile |
| Bucheditor | Tooltip an den Abschnitten der Navigation |
| Buchorganizer | Unterzeile je Abschnittszeile; im Menü «Ansicht» ausblendbar (`organizer.hideSummaries`, je Browser, unabhängig vom Schalter des Seitenbaums) |
| Such-Karte «Bedeutung» | Angabe unter dem Schnipsel eines Abschnitts-Treffers, gedämpft mit Strich links und Label «Inhaltsangabe», höchstens zwei Zeilen, einmal je Abschnitt unter seinen Stellen (`groupHits`); ein reiner `summary`-Treffer erscheint als Abschnitts-Treffer mit Plakette «über Inhaltsangabe» (ein Abschnitt, ein Treffer — ein Textchunk-Treffer desselben Abschnitts gewinnt) |
| Abschnitts-Chat | Block «Umfeld des Abschnitts»: Angaben der drei Abschnitte davor, zwei danach (Block 2, Deckel `KONTEXT_CAPS.nachbarn`) |
| Buch-Chat | agentisch über `list_chapters`/`search_similar`; klassisch hängt die Gliederung je Abschnitt « — Inhalt: …» an, wenn es ins Budget passt, sonst die blosse Gliederung |
| Erst-Kontext (Buch-, Plot-, Ideen-, Abschnitts-Chat) | Attribut `inhalt` an jedem Abschnitts-Treffer: sagt, wann und wo der Ausschnitt spielt ([chat-tools.md](chat-tools/kosten.md#erst-kontext--kosten-leiter)) |
| Recherche-Chat | Kapitel-Chip: Angaben aller Abschnitte des Teilbaums; Abschnitts-Chip: die Nachbarn. Wie der Textauszug nur, wenn `read_web_page` nicht angeboten wird |
| Plot-Chat | klassisch: Block «Handlungsverlauf» (⅔ des Gliederungsbudgets); agentisch über `list_chapters` |
| Ideen-Chat | Gliederung mit « — Inhalt: …» je Abschnitt, Fallback ohne |
| Lektorat | Block «Bisher im Buch» in den bewertenden Pässen (`szenen`/`stilanalyse`/`fazit`): Angaben der Abschnitte davor, nächste zuerst, Deckel 10'000 Zeichen ([lektorat.md](lektorat/pipeline-invarianten.md#pflicht-invarianten)) |
| Exposé | erzählendes Profil, wenn der Volltext nicht in einen Call passt **und** jeder Abschnitt eine frische Angabe hat: Pitch aus den Angaben statt aus Kapitel-Synopsen ([expose.md](expose.md)) |
| Finetune-Export | Kapitelinhalt als Faktenkarte für Kapitel ohne Ereigniskarte, «Bisher:»-Rückblick beim Kapitelanfang, Szenen ohne Ereignis ([finetuning.md](finetuning.md)) |

## Pro Buch, nicht pro User

Die Angabe gibt nur den Text wieder, wie der Embedding-Index — kein Analyse-Urteil, das je Mitautor verschieden ausfiele. Darum hängt sie am Buch. Sie reist im `.swbook` mit (`WERK_TABLES`), weil sie KI-Kosten trägt.

## Delta

1. Kandidaten (`listSummaryCandidateStamps`): Abschnitte ohne Zeile oder mit `pages.updated_at` nach dem Stand der Zeile. Der Job liest den Stand **vor** dem Text und schreibt ihn als `updated_at` der Angabe — nicht die Schreibzeit. Wer während des KI-Calls speichert, liegt damit nach der Angabe: sie gilt als «veraltet», der Abschnitt bleibt Kandidat. Verglichen wird über `julianday()` (ms-genau, ISO+Z wie altes Format).
2. Der Job liest sie über `readSections` (nicht lesbare Abschnitte stehen im Log) und vergleicht die SHA-1 des Prompt-Texts mit `content_sig`: gleich → nur den Stand nachziehen (Speichern ohne Textänderung kostet nichts); bis 400 Zeichen → der Text selbst ist die Angabe (`model = 'verbatim'`, kein Call).
3. **Marker-Zeilen** (`inhalt = ''`) halten fest, dass es zu diesem Text keine Angabe gibt, damit er nicht in jedem Lauf wieder fällig wird: `model = 'empty'` (Abschnitt ohne Text) und `model = 'truncated'` (siehe 4). Kein Leser sieht sie (`summaryMap`, Index, Zähler filtern `inhalt <> ''`); ändert sich der Text, ist der Abschnitt wieder Kandidat.
4. Der Rest geht gebündelt an die KI: bis 12 Abschnitte bzw. 40 000 Zeichen je Call, ein längerer Abschnitt allein (gekappt auf 80 000 Zeichen). Antwort `{ angaben: [{ nr, inhalt }] }`; `nr` zählt im Call. Eine Angabe ohne bekannte `nr` fällt weg. Steht am Ende einer Angabe ein **JSON-Rest** (`»}]}` samt Modell-Kommentar), schneidet `cutSchemaLeak` ([lib/ai/schema-leak.js](../lib/ai/schema-leak.js)) ihn ab und das Log nennt Abschnitt und Rest; ohne ganzen Satz davor gilt die Angabe als ausgelassen. Lässt ein Sammel-Call Abschnitte aus, fragt der Lauf jeden davon **einmal einzeln** nach; bleibt auch der Einzel-Call leer, ist der Abschnitt offen (`remaining`) und Kandidat für den nächsten Lauf. Dafür gibt es bewusst keinen Marker: Auslassen ist meist Zufall, und eine vorhandene, veraltete Angabe bleibt so lesbar. Bekommt im ganzen Lauf **kein** Abschnitt eine Angabe, endet der Job mit `job.error.summariesInvalid` — die Antworten taugen dann grundsätzlich nicht. Der Ausgabe-Deckel je Call ist 300 Tokens je Abschnitt plus 12 000 Reserve fürs adaptive Thinking — er kostet nichts, abgerechnet wird die tatsächliche Ausgabe. Ein **abgeschnittener** Call (`max_tokens` erreicht) wird halbiert, bis ein Abschnitt allein geht; der bekommt einen zweiten Versuch mit 25 200 Tokens, sofern der Provider-Deckel mehr zulässt als beim ersten. Bleibt auch der abgeschnitten, schreibt der Job den Marker `truncated` (Ergebnis `failed`, das Log nennt die Abschnitts-ID) — ohne ihn bildete jeder Lauf denselben Call neu und zahlte ihn wieder.
5. Deckel je Lauf: `summaries.max_pages_per_run` (Default 300, Admin «Semantische Suche»). Der Erstlauf eines Tagebuchs mit 2600 Einträgen verteilt sich so auf mehrere Nächte, statt in einer Nacht das Budget zu ziehen. `0` schaltet den Nachtlauf ab; der Knopf läuft dann mit dem Default-Deckel 300.
6. Neue, geänderte, gelöschte oder durch einen Marker ersetzte Angaben → `enqueueEmbedIndexJob` (Kind `summary`). Die Job-ID steht als `indexJobId` im Ergebnis; die Such-Karte folgt diesem Lauf und lädt den Index-Stand erst danach, sonst zählte sie die frischen Angaben als «seither geändert».

## Auslöser und Modell

- **Nacht-Cron** ([lib/cron.js](../lib/cron.js)#`_nightlySync`): je Buch mit Kandidaten ein Lauf als Buch-Owner (Kosten und KI-Zugang des Owners, wie Wortschatz- und Motiv-Scan). Hat der Owner keinen KI-Zugang (`aiConfigured`, [lib/ai/availability.js](../lib/ai/availability.js)), überspringt der Cron das Buch.
- **Knopf** in der Such-Karte, Rolle `lektor`.
- **Ein Lauf je Buch**, egal wer ihn startete (`activeSummariesJobId` über `findActiveBookJobId`): die Angaben hängen am Buch, ein zweiter Lauf arbeitete dieselben Abschnitte ab. Der Cron überspringt ein Buch mit laufendem Lauf; der Knopf hängt sich an den eigenen Lauf an und antwortet beim Lauf eines anderen (Nachtlauf, Mitautor) mit `409 SUMMARIES_RUNNING` — den fremden Job darf er nicht pollen.
- **Stand in der Karte** (`summaryCoverage`): `total` = Abschnitte mit Text, `done` = mit Angabe, `pending` = ohne Zeile oder seither gespeichert. Ein Abschnitt mit Marker `truncated` zählt in `total`, aber weder als erledigt noch als fällig.
- Stufe `light` ([lib/ai/job-tiers.js](../lib/ai/job-tiers.js), Gruppe `katalog`): Zusammenfassen ohne literarisches Urteil. Bei Claude zusätzlich Effort `low` je Call — ohne Vorgabe denkt das Modell auf `high` und braucht dafür ein Vielfaches der Angabe selbst.
- **Transiente Fehler beim KI-Call** laufen über `retryOnTransientAi` (`tries: 2` in [routes/jobs/page-summaries.js](../routes/jobs/page-summaries.js)) zusätzlich zur Provider-Retry-Leiter (`AI_CONNECT_FAILED` bei Claude). Scheitert auch der Job, bleibt der bisher gespeicherte Stand der Angaben unverändert; offene Abschnitte ohne Marker sind im nächsten Lauf wieder Kandidaten. **Why:** ein kurzer Netz- oder Verbindungsaussetzer (z. B. `UND_ERR_CONNECT_TIMEOUT` beim Nacht-Cron) soll nicht den ganzen Lauf eines Buchs kosten.
- Tests: [tests/integration/book-knowledge.test.js](../tests/integration/book-knowledge.test.js) (Mock-AI-Läufe: Delta, Halbierung bei Truncation, Wiederholung nach transientem Connect-Timeout).

## Grenzen

- Eine Angabe ist eine Verdichtung, kein Beleg: der Chat zitiert und belegt weiterhin aus dem Text (`quote_passage`). `list_chapters` und `search_similar` markieren Angaben, deren Abschnitt seither gespeichert wurde, mit «(veraltet)»; `list_chapters` zählt fehlende im `hint` und teilt ein Kapitel, das allein nicht in den Ergebnis-Deckel passt, in Folge-Einträge (`continued`), sodass `next_offset` auch innerhalb des Kapitels blättert.
- Index-Frische: `page_summaries.updated_at` liegt nie nach `pages.updated_at`. Zählt `countChangedSince` Abschnitte und Angaben, zählt es darum nur die Abschnitte.
- **Tagebuch:** dritte Person mit der festen, geschlechtsneutralen Bezeichnung «die schreibende Person» (en «the writer»/«they»). **Why:** das Geschlecht steht kaum je im einzelnen Abschnitt; mit einem Beispielpaar «Schreiberin/Schreiber» riet das Modell und wechselte von Angabe zu Angabe.
- Der Prompt-Wortlaut steht nicht in der Signatur: eine Prompt-Änderung fasst bestehende Angaben nicht neu zusammen. Wer das will, löscht die Zeilen des Buchs (`DELETE FROM page_summaries WHERE book_id = ?`); der nächste Lauf baut sie neu.
