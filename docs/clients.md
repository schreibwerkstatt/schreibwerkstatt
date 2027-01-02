# Clients (macOS, Android, Browser-Erweiterung)

Neben der Web-SPA gibt es drei Clients, die in eigenen Repos leben und denselben Server konsumieren — **zwei schreibende Offline-First-Editoren und eine erfassende Erweiterung**:

- **macOS** — [schreibwerkstatt-focuseditor](https://github.com/schreibwerkstatt/focuseditor): der Focus-Writer in einer WKWebView-Schale, die den Editor-Kern per OTA zieht (siehe [docs/focus-editor.md](focus-editor.md) → `setEditorHost()`/Bridge).
- **Android** — [schreibwerkstatt-mobile](https://github.com/schreibwerkstatt/mobile): native Mobile-App mit nativer Navigation/UI; der Schreibmodus selbst ist eine WebView, die denselben Editor-Kern per OTA zieht (eigenes Boot-HTML `assets/editor-host/host.html` + `editor-host.css`, Bundle-Load via `BundleManager`/`EditorViewModel`). Gleiche Auth + Sync.
- **Chrome** — `schreibwerkstatt-browser-extension`: erfasst beim Surfen Webseiten ins Recherche-Board bzw. in die Quellen-Bibliothek. **Kein Editor-Client** — kein Editor-Bundle, kein Sync, keine Presence, und nie in den Manuskripttext. Teilt mit den nativen Clients nur das Device-Token, und auch das mit engerem Scope. Eigener Abschnitt: „[Dritter Client](clients/erweiterung.md#dritter-client-browser-erweiterung-chrome-capture-scope)".

Diese Datei ist der **Überblick über die client-seitige Server-Schicht** (Auth, OTA, Sync, Presence, Release-Discovery). Der Editor-Kern selbst und die Bridge in fremde Schalen sind in [docs/focus-editor.md](focus-editor.md) dokumentiert; das Sync-/Konflikt-Modell der Seiten in [docs/notebook-editor.md](notebook-editor.md) (Block-Level-Merge).

> **SSoT des Editors bleibt dieses Repo.** Editor-Code lebt unter `public/js`, die Strings des Editor-Kerns unter `public/js/i18n`. Die Clients ziehen den Editor zur Laufzeit — sie sind nie seine Quelle. Die Oberflächen-Strings ihrer eigenen Schale (Settings, Toolbar, Login …) führen beide nativen Clients selbst, gebündelt mit der App; der Server liefert dafür nichts aus.

> **Maschinenlesbarer Vertrag: [contract/](../contract/README.md).** REST-Fläche als OpenAPI (`contract/openapi.json`, je Operation `x-clients`), Fixtures echter Antworten, Bundle-Vertrag (`editor-api.d.ts`, `editor-surface.json`), Versionen (`api`, `editorApi`) und der Ablauf einer Vertragsänderung über die Repos hinweg. Diese Datei erklärt das Warum; was ein Client dekodieren darf und muss, steht dort und ist geprüft.

## Inhalt

Aufgeteilt nach Themen; nur die Datei öffnen, um die es geht.

- **[Editor-Bundle, Sync, Ideen und Recherche in den Apps](clients/sync.md)** — OTA: Editor-Bundle (macOS + Android) · Sync & Presence (beide Clients) · Ideen (Android) · Recherche-Board (Android)
- **[Browser-Erweiterung und Fehlercodes](clients/erweiterung.md)** — Dritter Client: Browser-Erweiterung (Chrome, `capture`-Scope)

## Authentifizierung: Device-Token (`swd_…`)

Native Clients haben keine OAuth-Browser-Session, sondern authentisieren per **Device-Bearer-Token**.

- **Format** `swd_<32 Hex-Bytes>` ([db/device-tokens.js](../db/device-tokens.js)). Eigener Prefix, damit der Device-Pfad fremde `sw_…`-Tokens (`api_tokens`/Metrics) früh abweist.
- **Speicherung:** nur der SHA-256-Hash liegt in `device_tokens`. Der Klartext wird **genau einmal** bei `POST /me/device-tokens` zurückgegeben — danach nicht mehr rekonstruierbar.
- **Auflösung** ([lib/device-auth.js](../lib/device-auth.js) `tryDeviceAuth`): Anders als der admin-scoped Metrics-Bearer löst ein Device-Token auf den **echten User + dessen echte Rolle** auf und respektiert das Status-Gate (`suspended`/`deleted` → abgewiesen). Greift im globalen Auth-Guard ([server.js](../server.js)) — liefert es ein User-Objekt, wird der Request wie eine normale Session behandelt; sonst fällt der Guard auf 401/Redirect zurück.
- **Pflege** (Profil `/me`, Routen in [routes/usersettings/device-tokens.js](../routes/usersettings/device-tokens.js)):
  - `GET /me/device-tokens` — eigene Tokens auflisten
  - `POST /me/device-tokens` — Token ausstellen (gibt `plain_token` einmalig zurück). Body `{ device_name, platform?, kind? }`; `kind` wählt den Rechteumfang (siehe „Scopes" unten), unbekannte Art → `400 INVALID_VALUE` statt stiller Default. Ein Request, der **selbst per Device-Token** authentisiert ist, darf kein neues Token minten → `403 DEVICE_TOKEN_SELF_MINT_FORBIDDEN` (kein Token-Rollover ohne Browser-Login). Höchstens 50 nicht widerrufene Tokens je Konto, darüber `409 DEVICE_TOKEN_LIMIT`.
  - `POST /me/device-tokens/:id/revoke` — Soft-Revoke (`revoked_at`)
  - `DELETE /me/device-tokens/:id` — endgültig löschen
- **Nutzungs-Tracking:** jeder authentifizierte Request ruft `touchTokenUsage` → `last_used_at`, `last_used_ip`, `use_count +1` und persistiert die per `X-Client-Version` gemeldete Version (`COALESCE` hält den letzten bekannten Wert).
- **Admin-Übersicht:** [routes/admin-devices.js](../routes/admin-devices.js) (`GET /admin/devices`) listet alle Tokens user-übergreifend (Admin-Tab „Geräte"), inkl. Version → erlaubt Versionsskew gegen das neueste Release zu erkennen.
- **Ausnahme Demo-Zugang (Store-Reviews):** auf einer Demo-Instanz können die Tokens in der ENV festgenagelt werden (`DEMO_DEVICE_TOKEN`, `DEMO_CAPTURE_TOKEN` → [lib/demo-user.js](../lib/demo-user.js)#`ensureDemoTokens`, `db/device-tokens.js#upsertFixedDeviceToken`). **Why:** ein Store-Reviewer kommt sonst nicht in den Client — der normale Weg (Browser-Login → Profil → minten → kopieren) ist der Punkt, an dem eine Review als „App unbenutzbar" endet. Registriert wird beim **Serverstart**, denn diese Clients rufen die Login-Seite nie auf. Der Klartext steht in den Reviewer-Notes, die DB hält weiter nur den Hash; Format (`swd_` + 64 Hex) ist Pflicht und fail-closed. Die Scopes kommen aus `TOKEN_KINDS` — **kein** Sonderrechte-Pfad. Widerruf/Löschen dieser Rows über `/me/device-tokens` ist gesperrt (`403 DEMO_TOKEN_FIXED`), entzogen wird über die ENV. Betriebsregeln: [README.md](../README.md) → „Demo-Zugang".

### Scopes: was ein Token darf ([lib/device-scopes.js](../lib/device-scopes.js))

`device_tokens.scopes` ist **durchgesetzt**, nicht dekorativ: das Gate `deviceScopeGate` hängt im globalen Auth-Guard direkt hinter `tryDeviceAuth` und vor jedem Route-Mount ([server.js](../server.js)). Es greift **nur** bei Requests via Device-Token — Browser-Sessions und `api_token`-Requests (`/metrics`) haben ihr eigenes Rechtemodell.

| `kind` beim Ausstellen | Scopes | Wirkung |
|---|---|---|
| `device` (Default) | `content:read,content:write` | Unbeschränkt — die vollen Rechte des Users. Für macOS/Android, die das Manuskript bearbeiten. **Ungegated**, damit bereits ausgestellte Client-Tokens unverändert weiterlaufen. |
| `capture` | `content:read,capture:write` | Nur Erfassen — Lesen aus `READ_ALLOW`, Schreiben aus `CAPTURE_ALLOW` (Tabelle unten). Alles andere → `403 DEVICE_SCOPE_FORBIDDEN`. |

**Die Scopes wirken additiv, Lesen und Schreiben hängen an getrennten Listen** ([lib/device-scopes.js](../lib/device-scopes.js)):

| Scope | Öffnet | Endpunkte |
|---|---|---|
| `content:read` | `READ_ALLOW` (**nur** `GET`) | `GET /content/books`, `GET /research`, `GET /research/tags`, `GET /sources{,/pool,/stats,/lookup,/by-url}` |
| `capture:write` | `CAPTURE_ALLOW` (kein `GET`) | `POST /research`, `POST /research/:id/{image,doc}`, `POST /sources`, `POST /sources/:id/{link,doc}`, `POST /capture` |
| `content:write` | alles | ungegated |

> **Die Allowlisten sind Rechte-Listen, keine Routen-Listen.** Sie sagen, was ein Scope *darf* — nicht, was es *gibt*, und nichts über Parameter, Body oder Antwortform. Verbindlich für Client-Autoren sind die Endpunkte und Fehlercodes weiter unten („[Dritter Client](clients/erweiterung.md#dritter-client-browser-erweiterung-chrome-capture-scope)"); ein Muster in [lib/device-scopes.js](../lib/device-scopes.js) ist keine Zusage, dass der Pfad existiert.

**Why getrennt:** die Erweiterung fragt vor dem Erfassen „kenne ich diese Seite schon" — dafür soll kein Token nötig sein, das auch anlegen darf. Ein Token mit `content:read` allein ist damit ein echtes Nur-Lese-Token; die beiden ausstellbaren Arten tragen den Lese-Scope ohnehin, für sie ändert sich nichts. `READ_ALLOW` enthält ausschliesslich `GET`-Einträge — ein Schreib-Eintrag dort würde am `capture:write`-Gate vorbei schreiben lassen und ist durch [tests/unit/device-scopes.test.js](../tests/unit/device-scopes.test.js) verboten.

Für die Browser-Erweiterung ist `capture` **Pflicht**: sie lebt in fremden Tabs, und ein dort entwendetes Token darf nicht am Manuskript schreiben können. Ausgeschlossen sind damit u.a. `/content/books/:id/pages*`, `/book-editor/*`, `/me/*` (kein Weiter-Minten), `/admin/*`, `/jobs/*` (keine KI-Kosten auf Zuruf) und **jedes** `DELETE`.

Ein Token ohne einen der drei Scopes darf nichts (Deny-by-default) — die restriktive Richtung, falls später ein vierter Scope entsteht und dieses Modul dabei vergessen wird. Beide Allowlisten sind bewusst explizite Listen und keine Präfix-Muster; Pfade werden vorher kleingeschrieben und um einen Trailing-Slash normalisiert, weil Express case-insensitiv routet.

### Client-Selbstidentifikation (Header)

Pro Request, ergänzend zum statischen `device_tokens.platform`:

| Header | Zweck |
|--------|-------|
| `X-Client-Version` | persistiert in `device_tokens.client_version` (Versionsskew-Erkennung im Admin-Tab) |
| `X-Client-Platform` | Runtime-Plattform-Hinweis (`clientPlatform`) — korrekt auch, wenn dasselbe Token auf Mac + Android läuft |
| `X-Client-Device` | Runtime-Gerätename (`clientDevice`) |

`X-Client-Platform`/`-Device` beschreiben das **tatsächlich** anfragende Gerät und fließen ins Revision-Label (siehe `lib/content-store#_clientFromCtx`). Fehlen sie, fällt das Label auf die statischen Token-Felder zurück.

## Datenmodell

- **`device_tokens`** ([db/device-tokens.js](../db/device-tokens.js), ERD in [docs/erd.md](erd.md)) — die Bearer-Tokens. FK `app_users(email)` CASCADE, `token_hash` UNIQUE. Default-Scopes `content:read,content:write`.
- **`app_users_devices`** — Browser-/Geräte-Sessions (UUID `device_id`, Auto-Label aus UA). Trägt Multi-Device-Presence und `pages.last_editor_device_id` (wer eine Seite zuletzt von welchem Gerät editiert hat). **Nicht** zu verwechseln mit `device_tokens`: `app_users_devices` ist die Presence-/Audit-Identität (auch für Browser-Tabs), `device_tokens` ist der Auth-Credential der nativen Clients.

## Release-Discovery (Download-Hinweis im Profil + Landing)

Das Profil (`/me`) und die Landing-Page zeigen Logged-in-Usern bzw. Besucher:innen Installationsweg + Version der nativen Apps und der Chrome-Erweiterung. Alle Routen sind dünne Proxies mit In-Memory-Cache; **die Versionsquelle folgt dem Auslieferungsweg** — Store-App aus dem Store, Direkt-Download aus dem GitHub-Release:

| Plattform | Route | Lib | Weg + Versionsquelle |
|-----------|-------|-----|----------------------|
| macOS | `GET /content/macclient/release.json` | [lib/macclient-release.js](../lib/macclient-release.js) | Mac App Store (kein Direkt-Download); Version aus der iTunes-Lookup-API über [lib/appstore-lookup.js](../lib/appstore-lookup.js) |
| Android | `GET /content/android/release.json` | [lib/androidclient-release.js](../lib/androidclient-release.js) | `.apk` (Sideload); Version aus dem GitHub-Release |
| Chrome | `GET /content/extension/release.json` | [lib/extension-release.js](../lib/extension-release.js) | Chrome Web Store, `.zip` als Zweitweg; Version aus dem GitHub-Release |

- **Warum die macOS-Version nicht am GitHub-Tag hängt:** ohne Download-Asset gibt es dort nichts, woraus sich eine Version ableiten liesse, und eine getaggte, aber noch in Review hängende Version wäre die falsche Vergleichsgrösse — installieren kann man nur die freigegebene. Der generische GitHub-Fetcher [lib/github-release.js](../lib/github-release.js) bedient darum nur noch Android + Erweiterung.
- Wo es einen Direkt-Download gibt, verlinkt die UI direkt auf die GitHub-CDN-URL (kein Download-Proxy). Da die Client-Repos öffentlich sind, ist die Asset-URL selbst öffentlich; der Download wird nur Eingeloggten **angezeigt** (Anzeige-Gating, kein Hard-Gating).
- ETag = sha256(Version) → 304. Bei **macOS und Chrome** geht zusätzlich die Store-URL in den Hash: sie steht als `storeUrl` **immer** im Body (auch bei `available:false`, denn der Store darf nicht an einem Ausfall der Versionsquelle hängen), und ohne sie im ETag bekäme ein Client mit altem Cache-Body weiterhin ein 304. SSoT der URLs: `MAC_APP_STORE_URL` in [lib/macclient-release.js](../lib/macclient-release.js) bzw. `CHROME_STORE_URL` in [lib/extension-release.js](../lib/extension-release.js) — die Landing liest beide direkt.
- **`MAC_APP_STORE_URL` ist storefront-neutral** (`https://apps.apple.com/app/id…?mt=12`, kein `/ch/`-Pfad): Apple leitet auf die Storefront des Besuchers um, ein festgenagelter Ländercode zeigt allen anderen den falschen Shop. Der Lookup fragt dagegen eine konkrete Storefront ab (die API braucht eine); die Version ist storefront-gleich.
- **GitHub-Rate-Limit:** ohne Token 60 Req/h. Ein optionaler PAT hebt das auf 5000/h (Admin-Settings → API / Metrics → «Client-Releases», `macclient.github_token`, verschlüsselt in `app_settings`; `GITHUB_TOKEN` in `.env` nur als einmaliger Boot-Seed). Der Key-Name stammt aus der Zeit des DMG-Downloads und bleibt aus Kompatibilität; betroffen sind heute Android + Erweiterung, der App-Store-Lookup braucht kein Token. Siehe [README.md](../README.md).
- Profil-UI-Strings: `profile.macApp.*` / `profile.androidApp.*` / `profile.extensionApp.*` in [public/js/i18n/{de,en}.json](../public/js/i18n). Landing-Strings: `landing.{mac,android,extension}{Title,Desc,LinkLabel}`.
- **Veraltet-Vergleich im Admin-Tab:** `/admin/devices` liefert `latestVersions: { macos, android, extension }`. Der Client bestimmt pro Gerät anhand der gemeldeten `client_version` (Plattform-Prefix `android/…` bzw. `chrome/…`) und des Freitext-`platform`-Felds, welcher Referenzstrang gilt; fuer Chrome zeichnet `_devicesIsChrome` zuständig. `devicesIsOutdated(d)` vergleicht dotted-numeric und blendet dieselbe „veraltet"-Badge ein wie bei den nativen Clients.

## Konto-Selbstlöschung (`DELETE /me/account`)

App-Store-Guideline 5.1.1(v): ein Konto, das sich in der App anlegen lässt, muss sich **in der App** löschen lassen — nicht bloss deaktivieren. Der macOS-Client ruft dafür:

```
DELETE /me/account
Authorization: Bearer swd_…
Content-Type: application/json

{ "confirm": "DELETE" }
```

- **`confirm` ist ein konstanter Protokollwert**, nicht lokalisiert und nicht der Kontoname. Die Absicherung gegen den Fehlklick sitzt im Client-UI; dieser Wert sichert nur gegen den versehentlichen Request.
- **Device-Token genügt** — anders als `POST /me/device-tokens` (dort `403 DEVICE_TOKEN_SELF_MINT_FORBIDDEN`) gibt es hier kein Gate auf die Auth-Art: der Client hat keine Session. Ein `capture`-Token kommt trotzdem nicht durch (`/me/*` ist nicht allowlistet → `DEVICE_SCOPE_FORBIDDEN`).
- **Nach dem `200` ist jedes Token des Kontos tot** → der nächste Request beantwortet der Guard mit `401 NOT_LOGGED_IN`. Der Client soll seinen lokalen Spiegel löschen und in den abgemeldeten Zustand wechseln.
- **Auch die Browser-Sitzungen anderer Geräte enden:** die gespeicherten Login-Sitzungen des Kontos werden entfernt, und der Auth-Guard ([lib/auth-guard.js](../lib/auth-guard.js)#`sessionUserIsValid`) weist jede Cookie-Sitzung eines gelöschten oder gesperrten Kontos mit `401 NOT_LOGGED_IN` ab (Browser-Navigation → `/login`).
- **Keine Karenzfrist:** die Antwort trägt **kein** `scheduled_purge_at`. Das Feld bleibt im Client-Vertrag optional (falls der Server das später einführt, zeigt der Client das Datum an), aktuell wird sofort gelöscht.

| `error_code` | HTTP | Wann |
|---|---|---|
| `CONFIRM_REQUIRED` | 400 | `confirm` fehlt oder ist nicht exakt `DELETE` |
| `ACCOUNT_DELETE_FORBIDDEN` | 403 | Konto darf sich nicht selbst löschen: `ADMIN_EMAIL` aus der ENV (wird beim Serverstart neu angelegt) oder letzter aktiver Admin der Instanz |
| `USER_NOT_FOUND` | 404 | keine `app_users`-Row zu dieser Anmeldung |
| `ACCOUNT_DELETE_FAILED` | 500 | Löschung abgebrochen (Ursache nur im Server-Log). Ein zweiter Aufruf räumt den Rest ab (jeder Schritt ist idempotent). Optional `reason: 'OWNED_BOOKS_NOT_DELETED'` + `failed_books` (Anzahl): eigene Bücher liessen sich nicht löschen, das **Konto besteht weiter**, die Device-Tokens sind aber schon widerrufen — ein erneuter Versuch braucht eine neue Anmeldung (bzw. die Web-Sitzung, die gültig bleibt) |

> **Ein 404 OHNE `error_code`** heisst „dieser Server kennt die Route nicht" (ältere Instanz). Der Client fällt dann auf den Browser zurück und öffnet `…/#profil` — dort steht in der Profil-Karte dieselbe Aktion. Jeder **fachliche** Fehler trägt dagegen immer einen `error_code`.

**Was gelöscht wird:** eigene Bücher (Kapitel, Seiten, Fassungen, Analysen, Share-Links) samt allem, was daran hängt — auch für Mitarbeitende. Bücher, an denen der User nur beteiligt ist, bleiben ihren Besitzern; es fällt nur seine `book_access`-Zeile. Betriebsdaten (Kosten, Job- und Fehlerspur) bleiben **anonymisiert**, die Audit-Spur der Löschung bleibt als Nachweis. Vollständige Spaltenliste mit Begründungen: [lib/account-delete.js](../lib/account-delete.js).

**Demo-Konto:** derselbe Aufruf setzt es **zurück** statt es zu löschen (Antwort zusätzlich `demo_reset: true`, Tokens bleiben gültig) — der Zugang ist geteilt und steht in den Reviewer-Notes. Ein Prüfer erlebt den vollständigen Ablauf, der nächste findet eine benutzbare Demo. Siehe [Demo-Instanz](clients/erweiterung.md#demo-instanz-ein-buch-zum-nicht-hineinschreiben).

## Abdeckung im Vergleich

| Aspekt | macOS (`focuseditor`) | Android (`mobile`) | Chrome (`browser-extension`) |
|--------|----------------------|--------------------|------------------------------|
| Architektur | WKWebView-Schale, Editor-Kern per OTA | native App + WebView-Schreibmodus, Editor-Kern per OTA | MV3-Service-Worker + Popup, kein Editor |
| Device-Token-Auth | ✅ `device` | ✅ `device` | ✅ `capture` (enge Allowlist) |
| Schreibt ins Manuskript | ✅ | ✅ | — (Recherche + Quellen, nie Buchtext) |
| Sync (`/sync`) + Presence | ✅ | ✅ | — (kein lokaler Spiegel) |
| Release-Discovery | ✅ Mac App Store | ✅ `.apk` | ✅ Chrome Web Store (+ `.zip` als Zweitweg) |
| OTA-Editor-Bundle | ✅ | ✅ (eigenes Boot-HTML) | — |
| Konto-Selbstlöschung | ✅ `DELETE /me/account` | — (Web-Profil) | — (`/me/*` nicht allowlistet) |
| Push-Notifications | — | — (kein FCM/APNS im Server) | — |
| Save-Kennung (`save_id`/`own_save_ids`, verlorene Antwort) | ✅ (`564d0e2`) | ✅ (`65408bb`) | — (kein Manuskript-Write) |
| Block-Merge bei fremdem `409` | ✅ (`merge3`; ohne WebView-Merge Server-Merge per `base_html`) | ✅ Server-Merge (`base_html`) | — |
| Vertrags-Fixtures in den Decoding-Tests (`contract/`) | ✅ | ✅ | — |
| Ideen anlegen/bearbeiten (`/ideen`) | — | im Vertrag (`api 7`), Client folgt | — (`capture` gesperrt) |

Was beide nativen Clients gemeinsam tragen — Auth, Sync, Presence, Release-Discovery, Editor-Bundle — ist symmetrisch abgedeckt.

Die leere Spalte der Erweiterung ist ebenso wenig eine Lücke: sie ist **die Definition des Clients**. Wer nur erfasst, braucht keinen lokalen Spiegel (es gibt nichts zu mergen), kein Editor-Bundle (es wird nichts editiert) und keine Presence (niemand teilt eine Seite mit ihr). Käme eines davon dazu, wäre es ein zweiter Editor-Client und kein Erfassungswerkzeug mehr — und der enge Token-Scope, der genau das absichert, müsste fallen. **Release-Discovery hat sie dagegen sehr wohl** (eigene Versionsstränge, eigener Veraltet-Vergleich) — ab dem Punkt, wo die Erweiterung ein Release-Asset auf GitHub trägt, erscheint es im Profil, in der Landing und im Admin-Geräte-Tab.

**Push-Notifications** existieren auf keiner Plattform serverseitig (kein FCM/APNS). Falls künftig gewünscht, wäre das ein neuer Baustein (Token-Registry analog `device_tokens`, Notify-Trigger an den Sync-/Collab-Punkten).

