# Folder-Import

> Die Import-Karte trägt drei Import-Arten: den hier beschriebenen Tagebuch-ZIP, den [Manuskript-Import](manuscript-import.md) (ein Word-/ODT-Dokument nach Überschriften-Ebenen zerlegt) und das [`.swbook`-Bundle](book-migration.md). Geteilt sind Karte, Drop-Zone und Job-Polling — sonst nichts.

Importiert Tagebuch-Archive mit Struktur `<YYYY>/<Monat>/<Tagesdatei>` oder `<YYYY>/<Tagesdatei>` aus ZIP (davor darf beliebig viel stehen, z.B. `Tagebuch/2020/…`; als Jahr zählt der erste Ordner mit einer plausiblen Jahreszahl 1800 bis nächstes Jahr). Erzeugt **ein Top-Level-Kapitel pro Jahr**, **ein Sub-Kapitel pro Monat** (parent_chapter_id zeigt aufs Jahr-Kapitel; Sub-Name-Format `YYYY Monatsname` z.B. `2020 November` — Monatsname aus der Buch-Locale via `getBookLocale`, DE/EN), **eine Seite pro Tagesdatei** unterhalb des Monat-Sub-Kapitels (Page-Name = ISO-Datum `YYYY-MM-DD`). Modi: `new-book` (Buch anlegen) oder `merge` (in bestehendes Buch importieren).

Bei `year-only`-Fallback (kein Monat ableitbar) hängt die Seite direkt am Year-Chapter, ohne Month-Sub.

**Jahreskapitel folgt dem Datum, nicht dem Ordner.** Liefert eine echte Datumsquelle ein Datum aus einem anderen Jahr als dem Ordner (`2020/November/2019-03-05.docx`), kommt der Abschnitt ins Kapitel `2019` / `2019 März` — sonst stünde der 5. März 2019 unter «2020 März». Das Import-Log nennt jeden solchen Fall (`importLog.yearFromDate`).

**Kapitel-Gruppierung (Query-Param `grouping`, pro Import in der Karte wählbar):**

- `year-month` (Default) — Jahr-Kapitel → Monats-Sub-Kapitel → Seite pro Tag (oben beschrieben).
- `year` — nur Jahr-Top-Level-Kapitel, alle Tage hängen direkt darunter (keine Monats-Subs).
- `flat` — keine Kapitel; alle Seiten hängen kapitellos direkt am Buch (`chapter_id = null`), chronologisch sortiert. Im `merge`-Modus wird das Einlesen bestehender Kapitel übersprungen.

Unbekannte Werte fallen serverseitig auf `year-month` zurück (`GROUPINGS`-Set in [routes/jobs/folder-import.js](../routes/jobs/folder-import.js)).

## Architektur

- **Route:** `POST /jobs/folder-import` ([routes/jobs/folder-import.js](../routes/jobs/folder-import.js)). Body = raw ZIP (`application/zip`, Limit 200 MB). Query: `mode`, `book_name` (new-book) / `book_id` (merge), `grouping` (`year-month` | `year` | `flat`, Default `year-month`), `duplicates` (`skip` | `keep`, Default `skip`, nur merge — siehe [Einfügen in ein bestehendes Buch](#einfügen-in-ein-bestehendes-buch)).
- **Doppel-Schutz über den Inhalt:** der Dedup-Key trägt den SHA-256 des Archivs (`contentHash`, [lib/import-buffers.js](../lib/import-buffers.js)). Derselbe Upload zweimal liefert den laufenden Job zurück; ein *anderes* Archiv mit gleichem Buchnamen bzw. Zielbuch ist ein eigener Import (und scheitert, solange der erste läuft, an `429 IMPORT_PENDING` statt still beim alten Job zu landen).
- **Annahme-Fehler:** leerer Body → `400 EMPTY_BODY`, ZIP > 200 MB → `413 ZIP_TOO_LARGE`, `new-book` ohne Namen → `400 BOOK_NAME_REQUIRED`, Name über `BOOK_NAME_MAX` ([lib/book-create.js](../lib/book-create.js)) → `400 NAME_TOO_LONG` mit `params.max`, `merge` ohne Editor-Recht → `403` (`guardBook`).
- **Buffer-Map:** ZIP landet in `importBuffers` ([lib/import-buffers.js](../lib/import-buffers.js)#`ImportBufferStore`, TTL 30 min), Worker konsumiert + cleart in `finally`. Deckel: ein offener Upload pro User (`429 IMPORT_PENDING`), Summe über alle User (`429 IMPORT_CAPACITY`).
- **Entpacken gedeckelt:** das Archiv wird über `openCappedZip` ([lib/zip-limits.js](../lib/zip-limits.js)) mit `FOLDER_ZIP_LIMITS` (Einträge, Gesamt-Bytes) gelesen; gezählt wird **während** des Inflatens, nicht nach der deklarierten Grösse. Eine Einzeldatei über 10 MB wird beim Entpacken abgebrochen und als `FILE_TOO_LARGE` übersprungen; reisst das Archiv den Gesamtdeckel, endet der Job mit `job.error.archiveTooLarge`. DOCX/ODT sind selbst ZIPs: ihre Parser deckeln das Innenleben mit `DOC_ZIP_LIMITS` — eine Überschreitung dort zählt ebenfalls als `FILE_TOO_LARGE`.
- **Neues Buch:** `createOwnedBook` ([lib/book-create.js](../lib/book-create.js)) — Buch + Owner-Grant als Einheit.
- **Worker:** `runFolderImportJob` ist Job-Queue-konform (Pflicht: KI-Calls nur via Queue). Phasen via `updateJob({ statusText, statusParams })` als i18n-Keys (`job.folder-import.*`).
- **Import-Log, Skip-Gründe, Warnungen (auch Manuskript-Import):** das Log im Ergebnis (`auditLog`) besteht aus `{ level, key, params, ts }` ([lib/import-audit.js](../lib/import-audit.js)#`makeImportAudit`), Keys unter `importLog.*`; die Karte rendert `t(key, params)` und übersetzt ein `params.reason` als `folderImport.skipReason.<CODE>`. Übersprungene Dateien zeigen ihren Grund über dieselben Keys, Parser-/Split-Warnungen (`{ code, … }`) erscheinen als `folderImport.warning.<CODE>` in Vorschau und Ergebnis — ein verworfenes Bild oder eine geflachte Tabelle ist kein stiller Verlust. Technische Details (Ausnahmetexte, KI-Fehler, Baseline) gehen nur ins Server-Log. Gegated durch [tests/unit/import-log-i18n.test.mjs](../tests/unit/import-log-i18n.test.mjs): jeder Key, den Code und Parser erzeugen können, steht in beiden Locales.
- **Parser:** [lib/import-parsers/](../lib/import-parsers/)
  - `docx.js` — `mammoth.convertToHtml`. Bilder droppen, Warnings sammeln.
  - `doc.js` — Legacy-Word (.doc, OLE) via `word-extractor`. Liefert Plain-Text → Absätze in `<p>` gewrappt. Formatting geht verloren (Trade-off für Pure-JS-Support).
  - `odt.js` — eigener Mini-Parser: ZIP-in-ZIP → `content.xml` via linkedom → Walker (h1-3, p, ul/ol, li, strong/em, br). Stil-Lookup via `office:automatic-styles` für fett/kursiv.
  - `abw.js` — AbiWord (.abw, reines XML). linkedom-Walker über `<section>/<p>/<c>`. Style-Lookup via `<styles>/<s>` für Heading-Level + Inline-Props (`font-weight:bold`, `font-style:italic`).
  - `dispatch.js` — Extension-Switch + `SUPPORTED_EXTS`-Set (`docx`, `doc`, `odt`, `abw`).
  - `diary-path.js` — reine Pfad-/Datums-Helfer des Jobs: `parseDiaryPath` (Jahr/Monat/Datei bzw. Jahr/Datei, plausible Jahre), `dateFromMtime` (siehe Resolve-Reihenfolge), `spreadSample` (Stichprobe übers ganze Archiv), Monatsnamen der Unterkapitel.
  - `date-detect.js` — Regel-basierte Datums-Heuristik. Zwei API-Layer:
    - `detectDate(filename, ctx)` — Filename + Pfad-Kontext (7 Patterns: `YYYY-MM-DD`, `DD-MM-YYYY`, `YYYYMMDD`, `DD-monthname`, `monthname-DD`, `DD-only`, `DD-anywhere`).
    - `detectDateInText(text, ctx)` — erste Text-Zeile des Dokuments. Eigene Regex-Tabelle ohne `_stripExt` (sonst frisst Extension-Strip das `.2024` am Ende einer Datumszeile). Verzichtet bewusst auf `DD-only`/`DD-anywhere` (eine einzelne Zahl in Text ist zu vieldeutig).
    - `firstLineFromHtml(html)` — erste nicht-leere Text-Zeile nach Tag-Strip.
    - `parseMonthToken(token)` — tokenize-tolerant: erkennt `November` in `November 2020`. Strikt: rein-numerische Strings → 1-12; gemischte Strings mit Zahlen → kein Monat (sonst Konflikt mit DD-anywhere-Pfad). Steht wie `monthFromChapterName` und `monthNames` in [public/js/shared/month-name.js](../public/js/shared/month-name.js) — ein Ort für Ordner-Import und Seitenbaum-Kalender, der neue Einträge ins Monatskapitel legt; `date-detect.js`/`diary-path.js` laden es per `require`.
    - `scoreSample(samples)` für Filename-Confidence (Schwelle 80%). Die 20 Proben verteilt `spreadSample` gleichmässig über das nach Pfad sortierte Archiv — die ersten Einträge eines ZIP stammen meist aus demselben Monatsordner.
    - `isValidIsoDate(iso)` — alle Muster liefern nur **echte Kalendertage** (kein 30. Februar, 29. Februar nur im Schaltjahr); dieselbe Prüfung läuft über die KI-Antwort.
    - Monatsnamen deutsch, englisch und österreichisch (`Jänner`).

### `DD-anywhere`-Fallback

Letzter Regel-Pfad bevor AI greift. Sucht im stripped Filename nach genau **einer** plausiblen Tageszahl (1-31). Aktiviert nur wenn `ctx.year` UND `ctx.month` aus dem Pfad-Kontext kommen.

Beispiele:
- `Tagebücher/2020/November 2020/Persönliches 16.docx` → `2020-11-16` ✓
- `Tagebücher/2020/November 2020/Datei 5 und 12.docx` → null (ambig: 5 oder 12?)
- `2020/November 2020/Notiz.docx` → null (keine Tageszahl)
- **AI-Fallback:** `buildDateDetectSystem` + `buildDateDetectPrompt` ([public/js/prompts/import.js](../public/js/prompts/import.js)) wenn Filename-Confidence < 80%. Gefragt wird nur für Dateien, die weder Dateiname noch erste Zeile datieren — dafür **jede** davon, in Paketen zu `AI_BATCH_SIZE = 40`, gedeckelt bei `MAX_AI_FILES = 2000` (darüber `importLog.aiCapped`). Code: [routes/jobs/folder-import/ai-dates.js](../routes/jobs/folder-import/ai-dates.js)#`aiDates`. Die KI bekommt den vollen Archivpfad (`relativePath`) und antwortet mit ihm — `fullPath` beginnt erst beim Jahresordner und wäre bei zwei Präfixen mit gleichem Rest (`A/2020/x.docx`, `B/2020/x.docx`) doppelt. Pflichtfeld `dateien`. Reisst eine Antwort ab (`aiTruncated`), wird das Paket halbiert und jede Hälfte neu gefragt; reisst sie bei einer einzelnen Datei ab, fällt nur diese zurück. Ein harter Fehler (Pflichtfeld fehlt, Provider-Fehler) beendet die KI-Runde, der Rest fällt auf die Schritte danach zurück.

## Datums-Resolve-Reihenfolge (pro Datei)

Der Job arbeitet in drei Durchgängen: erst jede Datei lesen und parsen (Schritte 1–2), dann die KI für alle noch offenen (Schritt 3), dann die Rückfälle (Schritte 4–6).

1. **Filename** — `detectDate(filename, { year, month })` aus Pfad-Kontext (alle Patterns inkl. `DD-anywhere`)
2. **Erste Dokumentzeile** — `detectDateInText(firstLineFromHtml(html))`. Parse passiert deshalb VOR der Datums-Sortierung, HTML wird in `enriched[]` zwischengespeichert.
3. **AI-Map** — falls Filename-Confidence < 80%: für jede Datei, die 1 und 2 offen liessen (siehe AI-Fallback)
4. **mtime (ZIP-Entry-Modified-Date)** — `dateFromMtime` ([diary-path.js](../lib/import-parsers/diary-path.js)). Pfad-Jahr ist immer führend (User-Organisations-Intent schlägt Filesystem-Metadaten). Sanity-Cap: `mtime.year >= 1990` (filtert JSZip-Default 1980-01-01 für unset mtimes). Zwei Modi:
   - **Pfad-Monat bekannt (strict):** Jahr **und** Monat der mtime müssen zum Pfad passen — sonst ist sie ein späteres Bearbeiten oder Umpacken, und ihr Tag hat mit dem Eintrag nichts zu tun. Dann liefert die mtime den Tag.
   - **Pfad-Monat fehlt (relaxed):** Year-Match-Constraint fällt — mtime liefert Monat+Tag, Pfad-Jahr bleibt (nur, wenn der Tag in diesem Jahr existiert). Synthetisches `YYYY-06-15` (year-only) gibt sonst null Information über den Monat; mtime ist die einzige Quelle, die dem File einen echten Monat-Sub-Chapter zuweist. ZIP stört nur `mtime` (keine `ctime`), daher dieses Feld.
5. **Month-only-Fallback** — nur Jahr+Monat aus Pfad ableitbar. Synthetisches Datum `YYYY-MM-15` für Sortierung. Page-Name = `YYYY-MM <Thema>`. Thema-Quellen:
   1. **Erste Heading** (h1/h2/h3) aus dem geparsten HTML
   2. **Filename-Body** — Trenner zu Spaces, Tag-Zahl am Anfang/Ende abgeschnitten, pure-Zahl-Reste verworfen
   3. **Erste Text-Zeile** aus HTML
   4. Wenn nichts brauchbares: nur `YYYY-MM`
6. **Year-only-Fallback** — nur Pfad-Jahr ableitbar. Synthetisches `YYYY-06-15` für Sortierung. Page-Name = `YYYY <Thema>` (gleiche Thema-Pipeline). Weil jede angenommene Datei ein Jahr aus dem Pfad trägt, endet die Kette hier — ohne Datum bleibt keine Datei.

### DD-anywhere-Robustheit

- **Underscore vor Zahl:** `persoenliches_23.abw` → `\b` matched nicht zwischen `_` und Digit. Pattern nutzt deshalb Lookarounds `(?<!\d)(\d{1,2})(?!\d)`.
- **Doppel-Extension:** `persoenliches_03.odt.docx` → Strip-Loop entfernt mehrere Alpha-Extensions, bis nur noch der Body übrig bleibt.
- **Eindeutigkeit Pflicht:** Nur wenn **genau eine** 1-31-Zahl im stripped Body steht (`Datei 5 und 12.docx` → null).

## Chapter-Hierarchie (Migration 135)

`chapters.parent_chapter_id` (FK auf `chapters(chapter_id)`, ON DELETE SET NULL). Content-Store-Backend ([lib/content-store/backends/localdb.js](../lib/content-store/backends/localdb.js)) propagiert das Feld in `createChapter`/`loadChapter`/`listChapters` und `_chapterRow`. Position-Scope bei `createChapter`: bei gesetztem `parent_chapter_id` zählt die Position innerhalb des Parents, sonst auf Top-Level. Worker-Caches:

- `chapterByYear: Map<number, chapter_id>` — Year-Chapter (Top-Level)
- `chapterByYearMonth: Map<"YYYY-MM", chapter_id>` — Month-Sub-Chapter

Im Merge-Modus werden bestehende Year- und Month-Sub-Chapter aus dem Buch eingelesen und wiederverwendet: Jahr über den Namen (4-stellige Zahl), Monat über den Namen des Unterkapitels (`2020 März`, `2020 March`, auch nur `März`; ein führendes Jahr muss das des Eltern-Kapitels sein). **Nicht** über `chapters.position` — die materialisiert `book_order` buchweit depth-first, 1–12 ist dort kein Monat. Am Ende sortiert `contentStore.sortChapterSlots` die Jahres- und Monatskapitel chronologisch innerhalb ihrer bisherigen Plätze; andere Einträge des Users bleiben stehen. Ein Merge, der ein früheres Jahr oder einen früheren Monat nachliefert, landet so nicht am Ende.

**Frontend-Hinweis:** [public/js/book/tree.js](../public/js/book/tree.js) und der Book-Organizer rendern Chapter aktuell flach (alle Chapter als Siblings). Die Hierarchie liegt korrekt in der DB; eine nested-Rendering-UI ist separate Arbeit.

## Einfügen in ein bestehendes Buch

- **Schon vorhandene Tage:** vor dem Anlegen liest der Job die Abschnittsnamen des Zielbuchs. Trägt eine Datei einen Namen, den es dort schon gibt, wird sie mit `duplicates=skip` (Default) übersprungen (`DUPLICATE`, im Import-Log und `result.duplicatesSkipped`) — ein zweiter Lauf desselben Archivs legt so nichts doppelt an. Mit `duplicates=keep` kommt der neue Abschnitt daneben, mit dem nächsten freien Suffix `(2)`, `(3)` … über Buch und Lauf hinweg. Die Karte zeigt die Wahl nur bei Tagebuch + «in offenes Buch».
- **Rückbau bei Abbruch/Fehler:** `makeImportRollback` ([lib/import-rollback.js](../lib/import-rollback.js)) merkt sich jeden angelegten Abschnitt und jedes angelegte Kapitel und entfernt sie wieder, wenn der Job abbricht oder scheitert — Abschnitte zuerst (sie landen im Papierkorb wie jede gelöschte Seite), dann die dann leeren Kapitel von innen nach aussen. Bestehende Kapitel und Abschnitte des Users fasst er nie an. Ein neues Buch (`new-book`) nimmt stattdessen `discardImportedBook` als Ganzes zurück. Gilt ebenso für den [Manuskript-Import](manuscript-import.md).

## Pflicht-Invarianten

- **Content-Store-Facade exklusiv** für Book/Chapter/Page-Create — HTML-Clean greift dort automatisch.
- **Job-Result `bookId`** für Frontend-Nav (lädt Buch + setzt Hash).
- **Kapitel-Cache by Year:** `chapterByYear`-Map verhindert Dubletten. Merge-Modus liest existierende Year-Chapters (Name = 4-stellige Zahl) und hängt an.
- **Sortierung chronologisch** vor Page-Create; Kapitel danach über `sortChapterSlots` (siehe oben).
- **Duplikat-Daten** (echte Datums-Quellen `filename`/`first-line`/`ai`/`mtime`, gleicher Tag): Kollisions-Resolve in zwei Stufen.
  1. `extractTitle()` pro File: alle mit Thema → Page-Name = `YYYY-MM-DD <Thema>` (eigene Pages).
  2. Files ohne Thema werden in den ersten Eintrag des Tages **gemerged** (HTML konkateniert mit `<hr class="day-merge">`). Mixed-Fall: themaless-Files gehen ins erste themaful-Target. Garantiert: ein Tag = ein Eintrag pro „Thema", kein nackter `(2)`-Suffix mehr für reine Datums-Pages.
  - Restliches `(2)`-Suffix greift weiter für synthetische Datums-Quellen (`month-only`/`year-only`) bei identischem aufgelösten Page-Namen.
- **Datei-Limit 10 MB pro Datei** (entpackt), ZIP-Limit 200 MB, Mac-Resource-Forks (`._*`, `__MACOSX/`, `.DS_Store`) gefiltert.

## Frontend

Karte [public/js/cards/folder-import-card.js](../public/js/cards/folder-import-card.js) + Partial [public/partials/folder-import.html](../public/partials/folder-import.html). Drop-Zone + File-Input. Job-Polling via `startPoll`. Hash-Permalink: `#import` (book-unabhängig, weil `new-book`-Modus kein Buch braucht).

## Skipped-Reasons

| Reason | Bedeutung |
|--------|-----------|
| `BAD_PATH` | kein Jahresordner im Pfad (`YYYY/Datei` oder `YYYY/Monat/Datei`) |
| `UNSUPPORTED_EXT` | Endung nicht in `SUPPORTED_EXTS` (`.docx`, `.doc`, `.odt`, `.abw`) |
| `DUPLICATE` | nur merge mit `duplicates=skip`: gleichnamiger Abschnitt steht schon im Buch |
| `FILE_TOO_LARGE` | > 10 MB pro Datei beim Entpacken, oder das DOCX/ODT-Innenleben reisst `DOC_ZIP_LIMITS` |
| `PARSE_FAILED` | mammoth/odt-Parser warf |
| `ZIP_READ_FAILED` | JSZip konnte Entry nicht entpacken |
| `CREATE_FAILED` | Content-Store-Page-Create warf |
