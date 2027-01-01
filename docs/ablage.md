# Ablage

Zwischenablage je Buch für Passagen, die für später aufgehoben werden — aus dem Text kopiert oder herausgenommen. Jedes Buch hat eine Ablage, und alle mit Zugriff auf das Buch sehen dieselbe: Viewer lesen, Editoren legen ab, fügen ein und löschen.

## Wo sie erscheint

| Editor | Ablegen | Liste | Einfügen |
|---|---|---|---|
| **Notebook-Editor** | Lese- und Bearbeiten-Ansicht: Markierung in die Leiste ziehen oder kopieren und dort einfügen (Kopie, siehe [unten](#kopieren-und-ziehen)); Lesen: «In Ablage kopieren» in der [Lese-Bubble](notebook-editor.md#lese-bubble); Bearbeiten: Bubble-Menü «In Ablage kopieren», «In Ablage verschieben» und [«In anderen Abschnitt»](#direkt-in-einen-abschnitt) ([editor-toolbar.html](../public/partials/editor-toolbar.html)) | Leisten-Slot `ablage` neben dem Editor ([ablage.html](../public/partials/ablage.html)), ⌘/Strg+Shift+8, Palette `action.pageAblage`, Überlauf-Menü | Bearbeiten: an der Cursor-Position oder am Griff an die Ablegestelle gezogen, alle Bausteine |
| **Bucheditor** | Knöpfe «kopieren» und «verschieben» in der Kopfleiste, aktiv bei Markierung im aktiven Abschnitt ([book-editor-ablage-actions.html](../public/partials/book-editor-ablage-actions.html)) | Panel in der rechten Spalte, im Wechsel mit der Kommentar-Leiste ([book-editor-ablage.html](../public/partials/book-editor-ablage.html)) | am Caret des aktiven Abschnitts, nur Fliesstext (siehe unten) |
| **Focus-Editor** | — | — (Leiste im Fokusmodus ausgeblendet) | — |
| **Jede andere Karte** (Chats, Recherche …) | Text aufs Panel ziehen oder dort mit ⌘/Strg+V einfügen; ⌘/Strg+Shift+8 | [Panel unter dem Kopf-Knopf](#überall-knopf-im-app-kopf) ([ablage-panel.html](../public/partials/ablage-panel.html)) | ins zuletzt benutzte Eingabefeld, als Klartext |

Der Focus-Editor ist stabilisiert ([stabilisiert.md](stabilisiert.md)) und hat keine Ablage.

Alle drei Listen sind dieselbe Komponente `Alpine.data('ablageList', { host })` ([cards/ablage-card.js](../public/js/cards/ablage-card.js)) mit dem geteilten Fragment [ablage-list.html](../public/partials/ablage-list.html) und dem Aktionsmenü [ablage-menu.html](../public/partials/ablage-menu.html). Der Wirt teleportiert das Menü: die Notebook-Leiste nach `body`, der Bucheditor in seine Karten-Wurzel (Vollbild). Liste, Laden, Suche, Notiz, Live-Abgleich und Löschen liegen in [ablage/ablage-list.js](../public/js/ablage/ablage-list.js), der Adapter je Editor in `HOSTS` der Karte.

Jeder Eintrag zeigt die Herkunft (Abschnitt als Entitäts-Referenz; «Ohne Herkunftsabschnitt», wenn `page_id` `NULL` ist — Abschnitt gelöscht, in ein anderes Buch verschoben, beim Ablegen nicht zu diesem Buch gehörig aus einem anderen Buch, einem Buch-Chat oder von ausserhalb der App, siehe «Server und Daten»), einen Anriss als Klartext (`x-text`, kein `x-html`), die Notiz, wer abgelegt hat, Datum, Länge und den Vermerk «eingefügt», sobald die Passage einmal aus der Leiste eingefügt wurde (Tooltip: wann zuletzt).

- **Laden:** beim Einblenden der Leiste (Wechsel auf sichtbar, ausserhalb des `x-effect`, sonst lädt jeder Ladevorgang den Effekt erneut), nach eigenem Ablegen/Ändern/Löschen, bei Live-Abgleich und Buchwechsel.
- **Suche:** Feld über der Liste (`.filter-bar`), sucht serverseitig (`?q=`) im ganzen Klartext, in der Notiz und im Namen des Herkunftsabschnitts.
- **Notiz:** Aktionsmenü «Notiz hinzufügen/bearbeiten» öffnet ein Feld im Eintrag (Edit-Formular-Tastatur: ⌘/Strg+S und Enter speichern, Esc verwirft, Klick daneben speichert); leer löscht die Notiz.

## Überall: Knopf im App-Kopf

Der Knopf neben Hilfe und Profil, ⌘/Strg+Shift+8 ohne Markierung und die Palette öffnen die Ablage auf jeder Karte, sobald ein Buch gewählt ist ([ablage/ablage-panel.js](../public/js/ablage/ablage-panel.js)). Es ist immer nur **eine** Ablage offen:

- **Notebook-Editor:** immer die Leiste. Steht dort der Abschnitts-Chat (oder Ideen, Referenz, Kontinuität), nimmt die Ablage deren Platz ein; beim Schliessen (×, Knopf, Kürzel, Menü) steht die verdrängte Leiste wieder da wie vorher, der Chat mit Gespräch und Entwurf, ohne den Fokus zu nehmen (`closeAside` in [app-view/cards.js](../public/js/app/app-view/cards.js)). Wer dazwischen eine andere Leiste wählt oder den Abschnitt wechselt, bekommt sie nicht zurück.
- **Bucheditor:** der Knopf schaltet dessen Panel.
- **Jede andere Karte:** ein Panel unter dem Kopf-Knopf, das wie ein Menü wieder zuklappt: Klick daneben, Esc im Panel, ×, Knopf, Kartenwechsel und nach dem Einfügen. Aktionsmenü, Buchauswahl und Rückfrage der Ablage zählen nicht als daneben. Im Vollbild einer Karte hängt es sich in den Top-Layer. **Why:** über dem Text liegen bleiben soll nichts, worum man sich kümmern muss; ablegen geht auch bei geschlossener Ablage (Knopf unter der Chat-Antwort, Kürzel auf einer Markierung).

**«Einfügen»** im Panel geht ins zuletzt benutzte mehrzeilige Eingabefeld (Chat, Notiz, Fundstück), an die Schreibmarke ([ablage/ablage-field.js](../public/js/ablage/ablage-field.js)). Dorthin kommt Klartext, eine Zeile je Absatz; eine Passage ohne Text (nur Abbildung) ist gesperrt. Der Vermerk «eingefügt» bleibt weg und «Einfügen und aus Ablage löschen» ist gesperrt: im Feld steht erst ein Entwurf. Einen Ziehgriff hat das Panel nicht. Neben dem Notebook-Editor geht «Einfügen» immer in den Text; für den Abschnitts-Chat die Passage kopieren.

## Ablegen und Einfügen

**Ablegen:** erst `POST /stash/:book_id`, dann im Editor entfernen. Scheitert der POST, bleibt der Text stehen (Toast mit Fehler). Eine zu grosse Passage lehnt schon der Client ab, ohne Request und mit derselben Meldung wie die 413 des Servers (`postStash`). Hat sich die Markierung während des Requests geändert (getippt, Abschnitt gewechselt), bleibt der Text ebenfalls stehen; die Passage liegt dann trotzdem in der Ablage (Toast «… bleibt darum stehen»). Das Entfernen ist ein eigener Undo-Schritt. Undo holt den Text zurück, die Passage bleibt in der Ablage.

Im Bucheditor löscht das Entfernen eine Markierung über eine Absatzgrenze mit `deleteRangeClean` (derselbe Weg wie im Notebook-Editor); der Browser-Default bäckt dort Inline-`style` in den Abschnitt.

**Einfügen** holt zuerst das HTML der Passage (`GET /stash/:book_id/:id`, die Liste trägt keins) und läuft dann über den Paste-Pfad des jeweiligen Editors mit einem synthetischen Paste-Event (`pasteEventFor`): gleicher Undo-Schritt, gleiches Löschen einer Auswahl an Blockgrenzen, gleiche Bereinigung wie Strg+V. Liegt die Markierung nicht mehr im Text (Klick in die Liste, Aktionsmenü), fügt der Notebook-Editor an der gemerkten Stelle ein (`returnFromAside`), der Bucheditor an der zuletzt im aktiven Abschnitt gesetzten Stelle; fehlt sie, am Abschnittsende. Nach dem Einfügen bleibt der Eintrag in der Ablage und trägt den Vermerk «eingefügt» (`inserted_at`), bis er gelöscht wird.

**«Einfügen und aus Ablage löschen»** (Aktionsmenü, beide Editoren) fügt ein, speichert den Abschnitt und löscht den Eintrag erst, wenn der Server den neuen Stand hat; sonst bleibt er in der Ablage (Toast). Seine Bilder gehen dabei an den Zielabschnitt über (`?to_page=`), sonst zeigte der Text nach dem CASCADE ins Leere. Gibt es den Abschnitt auf dem Server noch nicht (offline angelegt) und trägt die Passage Bilder, bleibt sie in der Ablage (Toast).

Code: [editor/notebook/edit/stash.js](../public/js/editor/notebook/edit/stash.js), [cards/book-editor/stash.js](../public/js/cards/book-editor/stash.js), Helfer [ablage/ablage-html.js](../public/js/ablage/ablage-html.js). Regeln, die Server und Browser teilen (Grenzen, wann eine Passage etwas trägt, Klartext/Anriss/Zeichenzahl, ob nur der Notebook-Editor sie einfügen kann), stehen einmal in [ablage/ablage-text.js](../public/js/ablage/ablage-text.js) — pur und parserfrei; der Server lädt sie über die Fassade [lib/ablage-text.js](../lib/ablage-text.js). Dass der parserfreie Struktur-Check dasselbe sagt wie die Baustein-Selektoren, prüft [tests/unit/ablage.test.mjs](../tests/unit/ablage.test.mjs).

## Kopieren und Ziehen

Ziehen und Einfügen in die Leiste gibt es im Notebook-Editor (Lese- und Bearbeiten-Ansicht) und im [Panel unter dem Kopf-Knopf](#überall-knopf-im-app-kopf), nicht im Panel des Bucheditors. Jeder dieser Wege **kopiert**: der Text bleibt im Abschnitt, die Passage bleibt in der Ablage. Aus dem Text nehmen nur «In Ablage verschieben» und «In anderen Abschnitt» → «Verschieben».

| Richtung | Weg |
|---|---|
| Text → Ablage | Lesen und Bearbeiten: Bubble-Menü «In Ablage kopieren», auch bei geschlossener Leiste; Lesen und Bearbeiten: Markierung (oder Bild) auf die Leiste ziehen; [⌘/Strg+Shift+8](#per-tastatur-ablegen); oder ⌘/Strg+C im Text, Klick in die Leiste, ⌘/Strg+V |
| Ablage → Text | «Kopieren» (Knopf und Aktionsmenü, auch im Bucheditor und ohne Schreibrecht), dann ⌘/Strg+V; beim Bearbeiten am Griff an die Ablegestelle ziehen |

- **Fassung:** Copy schreibt die editor-eigene Fassung (`EDITOR_CLIP_TYPE`) selbst, beim Ziehen legt sie der `dragstart`-Listener in [ablage/ablage-transfer.js](../public/js/ablage/ablage-transfer.js) dazu. Fremdes HTML (Word, Webseite) läuft durch `sanitizePasteHtml`, reiner Text wird escaped; eine blosse Datei nimmt die Leiste nicht an.
- **Herkunft:** gilt nur, wenn genau die zuletzt in diesem Tab aus dem Notebook-Text kopierte bzw. gezogene Fassung ankommt (`transferOrigin`), auch nach einem Abschnittswechsel dazwischen. Alles andere hat keinen Herkunftsabschnitt.
- **Einfügen in die Leiste** hört am Fenster (capture) und richtet sich nach dem Fokus: die Markierung steht oft noch im Editor, und das Paste-Event feuert dort. Notiz- und Suchfeld behalten ihr normales Einfügen.
- **Ziehen in den Text:** `_onEditDrop` erkennt den laufenden Zug (`stashDrag`), setzt den Caret an die Ablegestelle (hinter einen atomaren Block, nie hinein) und geht den Weg von «Einfügen» samt Vermerk und eigenem Undo-Schritt. Das HTML holt die Leiste vorab, sobald der Zeiger auf dem Griff steht — ein Zug muss seine Daten synchron setzen.
- **Auf sich selbst** gezogen (Eintrag oder markierter Text der Leiste) legt nichts ab. Ohne Schreibrecht nimmt die Leiste nichts an. Ohne Maus (`hover: none`) entfällt der Griff.

Bedienung der Leiste: [ablage/ablage-dnd.js](../public/js/ablage/ablage-dnd.js).

## Direkt in einen Abschnitt

Nur im Notebook-Editor (der Bucheditor zeigt den ganzen Stream, dort genügt Ausschneiden und Einfügen). Bubble-Knopf «In anderen Abschnitt» öffnet ein Picker-Popover ([editor-to-section.html](../public/partials/editor-to-section.html), [toolbar/to-section.js](../public/js/editor/notebook/toolbar/to-section.js)): Abschnitt wählen, dann «Verschieben» oder «Kopieren». Die Passage kommt ans **Ende** des gewählten Abschnitts, die Ablage bleibt unberührt.

`appendPassage` ([ablage/passage-append.js](../public/js/ablage/passage-append.js)) legt zuerst eigene Bildkopien am Ziel an, lädt den Abschnitt frisch, hängt an und speichert gegen dessen Stempel; hat dort inzwischen jemand gespeichert, einmal neu. Loser Text wird ein Absatz (`passageAsBlocks`). Erst nach dem Speichern verschwindet der Text hier, als eigener Undo-Schritt; scheitert es oder hat sich die Markierung geändert, bleibt er stehen (Toast).

## Per Tastatur ablegen

⌘/Strg+Shift+8 kopiert den markierten Text in die Ablage, ohne sie zu öffnen, aus jeder Karte mit offenem Buch und Schreibrecht ([ablage/stash-hotkey.js](../public/js/ablage/stash-hotkey.js)). Ohne Markierung oder ohne Schreibrecht öffnet und schliesst es die Ablage (Notebook-Editor: Leiste, Bucheditor: Panel, sonst das [Panel unter dem Kopf-Knopf](#überall-knopf-im-app-kopf)). Nicht im Focus-Editor.

| Markiert in | Was abgelegt wird |
|---|---|
| Notebook-Editor (Lesen, Bearbeiten), Bucheditor (aktiver Abschnitt) | mit allen Bausteinen und Herkunftsabschnitt |
| Antwort oder Frage in einem der fünf Chats, Revision, Fassung | mit Auszeichnung |
| Textfeld, jede andere Karte (Figuren, Befunde, Bewertungen …) | reiner Text, eine Zeile je Absatz |

## In ein anderes Buch

Aktionsmenü der Passage «In anderes Buch kopieren» ([ablage/ablage-book-copy.js](../public/js/ablage/ablage-book-copy.js), [ablage-book-copy.html](../public/partials/ablage-book-copy.html)); die Auswahl nennt die Bücher mit Schreibrecht, Leserecht am Quellbuch genügt. Das Original bleibt. Die Kopie hat keinen Herkunftsabschnitt, trägt Notiz und eigene Bildkopien; Verweise löst [lib/passage-transfer.js](../lib/passage-transfer.js):

- **Querverweis:** wird zu gewöhnlichem Text, das Ziel gehört dem alten Buch.
- **Quellenangabe:** bleibt, wenn die Quelle am Zielbuch hängt oder dem Kopierenden gehört (dann wird sie zugeordnet); sonst bleibt ihr Text.

## Aus Chats und alten Ständen

Alle drei Wege kopieren und brauchen Schreibrecht. Ist im angezeigten Text etwas markiert, gilt die Markierung, sonst das Ganze. `passageFromView` ([ablage/ablage-html.js](../public/js/ablage/ablage-html.js)) entfernt Quellenziffern der Recherche-Antwort und lässt aus einem Vergleich den alten Stand übrig.

| Ort | Weg |
|---|---|
| Alle fünf Chats ([chats.md](chats.md#in-die-ablage)) | Knopf unter der Antwort; Menü an der Markierung |
| Abschnitts-Revision ([revisionen.md](revisionen.md)) | Knopf im Viewer |
| Fassung ([fassungen.md](fassungen.md)) | Knopf je Abschnitt im Reader |

## Was mit Bausteinen passiert

Die Passage wird in der Struktur-Fassung der Editor-Zwischenablage gespeichert (`clipboardHtml(…, { structure: true })`).

| Baustein | Notebook-Editor | Bucheditor |
|---|---|---|
| Beleg ([quellen.md](quellen.md)) | bleibt, zeigt weiter auf dieselbe Quelle | bleibt |
| Querverweis ([xrefs.md](xrefs.md)) | bleibt; ein Ziel, das es nicht mehr gibt, verhält sich wie jeder unauflösbare Querverweis | bleibt |
| Aufzählung, nummerierte Liste | bleibt, auch wenn nur ein Teil der Einträge markiert ist (`selectionBox`) | ebenso |
| Checkbox-Liste, Nachrichtenverlauf, Abbildung samt Grösse und Ausrichtung, Bildplatzhalter, Tabelle, Diagramm | bleiben; Checkbox-Liste und Verlauf auch bei Teil-Markierung | Einfügen gesperrt mit Hinweis «im Notebook-Editor einfügen» (der Paste-Pfad des Bucheditors würde sie still verwerfen) |
| Block-IDs (`data-bid`) | entfernt beim Ablegen; der Server vergibt beim nächsten Save neue | ebenso |

**Bilder:** die Passage besitzt eigene Kopien ihrer Bilder (`page_images.stash_id`, [Migration 0434](../db/migrations/0434-stash-images.js), `copyImagesToStash` in [db/page-images.js](../db/page-images.js)); sie überleben das Löschen des Herkunftsabschnitts und fallen mit der Passage. Beim Einfügen legt der Paste-Pfad wiederum eine Kopie im Ziel-Abschnitt an. Für den Bild-Nachtlauf zählt die Passage als Referenz ([db/page-images-gc.js](../db/page-images-gc.js)).

## Server und Daten

- Tabelle `book_stash` ([Migration 0405](../db/migrations/0405-book-stash.js), `note` und `inserted_at` aus [0413](../db/migrations/0413-book-stash-note.js), [db/book-stash.js](../db/book-stash.js)): `book_id` → `books` **ON DELETE CASCADE**, `page_id` → `pages` **ON DELETE SET NULL** (die Passage bleibt, die Herkunft fällt), `user_email` → `app_users` SET NULL. Ein `page_id` aus einem anderen Buch wird beim Speichern `NULL`; wandert der Herkunftsabschnitt in ein anderes Buch, löst der Umzug den Anker (`DETACH` in [localdb-move.js](../lib/content-store/backends/localdb-move.js)), die Passage bleibt in der Ablage des Quellbuchs.
- Routen ([routes/stash.js](../routes/stash.js)):
  - `GET /stash/:book_id[?q=]` (viewer): Liste ohne HTML — je Eintrag `preview`, `chars`, `needs_notebook`, `note`, `inserted_at`, Herkunft, wer, wann. `q` filtert (Teilwort, ohne Gross-/Kleinschreibung) über Klartext, Notiz und Abschnittsname.
  - `GET /stash/:book_id/:id` (viewer): eine Passage mit HTML (fürs Einfügen).
  - `POST /stash/:book_id` (editor): ablegen. Gespeichertes HTML läuft durch `cleanPageHtml`.
  - `PATCH /stash/:book_id/:id` (editor): `{ note }` (Text, leer/`null` = keine Notiz, höchstens `STASH_NOTE_MAX` = 2000 Zeichen → `400 STASH_NOTE_TOO_LONG`) und/oder `{ inserted: true }` (Vermerk auf jetzt). Antwort: der Listen-Eintrag.
  - `POST /stash/:book_id/:id/copy` (viewer am Quellbuch, editor am Ziel): Passage in die Ablage eines anderen Buchs kopieren.
  - `DELETE /stash/:book_id/:id[?to_page=]` (editor): löschen; `to_page` übergibt die Bilder zuvor diesem Abschnitt (fremder Abschnitt → `400 INVALID_PAGE_ID`).
- Grenze: nur die Grösse je Passage, `STASH_MAX_HTML` (200 000 Zeichen HTML) → `413 STASH_TOO_LARGE`. Keine Obergrenze für die Anzahl. Der Client prüft vor dem POST mit demselben Wert (geteiltes Modul, keine Kopie).
- **Live-Abgleich:** Bereich `ablage` des Meta-Kanals ([live-sync.md](live-sync.md)); im eigenen Tab meldet `EVT.ABLAGE_CHANGED`.
- **`.swbook`:** Zeile in `WERK_TABLES`; die Ablage ist geteilt, darum ohne Analyse-Scope auf `user_email` (`SHARED_ATTRIBUTION_TABLES`). Wie überall im Import wird jede gesetzte `user_email` zum Importierenden: nach dem Import stehen alle Passagen auf ihn, die ursprüngliche Zuschreibung an Mitautoren geht verloren (`NULL` bleibt `NULL`). Querverweise, Belege und Bild-URLs im HTML schlüsselt der Import um (`remapPassageHtml` in [lib/bundle-apply.js](../lib/bundle-apply.js)); die Bilder der Passagen reisen mit (`stashImages` in [werk.js](../db/book-migration-data/werk.js)).
- **Kontolöschung:** `user_email` wird `NULL` (`USER_REF_PLAN`); Passagen in fremden Büchern bleiben.
