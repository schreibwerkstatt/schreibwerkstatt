# Client-Vertrag — Änderungen

Neueste oben. Je Abschnitt: was sich geändert hat, und was ein Client tun **muss** (Bruch, Frist) bzw. tun **darf** (neues Feld, neuer Weg). Regeln: [README.md](README.md).

## api 29 · editorApi 1

Ideen, additiv:

- **Neues Feld `passage`** an `Idee` (`{ quote, bid, start }` oder null): die Textstelle, die beim Erfassen markiert war. `POST /ideen` und `PATCH /ideen/{id}` nehmen es an; ein Umzug ohne `passage` löst die Stelle.

**Clients müssen:** nichts. **Clients dürfen:** beim Erfassen aus einer Markierung die Stelle mitschicken und im Text anzeigen. Ist der Wortlaut nicht mehr auffindbar, bleibt die Idee am Abschnitt.

## api 28 · editorApi 1

Ideen, additiv:

- **Neuer Wert in `sources[].kind`**: `analysis_text` (im Web markierte Stelle eines Analyse-Texts ohne eigene Herkunft, z. B. Rückblick, Figuren- oder Szenen-Beschreibung, Lektorat-Analyse).

**Clients müssen:** nichts, ein unbekannter Wert wird wie bisher ignoriert. **Clients dürfen:** ein Label für den Wert anzeigen.

## api 27 · editorApi 1

Abschnitt löschen, neuer Fehlerfall:

- **`DELETE /content/pages/{page_id}` antwortet `423 PAGE_LOCKED`**, wenn eine andere Person den Abschnitt für ein Lektorat gesperrt hat (gleicher Körper wie beim Push). Gelöscht wird dann nichts.

**Clients müssen:** nichts, solange ein Fehler beim Löschen den lokalen Abschnitt stehen lässt. **Clients dürfen:** die Sperre wie beim Push beim Namen nennen.

## api 26 · editorApi 1

Ideen, additiv:

- **Vier neue Werte in `sources[].kind`**: `plot_consistency`, `plot_abgleich`, `motif_consistency`, `draft_consistency` (festgehaltene Befunde aus Plot-, Motiv- und Figur-Werkstatt).

**Clients müssen:** nichts, ein unbekannter Wert wird wie bisher ignoriert. **Clients dürfen:** ein Label für die vier Werte anzeigen.

## api 25 · editorApi 1

Synonyme, Bundle, additiv:

- **Treffer über die Grundform sind eingeklappt** (`lookupThesaurus` gibt `lemma` zurück): sie sind ungebeugt und würden im Satz meist falsch stehen. Der Knopf `.synonym-more` zeigt sie, die KI-Liste darüber bleibt vollständig. Ohne `lemma` ändert sich nichts.
- **Neuer, optionaler i18n-Key `synonym.showBaseForms`** (Knopf-Text, de «Grundformen anzeigen», en «Show base forms»). Fehlt er, gilt `synonym.moreGroups`; fehlen beide, bleibt die Liste ungekürzt.

Server: `GET /openthesaurus/synonyms` lässt bei einem klein geschriebenen Wort die Gruppen des gleichlautenden Substantivs weg («meiden» ohne «das Meiden»). `POST /jobs/synonym` gibt der KI bei gebeugten Wörtern die Thesaurus-Treffer der Grundform als Kandidaten mit; Anfrage und Antwort bleiben gleich.

**Clients müssen:** nichts. **Clients dürfen:** `lemma` und beide i18n-Keys an den Synonym-Controller durchreichen.

## api 24 · editorApi 1

Inhalt eines Exports, kein neues Feld und kein neuer Weg:

- **`GET /export/book/{id}/md` setzt Abschnitten ohne Kapitel ihren Titel voran** (`## Vorwort`), auf der Ebene eines Hauptkapitels. Kein Titel, wo der Text selbst mit einer Überschrift beginnt oder der Abschnitt eine eigene Schlagzeile trägt.

**Clients müssen:** nichts. Wer das Markdown als Datei sichert, bekommt die Überschrift ohne Änderung mit.

## api 23 · editorApi 1

Synonyme, additiv. Bundle:

- **`.synonym-more` ist mit ↑/↓ erreichbar**, Enter klappt auf und wählt das erste neue Wort. Der gewählte Knopf trägt wie ein Wort `.synonym-entry--active`.
- **Neuzeichnen einer Liste scrollt nicht mehr zur gewählten Zeile** (KI-Antwort, Aufklappen); gescrollt wird nur bei ↑/↓ und nach dem Aufklappen per Enter.
- **Ersetzt wird genau das Wort:** ein mitmarkiertes Leerzeichen, ein Randzeichen («Haus-») oder der Absatzwechsel nach einem Dreifachklick bleiben stehen. Ein teilweise formatiertes Wort (`<em>Haus</em>tier`) wird als ganzes gesucht und ersetzt.
- **Tippen schliesst den Picker auch bei eigener Auswahl**; das Kürzel bei offenem Picker (gehalten, doppelt) löst nichts aus.
- **Satz-Kontext trennt Zeilen:** `<br>` und verschachtelte Blöcke werden im Satz zu einem Leerzeichen.
- **`lookupThesaurus` darf `lemma` zurückgeben** (Feld der Server-Antwort): dann stehen die KI-Vorschläge über den ungebeugten Thesaurus-Treffern. Ohne `lemma` bleibt die Reihenfolge.

Server: `GET /openthesaurus/synonyms` findet Wörter in Schweizer Schreibung («gross», «verliess») über ihre ß-Form.

**Clients müssen:** nichts. **Clients dürfen:** `lemma` an den Synonym-Controller durchreichen.

## api 22 · editorApi 1

Editor-Bundle, nur additiv:

- **Neu `handle.onSaveFailed(cb)`** (optional, Abmelde-Funktion zurück): meldet `{ pageId, name, html, error }`, wenn `savePage` beim letzten Sichern ablehnt: beim Wechsel per `setPage` auf einen anderen Abschnitt und in `destroy()` (vor dem Erfüllen seines Promise). Dafür gibt es keinen Neuversuch, der Text wäre sonst weg.
- **`replaceContent` gibt auch während einer laufenden Komposition `false` zurück** (IME, Android-Tastatur). Bedeutung wie bisher: nichts geändert, der nächste Save bringt eine neue Merge-Antwort.
- **`replaceContent` erhält ein gerade getipptes Leerzeichen am Absatzende** und den Caret am Anfang einer weichen Zeile.
- **`destroy()` sichert auch, was während seines letzten Saves getippt wurde**, und nimmt alle Listener vom Container.
- **Einfügen vereinheitlicht Zeilenenden** (`\r\n`, `\r` → `\n`); in WebKit blieb sonst ein unsichtbares `\r` im Text.
- **ETag von `GET /content/editor-bundle.zip` hängt nur noch am Inhalt.** Ein Server-Release ohne Änderung am Bundle antwortet `304`; `sourceCommit` im gecachten `bundle-manifest.json` nennt dann den Stand des letzten Downloads.
- Das Bundle enthält keine Fremdbibliotheken der Web-App mehr (`js/vendor/`, `js/lazy-libs.js`, `js/utils.js`).

**Clients müssen:** nichts. **Clients dürfen:** `onSaveFailed` abonnieren und den mitgegebenen Text selbst sichern.

## api 21 · editorApi 1

Erfassen aus der Browser-Erweiterung (`POST /capture`), nur additiv. Betrifft macOS und Android nicht; der Endpunkt steht darum nicht in `openapi.json`, sein Vertrag in [docs/clients.md](../docs/clients/erweiterung.md#dritter-client-browser-erweiterung-chrome-capture-scope).

- **`POST /capture` liest optional `urls: [{ url, label }]`**, weitere Verweise des Fundstücks zusätzlich zu `url` (PDF, Permalink). `url` steht zuerst, Schreibweisen derselben Adresse werden zusammengefasst, höchstens 20 insgesamt, Label bis 300 Zeichen. Ein unbrauchbarer Eintrag → `400 INVALID_URL` (`params.max`), kein Array → `400 INVALID_FIELD` (`params.field: "urls"`).
- **`POST /capture` liest optional den Header `Idempotency-Key`** (8–100 Zeichen `[A-Za-z0-9_-]`) wie `POST /research`: derselbe Schlüssel desselben Kontos liefert 24 h lang die erste Antwort noch einmal, mit `Idempotent-Replayed: true`. Der Speicher überlebt keinen Server-Neustart.
- **Doppelklick-Schutz (10 Minuten):** ein Fund gilt nur noch als derselbe, wenn der vorhandene alle mitgeschickten Verweise schon trägt.
- Form der Antwort unverändert.

**Clients müssen:** nichts. **Clients dürfen:** beides immer mitschicken, ein älterer Server ignoriert es. `GET /config` ist für `capture`-Token gesperrt, `clientContract.api` dort also nicht lesbar. Ob `urls` ankam, zeigt `research_item.urls` in der Antwort: fehlt ein mitgeschickter Verweis, kennt der Server das Feld nicht.

## api 20 · editorApi 1

Konto in der Konfiguration, nur additiv:

- **`GET /config` trägt `user`:** `{ email }` des angemeldeten Kontos oder `null`. Mit `Authorization: Bearer swd_…` ist es die Adresse des Kontos, zu dem das Token gehört. Request, Statuscodes (200/401/403) und Auth-Scope bleiben gleich. Der Server liefert das Feld schon länger, neu ist die Zusage; im Schema ist es optional.

**Clients dürfen:** nach dem Koppeln mit einem neuen Token `user.email` mit der gemerkten Adresse vergleichen und wartende Änderungen bei gleichem Konto ohne Nachfrage behalten. Fehlt `user`, ist es `null` oder ist keine Adresse gemerkt, weiterhin nachfragen.

## api 19 · editorApi 1

Block-IDs beim Merge, nur additiv:

- **Server-Merge (`PUT` mit `base_html`) verliert keine Absätze mit doppelter `data-bid` mehr.** Der Browser klont die ID beim Enter; bisher blieb pro ID nur ein Block übrig, die anderen fielen ohne `409` weg. Der Server macht die IDs von Basis und Push jetzt vor dem Merge eindeutig und bildet sie über Blockart und Text auf die IDs ab, die er selbst vergeben hat. Das gilt auch, wenn `base_html` der eigene gesendete Stand ist. Neue Absätze aus einem Push mit verlorener Antwort stehen nach dem nächsten Merge nicht mehr doppelt.
- **`merge_conflicts` kann eine ID nennen, die der Client nicht kennt**, wenn der kollidierende Block im Push keine eigene hatte. Auswerten: leer oder nicht leer.
- **Bundle:** `bridge.savePage` bekommt HTML mit eindeutigen, vollständigen Block-IDs, sobald der geladene Stand welche trägt. Eine unveränderte Seite löst weiterhin keinen Save aus. `replaceContent` wertet Unterschiede nur in den IDs nicht als weitergeschrieben. Signaturen bleiben gleich.

**Clients dürfen:** nichts tun. `data-bid` weiterhin nie entfernen. Wer mit `mergeBlocks` aus dem Bundle selbst mergt, sollte dafür HTML aus `savePage` dieses Bundles nehmen; `mergeBlocks` gleicht die IDs nicht selbst ab.

## api 18 · editorApi 1

Synonyme, nur Bundle, additiv:

- **`createSynonymController` kürzt lange Thesaurus-Listen**, damit die KI-Sektion ohne Scrollen sichtbar bleibt: ganze Bedeutungsgruppen in Server-Reihenfolge bis höchstens acht Wörter, die erste Gruppe immer (allein zu lang auf acht gekürzt). Darunter steht ein Knopf `.synonym-more`, der alle Gruppen zeigt; Fokus und Auswahl bleiben dabei im Editor, eine per ↑/↓ gewählte Zeile bleibt gewählt. Beim nächsten Öffnen ist die Liste wieder gekürzt. Die KI-Liste wird nie gekürzt und nur gegen die sichtbaren Thesaurus-Wörter gefiltert (nach dem Aufklappen gegen alle).
- **Neuer, optionaler i18n-Key `synonym.moreGroups`** (Knopf-Text, de «Weitere Bedeutungen anzeigen», en «Show more meanings»). Gibt `i18n` den Key selbst zurück, weil der Host ihn nicht kennt, bleibt die Liste ungekürzt wie bisher und der Knopf erscheint nicht.
- Optionen und Signaturen bleiben gleich; `.synonym-more` bringt sein CSS in `synonym-menu.css` selbst mit.

**Clients dürfen:** `synonym.moreGroups` in ihre an `createSynonymController` gereichten Strings aufnehmen, dann kürzt der Picker. Ohne den Key bleibt alles wie bisher.

## api 17 · editorApi 1

Gleichzeitiges Bearbeiten, nur additiv:

- **`POST /content/pages/{page_id}/revisions/{rev_id}/restore` liest optional `expected_updated_at`** (Stempel des Abschnitts, wie der User ihn sah). Hat inzwischen jemand anders gespeichert → `409 PAGE_CONFLICT` in derselben Form wie beim `PUT /content/pages/{page_id}`, nichts geschrieben. Ohne Stempel überschreibt der Restore wie bisher. Kein gültiger String → `400 INVALID_EXPECTED_UPDATED_AT`.
- **Server-Merge (`PUT` mit `base_html`) erkennt die Wiederholung:** derselbe Push (gleiche `save_id`) nach verlorener Antwort schreibt nichts und antwortet `200` mit `save_match: "replay"` **und** `merged: true`. `last_save_id` bleibt nach einem gemergten Write `null`, ein Nachfolger mit dieser Kennung in `own_save_ids` läuft weiter durch den Merge.
- **Block-Merge auf Wort-Ebene:** ändern beide Seiten denselben Absatz an verschiedenen Stellen, mergt der Server still (`merged: true`) statt `409` mit `merge_conflicts`. Nur überlappende Änderungen bleiben Kollision. Loser Text ausserhalb von Blöcken geht im Merge nicht mehr verloren. Gleiches gilt im Bundle (`mergeBlocks`, Signatur und Rückgabeform unverändert; ein Eintrag kann `tag: '#text'` tragen).
- **Body-Push ohne `expected_updated_at`** bleibt erlaubt, wird aber als `PAGE_SAVE_UNGUARDED` geloggt.

**Clients dürfen:** beim Restore den Stempel mitschicken und auf `409` nachfragen («inzwischen geändert – trotzdem wiederherstellen?», erzwingen = ohne Stempel). Eine `replay`-Antwort mit `merged: true` wie eine Merge-Antwort behandeln (`html` übernehmen). Ignorieren bleibt korrekt.

## api 16 · editorApi 1

Synonyme, nur additiv:

- **`GET /openthesaurus/synonyms` schreibt für Schweizer Bücher auf ss um** — dieselbe Regel wie die KI-Synonyme (`POST /jobs/synonym`): deutsches Buch mit Region CH/LI, dessen Text kein ß enthält. Wort und Hinweis werden umgeschrieben; fallen danach zwei Einträge oder ein Eintrag und das Suchwort zusammen, bleibt nur der erste. `gruppe` bleibt erhalten.
- **`word` über 120 Zeichen** antwortet `200` mit leerer Liste, ohne Anfrage an OpenThesaurus (bisher wurde jeder String weitergereicht). Gleicher Deckel wie `POST /jobs/synonym`.
- **Bundle:** `createSynonymController` öffnet auf ⌘⇧S den Picker direkt (das Zwischenmenü «Synonyme für …» entfällt, Thesaurus und KI laden sofort), bedient ihn mit ↑/↓ + Enter, stoppt Escape beim Picker (erreicht den Host nicht mehr) und ersetzt nichts, wenn an der Stelle inzwischen nicht mehr das Wort steht. Der Hotkey wirkt auch in Fenstern unter 768 px Breite, der Picker richtet sich am sichtbaren Band aus. Optionen und Signaturen bleiben gleich; die Klasse `.synonym-menu` bleibt im CSS.

**Clients dürfen:** nichts tun. Der i18n-Schlüssel `synonym.menu.searchFor` wird nicht mehr abgefragt; ein Client, der Escape bei offenem Picker selbst abfängt, sieht es nicht mehr.

## api 15 · editorApi 1

Ideen, nur additiv:

- **`Idee` trägt `due_date`:** optionale Fälligkeit als Kalendertag `YYYY-MM-DD` (ohne Uhrzeit und Zeitzone), `null` = ohne Termin. So stehen alle bestehenden Ideen da.
- **`POST /ideen` und `PATCH /ideen/{id}` lesen `due_date`** (optional). Im PATCH entfernt `null` den Termin; Stufe, Ort und Board-Rang (`sort_order`) bleiben unberührt. Ein ungültiger Tag antwortet `400 INVALID_DUE_DATE`.

**Clients dürfen:** die Fälligkeit anzeigen, setzen und danach sortieren. Die Web-App markiert eine offene Idee mit Termin vor heute als überfällig. Ignorieren bleibt korrekt.

## api 14 · editorApi 1

Ideen, additiv plus eine Klarstellung der Reihenfolge:

- **`Idee` trägt `anchored_at`:** seit wann die Idee an ihrem aktuellen Ort hängt — beim Anlegen gesetzt, bei jedem Anker-Wechsel (`PATCH /ideen/{id}` mit `page_id`/`chapter_id`, auch zum Buch) neu. Bestehende Ideen tragen ihr Anlegedatum. Die Web-App misst daran «Abschnitt seit der Idee stark umgeschrieben».
- **`PATCH /ideen/{id}`: ein Anker-Wechsel setzt `sort_order` auf 0** — wie bisher schon ein Stufenwechsel. Die Idee steht damit oben in ihrer neuen Board-Zelle, statt die Rangzahl ihrer alten Zelle mitzunehmen. Gleicher Anker bleibt ohne Wirkung.

**Clients dürfen:** `anchored_at` lesen und anzeigen; ignorieren bleibt korrekt. Wer `sort_order` nach einem Umzug selbst neu nummeriert (`PUT /ideen/order`), muss nichts ändern.

## api 13 · editorApi 1

Abschnitts-Revisionen, nur additiv:

- **`GET /content/pages/{id}/revisions`:** `source` kann neu `merge` sein: Die Web-App hat den folgenden Abschnitt in diesen aufgehen lassen («Mit nächstem Abschnitt zusammenführen» im Kapitelbaum). `summary` ist dann `merge from #<id>` (der aufgegangene Abschnitt, jetzt im Papierkorb); davor steht eine Revision mit `summary` `before merge`, sofern sich der Stand von der jüngsten Revision unterscheidet (sonst ist diese der Stand davor). Die Route dafür (`POST /content/pages/{id}/merge-next`) ist kein Vertrag.

**Clients dürfen:** `merge` beschriften (Web-App: «Zusammengeführt»); unbekannte Werte weiter roh anzeigen.

## api 12 · editorApi 1

Ideen, nur additiv:

- **`Idee` trägt `sources`** (Liste von `IdeeSource { kind, ref, created_at }`, älteste zuerst): woher die Idee stammt — ein Chat-Vorschlag (`chat_page`, `chat_book`, `chat_research`, `chat_plot`, `chat_ideen`) oder ein festgehaltener Analyse-Befund (`chapter_review`, `book_review`, `continuity`, `redundancy`, `narrative_profile`). Leer = von Hand angelegt, so stehen auch alle bestehenden Ideen da. Mehrere Einträge trägt eine Idee, in die andere zusammengeführt wurden (deren Herkunft zieht mit). `ref` ist nur die Dubletten-Sperre und nicht zur Anzeige gedacht.
- **`POST /ideen` liest `source: { kind, ref? }`** (optional). Mit `ref` legt dieselbe Person denselben Befund im Buch nur einmal an — auch wenn er inzwischen in einer zusammengeführten Idee steckt: die Antwort ist dann `200` mit der vorhandenen Idee und `duplicate: true`. Eine ungültige Herkunft verhindert nie das Anlegen: unbekanntes `kind` → Idee ohne Herkunft, `ref` über 200 Zeichen → ohne Schlüssel.

**Clients dürfen:** die Herkunft im eigenen Board beschriften (`ideen.source.<kind>`, unbekannte Werte überspringen). Eine von Hand angelegte Idee schickt kein `source` — so bleibt alles wie bisher.

## api 11 · editorApi 1

Abschnitts-Revisionen, nur additiv:

- **`POST /content/pages/{id}/revisions/{rev}/restore`:** Entspricht die Fassung schon dem gespeicherten Stand (gleich bis auf Block-IDs, Attribut-Reihenfolge und Whitespace), schreibt der Server nichts und antwortet `200` mit `unchanged: true`; `page` ist dann der unveränderte Stand (gleiches `updated_at`). Sonst fehlt das Feld, die Antwort bleibt wie bisher.

**Clients dürfen:** bei `unchanged: true` «bereits aktueller Stand» melden statt «wiederhergestellt»; ohne Auswertung bleibt alles korrekt, der Abschnitt ist ja unverändert.

## api 10 · editorApi 1

Abschnitts-Revisionen, nur additiv:

- **`GET /content/pages/{id}/revisions`:** `source` kann neu `offline` sein — ein Zwischenstand, den der Notebook-Editor der Web-App während einer langen Offline-Schreibsitzung alle 15 min lokal gesichert und beim Wiederverbinden nachgereicht hat. Er ist auf seinen Entstehungszeitpunkt datiert und steht darum zwischen älteren Revisionen. Die Beschreibung nennt dazu `review` (übernommener Änderungsvorschlag), den der Server schon lieferte.

**Clients dürfen:** `offline` beschriften (Web-App: «Offline»); unbekannte Werte weiter roh anzeigen. Die Route, über die die Web-App nachreicht (`POST /content/pages/{id}/offline-revisions`), ist kein Vertrag.

## api 9 · editorApi 1

Synonyme, nur additiv:

- **`POST /jobs/synonym` liest `wort_offset`** (optional, Zeichenposition des Worts in `satz`). Der Server markiert für die KI das gemeinte Vorkommen statt des ersten gleichen — «Er ist arm, sehr ⟦arm⟧.». Fehlt der Wert oder passt er nicht zum Satz, bleibt es beim ersten Vorkommen.
- **`GET /openthesaurus/synonyms`:** Einträge tragen `gruppe` (Bedeutungsgruppe 0, 1, …; Einträge einer Gruppe stehen zusammen). Treffer über die Grundform tragen den Grundform-Hinweis jetzt immer, vor einer Stilangabe («Grundform: beugen · gehoben»), und eine Grundform, die erst ohne Umlaut passt, kommt zuletzt dran («fügte» → «fügen», nicht «fugen»). Bedeutungsgruppen, die das Suchwort gar nicht enthalten (unscharfer Treffer der API), und Wortbausteine mit «…» fallen weg. Ist OpenThesaurus nicht erreichbar, antwortet der Server `502 THESAURUS_UNAVAILABLE` statt einer leeren Liste. Mit `book_id` prüft die Route den Buchzugriff (mindestens `lektor`, sonst `403`).
- **Bundle:** `createSynonymController` reicht `wortOffset` an `lookupAi` weiter, zeigt Thesaurus-Gruppen mit Trennlinie (`.synonym-group`) und blendet KI-Vorschläge aus, die der Thesaurus schon zeigt. Die Optionen und ihre Signaturen bleiben gleich.

**Clients dürfen:** `wortOffset` aus `lookupAi` als `wort_offset` an `POST /jobs/synonym` weiterreichen (Feature-Check `clientContract.api >= 9`; ein älterer Server ignoriert das Feld) und `gruppe` an die Einträge mitgeben, die sie an den Controller zurückreichen. Ein `502` des Thesaurus wie jeden anderen Fehler behandeln: der Controller zeigt dann den Thesaurus-Fehler statt «Keine Treffer».

## api 8 · editorApi 1

Recherche-Board für Android, nur additiv:

- **`GET /research?view=board` → `ResearchItem[]`:** die volle Item-Form wie in der Web-App — `body`, `pinned`, `archived`, `status`, `tags`, `links`, `has_image`, `has_doc`, `doc_name`. Nur mit `content:write`-Token (`device`); ein `capture`- oder Nur-Lese-Token bekommt `403 DEVICE_SCOPE_FORBIDDEN`. Ohne `view` bleibt die Antwort für jedes Token die reduzierte `ResearchClientItem`-Form.
- **`GET /research?offset=n`:** seitenweises Laden in jeder Sortierung, für beide Formen. `limit` bleibt Default 50, Maximum 200. Weiterladen, bis eine Seite kürzer als `limit` ist. Archivierte kommen nur mit `archived=1`.
- **`POST /research` liest `Idempotency-Key`** wie `POST /ideen` und `POST /content/pages`: derselbe Schlüssel liefert 24 h lang dasselbe Fundstück mit `Idempotent-Replayed: true`. Die Prüfung läuft vor der Dubletten-Prüfung — eine Wiederholung bekommt kein `409 DUPLICATE_URL` auf das eigene Fundstück.
- **`ResearchItem`** nennt jetzt `status` (`offen | in_arbeit | eingearbeitet | verworfen`) und `links` (`target_kind`, `target_id`, `label`); der Server lieferte beides schon.
- **`ResearchCreateRequest.allow_duplicate`** steht jetzt im Schema (gab es schon, siehe `docs/clients.md`).
- **`POST /research/{id}/image`** und **`POST /research/{id}/scrape`** sind im Vertrag (`x-clients: android`), mit Fixtures für Erfolg, `400 IMAGE_INVALID` und `422 SCRAPE_EMPTY`; dazu ein Fixture für `409 DUPLICATE_URL`.

**Clients dürfen:** das Board mit `view=board` laden und per `offset` vollständig nachladen, statt mit der reduzierten Form und 50 Treffern auszukommen. Feature-Check `clientContract.api >= 8`; ein älterer Server ignoriert `view` und `offset` und liefert die reduzierte erste Seite. Beim Anlegen einen `Idempotency-Key` je vorgemerkter Erfassung erzeugen und bei jeder Wiederholung mitschicken. Unbekannte `status`- und `target_kind`-Werte ignorieren.

## api 7 · editorApi 1

Ideen (Pendenzen), nur additiv — vier bestehende Routen der Web-App neu im Vertrag, für Android:

- **`GET /ideen/board?book_id=…` → `IdeenBoard`:** alle eigenen Ideen des Buchs in jeder Stufe (neueste zuerst, ungefiltert), dazu `statuses` (alle Stufen in Spaltenfolge), `stages` (im Buch aktive Stufen) und `auto_check`. Ideen sind privat: auch auf einem geteilten Buch kommen nur die eigenen.
- **`POST /ideen` → `Idee`:** Anker `page_id` **oder** `chapter_id` **oder** keiner (Buch-Idee); `content` getrimmt 1–4000 Zeichen, darüber `400 CONTENT_TOO_LONG`. Ein Kapitel mit genau einem Abschnitt wird zu diesem Abschnitt. Optionaler Header `Idempotency-Key` wie bei `POST /content/pages`: derselbe Schlüssel liefert 24 h lang dieselbe Idee mit `Idempotent-Replayed: true`, statt eine zweite anzulegen.
- **`PATCH /ideen/{id}` → `Idee`:** `content`, `status` und Anker-Umzug (`page_id` bzw. `chapter_id`, der andere wird geleert; beide `null` = zurück zur Buch-Idee), einzeln oder zusammen. In eine im Buch abgeschaltete Stufe → `400 IDEE_STATUS_INACTIVE`; Umzug einer erledigten/verworfenen Idee → `400 IDEE_CLOSED`.
- **`DELETE /ideen/{id}` → `{ ok: true }`.** Eine fremde oder schon gelöschte Idee → `404 IDEE_NOT_FOUND` (auch bei `PATCH`).
- **`Idee`** trägt die Namen des Ankers (`page_name`, `chapter_name`), die Board-Bahn (`lane_chapter_id`/`lane_chapter_name`), `check_hint` (Hinweis des Auto-Erledigt-Checks oder `null`) und `links` (Verknüpfungen zu Recherche, Beat, Strang, Motiv, Werkstatt-Figur).

Ein `device`-Token (`content:write`) erreicht alle vier Routen; ein `capture`-Token bekommt `403 DEVICE_SCOPE_FORBIDDEN`.

**Clients dürfen:** Ideen anzeigen, anlegen, bearbeiten und löschen. Beim Anlegen einen `Idempotency-Key` je Operation erzeugen und bei jeder Wiederholung mitschicken; ein `404 IDEE_NOT_FOUND` auf ein nachgespieltes `DELETE` als erledigt werten. Unbekannte `status`-Werte wie `offen` und unbekannte `target_kind` als ignorierbar behandeln. Stufen nur aus `stages` anbieten. Feature-Check `clientContract.api >= 7` (die Routen selbst gibt es auch auf älteren Servern).

Bundle, nur additiv:

- **`handle.onSaved(cb)` → Abmelde-Funktion:** `cb({ dirty, pageId })` nach jedem Save-Lauf (Autosave, `save()`, Escape, `destroy()`), auch wenn der Editor den Save überspringt, weil der Inhalt dem gesicherten Stand gleicht. Ein fehlgeschlagener Save meldet nichts.
- **`handle.revealCaret({ threshold? })` → gefahrene px:** zieht die Caret-Zeile auf den Typewriter-Anker, mit derselben Geometrie wie beim Tippen; der Scroll gilt der Engine als eigener.
- **`handle.insertHr()`:** fügt `<hr>` hinter dem Block des Carets ein (ohne Caret im Editor: ans Ende), dahinter einen Folge-Absatz `<p><br></p>` mit dem Caret darin; feuert `input` und ist ein Undo-Schritt.
- **`<hr>` sichtbar im Bundle-CSS:** Linie über die volle Schreibbreite in der Rahmenfarbe des Themes (Hell und Dunkel), `hr.pagebreak` gestrichelt, `hr.blankpage` doppelt — wie in Notebook, Bucheditor und Share-Reader. Bisher war die Linie unsichtbar (`border: none; height: 0`).
- **`host.editDirty`** bleibt `true`, wenn während eines laufenden `savePage` weitergetippt wurde (bisher fiel es mit dem Ende dieses Saves auf `false`, obwohl die neue Eingabe erst mit dem nächsten Autosave rausging).

Fläche (`editor-surface.json`) bereinigt: `controller`, `_focusUpdateActive`, `focusGranularity` und die `focus-mode--*`-Stufenklassen fallen weg. Sie nutzte nur noch Mac 3.23 (der neueste gepushte Release-Tag); im Einsatz ist laut Admin-Tab «Geräte» nur Mac 3.29, und der setzt die Stufen ausschliesslich über `setGranularity`.

**Clients dürfen:** `host.quickSave` nicht mehr überschreiben, sondern `onSaved` abonnieren und `dirty` direkt melden (der eigene Eingabe-Zähler entfällt). Statt `js/editor/focus/typewriter.js` zu importieren (`getCaretRect`, `typewriterScroll`), `revealCaret()` aufrufen. Beides per `typeof handle.onSaved === 'function'` bzw. `typeof handle.revealCaret === 'function'` prüfen und sonst beim bisherigen Weg bleiben. Ist `typeof handle.insertHr === 'function'`, die Trennlinie über das Handle einfügen statt per eigener DOM-Mutation und eigenes `<hr>`-CSS (auch `!important`-Overrides) weglassen — dasselbe Bundle bringt die sichtbare Linie mit; sonst beim eigenen Weg bleiben.

## api 6 · editorApi 1

Recherche-Board, strengere Eingangsprüfung:

- **`POST /research` → `400 INVALID_URL`:** eine URL in `urls`, die nicht mit http:// oder https:// beginnt oder länger als 2000 Zeichen ist (`params.max`), lehnt der Server ab. Bisher fiel sie still weg bzw. wurde abgeschnitten, und das Fundstück entstand ohne sie. Gleiches gilt für `POST /capture` (`url`).
- **`POST /research` → `400 INVALID_FIELD`:** `title`, `body` oder `source` mit einem anderen Typ als String oder `null` (`params.field` nennt das Feld). Bisher wurde das Feld still verworfen.
- **`kind: "image"`** ist beim Anlegen kein gültiger Wert mehr (wird wie jeder unbekannte Wert zu `note`): ein Bild-Fundstück entsteht nur über den Bild-Upload.
- **`GET /research?q=…` → `503 SEARCH_FAILED`:** scheitert die Volltextsuche, kommt ein Fehler statt der ungefilterten Liste.

**Clients müssen:** nichts, solange sie http(s)-URLs bis 2000 Zeichen und Strings schicken (macOS, Android und die Browser-Erweiterung tun das). **Clients dürfen:** `INVALID_URL` als Eingabefehler anzeigen und `503 SEARCH_FAILED` wie einen vorübergehenden Fehler behandeln (erneut versuchen), statt eine leere Trefferliste zu zeigen.

## api 5 · editorApi 1

Diktat, nur additiv:

- **`POST /stt/transcribe` → `uncertain`:** Konfidenz des Whisper-Modells für das Segment. `true` heisst: das Modell ist unsicher, ob überhaupt Sprache vorlag (typisch für Geisterphrasen wie «Vielen Dank.» aus einem stillen Segment); `false` heisst: sicher erkannte Sprache. Das Feld fehlt, wenn das STT-Backend keine Konfidenz liefert. Segmente, die das Modell klar als Stille einstuft, kommen jetzt als `text: ""`.
- **`bookId` wird geprüft:** ohne Zugriff auf das Buch antwortet der Endpunkt `403 NO_BOOK_ACCESS` (bisher bediente er jede `bookId`).
- **200 ohne lesbares Transkript des Backends** ist jetzt `502 STT_UPSTREAM` statt `200 { text: "" }`.

**Clients dürfen:** einen eigenen Floskel-Filter nur noch anwenden, wenn `uncertain` nicht `false` ist, damit eine klar gesprochene Dialogzeile wie «Tschüss.» erhalten bleibt. Feature-Check `clientContract.api >= 5`.

Neustart, nur additiv:

- **`503 SHUTTING_DOWN`** auf jeder Route, mit `Retry-After: 5` und `Connection: close`: der Server wird gerade gestoppt (Deploy) und hat den Request nicht bearbeitet, es wurde nichts geschrieben. Kommt nur auf einer schon offenen Keep-Alive-Verbindung; neue Verbindungen lehnt der Server in dieser Phase ab. SSE-Streams (`/events/stream`) beendet der Server dabei aktiv.

**Clients müssen:** nichts — wer 503 wie einen Netzfehler behandelt (Outbox, erneuter Versuch), liegt richtig.

Bundle, nur additiv:

- **`createSpellcheckController` → `SpellcheckController`** ist jetzt typisiert ([editor-api.d.ts](editor-api.d.ts)): `attach`, `detach`, `refresh`, `isAttached`. Das Bundle ist unverändert, die Methoden gab es schon; neu ist die Zusage.

**Clients dürfen:** nach `handle.replaceContent(html)` `refresh()` aufrufen, damit die Rechtschreibprüfung den eingespielten Stand prüft (der Tausch feuert kein `input`).

## api 4 · editorApi 1

Gliederung, nur additiv:

- **`GET /content/books/{book_id}/tree` → `order_updated_at`:** Version der Gliederung. Sie ändert sich bei jedem Anlegen, Umbenennen, Löschen oder Umsortieren von Kapiteln und Abschnitten.
- **Lesereihenfolge festgeschrieben:** Abschnitte ohne Kapitel (`topPages`) stehen vor allen Kapiteln, die eigenen Abschnitte eines Kapitels (`pages`) vor seinen Unterkapiteln (`subchapters`). Die Form der Antwort bleibt gleich.
- **`POST /content/chapters`:** ein `parent_chapter_id` auf Ebene 3 wird mit `400 CHAPTER_MAX_DEPTH` abgelehnt (bisher entstand eine vierte Ebene, die das Umsortieren des Buchs blockierte).
- **`PUT /content/pages/{page_id}`:** `chapter_id` und `position` im Body werden ignoriert. Beide standen nie im Vertrag; die Gliederung ändert sich nur über die Reihenfolge des Buchs.

**Clients dürfen:** `order_updated_at` merken und den Baum neu laden, wenn er sich ändert, statt die Gliederung bei jedem Sync komplett zu ziehen. Feature-Check `clientContract.api >= 4`.

## api 3 · editorApi 1

- **`POST /content/pages` liest den optionalen Header `Idempotency-Key`.** Derselbe Schlüssel desselben Kontos liefert 24 h lang die erste Antwort noch einmal (mit Header `Idempotent-Replayed: true`), statt einen zweiten Abschnitt anzulegen. Läuft der erste Request noch, wartet der zweite auf dessen Ausgang. Ohne Header bleibt alles wie bisher. Die Web-App schickt den Schlüssel beim ersten Versuch mit, damit ein Anlegen, dessen Antwort im Funkloch verloren ging, beim Nachspielen nicht doppelt entsteht.

**Clients dürfen:** beim Anlegen eines Abschnitts einen Schlüssel erzeugen (z.B. `op-<UUID>`), lokal mit der Operation speichern und bei jeder Wiederholung derselben Operation mitschicken. Feature-Check `clientContract.api >= 3`.

## api 2 · editorApi 1

Revisionen eines Abschnitts, nur additiv:

- **`Revision.pinned` (0/1) und `Revision.label`:** angeheftete, benannte Revisionen; die Retention löscht sie nie. Angeheftet wird im Web (`PATCH /content/pages/{page_id}/revisions/{rev_id}`, nicht Teil des Vertrags).
- **`Revision.source` kennt `restore`:** der Write aus «Wiederherstellen» (bisher `main`). Das Summary bleibt `restored from #<id>`. Neu ist ausserdem das Summary `baseline`: der Stand eines Abschnitts vor seinem ersten Save, datiert auf dessen letzten Write.
- **`GET …/revisions` → `older` und `pinned`:** `older` ist die Vorgängerin der ältesten gelieferten Revision (nur bei `has_more`), `pinned` sind alle angehefteten Revisionen der Seite (nur ohne Cursor).
- **`GET …/revisions/{rev_id}` → `prev`:** Meta der unmittelbaren Vorgängerin, null bei der ältesten. `body_html` geht ohne aktive Inhalte raus (`<script>`, `on*`, `javascript:`).
- **Dedup:** eine neue Revision entsteht jetzt auch bei Änderungen ohne Textunterschied (Formatierung, Bild, Link-Ziel, Todo-Haken, Diagramm-Quelltext). Die Liste eines Abschnitts kann deshalb dichter werden.

**Clients dürfen:** `restore` als eigene Quelle beschriften (bis dahin zeigen beide Clients den Rohwert), `label` statt Datum als Titel einer angehefteten Revision zeigen und `prev` für den Vergleich mit der Vorgängerin nutzen.

Bundle, additiv in editorApi 1:

- **`handle.replaceContent(html): boolean`:** spielt einen neuen Server-Stand desselben Abschnitts ein, ohne ihn wie einen Abschnittswechsel zu behandeln. Caret bleibt im selben Block an derselben Textstelle (auch im letzten Block), kein Sprung ans Ende, kein Auto-Slot, kein Save; die Undo-Historie bleibt und bekommt den Tausch als einen Schritt. `false` heisst: seit dem gesendeten Stand wurde weitergeschrieben, nichts geändert — der vorgemerkte Autosave pusht diese Eingaben, und die nächste `merged: true`-Antwort spielt sich ein.

**Clients dürfen:** die `html` einer `200 merged: true`-Antwort (und einen Sync-Pull der sauberen offenen Seite) per `replaceContent` statt `setPage` einspielen. Feature-Check `typeof handle.replaceContent === 'function'`, sonst wie bisher `setPage` (ältere Bundles). Rechtschreibprüfung und Zähler der Schale danach selbst anstossen — der Tausch feuert kein `input`.

## api 1 · editorApi 1

Erster festgeschriebener Stand. Er beschreibt, was macOS (3.27) und Android (`65408bb`) heute nutzen, plus drei Ergänzungen:

- **`GET /config` → `clientContract: { api, editorApi }`.** Damit erkennt ein Client Features (`api >= n`).
- **`PUT /content/pages/{page_id}` mit `base_html`:** Bei veraltetem Stempel mergt der Server blockweise mit derselben Engine wie der Mac-Client. Kollisionsfrei kommt `200` mit `merged: true` zurück; `html` ist dann der neue Stand und lokal zu übernehmen. Der gemergte Write trägt **keine** Save-Kennung (`last_save_id: null`), weil sein Stand fremde Blöcke enthält, die der Client erst mit der Antwort sieht. Eine Wiederholung oder ein Nachfolger läuft deshalb erneut durch den Merge; ein Nachfolger schickt als `base_html` den zuletzt gesendeten Stand. Bei echter Kollision kommt `409 PAGE_CONFLICT` mit `merge_conflicts: [data-bid]`, und es wird nichts geschrieben. Ohne `base_html` bleibt alles wie bisher.
- **Bundle:** Das `bundle-manifest.json` trägt `editorApi`. `GET /content/editor-bundle.zip` liest den Header `X-Editor-Api` (Majors, die die Schale kann; ohne Header gilt 1). Passt kein Major, kommt `409 EDITOR_API_UNSUPPORTED` mit `params: { client, server }`.

**Clients dürfen:** `base_html` beim Push mitschicken (Android: damit gibt es Auto-Merge ohne eigene Merge-Logik), `X-Editor-Api: 1` senden und `409 EDITOR_API_UNSUPPORTED` als «gecachtes Bundle behalten, Update-Hinweis» behandeln.

**Entfernt:** `GET /content/macclient-i18n.json` (OTA-Override der macOS-UI-Strings). Die Strings der Mac-Schale kommen nur noch aus den gebündelten Katalogen der App. Ältere Macs bekommen `404`, das sie schon immer still als «kein Override» behandeln; ihr zuletzt gecachter Override bleibt bis zum App-Update liegen.

**macOS muss:** `I18nBundleStore` und den OTA-Zweig im `L10nStore` streichen und den Cache `i18n-cache.json` (+ `.meta.json`) beim Start löschen.

**Clients sollen:** Ihre Decoding-Tests auf `contract/fixtures/` umstellen (`scripts/sync-contract.sh` im Client-Repo).

**macOS soll:** Den Fallback auf `controller._focusUpdateActive` in `applyGranularity` streichen; `setGranularity` liefert jedes Bundle seit dem Standalone-Hook. Aus `editor-surface.json` und der Schuldenliste in `tests/unit/editor-surface.test.js` fällt der Eintrag erst mit `npm run contract:surface -- --prune`, wenn der Admin-Tab «Geräte» keinen Mac unter dieser Version mehr zeigt: Mac 3.27 und älter greifen weiter darauf zu.
