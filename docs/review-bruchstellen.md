# Typische Bruchstellen

Checkliste für jedes Review: `/pruefen`, `/release` und die Agenten [bereich-review](../.claude/agents/bereich-review.md) und [release-review](../.claude/agents/release-review.md) wenden sie der Reihe nach an. Neue Punkte nur hier eintragen.

## Ablauf und Zustand

- Buch-, Abschnitts- oder Kartenwechsel, während ein Request läuft (die alte Antwort überschreibt neue Daten)
- Klickpfad: jeden Aufruf im Handler der Reihe nach verfolgen, welchen State er setzt und **zurücksetzt** (Root, Store, Karte, Events). Hebt ein späterer Aufruf auf, was ein früherer gesetzt hat? Passt der Endzustand zur Beschriftung des Knopfs?
- Doppelklick, zweiter Tab, zweites Gerät, offline, abgelaufene Sitzung
- leerer, sehr grosser oder fremder Bestand; Umlaute, Emoji, NBSP; Mitternacht und Zeitzone
- Fehlerpfad: verschluckter `catch`, UI bleibt auf «lädt», Eingabe geht verloren
- Rechte: `guardBook` mit richtiger Rolle, IDs aus dem Body gegen das Buch geprüft
- Frontend und Server rechnen dasselbe verschieden; dieselbe Logik steht an zwei Orten

## Im Code

- fehlendes `await`
- `0` oder `''` als «fehlt» behandelt; ID als String gegen Zahl verglichen
- `truncated` nicht vor `parseJSON` geprüft
- mehrere zusammengehörende Schreibzugriffe ohne Transaktion
- synchrone Arbeit über 50 ms am grössten Buch
- Listener, Timer oder globales CSS ohne Abbau
- unescaptes `x-html`
