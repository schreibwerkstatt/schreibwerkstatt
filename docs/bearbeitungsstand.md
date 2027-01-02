# Bearbeitungsstand

Wie weit ist ein Abschnitt? Der Autor setzt es selbst, pro Abschnitt, entlang
einer geordneten Kette. Kapitel tragen keinen eigenen Stand.

## Zwei Ketten, eine Mechanik

| Buchtyp | Kette | fertig |
|---|---|---|
| journalistisch (`isJournalisticBook`: `journalismus`, `blog`) | roh → gegengelesen → schlussredigiert → freigegeben | freigegeben |
| alle anderen | Rohfassung → überarbeitet → redigiert → final | final |

Beide Ketten liegen in **derselben** Tabelle `page_editorial_status` und laufen
durch dieselbe Route, denselben Frische-Anker und dieselbe Organizer-Plakette.
Nur die Stufen sind andere: die redaktionellen ergeben in einem Roman kein Bild.
Welche Kette gilt, entscheidet der Buchtyp **beim Schreiben**
(`statusChain(isJournalisticBook(settings))`). Der CHECK-Constraint kennt die
Vereinigung beider Ketten. Eine Stufe der jeweils anderen Kette weist die Route
mit `400 INVALID_VALUE` ab.

Beide Ketten sind gleich lang. Rang (0–3), Farbskala und `statusRank` tragen
darum über beide Ketten.

SSoT: [public/js/redaktion/status.js](../public/js/redaktion/status.js) (ESM).
CJS-Spiegel in [db/redaktion.js](../db/redaktion.js), dazu der CHECK
(Migration 325) und die i18n-Keys `redaktion.status.<key>`. Gegated durch
[tests/unit/redaktion-status.test.mjs](../tests/unit/redaktion-status.test.mjs).

**Neben den Fassungen, nicht in ihnen:** eine Fassung ([fassungen.md](fassungen.md))
ist ein Zustand des TEXTES (Archiv, wiederherstellbar), der Bearbeitungsstand
eine Aussage über den PROZESS («ist das fertig?», «darf das raus?»).

## Kapitelstand = schwächste Stufe

Ein Kapitel ist so weit wie sein schwächster Abschnitt, Unterkapitel
eingeschlossen (`weakestStatus`). Ein Abschnitt ohne Stufe zieht das Kapitel auf
«ohne». **Why:** ein eigener Kapitel-Status liefe neben den Abschnitten
auseinander, und «Kapitel final» hiesse dann nichts. Das Kapitel-Setzen im
Kontextmenü schreibt deshalb die Stufe in jeden Abschnitt darunter
(`PUT /redaktion/chapter/:chapter_id`). Weichen Einzelstände ab, fragt die App
vorher nach.

## Stale-Erkennung ist der Kern

Ein «final» auf einem Text, der sich seither geändert hat, gilt nicht mehr, und
gerade diese Anzeige darf nicht stillschweigend stehen bleiben. Darum hält
`content_updated_at` fest, **worauf** sich die Stufe bezog, und
`db/redaktion.js#_mapRow` berechnet `stale` an **genau einer Stelle**. Eine
geänderte Stufe fällt **nicht** automatisch zurück, sie wird als «seither
bearbeitet» markiert. Den Rückschritt entscheidet der Autor.

**Anker ist `pages.updated_at`, nicht `page_stats.content_sig`.** Den
Signatur-Index schreibt nur der Sync-Cron. Ein vor einer Stunde überarbeiteter
Abschnitt sähe darüber weiterhin «unverändert» aus. Der Anker kommt aus der
Seite, **nie vom Aufrufer**: sonst könnte ein Client eine Stufe auf einen
Textstand stempeln, den es nie gab.

**Umbenennen und Verschieben überholen nichts:** sie bewegen `pages.updated_at`,
nicht den Text. Ein bis dahin aktueller Anker zieht mit
(`localdb-noop.js#carryEditStatus`), ein überholter bleibt überholt. Nach einem
eigenen Save führt der Client dieselbe Regel in der Map nach
(`noteEditStatusSaved`), sonst zeigten Seitenbaum und Filter die Stufe bis zum
nächsten Laden als aktuell.

## Verlauf

`page_editorial_status_events` protokolliert jeden **Wechsel** (gleiche Stufe
erneut setzen frischt nur den Anker auf; `status NULL` = entfernt). Die Tabelle
hat kein `book_id`: ein verschobener Abschnitt nimmt seinen Verlauf mit, das
Buch kommt zur Lesezeit aus `pages`. `statusHistory` spielt die Ereignisse nach
und liefert je Kalendertag (App-Zeitzone) die Verteilung **nach** dem letzten
Wechsel des Tages.

## Route ([routes/redaktion.js](../routes/redaktion.js))

| Route | Rolle | Antwort |
|---|---|---|
| `GET /redaktion/:book_id` | viewer | `{ enabled: true, journalistic, stufen, pages: {page_id → Eintrag}, counts }` |
| `GET /redaktion/:book_id/history` | viewer | `{ stufen, daily: [{date, <stufe>: n…}] }` |
| `GET /redaktion/:book_id/bedenken` | viewer | `{ enabled, pages: {page_id → { struktur, otone }} }` — nur publizistische Bücher, sonst `enabled: false` |
| `PUT /redaktion/page/:page_id` | editor | `{ status, note? }`: ohne `note` bleibt die Notiz stehen; Antwort trägt `bedenken` (Objekt oder `null`) |
| `PUT /redaktion/chapter/:chapter_id` | editor | alle Abschnitte inkl. Unterkapitel, Buch aus dem Kapitel; `bedenken` als Map page_id → Objekt |

Setzen erst ab `editor`: eine Stufe weiterzuschalten ist eine Entscheidung,
keine Ansicht.

## Oberflächen

Alle lesen **eine** Map: `$store.badges.editStatus` (+ `editStatusChain`). Sie
wird mit den Seitenbaum-Plaketten geladen
([tree/build.js](../public/js/book/tree/build.js)#`_applySidebarBadges`) und
nach jedem Setzen mit der Server-Antwort ersetzt. Gesetzt wird nichts optimistisch: die
Antwort trägt `stale` und den Anker, die der Client nicht selbst bilden kann.

- **Review-Link** ([share-links-card.js](../public/js/cards/share-links-card.js)#`markReviewed`): ist ein Review über den Share-Link vollständig (alle Reviewer fertig, nichts offen, [share-link.md → „Review-Modus"](share-link/review-modus.md#review-modus)), bietet die Karte «Geteilte Links» in redaktionellen Büchern «Als gegengelesen markieren» an — nur, solange das Ziel darunter steht. Gesetzt wird über dieselben Setter wie im Seitenbaum, nie automatisch.
- **Seitenbaum** ([tree/edit-status.js](../public/js/book/tree/edit-status.js)):
  vier Segmente hinter dem Namen, gefüllt bis zur Stufe, gedämpft bei `stale`.
  Am Kapitelkopf steht der abgeleitete Kapitelstand. Gesetzt wird per
  Rechtsklick (Abschnitt: Klick auf die aktive Stufe nimmt sie zurück; Kapitel:
  alle darunter). Der Status-Tooltip nennt die Stufe in der ersten Zeile.
- **Buchorganizer** ([book-organizer/redaktion.js](../public/js/book-organizer/redaktion.js)):
  Plakette + Combobox je Zeile, siehe [buchorganizer.md](buchorganizer.md).
- **Buchübersicht** (Kachel «Bearbeitungsstand»,
  [book-overview/edit-status.js](../public/js/book-overview/edit-status.js)):
  Verteilung, fertige Kapitel (oberste Ebene), Zahl der seither bearbeiteten.
  Ohne jede Stufe zeigt sie, wie man eine setzt.
- **Buchstatistik** ([bookstats.js](../public/js/book/bookstats.js)): Metriken
  «Abschnitte fertig» / «Abschnitte mit Bearbeitungsstand» aus dem Verlauf
  (eigene Zeitachse, nur Tage mit Wechsel) und eine Plakette mit dem aktuellen
  Stand.
- **Notebook-Editor** ([editor-page-status.html](../public/partials/editor-page-status.html)):
  Plakette im Kopf zeigt die Stufe und öffnet die Auswahl.
- **Kapitelbewertung / Bucheditor / Kapitel-Dashboard**: Segmente am
  Kapitelnamen bzw. an Abschnitt- und Kapitelköpfen des Manuskript-Streams
  (Klasse `.edit-status-meter`); die Kachel «Fortschritt» zeigt die Verteilung
  im Kapitel.
- **Bucheditor, Durchlesen:** Fortschritt je Kapitel und «Als … markieren und
  weiter» am Abschnittsende
  ([book-editor.md](book-editor/werkzeuge.md#durchlesen-kapitel-für-kapitel)).
- **Seitenbaum-Filter** (`treeEditFilter`, Knopf neben Auf-/Zuklappen): nur
  Abschnitte, die nicht auf der letzten Stufe stehen oder seither bearbeitet
  wurden; wirkt zusammen mit der Suche. Der Filter ist ein Filtermodus wie die
  Suche (`_treeIsFiltered`): Treffer-Kapitel offen, Auf-/Zuklappen aus, ein
  Mehr-Abschnitt-Kapitel mit einem Treffer bleibt Kapitelkopf + Abschnitt.
  Ohne bekannte Kette (gescheiterter `/redaktion`-Fetch) wirkt er nicht
  (`_editFilterActive`); beim Buchwechsel wird er zurückgesetzt. Steht alles
  auf der letzten Stufe, zeigt der Baum einen Hinweis mit «Filter zurücksetzen».
- **Buch-Chat**: Werkzeug `get_edit_status` ([chat-tools.md](chat-tools.md)),
  nur lesend, dazu eine Routing-Zeile im System-Prompt. Den Stand setzt der
  Autor, nicht die KI. **Plot-Chat**: dasselbe Werkzeug (ein Beat in einem
  fertigen Kapitel heisst Umbau).
- **Abschnitts-Chat**: die Stufe des offenen Abschnitts steht im Seiten-Block
  des System-Prompts ([edit-status-block.js](../public/js/prompts/edit-status-block.js)):
  frühe Stufen → Inhalt und Aufbau zuerst, die letzten beiden → nur Feinschliff.
- **Ideen-Chat**: Gliederung und Ideenliste tragen «— Stand: …» an jedem
  Abschnitt; eine offene Pendenz an einem fertigen Abschnitt prüft er zuerst.
- **Share-Leseansicht** (öffentlich, Leser-Sicht, [share-link.md](share-link.md)):
  leiser Hinweis «Stand: …» — bei Buch-/Kapitel-Share unter jeder
  Abschnitts-Überschrift (auch wenn die Überschrift wegen Gleichnamigkeit mit
  dem Kapitel entfällt), beim Abschnitts-Share im Masthead neben Umfang und
  Lesezeit. Server-gerendert in [lib/share-helpers.js](../lib/share-helpers.js)
  (`_statusLookup`, nur Stufen der Buch-Kette); `stale` zeigt der Leser nicht.
  Der Block zählt nicht zum Umfang und wird nicht vorgelesen
  (`TTS_SKIP_BLOCK_SEL`).

## Fertig, aber offene Pendenzen

Ein Abschnitt auf der letzten Stufe mit offenen Ideen ist ein Widerspruch:
entweder ist die Pendenz eingelöst, oder der Abschnitt ist nicht fertig. Er
wird sichtbar im Baum-Tooltip, in der Übersichtskachel (Klick öffnet das
Ideen-Board), an der Bahn im Ideen-Board (Plakette «fertig, aber offen»,
[ideen-board/edit-status.js](../public/js/book/ideen-board/edit-status.js)) und
im Ideen-Chat. Quelle der offenen Ideen ist `$store.badges.ideenCounts`.

## Freigegeben trotz Bedenken

Das publizistische Gegenstück: wer einen Beitrag auf «freigegeben» setzt,
bekommt in der Antwort mit, was dagegen spricht — Struktur-Urteil «verfehlt»
oder «lückenhaft» (nur zur geltenden Textsorte) und belegte O-Töne, deren
Autorisierung `ausstehend` oder `abgelehnt` ist. SSoT
[lib/freigabe-bedenken.js](../lib/freigabe-bedenken.js). **Hinweis, kein Gate:**
die Stufe ist gesetzt, der Seitenbaum und der Buchorganizer zeigen den Hinweis
(`reportReleaseBedenken`, Root) mit einem Sprung in die Übersicht der
Struktur-Karte («Vor der Freigabe offen»). Ein ungeprüfter Beitrag trägt kein
Struktur-Bedenken — unbekannt ist nicht schlecht. Details:
[journalismus.md](journalismus.md#freigabe-bedenken).

## Serien-Lektorat

`POST /jobs/batch-check` mit `skip_final: true` (setzt die App immer) lässt
Abschnitte aus, die auf der letzten Stufe stehen und seither unverändert sind
(`doneUnchangedPageIds`). Ein seither bearbeiteter fertiger Abschnitt läuft
wieder mit. Die Rückfrage nennt die Zahl, das Ergebnis `skippedFinal`.

## Fassung beim Abschluss

Steht durch eine Änderung jeder Abschnitt des Buchs auf der letzten Stufe der
Kette und ist seither unverändert (ein überarbeitetes Buch wird so erneut fertig), bietet die App an, den Stand als Fassung zu speichern
(`offerSnapshotIfBookDone`, `POST /snapshots/:bookId`). Nur beim Übergang,
nicht bei jedem Setzen, und nicht je Kapitel. **Why:** pro Kapitel entstanden
bei Kapiteln mit einem Abschnitt Fassungen im Sekundentakt. Gilt für jeden
Setz-Weg: Seitenbaum, Editor-Kopf, Kapitel-Setzen und Buchorganizer.

Der Lektorats-Punkt im Baum ist eine **andere** Achse (wann zuletzt geprüft,
abgeleitet). Dasselbe gilt für die Kachel «Fortschritt» im Kapitel-Dashboard.
Geprüft heisst nicht fertig.
