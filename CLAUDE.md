# schreibwerkstatt

Schreiben, Lektorat und Buchanalyse mit KI. Inhalte (Bücher/Kapitel/Seiten) liegen lokal in SQLite und werden ausschliesslich über die Content-Store-Facade ([lib/content-store/](lib/content-store/)) gelesen und geschrieben. Deployment (LXC + systemd) und Env-Variablen: siehe [docs/deployment.md](docs/deployment.md).

**Lokal starten:** `npm install && npm start` (Port 3737). Tests: `npm test` (Playwright, erstmalig `npx playwright install chromium`).

**Produktion:** `ssh github-runner@schreibwerkstatt.lan` → workspace `/opt/schreibwerkstatt`.

**Diese Datei ist ein Wegweiser, kein Handbuch.** Sie trägt nur, was gelten muss, *bevor* eine Datei geöffnet wird. Alles Verzeichnis-Lokale steht in einer `CLAUDE.md` im jeweiligen Ordner und lädt automatisch, sobald dort gearbeitet wird (Tabelle „Wo die Regeln liegen"). Alles Vertiefende steht in [docs/](docs/). **Why:** die Root-Datei wird bei jedem Call bezahlt, eine verschachtelte nur, wenn sie gebraucht wird — eine Regel, die im Prompt-Rauschen untergeht, wirkt nicht besser als eine, die erst beim Zugriff erscheint.

## Bevor du anfängst

- **Editor-Spezifikation Pflicht** — die App hat **drei unabhängige Editoren**: **Notebook-Editor** (Einzelseiten-Edit-Modus, `public/js/editor/notebook/`, [Doku](docs/notebook-editor.md)), **Focus-Editor** (Vollbild-Schreibmodus auf einer Seite, `public/js/editor/focus/`, [Doku](docs/focus-editor.md)) und **Bucheditor** (Manuskript-Stream über das ganze Buch, [book-editor-card.js](public/js/cards/book-editor-card.js), [Doku](docs/book-editor.md)). «Der Editor», «Edit-Modus» sind mehrdeutig: vor jeder Änderung klären, welcher gemeint ist, bei Unklarheit nachfragen, nicht raten. Änderungen an Geteiltem (`public/js/editor/shared/`, Save-Pipeline, Toolbar, Find/Replace) treffen mehrere Editoren: jeden betroffenen einzeln nennen ([public/js/editor/CLAUDE.md](public/js/editor/CLAUDE.md)).
- **Kommentar-Oberfläche Pflicht** — Share-Link-Leser-Kommentare erscheinen auf **drei unabhängigen Oberflächen**: **Share-Reader-View** (öffentliche Leseansicht, Leser-Sicht), **Notebook-Leseansicht** (Margin-Rail einer Einzelseite, Owner-Sicht) und **Bucheditor** (Margin-Rail über den Manuskript-Stream, Owner-Sicht). «Die Kommentare», «die Leiste» sind mehrdeutig: vor jeder Änderung klären, welche gemeint ist, bei Unklarheit nachfragen, nicht raten. Code je Oberfläche und geteilter Kern: [docs/share-link.md](docs/share-link.md#drei-kommentar-oberflächen).
- **Chat-Spezifikation Pflicht** — die App hat **fünf unabhängige Chats**: **Abschnitts-Chat** (neben dem Editor, schlägt Textersetzungen vor, `kind='page'`), **Buch-Chat** (buchweit, read-only, `'book'`), **Recherche-Chat** (Web-Suche, `'research'`), **Plot-Chat** (Board-Vorschläge, `'plot'`) und **Ideen-Chat** (Pendenzen gegen den Text, `'ideen'`). «Der Chat» ist mehrdeutig: vor jeder Änderung klären, welcher gemeint ist, bei Unklarheit nachfragen, nicht raten. Karten, Module, Jobs und Geteiltes je Chat: [docs/chats.md](docs/chats.md); Werkzeuge der vier agentischen (alle ausser Abschnitts-Chat): [docs/chat-tools.md](docs/chat-tools.md).
  - **Bei jeder Änderung an einem Chat prüfen, ob sie auch den anderen vier nützt** (Verhalten, UI-Fragment, Job-/Loop-Helfer, Prompt-Baustein) — wenn ja, in die geteilte Schicht ziehen (`chat-base.js`, gemeinsames Fragment, `agentic-chat/`, `proposal-chat.js`, Werkzeug-Katalog) und für alle umsetzen; wenn nein, im Abschluss kurz begründen. Betroffene Chats einzeln auflisten. **Why:** ein Feature, das nur in einem Chat landet, muss später nachgebaut werden und driftet dabei auseinander.
- **Focus-Editor, Lektorat, Komplettanalyse und Service Worker/Offline sind stabilisiert** — eine Regel für alle vier: Änderungen an Code **oder Tests** nur mit Prod-Beleg, nachgewiesenem Code-Fehler oder wörtlichem User-Auftrag, Verhalten vorher → nachher benannt, jede Verhaltensänderung mit eigenem, vorher rotem Test, Refactor getrennt, danach die Sonderprüfung `npm run test:focus` / `test:lektorat` / `test:komplett` / `test:offline`. Regel, Umfang und Modul-Zusätze: [docs/stabilisiert.md](docs/stabilisiert.md).

## Immer gültig

- **KI-Calls nur via Job-Queue** — neue Features implementieren einen Job-Typ in `routes/jobs/` (Funktion `runXxxJob` + `router.post`). Direkte synchrone KI-Calls aus Route-Handlern sind verboten.
- **`callAI` gibt nur JSON zurück** — jeder Systemprompt muss JSON-Only erzwingen (`JSON_ONLY`-Konstante in `prompts/state.js`). Nach jedem `callAI`-Aufruf Pflichtfeld prüfen (z.B. `fehler`, `gesamtnote`, `figuren`). Fehler werfen statt falsche Daten rendern. **`truncated`-Flag IMMER vor `parseJSON` prüfen und werfen** — `jsonrepair` ist tolerant und liefert sonst Partial-Daten zurück (verhindert „silent partial"-Bug).
- **Eine Aktion eines Users darf den Server nie blockieren** — die App ist EIN Node-Prozess für alle: synchrone Arbeit (auch in Jobs, `better-sqlite3`, Regex, HTML-Parsing) hält jeden anderen User an, ein Speicherüberlauf wirft alle hinaus. Kein Stück synchroner Arbeit über 50 ms, gerechnet am grössten Buch **und** an der ungünstigsten Eingabe. Mittel, Grenzen, Messweg: [lib/CLAUDE.md](lib/CLAUDE.md#server-nie-blockieren).
- **Content-Store-Facade als einziger Eintrittspunkt für Buchinhalte** — Pages/Chapters/Books werden ausschliesslich via `require('lib/content-store')` gelesen und geschrieben. Direkte SQL-Zugriffe auf `pages`/`chapters`/`books` aus Route-/Job-Handlern sind verboten. Gilt auch für einen blossen Namens-JOIN: braucht eine abgeleitete Tabelle Seiten-/Kapitelnamen zur Lesezeit, gehört die Abfrage in ihr eigenes `db/`-Modul (Muster [db/sources/citations.js](db/sources/citations.js)#`listSourceCitations`), nicht in den Handler.
- **Buch-Metadaten haben genau einen Ort** — `book_settings`: Schreib-/Analyse-Kontext; `book_publication`: alles, was nach aussen geht (auch Klappentext, Vita, Cover, ISBN); Reihe nur `book_series`/`book_series_members`. Vor jedem neuen Buchfeld **alle drei** prüfen, Exporte lesen von dort. Zuordnung, Begründung, Gate: [db/CLAUDE.md](db/CLAUDE.md).
- **Buch-ACL nur über `guardBook(req, res, bookId, minRole)`** ([lib/acl.js](lib/acl.js)), Session-E-Mail nur über `sessionEmail(req)`. Kein handgeschriebener Guard und keine zweite Login-Prüfung daneben: ein selbstgebautes `catch` lässt den Handler leicht **ohne Rechteprüfung** weiterlaufen. Muster und Vorspann-Helfer: [routes/CLAUDE.md](routes/CLAUDE.md).
- **UI-Strings nur in `public/js/i18n/{de,en}.json`** — kein hartcodierter Text in Partials, JS, Alpine **oder Server** (`statusText`, Job-Labels, Fehler als Key + Parameter). Immer `t('bereich.feld')` bzw. `tRaw()`; jeder neue String kommt sofort und ungefragt in **beide** Dateien. In der DB persistierte User-Nachrichten als `__i18n:bereich.feld__`-Marker. Ausnahme: Winston-Logs bleiben deutsch. Details: [docs/i18n.md](docs/i18n.md).
  - **Terminologie:** die Gliederungseinheit (Code/DB: `page`) heisst im UI **«Abschnitt»** / **«section»**, nie «Seite»/«page»; «Seite» nur für Druck-, PDF- und Webseiten. Mehr: [docs/i18n.md](docs/i18n.md#terminologie).
- **`x-html` nur mit vorab-escaptem Content** — jedes KI-/User-Feld läuft vor der Interpolation durch `escHtml()`; keine neuen Sinks ohne dieses Escape, kein DOMPurify. Bestehende Sinks: [public/CLAUDE.md](public/CLAUDE.md).
- **Ausgehende Requests auf user-kontrollierte URLs nur über `safeFetch`** ([lib/ssrf-guard.js](lib/ssrf-guard.js)) — auch wenn der User (oder das Modell) das Ziel nur indirekt über Inhalte bestimmt; geprüft wird jeder Redirect-Hop. **Why:** der Container sieht ins interne Netz. Ausnahmen (feste und admin-konfigurierte Hosts), Konsumenten, Gates: [lib/CLAUDE.md](lib/CLAUDE.md).
- **Aktive Inhalte fallen im Sanitizer** (`cleanPageHtml` in [lib/html-clean.js](lib/html-clean.js)), nicht erst an der CSP; `script-src` in [lib/csp.js](lib/csp.js) bekommt **nie** `'unsafe-inline'`. **Why:** Page-HTML wird unescaped gerendert, auch in der öffentlichen Leseansicht. Was entfernt wird und die Pflicht-Reihenfolge: [lib/CLAUDE.md](lib/CLAUDE.md).
- **401-Handling zentral** — der `window.fetch`-Wrapper dispatcht `session-expired`; Feature-Module prüfen 401 nicht selbst, kein Auto-Redirect (ungespeicherte Inhalte!). Details: [public/CLAUDE.md](public/CLAUDE.md).
- **Logging-Context: `book` immer mitgeben** — jede Route mit Buchscope füllt den `book`-Slot im Log-Tag `[scope|user|book|jobId]` (`bookParamHandler` bzw. `setContext`): [routes/CLAUDE.md](routes/CLAUDE.md).
- **HTML→Text-Normalisierung für Stats: Frontend MUSS Server matchen** — `page_stats` wird vom Server-Sync ([routes/sync.js](routes/sync.js)) und nach dem Save im Browser ([tree.js](public/js/book/tree.js)) befüllt; Regex und `tok`-Formel nur auf beiden Seiten zugleich ändern. Details: [lib/CLAUDE.md](lib/CLAUDE.md).
- **Datum/Uhrzeit nie in Browser-Zeitzone** — Anzeige via `tzOpts()`, Tages-Bucketing via `localIsoDate()`; Server: [lib/local-date.js](lib/local-date.js). Details: [public/CLAUDE.md](public/CLAUDE.md).
- **File-Limits / Modularität** — JS-Module (Browser **und** `lib/`/`routes/`/`db/`) > 600 LOC, HTML-Partials > 250, CSS-Dateien > 600 werden in einen gleichnamigen Subfolder gesplittet (Facade re-exportiert). Gegated durch [tests/unit/loc-limits.test.mjs](tests/unit/loc-limits.test.mjs) mit Ratschen-Allowlist: bestehende Überschreiter dürfen nur schrumpfen, eine neue Datei über dem Cap macht CI rot. Split-Muster, `exclude`-Begründung und Beispiele: [docs/architektur.md](docs/architektur.md).

## Mechanisch durchgesetzt — nicht auswendig lernen

Diese Regeln setzt ein Hook ([.claude/settings.json](.claude/settings.json), [scripts/hooks/](scripts/hooks/)) oder ein Drift-Test durch. Die Ausführung steht dort, wo sie greift; hier steht nur, was zu tun ist, und nur, was über einen Ordner hinaus gilt. UI-Bausteine und ihre Gates: [public/CLAUDE.md](public/CLAUDE.md) und [public/css/CLAUDE.md](public/css/CLAUDE.md).

| Regel | Durchsetzung | Volltext |
|---|---|---|
| Kein Roh-SQL-Write auf `pages`/`chapters`/`books` ausserhalb der Facade | `style-guard.js` warnt | oben, „Immer gültig" |
| Regeln des Ordners kennen, auch wenn nur per Bash gearbeitet wird | `folder-rules.js` (liefert die `CLAUDE.md` nach) | [docs/testing.md](docs/testing.md#claude-code-hooks) |
| Geschriebene Datei ist syntaktisch gültig (JS, JSON) — auch per Bash (`sed`, Python, Heredoc) geschrieben | `post-edit-checks.js` (führt alle Datei-Prüfungen dieser Tabelle aus) | [docs/testing.md](docs/testing.md#claude-code-hooks) |
| Fehlender Import/Export, vergessenes `await`, doppelte Methode, Zuweisung an `const` | `stop-run-unit-tests.js` (Turn-Ende) + CI | [docs/testing.md](docs/testing.md#import-gate-und-test-inventar) |
| Jeder String in `de.json` **und** `en.json` | `i18n-check.js` | oben, „Immer gültig" |
| Gleiche Aktion, gleiches Wort: Verben und Objekte der UI nur aus dem Verzeichnis (Anlegen/Erstellen/Hinzufügen, Löschen/Entfernen, Schauplatz, Fundstück, Besitzer …) | `i18n-check.js` + [ui-wortschatz.test.mjs](tests/unit/ui-wortschatz.test.mjs) | [docs/ui-wortschatz.md](docs/ui-wortschatz.md) |
| Zähl-Texte nur über `tn()`/`pluralKey` (`<key>` + `<key>One`), Anzeige-Texte sortiert nur `compareText` | [i18n-plural.test.mjs](tests/unit/i18n-plural.test.mjs) + [compare-text-single-place.test.mjs](tests/unit/compare-text-single-place.test.mjs) | [docs/i18n.md](docs/i18n.md#zähl-texte) |
| Tastenkürzel im Text nur als `{kbd:mod+Z}`, im Overlay nur `kbdKey()` (Mac ⌘/⌥, sonst Strg/Alt) | [kbd-format.test.mjs](tests/unit/kbd-format.test.mjs) + [hotkey-tips.test.mjs](tests/unit/hotkey-tips.test.mjs) | [docs/i18n.md](docs/i18n.md#tastenkürzel-im-text) |
| Zeichen-Deckel für `CLAUDE.md` und Docs, je Datei **und für alle zusammen** | [doc-size.test.mjs](tests/unit/doc-size.test.mjs) | unten, „Doku-Stil der Kontextdateien" |
| Neue Testdatei oder neues Doc nur mit Grund | `drift-reminders.js` | unten, „Tests" und „Doku-Stil der Kontextdateien" |
| LOC-Caps je Kategorie | `loc-limits-check.js` + [tests/unit/loc-limits.test.mjs](tests/unit/loc-limits.test.mjs) | oben, „Immer gültig" |
| Neue `/metrics`-Kennzahl ⇒ Home-Assistant-Configs im selben Commit | `drift-reminders.js` | [docs/homeassistant/README.md](docs/homeassistant/README.md) |
| OTA-Editor-Bundle geändert ⇒ `npm run check:clients` (Breaking Changes macOS + Android) | `drift-reminders.js` | [docs/focus-editor-acceptance.md](docs/focus-editor-acceptance.md#native-clients) |
| Client-Fläche (REST + Bundle) nur über den Vertrag ändern — additiv, Server vor Clients, `api`/`editorApi` + CHANGELOG | [client-contract.test.js](tests/integration/client-contract.test.js) + [editor-surface.test.js](tests/unit/editor-surface.test.js) + CI-Schritt «Client-Kompatibilität»; `drift-reminders.js` | [contract/README.md](contract/README.md) |
| Keine DB-Kopie (auch umbenannt), Secrets, `.env`, Logs, Backups oder Dateien > 5 MB im öffentlichen Repo; Sicherungen ausserhalb des Checkouts | pre-commit `.githooks/pre-commit` **blockt** (inkl. gitleaks) + [repo-files-guard.test.mjs](tests/unit/repo-files-guard.test.mjs) | [scripts/check-repo-files.js](scripts/check-repo-files.js) |
| Doku-Links und Anker zeigen auf Vorhandenes | [doc-links.test.mjs](tests/unit/doc-links.test.mjs) | — |
| Neue Sicherheitslücke in einem Produktionspaket | CI-Schritt «Abhängigkeiten» meldet, blockt nicht; lokal `npm run audit:deps` | [scripts/audit-deps.js](scripts/audit-deps.js) |
| App-Spec ab 3 Tests teilt sich eine App (`_helpers/warm-app`), kein eigener Import von `repo/content.js`; Altbestand darf nur schrumpfen | [app-spec-cost.test.mjs](tests/unit/app-spec-cost.test.mjs) | [docs/testing.md](docs/testing.md#eine-app-je-spec-datei) |
| Unit-Tests vor dem Commit | `stop-run-unit-tests.js` (Turn-Ende) | unten, „Tests" |
| Wörter, Namen und Zitate im Text finden nur über `text-search` (Server [lib/text-search.js](lib/text-search.js), Browser `shared/text-search/`) | [text-search-single-place.test.mjs](tests/unit/text-search-single-place.test.mjs) | [lib/CLAUDE.md](lib/CLAUDE.md) |
| Kapitel/Abschnitte in Filtern + KI-Namensauflösung nur per ID (`kapitelId`/`seiteId`, `chapterNameMap`) | [chapter-filter-ids.test.mjs](tests/unit/chapter-filter-ids.test.mjs) | [docs/chapter-hierarchy.md](docs/chapter-hierarchy.md#kapitel-und-abschnitte-per-id-nie-per-name) |
| Geteiltes UI-Muster: ein Kern + eine Optik, Karten liefern nur Daten/Geometrie/Farbe; jeder `*-single-place`-Gate in einer Kontextdatei verlinkt | [single-place-registry.test.mjs](tests/unit/single-place-registry.test.mjs) | [DESIGN.md](DESIGN.md#ein-muster-ein-ort) |
| Editor-/Chat-/Kommentar-Mehrdeutigkeit im Prompt | `prompt-disambiguation.js` (injiziert Hinweis) | oben, „Bevor du anfängst" |
| Nur auf `main` — kein Branch, kein Worktree, kein Subagent mit `isolation: "worktree"` | `main-only-guard.js` **blockt** | unten, „Arbeitsweise" |
| `git stash` nur mit Pfaden (`git stash push -- <pfade>`) | `main-only-guard.js` **blockt** | unten, „Arbeitsweise" |
| Prüf-Agenten (`*-review`) lesen nur: kein `ssh`, kein schreibendes Git, keine Suite, nichts in den Checkout | `review-readonly-guard.js` **blockt** (nur in diesen Agenten) | [docs/testing.md](docs/testing.md#claude-code-hooks) |
| Offener Release (`release:`-Commit vor `origin/main`, ohne `v*`-Tag) gehört `/release`: kein Push auf main, kein Rebase/Reset dahinter | `release-guard.js` **blockt** | [release.md](.claude/commands/release.md#offener-release) |

Ein Hook warnt, er lehrt nicht: **die Alternative steht im Volltext**, und wer eine dieser Regeln ändern will, liest dort zuerst die Begründung.

## Wo die Regeln liegen

Verschachtelte Kontextdateien laden mit dem Verzeichnis, in dem gearbeitet wird. Bei Bash-Zugriffen liefert sie ein Hook nach (`[Ordner-Regeln]`); steht dort «nur Übersicht», vor einer Änderung die Datei ganz lesen.

| Datei | Inhalt |
|---|---|
| [public/CLAUDE.md](public/CLAUDE.md) | Pflicht-Komponenten (`sortableTable`, `combobox`, `numInput`, `collapsible`, `.drag-grip`, `.picker-popover`, Aktionsmenü, `appConfirm`, Leerzustand), Edit-Formular-Tastatur (Cmd+S/Esc/Klick daneben), LanguageTool-Felder, Popover-/Top-Layer-Geometrie, A11y, Lazy-Libs |
| [public/css/CLAUDE.md](public/css/CLAUDE.md) | CSS-Ort + Layer, Karten-Innenraum-Vokabular, Token-Skala, Fokus-Ring, Mobile-Strategie, Selektor-Eindeutigkeit |
| [public/js/cards/CLAUDE.md](public/js/cards/CLAUDE.md) | Neue Karte anlegen, Feature-Registry, Root-Zugriff `$app`, Store, Events, Job-Polling, Exklusivität, Scroll-to, Memo-Pattern, Command-Palette |
| [public/js/editor/CLAUDE.md](public/js/editor/CLAUDE.md) | Focus-Editor-Stabilisierung, Block-IDs, Block-Markup-SSoT (Todo/Zitat/Querverweis/Diagramm/Tabelle), Löschen an Blockgrenzen |
| [public/js/prompts/CLAUDE.md](public/js/prompts/CLAUDE.md) | Prompt-Aufbau, Locale-/Provider-Instanzen, Lektorat-Typ-Profile, Review-Achsen-Profile, Cache-Invalidierung |
| [db/CLAUDE.md](db/CLAUDE.md) | Migrationen, FK-Pflicht + ON-DELETE-Wahl, Sentinel-Freiheit, Timestamps, Figuren-/Beziehungstypen |
| [routes/jobs/CLAUDE.md](routes/jobs/CLAUDE.md) | Neuen KI-Job anlegen, Dedup, Staleness-Guard, Two-Tier, die Chats |
| [routes/jobs/chat-tools/CLAUDE.md](routes/jobs/chat-tools/CLAUDE.md) | Werkzeug-Katalog der agentischen Chats: wo was steht, bedingte Querverweise, Namens-/Schema-Form, Budgets, neues Werkzeug |
| [routes/CLAUDE.md](routes/CLAUDE.md) | Buch-ACL (`guardBook`), Logging-Context, Fehlerantworten |
| [lib/CLAUDE.md](lib/CLAUDE.md) | Server nie blockieren, App-Setting-Registry, ESM-Bridge, Konto-Selbstlöschung (`USER_REF_PLAN`), SSRF-Guard, Sanitizer, Stats-Normalisierung |
| [lib/ai/CLAUDE.md](lib/ai/CLAUDE.md) | Provider, KI-Profile, Provider-Klasse vs. -Name, Job-Overrides, Retry |
| [lib/pdf-render/CLAUDE.md](lib/pdf-render/CLAUDE.md) | PDF-Pipeline, Profile, Heading-Skala, Verzeichnis-Achsen, PDF/A vs. PDF/X |

## Doku-Index

Lies das Doc, **bevor** du im jeweiligen Bereich etwas änderst — nicht danach. Grosse Docs sind Verzeichnisse mit gleichnamigem Unterordner (z.B. `docs/komplett/`, `docs/lektorat/`, `docs/chats/`; UI-Muster: [DESIGN.md](DESIGN.md) → `docs/design/`): nur die Themendatei öffnen, um die es geht.

**Querschnitt:** [stabilisiert.md](docs/stabilisiert.md) stabilisierte Module · [auth.md](docs/auth.md) Anmeldeverfahren (Registry, lokale Passwörter) · [architektur.md](docs/architektur.md) Routen-Inventar + Modul-Cluster + bewusster Eigenbau · [erd.md](docs/erd.md) Schema-ERD, Pflicht vor neuen Tabellen · [jobs.md](docs/jobs.md) Queue-Lifecycle · [ai-providers.md](docs/ai-providers.md) `callAI`-Vertrag, Budgets, Caching · [i18n.md](docs/i18n.md) Key-Konvention, `__i18n:`-Marker · [ui-wortschatz.md](docs/ui-wortschatz.md) Verben + Objekte der UI · [testing.md](docs/testing.md) welche Suite wann · [review-bruchstellen.md](docs/review-bruchstellen.md) Checkliste für Reviews · [caching.md](docs/caching.md) Service-Worker: Shell- + Content-Cache · [usage-events.md](docs/usage-events.md) Nutzungs-Events · [state-modell.md](docs/state-modell.md) Alpine-State-Architektur (verbindlich) · [karten.md](docs/karten.md) Karten-Mechanik: Memo, Reiter-URLs, Scroll, Palette · [live-sync.md](docs/live-sync.md) Live-Abgleich Tabs/Geräte/User · [semantic-learning.md](docs/semantic-learning.md) Active Learning aus Treffer-Feedback

**Volltext zu den Kurzregeln der Ordner:** [lib-regeln.md](docs/lib-regeln.md) · [db-regeln.md](docs/db-regeln.md) · [prompts.md](docs/prompts.md) · [pdf-render.md](docs/pdf-render.md) · [editor-bloecke.md](docs/editor-bloecke.md) · [css-regeln.md](docs/design/css-regeln.md) · [bedien-mechanik.md](docs/design/bedien-mechanik.md)

**Editoren:** [notebook-editor.md](docs/notebook-editor.md) · [focus-editor.md](docs/focus-editor.md) + [Klickliste](docs/focus-editor-acceptance.md) · [book-editor.md](docs/book-editor.md)

**Manuskript-Bausteine:** [quellen.md](docs/quellen.md) Belegen + Verzeichnis · [xrefs.md](docs/xrefs.md) Querverweise · [diagramme.md](docs/diagramme.md) Mermaid · [tabellen.md](docs/tabellen.md) · [nachrichtenverlauf.md](docs/nachrichtenverlauf.md) SMS/Chat-Block, Sprechblasen-Option · [chapter-hierarchy.md](docs/chapter-hierarchy.md) · [fassungen.md](docs/fassungen.md) Snapshots · [revisionen.md](docs/revisionen.md) Abschnitts-Revisionen · [ablage.md](docs/ablage.md) Ablage ausgeschnittener Passagen · [bearbeitungsstand.md](docs/bearbeitungsstand.md) Stand pro Abschnitt, Kapitel = schwächster

**Analyse:** [lektorat.md](docs/lektorat.md) Abschnitts-/Buch-Lektorat, Befund-Klassen · [stil-heatmap.md](docs/stil-heatmap.md) Kapitel-P90, Satzanfänge, Ich-Anteil · [komplett.md](docs/komplett.md) Kern-Pipeline + Welt-Fakten · [schauplaetze.md](docs/schauplaetze.md) Orte-Katalog · [wortschatz.md](docs/wortschatz.md) · [semantic-search.md](docs/semantic-search.md) Embeddings + Buchlandkarte · [redundanz.md](docs/redundanz.md) Doppelungen, Figuren-Dubletten · [graph.md](docs/graph.md) Figuren-Graph · [my-stats.md](docs/my-stats.md) Meine Statistik · [buchentwicklung.md](docs/buchentwicklung.md) · [tagebuch-rueckblick.md](docs/tagebuch-rueckblick.md) Monats-/Jahresrückblick · [inhaltsangaben.md](docs/inhaltsangaben.md) Inhaltsangabe je Abschnitt

**Werkstätten:** [figur-werkstatt.md](docs/figur-werkstatt.md) inkl. Bogen im Buch · [figur-alter.md](docs/figur-alter.md) · [figur-lebenslauf.md](docs/figur-lebenslauf.md) · [plot.md](docs/plot.md) Beat-Board · [motiv-werkstatt.md](docs/motiv-werkstatt.md) · [buchorganizer.md](docs/buchorganizer.md) · [buecherregal.md](docs/buecherregal.md) · [autorenprofil.md](docs/autorenprofil.md) · [recherche-board.md](docs/recherche-board.md) · [ideen-board.md](docs/ideen-board.md) Pendenzen, Erledigt-Check · [buchreihen.md](docs/buchreihen.md) Reihe als Verbund, «Aus Vorband übernehmen»

**Chats:** [chats.md](docs/chats.md) Vergleich der fünf · [chat-tools.md](docs/chat-tools.md) Werkzeug-Katalog der vier agentischen Chats · [recherche-chat.md](docs/recherche-chat.md) Web-Suche: Suchwege Anthropic + SearXNG · [plot-chat.md](docs/plot-chat.md) Board-Vorschläge, einzeln übernehmen · [ideen-chat.md](docs/ideen-chat.md) Erledigt-Check mit Beleg, Orte für Buch-Ideen

**Buchtypen:** [journalismus.md](docs/journalismus.md) Textsorte, Titel-Werkstatt, Struktur-Check, O-Töne · [blog-sync.md](docs/blog-sync.md) WordPress · [hubspot-sync.md](docs/hubspot-sync.md)

**Ein-/Ausgabe:** [publikation-export.md](docs/publikation-export.md) PDF + EPUB, Klappentext-SSoT · [expose.md](docs/expose.md) Exposé: nur KI-Texte gespeichert, Eckdaten live · [word-export.md](docs/word-export.md) · [word-review.md](docs/word-review.md) Word-Rücklauf mit Änderungsverfolgung · [finetuning.md](docs/finetuning.md) · [folder-import.md](docs/folder-import.md) · [manuscript-import.md](docs/manuscript-import.md) · [book-migration.md](docs/book-migration.md) `.swbook` · [share-link.md](docs/share-link.md) öffentlicher Reader + drei Kommentar-Oberflächen · [einreichungen.md](docs/einreichungen.md) Einreichungs-Tracker · [druckreife.md](docs/druckreife.md) Druckreife-Check vor Export/Einreichung

**Dienste:** [languagetool.md](docs/languagetool.md) · [stt.md](docs/stt.md) Diktat · [tts.md](docs/tts.md) Vorlesen · [image.md](docs/image.md) Bildgenerierung · [geocode.md](docs/geocode.md) · [clients.md](docs/clients.md) native Clients + Erweiterung · [contract/](contract/README.md) Client-Vertrag maschinenlesbar (OpenAPI, Fixtures, Bundle-Fläche) · [metrics-api.md](docs/metrics-api.md) · [homeassistant/](docs/homeassistant/)

Die drei Sync-Proxy-Ausnahmen zur Job-Queue-Regel sind LanguageTool, STT und TTS — sonst gilt sie ohne Ausnahme.

## Arbeitsweise

### Nur auf main

Entwickelt und committet wird ausschliesslich auf `main`. Keine Feature-/Fix-Branches, keine Worktrees, Subagents **ohne** `isolation: "worktree"` starten — jeder so isolierte Agent hinterlässt einen `worktree-agent-*`-Branch, auch wenn seine Arbeit längst auf `main` liegt.

`git stash` nur mit den eigenen Pfaden: ohne Pfadangabe verschwindet auch die ungespeicherte Arbeit der parallelen Sitzungen aus dem gemeinsamen Checkout.

### Modell für Subagenten

Such-Agenten (Code oder Doku finden, Bestand auflisten; `Explore`) und die Prüf-Agenten (`bereich-review`, `release-review`, steht auch in deren Frontmatter) mit `model: "sonnet"` starten, ebenso Umsetzungs-Agenten für **mechanische** Arbeit: das Muster steht fest, ein Test oder Gate prüft das Ergebnis (Umbenennen, Aufrufer umstellen, i18n-Keys, Doku nachziehen). `web-fetch` ohne `model` starten, er läuft von sich aus auf Haiku. Widerlegen, Entwerfen und Umsetzen mit eigenem Urteil läuft ohne `model`-Angabe auf dem Modell der Sitzung, stabilisierte Module immer; Review-Befunde widerlegt die Sitzung selbst, nicht ein eigener Widerleger-Agent. Meldet ein Agent «gibt es nicht» oder «keine Befunde», bei wichtigen Punkten selbst nachprüfen. **Why:** Subagenten erben sonst das teure Modell der Sitzung, und jeder baut seinen Kontext neu auf; die Nachprüfung durch die Sitzung kostet keinen neuen Kontextaufbau.

### Commits nur auf Auftrag

Committet wird nur, wenn der User es ausdrücklich verlangt — nicht am Ende eines Auftrags, nicht weil Tests grün sind, und nicht, weil eine Regel von «vor dem Commit» oder «im selben Commit» spricht (das beschreibt, *was* in einen Commit gehört, nicht *dass* einer fällig ist). Die Frage nach dem Commit steht **allein** und nie mit einer anderen gebündelt («Soll ich X angehen und committen?»): ein «ja» darauf gilt sonst für beides. Committet wird dann nur die eigene Arbeit (`git commit -- <pfade>`), nie der ganze Tree. Einzige Ausnahme ist `/release`, der laut [release.md](.claude/commands/release.md) den gesamten Tree ohne Rückfrage committet und pusht, solange kein Befund offen ist (sonst fragt er zuerst). **Why:** mehrere Sitzungen teilen einen Checkout; ein ungefragter Commit nimmt fremde, halbfertige Arbeit mit oder lässt einen Commit wie die Arbeit der eigenen Sitzung aussehen.

### Feature-Pläne

**Keine** Plan-Dateien anlegen, auch nicht unter [docs/ideen/](docs/ideen/): grössere Features werden im Chat besprochen und umgesetzt. Nur auf ausdrücklichen Wunsch, Ablageort dann mit dem User klären.

### Doku-Stil der Kontextdateien

Jede `CLAUDE.md` beschreibt **ausschliesslich den aktuellen Stand**. Keine Historie, keine Migrationsanleitungen, keine „statt X" / „ersetzt Y" / „alte Variante" / „vorher war …" / „Bug-Symptom"-Erzählungen mit konkreten Symptom-Werten. Wer wissen will, was früher anders war, liest `git log`/`git blame`. Beim Refactor: alten Pfad ersatzlos aus der Datei entfernen, nicht als „migriert von" mitschleppen. **Why:**/**Begründungen** für aktuelle Constraints und Invarianten bleiben — sie erklären den aktuellen Code; Bug-Narrative aber nicht.

Zusätzlich: **eine Regel steht an genau einem Ort.** Wandert sie in eine verschachtelte `CLAUDE.md` oder ein Doc, bleibt hier höchstens die Auslöser-Zeile — keine Zusammenfassung daneben, die driften kann.

**Der Code ist die Doku.** In ein Doc gehört nur, was der Code nicht zeigen kann: Abläufe über mehrere Module, Entscheide mit Grund, Verträge nach aussen, Betrieb. Keine Nacherzählung von Funktionen, Feldern oder UI-Verhalten, keine Datei- oder Testlisten (`ls`, `grep` zeigen sie aktuell). Zuerst sprechende Namen, dann ein Kommentar an der Stelle, erst dann ein Doc. Die meisten Änderungen brauchen **keine** neue Doku: nur korrigieren, was falsch geworden ist. Ein neues Doc nur auf Wunsch des Users.

**In der `CLAUDE.md` nur die Kurzregel:** was zu tun ist, Bezeichner mit Link, Gate. Details in das verlinkte Doc, sofern sie nach obiger Regel überhaupt eines verdienen.

**Code-Kommentare: dieselbe Regel.** Nur der aktuelle Stand und das Warum, das der Code nicht zeigt; keine Vorgeschichte. Bestehende beim Anfassen der Stelle kürzen, nicht als eigene Aktion.

### Tests

`npm test` = Import-Gate → Unit → Integration → E2E → Smoke; einzeln `npm run test:imports` / `test:unit` / `test:integration` / `test:e2e` / `test:smoke`. Welche Suite wann, Import-Gate, Mock-AI, Fallen: [docs/testing.md](docs/testing.md).

- **Die volle Unit-Suite nicht selbst starten — das macht der Stop-Hook.** Während der Arbeit nur die betroffenen Dateien: `npm run test:affected -- <geänderte Datei> …` findet und fährt sie (nennt auch die Browser-Specs), einzeln `node --test tests/unit/<datei>.test.mjs`, Browser-Specs `npm run test:spec -- <name> …`. **Why:** mehrere Sessions teilen sich den Gast; parallele Volläufe enden in OOM-Kills.
- **Nebeneinander testen geht ohne Absprache:** die npm-Testbefehle laufen auf einer Kopie des Arbeitsbaums und wählen Ports und DB selbst; `SMOKE_SHARD`/`E2E_PORT` nicht von Hand setzen, kein direktes `npx playwright test` (liest den lebenden Baum). Das Turn-Ende blockt nur eigenes Rot: [docs/testing.md](docs/testing.md#mehrere-sitzungen-ein-checkout).
- **Nach Modul-Splits `npm run test:imports`** — ein vergessener Import ist syntaktisch gültig und wirft erst beim Aufruf.
- **Fehler beheben: erst zeigen, dann ändern.** Ursache an Datei:Zeile mit konkretem Input belegen, einen Test schreiben, der **rot** ist, dann der Fix; danach nach demselben Muster an anderen Stellen suchen und sie nennen. Ein Prod-Fehler beginnt mit `npm run glitchtip` und dem Prod-Log, nicht mit einer Vermutung. **Why:** ein Fix ohne roten Test behebt oft nur das Symptom, und Geschwisterstellen bleiben kaputt.
- **Wenige, kluge Tests.** Ein Test muss einen Fehler fangen, der wirklich passieren kann und sonst unbemerkt bliebe; ein Verhalten wird auf **einer** Schicht geprüft, der billigsten, die den Fehler zeigt. Varianten stehen als Tabelle in einem Test. Kein Test für Triviales (Durchreichen, Konstanten, Texte, CSS-Werte), für Interna oder für das, was Import-Gate oder ein bestehender Test schon fängt. Ein Gate, das Quelltext durchsucht, nur, wenn die Regel schon gebrochen wurde und der Bruch still wäre; **ausgenommen Gates für Regeln aus DESIGN.md: die sind erwünscht und werden nie gelöscht, höchstens verbessert.** **Why:** mehr Tests als Code bremsen jede Änderung, ohne mehr zu finden.
- **Bestehende Testdatei zuerst.** Ein Fix oder Ausbau erweitert die Datei, die das Verhalten schon prüft, am liebsten einen vorhandenen Test; eine neue Datei nur für ein neues Thema, ein neuer Browser-Test nur, wenn ein Unit-Test den Fehler nicht zeigen kann (beides im Abschluss begründen). Macht ein neuer Test einen alten überflüssig, fällt der alte weg; ebenso der Test einer einmaligen Daten-Migration, sobald sie auf Prod gelaufen ist.
- **Reine Logik als Unit-Test, App-Spec nur fürs Zusammenspiel** (Karte + Server + Alpine, Geometrie, Fokus): was sich ohne Browser prüfen lässt, gehört nicht nach `tests/e2e-app/`. **Why:** die App-Specs bestimmen, wie lange CI und Release dauern.
- **Neue Karte ⇒ `npm run test:spec -- smoke`** — öffnet jede Karte aus `EXCLUSIVE_CARDS` in der echten App. `npm run test:smoke` fährt die **ganze** App-Suite und blockiert den Gast lange: nur vor einem Release oder auf Auftrag.
- **Bei grösseren UI-Änderungen** (Editor, Fokus-Modus, Scroll-/Selection-Verhalten, Lektorat-Flow) vor dem Commit `npm test`. Schlägt etwas fehl, Ursache klären statt Tests anpassen.
- **Invariante an CSS-Höhenkette, Overlay-Geometrie oder echtem Template-Baum** ⇒ Test nach `tests/e2e-app/`, nicht ins Fixture-Harness; neue Geometrie-Tests einmal mutationsprüfen.

### Fehlerbehandlung und Logging

Routen und Jobs: [routes/CLAUDE.md](routes/CLAUDE.md). JSON-Parsing-Fallback: [docs/ai-providers.md](docs/ai-providers.md). Winston-Log (`schreibwerkstatt.log` in `LOG_DIR`), Rotation, Format: [docs/deployment.md](docs/deployment.md#logs).

### Version & Changelog

Version steht **einmal** in `VERSION`; `package.json` folgt via `npm run version:sync`. Release-Notizen (`changelog/<version>.json`) schreibt **ausschliesslich der `/release`-Befehl**. Regeln: [changelog/README.md](changelog/README.md).
