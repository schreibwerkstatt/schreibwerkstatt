---
description: GlitchTip-Issues der Prod anschauen und einordnen (nur lesend)
argument-hint: "[--all] [issue-id …]"
context: fork
model: sonnet
background: false
allowed-tools: Bash(npm run glitchtip:*), Bash(node scripts/glitchtip-issues.js:*), Bash(ssh github-runner@schreibwerkstatt.lan:*), Read, Grep
---

Du schaust dir die Fehler-Issues der Prod in GlitchTip an (Instanz, Token, Grenzen: [scripts/glitchtip-issues.js](../../scripts/glitchtip-issues.js); was gemeldet wird: [docs/deployment.md](../../docs/deployment.md#optional-fehler-tracking-sentry_dsn)).

Argumente: `$ARGUMENTS`

1. `npm run glitchtip -- $ARGUMENTS` — ohne IDs die Liste der offenen Issues (`--all` auch erledigte). Danach für jedes Issue, das in den letzten 7 Tagen auftrat, das Detail: `npm run glitchtip -- <id> …`.
2. Jedes Issue einordnen, mit Zahlen (Häufigkeit, betroffene User, erstes/letztes Auftreten):
   - **Deploy-/Neustart-Fenster:** Event-Zeit liegt Sekunden nach `Server-Start` oder nach `SIGTERM empfangen` im Prod-Log (`ssh github-runner@schreibwerkstatt.lan`, `/opt/schreibwerkstatt/schreibwerkstatt.log`; Log in Lokalzeit CET, GlitchTip in UTC). 502/503 dort sind Rauschen.
   - **Code-Fehler:** Stack auf die Quelle abbilden, Ursache im Code belegen, Fix vorschlagen. Bei stabilisierten Modulen (Focus-Editor, Lektorat, Komplettanalyse, Service Worker/Offline) gilt [docs/stabilisiert.md](../../docs/stabilisiert.md): das Issue ist der Prod-Beleg, aber erst roter Test, dann Fix — und nur auf Auftrag.
   - **Umgebung/Extern:** Browser-Erweiterung, Provider-Ausfall, Netz.
3. Bericht: Tabelle Issue → Einordnung → Empfehlung (beheben / beobachten / als erledigt markieren). Nichts ändern, nichts in GlitchTip auflösen oder ignorieren ohne ausdrücklichen Auftrag.
