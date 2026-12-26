---
description: Neues Feature nach dem CLAUDE.md-Rezept anlegen (Job/Karte/Registry/i18n/Migration/Tests)
argument-hint: "[Feature-Beschreibung]"
allowed-tools: Read, Edit, Write, Grep, Glob, Bash(npm run test:affected:*), Bash(npm run test:smoke), Bash(npm run test:imports), Bash(npm run squash:regen), Bash(git status:*)
---

Du legst ein neues Feature an: **$ARGUMENTS**

Diese Datei gibt nur die Reihenfolge vor. Die Rezepte stehen in den verlinkten Kontextdateien und gelten dort: **lesen, dann abarbeiten**, nicht aus dem Gedächtnis.

## 1. Scope klären (zuerst)

- **Gibt es das schon?** Doku-Index in [CLAUDE.md](../../CLAUDE.md) und Code durchsuchen (JS, Partials, `index.html`): erweitern geht vor neu bauen.
- **Editor, Chat oder Kommentar-Oberfläche** betroffen? Die Ausprägung benennen, bei Unklarheit fragen (CLAUDE.md, „Bevor du anfängst").
- **Stabilisiertes Modul** betroffen? Dann gilt [docs/stabilisiert.md](../../docs/stabilisiert.md).
- Offene Entscheidungen gebündelt per `AskUserQuestion`, Empfehlung zuerst.

Dann nur die zutreffenden Teile aus Schritt 2, in dieser Reihenfolge.

## 2. Bauen

| Teil | Wann | Rezept |
|---|---|---|
| Schema | neue Tabelle/Spalte | `/migration`; neues Buchfeld: [db/CLAUDE.md](../../db/CLAUDE.md) |
| KI-Job | alles, was KI aufruft oder lange läuft | [routes/jobs/CLAUDE.md](../../routes/jobs/CLAUDE.md) „Neuen KI-Job anlegen", Prompt: [public/js/prompts/CLAUDE.md](../../public/js/prompts/CLAUDE.md) |
| Route | neuer Endpunkt | [routes/CLAUDE.md](../../routes/CLAUDE.md) (`guardBook`, Logging-Context) |
| Karte | neue Hauptansicht | [public/js/cards/CLAUDE.md](../../public/js/cards/CLAUDE.md) „Neue Karte anlegen", Ebene des States: [docs/state-modell.md](../../docs/state-modell.md) |
| UI | jede sichtbare Änderung | Muster in [DESIGN.md](../../DESIGN.md) suchen, bevor eines entsteht; Pflicht-Komponenten: [public/CLAUDE.md](../../public/CLAUDE.md), Styles: [public/css/CLAUDE.md](../../public/css/CLAUDE.md) |

Immer: „Immer gültig" in [CLAUDE.md](../../CLAUDE.md) (i18n in beiden Locales, Content-Store-Facade, `escHtml`, LOC-Caps).

## 3. Prüfen

- Tests zum Feature schreiben (Unit für Logik, Integration für API/Job mit Mock-AI, E2E/Smoke für UI): [docs/testing.md](../../docs/testing.md).
- `npm run test:affected -- <geänderte Dateien>`; neue Karte zusätzlich `npm run test:smoke`. Die volle Unit-Suite fährt der Stop-Hook.
- Doku des Bereichs nachführen, neues Doc in den Doku-Index.

## 4. Abschluss

Knapp melden: umgesetzte Teile, Dateien, Testergebnis, offene Punkte (z.B. fehlende E2E). **Nicht** committen.
