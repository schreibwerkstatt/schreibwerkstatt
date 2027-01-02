# Clients: Browser-Erweiterung und Fehlercodes

Teil von [Clients](../clients.md).

## Dritter Client: Browser-Erweiterung (Chrome, `capture`-Scope)

`schreibwerkstatt-browser-extension` erfasst beim Surfen Webseiten ins Recherche-Board bzw. in die Quellen-Bibliothek. Sie ist **kein Editor-Client**: sie zieht kein Editor-Bundle, hat keinen Sync und keine Presence — sie schreibt nur nach vorne in zwei kuratierende Ablagen und **nie** in den Manuskripttext.

Serverseitig braucht sie nichts Eigenes außer dem Scope, einem Sammel-Endpunkt zum Schreiben und zwei Bestandsfragen zum Lesen:

- **Auth** wie die nativen Clients (`swd_…`), aber mit `kind: 'capture'` → Allowlist oben. Selbstidentifikation per `X-Client-Platform: chrome` und `X-Client-Version: chrome/<version>` (Prefix analog `android/…`), damit der Admin-Tab die Plattform erkennt und die gemeldete Version gegen das neueste Extension-Release vergleichen kann.
- **Kein CORS nötig:** die App hat keine CORS-Middleware und braucht keine, solange alle Requests im MV3-Service-Worker laufen — mit `host_permissions` auf den App-Host ist der Worker CORS-exempt. Aus einem Content-Script heraus scheitert derselbe Request.
- **`POST /capture`** ([routes/capture.js](../../routes/capture.js)) — Fundstück und/oder Quelle in **einem** transaktionalen Aufruf. Body `{ book_id, mode: 'research'|'source'|'both', url, urls, title, body, kind, tags, source, authors, container_title, year, issued_date, doi, isbn, csl_type, accessed_at, note }` (`issued_date` = Erscheinungsdatum als `YYYY[-MM[-DD]]` oder `TT.MM.JJJJ`, unlesbar → `400 INVALID_VALUE`; `csl_type` kennt auch `newspaper`), Antwort `{ research_item, research_created, source, source_created, source_linked }`. Rolle `editor` auf dem Buch.
  - **Warum nicht die drei Einzelaufrufe:** ein Popup, das der User nach der Quittung zuklappt, hinterlässt bei drei Requests nach Abbruch eine Quelle, die in keinem Buch liegt. Alles in einer `db.transaction`.
  - **Idempotenz mit zwei verschiedenen Regeln, absichtlich:** eine **Quelle** darf pro Dokument nur einmal existieren (buchübergreifend, Bibliothek) → bekannte URL wird wiederverwendet und nur noch verlinkt. Ein **Fundstück** darf pro Dokument beliebig oft existieren (zwei Zitate aus derselben Seite sind zwei Funde) → deduped wird nur ein *wortgleicher* Fund (kind + Titel + Text + URL) aus einem 10-Minuten-Fenster, also der Doppelklick. Der vorhandene Fund muss dabei alle mitgeschickten Verweise schon tragen, sonst entsteht ein neuer.
  - **Weitere Verweise (`urls`, seit `api 21`):** optional `[{ url, label }]` zusätzlich zu `url`, z. B. PDF-Link oder Wikipedia-Permalink (`oldid=`). `url` steht am Fundstück zuerst (Label = `title`); Adressen, die [lib/url-normalize.js](../../lib/url-normalize.js) gleichsetzt, werden zusammengefasst: der erste Wortlaut bleibt, ein leeres Label kommt vom späteren Eintrag. Höchstens 20 inklusive `url`, der Rest fällt ohne Fehler weg; Labels werden auf 300 Zeichen gekürzt. Nur `urls` ohne `url` ist erlaubt. Die **Quelle** trägt weiterhin nur `url`; bei `mode: 'source'` werden `urls` geprüft, aber nicht gespeichert.
  - **Nachsenden aus der Warteschlange (`Idempotency-Key`, seit `api 21`):** optionaler Header, 8–100 Zeichen `[A-Za-z0-9_-]`, ein anderes Format wird ignoriert ([lib/idempotency.js](../../lib/idempotency.js)). Derselbe Schlüssel desselben Kontos liefert 24 h lang die erste Antwort unverändert (auch `research_created: true`) mit `Idempotent-Replayed: true`. Nur eine erfolgreiche Antwort belegt den Schlüssel, nach einem Fehler darf der Client ihn wiederverwenden. Er gilt je Route: derselbe Schlüssel an `POST /research` ist ein anderer. **Grenze:** der Speicher liegt im Prozess. Nach einem Server-Neustart (Deploy) legt die Wiederholung ausserhalb des 10-Minuten-Fensters ein zweites Fundstück an; eine Quelle mit `url` bleibt über ihre Adresse einmalig.
  - **Unterstützung erkennen:** `GET /config` (`clientContract.api`) ist für ein `capture`-Token gesperrt (`403 DEVICE_SCOPE_FORBIDDEN`). Feld und Header darum immer mitschicken, ein älterer Server ignoriert beides, und die Antwort prüfen: fehlt in `research_item.urls` ein mitgeschickter Verweis (nach Normalisierung, innerhalb der 20), kennt der Server `urls` nicht. Für `Idempotency-Key` gibt es kein Vorab-Signal.
- **`GET /sources/by-url?url=&book_id=`** ([routes/sources.js](../../routes/sources.js)) — „liegt das schon in meiner Bibliothek?" vor dem Erfassen. Nur der eigene Pool; `linked_to_book` sagt, ob im Zielbuch schon zugeordnet.
- **`GET /research?book_id=&q=&kind=&limit=`** ([routes/research.js](../../routes/research.js)) — Bestandsblick aufs Recherche-Board: „habe ich zu dieser Seite schon etwas erfasst?" vor dem Erfassen, plus Suche im Warteschlangen-Fenster. Rein lesend, keine Nebenwirkung. Scope `content:read`, Rolle `editor` auf dem Buch (Buch-ACL greift für ein Token exakt wie für eine Session — das Token löst auf den echten User auf).
- **`POST /research/:id/scrape`** ([routes/research-scrape.js](../../routes/research-scrape.js)) — den Link eines Fundstücks **serverseitig** lesen und Titel/Text/Herkunft/Linkbezeichnung daraus übernehmen. Body `{ url_id?, overwrite? }`, Antwort `{ item, filled[], skipped[], truncated, final_url }`. Rolle `editor`; **nicht** im `capture:write`-Scope (nur `content:write`).
  - **Das ist das schlechtere der beiden Verfahren, und das ist Absicht.** Die Erweiterung liest das *gerenderte* Dokument im Tab des Nutzers — mit ausgeführtem JavaScript und der Sitzung des Nutzers — und bleibt damit der Weg erster Wahl. Dieser Endpunkt holt nach, was ohne Browser erreichbar ist, und existiert für die Lage, in der es keine Erweiterung gibt: ein aus der Android-App **geteilter** Link kommt als nackte URL an, und das Fundstück hätte sonst keinen Text (unauffindbar in Volltextsuche und Semantik-Index).
  - **Es wird nie geraten:** kein KI-Aufruf, keine Zusammenfassung. Was zurückkommt, steht im Dokument (`og:*`/`<meta>`/`<title>` plus Haupttext ohne Navigation, Kopf-, Fuss- und Randbereiche).
  - **Nicht-destruktiv per Default:** gefüllt wird nur, was leer ist; alles Übrige nennt `skipped` und bleibt stehen. `overwrite: true` ersetzt — die SPA fragt davor nach. `filled`/`skipped` tragen Feldnamen (`title`, `body`, `source`, `url_label`), `truncated` sagt, dass der Text an `BODY_MAX` gekappt wurde.
  - `url_id` wählt **gezielt** einen der Links (gleiche Regel wie `POST /sources/from-research`); ohne Angabe gilt der erste. Die `url_id` bleibt beim Benennen **stabil** — der Weg ist ein gezieltes `UPDATE`, kein Neuschreiben der Link-Liste.
  - **Reduzierte Ausgabeform für Device-Token-Requests** (`toClientItem` in [lib/research-validate.js](../../lib/research-validate.js)): `id, kind, title, source, created_at, updated_at, body_snippet, urls[{url,label}]`. Der volle `body` geht **nicht** mit — er trägt bis zu `BODY_MAX` (20 000) Zeichen Seitentext, den die Erweiterung selbst hochgeladen hat, und würde sich bei jeder Dublettenprüfung zurückschicken; `body_snippet` ist der auf 200 Zeichen normalisierte Anriss. `urls` bleibt drin, weil die Frage ohne sie nicht beantwortbar wäre. Board-Zubehör (`tags`, `links`, `doc_*`, `pinned`, `archived`) fällt weg. **Die SPA-Antwort ist unverändert** — die Verzweigung hängt allein an `session.user.via === 'device_token'`.
  - **`view=board`** — volle Item-Form wie die SPA (`body`, `pinned`, `archived`, `status`, `tags`, `links`, `has_image`, `has_doc`, `doc_name`), für die Board-Ansicht der Android-App. **Nur mit `content:write`** (`device`-Token); ein `capture`- oder Nur-Lese-Token bekommt `403 DEVICE_SCOPE_FORBIDDEN` von der Route. Explizit per Parameter, nicht am Token-Umfang abgeleitet: ausgelieferte Clients mit `device`-Token dekodieren die reduzierte Form und behalten sie.
  - **`limit`**: Default 50 für Device-Token-Requests (beide Formen), Maximum 200; ein unbrauchbarer Wert (0, negativ, Text) fällt auf den Default zurück statt 400 zu werfen. Ohne Token-Kontext (SPA) gilt weiterhin **kein** Limit, sofern keines mitgeschickt wird.
  - **`offset`**: seitenweises Laden in jeder Sortierung (Offset statt Keyset, weil Titel-, Art- und Verknüpfungs-Sortierung keinen stabilen Spalten-Cursor haben). Weiterladen, bis eine Seite kürzer als `limit` ist; unbrauchbarer Wert → 0. Ändert sich das Board zwischen zwei Seiten, kann ein Fund doppelt oder gar nicht erscheinen — der Client dedupliziert per `id`.
  - **`q` deckelt vorher bei `FTS_PREFILTER_LIMIT` = 500**: die Suche läuft als FTS5-Vorfilter über den Index und holt höchstens 500 Treffer, die erst danach gefiltert, sortiert und auf `limit` gekürzt werden. Bei sehr breiten Queries in sehr grossen Büchern liegen Funde jenseits davon ausserhalb der Antwort — **der Client soll die Grenze spiegeln** und breite Queries als „unvollständig" kennzeichnen statt als „nicht vorhanden".
  - **`kind`** filtert über `LIST_FILTER_KINDS` (`note, link, quote, fact, image, document`); ein unbekannter Wert wird ignoriert, nicht abgewiesen.
  - Fehler: `400 INVALID_ID` (fehlendes/ungültiges `book_id`), `403 DEVICE_SCOPE_FORBIDDEN` (Scope fehlt — das Gate greift **vor** der Route, es wird nichts geladen), `403 NO_BOOK_ACCESS` (kein Zugriff aufs Buch), `403 INSUFFICIENT_ROLE` (nur `viewer`, `detail: { actual, required }`), `401 NOT_LOGGED_IN` (Token ungültig/widerrufen/abgelaufen).
- **URL-Vergleich** über [lib/url-normalize.js](../../lib/url-normalize.js) (pure): Fragment weg, `www.` weg, `http`→`https`, Standard-Port weg, Tracking-Parameter (`utm_*`, `fbclid`, …) weg, Query sortiert, Trailing-Slash weg. Bewusst konservativ — `ref` bleibt stehen, weil manche Seiten darüber ausliefern, was sie zeigen. Verglichen wird in JS über den Pool des Users, **nicht** über eine abgeleitete `url_norm`-Spalte: die müsste jeder Schreibpfad mitpflegen und würde genau dort wegdriften; eine persönliche Bibliothek hat zwei- bis dreistellig viele Einträge (gleiche Begründung wie der Freitextfilter in `routes/sources.js`).
- **Metadaten-Ernte passiert im Client**, nicht hier: kein Endpunkt ruft fremde URLs ab (keine SSRF-Fläche), und die Erweiterung hat den DOM ohnehin — auch hinter Login und Paywall. Für kanonische Angaben reicht das vorhandene `GET /sources/lookup?doi=`.
- **Kein Job, kein `callAI`:** erfassen erschließt nichts, es legt ab.

### Fehlercodes: der verbindliche Vertrag

Jede Fehlerantwort ist JSON mit dem Feld `error_code` (Ausnahmen unten). **Diese Tabelle ist vollständig** für alles, was ein `capture`-Token treffen kann — ein Client-Autor soll die Codes hier lesen und nicht aus dem Quelltext ableiten oder erfinden müssen. Kommt ein Code hinzu, gehört er in dieselbe Tabelle.

**Gate und Auth** (laufen vor jeder Route, [server.js](../../server.js) → [lib/device-scopes.js](../../lib/device-scopes.js)):

| `error_code` | HTTP | Wann | Endpunkt |
|---|---|---|---|
| `NOT_LOGGED_IN` | 401 | `swd_`-Token fehlt, ist unbekannt, widerrufen oder abgelaufen; oder der User ist `suspended`/`deleted` | alle |
| `DEVICE_SCOPE_FORBIDDEN` | 403 | Methode+Pfad stehen in keiner Allowlist des Tokens. Greift **vor** der Route — es wird nichts geladen und nichts geschrieben | alle |
| `DEMO_TOKEN_FIXED` | 403 | Versuch, ein ENV-festgenageltes Demo-Token zu widerrufen/löschen | `POST /me/device-tokens/:id/revoke`, `DELETE /me/device-tokens/:id`. **Mit einem `capture`-Token nicht erreichbar** (`/me/*` ist nicht allowlistet → vorher `DEVICE_SCOPE_FORBIDDEN`); nur über die Browser-Session des Demo-Users |
| `DEMO_UPLOAD_TOO_LARGE` | 413 | Nur Demo-Konto ([lib/demo-guard.js](../../lib/demo-guard.js)): Body über 32 MB oder ohne `Content-Length`. `params.mb` nennt die Grenze | alle mit Body |
| `DEMO_BUSY` | 429 | Nur Demo-Konto: zu viele grosse Uploads gleichzeitig oder zu viele wartende Jobs. Trägt `Retry-After: 30` | alle mit Body, `POST /jobs/*` |
| `SHUTTING_DOWN` | 503 | Server wird gerade gestoppt/neu gestartet (Deploy); kommt nur auf einer schon offenen Verbindung, neue Verbindungen werden abgelehnt. Trägt `Retry-After: 5` — wie einen Netzfehler behandeln und erneut versuchen. Es wurde nichts geschrieben | alle |

**Buch-ACL** ([lib/acl.js](../../lib/acl.js)) — greift auf jeder Route mit `book_id`, gleich ob Session oder Token:

| `error_code` | HTTP | Wann | Endpunkt |
|---|---|---|---|
| `INVALID_BOOK_ID` | 400 | `book_id` keine positive Ganzzahl | nur `:book_id`-URL-Routen (`aclParamGuard`). Auf den Capture-Endpunkten unerreichbar: die validieren vorher selbst und antworten `BOOKID_REQ` bzw. `INVALID_ID` |
| `NOT_LOGGED_IN` | 401 | keine Session/kein gültiges Token. **Der einzige 401 des Erfassungs-Pfads** — die book-scoped Router prüfen den Login nicht mehr selbst vor dem Guard | alle `book_id`-Routen |
| `NO_BOOK_ACCESS` | 403 | Buch existiert nicht **oder** der User hat gar keine `book_access`-Row darauf (beides ununterscheidbar — Absicht) | alle `book_id`-Routen |
| `INSUFFICIENT_ROLE` | 403 | Rolle zu niedrig. Trägt `detail: { actual, required }`, z.B. `{ actual: 'viewer', required: 'editor' }` — **die Meldung, die dem Nutzer die Ursache nennt** | alle `book_id`-Routen |

**Welcher 400-Code bei fehlendem `book_id`** — die Regel, damit ein Client-Autor nicht raten muss: `BOOKID_REQ`, wenn `book_id` im **Body** steht (`POST /research`, `POST /capture`), `INVALID_ID`, wenn es als **Query-Parameter** kommt (`GET /research`, `GET /sources`, …), und `INVALID_BOOK_ID`, wenn es Teil des **Pfads** ist (`aclParamGuard`). Historisch gewachsen und bewusst nicht vereinheitlicht: die Codes stehen in ausgelieferten Clients, und ein Umbenennen brächte nur Kosmetik. Ein Client, der alle drei auf dieselbe Meldung abbildet, liegt richtig.

**`POST /capture`** ([routes/capture.js](../../routes/capture.js), Rolle `editor`):

| `error_code` | HTTP | Wann |
|---|---|---|
| `NOT_LOGGED_IN` | 401 | keine Session/kein gültiges Token |
| `BOOKID_REQ` | 400 | `book_id` fehlt oder ist keine positive Ganzzahl |
| `INVALID_VALUE` | 400 | Feldwert nicht in der Whitelist. Trägt `params: { field, allowed }` — `field: 'mode'` (`research\|source\|both`), `field: 'csl_type'`, `field: 'authors'\|'editors'` (kein Array, oder ein Element weder String noch Objekt mit String-Namensteilen `family`/`given`/`literal`) |
| `INVALID_URL` | 400 | `url` oder ein Eintrag in `urls` ist nicht normalisierbar, kein `http(s)` oder länger als 2000 Zeichen. Trägt `params: { max }`. Abgewiesen wird der ganze Request, keine Adresse wird gekürzt |
| `INVALID_FIELD` | 400 | ein Textfeld (`title`, `body`, `source`, …) ist weder String noch `null`, oder `urls` ist kein Array. Trägt `params: { field }` |
| `EMPTY` | 400 | Fundstück ohne Titel **und** ohne Text **und** ohne URL (`url` oder `urls`) (`mode` ≠ `source`) |
| `SOURCE_IDENTITY_REQ` | 400 | Quellen-Entwurf ohne Titel und ohne Person (`mode` ∈ `source\|both`); eine Person aus Leerzeichen zählt nicht |

Eine Person in `authors`/`editors`, deren «`given` `family`» eine Organisation bezeichnet (z. B. `{given: 'Contributors to Wikimedia', family: 'projects'}`), speichert der Server als `{literal: 'Contributors to Wikimedia projects'}`. `isbn`, `doi` und `container_title` werden auf diesem Weg **nie abgewiesen**: eine ISBN mit falscher Prüfziffer, eine DOI ausserhalb der Form `10.NNNN/…` oder ein Werktitel, der nur eine Webadresse ist, fällt still weg (die Quelle trägt dort `null`), der Rest wird angelegt. Regel: [docs/quellen.md](../quellen.md#feldprüfung-der-schreibwege).
| `CITEKEY_TAKEN` | 409 | `UNIQUE(owner_email, citekey)` verletzt. Der Entwurf trägt bewusst keinen `citekey`, der Fall ist praktisch ein Wettlauf |

**Recherche-Board** ([routes/research.js](../../routes/research.js), Rolle `editor`) — `GET /research`, `GET /research/tags`, `POST /research`, `POST /research/:id/{image,doc,scrape}`:

| `error_code` | HTTP | Wann | Endpunkt |
|---|---|---|---|
| `NOT_LOGGED_IN` | 401 | keine Session/kein gültiges Token. Kommt aus dem Buch-Guard ([lib/acl.js](../../lib/acl.js)) — der Router hat keine eigene Login-Prüfung davor, und damit auch keinen zweiten Code für dieselbe Lage | alle |
| `BOOKID_REQ` | 400 | `book_id` fehlt/ungültig | `POST /research` |
| `INVALID_ID` | 400 | `book_id` (Query) bzw. `:id` (Pfad) fehlt/ungültig | `GET /research`, `GET /research/tags`, alle `/:id/*` |
| `EMPTY` | 400 | weder Titel noch Text noch `http(s)`-URL | `POST /research` |
| `INVALID_URL` | 400 | eine der `urls` ist kein `http(s)`, nicht normalisierbar oder länger als 2000 Zeichen (`params: { max }`). Abgewiesen wird der ganze Request — keine URL fällt still weg, keine wird gekürzt | `POST /research` |
| `INVALID_FIELD` | 400 | `title`/`body`/`source` ist weder String noch `null`. Trägt `params: { field }` | `POST /research` |
| `SEARCH_FAILED` | 503 | die Volltextsuche (`q`) ist gescheitert. Es kommt **keine** ungefilterte Liste zurück — wie einen vorübergehenden Fehler behandeln und erneut versuchen | `GET /research?q=` |
| `DUPLICATE_URL` | 409 | eine der `urls` liegt (normalisiert: `www.`, Trailing-Slash, Tracking-Parameter, http/https, siehe [lib/url-normalize.js](../../lib/url-normalize.js)) schon an einem nicht archivierten Fundstück **desselben Buchs**. Antwort trägt `existing_id` (auch in `params.existing_id`, dazu `params.title`). **Übersteuerbar** mit `allow_duplicate: true` im Body — zwei verschiedene Zitate aus derselben Seite sind zwei Fundstücke. Ein Client, der wortgleiche Doppelklicks abfangen will, nimmt `POST /capture` (gibt das Bestehende zurück statt 409) | `POST /research` |
| `INVALID_KIND` | 400 | `kind` nicht in `note, link, quote, fact` (`image`, `document`, `transcript` entstehen nur über den jeweiligen Upload; ein unverändert mitgeschicktes `kind` gilt nicht als Wechsel) | `PATCH /research/:id` — **nicht allowlistet** (kein `PATCH` im Capture-Scope); hier nur genannt, weil `kind` sonst wie ein prüfender Wert aussieht: bei `POST` wird ein unbekannter `kind` **still** auf `note` gesetzt, nicht abgewiesen |
| `INVALID_STATUS` | 400 | `status` nicht in `offen, in_arbeit, eingearbeitet, verworfen` | `PATCH /research/:id` — wie `INVALID_KIND` **nicht allowlistet**; die Einarbeitungs-Achse des Status-Boards wird ausschliesslich per `PATCH` gesetzt, `POST /research` kennt das Feld nicht (jedes neue Fundstück startet auf `offen`) |
| `ITEM_NOT_FOUND` | 404 | Fundstück-Id existiert nicht | `/research/:id/{image,doc}` |

Bei den Upload-Wegen (`/research/:id/{image,doc,audio}`) laufen Id-Prüfung und Buch-ACL **vor** dem Body-Parser: ein Unberechtigter bekommt `403` (bzw. `404`), ohne dass der Server den Body liest — nie ein `413`.
| `NO_IMAGE` | 400 | leerer Body oder kein `image/*`-Content-Type | `POST /research/:id/image` |
| `IMAGE_INVALID` | 400 | `sharp` kann das Bild nicht lesen/normalisieren | `POST /research/:id/image` |
| `NO_DOC` | 400 | leerer Body, kein `application/pdf`-Content-Type, oder 0 Bytes | `POST /research/:id/doc` |
| `DOC_TOO_LARGE` | 413 | PDF über 25 MB. **In der Praxis kommt der Client hier nicht an:** der Body-Parser hat dieselbe Schwelle und antwortet vorher mit 413 **ohne** `error_code` (siehe unten) | `POST /research/:id/doc` |
| `DOC_NOT_PDF` | 415 | Magic-Bytes sind nicht `%PDF-` | `POST /research/:id/doc` |
| `DOC_UNREADABLE` | 400 | Parser-Fehler (verschlüsselt, beschädigt) | `POST /research/:id/doc` |
| `NO_URL` | 400 | Fundstück hat keinen Link zum Lesen (bzw. `url_id` gehört nicht dazu) | `POST /research/:id/scrape` |
| `INVALID_URL` | 400 | der Link ist keine gültige `http(s)`-Adresse | `POST /research/:id/scrape` |
| `SCRAPE_BLOCKED` | 400 | Ziel zeigt nicht ins offene Netz (loopback/privat/link-local). Der Request geht **nicht** raus, und **jeder** Redirect-Hop wird erneut geprüft | `POST /research/:id/scrape` |
| `SCRAPE_NOT_HTML` | 400 | `content-type` ist keine Webseite. Ein PDF gehört über `POST /research/:id/doc` ans Fundstück | `POST /research/:id/scrape` |
| `SCRAPE_EMPTY` | 422 | erreicht, aber ohne Text — typischerweise eine Seite, die ihren Inhalt erst im Browser zusammensetzt. **Kein Fehler des Clients:** hier ist die Browser-Erweiterung der Weg, weil sie das gerenderte Dokument liest | `POST /research/:id/scrape` |
| `SCRAPE_HTTP_ERROR` | 502 | das Ziel antwortet nicht-2xx (oder mit einem Redirect ohne `location` / zu langer Kette) | `POST /research/:id/scrape` |
| `SCRAPE_TOO_LARGE` | 502 | Dokument über 5 MB (angekündigt oder beim Lesen gezählt) | `POST /research/:id/scrape` |
| `SCRAPE_UNAVAILABLE` | 502 | Ziel nicht auflösbar/nicht erreichbar | `POST /research/:id/scrape` |
| `SCRAPE_FAILED` | 502 | unerwarteter Fehler beim Lesen (Sammelcode) | `POST /research/:id/scrape` |
| `SCRAPE_TIMEOUT` | 504 | Ziel hat 12 s nicht geantwortet | `POST /research/:id/scrape` |

**Quellen-Bibliothek** ([routes/sources.js](../../routes/sources.js), [routes/sources-doc.js](../../routes/sources-doc.js)):

| `error_code` | HTTP | Wann | Endpunkt |
|---|---|---|---|
| `NOT_LOGGED_IN` | 401 | keine Session/kein gültiges Token | `GET /sources/{pool,by-url}`, `POST /sources`, `POST /sources/:id/doc` |
| `INVALID_ID` | 400 | `book_id`/`exclude_book_id`/`:id` fehlt oder ist keine positive Ganzzahl | `GET /sources`, `GET /sources/{pool,stats}`, `GET /sources/by-url`, `POST /sources`, `POST /sources/:id/{link,doc}` |
| `INVALID_VALUE` | 400 | `csl_type` nicht in `CSL_TYPES`, `authors`/`editors` kein Array bzw. ein Element ohne String-Namensteile, `archived` nicht `true\|false\|0\|1`. Trägt `params: { field, allowed }` | `POST /sources` |
| `INVALID_ISBN` | 400 | `isbn` ist keine ISBN-10/13 mit gültiger Prüfziffer. Trägt `params: { field }` | `POST /sources` |
| `INVALID_DOI` | 400 | `doi` nicht in der Form `10.NNNN/…` (doi.org-Link und `doi:`-Präfix sind gültig). Trägt `params: { field }` | `POST /sources` |
| `CONTAINER_TITLE_URL` | 400 | `container_title` ist nur eine Webadresse. Trägt `params: { field }` | `POST /sources` |
| `INVALID_URL` | 400 | `url` ist kein `http(s)` bzw. nicht normalisierbar | `POST /sources`, `GET /sources/by-url` |
| `SOURCE_IDENTITY_REQ` | 400 | weder Titel noch Person — ein Verzeichniseintrag, der nichts benennt | `POST /sources` |
| `URL_REQ` | 400 | `?url=` fehlt | `GET /sources/by-url` |
| `NOT_FOUND` | 404 | Quelle existiert nicht — bei `by-url`: **kein Treffer im eigenen Pool** (der Normalfall vor dem Erfassen, kein Fehler) | `GET /sources/by-url`, `POST /sources/:id/{link,doc}` |
| `NOT_SOURCE_OWNER` | 403 | Quelle gehört einem anderen Konto. Zuordnen und Anhängen sind Pool-Hoheit, nicht Buch-Rechte — ein Buch-Editor darf fremde Bibliothekseinträge nicht verteilen | `POST /sources/:id/{link,doc}` |
| `CITEKEY_TAKEN` | 409 | `UNIQUE(owner_email, citekey)` verletzt | `POST /sources` |
| `NO_DOC` | 400 | leerer Body / kein `application/pdf` / 0 Bytes | `POST /sources/:id/doc` |
| `DOC_TOO_LARGE` | 413 | PDF über 25 MB — dieselbe Einschränkung wie oben: der Body-Parser antwortet vorher mit 413 ohne `error_code` | `POST /sources/:id/doc` |
| `DOC_NOT_PDF` | 415 | Magic-Bytes sind nicht `%PDF-` | `POST /sources/:id/doc` |
| `DOC_UNREADABLE` | 400 | Parser-Fehler | `POST /sources/:id/doc` |
| `LOOKUP_PARAM_REQUIRED` | 400 | weder `doi=` noch `isbn=` | `GET /sources/lookup` |
| `LOOKUP_PARAM_AMBIGUOUS` | 400 | `doi=` **und** `isbn=` zugleich | `GET /sources/lookup` |
| `INVALID_DOI` | 400 | `doi` nicht normalisierbar | `GET /sources/lookup` |
| `INVALID_ISBN` | 400 | `isbn` nicht normalisierbar (Prüfziffer/Länge) | `GET /sources/lookup` |
| `LOOKUP_NOT_FOUND` | 404 | Register kennt die Kennung nicht | `GET /sources/lookup` |
| `LOOKUP_UNAVAILABLE` | 502 | Crossref/OpenLibrary nicht erreichbar | `GET /sources/lookup` |
| `LOOKUP_FAILED` | 502 | Fremd-Dienst antwortet, aber unbrauchbar | `GET /sources/lookup` |

**Zwei Antworten ohne `error_code`** — der Server hat keinen globalen Express-Fehler-Handler, der Body-Parser antwortet also mit Express' Default (HTML, kein JSON). Der Client darf beim Parsen der Fehlerantwort nicht davon ausgehen, JSON zu bekommen:

| HTTP | Wann |
|---|---|
| 413 | Body über dem Parser-Limit (PDF > 25 MB, Bild > 12 MB, JSON > 256 kB) — **vor** dem Handler, also ohne `DOC_TOO_LARGE` |
| 400 | JSON-Body syntaktisch kaputt |

### Grenzwerte, die der Client spiegeln soll

Textfelder werden **still gekürzt, nicht abgewiesen** (`cleanStr` in [lib/research-validate.js](../../lib/research-validate.js)) — wer das nicht spiegelt, zeigt dem Nutzer einen Text, der so nie gespeichert wurde. Die Upload-Limits dagegen werfen.

| Grenze | Wert | SSoT |
|---|---|---|
| `TITLE_MAX` | 300 Zeichen | [lib/research-validate.js](../../lib/research-validate.js) |
| `BODY_MAX` | 20 000 Zeichen | [lib/research-validate.js](../../lib/research-validate.js) |
| `SOURCE_MAX` | 1 000 Zeichen | [lib/research-validate.js](../../lib/research-validate.js) |
| `TAG_MAX` / `MAX_TAGS` | 60 Zeichen / 20 Tags | [lib/research-validate.js](../../lib/research-validate.js) |
| `URL_MAX` / `MAX_URLS` | 2 000 Zeichen / 20 URLs | [lib/research-validate.js](../../lib/research-validate.js) |
| `URL_LABEL_MAX` | 300 Zeichen | [lib/research-validate.js](../../lib/research-validate.js) |
| `SNIPPET_MAX` | 200 Zeichen (`body_snippet` in der Client-Form) | [lib/research-validate.js](../../lib/research-validate.js) |
| `CLIENT_LIST_LIMIT` / `LIST_LIMIT_MAX` | 50 (Default am Token) / 200 (Maximum) | [lib/research-validate.js](../../lib/research-validate.js) |
| `FTS_PREFILTER_LIMIT` | 500 Treffer vor Filter/Sortierung | [lib/research-validate.js](../../lib/research-validate.js) |
| Bild-Upload | 12 MB | [routes/research.js](../../routes/research.js) (`rawImage`) |
| Scrape: Timeout / Dokumentgrösse / Redirect-Hops | 12 s / 5 MB / 5 | [lib/url-scrape.js](../../lib/url-scrape.js) |
| PDF-Upload | 25 MB | [lib/pdf-extract.js](../../lib/pdf-extract.js) (`MAX_INPUT_BYTES`) |
| Gespeicherter PDF-Text | 200 000 Zeichen, danach `doc_truncated: true` | [lib/pdf-extract.js](../../lib/pdf-extract.js) (`MAX_TEXT_CHARS`) |
| Dateiname eines Anhangs (`?name=`) | 200 Zeichen | [lib/pdf-attachment.js](../../lib/pdf-attachment.js) (`DOCNAME_MAX`) |
| JSON-Body `POST /capture` | 256 kB | [routes/capture.js](../../routes/capture.js) |

### Demo-Instanz: ein Buch zum Nicht-Hineinschreiben

Der Demo-Seed legt **zwei** Bücher an ([lib/demo-book.js](../../lib/demo-book.js), aufgerufen aus [lib/demo-user.js](../../lib/demo-user.js)#`seedDemoContent`):

| Buch | Besitzer | Rolle des Demo-Users | Wofür |
|---|---|---|---|
| „Beispiel: Die Verwandlung" | der Demo-User selbst | `owner` | der normale Erfassungs-Pfad |
| „Fremdes Buch" | ein erfundenes Konto auf `example.org` | `viewer` | der **verweigerte** Pfad |

**Why:** eine Store-Prüfung soll sehen, dass die Erweiterung ein fehlendes Recht *benennt* statt stumm zu scheitern. Mit nur einem eigenen Buch ist das nicht vorführbar. Auf dem zweiten Buch beantwortet der Server jeden Schreibversuch mit `403 INSUFFICIENT_ROLE` + `detail: { actual: 'viewer', required: 'editor' }`, während `GET /content/books` **beide** Bücher listet (mit `role` und `owner_email` pro Zeile) — Lesen geht, Schreiben nicht, und der Grund steht in der Antwort.

Die Besitzer-Adresse **muss** auf `example.org` lauten (RFC 2606, nie vergeben): `GET /content/books` gibt `owner_email` heraus, und der Prüfer sieht die Antwort — dort darf keine echte Adresse stehen, auch keine interne. Der Seed ist idempotent über die Besitz-Row, nicht über den Buchnamen: Serverstart und `demo-reset.timer` laufen beliebig oft, und den Namen darf der Prüfer ändern. Gegated durch [tests/unit/demo-foreign-book.test.js](../../tests/unit/demo-foreign-book.test.js) und [tests/integration/demo-seed-acl.test.js](../../tests/integration/demo-seed-acl.test.js).
