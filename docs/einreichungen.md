# Einreichungen

Die Karte «Einreichungen» (Gruppe Export, Hash `#…/einreichungen`) führt Buch darüber, an wen das Manuskript ging: Agentur, Verlag, Wettbewerb, Stipendium oder Sonstiges, mit welchen Unterlagen, welche Antwort kam und wann nachgefasst wird. Die Einreichungen gehören zum Buch und sind für alle Mitarbeiter sichtbar (Karte ab `viewer`); anlegen, ändern und löschen dürfen Editoren. Viewer sehen Überblick und Tabelle ohne Formular und Link in die Fassungen (die Fassungen-Karte verlangt `editor`); ihr Aktionsmenü trägt nur die lesenden Einträge, die der Server ab `viewer` erlaubt: «Verlauf», «Anschreiben» (lesen, kopieren, als Word laden) und «Unterlagen als ZIP». Bearbeiten, Status, Nachfassen, «Als Verlag übernehmen» und Löschen bleiben Editoren vorbehalten.

| Schicht | Ort |
|---|---|
| Tabellen | `book_submissions` (aktueller Stand), `book_submission_events` ([Verlauf](#verlauf)); [erd.md](erd.md) |
| Datenzugriff + Werte-Listen (SSoT) | [db/book-submissions.js](../db/book-submissions.js), Verlauf [db/submission-events.js](../db/submission-events.js) |
| Routen | [routes/submissions.js](../routes/submissions.js): `GET/POST /submissions/:book_id`, `PATCH/DELETE /submissions/:book_id/:id`; Verlauf [routes/submission-events.js](../routes/submission-events.js); Einfrieren [routes/submission-freeze.js](../routes/submission-freeze.js); Chat-Vorschläge [routes/submission-chat-proposals.js](../routes/submission-chat-proposals.js) |
| Karte | [submissions-card.js](../public/js/cards/submissions-card.js), [submissions.html](../public/partials/submissions.html) (+ `-form`, `-menu`, `-find`, `-history`) |
| Reine Helfer + Spiegel der Werte-Listen | [public/js/book/submissions.js](../public/js/book/submissions.js), gegated durch [book-submissions.test.mjs](../tests/unit/book-submissions.test.mjs) |

## Felder

- **Empfänger** (Pflicht, max. 200 Zeichen), **Art**, **Ansprechperson**, **Notizen** (max. 4000).
- **Link** (`url`, nur http/https; im Formular ohne Schema getippt ergänzt `submissionUrl` https) und **E-Mail** des Empfängers. Die Liste zeigt beide als Link bzw. `mailto:`.
- **Einsendeschluss** (`deadline_on`): Kalendertag, bis zu dem eine geplante Einreichung hinaus muss.
- **Status:** geplant → gesendet → mehr angefordert → Zusage / Absage / keine Antwort / zurückgezogen. Offen (Antwort steht aus) sind «gesendet» und «mehr angefordert».
- **Unterlagen:** Teilmenge von Anschreiben, Exposé, Synopsis, Leseprobe, Manuskript, Vita; gespeichert als JSON-Liste in Katalog-Reihenfolge.
- **Leseprobe-Vorgabe** (`leseprobe_unit` + `leseprobe_n`, Migration 0412): was der Empfänger als Leseprobe verlangt, «N Normseiten» oder «die ersten N Kapitel» (Einheiten und Höchstwert aus [lib/leseprobe.js](../lib/leseprobe.js), dieselben wie beim Word-Export). Im Body als `leseprobe: { unit, n }` oder `null`. Das Formular zeigt die Zeile, sobald «Leseprobe» angekreuzt ist; der Einheitenwechsel belegt 3 Kapitel bzw. 30 Normseiten vor. Das [Unterlagen-Paket](#unterlagen-paket) schneidet die Leseprobe danach zu.
- **Daten:** gesendet am, nachfassen am, Antwort am — reine Kalendertage (`YYYY-MM-DD`), der Server prüft das echte Datum. Nachfassen und Antwort liegen nicht vor dem Versand (`400 SUBMISSION_DATE_ORDER`, beim Teil-Update gegen den gespeicherten Stand); das Formular zeigt denselben Widerspruch schon beim Tippen (`submissionDateIssue`). «Geplant» trägt keine Versand-, Nachfass- und Antwortdaten: das Formular blendet sie aus, der Server leert sie.
- **Vorbelegung beim Statuswechsel** (Formular und Aktionsmenü, `statusDateDefaults`): wer auf einen Versand-Status stellt («gesendet», «mehr angefordert», «Zusage», «Absage»; `SENT_STATUSES` in [db/book-submissions.js](../db/book-submissions.js)), bekommt ein leeres «gesendet am» auf heute — «zurückgezogen» (oft vor dem Versand) und «keine Antwort» (der Versand liegt zurück) belegen es nicht vor; «mehr angefordert», «Zusage» und «Absage» füllen ein leeres «Antwort am». Vorhandene Daten bleiben, mit zwei Ausnahmen: folgt auf eine Antwort eine andere (mehr angefordert → Zusage), gilt für «Antwort am» heute, und «mehr angefordert» leert den erledigten Nachfass-Termin. Ein nur vorbelegtes «gesendet am» verschwindet im Formular wieder, wenn der gewählte Status keinen Versand bedeutet (`statusDraftDates`). «Nachfassen» hat Schnellwahlen (+4/+8/+12 Wochen; im Formular ab Versand, im Menü ab heute).

**Fällig** (`isSubmissionDue`) ist eine Einreichung, wenn ihr Nachfass-Datum erreicht ist und die Antwort noch aussteht, oder wenn sie geplant ist und der Einsendeschluss in höchstens 14 Tagen liegt (`DEADLINE_SOON_DAYS`) oder schon vorbei ist. Sie wird in der Liste markiert, zählt in der Kachel «Offen» mit und erscheint in der [Buchübersicht](#erinnerung-in-der-buchübersicht).

## Verlauf

Die Zeile in `book_submissions` ist der aktuelle Stand, `book_submission_events` hält jeden Schritt mit Kalendertag, Notiz und gegebenenfalls Textstand fest. Aktionsmenü → «Verlauf» öffnet ihn als Dialog ([submissions-history.js](../public/js/cards/submissions-history.js), [submissions-history.html](../public/partials/submissions-history.html)).

- **Statuswechsel schreibt der Server** (`recordStatusChange`), in derselben Transaktion wie die Änderung. Ein korrigiertes oder nachgetragenes Versand- oder Antwortdatum verschiebt den Eintrag, statt einen zweiten anzulegen. Eine Antwort, die am Tag ihrer Eintragung auf «gesendet» oder «geplant» zurückgestellt wird, gilt als Versehen: Eintrag und «Antwort am» gehen weg (`_undoResponse`). Später bleibt sie stehen, weil nach einer Nachreichung wieder auf Antwort zu warten ein echter Ablauf ist. Das Anlegen als «geplant» ist kein Schritt.
- **Von Hand** (ab `editor`): nachgefasst, Unterlagen nachgereicht, Notiz (`MANUAL_EVENT_KINDS`). Vor dem Versand nur Notizen. Nachfassen und Nachreichen setzen auf Wunsch den nächsten Nachfass-Termin. Beim Nachreichen lässt sich der heutige Text einfrieren; die Einreichung zeigt danach auf diese Fassung, der erste Versand behält seine im Verlauf.
- **Löschen** entfernt nur den Eintrag, Status und Daten bleiben. Trug er den aktuellen Textstand, gilt wieder der davor festgehaltene.
- **Routen:** `GET/POST /submissions/:book_id/:id/events`, `DELETE …/events/:event_id`; schreibende antworten mit `{ submission, events }`.

Die Antwortzeit (Kachel und Zeile) zählt bis zur **ersten** Antwort im Verlauf (`first_response_on`), die Liste zeigt, wie oft nachgefasst wurde (`followed_up_n`).

Tests: [tests/integration/submission-events.test.js](../tests/integration/submission-events.test.js), [submissions-history.spec.js](../tests/e2e-app/submissions-history.spec.js).

## Überblick und Liste

Über der Tabelle stehen vier Kennzahlen (offen samt fälligen, Zusagen samt «will mehr lesen», Absagen samt «ohne Antwort», Median der Antwortzeit samt längster offener Wartezeit), darunter die Verteilung nach Status als Balken. Gefiltert wird über die Chips der Toolbar (Alle, Offen, Fällig, Abgeschlossen, Geplant; leere Filter blendet die Leiste aus). Ist etwas fällig, weist ein Streifen darauf hin und setzt auf Klick den Filter «Fällig». Die Spalte «Nächster Termin» zeigt vor dem Versand den Einsendeschluss, danach das Nachfass-Datum.

Die Status-Spalte sortiert in Ablauf-Reihenfolge, leere Daten sinken in beide Richtungen ans Ende. Je Zeile stehen die Wartezeit («seit 5 Wochen unterwegs» / «Antwort nach 12 Tagen»), die Unterlagen und der Anriss der Notiz; abgeschlossene Einreichungen treten zurück.

Das Aktionsmenü setzt den Status direkt (Radio-Einträge) und für offene Einreichungen das Nachfass-Datum. Eine geplante Einreichung ohne Fassung friert dabei wie im Formular ein, sofern der neue Status ein Versand-Status ist.

## Erinnerung in der Buchübersicht

`GET /overview/:book_id` liefert den Teil `submissions` `{ due, latest }` (`submissionDueSummary`, dieselbe Regel wie in der Karte). Die Übersicht zeigt die Zahl am Werkzeug «Einreichungen» und als ersten der «Nächsten Schritte». Weggeklickt bleibt der Schritt weg, bis die nächste Einreichung fällig wird: `latest` im Tipp-Key ist der Tag, seit dem die jüngste ansteht (Beginn der Vorwarnzeit bzw. Nachfass-Datum, frühestens ihre letzte Änderung), nicht der Termin selbst.

## Gleichzeitiges Bearbeiten

Formular und Aktionsmenü schicken den Stand mit, den sie bearbeiten (`expected_updated_at`). Hat inzwischen ein anderer Tab oder Mitautor gespeichert, antwortet `PATCH` mit `409 SUBMISSION_CONFLICT` und dem aktuellen Stand — geprüft vor und nach dem Sammeln des Textes zum Einfrieren, das zweite Mal in der Schreib-Transaktion; das Formular bleibt offen, warnt und bietet «Änderung übernehmen» — ein zweites Speichern überschreibt bewusst. Ohne das Feld (API) gilt «letzter gewinnt».

## Textstand einfrieren

Beim Speichern mit «Textstand einfrieren» verknüpft der Server die Einreichung mit einer [Fassung](fassungen.md). Vorbelegt ist der Haken nur, wenn der Text gerade hinausgeht: bei einer neuen Einreichung und beim Bearbeiten einer «geplanten» ohne Fassung, die jetzt einen Versand-Status bekommt. Eine längst gesendete Einreichung ohne Fassung friert beim Bearbeiten nur ein, wer den Haken bewusst setzt — sonst hinge an ihr still der heutige Text. Nur Versand-Status frieren ein (Server und Formular mit derselben Liste); «geplant», «zurückgezogen» und «keine Antwort» nie — dort ging heute kein Text hinaus.

- Ist der Text seit der letzten Fassung unverändert (`sameAsBaseline`), wird diese verknüpft; sonst entsteht eine neue manuelle Fassung mit dem Empfänger als Label.
- Einreichung und Fassung entstehen in einer Transaktion: scheitert das Einfrieren, wird auch die Einreichung nicht angelegt bzw. nicht geändert (ein zweiter Klick auf Speichern ergäbe sonst eine Dublette).
- Eine schon verknüpfte Fassung bleibt; das Formular bietet das Einfrieren dann nicht mehr an. Einen neuen Textstand bekommt die Einreichung über «nachgereicht» im [Verlauf](#verlauf).
- Zurück auf «geplant» löst die Verknüpfung: es ging doch nichts hinaus.
- Ein leeres Buch friert nichts ein.
- Wird die Fassung gelöscht, bleibt die Einreichung stehen (`ON DELETE SET NULL`).

So ist später nachvollziehbar, welche Version die Agentur gelesen hat; die Spalte «Textstand» öffnet die Fassungen.

## Live-Abgleich

Schreibende Requests auf `/submissions` melden den Bereich `submissions` ([live-sync.md](live-sync.md)); offene Einreichungen-Karten anderer Tabs, Geräte und Mitautoren laden still nach. Entsteht beim Einfrieren eine neue Fassung, meldet die Route zusätzlich `fassungen`.

## Verlag übernehmen

Bei einer Verlags-Einreichung mit Zusage bietet das Aktionsmenü «Als Verlag übernehmen»: der Empfänger landet als `publisher` in den Publikationsdaten (`PUT /publication/:book_id`). Die Einreichung selbst ist kein Ort für Buch-Metadaten — der Verlag lebt nur in `book_publication` (Gate `OWNERS` in [book-meta-single-place.test.js](../tests/unit/book-meta-single-place.test.js)).

## Anschreiben

Aktionsmenü einer Einreichung → «Anschreiben» öffnet einen Dialog mit dem Begleitbrief an genau diesen Empfänger. «Entwurf schreiben» (Editoren) startet den Job `POST /jobs/cover-letter` `{ book_id, submission_id }` (Mindestrolle editor, Modellstufe `standard`); sein Ergebnis landet **nur im Textfeld** — gespeichert wird erst über «Speichern», ein KI-Lauf überschreibt nie selbst ein Feld. Steht schon Text im Feld, fragt die Karte vorher nach. Kopieren (für den E-Mail-Text) und Word-Download gibt es vom gespeicherten Stand.

| Schicht | Ort |
|---|---|
| Spalte | `book_submissions.cover_letter` (Migration 0406), eine Fassung je Einreichung, keine Historie |
| Datenzugriff | [db/submission-cover-letter.js](../db/submission-cover-letter.js) |
| Routen | [routes/submission-cover-letter.js](../routes/submission-cover-letter.js): `GET/PUT /submissions/:book_id/:id/cover-letter` (viewer lesen, editor schreiben; leer löscht), `GET …/cover-letter/docx` |
| Job + Prompt | [routes/jobs/cover-letter.js](../routes/jobs/cover-letter.js), [prompts/anschreiben.js](../public/js/prompts/anschreiben.js) |
| Word | [lib/cover-letter-docx.js](../lib/cover-letter-docx.js) über `proseDocx` aus [lib/expose-docx.js](../lib/expose-docx.js) — derselbe Manuskript-Builder wie das Exposé, als Brief ohne Überschrift und Kopfzeile |
| Oberfläche | Slice [submissions-cover-letter.js](../public/js/cards/submissions-cover-letter.js), Dialog [submissions-cover-letter.html](../public/partials/submissions-cover-letter.html) |

**Der Text geht nicht still verloren.** Solange der gespeicherte Brief nicht geladen ist (`clLoaded`), ist das Feld gesperrt und Speichern wirkungslos. Wer während des Speicherns weitertippt, behält den neuen Text als ungespeichert. Brief, Formular und Verlaufs-Eintrag melden sich über `x-unsaved` an ([DESIGN.md](design/formulare.md#ungespeicherte-eingaben)); schliesst die Karte ohne vorherige Klärung, fragt `leaveCoverLetter` nach und speichert am Buch, zu dem der Brief gehört. Ein laufender KI-Entwurf hält Neuladen und App-Update ebenfalls auf (`registerUnsaved`).

**Nichts doppeln.** Der Prompt liest alles live an seinem Ort: Empfänger, Art, Ansprechperson, beigelegte Unterlagen, Leseprobe-Umfang und Notizen (als interne Angaben, nicht zum Zitieren) an der Einreichung; Logline und Kurzinhalt (bzw. Kurzbeschreibung + Alleinstellung) aus dem **jüngsten Exposé des Users**, Autorfassung vor KI-Fassung ([expose.md](expose.md)); Autorname, Untertitel, Vita, Zielgruppe, Vergleichstitel aus `book_publication`; Genre und «fertig?» aus `book_settings`; Umfang in Normseiten aus `page_stats`. Gespeichert wird nur der Brief. Kein Manuskripttext im Prompt — der Brief stellt das Buch vor, er fasst es nicht neu zusammen.

**Ohne Exposé kein Entwurf** (`400 COVER_LETTER_NO_EXPOSE`): sonst müsste das Modell das Buch erfinden. Der Job prüft `truncated` (über `aiCall`) und das Pflichtfeld `brief`; leer → `job.error.coverLetterIncomplete`.

`updated_at` der Einreichung bleibt beim Speichern des Briefs unberührt: es ist der Bearbeitungsstand des Formulars (409 bei überholtem Stand), und der Brief wird nicht im Formular bearbeitet.

Tests: [tests/integration/cover-letter.test.js](../tests/integration/cover-letter.test.js), [submissions-cover-letter.test.mjs](../tests/unit/submissions-cover-letter.test.mjs).

## Kontaktdaten

Name, Postanschrift, E-Mail, Telefon und Website pflegt jeder User einmal für sein Konto (Einstellungen → Allgemein → «Kontakt für Einreichungen»; `app_users.contact_json`, Migration 0411, `GET/PATCH /me/settings` Feld `contact`). Felder und Längen stehen in [author-contact.js](../public/js/shared/author-contact.js), das Server und Browser gemeinsam nutzen. Der Kontaktblock erscheint auf der Titelseite der Normseiten-Fassung im Word-Export ([word-export.md](word-export.md)), am Ende des Exposés ([expose.md](expose.md)), als Briefkopf des Anschreibens und in allen Dokumenten des [Unterlagen-Paketes](#unterlagen-paket). Kopiert man das Anschreiben, hängt die Karte die Unterschrift an, sofern sie nicht schon im Text steht. Die Daten gehören zum Konto, die Unterlagen eines Buchs tragen aber immer die des **Buch-Owners**, gleich wer sie herunterlädt ([lib/book-contact.js](../lib/book-contact.js)#`bookContact`): sie gehen in seinem Namen hinaus. Der Name im Block ist der bürgerliche aus den Kontaktdaten; fehlt er, springt der Autorname aus `book_publication` ein. Fehlen die Daten des Owners, meldet das der [Druckreife-Check](druckreife.md) im Ziel «Einreichung».

## Unterlagen-Paket

Aktionsmenü einer Einreichung → «Unterlagen als ZIP» setzt die angekreuzten Unterlagen als Word-Dateien in ein ZIP: Anschreiben, Exposé, Synopsis, Leseprobe, Manuskript und Vita. Das ist der Job `POST /jobs/submission-package` `{ book_id, submission_id, text? }` (ab `viewer`, ohne Modell, `NO_AI_JOB_TYPES`). Den Download liefert `GET /jobs/submission-package/:id/file`. Code: [routes/jobs/submission-package.js](../routes/jobs/submission-package.js), Oberfläche [submissions-package.js](../public/js/cards/submissions-package.js) + [submissions-package.html](../public/partials/submissions-package.html).

- **Kein KI-Call:** gesetzt wird nur, was schon da ist. Das Ergebnis nennt, was dabei ist und was fehlt, je mit Grund (kein gespeicherter Brief, kein Exposé, keine Vita). Ist gar nichts dabei, endet der Job mit `job.error.packageEmpty`. Eine Einreichung ohne Unterlagen lehnt schon der Start ab (`400 SUBMISSION_NO_MATERIALS`).
- **Textstand:** `text: 'snapshot'` (Vorgabe) nimmt Manuskript und Leseprobe aus der eingefrorenen Fassung, ohne Fassung aus dem aktuellen Text; `text: 'live'` immer aus dem aktuellen. Hält die Einreichung eine Fassung fest und gehört Text ins Paket, fragt die Karte vorher (`packageNeedsTextChoice`); bei «mehr angefordert» ist der aktuelle Text vorgewählt. Das Ergebnis nennt den Stand und bietet bei «mehr angefordert» an, das Nachreichen im [Verlauf](#verlauf) einzutragen.
- **Leseprobe:** nach der [Leseprobe-Vorgabe](#felder) der Einreichung, ohne Vorgabe 30 Normseiten.
- **Satz:** Manuskript und Leseprobe setzt derselbe Renderer wie der Word-Export (`renderBookDocx` in [routes/jobs/shared/docx-render.js](../routes/jobs/shared/docx-render.js)), mit dem Word-Profil des exportierenden Kontos: das als Standard markierte, sonst das erste; ohne Profil die Vorgabe aus [lib/docx-export-defaults.js](../lib/docx-export-defaults.js)#`defaultConfig` (`_docxConfig`). Ob die Titelseite den Kontaktblock trägt, entscheidet das Profil (`title.contact`, in der Vorgabe an); er zeigt die Kontaktdaten des Buch-Owners, ebenso der Briefkopf des Anschreibens. Das Job-Ergebnis trägt den Profilnamen (`profileName`, `null` = Vorgabe). Exposé und Synopsis kommen aus [lib/expose-docx-book.js](../lib/expose-docx-book.js) (derselbe Weg wie der Exposé-Download), das Anschreiben aus [lib/cover-letter-docx.js](../lib/cover-letter-docx.js).

Tests: [tests/integration/submission-package.test.js](../tests/integration/submission-package.test.js).

## Verlagsrecherche im Recherche-Chat

**Einstieg «Wo einreichen?»** ([submissions-find.js](../public/js/cards/submissions-find.js), [submissions-find.html](../public/partials/submissions-find.html)): Knopf in Toolbar und Leerzustand. Die Wahl Agenturen, Verlage, Wettbewerbe oder Stipendien öffnet den Recherche-Chat mit einer vorbelegten Frage (`EVT.RESEARCH_CHAT_ASK`), die schon eingetragene Adressaten derselben Art nennt. Gesendet wird sie vom User. Sichtbar nur mit Schreibrecht, eingeschaltetem Recherche-Chat und einem Buchtyp mit Exposé.

Wo das Buch eingereicht werden kann, also bei Buchtypen mit Exposé, bietet der [Recherche-Chat](recherche-chat.md) das Ausgabe-Werkzeug `propose_submission` an. Fragt der Autor, wo er das Buch anbieten kann, sucht das Modell im Web Verlage, Agenturen, Wettbewerbe oder Stipendien, deren Programm passt. Es liest deren Einsendebedingungen und schlägt jeden Adressaten einzeln vor, mit geprüfter Seite, Kontakt, E-Mail, Einsendeschluss, verlangten Unterlagen und Leseprobe-Umfang sowie Vorgaben (Form, Weg, ob unverlangt). Eine Ausschreibung, deren Frist vorbei ist, weist das Werkzeug ab. Ebenso schlägt es Vergleichstitel vor, die es per Treffer belegt hat.

- **Sammeln** ([routes/jobs/research-chat-submission.js](../routes/jobs/research-chat-submission.js)): nichts wird gespeichert. Die Vorschläge stehen in `context_info.proposals` hinter Fundstücken, Änderungen und Ideen (`type: 'submission_create' | 'vergleichstitel_add'`); die Links tragen `verified` wie bei Fundstücken. Ein Adressat, an den schon eine Einreichung läuft, trägt `exists_submission_id`; ein Vergleichstitel, der schon in den Publikationsangaben steht, trägt `exists_in_publication`. Beides sieht auch das Modell im Werkzeug-Ergebnis.
- **Übernehmen** (`POST /submissions/chat-proposal/apply`, [routes/submission-chat-proposals.js](../routes/submission-chat-proposals.js), ab `editor`): Ein Adressat wird zur Einreichung im Status «geplant», mit Art, Kontakt, Link, E-Mail, Einsendeschluss, Unterlagen und Leseprobe-Vorgabe (eine verlangte Leseprobe ist auch angekreuzt); die Notizen enthalten Vorgaben und Begründung, beschriftet in der Sprache des Users. Ein Vergleichstitel wird als neue Zeile an `book_publication.vergleichstitel` angehängt (`400 VERGLEICHSTITEL_FULL` über dem Feld-Deckel). Schreiben und «übernommen» geschehen in einer Transaktion. Vor dem Übernehmen lassen sich nur Empfänger, Kontakt und Notizen (bzw. der Vergleichstitel) ändern (`edits`); alles andere übernimmt der Server unverändert aus dem Vorschlag, anpassen lässt sie sich danach in der Einreichung. Ist die angelegte Einreichung gelöscht, zeigt die Karte den Vorschlag wieder als offen mit «Erneut übernehmen» (sie lädt dazu die Einreichungen des Buchs mit der Session), und der Server legt sie neu an.
- **Verwerfen und wieder öffnen:** `PATCH /submissions/chat-proposal` (geteilte Fabrik [chat-proposal-status.js](../routes/chat-proposal-status.js)). Das Gerüst der Übernehmen-Route (Nachricht, Session-Besitz, Buch-ACL, «übernommen» festhalten) teilt sie mit den Fundstück-Änderungen des Recherche-Chats: [chat-proposal-apply.js](../routes/chat-proposal-apply.js).
- **Oberfläche:** [recherche-chat-submissions.html](../public/partials/recherche-chat-submissions.html) + [research-chat-submissions.js](../public/js/chat/research-chat-submissions.js). Nach dem Übernehmen führt ein Knopf zu den Einreichungen bzw. zur Publikation.

Tests: [tests/integration/submission-chat-proposals.test.js](../tests/integration/submission-chat-proposals.test.js), Weiche im Prompt in [recherche-prompt.test.mjs](../tests/unit/recherche-prompt.test.mjs).

## Mitnahme

Die Einreichungen reisen samt Verlauf, Anschreiben und Leseprobe-Vorgabe im `.swbook` mit (`WERK_TABLES`, [book-migration.md](book-migration.md)); die verknüpften Fassungen nicht, `snapshot_id` wird beim Import leer.
