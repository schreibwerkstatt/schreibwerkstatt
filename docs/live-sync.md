# Live-Abgleich zwischen Tabs, Geräten und Usern

Was ein anderer Tab, ein anderes Gerät oder ein anderer User am offenen Buch ändert, erscheint ohne Neuladen. Drei Wege, ein Empfänger.

| Weg | Trägt | Quelle | Echo-Filter |
|---|---|---|---|
| **Buch-Kanal, `changed`** | Manuskript-Writes (Text, Anlegen, Löschen, Verschieben) | Content-Store-Facade → `emitBookChange` ([lib/book-events.js](../lib/book-events.js)) | eigenes **Gerät** (gleiche E-Mail + Device-ID), wie `/changes` |
| **Buch-Kanal, `meta`** | alles am Buch ausserhalb des Manuskripts | Middleware [lib/live-writes.js](../lib/live-writes.js) + explizit `emitBookMeta(book, 'comments')` in `routes/share/*` | eigener **Tab** (Header `X-Tab-Id` ↔ `tab_id` des Streams) |
| **Tab-Kanal** | Manuskript-Writes an die anderen Tabs **desselben** Browsers (`page-saved`, `page-deleted`) und Baum-Änderungen (`structure`) | [public/js/tab-bus.js](../public/js/tab-bus.js) (BroadcastChannel), gesendet aus [repo/content.js](../public/js/repo/content.js) | BroadcastChannel stellt nicht an den Sender zu |

Der Buch-Kanal ist der SSE-Stream `GET /events/stream?book_id=…&device_id=…&tab_id=…` ([routes/events/book-channel.js](../routes/events/book-channel.js), Client [public/js/event-stream.js](../public/js/event-stream.js)). Er schickt **Anstösse, keine Daten**: `book { changed, presence, meta: [...] }`, zusammengefasst über 250 ms. Die Daten holt der Browser danach über dieselben ACL-geprüften Routen wie beim normalen Laden.

**Warum zwei Echo-Regeln:** die Device-ID liegt im `localStorage` und ist in allen Tabs eines Browsers gleich. Für das Manuskript filtern Kanal und `/changes` per Gerät (die Change-Rows kennen keinen Tab) — darum der Tab-Kanal für Tab → Tab. Meta-Writes haben keinen Change-Feed; dort trennt der Server direkt per Tab-ID, ein Tab-Kanal ist nicht nötig.

## Meta: Bereiche

`lib/live-writes.js#LIVE_KINDS` ordnet Pfad-Präfixe einem Bereich zu. Die Middleware meldet jeden Schreib-Request (POST/PUT/PATCH/DELETE) mit Status < 400, dessen Request-Kontext ein Buch trägt (`setContext({ book })` — `guardBook` und `router.param('book_id', …)` setzen ihn, siehe CLAUDE.md „Logging-Context"). Ohne Buch-Kontext keine Meldung.

| Bereich | Pfade | Zähler (Nachlader) | Karten (still abgeglichen) |
|---|---|---|---|
| `ideen` | `/ideen` | `refreshIdeenCounts`, Abschnittskopf | Ideen-Board; Ideen-Leiste über `EVT.BOOK_META_CHANGED` (keine Hauptkarte) |
| `redaktion` | `/redaktion` | `refreshPageStatus` | Buchorganizer, Buchübersicht |
| `recherche` | `/research` | `refreshRechercheCounts` | Recherche |
| `plot` | `/plot` | `refreshPlotBeatCounts` | Plot |
| `shareLinks` | `/share/api/links` (ohne Kommentare) | `refreshShareLinkCounts` | Geteilte Links |
| `comments` | explizit, `routes/share/*` | `refreshShareCommentCounts` + `SHARE_COMMENTS_CHANGED` | Geteilte Links, beide Kommentar-Leisten |
| `chat` | `/chat`, Senden über `/jobs/*chat` | Abschnittskopf | alle fünf Chats über `EVT.BOOK_META_CHANGED` ([chat-live.js](../public/js/chat/chat-live.js), siehe [chats.md](chats.md#geteiltes)) |
| `ablage` | `/stash` | — | Ablage-Leiste (Notebook) und Ablage-Panel (Bucheditor) über `EVT.BOOK_META_CHANGED` (keine Hauptkarte) |
| `submissions` | `/submissions` | — | Einreichungen (neue Fassung beim Einfrieren meldet die Route zusätzlich als `fassungen`) |
| `figuren`, `orte`, `motiv`, `songs`, `weltfakten`, `quellen`, `fassungen` | `/figures` + `/draft-figures`, `/locations`, `/motifs`, `/songs`, `/world-facts`, `/sources`, `/snapshots` | — | jeweilige Katalog-Karte; `quellen` verwirft zusätzlich den Quellen-Cache von Beleg-Picker und Quellen-Popover (`notifySourcesChanged`) |
| `recherche` + `quellen` | `/capture` (Browser-Erweiterung, ein Pfad mit zwei Bereichen) | wie `recherche` | Recherche, Quellen |

**Strukturänderungen am Manuskript** (Abschnitt zusammenführen, teilen, löschen) laufen unter `/content/…` und treffen keinen Pfad. Was dabei an anderen Bereichen mitwandert oder per FK mitgeht (Ideen, Recherche, Share-Links, Bearbeitungsstand …), meldet die Facade selbst über [lib/content-store/anchor-meta.js](../lib/content-store/anchor-meta.js) (`emitAnchorKinds`): beim Zusammenführen und Teilen die Bereiche aus dem `moved`-Protokoll des Backends (Tabelle → Bereich in `KIND_BY_TABLE`), beim Löschen die feste Liste `DELETE_KINDS`. Neue Tabelle mit Abschnitts-Bezug, die einem Bereich gehört → Zeile in `KIND_BY_TABLE`.

Der Empfänger ist **eine** Stelle: [app-collab-stream.js](../public/js/app/app-collab-stream.js) (`KIND_BADGES`, `KIND_CARDS`). Er sammelt Meldungen 300 ms, ruft die Nachlader des Bereichs und schickt sichtbaren Karten `card:refresh` mit `source: 'wake'` — derselbe stille Abgleich wie bei der Tab-Rückkehr ([card-lifecycle.js](../public/js/cards/card-lifecycle.js): nichts dimmen, keine Auswahl und kein Formular zurücksetzen). Danach `EVT.BOOK_META_CHANGED` für weitere Konsumenten.

**Neuer Bereich:** Zeile in `LIVE_KINDS` (Server; schreibt ein Pfad mehrere Bereiche, trägt die Zeile eine Liste), Zeile in `KIND_CARDS` und ggf. `KIND_BADGES` (Client). Nicht live sind Einstellungs-Formulare (`/booksettings`, `/publication`) — ein stiller Abgleich mitten im Bearbeiten wäre dort schädlicher als ein veralteter Stand — und Job-Ergebnisse, die ohne Request schreiben.

## Manuskript im Bucheditor

Fremde Saves meldet die Collab-Schicht als `EVT.PAGE_REMOTE_CHANGED` (aus `_applyCollabChanges` und der Drift-Probe `_checkTreeDrift`). Der Bucheditor ([book-editor/remote.js](../public/js/cards/book-editor/remote.js)) liest die Seite frisch und übernimmt nur einen neueren Stempel, sofort: Block ohne eigene Änderung → Remote-Stand, Block mit eigener Änderung → Block-Merge (kollisionsfrei still, Kollision nur als Banner). Beides hebt den Undo-Verlauf auf den Remote-Stand (eigene Schritte bleiben, aktiver Block: Caret bleibt). Ist der Block beschäftigt (Laden, Save, offenes Modal, laufender Read), wird die Meldung vorgemerkt und danach nachgezogen. Ein Umbenennen kommt über `EVT.TREE_RENAMED` in den Block. Entwürfe fasst der Nachzug nicht an. Details: [book-editor.md](book-editor.md).

## Umfang nach fremden Saves

Heute-Ring (samt Wochenbalken und Serie), Seitenbaum-Plaketten und Σ-Zeile rechnen den Live-Stand aus `tokEsts`. Jeder fremde Save, der durch `_applyCollabChanges` läuft (voller Poll, Event-Stream, Tab-Kanal), zieht die Werte der geänderten Abschnitte über `_refreshTokEstsFor` nach ([tree/token-estimates.js](../public/js/book/tree/token-estimates.js)): gebündelt je Sekunde, ein `POST /sync/page-stats/:id` mit `ids` (der Server rechnet veraltete Werte dabei nach), alter Wert bleibt bis zur Antwort stehen. Die Drift-Probe deckt denselben Fall über den Baum-Nachzug (`_dropStaleTokEsts`). Der Schreibsprint zählt unabhängig davon über den Server (`/me/sprints/progress`).

## Kosten und wacklige Verbindungen

- **Server:** je Schreib-Request ein Pfad-Vergleich und ein Event; je offenem Stream ein Rollen-Nachschlag beim Versand (wie für `changed`).
- **Browser je Meldung:** nur die Maps des Bereichs (1–2 Reads) plus ein stiller Abgleich jeder **sichtbaren** betroffenen Karte. Mehrere Meldungen in 300 ms laufen einmal.
- **Netzfehler:** jeder Nachlader behält bei einem gescheiterten Read die bisherige Map — Plaketten verschwinden nicht auf wackligem Netz. Bucheditor-Blöcke bleiben bei Fehlern unverändert.
- **Reconnect / Tab-Rückkehr ohne Stream:** einmal alle Bereiche nachholen, gedrosselt auf höchstens alle 30 s (`RESYNC_MIN_MS`) — eine flatternde Verbindung löst keine Request-Lawine aus.
- **Tab → Tab:** jeder Save in Tab A (auch Autosave) lässt Tab B die offene Seite neu lesen bzw. einen Hinweis zeigen, wie bei einem anderen Gerät. Löscht Tab A einen Abschnitt (`page-deleted`), läuft das in Tab B wie ein fremdes Löschen durch `_applyCollabChanges`: ein dort offener Notebook-Edit wird abgebaut, sein Entwurf wandert in die Sicherung `:orphan` (Dialog «Nicht gespeichert»), der Bucheditor bekommt `EVT.PAGE_REMOTE_CHANGED` mit `kind: 'delete'`.
- **Ohne Stream** (Proxy, alter Browser): Manuskript über die bestehenden Polls, Meta nur bei Tab-Rückkehr; die Karte «Geteilte Links» pollt dann alle 5 s ([share-link.md](share-link.md)).

Native Clients halten keinen Stream; ihre Writes erreichen offene Browser trotzdem, weil sie durch dieselben Routen laufen ([clients.md](clients.md)).

## Tests

- Unit: [event-stream.test.js](../tests/unit/event-stream.test.js) (Meta-Echo je Tab, Bündelung, Buchgrenze), [live-writes.test.js](../tests/unit/live-writes.test.js) (Bereich aus Pfad, nur Erfolg mit Buch, Tab-Herkunft), [chat-live.test.mjs](../tests/unit/chat-live.test.mjs) (offenes Gespräch zieht nach), [collab-page-deleted.test.mjs](../tests/unit/collab-page-deleted.test.mjs) (Tab-Event beim Löschen, Abbau des offenen Edits, Entwurf → Sicherung), [tab-session.test.mjs](../tests/unit/tab-session.test.mjs) (dupliziertes Tab erbt keine Save-Vermerke).
- App: [live-sync.spec.js](../tests/e2e-app/live-sync.spec.js) (Tab → Tab, Ideen + Bearbeitungsstand von anderswo, Buch-Chat-Folgefrage von anderswo, kein Echo, Bucheditor-Block), [share-review.spec.js](../tests/e2e-app/share-review.spec.js) (Kommentare live in beiden Leisten).
