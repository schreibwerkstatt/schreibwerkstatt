# Plot-Werkstatt: Verbindungen zu anderen Funktionen

Teil von [Plot-Werkstatt](../plot.md); die Pflicht-Invarianten stehen dort.

## Cross-Feature: Figuren-Werkstatt

Plot und [Figuren-Werkstatt](../figur-werkstatt.md) befruchten sich gegenseitig — beide rein planend, nie generativ:

- **Psychologie im KI-Kontext** (s.o.): die Werkstatt-Mindmaps (Want/Need/Wound/Lie + Bogen + Konflikt) fliessen in Brainstorm + Consistency, damit Beats den inneren Konflikt der Figur bedienen.
- **`figurePlotUsage(bookId, userEmail, { draftFigureId, sourceFigureId })`** ([db/plot/figure-usage.js](../../db/plot/figure-usage.js)) — Beats, an denen eine (Werkstatt-)Figur beteiligt ist (direkt verlinkt **oder** als Strang-Hauptfigur, Live-Vererbung) + die gebundenen Stränge. Lesefertig angereichert (Akt, Strang, effektives Kapitel, Status, Intensität), in Board-Lesereihenfolge; alle JOINs auf (Buch, User) skopiert. Speist die Werkstatt-Jobs (umgekehrte Richtung: „Figurenbogen ↔ geplante Handlung") **und** die `/figure-usage`-Route.
- **Figur-Filter mit Vererbung:** `_beatMatchesFilter` (Katalog **und** Werkstatt) trifft auch Beats, deren Strang die Figur als Hauptfigur bindet (`_beatInvolvesCatalog`/`_beatInvolvesDraft`) — dieselbe Beat-Menge wie das Badge. `applyDraftFigureFilter(draftId)` (Event `plot:filter-draft-figure`) ist der Landepunkt der Navigation Werkstatt → Plot.
- **Neue Filter-Achse = drei Stellen, sonst wirkt sie nicht:** `_beatMatchesFilter` (der Chokepoint, den beide Boards + der Zähler + der Verworfen-Collapse durchlaufen), `plotFilterActive()` (ohne Eintrag reicht der ungefilterte Array durch, wenn sonst kein Filter steht) **und** die Deps-Arrays der drei `_memo`-Aufrufe in [coverage.js](../../public/js/book/plot/derived/coverage.js) (`fbeats`/`fcount`/`fcell` — ohne sie friert das Ergebnis ein). Steht die Achse ausserhalb von `plotFilters` (wie `plotHideImBuch`, `plotHideVerworfen`), gehört sie trotzdem in alle drei.
- **Figuren-Coverage** (`figureCoverage`/`figureCoverageRelevant` in [derived/coverage.js](../../public/js/book/plot/derived/coverage.js), lokales Aggregat, kein KI-Job): klappbares Panel unter der Filter-Leiste. Zwei Lücken — *ausgearbeitete Werkstatt-Figur ohne jeden Beat* (`developedNoPlot`) und *im Plot beteiligte Figur ohne ausgearbeiteten Bogen/Subtext* (`inPlotNoArc`). `_draftHasArc` ist das Client-Pendant zu `extractPsychologie` (gleiche stabile Container-IDs); Chips → `openWerkstattDraftById`.

## Cross-Feature: Motiv-Werkstatt

Beats und [Motive](../motiv-werkstatt.md) teilen die M:M-Brücke `motif_beats` (eine der fünf Soll-Brücken der Motiv-Werkstatt). Sie wird **bidirektional** kuratiert — die Wahrheit liegt in einer Tabelle, kein Snapshot, keine Drift:

- **Motiv-Seite:** das Seitenpanel der Motiv-Werkstatt verknüpft ein Motiv mit Beats (Full-Replace pro Motiv, `setMotifBeats`).
- **Plot-Seite:** der Beat-Edit verknüpft einen Beat mit Motiven (Full-Replace pro Beat, `_setBeatMotifs`). Beide Achsen berühren nur ihre eigenen Zeilen und komponieren konfliktfrei.

Ob ein Motiv in den Abschnitten eines geschriebenen Beats auch vorkommt, misst die Motiv-Werkstatt ([`beatOhneMotiv`](../motiv-werkstatt.md#schicht-1-messung-kein-ki-call)).

Read-only im Plot: jede Beat-Karte zeigt ihre verknüpften Motive als Entitäts-Referenzen vom Typ `motiv` (`beat.motifs` aus `listBeats`/`_beatRow`). Klick springt via `openMotifById` → `motiv:select` in die Motiv-Werkstatt. Der Motiv-Katalog fürs Picker (`motifsCatalog`, id + name + `theme_id`) und die Themen (`themesCatalog`, id + name) werden in `loadBoard` best-effort über `GET /motifs` geladen; `farbe` liefert der Server pro Beat mit, die Referenz nutzt sie nicht (einheitliche Typ-Farbe).

## Cross-Feature: Ideen-Board (Pendenzen am Beat)

Jede Beat-Karte zeigt die eigenen Pendenzen, die auf diesen Beat zeigen, als
Entitäts-Referenzen vom Typ `idee` (`x-entity-ref`) — geladen über `GET /ideen/links?target_kind=beat`
(non-fatal, [ideen-backlinks.js](../../public/js/book/ideen-backlinks.js)). Read-only
wie die Motiv-Badges darüber: kuratiert wird die Kante auf der Ideen-Seite, Klick
springt an die Stelle im Buch, an der die Pendenz hängt.

Dasselbe gilt für **Stränge** (`target_kind = 'thread'`, Chips im Strang-Kopf
des Grids, zweite Map `threadIdeaBacklinks`). Die KI liest die Ideen an Beat und
Strang mit: Konsistenz, Brainstorm und Plot-Chat sehen offene als „dem Autor
bekannt" und verworfene als „nicht erneut vorschlagen" — Details:
[ideen-board.md](../ideen-board/verknuepfungen.md#ideen-als-ki-kontext-und-in-anderen-ansichten).

**User-privat.** Anders als `plot_beats` (pro Buch + User) sind Ideen ein
Sichtbarkeits-Scope: der Endpunkt liefert nur die Ideen des Anfragenden. Details:
[ideen-board.md](../ideen-board.md).

## Rückverweise in Figuren, Orten, Szenen

Die Detailansichten von Figuren-, Orte- und Szenen-Karte zeigen die Beats, die an diesem Objekt hängen, als Zeile „Im Plot" mit Entitäts-Referenzen vom Typ `beat` (Klick → Beat im Board). Read-only: kuratiert wird im Beat-Edit. Ein Lesepfad für alle drei: `plotEntityLinks(bookId, userEmail, kind, { minScore })` ([db/plot/entity-links.js](../../db/plot/entity-links.js)) → `GET /plot/links`, im Frontend [plot-backlinks.js](../../public/js/book/plot-backlinks.js) + Fragment [plot-backlinks.html](../../public/partials/plot-backlinks.html) (Muster der Ideen-Rückverweise).

- **`figure`** — `plot_beat_figures` (Katalog-Figur, `fig_id`) **plus** Live-Vererbung: ein Beat in der Lane eines Strangs, dessen Hauptfigur die Figur ist, zählt mit (`inherited: true` → Referenz mit Zusatz „· Strang“). Direkt verlinkt schlägt geerbt. Dieselbe Beat-Menge wie Figur-Filter und Badge im Board. Werkstatt-Figuren haben ihren eigenen Weg (`/figure-usage`, siehe Figuren-Werkstatt).
- **`location`** — `plot_beat_locations`.
- **`scene`** — **abgeleitet**, nicht gepflegt: die Szenen-Fundstellen der Beat-Verankerung (`plot_beat_occurrences.kind = 'scene'`), mit dem Lese-Floor `plot.anchor.min_score` wie das Board. Steht erst nach einem Anker-Lauf.

Verworfene Beats fallen auf allen drei Achsen raus; Reihenfolge = Akt-Position, dann `sort_order`. Pro (Buch, User) skopiert wie das Board, Editor+ — ein Viewer bekommt 403, die Karte bleibt dann ohne die Zeile (non-fatal). Gegated: [tests/unit/plot-cross-feature.test.mjs](../../tests/unit/plot-cross-feature.test.mjs), [tests/integration/plot-routes.test.js](../../tests/integration/plot-routes.test.js).

## Kapitelbewertung: geplante Handlung als Kontext

Die Kapitelbewertung ([routes/jobs/kapitel.js](../../routes/jobs/kapitel.js)) bekommt die Beats, die auf das bewertete Kapitel zielen (eigenes `chapter_id`, sonst vom Strang geerbt; bei `include_subchapters` alle Kapitel des Teilbaums): `loadChapterPlanContext` ([review-context.js](../../routes/jobs/review-context.js)) → `_buildPlanContextBlock` ([prompts/review/context.js](../../public/js/prompts/review/context.js)), in Plan-Lesereihenfolge (`beatsInReadingOrder`), gedeckelt auf 30 Beats. Pro Beat Status, Akt, Strang, Figuren (inkl. geerbter Hauptfigur), Orte, Spannung und — nur wenn je ein Anker-Lauf stattfand — `im_text` (Fundstellen der Verankerung).

Drei Rahmungen sind Pflicht, wie beim Motiv-Block der Buchbewertung: der Plan ist **Absicht, keine Textwahrheit**; eine bewusste Abweichung ist **kein Fehler** (bewertet wird die Wirkung des Texts); ohne Anker-Lauf ist das Ist **unbekannt**, und „0× wiedergefunden" heisst nicht „fehlt sicher". Der Block zielt auf eine **bestehende** Achse des Profils (`_planAchse`: `dramaturgie`, sonst `kohaerenz`/`argumentation`/`komposition`) — keine neue Achse, ein Achsen-Key ist eine Persistenz-Konstante. `planContext` steht in der `optionsSig` des Kapitel-Caches, **nur wenn vorhanden** — ohne Plot-Planung bleibt die Signatur wortgleich und bestehende Cache-Einträge treffen weiter.

## Plan-Reiter im Referenz-Slot (am Schreibort)

Der Referenz-Slot neben dem **Notebook-Editor** hat einen Reiter „Plan" ([reference-plan.js](../../public/js/cards/reference-plan.js), Partial [reference-plan.html](../../public/partials/reference-plan.html)): die aktiven Beats des offenen Kapitels in Board-Lesereihenfolge (`beatReadingOrder`), mit Status, Akt · Strang · Zeit, Beschreibung und einer Reihe Entitäts-Referenzen (`x-entity-ref`) für Besetzung und Motive (höchstens sechs, Rest als «+N»), darunter «in Abschnitten» mit den Abschnitten der Fundstellen (`occ_top`) — dieselbe Zeilen-Abfolge wie jeder Reiter des Slots ([reference-rows.js](../../public/js/cards/reference-rows.js)). Besetzung (`planCastRefs`) = Katalog- + Werkstatt-Figuren + die geerbte Strang-Hauptfigur (`inherited`, gestrichelt), danach die Orte; Motive (`planMotifRefs`) dahinter. Jeder Chip springt zu seinem Objekt, die Zeile selbst aufs Board. Buch-Scope zeigt alle aktiven Beats. Daten: derselbe `GET /plot/`-Payload wie das Board, kein eigener Endpunkt.

- **Kapitel, nicht Seite.** Ein Beat hängt am Kapitel — eigenes `chapter_id`, sonst geerbt vom Strang. Ob er in diesem Abschnitt steht (`refCtx: 'page'`, oben, unmarkiert) oder nur ins Kapitel gehört (`refCtx: 'chapter'`, Tag «im Kapitel» wie in den Geschwister-Reitern), kommt ausschliesslich aus der Beat-Verankerung (`occ_top[].page_id`), steht also erst nach einem Anker-Lauf.
- **Read-only.** Jede Zeile springt per Beat-Permalink (`#book/<id>/plot/<beatId>`) aufs Board; gepflegt wird dort. Der Reiter ist ohne aktiven Beat im Buch ausgeblendet (bei einem Ladefehler sichtbar, mit Meldung); war er gewählt, fällt der Slot auf «Figuren» zurück.
- **Nur Notebook-Editor** — Focus-Editor und Bucheditor haben keinen Referenz-Slot.
- Gegated: [tests/unit/reference-plan.test.mjs](../../tests/unit/reference-plan.test.mjs) (Reihenfolge, Kontext-Regel, Strang-Vererbung), [tests/e2e-app/reference-plan-tab.spec.js](../../tests/e2e-app/reference-plan-tab.spec.js) (echte App, Kapitel-Filter + Permalink).

## Buch-Chat-Integration

Der agentische Buch-Chat liest das Board read-only über das Tool `get_plot_board` ([routes/jobs/chat-tools/tools-plot.js](../../routes/jobs/chat-tools/tools-plot.js), Definition in [catalog-planning.js](../../public/js/prompts/chat-tools/catalog-planning.js)) — siehe [chat-tools.md](../chat-tools.md). Liefert Akte → Beats (Status, Zielkapitel, Strang, beteiligte Katalog-/Werkstatt-Figuren auf Namen aufgelöst, dazu — nur wo gepflegt — `orte`, `motive`, `intensitaet`, `zeit` und die ausgehenden Beat-Kanten als `beziehungen`) als kompakten Snapshot, damit der Chat „geplant vs. schon im Buch", Chronologie-Fragen, Strang-/POV-Verläufe und Plot-Stimmigkeit beantworten kann. Top-Level-Feld `threads` (nur wenn vorhanden) listet die Stränge mit gebundener Hauptfigur + optionalem `kapitel`; jeder Beat trägt `thread` (Strang-Name oder `null`) sowie — wo zutreffend — die geerbten Felder `geerbte_figur` (Strang-Hauptfigur, sofern nicht schon explizit) und `geerbtes_kapitel` (Strang-Kapitel, sofern der Beat kein eigenes hat). Akte tragen bei Hybrid-Aktstruktur `eigener_akt_von_strang` (sonst geteilt). Optionaler `status`-/`act_id`-Filter; `status_counts` zeigt immer die Gesamtverteilung. Pro Buch + User gescoped (`WHERE book_id = ? AND user_email = ?`, identisch zur CRUD-Skopierung). Rein lesend — der Chat plant nichts, er liest die Planung des Users; die beiden planenden KI-Jobs (Brainstorm/Consistency) bleiben der Karte vorbehalten.

## Plot-Chat

Im Kopf der Karte öffnet ein Knopf den **Plot-Chat** als eigene Karte daneben (Layout wie der Recherche-Chat): Plot im Gespräch entwickeln, Board-Änderungen (Beats neu/ändern/verschieben, Akte, Stränge) als Vorschläge, die der User einzeln übernimmt — über dieselben Routen und Undo-Records wie hier beschrieben. Eigenes Deep-Doc: [plot-chat.md](../plot-chat.md).

## Weltgesetze als Prüfstein (Consistency)

Die Consistency-Prüfung bekommt zusätzlich die **Weltgesetze** des Buchs: `world_facts` der Kategorien `regel` + `technik` ([routes/jobs/plot/context.js](../../routes/jobs/plot/context.js)#`weltgesetzeContext` → [prompts/plot/lines.js](../../public/js/prompts/plot/lines.js)#`_weltgesetzeLines`, Cap über `ctxLimits().weltgesetze`, Befund-Typ `weltgesetz`).

**Why:** Szenen, Kapitel und Textbelege prüfen den Plan gegen das, was GESCHRIEBEN ist. Ein Beat, der gegen eine etablierte Regel der Welt verstösst («die Tote erscheint», «er telefoniert 1890»), wäre damit strukturell unentdeckbar: er widerspricht keinem Text, sondern dem Weltmodell.

Drei Regeln:
- **Nur `regel`+`technik`** — nur sie sind etwas, wogegen ein Plan verstossen kann; die übrigen Kategorien sind Aussagen über die Welt, und Fakt-gegen-Fakt prüft die Kontinuität.
- **Kein Index ⇒ kein Block und kein Prüfpunkt** (gleiches Muster wie `anchorMap === null`): ein nie erhobener Fakten-Index heisst „unbekannt", nicht „regelfreie Welt".
- **Der bewusste Regelbruch ist kein Befund** — und die Regeln sind KI-extrahiert, nicht von der Autorin kuratiert; passt eine Regel erkennbar nicht, urteilt das Modell nicht dagegen.
