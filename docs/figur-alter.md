# Alters-Analyse der Figuren (Reiter „Alter" der Figuren-Karte)

Beantwortet **„wie alt ist diese Figur im Buch"** — als Tabelle über alle Figuren,
filterbar nach Figurentyp und Kapitel (Figuren mit Auftritt im Kapitel; die Alterswerte bleiben die des ganzen Buchs), mit Belegstelle im Manuskript.

**Stichtag:** Jahr (+ optional Monat) über der Tabelle blendet die Spalte «Alter ‹Stichtag›» ein — für jede Figur mit bekannter Geburt, gerechnet in [book/age-at.js](../public/js/book/age-at.js) (dieselbe Rechnung wie `get_figure_age` im Buch-Chat). Die Geburt liefert `GET /figures/:book_id/alter` als `geburten` (fig_id → `{ y, m, d, quelle }`, Vorrang aus [lib/figure-birth.js](../lib/figure-birth.js)). Ohne Monat auf einer Seite bleibt das Alter eine Spanne. Hat das Buch ein Schulsystem, steht daneben die Klasse am Stichtag ([figur-lebenslauf.md](figur-lebenslauf.md#schullaufbahn)), ausserhalb der Schulzeit «noch nicht eingeschult» bzw. «Schule abgeschlossen (Jahr)». Filter «Nur am Stichtag lebend» blendet Figuren ohne Geburt, noch Ungeborene und Verstorbene aus. Er steht nur mit Stichtag in der Auswahl; wird der Stichtag entfernt (× oder leeres Jahresfeld), fällt der Filter mit zurück auf «alle».

**Tätigkeit am Stichtag:** mit Stichtag zusätzlich die Spalte «Tätigkeit» — Berufsstationen und Hobbys, die an diesem Tag liefen, gerechnet in [book/figure-stationen.js](../public/js/book/figure-stationen.js)#`stationenAm` (dieselbe Rechnung wie `get_figure_age`); «(?)», wenn nur das Ende bekannt ist ([figur-lebenslauf.md](figur-lebenslauf.md#berufsweg-und-hobbys)).

**Schulzeit** (nur mit Schulsystem, unabhängig vom Stichtag): Zeiträume je Stufe, «Primarschule 1991–1997 · Bezirksschule 1997–2000», aus `schulZeiten` in [book/school-path.js](../public/js/book/school-path.js) — dieselbe Rechnung wie die Klasse am Stichtag und `get_figure_age` (`schulweg.schulzeit`). Ist der Geburtstag relativ zum Einschulungs-Stichtag unbekannt, steht «≈» davor und der Tooltip nennt beide Einschulungsjahre.

**Geburtsjahr-Widerspruch:** nennen Steckbrief, Geburts-Ereignis und Alters-Index verschiedene Jahre, trägt die Geburtsjahr-Zelle «prüfen», der aufgeklappte Bereich nennt alle Quellen (`geburten[fig].widerspruch`); gerechnet wird mit der ersten. Ein Indexjahr mit Quelle `kuratiert`/`zeitstrahl` ist nur eine Kopie jener Quelle vom Zeitpunkt des Laufs und zählt neben einer heutigen Angabe nicht als Widerspruch ([lib/figure-birth.js](../lib/figure-birth.js)#`birthCandidates`, gilt auch für `get_figure_age` und den Figuren-Block der Chats). Der Filter «Nur Widersprüche» schliesst diesen Fall ein.

**Unbestätigtes Geburtsjahr:** steht im Steckbrief ein Jahr, das die letzte Komplettanalyse nicht mehr fand (`geburtstag_unbestaetigt`, [komplett.md](komplett.md)), trägt die Zelle ebenfalls «prüfen», und der aufgeklappte Bereich sagt warum. Der Filter «Nur Widersprüche» schliesst es ein.

**Verstorben:** `figures.verstorben` (Schalter) und `figures.todestag` (freies Datum wie das Geburtsdatum) pflegt der Autor im Steckbrief; ein Datum setzt den Schalter, ausgeschaltet fällt das Datum ([db/figures/patch.js](../db/figures/patch.js)). Gelesen von [lib/figure-death.js](../lib/figure-death.js). Nach dem Tod altert die Figur nicht weiter: am Stichtag steht «† 1972, mit 45», Klasse und Tätigkeit entfallen (`totAm` in [age-at.js](../public/js/book/age-at.js), dieselbe Regel in `get_figure_age`), das Ankerjahr des gerechneten Alters ist auf das Todesjahr gedeckelt (`computeFigureYears`), und «Nur am Stichtag lebend» blendet sie aus. Im Todesjahr selbst gilt sie ohne Monat als lebend. Die Schulzeit endet im Todesjahr (`schulZeiten`), im Lebenslauf trägt ein Ereignis nach dem Tod nur das Jahr statt eines Alters. Ohne Datum bleibt offen, wann sie starb: «45, falls noch am Leben». **Why nur der Autor:** Todes-Ereignisse des Zeitstrahls hängen auch an Angehörigen («Tod des Vaters» an der Tochter); daraus abgeleitet stürbe die falsche Figur. Die Komplettanalyse lässt beide Felder unberührt.

**Laden:** Hinweise und Tabelle erscheinen erst, wenn Katalog, Alters-Index und Schulwege geantwortet haben (`figurenAlterBereit` in [book/figuren-tab-daten.js](../public/js/book/figuren-tab-daten.js)), bis dahin steht das Lade-Skelett. Der Lebenslauf wartet zusätzlich auf die Stationen, weil sie mitbestimmen, wer zur Wahl steht.

## Warum neben der Komplettanalyse

Die Komplettanalyse extrahiert `figures.geburtstag` und die datierten Ereignisse als
Nebenprodukt eines teuren Gesamtlaufs. Wer danach weiterschreibt, hat ein Alter auf
dem Stand von damals — **und sieht das nicht**. Dieser Job ist klein genug für einen
Knopfdruck und liest den heutigen Text. Ausserdem reiht ihn die Komplettanalyse nach
dem Katalog als eigenen Job ein (Schritt `figurAlter` im Lauf-Umfang, Default an,
[docs/komplett.md](komplett/pruefung.md#katalog-und-prüfung-sind-zwei-jobs)) — dann **ohne**
`force`: hat sich weder Text noch Figurenstamm geändert, greift der Delta-Skip und der
Lauf kostet keinen Call. Umgekehrt weist `POST /jobs/figur-alter` einen Start ab, solange
eine Komplettanalyse läuft (`409 KOMPLETT_ANALYSIS_RUNNING`, die Karte zeigt die
Meldung): sie schreibt Figurenstamm und Zeitstrahl gerade neu.

## Drei Schichten, in dieser Reihenfolge

| # | Wer | Was | Wo |
|---|-----|-----|----|
| 1 | deterministisch | **Kandidatensätze**: Muster (Ziffer, Zahlwort, Ordinal-Geburtstag, Geburtsjahr in beiden Leserichtungen, Apposition «Thomas, 37 Jahre,», «fünf geworden», «mit dreissig», englische Formen) + Figurenname (inkl. weitere Rufnamen) im Satzfenster, inkl. Pronomen-Anschluss aus dem Vorsatz und Ich-Erzählstimme | [lib/figure-age/patterns.js](../lib/figure-age/patterns.js), [scan.js](../lib/figure-age/scan.js) |
| 1b | deterministisch | **semantische Nachlese** (`semanticQuery`) für Figuren, bei denen die Muster wenig finden — „wie alt ist X" trifft ein Embedding-Index besser als eine Wortsuche. Die Passage (bis ~1500 Zeichen) wird per `passageStellen` auf den **Satz mit der Angabe** zugeschnitten, nicht auf ihren Anfang; die Figur muss in der Passage genannt sein. Non-fatal ohne Index | [routes/jobs/figur-alter.js](../routes/jobs/figur-alter.js) |
| 2 | Modell | **was behaupten diese Sätze** — ein Call pro Figuren-Bündel. Nur das Modell sieht, dass „an ihrem sechzehnten Geburtstag" ein Alter nennt und „1912 kehrte sie zurück" nur ein Bezugsjahr | [prompts/figur-alter.js](../public/js/prompts/figur-alter.js) |
| 3 | deterministisch | **Zitat nachschlagen, Zahl prüfen, Spanne bilden, Widerspruch melden** | [lib/figure-age/consolidate.js](../lib/figure-age/consolidate.js) |

**Das Modell rechnet nicht und rät nicht.** Sein Schema kennt kein Feld für ein
geschätztes Alter: ein Sprachmodell schätzt das Alter jeder Figur, nach der man
fragt, und in einer Tabelle sieht die Schätzung aus wie ein Befund. Gefragt ist nur,
was im vorgelegten Satz **steht** — samt wörtlichem Zitat.

## Zwei Prüfungen, ohne die das Feature nichts wert wäre

1. **Zitat-Prüfung.** Das Zitat muss in einer der **vorgelegten** Stellen dieser Figur
   stehen (normalisierter Vergleich). Gleiche Haltung wie bei den Belegzitaten der
   Bewertung ([lib/quote-verify.js](../lib/quote-verify.js)), hier nur mit engerem
   Heuhaufen.
2. **Zahl-Prüfung.** Der gemeldete Wert muss im Zitat vorkommen — als Ziffer **oder**
   als Zahlwort (`numbersIn`). Ohne diese Prüfung wandern gerechnete und geratene
   Werte als „belegt" in die Tabelle.

Davor fallen Zitate unter acht Zeichen (ein blosses „zwölf" steht in jeder Stelle) und
unplausible Werte (`isPlausibleWert`: Alter 0–130, Geburts-/Todesjahr 1000–2999 — ein
„Geburtsjahr 12" ergäbe sonst ein gerechnetes Alter von 1900 Jahren). Der unbestimmte
Artikel („ein", „eine", „einen" …) zählt in `numbersIn` nicht als Eins, ein Ordinalwort
nur vor „Geburtstag"/„Lebensjahr" („erst" ist sonst eine Eins, das Verb „achten" eine Acht).

**Bezugsjahr nur aus der Stelle.** Das `bezugsjahr` eines Funds bleibt nur stehen, wenn
die Jahreszahl in der vorgelegten Stelle steht (und 1000–2999 ist); sonst fällt das
Jahr weg, der Fund bleibt. Ein aus dem Kontext erschlossenes Jahr wäre eine Rechnung des
Modells — und die Rechnungsprüfung meldete daraus einen Widerspruch, den es im Text
nicht gibt. Die Spanne der erzählten Zeit steht im Prompt nur zur Orientierung.

Die Verwerfungs-Zähler stehen im Job-Ergebnis (`verworfen.zitat` / `.zahl` / `.wert` /
`.figur` / `.bezugsjahr`) und im Log — ein stiller Filter liest sich wie „mehr gab es nicht". `.wert`
zählt auch eine ungültige `art` und einen fehlenden Zahlenwert; `.zitat` nur Zitate, die
zu kurz sind oder in keiner vorgelegten Stelle stehen; `.figur` auch Funde zu einem Namen,
den zwei Figuren tragen (Vollname wie Kurzname) — zugeordnet wird nur Eindeutiges.

**Sprungziel.** Das Modell nennt zu jedem Fund die Nummer der Stelle (`stelle`, „2.3"
wie im Prompt). Steht dasselbe Zitat in mehreren vorgelegten Stellen, bestimmt sie die
Seite; ohne passende Nummer gilt die erste Fundstelle.

## Satzfenster

`splitSentences` schneidet **nicht** an einem Punkt hinter einer ein- bis dreistelligen
Zahl, wenn danach ein kleingeschriebenes Wort, ein Monatsname oder ein Ordinal-Bezugswort
(Geburtstag, Lebensjahr, Jahrhundert, Jahrestag, Klasse, Stock, Mal, Weltkrieg …)
folgt oder ein Artikel/eine Präposition davor steht (Regel
[shared/abbreviation-dot.js](../public/js/shared/abbreviation-dot.js), eine mit allen
Satzzerlegungen ausserhalb der stabilisierten Module) („am 3. Mai 1850", „zum 40. Geburtstag", „die 3. von vier"), und
nicht hinter Abkürzungen und Initialen („geb. 1850", „Dr. Berg") — genau dort stehen
Geburts- und Altersangaben. Vor jedem anderen grossgeschriebenen Wort ist der Punkt
Satzende („Anna war 12. Peter war 40." sind zwei Sätze), sonst teilten sich zwei
Altersangaben ein Fenster.
Ein Datum in Ziffern („12.03.1950", „12. 3. 1950") trennt ebenfalls keinen Satz — sonst
stünde „geboren" ohne seine Jahreszahl und der Name ohne beides da. Eine Jahreszahl am
Satzende bleibt eine Grenze. Ordinal-Geburtstage werden als ganzes
Wort zerlegt („dritten", „ersten", „zwanzigsten", „einundzwanzigsten").

**Absatzgrenzen sind Satzgrenzen.** Der Job baut den Seitentext mit `htmlToTextForPrompt`
(Blockgrenzen als Umbruch, rohe Umbrüche im Quell-HTML vorher eingeebnet), nicht mit dem
einzeiligen `htmlToText` — sonst klebte eine Überschrift „Anna" oder eine Dialogzeile
ohne Schlusspunkt am nächsten Absatz und wurde zur direkten Nennung.

**Der Grobfilter** (`COARSE_RE`, [patterns.js](../lib/figure-age/patterns.js)) vor den
Mustern muss jede Form durchlassen, an der ein Muster greift — auch das blosse Zahlwort
(„Sie war damals zwölf", „im Alter von vierzig"). Er liegt darum neben den Mustern, nicht
im Scan. Das Kopula-Muster kennt `war/ist/wird/werde/…` mit bis zu zwei Zeitadverbien,
Ziffer und Zahlwort, Deutsch und Englisch, und lässt Mengen („12 Minuten", „12.30 Uhr")
und Jahreszahlen liegen. Englisches „am" gilt nur als „I am"/„I'm" — allein griffe es in
jedem deutschen Datum („am 12. Mai").

**Fenster um die Angabe.** Ein Kandidatensatz geht mit höchstens 320 Zeichen an das
Modell, geschnitten um die (erste harte) Angabe, nicht ab dem Satzanfang: ein langer
Vorsatz („Figur steht im Satz davor") verdrängte die Zahl sonst, und die Zitat-Prüfung
verwürfe ein korrektes Zitat (`clipSatz`, [scan.js](../lib/figure-age/scan.js)). Die
nächste Nennung der Figur kommt mit, wenn sie ins Fenster passt; geschnitten wird an
Wortgrenzen ohne Auslassungszeichen.

**Nachrichtenverläufe** ([nachrichtenverlauf.md](nachrichtenverlauf.md)) laufen nicht durch
das Satzfenster: Chat-Zeilen tragen selten Satzzeichen und klebten sonst an Absenderzeile,
Nachbarnachricht und Erzählsatz — „bin jetzt 18 jahre alt" vor „Anna legte das Handy weg."
wurde zur direkten Angabe über Anna. Der Job liest das Seiten-HTML (`loadPageContents`
mit `keepHtml`); der Erzähltext läuft **ohne** Verlauf durch `scanPage` (auch als Live-Text
der semantischen Nachlese), jede Nachricht einzeln durch `scanMsgUtterances`
([scan.js](../lib/figure-age/scan.js)): eine im Text genannte Figur ist direkt gemeint, der
Absender aus der geltenden Namenszeile seiner Seite ([html-text.js](../lib/html-text.js)#`msgUtterances`)
indirekt; der Satz trägt ihn als „Name: …" voran. Nachrichten ohne Namenszeile ihrer Seite —
meist die ausgehenden — ergeben nur mit Figur im Text etwas — kein Rückgriff auf den Satz
davor, denn wem das Telefon gehört, steht nur in einer Namenszeile.

**Apposition und Kurzformen.** «Thomas, 37 Jahre, Schweizer» (Profil-, Besetzungs-,
Zeitungsstil) greift nur, wenn hinter «Jahre» die Apposition endet (Komma, Klammer,
Satzende) — «zwei Jahre später» ist eine Dauer. «Anna (12)» nur direkt hinter einem
Namen, schwach. «ist Lotti fünf geworden»: Zahl direkt vor «geworden», das Subjekt darf
dazwischen stehen. «mit dreissig» ohne «Jahren» nur, wenn kein Substantiv folgt
(«mit drei Freunden») und keine Einheit (km, kg …); schwach, das Modell entscheidet.

**Ich-Erzählstimme.** Trägt genau eine Figur `ist_erzaehler` (Komplettanalyse, in der
Figurenkarte korrigierbar) und steht der Erzählstandpunkt nicht auf etwas anderem als
«ich», bekommt sie Angaben aus Sätzen ohne Namen: wenn die Angabe in der Erzählung steht
(nicht in direkter Rede, `findDialogRanges` — dort spricht eine andere Figur von sich)
und ein Ich-Pronomen der Erzählung den Satz trägt, im Satz selbst oder, wenn er keine
Figur nennt, im Satz davor. Die Stelle geht als indirekt mit Hinweis
«[Ich-Erzählstimme dieser Figur]» ans Modell. Bei mehreren Ich-Stimmen bleibt «ich»
mehrdeutig und unzugeordnet. **Weitere Rufnamen** (`weitere_namen`, «Lotti») und
**Aliasse** (`figure_aliases`, alter Name nach Umbenennen/Zusammenführen) zählen im
Namensindex wie der Kurzname ([lib/figure-name-patterns.js](../lib/figure-name-patterns.js)).
**Ein Namenstreffer beginnt gross** (`isNameCased`, dieselbe Regel wie im
Erwähnungs-Index): «Ich weiss es» nennt nicht Anna Weiss, «es dauerte lange» nicht Tom
Lange. Am Satzanfang («Lange dauerte es») bleibt der Fehltreffer.

## Bündel und Abbruch

Ein Bündel hat zwei Deckel ([shared/bundles.js](../routes/jobs/shared/bundles.js)#`bundleBlocks`):
die Eingabe (Zeichen der Stellen) und die geschätzte Antwort (Tokens je Figur und Stelle,
höchstens 60 % des Output-Caps) — ohne den zweiten passte ein ganzes Buch in ein Bündel,
und jeder Lauf zahlte einen abgerissenen Call. Schulweg- und Stationen-Vorschlag
schneiden ihre Bündel ebenso (`BUNDLE_OUT_TOKENS`), geben dem Call aber keinen eigenen
Antwort-Deckel mit: es gilt der des Modells.
Reisst ein Bündel trotzdem am Output-Cap (`aiTruncated`), wird es halbiert und erneut gestellt;
erst eine einzelne Figur, die allein nicht passt, beendet den Lauf mit Fehler. Ein
**Abbruch wirft** an jeder Schleife und unmittelbar vor dem Schreiben — der Lauf endet
`cancelled`, und der vorige Index bleibt stehen (ein Teilstand darf den Full-Replace nie
auslösen).

## Der gerechnete Wert hängt am Ankerjahr der Figur

`gerechnet` = `jahr_im_roman − geburtsjahr`, wobei `jahr_im_roman` das **jüngste
datierte Ereignis dieser Figur** ist ([lib/figure-years.js](../lib/figure-years.js)) —
nicht das Ende des Buchs. Eine Figur, die 1987 aus der Geschichte verschwindet,
während das Buch bis 2003 läuft, ist fünf und nicht einundzwanzig.
Ein Ereignis im Geburtsjahr oder davor ist **kein** Ankerjahr: ist die eigene Geburt
(oft nur aus „Jahrgang 1960") das jüngste datierte Ereignis, gälte die Figur sonst
als null Jahre alt. Sie zählt dann als undatiert und fällt aufs Buchende zurück.

Gerechnet wird mit dem Geburtsjahr **dieser Zeile** (Steckbrief › Text › Zeitstrahl-
Geburtsereignis), nicht mit dem fertigen `alter_im_roman`: das stützt sich auf das
Geburtsjahr des Zeitstrahls, und stünde in der Zeile eines aus dem Text, passten
Geburtsjahr und gerechnetes Alter nicht zusammen. Bei gleichem Geburtsjahr ist es
dieselbe Zahl wie im Figuren-Katalog. Ein **Todesjahr** aus dem Text deckelt das
Ankerjahr — eine Figur, an die 1990 noch erinnert wird, die aber 1950 starb, wird
nicht älter als bei ihrem Tod.

Die buchweite Jahresspanne (`bookYearSpan`) ist deshalb **nur Rahmen für den
Prompt** und geht nicht in die Verdichtung ein.

**Text gegen Rechnung** (`widerspruch.typ = 'rechnung'`): `gerechnet` gilt am Ankerjahr,
dem spätesten Punkt der Figur — eine Angabe aus Kapitel 1 ist damit nicht vergleichbar.
Nennt ein Beleg sein Bezugsjahr, wird dort gerechnet (`wert` gegen `bezugsjahr −
geburtsjahr`); ohne Bezugsjahr bleibt nur die Richtung: ist `gerechnet` kleiner als das
höchste Textalter, stimmt etwas nicht. Höher ist der Normalfall.

**Welches Text-Geburtsjahr zählt:** der erste als sicher gemeldete Fund, sonst der erste.

## Datenmodell (abgeleiteter Index, Full-Replace pro Lauf)

Ein Lauf ersetzt nur die Zeilen der **eigenen** Figuren (`figures.user_email`) — Figuren und Lauf-Kopf sind pro (Buch, User), ein buchweites Löschen räumte in einem geteilten Buch die Tabelle der anderen Mitarbeitenden ab.

- `figure_ages` — **eine Zeile pro Figur**: Altersspanne, Bezugsjahre, Geburtsjahr +
  dessen Quelle, `gerechnet`, Konfidenz, `widerspruch_json`.
- `figure_age_belege` — die Fundstellen: `art`/`wert`/`zitat`/`page_id` (Sprungziel).
- `figure_age_scans` — Lauf-Kopf pro Buch + User: „Stand vom", `content_sig` für den
  Delta-Skip, `embed_used`.

Schreibpfad ausschliesslich [db/figure-ages.js](../db/figure-ages.js)#`replaceFigureAges`
(eine Transaktion). Kein Delta: eine Figur, deren Altersangabe im Text gestrichen
wurde, müsste sonst aktiv gelöscht werden — und genau das vergisst man.

## Pflicht-Invarianten

- **`figures` wird nie geschrieben.** `geburtstag` gehört dem Autor. Weicht der
  Textfund davon ab, ist das ein **Befund** (`widerspruch.typ = 'geburtsjahr'`) und
  keine Korrektur. Beim Anzeigen gewinnt der Steckbrief.
- **Text und Rechnung bleiben zwei Angaben.** Die Spalte „Alter" zeigt die wörtliche
  Angabe; ohne eine solche den gerechneten Wert, mit seiner Herkunft gedämpft daneben.
  Weichen beide ab, steht „prüfen" direkt am Alter. Der aufgeklappte Bereich nennt den
  Widerspruch als Satz mit Zitat und Sprung (`figurenAlterBefunde`), dann Gerechnet,
  Bezugsjahr und Quelle (`figurenAlterFakten`), dann die Textstellen. **Why:** der
  Widerspruch ist der Mehrwert und darf nicht verschwiegen werden, die Rechnung dazu
  braucht man nur für die eine Figur, die man prüft.
- **Aufklappen lässt sich jede Zeile mit Textstelle, Rechnung oder Widerspruch**
  (`hatDetails`), nicht nur eine mit Textstelle.
- **Unbekanntes sortiert ans Ende**, in beide Richtungen (`sortableTable`-Typ
  `number-last`). `alter_sort` ist der angezeigte Wert, ob gelesen oder gerechnet.
- **Die Tabelle funktioniert ohne Lauf.** Ohne Alters-Index zeigt sie, was Steckbrief
  und Zeitstrahl hergeben (`alter_im_roman` aus [lib/figure-years.js](../lib/figure-years.js)),
  plus den Hinweis, dass noch nichts analysiert wurde. Der Knopf ergänzt, er schaltet
  nicht frei.
- **Ein Alter ist eine Spanne.** Angezeigt wird `12–19`, nicht `12`: die Figur ist im
  Buch nicht zwölf, sie wird zwischen zwölf und neunzehn. Darum verteilt
  `selectCandidates` die Stellen über den Buchbogen (erste und letzte immer) statt die
  ersten N zu nehmen — sonst steht dort das Alter aus Kapitel 1.
- **Konfidenz in drei Stufen, nicht als Kommazahl** — als Wort bei der Quelle im
  aufgeklappten Bereich. Eine Zahl wie `0.75` behauptet ohnehin eine Präzision,
  die eine Heuristik nicht hat.
- **Ohne Alter kein Bezugsjahr.** `jahr_im_roman` fällt für eine undatierte Figur
  auf das späteste Jahr des Buchs zurück; neben „unbekannt" wäre diese Jahreszahl
  eine Scheinantwort.
- **Zwei verschiedene Geburtsjahre im Text sind ein Befund** (`widerspruch.typ =
  'geburtsjahrText'`), genau wie die Abweichung vom Steckbrief. Gezählt wird das erste.
  Ohne Steckbrief-Eintrag gilt dasselbe für Text gegen Geburtsereignis im Zeitstrahl
  (`'geburtsjahrZeitstrahl'`); der Text gewinnt.
- **Ohne Lauf dieselbe Herkunft wie nach dem Lauf.** Ein Alter, das der Katalog aus dem
  Steckbrief-Geburtsjahr rechnet, heisst schon vor der Analyse „aus Geburtsjahr",
  nur eines aus dem Zeitstrahl-Geburtsereignis „aus Zeitstrahl" — sonst
  wechselte dieselbe Zahl mit dem ersten Lauf ihre Herkunft. Welches von beiden,
  sagt der Server: `geburtsjahr_quelle` (`'kuratiert'` | `'zeitstrahl'`) aus
  [lib/figure-years.js](../lib/figure-years.js)#`computeFigureYears` in der
  Figuren-Payload. Er liest den Steckbrief mit `steckbriefGeburtsjahr` wie die
  Verdichtung («1950er», «1.1.50» zählen mit); das Frontend parst ihn nicht selbst.
- **Ein Geburts-Event gehört nicht jeder verknüpften Figur.** «Geburt von Manuel»
  verknüpft auch Eltern und Grosseltern. Zugeordnet wird es nur der einen Figur ohne
  früheres datiertes Ereignis, bei Gleichstand der im Ereignistext genannten; sonst
  niemandem ([lib/figure-years.js](../lib/figure-years.js)#`birthEventsFromRows`).
  Dieselbe Regel gilt für Katalog, Alters-Analyse und `lib/figure-birth.js`
  (`get_figure_age`, Figuren-Block der Chats, Schulweg/Lebenslauf).
  Ein falsches Geburtsjahr macht die Mutter in Katalog und Plot-Zeitmessung zum Kind.
- **Das Steckbrief-Feld `geburtstag` hat eine Lesart:** `steckbriefGeburtsjahr`
  ([lib/datum-parse.js](../lib/datum-parse.js)) — `parseDatum` («1950er» → 1950,
  «12. März 1950», «Frühling 1850»), ein zweistelliges Jahr («1.1.50») liegt nicht in
  der Zukunft (→ 1950). Katalog, Alters-Analyse und `lib/figure-birth.js` lesen so.
- **„Alter sinkt im Buchverlauf" ist ein Hinweis, kein Fehler.** Rückblenden sind
  legitim. Das Badge heisst darum `prüfen`, nicht „falsch", und die Konfidenz sinkt
  dadurch nicht — alle anderen Widersprüche ziehen sie eine Stufe herunter.
- **Bezugsjahr beim Textalter nur aus den Stellen.** Nennt keine Stelle ein Jahr, bleibt
  das Feld leer; das Ankerjahr neben einer Spanne aus dem ganzen Buch läse sich, als
  gelte sie in diesem einen Jahr. Beim gerechneten Alter ist das (ggf. vom Todesjahr
  gedeckelte) Ankerjahr der Bezugspunkt.
- **Geburtsjahr und gerechnetes Alter gehören zusammen.** Massgeblich ist die Geburt aus
  `geburten` (heutiger Stand), nicht die Kopie in der Indexzeile. Weichen sie ab, rechnet
  `_mitGeburt` ([figuren-alter.js](../public/js/book/figuren-alter.js)) den gerechneten Wert
  auf das heutige Jahr um und lässt Befunde fallen, die sich auf das alte stützen. **Why:**
  sonst zeigte die Zeile nach einer Korrektur im Steckbrief weiter das alte Alter. Nach dem
  Speichern des Geburtstags lädt die Karte den Index neu, ebenso wenn die Komplettanalyse
  die `fig_id`s neu vergeben hat.
- **Nur die Zeitlinien-Achse ist gegated.** Der gerechnete Wert setzt
  `book_settings.zeitlinie_real` voraus (gleiche Regel wie `alter_im_roman`); eine
  wörtliche Angabe („war zwölf") gilt immer — auch in Büchern ohne Kalender-Zeitlinie.
- **`AGE_ANALYSIS_VERSION`** ([lib/figure-age.js](../lib/figure-age.js)) gehört in die
  `content_sig`. Wer Muster, Verdichtung oder Prompt ändert, erhöht sie — sonst
  überspringt der Delta-Skip den nächsten Lauf.
- **Der Figurenstamm und die Zeitlinie gehören in die `content_sig`.** Eine neu
  angelegte Figur ändert das Ergebnis, ohne dass eine Seite angefasst wurde — Namen,
  Rufnamen und Aliasse; ebenso die Ich-Erzählstimme (Erzählperspektive + Markierung)
  und die Sprache der Ich-Pronomen, weil beide die Kandidatensätze bestimmen; ebenso
  `zeitlinie_real` und je Figur Ankerjahr + Geburtsjahr aus `computeFigureYears`, an
  denen `gerechnet` hängt.
- **Ob ein fertiger Index existiert, gehört in die `content_sig`** (`indexReady(bookId)`):
  die semantische Nachlese liefert erst mit Index Stellen — ohne ihn bliebe ein Lauf
  von vor dem Erstindex „unverändert". Nur der Bool, nicht der Zeitstempel: den setzt
  jeder nächtliche Index-Lauf neu, die Signatur bräche sonst täglich.
- **Semantische Stellen tragen ihre echte Position** (`offset` = Lage der
  Live-Passage auf der Seite + Satz-Offset darin), damit `selectCandidates` sie
  neben den Musterfunden in Leserichtung ordnet.

## Wege

- Karte: Reiter „Alter" in der Figuren-Karte
  ([partials/figuren-alter.html](../public/partials/figuren-alter.html),
  [js/book/figuren-alter.js](../public/js/book/figuren-alter.js), Methods gespreadet in
  `figurenCard`).
- Lesen: `GET /figures/:book_id/alter` ([routes/figures-alter.js](../routes/figures-alter.js), ab `viewer`).
  Zeilen sind nach `figures.fig_id` geschlüsselt — die Kennung, die der Katalog als
  `id` nach vorne gibt.
  `scan.veraltet` nennt, warum der Lauf nicht mehr zum Buch passt (`version` —
  ältere `AGE_ANALYSIS_VERSION`, `text` — Abschnitt nach dem Lauf gespeichert,
  `figuren` — Figurenstamm danach geändert, etwa durch die Komplettanalyse); die
  Karte zeigt dazu einen Hinweis über der Tabelle. Ohne Hinweis läse
  sich ein alter Lauf wie ein aktueller. `scanned_at` ist der Zeitpunkt, an dem der Lauf
  den Text **gelesen** hat, nicht das Ende des Laufs: was währenddessen gespeichert wird,
  gilt als neuer. Stellt der Delta-Skip fest, dass sich nichts Relevantes geändert hat,
  rückt er den Stand nach (`touchFigureAgeScan`), der Hinweis verschwindet. Bewusst
  grob gegen `scanned_at` statt der exakten `content_sig`: die bräuchte den Volltext
  aller Abschnitte im Leseweg.
- Analysieren: `POST /jobs/figur-alter` (ab `editor`, nur ein ausdrückliches
  `force: true` überspringt den Delta-Skip — der Knopf der Karte setzt es, manuell
  ausgelöst heisst „ich will jetzt eine Zahl sehen"; ohne Angabe gilt der Delta-Skip).
- Tests: [tests/unit/figure-age.test.js](../tests/unit/figure-age.test.js) +
  [figure-age-befunde.test.js](../tests/unit/figure-age-befunde.test.js) (reine
  Schichten), [tests/integration/figur-alter.test.js](../tests/integration/figur-alter.test.js)
  (Naht der drei Schichten mit Mock-AI, inkl. der beiden Prüfungen),
  [tests/e2e-app/figuren-alter.spec.js](../tests/e2e-app/figuren-alter.spec.js)
  (Reiter in der echten App).

## Layout-Fallen

- **`display:flex` gehört nie auf ein `<td>`.** Eine Zelle mit `display:flex` ist
  kein `table-cell` mehr, der Browser wickelt sie in eine anonyme Zelle — die Spalte
  verrutscht gegen ihren Kopf. Der Flex-Kontext gehört auf einen inneren Span
  (gebraucht wird er nur, damit `.figur-typ-dot` als inline-Span seine 8×8 bekommt).
- **Der Chevron-Platz bleibt immer reserviert** (`visibility: hidden`, nicht
  `x-show`), sonst beginnen Punkt und Name in Zeilen ohne Belege weiter links und
  die Namensspalte franst aus.
- **Die Namensspalte klebt links und braucht eine deckende Fläche.** Die Hover-Token sind
  durchscheinend; sie liegen darum als Verlauf über `--color-surface`.
- **Der aufgeklappte Bereich ist so breit wie das Sichtfenster**, nicht wie die Tabelle
  (`100cqi` des Scroll-Containers), sonst laufen Zitate auf dem Handy aus dem Bild.
