---
description: Ein Feature oder die letzten Commits auf Fehler prüfen — Befunde belegt, Verbesserungen getrennt
argument-hint: "<Feature | Datei | commits [n]>"
---

Du prüfst: **$ARGUMENTS** (leer ⇒ die Commits seit dem vorletzten `v*`-Tag).

Ziel sind **echte Fehler, die Nutzer treffen**, nicht eine lange Liste. Zuerst nur lesen, nichts ändern.

1. **Umfang.** Doku des Bereichs lesen (Doku-Index in [CLAUDE.md](../../CLAUDE.md)), dann alle Schichten auflisten: `db/`, `routes/`, `lib/`, `public/js/`, Partials, i18n, Tests. Editor, Chat oder Kommentar-Oberfläche gemeint? Welche genau. Gehört der Bereich zu einem stabilisierten Modul, gilt [docs/stabilisiert.md](../../docs/stabilisiert.md).
2. **Prod zuerst.** `npm run glitchtip` und das Prod-Log nach dem Bereich durchsuchen, bei Datenfragen die Prod-DB (`sqlite3 -readonly`). Was dort wirklich auftritt, steht im Bericht oben.
3. **Den Daten folgen**, vom Klick bis zur DB und zurück. An jeder Stelle fragen, was hier typischerweise bricht:
   - Buch-, Abschnitts- oder Kartenwechsel, während ein Request läuft (die alte Antwort überschreibt neue Daten)
   - Klickpfad: jeden Aufruf im Handler der Reihe nach verfolgen, welchen State er setzt und **zurücksetzt** (Root, Store, Karte, Events). Hebt ein späterer Aufruf auf, was ein früherer gesetzt hat? Passt der Endzustand zur Beschriftung des Knopfs?
   - Doppelklick, zweiter Tab, zweites Gerät, offline, abgelaufene Sitzung
   - leerer, sehr grosser oder fremder Bestand; Umlaute, Emoji, NBSP; Mitternacht und Zeitzone
   - Fehlerpfad: verschluckter `catch`, UI bleibt auf «lädt», Eingabe geht verloren
   - Rechte: `guardBook` mit richtiger Rolle, IDs aus dem Body gegen das Buch geprüft
   - Frontend und Server rechnen dasselbe verschieden; dieselbe Logik steht an zwei Orten
4. **Jeden Verdacht widerlegen, bevor er in den Bericht kommt.** Aufrufer lesen, prüfen, ob eine andere Schicht den Fall abfängt, und den Fehler **ausführen**: kleines Skript im Scratchpad oder roter Test. «Gibt es nicht» gilt erst nach Suche in JS, Partials und `index.html`.
   **Schwere Befunde** (Datenverlust, Rechte, falsche Daten) zusätzlich von einem frischen Agenten widerlegen lassen, einer für alle zusammen: `Agent` ohne `isolation`, nur lesend. Er bekommt Datei:Zeile und die Behauptung, nicht deine Herleitung, und den Auftrag, sie zu widerlegen. **Why:** wer den Code geschrieben oder den Verdacht aufgestellt hat, übersieht beim Nachprüfen dieselbe Stelle. Seine Belege selbst nachlesen; bleibt es strittig, ist es ein Verdacht.
5. **Bericht**, das Schwerste zuerst:
   - **Fehler** (nachgestellt): Datei:Zeile, Auslöser, was der Nutzer sieht, Fix
   - **Verdacht** (nicht nachgestellt): was zum Beleg fehlt
   - **Verbesserungen**: höchstens fünf, je mit Nutzen für den Schreibenden
   - Was geprüft wurde und in Ordnung ist, in einem Satz
6. Danach fragen, welche Punkte umgesetzt werden (`AskUserQuestion`, Empfehlung zuerst). Umsetzung je Fehler: roter Test → Fix → Geschwisterstellen → `npm run test:affected`.
