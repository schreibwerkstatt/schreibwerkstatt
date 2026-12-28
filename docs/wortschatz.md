# Wortschatz-Analyse (quantitative Stilistik pro Buch)

Längenrobuste Kennzahlen über den gesamten Buchtext, dazu zwei Ranglisten:
Lieblingswörter und wiederkehrende Wendungen. Rein rückwärtsgewandt — der Job
liest den Text und schreibt nie hinein. **Kein `callAI`**: alles ist Arithmetik
über der Token-Sequenz.

## Warum das nicht `unique_words` ist

`book_stats_history.unique_words` ist `book_lexicon.types` des Scans, in die
Tageszeile gestempelt (`stampLexiconHistory`) — ein reiner Type-Count. Er wächst monoton mit
der Textlänge und ist darum weder zwischen Büchern noch über die Zeit vergleichbar:
er misst überwiegend Buchlänge. Dasselbe gilt für die klassische Type-Token-Rate.
Die Masse hier sind alle gegen genau diesen Effekt gebaut.

`unique_words` bleibt bestehen (Historie, Charts) und heisst im UI „Wortformen",
nicht „Wortschatz"; in „Meine Statistik" je Buch addiert („Wortformen kumuliert").
Es gibt **keine zweite Zählung** im Sync: Buchentwicklung und Wortschatz-Karte zeigen
dieselbe Zahl.

## Die zentrale Invariante: buchweiter Pass, kein Seiten-Aggregat

MATTR, MTLD und Heaps β sind **Fenster- bzw. Präfix-Masse über die Token-Sequenz**.
Ein 1000-Token-Fenster liegt regelmässig quer über eine Seitengrenze; keines dieser
Masse ist aus Pro-Seiten-Zahlen rekonstruierbar. Darum liest der Job die Seiten in
**Leserichtung** (`bookTree` + `flattenTree`, also `book_order`) und baut eine
durchgehende Sequenz — er summiert nicht `page_stats` auf.

Wer diese Kennzahlen in die Stil-Heatmap ([lib/stil-heatmap.js](../lib/stil-heatmap.js))
einbauen will, kann das **nicht**: die aggregiert pro Seite aus `page_stats`.
Kapitelwerte brauchen einen eigenen Pass pro Kapitel (Phase 2).

## Kennzahlen

| Kennzahl | Bedeutung | Richtung |
|---|---|---|
| **MATTR** (Fenster 1000, Schritt 1) | Mittel der TTR über ein gleitendes Fenster | höher = reicher |
| **MTLD** (bidirektional, Schwelle 0,72) | mittlere Sequenzlänge, über der die TTR die Schwelle hält | höher = reicher |
| **Hapax-Quote** (Fenster 1000, Schritt 1) | Mittel über ein gleitendes Fenster: Anteil der Types im Fenster, die dort genau einmal vorkommen | höher = reicher |
| **Yule's K** | Konzentration auf wenige Wörter (frequenzverteilungsbasiert) | **niedriger** = reicher |
| **Heaps β** | Wachstumsexponent des Wortschatzes (V = K·N^β) | ~0,5 normal, gegen 0 = gesättigt |
| **Lexikalische Dichte** | Inhaltswörter / Gesamttoken (Ure/Halliday) | kontextabhängig |

Quellen (das UI zeigt sie als Tooltip am Label, die Erklärung als Notiz darunter):
MATTR — Covington & McFall (2010), *Journal of Quantitative Linguistics* 17(2);
MTLD — McCarthy & Jarvis (2010), *Behavior Research Methods* 42(2);
Yule's K — Yule (1944), *The Statistical Study of Literary Vocabulary*;
Heaps β — Herdan (1960) / Heaps (1978); lexikalische Dichte — Ure (1971), Halliday (1985).
Die Formeln in [lib/lexicon/measures.js](../lib/lexicon/measures.js) folgen den
Originaldefinitionen; Abweichungen von publizierten Werten kommen aus der
Tokenisierung (Wortformen statt Lemmata, siehe unten), nicht aus der Formel.

**Hapax-Quote im Fenster, nicht über den ganzen Text.** Über den ganzen Text
gerechnet fällt sie mit jedem weiteren Wort, weil aus Einmalwörtern Zweimalwörter
werden: auf Prod 0,72 bei 1 700 Wörtern und 0,57 bei 42 000 im selben Buch, bei
gleichbleibendem MATTR. Darum dasselbe Fenster wie MATTR
([measures.js](../lib/lexicon/measures.js)#`hapaxRatio`), auch je Kapitel.
`hapax`/`dislegomena` bleiben Rohzahlen über das ganze Buch.

**Ehrliche Nullwerte statt Scheingenauigkeit.** MTLD ist unter 100 Token `NULL`,
Heaps β unter 200 Token. Ist der Text kürzer als das Fenster, liefern MATTR die
einfache TTR und die Hapax-Quote die Quote über den ganzen Text — und
`book_lexicon.mattr_window` hält fest, wie gross das Fenster beider tatsächlich war. Die Karte muss diesen Fall **sichtbar machen** (Warnzeile), sonst
hält der Autor einen nicht vergleichbaren Wert für vergleichbar.

**Einordnung statt nackter Zahl.** `loadPeerStats` liefert den Median jeder Kennzahl
über die übrigen Bücher desselben Besitzers, derselben Sprache und desselben
**Buchtyps** (`book_settings.buchtyp`, ohne eigene Zeile der Default des Besitzers;
`db/lexicon.js#bookType`). „MTLD 78" sagt niemandem etwas, „78, dein Median ist 71"
schon. Der Buchtyp, weil ein Konto Tagebuch, Blogs und Romane mischt: ein Roman
gegen den Median aus Blogbeiträgen zeigt die Textsorte, nicht den Wortschatz. Ohne
gleichartiges Buch gibt es keinen Vergleich (`peers: null`). MATTR- und
Hapax-Median zählen nur Bücher mit vollem Fenster; darum trägt `peers.counts` je
Kennzahl, aus wie vielen Büchern ihr Median stammt — die Zeile „Median … (n)"
nennt diese Zahl, nicht `peers.books`.

## Sprache

Die Analyse rechnet mit der Buchsprache (`book_settings.language`, `de`/`en`; ohne
eigene Zeile der Default des **Besitzers**, `db/lexicon.js#bookLanguage`). Sie
entscheidet drei Dinge:

- **Funktionswörter** (`lib/lexicon/function-words.js#stopwordsFor`): Deutsch =
  [lib/stopwords-de.js](../lib/stopwords-de.js) + `FUNCTION_WORDS_DE`, Englisch =
  [lib/stopwords-en.js](../lib/stopwords-en.js) + `FUNCTION_WORDS_EN` (inkl.
  Kontraktionen wie „don't" — der Tokenizer hält sie als ein Token). Beide Listen
  liegen als ESM in [public/js/shared/function-words-de.js](../public/js/shared/function-words-de.js)
  bzw. `function-words-en.js` (eine Quelle mit der Wortwiederholung von Heatmap und
  Stilmarkierungen), `lib/lexicon/` hält nur den synchronen Zugang. Davon hängen
  lexikalische Dichte und alle drei Wortlisten ab; MATTR, MTLD, Hapax-Quote, Yule's
  K und Heaps β sind listenfrei.
- **Referenzkorpus** (Keyness, auffällige Wörter, `novel` der Einmalwörter) und
- **Vergleichs-Mediane**: nur Bücher **derselben Sprache**. Gegen ein deutsches
  Korpus wäre in einem englischen Buch fast jedes Wort „auffällig", und Englisch hat
  systematisch andere Diversitätswerte (weniger Flexion).

`book_lexicon.language` hält die Sprache **des gespeicherten Scans**, nicht die
aktuelle Einstellung — die Referenz muss wissen, womit eine Frequenztabelle gezählt
wurde. Die Sprache geht in `input_sig`; nach einer Umstellung meldet
`GET /lexicon/:book_id` `stale`, bis neu gescannt ist. Dieselbe Sprache wählt im
Sync die Stoppwörter der seitenlokalen Wiederholungs-Metrik
([lib/page-index.js](../lib/page-index.js)#computeStyleStats).

## Tokenisierung

SSoT: [lib/lexicon/tokenize.js](../lib/lexicon/tokenize.js).

- Token = Buchstabenfolge (`\p{L}` plus Kombinationszeichen `\p{M}`), innere
  Apostrophe und **innere Bindestriche** erlaubt („geht's", „E-Mail",
  „Max-Planck-Institut" bleiben **ein** Token; `WORD_RE`). Ein Ergänzungsstrich
  („Ein- und Ausgang") hat kein Folgezeichen und beendet das Wort, Gedankenstriche
  trennen immer. `TOKEN_RE` (ohne Bindestrich) bleibt für die Satzlängen-Zählung
  in [lib/sentence-split.js](../lib/sentence-split.js). Zahlen fallen weg — Zahlen
  sind kein Wortschatz. Einzelbuchstaben auch, **ausser** den echten
  einbuchstabigen Wörtern der Buchsprache (`SINGLE_LETTER_WORDS`: Englisch „I"
  und „a", Deutsch keine). Ohne sie fehlte einer englischen Ich-Erzählung ihr
  häufigstes Wort, die Dichte stiege und das Kapitel-Delta verlöre seine stärksten
  Merkmale.
- **Vor dem Match:** NFC-Normalisierung (ein zerlegt importiertes „é" ist sonst ein
  abgeschnittenes Wort) und Entfernen unsichtbarer Zeichen (weiches Trennzeichen,
  Zero-Width-Zeichen, BOM) — sie stehen mitten in Wörtern aus Word-/WordPress-
  Importen und würden sie teilen.
- **Apostroph-Faltung:** `’` und `ʼ` → `'`, ebenso typografische und geschützte
  Bindestriche → `-`. Dieselbe Begründung wie ß → ss.
- **Kein Fliesstext** (`NON_PROSE_RE`, in `prepareText`): Web-Adressen, Mail-Adressen,
  Dateinamen (`.jpg`, `.pdf`, `.html` …), Domains mit bekannter Endung und
  Auszeichnung, die als Text im Abschnitt steht (maskiertes HTML aus Importen),
  werden vor dem Match zu einem Leerzeichen. Sonst stehen „http", „href", „jpg" in
  den Lieblingswörtern. Domains nur mit Endungsliste, damit ein fehlendes Leerzeichen
  nach dem Punkt („ging.Dann") kein Wort verschluckt.
- **Benannte HTML-Entities** dekodiert [lib/html-text.js](../lib/html-text.js) über die
  vollständige Tabelle [public/js/html-entities.js](../public/js/html-entities.js) (eine
  Datei für Server und Frontend) — sonst wird `f&uuml;r` zu „uuml".
- **`tokens` ist bewusst kleiner als `page_stats.words`.** Dort zählt jede
  whitespace-getrennte Einheit. Kein Drift, sondern zwei verschiedene Grössen.
- **ß → ss.** Die App läuft auf Schweizer Schreibnorm (`baseRules` in
  `prompt-config.json`), importiertes Material bringt beide Formen mit; ohne Faltung
  sind „Strasse"/„Straße" zwei Types und jedes Diversitätsmass ist verzerrt. In der
  Schweizer Norm sind die gefalteten Paare ohnehin Homographen.
- **Wortformen, nicht Lemmata**, in Token, Types und allen Massen, die in Verlauf,
  Kapitel-Band und Peer-Medianen stehen. „geht"/„ging" sind dort zwei Types; die
  Verzerrung ist über Kapitel und Zeit konstant, Vergleiche *innerhalb* der App
  bleiben gültig. Die Grundformen laufen **zusätzlich** mit (→ [Grundformen](#grundformen)).
- **Segmente** (`tokenizeSegments`) begrenzen n-Gramme auf Satz/Block. Der
  Orchestrator schneidet zusätzlich an den **HTML-Blockgrenzen** — ohne das klebt
  eine Überschrift ohne Satzzeichen am Folgeabsatz und erzeugt eine Phantom-Wendung
  über die Grenze hinweg. Getrennt wird nur an Block-Tags, **nicht** an einem
  Zeilenumbruch im HTML-Quelltext: der ist gerendert ein Leerzeichen, als Grenze
  zerschnitt er Sätze und trennte Rede vom Inquit (Figuren-Idiolekt).
  Innerhalb eines Satzes trennt jede **Lücke**, in der ein verworfener Treffer
  (Einzelbuchstabe) oder eine Zahl steht — sonst entstünden „Plan ist gut" aus
  „Plan B ist gut" und „um Uhr" aus „um 8 Uhr". Ein **Punkt oder eine Auslassung
  vor Leerraum und Kleinbuchstabe** beendet den Satz nicht (Abkürzung: „ca. drei",
  „Dr. med."; Auslassung mitten im Satz); vor einem Grossbuchstaben bleibt es
  Satzende. Die Token-Folge selbst ändert das nicht, nur die Wendungen.
- **Silbentrennung am Zeilenende** („Silben-↵trennung") wird nicht zusammengezogen:
  auf Prod kommt sie nicht vor (Messung 22.12.), und die Regel kollidierte mit dem
  Ergänzungsstrich am Zeilenende.

### Anzeigeform

Token und alle Tabellen (Frequenzen, Referenz `freq_json`, Masse) sind
kleingeschrieben — ein Wort am Satzanfang ist dasselbe Wort wie mitten im Satz.
**Angezeigt** werden Wortlisten, Wendungen, Kapitel-Merkmale und Figuren-Wörter in
der Schreibweise aus dem Text („Haus", „E-Mail", englisch „I"):
`makeSurfaceCounter` zählt je Token die Schreibweisen **mitten im Satz** (nicht das
erste Wort eines Satzes/Blocks, nicht nach öffnendem Anführungszeichen, Klammer,
Doppelpunkt, Gedankenstrich; ALLCAPS zählt nicht). Die häufigste Schreibweise
gewinnt, wenn sie die kleingeschriebene schlägt. Umgeschrieben wird erst am Ende von
`analyzeBook` (`_applyDisplayForms`), nach aller Auswahl. Der Sprung zur Fundstelle
sucht ohne Gross/Klein und **tolerant** (`loose` an `x-entity-ref` bzw.
`gotoPageById`, [passage-highlight.js](../public/js/book/passage-highlight.js)#`snippetPattern`):
zwischen den Wörtern einer Wendung darf jedes Satzzeichen stehen („nein nein nein"
steht als „Nein, nein, nein" im Text), „ss" findet auch „ß", Apostroph- und
Bindestrich-Varianten gelten gleich — die Rückseite der Faltungen des Tokenizers.
Nur die Wortschatz-Karte setzt `loose`; alle anderen Sprungziele sind Textauszüge
und suchen genau.

**Gross/klein bleibt ein Type.** Getrennte Types („Liebe"/„liebe") hätten auf Prod
die Wortformen eines Buchs um bis zu 12 % erhöht — überwiegend Substantivierungen
und uneinheitliche Schreibung („Blog"/„blog", „Team"/„team"), kaum echte
Homographen („Weg"/„weg"). Die Unterscheidung nutzt erst die
[Lemmatisierung](#grundformen) (dort trennt sie „Sucht" von „suchen"), nicht die Wortformen. Eigene Implementierung statt `_sentenceRanges` aus
  [lib/page-index.js](../lib/page-index.js): die liefert Zeichen-Ranges für die
  Beispielsatz-Suche und verwirft unpunktierte Enden.

## Grundformen

Nur Deutsch. Wörterbuch: das Vollformen-Lexikon von LanguageTool
([public/vendor/german-pos-dict-1.2.4.dict](../public/vendor/german-pos-dict-1.2.4.dict), `de.danielnaber:german-pos-dict`,
CC BY-SA 4.0, Herkunft und Update-Weg in [public/vendor/LICENSES/german-pos-dict-README.md](../public/vendor/LICENSES/german-pos-dict-README.md)),
unverändert als Morfologik-FSA eingelesen von [public/js/shared/morfologik.js](../public/js/shared/morfologik.js)
(Laden ~65 ms, ~20 µs je Nachschlag). Die Regeln stehen in
[public/js/shared/lemma.js](../public/js/shared/lemma.js) — geteilt mit der Wortwiederholung
von Stil-Heatmap und Stilmarkierungen ([repetition-key.js](../public/js/shared/repetition-key.js));
[lib/lexicon/lemma.js](../lib/lexicon/lemma.js) liest nur die Datei. Fehlt sie, läuft die Analyse
ohne Grundformen (`lemma_*` bleiben `NULL`).

- **Gross/Klein als Wortart-Hinweis.** Die Schreibweise mitten im Satz
  (`makeSurfaceCounter.hint`) wählt die Lesart: „Sucht" → Sucht, „sucht" → suchen.
  Klein geschriebenes Nomen ohne kleine Lesart („frau") fällt aufs Nomen zurück.
- **Lemma-Schlüssel sind gross/klein-sensitiv** in der Schreibung des Lexikons:
  „Leben" und „leben" sind zwei Grundformen.
- **Partizipien** (PA1/PA2) gehen aufs Verb.
- **ss → ß-Varianten** beim Nachschlagen (Schweizer Norm), Schlüssel wieder gefaltet.
- **Bindestrich-Wörter** über das letzte Glied, Präfix in der Schreibung des Texts;
  **Komposita** ohne Eintrag über das längste bekannte Endglied (≥ 4 Zeichen).
  Unbekanntes bleibt Wortform.
- **Mehrdeutigkeit** („weiss" → wissen/weiss) entscheidet die Evidenz des Buchs:
  die eindeutigen Vorkommen der Kandidaten. Gleichstand → die Form selbst, dann
  alphabetisch.
- **Funktionswörter und Eigennamen** bleiben Wortform — sie fallen ohnehin aus den
  Listen, und Namen sind nicht im Lexikon.

**Was die Grundformen tragen:** die Ranglisten (Lieblingswörter, auffällige Wörter,
Einmalwörter), die Keyness und die typischen Wörter des Figuren-Idiolekts zählen
nach Grundform; `freq_json` (Referenz für
andere Bücher) ist darum die Grundform-Tabelle (`termFreq`). Jede Zeile trägt die
häufigsten Formen (`forms_json`, nur bei mehr als einer) und die Form der ersten
Fundstelle (`first_form`, Sprungziel und Beispielsatz). Dazu kommen
`lemma_types`/`lemma_mattr`/`lemma_mtld` als **Zusatzwerte** auf der Karte — nicht
im Verlauf, nicht in den Peer-Medianen, damit alte Snapshots vergleichbar bleiben.

Prod-Messung 22.12. über alle deutschen Bücher: 78–91 % der Inhaltswort-Token direkt
im Lexikon, 2–11 % über den Kompositum-Rückfall, 4–12 % unbekannt (Namen, Mundart,
Anglizismen), ~1,5 % mehrdeutig. Grundformen liegen 24–32 % unter den Wortformen
(grösstes Buch: 85 102 → ~56 500, Einmalwörter 39 843 → ~26 900); Laufzeit +20 %
(12,0 → 14,6 s bei 1,74 Mio Token).

## Ranglisten

`lexicon_terms` hält **drei Sorten Zeile**, getrennt über `kind` — gemeinsam ist
ihnen die Form (Wort, Zahl, Streuung, Sprungziel) und der Filter: Inhaltswörter ab
4 Zeichen, ohne Funktionswörter und ohne Eigennamen — die häufigste Figur führte
sonst jede Liste an und ist kein Stilbefund. Für die lexikalische Dichte zählt ein
Eigenname dagegen **mit**: dort ist er ein Inhaltswort.

- **Funktionswörter:** Basisliste [lib/stopwords-de.js](../lib/stopwords-de.js) **plus**
  die volle Liste [public/js/shared/function-words-de.js](../public/js/shared/function-words-de.js)
  (alle flektierten Pronomen/Determinative, Präpositionen, Konjunktionen, Hilfs- und
  Modalverben inkl. Konjunktiv, Partikeln). Die Basisliste bleibt knapp, weil sie
  auch den Figuren-Alias-Filter speist; für die Dichte (Ure/Halliday)
  zählt jedes fehlende Funktionswort als Inhaltswort und hebt den Wert systematisch.
- **Eigennamen**: welche Einträge der Figuren- und Ortsliste Namen sind, entscheidet
  [lib/proper-names.js](../lib/proper-names.js) — dieselbe Quelle wie die
  Wiederholungs-Metrik des Stil-Index. Die Listen stammen grossteils aus der
  KI-Analyse und enthalten Beschreibungen; jedes Wort daraus fiel sonst als „Name"
  aus der Wortliste (auf Prod couch, küche, zimmer, mutter, familie, schule …).
  Darum: **keine Szenentitel** (ganze Sätze); Figuren ohne Beschreibung im Namen
  („Kumpel aus der Bar", „Der Alte") und ohne Genitiv eines anderen Namens
  („Lillis Mutter" — dann fällt auch der Kurzname „Mama"); Orte **nur** vom Typ
  Stadt, Region, Landschaft und ohne beschreibenden Zusatz („Stein am Rhein" bleibt
  ein Name). Gebäude und Räume sind fast immer Gattungswörter („Bar",
  „Krankenhaus"). Lieber ein echter Name zu viel in der Liste als ein Allerweltswort
  zu wenig. Danach ([lib/lexicon/names.js](../lib/lexicon/names.js)): Zerlegung wie
  Heatmap und Stilmarkierungen (`nameStopwords` in
  [shared/style-analysis.js](../public/js/shared/style-analysis.js)), dieselbe Normalisierung wie der Text, dazu die
  **Genitivform** („Annas", auch bei dreibuchstabigen Namen: „Toms"; Regel in
  [public/js/shared/dictionary-forms.js](../public/js/shared/dictionary-forms.js)#`nameForms`,
  eine mit LanguageTool, Lektorat, Heatmap und Stilmarkierungen) und
  Apostroph-Namen als ein Token („o'brien").

**`kind='freq'` — Lieblingswörter** (Top 200 nach Häufigkeit, ab 3 Vorkommen).
Jede Zeile trägt `chapter_spread` (in wie vielen Kapiteln) — der eigentliche
Mehrwert gegenüber der seitenlokalen Wiederholungs-Metrik in `page_stats`:
„40× im Buch, alle in Kapitel 3" ist ein anderer Befund als „40× gleichmässig".
Abschnitte ohne Kapitel zählen zusammen als **eine** Einheit. Hat das Buch kein
Kapitel mit Text (kein Kapitel-Band), blendet die Karte die Spalte aus
(`wortschatzHasSpread`) — sie stünde überall auf 1.

**`kind='key'` — auffällige Wörter** (Top 100 nach Keyness, zusätzlich zu den 200).
Die Häufigkeit verfehlt genau die Wörter, die dieses Buch von den übrigen
unterscheiden: ein Wort, das hier zwölfmal steht und sonst nie, ist nicht häufig,
sondern eigen — es fällt durch jeden Häufigkeitsdeckel. Die zweite Achse kommt
**dazu**, sie verdrängt keinen Häufigkeitsplatz.

Ausgewählt wird mit der **vorsichtigen** Keyness (`refUpper`, siehe unten),
angezeigt die schlichte. Der Unterschied ist die Existenzberechtigung der Achse:
sobald die Keyness über die Auswahl entscheidet, greift sie ohne diese Schranke
bevorzugt Terme, deren Wert allein aus der Kappung der Referenztabelle stammt.

**`kind='hapax'` — Einmalwörter** (genau ein Vorkommen im ganzen Buch, Top 300).
Der Deckel ist unvermeidlich: rund die Hälfte aller Types kommt genau einmal vor.
Weil alle dieselbe Häufigkeit haben, muss die Rangfolge von woanders kommen —
`_selectHapax` sortiert (1) Wörter, die in den übrigen Büchern des Autors **nicht**
vorkommen, nach vorn („einmal hier UND sonst nie" ist die Frage, nicht „einmal
hier"), dann (2) nach Länge, dann alphabetisch. Deterministisch, sonst zeigt
derselbe Text nach jedem Scan eine andere Liste.

`book_lexicon.hapax_listed` hält fest, wie viele Einmalwörter die Filter insgesamt
passiert haben — die Karte stellt „300 von 4812" darüber. Ohne diese Zahl liest
sich der Ausschnitt als Vollständigkeit. **Nicht** dasselbe wie `hapax`: dort
zählen Stoppwörter, Eigennamen und kurze Wörter mit.

**Wendungen** (`lexicon_ngrams`, Top 60 **pro Länge** n=2…5, ab 3 Vorkommen, nach
Häufigkeit). Ab drei Wörtern werden Stoppwörter **nicht** gefiltert — „mit einem
Ruck" besteht zu zwei Dritteln aus Funktionswörtern, und „hie und da", „dann und
wann", „und vor allem" sind gerade als reine Funktionswort-Fügungen Tics. **Ein
Bigramm braucht dagegen ein Inhaltswort** (`selectTop`, `isContentWord`): zwei
Funktionswörter sind Grammatik („in der", „nicht mehr", „er war") und belegten
sonst alle Plätze — auf Prod standen sie ausnahmslos oben. log-Dice hilft dagegen
nicht (es ist eine Anzeigespalte, keine Auswahl): „in der" kommt auf 11,6, weil
beide Teile fast nur gemeinsam auftreten. Eine strengere Rand-Regel (kein
Funktionswort am Anfang **und** Ende) gemessen und verworfen: sie nimmt „hie und da"
mit und verbessert die Dreiwort-Liste nicht.

Der Deckel wirkt pro Länge, sonst verdrängen die zwangsläufig häufigeren kurzen
Wendungen die langen.

### Apriori-Beschneidung

Ein n-Gramm kann die Mindesthäufigkeit nur erreichen, wenn **Präfix und Suffix** der
Länge n−1 sie erreichen. Ohne diese Beschneidung müsste man für n≤5 rund 4·N
Kandidaten halten (bei 600k Token ≈ 2,4 Mio Einträge). Nebeneffekt, der gebraucht
wird: weil auch das Suffix überlebt hat, ist dessen Häufigkeit bekannt — genau der
Nenner von log-Dice.

`logDice(f, head, tail) = 14 + log2(2f / (head + tail))`, zerlegt in erstes Token |
Rest. Für n=2 ist das exakt das klassische log-Dice; für n>2 eine Verallgemeinerung
über dieselbe Formel statt eines zweiten Masses.

## Keyness

`keyness` ist Log-Likelihood (G²) gegen ein Referenzkorpus, **vorzeichenbehaftet**:
positiv = in diesem Buch überrepräsentiert, negativ = auffällig gemieden. Ohne
Vorzeichen wäre „benutzt du auffällig oft" nicht von „vermeidest du auffällig" zu
unterscheiden — beides ist G² > 0.

Referenzkorpus in Phase 1 sind **die übrigen Bücher desselben Autors**. Kein
externes Frequenzkorpus: keine Lizenzfrage, und die Frage „was benutze ich *hier*
auffällig und sonst nicht" ist für den Schreibenden die interessantere.

Damit das ohne O(n²)-Neutokenisierung pro Nacht geht, hält jedes Buch seine
Häufigkeitstabelle in `book_lexicon.freq_json`; die Referenz ist die Summe über
die anderen Bücher.

**Gekappt wird über eine Mindesthäufigkeit (3), nicht über einen Rang.** Bei einem
Rangdeckel liegt die Kappungsgrenze irgendwo im zweistelligen Bereich, und ein Wort,
das die Referenz deshalb nicht kennt, sieht aus wie ein Wort, das es dort nie gibt.
Als Anzeigespalte war das eine hinnehmbare Ungenauigkeit; als Auswahlkriterium wäre
es ein systematischer Fehler. Bei 3 bleibt die Abweichung auf zwei Vorkommen
begrenzt. Ein Rangdeckel steht nur noch als Notbremse dahinter.

**`refUpper` macht den Restfehler unschädlich, wo er zählt.** Fehlt ein Term in der
Tabelle eines Referenzbuchs, kommt er dort bis zu `bookMin` Mal vor (seltenster
aufgenommener Term dieses Buchs). `loadReferenceCorpus` liefert `upper(term)` =
gezählte Häufigkeit **plus die Summe** dieser Schranken über alle Bücher, in denen
der Term fehlt — ein Maximum über die Bücher wäre keine Schranke (zehn Bücher mit je
zwei Vorkommen sind zwanzig, nicht drei). `keynessFor({ refUpper })` rechnet damit
eine **untere Schranke** der Auffälligkeit; nur die entscheidet über die Auswahl.
Greift die Notbremse, steigt `bookMin` des Buchs und die Auswahl wird von allein
vorsichtiger.

**Nur Tabellen der aktuellen `LEXICON_VERSION` und derselben Sprache** (siehe
„Sprache") gehen in Referenz und Vergleichs-
Mediane ein: eine ältere Tabelle wurde anders tokenisiert und passt Wort für Wort
nicht. Nach einer Versionserhöhung füllt sich die Referenz mit dem Nacht-Lauf wieder.

**Sichtbar nur für den Besitzer.** Keyness, die Zeilensorte `key`, das
Einmalwort-Merkmal `novel` und die Vergleichs-Mediane sind aus den **übrigen**,
womöglich privaten Büchern des Besitzers abgeleitet. `GET /lexicon/:book_id` liefert
sie nur an `owner`; ein Lektor mit Leserecht auf dieses Buch sieht die Kennzahlen
und Listen dieses Buchs, aber keine Rückschlüsse auf die anderen (`isOwner` im
Payload, Hinweiszeile in der Karte).

Nur ein Buch im Bestand ⇒ keine Referenz ⇒ Spalte bleibt leer und die Karte blendet
sie aus. Das ist der korrekte Zustand, kein Fehler.

## Datenmodell (Migration 261, `kind` + `hapax_listed` in 262, Ausbau in 308, `language` in 317, Hapax-Verlauf geleert in 402)

Alle Tabellen sind **abgeleitet** und werden pro Scan als Ganzes ersetzt
(`replaceBookLexicon`, eine Transaktion). Kein Delta: die Ranglisten sind gedeckelt
— ein Term, der aus den Top 200 fällt, müsste beim Delta-Schreiben aktiv gelöscht
werden, und genau das vergisst man. Ein Full-Replace kann diesen Zustand nicht
erzeugen.

| Tabelle | Form |
|---|---|
| `book_lexicon` | 1:1 zum Buch (`book_id` PK, CASCADE) — Kennzahlen + `content_sig` + `freq_json` |
| `lexicon_terms` | Wortlisten, `kind` CHECK `freq`\|`key`\|`hapax`, `UNIQUE(book_id, term)`, `first_page_id` → `pages` **SET NULL** |
| `lexicon_ngrams` | Top-Wendungen, `UNIQUE(book_id, phrase)`, `first_page_id` **SET NULL** |
| `chapter_lexicon` | Kapitel-Band, `chapter_id` PK → `chapters` CASCADE, `position` = Buchreihenfolge |
| `figure_idiolect` | Idiolekt, `figure_id` PK → `figures` CASCADE, `terms_json` |

`lexicon_terms.novel`/`sort_rank` halten Auswahlmerkmal und Rang der Einmalwörter —
die Karte zeigt die Reihenfolge, nach der ausgewählt wurde, statt sie in SQL
nachzubauen (SQLite sortiert binär, die Auswahl mit `localeCompare`). Kapitel und
Figuren, die zwischen Analyse und Schreiben gelöscht wurden, fallen beim Schreiben
weg (Existenz-Check wie `_safePageId`).

`first_page_id` ist ein Sprungziel, kein Inhalt — darum SET NULL: verschwindet die
Seite, bleibt die Zahl bis zum nächsten Scan gültig. Der Schreibpfad prüft
zusätzlich, ob die Seite noch existiert (`_safePageId`): der Scan läuft über
Minuten, und ein FK-Verstoss würde die ganze Transaktion verwerfen — also die
komplette Analyse. Ein fehlendes Sprungziel kostet nur einen Klick.

Buch-skopiert, **nicht** user-skopiert: der Wortschatz ist eine Eigenschaft des
Textes, nicht des Betrachters. Zugriffsschutz über die Buch-ACL.

## Job + Cron

`POST /jobs/lexicon-scan` ([routes/jobs/lexicon-scan.js](../routes/jobs/lexicon-scan.js)),
Job-Typ `lexicon-scan`, Label `job.label.lexiconScan`. In der Job-Queue, obwohl es
kein `callAI` gibt — der Lauf kann Minuten dauern und muss abbrechbar sein (Muster
wie `motif-scan`/`beat-anchor`).

**Delta-Skip über die Eingangs-Signatur.** Zwei Signaturen:

- `content_sig` = SHA-1 über `LEXICON_VERSION` + alle `page_id@chapter_id:updated_at`
  **in Leserichtung** (Umsortierung verschiebt die MATTR-Fenster). Das Kapitel
  gehört dazu, weil Ziehen im Baum (`db/book-order.js#materializeTree`) die
  Kapitelzuordnung ändert, ohne `updated_at` zu berühren: wandert der letzte
  Abschnitt eines Kapitels an den Anfang des nächsten, bleibt die Leserichtung
  gleich, Kapitel-Band und Streuung nicht. Der reine Textstand.
- `input_sig` = SHA-1 über `content_sig` + Namensliste + Figuren + Fingerabdruck der
  Referenz (`book_id:content_sig` der übrigen Bücher, `referenceFingerprint`).
  **Nur sie entscheidet über den Skip.** Ohne Namen bliebe eine neu angelegte Figur
  in den Lieblingswörtern, bis jemand eine Seite ändert; ohne Referenz bliebe ein
  Buch, das in einer frischen Installation vor allen anderen gescannt wurde, für
  immer ohne Keyness.
- Der Fingerabdruck nimmt bewusst die **Text**-Signatur der anderen Bücher, nicht
  deren `input_sig`: sonst hinge jedes Buch an den Referenzen der anderen, und zwei
  Bücher desselben Autors würden sich gegenseitig jede Nacht neu anstossen.

**Der manuelle Knopf setzt `force`**, sonst quittiert er mit „unverändert" und der
Autor sieht nichts passieren.

Die Signatur rechnet [lib/lexicon-scan-inputs.js](../lib/lexicon-scan-inputs.js) —
**eine** Rechnung für Job, Nacht-Cron und Lesepfad. Der Lesepfad liefert daraus
`outdated` (Text, Namen, Sprache oder Referenz seit dem Scan geändert).

**Tagesverlauf:** `book_stats_history` trägt `mattr`/`mtld`/`lex_density`/
`hapax_ratio` und `unique_words` (= `types`). Der Sync stempelt seine Tageszeile mit dem Stand des letzten Scans
(`stampLexiconHistory`), der Scan überschreibt sie danach mit dem frischen Stand.
MATTR und Hapax-Quote nur mit vollem Fenster — der Sprung vom Ganztext- zum
Fensterwert sähe im Verlauf sonst wie eine Stiländerung aus. Die Hapax-Werte aus der
Zeit vor dem Fenster (Quote über den ganzen Text) hat Migration 0402 geleert: leer
statt falsch, wie 0353. Die Buchstatistik bietet die vier Werte als Kurven an.

**Cron:** hinter `syncAllBooks()` im nächtlichen 00:05-Block, **nicht** in der
`reindexAllBooks`-Kette — der Scan liest reinen Seitentext, keine Vektoren.
`scanAllBooks` rechnet die Eingangs-Signatur schon vor dem Einreihen und legt für
ein unverändertes Buch **keinen** Job an. **Why:** ein übersprungener Job schreibt
trotzdem `job_runs`, Nutzungs-Events und Ledger-Zeilen; auf Prod waren 264 von 376
Nachtläufen solche Leerläufe, und ein ruhendes Konto sah in den Auswertungen aktiv aus.

**Laufzeit** (gemessen, 900 Seiten / 2,6 Mio Zeichen HTML / 607k Token): ~1,4 s,
~100–130 MB Heap-Spitze. Der Speicher-Höhepunkt ist die unbeschnittene Bigramm-Map;
Level 3+ bleiben durch Apriori klein. Der Scan rechnet als Aufgabe `analyzeLexicon` im
Worker ([lib/worker-task.js](../lib/worker-task.js)); ein Abbruch beendet den Worker.

## Frontend

Karte `wortschatz` — [public/js/cards/wortschatz-card.js](../public/js/cards/wortschatz-card.js),
Methods [public/js/book/wortschatz.js](../public/js/book/wortschatz.js), Partial
[public/partials/wortschatz.html](../public/partials/wortschatz.html), CSS
[public/css/analysis/wortschatz.css](../public/css/analysis/wortschatz.css),
Route `#book/:id/wortschatz`, Lesepfad `GET /lexicon/:book_id`.

Das Kennzahlen-Grid **wiederverwendet** `.overview-grid`/`.overview-tile` aus
`book-overview/`; alle drei Ranglisten sind `sortableTable`.

**Keyness-Färbung** (`wsKeynessClass`): unter |G²| 3,84 (p < 0,05) gedämpft
(`--weak`) — in **beide** Richtungen dieselbe Schwelle; darüber „auffällig häufig"
bzw. „gemieden", stark ab 15. Ein Wert knapp unter null ist Rauschen, kein Meiden.

**Zweiter Leser: Wortschatz-Tile der Buch-Übersicht**
([book-overview/wortschatz.js](../public/js/book-overview/wortschatz.js),
[bookoverview-wortschatz.html](../public/partials/bookoverview-wortschatz.html)).
Liest dieselbe Antwort von `GET /lexicon/:book_id` und zeigt MTLD (ersatzweise
MATTR) mit dem Peer-Median. Dieselben Regeln wie die Karte: `null` ist „–", nie 0;
MATTR ohne volles Fenster bekommt keine Peer-Zeile; `peers: null` heisst „kein
Vergleich". Ohne Scan (`stats: null`) ein Hinweis-Tile. Klick öffnet die Karte nur
ab `editor` (Rolle der Karte) — die Übersicht sieht schon ein `viewer`.

Die Ranglisten liegen als Fragmente daneben (`wortschatz-terms.html`,
`-phrases.html`, `-hapax.html`) und kommen über den **String-Include**
(`<!-- @include … -->`) herein, nicht über den DOM-Placeholder: der Einhängepunkt
steckt in einem `<template x-if>`, und `querySelector` steigt nicht in
Template-Content ab. Reiter `terms` | `phrases` | `hapax` | `cloud` | `chapters` | `figures`.

### Vierter Reiter: Wortwolke

[public/js/book/wortschatz-cloud.js](../public/js/book/wortschatz-cloud.js),
Fragment [wortschatz-cloud.html](../public/partials/wortschatz-cloud.html),
Layout via d3-cloud (ESM-Build, lazy per `loadWordCloud()` in
[lazy-libs.js](../public/js/lazy-libs.js)): je Wort ein Sprite, platziert
grösstes zuerst in einem festen Kasten (`overflow(false)`), in Häppchen über
mehrere Ticks — ein Moduswechsel bricht den laufenden Lauf ab.

Die Wolke fügt **keine eigene Auswahl** hinzu: sie zeichnet dieselben
`lexicon_terms`-Zeilen wie die Tabellen, nur nach Gewicht skaliert. Zwei Modi,
weil die Wortliste zwei Auswahlachsen hat:

- **Häufigkeit** — Grösse ∝ `count`.
- **Auffälligkeit** — Grösse ∝ |`keyness`|; das Vorzeichen geht in die Farbe
  (kursiv/grau = auffällig **gemieden**). Ohne Referenzkorpus ist der Modus
  gesperrt statt leer, mit Begründung im Tooltip.

Drei Entscheidungen, die den Unterschied machen:

- **Wurzelskala statt linear.** Die Häufigkeitsverteilung eines Buchs ist
  zipfverteilt; linear skaliert erdrückt das häufigste Wort alle anderen.
- **Deterministisch.** d3-cloud würfelt per Default (`Math.random`) — dieselbe
  Analyse ergäbe bei jedem Öffnen ein anderes Bild, und zwei Scans wären nicht
  vergleichbar. Darum fixer `random()` und indexbasierte Rotation.
- **Der Deckel wird ausgewiesen.** d3-cloud lässt Wörter weg, für die kein Platz
  war; die Zahl steht unter der Wolke. Dieselbe Regel wie bei `hapax_listed` —
  ein stillschweigend gekürzter Ausschnitt liest sich als Vollständigkeit.

Klick auf ein Wort springt zu `first_page_id` und sucht dort `first_form` (die
Form an der Fundstelle, nicht die angezeigte Grundform), wie in den Tabellen.

Die Einmalwort-Zeilen bekommen im Frontend die Wortlänge als eigenes Feld (`len`)
— die einzige Zahl, nach der sich diese Liste sortieren lässt, die Häufigkeit ist
per Definition überall 1. Der Getter ist memoisiert (Vergleich auf die Array-
Referenz), sonst baut er bei jedem Render ein neues Array und `sortableTable`
sortiert jedes Mal neu.

**Selbst auffrischen.** Meldet der Lesepfad `outdated` oder `stale`, misst die Karte
selbst neu (`_wsMaybeAutoScan`, Status `wortschatz.autoRefresh`) — nur mit
Scan-Recht (`canScan`, ab `lektor`), höchstens einmal je gespeichertem Stand und
nicht öfter als einmal pro Minute. Ohne Scan-Recht steht stattdessen der Hinweis
`wortschatz.outdated` im Kopf. **Why:** auf Prod klickte die Hauptnutzerin in jedem
zweiten Aufruf sofort „Neu analysieren" (6 von 12) — die Karte sagte nicht, ob die
Zahlen zum Text passen; ein Scan dauert im Mittel 1,4 s. Die Übersichts-Kachel
rechnet `outdated` nicht (`?summary=1`), sie lädt bei jedem Buchwechsel.

Welcher Reiter angezeigt wird, meldet das Nutzungs-Event `wortschatz.tab`
([usage-events.md](usage-events.md)).

**Die Analyse-Version kommt vom Server** (`thresholds.version` + `stale`-Flag), das
Frontend hält **keine Kopie**. Dieselbe Regel gilt in der Stil-Karte: dort liefert
`/history/style-stats` das `needsSync`-Flag mit, gerechnet gegen
`lib/page-index.js#METRICS_VERSION` — die Karte kennt die Zahl nicht und kann
darum nicht gegen sie driften.

## Kapitel-Band (Reiter „Kapitel")

[lib/lexicon/chapters.js](../lib/lexicon/chapters.js). Dieselben Diversitätsmasse
pro Kapitel — eigener Pass über die Token-Sequenz jedes Kapitels (Seiten in
Leserichtung aneinandergehängt), kein Aggregat über Seitenwerte. Seiten ohne Kapitel
zählen nur buchweit.

**Burrows's Delta gegen das Durchschnittskapitel:** Merkmale sind die 150 häufigsten
Wortformen des Buchs, **mit** Funktionswörtern (sie tragen die Stilsignatur und sind
thematisch neutral). Relative Häufigkeiten je **Delta-Einheit** werden über die
Einheiten z-standardisiert; Delta = Mittel der |z|. `delta_top` hält die stärksten
Merkmale mit Vorzeichen; die Karte zeigt sie als „öfter: … · seltener: …". Ohne
Begründung wäre die Zahl eine Behauptung.

**Delta-Einheiten** (`_deltaUnits`): unter `DELTA_MIN_TOKENS` (1500) ist eine
relative Häufigkeit Rauschen. Darum:

- Ein Kapitel ab 1500 Token ist seine eigene Einheit.
- Kürzere Kapitel werden mit ihren **direkten Nachbarn in Leserichtung** gierig zu
  Blöcken ab 1500 Token gebündelt. Ein langes Kapitel unterbricht den Lauf — ein
  Block ist eine zusammenhängende Textstrecke.
- Ein zu kurzer Rest am Laufende geht in den vorigen Block desselben Laufs, nie in
  ein langes Kapitel (das behält sein eigenes Delta). Hat ein Lauf keinen vollen
  Block (kurze Kapitel zwischen zwei langen, zusammen unter 1500), bleiben seine
  Kapitel ohne Delta.
- Delta gibt es erst ab `DELTA_MIN_CHAPTERS` (3) Einheiten — mit zwei ist jede gleich
  weit von der Mitte. Darunter zeigt die Karte den Hinweis `wortschatz.chapters.noDelta`.

Ein Buch aus lauter langen Kapiteln rechnet damit genau wie ohne Bündelung. Die
übrigen Kennzahlen (Wörter, MATTR, MTLD, Dichte) bleiben **je Kapitel**; nur das
Delta gilt für den Block. Jede Kapitelzeile trägt darum `delta`/`delta_top` ihrer
Einheit und `delta_block` = `{ first, last, chapters, tokens }` (`first`/`last` =
1-basierte Position in Leserichtung) bzw. `null` für ein einzeln gemessenes Kapitel.
Gespeichert im JSON von `chapter_lexicon.delta_top_json` als `{ top, block }` — keine
eigene Spalte.

Die Karte bleibt bei **einer Zeile je Kapitel** (die übrigen Spalten gelten pro
Kapitel): ein gebündeltes Kapitel zeigt das Block-Delta mit Stern (Tooltip: Spanne,
Kapitelzahl, Wörter), die Begründung beginnt mit der Spanne «Kap. 12–14»
(`wortschatz.chapters.block`), und über der Tabelle steht `wortschatz.chapters.blockNote`.

Hervorgehoben wird **relativ** (Delta > Mittel + 1 Standardabweichung der
Einheiten — ein Block zählt einmal, nicht je Kapitel), weil Delta keinen festen
Normalbereich hat.

**Welche Kapitel zählen:** der Scan liest `bookTree` + `flattenTree`, also den ganzen
Baum inklusive Unterkapitel und vom Export ausgeschlossener Kapitel. Jedes Kapitel
mit eigenen Abschnitten ist eine Zeile (Abschnitte eines Unterkapitels zählen zum
Unterkapitel, nicht zum Oberkapitel); ein Kapitel, das nur Unterkapitel gliedert,
hat keine eigene Zeile.

## Figuren-Idiolekt (Reiter „Figuren")

[lib/lexicon/idiolect.js](../lib/lexicon/idiolect.js). Wortschatz der wörtlichen Rede
je Figur. Dialog-Erkennung und Namensmuster kommen **injiziert** aus
[lib/page-index.js](../lib/page-index.js) (`findDialogRanges`,
`buildFigureNamePatterns`) — dieselbe Regel wie Stil-Metriken und
Figuren-Erwähnungen, ohne dass das pure Modul die DB lädt.

**Erkannte Rede:** «…», »…«, „…“, “…”, "…", ‹…›, ‚…‘, Gedankenstrich am
Zeilenanfang, „sagte: …" — und britisch ‘…’. Weil ’ zugleich Apostroph ist (don’t,
James’, ’tis), öffnet ‘ nur nach Leerraum, Zeilenanfang oder öffnendem Zeichen, und
ein ’ schliesst nur, wenn kein Buchstabe folgt; bevorzugt der erste Schliesser mit
Satzzeichen davor, damit „‘It’s James’ hat, isn’t it?’" nicht nach „James’" endet.
Gerade einfache '…' bleiben aussen vor — dort ist jeder zweite Treffer ein Apostroph.

**Sprecherzuordnung vorsichtig:** ein Absatz wird einer Figur nur zugeordnet, wenn
in seinem **Erzähltext** (alles ausserhalb der Rede) genau **eine** Figur genannt ist.
«Genannt» nach der gemeinsamen Namensregel (`nameMatcher` in
[lib/figure-name-patterns.js](../lib/figure-name-patterns.js)): Name, Kurzname,
Namensteile, weitere Rufnamen und Aliasse der Figur, als ganzes Wort und gross
geschrieben — «ich weiss» nennt nicht Anna Weiss. Die Absenderzeile eines Verlaufs
prüft `senderMatcher`: ganzes Wort, ohne Gross/Klein (sie enthält nur den Namen).
Ein Name in der Rede („»Anna, komm!«") ist kein Sprecher. Lieber weniger Rede als
falsch zugeordnete — ein falscher Satz macht aus zwei Stimmen eine. Folge: Ich-Erzähler
und Wechselrede ohne Inquit-Formel bleiben unzugeordnet. Der zugeordnete Anteil steht
als `book_lexicon.idiolect_coverage` über der Tabelle.

**Nachrichtenverlauf** ([nachrichtenverlauf.md](nachrichtenverlauf.md)): jede Nachricht
ist eine Äusserung, der Sprecher kommt aus der **Absenderzeile**, nicht aus dem
Erzähltext. Eine Nachricht gehört der Figur, die die geltende Absenderzeile ihrer Seite
nennt (genau eine, gleiche Namensmuster); ein Absender steht auf der Seite der Nachricht
unter ihm und gilt bis zum nächsten Absender derselben Seite im selben Verlauf, auch über
Nachrichten der anderen Seite hinweg. Ohne Absender ihrer Seite bleibt eine Nachricht
unzugeordnet — bei **ausgehenden** der Regelfall: wem das Telefon gehört, steht nur da, wo
der Autor einen Namen darübersetzt. Alle Nachrichten zählen als Rede
in die Abdeckung; als Erzähl-Absatz läuft eine Verlaufszeile nicht zusätzlich durch die
Inquit-Regel (`msgUtterances` in [idiolect.js](../lib/lexicon/idiolect.js)).

Gleichnamige Figuren (Kopien desselben Stammeintrags unter verschiedenen Konten)
bilden eine Gruppe und bekommen dieselbe Zeile; der Lesepfad zeigt die Figuren des
Betrachters, ersatzweise die des Besitzers. Eine Figur braucht mindestens
`IDIOLECT_MIN_TOKENS` (150) zugeordnete Wörter. **Typische Wörter** = Keyness der Rede
einer Figur gegen die Rede **aller anderen** Figuren (nicht gegen das Buch), gezählt
nach **Grundform** wie die Wortlisten (`termOf` aus den Formen der Grundformen,
`_formToTerm`) — „ging", „gehe", „gegangen" erreichen einzeln die
Mindesthäufigkeit nicht, zusammen als „gehen" schon. Types, MATTR und MTLD der Rede
bleiben Wortform-Masse.

## Pflicht-Invarianten

1. **`LEXICON_VERSION` erhöhen**, wenn sich Tokenisierung, Masse oder Auswahlregeln
   ändern — sonst bleiben alte Werte stehen (die Version steckt im `content_sig`).
2. **Kein Frontend-Spiegel der Version.** Sie wird im Payload mitgeliefert.
3. **Nie inkrementell schreiben.** Full-Replace in einer Transaktion.
4. **`NULL` nicht zu 0 machen.** Nicht messbar ≠ null gemessen; die Karte zeigt „–".
5. **`mattr_window` mit ausliefern und auswerten.** Ohne den Hinweis sieht ein
   nicht längenrobuster Wert aus wie ein robuster.
6. **Eigennamen aus der Wortliste, aber in die Dichte.** Zwei verschiedene Fragen.
7. **n-Gramme überspannen keine Segment-/Blockgrenze.**
8. **Der Job schreibt nie in `pages`.** Rein ableitend.
9. **Auswahl nach Keyness nur mit `refUpper`.** Die Schranke summiert pro Buch, in
   dem der Term fehlt; ohne sie wählt die Liste bevorzugt Terme, deren Auffälligkeit
   nur aus der Kappung der Referenz stammt.
10. **Gedeckelte Liste zeigt ihren Deckel.** Einmalwörter kommen mit
    `hapax_listed`, der Idiolekt mit `idiolect_coverage`; ein Ausschnitt ohne diese
    Zahl liest sich als Vollständigkeit.
11. **`kind` ist der Diskriminator, kein Sentinel.** Ein Einmalwort ist nicht „ein
    Lieblingswort mit `count = 1`" — die drei Sorten haben verschiedene
    Auswahlregeln und verschiedene Reiter.
12. **Skip nur über `input_sig`.** Alles, wovon das Ergebnis abhängt (Text, Namen,
    Sprache, Referenz-Textstände), gehört hinein; der Referenz-Fingerabdruck nimmt die
    `content_sig` der anderen Bücher, nie deren `input_sig`.
13. **Was aus anderen Büchern stammt, sieht nur der Besitzer** (Keyness, `key`,
    `novel`, Mediane).
14. **Referenz und Mediane nur gleicher Sprache.** Gefiltert über
    `book_lexicon.language` (Sprache des Scans), nie über die aktuelle Einstellung.
    Die Mediane zusätzlich nur gleichen Buchtyps.
15. **Fenstermasse nur mit vollem Fenster vergleichen.** MATTR und Hapax-Quote
    gehen in Mediane, Verlauf und Autorenprofil nur mit `mattr_window` ≥ Fenster ein.
16. **Namensliste nur aus Eigennamen** ([lib/proper-names.js](../lib/proper-names.js)),
    gemeinsam mit dem Stil-Index — nie Szenentitel, nie Beschreibungen.
17. **Lexikon-Update = `LEXICON_VERSION` erhöhen.** Ein neues `german.dict` ändert
    Grundformen und `freq_json`, ohne dass sich Text oder Namen ändern.
18. **Verlauf und Mediane nur aus Wortform-Massen.** `lemma_*` sind Zusatzwerte;
    ein Wechsel der Basis machte alte Snapshots unvergleichbar.

## Später (nicht gebaut)

- Frequenzband-Abdeckung (Lexical Frequency Profile) + Keyness gegen ein externes
  Referenzkorpus — braucht eine Frequenzliste als Asset (Lizenz klären).
