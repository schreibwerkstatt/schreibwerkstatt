# Druckreife-Check

Die Karte zeigt pro Buch, was vor einem PDF-, EPUB- oder Word-Export oder vor einer Einreichung noch offen ist. Der Check ist deterministisch und ruft keine KI auf. Jede Zeile führt zur Fundstelle: zum Abschnitt (mit Hervorhebung des Textes, wo er wörtlich im Abschnitt steht), zum Kapitel oder zur Karte, in der man den Punkt erledigt.

Die Karte gehört zur Gruppe «Export» (Feature-Key `druckreife`, Hash `#…/druckreife`) und steht jedem offen, der das Buch mindestens lesen darf. Ein Export wird nie gesperrt. Die Prüfung informiert nur.

## Schweregrade

| Stufe | Signal (`kind`) | Quelle |
|---|---|---|
| block | `todo`: offenes Todo-Kästchen | Seiten-HTML, Selektoren aus [todo-html.js](../public/js/editor/shared/todo-html.js) |
| block | `xref`: Querverweis ohne Ziel | `applyXrefsInGroups().unresolved` ([lib/xref-render.js](../lib/xref-render.js)) |
| block | `cite`: Beleg oder Zitat auf eine Quelle, die nicht existiert oder nicht zugeordnet ist | `collectCiteIndex` ([cite-html.js](../public/js/sources/cite-html.js)) gegen `listSources(…, { includeArchived: true })` |
| block | `emptyPage`: Abschnitt ohne Text, Bild, Tabelle, Code oder Trenner | Seiten-HTML |
| block | `isbnInvalid`: ISBN mit falscher Prüfziffer | `isValidIsbn13` |
| hint | `bookNotFinished`: Buch nicht als fertig markiert | `book_settings.is_finished` |
| hint | `editStatus`, `editStatusStale`: Abschnitt nicht auf der letzten Stufe oder seither bearbeitet | [Bearbeitungsstand](bearbeitungsstand.md) |
| hint | `editStatusUnset`: im Export-Umfang ist kein Stand gepflegt. Es erscheint eine einzige Sammelzeile statt einer Zeile je Abschnitt, und nur, wenn das Buch nicht fertig ist und der Betrachter selbst schon irgendwo einen Stand gesetzt hat (`userUsesEditStatus`). Wer das Feature nicht nutzt, bekommt keinen Dauerhinweis | dito |
| hint | `comment`, `suggestion`: offener Leser-Kommentar, offener Textvorschlag, aus Share-Links und Word-Rückläufen ([word-review.md](word-review.md)) | `share_comments` ([db/druckreife.js](../db/druckreife.js)) |
| hint | `idee`: offene Idee am Buch, Kapitel oder Abschnitt | Ideen-Board |
| hint | `pubMissing`, `isbnUnchecked`: leere Publikationsdaten (Cover, ISBN, Klappentext, Keywords, Autorname, Vita) oder eine ISBN, die nicht prüfbar ist | `book_publication` |

Bei journalistischen Büchern entfallen die Publikationsfelder.

## Prüfziel: Export oder Einreichung

Oben in der Karte wählen Reiter das Ziel (`?target=export|submission`, Default `export`, ein anderer Wert ergibt `400`). Die Signale des Textstands (Todos, Querverweise, Belege, leere Abschnitte, Stand, Kommentare, Ideen) gelten für beide Ziele. Verschieden ist der Rest:

- **Export** prüft die Publikationsdaten eines Buchs, das erscheint: Cover, ISBN, Klappentext, Keywords, Autorname, Vita.
- **Einreichung** prüft, was ein Verlag oder eine Agentur zu sehen bekommt: Klappentext, Autorname, Vita, Zielgruppe und Vergleichstitel (`SUBMISSION_PUB_FIELDS`). Cover und ISBN entfallen, weil sie Sache des Verlags sind. Dazu kommt die Sektion «Einreichung»:

| Stufe | Signal (`kind`) | Quelle |
|---|---|---|
| hint | `exposeMissing`: kein Exposé zu diesem Buch | `book_exposes` (jüngstes des Users); entfällt bei Buchtypen ohne Exposé (`EXPOSE_HIDDEN_BUCHTYPEN`) |
| hint | `exposeStale`: Abschnitte seit dem letzten Exposé bearbeitet (Zahl = Abschnitte mit `updated_at` nach `checked_at` des Laufs; ein Lauf mit unveränderter Eingabe bestätigt das Exposé, [expose.md](expose.md)) | dito |
| hint | `contactMissing`: keine Kontaktdaten beim Buch-Owner, also keine in den Unterlagen. Für andere Betrachter trägt die Zeile `foreign: true` und keine Aktion: sie können die Daten des Owners nicht nachtragen | `app_users.contact_json` des Owners über [lib/book-contact.js](../lib/book-contact.js) ([einreichungen.md](einreichungen.md#kontaktdaten)) |

Die Aktionen führen zum Exposé-Reiter der Buch-Einstellungen bzw. zu den Kontaktdaten im Profil. Der Hinweisstreifen nimmt das Ziel der Karte, in der er steht (`STRIP_HOSTS`): in den Exporten `export`, in den Einreichungen `submission`. Der Store hält einen Stand für ein Buch und ein Ziel; wechselt eines davon, lädt er neu.

## Export-Umfang

Geprüft wird nur, was der Export auch ausgibt: Kapitel, die vom Export ausgeschlossen sind, fallen samt Unterkapiteln weg (`excludedChapterIds`, aus [lib/chapter-exclusion.js](../lib/chapter-exclusion.js), dieselbe Logik wie beim Export). Die Karte nennt in einem Satz, wie viele ausgeschlossene Kapitel nicht geprüft wurden. Kommentare und Ideen an Abschnitten ausserhalb des Umfangs zählen nicht mit.

Querverweise und Belege werden direkt im Seiten-HTML gesucht, nicht über die Indextabellen. Diese legen für ein Ziel, das es nicht mehr gibt, gar keine Zeile an.

## Sichtbarkeit

Ideen sind user-privat. Jeder sieht nur die eigenen offenen Ideen. Kommentare und Vorschläge sieht der Buch-Owner aus allen Share-Links und Word-Rückläufen, alle anderen nur die aus Links und Rückläufen, die sie selbst angelegt haben.

## Code

- Route `GET /druckreife/:book_id?target=…` ([routes/druckreife.js](../routes/druckreife.js)): Viewer-Guard über `aclParamGuard`, Log-Zeile mit Zählern. Die Route antwortet direkt ohne Job, weil keine KI beteiligt ist; den Textscan rechnet der Worker ([lib/worker-task.js](../lib/worker-task.js)).
- Aggregator [lib/druckreife.js](../lib/druckreife.js)#`computeDruckreife` liefert `{ items, counts: { block, hint }, scope: { pages, excludedChapters }, journalistic, target }`. Buchinhalte liest er nur über die Content-Store-Facade, die Abfrage der Kommentare mit Namen liegt in [db/druckreife.js](../db/druckreife.js).
- **Cache des Textscans:** teuer ist nur der Scan des Seiten-HTML (Todos, Belege, leere Abschnitte, Querverweise; `loadPagesBatch` + linkedom). Sein Ergebnis liegt im Prozess (LRU, `SCAN_CACHE_MAX` = 32 Bücher, ein Eintrag je Buch), Schlüssel ist ein Hash über die vollständigen Zeilen aus `listChapters`/`listPages` (Reihenfolge, Ausschluss, Hierarchie, `updated_at` jedes Abschnitts, also auch Löschen und Verschieben) und die dem Buch zugeordneten Quellen-IDs. Mehr hängt am Scan nicht. Alles Übrige (Publikation, Stand, Kommentare, Ideen, Exposé, Kontakt, «fertig») ist billig, hängt am Betrachter oder am Ziel und wird je Aufruf frisch gelesen — darum teilen beide Ziele und alle Betrachter eines Buchs den Eintrag. Ist ein Abschnitt nicht ladbar, wird nichts gemerkt. Die ACL prüft die Route vorher.
- Frontend: Sektionen, Zeilentexte und Sprungziele in [public/js/book/druckreife.js](../public/js/book/druckreife.js), die Karte in [druckreife-card.js](../public/js/cards/druckreife-card.js) mit [druckreife.html](../public/partials/druckreife.html), die Daten im Store [druckreife-store.js](../public/js/cards/druckreife-store.js).
- Hinweisstreifen: das Fragment [druckreife-strip.html](../public/partials/druckreife-strip.html) per `<!-- @include druckreife-strip -->` in PDF-, EPUB-, Word-Export und Einreichungen. Er lädt höchstens einmal pro Minute nach (`STRIP_MAX_AGE_MS`) und verschwindet, wenn nichts offen ist.

Ein neues Signal braucht neben dem `items.push` in lib/druckreife.js einen Eintrag in `DRUCKREIFE_SECTIONS` und die Texte `druckreife.row.<kind>` in beiden Locales. Den Abgleich mit dem Server prüft [tests/unit/druckreife.test.mjs](../tests/unit/druckreife.test.mjs).

## Tests

- [tests/unit/druckreife.test.mjs](../tests/unit/druckreife.test.mjs): Abgleich der Kinds zwischen Server und Karte, i18n-Keys, Sektionen, Sprung-Snippet, Aktionen, Streifentext.
- [tests/integration/druckreife.test.js](../tests/integration/druckreife.test.js): jedes Signal im Export-Umfang, das Ziel Einreichung (Exposé fehlt/veraltet, bestätigt durch unveränderten Lauf, Kontakt des Owners fehlt), Sichtbarkeit (Viewer, Fremder 403), Sammelhinweis ohne Stand, Cache des Textscans (Treffer, verworfen bei Bearbeiten/Löschen/Ausschluss/Quelle).
- Die Karte öffnet `npm run test:smoke` über `EXCLUSIVE_CARDS`.
