# Die fünf Chats: Abschnitts-Chat

Teil von [Die fünf Chats](../chats.md). Was für alle fünf gilt (Nachtrag, Stopp-Knopf, «Erneut fragen», Live-Abgleich, Titel im Verlauf), steht in [Geteiltes](geteiltes.md).

## Abschnitts-Chat

Läuft **neben dem Editor** (kein `_closeOtherMainCards` beim Öffnen). Klassischer Chat ohne Werkzeuge; Ausnahme ist die [Logik-Prüfung](#logik-prüfen-abschnitts-chat). Die Antwort trägt `vorschlaege` mit zeichengenauem `original` und bei Titelfragen `titel_varianten` (3–5). Session `kind = 'page'` mit `page_id`; beim Seitenwechsel sendet der Root `chat:reset`.

| Was | Wo |
|---|---|
| Job, Kontext, Budget, Fundstellen-Prüfung | [page-chat.js](../../routes/jobs/chat/page-chat.js) und `page-chat-*.js` daneben |
| Prompt-Bausteine | [prompts/page-chat.js](../../public/js/prompts/page-chat.js), [page-chat-kontext.js](../../public/js/prompts/page-chat-kontext.js) |
| Karte | Config [chat.js](../../public/js/chat/chat.js), Zustände + Marken [page-chat-marks.js](../../public/js/chat/page-chat-marks.js), Übernehmen [page-chat-apply.js](../../public/js/chat/page-chat-apply.js) |
| Templates | [chat.html](../../public/partials/chat.html), `chat-vorschlaege.html`, `chat-titel-varianten.html`, `chat-quick-actions.html` |

### Senden

- **Erst sichern, dann fragen** (`onBeforeSend`, [chat.js](../../public/js/chat/chat.js)): der Job liest den gespeicherten Stand. Edit-Modus: laufenden Autosave abwarten, `quickSave`, dann `_pullRemoteIntoEditor` (nur `originalHtml` umzusetzen gäbe dem nächsten Save eine falsche Merge-Basis); Leseansicht: `_refetchCurrentPage`. Bleibt der Editor dirty (offline, Konflikt), steht `chat.flushFailed` über dem Eingabefeld.
- **Vorprüfung im POST** (`pageChatPreflight`): zu langer Abschnitt oder zu lange Frage → `422 PAGE_CHAT_PAGE_TOO_LARGE` / `PAGE_CHAT_MESSAGE_TOO_LARGE` mit `params.chars`/`max`; die Frage wird nicht gespeichert und bleibt im Feld. Gerechnet wird mit dem Fenster der Modellstufe des Jobs (`_jobContextConfig`), nicht mit dem globalen Modell.
- **Scheitert ein Auftrag mit Modus**, trägt derselbe Text beim erneuten Senden den Modus wieder (`resendExtra`).
- **Abschnitt nicht ladbar** → `job.error.pageChatLoadFailed`, nie eine Antwort über eine leere Seite.

**Schnellaufträge** über dem Eingabefeld (`askChatQuick`, Texte `chat.quick.*`) senden sofort: «Ende schärfen», «Anfang straffen», «Titel finden», ab der ersten Antwort «Überarbeitung prüfen» (nutzt den Wort-Diff seit Gesprächsbeginn), dazu «Logik prüfen» und «Folgen prüfen». **Aus dem Lektorat** («Im Chat besprechen» an Szene, Stilanalyse und Fazit, `openPageChatDraft`) kommt die Frage dagegen nur als Entwurf in ein neues Gespräch: der Autor ergänzt meist eine eigene Idee.

**Denk-Tiefe:** `ai.claude.effort.pagechat` (Default `medium`). Der Grossteil der Antwortzeit ist Denken ohne Text; der Balken rückt dann zeitbasiert vor ([shared/think-phase.js](../../routes/jobs/shared/think-phase.js)).

### Was das Modell sieht

Aufbau nach Cache-Stabilität. **Was pro Abschnitt oder Frage wechselt, gehört nie in Block 1**, sonst schreibt jeder Seitenwechsel den Präfix neu (Gate: [page-chat-titles.test.mjs](../../tests/unit/page-chat-titles.test.mjs)).

| Ort | Inhalt |
|---|---|
| **Block 1** (je Kapitel gleich) | Figuren des Kapitels · letzte Buchbewertung · Abschnittstitel des Buchs ohne Markierung des aktuellen · Zeitstrahl · offene Kontinuitäts-Befunde |
| **Block 2** (je Abschnitt) | Lage des Abschnitts · Umfeld · Abschnittstext · Bearbeitungsstand · Änderungen seit Gesprächsbeginn · Ideen · frühere Szenen · Innenleben der genannten Figuren · Welt-Fakten und Stimmen · Recherche und Quellen · letztes Lektorat · weitere Figuren aus dem Text |
| **Vor der Frage** (je Frage, nicht gespeichert) | Buch-Kontext · weitere Figuren aus der Frage |

Alles läuft mit 5 min TTL. **Why nicht 1h:** ein übernommener Vorschlag ändert Block 2 ohnehin, Folgefragen kommen nach Minuten, und über Gespräche hinweg wurde Block 1 auf Prod kaum gelesen; der teurere Write lohnt erst ab rund 0,6 späten Lesern je Gespräch.

Der Abschnittstext trägt Absatzgrenzen als Leerzeilen (`htmlToTextForPrompt`), damit kein `original` über eine Absatzgrenze reicht; Diff und Fundstellen-Prüfung rechnen auf der kompakten `htmlToText`-Form. Gerade Anführungszeichen erscheinen im Prompt im Stil des Buchs ([page-chat-quotes.js](../../routes/jobs/chat/page-chat-quotes.js)): das Übernehmen gleicht sie ohnehin an, das Modell riet sonst, sie von Hand zu ersetzen.

- **Figuren** ([page-chat-figuren.js](../../routes/jobs/chat/page-chat-figuren.js)): Block 1 trägt die dem Kapitel zugeordneten (`figure_appearances`). Diese Zuordnung entsteht nur beim Analyselauf; fehlt sie, stehen alle Figuren des Buchs da, und die Karte zeigt `chat.figurenFallback`. Wen Abschnitt oder Frage beim Namen nennt und Block 1 nicht trägt, kommt als Stammzeile dazu (je höchstens 20). `mentionedFigureIds` ist strenger als der Erwähnungs-Index, sonst träfe «Tobias' Mutter» jedes «Mutter». **Why:** das Modell hielt eine längst eingeführte Figur für neu.
- **Titel** (`buildBookTitlesBlock`, `buildCurrentTitleLine`): aus der Titelliste leitet das Modell das Muster ab (Satzanfang, Länge, Ton); eine eigene Titel-Regel als Einstellung gibt es bewusst nicht. Gleicht eine Variante einem anderen Abschnittstitel, vermerkt der Job `titel_doppelt`, die Karte zeigt «Gibt es schon».
- **Ideen:** offene des Abschnitts und aller Kapitel seines Pfads mit `[#id]`, nur auf sie zielt `ideen_aenderungen`. Die offenen Ideen im übrigen Buch stehen nur zum Lesen dabei, nach Lage gruppiert.
- **Letztes Lektorat** (`buildPageChatLektoratLines`): offene Befunde als eine Zeile je Befund (Fehler vor Stil), Szenen-Bewertungen, Stilanalyse, Fazit. **Why Text:** als JSON trug ein Abschnitt mit über hundert Befunden mehr Zeichen als sein eigener Text. **Why Szenen:** über deren Kommentare spricht der Autor am häufigsten.
- **Umfeld:** Inhaltsangaben der drei Abschnitte davor und zwei danach ([inhaltsangaben.md](../inhaltsangaben.md#wer-die-angaben-liest)).
- **Recherche und Quellen** ([page-chat-recherche.js](../../routes/jobs/chat/page-chat-recherche.js)): nur was eindeutig an diesem Abschnitt hängt, also verknüpfte Einträge, Einträge mit Abgleich-Befund hier und hier zitierte Quellen. Nicht: Verknüpfungen am Kapitel (gälten für jeden Abschnitt darunter) und Beats (nur automatisch gefundene Fundstellen). **Why:** ohne Werkzeuge prüfte das Modell Fakten und Zitate sonst gegen nichts.
- **Innenleben** (`loadInnenleben`, aus dem Job `figur-innenleben`): auf den Stand des Abschnitts geschnitten, Späteres fehlt. **Why:** Motivation und Bogen im Figuren-Block umfassen das ganze Buch; ohne den Schnitt schreibt das Modell einer Figur Wissen zu, das sie hier noch nicht hat.
- **Zeitstrahl, Kontinuität, frühere Szenen** ([page-chat-kontext.js](../../routes/jobs/chat/page-chat-kontext.js)): Szenen nur solche vor dem Abschnitt mit Figuren, die er nennt, ohne Wertung und Kommentar (Kritik, kein Inhalt). **Why:** das Modell setzte Daten selbst fest, meldete offene Befunde als neu und kannte das bisherige Geschehen einer Figur nicht.
- **Welt-Fakten:** dieselbe Auswahl wie im Abschnitts-Lektorat ([lektorat.md](../lektorat.md#welt-fakten-als-prüfgrundlage)), gerahmt als automatisch erhoben, kein Kanon.
- **Stimmen** ([page-chat-stimmen.js](../../routes/jobs/chat/page-chat-stimmen.js)): zu höchstens drei Figuren bis zu fünf wörtliche Sätze und die Zahl der Abschnitte, in denen ihre typischen Wörter stehen. Ein Satz zählt nur, wenn der Begleitsatz direkt dahinter genau diese Figur nennt und kein «ich» enthält. **Why:** das Profil nennt auffällige Wörter, nicht ihre Seltenheit; «mehr nach ihm» wurde zur Karikatur.
- **Buch-Kontext** (nur mit Embedding-Endpunkt, `buildPageChatBookContext`): die semantisch nächsten Stellen aus anderen Teilen des Buchs, `jobs.page_chat.pre_rag_top_k` (Default 4, 0 = aus). Nur lesend: `original` stammt ausschliesslich aus dem Abschnitt. Ohne Treffer oder bei Backend-Fehler entfällt er.

### Budget

Anteile am `inputBudgetChars` des effektiven Providers, Zahlen in [page-chat-context.js](../../routes/jobs/chat/page-chat-context.js). **Why Deckel:** der Verlauf wächst nur; nach dem ersten Überlauf scheiterte jede weitere Nachricht der Session.

- **Abschnitt** höchstens 45 %, sonst `job.error.pageChatPageTooLarge`. Nie kappen: das liesse Vorschläge auf ungesehenen Text zu. Der Job prüft nach dem POST erneut, weil der Abschnitt bis zum Lauf wachsen kann.
- **Frage** höchstens 20 %, nur im POST geprüft. Eine überlange hinge sonst als offene Frage eine Stunde lang an jeder Folgefrage.
- **Zusatzblöcke** je 1 bis 5 % mit Boden und Decke (`KONTEXT_CAPS`); was abfällt, weist der Block aus.
- **Änderungen seit Gesprächsbeginn** als Wort-Diff `[-alt-] {+neu+}` (`formatPageChange`), nie als zweite Vollfassung. Ausgangsstand ist der Text der **ersten Runde** (`setOpeningPageText`), nicht der beim Öffnen der Karte.
- **Verlauf** hat einen Mindestplatz von bis zu 15 % (`historyReserve`). Reicht es nicht, schrumpfen Figuren und Zusatzblöcke mit gleichem Faktor (`shrinkKontextCaps`); Abschnitt, Ideen mit `[#id]`, Diff, Welt-Fakten und Regeln bleiben ganz. Erst danach fallen die ältesten Nachrichten weg (`history_trimmed`, Hinweis an der Antwort). Bleibt nichts: `job.error.pageChatContextFull`.

### Vorschläge

- **Nie im Antworttext.** Jede frühere Antwort trägt im Modellverlauf einen maschinellen Anhang mit ihren Vorschlägen samt Status ([lib/chat-history-note.js](../../lib/chat-history-note.js)), sonst schlägt das Modell Übernommenes erneut vor. Es schreibt den Anhang gern mit: der Prompt untersagt das, der Server entfernt ein Echo beim Speichern, beim Lesen und im Verlauf.
- **Höchstens 8 je Antwort**, Korrekturen extra bis 12 (`capVorschlaege`); der Rest zählt nur als `vorschlaege_gekappt`. **Why:** von 342 Vorschlägen auf Prod wurden 73 % nie angefasst.
- **`typ`:** `korrektur` (Fehler, kein neuer Inhalt) · `stil` (gleiche Aussage) · `ergaenzung` (neuer Inhalt, auch wenn er eine Idee einlöst). «Nur Korrekturen übernehmen» erfasst so nie neuen Text.
- **Fundstelle prüft der Server** ([page-chat-verify.js](../../routes/jobs/chat/page-chat-verify.js)) mit derselben Normalform wie der Browser (`countInText`): 0 Treffer → `match: 'not_found'`, mehrere → `'ambiguous'`. `match`, `applied` und `status` kann das Modell nicht setzen.
- **Metadaten der Antwort** liegen in `chat_messages.context_info`, keine eigene Spalte; `parse_fallback` + `lost_vorschlaege` melden nicht rettbares JSON an der Antwort.

**Zustände** (`_refreshVorschlagStates`, gegen den aktuellen Stand, im Edit-Modus gegen den Live-Editor), Vorrang von oben:

| Zustand | Bedeutung |
|---|---|
| selbst eingearbeitet (`_workedIn`) | mindestens 4 und 30 % der neuen Drei-Wort-Folgen stehen schon im Text; übernehmbar, aber ohne Marke und nicht in «Alle übernehmen» |
| nicht gefunden (`_notFound`) | stand nie im Text |
| veraltet (`_stale`) | stand da, jetzt nicht mehr |
| mehrdeutig (`_ambiguous`) | kommt mehrfach vor |

Ein übernommener Vorschlag wird wieder **offen** (samt PATCH), wenn sein Ersatz verschwunden ist und das Original wieder genau einmal dasteht (Undo, Fassung zurückgeholt).

**Marken im Text:** offene, eindeutige Vorschläge der letzten Antwort gehen über `Alpine.store('pageChat')` an die Leseansicht; mehrdeutige nicht, die Marke sässe an der falschen Stelle. Hover hebt die Stelle hervor (`locateInContainer`), Klick auf den Diff scrollt hin.

### Übernehmen

Nur mit `$app.canEdit()`; Lektoren sehen und verwerfen. Guards auf beiden Wegen: 0 Treffer, mehrere Treffer, Ersetzung ohne Wirkung. Ersetzt wird über den Kern des Lektorats ([html-find.js](../../public/js/utils/html-find.js), Regeln in [lektorat.md](../lektorat.md)).

- **Leseansicht:** Server-Write über `_loadApplyAndSave` mit `expectedUpdatedAt`. `saveApplying` wird **synchron vor dem ersten `await`** gesetzt (sperrt Bearbeiten und Fokus). Wechselt die Seite während des Speicherns, wird `applied` trotzdem gespeichert. Markiert den Abschnitt **nicht** als lektoriert.
- **Notebook-Edit-Modus:** Ersetzung im Live-Editor (`_applyTextReplacement`), Autosave und Undo wie beim Tippen. Ein Server-Write daneben liesse das contenteditable auf dem alten Stand, der nächste Autosave überschriebe die Übernahme still.
- **Fokusmodus:** blockiert (`chat.applyFocusBlocked`).
- **Auszeichnung** ([html-replace-rich.js](../../public/js/utils/html-replace-rich.js), nur dieser Chat): `*kursiv*`/`**fett**` wird zu Tags, quer zu bestehender Auszeichnung zu Klartext, nie zu Sternchen im Buch. Eine Leerzeile teilt den Absatz, nur in einem schlichten `<p>` (sonst `chat.paragraphSplitBlocked`); der neue Absatz erbt kein `data-bid`/`id`. Solche Vorschläge sind über die Karte nicht rückgängig zu machen (`chat.undoRich`).
- **Alle übernehmen** fasst eindeutige Vorschläge in **einen** Save, samt Entwürfen. **Rückgängig** nur, solange der Ersatz genau einmal unverändert dasteht.
- **Verwerfen** speichert `status: 'discarded'`; Übernehmen hebt es auf, Übernommenes lässt sich nicht verwerfen (409).
- **Bearbeiten / «Anpassen»:** der bearbeitete Text wird zum `ersatz` (Rückgängig, Marken und Verlaufsnotiz suchen ihn), der KI-Text bleibt als `ersatz_ki`. **Why:** Szenen-Vorschläge wurden auf Prod meist von Hand in eigener Stimme umgeschrieben.
- **Rechte:** beide PATCH-Routen verlangen Besitz der Session **und** Buchzugriff (`guardBook`, lektor). Scheitert ein PATCH, steht `chat.statusNotSaved` am Vorschlag bzw. geht «verworfen» zurück. Ein gescheitertes Übernehmen meldet `chat.proposal` `failed` mit Grund ([usage-events.md](../usage-events.md)).
- **Titel:** «Übernehmen» läuft über `renameCurrentPage`.

### Logik prüfen (Abschnitts-Chat)

Zwei Schnellaufträge halten den Abschnitt gegen den **aktuellen Text des ganzen Buchs**: «Logik prüfen» (`mode: 'logik'`, ganzer Abschnitt) und «Folgen prüfen» (`mode: 'folgen'`, was die Änderungen seit Gesprächsbeginn anderswo auslösen; sichtbar, sobald ein Vorschlag übernommen ist).

- **Weg:** `mode` im POST ([page-chat-mode.js](../../routes/jobs/chat/page-chat-mode.js)) steht als `context_info.page_chat_mode` an der Frage («Erneut fragen» und Nachtrag behalten ihn) und wählt den agentischen Lauf ([page-logik-agent.js](../../routes/jobs/chat/page-logik-agent.js), Job-Typ `chat`). Provider ohne Werkzeuge → `422 PAGE_CHAT_MODE_UNAVAILABLE`. **Why kein klassischer Rückfall:** mit ein paar Passagen liesse sich «stimmig» nicht verantworten.
- **Analysedaten sind kein Beleg,** nur Wegweiser: sie hinken dem Text hinterher. Ein Widerspruch besteht zwischen zwei Textstellen.
- **Zitatprüfung:** jeder Befund kommt über `propose_widerspruch` ([page-logik-befunde.js](../../routes/jobs/chat/page-logik-befunde.js)). Beide Zitate müssen im gespeicherten Text stehen, sonst geht der Aufruf als Fehler ans Modell zurück. Höchstens 8 je Antwort.
- **Ergebnis** in `context_info.logik_befunde` (Fragment [chat-logik-befunde.html](../../public/partials/chat-logik-befunde.html)). Je Widerspruch eine Behebung: Ersetzung im Abschnitt, sonst eine Idee am anderen Abschnitt (nur editor), beide mit der Nummer in `befund`. Ohne Behebung bietet die Karte «Als Idee festhalten». Im Verlauf reisen die Befunde als Notiz mit (`formatBefundeNote`), damit «Widerspruch 2» auch klassisch seinen Bezug behält.
- **Kontext:** die zwei Abschnitte davor im Volltext (höchstens 15 %, nie gekürzt). Der Prompt verlangt, jede Figur einzeln nach früheren Aussagen und Haltungen abzusuchen. **Why:** von sich aus sucht das Modell nur nach Namen und Gegenständen.
- **Umfang statt Gesamturteil:** `context_info.logik_umfang` zählt der Server; gelesen ist ein Abschnitt erst, wenn er ganz vorlag. **Why:** Läufe über denselben Abschnitt finden Verschiedenes, ein «stimmig» ohne Umfang läse sich wie eine Prüfung des ganzen Buchs.
- **Kosten:** Runden- und Token-Deckel des Buch-Chats, Denk-Tiefe `ai.claude.effort.pagechat`; Werkzeuge ohne Bezug zur Logik hält der Job zurück (`WITHHELD_TOOLS`).

### Gates

- **Job:** [page-chat.test.js](../../tests/unit/page-chat.test.js) (Parsing, Budget, Verlauf, Fundstellen), [ideen-prompt.test.mjs](../../tests/unit/ideen-prompt.test.mjs) (Job befüllt den Builder), [page-chat-word-diff.test.mjs](../../tests/unit/page-chat-word-diff.test.mjs), [page-chat-quotes.test.mjs](../../tests/unit/page-chat-quotes.test.mjs), [page-chat-weltfakten.test.js](../../tests/integration/page-chat-weltfakten.test.js), [page-chat-stimmen.test.js](../../tests/integration/page-chat-stimmen.test.js) + [.test.mjs](../../tests/unit/page-chat-stimmen.test.mjs)
- **Übernehmen:** [html-find-tolerant.test.mjs](../../tests/unit/html-find-tolerant.test.mjs), [html-replace-rich.test.mjs](../../tests/unit/html-replace-rich.test.mjs), [page-chat-states.test.mjs](../../tests/unit/page-chat-states.test.mjs), [page-chat-apply.spec.js](../../tests/e2e-app/page-chat-apply.spec.js)
- **Logik:** [page-logik.test.js](../../tests/unit/page-logik.test.js), [page-chat-mode-route.test.js](../../tests/integration/page-chat-mode-route.test.js), [page-chat-logik.spec.js](../../tests/e2e-app/page-chat-logik.spec.js)
