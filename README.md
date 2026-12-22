# schreibwerkstatt.app

Schreiben, Lektorat und Buchanalyse mit KI. Eigenständiger Node.js-Service, Multi-User mit Rollen-ACL pro Buch. Inhalte (Bücher/Kapitel/Abschnitte) liegen lokal in SQLite — keine externe Storage-Abhängigkeit. KI über Claude (Anthropic), lokal über Ollama oder jeden OpenAI-kompatiblen Endpunkt.

![Schreiben im Notebook-Editor](public/img/landing/schreiben.webp)

## Gehostete Version

Wer nicht selbst hosten will, kann die betriebene Instanz unter **[schreibwerkstatt.app](https://schreibwerkstatt.app)** nutzen — gleicher Stand wie dieses Repository, ohne eigene Installation, Reverse-Proxy-Konfiguration oder API-Keys. Zugang über Selbst-Registrierung mit Admin-Freigabe.

## Was die App kann

<p>
  <img src="public/img/landing/lektorat.webp" alt="Lektorat mit Befunden am Text" width="32%">
  <img src="public/img/landing/ueberblick.webp" alt="Stil-Heatmap je Kapitel" width="32%">
  <img src="public/img/landing/testleser.webp" alt="Testleser-Kommentare am Text" width="32%">
</p>

- **Schreiben** — drei Editoren: einzelner Abschnitt, Fokusmodus und das ganze Manuskript am Stück. Autosave, Offline-Modus, Revisionen, Rechtschreibung (LanguageTool), Diktat und Vorlesen.
- **KI-Lektorat und Chats** — Lektorat je Abschnitt und buchweit, dazu fünf Chats für Abschnitt, Buch, Recherche, Plot und Ideen.
- **Buchanalyse** — Figuren, Schauplätze, Szenen, Zeitstrahl, Kontinuität, Stil und Wortschatz, semantische Suche, Redundanz-Radar.
- **Werkstätten und Boards** — Figuren, Plot, Motive, Ideen, Recherche, Buchorganizer.
- **Zusammenarbeit** — Rollen pro Buch, Live-Abgleich zwischen Geräten und Mitautoren, Share-Links mit Leser-Kommentaren und Review.
- **Ausgabe** — PDF (PDF/A, PDF/X), EPUB, DOCX, Exposé, verlustfreie Buch-Migration (`.swbook`), Blog-Sync mit WordPress und HubSpot.

Die vollständige Übersicht mit Bildern steht unter **[schreibwerkstatt.app/funktionen](https://schreibwerkstatt.app/funktionen)**, die Fachkonzepte in [docs/](docs/), Neuerungen je Version in [changelog/](changelog/).

## Apps, Erweiterung und Integrationen

Apps und Erweiterung verbinden sich per Geräte-Token (**Profil & Einstellungen → Geräte**) mit deinem Konto, gehostet oder selbst betrieben. Die Home-Assistant-Integration braucht einen API-Token, den nur ein Admin ausstellt.

| Projekt | Wofür | Bezug |
|---|---|---|
| [focuseditor](https://github.com/schreibwerkstatt/focuseditor) | macOS-App für den Fokus-Editor, offline-fähig | [Mac App Store](https://apps.apple.com/app/id6797073919?mt=12) |
| [mobile](https://github.com/schreibwerkstatt/mobile) | Android-App zum Schreiben und Diktieren, offline-fähig | [APK unter Releases](https://github.com/schreibwerkstatt/mobile/releases/latest) |
| [browser-extension](https://github.com/schreibwerkstatt/browser-extension) | Chrome-Erweiterung: Webseiten als Recherche-Fundstück oder Quelle erfassen | [Chrome Web Store](https://chromewebstore.google.com/detail/kbekgjommnbkibdpdpdiaokcpnpiopdo) |
| [homeassistant](https://github.com/schreibwerkstatt/homeassistant) | Server-, Schreib- und KI-Kostenmetriken als Sensoren | HACS |

Schnittstelle und Versionsvertrag: [docs/clients.md](docs/clients.md), [contract/](contract/README.md).

## KI-Provider

Drei Provider, ein Vertrag ([docs/ai-providers.md](docs/ai-providers.md)): **Claude** (Anthropic, Default, mit Prompt-Caching), **Ollama** (lokal, ohne API-Kosten) und **OpenAI-kompatibel** (z.B. LiteLLM, LocalAI, vLLM). Der Admin wählt den Provider global und kann Usern eigene KI-Profile zuweisen. Wie gut kleine lokale Modelle die buchweiten Analysen tragen, hängt stark vom Modell und vom Kontextfenster ab.

## Selbst hosten

Voraussetzung: Node.js 24–26.

```bash
git clone https://github.com/schreibwerkstatt/schreibwerkstatt.git
cd schreibwerkstatt
cp .env.example .env   # SESSION_SECRET (32+ Hex) ist Pflicht, dazu ein Login-Weg (Admin-Bootstrap oder Google OAuth)
npm ci --omit=dev
node server.js         # http://localhost:3737
```

KI-Provider, Anmeldung und alle optionalen Dienste stellt danach die Admin-Konsole unter `/admin` ein, ohne Neustart. Betrieb, Reverse-Proxy und Backups: [docs/deployment.md](docs/deployment.md); separate Demo-Instanz: [docs/demo-hosting.md](docs/demo-hosting.md).

## Entwickeln

```bash
npm install && npm start   # Port 3737; LOCAL_DEV_MODE=true in .env überspringt die Anmeldung (nie in Produktion)
npm test                   # Import-Gate → Unit → Integration → E2E → Smoke (einmalig: npx playwright install chromium)
```

Einstieg in den Code: [docs/architektur.md](docs/architektur.md) (Routen, Modul-Cluster), [docs/jobs.md](docs/jobs.md) (KI-Job-Queue), [docs/erd.md](docs/erd.md) (Schema), [docs/testing.md](docs/testing.md) (welche Suite wann). Sicherheitslücken bitte nicht als Issue melden, sondern wie in [SECURITY.md](SECURITY.md) beschrieben.

## Lizenz

**GNU Affero General Public License v3.0 oder später** (AGPL-3.0-or-later) – siehe [LICENSE](LICENSE).
