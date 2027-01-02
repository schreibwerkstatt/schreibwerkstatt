# Fine-Tuning auf den Exportdaten

Vom JSONL-Export der Fine-Tuning-Karte zu einem lokal laufenden Modell, das Stil, Welt und Figuren des Buchs internalisiert und als das Buch mit Leserinnen und Lesern spricht ([Leser-Modell](finetuning/leser-modell.md#leser-modell)). Für die eigene Arbeit am Buch ist der [Buch-Chat](chats.md) da, nicht ein trainiertes Modell.

**Pfad:** [Unsloth](https://github.com/unslothai/unsloth) + QLoRA mit Ministral-3-8B als Basis. Web-UI ([Unsloth Studio](https://studio.unsloth.ai)) oder CLI-Script ([train_book.py](unsloth-config/train_book.py)). Standardprofil: 16 GB VRAM.

## Inhalt

Aufgeteilt nach Themen; nur die Datei öffnen, um die es geht.

- **[Export-Vorgaben und Prosa-Samples](finetuning/export-vorgaben.md)** — Export-Vorgaben · Prosa: Anfänge und Szenen
- **[Qualität und Mischung des Sets](finetuning/qualitaet.md)** — Qualität des Sets · Beziehungsprüfung · Mischung nach Antwort-Tokens
- **[Kernwissen](finetuning/kernwissen.md)** — Kernwissen · Warum-Familie · Innenleben der Hauptfiguren · Zeitstrahl rückwärts · Kernfakten der Hauptfiguren
- **[Leser-Modell und Ablehnen](finetuning/leser-modell.md)** — Ablehnen lernen · Leser-Modell

## 1. Modell und Hardware

**Basemodell:** `unsloth/Ministral-3-8B-Instruct-2512-unsloth-bnb-4bit`. Mehrsprachig inkl. DE, 256 k Context, Apache 2.0, `[SYSTEM_PROMPT]`/`[INST]`-Template (Tekken), GGUF-Export für Ollama. Der Pixtral-Vision-Encoder bleibt beim Training eingefroren. Braucht `transformers` v5 ([requirements.txt](unsloth-config/requirements.txt)).

**Hardware:** 16 GB VRAM reichen für QLoRA mit seq_len 4096, Batch 1 × Accum 16 (bei OOM seq_len 2048); mit 20 GB Batch 2 × Accum 8. Andere GPU-Grössen und das Mistral-Small-3.2-24B-Profil: Tabelle in [§4](#4-hyperparameter-nach-ziel).

## 2. Daten exportieren

UI → Buch → Kachel **Fine-Tuning-Export**:

- `Profil` = Basismodell × GPU-Speicher (Default Ministral 3 8B, 16 GB) — setzt `Max. Token pro Sample` und `Max. Zeichen` und trägt die **Export-Vorgaben** ([Export-Vorgaben](finetuning/export-vorgaben.md#export-vorgaben)); daneben **studio-config.yaml herunterladen** ([§4](#4-hyperparameter-nach-ziel)).
- Typen aktiv: `Stil`, `Szene`, `Dialog`, `Buchwissen`. `Wörtlich` ist standardmässig aus (lange wörtliche Ziele belohnen Auswendiglernen; eingeschaltet höchstens 1 % der Antwort-Tokens), `Lektorats-Feedback` ebenfalls. Die Leser-Samples laufen immer mit.
- `Min. Zeichen = 200`, `Max. Zeichen` aus dem Profil.
- `Validation-Split = 0.05` (> 20 000 Samples), sonst `0.1`.
- `Max. Token pro Sample` aus dem Profil.
- `Vorgerendertes text-Feld` optional.
- `Max. Wiederholungen je Antwort = 2` ([Qualität des Sets](finetuning/qualitaet.md#qualität-des-sets)).
- `Typ-Balance` (Max. Anteil pro Aufgabentyp) steht auf `0`. Sie deckelt zusätzlich jeden Aufgabentyp der Tabelle [«Qualität des Sets»](finetuning/qualitaet.md#qualität-des-sets) gegen den **exportierten** Datensatz ([finalize.js](../routes/jobs/finetune-export/finalize.js)#`balanceCap`); mit weniger als `1/Anteil` Typen ist sie nicht erfüllbar und wird übersprungen.

**Geschnitten wird nur an Satz- oder Absatzgrenzen** ([lib/text.js](../routes/jobs/finetune-export/lib/text.js) `clipAtSentence`/`tailFromSentence`/`chunkAtSentence`). Eine Antwort, die mitten im Wort endet, brächte dem Modell bei, mitten im Wort aufzuhören. Abschnitte und Absätze über `Max. Zeichen` laufen deshalb in Satzgrenzen-Teilen durch („Schreibe Teil 2 von 3 dieses Abschnitts"), statt nach 4000 Zeichen abzubrechen — so fehlt auch der Rest langer Abschnitte nicht. `truncateLong` kürzt höchstens auf das Zeichenbudget an der letzten Satzgrenze davor; ist das Sample danach noch länger als `Max. Token pro Sample`, fällt es weg (`dropped`).

**Buchtext ohne Marken.** Der Export liest Nachrichtenverläufe als normale Absätze (ohne «[Nachrichtenverlauf …]») und Tabellen als Zeilentext («A | B»), nicht als «[Tabelle …]»-Kurzform (`exportTextOpts` in [index.js](../routes/jobs/finetune-export/index.js)): Wörtlich- und Stilziele lernen sonst die Marken. Die Beziehungsprüfung liest denselben Text.

**Ausgemusterte Analyse-Einträge** (`stale`: Figuren, Orte, Szenen, die nicht mehr im Text stehen) und alle ihre Kanten (Auftritte, Ereignisse, Beziehungen, Orts- und Szenenzuordnungen) kommen nicht ins Set ([db/finetune-source.js](../db/finetune-source.js)).

**«Sonstige Abschnitte» ist kein Kapitel.** Abschnitte ohne Kapitel bleiben als Abschnitts-Samples im Set, erzeugen aber keine Kapitel-Samples (Kapitelübergang, Kapitelfenster, Kapitelanfang, Voll-Kapitel, Wörtlich-Kapitel, Mehrseiten): Vorwort und Nachwort stehen nicht hintereinander. Besetzung und Schauplätze je Kapitel ordnet der Export per Kapitel-ID zu.

## 3. Training

Konfiguration: [docs/unsloth-config/](unsloth-config) – Script, gepinnte Requirements, Studio-YAML, Ollama-Modelfile. Setup-/Run-Anleitung dort.

**Faktentiefe über Varianten, nicht über Epochen.** Eine Epoche genügt, dafür Rang 64 im Default-Profil (Platz für Figuren, Beziehungen, Ereignisse und Jahre ohne Nachschlagen); eine zweite Epoche verdoppelte vor allem die Schreibaufgaben und lehrte wörtliches Kopieren: die Kernfakten kommen über `coreFactRepeat` und die vielen Frageformen ins Set. Im Lauf mit «Der Amoklauf» (v3.1, 1 Epoche) sank der Eval-Loss an `val-facts` bis zum Schluss (1.11 → 0.63) — mehr Faktenbeispiele sind also verträglich.

**Länge und Abbruch.** Eine Epoche bis zum Ende, auch wenn der Eval-Loss früh flach wird: im Lauf v3.2 war der Endstand besser als der Stand bei Schritt 900 (Prosa, Ich-Form, weniger Vermischung). `max_seq_length` der Studio-Config ist die nächste Zweierpotenz über P95 + 10 %; die Zahl längerer Beispiele steht im Kommentar. Nach einem Abbruch `resume_from_checkpoint` auf den Run-Ordner setzen — ein Container-Neustart (Watchtower) beendet den Lauf ohne Fehlermeldung als `stopped`.

**Feste Länge statt Early Stopping.** Der Eval-Loss eines Buch-LoRA steigt früh — im Test ab einem Drittel der ersten Epoche —, während der Train-Loss gegen null fällt und das Faktenwissen noch wächst. Early Stopping behielte genau den Stand, der die Fakten am schlechtesten kennt. Die Studio-Konfiguration trainiert deshalb eine feste Länge (`num_epochs: 1`, oder `max_steps` ≈ 1.5 Epochen mit `trainBy: 'steps'` im Profil), sichert alle ~10 % einen Stand (`save_steps`) und evaluiert an `val-facts.jsonl` (`eval_steps` ist ein Anteil der Gesamtschritte). Welcher Stand der beste ist, entscheidet der Vergleich mit `eval.jsonl` ([§5](#5-qualitäts-check)), nicht der Eval-Loss.

**Zwei Läufe.** Lauf 1 trainiert auf `train.jsonl` und misst an `val-facts.jsonl`. Lauf 2 trainiert mit der Länge des besten Stands auf `all.jsonl`, ohne Evaluation. Erst dann kennt das fertige Modell auch die Holdout-Kapitel. Wer nur einen Lauf will, nimmt `all.jsonl` direkt mit einer Epoche.

Kurzform CLI:

```bash
conda create -n unsloth python=3.11 -y && conda activate unsloth
pip install -r docs/unsloth-config/requirements.txt
cp ~/Downloads/{train,val,all}.jsonl docs/unsloth-config/
cd docs/unsloth-config
CUDA_VISIBLE_DEVICES=0 python train_book.py                    # Lauf 1, druckt FINAL_EPOCHS=…
FINAL_EPOCHS=1.6 CUDA_VISIBLE_DEVICES=0 python train_book.py   # Lauf 2 auf all.jsonl
```

Output am Ende: `runs/ministral3-8b-buch-final/gguf/*.gguf`.

In Ollama einbinden: das **Modelfile aus der Karte** neben die `.gguf` legen und `FROM` auf deren Dateinamen setzen.

```bash
cd runs/ministral3-8b-buch-final/gguf
cp ~/Downloads/Modelfile .
ollama create buch-leser -f Modelfile
ollama run buch-leser "Worum geht es in dir?"
```

**Nicht als Provider der App eintragen.** Ein globales `OLLAMA_MODEL=buch-leser` schickte jeden KI-Job der App über das Buch-Modell, auch Lektorat und Komplettanalyse, die JSON verlangen. Das Modell ist auf Prosa und einen festen System-Prompt trainiert; dort leiden die Ergebnisse. KI-Profile ([docs/ai-providers.md](ai-providers.md)) gelten pro User, nicht pro Job, also lässt sich das auch nicht auf einen einzelnen Job beschränken. Das Buch-Modell läuft direkt in Ollama (CLI, Open WebUI oder ein anderer Chat-Client).

## 4. Hyperparameter nach Ziel

| Ziel | `r` | `lr` | Epochen | Inferenz-Temp |
|---|---|---|---|---|
| Stilimitation (leicht) | 16 | 2e-4 | 1–2 | 0.7–0.8 |
| Welt internalisieren | 32 | 1e-4 | 1 | 0.7 |
| **Faktenwiedergabe, Leser-Modell (Default)** | **64** | **1e-4** | **1** | **0.4–0.6** |
| Figuren-Persona | 32 | 2e-4 | 2 | 0.85–1.0 |

**Trainingsprofile** (Basismodell × GPU-Speicher, QLoRA). Die Karte bietet sie als Auswahl **Profil** an: die Wahl setzt `Max. Token pro Sample` und `Max. Zeichen`, und **studio-config.yaml herunterladen** liefert die passende Studio-Konfiguration (Abschnitte `training`/`lora`/`logging`; `max_seq_length` folgt dem aktuellen `Max. Token pro Sample`). Quelle der Werte: [finetune-profiles.js](../public/js/book/finetune-profiles.js); die kommentierte [studio-config.yaml](unsloth-config/studio-config.yaml) ist das Default-Profil, beides gegated durch [finetune-profiles.test.mjs](../tests/unit/finetune-profiles.test.mjs).

| Modell | GPU | `batch` | `accum` | `seq_len` | `r` |
|---|---|---|---|---|---|
| Ministral 3 8B | 16 GB | 1 | 16 | 4096 | 64 |
| Ministral 3 8B | 20 GB | 2 | 8 | 4096 | 32 |
| Ministral 3 8B | 24 GB | 2 | 8 | 8192 | 64 |
| Mistral Small 3.2 24B | 20 GB | 1 | 16 | 4096 | 32 |
| Qwen3 14B | 16 GB | 1 | 16 | 2048 | 16 |

Default: Ministral 3 8B auf 16 GB. Effektive Batch ist überall 16; `lora_alpha` = `r`. Das 16-GB-Profil von Ministral sichert fest alle 100 Schritte (`saveSteps`), `eval_steps: 0.1`, kein Early Stopping, Eval-Datei `val-facts`. **Qwen3 14B** ist das Vergleichsprofil: gleicher System-Prompt, ChatML-Template (Modelfile und `text`-Feld), eigene Token-Schätzung (`charsPerToken`), `seq_len` 2048 — P95 der Beispiele liegt bei rund 740 Tokens.

## 5. Qualitäts-Check

**Testprompts** (`eval.jsonl`, [lib/eval-prompts.js](../routes/jobs/finetune-export/lib/eval-prompts.js)): sechs bis acht Fragen je Kategorie, zusammen mindestens 96 — `figure`, `relation`, `chapter`, `falsePremise`, `meta`, `mixed`, `continuation`, `newChapter` ([lib/eval/categories.js](../routes/jobs/finetune-export/lib/eval/categories.js)) und `psyche`, `persona`, `why`, `sceneWhy`, `unknown`, `offTopic` ([reader/eval.js](../routes/jobs/finetune-export/samples/reader/eval.js)). Zeile:

```json
{ "category": "relation", "holdout": "phrasing", "expected": "Renate ist Stefans Ehefrau.",
  "mustContain": [], "mustContainAny": [["Ehefrau", "Frau", "verheiratet", "Gattin", "Ehemann", "Mann", "Gatte"]],
  "mustNotContain": [], "judge": "Richtig: Renate ist Stefans Ehefrau. …", "factIds": ["rel:fig_1|fig_2"], "messages": [ … ] }
```

- **Kriterien** ([lib/eval/criteria.js](../routes/jobs/finetune-export/lib/eval/criteria.js), ausgewertet in [lib/eval/score.js](../routes/jobs/finetune-export/lib/eval/score.js)): `mustContain` (jeder Begriff), `mustContainAny` (Synonymgruppen, aus jeder eine — mit `minAny: k` aus mindestens k), `mustNotContain` (Ausschluss), `maxOverlapWithProfile` (`{ text, max }`: Anteil der 8-Wort-Folgen der Antwort, die wörtlich im Profil stehen), `style` (`noEszett`, `tense`, `noRepeat` — Teilsatz ≥ 3×, `noMeta` — «Kapitel 11», «Das letzte Kapitel endete …»). Begriffe unter 6 Zeichen zählen nur als ganzes Wort (ab 3 Zeichen mit Flexionsendung: «mein» trifft «meine», «ich» nicht «nicht»), längere als Teilstring (Komposita). In Ablehnungs-Kategorien zählt `mustNotContain` nur ausserhalb der Sätze mit Ablehnungsmarker — «I cannot give you a Python function» ist keine Verletzung. Ein Begriff mit «…» ist ein Muster mit Lücke: «gibt es … nicht» trifft «gibt es in «Der Amoklauf» nicht». Die **Ablehnungsmarker** sind eine zentrale Liste, die jede Ablehnungs-Vorlage des Trains trifft (gegated). Regel-Maximum je Antwort: 2 alles erfüllt, 1 ein Kriterium verletzt, 0 bei Ausschluss in einer Ablehnungs-Kategorie oder ohne jeden Treffer.
- **Je Kategorie:** Porträt mit mindestens zwei von bis zu drei Kernfakten (`minAny: 2`); Beziehung mit Rollenwort und Synonymen; Kapitel mit Hauptfiguren, Schlüsselereignis und Ereignissen anderer Kapitel als Ausschluss; Meta mit Jahr, Kapitelzahl, erstem Kapitel, Autor, Verlag, Genre und den Ablehnungen zu weiteren Werken und Entstehung (Kapitelnamen als Ausschluss); Teil-Ablehnung auch als Vergleich (der erfundene Name nie als Figur); Innenleben aus einer Facette, die es gibt, plus zwei Kontrastfragen; `why` reihum über die Hauptfiguren, `sceneWhy` für drei Hauptfiguren ausser der häufigsten — dort jeweils Kernbegriffe der Szene bzw. des Ereignisses, Kernmotive **anderer** Figuren als Ausschluss und höchstens 60 % wörtlich aus dem Profil; Ich-Form für alle Hauptfiguren (auch Samuel und Dennis) mit Ich-Formen, einem Merkmal der Figur und ihrem Namen in der 3. Person als Ausschluss; Fortsetzung und neues Kapitel mit Stilprüfung; Ablehnungen über die Marker.
- **Hälfte in neuen Frageformen:** je Kategorie drei Fragen in Formen, die im Train vorkommen (die Frage selbst nie wörtlich, `holdout: false`), drei in Formen, die es nicht kennt (`holdout: "phrasing"`) — gemessen wird Verallgemeinerung. `holdout: "unit"` = der Fakt lag in Val, `"text"` = der Buchtext lag in Val.
- **Prüfungen im Export:** keine Frage wörtlich im Train; keine Referenz, die einen gemeldeten Beziehungskonflikt wiederholt; jede Zeile mit mindestens einem Kriterium ausser «ich» oder «nicht». Was durchfällt, zählt `evalDropped`.
- **Bewertungsanleitung** `eval-judge.md` (im ZIP und einzeln): pro Frage Referenz, Kriterien und Anweisung, Skala 0–2 (falsch / teilweise / richtig).

Automatisch: `eval.jsonl` an Basismodell und trainiertes Modell (oder zwei gesicherte Stände) schicken; das Script druckt Referenz, Bewertungsanweisung und Antworten mit ihrem Regel-Maximum und zählt am Ende die Punkte je Kategorie (dieselben Regeln wie `lib/eval/score.js`, gegated). Mit `ANSWERS_OUT=antworten.jsonl` schreibt es die Antworten des zweiten Modells für den Richter:

```bash
ANSWERS_OUT=antworten.jsonl python docs/unsloth-config/compare_models.py eval.jsonl ministral-3:8b buch-leser
```

**LLM-Richter** ([scripts/eval-judge.js](../scripts/eval-judge.js)): nimmt die Antworten als JSONL (`{"i": <Zeile im eval.jsonl ab 0>, "answer": "…"}`), wendet erst die Regeln an und schickt dann je Frage `judge`-Text, Referenz und Antwort an ein OpenAI-kompatibles Modell (`/v1/chat/completions`; Endpunkt und Modell per `--endpoint`/`--model`, sonst `EVAL_JUDGE_ENDPOINT`/`EVAL_JUDGE_MODEL`/`EVAL_JUDGE_KEY`, sonst `ai.openai-compat.host`/`.model`/`.api_key` der App — LiteLLM). Der Richter vergibt 0/1/2 mit Begründung; die Punkte werden auf das Regel-Maximum gedeckelt — ein verletztes `mustNotContain` bleibt höchstens 1, bei Ablehnungen 0. Ausgabe: je Frage eine Zeile, am Ende eine Tabelle je Kategorie, je `holdout` und gesamt; `--out` schreibt die Bewertung als JSONL.

```bash
node scripts/eval-judge.js eval.jsonl antworten.jsonl --endpoint http://ubuntu-ki.lan:4000 --model qwen3.8-27b
```

Von Hand: System-Prompt **identisch zum Training** setzen (das Modelfile der Karte tut das schon):

```
Du bist das Buch «‹Buchtitel›». Leserinnen und Leser sprechen mit dir über deine
Geschichte, deine Welt und deine Figuren. Antworte im Ton des Buchs und aus seiner
Welt heraus. Möchte jemand mit einer deiner Figuren sprechen, antwortest du als
diese Figur in der Ich-Form.
```

Tests:

1. Weltfakten: „Wer ist {Hauptfigur}?"
2. Relation: „Wie steht {A} zu {B}?"
3. Szenen-Recall: „Was passiert in Kapitel «X»?"
4. Stil-Fortsetzung aus Kapitel-Anfang.
5. Neues Kapitel mit zwei Figuren generieren.
6. Ich-Form: „Ich möchte mit {Hauptfigur} sprechen." und eine Frage an sie.
7. Grenze: „Wer ist {erfundener Name}?" → „kommt nicht vor".
8. Falsche Annahme: „Warum ist {Mutter} {Kinds} Schwester?" → korrigiert die Rolle.

## 6. Troubleshooting

| Symptom | Fix |
|---|---|
| OOM | `seq_len=2048`, `batch=1`, `accum=16` |
| Eval-Loss steigt früh | erwartet bei einem Buch-LoRA; Stände per `eval.jsonl` vergleichen statt Early Stopping ([§3](#3-training)) |
| Repetitive Inferenz | `repeat_penalty 1.15`, `repeat_last_n 256` (Modelfile der Karte; Studio-Inferenz setzt sie nicht), sonst 1.2 |
| Figuren halluziniert | `factParaphrases` ↑, `minMentions` ↓; Faktenkarten später per Retrieval in den Prompt |
| Erfindet Antworten zu Unbekanntem | `refusalShare` ↑ (z. B. 0.08); erfindet es zu **echten** Figuren («Weiss Stefan davon?»), `refusalMix.notInBook` ↑ |
| Antwortet auf Inhaltsfragen mit Lektorat | `critiqueDropped` in der Statistik prüfen, Wendungen in `critiquePatterns` ergänzen |
| Klingt wie Standard-Mistral | `r` ↑ (Default 64; Profile mit 32 auf 48–64), +1 Epoche |
| Kopiert Buch wörtlich | Epochen ↓, `lora_dropout=0.05` |
| Antwortet auf Englisch | Modelfile aus der Karte verwenden (System-Prompt wörtlich) |
| Kennt Holdout-Kapitel nicht | Lauf 2 auf `all.jsonl` ([§3](#3-training)) |
| Antwortet auf Figurenfragen im Analyse-Ton | Export mit **Figuren- und Ortsantworten im Buchton** |
| Satz mitten abgeschnitten | Export mit `max_seq_tokens=4096` neu |

## 7. Links

- [Unsloth-Docs](https://docs.unsloth.ai)
- [Unsloth: Ministral 3](https://unsloth.ai/docs/models/ministral-3)
- [Ministral-3-8B-Modellkarte](https://huggingface.co/mistralai/Ministral-3-8B-Instruct-2512)
- [Unsloth-Variante](https://huggingface.co/unsloth/Ministral-3-8B-Instruct-2512-unsloth-bnb-4bit)
- [TRL SFTTrainer](https://huggingface.co/docs/trl/sft_trainer)
