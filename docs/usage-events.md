# Nutzungs-Events

Erstanbieter-Messung des Nutzungsverhaltens: welche Funktionen genutzt werden, ob KI-Vorschläge übernommen werden, wie geschrieben wird und ob neue Personen bleiben. Auswertung im Admin unter **Nutzung → Verhalten**.

## Bausteine

| Teil | Ort |
|---|---|
| Tabelle | `usage_events` ([db/migrations/0349-usage-events.js](../db/migrations/0349-usage-events.js)), nur anhängend |
| Katalog + einziger Schreibweg | [lib/usage-events.js](../lib/usage-events.js) — `USAGE_EVENTS`, `recordUsageEvent` |
| Client-Weg | `POST /usage/event` ([routes/usage.js](../routes/usage.js)); Sender `trackUsageEvent` in [public/js/usage-event.js](../public/js/usage-event.js) (re-exportiert von [features-usage.js](../public/js/features-usage.js), dort auch `trackChatProposal`) |
| Quelle der Karten-Öffnung | [public/js/usage-source.js](../public/js/usage-source.js) — Ort der letzten Geste statt Markierung an jeder Aufrufstelle |
| Verweildauern | [public/js/usage-sessions.js](../public/js/usage-sessions.js) (sichtbare Uhr, Werkzeuge, Abschnitts-Besuche); Karten und Editoren in [features-usage.js](../public/js/features-usage.js) |
| Auswertung | [db/usage-events/](../db/usage-events/) — `index.js`#`behaviorReport`, Verweildauer und Reibung in `dwell.js`; Route `GET /admin/usage/behavior` ([routes/admin-usage.js](../routes/admin-usage.js)) |
| Admin-Tab | [admin-usage-behavior.js](../public/js/admin/admin-usage-behavior.js), Partials `admin-usage-behavior*.html` (`-flow`: Werkzeuge, Abschnitts-Besuche, Reibung) |
| Aufbewahrung | Setting `app.usage_events_retention_days` (Default 395, 0 = nie), täglicher Cleanup in [lib/cache-cleanup.js](../lib/cache-cleanup.js) |

## Regeln

- **Der Katalog ist die Allowlist.** Ein Event fehlt dort → es wird verworfen. Jedes Meta-Feld hat einen Typ: `enum`, `slug` (`[a-z0-9_.:-]`, max. 48 Zeichen) oder `int` (≥ 0). **Freitext hat keinen Typ** — kein Manuskript-, Chat-, Such- oder Titeltext kann in die Tabelle gelangen. Ein Feld, das seine Spec verletzt, fällt still weg.
- **Herkunft ist Teil des Katalogs.** `origin: 'client'` kommt über `POST /usage/event`, `origin: 'server'` nur aus dem Code. Der Client kann kein Login, keinen Job und keine Karten-Öffnung erfinden (400 `INVALID_EVENT`).
- **Best-Effort.** `recordUsageEvent` wirft nie; ein Tracking-Fehler darf keinen Login, Job oder Save abbrechen. Der Client-Helfer schickt mit `keepalive` und schluckt Fehler.
- **Buch-ACL** wie überall: ein `book_id` im Client-Event geht durch `guardBook(…, 'viewer')`.
- **Personenbezug:** `user_email` mit `ON DELETE CASCADE` — löscht sich ein Konto, fallen seine Events mit (`USER_REF_PLAN`). `book_id` mit `SET NULL`.
- **Nicht ins OTA-Editor-Bundle.** Module im Bundle der nativen Clients (z. B. `cards/editor-synonyme/controller.js`, `focus/card.js`; Inventar: `lib/editor-bundle.js#buildClosure`) importieren `features-usage.js` nicht. Die Editor-Sitzungen werden darum an der Wurzel über einen Watch abgeleitet, nicht in den Editoren selbst.

## Events

| Event | Herkunft | Meta | Wo |
|---|---|---|---|
| `session.start` | client | `surface` browser/pwa, `viewport`, `locale` | einmal je App-Start (`setupFeatureUsageWatchers`) |
| `auth.login` | server | `method` | Passwort-/Admin-/Demo-Login, Passwort setzen, OIDC |
| `account.created` | server | `method` local/oidc, `via` invite/open-signup | Konto beim Annehmen der Einladung bzw. offener Registrierung |
| `book.created` | server | `via` manual/book-import/manuscript-import/folder-import/demo-seed (Beispielbuch des Demo-Zugangs) | `createOwnedBook`; ein danach gescheiterter Import lässt das Event mit `book_id` NULL stehen |
| `card.open` | server | `feature`, Spalte `source` palette/sidebar/tools (Werkzeug-Kachel der Buch-Übersicht)/tile (übriges Widget der Buch-Übersicht)/header (Kopfzeile, Avatar-Menü)/card (Querverweis aus einer anderen Karte)/shortcut/other/auto (keine Geste kurz davor: Deeplink, Wiederherstellen, Automatik) — bestimmt im Client aus der letzten Geste ([usage-source.js](../public/js/usage-source.js): Capture-Listener auf Klick/Taste, Fenster `GESTURE_WINDOW_MS`, Geste wird verbraucht), die Palette markiert zusätzlich selbst (`markNextUsageSource`, geht vor) | `POST /usage/track` (Karten-Öffnung); zählt Palette-Karten (`FEATURES`) und Hauptkarten ohne Palette-Eintrag (`CARD_ONLY_USAGE`: Avatar-Menü, Seitenbaum, Admin — Allowlist `CARD_ONLY_KEYS`, nicht in der «Zuletzt»-Liste) |
| `palette.close` | client | `outcome` chose/dismissed, `mode` all/commands/pages/chapters/figuren/orte/szenen/ereignisse/fulltext (Präfix), `qlen` (Länge der Eingabe ohne Präfix), `blocked` (Klicks auf deaktivierte Einträge); bei `chose` zusätzlich `target` card/action/recentPage bzw. Provider-Key (`pages`, `figuren`, `fulltext`, `fulltextAll`, `semantic` = «… sinngemäss suchen» …), `feature` (Karten-/Aktions-Key), `section`, `rank` (Platz in der Liste, 1-basiert) | jedes Schliessen der Command-Palette (`closePalette` in [palette-card.js](../public/js/cards/palette-card.js), Meta aus `paletteCloseMeta`). Diagnose-Event ohne Auswertung im Tab: es beantwortet per SQL, was nach einer Suche gewählt wurde (auch Aktionen und Sprünge, die kein `card.open` erzeugen) und wie oft die Palette ohne Wahl zugeht. Nie der Suchtext — der steht für die Volltextsuche im Server-Log |
| `card.close` | client | `feature`, `durationSec` (sichtbar) | Show-Flag-Watch true→false je Karte der Feature-Registry; `pagehide` schliesst ab |
| `editor.open` / `editor.close` | client | `editor` notebook/focus/book, `durationSec` (sichtbar) | Watch auf die innerste offene Fläche: Bucheditor › Fokus › Notebook-Edit-Modus; `pagehide` schliesst ab |
| `edit.offline` | client | `editor`, `durationSec`, `attempts`, `chars` (Zeichen-Zuwachs), `reloads` | Save-Ausfall im Notebook-/Fokus-Save, bei dem der Browser **durchgehend** offline war — gemeldet beim ersten gelungenen Save danach ([save-outage.js](../public/js/editor/notebook/save-outage.js)), statt einer `js_errors`-Zeile `kind 'save'`. Ein Ausfall mit stehendem Netz bleibt ein Save-Ausfall |
| `dictation.start` / `tts.start` | client | — | Start der Aufnahme bzw. Wiedergabe (nicht je Audio-Segment) |
| `synonym.applied` | client | `source` thesaurus/ai, `rank` Listenplatz (1-basiert), `model` Modell der KI-Liste (nur `ai`) | Synonym aus dem Picker eingesetzt (SPA-Weg `editor/synonyme.js`; der Bundle-Controller der nativen Clients meldet nichts) |
| `revision.view` | client | `diff` yes/no (Vergleich benutzt), `current` yes/no (gegen aktuellen Stand), `steps` (‹/›-Schritte) | eine Viewer-Sitzung der Abschnitts-Revisionen, gemeldet beim Schliessen ([page-revisions/viewer.js](../public/js/cards/page-revisions/viewer.js)); schliesst der Tab bei offenem Viewer, fehlt sie |
| `revision.restore` | server | `ageBucket` hour/day/week/older (Alter der Ziel-Revision) | Restore-Route, auch «Stand davor» und die nativen Clients |
| `revision.pin` | server | `action` pin/unpin/rename, `named` yes/no | PATCH-Route; `rename` = Name einer schon angehefteten Revision geändert |
| `spellcheck.applied` | client | `editor` | Vorschlag der Rechtschreibprüfung (LanguageTool) im Editor übernommen — gemeldet im SPA-Dispatcher ([editor-spellcheck/dispatch.js](../public/js/cards/editor-spellcheck/dispatch.js)), weil der Controller im Bundle der nativen Clients liegt. Übernahmen in Formularfeldern und «Ignorieren» zählen nicht |
| `dictionary.change` | server | `action` add/import/edit/remove, `scope` book/all, `count` (nur `import`: aufgenommene Wörter) | persönliches Wörterbuch ([routes/dictionary.js](../routes/dictionary.js)), aus Popover, Profil und den nativen Clients. Nie das Wort |
| `spellcheck.rule` | server | `action` off/on, `scope` book/all | LanguageTool-Regel ab- bzw. wieder eingeschaltet ([routes/languagetool.js](../routes/languagetool.js)) |
| `stylemark.action` | client | `action` open/remove/synonyms/ignore-word/hide-kind, `kind` filler/weak/long/repeat, `rule` (Unterregel, z. B. adverb/passive), `via` click/keyboard/walk (nur `open`; walk = Durchgang aus dem «Stil»-Menü) | Popover einer Stilmarkierung im Notebook-Editor ([editor-style-marks-card.js](../public/js/cards/editor-style-marks-card.js)): angeschaut, Wort entfernt (nur wenn tatsächlich gelöscht), Synonyme gesucht, Wiederholung im Buch ignoriert, Kategorie ausgeblendet. Nie das Wort. «Ausblenden» speichert die Einstellung und erzeugt darum zusätzlich `stylemarks.settings` |
| `stylemarks.settings` | server | `scope` all/book, Stand danach: `enabled`, je Kategorie `filler`/`weak`/`long`/`repeat` yes/no, `thresholds` yes (Satzlänge, Wiederholungs-Fenster oder «Marken in direkter Rede ausblenden» geändert; bei der ersten Übersteuerung eines Buchs gegenüber der globalen Einstellung), `reset` yes (Buch wieder «wie global») | jede Änderung der Stilmarkierungs-Einstellung, global (`PATCH /me/settings`, Benutzereinstellungen und Ansicht-Menü) und je Buch (`PUT /me/books/:id/writing-aids`); Vergleich davor/danach in [lib/style-marks-usage.js](../lib/style-marks-usage.js), ohne Änderung kein Event |
| `stylemarks.section` | server | `action` hide/show, `kind` all/filler/weak/long/repeat/readability | Stilprüfung in einem einzelnen Abschnitt aus- bzw. wieder eingeblendet (`PATCH /me/books/:id/sections/:page_id/style-hidden`), ohne Änderung kein Event |
| `find.replace` | client | `editor` notebook/book, `mode` one/all, `count` (ersetzte Stellen) | Suchen/Ersetzen im Notebook-Editor ([editor/find.js](../public/js/editor/find.js)) und Bucheditor (Einzeln in [book-editor/find.js](../public/js/cards/book-editor/find.js), «Alle» nach der Vorschau in [replace-preview.js](../public/js/cards/book-editor/replace-preview.js)) |
| `xref.applied` | client | `kind` Zieltyp (chapter/figure/table/page) | Querverweis im Notebook-Editor eingesetzt (`editor/notebook/toolbar/xref.js`) |
| `orte.map` | client | `action` open/geocode/geocode-all/drag/place/undo/redo/clear/clear-all/stack-expand/parent-accept/parent-dismiss, `located` + `total` (nur `open`: Orte mit Pin / Orte im Filter) | Geo-Karte der Schauplätze ([orte-map.js](../public/js/book/orte-map.js)): Öffnen des Karten-Tabs und jede Hand-/KI-Aktion darauf. Diagnose-Event ohne Auswertung im Tab — es beantwortet per SQL, ob freigeschaltete Bücher die Karte befüllen und welche Werkzeuge genutzt werden |
| `wortschatz.tab` | client | `tab` terms/phrases/hapax/cloud/chapters/figures | Reiter der Wortschatz-Karte angezeigt, per Klick oder Sprung ([wortschatz-card.js](../public/js/cards/wortschatz-card.js), Watch auf `wortschatzTab`); der Start-Reiter beim Öffnen zählt nicht, den deckt `card.open`. Diagnose-Event ohne Auswertung im Tab — es beantwortet per SQL, welche Reiter genutzt werden |
| `recherche.filter` | client | `via` open/book/bar/page-jump/chapter-jump/tag-chip, `kind`/`tag`/`text`/`archived` yes/no (Feld aktiv), `linked` Zielart, `count` Treffer, `result` ok/error | Recherche-Liste mit aktivem Filter geladen, wenn der Filter **nicht** aus der Filterleiste kam (Karte geöffnet mit gemerktem Filter, Buchwechsel, Sprung vom Abschnitts-/Kapitel-Indikator, Tag-Chip) **oder** die Liste leer blieb ([recherche/board.js](../public/js/book/recherche/board.js)#`_trackRechercheFilter`). Diagnose-Event ohne Auswertung im Tab — es beantwortet per SQL, woher ein unerwarteter Filter kam. Nie Tag, Suchtext oder Ziel-ID |
| `filter.use` | client | `filter` Filterleiste (Scope-Name, z. B. ideenBoard/plotFilters/szenenFilters/recherche/comments/tree), `field` Feldname, `action` set/clear | der User ändert einen Filter, eine Suche in einer Liste, eine Sortierung oder einen Ansichts-Schalter ([filter-usage.js](../public/js/filter-usage.js)). `set` = weicht vom Standard ab, `clear` = zurück auf den Standard; **nie der Wert**, der Suchtext oder eine ID. Je Feld ein Event, erst nach 1,5 s Ruhe (Tippen = 1 Event, kurz an und wieder aus = keines). Restaurierte, zurückgesetzte und per Sprung gesetzte Filter zählen nicht. Gemerkte Leisten (`filterScopes`) sind automatisch dabei, alle übrigen meldet die Karte über `filterUsage` an. Nicht erfasst: Admin-Karten, Auswahl-Dialoge (Quellen-Picker, Chat-Verlauf) und die Suche des Seitenbaums. Diagnose-Event ohne Auswertung im Tab — es beantwortet per SQL, welche Filter benutzt werden |
| `content.created` | server | `kind` source/idea/beat/page/chapter/figure/submission | Quelle, Idee, Beat, Abschnitt, Kapitel, Figur-Entwurf, Einreichung angelegt — vom Server beim Anlegen geschrieben, also auch für die nativen Clients gemessen |
| `idea.update` | server | `status` (neue Stufe), `to` page/chapter/book (verschoben), `due` set/cleared, `content` yes (Text bearbeitet) | `PATCH /ideen/:id` ([routes/ideen.js](../routes/ideen.js)#`_trackIdeaUpdate`); nur Felder, die sich wirklich ändern, ein PATCH ohne Änderung meldet nichts |
| `export.download` | server | `via` quick/snapshot/expose/swbook, `format` pdf/html/txt/md/substack/epub/docx/swbook, `scope` book/chapter/page (nur `quick`) | Download ausserhalb der Job-Queue: Schnell-Export ([routes/export.js](../routes/export.js)), Fassungs-Export ([routes/snapshots.js](../routes/snapshots.js)), Exposé als Word ([routes/expose.js](../routes/expose.js)), `.swbook` ([routes/book-migration.js](../routes/book-migration.js)). Job-Exporte (PDF/EPUB/Word mit Profil) zählt `job.queued` |
| `share.link.created` | server | `kind` page/chapter/book | Share-Link erstellt (`POST /share/api/links`) |
| `comment.action` | server | `action` reply/resolve/delete/accept/reject | Owner antwortet auf einen Leser-Kommentar, löst ihn auf, löscht ihn oder entscheidet über einen Änderungsvorschlag (Review-Link). **Kommentare der Leser:innen sind anonym** (kein Konto) und stehen deshalb nicht hier — ihre Verweildauer liegt in den Share-Link-Tabellen |
| `job.queued` / `job.finished` | server | `type`, `trigger` user/auto/cron/chain, `status`, `durationSec` (ab Start), `proposals` (Vorschläge einer fertigen Chat-Runde) | `createJob`, `completeJob`, `failJob`, Abbruch in der Queue. `trigger` siehe «Job-Herkunft» |
| `chat.proposal` | client | `chat` page/book/research/plot/ideen, `action` applied/discarded/reopened/undone/edited/failed, `kind`, `count`, `reason` (nur `failed`) | die fünf Chats. `edited` zählt zusätzlich zu `applied` die Übernahmen mit vorher bearbeitetem Ersatz (Abschnitts-Chat). `failed`: Übernehmen gescheitert — im Abschnitts-Chat mit dem Guard-Grund (`notFound`, `ambiguous`, `boundary` …) bzw. `error`, in Plot-/Ideen-Chat `error` (Schreiben) oder `status` (nur der Vermerk) |
| `lektorat.applied` | client | `shown`, `selected`, `applied`, `skipped` | Abschnitts-Lektorat «Übernehmen» in der Leseansicht (`saveCorrections`) |
| `panel.open` / `panel.close` | client | `panel` chat/ideen/ideen-chapter/reference/ablage/kontinuitaet/peek/pair/pair-ablage/lektorat/find/comments/revisions, `editor` notebook/focus/book, `durationSec` (sichtbar) | Leiste, Befundliste und Kommentarleiste per Watch an der Wurzel (`_rootPanels`, Sichtbarkeit statt `asideSlot`); Suchen/Ersetzen (Notebook und Bucheditor) per Watch in der Unterkarte, Revisionsansicht in `openViewer`/`closeViewer` |
| `layout.action` | client | `action` tree-hide/tree-show/tree-peek (ausgeblendeten Baum kurz als Schublade geöffnet; nur in älteren Daten)/pane-cycle (F6)/zoom («kurz gross»)/stack-resize (Höhe des Leisten-Paars)/aside-place (Leiste im Menü am Titel gewählt)/aside-swap (dort nach oben/unten verschoben)/chat-follow (Abschnitts-Chat blieb beim Abschnittswechsel offen), `where` notebook/plot/ideen/research (nur `zoom`, nur das Vergrössern) | Fensteraufteilung ([usage-layout.js](../public/js/usage-layout.js)). F6 und die Höhe zählen je Folge einmal (Pause unter 5 s), die übrigen je Griff. Zwei Leisten **zugleich** stehen nicht hier, sondern als Werkzeug `pair` (Ablage als zweiter Abschnitt einer Leiste: `pair-ablage`) in `panel.open`/`panel.close`, zusätzlich zu den beiden Leisten selbst — Dauern nicht addieren |
| `page.view` | client | `pageId`, `durationSec`, `editSec` (davon im Edit-Modus), `changed` yes/no (ein Save kam an) | Wechsel des offenen Abschnitts der Einzelansicht; Bucheditor offen = kein Besuch; unter 3 s fällt weg |
| `save.conflict` | server | `outcome` merged/rejected, `self` yes/no (neuerer Stand vom selben Konto), `source` Schreibweg | `PUT /content/pages/:id` bei veraltetem Stand — auch die nativen Clients |
| `save.failed` | client | `editor`, `reason` (`classifySaveError`) | erster Fehler eines Ausfalls im Notebook-/Fokus-Save (`_noteSaveFailure`) bzw. je Block im Bucheditor, nicht je Wiederholung |
| `outbox.flush` | client | `synced`, `conflicts`, `dropped`, `stuck` | Durchgang der Offline-Outbox, nur wenn eine Zahl > 0; `stuck` zählt nur neu hängende |
| `discard.prompt` | client | `editor`, `answer` keep/discard | Rückfrage «Ungespeicherte Änderungen verwerfen?» im Notebook-/Fokus-Editor |
| `offline.pin` | client | `action` pin/unpin | Klick auf «Buch offline halten» im Seitenbaum ([app-offline-books.js](../public/js/app/app-offline-books.js)) |
| `offline.pin.result` | client | `result` done/partial/failed, `total`, `failed`, `status` (HTTP, 0 = Netz), `durationSec`, `persisted` yes/no | Ausgang des Erst-Syncs nach dem Anheften, gemeldet vom anheftenden Tab. Jeder Sync (auch dieser) steht zusätzlich als `offline.sync`. Schliesst der Tab vor dem Ende, fehlt das Ergebnis |
| `offline.sync` | client | `trigger` pin/open/boot/online/auto-on/drift, `kind` pinned/auto, `result` done/partial/failed, `total`, `fetched` (geladene Abschnitte), `failed`, `status`, `durationSec`, `persisted` | Ausgang **jedes** Syncs einer Offline-Kopie, auch Automatik und Nach-Syncs. Der SW gibt jedem Sync eine `syncId`; gemeldet wird einmal je Gerät, auch bei mehreren Tabs (Anspruch in localStorage). Ohne offenen Tab fehlt das Ergebnis |
| `offline.remove` | client | `reason` unpin/auto-rotated/auto-off/save-data/denied | Buch fällt aus der Ablage des Geräts: gelöst, von einem neueren Buch aus der Automatik verdrängt (auch: in anderem Tab gelöst), Automatik aus, Datensparmodus, 403/404 |
| `offline.auto` | client | `action` on/off | Schalter «zuletzt geöffnete Bücher offline» in den Benutzer-Einstellungen |
| `offline.held` | client | `kind` pinned/auto, `total`, `failed`, `ageHours` (Alter des letzten Syncs), `persisted` | Bestand: einmal am Tag je Gerät und Buch, das offline liegt. **Der Server kennt die Offline-Absicht sonst nicht** — sie steht nur im localStorage —, darum ist das die Quelle für «was liegt gerade wo offline» |

**Datenschutzerklärung:** die Nutzungsdaten stehen unter «Erhobene Daten» (`privacy.sec2ItemE`) mit der Default-Frist von 13 Monaten. Wer die Frist oder die Art der Events ändert, zieht den Text dort nach.

## Offline

Ein Client-Event, das den Server nicht erreicht (`navigator.onLine` false oder Netzfehler), liegt pro Konto in localStorage (`usage_event_queue_u:<email>`, höchstens 200, ältestes fällt) und geht beim Wiederverbinden (`onReconnect` in [features-usage.js](../public/js/features-usage.js)) und nach dem Config-Load ([app-init.js](../public/js/app/app-init.js)) in Reihenfolge nach — **mit dem Zeitpunkt, zu dem es entstand** (`at`). Der Server übernimmt `at` nur als ISO-UTC, höchstens 7 Tage alt und nicht in der Zukunft ([lib/client-time.js](../lib/client-time.js)), sonst gilt die Ankunftszeit; online gesendete Events tragen kein `at`. Vor der Anmeldung wartet ein Offline-Event im Speicher und geht in den Puffer, sobald das Konto feststeht; der Puffer eines Kontos spielt nie unter einem anderen ab. Eine Server-Antwort (auch 4xx) räumt den Eintrag, ein Netzfehler hält den Rest zurück. **Why:** sonst fehlt Offline-Arbeit ganz in der Auswertung — eine Schreibsitzung ohne Netz hinterliess keine Editor-, Abschnitts- oder Werkzeug-Zeile. Server-Events (`card.open` über `/usage/track`, Jobs) puffert niemand: offline gibt es keine Jobs, und die Karten-Öffnung ist zugleich die «Zuletzt»-Liste. Gegated: [tests/unit/usage-event-queue.test.mjs](../tests/unit/usage-event-queue.test.mjs).

## Job-Herkunft

`trigger` trennt Jobs, die jemand per Klick startet, von denen, die ohne Klick laufen — sonst zählen Nacht-Läufe (Wortschatz-Scan, Redundanz, Anker) als Nutzung. Abgeleitet in [lib/job-trigger.js](../lib/job-trigger.js) aus dem ALS-Kontext, in dem `createJob` läuft:

| Wert | Kontext |
|---|---|
| `user` | HTTP-Request |
| `auto` | Request mit Header `X-Job-Trigger: auto` (Automatik im Client, z. B. Wortschatz-Scan beim Öffnen), Server-Automatik über `runAsAutoJob` (Ideen-Check nach dem Save, Semantik-Training nach Feedback) oder kein Kontext |
| `cron` | Cron und Server-Start (`job: 'cron'`) |
| `chain` | Worker eines anderen Jobs (Prüf-Jobs nach der Komplettanalyse) |

Wer neue Automatik baut, die aus einem Request heraus geplant wird (Timer, Entprellung), wickelt das `createJob` in `runAsAutoJob` — der Timer erbt sonst den Request-Kontext und zählt als Klick. Client-Automatik schickt den Header. Die Funktionstabelle der KI-Jobs zeigt die Spalten «Von Hand» und «Automatisch»; Events vor Einführung des Felds tragen keinen `trigger` und zählen nur in «Gestartet».

## Verweildauer

Jede `durationSec` (Editor, Karte, Werkzeug, Abschnitt) misst **sichtbare** Zeit: die Uhr in `usage-sessions.js#visibleClock` steht, solange der Tab im Hintergrund liegt, und jede Sitzung ist auf 4 Stunden gedeckelt. **Why:** sonst zählt eine über Nacht offene Karte als zehn Stunden Nutzung. `pagehide` schliesst alle offenen Sitzungen ab, die Rückkehr aus dem bfcache beginnt neu. Die nativen Clients melden keine Verweildauer (Editor-Bundle, siehe Regeln); ihre Schreibzeit kommt über die Zeiterfassung (`POST /history/writing-time`) und steht im Block «Schreiben» der Auswertung.

`page.view` trägt die `pageId` als Zahl, nie den Namen — die Auswertung zählt nur verschiedene Abschnitte und die Rückkehr an einem anderen Tag; wer wissen will, welcher Abschnitt es war, fragt die DB. Die Liste «Zuletzt» der Palette liest weiter `user_page_usage`.

## Reibung

Vier Events zeigen, wo Arbeit fast oder ganz verloren ging: Konflikte beim Speichern (Server, darum auch die nativen Clients), gescheiterte Saves, das Nachsenden der Offline-Outbox und die Verwerfen-Rückfrage. Dazu stehen die Offline-Schreibsitzungen (`edit.offline`: Sitzungen, Zeichen, Minuten) im selben Block — keine Reibung im engen Sinn, aber dieselbe Frage: wie viel Arbeit lag nur im Browser? Bewusst **nicht** erfasst: jedes Abbrechen eines `appConfirm` (Rauschen ohne Aussage); abgebrochene Jobs stehen in `job.finished`, Skriptfehler in `js_errors`.

## Auswertung «Verhalten»

Zeitraum, Admin-Schalter und Audit-Eintrag (`usage-viewed`) wie die übrigen Tabs. Neben den Events liest sie `user_activity` (aktive Sekunden je Person und Tag): aktive Personen je Woche und die **Kohorten** (aktive Tage in Woche 1 / Monat 1 nach der ersten Anmeldung, aktive Wochen, zuletzt aktiv) haben damit Historie vor dem ersten Event. Kohorten laufen über die ganze Historie, nicht über den Zeitraum.

Die **Funktionstabelle** listet jede Karte der Feature-Registry, auch ohne Öffnung — die Nullzeilen beantworten «was nutzt niemand?». Die **Annahmequote** eines Chat-Vorschlags ist übernommen / (übernommen + verworfen); offen gelassene Vorschläge sieht der Client nicht, die Quote misst nur Entscheidungen.

Die Tabelle **Exporte** führt jede Ausgabe als Zeile, auch bei 0: Job-Exporte (`job.queued` der Typen `pdf-export`/`epub-export`/`docx-export`) und Downloads (`export.download`) nebeneinander, getrennt nach Weg.

Die Funktionstabelle trägt dazu Median und Summe der Verweildauer (`card.close`). Dazu kommen drei Blöcke aus `dwell.js`: **Werkzeuge am Abschnitt** je Werkzeug und Editor, **Abschnitts-Besuche** je Person (Lese- und Schreibzeit, Anteil mit Änderung, Rückkehr) und **Reibung** als feste Kennzahl-Liste mit Nullzeilen.

Drei Auswertungen kommen aus **keinem** Event, sondern aus vorhandenen Daten:

- **Schreiben** (`writing`): Schreibzeit und Personen aus `writing_time`, Anzahl Sitzungen und Median der Dauer aus `writing_session` ([db/time-tracking.js](../db/time-tracking.js)). Das ist die Zeit **aller** Clients, Web und native Apps; die Editor-Tabelle darunter (`editor.open`/`editor.close`) ist **nur die Web-App**. Die beiden nie addieren: `writing_time` enthält die Web-Zeit schon. Tagesgrenzen wie der Tab «Zeit» (`listTimeUsage`, Bis-Tag eingeschlossen), damit die Summe übereinstimmt; Sitzungen zählen am Tag ihres Beginns. Grenze: offline gepufferte Pings zählen am Tag und zur Stunde ihrer **Ankunft** — die Summe stimmt, die Sitzungsgrenzen können abweichen.
- **Chat-Runden**: eine Runde ist ein Chat-Job (`chat`, `book-chat`, `research-chat`, `plot-chat`, `ideen-chat`). Die Zahl der Runden gegen die Zahl der Vorschläge zeigt, wie viele Fragen nur eine Antwort brachten.
- **Lesen**: `user_page_usage` (verschiedene Abschnitte und Öffnungen je Person). Diese Tabelle kennt **keine Zeitachse** — die Werte sind kumuliert über die ganze Historie, nicht auf den Zeitraum bezogen.

## Neues Event

1. Eintrag in `USAGE_EVENTS` mit `origin` und Meta-Spec (nur kategoriale Felder).
2. Aufruf: Server `recordUsageEvent({ userEmail, event, bookId, meta })`, Client `trackUsageEvent(event, meta)`.
3. Auswertung in `behaviorReport` und, wenn sichtbar, im Tab; neue Strings in beide Locales.
4. Gegated durch [tests/unit/usage-events.test.mjs](../tests/unit/usage-events.test.mjs): jeder Aufrufer nennt ein Event mit passender Herkunft, jedes Server-Event hat einen Aufrufer.
