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
([chats.md](chats/buch-chat.md#ideen-vorschläge-abschnitts--buch--recherche--und-plot-chat)).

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
geteilt mit der [Lese-Bubble](notebook-editor/toolbar.md#lese-bubble)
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
[chats.md](chats/buch-chat.md#markierten-text-als-idee-festhalten).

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
| Code | [cards/ideen-card.js](../public/js/cards/ideen-card.js), [book/ideen.js](../public/js/book/ideen.js) | [cards/ideen-board-card.js](../public/js/cards/ideen-board-card.js), [book/ideen-board/](../public/js/book/ideen-board) |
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

**Stufe in der Ideen-Karte nur, wo sie etwas unterscheidet**, und dort als Farbpunkt
mit Tooltip, damit die Liste ruhig bleibt: sie teilt in «offen» und
«abgeschlossen», also steht der Punkt nur bei den
zuschaltbaren Stufen — «In Arbeit» oben, «Verworfen» unten (`ideeStatusBadgeShown`
in [ideen-shared.js](../public/js/book/ideen-shared.js)). Das Board zeigt die
Stufe über Spalte bzw. Bahn und ist davon nicht berührt.

Geteilt: die Stufen-SSoT ([ideen-shared.js](../public/js/book/ideen-shared.js) /
[lib/ideen-status.js](../lib/ideen-status.js)), die Verknüpfungs-Methoden
([ideen-links.js](../public/js/book/ideen-links.js)), das Chip-Markup
([ideen-link-chips.html](../public/partials/ideen-link-chips.html)) und das
**Picker-Popover** (Komponente, [DESIGN.md](design/menues-popover.md#picker-popover-picker-popover)):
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

## Inhalt

Aufgeteilt nach Themen; nur die Datei öffnen, um die es geht.

- **[Das Board](ideen-board/board.md)** — 2 · Das Board
- **[Verknüpfungen, Erledigt-Check, Fälligkeit, Textstelle](ideen-board/verknuepfungen.md)** — 3 · Verknüpfungen (beidseitig) · 3a · Zusammenführen · 3b · Erledigt-Check nach dem Speichern · 3c · Potenziell veraltet · 3d · Fälligkeit · 3e · Aus Chats, nicht festgehalten · 3f · Textstelle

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

## 4 · Routen

Alle ab Rolle `editor` auf dem Buch, alle Ideen-Routen zusätzlich auf den
eigenen `user_email`-Bestand beschränkt (`/stages` nicht — die Stufen gehören dem
Buch). Fehlerformen: `INVALID_SCOPE`, `BOOK_MISMATCH`,
`IDEE_CLOSED`, `INVALID_STATUS`, `IDEE_STATUS_INACTIVE`, `INVALID_DUE_DATE`, `INVALID_LINK_KIND`,
`LINK_TARGET_NOT_FOUND`, `ORDER_REQ`, `ORDER_MISMATCH`, `CONTENT_REQ` / `CONTENT_TOO_LONG` (4000 Zeichen),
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
9. **Nur eine offene Idee wechselt per Drag den Ort** — in eine andere Bahn oder auf
   einen Eintrag im Inhaltsverzeichnis, und nur in eine offene Stufe.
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
