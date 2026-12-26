---
description: Versionsnummer erhöhen + Git-Tag + GitHub-Release erstellen
argument-hint: "[patch|minor|major|x.y.z]  (Default: patch)"
allowed-tools: Bash(git:*), Bash(gh:*), Bash(npm run version:sync), Bash(npm run sw:manifest), Bash(npm run squash:regen), Bash(npm run test:unit), Bash(npm run test:ci), Bash(npm run test:release), Bash(npm run stable:status), Bash(npm run check:clients:*), Bash(npm run test:affected:*), Bash(node --test:*), Bash(find:*), Skill(code-review), AskUserQuestion, Read, Edit, Write
---

Du führst einen Release der App durch. SSoT der Version ist die Datei `VERSION` im Projektroot; `package.json#version` folgt via `npm run version:sync`. Zu **jeder** Version gehören Release-Notizen in `changelog/<version>.json` — die App zeigt sie den Usern unter **Hilfe → Neuigkeiten** ([changelog/README.md](../../changelog/README.md)).

Bump-Argument: `$ARGUMENTS` (leer = `patch`).

**Nie pushen, solange ein Befund offen ist — zuerst den User fragen** (Schritt 10f). Offen ist jeder Befund aus Review, Tests oder Client-Gate, der weder in diesem Lauf behoben noch am Code widerlegt ist: auch ein leichter, auch einer, der schon im letzten Release steckte. Nur der User gibt ihn frei, und zwar in diesem Lauf und für genau diesen Befund; keine Antwort ist keine Freigabe.

**Ohne offene Befunde endet ein Release immer gepusht.** Commit, Tag, `git push` und GitHub-Release gehören zum Befehl — sie sind nicht optional und werden nicht zurückgestellt. Ein Lauf, der nur `VERSION` hochzählt und den Tree liegen lässt, ist ein fehlgeschlagener Lauf. **Nachgefragt wird nur zu offenen Befunden** (Schritte 4b und 10f) und bei unklarer Änderungslage (Schritt 9) — nicht für die Release-Notizen und nicht für den Push. Sonst hält der Lauf nur an, wenn ein Schritt fehlschlägt; andernfalls läuft er von Schritt 1 bis zum Abschlussbericht in einem Zug durch.

## Offener Release

Ein `release: v…`-Commit, der vor `origin/main` liegt und noch in keinem `v*`-Tag steckt, ist **offen** — in dieser Reihenfolge nur die Sekunden zwischen Commit (Schritt 12) und Tag (Schritt 13), oder länger, wenn ein Lauf dazwischen abgebrochen ist. Solange gehört er dem Release-Lauf, für **jede** Sitzung: kein `git push` auf `main`, kein `rebase`/`pull --rebase`, kein `reset` hinter ihn, kein `--amend` auf ihn. Durchgesetzt von [scripts/hooks/release-guard.js](../../scripts/hooks/release-guard.js) ([Test](../../tests/unit/release-guard.test.mjs)); Tags pushen bleibt frei. Übergehen darf das nur der User selbst im Terminal.

## Vorprüfung

1. **Gibt es überhaupt etwas zu releasen?** Letzten Tag bestimmen (`git describe --tags --abbrev=0`), dann `git status --porcelain` und `git rev-list --count <letzterTag>..HEAD` lesen. Sind **beide leer bzw. 0** — keine Commits seit dem letzten Release (weder lokal noch schon gepusht) und keine Änderungen im Working Tree —, gibt es nichts zu releasen: **sofort abbrechen**, nichts bumpen, nichts schreiben, und knapp melden («Nichts zu releasen: HEAD = `<letzterTag>`, Tree sauber»). Kein Wartungs-Release für einen unveränderten Stand.
   Sonst: **Der gesamte Working Tree wird mit dem Release committet** — egal was drin liegt. Es darf nur kein laufender Merge/Rebase-Konflikt (ungemergte Pfade) vorliegen; falls doch: abbrechen und melden.
2. Aktuelle Version aus `VERSION` lesen. **Abgleich mit dem letzten Tag** (`git describe --tags --abbrev=0`): steht `VERSION` bereits über dem letzten Tag, hat ein früherer Lauf abgebrochen, bevor er committen/taggen konnte. Dann **nicht erneut bumpen** — diesen Stand als `<neueVersion>` übernehmen, das Code-Review samt Befunden (Schritte 4a und 4b) erledigen, fehlende Release-Notizen nachschreiben und ab Schritt 10 normal weiterfahren.
3. Neue Version berechnen:
   - `patch` → letzte Stelle +1 (1.2.3 → 1.2.4)
   - `minor` → mittlere +1, Patch auf 0 (1.2.3 → 1.3.0)
   - `major` → erste +1, Rest auf 0 (1.2.3 → 2.0.0)
   - Explizites `x.y.z` → genau dieser Wert (Semver-Format validieren).
4. Sicherstellen, dass der Tag `v<neueVersion>` noch nicht existiert (`git tag -l`). Falls doch: abbrechen und melden.

## Code-Review (vor dem Bump)

4a. Alles prüfen, was dieser Release ausliefert: die Commits seit dem letzten Tag **und** den Working Tree samt neuer Dateien. Vor dem Bump, damit ein Abbruch nichts Halbfertiges hinterlässt.
   - Startzeit merken (`date +%FT%T`), dann den Skill `code-review` aufrufen (nicht das PR-Plugin `code-review:code-review`; Stufe immer angeben, nie `max`/`ultra`), mit ausgeschriebenem Umfang: `medium the working tree of this checkout compared to tag v<letzteVersion>: git diff v<letzteVersion> plus all untracked files from git ls-files --others --exclude-standard; not the v<letzteVersion> commit itself. Also read the unchanged code that depends on the changes (callers, importers, consumers of changed routes, events, DB columns, i18n keys, CSS classes and partials, mirrored client/server logic) and report what the changes break there; do not review unrelated unchanged code`. **Why:** ein blosses `v<letzteVersion>` liest das Review als «prüfe diesen Commit» und prüft den alten Release. Danach abgleichen, ob es den ganzen Umfang gesehen hat: `git diff --stat v<letzteVersion>` plus `git ls-files --others --exclude-standard`. Befunde in unveränderten Dateien zählen, wenn eine Änderung sie auslöst; hängt keiner der Befunde an einer Änderung aus dieser Liste, hat es den falschen Umfang geprüft ⇒ wiederholen. Fehlende Code-Dateien selbst lesen; reine Doku, Tests und generierte Dateien (`public/sw-manifest.js`, `db/squashed-schema.js`) brauchen kein Review.
   - Jeden Befund am Code nachprüfen (Aufrufer lesen, Fehlerfall nachstellen), bevor er zählt. Was sich nicht bestätigt, fällt weg.
   - Lief das Review nicht oder nicht zu Ende: abbrechen und melden — kein Review ist kein Grün.

4b. **Jeder bestätigte Befund wird vor dem Bump eingearbeitet oder dem User vorgelegt** — auch ein leichter. Keiner landet nur als Notiz im Abschlussbericht.
   - **Selbst einarbeiten**, wenn Ursache und richtiges Verhalten eindeutig sind und der Fix klein und örtlich bleibt. Weg wie bei jedem Fehler: roter Test, Fix, Geschwisterstellen suchen, `npm run test:affected -- <dateien>`. In stabilisierten Modulen gilt zusätzlich [docs/stabilisiert.md](../../docs/stabilisiert.md) samt Sonderprüfung — die deckt hier der Lauf aus Schritt 10d ab.
   - **Fragen** (`AskUserQuestion`, alle offenen Befunde gebündelt, Empfehlung zuerst), wenn einer dieser Punkte zutrifft: mehrere vertretbare Lösungen oder eine Produktentscheidung; grösserer Umbau, Migration oder Eingriff in den Client-Vertrag; Verdacht, der sich weder belegen noch ausräumen lässt; eine andere Sitzung arbeitet gerade an der Datei (frische mtime, `ListAgents`). Je Befund: Auslöser, Folge für den User, Datei:Zeile, und als Optionen die Lösungswege sowie «so releasen».
   - **Schwere Befunde** (Textverlust oder falsch gespeicherter Text, Lücke bei Rechten oder Datenschutz, Absturz, kaputte Migration, eine Hauptfunktion geht nicht mehr) gehen nie ungefixt hinaus, ausser der User entscheidet es ausdrücklich. Ohne Antwort oder Fix ⇒ abbrechen.
   - Fehler, die schon im letzten Release steckten, zählen gleich: einarbeiten oder fragen, nie bloss melden.
   - Den Diff der eigenen Fixes danach selbst gegenlesen; ein zweites volles Review braucht es nicht. Entscheidet sich der User für «so releasen», kommt der Befund mit diesem Vermerk in den Abschlussbericht.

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

## Drift-Artefakte + Tests (vor dem Tag)

Schritt 11 committet den **gesamten** Tree — auch Fremdarbeit, die nicht durch die PostToolUse-Hooks dieser Session gelaufen ist. Darum vor dem Tag selbst regenerieren und prüfen, sonst geht ein Release mit rotem CI raus:

10a. `npm run sw:manifest` — Content-Hash `__SHELL_BUILD` in `public/sw-manifest.js` neu berechnen (gegated durch `sw-manifest-drift.test`).
10b. Enthält der Tree eine neue Migration in `db/migrations.js`: `npm run squash:regen` (bei Recreate-Pattern `FORCE_LEGACY_MIGRATIONS=1 npm run squash:regen`) und [docs/erd.md](../../docs/erd.md)-Stand prüfen.
10c. `npm run check:clients -- --base v<letzteVersion>` — Breaking-Change-Gate für die nativen Clients (macOS, Android). Der Deploy nach dem Release liefert das Editor-Bundle per OTA an beide aus, ohne App-Update ([docs/focus-editor-acceptance.md](../../docs/focus-editor-acceptance.md#native-clients)). **Exit ≠ 0 ⇒ abbrechen**, kein Tag, kein Push: Exit 1 = eine Kontaktstelle FEHLT (Client-Code greift auf etwas zu, das es nicht mehr gibt), Exit 2 = der Check lief nicht (z. B. `gh`/Netz) — auch das ist kein Grün. Die BERÜHRT-Liste (Kontaktstelle existiert, Datei seit dem letzten Release geändert) bricht nicht ab: an der genannten Client-Zeile lesen, ob die Semantik noch trägt, und die Liste im Abschlussbericht nennen. Trägt sie erkennbar nicht mehr ⇒ abbrechen wie bei FEHLT; lässt es sich nicht sicher sagen ⇒ offener Befund (Schritt 10f).
10d. `npm run test:release` — `test:ci` plus die Firefox-Specs der stabilisierten Module, gleichzeitig; dieselbe Aufteilung wie der Test-Job in CI ([scripts/test-ci.js](../../scripts/test-ci.js)): Import-Gate, Prompt-Config, Boot-Smoke, Unit, Integration, danach **gleichzeitig** E2E-Harness und die App-Specs in Chromium-Shards (die meisten gegen das Prod-Bündel). Nicht `npm test`: das fährt alles nacheinander, dazu Firefox, und schneidet die App-Specs in andere Shards als CI — ein Fehler, der nur an der lokalen Shard-Reihenfolge hängt, sagt über den Deploy nichts. **Kein `TEST_CI_SHARDS` setzen:** der Default 8 ist genau die Shard-Zahl, die [deploy.yml](../../.github/workflows/deploy.yml) auf der CI-VM (20 Kerne) wählt — nur so läuft jede Spec hinter denselben Vorgängern wie in CI. Unit deckt `sw-manifest-drift`, `squash-drift`, `erd-drift`, `loc-limits` **und `changelog`** ab; Letzteres läuft erst hier scharf, weil `VERSION` schon auf dem neuen Wert steht: fehlt `changelog/<neueVersion>.json` oder fehlt einem Eintrag `de`/`en`, ist der Lauf rot. E2E und App-Specs fangen, was Unit nicht sieht — ein Harness, das zu einer Code-Änderung nicht mehr passt, läuft in CI in Timeouts samt Retries, und das Job-Timeout bricht die Pipeline ab, bevor deployt wird. **Rot ⇒ abbrechen**, kein Tag, kein Push — Ursache klären statt Tests anpassen, Stand melden. **Die Sonderprüfungen `test:focus`/`test:lektorat`/`test:komplett`/`test:offline` danach nicht einzeln starten:** ein grüner Lauf enthält alle ihre Tests und stempelt die Module. Danach `npm run stable:status`: nur für ein Modul, das dort als GEAENDERT steht (Dateien haben sich während des Laufs geändert), `npm run test:<modul>` nachfahren. **Why:** einzeln dauern sie Minuten und prüfen denselben Stand noch einmal. Der Lauf nutzt eigene Ports ab 8786 (`TEST_CI_SHARD_BASE`); belegt eine andere Sitzung diese, mit einer anderen Basis erneut laufen lassen statt fremde Prozesse zu beenden.

## Durchführung

10e. **Nach dem Review geänderter Code?** Parallele Sitzungen schreiben während des Testlaufs weiter: `find server.js logger.js lib routes db public scripts -name vendor -prune -o -type f -newermt "<Startzeit aus 4a>" -print`. Für jede Treffer-Datei, die nicht aus diesem Lauf stammt (`public/sw-manifest.js`, Schema-Regen, eigene Fixes aus 4b), den Diff lesen und Befunde nach 4b behandeln; die Tests dazu haben ihn womöglich nicht gesehen — betroffene mit `node scripts/affected-tests.js <datei> …` nachfahren. Rot ⇒ abbrechen. Wird hier noch Code geändert, `npm run sw:manifest` und `npm run test:release` (Schritt 10d) wiederholen.
10f. **Sperre: offene Befunde.** Alle Befunde dieses Laufs durchgehen (4a, 4b, 10c, 10d, 10e): jeder ist behoben, widerlegt oder vom User in diesem Lauf freigegeben. Ist einer offen, **vor dem Commit anhalten** und mit `AskUserQuestion` fragen, in der Form aus 4b. Keine Antwort ⇒ abbrechen: kein Commit, kein Tag, kein Push. Taucht ein Befund erst nach dem Commit auf, gilt dasselbe vor Schritt 14. **Why hier:** ein Commit, der auf eine Antwort wartet, wäre ein offener Release und sperrt die anderen Sitzungen.
11. **Gesamten** Working Tree stagen: `git add -A` (inkl. `VERSION`, `package.json` + `changelog/<neueVersion>.json`).
11a. **Datenleck-Sperre — das Repo ist öffentlich.** `git add -A` nimmt alles mit, was keine `.gitignore`-Regel trifft; so landete einmal eine Prod-DB-Kopie mit Nutzerdaten in einem Release. Darum vor dem Commit:
    - `git diff --cached --diff-filter=A --stat` lesen: jede **neu hinzukommende** Datei muss einem Commit seit dem letzten Release zuzuordnen oder offensichtlich Code/Doku/Test sein. Unbekannte Datei, Binärdatei, Datenexport, Backup, Log ⇒ **abbrechen**, `git restore --staged <datei>` und beim User nachfragen.
    - `node scripts/check-repo-files.js --staged` muss Exit 0 liefern (läuft auch als pre-commit-Hook). Exit 1 ⇒ abbrechen wie oben. **Nie `--no-verify`.**
12. Committen mit Message `release: v<neueVersion>`. Liegen ausser dem Versions-Bump noch andere Änderungen im Tree, eine kurze, sinnvolle Zusammenfassung dieser Änderungen als zweite Zeile (Body) ergänzen. `Co-Authored-By:`-Trailer mit dem **aktuell vorgegebenen Modellnamen** anhängen (steht in den Umgebungs-/Harness-Vorgaben — nicht aus älteren Commits kopieren, der Name wandert mit jeder Modellgeneration).
13. Annotated Tag setzen: `git tag -a v<neueVersion> -m "v<neueVersion>"`.
14. Pushen, nur wenn 10f erfüllt ist — **beides, in dieser Reihenfolge, und jeweils den Erfolg prüfen**:
    - `git push origin HEAD`. Schlägt er wegen fremder Commits fehl: `git pull --rebase origin main` (der Tag existiert schon, der Release ist also nicht offen und der Guard lässt es zu), danach den Tag auf den neuen Commit setzen (`git tag -f -a v<neueVersion> -m "v<neueVersion>"`) und erneut pushen. Die hereingeholten Commits hat der lokale Testlauf nicht gesehen — im Abschlussbericht nennen.
    - `git push origin v<neueVersion>` — ein Tag reist **nicht** mit `git push` mit; ohne diesen zweiten Push kennt GitHub den Tag nicht und Schritt 15 legt ein Release auf einer Referenz an, die es dort nicht gibt.
    - **Verifizieren statt annehmen:** `git ls-remote --tags origin v<neueVersion>` muss eine Zeile liefern und `git rev-parse v<neueVersion>^{commit}` denselben Commit wie `git rev-parse HEAD`. Leere Ausgabe oder Abweichung ⇒ stoppen und melden, kein `gh release create`.
15. GitHub-Release erstellen — **Body sind die Release-Notizen aus Schritt 8**, nicht `--generate-notes` (das listet rohe Commit-Betreffs; die kuratierte Fassung ist die bessere und steht ohnehin schon da):
    - Aus `changelog/<neueVersion>.json` eine Markdown-Notiz bauen: die `de`-Texte, gruppiert nach `kind` unter den Überschriften `### Neu` / `### Verbessert` / `### Behoben`, je ein `- `-Punkt.
    - In eine Temp-Datei schreiben und `gh release create v<neueVersion> --title "v<neueVersion>" --notes-file <datei>` aufrufen.

## Verifikation (Pflicht, nicht überspringen)

16. Erst wenn das durchläuft, gilt der Release als erfolgt:
    - `git status --porcelain` ist leer (nichts liegen geblieben).
    - `git log origin/main -1 --oneline` zeigt den Release-Commit — der Push ist wirklich angekommen.
    - `gh release view v<neueVersion> --json tagName,url` antwortet mit dem Tag und der URL.
    Schlägt eines davon fehl: den fehlenden Schritt nachholen (nochmal pushen, Tag nachpushen, Release neu anlegen) und erneut prüfen. Nicht mit einem halb fertigen Release aufhören.

## Abschluss

Letzte Zeile der Meldung: Der Deploy läuft jetzt in CI, das Ergebnis prüft `/nachdeploy`.

Melde knapp: alte → neue Version, Anzahl Release-Notizen, Commit-Hash, Tag, die URL des erstellten GitHub-Releases und das Ergebnis des Client-Gates (Schritt 10c: Kontaktstellen je Client, BERÜHRT-Stellen falls vorhanden). Dazu das Code-Review (Schritt 4a): was geprüft wurde, welche Befunde eingearbeitet sind (Datei:Zeile, ein Satz) und welche der User so freigegeben hat, oder «keine Befunde». Erwähne, dass die Notizen den Usern beim nächsten Laden unter **Hilfe → Neuigkeiten** erscheinen (mit Punkt am „?"-Knopf, bis sie gelesen sind).

Bei jedem Fehlschlag eines Schritts **stoppen** und den Stand berichten — mit der Angabe, was schon committet/gepusht/getaggt ist und was fehlt, damit der nächste Lauf dort aufsetzt. Kein `gh release create` ohne gepushten Tag, und kein „mache ich später" für Commit oder Push.
