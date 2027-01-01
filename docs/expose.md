# Exposé

Bucheinstellungen → Reiter **Exposé** (Palette: «Exposé erstellen»). Erstellt aus dem Manuskript die Unterlagen für Agenturen und Verlage. Liest nur — schreibt nie in den Buchtext und nie von sich aus in die Publikationsdaten.

| Profil (`exposeProfil(buchtyp)`) | Buchtypen | KI-Felder |
|---|---|---|
| `narrativ` | alle erzählenden (Default, auch ohne Buchtyp) | Logline, Kurzinhalt (≤ ⅓ Seite), Synopse **mit Ende**, Figurenliste `[{fig_id, text}]` (ohne Figurenkatalog leer, Hinweis `expose.warn.keineFiguren`), Klappentext-Vorschlag **ohne Ende** |
| `sachlich` | sachbuch, essay, blog, wissenschaft | Logline, Kurzbeschreibung, Alleinstellung, Gliederung `[{chapter_id, text}]`, Klappentext-Vorschlag |
| — | lyrik, tagebuch, journalismus | kein Exposé: Reiter und Palette-Eintrag ausgeblendet, Job antwortet `EXPOSE_BUCHTYP` |

Die «kein Exposé»-Liste steht dreimal (`EXPOSE_HIDDEN_BUCHTYPEN` im Prompt-Modul, `EXPOSE_BUCHTYP_EXCLUDED` im Job-Precheck, `hiddenForBuchtyp` der Palette — die Registry bleibt importfrei); [tests/unit/expose-prompt.test.mjs](../tests/unit/expose-prompt.test.mjs) hält alle drei gegen `exposeProfil()` deckungsgleich.

## Nichts doppeln

Das Exposé speichert **nur, was neu entsteht**. Alles andere wird live gelesen und dort gepflegt, wo es hingehört:

| Angabe | Quelle |
|---|---|
| Titel | `books.name` |
| Untertitel, Autor, Co-Autoren, Vita | `book_publication` |
| Genre, Erzählperspektive, Erzählzeit, fertig? | `book_settings` |
| Umfang (Normseiten) | `page_stats` (Summe `chars` / 1500, [lib/normseite.js](../lib/normseite.js)) |
| Zielgruppe, Vergleichstitel | `book_publication.zielgruppe` / `.vergleichstitel` (Reiter Publikation) |
| **Klappentext** | `book_publication.description` — der einzige Ort ([publikation-export.md](publikation-export.md)) |
| Figurennamen in der Liste | Figurenkatalog über `fig_id` (`x-entity-ref`) — eine umbenannte Figur heisst auch im Exposé richtig |

Der Lauf zeigt seinen Fortschritt über `x-job-progress` an der Kartenkante (eigener Poller `_exposePollTimer`), «Abbrechen» steht in der Job-Leiste, und hängt sich nach Reload oder Kartenwechsel wieder an einen laufenden Job (`_exposeAttach`). Die Fassungs-Liste ist die geteilte Lauf-Zeile (`run-history-row`, `exposeRunRow`): Öffnen lädt den Lauf in den Reiter, Löschen steht in der Zeile, auch beim einzigen Lauf.

Im Reiter ist das Feld «Klappentext des Buchs» dieselbe Spalte wie im Reiter Publikation. «Als Klappentext übernehmen» setzt nur dieses Formularfeld; gespeichert wird es wie alles andere über den Speichern-Knopf der Karte. Die Exposé-Texte (Autorfassung) laufen über denselben Knopf (`saveExpose`, Pfad `expose` in [save-paths.js](../public/js/book/book-settings/save-paths.js)). Endet ein neuer Lauf, während die Autorfassung ungespeichert ist, bleibt sie offen; der Lauf landet in der Historie (Hinweis `expose.newRunBehindEdits`).

## Job `POST /jobs/expose` (Mindestrolle editor)

[routes/jobs/expose.js](../routes/jobs/expose.js), Prompts [public/js/prompts/expose.js](../public/js/prompts/expose.js).

1. **System-Prompt:** Persona + `getResearchPromptContext` (Sprachnorm, Buchtyp-Zusatz, Angaben des Autors, Hauptland) + `JSON_ONLY` — ohne Lektorats-Persona und Stilprofil: das Exposé beschreibt, es korrigiert nicht.
2. **Ein Durchgang**, wenn der fertige Prompt ins Budget passt: Volltext (`basis: 'single'`). **Sonst**, bei erzählenden Büchern, die Inhaltsangaben je Abschnitt ([inhaltsangaben.md](inhaltsangaben.md)) gruppiert nach Kapitel — ohne eigenen KI-Call, nur wenn jeder Abschnitt mit Text eine frische Angabe hat und der Prompt ins Budget passt (Grund im Log). **Andernfalls** (und beim Sachbuch, dessen Argumentation die neutrale Angabe nicht trägt) Inhaltsangaben je Kapitel(-Teil) und daraus das Exposé. Beide Verdichtungen heissen `basis: 'multi'`. Passen die Inhaltsangaben je Kapitel zusammen nicht in den Exposé-Prompt (viele Kapitel, kleines Kontextfenster), werden aufeinanderfolgende Angaben gruppenweise zusammengezogen (`buildExposeCondensePrompt`, Gruppen bis `perChunk`), höchstens drei Runden; passt es dann noch nicht, endet der Job mit `job.error.exposeTooLong` statt im Preflight des letzten Calls. Die Inhaltsangaben sind **intern** (keine UI) und liegen in `expose_synopsis_cache`, geschlüsselt nach Signatur des gesendeten Prompts (trägt Kapiteltext, Modell, System) — keine Kapitel-FK, kein Sentinel für kapitellose Abschnitte; nicht mehr benutzte Signaturen (auch die der Verdichtungen) räumt jeder Lauf über Kapitel ab, ein Volltext-Lauf alle; der Weg über die Angaben je Abschnitt lässt sie liegen, weil er beim ersten veralteten Abschnitt auf die Kapitel zurückfällt. Sie sind als Baustein für weitere Funktionen gedacht (Reihen-Kontext).
3. **Eckdaten** gehen als Fakten des Autors in den Prompt (`<eckdaten>`) und werden nicht zurückgegeben. Der Umfang kommt wie im Reiter und im Word-Export aus `page_stats`, nicht aus dem geladenen Text — sonst nennte der Prompt eine andere Normseitenzahl, als der User sieht.
4. **Prüfung:** `aiCall` wirft bei `truncated`; danach müssen alle Textfelder des Profils gefüllt sein (sonst `job.error.exposeIncomplete`, keine Zeile). Figuren-/Kapitel-IDs müssen aus der vorgelegten Liste stammen, andere fallen heraus (Warnung `expose.warn.figurenDropped`/`kapitelDropped`).
5. **Hinweise** (nicht blockierend, in `warnungen_json`): zum Ergebnis (verworfene IDs, kein Figurenkatalog) und zum Stand des Buchs (nicht als fertig markiert — Agenturen erwarten ein abgeschlossenes Manuskript —, Anteil am Zielumfang). Die Stand-Hinweise rechnet jeder Lauf neu (`standWarnungen`), auch bei unveränderter Eingabe: das Ziel steht nicht in der Signatur.
6. **Historie:** `book_exposes`, eine Zeile pro Lauf. Gleiche Eingabe-Signatur wie der jüngste Lauf → kein KI-Call, keine zweite Zeile (nur die Stand-Hinweise werden aufgefrischt), Ergebnis `unchanged`. Der Lauf gilt dann als für den aktuellen Text bestätigt: `checked_at` (Migration 0417) rückt auf jetzt, `created_at` bleibt. Der [Druckreife-Check](druckreife.md#prüfziel-export-oder-einreichung) vergleicht «Exposé veraltet» gegen diesen Stempel (ohne Bestätigung gilt `created_at`).

**Cache-Versionierung:** die Signaturen hashen die gesendeten Prompts. `prompts/expose.js` fliesst bewusst **nicht** in `_promptsContentHash` — eine Wortlaut-Änderung hier verwirft keine anderen persistenten Caches, und die eigenen invalidieren sich über den geänderten Prompt-Text von selbst.

## Routen `/expose/:book_id` (Mindestrolle editor)

[routes/expose.js](../routes/expose.js): `GET` (jüngster Lauf, Historie ohne Ergebnis, Normseiten) · `GET /:id` · `PATCH /:id` `{ edited }` bzw. `{ edited: null }` · `DELETE /:id` · `GET /:id/docx`.

Die **Autorfassung** ändert nur Wortlaut: Textfelder des Profils und die Texte vorhandener Listeneinträge. Welche Figur bzw. welches Kapitel vorkommt, bestimmt der KI-Lauf (`normalizeEdited`). Die KI-Fassung bleibt daneben erhalten («KI-Fassung wiederherstellen»).

**Word** ([lib/expose-docx.js](../lib/expose-docx.js)): eigenes Dokument durch denselben Word-Builder wie das Manuskript (kapitelloser Abschnitt, keine Titelseite, 1,5-zeilig). Eckdaten (inkl. Erzählperspektive beim Roman-Exposé, Labels aus [narrative-options.js](../public/js/book/narrative-options.js) wie im Reiter), Namen, Klappentext und Vita werden beim Export live gelesen; Beschriftungen in der Buchsprache. Offene, ungespeicherte Änderungen sind nicht enthalten — der Reiter bietet den Download erst nach dem Speichern an. Am Ende steht der Abschnitt «Kontakt» mit den Kontaktdaten des Buch-Owners, auch wenn ein Mitarbeiter lädt ([einreichungen.md](einreichungen.md#kontaktdaten)); ohne Daten entfällt er. Exposé und Synopse für ein Buch baut [lib/expose-docx-book.js](../lib/expose-docx-book.js) (`exposeDocxForBook`, `synopsisDocxForBook`) — denselben Weg nehmen der Download hier und das [Unterlagen-Paket](einreichungen.md#unterlagen-paket) der Einreichungen.

## Tests

[tests/integration/expose.test.js](../tests/integration/expose.test.js) (Single-/Multi-Pass, Verdichtung + Abbruch bei Überlänge, Cache und Abräumen, keine Doppelzeile, Stand-Hinweise, Umfang aus `page_stats`, ohne Figurenkatalog, Pflichtfelder, Buchtyp-Gate, Routen inkl. ACL und Word) · [tests/unit/expose-prompt.test.mjs](../tests/unit/expose-prompt.test.mjs) (Profile, Listen-Gleichheit, Prompt-Wirkung, Schema == Pflichtfelder, Verdichtung, Gruppen, Hinweis-Reihenfolge) · [tests/e2e-app/expose-tab.spec.js](../tests/e2e-app/expose-tab.spec.js) (Reiter, Fassungs-Liste) · [tests/e2e-app/job-progress-cancel.spec.js](../tests/e2e-app/job-progress-cancel.spec.js) (Fortschritt + Abbrechen).
