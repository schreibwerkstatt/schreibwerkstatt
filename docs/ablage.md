# Ablage

Zwischenablage je Buch für Passagen, die aus dem Text genommen und für später aufgehoben werden. Jedes Buch hat eine Ablage, und alle mit Zugriff auf das Buch sehen dieselbe: Viewer lesen, Editoren legen ab, fügen ein und löschen.

## Wo sie erscheint

| Editor | Ablegen | Liste | Einfügen |
|---|---|---|---|
| **Notebook-Editor** | Bubble-Menü «In Ablage verschieben» ([editor-toolbar.html](../public/partials/editor-toolbar.html)) | Leisten-Slot `ablage` neben dem Editor ([ablage.html](../public/partials/ablage.html)), ⌘/Strg+Shift+3, Palette `action.pageAblage`, Überlauf-Menü | an der Cursor-Position, alle Bausteine |
| **Bucheditor** | Knopf in der Kopfleiste, aktiv bei Markierung im aktiven Abschnitt ([book-editor-ablage-actions.html](../public/partials/book-editor-ablage-actions.html)) | Panel in der rechten Spalte, im Wechsel mit der Kommentar-Leiste ([book-editor-ablage.html](../public/partials/book-editor-ablage.html)) | am Caret des aktiven Abschnitts, nur Fliesstext (siehe unten) |
| **Focus-Editor** | — | — (Leiste im Fokusmodus ausgeblendet) | — |

Der Focus-Editor ist stabilisiert ([stabilisiert.md](stabilisiert.md)) und hat keine Ablage.

Beide Listen sind dieselbe Komponente `Alpine.data('ablageList', { host })` ([cards/ablage-card.js](../public/js/cards/ablage-card.js)) mit dem geteilten Fragment [ablage-list.html](../public/partials/ablage-list.html) und dem Aktionsmenü [ablage-menu.html](../public/partials/ablage-menu.html). Der Wirt teleportiert das Menü: die Notebook-Leiste nach `body`, der Bucheditor in seine Karten-Wurzel (Vollbild). Liste, Laden, Live-Abgleich und Löschen liegen in [ablage/ablage-list.js](../public/js/ablage/ablage-list.js), der Adapter je Editor in `HOSTS` der Karte.

Jeder Eintrag zeigt die Herkunft (Abschnitt als Entitäts-Referenz; «Herkunft nicht mehr im Buch», wenn `page_id` `NULL` ist — Abschnitt gelöscht, in ein anderes Buch verschoben oder beim Ablegen nicht zu diesem Buch gehörig, siehe «Server und Daten»), wer abgelegt hat, Datum, Länge und einen Anriss als Klartext (`x-text`, kein `x-html`).

## Ablegen und Einfügen

**Ablegen:** erst `POST /stash/:book_id`, dann im Editor entfernen. Scheitert der POST, bleibt der Text stehen (Toast mit Fehler). Eine zu grosse Passage lehnt schon der Client ab, ohne Request und mit derselben Meldung wie die 413 des Servers (`postStash`). Hat sich die Markierung während des Requests geändert (getippt, Abschnitt gewechselt), bleibt der Text ebenfalls stehen; die Passage liegt dann trotzdem in der Ablage (Toast «… bleibt darum stehen»). Das Entfernen ist ein eigener Undo-Schritt. Undo holt den Text zurück, die Passage bleibt in der Ablage.

**Einfügen** läuft über den Paste-Pfad des jeweiligen Editors mit einem synthetischen Paste-Event (`pasteEventFor`): gleicher Undo-Schritt, gleiches Löschen einer Auswahl an Blockgrenzen, gleiche Bereinigung wie Strg+V. Nach dem Einfügen bleibt der Eintrag in der Ablage, bis er gelöscht wird.

Code: [editor/notebook/edit/stash.js](../public/js/editor/notebook/edit/stash.js), [cards/book-editor/stash.js](../public/js/cards/book-editor/stash.js), Helfer [ablage/ablage-html.js](../public/js/ablage/ablage-html.js).

## Was mit Bausteinen passiert

Die Passage wird in der Struktur-Fassung der Editor-Zwischenablage gespeichert (`clipboardHtml(…, { structure: true })`).

| Baustein | Notebook-Editor | Bucheditor |
|---|---|---|
| Beleg ([quellen.md](quellen.md)) | bleibt, zeigt weiter auf dieselbe Quelle | bleibt |
| Querverweis ([xrefs.md](xrefs.md)) | bleibt; ein Ziel, das es nicht mehr gibt, verhält sich wie jeder unauflösbare Querverweis | bleibt |
| Checkbox-Liste, Abbildung, Tabelle, Diagramm | bleiben | Einfügen gesperrt mit Hinweis «im Notebook-Editor einfügen» (der Paste-Pfad des Bucheditors würde sie still verwerfen) |
| Block-IDs (`data-bid`) | entfernt beim Ablegen; der Server vergibt beim nächsten Save neue | ebenso |

**Bilder:** eine abgelegte Passage zählt als Referenz für den Bild-Nachtlauf ([db/page-images-gc.js](../db/page-images-gc.js)). Beim Einfügen legt der Paste-Pfad eine eigene Kopie des Bilds im Ziel-Abschnitt an. Grenze: wird der Herkunftsabschnitt gelöscht, fallen seine Bilder mit ihm (CASCADE), und die Passage zeigt danach ein fehlendes Bild.

## Server und Daten

- Tabelle `book_stash` ([Migration 0405](../db/migrations/0405-book-stash.js), [db/book-stash.js](../db/book-stash.js)): `book_id` → `books` **ON DELETE CASCADE**, `page_id` → `pages` **ON DELETE SET NULL** (die Passage bleibt, die Herkunft fällt), `user_email` → `app_users` SET NULL. Ein `page_id` aus einem anderen Buch wird beim Speichern `NULL`; wandert der Herkunftsabschnitt in ein anderes Buch, löst der Umzug den Anker (`DETACH` in [localdb-move.js](../lib/content-store/backends/localdb-move.js)), die Passage bleibt in der Ablage des Quellbuchs.
- Routen ([routes/stash.js](../routes/stash.js)): `GET /stash/:book_id` (viewer), `POST /stash/:book_id` (editor), `DELETE /stash/:book_id/:id` (editor). Gespeichertes HTML läuft durch `cleanPageHtml`.
- Grenze: nur die Grösse je Passage, `STASH_MAX_HTML` (200 000 Zeichen HTML) → `413 STASH_TOO_LARGE`. Keine Obergrenze für die Anzahl. Der Wert steht im Client gespiegelt (Vorab-Prüfung vor dem POST); gegated in [tests/unit/ablage.test.mjs](../tests/unit/ablage.test.mjs).
- **Live-Abgleich:** Bereich `ablage` des Meta-Kanals ([live-sync.md](live-sync.md)); im eigenen Tab meldet `EVT.ABLAGE_CHANGED`.
- **`.swbook`:** Zeile in `WERK_TABLES`; die Ablage ist geteilt, darum ohne Analyse-Scope auf `user_email` (`SHARED_ATTRIBUTION_TABLES`). Wie überall im Import wird jede gesetzte `user_email` zum Importierenden: nach dem Import stehen alle Passagen auf ihn, die ursprüngliche Zuschreibung an Mitautoren geht verloren (`NULL` bleibt `NULL`). Querverweise, Belege und Bild-URLs im HTML schlüsselt der Import um (`remapPassageHtml` in [lib/bundle-apply.js](../lib/bundle-apply.js)).
- **Kontolöschung:** `user_email` wird `NULL` (`USER_REF_PLAN`); Passagen in fremden Büchern bleiben.
