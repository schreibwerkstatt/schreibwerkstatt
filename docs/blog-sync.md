# Blog-Sync (WordPress ↔ Buch)

Spec für bidirektionale Synchronisation zwischen einem self-hosted WordPress-Blog und einem Buch vom Typ `blog`.

## Inhalt

Aufgeteilt nach Themen; nur die Datei öffnen, um die es geht.

- **[Server-Module und geteilter Sync-Kern](blog-sync/sync-kern.md)** — Server-Module · Geteilter Sync-Kern (WordPress + HubSpot)
- **[Was übertragen wird: Blöcke, Titel, Blog-Daten, Quellen](blog-sync/inhalt.md)** — Gutenberg-Block-Mapping (Push) · Titel · Blog-Daten · Quellenverzeichnis im Post
- **[Sync-Jobs](blog-sync/jobs.md)** — Sync-Jobs

## Eckdaten

- **Mapping:** 1 Blog == 1 Buch. 1 WP-Post == 1 Page in der App.
- **Gating:** Verbindung nur konfigurierbar, wenn `buchtyp === 'blog'` (siehe `prompt-config.json`).
- **Auth:** Basic-Auth über HTTPS mit einem WordPress-**Anwendungspasswort** (Benutzer → Profil → Anwendungspasswörter; das Login-Passwort nimmt die REST-API per Basic-Auth nicht an). URL/User/Passwort pro Buch in den Bucheinstellungen.
- **Trigger:** manuell — einmaliger Initial-Import, ad-hoc Pull/Push, Abgleich (Link-Drift-Check) auf Knopfdruck. Dazu der nächtliche Abgleich (`routes/jobs/sync/nightly.js`, siehe [„Geteilter Sync-Kern“](blog-sync/sync-kern.md#geteilter-sync-kern-wordpress--hubspot)); Inhalte zieht kein Automatismus.
- **Editor:** WordPress Block-Editor (Gutenberg). Classic-Editor-Posts (ohne `<!-- wp:`-Kommentare) speichern in `content.raw` keine `<p>` — Absätze sind Leerzeilen, und erst `wpautop` macht beim Rendern HTML daraus. Der Pull wendet darum denselben Schritt an (`lib/wp-html/autop.js`, Nachbau von `wpautop`: Leerzeile → Absatz, einzelner Umbruch → `<br>`, Block-Elemente und `<pre>` unangetastet); ohne ihn würde der ganze Post **ein** Absatz, und ein Push schriebe ihn als einen Absatz-Block zurück (in einem Post mit Blöcken lässt WordPress `wpautop` weg). Beim Push gehen Classic-Posts als Block-HTML raus. Abschnitte, die ein früherer Import ohne Absatzbildung angelegt hat, repariert `lib/blog-pull.js#repullPages` (siehe [„Reparatur"](blog-sync/jobs.md#reparatur-job-blog-repull--repullpages-bookid-pageids-useremail-signal-logger-onprogress-)).
- **Inline-Bilder:** werden bei Import erhalten (`<figure>`/`<img>` bleiben, `wp-image-<n>`-Klasse trägt die Attachment-ID) und bei Push als `wp:image`-Block rausgeschrieben. Relative Bildadressen (`/wp-content/uploads/…`) löst der Pull gegen die Blog-URL auf (sonst die Origin des Permalinks `link`) — in der App zeigten sie ins Leere, und der Push verwürfe sie. Bereits blog-gehostete Bilder bleiben unangetastet („gehostet" = derselbe Host wie die Verbindung, mit und ohne `www.`, Schema egal, oder Jetpacks Bild-CDN `i0…i3.wp.com/<host>/…`; `lib/wp-media.js#isBlogHosted`); data-URIs und fremd-gehostete Bilder werden vor dem Push in die WP-Mediathek hochgeladen (`lib/wp-media.js`, SSRF-guarded). Nicht-Bild-Embeds (`video`/`audio`/`iframe`/`embed`/`object`) werden beidseitig verworfen — ein Post, der sie in WordPress trägt, ist darum für den Push gesperrt (siehe „Push-Sperre" unter `runBlogPushJob`).
- **Schlagworte/Beitragsbild/Slug:** pflegt der Abschnitt in den Blog-Daten (siehe [„Blog-Daten“](blog-sync/inhalt.md#blog-daten)); der Push setzt sie, leere Felder lassen WordPress unangetastet. Zurückgelesen werden sie nicht — Import und Pull übernehmen keine Tags. Die Tags des Blogs erscheinen nur als Vorschläge im Dialog. Kategorien kennt die App nicht; sie bleiben über jeden Push erhalten (`updatePost` ist ein Partial-Update).
- **Out-of-Scope:** Kategorien, Tags/Beitragsbild aus WordPress zurücklesen, Auto-Pull, Mehrere Blogs pro Buch.

## Konflikt-Strategie (LWW)

Zwei Fragen pro Post (`lib/blog-merge.js#classifyPull`):

- **WP neuer?** — `post.modified_gmt` > `blog_page_links.wp_modified_at` (der zuletzt gesehene WP-Stand; Pull, Push und „App gewinnt" schreiben ihn).
- **App neuer?** — der jüngere von `pages.updated_at` und `page_headline.updated_at` (ein Titel-Werkstatt-Edit ist ein Edit des Beitrags, bewegt aber die Seite nicht) > **Sync-Punkt** = der jüngere von `last_pulled_at` und `last_pushed_at`.

| WP neuer | App neuer | Aktion |
|---|---|---|
| ja | nein | WP → App (Update der Page) |
| nein | ja | nichts; gehört in Push |
| nein | nein | no-op |
| ja | ja | `conflict_state='detected'` → User löst via Diff |

**Der Sync-Punkt ist der Stand, der wirklich abgeglichen wurde — nie „jetzt".** Der Push nimmt `last_pushed_at` **bevor** er Seite und Titel-Werkstatt liest; der Pull (und „WP gewinnt") nimmt den Stempel seiner eigenen Writes (`applyPostToPage` → `syncedAt` = jüngerer von `pages.updated_at` und `page_headline.updated_at` nach dem Schreiben, `blogs.markLinkPulled({ pulledAt })`). **Why:** ein Stempel „jetzt" nach dem HTTP-Call schloss einen Save ein, der während Bild-Upload oder Request landete — das Badge zeigte `synced`, obwohl die Änderung nie im Blog ankam. Gegated in `tests/integration/blog-sync-hardening.test.js` (mutationsgeprüft).

**Der Sync-Punkt ist Pull ODER Push.** Ein Push macht den App-Stand genauso zum gemeinsamen Stand wie ein Pull; nur gegen `last_pulled_at` verglichen, liefe jede gepushte Seite beim nächsten WP-Edit in einen Konflikt (und eine per Push entstandene Seite hat gar keinen Pull-Stamp). Das Badge im Buchorganizer rechnet mit derselben Regel (`sync-core.js#computeSyncStatus`, für beide Blog-Syncs).

**Inhalts-Hash** (`blog_page_links.wp_content_hash`, `lib/blog-merge.js#wpContentHash`: SHA-256 über `content.raw`, Titel und Auszug, je `raw`): Veröffentlichen oder ein Statuswechsel in WordPress bewegt `modified_gmt`, aber nicht den Inhalt. Ist der Remote-Stempel neuer, der Hash aber gleich dem am Link, gilt das nicht als „WP neuer“: `classifyPull` liefert `'seen'`, der Pull übernimmt nur Stempel und Status (`blogs.markRemoteSeen`, Sync-Punkt bleibt), und die Push-Vorab-Prüfung meldet keinen Konflikt (Adapter-Haken `remoteUnchanged`, siehe „Push-Schleife“). Ein Titel- oder Auszugs-Edit drüben ändert den Hash und bleibt eine Änderung. Geschrieben wird der Hash überall, wo `wp_modified_at` gesetzt wird: Import und Wieder-Anschluss, Pull, Neu-Einlesen, Push-Antwort, „WP gewinnt“, „App gewinnt“ (der im Diff gezeigte Stand), übernommener Beitrag (`adoptRemote`), Grabstein und dessen Wiederherstellung. Ohne Hash am Link (Altbestand) entscheidet der Stempel allein — bis zum nächsten Abgleich: der liest jeden Beitrag ganz und gleicht ihn über `blogs.markRemoteChecked` ab (Adapter-`refreshLinkMeta`, also auch die Statusprüfung beim Öffnen). Fehlt der Hash und ist der Remote-Stempel **gleich** dem gesehenen, ist der Inhalt der gesehene Stand → Hash nachtragen; ist der Hash gleich und der Stempel jünger → Stempel als gesehen (wie `'seen'` beim Pull, Sync-Punkt bleibt). Ein Altbestand-Link mit jüngerem Stempel bekommt **nie** einen Hash — der Stand ist ungesehen; ihn klärt ein Pull oder der Konflikt-Diff. **Why:** Links aus Importen vor dem Hash bekämen sonst erst bei Pull oder Push einen, und jedes Veröffentlichen drüben bliebe für sie ein Fehlalarm-Konflikt. **Why:** wer im Blog nur veröffentlichte, während in der App weitergeschrieben wurde, bekam einen Konflikt ohne Unterschied im Text. Gegated in `tests/integration/blog-sync-roundtrip.test.js` (mutationsgeprüft).

**Push-Pre-Check:** vor jedem Update-Push liest der Job den Post (`getPost`). Ist `modified_gmt` jünger als `wp_modified_at`, hat jemand in WordPress geändert, was die App nie gesehen hat → `conflict_state='detected'`, `BLOG_CONFLICT` im Result, **kein** Schreib-Call (und kein Bild-Upload — der Check läuft vor dem Media-Pass). Ohne ihn überschriebe der Push fremde Änderungen stumm.

**Konflikt lösen** (`POST /blog/:book_id/pages/:page_id/resolve`, geteilte Route `routes/sync-router.js`): beide Seiten lesen den aktuellen Remote-Stand. `remote` (Alias `wp`) übernimmt ihn über denselben Weg wie der Pull (`lib/blog-pull.js#applyPostToPage`, inkl. Titel-Regel). `app` setzt `wp_modified_at` auf den gesehenen Stand und `conflict_state='resolved-app'` (`blogs.markConflictResolvedApp`) — sonst meldeten Pull und Pre-Check denselben WP-Edit sofort wieder.

## Schema-Migration N

Zwei neue Tabellen. Pflicht: `foreign_key_check`, `UPDATE schema_version`, `npm run squash:regen`, [erd.md](erd.md) updaten.

```sql
CREATE TABLE blog_connections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL UNIQUE REFERENCES books(book_id) ON DELETE CASCADE,
  base_url TEXT NOT NULL,                -- https:// nur
  username TEXT NOT NULL,
  password_enc BLOB NOT NULL,            -- AES via lib/crypto.js
  default_status TEXT NOT NULL DEFAULT 'draft'
    CHECK(default_status IN ('draft','publish','private')),
  initial_import_done_at TEXT,           -- NULL = noch nie importiert
  last_pull_at TEXT,
  last_push_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE blog_page_links (
  page_id INTEGER PRIMARY KEY REFERENCES pages(page_id) ON DELETE CASCADE,
  blog_id INTEGER NOT NULL REFERENCES blog_connections(id) ON DELETE CASCADE,
  wp_post_id INTEGER NOT NULL,
  wp_modified_at TEXT NOT NULL,
  wp_status TEXT,
  wp_slug TEXT,
  last_pulled_at TEXT,
  last_pushed_at TEXT,
  conflict_state TEXT
    CHECK(conflict_state IN (NULL,'detected','resolved-app','resolved-wp')),
  locked_blocks TEXT,                    -- Push-Sperre, Migration 333 (siehe „Push-Sperre")
  excerpt_from_app INTEGER NOT NULL DEFAULT 0, -- Migration 376, siehe „Titel" → Teaser
  wp_content_hash TEXT,                  -- Migration 396, siehe „Inhalts-Hash"
  UNIQUE(blog_id, wp_post_id)
);
CREATE INDEX idx_blog_page_links_blog ON blog_page_links(blog_id);

-- Migration 376, siehe „Grabstein"
CREATE TABLE blog_link_tombstones (
  page_id INTEGER PRIMARY KEY REFERENCES pages(page_id) ON DELETE CASCADE,
  blog_id INTEGER NOT NULL REFERENCES blog_connections(id) ON DELETE CASCADE,
  wp_post_id INTEGER NOT NULL, wp_modified_at TEXT NOT NULL,
  last_pulled_at TEXT, last_pushed_at TEXT, excerpt_from_app INTEGER NOT NULL DEFAULT 0,
  removed_at TEXT NOT NULL,
  wp_content_hash TEXT,                  -- Migration 396
  UNIQUE(blog_id, wp_post_id)
);
```

Dazu `sync_media_cache` (Migration 332, geteilt mit HubSpot) — siehe „Bild-Cache".

## UI

### BookSettings-Tab „Blog-Verbindung"

Sichtbar nur bei `buchtyp === 'blog'`. Form-Felder:

- URL (HTTPS-Validierung, sonst Submit-Button disabled + Hint)
- Username
- Password (write-only; Read liefert `hasCredentials: true`); Hinweis darunter: Anwendungspasswort, nicht Login-Passwort (`blog.connect.passwordHint`)
- Default-Status (Combobox: draft/publish/private)
- Test-Button → `users/me` mit `capabilities.edit_posts`-Check; mit leerem Passwortfeld bei gespeicherter Verbindung testet er das gespeicherte Passwort
- Geänderte Blog-URL oder geänderter Benutzer → Passwort Pflicht (`blogPasswordRequired`, Hinweis `blog.connect.passwordRequiredTarget`, Knöpfe bis dahin aus): das gespeicherte Passwort geht nur an das bisherige Ziel
- „Verbindung testen“ zeigt fehlende Rechte (`warnings`) als `.card-form-warn` (`blog.connect.warning.*`)
- Speichern während eines laufenden Syncs → `blog.error.BLOG_SYNC_RUNNING`
- Speichern mit **geänderter Blog-URL** → vorher `appConfirm` (`blog.connect.targetChangeConfirm`, `danger`): Links und Import-Stand werden zurückgesetzt, der nächste Import verknüpft gleichnamige Abschnitte wieder

Status-Panel: `initial_import_done_at`, `last_pull_at`, `last_push_at` (alle via `tzOpts`).

Aktion-Buttons:
- **„Initial-Import starten"** — nur sichtbar wenn `!initial_import_done_at`
- **„Pull"** — nur sichtbar wenn Import durch
- **„Verbindung prüfen"** — Reconcile-Job; nur sichtbar wenn Import durch. Ruft `GET /posts/{id}` für jeden Link, dropt gelöschte (404 `rest_post_invalid_id`) und Papierkorb-Orphans, prüft den Bild-Cache je Medium. Confirm-Dialog vor Start (kann je nach Link-Anzahl dauern).
- **„Unbearbeitete neu importieren"** — Reparatur-Job `blog-repull` (siehe [„Reparatur"](blog-sync/jobs.md#reparatur-job-blog-repull--repullpages-bookid-pageids-useremail-signal-logger-onprogress-)); nur sichtbar wenn Import durch.
- **„Disconnect"** — löscht Connection-Row + Links via FK-CASCADE; die Rückfrage (`blog.connect.disconnectConfirm`) nennt die Folgen und den Wieder-Anschluss beim nächsten Import

### Sync-Core (geteilt mit HubSpot)

`blog-sync-card.js` ist ein dünner Wrapper über [public/js/cards/sync/sync-core.js](../public/js/cards/sync/sync-core.js): die Provider-Spec liefert nur `endpointBase: '/blog'`, `jobTypes: { push: 'blog-push', refresh: ['blog-import','blog-pull','blog-repull'], reconcile: 'blog-reconcile' }`, `remoteState`, `liveUpdate: true` (ein Update an einem veröffentlichten Beitrag ist sofort live — der Dialog sagt das) und `viewUrl` (nicht veröffentlichte Beiträge mit `&preview=true`). Status-Modell, Push und Konflikt-Diff gelten für alle Provider. Templates iterieren über `$syncProviders` ([register-cards.js](../public/js/app/register-cards.js)) — Badges in [organizer-page-actions.html](../public/partials/organizer-page-actions.html) / [editor-notebook.html](../public/partials/editor-notebook.html), Push-Dialog und Konflikt-Diff in [sync-dialogs.html](../public/partials/sync-dialogs.html). CSS-Accent: `.sync-provider--blog { --sync-accent: var(--card-accent-blog); }`.

### Buchorganizer

Pro Page ein eckiges Badge (`--card-accent-blog`) mit Status (Modell siehe [„Geteilter Sync-Kern"](blog-sync/sync-kern.md#geteilter-sync-kern-wordpress--hubspot)):

- `new` — kein Link
- `synced` — Seite und Titel-Werkstatt nicht jünger als der Sync-Punkt
- `push-needed` — `max(page.updated_at, headline_updated_at) > max(last_pulled_at, last_pushed_at)` (`/blog/:book_id/links` liefert `headline_updated_at` per Join mit)
- `conflict` — `conflict_state='detected'`
- `locked` — `locked_blocks` gesetzt: Beitrag enthält drüben nicht übernehmbare Elemente, Push gesperrt

Tooltip via `data-tip` (`statusTip(page)`; bei `locked` mit der Liste der Elemente).

Page-Kontext:
- „Zu Blog pushen" — öffnet den Push-Dialog (Vorschau, pushen / veröffentlichen / planen)
- „Konflikt lösen" — Diff-Modal lokal vs. WordPress (`GET /blog/:book_id/pages/:page_id/remote`), Auflösung über `POST …/resolve`

Buch-Level: Multi-Select aus Tree + „Lokale Änderungen pushen".

## i18n

Neue Keys in `public/js/i18n/de.json` + `public/js/i18n/en.json`:

```
blog.connect.title|url|user|password|defaultStatus|test|save|disconnect
blog.status.notImported|imported|draft|publish|private|citesDegraded
sync.status.new|synced|pushNeeded|conflict|locked|lockedTip   (geteilt mit HubSpot)
sync.conflict.local|keepApp                          (geteilt mit HubSpot)
blog.conflict.title|remote|takeRemote
blog.action.import|pull|push|reconcile|reconcileHint|reconcileConfirm|resolveConflict
blog.error.<Server-Code>   (1:1 der error_code, z.B. BLOG_AUTH_FAILED, BLOG_FORBIDDEN, BLOG_CONFLICT, BLOG_REMOTE_GONE, BLOG_RATE_LIMIT, BLOG_TIMEOUT, BLOG_REDIRECT, BLOG_INVALID_STATUS, SSRF_*)
blog.error.BLOG_REDIRECT_TO (mit {location}, nur Formular Test/Connect — der Push-Toast nennt keine Adresse)
blog.connect.targetChangeConfirm (Parameter {from}, {to})
blog.error.BLOG_HTTP       (Sammeltext für BLOG_HTTP_<n>, Parameter {status} — sync-shared.js#syncErrorText)
job.label.blogReconcile
job.blog.import.progress
job.blog.pull.fetch|job.blog.pull.merge
job.blog.push.upload
job.blog.reconcile.check
```

Persistierte Conflict-Notice in DB: `__i18n:blog.conflict.detected__`.

Buchtyp-Label in [prompt-config.json](../prompt-config.json):

```json
"buchtypen": {
  "de": { "blog": { "label": "Blog", "zusatz": "Blog-Einträge. Pro Eintrag eigenständig…" } },
  "en": { "blog": { "label": "Blog", "zusatz": "Blog posts. Each entry self-contained…" } }
}
```

## Sicherheit

- `base_url` MUSS mit `https://` beginnen — sonst 400 `BLOG_HTTPS_REQUIRED`
- Passwort: AES-Encrypt via [lib/crypto.js](../lib/crypto.js). `GET /blog/:book_id/status` liefert nur `{ hasCredentials, baseUrl, username, defaultStatus, …timestamps }`. PW nie an Client.
- Connect-Test: `users/me` muss `capabilities.edit_posts === true` zurückgeben.
- 401 von WP → `BLOG_AUTH_FAILED`, 403 → `BLOG_FORBIDDEN`; die Routen antworten darauf mit 422, nie mit 401 (siehe [„Geteilter Sync-Kern"](blog-sync/sync-kern.md#geteilter-sync-kern-wordpress--hubspot))
- Buchtyp-Gate serverseitig hart: Connect/Import/Pull/Push prüfen `buchtyp === 'blog'`, sonst 400 `BLOG_REQUIRES_BLOG_TYPE`
- Job-Dedup via `findActiveJobId` verhindert doppelte Läufe desselben Typs pro User (Push: pro Abschnitts-Menge); Import und Pull sind zusätzlich buchweit exklusiv (`409 BLOG_SYNC_RUNNING`, siehe [„Sync-Jobs"](blog-sync/jobs.md#sync-jobs))
- `setContext({ book: bookId })` in jedem Job-POST (Logging-Slot)
