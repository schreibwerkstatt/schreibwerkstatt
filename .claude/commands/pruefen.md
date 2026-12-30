---
description: Ein Feature oder einen Bereich gründlich reviewen — Fehler, Lücken, Code-Smells, Generalisierung, Refactoring, Bedienung. Verwenden, wenn der User «X reviewen», «Code analysieren», «Fehler finden und Verbesserungen vorschlagen» oder «Lücken identifizieren» schreibt. Nicht für eine einzelne Design- oder Abstandsfrage, einen einzelnen gemeldeten Fehler oder den Release-Diff (macht /release).
argument-hint: "<Feature | Datei | commits [n]>"
---

Du prüfst: **$ARGUMENTS** (leer ⇒ den im Gespräch genannten Bereich, sonst die Commits seit dem vorletzten `v*`-Tag).

Das erste Ziel sind **echte Fehler, die Nutzer treffen**, das zweite ein Code, der den nächsten Fehler nicht einlädt. Gründlichkeit geht vor Tokens. Bis zur Auswahl in Schritt 6 nur lesen, nichts ändern.

## 1. Umfang

- Doku des Bereichs lesen (Doku-Index in [CLAUDE.md](../../CLAUDE.md)) und die `CLAUDE.md` der beteiligten Ordner. Editor, Chat oder Kommentar-Oberfläche gemeint? Welche genau. Gehört der Bereich zu einem stabilisierten Modul, gilt [docs/stabilisiert.md](../../docs/stabilisiert.md).
- **Alle Dateien auflisten**, mit Zeilenzahl, über alle Schichten: `db/`, `routes/`, `lib/`, `public/js/`, Prompts, Partials, CSS, i18n, Tests. Von den bekannten Dateien aus den Importen, Routen, Events und State-Namen folgen; die Dateinamen allein verraten nicht alles.
- **Schon Entschiedenes sammeln:** Memory zum Bereich, «Eigenbau» in [docs/architektur.md](../../docs/architektur.md#eigenbau-statt-library--bewusst), Begründungen im Doc. Es wird nur mit neuen Tatsachen wieder aufgerollt. Das gilt für Entscheide, nicht für Code: Ein früher geprüfter Bereich wird wieder ganz gelesen.

## 2. Prod zuerst — bei jedem Lauf

Das macht die Sitzung selbst, nur lesend (`sqlite3 -readonly`); die Agenten haben keinen Prod-Zugriff.

- **Fehler:** `npm run glitchtip` und das Prod-Log nach dem Bereich durchsuchen.
- **Echte Bestände:** die aktiven Nutzer und ihre Bücher bestimmen (Nutzerprofile im Memory, dazu die jüngste Aktivität in der DB) und den Bereich in **jedem ihrer aktiven Bücher** ansehen, nicht nur im grössten: Wie viele Einträge, welche Felder sind gefüllt oder leer, was sieht falsch, doppelt, verwaist oder veraltet aus? Einige Einträge wirklich lesen und gegen den Text halten, Zählen allein zeigt keinen falschen Inhalt.
- **Nutzung:** Was wird benutzt, was nie, wo bricht ein Ablauf ab ([docs/usage-events.md](../../docs/usage-events.md))? Bei wenigen Fällen die Zahl nennen, keine Quote.
- **Zurück zu den Daten:** Für jeden belegten Fehler aus Schritt 3 auf Prod auszählen, ob und bei wem er schon Spuren hinterlassen hat. Braucht der Bestand eine Reparatur, steht das beim Fix; geschrieben wird auf Prod nur auf Auftrag.

Es sind private Texte: im Bericht nur zitieren, was der Beleg braucht, nichts davon (auch keine Namen) in Dateien, Tests oder ins Repo. Agenten bekommen Grössen und Form der Daten, keine Textstellen. Ist Prod nicht erreichbar, steht das unter «Nicht geprüft».

## 3. Prüfen lassen und selbst prüfen

**Verteilen.** Agenten in einer Nachricht starten: `Agent` mit `subagent_type: "bereich-review"` ([bereich-review.md](../agents/bereich-review.md)), ohne `isolation` und ohne `model`. Kennt die Sitzung den Typ nicht, `general-purpose` mit dem Auftrag, zuerst diese Datei zu lesen und zu befolgen.

| Linse | Anzahl | Auftrag |
|---|---|---|
| **Fehler** | je Paket einer | Paket = zusammengehörende Dateien quer durch die Schichten, Richtwert 1500 Zeilen; jede Datei liegt in genau einem Paket |
| **Daten und Gleichzeitigkeit** | einer | ganzer Bereich: jeder Schreibweg, Wechsel während eines Requests, zweiter Tab, offline, Rechte, Export/Import |
| **Struktur** | einer | ganzer Bereich samt Nachbarn, die dasselbe tun |
| **Bedienung und Lücken** | einer, falls Oberfläche dabei | die laufende App und der Ablauf des Schreibenden |

Höchstens acht zugleich, weitere Pakete in einer zweiten Welle. Unter 400 Zeilen genügen zwei Agenten: einer für beide Fehler-Linsen, einer für Struktur und Bedienung. Jeder bekommt Linse, Dateiliste, einen Satz zum Zweck des Bereichs, die Grössen aus Prod und die Liste des Entschiedenen, aber **keine eigenen Vermutungen**: Sie lenken den Blick auf das, was du schon siehst.

**Selbst** verfolgt die Sitzung unterdessen die zwei, drei wichtigsten Abläufe vom Klick bis zur DB und zurück. Typische Bruchstellen:

- Buch-, Abschnitts- oder Kartenwechsel, während ein Request läuft (die alte Antwort überschreibt neue Daten)
- Klickpfad: jeden Aufruf im Handler der Reihe nach verfolgen, welchen State er setzt und **zurücksetzt** (Root, Store, Karte, Events). Hebt ein späterer Aufruf auf, was ein früherer gesetzt hat? Passt der Endzustand zur Beschriftung des Knopfs?
- Doppelklick, zweiter Tab, zweites Gerät, offline, abgelaufene Sitzung
- leerer, sehr grosser oder fremder Bestand; Umlaute, Emoji, NBSP; Mitternacht und Zeitzone
- Fehlerpfad: verschluckter `catch`, UI bleibt auf «lädt», Eingabe geht verloren
- Rechte: `guardBook` mit richtiger Rolle, IDs aus dem Body gegen das Buch geprüft
- Frontend und Server rechnen dasselbe verschieden; dieselbe Logik steht an zwei Orten

**Abdeckung abgleichen:** Jede Datei des Umfangs steht in einem Fehler-Bericht als «ganz gelesen». Was fehlt, neu vergeben oder selbst lesen; bricht ein Agent ab, sein Paket neu vergeben.

**Zweite Runde**, wenn die erste belegte Fehler gebracht hat: nach demselben Muster in der ganzen App suchen, und die Pakete mit den meisten Fehlern liest ein frischer Agent noch einmal. Er bekommt die gefundenen Fehler als «bekannt, nicht nochmals melden». **Why:** Fehler treten gehäuft auf, und ein zweiter Blick findet andere als der erste. Weitere Runden nur, solange noch schwere oder mittlere Fehler dazukommen.

## 4. Jeden Verdacht widerlegen, bevor er in den Bericht kommt

- **Fehler:** Aufrufer lesen, prüfen, ob eine andere Schicht den Fall abfängt, und den Fehler **ausführen**: kleines Skript im Scratchpad. Das gilt auch für die Befunde der Agenten; ihre Belege selbst nachlesen. «Gibt es nicht» gilt erst nach Suche in JS, Partials und `index.html`.
- **Schwere Befunde** (Datenverlust, Rechte, falsche Daten) und **grosse Umbauten** zusätzlich von einem frischen Agenten widerlegen lassen, einer für alle zusammen: `general-purpose` ohne `isolation`, nur lesend. Er bekommt Datei:Zeile und die Behauptung, nicht die Herleitung, und den Auftrag, sie zu widerlegen. **Why:** wer den Verdacht aufgestellt hat, übersieht beim Nachprüfen dieselbe Stelle. Bleibt es strittig, ist es ein Verdacht.
- **Umbauten:** alle Fundstellen selbst öffnen. Ändern sich die Kopien aus demselben Grund? Wenn nein, bleiben sie getrennt. Wird der Code danach wirklich kürzer oder die Regel an einem Ort erzwingbar? Wenn nein, streichen.
- Nichts still weglassen: Was sich weder belegen noch widerlegen lässt, ist ein Verdacht.

## 5. Bericht

1. **Urteil** in zwei Sätzen: Wie gut ist der Bereich, was ist das grösste Problem?
2. **Fehler** (nachgestellt), alle, das Schwerste zuerst: Datei:Zeile, Auslöser, was der Nutzer sieht, wie oft auf Prod schon passiert, Fix
3. **Verdacht** (nicht nachgestellt): was zum Beleg fehlt
4. **Umbauten**, höchstens fünf: Fundstellen, Zielform, was dort schon auseinanderläuft oder als Nächstes bricht, Aufwand, Risiko
5. **Lücken und Bedienung**, höchstens fünf: je mit Nutzen für den Schreibenden
6. **Bewusst so lassen**: geprüfte Auffälligkeiten mit Begründung in einem Satz
7. **Nicht geprüft**, falls etwas fehlt

## 6. Auswahl und Umsetzung

Fragen, welche Punkte umgesetzt werden (`AskUserQuestion`, Empfehlung zuerst). Fehler und Umbauten getrennt:

- **Fehler:** roter Test → Fix → Geschwisterstellen → `npm run test:affected -- <dateien>`.
- **Umbau:** ohne Verhaltensänderung. Fehlt ein Test für das heutige Verhalten, zuerst einen grünen schreiben, dann umbauen; alle Verwender umstellen, die alte Kopie löschen. Wo die Kopie wiederkommen könnte, ein `*-single-place`-Gate ([DESIGN.md](../../DESIGN.md#ein-muster-ein-ort)).
- Den eigenen Diff liest danach ein frischer `bereich-review`-Agent (Linse Fehler, Paket = geänderte Dateien, Vergleich mit `git diff`).

Lehnt der User einen Vorschlag ab, den Entscheid mit Grund im Memory festhalten, damit der nächste Lauf ihn nicht wieder bringt.
