# Semantisches Active Learning

Kontobezogenes, buchübergreifendes Lernen aus **explizitem Nutzerfeedback** für semantische Konsumenten. Die Modelle kalibrieren Treffer und Vorschläge; sie schreiben weder Manuskript noch Beat-/Motiv-Status und trainieren weder Embeddings noch ein Sprachmodell. Die Retrieval-, Rerank- und Fachregeln bleiben Cold-Start-Fallback und laufen vor dem gelernten Gate.

## Vier Lernaufgaben

| `task` | Sichtbare Bewertung | Laufzeit-Integration |
|---|---|---|
| `search` | Daumen an Freitext- und «ähnliche Stellen»-Treffern der semantischen Suche sowie im Referenz-Reiter «Verwandt» | [routes/search.js](../routes/search.js): `decorateSemanticHits`, nach aktivem Qualitäts-Gate gelernte Nachordnung |
| `beat` | «Beleg stimmt / stimmt nicht» je Fundstelle im Beat-Popover | [routes/jobs/beat-anchor.js](../routes/jobs/beat-anchor.js): kontospezifisches Gate nach Cosinus-, Rerank- und Dominanzfiltern; verworfene Fundstellen werden ausgeblendet gespeichert |
| `motif` | «Beleg stimmt / stimmt nicht» je Motiv-Fundstelle | [routes/jobs/motif-scan.js](../routes/jobs/motif-scan.js): Gate nur für semantische Treffer, ausgeblendet gespeichert; ein wörtlicher Trigger auf derselben Stelle ist ungegatet und macht sie wieder zum Beleg |
| `redundancy` | Dublette bestätigen / Paar ignorieren; Figuren-Merge zählt als positives Label | [routes/jobs/redundancy.js](../routes/jobs/redundancy.js) + [routes/redundancy.js](../routes/redundancy.js): gelernte Nachordnung und Filter, vorhandene Dismissals werden importiert |

Gemeinsame Mechanik und Optik ist **eine** Alpine-Direktive `<span x-semantic-feedback="hit.feedback"></span>` ([public/js/semantic-feedback.js](../public/js/semantic-feedback.js), [components/semantic-feedback.css](../public/css/components/semantic-feedback.css), Pattern [DESIGN.md](../DESIGN.md#semantisches-treffer-feedback). Erneuter Klick auf denselben Daumen löscht das Label. Jede Feedback-Antwort trägt den Lernstand der Aufgabe (`progress`: Labels, verschiedene Anfragen, Schwellen, aktiv); die Direktive zeigt ihn nicht an — ein gelungener Daumen meldet sich nur über den gedrückten Knopf, eine Textzeile daneben liesse die Trefferliste springen. Den Lernstand zeigen Profil und Admin-Tab (unten). Ein hoher Unsicherheitswert markiert besonders lernwertige Treffer: mit aktivem Modell die Nähe zur Schwelle, im Cold Start die Mitte der Trefferliste (die Spitze ist fast immer relevant, das Ende fast nie — dort liegt die Grenze der bisherigen Regel). Den Lernstand zeigt **eine** Direktive `x-semantic-learning-status` ([public/js/semantic-learning-status.js](../public/js/semantic-learning-status.js)) je Aufgabe mit Labels, Aktivierung, F1, Baseline und Schwelle, an zwei Orten:

- **Profil, Reiter «Lernstand»** ([user-settings-learning.html](../public/partials/user-settings-learning.html)): das eigene Konto, `GET /semantic-learning/status`.
- **Admin-Tab «Semantik»** (`x-semantic-learning-status.all`): ein Block je Konto mit Bewertungen unter der aktuellen Modellversion, `GET /admin/semantic-learning/status` hinter `requireAdmin` ([routes/admin-semantic-learning.js](../routes/admin-semantic-learning.js)). Gelernt wird pro Konto — der Admin-Login hat in der Regel selbst keine Bewertungen, sein eigener Stand wäre leer. Antwortform beider Routen: [lib/semantic-learning/status.js](../lib/semantic-learning/status.js).

**Nicht Teil dieser vier Aufgaben:** Buchlandkarte/PCA, Chat-Antworten, spätere KI-Befunde und wörtliche FTS-Fallbacks. Sie messen andere Dinge oder liefern keine saubere Kandidatenwahrheit. Nichtklicks, Beat-Verwerfen und Chat-Daumen gelten ausdrücklich **nicht** als Trefferlabels.

## Metadaten und stabile Identität

- `semantic_feedback`: `user_email` CASCADE, `book_id` SET NULL, `task`, `model_key`, `query_hash`, `target_hash`, `label ±1`, `origin`, `features_json`, ISO-Zeitpunkte. Der Unique-Key über Konto/Buch/Aufgabe/Modellversion/Query-/Target-Hash hält gleiche Texte in verschiedenen Büchern unabhängig; erneutes Bewerten ersetzt nur das Label in diesem Scope.
- `origin` unterscheidet `explicit`, `dismissal` und `merge`. Ein Dismissal überschreibt nie eine bestehende `explicit`-/`merge`-Zeile (Upsert mit `WHERE`), sonst nähme «wieder anzeigen» sie mit. Das Zurücknehmen von Redundanz-Dismissals löscht ausschliesslich dismissal-abgeleitete Negativlabels; positive und explizite Bewertungen bleiben erhalten.
- `semantic_learning_models`: PK `(user_email, task, model_key)`, aktive Gewichte, Standardisierung, Bias, Schwelle und Validierungsmetriken. Das Training aggregiert die buchbezogenen Labels weiterhin kontobezogen über alle Bücher.
- `plot_beat_occurrences.learning_json` und `motif_occurrences.learning_json` bewahren Metadaten über den Full-Replace ihrer Fundstellen. Row-IDs sind keine Lernidentität.
- Gespeichert werden **keine Suchfragen oder Manuskripttexte**, sondern SHA-256-Hashes und numerische Merkmale. Target-Hashes beziehen sich auf den Live-Auszug, den der Autor tatsächlich bewertet. Redundanz-Paare sind A/B-stabil und enthalten zusätzlich eine Vorkommens-Marke: Buchposition und Chunk bei Abschnitten, öffentliche `fig_id` bei Figuren. Dadurch kollidieren text- oder namensgleiche Paare nicht.
- Gespeicherte Redundanz-Läufe behalten ihre ursprünglichen Kandidaten-Metadaten. Beim Lesen und Dismissal-Backfill werden nur aktuelles Label und aktives Modell derselben Modellversion angewandt; Rang, Kandidatenzahl, Kapitel- und Abstandsfeatures werden nicht aus einer ärmeren Einzelpaar-Sicht neu berechnet.
- Ältere Fundstellen ohne `learning_json` werden beim Lesen ergänzt und sind sofort bewertbar. Der nächste Scan schreibt die vollständige Kandidatenlage.
- Das Feedback reist im `.swbook`-Werk-Block mit und bleibt bei wiederholten Importen in Quell- und Zielbüchern unabhängig. Die Modellgewichte sind abgeleitet; der Import plant ihr Neu-Training für jeden tatsächlich restaurierten Modellschlüssel ein. Konto-Löschung entfernt beide Tabellen über FK-CASCADE.
- Neue Labels akzeptiert die Route nur für den aktuellen `model_key`. Historische Metadaten bleiben les- und löschbar, erzeugen aber keine Trainingsjobs für unbekannte Modellversionen.

Code: [db/semantic-learning.js](../db/semantic-learning.js), Migrationen **0383** (Feedback + Modelle), **0384** (Lernmetadaten an Fundstellen) und **0385** (`hidden` an Fundstellen), Laufzeit [lib/semantic-learning/runtime.js](../lib/semantic-learning/runtime.js).

## Ausgeblendete Fundstellen

Verwirft das gelernte Gate eine Beat- oder Motiv-Fundstelle, wird sie mit `hidden = 1` gespeichert statt weggelassen. Sonst sähe der User sie nie und könnte eine falsche Ablehnung nie mit 👍 korrigieren — das Modell bekäme nur noch Labels auf Fundstellen, die es ohnehin annimmt.

- **Kein Beleg, nirgends:** Drift-Badge und Beleg-Zahl, `top`/`bestRerank`, Ist-Dichte und Kapitelband der Motive, `occurrenceCount` an Figuren, Szenen-Links der Beats und jeder KI-Kontext (Plot-/Review-Kontext, Motiv-Konsistenz, Chat-Werkzeuge) lesen sie nie. Jede Leseabfrage auf `plot_beat_occurrences`/`motif_occurrences` filtert `o.hidden = 0` oder selektiert die Spalte und trennt im Code; Ausnahmen (Zeitpunkt des letzten Laufs, «lief der Scan») stehen begründet im Gate [hidden-occurrences-gate.test.mjs](../tests/unit/hidden-occurrences-gate.test.mjs).
- **Wo sichtbar:** Beat-Popover (`beatOccurrenceMap(..., { includeHidden: true })` nur im Board-Payload: `occ_hidden`, `occ_hidden_count`) und Motiv-Detail (`GET /motifs/:id/occurrences?hidden=1`, Zeilen mit `hidden: true`), jeweils eingeklappt unter den Belegen. Hat ein Beat nur ausgeblendete Fundstellen, öffnet das Drift-Badge das Popover.
- **Wirkung eines 👍:** `PUT /semantic-learning` setzt die Fundstelle sofort auf `hidden = 0` (Abgleich über `modelKey`/`queryHash`/`targetHash` in `learning_json`, nur Beats bzw. Motive des bewertenden Kontos: `unhideLearnedBeatOccurrences`, `unhideLearnedOccurrences`) und meldet `unhidden`. Popover (`promoteHiddenBeatOcc`) und Motiv-Detail (`unhideMotifOcc`) ziehen sie ohne Neuladen unter die Belege; im nächsten Lauf schützt das Label sie vor dem Gate. Ein 👎 blendet nichts aus — das tut erst der nächste Lauf mit aktivem Modell.

## Features und Modellversion

Die flache Feature-Version 1 enthält u. a. Baseline-Score, Cosinus, Rerank-Wert und deren Vorhandensein, Dominanzabstand, Abstand zum Besttreffer, Rang, Kandidatenzahl, Entitätstyp, Query-Länge, Beschreibungs-/Figuren-Scope sowie paarspezifische Merkmale (Kapitel, Seitendistanz, Namensüberlappung, Längenverhältnis). Unbekannte Werte werden verworfen, alle numerischen Merkmale sind gedeckelt. Cosinus wird auf 0…1 normalisiert; rohe Rerank-Logits behalten ihre Skala einschliesslich negativer und über 1 liegender Werte.

`model_key` bindet Feedback und Modell an **Feature-Version + Embedding-Modell + aktives Rerank-Modell**. Ein Modellwechsel beginnt deshalb bewusst wieder im Cold Start statt unvergleichbare Score-Skalen zu mischen.

Geteilte Definition: [lib/semantic-learning/shared.js](../lib/semantic-learning/shared.js).

## Training und Qualitäts-Gate

Nach jeder Bewertung wird der Job **`semantic-learning`** mit 12 s Entprellung über die Job-Queue eingeplant ([routes/jobs/semantic-learning.js](../routes/jobs/semantic-learning.js)); `POST /jobs/semantic-learning-train` startet denselben Lauf manuell. Ist bei Ablauf des Timers noch ein Lauf aktiv, wird ein Folgelauf eingeplant statt das neue Feedback zu verlieren. Der Timer lebt nur im Speicher: beim Start plant `resumeSemanticLearning` ([lib/startup.js](../lib/startup.js)) jedes Konto neu ein, dessen Modell nicht zum Feedback passt — neuere Labels als der letzte Lauf, eine andere Labelzahl (gelöscht) oder ein aktives Modell ohne verbliebene Labels (`listStaleTrainingAccounts`). Kein `callAI` und kein Embedding-Call; Modell-Klasse «ohne Modell» (`NO_AI_JOB_TYPES`).

[lib/semantic-learning/train.js](../lib/semantic-learning/train.js) trainiert eine deterministische **logistische Regression** pro Konto, Aufgabe und Modellversion:

1. Mindestens **20 Labels**, davon mindestens **5 positiv und 5 negativ**, und Labels aus mindestens **8 verschiedenen Anfragen** (`query_hash`: Suchfrage, Beat, Motiv). Treffer einer Anfrage teilen ihre Rangstruktur; aus ein, zwei Anfragen lernt das Modell diese Struktur auswendig. Status `insufficient_queries`, im Lernstand mit Anfragen-Zahl.
2. **5-fache Out-of-fold-Prüfung, nach Anfrage gruppiert:** alle Labels einer Anfrage liegen im selben Fold, sonst prüfte die Validierung Treffer, deren Geschwister im Training lagen, und fiele zu optimistisch aus. Gruppen werden nach Positivanteil, dann zeitlich (kleinste ID) reihum verteilt. Redundanz hat keine echte Anfrage (eine feste Pseudo-Anfrage je Art) — dort ist jedes Paar seine eigene Gruppe und die Anfragen-Grenze entfällt. Danach Fit über alle Labels, L2 = 0,1 (24 Merkmale gegen ab 20 Labels). Pro Aufgabe fliessen die neuesten **2’000 Labels** ein, ältere bleiben gespeichert.
3. Die Schwelle maximiert F1 bei mindestens **90 % Präzision**. Average Precision wird bei Gleichständen score-gruppenweise und damit reihenfolgeunabhängig berechnet. **Baseline je Skala:** `baseScore` ist je Trefferliste einheitlich, über Anfragen hinweg aber nicht (Reranker bei einer Anfrage ausgefallen → Cosinus statt Logit). Bei gemischten Skalen vergleicht die Baseline darum Quantile innerhalb der eigenen Skala (`baselineScores`) statt Rohwerte über beide — ein gemeinsamer Schwellwert machte sie künstlich schwach und den Modellgewinn scheinbar.
4. Aktiv nur bei echtem Gewinn gegen die bisherige Baseline: entweder F1 mindestens +0,02 oder Average Precision +0,02 bei nicht schlechterem F1.
5. Bei zu wenigen Daten, fehlender Präzision oder fehlendem Gewinn steht `active = 0`; die bisherigen Regeln bleiben unverändert.

Die Fits geben in kleinen Arbeitspaketen an den Event-Loop zurück und respektieren den Job-Abbruch. Ein explizit positives Label schützt eine Fundstelle vor späterem Herausfiltern durch dasselbe Modell. «Ignorieren» im Redundanz-Radar ist ein aufgabenspezifisches Negativlabel («gewollte Wiederholung»), kein universelles Urteil über semantische Ähnlichkeit. Beim Training werden noch im letzten Lauf vorhandene Dismissals einmalig mit ihren kanonischen Scan-Features ergänzt, ohne vorhandene Bewertungen zu überschreiben; Paare, deren gespeicherte Metadaten zu einer anderen Modellversion gehören, werden dabei übersprungen. Nach einem `.swbook`-Import wird nur für die hier aktive Modellversion neu trainiert.

**Basiswert:** `baseScore` nutzt je Trefferliste genau eine Skala — Reranker-Werte nur, wenn jeder Treffer einen trägt, sonst Cosinus bzw. Fusions-Score. `margin` gehört dem Treffer mit dem Bestwert, nicht dem ersten der Liste. **Nachtrag älterer Fundstellen** (ohne `learning_json`) rechnet über alle gespeicherten Fundstellen eines Beats/Motivs, nicht über die gefilterte Top-Liste, und läuft nur, wenn semantischen Zeilen Metadaten fehlen; Labels der Beat-Fundstellen werden einmal je Buch gelesen.

## Bekannte Grenzen / nächste Ausbaustufen

- Feedback entsteht an **gezeigten Kandidaten**. Vom Gate verworfene Beat-/Motiv-Fundstellen und Redundanz-Paare bleiben einblendbar; was die festen Fachfilter (Cosinus-, Rerank-, Dominanz-Tor) vorher verwerfen, sieht der User weiterhin nicht. Eine spätere Review-Queue soll gezielt Near-Boundary-Kandidaten vorlegen; Nichtklicks bleiben trotzdem keine Negativlabels.
- Quellen-Suche, Recherche-Links, Belegvorschläge, Figuren-/Orte-Suchen, agentische Chats und interne RAG-Kontexte sind noch nicht an das aktive Scoring angeschlossen. Für sie existiert mit `decorateSemanticHits` derselbe Integrationspunkt; ihre Labelbedeutung muss jeweils separat geprüft werden.
- Geometrische Ergebnisse der Buchlandkarte brauchen eigene Fragen («Bruchstelle stimmt», «Echo trifft zu») und gehören nicht in das Relevanzmodell.
- Der Trainings-Lauf wirkt auf Scans beim nächsten Lauf. Semantische Suchergebnisse und gespeicherte Redundanz-Läufe werden beim Lesen mit dem aktuellen Modell angereichert.

## Tests

- [tests/unit/semantic-learning.test.mjs](../tests/unit/semantic-learning.test.mjs): Metadaten, Buchtrennung, Paaridentität, Cold Start, Training/Baseline-Gate, Anfragen-Grenze und gruppierte Folds, Baseline je Skala, Cold-Start-Priorität, Nachholen nach Neustart, Gleichstände, Inferenz, Backfill, A/B-Identität, Rohlogits, Abbruch, Trainingsdeckel, ausgeblendete Beat-/Motiv-Fundstellen im Scan.
- [tests/unit/hidden-occurrences.test.mjs](../tests/unit/hidden-occurrences.test.mjs) + [hidden-occurrences-gate.test.mjs](../tests/unit/hidden-occurrences-gate.test.mjs): ausgeblendete Fundstellen zählen in keinem Leser, Board und Motiv-Detail bekommen sie auf Wunsch; jede Leseabfrage behandelt `hidden`. [hidden-occurrences-ui.test.mjs](../tests/unit/hidden-occurrences-ui.test.mjs): 👍 zieht die Fundstelle im Popover bzw. Motiv-Detail sofort unter die Belege; das Einblenden auf dem Server prüft [tests/integration/semantic-learning.test.js](../tests/integration/semantic-learning.test.js).
- [tests/e2e-app/semantic-feedback.spec.js](../tests/e2e-app/semantic-feedback.spec.js): Daumen im Beat-Popover, ausgeblendete Fundstellen über das Drift-Badge aufklappen und korrigieren, Lernstand im Profil-Reiter und im Admin-Tab (alle Konten).
- [tests/unit/plot-integrity.test.mjs](../tests/unit/plot-integrity.test.mjs): gespeichertes Beat-Feedback im echten Board-Payload.
- [tests/unit/redundancy-feedback.test.mjs](../tests/unit/redundancy-feedback.test.mjs): negatives Feedback ignoriert bei gleichen Target-Hashes das tatsächlich geklickte Paar.
- [tests/integration/semantic-learning.test.js](../tests/integration/semantic-learning.test.js): Route, Idempotenz, Löschen, Status, Admin-Status aller Konten (nur Admin), Buch-ACL, Modellschlüssel-Validierung und Scheduler-Folgelauf.
- Bestehende Beat-/Motiv-/Redundanz-Integrationstests decken die unveränderten Fallback-Pfade; [tests/integration/book-import.test.js](../tests/integration/book-import.test.js) prüft den Feedback-Roundtrip, unabhängige Re-Importe und die Trainingsanplanung.
- [tests/unit/plot-consistency-anchor.test.mjs](../tests/unit/plot-consistency-anchor.test.mjs) und [tests/unit/motiv-rerank-prompt.test.mjs](../tests/unit/motiv-rerank-prompt.test.mjs): schwache Belegmarker und Rerank-Werte in den Prompts; [tests/unit/motifs-db.test.mjs](../tests/unit/motifs-db.test.mjs) prüft die Rerank-Priorität der Belegauswahl.
