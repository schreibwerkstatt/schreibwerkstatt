# Komplettanalyse-Eval

Misst Änderungen an der **Komplettanalyse** ([docs/komplett.md](../../docs/komplett.md)) an einem echten Buch statt nach Gefühl: der echte Job ([routes/jobs/komplett/job-komplett.js](../../routes/jobs/komplett/job-komplett.js)) über die echte Job-Queue, auf einer Wegwerf-Kopie einer entschärften Prod-DB, wahlweise über Claude oder einen lokalen Provider (`openai-compat` für llama.cpp/vLLM/LocalAI, oder `ollama`). Nicht Teil von `npm test`.

## Kosten

- **Claude:** jeder Lauf kostet Geld. Ein **kleines** Buch nehmen (Richtwert unter 100 000 Zeichen; `--dry` zeigt Grösse und Token-Zahl ohne Call). `--max-usd` (Default 3 $) bricht den Job ab, sobald die laufenden Token-Zähler des Jobs den Deckel überschreiten (das Ledger schreibt der Job erst am Ende) — der laufende Call wird noch bezahlt. Vor Läufen über 5 $: Prod-Verbrauch des Monats und Org-Limit prüfen wie in [eval/pagechat/README.md](../pagechat/README.md#vor-jedem-lauf-org-limit-prüfen) — der lokale Key gehört zur selben Org wie Prod.
- **Lokal:** kein Geld, aber Zeit, und der Endpunkt ist während des Laufs belegt.

## Ablauf

```bash
# 1. Prod-Kopie holen (reiner Read) und entschärfen → <dir>/eval-komplett.db
scp github-runner@schreibwerkstatt.lan:/opt/schreibwerkstatt/schreibwerkstatt.db{,-wal} /pfad/
npm run eval:komplett -- --prepare=/pfad/schreibwerkstatt.db
rm /pfad/schreibwerkstatt.db*          # die Rohkopie trägt Prod-Zugangsdaten

# 2. Grösse prüfen (keine Calls)
npm run eval:komplett -- --db=/pfad/eval-komplett.db --book=102 --provider=claude --label=x --dry

# 3. Läufe — Provider, Setting oder Code-Stand als Variante
npm run eval:komplett -- --db=/pfad/eval-komplett.db --book=102 --provider=openai-compat --label=qwen
npm run eval:komplett -- --db=/pfad/eval-komplett.db --book=102 --provider=openai-compat --label=qwen-think \
  --set=ai.openai-compat.think.tier.max=on
npm run eval:komplett -- --db=/pfad/eval-komplett.db --book=102 --provider=claude --label=opus --max-usd=3

# 4. Kennzahlen nebeneinander
npm run eval:komplett -- --db=/pfad/eval-komplett.db --compare=qwen,qwen-think,opus
```

## Was die Eval tut

- **`--prepare`** nutzt [eval/pagechat/prepare.js](../pagechat/prepare.js) (verschlüsselte Settings raus, Profil-Keys und Blog-Verbindungen leer) und setzt zusätzlich den lokalen `ai.openai-compat.api_key` ein. Alle anderen Settings bleiben wie auf Prod.
- **Lauf** ([scripts/eval-komplett.js](../../scripts/eval-komplett.js)): Kopie der Eval-DB, `--set`-Overrides, Extraktions-Caches und Checkpoints des Buchs gelöscht (sonst wäre der Lauf ein Cache-HIT), dazu der Katalog des Buchs (Figuren, Orte, Szenen, Fakten, Songs, Ereignisse) — ein frischer Lauf vergleicht Modelle ohne fremde Katalog-Anker. `--keep-catalog` lässt den Bestand stehen und misst einen Folgelauf mit Ankern. `--keep-work` behält die Arbeitskopie zum Nachsehen.
- **Kennzahlen** ([metrics.js](metrics.js)) am gespeicherten Katalog: Anzahl Figuren/Orte/Szenen/Fakten/Ereignisse, Einträge ohne Beschreibung, Szenen je Kapitel und Abschnitte mit mehreren Szenen, Wertungs-Verteilung und Kommentarlänge, Schlüsselzitate und wie viele davon nicht wörtlich im Buch stehen, ß in generierten Texten (bei Schweizer Büchern ohne ß im Text ein Fehler), dazu Dauer, Kosten und Calls aus dem Ledger. Das sind Regeln, keine Qualitätsnote — für den Inhalt die Ergebnis-Datei bzw. die Arbeitskopie lesen.

## Datenschutz

Ergebnisse, Logs und Arbeitskopien liegen in `eval-komplett-out/` **neben der Eval-DB**, nicht im Repo: sie enthalten Buchtext und Analyse. Über Claude geht das Buch an Anthropic — wie im Prod-Betrieb, aber auf deine Veranlassung; fremde Bücher nur mit Einverständnis.
