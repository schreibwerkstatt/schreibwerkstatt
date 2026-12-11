# Retrieval-Eval

Misst, ob die semantische Suche zu einer Frage den richtigen Abschnitt findet — derselbe Aufruf wie das Chat-Werkzeug `search_similar` ([lib/semantic-retrieval.js](../../lib/semantic-retrieval.js)#`semanticQuery`: Embedding → Hybrid mit der Wortsuche → Reranker), gegen eine Kopie der Prod-DB. Nicht Teil von `npm test`. Zweck: Änderungen am Index (Inhaltsangaben, Chunking, Kinds) und an den Settings (`rerank.*`, `embed.*`) an festen Fragen vergleichen statt nach Gefühl.

## Kosten

Die Läufe selbst rufen nur Embedding und Reranker (admin-konfigurierter Endpunkt, keine Claude-Kosten). Nur `--summaries` ruft die KI: Inhaltsangaben auf der Stufe `light` — für ein Buch mit 1,2 Mio. Zeichen wenige Cent. Die ausgegebene Schätzung rechnet mit dem Standardmodell und ist eine Obergrenze; `--max-usd` bricht vorher ab, wenn sie darüber liegt.

## Ablauf

```bash
# 1. Prod-Kopie holen (reiner Read) und entschärfen → <dir>/eval-retrieval.db
scp github-runner@schreibwerkstatt.lan:/opt/schreibwerkstatt/schreibwerkstatt.db{,-wal} /pfad/
npm run eval:retrieval -- --prepare=/pfad/schreibwerkstatt.db
rm /pfad/schreibwerkstatt.db*          # die Rohkopie trägt Prod-Zugangsdaten

# 2. Läufe — Variante per Kinds oder Setting (Setting-Läufe auf einer Wegwerf-Kopie)
npm run eval:retrieval -- --db=/pfad/eval-retrieval.db --cases=/pfad/cases.json --label=ist
npm run eval:retrieval -- --db=… --cases=… --label=ohnetor --set=rerank.min_score=0

# 3. Optional: Inhaltsangaben + Index-Lauf für ein Buch (schreibt in die Eval-DB)
npm run eval:retrieval -- --summaries --db=… --book=1 --max-usd=3

# 4. Vergleich je Fall
npm run eval:retrieval -- --db=… --compare=ist,ohnetor
```

`--gate=on` misst mit dem Reranker-Tor (Default aus, wie die Chat- und Suchwege), `--kinds=page,summary` schränkt die Treffertypen ein (Default: die Kinds des Chat-Werkzeugs), `--topk=N` die Listenlänge (Default 20 wie im Chat), `--only=q01,q02` die Fälle.

## Fälle

```json
{ "book_id": 1, "cases": [ { "id": "q01", "typ": "szene", "pages": [1005638], "q": "…" } ] }
```

Ein Fall gilt als gefunden, sobald ein Treffer der Art `page` oder `summary` auf einen der erwarteten Abschnitte zeigt. Gezählt wird der Rang in der ganzen Trefferliste: Figuren-, Orts- oder Szenen-Treffer davor belegen Plätze, wie im Chat. Kennzahlen: hit@1/3/5/10/20 und MRR, je `typ` getrennt. Ein Lauf mit Endpunkt-Fehlern wird nicht gewertet.

Fragen mit Namen und wörtlichen Details aus der Stelle sind zu leicht — die Wortsuche trifft sie allein. Aussagekräftiger sind Formulierungen, wie man sich an eine Szene erinnert: ohne Namen, mit anderen Wörtern als der Text.

## Datenschutz

Die Fälle-Datei verrät Buchinhalt und gehört **nicht ins Repo** (öffentlich), sondern neben die Eval-DB. Ergebnisse, Log und Wegwerf-Kopien liegen in `eval-retrieval-out/` neben der Eval-DB. Fälle fremder Bücher nur mit Einverständnis.
