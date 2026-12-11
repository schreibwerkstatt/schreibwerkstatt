# Inhaltsangaben je Abschnitt

Eine nüchterne Inhaltsangabe pro Abschnitt (≤ 60 Wörter: was geschieht, wer, wo) — die Ebene zwischen Gliederung und Volltext. Sie macht ein grosses Buch überblickbar, ohne es zu lesen: der Buch-Chat sieht über `list_chapters` mit `inhalt=true` die Handlung eines ganzen Kapitels in einer Antwort, und der Bedeutungs-Index findet als Kind `summary` ein Geschehen, das der Text nur umschreibt.

| Schicht | Ort |
|---|---|
| Tabelle | `page_summaries` (Migration [0386](../db/migrations/0386-page-summaries.js)): `page_id` PK + FK CASCADE, `book_id`, `content_sig`, `inhalt`, `model` |
| DB-Modul | [db/page-summaries.js](../db/page-summaries.js) — Kandidaten, Signaturen, Upsert mit Buch-Guard, Stand für die Karte |
| Job | [routes/jobs/page-summaries.js](../routes/jobs/page-summaries.js) (`POST /jobs/page-summaries`, `summarizeAllBooks` für den Nacht-Cron) |
| Prompt + Schema | [public/js/prompts/inhaltsangabe.js](../public/js/prompts/inhaltsangabe.js), System `SYSTEM_INHALTSANGABE_BLOCKS` ([core.js](../public/js/prompts/core.js)) |
| Index | Kind `summary` in [embed-index.js](../routes/jobs/embed-index.js) / [semantic-chunks.js](../db/semantic-chunks.js) — [semantic-search.md](semantic-search.md) |
| Lesen im Chat | `list_chapters` (`inhalt`), `search_similar` (`summary`) — [chat-tools.md](chat-tools.md) |
| UI | Such-Karte, Modus «Bedeutung»: Knopf «Inhaltsangaben erstellen» (nur bei fälligen Abschnitten) und Stand `done/total` aus `GET /search/semantic/status` (`summaries`) |

## Pro Buch, nicht pro User

Die Angabe gibt nur den Text wieder, wie der Embedding-Index — kein Analyse-Urteil, das je Mitautor verschieden ausfiele. Darum hängt sie am Buch. Sie reist im `.swbook` mit (`WERK_TABLES`), weil sie KI-Kosten trägt.

## Delta

1. Kandidaten (`listSummaryCandidates`): Abschnitte ohne Angabe oder mit `pages.updated_at` nach der Angabe.
2. Der Job liest sie über `readSections` und vergleicht die SHA-1 des Prompt-Texts mit `content_sig`: gleich → nur `updated_at` nachziehen (Speichern ohne Textänderung kostet nichts); leer → Angabe löschen; bis 400 Zeichen → der Text selbst ist die Angabe (`model = 'verbatim'`, kein Call).
3. Der Rest geht gebündelt an die KI: bis 12 Abschnitte bzw. 40 000 Zeichen je Call, ein längerer Abschnitt allein (gekappt auf 80 000 Zeichen). Antwort `{ angaben: [{ nr, inhalt }] }`; `nr` zählt im Call. Eine Angabe ohne bekannte `nr` fällt weg, der Abschnitt bleibt Kandidat für den nächsten Lauf. Liefert ein Call **keine** verwertbare Angabe, bricht der Job mit `job.error.summariesInvalid` ab — sonst liefe jeder weitere Call ins selbe Leere.
4. Deckel je Lauf: `summaries.max_pages_per_run` (Default 300, Admin «Semantische Suche»). Der Erstlauf eines Tagebuchs mit 2600 Einträgen verteilt sich so auf mehrere Nächte, statt in einer Nacht das Budget zu ziehen. `0` schaltet den Nachtlauf ab; der Knopf läuft dann mit dem Default-Deckel 300.
5. Neue, geänderte oder gelöschte Angaben → `enqueueEmbedIndexJob` (Kind `summary`).

## Auslöser und Modell

- **Nacht-Cron** ([lib/cron.js](../lib/cron.js)#`_nightlySync`): je Buch mit Kandidaten ein Lauf als Buch-Owner (Kosten und KI-Zugang des Owners, wie Wortschatz- und Motiv-Scan).
- **Knopf** in der Such-Karte, Rolle `lektor`, Dedup je Buch und User.
- Stufe `light` ([lib/ai/job-tiers.js](../lib/ai/job-tiers.js), Gruppe `katalog`): Zusammenfassen ohne literarisches Urteil.

## Grenzen

- Eine Angabe ist eine Verdichtung, kein Beleg: der Chat zitiert und belegt weiterhin aus dem Text (`quote_passage`). `list_chapters` markiert Angaben, deren Abschnitt seither gespeichert wurde, mit «(veraltet)» und zählt fehlende im `hint`.
- Der Prompt-Wortlaut steht nicht in der Signatur: eine Prompt-Änderung fasst bestehende Angaben nicht neu zusammen. Wer das will, löscht die Zeilen des Buchs (`DELETE FROM page_summaries WHERE book_id = ?`); der nächste Lauf baut sie neu.
