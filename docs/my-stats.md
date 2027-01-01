# Meine Statistik

Karte `myStatsCard` ([public/js/cards/my-stats-card.js](../public/js/cards/my-stats-card.js), Partials `public/partials/my-stats*.html`): Schreib-Kennzahlen über **alle eigenen Bücher** (`role='owner'`, ohne Bücher mit `book_settings.exclude_from_stats`). User-gebunden, nicht buch-gebunden.

Rechnung: pure Funktionen in [cards/my-stats-compute.js](../public/js/cards/my-stats-compute.js) (Facade über `my-stats-compute/`: `series`, `volume`, `rhythm`, `readability`, `goals`, `work`) und [cards/my-stats-trends.js](../public/js/cards/my-stats-trends.js); Tests: [tests/unit/my-stats-compute.test.mjs](../tests/unit/my-stats-compute.test.mjs).

## Datenquellen

| Quelle | Inhalt | Frische |
|---|---|---|
| `GET /me/profile-stats` ([routes/usersettings/profile-stats.js](../routes/usersettings/profile-stats.js)) | Live-Bestand aus `page_stats` (Summe + `books_detail` je Buch inkl. `created_at` als App-Datum und Ziel-Feldern), Kapitelzahl live über den Content-Store, Schreib-/Lektoratszeit gesamt, heutige Schreibsekunden, Stunden-Histogramm (`writing_hour`), Lektorat-Befund (`page_checks`, [db/profile-lektorat.js](../db/profile-lektorat.js)) | live |
| `GET /me/profile-stats-history` | `history` = `book_stats_history`-Snapshots je (Buch, Tag) inkl. Import-Zähler `imported_*`; `writing`/`lektorat`/`sessions` = Tagesreihen aus `writing_time`/`lektorat_time`/`writing_session`; `hours` = Schreibsekunden je (App-Tag, Stunde) aus `writing_hour`, über Bücher summiert, nur Zeilen mit Tag; `sprints` = Schreibsprints aus `writing_sprints`; `writing_others` = Schreibzeit der Mitautoren je (Buch, Tag); `findings`/`checked_words` = Fehlertypen und Textmenge je App-Tag; `activity`/`activity_since` = eigene Textarbeit aus `writing_activity` | Snapshots: nächtlicher Sync ([lib/cron.js](../lib/cron.js) → `syncAllBooks`); Zeitreihen: live (Heartbeat) |

Scheitert eine der beiden Routen, zeigt die Karte den Ladefehler statt Kacheln: ohne Verlauf wären Zuwachs, Serien und Prognose 0 statt unbekannt. Die Kacheln stehen, sobald ein eigenes Buch Inhalt oder Schreibzeit hat **oder** eigene Sprints bzw. Textarbeit in einem fremden Buch vorliegen (`myStatsShowGrid`).

Kehrt der User in den Tab zurück, lädt die Karte still nach; hat der App-Tag gewechselt, rechnet sie auch bei gleichen Daten neu.

Buchnamen kommen aus der Root-Buchliste (`Alpine.store('nav').books`), nicht aus den Routen.

## Aufbewahrung der Snapshots

`book_stats_history` wird von [lib/cache-cleanup.js](../lib/cache-cleanup.js) (Policy `thin-monthly`) **ausgedünnt, nicht gelöscht**: die jüngsten 365 Tage bleiben tagesgenau, ältere Zeilen nur als letzter Snapshot je Buch und Kalendermonat. Damit hat jedes Zeitfenster eine Basis vor seinem Beginn — mindestens den Monatsend-Stand.

## Zeitfenster

Presets 30 T / 90 T / 1 J = genau 30 / 90 / 365 Kalendertage **inklusive heute**; „Alle" = kein Filter. Freies Von/Bis hat Vorrang; ein vertauschtes Von/Bis wird getauscht ([series.js](../public/js/cards/my-stats-compute/series.js)#`resolveWindow`). Alle Tagesgrenzen rechnen im App-Datum (`app.timezone`), per ISO-Tagesarithmetik — nie mit Uhrzeiten der Browser-Zeitzone.

Jede Kachel trägt ein Geltungs-Tag (`myStatsScope`):

| Tag | Kacheln |
|---|---|
| **im Zeitraum** (ohne Filter: „gesamt") | Umfang-Hero, Schreibrhythmus-Kennzahlen, Wochentage, Tageszeit-Muster, Sessions, Vorperioden-Vergleich, Aufwand, Schreibzeit pro Buch, Entwicklungs-Chart, Fehlertypen, Neu und gestrichen, Schreibort |
| **letzte 52 Wochen** | Streak-Heatmap (Raster aus der ungefilterten Reihe) |
| **aktuell** | Bücher/Kapitel/Wortformen im Hero, Lesbarkeit, Lektorat, Umfang nach Kategorie, Bücher & Ziele |
| **gesamt** | Meilensteine, Tagesziel |
| **seit {Datum}** | KI-Jobs (ältester vorhandener Lauf) |

## Importe

`book_stats_history.imported_chars`/`imported_words`/`imported_pages` sind **kumulativ** je Buch: der bis zu diesem Snapshot aufsummierte Zuwachs aus Importen (Ordner, Manuskript, `.swbook`, WordPress, HubSpot). [lib/import-baseline.js](../lib/import-baseline.js)#`seedImportBaseline` bucht ihn (Stand nach dem Sync minus `page_stats` davor, bei einem Umzug mit eigenem Verlauf minus dem jüngsten mitgebrachten Snapshot: dieser Umfang wurde geschrieben) auf die heutige Zeile und legt — nur wenn der Vortag **fehlt** — eine Kopie samt Zähler als Vortags-Baseline an; ein echter Nacht-Snapshot von gestern bleibt unverändert (sonst verlöre er, was heute vor dem Import geschrieben wurde); der Sync ([routes/sync.js](../routes/sync.js)) erbt den Zähler in jede neue Tageszeile vom jüngsten Vorgänger. Rechnungen über Umfang ziehen ihn ab ([volume.js](../public/js/cards/my-stats-compute/volume.js)#`valuesOfSnap`; Live-Stand minus Zähler des jüngsten Snapshots): Umfang im Zeitraum, Vorperioden-Vergleich, Wochen-Delta, Schreibtempo (Z/h), das Prognose-Tempo und «Heute» (Bücher & Ziele wie Heute-Ring im Header, [today-ring.js](../public/js/today-ring.js)). **Bestandswerte** (Hero ohne Zeitraum, Entwicklungs-Chart, Bücher & Ziele, Meilensteine) zeigen den Bestand inklusive Importe. Importe vor Einführung des Zählers sind nicht erfasst (Zähler 0).

## Umfang im Zeitraum

Netto-Bestandsdifferenz je Buch, summiert ([volume.js](../public/js/cards/my-stats-compute/volume.js)#`computeVolumeDelta`):

- **Endstand:** reicht das Fenster bis heute, der Live-Stand aus `books_detail` (der heutige Nacht-Snapshot existiert noch nicht); sonst der jüngste Snapshot ≤ Fensterende.
- **Basis:** jüngster Snapshot ≤ Fensterbeginn − 1. Fehlt er, ist das Buch im Fenster neu (voller Zuwachs zählt) — oder seine Historie reicht nicht zurück: Anlagedatum vor dem Fenster (`created_at`; ohne Anlagedatum: das Buch beginnt mit der ältesten Historie überhaupt, und die liegt an der 365-Tage-Grenze). Dann ist der erste Snapshot im Fenster die Basis, und die Karte zeigt den Hinweis „Näherungswert".
- **Randlücken:** liegt der Basis- oder End-Snapshot mehr als `SNAPSHOT_GAP_TOLERANCE_DAYS` (3) vor seinem Stichtag — Monats-Historie älter als ein Jahr, ausgefallene Syncs —, gilt der Wert ebenfalls als „Näherungswert". Lücken **innerhalb** des Fensters ändern die Differenz nicht.
- **Netto:** Löschungen und Beiträge von Co-Autor:innen zählen mit, Importe nicht (siehe „Importe"); ein negativer Wert trägt das Tag „netto".

Dieselbe Regel gilt für den Vorperioden-Vergleich und das Wochen-Delta („diese Woche").

## Schreibrhythmus

- **Aktive Tage, aktuelle und längste Serie** zählen Tage mit Schreibsekunden > 0 im Fenster ([rhythm.js](../public/js/cards/my-stats-compute/rhythm.js)#`computeStreakStats`). Eine Serie reisst an jedem Kalendertag ohne Treffer; ein heute noch leerer Tag bricht die aktuelle Serie nicht. Die aktuelle Serie zählt ab heute und ist darum ausgeblendet, wenn der Zeitraum vor heute endet. Der Meilenstein „Schreibtage" nutzt dieselbe Tageszählung über alle Daten.
- **Sessions** sind je Buch gespeichert (`writing_session`, ein Buchwechsel beginnt eine neue Zeile); die Karte fasst sie über alle Bücher zu Sitzungen zusammen, solange die Pause höchstens 15 Minuten beträgt ([my-stats-trends.js](../public/js/cards/my-stats-trends.js)#`mergeSessionsAcrossBooks`, dieselbe Grenze wie `SESSION_GAP_SECONDS`). Angezeigt wird der Median («typische Dauer»), der Schnitt steht im Tooltip.
- **Schreibtempo** ([work.js](../public/js/cards/my-stats-compute/work.js)#`computeWritingPace`): Σ Zuwachs / Σ Stunden über die Tage, an denen beides gemessen ist — die Tagesregel der Buchentwicklung (`tempoRows`: mindestens 10 min, Snapshot am Vortag, Netto-Zuwachs, ohne Importe), je Buch, nur Tage mit eigener Schreibzeit; die Zeit der Mitautoren steht mit im Nenner. **Why:** Bestand durch Schreibzeit rechnete Text von vor der Zeiterfassung als geschrieben.
- **Wochentags-Muster** ([rhythm.js](../public/js/cards/my-stats-compute/rhythm.js)#`computeWeekdayPattern`): Ø Schreibminuten je Kalendertag des Wochentags — Nenner sind alle Kalendertage dieses Wochentags ab dem späteren von Zeitraum-Beginn und erstem Schreibtag (über die ganze Schreibzeit-Reihe, nicht nur das Fenster) bis einschliesslich heute bzw. Zeitraum-Ende; Tage ohne Schreiben zählen als 0, Tage vor dem ersten Schreibtag gar nicht. **Why:** in 30 Tagen kommt ein Wochentag 4- oder 5-mal vor, eine Summe verzerrte um bis zu 25 %. Tooltip: Schnitt und Summe.
- **Tageszeit-Muster** ([rhythm.js](../public/js/cards/my-stats-compute/rhythm.js)#`computeHourPattern`): Schreibminuten je Stunde (App-Zeitzone), im Zeitraum aus `hours`, ohne Zeitraum aus `by_hour`. `writing_hour` trägt den App-Tag erst seit Migration 415; ältere Zeilen haben `date` NULL und zählen nur ohne Zeitraum. Beginnt ein Zeitraum vor dem ersten Tag mit Tageswert und gibt es solche Altzeilen, nennt die Kachel den Erfassungsbeginn ([rhythm.js](../public/js/cards/my-stats-compute/rhythm.js)#`computeHourCoverage`).
- **Ziel-Trefferquote je Wochentag** ([rhythm.js](../public/js/cards/my-stats-compute/rhythm.js)#`computeWeekdayGoalRate`, nur mit Tagesziel): Anteil der Kalendertage eines Wochentags, an denen das Ziel erreicht war — Nenner wie beim Wochentags-Muster ab dem späteren von Zeitraum-Beginn und erstem Schreibtag (die Karte übergibt denselben `firstActiveIso`), aber nur bis gestern bzw. Zeitraum-Ende. Tage ohne Schreiben zählen als verfehlt, Tage vor dem ersten Schreibtag gar nicht, heute zählt nicht.
- **Tagesziel** (Minuten/Tag, Profil): erreicht, wenn Sekunden ≥ Ziel·60 — in der Ziel-Serie wie in der Heatmap-Färbung (Modus „Ziel"). Heute zählt der Live-Wert `today_writing_seconds`.
- **Meilenstein „Bücher"** zählt nur Bücher mit Inhalt.

- **Schreibzeit je Buch:** die Kachel «Deine Schreibzeit» der Buch-Übersicht ([writing.js](../public/js/book-overview/writing.js)) rechnet Tagesschnitt, besten Tag und Wochentags-Muster mit denselben Funktionen aus [rhythm.js](../public/js/cards/my-stats-compute/rhythm.js), aber nur für das offene Buch und immer über die ganze Schreibzeit.
- **Heatmap:** Raster, Monats- und Wochentags-Achse teilt sie mit der Buch-Übersicht ([streak-grid.js](../public/js/streak-grid.js), Fragment [streak-heatmap.html](../public/partials/streak-heatmap.html)).
- **Wer Zeit bucht:** Schreibzeit und Diktat ab Rolle `editor`, Lektoratszeit ab `lektor` ([time-tracking.js](../routes/history/time-tracking.js)). Darunter antwortet der Server `200` mit 0 statt `403`. **Why:** fremde Sekunden stehen im Nenner des Schreibtempos des Besitzers; einen abgelehnten Ping sendet die Mac-App endlos erneut.

## Sprints

Der Schreibsprint im App-Kopf ([header-sprint.js](../public/js/cards/header-sprint.js), Store `sprint` in [sprint-store.js](../public/js/cards/sprint-store.js)) läuft gegen die Uhr (Zeitziel) oder bis zu einem Zeichenziel — immer im **Buch, in dem er gestartet wurde**. Startwert ist die Live-Zeichensumme des Buchs (dieselbe Quelle wie der Tagesring); gezählt werden danach **nur die eigenen Saves im Sprint-Buch, von jedem Gerät**. Maßgeblich zählt der Server ([db/page-revisions.js](../db/page-revisions.js)#`ownCharsBetween`): Summe der Zeichen-Deltas der eigenen Revisionen im Sprint-Fenster, je gegen die Vorgängerin des Abschnitts — Notebook-, Focus-, Bucheditor und Mac-App gleich, übernommene Lektorat-/Chat-Vorschläge auch; `import`, `restore` und `review` zählen nicht, Teilen und Zusammenführen auch nicht (samt ihrem Stand davor: Umbauten verschieben Text, sie schreiben keinen), Text von Mitautoren nie (auch nicht als eigener Zuwachs: das eigene Delta rechnet gegen den Mitautor-Stand). Ein neuer Abschnitt zählt gegen den leeren Stand. Der Knopf fragt den Serverstand alle 20 s ab (`GET /me/sprints/progress`, nur im sichtbaren Tab, bei Rückkehr sofort); dazwischen schreibt jeder eigene Web-Save sein Delta sofort gut (`_syncPageStatsAfterSave` in [tree/stats.js](../public/js/book/tree/stats.js) → `ownChars` und `localTotal`), damit die Anzeige nicht hinterherhinkt. Eine Antwort ergibt Serverstand plus die lokalen Gutschriften seit ihrem Absenden — ein währenddessen gelandeter Save verschwindet nicht. Ein lokal erreichtes **Zeichenziel** beendet den Sprint erst, wenn eine frische Abfrage es bestätigt (die lokale Gutschrift kann einen Save doppelt zählen, der in der Abfrage schon steckte); ohne Antwort (offline) endet er auf den lokalen Stand. Der Nachzug nach verworfenem Offline-Text (Revision `after offline` ohne Autor) zählt für das Konto der abgelösten Revision. **Uhren:** Start und Ende setzt die Client-Uhr, `created_at` der Revisionen die Server-Uhr; Abfrage und Abschluss schicken `client_now` mit, der Server verschiebt das Zählfenster um den Versatz (bis 12 h glaubhaft). **Netto:** Löschen im Text zieht ab. **Why Server:** die Mac-App speichert direkt am Server, an der Web-App vorbei — eine reine Browser-Zählung sah ihren Text nie.

Ein Zeitsprint endet von selbst, wenn die Zeit um ist, ein Zeichensprint beim Erreichen des Ziels, jeder spätestens nach 12 Stunden; «Beenden» schliesst ihn früher ab, «Verwerfen» speichert nichts. Das gespeicherte Ende ist nie später als die geplante Zeit ([sprint.js](../public/js/sprint.js)#`sprintEndMs`) — ein geschlossener oder gedrosselter Hintergrund-Tab verlängert den Sprint nicht. Ein laufender Sprint übersteht einen Reload (`localStorage`, Buch-ID als String wie `nav.selectedBookId`) und gehört dem Konto, das ihn gestartet hat (ein anderer Login im selben Browser übernimmt ihn nicht). Mehrere Tabs teilen ihn über das `storage`-Ereignis: Start, eigene Zeichen und Abschluss eines Tabs sieht jeder andere. Wechselt der User das Buch, zählen die Zeichen erst wieder im Sprint-Buch.

Gespeichert wird beim Abschluss per `POST /me/sprints` ([routes/usersettings/sprints.js](../routes/usersettings/sprints.js)) in `writing_sprints` (je User und Buch). Dauer und Zeichen rechnet der Server (Zeichen wie oben bis 20 s nach dem Ende, nie nach «jetzt» — ein Save, der beim Ablauf unterwegs war, landet kurz danach; ein `chars_end` des Clients zählt nicht), die Bilanz übernimmt seine Zahl. Vor dem Speichern lässt der Abschluss die offenen Editoren sofort speichern (`EVT.SPRINT_FLUSH`, Notebook- und Bucheditor, sonst 60–120 s Autosave; höchstens 8 s Warten), der Focus-Editor speichert ohnehin nach 1,5 s. Was ein Gerät erst nach dem Nachlauf hochlädt (Mac-App offline), fehlt in der Bilanz; unter einer Minute wird nichts gespeichert (`SPRINT_TOO_SHORT`), mehr als 12 Stunden oder ein Ende in der Zukunft sind ungültig. Derselbe Start desselben Kontos im selben Buch ist derselbe Sprint: ein zweiter POST (zweiter Tab, «Erneut speichern») antwortet `200` mit der vorhandenen `id` statt eine Zeile anzulegen. Scheitert das Speichern, bleibt die Bilanz stehen und bietet «Erneut speichern».

Die Kachel «Schreibsprints» im Schreibrhythmus zeigt im Zeitfenster (Startdatum als App-Datum) Anzahl, Median der Zeichen pro Stunde, Ziel-Quote und den besten Sprint ([sprint.js](../public/js/sprint.js)#`computeSprintStats`). Anders als die übrigen Kacheln liest sie über **alle** Bücher des Kontos (jede Rolle, ohne `exclude_from_stats`): Sprints sind per `user_email` ohnehin nur die eigenen, und eine Mitautorin sprintet auch in fremden Büchern. Ziel erreicht heisst: Zeichenziel geschafft bzw. beim Zeitziel die volle Zeit durchgehalten. Sie erscheint erst, wenn es im Fenster einen Sprint gibt.

## Entwicklungs-Chart

- **Inhalts-Metriken** (Zeichen, Normseiten, Wörter, Wortformen, Abschnitte, Kapitel): Linie über die Snapshot-Tage plus einen Live-Punkt für heute aus `books_detail` ([series.js](../public/js/cards/my-stats-compute/series.js)#`withLiveToday`; Wortformen und Kapitel tragen dort den jüngsten Snapshot weiter), Y-Achse ab 0; je Bucket der jüngste Stand. Gesamt-Linie: ein Buch ohne Zeile an einem Tag (ausgefallener Sync, Teil-Sync von heute, abweichender Monatsend-Tag) zählt mit seinem letzten bekannten Stand ([series.js](../public/js/cards/my-stats-compute/series.js)#`carryForwardTotals`, über die ganze Historie gerechnet, dann aufs Fenster).
- **Granularität:** bei jedem Laden und Zeitraumwechsel vorgewählt nach der Spanne (`autoGranularity`: bis 90 Tage Tag, bis 730 Woche, darüber Monat; ohne Von ab dem ältesten Datenpunkt). Die Buttons überschreiben die Wahl bis zum nächsten Zeitraumwechsel. Grund: die Kategorie-Achse gibt jedem Punkt dieselbe Breite, und die Historie älter als ein Jahr ist nur monatlich.
- **Zeit-Metriken** (Schreib-/Lektoratszeit): Balken auf lückenloser Kalenderachse (Tage ohne Wert = 0), Einheit je Granularität (min/Tag, min/Woche, min/Monat); kumuliert als Linie. Minuten werden erst nach dem Summieren gerundet. Pro Buch: gestapelte Balken. Mit Tagesziel zeigt Schreibzeit/Tag eine Ziellinie.
- **Leerzustand:** ohne Snapshot-Historie „füllt sich nachts", sonst „Keine Daten im Zeitraum".

## Lesbarkeit & Wortformen

`unique_words`/`chapter_count` NULL heisst «an diesem Tag nicht gemessen», nie 0: der Chart lässt solche Zeilen weg ([series.js](../public/js/cards/my-stats-compute/series.js)#`rowsWithMetric`), der Trend vergleicht nur Bücher mit Messwert an beiden Stichtagen.

Wert = zeichengewichteter Schnitt (Lesbarkeit) bzw. Summe (Wortformen) über den letzten Snapshot je Buch. Der Trendpfeil vergleicht mit dem Stand vor 30 Tagen, **nur über Bücher, die zu beiden Zeitpunkten existierten**. Die Lesbarkeit (Flesch, LIX, Satzlänge) wird **je Messsprache** gemittelt ([readability.js](../public/js/cards/my-stats-compute/readability.js)#`computeReadability`, Sprache je Buch aus `languages` von `/me/profile-stats-history`, normalisiert über [lib/style-lang.js](../lib/style-lang.js)#`styleLanguage`); bei mehr als einer Sprache steht je Sprache eine Gruppe mit Sprachpräfix, Hauptsprache (mehr Text) zuerst, Trend je Gruppe. **Why:** Flesch nach Amstad und nach Flesch sind zwei Formeln, LIX und Satzlänge liegen im Englischen systematisch tiefer — ein gemischter Schnitt wäre keine der beiden Skalen ([stil-heatmap.md](stil-heatmap.md#buchsprache)). Wortformen bleiben eine Summe über alle Bücher. Wortformen werden je Buch gezählt und addiert — dasselbe Wort in zwei Büchern zählt zweimal (darum nicht „Wortschatz", siehe [wortschatz.md](wortschatz.md)).

## Bücher & Ziele / Prognose

[goals.js](../public/js/cards/my-stats-compute/goals.js)#`computeBookGoals`:

- **Sprünge** ([my-stats-card.js](../public/js/cards/my-stats-card.js)): Buchname öffnet die Buch-Übersicht, die Ziel-Zelle («Ziel setzen» ohne Ziel) die Bucheinstellungen auf dem Reiter «Ziele». Beide wechseln vorher ins Buch über `_switchToBook` ([app-navigation.js](../public/js/app/app-navigation.js)), dieselbe Kette wie der Buchwechsel per Auswahl und der Job-Queue-Sprung.

- **Heute** = Live-Stand ohne Import-Zähler (des jüngsten Snapshots) minus letzter Snapshot vor heute ohne seinen Zähler (≥ 0). Ohne Snapshot vor heute 0 — außer das Buch ist heute angelegt (`created_at`), dann zählt es gegen 0 wie im Umfang im Zeitraum. **Näherung** (`todayApprox`, Zelle zeigt „≈ seit …" bzw. „kein Vortagsstand"): der Vergleichsstand ist älter als gestern (ausgefallener Nacht-Sync, «Heute» enthält dann mehrere Tage) oder fehlt ganz.
- **Tagesziel des Buchs** (`daily_goal_chars`): aufgelöst über `resolveDailyGoal` ([utils/format.js](../public/js/utils/format.js)) wie Header-Donut und Buch-Übersicht — NULL (nie gesetzt) = eine Normseite, 0 = bewusst kein Tagesziel.
- **Tempo und Prognose rechnet [writing-pace.js](../public/js/writing-pace.js)** — derselbe Kern für «Bücher & Ziele», die Gesamt-Prognose und die Schreibziel-Kachel der Buch-Übersicht ([projection.js](../public/js/book-overview/projection.js)). Gegated: [writing-pace-single-place.test.mjs](../tests/unit/writing-pace-single-place.test.mjs).
- **Tempo** (`recentDailyChars`) = Zeichen-Zuwachs ohne Importe pro Kalendertag zwischen dem Stand von vor 30 Tagen und dem Live-Stand von heute; ein jüngeres Buch nimmt seinen ältesten Snapshot (kürzeres Fenster, `paceDays`). Struktur-Sprünge (über 30'000 Zeichen am Tag, in beide Richtungen) zählen nicht. Angezeigt als „⌀ n Z/Tag, letzte d Tage".
- **Prognose** = heute + Restumfang / Tempo. Jenseits von 5000 Tagen (~14 Jahre) gilt das Tempo als nicht nennenswert, ohne Zuwachs gibt es keine Prognose; unter 7 Tagen Verlauf heisst das „zu wenig Verlauf" statt „kein Tempo". Mit Frist zusätzlich „im Plan"/„hinter der Frist" als Text und das nötige Tempo bis zur Frist (am Fristtag selbst der ganze Rest, danach keines).
- **Schmale Kachel** (bis 600 px): ein Block je Buch, Spaltennamen aus `data-label`, Sortierköpfe als Zeile darüber — kein seitliches Scrollen.
- **Fortschritt** in Prozent (`progressPct`, [utils/format.js](../public/js/utils/format.js)): 100 % nur bei erreichtem Ziel, darunter höchstens 99.
  Ein als fertig markiertes Buch (`is_finished`) unter seinem Ziel hat den Status «Fertig» (keine Frist, nie überfällig) und bekommt weder Prognose noch nötiges Tempo.
- **Spanne** (`forecastRange`): dieselbe Prognose mit dem Tempo über 7, 30 und 90 Tage (`FORECAST_RANGE_DAYS`); angezeigt nur, wenn die Daten auseinanderliegen.
- **Gesamt-Prognose** ([my-stats-trends.js](../public/js/cards/my-stats-trends.js)#`computeOverallForecast`): Summe der Restumfänge / Summe der Tempi aller Bücher mit offenem Ziel, ohne fertig markierte; Spanne wie je Buch aus den summierten Tempi je Fenster.

## Lektorat-Befund

**Offene** Fundstellen je Abschnitt: jüngster `page_checks`-Lauf minus die Übernahmen, nach der gemeinsamen Zählregel [lib/lektorat-findings.js](../lib/lektorat-findings.js)#`pageFindings` (wie Fehler-Heatmap). Die gemeldete Zahl steht im Tooltip. Rechnung: [lib/lektorat-profile.js](../lib/lektorat-profile.js)#`computeLektoratProfile`. Trend gegen den offenen Stand bis einschliesslich heute − 30 Tage (nur damals gelaufene Prüfungen und damals gebuchte Übernahmen; Schwelle ±0,2 Fundstellen/Abschnitt), **nur über Abschnitte, die zu beiden Zeitpunkten geprüft waren** (`trendPages`). Der Stichtag ist der Beginn des App-Tags als UTC-Instant (`dayStartIsoOf`), weil `checked_at` ein UTC-Zeitstempel ist. Das Ergebnis ist im Prozess gemerkt, bis sich ein Lauf oder der Tag ändert; gerechnet wird Abschnitt für Abschnitt mit Pausen für andere Requests, gleichzeitige Aufrufe teilen sich eine Rechnung ([db/profile-lektorat.js](../db/profile-lektorat.js)).

## Häufigste Fehlertypen

Fundstellen je Typ im Zeitraum, die acht häufigsten, über alle Prüfungen der eigenen Bücher (nicht je Prüfer).

- Eine Stelle (`original`), die ein späterer Lauf desselben Abschnitts erneut meldet, zählt einmal, am Tag der ersten Meldung.
- **Übernommen** in % der entschiedenen Fundstellen: der Lauf hat mindestens eine Übernahme, oder die Stelle wurde in einem anderen Lauf übernommen.
- **Trendpfeil:** Fundstellen der **Erstprüfungen** je 1000 geprüfte Wörter gegen die gleich lange Zeit davor (ohne Zeitraum: 90 Tage gegen die 90 davor), Schwelle ±20 %, mindestens 1000 Wörter je Seite. **Why Erstprüfung:** ein Folgelauf sieht schon korrigierten Text. Ein Modellwechsel des Lektorats verschiebt den Wert ebenfalls.

## Neu und gestrichen, Schreibort

Quelle `writing_activity` ([db/writing-activity.js](../db/writing-activity.js)): je Konto, Buch, App-Tag, Quelle und Gerät (`mobile` = Android/iOS) die geschriebenen und gestrichenen Zeichen, gebucht bei jedem eigenen Save ([db/page-revisions.js](../db/page-revisions.js)#`insert`). **Why eigene Tabelle:** `page_revisions` wird nach 24 h ausgedünnt, die Zahl eines Tags schrumpfte sonst nachträglich.

- **Zählweise** (`wordDelta`): Zeichen neuer und weggefallener Wörter gegen den vorigen Stand, ohne Leerraum. Ein ersetztes Wort zählt auf beiden Seiten, Umstellen auf keiner. Ist das erste geänderte Wort nur verlängert oder gekürzt («Hau» → «Haus.»), zählt der Unterschied: der Autosave trifft oft mitten ins Wort.
- **Zählt nicht:** Import, Wiederherstellen, Word-Rücklauf, Teilen, Zusammenführen, Offline-Zwischenstände (der Save nach dem Wiederverbinden trägt ihren Zuwachs).
- **Schreibort:** `focus` → Fokus-Editor, `book` → Bucheditor, `macapp` → Mac-App, `androidapp` → Android-App (sendet `main`; erkannt am Client-Label mit Gerätename statt Browser, `activitySource`), alles andere (auch übernommene Lektorat-/Chat-Vorschläge) → Notebook-Editor. Anteil an den bewegten Zeichen (neu + gestrichen).
- **Alle Bücher des Kontos** (jede Rolle, ohne `exclude_from_stats`), wie die Sprints.
- **Altbestand** (`estimated = 1`): Netto-Deltas der bei Migration 418 noch vorhandenen Revisionen. Reicht der Zeitraum davor zurück, nennt die Kachel den Beginn der genauen Erfassung.

## KI-Jobs

Kachel aus [partials/my-stats-jobs.html](../public/partials/my-stats-jobs.html), Logik [cards/my-stats-jobs-methods.js](../public/js/cards/my-stats-jobs-methods.js): eigene Läufe je Job-Typ (Anzahl, Fehler, Ø Dauer, Ø Tokens, letzter Lauf) aus `job_runs`, über **alle Bücher** oder ein per Combobox gewähltes. Zeile aufklappen → die letzten 20 Läufe des Typs; ohne Buchfilter mit Buchspalte. Endpunkte `GET /jobs/stats` und `GET /jobs/runs` ([routes/jobs/shared/router.js](../routes/jobs/shared/router.js)), `book_id` jeweils optional. Beide filtern auf `user_email` der Session — fremde Läufe in einem geteilten Buch erscheinen nicht, darum braucht der Buchfilter keinen Buch-Guard. Läufe ohne KI (`NO_AI_JOB_TYPES`: Wortschatz-Scan, Exporte, Importe, Syncs) fehlen. Geltungs-Tag «seit {Datum}» = ältester vorhandener Lauf (`firstRun`), weil `job_runs` nach Frist gelöscht wird; der Zeitraum-Filter der Karte wirkt hier nicht. Scheitert das Laden, steht die Meldung mit «Erneut versuchen», nie der Leerzustand. Zeilenlabel: `JOB_TYPE_LABELS` ([public/js/job-type-labels.js](../public/js/job-type-labels.js)).
