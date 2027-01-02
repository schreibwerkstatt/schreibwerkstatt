# Ideen: Verknüpfungen, Erledigt-Check, Fälligkeit, Textstelle

Teil von [Ideen](../ideen-board.md).

## 3 · Verknüpfungen (beidseitig)

`idea_links` — Brücke von einer Idee zu einem **Recherche-Fundstück**, einem
**Plot-Beat**, einem **Handlungsstrang** (`thread`), einem **Motiv** oder einer
**Werkstatt-Figur** (`draft`). SSoT der Ziel-Arten: `IDEA_LINK_KINDS` in
[lib/ideen-status.js](../../lib/ideen-status.js) (Frontend-Spiegel in
[ideen-shared.js](../../public/js/book/ideen-shared.js), Drift + DB-CHECK gegated in
[tests/unit/ideen-status.test.mjs](../../tests/unit/ideen-status.test.mjs)). Form ist der Zwilling von
`research_item_links`: sentinel-frei, genau eine `*_id` passend zum
`target_kind`, alle anderen NULL, partielle UNIQUE-Indexe je Ziel-Art.

**Warum eine eigene Tabelle** statt `research_item_links.target_kind` um `'idea'`
zu erweitern: die Idee besitzt ihre Verknüpfungen. Sonst läge ein Drittel davon
(Recherche) in einer fremden Tabelle und der Rest (Beat, Motiv, …) hier — und
die Frage „woran hängt diese Pendenz" hätte zwei Lesepfade.

**Warum nur diese Ziele:** alle sind **planende** Kataloge desselben Buches. Eine
Pendenz hängt an einem Fundstück, einem Handlungspunkt, einem Strang, einem Motiv
oder einer Werkstatt-Figur — nicht an einer Textstelle, denn ihre Stelle im Buch
**ist** ja schon ihr Anker. Katalog-Figur, Ort und Szene sind bewusst **keine**
Ziele: sie werden aus dem Text extrahiert, nicht geplant, und eine Pendenz „im
Text" hat mit Seite/Kapitel schon ihren Ort.

**Ein Ziel bleibt im Buch.** Der FK allein liesse eine Idee aus Buch A auf ein
Motiv aus Buch B zeigen; die Buch-Prüfung liegt in
[db/ideen.js](../../db/ideen.js)#`addIdeaLink` (sie muss die Ziel-Tabelle kennen und
gehört darum nicht in den Handler). Dort liegt auch die **Besitz-Prüfung**: Beat,
Strang, Motiv und Werkstatt-Figur gehören dem User, der sie angelegt hat
(`private` in `LINK_TARGETS`), nur das Recherche-Fundstück ist buchweit geteilt.
Ein fremdes privates Ziel antwortet wie ein fehlendes (`LINK_TARGET_NOT_FOUND`) —
sonst liesse sich per geratener ID der Titel eines fremden Beats aus der Antwort
lesen. Der Picker holt die Ziele bei **jedem** Öffnen neu: ein Motiv, das
inzwischen in einer anderen Werkstatt entstand, ist sofort wählbar.

**Labels kommen per JOIN zur Lesezeit**, nie als Snapshot-Spalte: ein umbenanntes
Motiv heisst sofort überall neu.

### Die Gegenrichtung

Die Ideen-Plaketten **an** einem Fundstück / Beat / Strang / Motiv / einer
Werkstatt-Figur laufen über **einen**
Endpunkt — `GET /ideen/links?book_id=&target_kind=` — und ein geteiltes Modul
([ideen-backlinks.js](../../public/js/book/ideen-backlinks.js) +
[ideen-backlinks.html](../../public/partials/ideen-backlinks.html)).

**Why ein Endpunkt statt drei erweiterter Payloads:** so bleibt die Skopierung an
**einer** Stelle richtig. Hängte man die Anrisse an die `research_items`-Zeile,
müsste jeder ihrer Schreibpfade (`/capture`, Media-Upload, Scrape, Interview,
PATCH …) die E-Mail des Betrachters mitführen — und der erste, der es vergisst,
zeigt dem Mitarbeiter die privaten Pendenzen des Autors. `/research`, `/plot` und
`/motifs` bleiben unverändert.

**Read-only auf der Gegenseite.** Kuratiert wird die Kante ausschliesslich auf der
Ideen-Seite; die Plakette zeigt und springt. Gleiche Bauart wie die Motiv-Badges
auf der Beat-Karte, die in der Motiv-Werkstatt kuratiert werden.

**Non-fatal.** Schlägt die Nebenlesung fehl, steht die Karte ohne Ideen-Chips da —
ein Motiv-Katalog, der wegen einer fehlenden Beigabe gar nicht erscheint, wäre der
schlechtere Tausch.

**Der Host nennt das Ziel `ideaOwnerId`** (per `x-data` auf einem Wrapper über dem
Include), weil die Karten ihre Entität verschieden benennen. Hält eine Karte zwei
Ziel-Arten (Plot-Karte: Beats in `ideaBacklinks`, Stränge in
`threadIdeaBacklinks`), nennt der Wrapper zusätzlich `ideaSource`.

**`.swbook` trägt die Kanten NICHT mit** ([db/book-migration-data.js](../../db/book-migration-data.js)):
keiner der Zielkataloge steht im Bundle. Eine mitgenommene Kante hätte auf
der Zielinstanz kein Gegenüber — oder, schlimmer, träfe eine gleich nummerierte
fremde Zeile. Alt-Bundles mit `erledigt`/`erledigt_at` werden weiter gelesen,
geschrieben wird nur die aktuelle Form.

---

### Ideen als KI-Kontext und in anderen Ansichten

Die Ideen sind dem Autor **bekannt** — ein KI-Befund, der eine offene Pendenz nur
wiederholt, ist Rauschen, und eine verworfene Idee erneut vorzuschlagen ignoriert
seine Entscheidung. Darum lesen die planenden KI-Funktionen sie mit:

- **Plot-Konsistenz, Plot-Brainstorm, Plot-Chat** — Ideen an Beats und Strängen
  stehen direkt am Beat bzw. Strang im Prompt: offene/in Arbeit als „bekannt,
  nicht als neuen Befund melden", verworfene als „nicht erneut vorschlagen";
  erledigte fallen raus. Daten: [lib/idea-context.js](../../lib/idea-context.js)#`ideaNotesByTarget`,
  Textform (SSoT): [prompts/plot/lines.js](../../public/js/prompts/plot/lines.js)#`_ideenMarker`
  (Facade `ideenMarker`, auch vom Plot-Chat über `getPrompts`).
- **Kapitelbewertung** — die offenen Ideen des Kapitels und seiner Seiten als
  eigener Block („wiederhole sie nicht als Empfehlung, bestätigen/präzisieren
  ist erlaubt, kein Einfluss auf die Note"), `loadChapterIdeenContext`
  ([review-context.js](../../routes/jobs/review-context.js)). Steht in der
  `optionsSig` nur, wenn vorhanden; der Kapitel-Cache ist pro User.
- **Buch-Chat** — `list_ideen` liefert pro Idee `verknuepft` (Ziele aus `idea_links`).
- **Ideen-Chat** — eigene Karte neben dem Board (Split wie Recherche | Recherche-Chat): prüft offene Pendenzen gegen den Text (Beleg-Pflicht für «erledigt»), sucht Buch-Ideen einen Ort, führt Dubletten zusammen. Schreibt nicht, jeder Vorschlag läuft beim Übernehmen über die Routen unten. Details: [ideen-chat.md](../ideen-chat.md).
- **Buchübersicht** — Kachel „Ideen" ([book-overview/ideen.js](../../public/js/book-overview/ideen.js)):
  offene Pendenzen, Verteilung auf die Stufen, Buch-Ideen ohne Ort, offene mit
  Verknüpfung. Quelle `GET /ideen/board`; Viewer (403) sehen sie nicht.
  Ab `IDEEN_CHECK_MIN` offenen Ideen mit Ort schlägt die Kachel „Nächste Schritte"
  ([book-overview/next-steps.js](../../public/js/book-overview/next-steps.js)) den
  Erledigt-Check vor.
- **Bucheditor** — Zähler der offenen Ideen an Kapitel- und Seitenkopf (aus dem
  Badges-Store, derselbe Sprung wie im Seitenbaum).

### Ohne Verbindung

Ideen-Karte und Board schreiben über [repo/ideen-queue.js](../../public/js/repo/ideen-queue.js)
(`createIdee`, `patchIdee`, `deleteIdee`). Erreicht ein solcher Write den Server
nicht (Netzfehler, Timeout oder SW-503 `offline` — kein HTTP-Fehler), wird er in
IndexedDB (`schreibwerkstatt-ideen-queue`, pro Konto) vorgemerkt und die Karte
arbeitet mit der angenommenen Zeile weiter (`pending: true`). Vorgemerkt werden
**Anlegen, Text, Stufe, Zuordnen/Verschieben, Löschen**; Verknüpfungen,
Reihenfolge und Stufen-Einstellungen scheitern offline wie bisher. Eine offline
angelegte Idee trägt eine negative ID — ihre Änderungen und ihr Löschen schreiben
in die Anlege-Operation, nie als Request. Weil `POST /ideen` immer `offen` anlegt,
geht eine offline gesetzte Stufe beim Abspielen als PATCH hinterher (ohne Netz bleibt
sie als Änderung der echten Idee liegen); beim Undo eines Löschens landet sie im
Snapshot (`restore.status`). Mehrere Änderungen derselben Idee fallen
zusammen (zuletzt gesetzt gewinnt, wie online). Lehnt der Server die zusammengelegte
Änderung ab, geht sie Feld für Feld: Text, dann Ort vor Stufe, wenn die Stufe
abschliesst («verschoben, dann abgehakt»), sonst Stufe vor Ort («wieder geöffnet,
dann verschoben») — die einzige Reihenfolge, in der die Oberfläche beides erzeugen
kann. Verknüpfen ist an einer offline angelegten Idee bis zum Abgleich gesperrt
(Menüpunkt aus, `isPendingIdee` in [ideen-links.js](../../public/js/book/ideen-links.js)).

Jedes Anlegen trägt schon beim ersten Versuch einen `Idempotency-Key`: auch ein
angekommener Write mit verlorener Antwort sieht wie „nicht zugestellt" aus, und das
Nachspielen bekommt dann die erste Antwort statt einer zweiten Idee
([lib/idempotency.js](../../lib/idempotency.js)).

Die Reconnect-Outbox ([app/app-outbox.js](../../public/js/app/app-outbox.js)) spielt
die Warteschlange **nach** der Struktur-Warteschlange und **vor** den Entwürfen ab.
Eine Idee an einem offline angelegten Abschnitt (Anlegen oder Verschieben) wartet,
bis dessen Anlegen abgespielt ist, und bekommt dann seine echte ID
(`structure-queue.js#resolveTempId`, auch in einem späteren Durchgang) — nie geht
eine negative ID an den Server. Die Ideen-Karte eines solchen Abschnitts zeigt bis
dahin nur die vorgemerkten Ideen. 401 hält das Abspielen an (nach dem Login geht es
weiter). Abgewiesenes Anlegen (Anker inzwischen gelöscht) wird einmal als Buch-Idee
wiederholt; scheitert auch das (z.B. kein Recht mehr), bleibt der Text als `stuck`
liegen und erscheint im Dialog «Nicht gespeichert» ([app/app-offline-rescue.js](../../public/js/app/app-offline-rescue.js))
zum Kopieren, erneut Versuchen oder ausdrücklichen Verwerfen: **ein Einfall geht
nie still verloren**. Eine zusammengelegte Änderung, die der Server ablehnt, geht
Feld für Feld (Text, Stufe, Ort) noch einmal — fällt nur, was er wirklich ablehnt,
und wird gemeldet. Ein erfolgreicher Online-Write nimmt einer älteren vorgemerkten
Änderung derselben Idee die überholten Felder weg. Danach laden beide Karten neu
(`EVT.IDEEN_QUEUE_CHANGED`, `flushed`).
Gelesen wird offline über den Service Worker ([caching.md](../caching.md), Werkstatt-Daten);
`overlayPendingIdeen` legt die vorgemerkten Writes über die gecachte Liste.
Gegated durch [tests/unit/ideen-queue.test.mjs](../../tests/unit/ideen-queue.test.mjs).

## 3a · Zusammenführen

Dubletten (zwei oder mehr Ideen, ein Gedanke) gehen in **einer** auf:
`POST /ideen/:id/merge { source_ids, content? }` ([db/ideen.js](../../db/ideen.js)#`mergeIdeen`,
eine Transaktion). Die Verknüpfungen der Quellen wandern ans Ziel (eine Kante,
die das Ziel schon hat, bleibt einmal), ebenso ihre ganze Herkunft
(`idea_sources`: Art, Befund-Schlüssel, Zeitpunkt — die Dubletten-Sperre greift
danach weiter), `content` ersetzt den Zieltext, danach
werden die Quellen **gelöscht** — nicht verworfen: ihr Inhalt lebt im Ziel
weiter, «verworfen» hiesse «bewusst fallengelassen». Ort und Stufe des Ziels
bleiben; wer anderes will, ändert danach. Ein abgeschlossenes Ziel nimmt keine
offene Quelle auf (`400 MERGE_TARGET_CLOSED`) — die Pendenz verschwände sonst in
einer erledigten Idee.

Zwei Einstiege, ein Schreibweg:

* **Board-Liste:** Sammelaktion «Zusammenführen» ab zwei markierten Zeilen
  ([ideen-board/list.js](../../public/js/book/ideen-board/list.js)#`bulkMerge`). Ziel
  ist eine offene Idee, sonst die älteste (`mergeTargetOf`); der gemeinsame Text
  (jede Fassung einmal, `mergedContentOf`) wird in der Rückfrage bestätigt oder
  gekürzt. Nur online — die Offline-Warteschlange kennt nur Einzel-Schreibwege.
  Schon vor der Rückfrage abgewiesen: eine noch nicht synchronisierte Idee
  (temporäre Id, `ideenBoard.bulk.mergePending`) und mehr als
  `IDEE_MERGE_MAX_SOURCES` Quellen (= `MAX_MERGE` der Route, gegated).
* **Ideen-Chat:** Vorschlag `idee_merge`, einzeln übernommen ([ideen-chat.md](../ideen-chat.md)).

## 3b · Erledigt-Check nach dem Speichern

Nach einer grösseren Änderung an einem Abschnitt prüft ein KI-Job die offenen
Pendenzen, die **direkt an diesem Abschnitt** hängen, gegen seinen neuen Text
([routes/jobs/ideen-auto-check.js](../../routes/jobs/ideen-auto-check.js), Prompt
[prompts/ideen-auto-check.js](../../public/js/prompts/ideen-auto-check.js)).

* **Auslöser** ist ein Text-Write über `PUT /content/pages/:id` (auch der
  gemergte Konflikt-Write) — der Speicherweg aller drei Editoren und der nativen
  Clients; kein Editor-Code ist beteiligt. Ein PUT ohne `html` (Umbenennen,
  Verschieben) zählt nicht. `noteIdeenPageSave` entprellt je (Abschnitt, User) um
  `DEBOUNCE_MS` (15 min) und tut nichts, wenn der Schalter aus ist, keine
  offene Abschnitts-Idee existiert oder für den User kein KI-Zugang eingerichtet
  ist (`aiConfigured`, [lib/ai/availability.js](../../lib/ai/availability.js): Claude
  ohne Key). **Why:** ohne Zugang scheiterte jeder automatische Lauf im
  Hintergrund, ungesehen; der manuelle Knopf läuft trotzdem und zeigt den Fehler.
* **«Grösser»** misst `changedWordCount` (Wort-Multimenge) gegen den Ausgangsstand
  in `idee_check_baselines`: ab `MIN_CHANGED_WORDS` (40) läuft der Job über die
  Queue; nach jedem erfolgreichen Lauf rückt der Ausgangsstand nach.
* **Erst-Check ohne Ausgangsstand:** fehlt er, prüft der Job einmal gegen den
  ganzen Text und setzt ihn dabei; ein leerer Abschnitt (geplante Szene) bekommt
  nur den leeren Ausgangsstand, sein erstes Schreiben ist dann die grosse Änderung.
  **Why:** auf Prod hingen offene Pendenzen an fertigen Abschnitten, die seit dem
  Anlegen der Idee keiner mehr gespeichert hatte — ohne Ausgangsstand liefen sie
  nie durch den Check, obwohl der Text sie längst einlöste.
* **Serverstart:** der Timer lebt im Prozess; `resumeIdeenAutoChecks` stellt ihn
  für jeden Abschnitt mit offener Abschnitts-Idee neu, dessen `updated_at` jünger
  ist als `checked_at` seines Ausgangsstands (ein Deploy kurz nach einer grossen
  Änderung, etwa einer Lektorat-Übernahme, verliert den Check so nicht), und für
  jeden, der noch **keinen** Ausgangsstand hat (`listChecksWithoutBaseline`).
* **Ergebnis ist ein Hinweis, kein Schreiben.** Das Modell nennt eingelöste
  Pendenzen mit wörtlichem Zitat; das Zitat wird gegen denselben Text geprüft,
  den das Modell las (`pageQuoteHaystack`, wie im Ideen-Chat). Nur Verifiziertes
  landet in `idee_check_hints` und erscheint als `check_hint` an der Idee — in der
  Ideen-Karte und auf der Board-Karte ([ideen-check-hint.html](../../public/partials/ideen-check-hint.html)):
  «Erledigt» setzt die Stufe über den gewöhnlichen Weg, «Noch offen» verwirft
  nur den Hinweis (`DELETE /ideen/:id/check-hint`). **Jeder Stufenwechsel räumt
  den Hinweis ab** (`updateIdee`).
* **Sichtbar ohne offene Karte:** die Plakette am ⋯-Knopf des Abschnitts färbt
  sich grün, und der Menüeintrag «Ideen» nennt die Zahl (`currentPageIdeenHintCount`,
  aus denselben `/ideen?page_id=`-Daten wie die Plakette, kein Extra-Request).
  **Why:** auf Prod lagen Hinweise wochenlang unbeachtet, weil sie nur in der
  geöffneten Ideen-Karte standen.
* **Filter im Board:** sobald offene Ideen einen Hinweis tragen, bietet die
  Filterleiste den Chip «Scheint eingelöst (n)» an (`onlyHints`, Prädikat in
  `makeIdeeFilter`, Raster und Liste gleich). Er steht bewusst nicht im
  gespeicherten Filter-Scope — der Vorrat leert sich durchs Abhaken, ein
  gespeicherter Haken zeigte beim nächsten Öffnen ein leeres Board — und bleibt
  sichtbar, solange er an ist, auch wenn der letzte Hinweis abgearbeitet ist.
* **Schalter:** persönlich, für alle Bücher (`app_users.ideen_auto_check`,
  Default an), in «Profil & Einstellungen» → «Allgemein» → «Schreiben»;
  `PATCH /me/settings`. `GET /ideen/board` meldet ihn als `auto_check`
  (Client-Vertrag).
* **Von Hand:** «Gegen Text prüfen» in der Ideen-Karte (Abschnitt) startet
  denselben Job sofort, ohne Schwelle (`POST /jobs/ideen-auto-check`).

## 3c · Potenziell veraltet

Zweiter Prüf-Chip der Filterleiste neben «Scheint eingelöst»: **«Potenziell
veraltet (n)»** (`onlyStale`). Er zeigt offene Ideen (offen / in Arbeit), auf die
eines von zwei Signalen zutrifft (`isOutdatedIdee` in
[ideen-board/list.js](../../public/js/book/ideen-board/list.js)):

* **liegengeblieben:** vor mehr als `IDEE_STALE_DAYS` (60) Tagen angelegt, also
  dieselbe Regel wie die eingefärbte Altersangabe auf Karte und Listenzeile;
* **Abschnitt seither umgeschrieben:** der Abschnitt der Idee hat sich seit sie
  dort hängt stark verändert ([lib/ideen-rewritten.js](../../lib/ideen-rewritten.js)).
  Der Zeitpunkt ist `ideen.anchored_at`: gesetzt beim Anlegen und bei jedem
  Ortswechsel (Ideen von vor der Spalte tragen ihr Anlegedatum). Ab `created_at`
  gemessen, gälte eine später zugeordnete Idee sofort als veraltet, weil sich der
  Abschnitt vor ihrer Zuordnung geändert hatte. Verglichen wird der Stand zu diesem
  Zeitpunkt mit dem aktuellen Text — die jüngste Revision bis dahin, ohne eine
  solche die älteste danach (`bodyAt` in [db/page-revisions.js](../../db/page-revisions.js)).
  Gemessen wird mit dem Wortvergleich des Auto-Checks
  ([lib/word-diff.js](../../lib/word-diff.js)). «Stark» heisst: mindestens 40
  geänderte Wörter **und** mindestens ein Fünftel des alten Umfangs. Ein leerer
  Abschnitt, der seither geschrieben wurde, gilt immer als umgeschrieben.
  Gilt nur für Ideen am Abschnitt. Kapitel- und Buch-Ideen erfasst nur das Alter.

Das Server-Signal kommt als `rewritten_ids` mit `GET /ideen/board`. Es ist eine
ID-Liste neben den Zeilen, kein Feld an der Zeile: das Board tauscht nach jedem
Schreiben die Zeile aus der PATCH-Antwort ein, und die trägt es nicht. Es ist
web-only (nicht im Client-Vertrag), die Buchübersicht rechnet es nicht. Das
Ergebnis wird je (Revision, Stand des Abschnitts) im Prozess gemerkt. Der Schlüssel
kommt aus einer Meta-Abfrage des Buchs (`listPages`) und der Revisions-Id
(`revisionIdAt`); Abschnitt und Revisions-Body liest erst ein Cache-Fehlschlag —
das Board fragt bei jedem Laden, auch still nach jeder Tab-Rückkehr. Nach einem
Umzug nimmt das Board die Idee sofort aus der Liste; ab dann misst der Server ab
dem neuen `anchored_at`.
Die Karte nennt den Grund: die Altersangabe trägt «· Abschnitt seither
umgeschrieben», der Tooltip jeden zutreffenden Grund.

**Why:** auf Prod steht rund ein Drittel der offenen Abschnitts-Ideen als
Szenenplan an einem Abschnitt, der beim Notieren leer war und inzwischen
geschrieben ist. Dort ist die Pendenz eingelöst oder überholt, ohne dass jemand
abgehakt hat. Der Anteil trennt sauber: bei allen übrigen lag die Änderung unter
12 % des Umfangs, auch wo in einem langen Abschnitt Hunderte Wörter wechselten.

Wie `onlyHints` steht der Chip nicht im gespeicherten Filter-Scope, erscheint nur
bei einem Vorrat und bleibt stehen, solange er an ist. Beide Chips zusammen
zeigen die Schnittmenge. `ideeRevealPatch` schaltet ihn ab, wenn eine
angesprungene Idee nicht veraltet ist.

## 3d · Fälligkeit

Optional trägt eine Idee eine Fälligkeit: `ideen.due_date`, ein **Kalendertag**
`YYYY-MM-DD`, `NULL` = ohne Termin (der Normalfall). Keine Uhrzeit, keine Zone —
«bis Freitag» ist eine Kalenderangabe und darf nicht kippen, wenn Browser und App
in verschiedenen Zonen stehen. Gemessen wird gegen «heute» in der App-Zeitzone
(`localIsoDate()`), verglichen als String. Der Schema-CHECK hält nur die Form,
ob der Tag existiert, prüft `isValidIsoDay` ([utils/iso-day.js](../../public/js/utils/iso-day.js),
Server-Fassade [lib/iso-day.js](../../lib/iso-day.js)) → sonst `400 INVALID_DUE_DATE`.

**Zustand** an einem Ort, `ideeDueState` in [ideen-shared.js](../../public/js/book/ideen-shared.js):
`overdue` (offen, Tag vor heute), `today`, `due`. Eine **abgeschlossene** Idee ist
nie überfällig — ihr Termin ist Geschichte. Beschriftung `ideeDueLabel` in
[ideen-methods-shared.js](../../public/js/book/ideen-methods-shared.js) für Board
und Ideen-Karte; Optik `.idee-due` / `--today` (warm) / `--overdue` (rot) in
[ideen.css](../../public/css/entities/ideen.css).

**Gesetzt wird nur im Board:** Aktionsmenü «Fälligkeit setzen …» bzw. Klick auf
die Plakette öffnet ein Picker-Popover ([ideen-board-due.html](../../public/partials/ideen-board-due.html),
[ideen-board/due.js](../../public/js/book/ideen-board/due.js)) mit Datumsfeld,
Schnellwahl «Heute» / «In einer Woche» und «Entfernen». Ein PATCH, ein
`idee-fields`-Record in der Historie; das Undo eines Löschens bringt den Termin
mit. Die Ideen-Karte neben dem Editor zeigt ihn nur an (an offenen Ideen).

* **Kein Zellwechsel:** Rang (`sort_order`), Stufen-Zeitpunkt und Auto-Check-Hinweis
  bleiben. Ein Termin ordnet nicht von Hand, er ist ein Sortierkriterium.
* **Sortierung «Fällig»** (Spaltenkopf im Raster, Spalte «Fällig» in der Liste):
  früheste zuerst; Ideen **ohne Termin stehen in beiden Richtungen hinten** —
  «ohne Termin» ist kein besonders früher oder später Tag.
* **Chip «Überfällig (n)»** (`onlyOverdue`): dritter Prüf-Chip, gleiche Regeln wie
  die beiden davor (nicht im Filter-Scope, Bleibe-Regel, `ideeRevealPatch`
  nimmt ihn zurück). Der Filter-Satz, den Raster, Liste und `revealIdee` teilen,
  steht einmal in [ideen-board/filters.js](../../public/js/book/ideen-board/filters.js)#`_filterArgs`.
* **Zusammenführen:** ein Ziel ohne Termin übernimmt den frühesten der Quellen,
  ein eigener bleibt.
* **Chats** lesen den Termin nur: `list_ideen` liefert `due_date`, wenn gesetzt;
  der Vorspann des Ideen-Chats nennt «fällig …» an offenen Ideen, verstrichen mit
  «ÜBERFÄLLIG». Kein Chat setzt ihn.
* **`.swbook`** nimmt ihn mit; ein kaputter Tag kommt als «ohne Termin» an.
  Im Client-Vertrag seit api 15 (`Idee.due_date`, `POST`/`PATCH` lesen das Feld).

Gegated: [tests/unit/ideen-due-date.test.js](../../tests/unit/ideen-due-date.test.js),
Vertragsfälle `idee-due-*` / `idee-create-due*`.

## 3e · Aus Chats, nicht festgehalten

Zugeklappter Bereich über dem Raster ([ideen-board-chat-proposals.html](../../public/partials/ideen-board-chat-proposals.html), [chat-proposals.js](../../public/js/book/ideen-board/chat-proposals.js)): neue Ideen (`idee_create`), die einer der fünf Chats vorgeschlagen hat und die weder festgehalten noch verworfen sind. Nur mit Schreibrecht, nur die eigenen Gespräche. **Why:** ein Vorschlag lebt sonst nur an seiner Antwort; ist das Gespräch weitergelaufen, findet ihn niemand wieder.

- **Zeitfenster:** gezeigt und gezählt werden die letzten 30 Tage, ältere über den Knopf darunter. Vieles Ältere ist im Text längst gelöst, und das weiss die App nicht — eine Gesamtzahl sähe nach Pendenzen aus, die keine sind.
- **Jeder Gedanke einmal** ([lib/open-idee-proposals.js](../../lib/open-idee-proposals.js)): ein Vorschlag entfällt, wenn mindestens 80 % seiner Wörter **und** alle seine Zahlen in einem späteren Vorschlag, einem festgehaltenen oder einer vorhandenen Idee stehen. Gerichtet: der ausführlichere Vorschlag bleibt neben der knappen Idee stehen. Wer einen Vorschlag verwirft, verwirft damit auch dessen frühere Wiederholungen.
- **Nicht dabei:** Änderungen an bestehenden Ideen (`idee_update`) und Ideen aus Widersprüchen der Logik-Prüfung (`aus_befund`).
- **Festhalten und Verwerfen** laufen über dieselben Methoden wie an der Antwort (`makeChatIdeeProposalMethods`), samt Herkunft und Sperre gegen Dubletten. Gibt es Abschnitt oder Kapitel nicht mehr, hängt die Idee am Buch.
- **«Gespräch öffnen»** springt zur Antwort ([chat-jump.js](../../public/js/chat/chat-jump.js), [chats.md](../chats/buch-chat.md#sprung-zu-einer-antwort)).

Tests: [ideen-board-chat-proposals.test.mjs](../../tests/unit/ideen-board-chat-proposals.test.mjs), [ideen-chat-routes.test.js](../../tests/integration/ideen-chat-routes.test.js), [ideen-from-chats.spec.js](../../tests/e2e-app/ideen-from-chats.spec.js).

## 3f · Textstelle

Wer im Notebook-Editor Text markiert und daraus eine Idee anlegt, hängt sie an genau
diese Stelle. Ohne Markierung hängt sie wie bisher nur am Abschnitt.

* **Modell:** `ideen.passage_quote` (Wortlaut, auf ganze Wörter erweitert, höchstens
  600 Zeichen), `passage_bid` (Block-ID) und `passage_start` (ungefähre Position im
  Block); in der API ein Objekt `passage: { quote, bid, start }` oder `null`
  ([lib/idee-passage.js](../../lib/idee-passage.js)). Eine Stelle gibt es nur mit
  Abschnitts-Anker; eine unbrauchbare verhindert nie das Anlegen. **Der
  Abschnittstext trägt keine Marke.** **Why:** sonst wäre jede Idee eine Textänderung
  mit Revision, Konflikt und Exportspur.
* **Erfassen:** die Stelle zählt nur, solange ihr Zitat noch im Entwurf steht
  ([ideen.js](../../public/js/book/ideen.js)#`_passageOfDraft`). Wer es löscht, legt eine
  Idee zum ganzen Abschnitt an.
* **Auffinden** ([idee-passage.js](../../public/js/book/idee-passage.js)): über die Wörter,
  Satz- und Anführungszeichen zählen nicht; zuerst im gemerkten Block, dort der
  nächste Treffer zur gemerkten Position. Ausserhalb des Blocks nur bei genügend
  langem Wortlaut, ein einzelnes Wort träfe sonst irgendeine andere Stelle.
* **Marke im Text** ([idee-marks-card.js](../../public/js/cards/idee-marks-card.js)):
  gepunktete Linie über die CSS Custom Highlight API, für offene Ideen, in Lese- und
  Bearbeiten-Ansicht des Notebook-Editors. Nicht im Focus-Editor, nicht im Bucheditor.
* **Klick auf die Marke:** in der Leseansicht öffnet er die Idee. Im Bearbeiten-Modus
  setzt er den Cursor; bei offener Ideen-Leiste leuchtet die Idee dazu auf,
  ⌘/Strg+Klick öffnet sie. Verweise, Haken und Figurennamen behalten ihren Klick.
* **Zurück zur Stelle** ([ideen-passage.html](../../public/partials/ideen-passage.html)):
  «Zur Stelle im Text» an der Idee. Steht der Wortlaut nicht mehr im Abschnitt, heisst
  es dort «Stelle geändert» (`lostIdeePassageIds`); die Idee bleibt am Abschnitt, die
  Stelle bleibt gespeichert und gilt wieder, sobald der Wortlaut zurück ist.
* **Folgen anderer Aktionen:** der Umzug an einen anderen Abschnitt löst die Stelle,
  Rückgängig bringt sie zurück. Beim Zusammenführen erbt die Zielidee ohne Stelle die
  der ältesten Quelle am selben Abschnitt. Beim Teilen eines Abschnitts zieht die Idee
  mit, wenn ihre Stelle nur noch im hinteren Teil steht. Offline gilt dasselbe
  ([ideen-queue.js](../../public/js/repo/ideen-queue.js)).

Gegated: [ideen-passage.test.mjs](../../tests/unit/ideen-passage.test.mjs),
[ideen-leiste.spec.js](../../tests/e2e-app/ideen-leiste.spec.js).
