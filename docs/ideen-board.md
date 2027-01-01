# Ideen: Stufen, Board und Verknüpfungen

Ideen sind in diesem Haus zweierlei: eine **mögliche Fortsetzung** („hier könnte
die Schwester auftauchen") und eine **Pendenz** an einer Stelle im Text („Beleg
nachtragen, Zeitangabe prüfen"). Beides hängt an **höchstens einem** Anker — einer
Seite **oder** einem Kapitel; ohne Anker gehört die Idee nur dem Buch
(CHECK `page_id IS NULL OR chapter_id IS NULL` in `ideen`).

**Buch-Ideen** sind Einfälle, die noch keinen Ort im Text haben. Sie entstehen
ausschliesslich im Board (die Ideen-Karte ist an Seite bzw. Kapitel gebunden),
stehen dort in der Buch-Bahn ganz oben und werden vom Autor später einer Seite
oder einem Kapitel übergeben — per „Zuordnen" auf der Karte oder per Drag
(siehe „Ein Drag trägt Stufe und Ort" in § 2) — und, solange sie offen
ist, dort auch wieder ins Buch zurückgelegt. Kein `kind`-Diskriminator
daneben: die zwei nullbaren FKs beschreiben den Anker vollständig. Ein
Seiten-Umzug in ein anderes Buch ([localdb.js](../lib/content-store/backends/localdb.js)#`movePage`)
macht die Ideen der Seite zu Buch-Ideen des Quellbuchs, statt sie mitzunehmen;
ihr Erledigt-Hinweis (`idee_check_hints`) fällt, weil sein Beleg im Zielbuch steht.
Dasselbe gilt beim **Löschen**: `deletePage` ([localdb-delete.js](../lib/content-store/backends/localdb-delete.js))
und `deleteChapter` lösen den Anker, bevor die Zeile fällt — die Idee wird
Buch-Idee und behält ihre Stufe. Der FK-`CASCADE` bleibt nur Rückfallnetz für
Roh-Löschungen. **Why:** die Ideen sind user-privat; wer einen Abschnitt löscht,
sieht die Pendenzen seiner Mitarbeiter gar nicht und könnte sie nicht retten,
und der Papierkorb stellt nur den Abschnitt wieder her. Das offene Board lädt
neu, sobald der Baum einen Anker verliert, an dem eine geladene Idee hing.

Abschnitts- und Buch-Chat können eine Idee an einem Abschnitt oder Kapitel **vorschlagen**
(bemerkter Widerspruch, Fehler, offener Punkt); angelegt wird sie erst, wenn der
User sie dort erfasst — über dieselbe Route wie die Ideen-Karte
([chats.md](chats.md#ideen-vorschläge-abschnitts--buch--recherche--und-plot-chat)).

**Befunde als Pendenz festhalten.** Kontinuität (offene Befunde), Redundanz-Radar
(Abschnittspaare), Erzählprofil (lange Strecken ohne
Erzählerstimme), Plot-Werkstatt («Plot prüfen», «Plan
gegen Text»), Motiv-Werkstatt (KI-Urteil) und Figur-Werkstatt
(Konsistenz-Befunde) tragen am Befund die Glühbirne «Als Idee festhalten»,
nur mit Schreibrecht. Ein Klick legt die Idee mit dem Befundtext an, ohne
Dialog — bearbeitet wird sie im Board; Rückmeldung über den Toast. Anker: der
Ort des Befunds (Abschnitt, sonst Kapitel; Kontinuität: Stelle A, bei nur
ungefährer Auflösung deren Kapitel; Plot und Motiv: belegter Abschnitt, bei
unsicherem oder fehlendem Beleg das Buch; Figur-Werkstatt: Buch).
Ein Kern für alle: [book/idee-capture.js](../public/js/book/idee-capture.js)
(Direktive `x-idee-capture`), Optik
[components/idee-capture.css](../public/css/components/idee-capture.css),
Schreibweg `createIdee` wie die Ideen-Karte. Ausgelassen: Lektorat
(stabilisiert, Zeilenkorrekturen sind keine Pendenzen), Stil-Karte (Messwerte,
kein Befundtext), Figuren-Dubletten (eigenes Zusammenführen). Der Status eines
Kontinuitäts-Befunds und die Stufe der Pendenz bleiben getrennt.
Gegated: [tests/unit/idee-capture.test.mjs](../tests/unit/idee-capture.test.mjs).

**Markierten KI-Text festhalten.** Ausserhalb von Editor und Chats steht an
markiertem KI-Text eine Leiste: Buch-Chat (Entwurf mit Zitat und Herkunft, nichts
gesendet), «Als Idee festhalten», «In Ablage kopieren» (reiner Text), «Im Buch
suchen». In Kapitel- und Buchbewertung ist sie der einzige Weg zur Idee. Eine
Instanz ([ai-text-bubble-card.js](../public/js/cards/ai-text-bubble-card.js)), Kern
geteilt mit der [Lese-Bubble](notebook-editor.md#lese-bubble)
([selection-bubble.js](../public/js/cards/selection-bubble.js)). Eine Karte meldet
ihren Text mit `x-ai-text="{ title, kind?, pageId?, chapterId?, bookless? }"` an;
ohne Anker hängt die Idee am Buch, ohne `kind` ist die Herkunft `analysis_text`.
Angemeldet: Kapitel-/Buchbewertung, Kontinuität (Karte und Leiste), Plot-, Motiv-
und Figur-Prüfung, Struktur-Check, Buchfakten-Prüfung, Tagebuch-Rückblick,
Autorenprofil (`bookless`: nur Ablage und Suche), Beschreibungen in Figuren,
Schauplätzen, Szenen, Ereignissen und Musik, Lektorat-Analyse. Ein Klick, mit dem
eine Markierung endet, klappt die Zeile darunter nicht auf oder zu. Gegated:
[ai-text-bubble.test.mjs](../tests/unit/ai-text-bubble.test.mjs),
[ai-text-bubble.spec.js](../tests/e2e-app/ai-text-bubble.spec.js).

**Markierten Chat-Text festhalten.** In allen fünf Chats: Text in einer Nachricht
markieren, «Als Idee festhalten» am Menü der Markierung, Stelle im Buch wählen —
der Chat bleibt offen. Eine Instanz
([chat-idee-selection.js](../public/js/chat/chat-idee-selection.js)), derselbe
Schreibweg `captureFindingAsIdee`; Details in
[chats.md](chats.md#markierten-text-als-idee-festhalten).

**Herkunft.** Tabelle `idea_sources` hält fest, woher eine Idee kommt: aus
einem der fünf Chats (`chat_page`, `chat_book`, `chat_research`, `chat_plot`,
`chat_ideen`) oder aus einem festgehaltenen Befund (`chapter_review`,
`book_review`, `continuity`, `redundancy`, `narrative_profile`,
`plot_consistency`, `plot_abgleich`, `motif_consistency`, `draft_consistency`,
`analysis_text`); keine Zeile =
von Hand. Die API liefert sie als `sources: [{ kind, ref, created_at }]`, älteste
zuerst. **Mehrere Einträge** trägt eine Idee, in die andere zusammengeführt
wurden — beim Zusammenführen zieht die Herkunft ins Ziel um (§ 3a). SSoT
[lib/ideen-status.js](../lib/ideen-status.js)#`IDEE_SOURCE_KINDS`, Spiegel in
[ideen-shared.js](../public/js/book/ideen-shared.js), Label
`ideen.source.<key>` — Drift gegated in
[ideen-status.test.mjs](../tests/unit/ideen-status.test.mjs). Die Spalte hat
**keinen CHECK**: geprüft wird im Server, ein neuer Key braucht keine Migration.

Eine ungültige Herkunft verhindert **nie** das Anlegen
(`normalizeIdeeSource`): unbekannte Art → die Idee entsteht ohne Herkunft,
Schlüssel über 200 Zeichen → ohne Schlüssel; beides mit Warnung im Log. Grund:
ein Client mit einer neueren Art verlöre sonst seine Idee, beim Nachspielen aus
einer Offline-Warteschlange sogar still.

**Angezeigt nur im Board** (Raster und Liste, Fragment
[ideen-source.html](../public/partials/ideen-source.html), eine Zeile wie
«Buch-Chat · Kontinuität»); die Ideen-Karte neben dem Editor bleibt eine reine
Notizliste. Jeder Chat nennt seine Art selbst
(`makeChatIdeeProposalMethods('<art>')` in
[chat-idee-proposals.js](../public/js/chat/chat-idee-proposals.js)). `ref` ist
der Schlüssel des Befunds (Issue-ID, Abschnittspaar, Chat-Nachricht + Index,
sonst Hash aus Anker und Text) und trägt nur die Dubletten-Sperre: derselbe
Befund derselben Person im selben Buch wird nicht zweimal angelegt — auch nicht,
wenn er inzwischen in einer zusammengeführten Idee steckt —, `POST /ideen`
antwortet mit der vorhandenen Idee und `duplicate: true`
(`db/ideen.js#findIdeeBySource`). Undo eines Löschens bringt alle Einträge samt
Schlüssel und Zeitpunkt zurück (`restore.sources`); steht ein Schlüssel
inzwischen an einer anderen Idee, kommt der Eintrag ohne ihn zurück. Ohne Netz
zeigt die vorgemerkte Zeile die Herkunft schon an. Das `.swbook` nimmt Art und
Zeitpunkt mit, den Schlüssel nicht (er zeigt auf IDs der Quellinstanz).

Zwei Oberflächen, dieselben Zeilen (ein Kapitel mit genau einem Abschnitt ist für
beide **ein** Ort, siehe „Einabschnitts-Kapitel" in § 2):

| | Ideen-Karte | Ideen-Board |
|---|---|---|
| Frage | Was ist an **dieser** Stelle offen? | Was ist im **ganzen Buch** offen, und wie weit? |
| Ort | neben dem Editor bzw. neben der Kapitelbewertung | eigene Hauptkarte (exklusiv) |
| Scope | eine Seite ODER ein Kapitel | ein Buch |
| Erledigte | klappbare Liste, Standard offen; zugeklappt je Abschnitt bzw. Kapitel gemerkt (localStorage, pro Konto) | Stufen-Spalten |
| Code | [cards/ideen-card.js](../public/js/cards/ideen-card.js), [book/ideen.js](../public/js/book/ideen.js) | [cards/ideen-board-card.js](../public/js/cards/ideen-board-card.js), [book/ideen-board/](../public/js/book/ideen-board/) |
| Partial | [ideen.html](../public/partials/ideen.html) | [ideen-board.html](../public/partials/ideen-board.html) |
| Route | `GET /ideen?page_id=` / `?chapter_id=` | `GET /ideen/board?book_id=` |

**Abhaken in der Ideen-Karte mit einem Klick:** jede offene Idee trägt neben dem
⋯-Knopf einen Haken (Hover-Reveal, auf Touch immer sichtbar), der die Stufe über
`setIdeeStatus(idee, 'erledigt')` setzt — derselbe Schreibpfad wie der Menüeintrag.
Die Stufe steht sofort (optimistisch); gesperrt ist nur die Idee mit laufendem
Request (`statusPendingIds`), nicht die Karte. Scheitert das Speichern, kehrt die
Idee in ihre alte Stufe zurück und die Karte zeigt den Fehler.
**Why:** die Karte dient auf Prod als Szenenplan, abgehakt wird in Schüben (bis 15
Ideen in zwei Minuten), und ⋯ → «Erledigt» kostete dafür jedes Mal zwei Klicks.

**Stufen-Plakette in der Ideen-Karte nur, wo sie etwas unterscheidet:** die Liste
teilt in «offen» und «abgeschlossen», also steht die Plakette nur bei den
zuschaltbaren Stufen — «In Arbeit» oben, «Verworfen» unten (`ideeStatusBadgeShown`
in [ideen-shared.js](../public/js/book/ideen-shared.js)). Das Board zeigt die
Stufe über Spalte bzw. Bahn und ist davon nicht berührt.

Geteilt: die Stufen-SSoT ([ideen-shared.js](../public/js/book/ideen-shared.js) /
[lib/ideen-status.js](../lib/ideen-status.js)), die Verknüpfungs-Methoden
([ideen-links.js](../public/js/book/ideen-links.js)), das Chip-Markup
([ideen-link-chips.html](../public/partials/ideen-link-chips.html)) und das
**Picker-Popover** (Komponente, [DESIGN.md](../DESIGN.md#picker-popover-picker-popover)):
jeder Picker, der an einer einzelnen Idee etwas wählt —
Verknüpfen (beide Karten), Verschieben (beide Karten), Zuordnen (Board) —, geht
als am Trigger verankertes Popover auf, mit der Idee im Kopf. Kein Inline-Panel
über der Liste: bei einer Idee weit unten stünde es ausserhalb des Sichtfelds.
Offen ist höchstens ein Picker; Esc, Klick daneben und Resize schliessen.

**User-privat.** `ideen.user_email` ist Sichtbarkeits-Scope, nicht Attribution —
auf einem geteilten Buch sieht jeder sein eigenes Brett. Das ist der Unterschied
zu `research_items`, die buchweit geteilt sind, und er wird an genau einer Stelle
durchgesetzt: **jede** Lesung in [db/ideen.js](../db/ideen.js) trägt `user_email`.

---

## 1 · Die Stufen-Achse

`ideen.status`: **offen → in_arbeit → erledigt**, daneben **verworfen**.
SSoT [lib/ideen-status.js](../lib/ideen-status.js), Frontend-Spiegel
[ideen-shared.js](../public/js/book/ideen-shared.js), Drift gegated in
[tests/unit/ideen-status.test.mjs](../tests/unit/ideen-status.test.mjs).

**Eine Spalte, ein CHECK.** Es gibt kein `erledigt`-Flag daneben: zwei Wahrheiten
über dieselbe Frage lösen sich nicht auf (`erledigt = 1` neben
`status = 'verworfen'`), und der nächste Schreibpfad setzt garantiert nur eine
von beiden. `status_at` hält fest, wann die Stufe zuletzt wechselte — ein
Content-Update bewegt ihn nicht.

**„Offen" heisst `offen` ODER `in_arbeit`** — SQL-Fragment `openStatusSql(alias)`,
damit die Zählpfade nicht jeder für sich eine `IN`-Liste schreiben. Daran hängen
drei Dinge, und in allen dreien ist `verworfen` **nicht** offen:

* die Seitenbaum-Plakette und `GET /ideen/counts`,
* der Ideen-Block im **Abschnitts-Chat** ([jobs/shared/queries.js](../routes/jobs/shared/queries.js)#`getOpenIdeen`),
* das Buch-Chat-Werkzeug `list_ideen` (`offen_only`).

**Why beim Chat:** eine verworfene Idee als Absicht des Autors vorzulegen ist die
schlechtere Halluzinationsquelle von beiden — das Modell schlägt dann genau das
vor, wogegen er sich entschieden hat. Darum nennt die Werkzeug-Beschreibung die
Stufe ausdrücklich.

**`verworfen` ist eine Stufe, kein Löschen** (dieselbe Regel wie bei
`research_items.status`). Eine gelöschte Idee verschweigt, dass man sie hatte und
gegen sie entschieden hat; genau das will man beim nächsten Durchgang nicht noch
einmal denken müssen. Der Board-Filter blendet sie aus, statt sie aus der Welt zu
nehmen — und sagt dabei, wie viele er ausblendet.

**Ein unbekannter Wert zählt als `offen`**, nicht als Fehler (`normalizeIdeeStatus`
/ `ideeStatus`): eine Zeile mit kaputtem Status ist eine ungeklärte Pendenz, keine
erledigte, und sie darf nicht aus dem Board fallen. Gleiche Regel wie `itemStatus`
im Recherche-Board.

**Ein Status-Key ist eine Persistenz-Konstante** (Spaltenwert + CHECK + i18n-Key
`ideen.status.<key>`): ergänzen ja, umbenennen nein.

**Abgeschlossen wandert nicht mehr.** Der Move (Idee auf eine andere Seite bzw.
ein anderes Kapitel) ist nur offen/in Arbeit erlaubt (`400 IDEE_CLOSED`): eine
abgeschlossene Idee ist die Spur einer Entscheidung an **dieser** Stelle;
anderswo hingehängt wäre sie eine Aussage über eine Stelle, an der sie nie stand.
Geprüft werden alte **und** im selben PATCH gesetzte Stufe — zuordnen und zugleich
abschliessen lehnt der Server ab, nicht erst das Board.
Die **Ankerart ist frei**: eine offene Idee zieht von Abschnitt zu Abschnitt, von
Kapitel zu Kapitel und quer — eine Kapitel-Pendenz in den Abschnitt, in dem sie
sich einlöst, und umgekehrt. Der PATCH trägt `page_id` **oder** `chapter_id`; die
Route leert den anderen Anker im selben UPDATE (`updateIdee` nimmt `null`), damit
der CHECK nie zwei Anker sieht. Die Offline-Queue hält dieselbe Regel: ein
zusammengeführter Umzug trägt nur den letzten Anker (`_withFields` in
[ideen-queue.js](../public/js/repo/ideen-queue.js)). Der Picker auf der
Ideen-Karte (`ideenMovePickerOptions` in [app.js](../public/js/app.js)) bietet
darum alle Kapitel und Abschnitte des Buches an, je Kapitel eine Gruppe mit dem
Kapitelpfad als Kopf — erst das Kapitel selbst («ganzes Kapitel»), dann seine
Abschnitte. Ein Einabschnitts-Kapitel steht dort nur **einmal** (Kapitelname,
Ziel `page:<id>`, in der Gruppe seines Elternkapitels, oben unter «Kapitel») —
dieselbe Regel wie die Bahnen des Boards. **Zurück ins Buch** geht nur im Board (Picker-Eintrag «Ganzes Buch»
oder Drag in die Buch-Bahn, sofern sie belegt ist): der PATCH trägt dann `page_id` **und** `chapter_id`,
beide `null` — jede andere Kombination beider Felder bleibt `400 INVALID_SCOPE`.
Die Ideen-Karte bietet das Ziel nicht an, weil sie an genau den Anker gebunden ist,
den die Idee dabei verliesse.

### Stufen pro Buch

Nicht jedes Buch braucht vier Stufen. `book_settings.ideen_stages` hält die
**aktiven** Stufen als Komma-Text in kanonischer Reihenfolge; **`offen` und
`erledigt` sind immer aktiv** (ohne Anfang keine Pendenz, ohne Ende kein Abhaken),
`in_arbeit` und `verworfen` schaltet das Buch zu. `NULL` heisst „nie eingestellt"
und liest sich als alle vier: ein bestehendes Buch sieht sein Board unverändert.
Normalisiert wird an **einer** Stelle, `normalizeIdeeStages` in
[lib/ideen-status.js](../lib/ideen-status.js) (Spiegel in
[ideen-shared.js](../public/js/book/ideen-shared.js), gegated in
[tests/unit/ideen-stages.test.mjs](../tests/unit/ideen-stages.test.mjs)).

**Buchweit, nicht user-privat.** Die Ideen gehören dem User, die Stufen dem Buch:
schaltet ein Editor `verworfen` ab, gilt das auch für das Brett seiner
Mitarbeiter. Darum sagt es der Hinweis unter den Schaltern.

**Abschalten heisst „nicht mehr anbieten", nicht „ausblenden".** Eine Idee, die
schon in einer abgeschalteten Stufe steht, behält ihren Status — die Einstellung
schreibt keine einzige Idee um. Daraus folgt:

* das Board zeigt die Spalte weiter, solange sie Ideen trägt (`boardColumns` in
  [ideen-board/model.js](../public/js/book/ideen-board/model.js)), gestrichelt
  markiert; sie geht, wenn sie leer ist — sonst verschwände eine Pendenz still,
  sobald ihr Buch die Stufe abschaltet;
* Drag, das Aktionsmenü des Boards und das Menü der Ideen-Karte bieten nur **aktive** Ziele
  an; herausziehen geht immer;
* der Server lehnt einen **Wechsel** in eine abgeschaltete Stufe ab
  (`400 IDEE_STATUS_INACTIVE`); derselbe Status noch einmal ist kein Wechsel,
  damit ein PATCH, der ihn mitschickt, nicht scheitert.

Eingestellt wird in den **Bucheinstellungen**, Reiter «Status & Ziele»
([book-settings/ideen-stages.js](../public/js/book/book-settings/ideen-stages.js),
eigener Schreibpfad `PUT /ideen/stages`), nicht im Menü **Ansicht** des Boards:
dort steht nur, was der eigene Blick ist (Erledigte/Verworfene einblenden; fehlen,
solange es keine gibt), und eine Änderung für alle im Buch wäre dort eine
Überraschung. Die Einstellung reist im Bundle mit
(`SETTINGS_KEYS` in [lib/book-bundle.js](../lib/book-bundle.js)) — `.swbook` und
Fassungs-Restore.

---

## 2 · Das Board

Ein Raster: **Zeilen sind die Anker im Buch** (Bahnen — Kapitel bzw. Seite),
**Spalten die Stufen**. Pure Rechnung in
[ideen-board/model.js](../public/js/book/ideen-board/model.js), gegated in
[tests/unit/ideen-board.test.mjs](../tests/unit/ideen-board.test.mjs).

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
(`LANE_BOOK`, [ideen-shared.js](../public/js/book/ideen-shared.js)) für Ideen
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
nach derselben Regel an den Abschnitt ([chats.md](chats.md#ideen-vorschläge-abschnitts--buch--recherche--und-plot-chat)).
**Why:** wer pro Kapitel nur einen Abschnitt schreibt, legt Pendenzen mal am
Kapitel, mal am Abschnitt ab — zwei Zeilen für einen Ort zerstreuen sie.
Die Regel steht im Frontend einmal: `soleChapterPages`/`ideenPlace` in
[ideen-shared.js](../public/js/book/ideen-shared.js) (Board-Bahnen und
Ideen-Karte), im Server [lib/idee-anchor.js](../lib/idee-anchor.js)#`canonicalIdeeAnchor` —
den auch `POST /ideen` und der Umzug per `PATCH /ideen/:id` anwenden: ein
Kapitel-Anker eines Einabschnitts-Kapitels wird dort zum Abschnitt, egal über
welchen Weg (auch ein älterer, noch gespeicherter Chat-Vorschlag am Kapitel).

**Auch die Ideen-Karte führt den Ort, nicht den Anker.** Neben dem Editor wie neben
der Kapitelbewertung lädt sie bei einem Einabschnitts-Kapitel die Ideen von
Abschnitt **und** Kapitel in eine Liste ([book/ideen.js](../public/js/book/ideen.js)),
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

**Anlegen im Board** ([ideen-board/add.js](../public/js/book/ideen-board/add.js)).
Das Board ist der Ort, an dem eine Gliederung entsteht:

* **«Kapitel anlegen»** legt über den Weg des Seitenbaums an (`createChapter` in
  [tree/load.js](../public/js/book/tree/load.js): Buchende, bei Büchern aus
  Einabschnitts-Kapiteln samt erstem Abschnitt), aber mit
  `openFirstSection: false` — der Abschnitt öffnet sich **nicht** zum Schreiben,
  wer hier gliedert, gliedert weiter. Danach ist das Kapitel im Anlegen-Feld
  vorgewählt, seine Bahn ins Bild gescrollt und der Fokus im Textfeld. Kein
  eigener Anlege-Weg daneben. Der Knopf steht zweimal: in der Anlegen-Zeile und
  unter dem Brett (Raster und Liste), wo das neue Kapitel erscheint.
* **Eine Idee je Zeile.** Das Textfeld ist mehrzeilig (Enter legt an,
  Umschalt+Enter bricht um). Mehrere Zeilen werden nach Rückfrage zu je einer
  Idee (`splitIdeenLines` in [ideen-shared.js](../public/js/book/ideen-shared.js):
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
  `selectPage`, [app-view/page.js](../public/js/app/app-view/page.js)) und lädt
  die Ideen des neuen Abschnitts; Chat und Referenz schliessen weiter, sie tragen
  Zustand der verlassenen Seite. Aus der Leseansicht geht sie dabei **nicht** kurz
  zu und wieder auf (sonst Flackern, doppeltes Laden und ein Fokus-Griff ohne
  Serie). Was am alten Abschnitt hing, fällt weg (`_resetPlaceState`: Liste,
  Bearbeiten, Popover, Prüf-Ergebnis); ein noch nicht abgeschickter Text im
  Anlegen-Feld bleibt und wird dort angelegt, wo Enter fällt. Eine Idee, deren
  Speichern erst nach dem Wechsel antwortet, landet nur am alten Ort. Wurde in der Karte schon angelegt, steht der
  Cursor danach wieder im Feld (`_refocusAfterPlaceChange` in
  [book/ideen.js](../public/js/book/ideen.js)) — ausser ein anderes Eingabefeld
  (Editor) hat ihn.

Gegated: [tests/e2e-app/ideen-serie.spec.js](../tests/e2e-app/ideen-serie.spec.js), [tests/e2e-app/ideen-leiste.spec.js](../tests/e2e-app/ideen-leiste.spec.js) (Wechsel ohne Zu-und-Auf, Entwurf bleibt, Rennen beim Anlegen, Bearbeiten abgeschlossener Ideen, Live-Abgleich).

**Hinweis in der Ideen-Karte.** Legt jemand in einer Sitzung an drei
verschiedenen Orten eines Buchs Ideen an (`_noteBoardHintPlace` in
[book/ideen.js](../public/js/book/ideen.js), über Seitenwechsel hinweg), zeigt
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
([cards/ideen-board-card.js](../public/js/cards/ideen-board-card.js),
[filter-persist.js](../public/js/filter-persist.js)) — ein eigener Scope wäre ein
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
[model.js](../public/js/book/ideen-board/model.js)) — wer „Bahnhof" sucht, meint die
Ideen im Abschnitt „Am Bahnhof" ebenso wie die mit dem Wort im Text. Gefaltet wird
wie in der Seitenbaum-Suche (`searchFold` in [tree/search.js](../public/js/book/tree/search.js)):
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
(`_reanchorIdee` in [move.js](../public/js/book/ideen-board/move.js),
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
  Seitenbaum führt jeden Anker. Sortable kennt den Baum nicht (der Drop dort ist ein
  Spill), darum merkt [tree-drop.js](../public/js/book/ideen-board/tree-drop.js)
  während des Zugs den Baumeintrag unter dem Zeiger und markiert ihn
  (`.tree-drop-target`). Die Stufe bleibt.

**Die Reihenfolge der Karten wählt jede Spalte für sich**
([board-column-sort.js](../public/js/cards/board-column-sort.js), geteilt mit dem Recherche-Status-Board).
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
[ideen-shared.js](../public/js/book/ideen-shared.js)).
Die ursprüngliche Position hat keine Richtung; der Reset-Knopf erscheint nur,
solange die Spalte sortiert ist.
Der tastaturerreichbare Weg ist das Aktionsmenü der Karte (Tab auf ⋯, Enter) —
**derselbe Schreibpfad** (`setIdeeStatus`), drei Oberflächen (Board-Drag,
Aktionsmenü des Boards, Menü der Ideen-Karte). Die Karte selbst trägt keine
Stufen-Knöpfe und keine Einzel-Icons: auf einem dichten Board flackerten sie beim
Überfahren und nahmen in der schmalen Spalte dem Text die erste Zeile.

**Bearbeiten und Aktionsmenü.** Der Notiztext einer Karte (Raster) bzw. Zeile
(Liste) ist ein Knopf, der den Inline-Edit öffnet ([inline-edit.js](../public/js/book/ideen-board/inline-edit.js):
`$editKeys`, Enter/Cmd+S speichern, Esc verwirft, Klick daneben speichert) — in
Raster und Liste derselbe Vertrag. Jede Karte und jede Listenzeile hat dazu das
Aktionsmenü ([ideen-board-menu.html](../public/partials/ideen-board-menu.html),
[ideen-board/menu.js](../public/js/book/ideen-board/menu.js), Mechanik
`action-menu.js`): ⋯-Knopf, Rechtsklick und Long-Press, eine teleportierte
Instanz, Ziel `board:<id>` bzw. `list:<id>`. Reihenfolge: Bearbeiten, Stufen
(Gruppe mit Häkchen an der aktuellen), Verschieben/Zuordnen (nur offen), Verknüpfen, Löschen. Auf der Rasterkarte ist
⋯ die einzige Aktion (Hover-Reveal, rechts in der Textzeile). Löschen ist eine Definition für Board und
Ideen-Karte ([ideen-methods-shared.js](../public/js/book/ideen-methods-shared.js)#`deleteIdee`,
Hooks `_afterIdeenRemoved`/`_ideenErrorKey`).

**Rückgängig.** Cmd/Ctrl+Z bzw. Cmd/Ctrl+Shift+Z (und die zwei Knöpfe im
Kartenkopf), höchstens zehn Schritte — Kern [cards/board-history.js](../public/js/cards/board-history.js),
Records [ideen-board/history.js](../public/js/book/ideen-board/history.js).
Aufgezeichnet werden Anlegen (auch eine eingefügte Liste als **ein** Schritt;
Undo löscht, kein Redo), Text, Stufe, Ort (Picker, Drag, Inhaltsverzeichnis),
Reihenfolge in der Zelle, Verknüpfen/Lösen und Löschen (Snapshot: Undo legt die
Idee neu an — Text, Ort, Verknüpfungen und über `restore` im `POST /ideen` auch
Anlegedatum, Stufe samt Zeitpunkt und Rang in der Zelle, geprüft in
[lib/restore-fields.js](../lib/restore-fields.js) (ISO, nicht in der Zukunft,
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
([ideen-board-list.html](../public/partials/ideen-board-list.html),
[ideen-board/list.js](../public/js/book/ideen-board/list.js)) zeigt denselben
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
[ideen-board.css](../public/css/entities/ideen-board.css)). Hinge die Breite am
Inhalt, spränge das Raster um, sobald man eine Karte in eine leere Stufe zieht,
und die Bahnen darunter verrutschten. Zieht man eine Karte in eine andere
Spalte, behält ihr Platzhalter die
Höhe der Karte ([sortable-dnd.js](../public/js/sortable-dnd.js)#`startBoardDrag`,
geteilt mit Plot-Werkstatt und Recherche-Status) — sonst bräche er in einer
schmaleren Zielspalte auf viele Zeilen um und die Bahn schösse mitten im Drag hoch.
Gegated: [tests/e2e-app/ideen-board-drag-height.spec.js](../tests/e2e-app/ideen-board-drag-height.spec.js).
Gegated: [tests/e2e-app/ideen-board-viele.spec.js](../tests/e2e-app/ideen-board-viele.spec.js).

**Vollbild:** Knopf im Kartenkopf schaltet die ganze Karte ins Native-Vollbild
(`.fullscreen-shell`, [fullscreen.js](../public/js/fullscreen.js), wie Plot und
Recherche). Das Raster braucht dafür keine eigene Regel — die Spaltenbreite hängt
am Container `.ideen-board-wrap`, nicht am Viewport. Was sonst unter `<body>`
hängt, läge im Vollbild hinter dem `::backdrop` und wird darum zur Anzeigezeit
umgehängt: der Drag-Ghost (`onStart`) und die Picker-Popover
(`mountInTopLayer` in `_openPickerPopover`). Der Drop aufs Inhaltsverzeichnis entfällt
im Vollbild — der Baum ist dann nicht zu sehen; „Zuordnen" auf der Karte bleibt.

---

## 3 · Verknüpfungen (beidseitig)

`idea_links` — Brücke von einer Idee zu einem **Recherche-Fundstück**, einem
**Plot-Beat**, einem **Handlungsstrang** (`thread`), einem **Motiv** oder einer
**Werkstatt-Figur** (`draft`). SSoT der Ziel-Arten: `IDEA_LINK_KINDS` in
[lib/ideen-status.js](../lib/ideen-status.js) (Frontend-Spiegel in
[ideen-shared.js](../public/js/book/ideen-shared.js), Drift + DB-CHECK gegated in
[tests/unit/ideen-status.test.mjs](../tests/unit/ideen-status.test.mjs)). Form ist der Zwilling von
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
[db/ideen.js](../db/ideen.js)#`addIdeaLink` (sie muss die Ziel-Tabelle kennen und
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
([ideen-backlinks.js](../public/js/book/ideen-backlinks.js) +
[ideen-backlinks.html](../public/partials/ideen-backlinks.html)).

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

**`.swbook` trägt die Kanten NICHT mit** ([db/book-migration-data.js](../db/book-migration-data.js)):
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
  erledigte fallen raus. Daten: [lib/idea-context.js](../lib/idea-context.js)#`ideaNotesByTarget`,
  Textform (SSoT): [prompts/plot/lines.js](../public/js/prompts/plot/lines.js)#`_ideenMarker`
  (Facade `ideenMarker`, auch vom Plot-Chat über `getPrompts`).
- **Kapitelbewertung** — die offenen Ideen des Kapitels und seiner Seiten als
  eigener Block („wiederhole sie nicht als Empfehlung, bestätigen/präzisieren
  ist erlaubt, kein Einfluss auf die Note"), `loadChapterIdeenContext`
  ([review-context.js](../routes/jobs/review-context.js)). Steht in der
  `optionsSig` nur, wenn vorhanden; der Kapitel-Cache ist pro User.
- **Buch-Chat** — `list_ideen` liefert pro Idee `verknuepft` (Ziele aus `idea_links`).
- **Ideen-Chat** — eigene Karte neben dem Board (Split wie Recherche | Recherche-Chat): prüft offene Pendenzen gegen den Text (Beleg-Pflicht für «erledigt»), sucht Buch-Ideen einen Ort, führt Dubletten zusammen. Schreibt nicht, jeder Vorschlag läuft beim Übernehmen über die Routen unten. Details: [ideen-chat.md](ideen-chat.md).
- **Buchübersicht** — Kachel „Ideen" ([book-overview/ideen.js](../public/js/book-overview/ideen.js)):
  offene Pendenzen, Verteilung auf die Stufen, Buch-Ideen ohne Ort, offene mit
  Verknüpfung. Quelle `GET /ideen/board`; Viewer (403) sehen sie nicht.
  Ab `IDEEN_CHECK_MIN` offenen Ideen mit Ort schlägt die Kachel „Nächste Schritte"
  ([book-overview/next-steps.js](../public/js/book-overview/next-steps.js)) den
  Erledigt-Check vor.
- **Bucheditor** — Zähler der offenen Ideen an Kapitel- und Seitenkopf (aus dem
  Badges-Store, derselbe Sprung wie im Seitenbaum).

### Ohne Verbindung

Ideen-Karte und Board schreiben über [repo/ideen-queue.js](../public/js/repo/ideen-queue.js)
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
(Menüpunkt aus, `isPendingIdee` in [ideen-links.js](../public/js/book/ideen-links.js)).

Jedes Anlegen trägt schon beim ersten Versuch einen `Idempotency-Key`: auch ein
angekommener Write mit verlorener Antwort sieht wie „nicht zugestellt" aus, und das
Nachspielen bekommt dann die erste Antwort statt einer zweiten Idee
([lib/idempotency.js](../lib/idempotency.js)).

Die Reconnect-Outbox ([app/app-outbox.js](../public/js/app/app-outbox.js)) spielt
die Warteschlange **nach** der Struktur-Warteschlange und **vor** den Entwürfen ab.
Eine Idee an einem offline angelegten Abschnitt (Anlegen oder Verschieben) wartet,
bis dessen Anlegen abgespielt ist, und bekommt dann seine echte ID
(`structure-queue.js#resolveTempId`, auch in einem späteren Durchgang) — nie geht
eine negative ID an den Server. Die Ideen-Karte eines solchen Abschnitts zeigt bis
dahin nur die vorgemerkten Ideen. 401 hält das Abspielen an (nach dem Login geht es
weiter). Abgewiesenes Anlegen (Anker inzwischen gelöscht) wird einmal als Buch-Idee
wiederholt; scheitert auch das (z.B. kein Recht mehr), bleibt der Text als `stuck`
liegen und erscheint im Dialog «Nicht gespeichert» ([app/app-offline-rescue.js](../public/js/app/app-offline-rescue.js))
zum Kopieren, erneut Versuchen oder ausdrücklichen Verwerfen: **ein Einfall geht
nie still verloren**. Eine zusammengelegte Änderung, die der Server ablehnt, geht
Feld für Feld (Text, Stufe, Ort) noch einmal — fällt nur, was er wirklich ablehnt,
und wird gemeldet. Ein erfolgreicher Online-Write nimmt einer älteren vorgemerkten
Änderung derselben Idee die überholten Felder weg. Danach laden beide Karten neu
(`EVT.IDEEN_QUEUE_CHANGED`, `flushed`).
Gelesen wird offline über den Service Worker ([caching.md](caching.md), Werkstatt-Daten);
`overlayPendingIdeen` legt die vorgemerkten Writes über die gecachte Liste.
Gegated durch [tests/unit/ideen-queue.test.mjs](../tests/unit/ideen-queue.test.mjs).

## 3a · Zusammenführen

Dubletten (zwei oder mehr Ideen, ein Gedanke) gehen in **einer** auf:
`POST /ideen/:id/merge { source_ids, content? }` ([db/ideen.js](../db/ideen.js)#`mergeIdeen`,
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
  ([ideen-board/list.js](../public/js/book/ideen-board/list.js)#`bulkMerge`). Ziel
  ist eine offene Idee, sonst die älteste (`mergeTargetOf`); der gemeinsame Text
  (jede Fassung einmal, `mergedContentOf`) wird in der Rückfrage bestätigt oder
  gekürzt. Nur online — die Offline-Warteschlange kennt nur Einzel-Schreibwege.
  Schon vor der Rückfrage abgewiesen: eine noch nicht synchronisierte Idee
  (temporäre Id, `ideenBoard.bulk.mergePending`) und mehr als
  `IDEE_MERGE_MAX_SOURCES` Quellen (= `MAX_MERGE` der Route, gegated).
* **Ideen-Chat:** Vorschlag `idee_merge`, einzeln übernommen ([ideen-chat.md](ideen-chat.md)).

## 3b · Erledigt-Check nach dem Speichern

Nach einer grösseren Änderung an einem Abschnitt prüft ein KI-Job die offenen
Pendenzen, die **direkt an diesem Abschnitt** hängen, gegen seinen neuen Text
([routes/jobs/ideen-auto-check.js](../routes/jobs/ideen-auto-check.js), Prompt
[prompts/ideen-auto-check.js](../public/js/prompts/ideen-auto-check.js)).

* **Auslöser** ist ein Text-Write über `PUT /content/pages/:id` (auch der
  gemergte Konflikt-Write) — der Speicherweg aller drei Editoren und der nativen
  Clients; kein Editor-Code ist beteiligt. Ein PUT ohne `html` (Umbenennen,
  Verschieben) zählt nicht. `noteIdeenPageSave` entprellt je (Abschnitt, User) um
  `DEBOUNCE_MS` (15 min) und tut nichts, wenn der Schalter aus ist, keine
  offene Abschnitts-Idee existiert oder für den User kein KI-Zugang eingerichtet
  ist (`aiConfigured`, [lib/ai/availability.js](../lib/ai/availability.js): Claude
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
  Ideen-Karte und auf der Board-Karte ([ideen-check-hint.html](../public/partials/ideen-check-hint.html)):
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
[ideen-board/list.js](../public/js/book/ideen-board/list.js)):

* **liegengeblieben:** vor mehr als `IDEE_STALE_DAYS` (60) Tagen angelegt, also
  dieselbe Regel wie die eingefärbte Altersangabe auf Karte und Listenzeile;
* **Abschnitt seither umgeschrieben:** der Abschnitt der Idee hat sich seit sie
  dort hängt stark verändert ([lib/ideen-rewritten.js](../lib/ideen-rewritten.js)).
  Der Zeitpunkt ist `ideen.anchored_at`: gesetzt beim Anlegen und bei jedem
  Ortswechsel (Ideen von vor der Spalte tragen ihr Anlegedatum). Ab `created_at`
  gemessen, gälte eine später zugeordnete Idee sofort als veraltet, weil sich der
  Abschnitt vor ihrer Zuordnung geändert hatte. Verglichen wird der Stand zu diesem
  Zeitpunkt mit dem aktuellen Text — die jüngste Revision bis dahin, ohne eine
  solche die älteste danach (`bodyAt` in [db/page-revisions.js](../db/page-revisions.js)).
  Gemessen wird mit dem Wortvergleich des Auto-Checks
  ([lib/word-diff.js](../lib/word-diff.js)). «Stark» heisst: mindestens 40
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
ob der Tag existiert, prüft `isValidIsoDay` ([utils/iso-day.js](../public/js/utils/iso-day.js),
Server-Fassade [lib/iso-day.js](../lib/iso-day.js)) → sonst `400 INVALID_DUE_DATE`.

**Zustand** an einem Ort, `ideeDueState` in [ideen-shared.js](../public/js/book/ideen-shared.js):
`overdue` (offen, Tag vor heute), `today`, `due`. Eine **abgeschlossene** Idee ist
nie überfällig — ihr Termin ist Geschichte. Beschriftung `ideeDueLabel` in
[ideen-methods-shared.js](../public/js/book/ideen-methods-shared.js) für Board
und Ideen-Karte; Optik `.idee-due` / `--today` (warm) / `--overdue` (rot) in
[ideen.css](../public/css/entities/ideen.css).

**Gesetzt wird nur im Board:** Aktionsmenü «Fälligkeit setzen …» bzw. Klick auf
die Plakette öffnet ein Picker-Popover ([ideen-board-due.html](../public/partials/ideen-board-due.html),
[ideen-board/due.js](../public/js/book/ideen-board/due.js)) mit Datumsfeld,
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
  steht einmal in [ideen-board/filters.js](../public/js/book/ideen-board/filters.js)#`_filterArgs`.
* **Zusammenführen:** ein Ziel ohne Termin übernimmt den frühesten der Quellen,
  ein eigener bleibt.
* **Chats** lesen den Termin nur: `list_ideen` liefert `due_date`, wenn gesetzt;
  der Vorspann des Ideen-Chats nennt «fällig …» an offenen Ideen, verstrichen mit
  «ÜBERFÄLLIG». Kein Chat setzt ihn.
* **`.swbook`** nimmt ihn mit; ein kaputter Tag kommt als «ohne Termin» an.
  Im Client-Vertrag seit api 15 (`Idee.due_date`, `POST`/`PATCH` lesen das Feld).

Gegated: [tests/unit/ideen-due-date.test.js](../tests/unit/ideen-due-date.test.js),
Vertragsfälle `idee-due-*` / `idee-create-due*`.

## 3e · Aus Chats, nicht festgehalten

Zugeklappter Bereich über dem Raster ([ideen-board-chat-proposals.html](../public/partials/ideen-board-chat-proposals.html), [chat-proposals.js](../public/js/book/ideen-board/chat-proposals.js)): neue Ideen (`idee_create`), die einer der fünf Chats vorgeschlagen hat und die weder festgehalten noch verworfen sind. Nur mit Schreibrecht, nur die eigenen Gespräche. **Why:** ein Vorschlag lebt sonst nur an seiner Antwort; ist das Gespräch weitergelaufen, findet ihn niemand wieder.

- **Zeitfenster:** gezeigt und gezählt werden die letzten 30 Tage, ältere über den Knopf darunter. Vieles Ältere ist im Text längst gelöst, und das weiss die App nicht — eine Gesamtzahl sähe nach Pendenzen aus, die keine sind.
- **Jeder Gedanke einmal** ([lib/open-idee-proposals.js](../lib/open-idee-proposals.js)): ein Vorschlag entfällt, wenn mindestens 80 % seiner Wörter **und** alle seine Zahlen in einem späteren Vorschlag, einem festgehaltenen oder einer vorhandenen Idee stehen. Gerichtet: der ausführlichere Vorschlag bleibt neben der knappen Idee stehen. Wer einen Vorschlag verwirft, verwirft damit auch dessen frühere Wiederholungen.
- **Nicht dabei:** Änderungen an bestehenden Ideen (`idee_update`) und Ideen aus Widersprüchen der Logik-Prüfung (`aus_befund`).
- **Festhalten und Verwerfen** laufen über dieselben Methoden wie an der Antwort (`makeChatIdeeProposalMethods`), samt Herkunft und Sperre gegen Dubletten. Gibt es Abschnitt oder Kapitel nicht mehr, hängt die Idee am Buch.
- **«Gespräch öffnen»** springt zur Antwort ([chat-jump.js](../public/js/chat/chat-jump.js), [chats.md](chats.md#sprung-zu-einer-antwort)).

Tests: [ideen-board-chat-proposals.test.mjs](../tests/unit/ideen-board-chat-proposals.test.mjs), [ideen-chat-routes.test.js](../tests/integration/ideen-chat-routes.test.js), [ideen-from-chats.spec.js](../tests/e2e-app/ideen-from-chats.spec.js).

## 3f · Textstelle

Wer im Notebook-Editor Text markiert und daraus eine Idee anlegt, hängt sie an genau
diese Stelle. Ohne Markierung hängt sie wie bisher nur am Abschnitt.

* **Modell:** `ideen.passage_quote` (Wortlaut, auf ganze Wörter erweitert, höchstens
  600 Zeichen), `passage_bid` (Block-ID) und `passage_start` (ungefähre Position im
  Block); in der API ein Objekt `passage: { quote, bid, start }` oder `null`
  ([lib/idee-passage.js](../lib/idee-passage.js)). Eine Stelle gibt es nur mit
  Abschnitts-Anker; eine unbrauchbare verhindert nie das Anlegen. **Der
  Abschnittstext trägt keine Marke.** **Why:** sonst wäre jede Idee eine Textänderung
  mit Revision, Konflikt und Exportspur.
* **Erfassen:** die Stelle zählt nur, solange ihr Zitat noch im Entwurf steht
  ([ideen.js](../public/js/book/ideen.js)#`_passageOfDraft`). Wer es löscht, legt eine
  Idee zum ganzen Abschnitt an.
* **Auffinden** ([idee-passage.js](../public/js/book/idee-passage.js)): über die Wörter,
  Satz- und Anführungszeichen zählen nicht; zuerst im gemerkten Block, dort der
  nächste Treffer zur gemerkten Position. Ausserhalb des Blocks nur bei genügend
  langem Wortlaut, ein einzelnes Wort träfe sonst irgendeine andere Stelle.
* **Marke im Text** ([idee-marks-card.js](../public/js/cards/idee-marks-card.js)):
  gepunktete Linie über die CSS Custom Highlight API, für offene Ideen, in Lese- und
  Bearbeiten-Ansicht des Notebook-Editors. Nicht im Focus-Editor, nicht im Bucheditor.
* **Klick auf die Marke:** in der Leseansicht öffnet er die Idee. Im Bearbeiten-Modus
  setzt er den Cursor; bei offener Ideen-Leiste leuchtet die Idee dazu auf,
  ⌘/Strg+Klick öffnet sie. Verweise, Haken und Figurennamen behalten ihren Klick.
* **Zurück zur Stelle** ([ideen-passage.html](../public/partials/ideen-passage.html)):
  «Zur Stelle im Text» an der Idee. Steht der Wortlaut nicht mehr im Abschnitt, heisst
  es dort «Stelle geändert» (`lostIdeePassageIds`); die Idee bleibt am Abschnitt, die
  Stelle bleibt gespeichert und gilt wieder, sobald der Wortlaut zurück ist.
* **Folgen anderer Aktionen:** der Umzug an einen anderen Abschnitt löst die Stelle,
  Rückgängig bringt sie zurück. Beim Zusammenführen erbt die Zielidee ohne Stelle die
  der ältesten Quelle am selben Abschnitt. Beim Teilen eines Abschnitts zieht die Idee
  mit, wenn ihre Stelle nur noch im hinteren Teil steht. Offline gilt dasselbe
  ([ideen-queue.js](../public/js/repo/ideen-queue.js)).

Gegated: [ideen-passage.test.mjs](../tests/unit/ideen-passage.test.mjs),
[ideen-leiste.spec.js](../tests/e2e-app/ideen-leiste.spec.js).

## 4 · Routen

| Route | Zweck |
|---|---|
| `GET /ideen?page_id=` / `?chapter_id=` | Ideen eines Ankers (offen zuerst) |
| `GET /ideen/counts?book_id=&kind=` | Map Anker → Zahl **offener** Ideen (Seitenbaum-Plakette) |
| `GET /ideen/board?book_id=` | alle Ideen des Buchs + aktive Stufen + `rewritten_ids` (§ 3c) — Datenquelle des Boards |
| `GET /ideen/stages?book_id=` · `PUT /ideen/stages` | aktive Stufen des Buchs lesen / setzen (buchweit) |
| `GET /ideen/link-targets?book_id=` | verknüpfbare Ziele (Recherche / Beat / Motiv) |
| `GET /ideen/links?book_id=&target_kind=` | Gegenrichtung: Map Ziel-ID → Ideen-Anrisse |
| `POST /ideen` | anlegen (XOR `page_id`/`chapter_id`; optional `due_date`, `passage` (§ 3f), `source: { kind, ref? }`, Dublette → vorhandene Idee mit `duplicate: true`) |
| `PATCH /ideen/:id` | `content`, `status`, `due_date` (`null` entfernt), `passage`, Move |
| `PUT /ideen/order` | manuelle Reihenfolge einer Board-Zelle (`ids` → `sort_order` 1..n) |
| `POST /ideen/:id/links` · `DELETE /ideen/:id/links/:linkId` | Kante setzen / lösen |
| `POST /ideen/:id/merge` | Dubletten zusammenführen (§ 3a) |
| `DELETE /ideen/:id/check-hint` | Hinweis des Auto-Erledigt-Checks verwerfen (§ 3b) |
| `GET /ideen/chat-proposals/open?book_id=` | Vorgeschlagene, nicht festgehaltene Ideen (editor, nur Web), § 3e |
| `PATCH /ideen/chat-proposal` | Status eines Ideen-Chat-Vorschlags (übernommen / verworfen / wieder offen), [ideen-chat.md](ideen-chat.md) |
| `DELETE /ideen/:id` | löschen |

Alle ab Rolle `editor` auf dem Buch, alle Ideen-Routen zusätzlich auf den
eigenen `user_email`-Bestand beschränkt (`/stages` nicht — die Stufen gehören dem
Buch). Fehlerformen: `INVALID_SCOPE`, `BOOK_MISMATCH`,
`IDEE_CLOSED`, `INVALID_STATUS`, `IDEE_STATUS_INACTIVE`, `INVALID_DUE_DATE`, `INVALID_LINK_KIND`,
`LINK_TARGET_NOT_FOUND`, `ORDER_REQ`, `ORDER_MISMATCH`, `CONTENT_REQUIRED` / `CONTENT_TOO_LONG` (4000 Zeichen),
`MERGE_SOURCES_REQ`, `MERGE_SELF`, `MERGE_TOO_MANY`, `MERGE_TARGET_CLOSED`.

---

## 5 · Pflicht-Invarianten

1. **Eine Spalte für den Stand.** Kein zweites Ja/Nein neben `status`.
2. **`verworfen` ist nie „offen".** Weder Plakette noch Zähler noch Chat-Kontext.
3. **Verworfen wird nicht gelöscht.** Ausblenden ja, wegräumen nein.
4. **Jede Lesung trägt `user_email`** — besonders die Rückwärts-Lesung.
5. **Ein Ziel bleibt im Buch und beim Besitzer** (`addIdeaLink` prüft Buch und, bei
   privaten Katalogen, `user_email` — der FK reicht nicht).
6. **Keine Idee verschwindet still** — aus dem Board (Sammelbahn, ausgewiesene
   Ausblend-Zahl, `+n` je eingeklappter Zelle) und aus der DB (Löschen eines
   Abschnitts/Kapitels macht ihre Ideen zu Buch-Ideen).
7. **Die Bahnen-Reihenfolge kommt aus dem Baum**, nie aus einer zweiten Sortierung.
8. **Spalten-Zähler messen den Gesamtbestand**, nicht die gefilterte Sicht.
9. **Ein Drag setzt den Status, nie die Bahn** — einzige Ausnahme ist die offene
   Buch-Idee, deren Drag in eine Kapitel-/Abschnitts-Bahn oder aufs
   Inhaltsverzeichnis sie zuordnet. Eine verankerte Idee wechselt nie per Drag
   die Zeile — sie zieht nur über „Verschieben" um.
10. **Klappen ist Ansicht, kein Filter** — es bewegt weder `visible` noch
    `hiddenByFilter`, und ein zugeklapptes Kapitel behält seine Zeile (sonst wäre
    der Griff zum Aufklappen mit weg).
11. **Ein Status-Key ist eine Persistenz-Konstante.** Ergänzen ja, umbenennen nein —
    mit Eintrag in beide Locales (`ideen.status.<key>`), sonst rendert eine
    Alt-Zeile ihren rohen Key.
12. **`offen` und `erledigt` sind nie abschaltbar**, und eine abgeschaltete Stufe
    schreibt keine Idee um — ihre Spalte bleibt, solange sie belegt ist.
13. **Der Auto-Erledigt-Check schreibt nie an der Idee** — er legt nur einen
    Hinweis mit verifiziertem Zitat ab; abgehakt wird vom User über den
    gewöhnlichen Stufen-Weg, und jeder Stufenwechsel räumt den Hinweis ab.
    Dasselbe gilt fürs Veraltet-Signal (§ 3c): es filtert und markiert, es schreibt nichts.
14. **Zusammenführen löscht die Quellen, verwirft sie nicht** — ihr Inhalt lebt
    im Ziel weiter; eine offene Pendenz geht nie in einer abgeschlossenen auf.
