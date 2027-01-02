# Quellen & Quellenverzeichnis

Wissenschaftliches Belegen: eine **Quellen-Bibliothek pro User**, pro Buch daraus ausgewählte Quellen, Quellenangaben im Seitentext, und daraus ein Verzeichnis in jedem Ausgabeweg. Rein rückwärtsgewandt — nie generativ im Buchtext.

Die harten Regeln stehen in [CLAUDE.md](../CLAUDE.md) („Editor-Blockstruktur → Quellen-Chips"); hier stehen die Details.

## Inhalt

Aufgeteilt nach Themen; nur die Datei öffnen, um die es geht.

- **[Formatierung, Verzeichnis, Anmerkungsapparat](quellen/verzeichnis.md)** — Formatierung · Verzeichnis und Anmerkungsapparat
- **[Oberfläche, PDF-Anhang, Quelle aus PDF, Belegvorschlag](quellen/oberflaeche.md)** — Oberfläche · PDF-Anhang an der Quelle · Quelle aus PDF · Belegvorschlag (vom Befund zur Quelle)

## Datenmodell

| Tabelle | Rolle |
|---|---|
| `sources` | die Bibliothek. **Pool pro User** (`owner_email`), nicht pro Buch — dieselbe Literatur trägt mehrere Arbeiten. Feldschnitt CSL-JSON-nah (`csl_type`, `authors`/`editors` als JSON `[{family,given}\|{literal}]`, `container_title`, `doi`, `isbn`, …). `citekey` ist **pro Bibliothek** eindeutig, nicht pro Buch. **«Und andere»** (BibTeX `and others`, eine unvollständige Personenliste) liegt als Marker-Element `{others: true}` am Ende des Personen-JSON; nach aussen ist es nur das Flag `authors_et_al`/`editors_et_al` ([shared.js](../db/sources/shared.js), PATCH-artig — das Formular schickt es nicht und löscht es darum nicht). Der Formatierer setzt danach «et al.»/«u. a.» ([format/persons.js](../public/js/sources/format/persons.js), `etAl`), der BibTeX-Export `and others`; RIS kennt nichts dafür. |
| `book_source_links` | M:N-Brücke Buch ↔ Quelle. Zuordnen ist eine Buch-Operation, Anlegen eine Bibliotheks-Operation. |
| `source_tags` | Schlagworte am Bibliothekseintrag (`PRIMARY KEY (source_id, tag COLLATE NOCASE)`). Gelten in **allen** Büchern der Quelle, setzen nur der Besitzer (wie jedes Pool-Feld über `PUT /sources/:id`, Full-Replace über `tags: string[]`). **Kein Tag-Stamm:** die Schlagwort-Liste eines Users ist die DISTINCT-Menge über seine Quellen — kein verwaister Tag, keine zweite Besitz-Spalte. Kommen mit jeder Quellenzeile (`tags`), die Liste der Bibliothek über `GET /sources/tags`. |
| `source_citations` | abgeleiteter Fund-Index („welche Quelle wird auf welcher Seite belegt"), zusätzlich `quote_chars` + `paraphrase_count` für die Zitat-Anteil-Kennzahl. |
| `source_detect_runs` | Historie der Quellen-Erkennung (Job `source-detect`) pro Buch + User. `result_json` = `{ vorschlaege[] }`, `found_count`/`verified_count` denormalisiert fürs Listen-Rendering. Sentinel-freier Scope: `scope` (`book`/`chapter`) + nullbares `scope_chapter_id`. **Ohne Bibliotheks-Status am Fund** — der altert und wird bei jedem Lesen neu gerechnet. Aufbewahrung: die letzten `DETECT_RUN_KEEP` Läufe. |

**Wahrheit ist der Marker im Seiten-HTML.** `source_citations` ist reine Ableitung und wird pro Seiten-Write per Full-Replace neu geschrieben ([lib/cite-index.js](../lib/cite-index.js) am Content-Store-Chokepoint, Muster `page_figure_mentions`). Nie inkrementell fortschreiben.

**DB-Schicht: [db/sources.js](../db/sources.js) ist eine Facade** über [db/sources/](../db/sources) — Themen, die nur die Tabelle teilen und je eigene Regeln haben:

| Modul | Inhalt |
|---|---|
| `shared.js` | Feld-Inventar (`TEXT_FIELDS`), Personen-Normalisierung, die beiden Kennzahl-SQL-Fragmente, Zeilen-Mapper. Speist INSERT, UPDATE, Spaltenliste **und** Normalisierung — laufen die auseinander, verliert ein Schreibpfad still ein Feld. |
| `pool.js` | die Bibliothek: CRUD plus die drei Dublettenfragen (Import über Zitierschlüssel, bei unbekanntem Schlüssel oder ohne über Gattung+Titel+Jahr, Erfassen über die normalisierte URL, Recherche-Übernahme als reines Log-Signal). |
| `links.js` | die Brücke. `unlinkSource` ≠ `deleteSource` — siehe oben. |
| `citations.js` | der Fund-Index und die Zitat-Kennzahlen. |
| `detect-runs.js` | Historie der Quellen-Erkennung. |
| `tags.js` | Schlagworte: Full-Replace je Quelle (`setSourceTags`, läuft in der Transaktion von `createSource`/`updateSource`) und die Liste der Bibliothek (`listPoolTags`). Normalisierung (`normalizeTags`) in `shared.js`, Spiegel fürs Formular in `public/js/sources/fields.js`. |
| `doc.js` | PDF-Anhang; die **einzigen** Zugänge zu `doc`/`doc_text` (die Spaltenliste in `shared.js` führt sie bewusst nicht). |

Konsumenten importieren die Facade oder `db/schema.js`, nie ein Submodul. **Neue Funktion ⇒ Export in beiden** (`db/sources.js` spreadet die Submodule, `db/schema.js` listet die Namen einzeln auf) — sonst ist sie über `require('../db/schema')` nicht sichtbar, und genau darüber gehen die Routen.

**Buch-Guard beim Indizieren:** eine Quelle erzeugt nur eine Fundstelle, wenn sie dem Buch der Seite **zugeordnet** ist (`INSERT … FROM book_source_links l JOIN pages p … WHERE l.book_id = p.book_id`). Fängt zwei Fälle: Seite in ein anderes Buch verschoben, und Quelle aus dem Buch entfernt während der Marker im Text stehen bleibt.

**Zuordnen zieht den Index nach.** Jede **neue** Zuordnung Quelle ↔ Buch macht Marker gültig, die der Buch-Guard beim Seiten-Write verworfen hat (Seite aus einem anderen Buch kopiert, Quelle entfernt und wieder zugeordnet, „Vorhandene Quelle verwenden" der Erkennung). Darum ordnen alle Routen ausschliesslich über [lib/source-link.js](../lib/source-link.js)#`createBookLinker` zu (`POST /sources`, `/:id/link`, `/import`, `/from-research`, `POST /capture`): `link()` in der Transaktion des Aufrufers, `flush()` nach dem Commit indiziert die Abschnitte des Buchs neu, deren HTML `data-src="<id>"` trägt ([lib/cite-index.js](../lib/cite-index.js)#`reindexSourceMarkersSafe`, Suche und Laden über die Content-Store-Facade). Ohne das stünde die Quelle bis zum nächsten Save der Seite als „nicht zitiert" da und fehlte im Verzeichnis. Anlegen + Zuordnen laufen in **einer** Transaktion — keine Quelle bleibt bei einem Fehler buchlos im Pool.

## Feldprüfung der Schreibwege

[lib/source-validate.js](../lib/source-validate.js) prüft jeden Quellen-Body (Formular, Import, Erfassen); die Kennungen beurteilt [lib/source-ids.js](../lib/source-ids.js) — auch für den PDF-Scan ([lib/source-pdf-ident.js](../lib/source-pdf-ident.js)):

| Feld | brauchbar |
|---|---|
| `isbn` | ISBN-10/13 nach Entfernen von Bindestrichen/Leerzeichen **mit gültiger Prüfziffer** |
| `doi` | Form `10.NNNN/…`, auch als Link auf `doi.org`/`dx.doi.org`/`www.doi.org` (mit oder ohne Schema) oder mit `doi:`-Präfix (`normalizeDoi`) |
| `url` | nur `http(s)`, höchstens `URL_MAX` (2000) Zeichen — derselbe Deckel wie beim Erfassen; die DB-Schicht kürzt die Adresse darum nicht auf die 500 Zeichen der übrigen Felder (eine gekürzte URL wäre ein kaputter Link, und der URL-Abgleich fände die Quelle nicht wieder) |
| `container_title` | keine blosse Webadresse (`http(s)://…` ohne Leerzeichen) — dorthin gehört der Name der Website/Zeitschrift |
| `authors`/`editors` | Array aus Strings oder Objekten mit String-Namensteilen (`family`/`given`/`literal`) |
| `archived` | `true`/`false`/`0`/`1` — der String `"0"` wäre sonst truthy |

**Zwei Haltungen.** Das Formular (`POST`/`PUT /sources`) ist **streng**: `400` mit dem Feld (`INVALID_ISBN`, `INVALID_DOI`, `INVALID_URL`, `CONTAINER_TITLE_URL`, sonst `INVALID_VALUE` + `params.field`) — der User sitzt davor. Import und Erfassen aus dem Browser sind **tolerant**: eine unbrauchbare ISBN/DOI/URL bzw. ein URL-Werktitel fällt still weg (`dropInvalidIdentifiers`, Log-Zeile), die Quelle entsteht trotzdem — ein Fremd-Export mit Platzhalter-ISBN ist ein brauchbarer Nachweis, und ein `400` nach dem Klick in der Erweiterung hinterliesse nichts. Ausnahme beim Erfassen: die `url` selbst bleibt streng (`INVALID_URL`, Client-Vertrag in [docs/clients.md](clients.md)).

**Zerlegte Körperschaften beim Erfassen:** die Erweiterung zerlegt Namen aus Seiten-Metadaten selbst; `POST /capture` setzt eine Person, deren «Vorname Nachname» eine Organisation ist ([sources/corporate-name.js](../public/js/sources/corporate-name.js)#`isCorporateName`), wieder als `{literal}` zusammen (`literalizeCorporatePersons`). **Nicht** in `normalizePersons` und damit nicht im Formular: dort hat der User bewusst getrennt, und die Heuristik hält auch «Mary Staff» für eine Firma.

**Identität auf den gespeicherten Werten:** „Titel oder Person" (`hasSourceIdentity`) wird nach der Normalisierung der DB-Schicht geprüft (`normalizePersons`): `authors: [" "]` benennt niemanden.

Die Regel gilt auch für Bestandsdaten: Migration 403 hat unbrauchbare ISBN/DOI und URL-Werktitel geleert und zerlegte Körperschaften ab drei Wörtern zu `{literal}` gemacht. Eine ISBN mit zufällig gültiger Prüfziffer (Platzhalter wie `2147483001`) bleibt stehen — die Prüfziffer ist das Kriterium, nicht der Typ der Quelle.

## Markup

SSoT [public/js/sources/cite-html.js](../public/js/sources/cite-html.js) — nie von Hand schreiben.

```html
<span class="cite" data-src="7" data-loc="44">(Müller, 2020, S. 44)</span>
<span class="cite" data-src="7" data-mode="paraphrase">(vgl. Müller, 2020)</span>
<blockquote data-src="7"> … wörtliches Blockzitat … </blockquote>
```

**Drei Zitat-Kategorien, zwei Attribute.** Kurzzitat (wörtlich, in Anführungszeichen im laufenden Text), Blockzitat (wörtlich, ab ~3 Zeilen eingerückt + kleiner + **ohne** Anführungszeichen) und Paraphrase („vgl."). Getragen von `data-mode` am Chip (**nur `paraphrase` wird persistiert**, Abwesenheit = `quote`, damit Alt-Inhalte ohne Migration gültig bleiben und kein „vgl." in bestehende Angaben leckt) und `data-src` am `<blockquote>` (dieser Absatz ist wörtlich aus Quelle N; treibt Zitat-Typografie **und** die Kennzahl „Zitat-Anteil").

Bewusst **kein** `data-loc` am blockquote — die Stellenangabe gehört zum sichtbaren Kurzbeleg, und der steht als Chip am Ende des Blocks.

**Fundstellen-Zählung:** der Chip zählt; ein belegtes Blockzitat **ohne** eigenen Chip zählt selbst als Fundstelle (sonst gäbe es keine), mit Chip nur einmal. Ein belegtes Blockzitat in einem belegten Blockzitat wird nicht doppelt geführt. Damit es auch sichtbar belegt ist, bekommt es im Export seinen Nachweis ans Ende des letzten Absatzes: im Anmerkungsmodus die Notenziffer ([lib/endnotes.js](../lib/endnotes.js)), im Kurzbeleg-Modus einen Kurzbeleg-Chip (`resolveCitesInGroups` → `resolveCitesInHtml(…, { quoteCites: true })`). Der Blog-Push hängt keinen an — ein Chip im Post käme beim Pull als neuer Abschnittstext zurück. Renderer erfahren es über `block.cited` aus dem [html-walker](../lib/pdf-render/html-walker.js); Zitat-Satz ist **aufrecht** (PDF kleiner via `CITED_QUOTE_SIZE_SCALE`, DOCX ohne Kursive) — das stilistische Zitat/Motto bleibt das blockquote **ohne** Zeiger.

`data-src` am blockquote überlebt bewusst den WordPress-Push ([lib/wp-html.js](../lib/wp-html.js)), weil der Blog-Sync zurückliest (LWW-Pull) und das Blockzitat sonst beim nächsten Pull seine Quelle verliert.

## Chip-Text ist ein Cache

`data-src` ist die Wahrheit. Jeder Ausgabeweg setzt den Text beim Rendern frisch ([lib/bibliography.js](../lib/bibliography.js)#`resolveCitesInHtml`, im Anmerkungsmodus [lib/endnotes.js](../lib/endnotes.js)) — im Export steht damit immer die aktuelle Form. **In der App bleibt der gespeicherte Text stehen:** nach einem Stilwechsel oder einer Quellenkorrektur zeigt der Editor bis zum nächsten Einfügen die alte Form. Bewusst so — es gibt keinen Pass, der Seiten hinter dem Rücken des Autors umschreibt.

**`contenteditable` steht nie in der Persistenz.** Der Editor setzt es beim Mount, [lib/html-clean.js](../lib/html-clean.js)#`stripEditorUiArtefacts` strippt es beim Save, und die Dirty-Vergleichsform ([editor/shared/html-clean.js](../public/js/editor/shared/html-clean.js)#`stripLektoratMarks`) ignoriert es. Ohne **beides** gilt jede Seite mit Quellenangabe beim Öffnen als geändert und wird ungefragt gespeichert.

Das Markup-Modul ist DOM-agnostisch, damit Browser und Server (linkedom) dieselbe Parse-Logik nutzen statt zweier driftender Kopien. Der Server lädt es — wie alle geteilten Browser-Module — über [lib/esm-bridge.js](../lib/esm-bridge.js) (`citeHtml()`, `sourceFormat()`); dort steht der Pfad einmal und das dynamic `import()` ist pro Modul memoisiert. **Keine eigene `pathToFileURL`-Kette in einem neuen Konsumenten** — das Muster lag in acht Modulen einzeln herum. Ausgenommen bleibt [lib/prompts-loader.js](../lib/prompts-loader.js): der braucht **zwei isolierte Instanzen** pro Provider-Klasse und darf die Bridge nicht mitbenutzen.

## Suchen und Benennen

[public/js/sources/search.js](../public/js/sources/search.js) beantwortet die zwei Fragen, die jede Oberfläche mit einer Quellenliste stellt: `sourceHaystack`/`filterSources` („passt die Zeile zum Suchbegriff") und `sourceLine`/`primaryPersonLabel`/`personLabel` („wie heisst sie in einer Zeile"). Pur, DOM-frei, vom Server über die Bridge erreichbar.

**Welche Felder eine Quelle auffindbar machen, ist eine fachliche Entscheidung** und steht darum an genau einer Stelle: Titel, übergeordnetes Werk, Verlag, **Ort**, Jahr, Zitierschlüssel und alle Personen — Notiz und Abstract bewusst nicht (sie machen die Suche unscharf). Konsumenten: Quellen-Karte (Tabelle + Bibliotheks-Picker) und der Beleg-Picker des Notebook-Editors.

**Serverseitig gibt es keinen Freitextfilter.** `GET /sources` und `GET /sources/pool` kennen nur den Typ-Filter; alle Konsumenten laden die Liste ohnehin vollständig (eine persönliche Bibliothek liegt im zwei- bis dreistelligen Bereich) und sieben clientseitig über dieses Modul.

## Drei Schutzschichten

Quellenangaben dürfen von den Text-Prüfern nicht angefasst werden:

- **LanguageTool** — geschützte Offset-Bereiche statt Text-Schnitt. Siehe [docs/languagetool.md](languagetool.md).
- **TTS** — Sprechtext und Highlight teilen einen Offsetraum. Siehe [docs/tts.md](tts.md).
- **Lektorat-Prompts** — `_buildBelegBlock` in [prompts/blocks.js](../public/js/prompts/blocks.js), eingehängt nur bei `hatBelege`; das Flag gehört in **beide** Pässe und in die Lektorat-Cache-Signatur.

Dazu die **Paste-Allowlist** ([utils/html/paste.js](../public/js/utils/html/paste.js)): `SPAN` ist ausschliesslich als Chip erlaubt, alles andere wird unwrapped — sonst zerfällt ein kopierter Satz zu reinem Text und verliert den Zeiger.

**Zwei bewusste Selektor-KOPIEN** (nicht konsolidieren): `TTS_SKIP_SEL` in [tts-segment.js](../public/js/tts-segment.js) — das Modul gehört zum schlanken Share-Reader-Modulgraph und darf keine App-Bundle-Kanten ziehen — und `CITE_SKIP_SEL` in [editor-spellcheck/mapping.js](../public/js/cards/editor-spellcheck/mapping.js). Beide gegen `CITE_SEL` gegated.

## Einstellungen (pro Buch, nicht pro Exportprofil)

In `book_settings`, weil der Zitierstil für **alle** Ausgabewege gleichzeitig gilt: `citation_style` (`apa7`/`chicago-ad`/`numeric`), `bibliography_enabled`, `bibliography_title` (leer = Sprach-Default), `bibliography_scope` (`cited`/`all`), `bibliography_in_blog`, `citation_notes` (`inline`/`endnotes`). Oberfläche: BookSettings-Tab „Quellen" ([book-settings-sources.html](../public/partials/book-settings-sources.html), [book-settings/citation.js](../public/js/book/book-settings/citation.js)).

## Routen

**Sichtbarkeits-Regel:** buchübergreifende Antworten (`/:id/citations` ohne `book_id`, `/:id/books`, die Kennzahlen von `/:id` ohne `book_id`) sind **nur** für den Besitzer, und auch er sieht Namen und Fundstellen nur aus Büchern, die er noch lesen darf (eine Quelle, die er als Co-Autor in ein fremdes Buch gehängt hat, bleibt dort zugeordnet, wenn ihm der Zugang entzogen wird): `/:id/citations` lässt sie weg, `/:id/books` zählt sie als `{ book_id: null, name: null, hidden: true }` mit — die Lösch-Warnung muss sie nennen, Löschen trifft sie mit. `PUT /:id?book_id=` liefert buchbezogene Kennzahlen nur mit Leserecht auf dem Buch (`guardBook`); ein Co-Autor bekommt `/:id` ohne `book_id` ohne `cite_count`/`cite_pages`/`quote_chars`/`paraphrase_count`/`book_count`. Wer nur auf einem gemeinsamen Buch Viewer ist, könnte sonst aus einer geteilten Quelle die Seiten- und Kapitelnamen der übrigen Arbeiten ableiten.

## Vier Regeln, die keine Schicht verwischen darf

- **Quellen sind eine persönliche Bibliothek, kein Buch-Inhalt** — die Quelle lebt im User-Pool `sources` (`owner_email`) und ist über die M:N-Brücke `book_source_links` beliebig vielen Büchern zugeordnet. **Why:** eine Literaturbibliothek ist personen-, nicht werkgebunden — wer mehrere Arbeiten mit überlappender Literatur schreibt, erfasst dieselbe Quelle sonst mehrfach und pflegt sie mehrfach. Daraus folgen vier Regeln, die keine Schicht verwischen darf:
  - **Zwei Achsen im Zugriff:** Ändern/Löschen im Pool kann **nur der Besitzer** (`403 NOT_SOURCE_OWNER`) — die Quelle liegt in seinen anderen Arbeiten mit drin. Lesen (ab `viewer` — auch ein Lektor muss den Quellen-Marker auflösen können) und **Zu-/Entordnen** (ab `editor`) hängen an der **Buch-ACL**: das ist eine Aussage über das Buch, nicht über eine fremde Bibliothek. Frontend spiegelt das über `srcIsOwner(s)`, autoritativ ist [routes/sources.js](../routes/sources.js).
  - **`unlinkSource` ≠ `deleteSource`:** Entfernen löst nur die Brücke zu **einem** Buch (plus dessen Fundstellen); Löschen räumt den Pool-Eintrag und trifft damit **alle** Bücher. Beide Wege müssen in jeder Oberfläche unterscheidbar bleiben.
  - **Kennzahlen sind buch-skopiert, sobald ein Buch im Spiel ist** (`listSources(bookId)`, `getSource(id, bookId)`) — dieselbe Quelle ist in Arbeit A zwanzigmal und in Arbeit B gar nicht belegt. Nur die Pool-Sicht (`listPoolSources`, `getSource(id)`) summiert über alle Bücher und liefert `book_count`. `citekey` ist **UNIQUE pro Bibliothek**, nicht pro Buch.
  - **Die Quellen-Erkennung schlägt vor, sie recherchiert nicht und sie schreibt nicht** (Job `source-detect`, [routes/jobs/source-detect.js](../routes/jobs/source-detect.js), Panel in der Quellen-Karte). Zwei Schichten, deren Trennung die Existenzberechtigung des Features ist: das Modell **extrahiert** nur, was im Text steht (Titel, genannte Person, genanntes Jahr) — sein Schema ([prompts/sources.js](../public/js/prompts/sources.js)) kennt darum bewusst **kein** `doi`/`isbn`/`publisher`/`place`, denn danach gefragt erfindet ein Sprachmodell die Angabe —, und die kanonischen Felder holt der deterministische Register-Lookup ([lib/source-lookup.js](../lib/source-lookup.js)#`searchWork`, Crossref/OpenLibrary). Kein Registertreffer heisst **unbestätigt**, nicht verworfen. Die Annahmeregel (`acceptMatch`) ist bewusst streng und dumm: ein danebengegriffener Treffer trägt fremde Metadaten mit dem Anschein von Registerdaten in die Bibliothek, ein verpasster kostet nur einen Handgriff. Nennen Text **und** Treffer Personen und stimmt kein Nachname überein, ist es ein gleichnamiges Werk eines anderen Autors — abgelehnt, egal wie genau der Titel steht. Ohne Autoren-Treffer muss der Titel in **beide** Richtungen stehen (auf vollem Titel oder auf den Haupttiteln ohne Untertitel): «Krieg und Frieden» steckt zwar ganz in «Krieg und Frieden in der Ukraine», ist aber ein anderes Werk; ein blosser Untertitel des Registers kippt den Treffer nicht. Ein OpenLibrary-Suchtreffer ist ein **Werk, keine Ausgabe**: `isbn`/`publisher`/`place` sind dort Listen über alle Ausgaben, `first_publish_year` gehört zur ersten — der Entwurf übernimmt darum nur Titel, Personen und Erstausgabejahr (die Ausgabe ergänzt der Autor oder ein ISBN-Lookup). Namen aus Text und Register werden über `parseNaturalName` ([lib/corporate-name.js](../lib/corporate-name.js), Erkennung pure in [sources/corporate-name.js](../public/js/sources/corporate-name.js)) zur Person — eine Körperschaft (Organisationswort auch am Wortende eines Kompositums, Rechtsform, mehr als vier Wörter) bleibt `{literal}` statt in Vor-/Nachname zu zerfallen. **Kein Chip:** der Job fasst den Buchtext nicht an — wo belegt wird, entscheidet allein der Autor im Editor; der Fund trägt stattdessen seine Fundstelle (Seite + wörtlicher Satz, deterministisch rückgesucht) als Sprungziel. Ergebnis ist transient und wird erst mit dem Übernehmen zur Quelle (bestehendes `POST /sources` + `:id/link`, kein zweiter Schreibpfad).
  - **Der Buch-Guard des Fund-Index läuft über die Brücke** ([db/sources.js](../db/sources.js)#`replacePageCitations`): ein `data-src`-Marker erzeugt nur dann eine Fundstelle, wenn die Quelle dem Buch der Seite zugeordnet ist. Fängt „Seite in ein anderes Buch kopiert" und „Quelle aus dem Buch entfernt, Marker steht noch im Text" ab.
