---
description: Nach einem Release prüfen, ob er auf Prod läuft und ob neue Fehler dazugekommen sind (nur lesend)
argument-hint: "[Version, leer = letzter Release]"
context: fork
model: sonnet
background: false
allowed-tools: Bash(gh run list:*), Bash(gh run view:*), Bash(git log:*), Bash(git diff:*), Bash(npm run glitchtip:*), Bash(ssh github-runner@schreibwerkstatt.lan:*), Read, Grep
---

Du prüfst den Stand nach dem Deploy. Version: `$ARGUMENTS` (leer ⇒ letzter `v*`-Tag). Nur lesen, nichts neu starten, nichts auflösen.

Der Deploy selbst prüft nur, ob der Server antwortet. Hier geht es um die Frage: **Ist seit diesem Release etwas kaputt, das vorher ging?**

## 1. Läuft die Version überhaupt?

- `gh run list --workflow deploy.yml --limit 3 --json status,conclusion,headSha,displayTitle,updatedAt`
- Prod: `VERSION` und Startzeit (Schritt 2). Rot oder Prod auf einer älteren Version ⇒ **das ist der Befund**: `gh run view <id> --log-failed` lesen, ersten Fehler nennen, hier aufhören. Läuft der Workflow noch: melden, nicht warten.

## 2. Prod-Daten holen

`T` = Startzeit des Dienstes in UTC (`start` in der Ausgabe). Das Log schreibt Lokalzeit (CET/CEST), DB und GlitchTip UTC.

```bash
ssh github-runner@schreibwerkstatt.lan 'cd /opt/schreibwerkstatt; T=$(date -u -d "$(systemctl show schreibwerkstatt -p ActiveEnterTimestamp --value)" +%Y-%m-%dT%H:%M:%S); L=$(date -d "${T}Z" "+%Y-%m-%d %H:%M:%S")
echo "version=$(cat VERSION) start=$T neustarts=$(systemctl show schreibwerkstatt -p NRestarts --value)"
q() { sqlite3 -readonly schreibwerkstatt.db "$@"; }
echo "-- Nutzung seit Start (Jobs, Nutzer)"; q "select count(*), count(distinct user_email) from job_runs where queued_at>=\"$T\""
echo "-- Browserfehler: Art|seit Start|7 Tage davor|zuletzt|Meldung"
q "select kind, sum(created_at>=\"$T\") n, sum(created_at<\"$T\"), max(created_at), substr(message,1,120) from js_errors where created_at>=datetime(\"$T\",\"-7 days\") group by kind, substr(message,1,60) order by n>0 desc, 3, 2 desc limit 30"
echo "-- gescheiterte Jobs: Typ|seit Start|7 Tage davor|zuletzt|Fehler"
q "select type, sum(queued_at>=\"$T\") n, sum(queued_at<\"$T\"), max(queued_at), substr(error,1,100) from job_runs where status='\''error'\'' and queued_at>=datetime(\"$T\",\"-7 days\") group by type, substr(error,1,100) order by n>0 desc, 4 desc limit 30"
norm() { sed -E "s/^[0-9: -]+//; s/\[[^]]*\|[^]]*\]//; s/[0-9a-f]{6,}|[0-9]+/#/g" | cut -c1-110; }
echo "-- Log WARN/ERROR nur seit Start, vorher nie im Log"
grep -hE "\[(WARN|ERROR)\]" schreibwerkstatt*.log | awk -v t="$L" "substr(\$(0),1,19)<t" | norm | sort -u > /tmp/nachdeploy.$$
grep -hE "\[(WARN|ERROR)\]" schreibwerkstatt*.log | awk -v t="$L" "substr(\$(0),1,19)>=t" | norm | sort | uniq -c | sort -rn | while read -r n z; do grep -qxF -- "$z" /tmp/nachdeploy.$$ || echo "$n $z"; done | head -20; rm -f /tmp/nachdeploy.$$'
```

`'\''error'\''` nicht zu `\"error\"` vereinfachen: `job_runs` hat eine Spalte `error`, SQLite vergleicht dann mit ihr und findet nie etwas.

Dazu `npm run glitchtip`: Issues, deren **erstes** Auftreten nach `T` liegt, mit `npm run glitchtip -- <id>` im Detail.

## 3. Einordnen

- **Neu** ist, was vor `T` nicht vorkam. Bekannte Meldungen zählen nur, wenn sie deutlich häufiger sind — und nur im Verhältnis zur Nutzung.
- Sekunden rund um den Neustart: 502/503, `fetch failed`, abgebrochene Streams sind Rauschen.
- Je neuem Fehler prüfen, ob der Release die Stelle berührt hat (`git diff <vorheriger Tag>..<Tag> -- <datei>`), statt es zu vermuten.
- **Wenig Nutzung ⇒ keine Entwarnung.** Lief seit `T` kaum etwas, heisst das Ergebnis «noch nicht beurteilbar» mit der Zahl der Jobs und Nutzer, nicht «sauber».

## 4. Bericht

Erste Zeile: **in Ordnung / auffällig / noch nicht beurteilbar / nicht deployt**, mit Version und Zeit seit dem Start. Dann die neuen Fehler: Häufigkeit, betroffene Nutzer, vermutete Ursache mit Datei:Zeile, Vorschlag (Fix, beobachten, zurückrollen). Danach getrennt unter **«Vorher schon da»** die Browserfehler und gescheiterten Jobs der 7 Tage vor dem Start, je eine Zeile mit Anzahl und letztem Auftreten; sie ändern das Urteil der ersten Zeile nicht. Beheben nur auf Auftrag.
