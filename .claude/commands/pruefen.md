---
description: Ein Feature oder einen Bereich auf Fehler, Lücken und Struktur prüfen — standardmässig schlank (1–2 Sonnet-Agenten), mit «gründlich» als tiefer Mehr-Agenten-Lauf. Verwenden, wenn der User «X reviewen», «Code analysieren», «Fehler finden und Verbesserungen vorschlagen» oder «Lücken identifizieren» schreibt. Nicht für eine einzelne Design- oder Abstandsfrage, einen einzelnen gemeldeten Fehler oder den Release-Diff (macht /release).
argument-hint: "<Feature | Datei | commits [n]> [gründlich]"
---

Du prüfst: **$ARGUMENTS** (leer ⇒ den im Gespräch genannten Bereich, sonst die Commits seit dem vorletzten `v*`-Tag).

Das Ziel sind **echte Fehler, die Nutzer treffen**, und kurz danach Code, der den nächsten Fehler einlädt. Standard ist der **schlanke Lauf**: wenige Agenten auf `sonnet`, keine Zusatzrunden, keine Pflicht-Prod-Analyse. Den **gründlichen Lauf** (letzter Abschnitt) fährst du nur auf ausdrücklichen Wunsch («gründlich prüfen», «tief prüfen», `gründlich` oder `--tief` im Argument). Bis zur Auswahl in Schritt 6 nur lesen, nichts ändern.

## 1. Umfang

- Doku des Bereichs (Doku-Index in [CLAUDE.md](../../CLAUDE.md)) und die `CLAUDE.md` der beteiligten Ordner lesen — gezielt die Abschnitte zum Bereich. Editor, Chat oder Kommentar-Oberfläche gemeint? Welche genau. Gehört der Bereich zu einem stabilisierten Modul, [docs/stabilisiert.md](../../docs/stabilisiert.md) beachten.
- **Dateien auflisten**, mit Zeilenzahl, über die beteiligten Schichten (`db/`, `routes/`, `lib/`, `public/js/`, Prompts, Partials). Von den bekannten Dateien aus den Importen, Routen, Events und State-Namen folgen, nicht das halbe Repo auflisten.
- **Schon Entschiedenes sammeln:** Memory zum Bereich, «Eigenbau» in [docs/architektur.md](../../docs/architektur.md#eigenbau-statt-library--bewusst), Begründungen im Doc. Es wird nur mit neuen Tatsachen wieder aufgerollt.

## 2. Prod nur bei Hinweis oder Wunsch

Im schlanken Lauf **kein Prod-Zugriff**. Prod nur, wenn der User es verlangt, ein konkreter Fehlerhinweis von Prod vorliegt oder ein belegter Befund eine Bestandsfrage aufwirft («hat das bei Nutzern schon Daten verändert?»):

- Dann gezielt und nur lesend (`sqlite3 -readonly`): `npm run glitchtip` oder Prod-Log nach dem Bereich, oder **eine** zählende Abfrage zur betroffenen Tabelle oder Spalte. Nicht alle aktiven Bücher aller Nutzer durchgehen und Einträge stichprobenartig lesen.
- Nutzung ([docs/usage-events.md](../../docs/usage-events.md)) nur auswerten, wenn die Frage «wird das benutzt?» für den Befund zählt.
- Es sind private Texte: im Bericht nur zitieren, was der Beleg braucht, nichts davon (auch keine Namen) in Dateien, Tests oder ins Repo. Agenten bekommen Grössen und Form der Daten, keine Textstellen. Wenn Prod nicht geprüft wurde und es für einen Befund relevant wäre, steht das unter «Nicht geprüft».

## 3. Prüfen (schlank)

**Umfang bestimmt die Form:**

- **Unter etwa 400 Zeilen:** die Sitzung prüft selbst, ganz ohne Subagenten.
- **Bis etwa 2000 Zeilen:** **ein** Agent mit den Linsen **Fehler** und **Daten und Gleichzeitigkeit**.
- **Grösser oder breit über UI, Jobs und DB verteilt:** **zwei** Agenten — einer **Fehler** (Kern-Dateien), einer **Daten und Gleichzeitigkeit** samt Nahtstellen über den ganzen Bereich.

Agenten in einer Nachricht starten: `Agent` mit `subagent_type: "bereich-review"`, **`model: "sonnet"`**, ohne `isolation` ([bereich-review.md](../agents/bereich-review.md)). Kennt die Sitzung den Typ nicht, `general-purpose` mit `model: "sonnet"` und dem Auftrag, zuerst diese Agent-Datei zu lesen und zu befolgen. Jeder bekommt Linsen, Dateiliste, einen Satz zum Zweck des Bereichs und die Liste des Entschiedenen — **keine eigenen Vermutungen**. Struktur und Bedienung am Code nimmt der Agent nur aus dem ohnehin Gelesenen mit (keine eigene Linse, keine Playwright-Bilder, kein eigener Server).

**Laufen Agenten, liest die Sitzung denselben Code nicht parallel**, sondern wartet auf die Ergebnisse. Prüft sie ohne Agenten selbst, verfolgt sie die wichtigsten ein bis zwei Abläufe vom Klick bis zur DB und zurück und wendet die [typischen Bruchstellen](../../docs/review-bruchstellen.md) an. **Why:** der grösste Teil des Verbrauchs fällt in der Hauptsitzung an, nicht in den Agenten; jede dort gelesene Datei wird bei jedem weiteren Call mitbezahlt.

**Keine Zusatzrunden:** kein Abdeckungs-Nachvergeben für ungelesene Restdateien, keine zweite Runde, kein extra Fix-Review-Agent. Was ein Agent offen lässt, liest die Sitzung nur, wenn es einen konkreten Verdacht trifft.

## 4. Jeden Verdacht widerlegen, bevor er in den Bericht kommt

Das macht die **Sitzung selbst** — ohne Widerleger-Agenten, und nur für **schwere und mittlere** Befunde. Leichte kommen ungeprüft als Verdacht in den Bericht, je eine Zeile:

- **Fehler:** Aufrufer im Ausschnitt lesen, prüfen, ob eine andere Schicht den Fall abfängt. Skript im Wegwerf-Ordner (`$(mktemp -d)`) nur, wenn es den Befund entscheidet. «Gibt es nicht» gilt erst nach Suche in JS, Partials und `index.html`.
- **Geschwisterstellen:** eine kurze `command grep`-Suche nach dem Fehlermuster in der App, Treffer im Ausschnitt prüfen.
- **Umbauten und Lücken:** nur aufnehmen, wenn der Nutzen konkret und der Aufwand klein bis mittel ist (zusammen höchstens drei). Was sich weder belegen noch widerlegen lässt, steht als Verdacht — oder fällt weg, wenn der Nutzen nicht trägt.

## 5. Bericht

Kompakt halten:

1. **Urteil** in zwei Sätzen.
2. **Fehler** (belegt), das Schwerste zuerst: Datei:Zeile, Auslöser, was der Nutzer sieht, Fix.
3. **Verdacht** (nicht belegt): was zum Beleg fehlt.
4. **Umbauten und Lücken** zusammen höchstens drei: Fundstellen, Nutzen, Aufwand, Risiko — weglassen, wenn nichts Tragendes dabei ist.
5. **Nicht geprüft**, nur wenn relevant (z. B. «Prod nicht geprüft» bei offenem Bestandsverdacht).

## 6. Auswahl und Umsetzung

Fragen, welche Punkte umgesetzt werden (`AskUserQuestion`, Empfehlung zuerst). Empfohlen werden nur die belegten schweren und mittleren Fehler, nicht «alles». Hat der User nur eine Analyse verlangt, endet der Lauf mit dem Bericht. Ist die Auswahl gross (mehr als etwa fünf Punkte oder ein Umbau über mehrere Schichten), vorschlagen, sie in einer frischen Sitzung umzusetzen, mit dem Bericht als Übergabe. Fehler und Umbauten getrennt:

- **Fehler:** roter Test → Fix → Geschwisterstellen → `npm run test:affected -- <dateien>`.
- **Umbau:** ohne Verhaltensänderung. Fehlt ein Test für das heutige Verhalten, zuerst einen grünen schreiben, dann umbauen; alle Verwender umstellen, die alte Kopie löschen.
- Den eigenen Diff liest danach die Sitzung selbst gegen `git diff` — kein frischer Review-Agent dafür.

Lehnt der User einen Vorschlag ab, den Entscheid mit Grund im Memory festhalten, damit der nächste Lauf ihn nicht wieder bringt.

## Gründlich-Modus (nur auf ausdrücklichen Wunsch)

Wenn der User «gründlich prüfen», «tief prüfen» oder `gründlich` verlangt, darf es mehr kosten und tiefer gehen — Agenten laufen trotzdem auf `sonnet` (ausser der User verlangt ausdrücklich das Sitzungsmodell):

- **Prod** breiter erlaubt: Glitchtip und Prod-Log, Bestandsgrössen und Stichproben in aktiven Büchern (readonly, Datenschutzregeln aus Schritt 2 gelten).
- **Agenten:** Pakete à Richtwert 1500 Zeilen (Linse Fehler), dazu je ein Agent für **Daten und Gleichzeitigkeit** und **Struktur** und — falls Oberfläche — **Bedienung und Lücken** (Laufzeitprüfung mit Playwright über zwei bis vier gezielte Ansichten, volle Matrix nur auf ausdrücklichen Wunsch). Höchstens sechs Agenten gleichzeitig.
- **Runden und Gegenprüfung:** Abdeckung abgleichen; eine zweite Runde nur auf Pakete mit belegten schweren Fehlern. Schwere Befunde und grosse Umbauten dürfen zusätzlich von einem frischen `general-purpose`-Agenten (`model: "sonnet"`, nur lesend) widerlegt werden, der nur Datei:Zeile und Behauptung bekommt.
- Nach Umsetzung (Schritt 6) darf ein frischer `bereich-review`-Agent (`model: "sonnet"`, Linse Fehler, Paket = geänderte Dateien) den eigenen Diff (`git diff`) lesen.
