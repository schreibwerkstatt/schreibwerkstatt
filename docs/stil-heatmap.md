# Stil-Heatmap

Kapitel × Stil-Metrik, dazu Satzrhythmus-Band und Satzanfänge. Kein KI-Call: alle Werte
stammen aus `page_stats`, das [lib/page-index.js](../lib/page-index.js) pro Abschnitt
füllt (`METRICS_VERSION`) — beim Voll-Sync und beim Nachrechnen veralteter Abschnitte (siehe
«Aktualität»).

| Teil | Ort |
|---|---|
| Sprachprofile (Füllwörter, Adverbien, Passiv, Silben + Flesch, Pronomen) | [public/js/shared/style-lang.js](../public/js/shared/style-lang.js) (Fassade [lib/style-lang.js](../lib/style-lang.js); auch Quelle der Stilmarkierungen im Notebook-Editor, [notebook-editor.md](notebook-editor/schreibhilfen.md#stilmarkierungen)) |
| Textformen + Buch-Kontext des Stil-Index, Nachrechnen veralteter Abschnitte | [lib/page-style-index.js](../lib/page-style-index.js) |
| Lesepfad (Namens-JOIN, ohne `style_samples`), Kapitelliste | [db/style-stats.js](../db/style-stats.js) |
| Oberkapitel als Summe des Teilbaums (geteilt mit der Fehler-Heatmap) | [lib/chapter-rollup.js](../lib/chapter-rollup.js) |
| Verdichtung Kapitel-Raster, P90, Ich-Anteil | [lib/stil-heatmap.js](../lib/stil-heatmap.js) |
| Rhythmus-Band, Satzanfänge (Buch + pro Kapitel) | [lib/stil-rhythmus.js](../lib/stil-rhythmus.js) |
| Perzentil-Definition (Seite = Kapitel = Buch) | [lib/percentile.js](../lib/percentile.js) |
| Route | `GET /history/style-stats/:book_id`, Drilldown `GET /history/style-samples/:book_id` ([routes/history/stats.js](../routes/history/stats.js)), Nachrechnen `POST /sync/style/:book_id` ([routes/sync.js](../routes/sync.js)) |
| Anzeige | [public/js/book/stil-heatmap.js](../public/js/book/stil-heatmap.js), Baumzeilen + Skala je Ebene + Sprünge (geteilt mit der Fehler-Heatmap) [public/js/book/heatmap-tree.js](../public/js/book/heatmap-tree.js), [public/partials/heatmap-tree-toggle.html](../public/partials/heatmap-tree-toggle.html), [public/js/book/stil-rhythmus.js](../public/js/book/stil-rhythmus.js), [public/partials/stil-heatmap.html](../public/partials/stil-heatmap.html) |

## Pflicht-Invarianten

- **Gerechnet wird serverseitig.** Die Rohform (eine Zeile pro Seite mit bis zu 2000
  Satzlängen) ist um Grössenordnungen grösser als das Raster; der Client bekommt nur das
  Raster, die Band-Polygone und die Ranglisten.
- **Kein Metrik-Versions-Wissen im Frontend.** `needsSync` rechnet der Server gegen
  `METRICS_VERSION` und den Stempel (siehe «Aktualität»).
- **Zeilen in Leserichtung.** `db/style-stats.js` sortiert nach `chapters.position` und
  `pages.position` (Kapitel ohne position hinten, Seiten ohne Kapitel am Ende), nie nach
  den IDs: die Reihenfolge der Seiten trägt zusammen mit `sentence_lens` den Rhythmus.
  Gegated: [tests/integration/heatmap-loaders.test.js](../tests/integration/heatmap-loaders.test.js).
- **`needsSync` hängt an Version und Stempel, nie an einzelnen Werten.** Ein fehlender
  LIX-Wert ist auf einer Seite ohne zählbaren Satz das Ergebnis, kein Rechenrückstand — als
  Auslöser rechnete die Karte sonst bei jedem Öffnen neu.
- **Mindestmenge für die Farbskala zählt Prosa-Wörter:** Kapitel unter `HEATMAP_MIN_WORDS`
  Prosa-Wörtern (`prose_words`, ohne Nachrichtenverläufe und Tabellen) färben nicht und
  bestimmen die Skala nicht mit (Regel wie bei der Fehler-Heatmap,
  [lektorat.md](lektorat.md#auswertung-fehler-heatmap--fehlerdichte-trend)). **Why:** ein
  Kapitel aus lauter Chat hat viele Wörter, aber keine Prosa; seine Raten sind Rauschen und
  spannten sonst die Skala des ganzen Buchs auf.
  Dieselbe Regel gilt für die Stil-Kachel im Kapitel-Dashboard
  ([public/js/cards/kapitel-stil.js](../public/js/cards/kapitel-stil.js)): Schnitt nach
  Prosa-Wörtern gewichtet, «deutlich anders» erst ab `STIL_MIN_WORDS` Prosa-Wörtern im Scope.
  Gegated: [tests/unit/stats-tiles.test.mjs](../tests/unit/stats-tiles.test.mjs).

## Aktualität

`page_stats` trägt zwei Stempel des Stil-Index: `metrics_at` (wann gerechnet) und
`metrics_src` (`COALESCE(pages.local_updated_at, pages.updated_at)` des gemessenen Texts).
Saves schreiben nur Umfang (`words`/`chars`/`tok`, Frontend-Batch und Lazy-Pfad), den
Stil-Index nicht. Ein Abschnitt ist **veraltet**, wenn `metrics_src` vom heutigen Stand
abweicht, die Version unter `METRICS_VERSION` liegt oder noch keine Zeile existiert
(`stalePageIds`) — auch ein geleerter Abschnitt, dessen Save nur `words = 0` geschrieben hat.
Die Antwort trägt `stalePages` aus genau dieser Abfrage, `needsSync` ist `stalePages > 0`; die
Karte hält **keine zweite Regel**, sonst zählte sie andere Abschnitte als das Nachrechnen und
liesse deren alte Stil-Werte bis zum Nachtlauf stehen. Ein leeres Buch rechnet nichts nach.
Die Karte ruft dann `POST /sync/style/:book_id` (`reindexStaleStyle`), das **nur** die
veralteten Abschnitte neu rechnet — beim Öffnen und beim Buchwechsel mit offener Karte
(`loadStilCard`); «Neu berechnen» bleibt der Voll-Sync. Fehler der `/sync/*`-Routen kommen als
`error_code: 'SYNC_FAILED'`. Beide Wege teilen Textformen und Buch-Kontext aus
[lib/page-style-index.js](../lib/page-style-index.js) und stempeln gleich. «Stand» ist das
jüngste `metrics_at`, nicht `cached_at` — ein Save rückt ihn nicht vor. Gegated:
[tests/integration/stil-stale-reindex.test.js](../tests/integration/stil-stale-reindex.test.js),
[tests/unit/stil-heatmap.test.js](../tests/unit/stil-heatmap.test.js),
[tests/unit/stil-card-flow.test.mjs](../tests/unit/stil-card-flow.test.mjs).

## Gliederung

Oberkapitel stehen als eigene Zeile über ihren Unterkapiteln und tragen die Summe ihres
Teilbaums (`tree` in der Antwort, `buildChapterRollup`; der Drilldown einer Oberkapitel-Zeile
holt Beispiele aus dem ganzen Teilbaum). Die Tabelle öffnet zugeklappt. Die Farbskala gilt
**je Ebene** (`scaleByDepth`, Mindestmenge je Ebene): ein Oberkapitel aus fünf Kapiteln
vergleicht sich mit seinesgleichen, nicht mit einem Unterkapitel. Abschnitte, deren Kapitel
es nicht mehr gibt, stehen unter «nicht zugeordnet» am Ende. Die flache Liste `chapters`
bleibt für Kapitel-Stil und Satzanfänge. Gegated:
[tests/unit/stil-rows.test.mjs](../tests/unit/stil-rows.test.mjs).
- **Eine Perzentil-Definition.** Seiten-, Kapitel- und Buch-P90 sowie der P90 im
  Rhythmus-Band nutzen `percentileSorted` aus `lib/percentile.js` (Index
  `floor((n-1)·p)`, kein Interpolieren). Ein Kapitel aus einer Seite zeigt damit exakt den
  Seiten-P90.

## Buchsprache

Die wortbasierten Metriken rechnen nach `book_settings.language` (`bookLanguage` in
[db/lexicon.js](../db/lexicon.js), `en` → Englisch, alles andere → Deutsch). Beide Rechenwege
— `syncBook` ([routes/sync.js](../routes/sync.js): Nacht-Sync, «Neu berechnen»,
Snapshot-Restore, Import-Baseline) und `reindexStaleStyle` — holen Sprache und Eigennamen aus
`styleIndexContext` ([lib/page-style-index.js](../lib/page-style-index.js)). Ein
Sprachwechsel in den Bucheinstellungen wirkt ab dem nächsten Voll-Sync; `syncBook` rechnet
jede Seite neu.

| Metrik | Deutsch | Englisch |
|---|---|---|
| Füllwörter | kuratierte Liste (eigentlich, halt, ziemlich …; das Nomen «Halt» nicht); «schliesslich» nur modal — am Satzanfang, vor einem Satzzeichen und nach und/oder ist es zeitlich und zählt nicht (`isFiller` im Sprachprofil) | kuratierte Liste (just, really, actually …) |
| Passiv | jede `werden`-Form (auch wirst, werde, werdet, wurdest, würde …) mit Partizip II im selben Teilsatz (2 Wörter davor, 12 danach). Der Teilsatz endet an Satzzeichen und an und/oder/aber/sondern/denn/doch («Sie wurde wütend und hat ihn geschlagen» ist kein Passiv; direkt hinter der werden-Form ist «doch»/«denn» Abtönung und trennt nicht). Kopula («wurde müde», «wird bekannt»), Futur und Futur II («wird es gewesen sein», Partizip vor sein/haben), die Adverbien «erneut» und «bestimmt» mitten im Teilsatz («wird bestimmt regnen») sowie gebeugte Adjektive zwischen Artikel/Präposition und Nomen («den gesamten Tag») zählen nicht; starke Partizipien mit untrennbarem Präfix nur nach Präteritum/Perfekt (`wurde`, `worden` …); Passiv im Futur II («wird gebaut worden sein») zählt einmal | `be`/`get` + Partizip II (kleingeschrieben, regelmässig auf -ed oder unregelmässige Liste — «was Fred» ist ein Name), bis zu zwei Gradwörter/-ly-Adverbien dazwischen; Zustandsadjektive (`was tired`) und -ed-Nomen zählen nicht. Drilldown-Token = Hilfsverb + Partizip |
| Adverbien | Verstärker/Abschwächer/Art und Weise (feste Liste) + Suffixe -weise, -halber: das Wort allein («auf diese Weise», «der weise Mann», «ein halber Apfel») und grossgeschriebene Komposita-Nomen («Schreibweise») nicht; gross am Satzanfang nur -erweise («Glücklicherweise») und -halber (`isAdverb(key, raw)` bekommt die Schreibweise). Ort, Zeit, Häufigkeit zählen nicht | Gradwörter (`very`, `quite` …) + -ly (ohne Adjektive/Nomen wie `lonely`, `family`, `early`) + -wise |
| Flesch | Amstad: 180 − ASL − 58,5·ASW | Reading Ease: 206,835 − 1,015·ASL − 84,6·ASW, englische Silbenzählung (stumme -e/-es/-ed) |
| Pronomen | ich/mich/mein …, er, sie, wir … | I/me/my …, he, she/they, we … |

**Raten pro 1000 Wörter** (Füllwörter, Passiv, Adverbien, Gewichtung der Wiederholungen) teilen
durch die **Prosa-Wörter**, und Satzlänge, Satzlängen-P90, LIX und Flesch gewichten Seiten nach
ihnen — dieselbe Textmenge, auf der gemessen wird: ohne Nachrichtenverläufe
und Tabellen (`proseText` in [lib/page-index.js](../lib/page-index.js)#`computePageIndex`,
gespeichert als `repetition_data.words`, Fallback auf `words` für Zeilen vor `METRICS_VERSION` 15;
[lib/stil-heatmap.js](../lib/stil-heatmap.js)#`proseWords`). Die Spalte «Wörter» bleibt der
Gesamtumfang. Das Autorenprofil (Satzlänge, Adverb- und Füllwortdichte, LIX, Flesch) und der
Tages-Snapshot der Buchentwicklung (`avg_lix`/`avg_flesch_de` in [routes/sync.js](../routes/sync.js)) rechnen genauso.
**Why:** Zähler aus der Prosa durch die Gesamtwortzahl geteilt drückte die Werte jedes
Kapitels mit viel Chat oder Tabellen nach unten, und eine Seite mit viel Chat zählte in den
Satzwerten mit einem Gewicht, das ihre Prosa nicht hat.

`page_stats.flesch_de` und `book_stats_history.avg_flesch_de` tragen den Flesch-Wert **der
Buchsprache**; der Spaltenname ist historisch. Beide Formeln haben dieselbe Richtung (höher =
leichter) und ähnliche Bänder, die Heatmap färbt ohnehin relativ zum Buch. Buchübergreifende
Auswertungen vergleichen nur innerhalb einer Messsprache ([lib/style-lang.js](../lib/style-lang.js)#`styleLanguage`:
`en` oder sonst `de`): Meine Statistik mittelt die Lesbarkeit je Sprache
([my-stats.md](my-stats.md#lesbarkeit--wortformen)), das Autorenprofil vergleicht je Sprache
([autorenprofil.md](autorenprofil.md)). **Why:** zwei Formeln, zwei Wortlisten — ein gemischter Schnitt
ist keine der beiden Skalen, und ein Sprachwechsel sähe aus wie eine Stilentwicklung.

Die Pronomen-**Schlüssel** sind sprachunabhängig (`ich`, `du`, `er`, `sie_sg`, `wir`,
`ihr_pl`, `man`); Ich-Anteil und das Pronomen-Werkzeug der agentischen Chats lesen sie ohne
Sprachwissen. `they` steht wie das deutsche Plural-„sie" in `sie_sg`, `you` in `du`, nur
`yourselves` in `ihr_pl`, `man` hat im Englischen nur `oneself`.

LIX, Satzlängen, Satzanfänge und Dialog-Erkennung sind sprachneutral. Direkte Rede erkennt
[public/js/shared/dialog-ranges.js](../public/js/shared/dialog-ranges.js)#`findDialogRanges` (Anführungszeichen ohne
Längengrenze, Redeverb + Doppelpunkt, Gedankenstrich am Zeilenanfang), immer nur innerhalb eines Absatzes: die
Eingabe ist `lineText` aus `htmlToPlainTextWithMsgRanges`. Ein Begriff in Anführungszeichen zählt mit — in Blog und
Tagebuch ist der Dialoganteil darum wenig aussagekräftig. Änderung ⇒ `METRICS_VERSION` und `LEXICON_VERSION` erhöhen. Die Wortgrenze ist die des
Wortschatzes ([public/js/shared/token-re.js](../public/js/shared/token-re.js)#`TOKEN_RE`, übernommen in
[public/js/shared/sentence-split.js](../public/js/shared/sentence-split.js)#`STYLE_WORD_RE`): Buchstaben aller Schriften,
Kontraktionen mit innerem Apostroph sind **ein** Wort (`don't`, `geht's`). Typografische Apostrophe
werden für Listen-Vergleiche (Stoppwörter, Füllwörter, Satzanfänge) auf `'` gefaltet; ein langes Wort
(LIX, > 6) zählt Buchstaben ohne Apostroph.

Änderung an einem Sprachprofil ⇒ `METRICS_VERSION` erhöhen.

LIX- und Flesch-**Formel** samt Zählregeln (Satzwörter aus der Satzzerlegung, Silben und lange
Wörter aus dem Wort-Scan) stehen einmal in [public/js/shared/readability.js](../public/js/shared/readability.js)#`textReadability`:
`computeStyleStats` rechnet damit den Abschnittswert, der Notebook-Editor die Lesbarkeit je Absatz
([notebook-editor.md](notebook-editor/schreibhilfen.md#lesbarkeit-je-absatz)). Ein Abschnitt aus einem Absatz zeigt
im Editor genau den Wert aus `page_stats` (gegated: [readability-paragraph.test.mjs](../tests/unit/readability-paragraph.test.mjs)).
Änderung an der Formel ⇒ `METRICS_VERSION` erhöhen.

## Satzerkennung

Eine Zerlegung (`sentenceRanges` in [public/js/shared/sentence-split.js](../public/js/shared/sentence-split.js), Fassade [lib/sentence-split.js](../lib/sentence-split.js)) für Satzlängen, Satzanfänge,
LIX/Flesch, die Drilldown-Beispiele und die Satzzahl `page_stats.sentences` (Autorenprofil,
Analyse-Werkzeug der agentischen Chats). Die Buch-Satzlänge der Buchentwicklung
(`book_stats_history.avg_sentence_len`) ist Σ Wörter in Sätzen / Σ Sätze derselben
Zerlegung ([routes/sync.js](../routes/sync.js)#`syncBook`). Kein Satzende ist ein Punkt nach Abkürzung,
Einzelbuchstabe oder Ordnungszahl („z. B.", „Dr.", „am 3. Mai", „1. Punkt" am Zeilenanfang; nicht
„Sie war 17. Dann", «Sie ist erst 16.» Er … — schliessende Anführungszeichen/Klammern zählen nicht
als Folgezeichen —, „eins, 2, 3. Dann" nach Satzzeichen;
Regel [shared/abbreviation-dot.js](../public/js/shared/abbreviation-dot.js), eine mit
Synonym-Kontext, semantischer Suche, Alters-Scan und Finetune-Export) und ein
Terminator, nach dem es kleingeschrieben weitergeht (Dialog-Einschub «Komm!», rief er.;
Auslassung „…" mitten im Satz). Wörter sind Buchstabenfolgen aller Schriften (`\p{L}`).
Ein Zeilenwechsel (`\n`) beendet immer einen Satz: der Prosatext entsteht über
[lib/html-text.js](../lib/html-text.js)#`htmlToBlockLines` mit einer Zeile je Block (Absatz, Überschrift,
Listeneintrag, Zitat, Zelle) und je `<br>`. **Why:** eine Überschrift ohne Punkt oder ein Absatz,
der mit Doppelpunkt endet, verschmolz sonst mit dem Folgeabsatz zu einem Riesensatz.
Änderung an der Zerlegung ⇒ `METRICS_VERSION` erhöhen.

## Satz-P90 pro Kapitel und Buch

Exakt: die `sentence_lens`-Sequenzen aller Seiten werden gepoolt, das Perzentil wird über
den Pool genommen. Ein Mittel der Seiten-P90 wäre etwas anderes (9 Sätze à 5 Wörter + 1 Satz
à 40 haben P90 = 5, das Mittel der Seiten-P90 läge bei ~22).

**Fallback** nur für Seiten ohne Sequenz (`metrics_version < 7`, bis zum nächsten Sync):
deren gespeicherter Seiten-P90 geht wortgewichtet ein; hat ein Kapitel exakte und alte
Seiten, werden beide Teile nach Wortanteil gemischt. Das Feld `sentence_len_p90_exact` ist
dann `false`, die Zelle zeigt `≈`, die Legende erklärt es. Der Buch-P90 (`book`) folgt
derselben Regel.

**Grenze:** `sentence_lens` ist pro Seite auf `MAX_SENTENCE_LENS` (2000) gedeckelt — von
einer Seite mit mehr Sätzen geht nur der Anfang in den Pool ein.

## Satzanfänge

`openers` ist die buchweite Rangliste (Top 15), `chapterOpeners` die Rangliste je Kapitel
(Top 10, gleiche Form plus `key`/`name`). Die Karte wählt das Kapitel per Combobox; ohne
Auswahl gilt das Buch. Nachbar-Wiederholungen (`repeats`) zählt der Index pro Seite — ein
Paar über eine Seitengrenze zählt nirgends.

## Ich-Anteil (Erzähltext)

Spalte `first_person_share`: Anteil der Pronomen 1. Person (Gruppen `ich` + `wir`) an allen
Pronomen 1. und 3. Person (`er` + `sie_sg`; Wortformen je Buchsprache, siehe oben), **nur `narr`** aus `page_stats.pronoun_counts` — direkte
Rede zählt nicht. Prozent mit einer Nachkommastelle; `null` (Anzeige „–") unter
`PERSPECTIVE_MIN_PRONOUNS` = 20 erzählenden Pronomen, damit kurze Kapitel nicht mit jedem
„mir" umkippen.

Bewusst **kein** Etikett „Perspektive": `sie`/`they` deckt Singular und Plural, `sein` auch
das Verb — beides schiebt Richtung 3. Person. Die Zahl taugt dafür, einen Wechsel zwischen Ich-
und Er/Sie-Erzählung **zwischen Kapiteln** zu sehen, nicht dafür, die Erzählperspektive
eines Kapitels zu bestimmen. Die Spalte ist richtungslos gefärbt (Primary-Skala).

## Querverweis Wortschatz

Die Wiederholungs-Spalte zählt innerhalb einzelner Seiten, Wörter ab 4 Zeichen ohne
Funktionswörter und Eigennamen samt Genitiv («Stefans»; `nameStopwords` aus [style-analysis.js](../public/js/shared/style-analysis.js), Eingabe `properNames`), gezählt je Grundform
(«Hauses» = Haus, [shared/repetition-key.js](../public/js/shared/repetition-key.js); mehrdeutige Wortform — «weiß»
= wissen | weiß — und Formen, deren Grundform selbst mehrdeutig ist — «weiße» —, zählen als Wortform) — dieselbe Stoppwort-Menge und
dieselben Schlüssel wie die Wortwiederholung der
Stilmarkierungen ([shared/repetition-stopwords.js](../public/js/shared/repetition-stopwords.js)).
Buchweite Lieblingswörter
stehen in der Wortschatz-Karte ([wortschatz.md](wortschatz.md)); der Link unter der Tabelle
und im Detail-Panel der Wiederholungs-Spalte öffnet sie über `toggleWortschatzCard`.
