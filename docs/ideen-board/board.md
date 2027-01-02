# Ideen: Das Board

Teil von [Ideen](../ideen-board.md).

## 2 · Das Board

Ein Raster: **Zeilen sind die Anker im Buch** (Bahnen — Kapitel bzw. Seite),
**Spalten die Stufen**. Pure Rechnung in
[ideen-board/model.js](../../public/js/book/ideen-board/model.js), gegated in
[tests/unit/ideen-board.test.mjs](../../tests/unit/ideen-board.test.mjs).

**Die Reihenfolge der Bahnen kommt aus dem Baum**, nicht aus der Ideen-Abfrage:
`$store.nav.tree` ist die SSoT der Buch-Reihenfolge (`book_order`-Overlay), ein
`ORDER BY position` im Ideen-SQL wäre eine zweite, stillschweigend abweichende
Sortierung. Pro Kapitel entsteht zuerst die Kapitel-Bahn, danach die Bahnen seiner
Seiten; eine Solo-Seite bekommt nur ihre Abschnitts-Bahn (eine Kapitel-Bahn dafür wäre
eine Bahn für ein Kapitel, das es nicht gibt). Der Baum ist flach und depth-first;
die Gliederung trägt jede Kapitel-Bahn als `parentId` mit. **Die Hierarchie zeigt der
Einzug** (`ideen-board-row--depth-N`: Kapitel nach ihrer Tiefe, ein Abschnitt eine
Stufe unter seinem Kapitel) — eine Abschnitts-Bahn wiederholt den Kapitelnamen
nicht, ihre Kapitelzeile steht immer darüber. Vor allen steht die Buch-Bahn
(`LANE_BOOK`, [ideen-shared.js](../../public/js/book/ideen-shared.js)) für Ideen
ohne Anker; sie ist nicht anspringbar und fällt aus jedem Kapitel-Filter. Das
Anlegen-Feld hat sie vorgewählt, damit ein Einfall ohne Ortswahl festgehalten
ist. Der Baum kann sich unter dem
offenen Board ändern — darum zieht ein `$watch` die Bahnen nach.

**Einabschnitts-Kapitel sind eine Bahn.** Ein Kapitel mit genau einem Abschnitt
und ohne Unterkapitel ist **ein** Ort — Kapitel und Abschnitt bezeichnen dieselbe
Stelle. Statt einer Kapitelzeile mit einer einzigen Abschnittszeile darunter steht
dort eine Bahn auf Kapitelhöhe: der Key ist der des Abschnitts (`page:<id>`, der
**kanonische Anker** — Drop, Zuordnen und Neuanlage schreiben `page_id`), die
Beschriftung der Kapitelname, und der Kapitel-Anker hängt als Alias daran
(`aliases`, `merged`), damit Ideen am Kapitel in derselben Bahn stehen. Jede
Stelle, die eine Idee einer Bahn zuordnet (Raster, Liste, Zellreihenfolge,
Picker, Verlust-Prüfung beim Baum-Wechsel), geht über `laneKeyResolver`/`laneKeySet`
statt über den rohen Anker; ein Drop auf das Kapitel im Inhaltsverzeichnis landet
so ebenfalls am Abschnitt. Im Zuordnen-Picker steht die Bahn unter «Kapitel», der
Kapitel-Filter kennt das Kapitel weiter. Die Ideen-Vorschläge der Chats legen sich
nach derselben Regel an den Abschnitt ([chats.md](../chats/buch-chat.md#ideen-vorschläge-abschnitts--buch--recherche--und-plot-chat)).
**Why:** wer pro Kapitel nur einen Abschnitt schreibt, legt Pendenzen mal am
Kapitel, mal am Abschnitt ab — zwei Zeilen für einen Ort zerstreuen sie.
Die Regel steht im Frontend einmal: `soleChapterPages`/`ideenPlace` in
[ideen-shared.js](../../public/js/book/ideen-shared.js) (Board-Bahnen und
Ideen-Karte), im Server [lib/idee-anchor.js](../../lib/idee-anchor.js)#`canonicalIdeeAnchor` —
den auch `POST /ideen` und der Umzug per `PATCH /ideen/:id` anwenden: ein
Kapitel-Anker eines Einabschnitts-Kapitels wird dort zum Abschnitt, egal über
welchen Weg (auch ein älterer, noch gespeicherter Chat-Vorschlag am Kapitel).

**Auch die Ideen-Karte führt den Ort, nicht den Anker.** Neben dem Editor wie neben
der Kapitelbewertung lädt sie bei einem Einabschnitts-Kapitel die Ideen von
Abschnitt **und** Kapitel in eine Liste ([book/ideen.js](../../public/js/book/ideen.js)),
legt neue am Abschnitt an, und ihr Verschieben-Picker bietet keinen der beiden
Anker als Ziel. Die Knopf-Plakette neben dem Editor zählt beide; die
Baum-Plaketten bleiben je Anker, wie `GET /ideen/counts` sie zählt. **Why:** sonst
sieht, wer am Abschnitt schreibt, den Szenenplan am Kapitel nicht — und legt ihn
am Abschnitt ein zweites Mal an.

**Nur belegte Bahnen erscheinen.** Ein Board mit einer leeren Zeile je Seite des
Buches wäre unlesbar. Das gilt auch für die Buch-Bahn: leer steht sie nicht als
Drag-Ziel bereit — oben eingeblendet schöbe sie beim Drag-Start das Board unter dem
Zeiger weg, unten läge sie bei langen Boards ausser Sicht. Den Anker löst dann der
Picker («Ganzes Buch»). **Ausnahme ist die Kapitel-Bahn:** sie bleibt auch ohne
eigene Ideen stehen, sobald ihr **Teilbaum** welche trägt (eigene Abschnitte,
Unterkapitel, deren Abschnitte) — sie ist die Gruppen-Überschrift und der Griff,
an dem das Kapitel zuklappt. Ohne sie wäre
genau das Kapitel nicht klappbar, dessen Pendenzen alle auf Seiten hängen, also
fast jedes.

**Ausnahme zwei: das im Board angelegte Kapitel.** «Kapitel anlegen» heftet seine
Bahn an (`pinnedLaneKeys` der Karte → `pinnedLanes` in `buildBoard`): sie steht
leer im Raster, bis die Karte zurücksetzt (Buchwechsel, Ansicht verlassen).
Ohne die Ausnahme hätte der Klick keine sichtbare Folge — das Kapitel stünde
erst mit seiner ersten Idee da.

**Anlegen im Board** ([ideen-board/add.js](../../public/js/book/ideen-board/add.js)).
Das Board ist der Ort, an dem eine Gliederung entsteht:

* **«Kapitel anlegen»** legt über den Weg des Seitenbaums an (`createChapter` in
  [tree/load.js](../../public/js/book/tree/load.js): Buchende, bei Büchern aus
  Einabschnitts-Kapiteln samt erstem Abschnitt), aber mit
  `openFirstSection: false` — der Abschnitt öffnet sich **nicht** zum Schreiben,
  wer hier gliedert, gliedert weiter. Danach ist das Kapitel im Anlegen-Feld
  vorgewählt, seine Bahn ins Bild gescrollt und der Fokus im Textfeld. Kein
  eigener Anlege-Weg daneben. Der Knopf steht zweimal: in der Anlegen-Zeile und
  unter dem Brett (Raster und Liste), wo das neue Kapitel erscheint.
* **Eine Idee je Zeile.** Das Textfeld ist mehrzeilig (Enter legt an,
  Umschalt+Enter bricht um). Mehrere Zeilen werden nach Rückfrage zu je einer
  Idee (`splitIdeenLines` in [ideen-shared.js](../../public/js/book/ideen-shared.js):
  leere Zeilen und Aufzählungszeichen fallen weg, eine einzelne Zeile bleibt
  unverändert). Angelegt wird der Reihe nach über `createIdee`, also mit
  Offline-Queue je Idee; scheitert eine, bleiben die übrigen Zeilen im Feld.
  Nur im Board — in der Ideen-Karte bleibt ein Zeilenumbruch Teil **einer** Notiz.

**Ideen in Serie in der Ideen-Karte.** Wer Abschnitt für Abschnitt Pendenzen
notiert (auf Prod: 84 in einer Stunde, alle 10–20 s eine), tut das ohne Maus:

* Das Anlegen-Feld ist beim Speichern `readonly`, **nie** `disabled` — ein
  deaktiviertes Feld verliert den Fokus, und nach jedem Enter müsste man
  zurückklicken. Dasselbe gilt fürs Anlegen-Feld im Board.
* Die Ideen-Leiste bleibt beim **Abschnittswechsel** offen (`keepIdeen` in
  `selectPage`, [app-view/page.js](../../public/js/app/app-view/page.js)) und lädt
  die Ideen des neuen Abschnitts; Chat und Referenz schliessen weiter, sie tragen
  Zustand der verlassenen Seite. Aus der Leseansicht geht sie dabei **nicht** kurz
  zu und wieder auf (sonst Flackern, doppeltes Laden und ein Fokus-Griff ohne
  Serie). Was am alten Abschnitt hing, fällt weg (`_resetPlaceState`: Liste,
  Bearbeiten, Popover, Prüf-Ergebnis); ein noch nicht abgeschickter Text im
  Anlegen-Feld bleibt und wird dort angelegt, wo Enter fällt. Eine Idee, deren
  Speichern erst nach dem Wechsel antwortet, landet nur am alten Ort. Wurde in der Karte schon angelegt, steht der
  Cursor danach wieder im Feld (`_refocusAfterPlaceChange` in
  [book/ideen.js](../../public/js/book/ideen.js)) — ausser ein anderes Eingabefeld
  (Editor) hat ihn.

Gegated: [tests/e2e-app/ideen-serie.spec.js](../../tests/e2e-app/ideen-serie.spec.js), [tests/e2e-app/ideen-leiste.spec.js](../../tests/e2e-app/ideen-leiste.spec.js) (Wechsel ohne Zu-und-Auf, Entwurf bleibt, Rennen beim Anlegen, Bearbeiten abgeschlossener Ideen, Live-Abgleich).

**Hinweis in der Ideen-Karte.** Legt jemand in einer Sitzung an drei
verschiedenen Orten eines Buchs Ideen an (`_noteBoardHintPlace` in
[book/ideen.js](../../public/js/book/ideen.js), über Seitenwechsel hinweg), zeigt
die Karte einmal den Feature-Tipp `ideen.boardOverview` mit Sprung ins Board — nicht,
wenn der User das Board schon einmal geöffnet hat.
Weggeklickt — oder übers Öffnen erledigt — bleibt er über den `hints`-Store
auf jedem Gerät weg. **Why:** auf Prod wurde Kapitel für
Kapitel in der Ideen-Karte gegliedert, eine Notiz nach der anderen, ohne das Board zu kennen.

**Klappen ist Ansicht, nicht Filter.** Zwei unabhängige Achsen, beide als Liste
von Bahn-Keys:

| | was sie faltet | Griff |
|---|---|---|
| `collapsedLanes` | die **Karten** einer Bahn | Chevron vor dem Bahntitel |
| `collapsedChapters` | den **Teilbaum** eines Kapitels (Unterkapitel + Abschnitts-Bahnen), in dessen Zeile; *n* zählt die belegten Abschnitte des ganzen Teilbaums | „*n* Abschnitte" unter dem Kapiteltitel |

Sie sind getrennt, weil sie Verschiedenes beantworten („zeig das Kapitel ohne
seine Seiten" vs. „zeig die Bahn ohne ihre Notizen"). Beide liegen **pro Buch im
localStorage**, im selben Filter-Scope `ideenBoard` wie die Filterleiste
([cards/ideen-board-card.js](../../public/js/cards/ideen-board-card.js),
[filter-persist.js](../../public/js/filter-persist.js)) — ein eigener Scope wäre ein
zweiter Schlüssel für dieselbe Frage „wie sieht dieses Board für mich aus". Die
Listen werden immer **neu geschrieben**, nie mutiert: der Board-Memo vergleicht
seine Deps per Identität, und die Scope-Defaults sind ein geteiltes Objekt.

Die Klappung bewegt die **Filterzahlen nicht** (`visible`/`hiddenByFilter` werden
gezählt, bevor gefaltet wird) — sonst behauptete die Filterleiste, sie verstecke
etwas, das sie nicht meint. Was die Klappung verbirgt, steht stattdessen je Zeile
und Stufe als `+n` in der Zelle: dieselbe Überlegung wie beim Ausblend-Zähler.

**Nichts verschwindet still.** Eine Idee, deren Bahn der Baum (noch) nicht kennt —
Seite gerade angelegt, Baum noch nicht nachgezogen — landet in der Sammelbahn
`LANE_UNKNOWN` am Ende, statt aus dem Board zu fallen. Das Board ist eine
Pendenzenliste; eine verschwundene Pendenz ist von einer erledigten nicht zu
unterscheiden.

**Der Kapitel-Filter misst die BAHN, nicht den Anker.** Dafür liefert der Server
`lane_chapter_id` mit (für eine Seiten-Idee das Kapitel **ihrer Seite**). Nach
`chapter_id` gefiltert fände „Kapitel 3" nur die Ideen, die direkt am Kapitel
hängen — also die wenigsten. Der Filter erfasst den **Teilbaum** (Unterkapitel
über die `parentId`-Kette), und wählbar ist jedes Kapitel, dessen Teilbaum Ideen
trägt.

**Die Suche findet auch den Ort.** Durchsucht werden Ideentext, Abschnitts- und
Kapitelname und die Labels der Verknüpfungen (`matchesQuery` in
[model.js](../../public/js/book/ideen-board/model.js)) — wer „Bahnhof" sucht, meint die
Ideen im Abschnitt „Am Bahnhof" ebenso wie die mit dem Wort im Text. Gefaltet wird
wie in der Seitenbaum-Suche (`searchFold` in [tree/search.js](../../public/js/book/tree/search.js)):
Gross-/Kleinschreibung, Akzente und ß zählen nicht — «zurich» findet «Zürich»,
«strasse» findet «Straße».

**Zwei Haken für die zwei Schlussstufen.** `erledigt` und `verworfen` sind
getrennt ausblendbar, beide per Default aus: das Board ist eine Pendenzenliste,
und beide Stufen sollen beim Öffnen nicht mitarbeiten. Getrennt, weil sie
Verschiedenes beantworten — „fertig" und „dagegen entschieden"; wer den Stand
eines Kapitels prüft, will das Erledigte sehen, ohne das Verworfene
zurückzuholen. Ausgeblendet wird nur die Karte, nie die Spalte samt Zähler.

**Der Filter blendet aus und sagt es.** `hiddenByFilter` steht als Zahl in der
Filterleiste; ohne sie ist eine versteckte Pendenz von einer verlorenen nicht zu
unterscheiden. Die **Spalten-Zähler messen dagegen den ganzen Bestand** — sonst
zeigte die Spalte „verworfen" beim Ausblenden eine `0` und damit das Gegenteil
der Wahrheit. Aus demselben Grund filtert `GET /ideen/board` **serverseitig
nicht**: Bahnen, Spalten und Zähler rendern dieselbe Liste desselben Requests
(gleiche Regel wie die zwei Ansichten des Recherche-Boards).

**Die Kapitel-Optionen des Filters hängen nicht am Status-Filter** — sonst
verschwände die eigene Auswahl unter der Hand, sobald man `verworfen` ausblendet.

**Ein Drag trägt Stufe und Ort.** Ein Zug in eine andere Spalte setzt den Status,
ein Zug in eine andere Bahn den Anker — beides zusammen in einem PATCH
(`_reanchorIdee` in [move.js](../../public/js/book/ideen-board/move.js),
derselbe Schreibpfad wie der Picker «Zuordnen»/«Verschieben»). Technisch:
SortableJS-Gruppe **pro Bahn** (`idee-lane-<key>`), quer dazu entscheidet `put`
je Drag (`_canDropMove`). Der DOM-Move wird immer zurückgenommen
(`revertSortable`) — Alpine besitzt den DOM; aus ihm wird vorher nur abgelesen,
wohin die Karte fiel.

Quer zur Bahn zieht nur eine **offene** Idee (`offen`/`in_arbeit`), und nur in eine
offene Stufe: eine abgeschlossene wandert nicht mehr (§ 1), und eine Idee, die beim
Umzug gleich abgeschlossen würde, hätte an ihrem neuen Ort nie offen gestanden.
Zwei Ziele:

* **eine andere Bahn des Boards** — Kapitel, Abschnitt oder die Buch-Bahn (Anker
  lösen, nur wenn sie belegt ist); setzt den Anker und, wenn es eine andere Spalte ist, die Stufe. Die
  Sammelbahn `LANE_UNKNOWN` nimmt nichts auf.
* **ein Eintrag im Inhaltsverzeichnis des Seitenbaums** — das Board zeigt nur
  belegte Bahnen, ein Kapitel oder Abschnitt ohne Ideen ist dort kein Ziel; der
  Seitenbaum führt jeden Anker. Sortable kennt den Baum nicht, darum merkt [tree-drop.js](../../public/js/book/ideen-board/tree-drop.js)
  während des Zugs den Baumeintrag unter dem Zeiger und markiert ihn
  (`.tree-drop-target`), auch wenn der Baum unter dem ruhenden Zeiger scrollt; ein
  zugeklapptes Kapitel klappt beim Verweilen auf. Die Stufe bleibt.

**Was der Platzhalter zeigt, gilt** — auch knapp neben der Zelle losgelassen
(`droppedInside`); ausserhalb von Board bzw. Leiste ist der Zug abgebrochen. Ein
zweiter Zug wartet, bis der erste gespeichert ist, statt zu verfallen.

Die **Ideen-Leiste** zieht mit derselben Mechanik ([ideen-dnd.js](../../public/js/book/ideen-dnd.js)):
offene Ideen auf den Seitenbaum, und innerhalb ihrer Stufe um, solange die Leiste
«Wie im Board» sortiert ist. Der Rang ist derselbe `sort_order`.

**Die Reihenfolge der Karten wählt jede Spalte für sich**
([board-column-sort.js](../../public/js/cards/board-column-sort.js), geteilt mit dem Recherche-Status-Board).
Im Spaltenkopf steht — erst beim Überfahren sichtbar (`hover-reveal`), bei einer
sortierten Spalte dauerhaft — ein Segment-Umschalter **Angelegt** / **A–Z** (dem Text, Ideen
haben keinen eigenen Titel) / **Fällig** (§ 3d); ein zweiter Klick aufs aktive Kriterium kehrt die
Richtung um, Gleichstand fällt auf die `id`. Daneben holt der Reset-Knopf die
**ursprüngliche Position** der Spalte zurück. Gehalten wird das als Map
`columnSort` (Stufe → `{ by, dir }`) im Filter-Scope `ideenBoard`; der Reset
**entfernt** den Eintrag, statt `manual` hineinzuschreiben — „nie umsortiert"
und „zurückgesetzt" sind derselbe Zustand, und ein kaputter Wert aus dem
localStorage fällt ebenfalls dorthin. Pro Spalte, weil die Stufen Verschiedenes
fragen: offene Pendenzen ordnet man von Hand, das Erledigte liest man nach
Datum. Die Reihenfolge der Server-Abfrage zählt dafür nicht — sortiert wird im
Modell.

**Die ursprüngliche Position ist die eine Sortierung, die eine Position ist** —
`ideen.sort_order`, in der DB statt im localStorage, weil sie Inhalt ist und
nicht Ansicht: wer seine Pendenzen geordnet hat, will die Ordnung auf jedem
Gerät, und eine Ansichts-Sortierung darf sie nie überschreiben (darum kann der
Reset sie zurückholen). Nur in einer Spalte, die so steht, zieht man
**innerhalb** der Spalte (Sortable-Option `sort` je Zelle nach ihrer Spalte,
umgeschaltet an den bestehenden Instanzen); in einer sortierten ordnete das
Kriterium die Karte sofort wieder um. Ein Drop schreibt die **ganze Zelle**
(Bahn × Stufe) als 1..n (`PUT /ideen/order`, ganz oder gar nicht); ein Zug in
eine andere Spalte setzt zuerst den Status und nummeriert dann die Zielzelle —
sofern die **Zielspalte** in ihrer ursprünglichen Position steht. Die Zelle umfasst den ganzen
Bestand, auch was der Textfilter gerade ausblendet — die gezogene Idee wird nur
vor ihren sichtbaren Nachfolger gesetzt (`cellOrderAfterDrop`), eine
ausgeblendete verliert so nie ihren Platz. `0` heisst „nie einsortiert": eine
neue Idee steht oben in ihrer Zelle, unter mehreren davon die neueste zuerst.
Ein **Stufen- oder Ortswechsel** setzt `sort_order` auf `0` (db/ideen.js#`updateIdee`):
beides ist ein Zellwechsel, der Rang der alten Zelle gilt in der neuen nicht, die
Idee steht dort oben, und ein Drag nummeriert danach die Zielzelle. Gleiche Stufe am
gleichen Ort behält den Platz. Das Undo merkt sich die Quellzelle **vor** dem
Schreiben (`cellBefore`) und stellt den alten Platz wieder her. Dieselbe Ordnung zeigt die Ideen-Karte
neben dem Editor innerhalb jeder Stufe (`compareIdeeManual` in
[ideen-shared.js](../../public/js/book/ideen-shared.js)).
Die ursprüngliche Position hat keine Richtung; der Reset-Knopf erscheint nur,
solange die Spalte sortiert ist.
Der tastaturerreichbare Weg ist das Aktionsmenü der Karte (Tab auf ⋯, Enter) —
**derselbe Schreibpfad** (`setIdeeStatus`), drei Oberflächen (Board-Drag,
Aktionsmenü des Boards, Menü der Ideen-Karte). Die Karte selbst trägt keine
Stufen-Knöpfe und keine Einzel-Icons: auf einem dichten Board flackerten sie beim
Überfahren und nahmen in der schmalen Spalte dem Text die erste Zeile.

**Bearbeiten und Aktionsmenü.** Der Notiztext einer Karte (Raster) bzw. Zeile
(Liste) ist ein Knopf, der den Inline-Edit öffnet ([inline-edit.js](../../public/js/book/ideen-board/inline-edit.js):
`$editKeys`, Enter/Cmd+S speichern, Esc verwirft, Klick daneben speichert) — in
Raster und Liste derselbe Vertrag. Jede Karte und jede Listenzeile hat dazu das
Aktionsmenü ([ideen-board-menu.html](../../public/partials/ideen-board-menu.html),
[ideen-board/menu.js](../../public/js/book/ideen-board/menu.js), Mechanik
`action-menu.js`): ⋯-Knopf, Rechtsklick und Long-Press, eine teleportierte
Instanz, Ziel `board:<id>` bzw. `list:<id>`. Reihenfolge: Bearbeiten, Stufen
(Gruppe mit Häkchen an der aktuellen), Verschieben/Zuordnen (nur offen), Verknüpfen, Löschen. Auf der Rasterkarte ist
⋯ die einzige Aktion (Hover-Reveal, rechts in der Textzeile). Löschen ist eine Definition für Board und
Ideen-Karte ([ideen-methods-shared.js](../../public/js/book/ideen-methods-shared.js)#`deleteIdee`,
Hooks `_afterIdeenRemoved`/`_ideenErrorKey`).

**Rückgängig.** Cmd/Ctrl+Z bzw. Cmd/Ctrl+Shift+Z (und die zwei Knöpfe im
Kartenkopf), höchstens zehn Schritte — Kern [cards/board-history.js](../../public/js/cards/board-history.js),
Records [ideen-board/history.js](../../public/js/book/ideen-board/history.js).
Aufgezeichnet werden Anlegen (auch eine eingefügte Liste als **ein** Schritt;
Undo löscht, kein Redo), Text, Stufe, Ort (Picker, Drag, Inhaltsverzeichnis),
Reihenfolge in der Zelle, Verknüpfen/Lösen und Löschen (Snapshot: Undo legt die
Idee neu an — Text, Ort, Verknüpfungen und über `restore` im `POST /ideen` auch
Anlegedatum, Stufe samt Zeitpunkt und Rang in der Zelle, geprüft in
[lib/restore-fields.js](../../lib/restore-fields.js) (ISO, nicht in der Zukunft,
Stufen-Zeitpunkt nicht vor dem Anlegen; eine inzwischen abgeschaltete Stufe ist
erlaubt, die Idee stand schon dort); die neue ID wird in die übrigen Records
geschrieben). Ein Drop
(Stufe + Reihenfolge) und jede Sammelaktion der Liste sind **ein** Schritt; nach
einem Stufenwechsel stellt das Undo auch den alten Platz in der Quellzelle her.
Zusammenführen hat keinen Rückweg und verwirft die Historie, ebenso jedes
Neuladen mit geändertem Stand (Offline-Abgleich, Bahn verloren, Buchwechsel).
Gesperrt, solange der Fokus im offenen Inline-Edit steht oder ein Request läuft.

**Zwei Ansichten, ein Filter.** Umschalter „Raster" / „Liste" als
`.tabs.entity-view-toggle` **über** der Filterleiste — wie das Status-Board der
Recherche (DESIGN.md „Status-Board"): Filter und Zähler gelten für beide
(`view` im Filter-Scope `ideenBoard`). Die Liste
([ideen-board-list.html](../../public/partials/ideen-board-list.html),
[ideen-board/list.js](../../public/js/book/ideen-board/list.js)) zeigt denselben
Bestand nach **demselben** Prädikat (`makeIdeeFilter`) flach als `sortableTable`:
Ort (Buch-Reihenfolge), Idee, Stufe, „notiert" (Alter) und „Stufe seit". Sie
beantwortet, was das Raster bei vielen Pendenzen nicht mehr kann: was ist
insgesamt offen, und was liegt am längsten. Das Raster bleibt per `x-show`
gerendert — seine Sortable-Instanzen hängen an den Zellen.

**Alter.** Offene Karten tragen „notiert vor *n* Tagen" (Tag-genau in der
App-Zeitzone, `localDayDiff`); ab `IDEE_STALE_DAYS` (60) ist die Angabe warm
hervorgehoben. Nur an offenen Pendenzen — an einer erledigten ist das Alter
Geschichte, kein Versäumnis.

**Mehrfachauswahl nur in der Liste.** Haken je Zeile, „alle sichtbaren" im Kopf,
darüber ab der ersten Markierung die Auswahl-Leiste (DESIGN.md „Auswahl-Leiste");
Sammelaktionen setzen die Stufe (nur aktive) oder löschen. Jede Idee läuft
einzeln über denselben Schreibpfad wie Knopf und Drag (`setIdeeStatus` → `_patchIdee` /
`repo/ideen-queue.js`), damit Offline-Warteschlange und Stufen-Prüfung je Idee
greifen; Gelungenes fällt aus der Auswahl, Gescheitertes bleibt ausgewählt. Die Auswahl folgt dem Filter — eine
Sammelaktion trifft nie, was gerade ausgeblendet ist. Im Raster gibt es keinen
Haken: er konkurrierte mit dem Drag-Griff um dieselbe Geste.

**Layout:** ein CSS-Grid, kein Flex-Spalten-Board wie bei der Recherche. Karten
derselben Bahn müssen über alle Spalten hinweg auf einer Linie liegen, sonst ist
die Zeile als Zusammenhang nicht mehr lesbar. Auf schmalem Container scrollt die
Fläche horizontal, statt die Zeilen-Achse aufzugeben — untereinander gestapelt
wäre genau die Aussage des Boards weg, und dann wäre die Ideen-Karte das bessere
Werkzeug.

**Viele Ideen** (100+ offen). Das Raster ist sein **eigener Scrollbereich**,
auf `100dvh − --sticky-top − --sticky-bottom` gedeckelt: der horizontale Scroll
macht es ohnehin zum Scroll-Container, und ohne Höhendeckel scrollte die Seite
statt seiner — die `sticky`-Spaltenköpfe klebten an einem Kasten, der sich nie
bewegt. So bleiben Spaltenköpfe und der **Bahntitel** (klebt darunter, Höhe der
Kopfzeile per `x-resize` als `--ideen-head-h`) stehen, auch mitten in einer Bahn
mit zwanzig Karten. **Alle Stufen-Spalten sind gleich breit** — leer oder voll,
im Ansichts-Menü ein- oder ausgeblendet (`minmax(--ideen-col-w, 1fr)` je Stufe,
[ideen-board.css](../../public/css/entities/ideen-board.css)). Hinge die Breite am
Inhalt, spränge das Raster um, sobald man eine Karte in eine leere Stufe zieht,
und die Bahnen darunter verrutschten. Zieht man eine Karte in eine andere
Spalte, behält ihr Platzhalter die
Höhe der Karte ([sortable-dnd.js](../../public/js/sortable-dnd.js)#`startBoardDrag`,
geteilt mit Plot-Werkstatt und Recherche-Status) — sonst bräche er in einer
schmaleren Zielspalte auf viele Zeilen um und die Bahn schösse mitten im Drag hoch.
Gegated: [tests/e2e-app/ideen-board-drag-height.spec.js](../../tests/e2e-app/ideen-board-drag-height.spec.js).
Gegated: [tests/e2e-app/ideen-board-viele.spec.js](../../tests/e2e-app/ideen-board-viele.spec.js).

**Vollbild:** Knopf im Kartenkopf schaltet die ganze Karte ins Native-Vollbild
(`.fullscreen-shell`, [fullscreen.js](../../public/js/fullscreen.js), wie Plot und
Recherche). Das Raster braucht dafür keine eigene Regel — die Spaltenbreite hängt
am Container `.ideen-board-wrap`, nicht am Viewport. Was sonst unter `<body>`
hängt, läge im Vollbild hinter dem `::backdrop` und wird darum zur Anzeigezeit
umgehängt: der Drag-Ghost (`onStart`) und die Picker-Popover
(`mountInTopLayer` in `_openPickerPopover`). Der Drop aufs Inhaltsverzeichnis entfällt
im Vollbild — der Baum ist dann nicht zu sehen; „Zuordnen" auf der Karte bleibt.

---
