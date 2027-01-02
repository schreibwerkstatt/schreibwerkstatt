---
description: Versionsnummer erhöhen + Git-Tag + GitHub-Release erstellen
argument-hint: "[patch|minor|major|x.y.z]  (Default: patch)"
disable-model-invocation: true
allowed-tools: Bash(git:*), Bash(gh:*), Bash(npm run version:sync), Bash(npm run sw:manifest), Bash(npm run squash:regen), Bash(npm run test:unit), Bash(npm run test:ci), Bash(npm run test:release), Bash(npm run stable:status), Bash(npm run ci:wait:*), Bash(npm run check:clients:*), Bash(npm run test:affected:*), Bash(node --test:*), Bash(find:*), Agent, AskUserQuestion, Read, Edit, Write
---

Du führst einen Release der App durch. SSoT der Version ist die Datei `VERSION` im Projektroot; `package.json#version` folgt via `npm run version:sync`. Zu **jeder** Version gehören Release-Notizen in `changelog/<version>.json` — die App zeigt sie den Usern unter **Hilfe → Neuigkeiten** ([changelog/README.md](../../changelog/README.md)).

Bump-Argument: `$ARGUMENTS` (leer = `patch`).

**Nie pushen, solange ein sperrender Befund offen ist — zuerst den User fragen** (Schritt 10f). **Sperrend** sind: schwere und mittlere Fehler im geänderten Code (schwer = Textverlust/falsche Daten, Rechte/Datenschutz, Absturz, kaputte Migration, Hauptfunktion defekt; mittel = falsches Verhalten einer Funktion ohne Daten- oder Rechtefolge) sowie jeder Befund aus Tests (10d) und Client-Gate (10c), der weder in diesem Lauf behoben noch am Code widerlegt ist. **Nebenbefunde** (nicht sperrend, keine Abfrage, nur im Abschlussbericht): leichte Befunde ohne Daten-/Rechtefolge und Fehler im unveränderten Altbestand, die durch diesen Diff nicht ausgelöst oder verschlimmert werden. Nur der User gibt einen offenen sperrenden Befund frei, und zwar in diesem Lauf und für genau diesen Befund; keine Antwort ist keine Freigabe.

**Ohne offene sperrende Befunde endet ein Release immer gepusht und getaggt.** Commit, `git push`, Warten auf CI, Tag und GitHub-Release gehören zum Befehl — sie sind nicht optional und werden nicht zurückgestellt. Ein Lauf, der nur `VERSION` hochzählt und den Tree liegen lässt, ist ein fehlgeschlagener Lauf. **Nachgefragt wird nur zu offenen sperrenden Befunden** (Schritte 4b und 10f) und bei unklarer Änderungslage (Schritt 9) — nicht für Nebenbefunde, nicht für die Release-Notizen und nicht für den Push. Sonst hält der Lauf nur an, wenn ein Schritt fehlschlägt; andernfalls läuft er von Schritt 1 bis zum Abschlussbericht in einem Zug durch.

## Offener Release

Ein `release: v…`-Commit, der vor `origin/main` liegt und noch in keinem `v*`-Tag steckt, ist **offen** — normalerweise nie, weil Schritt 12 in einem Befehl committet und pusht; nur dann, wenn der Push abgewiesen wurde oder ein Lauf dazwischen abgebrochen ist. Solange gehört er dem Release-Lauf, für **jede** Sitzung: kein `git push` auf `main`, kein `rebase`/`pull --rebase`, kein `reset` hinter ihn, kein `--amend` auf ihn. Durchgesetzt von [scripts/hooks/release-guard.js](../../scripts/hooks/release-guard.js) ([Test](../../tests/unit/release-guard.test.mjs)); Tags pushen bleibt frei. Der Release-Lauf selbst setzt für `git push` und `git pull --rebase` `RELEASE_LAUF=1` davor (Schritt 12); sonst darf die Sperre nur der User im Terminal übergehen.

Zwischen Push und Tag (CI läuft, Schritt 13) ist der Release **ungetaggt, aber nicht gesperrt**: andere Sitzungen dürfen committen und pushen, der Tag gilt dem Release-Commit.

## Vorprüfung

1. **Gibt es überhaupt etwas zu releasen?** Letzten Tag bestimmen (`git describe --tags --abbrev=0`), dann `git status --porcelain` und `git rev-list --count <letzterTag>..HEAD` lesen. Sind **beide leer bzw. 0** — keine Commits seit dem letzten Release (weder lokal noch schon gepusht) und keine Änderungen im Working Tree —, gibt es nichts zu releasen: **sofort abbrechen**, nichts bumpen, nichts schreiben, und knapp melden («Nichts zu releasen: HEAD = `<letzterTag>`, Tree sauber»). Kein Wartungs-Release für einen unveränderten Stand.
   Sonst: **Der gesamte Working Tree wird mit dem Release committet** — egal was drin liegt. Es darf nur kein laufender Merge/Rebase-Konflikt (ungemergte Pfade) vorliegen; falls doch: abbrechen und melden.
2. Aktuelle Version aus `VERSION` lesen. **Abgleich mit dem letzten Tag** (`git describe --tags --abbrev=0`): steht `VERSION` bereits über dem letzten Tag, hat ein früherer Lauf abgebrochen, bevor er committen/taggen konnte. Dann **nicht erneut bumpen**. Liegt der `release: v<VERSION>`-Commit schon auf `origin/main` (`git fetch origin main && git log origin/main --grep '^release: v<VERSION>' -1 --format=%H`), fehlt nur der Schluss: arbeitet eine andere Sitzung gerade daran (`ListAgents`, sie wartet auf CI), abbrechen und melden; sonst mit diesem Commit ab Schritt 13 weiterfahren. Liegt er nicht dort: diesen Stand als `<neueVersion>` übernehmen, das Code-Review samt Befunden (Schritte 4a und 4b) erledigen, fehlende Release-Notizen nachschreiben und ab Schritt 10 normal weiterfahren.
3. Neue Version berechnen:
   - `patch` → letzte Stelle +1 (1.2.3 → 1.2.4)
   - `minor` → mittlere +1, Patch auf 0 (1.2.3 → 1.3.0)
   - `major` → erste +1, Rest auf 0 (1.2.3 → 2.0.0)
   - Explizites `x.y.z` → genau dieser Wert (Semver-Format validieren).
4. Sicherstellen, dass der Tag `v<neueVersion>` noch nicht existiert (`git tag -l`). Falls doch: abbrechen und melden.

## Code-Review (vor dem Bump)

4a. Alles prüfen, was dieser Release ausliefert: die Commits seit dem letzten Tag **und** den Working Tree samt neuer Dateien. Vor dem Bump, damit ein Abbruch nichts Halbfertiges hinterlässt.
   - **Umfang auflisten:** Startzeit merken (`date +%FT%T`), dann `git diff --numstat v<letzteVersion>` plus `git ls-files --others --exclude-standard`. Reine Doku, Changelog und generierte Dateien (`public/sw-manifest.js`, `db/squashed-schema.js`) brauchen kein Review; geänderte Tests gehören ins Paket des Codes, den sie prüfen (gelockerter Assert?).
   - **Bilanz:** aus derselben Liste die Netto-Zeilen für Code, Tests und Doku. Sind Tests und Doku zusammen mehr als der Code, die **neuen** Testdateien und Docs dieses Releases gegen die Regeln in [CLAUDE.md](../../CLAUDE.md) („Tests", „Der Code ist die Doku") ansehen und Kandidaten zum Zusammenlegen oder Streichen nennen. Nichts davon ungefragt löschen, kein Release-Stopper; Bilanz und Kandidaten in den Abschlussbericht.
   - **Umfang bestimmt Anzahl und Aufteilung** (Code-Zeilen ohne Doku/Changelog/generiert; Pakete nach Funktion: Route, Job, `db/`, Karte, Partial einer Änderung zusammen):
     - **Unter etwa 400 geänderten Code-Zeilen:** die Sitzung prüft selbst, ohne Subagenten (Diff, gelöschte Guards, geänderte Verträge, Nahtstellen und Daten).
     - **Bis etwa 2500 geänderten Code-Zeilen:** **ein** Agent mit Paket = ganzer Diff, Auftrag zusätzlich die Linsen **Nahtstellen** und **Daten und Gleichzeitigkeit** mitzuprüfen.
     - **Darüber:** **zwei** Agenten, nach Funktion in zwei Pakete geteilt (jede Datei in genau einem Paket). Beide prüfen ihre Paket-Dateien; einer zusätzlich Nahtstellen und der andere zusätzlich Daten und Gleichzeitigkeit über den ganzen Diff (gezielt per Suche, ohne Volllektüre fremder Pakete).
     - Querschnitts-Linse **Nahtstellen:** entferntes/umbenanntes ohne Ersatz, geänderte Verträge (Route ↔ Aufrufer, Event ↔ Listener, Partial ↔ State, Spalte ↔ Export/Import), nur an einem Ort nachgezogene Logik. Querschnitts-Linse **Daten und Gleichzeitigkeit:** Schreibwege auf Text und Kataloge, Migrationen am Altbestand, Rechte und fremde IDs, Buch-/Kartenwechsel während eines Requests, zweiter Tab, blockierender Server.
   - **Agenten starten**, alle in einer Nachricht: `Agent` mit `subagent_type: "release-review"`, **`model: "sonnet"`**, ohne `isolation` ([release-review.md](../agents/release-review.md)). Kennt die Sitzung den Typ nicht, `general-purpose` mit `model: "sonnet"` und dem Auftrag, zuerst diese Agent-Datei zu lesen und zu befolgen. Auftrag: Tag, Dateiliste bzw. Paket, allfällige Zusatz-Linse, ein Satz zur Absicht der Änderung, **keine** eigenen Vermutungen. Während die Agenten laufen, keine Datei ändern.
   - **Abdeckung prüfen ohne neue Agenten-Wellen:** was kein Agent abgedeckt hat, liest die Sitzung im Diff selbst. Bricht ein Agent ab, übernimmt die Sitzung sein Paket selbst oder startet ihn höchstens einmal neu.
   - **Jeden Befund und jeden Verdacht selbst am Code nachprüfen** (Aufrufer im Ausschnitt lesen; Skript im Wegwerf-Ordner nur, wenn es den Fehlerfall entscheidet), bevor er zählt. Widerlegtes fällt weg. Bestätigt sich ein Fehler, eine kurze `command grep`-Suche nach demselben Muster im übrigen Diff. Nicht belegbare Vermutungen ohne konkrete Fehlerkette fallen weg; bleibt ein Verdacht mit möglicher schwerer oder mittlerer Folge offen, geht er nach 4b an den User, sonst zählt er nicht als sperrend.
   - Auf ausdrücklichen Wunsch des Users («gründliches Release-Review») darfst du stattdessen bis zu acht Pakete (Richtwert 1200 geänderte Zeilen) plus je einen eigenen Agenten für Nahtstellen und Daten/Gleichzeitigkeit starten — ebenfalls alle mit `model: "sonnet"`.
   - Konnte der Diff weder von Agenten noch von der Sitzung geprüft werden: abbrechen und melden — kein Review ist kein Grün.

4b. **Jeder bestätigte sperrende Befund wird vor dem Bump eingearbeitet oder dem User vorgelegt.** Nebenbefunde (Begriff im Kopf) weder fixen noch abfragen, sondern für den Abschlussbericht sammeln.
   - **Selbst einarbeiten**, wenn Ursache und richtiges Verhalten eindeutig sind und der Fix klein und örtlich bleibt. Weg wie bei jedem Fehler: roter Test, Fix, Geschwisterstellen suchen, `npm run test:affected -- <dateien>`. In stabilisierten Modulen gilt zusätzlich [docs/stabilisiert.md](../../docs/stabilisiert.md) samt Sonderprüfung — die deckt hier der Lauf aus Schritt 10d ab.
   - **Fragen** (`AskUserQuestion`, alle offenen sperrenden Befunde gebündelt in **einer** Fragerunde, Empfehlung zuerst), wenn einer dieser Punkte zutrifft: mehrere vertretbare Lösungen oder eine Produktentscheidung; grösserer Umbau, Migration oder Eingriff in den Client-Vertrag; Verdacht mit möglicher schwerer/mittlerer Folge, der sich weder belegen noch ausräumen lässt; eine andere Sitzung arbeitet gerade an der Datei (frische mtime, `ListAgents`). Je Befund: Auslöser, Folge für den User, Datei:Zeile, und als Optionen die Lösungswege sowie «so releasen». Alles in einer Runde entscheiden, nicht nacheinander nachfragen.
   - **Schwere Befunde** gehen nie ungefixt hinaus, ausser der User entscheidet es ausdrücklich. Ohne Antwort oder Fix ⇒ abbrechen.
   - Die eigenen Fixes liest die Sitzung selbst gegen `git diff` (behobener Fehler je Fix, was macht der Fix neu kaputt?) — kein frischer Review-Agent dafür. Entscheidet sich der User für «so releasen», kommt der Befund mit diesem Vermerk in den Abschlussbericht.

## Version setzen

5. Neue Version in `VERSION` schreiben (nur die Zahl + Newline).
6. `npm run version:sync` ausführen (schreibt `package.json#version`).

## Release-Notizen schreiben

Das ist der Teil, den nur du machen kannst — der Rest ist Mechanik.

7. `git log --format='%s%n%b' v<letzteVersion>..HEAD` lesen (plus `git diff --stat` für den Umfang). Bei sehr vielen Commits zusätzlich `git log --format='%s' … | sort -u`, um Themen zu bündeln statt Commits aufzuzählen.

8. `changelog/<neueVersion>.json` schreiben — Format und Ton stehen in [changelog/README.md](../../changelog/README.md). Verbindlich:
   - **Ein Eintrag pro Änderung**, nicht pro Commit. Zehn Commits an einem Feature sind ein Eintrag; „tests", „doku", „refactoring", „anpassungen", Versions-Bumps und reine Umbauten ohne Verhaltensänderung kommen **gar nicht** vor — sie ändern für den Leser nichts.
   - **Jeder Commit seit dem letzten Tag mit Verhaltensänderung im laufenden Programm ist abgedeckt** — auch wenn der User sie nicht direkt sieht (Fehlerprotokoll, Stabilität, Diagnose, Sicherheit, Leistung). Solche Änderungen bekommen einen eigenen Eintrag in Nutzersprache: was es dem User bringt (z. B. «Fehler lassen sich schneller finden und beheben»), nicht wie es gebaut ist. Vor dem Schreiben die Commit-Liste einmal Zeile für Zeile gegen die Einträge abhaken.
   - **Vor dem Schreiben [changelog/README.md](../../changelog/README.md) → „Ton" lesen und die sechs Verständlichkeits-Regeln anwenden** — sie sind der Grund, warum der Leser den Eintrag überhaupt versteht, und dort steht das Beispiel derselben Änderung in drei Fassungen. Kurz: höchstens zwei Sätze (100–250 Zeichen), Anfang nennt Karte/Reiter/Knopf so wie in der Oberfläche, nur Wörter, die der User in der App liest (kein Job-/Tabellen-/Feldname, kein Index/Lauf/Cache/Schema/Endpunkt), kein Blick hinter die Kulissen (bei `behoben` das gesehene Symptom, nicht die Ursache im Code), ein Gedanke pro Satz, Ansprache «du» (kein «Sie»).
   - **Gegenlesen ist Teil des Schreibens:** jeden Eintrag einmal als jemand lesen, der die App benutzt und nie einen Commit gesehen hat. Weiss er, wo er hinklickt und was er davon hat? Nein ⇒ umschreiben, nicht ergänzen — ein zu langer Eintrag enthält fast immer Technik, nicht Inhalt.
   - `kind` ist `neu` (gab es vorher nicht) | `verbessert` (gab es, ist jetzt besser) | `behoben` (war kaputt). Im Zweifel `verbessert`.
   - **`de` UND `en` sind Pflicht** (i18n-Regel — der Changelog ist User-Text). Übersetze selbst, verschiebe es nicht.
   - Reihenfolge: das Wichtigste zuerst, nicht chronologisch. `neu` vor `verbessert` vor `behoben`.
   - `date` = heutiges Datum (`YYYY-MM-DD`).
   - Besteht eine Version **ausschliesslich** aus Tests, Doku, Refactoring oder Tooling (keine Verhaltensänderung im laufenden Programm), schreibe genau einen ehrlichen Eintrag dazu (`kind: 'verbessert'`, z. B. „Wartung und interne Verbesserungen ohne Änderungen an der Oberfläche.") — eine Version ohne Datei lässt `npm run test:unit` rot werden, und das ist Absicht.

9. Die geschriebenen Notizen **ohne Rückfrage** übernehmen und weiterfahren — sie werden im Abschlussbericht ohnehin gezeigt, und der User kann danach jederzeit korrigieren lassen. **Warten ist die Ausnahme, nicht die Regel:** nachgefragt wird nur, wenn (a) ein Schritt fehlschlägt, (b) der Commit-Log die Änderung nicht eindeutig hergibt — mehrere plausible Lesarten, unklar ob überhaupt User-sichtbar, oder Fremdarbeit im Tree, die du nicht zuordnen kannst. Dann die kompakte DE-Liste zeigen, bestätigen lassen und bei Korrekturwünschen die Datei anpassen und erneut zeigen. Im Normalfall läuft der Befehl ohne Halt durch.

## Drift-Artefakte + Tests (vor dem Push)

Schritt 11 committet den **gesamten** Tree — auch Fremdarbeit, die nicht durch die PostToolUse-Hooks dieser Session gelaufen ist. Darum vor dem Push selbst regenerieren und prüfen, sonst wird CI rot:

10a. `npm run sw:manifest` — Content-Hash `__SHELL_BUILD` in `public/sw-manifest.js` neu berechnen (gegated durch `sw-manifest-drift.test`).
10b. Enthält der Tree eine neue Migration in `db/migrations.js`: `npm run squash:regen` (bei Recreate-Pattern `FORCE_LEGACY_MIGRATIONS=1 npm run squash:regen`) und neue Tabellen in [docs/erd.md](../../docs/erd.md) nennen.
10c. `npm run check:clients -- --base v<letzteVersion>` — Breaking-Change-Gate für die nativen Clients (macOS, Android). Der Deploy nach dem Release liefert das Editor-Bundle per OTA an beide aus, ohne App-Update ([docs/focus-editor-acceptance.md](../../docs/focus-editor-acceptance.md#native-clients)). **Exit ≠ 0 ⇒ abbrechen**, kein Tag, kein Push: Exit 1 = eine Kontaktstelle FEHLT (Client-Code greift auf etwas zu, das es nicht mehr gibt), Exit 2 = der Check lief nicht (z. B. `gh`/Netz) — auch das ist kein Grün. Die BERÜHRT-Liste (Kontaktstelle existiert, Datei seit dem letzten Release geändert) bricht nicht ab: an der genannten Client-Zeile lesen, ob die Semantik noch trägt, und die Liste im Abschlussbericht nennen. Trägt sie erkennbar nicht mehr ⇒ abbrechen wie bei FEHLT; lässt es sich nicht sicher sagen ⇒ offener Befund (Schritt 10f).
10d. `npm run test:release` — was CI nicht fährt, dazu eine schnelle Vorprüfung ([scripts/test-ci.js](../../scripts/test-ci.js) `--release`, Auswahl: [scripts/release-plan.js](../../scripts/release-plan.js)): Import-Gate, Prompt-Config, Boot-Smoke, Unit, Integration, danach **gleichzeitig** die Firefox-Specs der stabilisierten Module, das Fixture-Harness, der Karten-Rundgang, die seit dem letzten Tag geänderten App-Specs und jede App-Spec eines geänderten stabilisierten Moduls. **Die volle Chromium-Suite fährt CI (Schritt 13), nicht noch einmal lokal.** Unit deckt `sw-manifest-drift`, `squash-drift`, `erd-drift`, `loc-limits` **und `changelog`** ab; Letzteres läuft erst hier scharf, weil `VERSION` schon auf dem neuen Wert steht: fehlt `changelog/<neueVersion>.json` oder fehlt einem Eintrag `de`/`en`, ist der Lauf rot. **Rot ⇒ abbrechen**, kein Push, kein Tag — Ursache klären statt Tests anpassen, Stand melden. **Die Sonderprüfungen `test:focus`/`test:lektorat`/`test:komplett`/`test:offline` danach nicht einzeln starten:** ein geändertes Modul läuft hier ganz und wird gestempelt. Danach `npm run stable:status`: nur für ein Modul, das dort als GEAENDERT steht (Dateien haben sich während des Laufs geändert), `npm run test:<modul>` nachfahren. Der Lauf prüft eine Kopie des Arbeitsbaums vom Startzeitpunkt und reserviert seine Ports selbst; was danach geschrieben wird, fängt Schritt 10e.

## Durchführung

10e. **Nach dem Review geänderter Code?** Parallele Sitzungen schreiben während des Testlaufs weiter: `find server.js logger.js lib routes db public scripts -name vendor -prune -o -type f -newermt "<Startzeit aus 4a>" -print`. Für jede Treffer-Datei, die nicht aus diesem Lauf stammt (`public/sw-manifest.js`, Schema-Regen, eigene Fixes aus 4b), den Diff **selbst in der Sitzung** lesen (kein `release-review`-Agent dafür) und nur sperrende Befunde nach 4b behandeln; die Tests dazu haben ihn womöglich nicht gesehen — betroffene mit `node scripts/affected-tests.js <datei> …` nachfahren. Rot ⇒ abbrechen. Wird hier noch Code geändert, `npm run sw:manifest` und `npm run test:release` (Schritt 10d) wiederholen.
10f. **Sperre: offene sperrende Befunde.** Alle Befunde dieses Laufs durchgehen (4a, 4b, 10c, 10d, 10e): sperrende Befunde und Gate-Befunde (10c, 10d) sind behoben, widerlegt oder vom User in diesem Lauf freigegeben; Nebenbefunde sperren nicht und stehen gesammelt im Abschlussbericht. Ist ein sperrender Befund offen, **vor dem Commit anhalten** und mit `AskUserQuestion` in **einer** gebündelten Runde fragen, in der Form aus 4b. Keine Antwort ⇒ abbrechen: kein Commit, kein Tag, kein Push. Taucht ein sperrender Befund erst nach dem Push auf (auch: CI rot), gilt dasselbe vor dem Tag in Schritt 14. **Why hier:** ein Commit, der auf eine Antwort wartet, wäre ein offener Release und sperrt die anderen Sitzungen.
11. **Gesamten** Working Tree stagen: `git add -A` (inkl. `VERSION`, `package.json` + `changelog/<neueVersion>.json`).
11a. **Datenleck-Sperre — das Repo ist öffentlich.** `git add -A` nimmt alles mit, was keine `.gitignore`-Regel trifft; so landete einmal eine Prod-DB-Kopie mit Nutzerdaten in einem Release. Darum vor dem Commit:
    - `git diff --cached --diff-filter=A --stat` lesen: jede **neu hinzukommende** Datei muss einem Commit seit dem letzten Release zuzuordnen oder offensichtlich Code/Doku/Test sein. Unbekannte Datei, Binärdatei, Datenexport, Backup, Log ⇒ **abbrechen**, `git restore --staged <datei>` und beim User nachfragen.
    - `node scripts/check-repo-files.js --staged` muss Exit 0 liefern (läuft auch als pre-commit-Hook). Exit 1 ⇒ abbrechen wie oben. **Nie `--no-verify`.**
12. **Committen und pushen in EINEM Bash-Aufruf** (`git commit … && git push origin HEAD`), nur wenn 10f erfüllt ist. **Why:** dazwischen ist der Release offen und sperrt die anderen Sitzungen. Message `release: v<neueVersion>`. Liegen ausser dem Versions-Bump noch andere Änderungen im Tree, eine kurze, sinnvolle Zusammenfassung dieser Änderungen als zweite Zeile (Body) ergänzen. `Co-Authored-By:`-Trailer mit dem **aktuell vorgegebenen Modellnamen** anhängen (steht in den Umgebungs-/Harness-Vorgaben — nicht aus älteren Commits kopieren, der Name wandert mit jeder Modellgeneration).
    - Push wegen fremder Commits abgewiesen: `RELEASE_LAUF=1 git pull --rebase origin main`, dann `RELEASE_LAUF=1 git push origin HEAD`. Die hereingeholten Commits hat der lokale Lauf nicht gesehen, CI schon.
    - Release-Commit merken: `git rev-parse HEAD` direkt nach dem Push (unten `<sha>`). Andere Sitzungen committen weiter, `HEAD` ist beim Taggen womöglich ein anderer.
13. **Auf CI warten:** `npm run ci:wait -- <sha>` im Hintergrund starten (dauert meist 8–15 min, mit Warteschlange länger; das Bash-Limit im Vordergrund reicht nicht). Gewartet wird auf den Test-Job, nicht auf die Deploy-Freigabe ([scripts/ci-wait.js](../../scripts/ci-wait.js)).
    - **Exit 0 (grün)** ⇒ Schritt 14.
    - **Exit 1 (rot)** ⇒ **kein Tag.** Deployt wird nichts, der Deploy hängt am selben Job. Fehler mit `gh run view <id> --log-failed` lesen. Eindeutiger, kleiner Fehler: Fix nach 4b (roter Test, Fix), `npm run sw:manifest`, betroffene Tests, Commit `release: v<neueVersion> (Nachbesserung)` nur mit den eigenen Pfaden, Push wie Schritt 12, wieder ab Schritt 13 mit dem neuen `<sha>`. Aussetzer ohne Bezug zum Code (Runner, Netz, Last): `gh run rerun <id> --failed`, einmal. Sonst anhalten und fragen (10f).
    - **Exit 2 (unklar)** ⇒ kein Grün. Hat ein neuerer Push den wartenden Lauf verdrängt, `gh run rerun <id>` und erneut warten; sonst melden.
14. **Tag auf den getesteten Commit:** `git tag -a v<neueVersion> <sha> -m "v<neueVersion>"`, dann `git push origin v<neueVersion>`.
    - **Verifizieren statt annehmen:** `git ls-remote --tags origin v<neueVersion>` muss eine Zeile liefern und `git rev-parse v<neueVersion>^{commit}` den `<sha>`. Leere Ausgabe oder Abweichung ⇒ stoppen und melden, kein `gh release create`.
15. GitHub-Release erstellen — **Body sind die Release-Notizen aus Schritt 8**, nicht `--generate-notes` (das listet rohe Commit-Betreffs; die kuratierte Fassung ist die bessere und steht ohnehin schon da):
    - Aus `changelog/<neueVersion>.json` eine Markdown-Notiz bauen: die `de`-Texte, gruppiert nach `kind` unter den Überschriften `### Neu` / `### Verbessert` / `### Behoben`, je ein `- `-Punkt.
    - In eine Temp-Datei schreiben und `gh release create v<neueVersion> --title "v<neueVersion>" --notes-file <datei>` aufrufen.

## Verifikation (Pflicht, nicht überspringen)

16. Erst wenn das durchläuft, gilt der Release als erfolgt:
    - `git merge-base --is-ancestor v<neueVersion> origin/main` (nach `git fetch origin main`) liefert Exit 0 — der getaggte Commit liegt auf `main`.
    - Von diesem Release ist nichts liegen geblieben: was `git status --porcelain` jetzt zeigt, entstand nach Schritt 11 in anderen Sitzungen.
    - `gh release view v<neueVersion> --json tagName,url` antwortet mit dem Tag und der URL.
    Schlägt eines davon fehl: den fehlenden Schritt nachholen (nochmal pushen, Tag nachpushen, Release neu anlegen) und erneut prüfen. Nicht mit einem halb fertigen Release aufhören.

## Abschluss

Letzte Zeile der Meldung: CI ist grün, der Deploy wartet auf deine Freigabe in GitHub; das Ergebnis prüft `/nachdeploy`.

Melde knapp: alte → neue Version, Anzahl Release-Notizen, Commit-Hash, Tag, die URL des erstellten GitHub-Releases und das Ergebnis des Client-Gates (Schritt 10c: Kontaktstellen je Client, BERÜHRT-Stellen falls vorhanden). Dazu das Code-Review (Schritt 4a): Anzahl Agenten (oder Selbstprüfung) und Dateien, wie viele Befunde gemeldet, bestätigt und widerlegt wurden, welche sperrenden Befunde eingearbeitet sind (Datei:Zeile, ein Satz) und welche der User so freigegeben hat, oder «keine sperrenden Befunde»; dazu gesammelt die Nebenbefunde (je Datei:Zeile und ein Satz), falls welche offen blieben. Erwähne, dass die Notizen den Usern beim nächsten Laden unter **Hilfe → Neuigkeiten** erscheinen (mit Punkt am „?"-Knopf, bis sie gelesen sind).

Bei jedem Fehlschlag eines Schritts **stoppen** und den Stand berichten — mit der Angabe, was schon committet/gepusht/getaggt ist und was fehlt, damit der nächste Lauf dort aufsetzt. Kein `gh release create` ohne gepushten Tag, und kein „mache ich später" für Commit oder Push.
