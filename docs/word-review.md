# Word-Rücklauf (Änderungsverfolgung mit Word)

Mitautorinnen und Verlagslektorat arbeiten in Word mit eingeschalteter Änderungsverfolgung. Der Rundweg: **Word-Export** (auf Wunsch mit den offenen Vorschlägen und Kommentaren als Word-Änderungen) → Bearbeitung in Word → **Rücklauf einlesen**. Jede Änderung wird ein Vorschlag am Block, jeder Word-Kommentar ein Kommentar. Angenommen und abgelehnt wird in der App.

Es gibt **keine Änderungsverfolgung beim Tippen** in der App. Die Markierung lebt nie im Abschnitts-HTML: Vorschläge sind Datensätze (Block, Stelle, Ersatz, Urheber, Datum). **Why:** eine Markierung im HTML liefe durch jeden Leseweg (KI-Prompts, Statistik, PDF/EPUB, Suche, Sync) und müsste dort überall herausgefiltert werden. Als Datensatz erreicht eine Löschung, die noch niemand angenommen hat, keinen dieser Wege.

## Datenmodell (Migration 410)

- **`review_imports`**: ein Rücklauf je eingelesener Datei. Spalten `book_id` (FK books CASCADE), `created_by` (FK app_users SET NULL), `filename`, die Zähler `suggestion_count`/`comment_count`/`unmatched_count`, `report_json` (was sich nicht zuordnen liess), `created_at`.
- **`share_comments`** trägt die Zeilen, im selben Vorschlagsmodell wie der Review über den Share-Link ([share-link.md](share-link.md#änderungsvorschläge)). Herkunft ist **genau eine** von `share_token` (Link) oder `import_id` (Rücklauf, FK CASCADE), erzwungen per CHECK. `suggestion_kind` unterscheidet `replace` (Stelle im Block ersetzen), `insert_after` (neuer Absatz hinter dem Block, `suggestion_text` mit `\n\n` je Absatz) und `delete_block` (Block löschen, `anchor_quote` = ganzer Blocktext). `reader_name` = Word-Autor, `created_at` = Word-Datum.
- Owner-Aktionen je Zeile grenzen per Herkunft ein (`_origin` in [db/share-comments.js](../db/share-comments.js): Token oder `{ importId }`). Ein Import gehört seinem Importeur wie ein Link seinem Ersteller. Der Buch-Owner sieht und entscheidet alle ([routes/share/api.js](../routes/share/api.js)#`_commentAccess`).
- Konto-Löschung: `review_imports.created_by` steht in `USER_REF_PLAN` (SET NULL). Buch-Migration (`.swbook`): `review_imports` steht vor `share_comments` in `WERK_TABLES`.

## Export: Lesezeichen und Änderungen

[lib/export-builders/docx-review.js](../lib/export-builders/docx-review.js), eingehängt in [docx.js](../lib/export-builders/docx.js):

- **Jeder Absatz und jede Überschrift trägt ein verstecktes Lesezeichen `_sw_<data-bid>`**, auch ohne Rücklauf-Option. Der Walker reicht dafür `bid` am Block durch ([html-walker/walk.js](../lib/pdf-render/html-walker/walk.js)). Word behält versteckte Lesezeichen beim Speichern; über sie findet der Import den Block wieder, auch wenn der Text sich geändert hat.
- Die Dokument-Eigenschaften tragen `schreibwerkstatt.bookId` und `schreibwerkstatt.exportedAt`. Stammt ein Rücklauf aus einem anderen Buch, nennt die Vorschau das (`foreignBook`), und die Lesezeichen zählen nicht: zugeordnet wird nur über den Text.
- **`include_review: true`** an `POST /jobs/docx-export` gibt die offenen Vorschläge (Link-Leser und frühere Rückläufe) als `w:del`/`w:ins` mit Urheber und Datum mit, offene verankerte Kommentare als Word-Kommentare samt Antworten. Sichtbarkeit wie in den Owner-Leisten: der Buch-Owner alle, sonst die eigenen Links und Importe (`openThreadsForExport` in [db/review-imports.js](../db/review-imports.js)). Nur auf dem Live-Text, nicht beim Export einer Fassung: deren Stellen passen nicht. Rolle mindestens `editor`.
- Eine Stelle, die nicht genau einmal im Block steht, bleibt als Änderung weg (die nächstgelegene zum gespeicherten Offset gewinnt bei Mehrdeutigkeit). Revisions-IDs beginnen bei 100000, damit sie nicht mit den Lesezeichen-IDs kollidieren.
- **Zeilenumbruch** (`<br>`) wird in Word ein `w:br`. Die gespeicherten Stellen liegen auf dem Klartext wie `textContent` im Browser, wo ein Umbruch kein Zeichen hat; Export und Import zählen ihn darum beide mit Breite null. Liegt er in einer exportierten Stelle, wird er mit ihr als gelöschter Umbruch markiert.

## Import

`POST /jobs/word-review/preview?book_id=&filename=` (synchron, schreibt nichts) und `POST /jobs/word-review?…` (Job-Queue, Typ `word-review`, Modell-Klasse «ohne Modell»). Body ist die rohe `.docx`-Datei, bis 50 MB, Rolle mindestens `editor` ([routes/jobs/word-review.js](../routes/jobs/word-review.js)). Login, Rolle und Dateiendung werden geprüft, bevor der Body gelesen wird.

1. **Lesen** ([lib/docx-review/parse.js](../lib/docx-review/parse.js)): eigener OOXML-Parser über JSZip mit den Zip-Deckeln des Manuskript-Imports. Mammoth taugt nicht, es verwirft `w:del`. Je Absatz Lesezeichen, Textsegmente gleich/eingefügt/gelöscht mit Urheber und Datum, Zeilenumbrüche (nur als Wortgrenze, ohne Zeichen; ein eingefügter wird im Ersatz ein Leerzeichen, ein gelöschter wird mit Urheber gemerkt), eingefügte und gelöschte Absatzmarken, Kommentar-Bereiche, Zahl der Formatänderungen. Kommentare samt Antwort-Kette aus `commentsExtended.xml`.
2. **Ableiten** ([lib/docx-review/derive.js](../lib/docx-review/derive.js)) gegen die aktuellen Blöcke ([blocks.js](../lib/docx-review/blocks.js), über die Content-Store-Facade geladen):
   - Absatz → Block über das Lesezeichen (nicht bei `foreignBook`). Fehlt es, über den Text: der Originaltext des Absatzes muss in genau einem Block stehen (mindestens 20 Zeichen oder ganzer Block).
   - Änderungen innerhalb eines Absatzes werden auf Wortgrenzen erweitert, benachbarte zusammengelegt und so lange vergrössert, bis die Stelle im aktuellen Block **eindeutig** ist (`replace`). Wächst eine Stelle dabei über eine benachbarte Änderung, werden beide ein Vorschlag. Der Ersatztext wird aus den Grenzen im Original abgeleitet und enthält alle Änderungen dazwischen. Steht der Originaltext so nicht mehr im Block, wurde er seit dem Export geändert: Bericht `changed`, kein Vorschlag.
   - Ein neuer Absatz (nur eingefügter Text) wird `insert_after` am vorangehenden zugeordneten Block. Ein ganz gelöschter Absatz wird `delete_block`. Strukturänderungen am bestehenden Text werden nicht übernommen, sondern als Bericht `structure` gemeldet: eine gelöschte Absatzmarke mit verbleibendem Text (zwei Absätze verschmolzen) und eine eingefügte Absatzmarke, auf die wieder Originaltext folgt (Absatz geteilt).
   - Bereits vorhandene Vorschläge und Kommentare des Buchs werden übersprungen: Bericht `duplicate`. Verglichen wird gegen alle, auch erledigte Kommentare und entschiedene Vorschläge, damit ein erneuter Import derselben Datei nichts zurückholt, was in der App schon abgeschlossen ist. Ein Vorschlag gilt als vorhanden bei gleichem Block, gleicher Stelle und gleichem Text, oder wenn er der auf Wortgrenzen erweiterte Zuschnitt eines vorhandenen ist (exportiert «Hund» → «Katze», zurück «Hund,» → «Katze,»). Ein Kommentar gilt als vorhanden bei gleichem Block und gleichem Text. In Word neu geschriebene Antworten auf einen solchen Kommentar werden an den bestehenden Faden gehängt (Herkunft: dieser Rücklauf).
   - Ein in Word **gelöschter Zeilenumbruch**, der nicht in einer geänderten Stelle liegt, wird als Bericht `linebreak` gemeldet (mit dem Wort links und rechts), nicht als Vorschlag: im Blocktext hat `<br>` kein Zeichen, Zitat und Ersatz wären gleich, und die Übernahme fände ihn schon «angewandt». Liegt er in einer geänderten Stelle, gehört er zu deren Vorschlag.
   - Formatänderungen werden gezählt, nicht übernommen (`format`). Ein Kommentar ohne zuordenbare Stelle wird trotzdem angelegt (ohne Anker) und zusätzlich im Bericht (`comment`) gemeldet; er zählt damit auch in `unmatched`.
3. **Anlegen** in einer Transaktion (`createImport`), danach `emitBookMeta(bookId, 'comments')`: die Leisten laden live nach.

Die Vorschau zeigt die Zähler je Art (Ersetzungen, neue und gelöschte Absätze, Kommentare, dazu neue Antworten auf vorhandene Kommentare, sobald es welche gibt), die Urheber und den Bericht. Eingelesen wird erst auf Knopfdruck; der Knopf geht, sobald es Vorschläge, Kommentare oder neue Antworten gibt — auch ein Rücklauf, der nur Antworten bringt, lässt sich einlesen.

## Annehmen und ablehnen

- **Einzeln** in den zwei Owner-Leisten (Notebook-Leseansicht und Bucheditor), wie jeder Review-Vorschlag ([share-link.md](share-link.md#änderungsvorschläge)). `applySuggestionToHtml` ([comment-suggestion.js](../public/js/editor/comment-suggestion.js)) kennt die drei Arten: `insert_after` setzt Klartext-Absätze hinter den Block, `delete_block` entfernt ihn nur, wenn sein Text noch dem Zitat entspricht (sonst `quoteGone`). Die Karte zeigt die Herkunft («Aus Word: Datei») und je Art eine eigene Beschriftung. Antworten auf Importzeilen laufen über `POST /share/api/comments/:id/replies`.
- **Alle eines Abschnitts** (nur Notebook-Leseansicht, Knopf im Leistenkopf ab zwei Vorschlägen): die sichtbaren offenen Vorschläge des Abschnitts ohne geänderte Stelle. Sie werden nacheinander angewandt, der Abschnitt wird **einmal** mit Versionsprüfung gespeichert, danach jeder Entscheid festgehalten ([comment-suggestion-bulk.js](../public/js/editor/comment-suggestion-bulk.js)). Was nicht mehr eindeutig passt, bleibt offen und wird gezählt.
- **Alle eines Rücklaufs** (Word-Export-Karte): zuerst eine Fassung «Vor Word-Rücklauf …» als Rückweg, dann je Abschnitt derselbe Bündel-Weg. Die Abschnitte liefert `GET /share/api/review-imports/:id/open` (`page_id` über `resolveBidsToPages`). Gerechnet wird im Browser, nicht auf dem Server, aus demselben Grund wie beim einzelnen Vorschlag: die tolerante Textsuche braucht den Browser-Parser.
- **Rücklauf entfernen** (`DELETE /share/api/review-imports/:id`) nimmt die offenen Vorschläge, Kommentare und Antworten mit. Bereits übernommener Text bleibt.

## Oberflächen

| Oberfläche | Was |
|---|---|
| Word-Export-Karte, Bereich «Änderungen mit Word austauschen» ([docx-review.html](../public/partials/docx-review.html), [docx-review-slice.js](../public/js/cards/docx-review-slice.js)) | Schalter für den Export, Rücklauf einlesen mit Vorschau, Liste der Rückläufe mit «Alle annehmen» und Entfernen |
| Notebook-Leseansicht | einzeln entscheiden, «Alle annehmen» je Abschnitt. Kommentare ohne Anker zeigt sie nicht: ihr allgemeiner Bereich nimmt nur Kommentare eines Abschnitts-Links |
| Bucheditor | einzeln entscheiden (geteilter Kern der Leisten); Kommentare ohne Anker erscheinen nur hier, im allgemeinen Bereich der Leiste |
| Share-Reader-View | zeigt Importzeilen **nie**: er liest über das Link-Token. Auch eine Word-Antwort, die an einem Link-Kommentar hängt, sieht nur der Owner |
| Focus-Editor | nur ein Hinweis beim Einstieg aus der Leseansicht, einmal je Abschnitt («N offene Änderungsvorschläge … in der Leseansicht»). Die Leiste der Leseansicht hört auf das Einstiegs-Ereignis, der stabilisierte Focus-Code bleibt unberührt. Gesperrt wird nichts. |

Owner-Routen: `GET /share/api/review-imports?book_id=` (Buch-Owner alle, sonst die eigenen; Rolle mindestens `editor`), `GET …/:id/open`, `DELETE …/:id` ([routes/share/review-imports.js](../routes/share/review-imports.js)).

## Tests

- Export, Rückweg und Zuordnung (mit und ohne Lesezeichen, fremdes Buch, gelöschter Absatz, geänderte Stelle, geteilter Absatz, mehrere Änderungen in einem Wort, Zeilenumbruch samt allein gelöschtem, Dubletten samt neuer Antworten): [tests/unit/docx-review.test.mjs](../tests/unit/docx-review.test.mjs).
- Vorschau, Job, Leiste, Antworten/Entscheide, ACL (auch vor dem Body-Parser), Datei aus fremdem Buch mit kollidierenden Block-IDs (zugeordnet über den Text), erneuter Import mit neuen Antworten und erledigten Fäden, Entfernen, Export mit Änderungen: [tests/integration/word-review.test.js](../tests/integration/word-review.test.js).
- Echte App: einlesen in der Export-Karte und im Notebook alle annehmen; Rücklauf nur mit neuen Antworten (Vorschau zählt sie, Einlesen geht): [tests/e2e-app/word-review.spec.js](../tests/e2e-app/word-review.spec.js).
- Die drei Arten in `applySuggestionToHtml`: [tests/unit/comment-suggestion.test.mjs](../tests/unit/comment-suggestion.test.mjs). `.swbook`-Rundweg: [tests/integration/book-import.test.js](../tests/integration/book-import.test.js).
- **Testdaten** erzeugt [tests/fixtures/docx-review-fixture.js](../tests/fixtures/docx-review-fixture.js) zur Laufzeit aus dem Demo-Buch: echter Export, danach eine simulierte Word-Überarbeitung (`w:del`/`w:ins` zweier Urheber, neuer Absatz, Kommentar mit Antwort). Kein Binär-Fixture im Repo.
