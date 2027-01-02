# Tests

## Mehrere Sitzungen, ein Checkout

Beliebig viele Sitzungen entwickeln und testen gleichzeitig im selben Arbeitsbaum, ohne sich abzusprechen:

- **Testläufe arbeiten auf einer Kopie.** `npm run test:unit|integration|e2e|spec|smoke|ci|release` und die Sonderprüfungen frieren den Arbeitsbaum beim Start ein ([scripts/in-snapshot.js](../scripts/in-snapshot.js), [scripts/tree-snapshot.js](../scripts/tree-snapshot.js)) und lesen danach nur die Kopie unter `/var/tmp`. **Why:** ein Lauf auf dem lebenden Baum sieht halbe Änderungen der Nachbarn und wird an Stellen rot, die niemand kaputtgemacht hat. Die Kopie hat ein eigenes `.git`, keine ignorierten Dateien (`.env`, DBs) und fällt am Ende weg; nach Rot liegt `test-results/` im Checkout. `SNAPSHOT=0` testet direkt im Checkout, `SNAPSHOT_KEEP=1` lässt die Kopie liegen. In CI gibt es keine Kopie.
- **Ports und DBs vergibt [scripts/test-ports.js](../scripts/test-ports.js)**, auch für ein direktes `npx playwright test`. `SMOKE_SHARD` und `E2E_PORT` nicht von Hand setzen.
- **Einzelne Browser-Specs: `npm run test:spec -- aside-pair motiv`** ([scripts/test-spec.js](../scripts/test-spec.js)), Namensteil oder Pfad, Harness und echte App gemischt; `--firefox` dazu Gecko, weitere Schalter (`-g`, `--repeat-each=5`) gehen an Playwright. Ein direktes `npx playwright test` liest den lebenden Baum.
- **Das Turn-Ende blockt nur eigenes Rot**, siehe [Claude-Code-Hooks](#claude-code-hooks).

Grenze: die Kopie enthält auch die halbfertige Arbeit der anderen zum Startzeitpunkt. Wird eine fremde Spec rot, `git log`/`git diff` der betroffenen Datei ansehen, bevor der eigene Diff verdächtigt wird.

## Suiten

Vier Suiten, sequenziell via `npm test`. Erstmaliges Setup: `npx playwright install chromium`.

**Schneller lokal: `npm run test:ci`** ([scripts/test-ci.js](../scripts/test-ci.js)) fährt den CI-Job nach: Import-Gate, Prompt-Config, Boot-Smoke, Unit, Integration, dann E2E + App-Specs (nur Chromium, `TEST_CI_SHARDS` Shards, Default 10 wie auf der CI-VM; Aufteilung: [Bündel- und Einzeldatei-Satz](#bündel--und-einzeldatei-satz)) **gleichzeitig**. Ports reserviert er selbst (fest: `TEST_CI_SHARD_BASE`). Kein Firefox — dafür bleibt `npm run test:smoke`.

**Vor dem Release: `npm run test:release`** = `test-ci.js --release` mit 10 Unit-/Integration-Workern statt 4 (`TEST_CONCURRENCY`). Gates, Unit und Integration ganz; im Browser nur die Firefox-Specs der stabilisierten Module, das Fixture-Harness, der Karten-Rundgang, die seit dem letzten Tag geänderten App-Specs und jede App-Spec eines seit seinem Stempel geänderten stabilisierten Moduls ([scripts/release-plan.js](../scripts/release-plan.js)). Nach Grün stempelt es genau diese Module, sofern sich ihre Dateien während des Laufs nicht geändert haben. **Die volle Chromium-Suite fährt CI**, und `/release` taggt erst, wenn deren Test-Job grün ist (`npm run ci:wait -- <commit>`, [scripts/ci-wait.js](../scripts/ci-wait.js)). **Why:** dieselben gut 1200 App-Specs lokal und in CI zu fahren, verdoppelt die Wartezeit und findet nichts Zusätzliches; der Deploy hängt ohnehin an CI. Eine Auswahl per Import hilft nicht: was eine Änderung an Partial oder CSS trifft, zeigt kein Import. Unterschied zur einzelnen Sonderprüfung: die meisten Chromium-App-Specs laufen gegen das Bündel statt gegen die Einzeldateien.

**Release-Schnappschuss: `npm run release:verify -- <commit>`** ([scripts/release-verify.js](../scripts/release-verify.js)) fährt `test:ci` (10 App-Shards wie die CI-VM) auf einem per `git archive` entpackten Commit unter `$TMPDIR` statt auf dem Arbeitsbaum — für einen Testlauf auf einem festen Commit statt auf dem aktuellen Stand. `/release` nutzt es nicht: dort läuft `npm run test:release` vor dem Commit auf dem Arbeitsbaum, danach CI auf dem Commit. Eigene Ports über `TEST_CI_SHARD_BASE`, `E2E_PORT` und `BOOT_SMOKE_PORT`. Darum adressieren E2E-Harness-Specs den Testserver **relativ** (`page.goto('/tests/fixtures/…')`, `page.request.get('/__mock/…')`) über `baseURL`, nie mit festem `http://localhost:8765` — sonst träfe ein zweiter Lauf den Server des ersten.

| Suite | Runner | Pfad | Befehl | Charakter |
|-------|--------|------|--------|-----------|
| Unit | `node --test` | [tests/unit/](../tests/unit/) | `npm run test:unit` | Parallelisiert (concurrency 4), kein Browser; DB-Tests je File auf eigener Wegwerf-SQLite |
| Integration | `node --test` | [tests/integration/](../tests/integration/) | `npm run test:integration` | Parallelisiert (concurrency 4), Mock-AI, Content-Store gegen Test-SQLite |
| E2E | Playwright | [tests/e2e/](../tests/e2e/) | `npm run test:e2e` | Chromium gegen `tests/server.js` mit Fixture-Harness |
| Smoke | Playwright | [tests/e2e-app/](../tests/e2e-app/) | `npm run test:smoke` | Chromium gegen die **echte** App (`node server.js`, `LOCAL_DEV_MODE`); lokal zusätzlich Firefox nur für `smoke`, `focus-editor-app` und `notebook-*`. Lokal startet [scripts/smoke-parallel.js](../scripts/smoke-parallel.js) (Kern für alle Sammelläufe: [scripts/pw-groups.js](../scripts/pw-groups.js)) drei Playwright-Prozesse gleichzeitig (Chromium in zwei Shards + Firefox), je mit eigenem Server/DB via `SMOKE_SHARD`; mit Spec-Argumenten läuft Chromium ungeteilt (CI: nur Chromium, zehn Shards, gleichzeitig mit der E2E-Suite) |
| Sonderprüfung | alle obigen | Umfang je Modul aus [scripts/stable-modules.js](../scripts/stable-modules.js) | `npm run test:focus` / `test:lektorat` / `test:komplett` / `test:offline` | Jede Test-Datei eines stabilisierten Moduls über alle Schichten (Harness zusätzlich WebKit für `*.webkit.spec.js`), Browser-Gruppen gleichzeitig auf freien Ports, stempelt grünen Stand; `npm run stable:status` zeigt seither geänderte Module. Regel: [stabilisiert.md](stabilisiert.md) |

## Wann welche Suite?

**Unit:**
- Pure Funktionen, Validatoren, Renderer, Schema-Builder, Prompt-Builder.
- Single-Module-Logik, auch gegen die DB (einzelnes `db/`-Modul, Route-Handler mit Mini-Express) — dann über den Wegwerf-DB-Helper (siehe „Unit: Test-DB"). Kein Mock-AI, keine Job-Pipeline.
- Beispiele: [ai.test.js](../tests/unit/ai.test.js) (JSON-Parse-Fallback), [escape-xss.test.mjs](../tests/unit/escape-xss.test.mjs), [validate.test.js](../tests/unit/validate.test.js), [palette-fuzzy.test.mjs](../tests/unit/palette-fuzzy.test.mjs).

**Integration:**
- Komplette Job-Pipelines gegen Mock-Provider.
- DB-Interaktion (Migrations, Reads, Writes) mit echtem SQLite-File (in temp-Dir).
- Cross-Job-Regressionen.
- Beispiele: [komplett.test.js](../tests/integration/komplett.test.js), [review.test.js](../tests/integration/review.test.js).

**E2E:**
- DOM-Logik des Editors (Fokus-Modus, Selection, Pointer-Schonfrist, Cleanup).
- Lektorat-Flow mit Mock-Server.
- PDF-Export-Profile-CRUD inkl. Cover-Upload.
- Paste-Artefakt-Stripping (`cleanContentArtefacts`).

**Smoke ([smoke.spec.js](../tests/e2e-app/smoke.spec.js)):**
- Brüche, die nur über dem **kompletten** Template-Baum auftauchen: kaputte `$app`-Verdrahtung, fehlende Methode/`t()`-Key in einem Template, falsch gemountete Sub-Komponente.
- Boot der echten SPA + Öffnen jeder Hauptkarte + aller drei Editoren ohne Browser-Fehler.
- Reine „rendert ohne Crash"-Absicherung — gezielte Verhaltens-Assertions gehören nicht in diese Datei.

**App-Verhaltens-Specs (übrige Dateien in [tests/e2e-app/](../tests/e2e-app/)):**
- Verhalten, dessen geprüfte Eigenschaft von der **echten Shell** abhängt und die ein Fixture-Harness deshalb nicht sehen kann: CSS-Höhenkette, Overlay-/Anker-Geometrie, echter Alpine-Baum, echtes Backend.
- **Entscheidungsregel:** Hängt die Assertion an vollständigem CSS oder am kompletten Template-/Store-/Backend-Zusammenspiel? → hierher. Ist sie reine DOM-/Modul-Logik? → E2E-Harness (schneller, isolierter).
- Leitfall [focus-editor-app.spec.js](../tests/e2e-app/focus-editor-app.spec.js): die Schreiblinien-Geometrie des Focus-Editors leitet sich aus `--focus-anchor`/`--focus-vh`/`--focus-box-h`/`--focus-box-top` gegen die gemessene Box ab. [focus-harness.html](../tests/fixtures/focus-harness.html) lädt bewusst nur Minimal-CSS — die 52 Harness-Tests können vollständig grün bleiben, während im echten Editor die Zeile abdriftet. Genau dieser Fall ist eingetreten.
- Weitere: [book-editor.spec.js](../tests/e2e-app/book-editor.spec.js), [motiv.spec.js](../tests/e2e-app/motiv.spec.js), [offline-outbox.spec.js](../tests/e2e-app/offline-outbox.spec.js), [radio-reactivity.spec.js](../tests/e2e-app/radio-reactivity.spec.js), [plot-dnd.spec.js](../tests/e2e-app/plot-dnd.spec.js).
- Boot-/Buchauswahl-Sequenz nicht kopieren: SSoT in [tests/e2e-app/_helpers/app.js](../tests/e2e-app/_helpers/app.js).
- Console-Guard wie im E2E: Specs importieren `test`/`expect` aus [tests/e2e/_helpers/fixtures.js](../tests/e2e/_helpers/fixtures.js) (Auto-Fixture, siehe „Console-Fehler-Guard"), **keine** eigenen `page.on('pageerror'|'console')`-Sammler. Nur Specs, die an gezielten Checkpoints prüfen (z.B. [smoke.spec.js](../tests/e2e-app/smoke.spec.js) pro Karte), hängen `attachConsoleGuard` selbst an und bleiben beim direkten `@playwright/test`-Import — sonst liefe der Guard doppelt.
- **Pflicht bei neuem Geometrie-/Layout-Test: einmal mutationsprüfen.** Das geprüfte Verhalten absichtlich brechen (Funktion no-op, CSS-Property killen), Suite laufen lassen, rot sehen, zurückrollen. Ein Test, der nie rot war, ist keine Absicherung — die erste Fassung des Tipp-Recenter-Tests blieb mit komplett abgeschaltetem `runTypewriter` grün, weil sie nur `scrollTop != 0` prüfte (der native Caret-Scroll des Browsers erfüllt das auch).

## Unit-Test-Konventionen

Endung: `.test.js` (CJS) oder `.test.mjs` (ESM, fuer Frontend-Module die `import` nutzen).

```js
const test = require('node:test');
const assert = require('node:assert/strict');

test('parseJSON repairs unescaped quotes', () => {
  const out = parseJSON('{"foo": "He said "hi""}');
  assert.equal(out.foo, 'He said "hi"');
});
```

Frontend-Module (Alpine, ESM): `.mjs` + `import`. Beispiel: [hash-router.test.mjs](../tests/unit/hash-router.test.mjs) baut DOM-Stub via `globalThis.document = …`.

## Unit: Test-DB

Unit-Tests, die ein DB-Modul laden, holen ihre Wegwerf-SQLite **ausschliesslich** über [tests/unit/_helpers/tmp-db.js](../tests/unit/_helpers/tmp-db.js) — auf Modul-Ebene, vor dem ersten `require` von `db/…`:

```js
const { useTmpDb } = require('./_helpers/tmp-db');   // ESM: import { useTmpDb } from './_helpers/tmp-db.js';
const tmpDb = useTmpDb('sources-db');
```

Der Helper setzt `DB_PATH` auf eine eindeutige Datei (bevorzugt `/dev/shm`, Override `TEST_TMPDIR`) und registriert einen `after()`-Hook, der die Connection schliesst und Datei + `-wal`/`-shm`/`-journal` löscht (zusätzlich ein `exit`-Handler als Netz). **Kein** eigenes `process.env.DB_PATH = path.join('/tmp', …)` — ohne Aufräumen bleibt pro Lauf und File eine DB samt WAL in `/tmp` liegen. Braucht ein Test pro Test eine frische, migrierte DB (Settings-Caches neu, Modul-Cache von `db/`+`lib/` geleert), nimmt er `freshTmpDb(label, { purge })` aus demselben Helper — `teardown()` schliesst die Connection und löscht das Verzeichnis. Schema-/Constraint-/Migrations-Tests ohne Modul-Graph nehmen `memoryDbFromSquashed()` (In-Memory, gesquashtes Produktionsschema) statt handgeschriebener `CREATE TABLE`.

Ein Test ohne Helper landet ohne `DB_PATH` auf einer eigenen Wegwerf-DB je Prozess ([db/connection.js](../db/connection.js)). Ist `DB_PATH` gesetzt (CI: eine Datei auf `/dev/shm` für den ganzen Lauf), teilen sich alle Worker diese Datei. Darum legt [scripts/test-db-setup.js](../scripts/test-db-setup.js) sie vor `test:unit` und `test:integration` einmal an und migriert sie: die Worker starten auf einer fertigen DB, statt gleichzeitig Journal-Modus und Schema einer leeren Datei aufzusetzen. Der Schema-Squash in [db/migrations.js](../db/migrations.js) läuft zusätzlich unter dem Migrations-Lock (gegated: [migration-lock.test.mjs](../tests/unit/migration-lock.test.mjs)).

## Integration: Mock-AI

[tests/integration/_helpers/mock-ai.js](../tests/integration/_helpers/mock-ai.js) stubt `lib/ai.callAI` via `require.cache`. **Pflicht: vor allen Modulen laden, die `lib/ai` requiren** (also vor `routes/jobs/...`).

```js
const mockAi = require('./_helpers/mock-ai');
mockAi.register({
  match: ({ system }) => system.includes('SYSTEM_REVIEW'),
  reply: { gesamtnote: 7, beanstandungen: [] },
});

// Erst danach:
const reviewModule = require('../../routes/jobs/review');
```

Handler-API:
- `match: ({ prompt, system, schema }) => bool` — first-match wins.
- `reply: object | string | function | { __raw: {...} }` — Object → JSON, `__raw` reicht volle `callAI`-Response durch (fuer truncated etc).

## Integration: Test-DB

[tests/integration/_helpers/setup.js](../tests/integration/_helpers/setup.js) hebt eine frische SQLite-Test-DB hoch (Migrations laufen einmal pro Suite). Content-Store-Facade liest und schreibt direkt darauf.

## E2E

`tests/server.js` startet einen Mini-Server auf einem reservierten Port (`E2E_PORT`, CI: 8765) und serviert `tests/fixtures/*-harness.html`. Playwright lädt Harness, importiert das echte Modul (z.B. `editor/focus.js`) und bindet es an Test-Harness-Objekt — kein Storage-Backend, kein KI-Server.

`fullyParallel: false` (sequenziell), `retries: CI ? 2 : 0`, Timeout 60 s.

Harness-Fixtures müssen die **gleichen `<link rel=stylesheet>`-Tags in derselben Reihenfolge** wie [public/index.html](../public/index.html) haben, sonst weicht Cascade-Order ab und Layout-Tests sind unzuverlaessig. Neuer CSS-File → in beide Files.

### Console-Fehler-Guard

Specs importieren `test`/`expect` aus [tests/e2e/_helpers/fixtures.js](../tests/e2e/_helpers/fixtures.js) statt direkt aus `@playwright/test`. Eine Auto-Fixture (`consoleGuard`) hängt [tests/e2e/_helpers/console-guard.js](../tests/e2e/_helpers/console-guard.js) an die Page: gesammelt werden `pageerror`, `console.error` und Alpine-Warnungen (`Alpine Expression Error`/`Alpine Warn`). Nach dem Test (sofern er nicht ohnehin scheitert) wird `assertClean()` gerufen — jeder unbehandelte Fehler macht den Test rot.

- **Negativ-Test**, der einen Fehler absichtlich provoziert (z.B. erzwungener Save-Fail, fehlender Scroll-Container): `consoleGuard.skip()` am Test-Anfang.
- **Bekannte, erwartete Meldung** erlauben: `consoleGuard.ignore(/Regex/)`. Default-Allowlist deckt Netzwerk-Rauschen (fehlende Mock-Route, 401/403/404, ResizeObserver-Loop) ab.
- **Harness-Datenlücke** statt Bug: tritt der Fehler nur auf, weil der Harness dünnere Mock-Daten/Root mountet als Produktion (fehlende Methode, unvollständige Config), den **Harness** produktionsnah machen — nicht ignorieren. Beispiel: pdf-Mock-Profile liefert `defaultConfig()` aus [lib/pdf-export-defaults.js](../lib/pdf-export-defaults.js).

## Smoke (echte App)

[playwright.app.config.js](../playwright.app.config.js) bootet `node server.js` mit `LOCAL_DEV_MODE=true` (OAuth gebypasst → Dev-Admin-Session aus [server.js](../server.js); [lib/dev-seed.js](../lib/dev-seed.js) seedet ein Kafka-Buch) auf einer Wegwerf-DB (`DB_PATH=tests/.tmp/smoke-s<N>.db` bzw. `smoke-firefox-s<N>.db`, vor jedem Lauf gelöscht → frischer Seed; Port `8766 + 2·SMOKE_SHARD` (Chromium) bzw. `+1` (Firefox); die Nummer reserviert der Lauf selbst; eigenes `SESSION_SECRET`). KI-Keys sind nicht nötig — der Smoke triggert keine Jobs.

**Orphan-Watchdog gegen liegengebliebene Test-Server:** Die `webServer`-Kommandos in [playwright.app.config.js](../playwright.app.config.js) und [playwright.config.js](../playwright.config.js) starten den Server per `exec env SW_PARENT_WATCHDOG=1 … node …`: `exec` ersetzt die `/bin/sh`-Hülle durch den Serverprozess, sodass keine Zwischenschale den Starter-Tod überlebt. Über [lib/shutdown.js](../lib/shutdown.js) installiert [lib/parent-watchdog.js](../lib/parent-watchdog.js) beim Start einen Watchdog: Stirbt der Starter ohne Cleanup (z.B. `SIGKILL` durch den OOM-Killer — dann laufen keinerlei Signal-Handler mehr), beendet sich der Server binnen `SW_PARENT_WATCHDOG_INTERVAL_MS` (Default 5 s) selbst samt HTTP-Listener und DB, ohne Job-Drain (der Starter ist tot; ein neuer Lauf braucht Port und DB-Datei sofort). Erkannt wird das an geändertem `process.ppid` (Reparenting an PID 1 oder Subreaper) oder einem toten `SW_PARENT_PID`. **Aktivierung:** automatisch bei `LOCAL_DEV_MODE=true` (ausser `NODE_ENV=production`) oder wenn `SW_PARENT_PID` gesetzt ist; explizit steuerbar per `SW_PARENT_WATCHDOG=1` bzw. `0`. **Immer aus** bei `INVOCATION_ID` (systemd-Unit), `PPID <= 1` und — ausser bei explizitem `SW_PARENT_WATCHDOG=1` — unter `NODE_ENV=production`. **Manuell im Hintergrund gestartete `server.js`-Prozesse für Ad-hoc-Tests oder Repro-Skripte immer direkt (ohne `sh`-Kette bzw. mit `exec`) und mit `SW_PARENT_WATCHDOG=1` starten**, damit sie ihren Starter nicht überleben. Gates: [tests/unit/parent-watchdog.test.mjs](../tests/unit/parent-watchdog.test.mjs) (inkl. echtem `SIGKILL`-Repro), [tests/unit/playwright-webserver-cleanup.test.mjs](../tests/unit/playwright-webserver-cleanup.test.mjs).

[tests/e2e-app/smoke.spec.js](../tests/e2e-app/smoke.spec.js) wählt das Seed-Buch via Hash-Deeplink, zieht die Toggle-Namen aus `EXCLUSIVE_CARDS` ([feature-registry.js](../public/js/cards/feature-registry.js), kein Drift) und öffnet jede Karte + alle drei Editoren, jeweils mit Console-Guard-Prüfung. **Warum:** Alpine wirft Expression-Fehler asynchron (`setTimeout(() => { throw })`) und loggt sie nur — Unit/Integration sehen davon nichts, Harnesses nur ihre eine Karte. Erst der komplette Template-Baum im echten Browser fängt sie. Neue Karte ⇒ automatisch im Smoke.

### Bündel- und Einzeldatei-Satz

`npm run test:ci` und CI fahren die App-Specs in zwei Sätzen ([scripts/app-spec-sets.js](../scripts/app-spec-sets.js)):

- **Bündel** (Regelfall): gegen das frisch gebaute Prod-Bündel. **Why:** ein Boot braucht damit eine Handvoll statt ~1000 Modul-Requests und die halbe CPU, und getestet wird die Fassung, die Prod ausliefert.
- **Einzeldateien:** jede Spec, die selbst `import('/js/…')` ruft (automatisch erkannt) oder den Kommentar-Marker `@einzeldateien` trägt. **Why:** neben dem Bündel bekäme sie eine zweite Modul-Instanz mit eigenem Zustand und prüfte ins Leere.

**Verteilung:** nach gemessener Zeit statt nach Testzahl ([scripts/app-spec-times.js](../scripts/app-spec-times.js), Zeiten in `app-spec-times.json`), auch die Zahl der Shards je Satz. **Why:** der langsamste Shard bestimmt die Dauer. Laufen die Shards in der CI-Zusammenfassung um mehr als zwei Minuten auseinander: `node scripts/app-spec-times.js <run-id>` mit einem grünen Lauf. Mehr Shards machen den Lauf nicht schneller, wenn die VM voll ist; Messwerte stehen in [deploy.yml](../.github/workflows/deploy.yml).

`smoke.spec.js` läuft in beiden. Einzelne Specs und `npm run test:smoke` laufen gegen die Einzeldateien; eine Spec gegen das Bündel: `node scripts/build-bundle.js --out tests/.tmp/bundle`, dann `BUNDLE_DIR=tests/.tmp/bundle SMOKE_ENGINES=chromium npx playwright test --config=playwright.app.config.js <spec>`.

Testdaten legt eine Spec darum über `const contentRepo = await window.__testContentRepo()` an ([_helpers/app.js](../tests/e2e-app/_helpers/app.js)), nicht über einen eigenen `import('/js/repo/content.js')`: der Start kostet gegen das Bündel weniger als die Hälfte.

### Eine App je Spec-Datei

Ein App-Start kostet 1 s (Bündel) bis 2,4 s (Einzeldateien), knapp die Hälfte der App-Spec-Zeit. Eine Datei mit mehreren Tests importiert `test`/`expect` darum aus [_helpers/warm-app.js](../tests/e2e-app/_helpers/warm-app.js) statt aus `e2e/_helpers/fixtures`: der erste Test startet die App, vor jedem weiteren wird sie zurückgesetzt (Routen, Viewport, `localStorage`, überschriebene Root-Methoden, `shell`-/`config`-Store, Karten, Edit-Modus, Baum), und `bootApp` navigiert dann nicht. Der Console-Guard ist enthalten.

- **Nur innerhalb einer Datei:** über Dateigrenzen hinweg geteilt, hinge ein Test an Listenern und Buchständen fremder Specs. Einzelne Fälle ohne eigene Datei gehören darum in eine bestehende Spec des Themas oder als `describe` in `<bereich>-einzelfaelle.spec.js`.
- **Edit-Modus:** wer tippt, verwirft danach (`afterEach` mit `discardEdit` aus [_helpers/notebook.js](../tests/e2e-app/_helpers/notebook.js)); ein liegengebliebener Entwurf öffnet sonst im nächsten Test den Konfliktdialog.
- **Nicht zurückgesetzt:** Zustand einer Karten-Komponente (z.B. ein offenes Panel), eigene `window`-Listener und Globals, Serverdaten. Ein Test stellt seinen Ausgangsstand selbst her, statt einen Umschalter blind zu klicken.
- **Echter Start nötig** (`addInitScript`, eigenes `goto`, Kaltstart): `test.use({ freshApp: true })` im `describe`.
- **Nicht** für Specs der stabilisierten Module und nicht, wenn der Start der Testgegenstand ist.
- **Gate:** [app-spec-cost.test.mjs](../tests/unit/app-spec-cost.test.mjs) verlangt die geteilte App ab 3 Tests je Datei. Geht es nicht, steht der Grund als Kommentar in der Spec: `// @eigener-start: <Grund>`. Braucht nur ein einzelner Test eine unberührte Karte, bekommt er `freshApp` statt die ganze Datei.
- **Testzeit:** `npm run test:ci` und CI schreiben am Ende die Summe der App-Specs und die zehn teuersten Dateien und warnen über der Obergrenze (`APP_TIME_BUDGET_MIN` in [test-ci.js](../scripts/test-ci.js)), ohne rot zu werden ([pw-times.js](../scripts/pw-times.js)).
- Rot nur im Verbund? `WARM_APP=0` startet die App vor jedem Test. Nach einem roten Test beginnt Playwright ohnehin mit einer frischen App.

Alle Specs eines Shards teilen eine DB, auch über Retries: eigene Testdaten darum **auch nach einem Fehlschlag** abräumen (`afterEach`/`finally`, im Organizer `cleanupSeedsAfterEach`). Sonst macht ein einzelner Aussetzer spätere Specs in jedem Retry rot.

## Häufige Fallen

- **Playwright fehlt Chromium**: `npx playwright install chromium`.
- **Mock-AI nach echtem `lib/ai`-Require geladen**: stubt nicht. Mock-AI muss als allerstes oben in der Test-Datei geladen werden.
- **`node --test` ohne `--test-concurrency` ist NICHT sequenziell**: der Default ist `os.availableParallelism() - 1` — auf einem 24-Kern-Host also 23 gleichzeitige Test-Prozesse. Unit **und** Integration setzen das Flag darum explizit: `TEST_CONCURRENCY`, Default `4` (lokal teilen sich mehrere Sitzungen den Gast); CI setzt es nach Kernzahl hoeher ([deploy.yml](../.github/workflows/deploy.yml), Schritt «Parallelitaet nach Kernzahl»). Jedes Test-File bekommt seine eigene Wegwerf-DB (`bootstrap()`), es gibt also keinen DB-Lock zwischen Files; die Begrenzung schützt vor I/O-/CPU-Ueberbuchung auf dem CI-Runner. Bei Race-Conditions in einem File-Set: `node --test --test-concurrency=1 "tests/integration/*.test.js"`.
- **Lauf «haengt» mit `[pw-slot] … warte` bzw. `[test:unit] … warte`**: mehrere Sitzungen (auch dot-controlling) teilen den Gast. Playwright-Laeufe nehmen per `globalSetup` einen von `PW_SLOTS` (Default 3) maschinenweiten Plaetzen ([scripts/pw-slot.js](../scripts/pw-slot.js)); `test:smoke`/`test:ci` belegen einen Platz fuer alle ihre Gruppen. `test:unit` laeuft je Checkout nur einmal gleichzeitig ([scripts/test-unit.sh](../scripts/test-unit.sh)), ein zweiter Aufruf wartet. Ohne Deckel: `PW_SLOTS=0`. **Why:** sieben gleichzeitige Laeufe trieben die Box auf Load 60 bei 16 Kernen und 13 GB Swap — jeder Lauf war langsamer, als haette er gewartet.
- **`waitForJob`-Timeout obwohl der Job korrekt laeuft**: das Budget in [_helpers/setup.js](../tests/integration/_helpers/setup.js) zaehlt Event-Loop-Zeit, nicht Wandzeit — Ticks > 200 ms gelten als Stall und werden abgezogen (siehe Kommentar dort). Meldet die Fehlermeldung viel Wandzeit + Stall, ist der Runner ueberbucht oder ein synchroner Cold-Require blockiert die Loop; Warm-up dann in `bootstrap()` (before-Hook) ziehen, nicht das Budget hochdrehen. Meldet sie kaum Stall, haengt der Job wirklich.
- **SHELL_CACHE nicht gebumpt**: E2E lädt Harness aus `public/` — falls du JS/CSS während eines Test-Runs änderst, hartes Reload nötig oder `SHELL_CACHE` bumpen ([public/sw.js](../public/sw.js)).
- **Tests anpassen statt Bug fixen**: bei UI-Änderungen am Editor/Fokus-Modus/Lektorat-Flow `npm test` laufen lassen. Schlägt etwas fehl, Ursache klären — nicht den Test entschärfen.

- **Volle Unit-Suite von Hand gestartet**: das macht der Stop-Hook einmal je Turn-Ende, mit Timeout auf die ganze Prozessgruppe. Parallele Volläufe mehrerer Sitzungen plus ein Ausreisser mit ~20 GB haben den Gast in OOM-Kills getrieben; die Heap-Grenze in `test:unit` (`--max-old-space-size=4096`) lässt einen solchen Test selbst scheitern.

## Coverage-Schwerpunkte

Die folgenden Bereiche haben die kritischsten Tests; bei Aenderungen dort vor Commit:

- JSON-Fallback-Kette ([ai.test.js](../tests/unit/ai.test.js))
- Stale-Write-Schutz ([job-result-staleness.test.mjs](../tests/unit/job-result-staleness.test.mjs))
- Page-Stats-Normalisierung ([page-stats-normalization.test.mjs](../tests/unit/page-stats-normalization.test.mjs))
- Card-Exklusivitaet ([card-exclusivity.test.mjs](../tests/unit/card-exclusivity.test.mjs))
- Hash-Router ([hash-router.test.mjs](../tests/unit/hash-router.test.mjs))
- XSS-Escape-Invariante ([escape-xss.test.mjs](../tests/unit/escape-xss.test.mjs))
- Komplettanalyse-Pipeline ([komplett.test.js](../tests/integration/komplett.test.js), [kontinuitaet.test.js](../tests/integration/kontinuitaet.test.js)) + Pure-Helper ([figuren-merge.test.js](../tests/unit/figuren-merge.test.js), [komplett-remap.test.js](../tests/unit/komplett-remap.test.js), [figuren-beziehungen-merge.test.js](../tests/unit/figuren-beziehungen-merge.test.js), [figuren-backfill.test.js](../tests/unit/figuren-backfill.test.js)) — Feature-Doku [docs/komplett.md](komplett.md)
- PDF-Export ([pdf-export-defaults.test.js](../tests/unit/pdf-export-defaults.test.js), [pdf-render.test.mjs](../tests/unit/pdf-render.test.mjs), [pdf-export.spec.js](../tests/e2e/pdf-export.spec.js))
- Fokus-Editor ([focus-editor.spec.js](../tests/e2e/focus-editor.spec.js))

## Server-Blockaden messen

`npm run perf:server` ([scripts/perf-server.js](../scripts/perf-server.js)) misst, wie lange eine Aktion die übrigen User anhält (Regel: [lib/CLAUDE.md](../lib/CLAUDE.md#server-nie-blockieren)). Es startet die App auf einer Kopie der lokalen DB, löst die schweren Aktionen ohne KI einzeln aus und zeigt je Aktion die längste Wartezeit eines parallelen `GET /ping`; `✗` = über 50 ms. Werkzeug von Hand, nicht Teil von `npm test` oder CI. **Why:** eine 50-ms-Grenze an einem ganzen Buch schwankt auf einer geteilten Maschine zu stark für ein Gate.

- **Wann:** nach Änderungen an Schleifen über ein ganzes Buch und vor grösseren Releases. Eine gefundene Blockade bekommt einen eigenen Unit-Test an der verursachenden Funktion.
- **Bücher:** ohne Angabe das mit den meisten Abschnitten und das mit dem längsten Abschnitt; sonst `-- --books 7,10`. Einzelne Aktionen: `-- --only sync,suche` (`oeffnen`, `sync`, `suche`, `wortschatz`, `speichern`, `export`). `--log` behält das Server-Log.
- **Lesen:** zuerst die Zeile «(Leerlauf)» und die Last-Warnung. Läuft daneben eine Suite, sind alle Werte überhöht. Vorher und nachher auf derselben Maschine vergleichen, je zwei Läufe.
- **Daten:** das Original wird nur gelesen. In der Kopie fehlen Zugangsdaten und Dienste, und der Server erreicht nur Loopback ([no-network.js](../scripts/perf-server/no-network.js)); sie wird am Ende gelöscht. Ausgegeben werden nur IDs und Zahlen.

## Claude-Code-Hooks

Prüfungen während der Arbeit, verdrahtet in [.claude/settings.json](../.claude/settings.json):

- **Vor jedem Bash-Aufruf** ([folder-rules.js](../scripts/hooks/folder-rules.js)): liefert die `CLAUDE.md` der Ordner nach, deren Dateien der Befehl nennt, je Sitzung und Subagent einmal, nach einer Kompaktierung erneut. **Why:** Claude Code lädt verschachtelte `CLAUDE.md` nur bei Read/Edit, gearbeitet wird hier fast nur per Bash. Claude Code kappt die Meldung bei 10 000 Zeichen: eine Regeldatei bis rund 9400 Zeichen kommt ganz an, eine grössere nur als Übersicht (Überschriften und fette Regelanfänge) — die wichtigste Aussage gehört darum in den fetten Anfang.
- **Nach jeder Datei-Änderung** ([post-edit-checks.js](../scripts/hooks/post-edit-checks.js), Edit/Write **und** Bash, auch bei fehlgeschlagenem Aufruf): Syntax, `sw-manifest`, i18n-Parität, LOC-Caps, Drift-Erinnerungen, Style-/SQL-Regeln. Welche Dateien ein Bash-Aufruf geschrieben hat, bestimmt [_touched.js](../scripts/hooks/_touched.js) über `git status` + mtime. Warnt nur. Neue Prüfung: Modul mit `checkFile(rel)` in `scripts/hooks/`, Aufruf in `collect`. Meldungen gehören in `additionalContext` — blosses stdout eines PostToolUse-Hooks erreicht den Agenten nicht.
- **Am Turn-Ende** ([stop-run-unit-tests.js](../scripts/hooks/stop-run-unit-tests.js)): `sw-manifest` regenerieren, dann auf einer Kopie Unit-Suite und (bei geändertem JS) Import-Gate gleichzeitig.
  - **Wem gehört das Rot?** [post-edit-checks.js](../scripts/hooks/post-edit-checks.js) protokolliert je Sitzung, welche Dateien sie schreibt ([_session-ledger.js](../scripts/hooks/_session-ledger.js)). Neu rote Tests laufen noch einmal auf dem letzten geprüften Stand plus nur den Änderungen je einer Sitzung ([_attribution.js](../scripts/hooks/_attribution.js)). Eigenes Rot blockt, bis es behoben ist. Fremdes wird dem User einmal gemeldet und blockt die andere Sitzung an deren Turn-Ende. Bricht erst das Zusammenspiel, blockt es beide. Was niemand gemeldet hat (Hintergrund-Befehle, Editor), zählt als eigen. Ein Aufruf, der nichts schreiben konnte ([_bash-writes.js](../scripts/hooks/_bash-writes.js): Leser, Testläufe), meldet nichts; eine Sitzung mit nur solchen Aufrufen überspringt das Turn-Ende.
  - **Kein Lauf**, wenn der Stand schon geprüft ist oder seither nur andere Sitzungen geschrieben haben. Kennung: HEAD, Inhalt aller Dateien, Node-Version, installierte Pakete ([_checked-tree.js](../scripts/hooks/_checked-tree.js)); ignorierte Dateien wie `.env` zählen nicht. `tests/.tmp/stop-gate.json` löschen erzwingt einen vollen Lauf.
  - **Läuft die Suite gerade für eine andere Sitzung**, fährt der Hook nur die von den eigenen Dateien betroffenen Tests.
  - **Still heisst darum: eigene Änderungen grün**, nicht: der ganze Baum ist grün. Für den ganzen Baum `npm run test:ci` oder CI.

**In den Prüf-Agenten** ([review-readonly-guard.js](../scripts/hooks/review-readonly-guard.js), Agenten `*-review`, erkannt am `agent_type` der Hook-Eingabe): blockt andere Rechner, schreibendes Git, `pkill`, Testsuiten und Schreiben in den Checkout. **Why:** die Agenten brauchen Bash zum Suchen und Nachstellen, und Bash hebt die Beschränkung auf Read sonst auf. Keine Sandbox: was ein Skript selbst schreibt, sieht der Hook nicht.

**Betroffene Tests: `npm run test:affected`** ([scripts/affected-tests.js](../scripts/affected-tests.js)) folgt den Importen zwei Ebenen rückwärts, nimmt Tests dazu, die eine Datei per Pfad nennen, und fährt Unit + Integration; Browser-Specs werden nur aufgelistet. Ohne Argument gelten alle geänderten Dateien des Arbeitsbaums, also auch die paralleler Sitzungen — darum die eigenen Dateien angeben. Ordner-Scans (Drift-, Single-Place-Gates) findet es nicht, die deckt das Turn-Ende ab.

**Hook-Pfade immer über `$CLAUDE_PROJECT_DIR`** (`node "$CLAUDE_PROJECT_DIR/scripts/hooks/<name>.js"`). **Why:** Hooks starten im aktuellen Verzeichnis der Sitzung; einen relativen Pfad findet Node nach einem `cd` nicht, und Claude Code wertet das als nicht blockierend — Sperre und Test-Gate fehlen dann, ohne dass es jemand merkt.

Gegated: [post-edit-checks.test.mjs](../tests/unit/post-edit-checks.test.mjs), [folder-rules.test.mjs](../tests/unit/folder-rules.test.mjs), [main-only-guard.test.mjs](../tests/unit/main-only-guard.test.mjs), [review-readonly-guard.test.mjs](../tests/unit/review-readonly-guard.test.mjs), [stop-gate-sessions.test.mjs](../tests/unit/stop-gate-sessions.test.mjs), [test-isolation.test.mjs](../tests/unit/test-isolation.test.mjs).

## Import-Gate und Test-Inventar

**Import-Gate** ([scripts/check-imports.js](../scripts/check-imports.js), eigener CI-Step neben den grep-Guards): fährt `tsc` über [public/js/tsconfig.check.json](../public/js/tsconfig.check.json) (Browser-ESM) und [tsconfig.check.json](../tsconfig.check.json) (`server.js`, `logger.js`, `lib/` inkl. `*.mjs`, `db/`, `routes/`) und wertet **nur** `TS2304`/`TS2552` („Cannot find name" — Symbole, die ein Modul benutzt, aber nicht importiert), `TS2305`/`TS2724`/`TS2459`/`TS2460`/`TS2613`/`TS2614` (`import { x }` bzw. destrukturiertes `require` auf einen fehlenden Export, auch wenn das Symbol in der Datei noch steht), `TS2339` auf einem Modul-Namespace (`typeof import(…)` — `mod.x` ohne diesen Export) oder auf `Promise<…>` (vergessenes `await`, liefert still `undefined`), doppelte Namen (`TS2300`/`TS2323`/`TS2393`/`TS2451` — im Objekt-Literal gewinnt still die letzte Methode), Zuweisung an `const` (`TS2588`) und Zugriff vor der Deklaration (`TS2448`) aus. Ein Syntaxfehler lässt `tsc` den ganzen Bereich überspringen und macht das Gate darum rot. Beide Bereiche laufen gleichzeitig, lokal inkrementell (Zwischenstand in `node_modules/.cache/check-imports`), in CI immer vollständig. **Why:** genau die Fehler, die ein Modul-Split produziert (Symbol wandert in eine neue Datei, Import bleibt zurück; Facade vergisst den Re-Export); der `node --check`-Syntax-Check sieht ihn nicht (die Datei ist syntaktisch gültig) und im Browser feuert er erst, wenn der betroffene Codepfad wirklich betreten wird — bei seltenen Pfaden also erst aus dem Prod-Error-Tracker. Kein Typecheck: alle übrigen tsc-Diagnosen verwirft der Runner. Echte Browser-Globals stehen in [public/js/\_globals.d.ts](../public/js/_globals.d.ts); dort **nur** ergänzen, was wirklich per `<script>`/`lazy-libs.js` im `window` landet. JSDoc-Typnamen des Servers gehören nach [_globals-server.d.ts](../_globals-server.d.ts); ein fehlender Import ist **kein** Global und gehört in keine der beiden Dateien. Die beiden `jsconfig.json` **nicht** auf `checkJs: true` umstellen.

**Unit** (`tests/unit/*.test.{js,mjs}`, `node --test`) — decken ab:
- JSON-Fallback-Kette ([ai.test.js](../tests/unit/ai.test.js)), Stil-/Figuren-Metriken ([page-index.test.js](../tests/unit/page-index.test.js)), Prompts-Build ([prompts.test.mjs](../tests/unit/prompts.test.mjs)), XSS-Escape-Invariante ([escape-xss.test.mjs](../tests/unit/escape-xss.test.mjs)), Request-Validierung ([validate.test.js](../tests/unit/validate.test.js)), Job-Reconnect-Events ([job-reconnect.test.mjs](../tests/unit/job-reconnect.test.mjs)), Hash-Router ([hash-router.test.mjs](../tests/unit/hash-router.test.mjs)), Card-Exklusivität ([card-exclusivity.test.mjs](../tests/unit/card-exclusivity.test.mjs)), Editor-Focus-Granularität ([editor-focus.test.mjs](../tests/unit/editor-focus.test.mjs), [focus-granularity.test.mjs](../tests/unit/focus-granularity.test.mjs)), Szenen-Filter ([szenen-filter.test.mjs](../tests/unit/szenen-filter.test.mjs)), Ideen-Prompt + Schema ([ideen-prompt.test.mjs](../tests/unit/ideen-prompt.test.mjs), [ideen-schema.test.js](../tests/unit/ideen-schema.test.js)), Shared-Jobs-Helper ([shared-jobs.test.js](../tests/unit/shared-jobs.test.js)), HTML-Cleaner ([html-clean.test.js](../tests/unit/html-clean.test.js)), Page-Stats-Normalisierung ([page-stats-normalization.test.mjs](../tests/unit/page-stats-normalization.test.mjs)), Stale-Write-Schutz ([job-result-staleness.test.mjs](../tests/unit/job-result-staleness.test.mjs)), Lektorat-Apply-Skip-Gründe ([lektorat-apply-guard.test.mjs](../tests/unit/lektorat-apply-guard.test.mjs)), PDF-Export ([pdf-export-db.test.js](../tests/unit/pdf-export-db.test.js), [pdf-export-defaults.test.js](../tests/unit/pdf-export-defaults.test.js), [pdf-html-walker.test.mjs](../tests/unit/pdf-html-walker.test.mjs), [pdf-render.test.mjs](../tests/unit/pdf-render.test.mjs)), Palette-Fuzzy ([palette-fuzzy.test.mjs](../tests/unit/palette-fuzzy.test.mjs)), Streak-Heatmap ([streak-heatmap.test.mjs](../tests/unit/streak-heatmap.test.mjs)), Local-Date ([local-date.test.mjs](../tests/unit/local-date.test.mjs), [local-date-server.test.js](../tests/unit/local-date-server.test.js)), Book-Overview-Load ([book-overview-load.test.mjs](../tests/unit/book-overview-load.test.mjs)), Buchorganizer-Kern ([book-organizer.test.mjs](../tests/unit/book-organizer.test.mjs): Snapshot-Rebuild aus `nav.tree`, Depth-First-Mirror-Ordnung, Struktur-Helper, Kapitel-Längenverteilung).

**Integration** (`tests/integration/*.test.js`, `node --test --test-concurrency=${TEST_CONCURRENCY:-4}`, Mock-AI, eigene Wegwerf-DB pro File):
- [tests/integration/komplett.test.js](../tests/integration/komplett.test.js) – Komplettanalyse-Pipeline (Vollextraktion, Konsolidierung, Block 2).
- [tests/integration/komplett-vergleich.test.js](../tests/integration/komplett-vergleich.test.js) – vier Volllauf-Abläufe gegen den festgehaltenen Katalog ([komplett.md](komplett.md#aufbau-im-code)).
- [tests/integration/kontinuitaet.test.js](../tests/integration/kontinuitaet.test.js) – Standalone-Kontinuitätscheck.
- [tests/integration/review.test.js](../tests/integration/review.test.js) – Buch-Review-Job.
- [tests/integration/regression.test.js](../tests/integration/regression.test.js) – Cross-Job-Regressionen.
- Helpers in [tests/integration/_helpers/](../tests/integration/_helpers/).

**E2E** (`tests/e2e/*.spec.js`, Playwright, [playwright.config.js](../playwright.config.js)): isolierte Fixture-Harnesses (mounten je eine Karte mit Mock-Daten gegen [tests/server.js](../tests/server.js)), nicht die echte SPA. Specs importieren `test`/`expect` aus [tests/e2e/_helpers/fixtures.js](../tests/e2e/_helpers/fixtures.js) (Drop-in für `@playwright/test`) — eine Auto-Fixture hängt den Console-Fehler-Guard ([tests/e2e/_helpers/console-guard.js](../tests/e2e/_helpers/console-guard.js)) an und macht den Test rot bei unbehandelten Alpine-/Library-Fehlern. Negativ-Tests, die einen Fehler absichtlich provozieren, rufen `consoleGuard.skip()`; bekannte Meldungen via `consoleGuard.ignore(/…/)`. Specs u.a.: [focus-editor.spec.js](../tests/e2e/focus-editor.spec.js) (Fokus-Editor: Toggle, Recenter, Cleanup/Leak), [lektorat.spec.js](../tests/e2e/lektorat.spec.js) (Lektorat-Flow), [pdf-export.spec.js](../tests/e2e/pdf-export.spec.js) (PDF-Profile), [clean-content.spec.js](../tests/e2e/clean-content.spec.js) (Paste-Artefakt-Stripping), [organizer-hierarchy.spec.js](../tests/e2e/organizer-hierarchy.spec.js) (Buchorganizer 3-Level-Baum — lädt als einziges Harness das **echte** Partial inkl. `@include`-Auflösung, weil genau das Fragment-Sharing + Alias-Shadowing der Testgegenstand ist).

**Smoke** (`tests/e2e-app/*.spec.js`, Playwright, [playwright.app.config.js](../playwright.app.config.js)): bootet die **echte** App via `node server.js` mit `LOCAL_DEV_MODE=true` (OAuth gebypasst, Dev-Admin-Session + [lib/dev-seed.js](../lib/dev-seed.js)-Kafka-Buch) auf einer Wegwerf-DB (`DB_PATH=tests/.tmp/smoke-s<N>.db`, Port je Lauf reserviert). [tests/e2e-app/smoke.spec.js](../tests/e2e-app/smoke.spec.js) öffnet jede Hauptkarte (Liste aus `EXCLUSIVE_CARDS`, kein Drift) + alle drei Editoren und prüft, dass dabei kein unbehandelter Alpine-/Library-Fehler auftritt. **Warum diese Schicht:** Alpine schluckt Expression-Fehler (loggt + re-throwt async) — nur ein echter Browser über dem kompletten Template-Baum fängt sie. Neue Karte ⇒ automatisch im Smoke (registry-getrieben). Boot-/Buchauswahl-Helper sind SSoT in [tests/e2e-app/_helpers/app.js](../tests/e2e-app/_helpers/app.js), nicht pro Spec kopiert.

Dieselbe Schicht trägt ausserdem **Verhaltens**-Specs, die zwingend das echte Shell-CSS brauchen — der Smoke prüft nur „öffnet ohne Fehler", nicht „fühlt sich richtig an". Wichtigster Fall: [tests/e2e-app/focus-editor-app.spec.js](../tests/e2e-app/focus-editor-app.spec.js) (Schreiblinien-Geometrie des Focus-Editors; das Minimal-CSS-Harness kann dort vollständig grün bleiben, während der echte Editor abdriftet — siehe [stabilisiert.md](stabilisiert.md)). **Regel für neue Invarianten dieser Art:** ist die geprüfte Eigenschaft von der CSS-Höhenkette, der Overlay-Geometrie oder dem echten Template-Baum abhängig, gehört der Test hierher und nicht in ein Fixture-Harness. Und: neue Geometrie-Tests **einmal mutationsprüfen** (Verhalten absichtlich brechen → muss rot werden), sonst bleibt unklar, ob sie überhaupt etwas messen.
