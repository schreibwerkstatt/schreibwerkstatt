# Einreichungen

Die Karte «Einreichungen» (Gruppe Export, Hash `#…/einreichungen`) führt Buch darüber, an wen das Manuskript ging: Agentur, Verlag, Wettbewerb, Stipendium oder Sonstiges, mit welchen Unterlagen, welche Antwort kam und wann nachgefasst wird. Die Einreichungen gehören zum Buch und sind für alle Mitarbeiter sichtbar; anlegen, ändern und löschen dürfen Editoren.

| Schicht | Ort |
|---|---|
| Tabelle | `book_submissions` (Migration 0388, [erd.md](erd.md)) |
| Datenzugriff + Werte-Listen (SSoT) | [db/book-submissions.js](../db/book-submissions.js) |
| Routen | [routes/submissions.js](../routes/submissions.js): `GET/POST /submissions/:book_id`, `PATCH/DELETE /submissions/:book_id/:id` |
| Karte | [submissions-card.js](../public/js/cards/submissions-card.js), [submissions.html](../public/partials/submissions.html) (+ `-form`, `-menu`) |
| Reine Helfer + Spiegel der Werte-Listen | [public/js/book/submissions.js](../public/js/book/submissions.js), gegated durch [book-submissions.test.mjs](../tests/unit/book-submissions.test.mjs) |

## Felder

- **Empfänger** (Pflicht, max. 200 Zeichen), **Art**, **Ansprechperson**, **Notizen** (max. 4000).
- **Status:** geplant → gesendet → mehr angefordert → Zusage / Absage / keine Antwort / zurückgezogen. Offen (Antwort steht aus) sind «gesendet» und «mehr angefordert».
- **Unterlagen:** Teilmenge von Anschreiben, Exposé, Synopsis, Leseprobe, Manuskript, Vita; gespeichert als JSON-Liste in Katalog-Reihenfolge.
- **Daten:** gesendet am, nachfassen am, Antwort am — reine Kalendertage (`YYYY-MM-DD`), der Server prüft das echte Datum.

Ein Nachfass-Datum, das erreicht ist, während die Antwort noch aussteht, markiert die Zeile («fällig») und zählt in der Kopfzeile mit. Ist die Einreichung beantwortet oder zurückgezogen, ist das Datum gegenstandslos.

## Textstand einfrieren

Beim Speichern mit «Textstand einfrieren» (Standard bei neuen Einreichungen, nicht bei «geplant») verknüpft der Server die Einreichung mit einer [Fassung](fassungen.md):

- Ist der Text seit der letzten Fassung unverändert (`sameAsBaseline`), wird diese verknüpft; sonst entsteht eine neue manuelle Fassung mit dem Empfänger als Label.
- Eine schon verknüpfte Fassung bleibt; das Formular bietet das Einfrieren dann nicht mehr an.
- Ein leeres Buch friert nichts ein.
- Wird die Fassung gelöscht, bleibt die Einreichung stehen (`ON DELETE SET NULL`).

So ist später nachvollziehbar, welche Version die Agentur gelesen hat; die Spalte «Textstand» öffnet die Fassungen.

## Verlag übernehmen

Bei einer Verlags-Einreichung mit Zusage bietet das Aktionsmenü «Als Verlag übernehmen»: der Empfänger landet als `publisher` in den Publikationsdaten (`PUT /publication/:book_id`). Die Einreichung selbst ist kein Ort für Buch-Metadaten — der Verlag lebt nur in `book_publication` (Gate `OWNERS` in [book-meta-single-place.test.js](../tests/unit/book-meta-single-place.test.js)).

## Mitnahme

Die Einreichungen reisen im `.swbook` mit (`WERK_TABLES`, [book-migration.md](book-migration.md)); die verknüpfte Fassung nicht, `snapshot_id` wird beim Import leer.
