# HubSpot-Sync (Buch ↔ HubSpot-Blog)

Spec für den HubSpot-Blog-Workflow eines Buchs vom Typ `blog`. Import (wiederholbar, holt neue Posts nach), Per-Abschnitt-Push in den **Draft-Buffer**, Abgleich. Push, Abgleich, Job-Routen, Status-Modell, Konflikt-Diff und Bild-Upload teilt HubSpot mit WordPress — **[blog-sync.md → „Geteilter Sync-Kern"](blog-sync.md#geteilter-sync-kern-wordpress--hubspot)** ist dafür die einzige Beschreibung. Hier steht nur, was HubSpot anders macht (Adapter [lib/sync/providers/hubspot.js](../lib/sync/providers/hubspot.js)).

## Eckdaten

- **Mapping:** 1 Buch == 1 HubSpot-Blog (`contentGroupId`) + 1 Autor (`blogAuthorId`). 1 HubSpot-Post == 1 Abschnitt.
- **Gating:** Verbindung nur konfigurierbar, wenn `buchtyp === 'blog'` (serverseitig hart, `HUBSPOT_REQUIRES_BLOG_TYPE`).
- **Auth:** Private Access Token (PAT, `pat-…`) als Bearer. Token pro Buch verschlüsselt in der DB ([lib/crypto.js](../lib/crypto.js)). Scopes: `content` (Blog, Posts, Autoren, Tags) und `files` (Bild-Upload beim Push); für die Aufrufzahlen zusätzlich Lesezugriff aufs Reporting (Analytics-Scope, siehe «Aufrufzahlen»).
- **Trigger:** Push manuell; zurück per Delta-Pull («Änderungen holen», nachts automatisch, siehe «Delta-Pull»), „HubSpot übernehmen" im Konflikt-Diff und „Neue Posts importieren".
- **Push schreibt den Draft-Buffer:** Erst-Push `POST /cms/v3/blogs/posts` mit `state: 'DRAFT'`; Re-Push `PATCH /cms/v3/blogs/posts/{id}/draft`. Die Live-Version ändert sich erst beim Veröffentlichen: im Push-Dialog oder in HubSpot. «Pushen und veröffentlichen» verzweigt nach dem Post (vorher gelesen, `isLivePost`: `state`/`currentState` beginnt mit `PUBLISHED`; Lesefehler → Status am Link): schon live → `POST …/draft/push-live` (Buffer → live); nie veröffentlicht → erst `push-live` (übernimmt den Buffer in den Post, Fehler nur geloggt), dann `PATCH /cms/v3/blogs/posts/{id}` mit `state: 'PUBLISHED'` — `push-live` allein schaltet einen nie veröffentlichten Entwurf laut HubSpot-Doku nicht live. «Pushen und planen» → `POST /cms/v3/blogs/posts/schedule` für beide. Danach liest der Push den Post: nur `PUBLISHED` (bzw. `SCHEDULED`; beim Planen eines schon live gewesenen Posts auch `PUBLISHED`) zählt als veröffentlicht, Status/URL gehen an den Link. Sonst wirft der Adapter — `HUBSPOT_PUBLISH_REJECTED` (HubSpot lehnt mit 4xx ab, typisch fehlendes Beitragsbild oder Meta-Description; HubSpots Meldung im Log), `HUBSPOT_PUBLISH_NOT_APPLIED` (Post danach nicht live) oder `HUBSPOT_PUBLISH_UNCONFIRMED` (Nachlesen gescheitert; der Status am Link bleibt dann unverändert, nie blind `PUBLISHED`) —, der Push bleibt gelungen, `published` zählt nicht, der Toast meldet `sync.publish.failed`. Der Teaser der Titel-Werkstatt geht als `postSummary` **und** `metaDescription` mit (HubSpot verlangt sie zum Veröffentlichen; ohne Teaser weist der Push «veröffentlichen» vorab ab), dazu die Blog-Daten des Abschnitts (siehe «Blog-Daten»); der Slug geht beim Anlegen aus dem Titel mit, später nur, wenn die Blog-Daten einen tragen. Live schalten und planen setzen drüben `updated` neu — danach liest der Push den Entwurf und merkt sich dessen Stempel als gesehen (`setRemoteStamp`), sonst meldete der nächste Push einen Konflikt ohne fremden Edit. Nicht gegen ein echtes Portal geprüft: die Verzweigung folgt der HubSpot-Doku; das Mock ([mock-hubspot.js](../tests/integration/_helpers/mock-hubspot.js)) bildet genau diese Semantik nach.
- **Bilder beim Zurücklesen:** Import, „HubSpot übernehmen" und der Bilder-Nachzug übernehmen die Bilder des Posts und legen sie als **Abschnittsbilder** ab ([lib/sync/image-mirror.js](../lib/sync/image-mirror.js)#`mirrorRemoteImages`): `safeFetch` (SSRF-Guard pro Hop, Typ-Allowlist, 20 MB), `preparePageImage`, `insertPageImage`, `<img src="/content/page-image/<id>">`; ein `<p>`, das nur ein Bild trägt, wird `<figure>`. Grund: das HubSpot-CDN steht nicht in der CSP der App (`img-src`); ein Abschnittsbild geht dagegen überall (Editoren, Share-Reader, Exporte, offline). **Rundweg:** der Spiegel schreibt in den geteilten Bild-Cache `sha256:<gespeicherte Bytes>` → **Original-Adresse** — genau den Schlüssel, den der Push-Resolver für ein Abschnittsbild bildet. Ein Push setzt darum die ursprüngliche HubSpot-Adresse wieder ein, ohne Upload und ohne Dublette im File-Manager. Ein Bild, das sich nicht laden lässt, behält seine HubSpot-Adresse (in der App unsichtbar, beim Push unverändert). Wiederholtes Zurücklesen nutzt schon gespiegelte Bilder des Abschnitts wieder (`appImageRemoteMap`), statt neue Zeilen anzulegen; dieselbe Datei unter CDN-, Blog- und Skalier-Adresse gilt als ein Bild (`remoteImageKey`: alles ab `/hubfs/`, ohne Portal-Segment und Query). Deckel 60 Bilder je Post.
- **Bilder beim Push:** in den File-Manager (`POST /files/v3/files`, Ordner `/schreibwerkstatt`, `PUBLIC_NOT_INDEXABLE`, Duplikate im Ordner: `RETURN_EXISTING`). Der Dateiname trägt einen Inhalts-Hash (`<name>-<sha256[0..10]>.<ext>`, [lib/sync/image-resolver.js](../lib/sync/image-resolver.js)#`_hashedFilename`, gilt auch für WordPress): verschiedene Bilder heissen nie gleich — sonst gäbe HubSpot einem zweiten `image.png` die Datei des ersten zurück, und die stünde dauerhaft im Bild-Cache; gleiche Bytes heissen gleich und treffen zu Recht dieselbe Datei. Hochgeladen werden App-Seitenbilder, data-URIs und fremd gehostete Bilder; schon bei HubSpot liegende bleiben (Hosts `*.hubspotusercontent*.net`, `hubspot.net`, `hubfs.net`, `hs-sites.com` sowie jeder Pfad unter `/hubfs/` bzw. `/hs-fs/hubfs/`, auch auf der eigenen Blog-Domain). Einmal hochgeladene Quellen merkt sich der geteilte Bild-Cache je Verbindung (`sync_media_cache.hub_id`, siehe [blog-sync.md → „Geteilter Sync-Kern"](blog-sync.md#geteilter-sync-kern-wordpress--hubspot)) — ein Re-Push lädt sie nicht erneut in den File-Manager. Ein gespiegeltes Abschnittsbild findet der Resolver über den Bild-Cache und nimmt die Original-Adresse (siehe oben).
- **Quellen:** Chips werden zu Klartext (`span` steht in keiner Allowlist-Map, der Kurzbeleg bleibt im Satz). Bei `bibliography_in_blog` hängt der Push das Verzeichnis als `<h2>` + Liste an, jeder Block mit der Marker-Klasse `sw-bibliography`; der Lead steht als `<p class="ms-head__lead">` davor. **Beides schneidet das Zurücklesen wieder heraus** („HubSpot übernehmen", Konflikt-Diff, Import): sonst landete es im Abschnittstext, und der nächste Push hängte es ein zweites Mal an. Streicht HubSpot die Klassen, greift ein inhaltlicher Rückfall (erster Absatz = Lead der Titel-Werkstatt, letzte Überschrift = Verzeichnis-Titel).
- **Out-of-Scope:** mehrere Autoren je Buch, OAuth (nur PAT), mehrere Blogs pro Buch, Löschen von Posts aus der App (nur zurückziehen/archivieren), Inline-Formatierung aus HubSpot (Farben, Schriftarten — geht beim Push verloren, sperrt bewusst nicht, siehe „Push-Sperre"). Im Client vorbereitet, aber nur in Tests benutzt: `postStatus`.

## HTML ([lib/hubspot-html.js](../lib/hubspot-html.js); Push-Sperre in [lossy.js](../lib/hubspot-html/lossy.js), geteilte Link-/Anker-Regeln in [rules.js](../lib/hubspot-html/rules.js))

Eine Allowlist, zwei Richtungen:

- `hubspotToAppHtml(raw, { lead, bibTitle, stats, images })` (Import, „HubSpot übernehmen", Konflikt-Diff, Push-Sperre): Jinja-Marker (`{{…}}`, `{%…%}`, `{#…#}`) raus — nur innerhalb eines Textstücks zwischen zwei Tags, nie über eine Elementgrenze; CMS-Wrapper (`.hs-cta-*` samt jeder `hs-cta-…`-Klasse, `.hs-form`, `<form>`, `.hs-embed-wrapper`), Skripte und Medien raus; Bilder nur mit `images: true` (https-`src` + `alt`, `<figure>` mit Legende — Import und „übernehmen" spiegeln sie danach); Push-Zusätze (Lead, Verzeichnis) raus, `stats.lead` meldet den Lead-Text.
- `hubspotLossyParts(raw)` (alles Unübernehmbare), `hubspotLockedParts(raw)` (davon, was ein Push löschte: ohne den Rand am Ende — Push-Sperre), `hubspotPreservedTail(raw)` (der Rand wörtlich, hängt `update` an) und `hubspotImageSrcs(raw)` (Bildabgleich), siehe „Push-Sperre".
- `appToHubspotHtml(html, { images })` (Push): dieselbe Allowlist; `images: true` erst nach dem Media-Pass (nur `https://`-Quellen, `alt`, `<figure>` + `<figcaption>`). Eine wörtliche `{` vor `{`/`%`/`#` geht als `&#123;` raus — HubSpot sähe sonst HubL, und der Import strich sie. Die Klasse `img-placeholder` (Bildplatzhalter) geht in beide Richtungen mit, das Push-Label davor fällt beim Zurücklesen weg ([blog-sync.md → `lib/sync/img-placeholder.js`](blog-sync.md#geteilter-sync-kern-wordpress--hubspot)).
- **Bildnachweis** (`p.figure-credit` in der Figur, Markup-SSoT [figure-html.js](../public/js/figure/figure-html.js)): der Push schreibt ihn als `<p class="figure-credit">` direkt **hinter** die Figur (wie der WordPress-Push), das Zurücklesen hängt ihn wieder ein — nur einen Absatz **mit** der Klasse direkt nach einer Figur mit Bild und ohne eigenen Nachweis; ohne Klasse bleibt er ein normaler Absatz. Ohne `images` fällt er mit seiner Figur. Die Darstellungs-Klassen der Figur (`figure--large|medium|small|left|right`) gehen in beide Richtungen mit.
- **Leerraum:** Push und Import fassen nur ASCII-Leerraum zusammen; geschützte (U+00A0) und schmale Leerzeichen (U+202F, U+2009) bleiben stehen («z. B.», «10 %»). Vergleiche (`plainText`, Lead-/Titel-Rückfall) kollabieren alles.

| App/HubSpot | Ergebnis |
|---|---|
| `strong`/`b`, `em`/`i`, `u`, `s`/`del`/`strike`, `sup`, `sub`, `code`, `br` | `strong`, `em`, `u`, `s`, `sup`, `sub`, `code`, `br` (fette `font-weight` ≥ 600 → `strong`) |
| `a[href]` mit `http(s)://`, `mailto:`, `tel:` oder `#anker` | Link; sonst nur der Text (relativer Pfad sperrt, `javascript:` u.ä. nicht) |
| `h1`, `h2` · `h3` · `h4`–`h6` | `h2` · `h3` · `h4`; `id` bleibt, wenn sie `^[A-Za-z][\w:.-]*$` folgt (sonst fällt sie und sperrt) |
| `figure` ohne Bild (Zitat, Tabelle) | entpackt, die Blöcke bleiben, die Legende wird Absatz |
| `dl` | `dt` und `dd` je ein eigener Absatz |
| `p`, `ul`/`ol[start]`/`li` (Unterlisten bleiben), `blockquote` (mit Absätzen), `pre` (`<br>` → Zeilenumbruch), `hr` | gleich |
| mehrere Blöcke in `li` / `td` | durch `<br>` getrennt |
| `table` | `table` mit `caption`, `thead` (`th scope="col"`), `tbody`; Ausrichtung App `data-align` ↔ HubSpot `style="text-align"` |
| unbekanntes Element | entpackt; lose Inline-Läufe auf Block-Ebene werden eigene `<p>` |

**Invarianten:** Text vor der ersten Überschrift oder eine Tabelle am Anfang darf den Rest des Posts nie zu einem Absatz zusammenziehen — jeder Block bleibt Block. Push-Zusätze wandern nie in den Abschnitt zurück (gegated in [hubspot-html.test.mjs](../tests/unit/hubspot-html.test.mjs)).

## Was der Adapter anders macht

| Punkt | HubSpot |
|---|---|
| Vorab-Prüfung + Konflikt-Diff | lesen den **Draft** (`GET …/draft`), weil der Push genau ihn überschreibt; Stempel `updated` gegen `hubspot_updated_at`. Links ohne Stempel (Import vor Migration 330) vergleichen gegen ihren Sync-Punkt (`last_pulled_at`/`last_pushed_at` = Zeitpunkt, an dem der Abschnitt den Post-Stand übernahm): ein danach geänderter Draft ist ein Konflikt. Der nächste Push setzt den Stempel. |
| Abgleich | liest den **Post** (`GET /cms/v3/blogs/posts/{id}`): gelöscht (siehe unten) oder archiviert → Link weg; sonst `hubspot_state` + `hubspot_url` nachziehen (in HubSpot publiziert → „Ansehen" zeigt den Live-Post). |
| Titel | `name` **und** `htmlTitle` = Titel nach [lib/blog-title.js](../lib/blog-title.js); beim Import zählt `name` (der Post-Titel), `htmlTitle` (SEO-/Tab-Titel, oft mit « \| Blogname») nur als Rückfall. |
| Lead · Teaser · Dachzeile | Lead als erster Absatz vor dem Body · Teaser → `postSummary` (escapet) · Dachzeile geht nicht mit (stünde unter dem Titel). |
| Autor | `blogAuthorId` + `authorName` (einmal pro Job aus `listAuthors()` aufgelöst — HubSpot v3 setzt den Autor bei manchen Portalen nur mit Namen). |
| „HubSpot übernehmen" | Draft-Body durch `hubspotToAppHtml` ohne Push-Zusätze (Bilder, Module, CTAs entfallen — der Button sagt das; Quellen-Chips kommen als Text, Diagramme als Codeblock zurück), Block-IDs des bisherigen Stands per `carryBlockIds`, Lead aus dem markierten Lead-Absatz in die Titel-Werkstatt, Titel nach `planPulledTitle`; danach `last_pulled_at` = Stempel der eigenen Writes. |
| Push-Dialog | Der Push-Dialog (geteilt, `sync/push-dialog.js`) zeigt bei verknüpften Posts den Hinweis `hubspot.repush.warning` (`spec.pushNote`): Inline-Formatierung aus HubSpot geht verloren; CTAs bleiben an ihrer Stelle (Platzhalter, siehe „CTA-Platzhalter"); Module und Formulare am Ende des Entwurfs bleiben stehen, mitten im Text sperren sie den Push, ebenso fehlende Bilder (siehe „Push-Sperre"). Blog-Daten gehen mit, soweit gesetzt; leere Felder lassen den Wert drüben stehen. Ein Edit am Draft in HubSpot fällt in der Vorab-Prüfung als Konflikt auf. |
| Push-Sperre | `lossyParts(draft, { pageId, bookId, html })`, siehe unten; Tooltip `hubspot.status.lockedTip` (`spec.lockedTip`). |
| Erst-Push ohne Link | `findExistingRemote` sucht vorher einen unverknüpften DRAFT gleichen Titels vom konfigurierten Autor (verlorene Antwort eines früheren Creates, Link nach Trennen weg). Textgleich (`remoteDiffers`: Klartext ohne Lead und Verzeichnis) und ohne Sperre → aktualisiert statt doppelt angelegt; anderer Text → verknüpft mit Konflikt, kein PATCH (ein gleichnamiger, von Hand geschriebener Entwurf bleibt); Sperre → verknüpft und gesperrt. |
| „Ansehen" | `PUBLISHED` → `hubspot_url`. Sonst Vorschau ohne Login `hubspot_url?hs_preview=<previewKey>-<postId>`, wenn HubSpot den `previewKey` geliefert hat (`hubspot_page_links.preview_key`; Feld in der API-Doku nicht beschrieben, darum nur, wenn vorhanden), sonst die Editor-URL `https://app.hubspot.com/blog/<portalId>/editor/<postId>/content`. |

**Gelöscht ≠ 404.** Als gelöscht gilt ein Post nur, wenn der Entwurfs-Endpunkt (`GET …/posts/{id}/draft`) mit 404 und `"errorType":"NOT_FOUND"` antwortet (`isHubspotGone`, [lib/hubspot-client.js](../lib/hubspot-client.js)). `GET …/posts/{id}` antwortet auf einen fehlenden Post mit einer **leeren** 404, genau wie auf einen falschen Pfad oder einen Proxy davor. Bei einer solchen 404 fragt der Abgleich darum den Entwurf nach. Eine leere 404 lässt den Link stehen und bricht nur diesen Abschnitt ab. **Why:** sonst verlöre der nächtliche Abgleich bei einem API-Umbau alle Links, und der nächste Push legte jeden Post doppelt an. Ausnahme ist der Bild-Cache: Dort zählt jede 404 einer Datei als weg, denn ein falsch verworfener Eintrag kostet nur einen erneuten Upload.

## CTA-Platzhalter

Ein Block, der nur eine CTA trägt — HubL `{{ cta('…') }}` im eigenen Absatz oder der gerenderte `.hs-cta-wrapper` samt Lade-Skript —, wird beim Zurücklesen (Import, „HubSpot übernehmen", Konflikt-Diff, Nachzug) zu einem Platzhalter an derselben Stelle: `<hr class="blog-embed" data-embed-kind="hs-cta" data-embed-raw="…">` (Markup-SSoT [lib/blog-embed.js](../lib/blog-embed.js), Erkennung [lib/hubspot-html/cta.js](../lib/hubspot-html/cta.js)). Der Push schreibt das Rohmarkup wörtlich zurück — nur, wenn es wieder als reine CTA erkannt wird (`isCtaOnlyHtml`); ein Platzhalter mit anderem Markup fällt weg. Ein `<hr>`, weil es jede Reinigung übersteht, eine Block-ID bekommt, in allen drei Editoren schon unteilbar ist und keinen Text trägt (LanguageTool, Vorlesen, Statistik, KI-Pfade sehen nichts). Im Notebook- und Bucheditor zeigt [manuscript-content.css](../public/css/components/manuscript-content.css) einen gestrichelten Kasten «HubSpot · CTA»; verschieben und löschen geht wie bei einer Trennlinie. Exporte (`prepareCitations`, PDF) und der Share-Reader entfernen ihn (`stripBlogEmbeds`).

- **Wiedererkennung** über `ctaKey`: die GUID (HubL-Argument, Wrapper-ID, `hbspt.cta.load`), sonst das Rohmarkup.
- **Rand am Ende:** `update` hängt ihn weiter an, aber ohne die CTAs, deren Schlüssel der Push-Body schon trägt — sonst stünde eine End-CTA, die der Abschnitt als Platzhalter hat, doppelt.
- **CTA im Satz** (Text im selben Absatz) bleibt ein Verlust und sperrt (`hs-cta`); ebenso Formulare und Module.
- **Abschnitt ohne Platzhalter** (vor dieser Regel importiert, oder den Platzhalter gelöscht, während die CTA im Entwurf mitten im Text steht): Sperre `cta-missing` — der Push löschte die CTA sonst. «Bilder und CTAs nachholen» zieht unbearbeitete Abschnitte neu; wer die CTA bewusst nicht mehr will, löscht sie auch in HubSpot.

## Blog-Daten

Beitragsbild (+ Alt-Text, «ohne Beitragsbild»), Schlagworte, SEO-Titel, Meta-Description und Slug je Abschnitt in `page_blog_meta` — anbieterneutral, Beschreibung und Regeln in [blog-sync.md → „Blog-Daten"](blog-sync.md#blog-daten). HubSpot-Abbildung ([lib/sync/providers/hubspot/meta.js](../lib/sync/providers/hubspot/meta.js)):

| Blog-Daten | HubSpot |
|---|---|
| SEO-Titel | `htmlTitle` (leer → Titel) |
| Meta-Description | `metaDescription` (leer → Teaser, wie bisher) |
| Slug | `slug` |
| Schlagworte | `tagIds`; Namen werden über `GET /cms/v3/blogs/tags` aufgelöst, fehlende per `POST` angelegt (Gross-/Kleinschreibung egal, Index einmal je Job). Scheitert das Anlegen: `HUBSPOT_TAG_FAILED`. |
| Beitragsbild | `featuredImage` + `featuredImageAltText` + `useFeaturedImage: true`; das Abschnittsbild geht über den Bild-Resolver des Pushs (Bild-Cache: ein gespiegeltes Beitragsbild bekommt seine Original-Adresse zurück). «Ohne» → `useFeaturedImage: false`. |

**Zurück** (Import, Delta-Pull, „HubSpot übernehmen", `applyRemoteMeta`): SEO-Titel nur, wenn er vom Post-Titel abweicht; Meta-Description nur, wenn sie vom Teaser abweicht; Slug und Schlagworte immer; das Beitragsbild wird wie die Bilder im Text gespiegelt (ein schon gespiegeltes wiederverwendet). Fehler dabei landen nur im Log.

**Fingerabdruck** (`hubspotContentHash`, Spalte `content_hash`): sha256 über Body, Titel, SEO-Titel, Teaser, Meta-Description, Slug, sortierte Tag-IDs und Beitragsbild. Veröffentlichen/Planen bewegt `updated`, aber nicht den Abdruck — der Delta-Pull erkennt daran «nur der Stempel bewegt».

## Delta-Pull (Job `hubspot-pull`)

«Änderungen holen» in den Bucheinstellungen und nachts nach dem Abgleich (`followUp` in [routes/jobs/sync/nightly.js](../routes/jobs/sync/nightly.js), nur nach einem Import). Je Link den **Entwurf** lesen und mit `classifyPull` ([lib/blog-merge.js](../lib/blog-merge.js), dieselbe Regel wie WordPress) entscheiden:

- `update` — drüben geändert, Abschnitt seit dem Sync-Punkt nicht (Text, Titel-Werkstatt und Blog-Daten zählen, [lib/sync/local-stamp.js](../lib/sync/local-stamp.js)): Entwurf übernehmen wie „HubSpot übernehmen" (Text, Bilder, Titel, Lead, Blog-Daten), gespeichert mit `expected_updated_at`; ein Save dazwischen wird Konflikt. Der alte Stand bleibt als Revision.
- `conflict` — beide Seiten geändert: `conflict_state = 'detected'`, der Konflikt-Diff entscheidet.
- `seen` — nur der Stempel bewegt (gleicher Fingerabdruck): Stempel als gesehen (`markRemoteSeen`), Sync-Punkt bleibt.

Danach neue Posts wie der Import (`importNewPosts`, geteilt mit dem Import-Job). Gelöschte Posts entfernt der Abgleich, nicht der Pull. Nicht lesbare Entwürfe zählen als `failed` (Toast-Warnung `hubspot.pull.failed`), Anmelde-/Rechtefehler brechen ab. `last_pull_at` an der Verbindung. Ohne Import: `HUBSPOT_IMPORT_FIRST`.

## Standard-CTA

`hubspot_connections.default_cta`, gepflegt in den Bucheinstellungen (`PUT /hubspot/:book_id/default-cta`). Jeder **neu angelegte** Post bekommt sie am Ende, sofern der Body dieselbe CTA nicht schon trägt (`ctaKey`) — danach gehört sie dem Post: ein Re-Push erhält sie als Rand bzw. Platzhalter (siehe „CTA-Platzhalter"), eine spätere Änderung der Standard-CTA fasst bestehende Posts nicht an. Erlaubt ist nur, was `isCtaOnlyHtml` als reine CTA erkennt (HubL `{{ cta('…') }}` bekommt einen Absatz), sonst `400 HUBSPOT_DEFAULT_CTA_INVALID` — das Feld wäre sonst ein Weg, beliebiges Markup in jeden Post zu schreiben ([lib/sync/providers/hubspot/cta-default.js](../lib/sync/providers/hubspot/cta-default.js)).

## Zurückziehen und archivieren (Job `hubspot-state`)

Aktionsmenü am Beitrag im Abschnittskopf des Notebook-Editors, mit Rückfrage. Body `{ book_id, page_ids, action }`, in der Sync-Kette ([routes/jobs/hubspot-extras.js](../routes/jobs/hubspot-extras.js)):

- **Zurückziehen** (`unpublish`, nur bei live/geplant): `PATCH …/posts/{id}` mit `state: 'DRAFT'`. Das ist in der HubSpot-Doku nicht beschrieben — Erfolg zählt erst, wenn der Post beim Nachlesen weder live noch geplant ist, sonst `HUBSPOT_UNPUBLISH_NOT_APPLIED`. Danach Status am Link und Entwurfs-Stempel als gesehen (sonst Schein-Konflikt beim nächsten Push) — ausser der Entwurf trug schon vorher eine noch nicht geholte Bearbeitung aus HubSpot: die bleibt offen und kommt mit dem Pull bzw. als Konflikt.
- **Archivieren** (`archive`): erst zurückziehen (falls live oder geplant), dann `archivedInDashboard: true` (nachgelesen, sonst `HUBSPOT_ARCHIVE_NOT_APPLIED`), dann **Verknüpfung entfernen** — der Abschnitt bleibt, ein neuer Push legt einen neuen Entwurf an statt in den archivierten Post zu schreiben. Gelöscht wird nichts.

Scheitert der Auftrag für jeden Abschnitt, scheitert der Job mit dem Grund; sonst Teilfehler als Toast-Warnung.

## Aufrufzahlen (Job `hubspot-stats`)

«Aufrufzahlen laden» in den Bucheinstellungen: `GET /analytics/v2/reports/blog-posts/total` über die ganze Lebenszeit (`start=20060101`), `breakdown` = Post-ID, Aufrufe aus `rawViews` → `hubspot_page_links.views`/`views_at` (Posts ohne Zeile im Bericht: 0), `last_stats_at` an der Verbindung. Anzeige als Plakette im Abschnittskopf (`hubspot.views.label`). Der Reporting-Scope ist in der API-Doku nicht genannt; ein 403 wird `HUBSPOT_STATS_FORBIDDEN` mit Scope-Hinweis. Läuft nur von Hand.

## Push-Sperre

Der Push ersetzt den Body des Entwurfs — bis auf den **Rand am Ende**: die obersten Blöcke nach dem letzten Text-, Bild-, Tabellen- oder Trennlinien-Block, sofern sie nur Unübernehmbares tragen (typisch `<p>{{ cta('…') }}</p>` unter jedem Post; Leerabsätze und Kommentare dazwischen zählen mit). `update` liest ihn aus dem Entwurf der Vorab-Prüfung (`hubspotPreservedTail`) und hängt ihn wörtlich wieder an; er sperrt darum nicht. **Why:** auf Prod standen in 47 von 54 gesperrten Posts alle CTAs dort — die Sperre machte den Push für fast jeden Post unbrauchbar. Steht nach dem CTA noch Inhalt oder ein Bild, ist er „mitten im Text" und sperrt wie bisher. Was der Entwurf sonst trägt, die App aber nicht übernimmt, wäre danach weg — darum sperrt die Vorab-Prüfung den Abschnitt (`HUBSPOT_UNSUPPORTED_BLOCKS` mit `blocks`, Badge «nur im Blog»), wie bei WordPress ([blog-sync.md → „Push-Sperre"](blog-sync.md)). Zwei Quellen:

- **Strukturell** ([lib/hubspot-html/lossy.js](../lib/hubspot-html/lossy.js)#`hubspotLockedParts` — `hubspotLossyParts` ohne den Rand, Allowlist-Denken: alles, was `hubspotToAppHtml` entfernt, statt seinen Text zu behalten): `hs-cta` (CTA-Wrapper oder HubL `{{ cta(…) }}`), `hs-form` (`.hs-form`, `<form>`, HubL `{% form %}`), `hs-module` (jedes andere HubL im Text), `hs-embed`, `iframe`, `video`, `audio`, `object`, `embed`, `picture`, `hs-graphic` (SVG/Canvas), `hs-script`, `hs-style`, `image-unsupported` (Bild ohne https-Adresse), `link-relative` (Link auf einen relativen Pfad, bleibt nur Text), `table-span` (`colspan`/`rowspan` > 1), `format:anchor` (Überschrift-`id`, die die Allowlist nicht trägt), `hs-module` auch für ein `.hs_cos_wrapper_meta_field` mit Text. Unbekannte Container (div/span) sperren nicht — ihr Text bleibt. **Inline-Formatierung sperrt bewusst nicht:** eingefügter Text trägt Farbe/Schrift in fast jedem Post; die Sperre gälte sonst überall, und verloren geht nur Optik, kein Inhalt.
- **CTA fehlt im Abschnitt** (`cta-missing`, nur mit Abschnitt): eine CTA mitten im Entwurf, die der Abschnitt nicht als Platzhalter trägt (`missingCtaCount`, siehe „CTA-Platzhalter").
- **Bild fehlt im Abschnitt** (`image-missing`, nur in der Vorab-Prüfung, weil sie den Abschnitt kennt): ein Bild des Entwurfs, das der Abschnitt weder als HubSpot-Adresse noch als gespiegeltes Abschnittsbild mit Cache-Eintrag trägt (`missingImageCount`). Typischer Fall: ein Post, der vor dem Bild-Spiegel importiert wurde. Hat jemand ein Bild in der App bewusst gelöscht, bleibt die Sperre, bis es auch in HubSpot weg ist — sonst wäre «bewusst gelöscht» nicht von «nie übernommen» zu unterscheiden.

Geführt wird `locked_blocks` beim Import und Wiederverknüpfen (strukturell aus dem veröffentlichten Post), in der Vorab-Prüfung (beides), nach „HubSpot übernehmen" (strukturell; die Bilder sind dann gespiegelt), im Bilder-Nachzug und beim Abgleich bzw. Öffnen des Abschnitts (`refreshLocks`: beides, gemessen am **Entwurf**, nicht am Live-Post). **Why:** ein gesperrter Abschnitt hat keinen Push-Knopf, die Vorab-Prüfung läuft für ihn nie — misst der Abgleich nicht neu, hebt sich keine Sperre je wieder auf. Und der Push ersetzt den Entwurf: eine CTA nur im Live-Post geht dabei nicht verloren, eine nur im Entwurf schon. Ist das fehlende Bild in HubSpot gelöscht oder wieder im Abschnitt, fällt die Bildsperre beim nächsten Abgleich.

## Bilder- und CTA-Nachzug (Job `hubspot-images`)

Für Posts, die vor dem Bild-Spiegel bzw. vor den CTA-Platzhaltern importiert wurden: «Bilder und CTAs nachholen» in den Bucheinstellungen ([routes/jobs/hubspot-sync.js](../routes/jobs/hubspot-sync.js)#`runHubspotImageRepairJob`, buchweit exklusiv mit dem Import). Je verknüpftem Abschnitt wird der Entwurf gelesen; nur wo Bilder oder CTA-Platzhalter fehlen und es sicher ist, zieht `applyRemote` ihn neu (Inhalt + gespiegelte Bilder, Block-IDs bleiben, `expected_updated_at`, Revisions-Quelle `import` mit Baseline):

- Abschnitt seit dem Sync-Punkt bearbeitet → **unangetastet**, `LOCAL_CHANGES`, Bildsperre gesetzt; der Toast nennt die Zahl (`hubspot.images.localChanges`).
- Entwurf seit dem gesehenen Stand geändert → `conflict_state = 'detected'`, der Konflikt-Diff entscheidet (übernehmen spiegelt ebenfalls).
- Offener Konflikt, gelöschter Post → übersprungen mit Grund.

Abschnitte ohne fehlende Bilder bekommen die Sperre frisch vom Entwurf (eine alte Bildsperre fällt). Der Nachzug läuft in der Sync-Kette des Buchs (`push.js#serializedSync`), nie gleichzeitig mit Push oder Import — sonst schriebe ein paralleler Push den eben gelesenen Entwurf, und `markLinkPulled` setzte den alten Stempel zurück.

Ergebnis `{ repaired, images, ctas, skipped: [{ pageId, reason }] }`.

## Schema

```sql
CREATE TABLE hubspot_connections (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id                INTEGER NOT NULL UNIQUE REFERENCES books(book_id) ON DELETE CASCADE,
  token_enc              BLOB NOT NULL,          -- AES via lib/crypto.js
  blog_id                TEXT NOT NULL,          -- contentGroupId
  author_id              TEXT NOT NULL,          -- blogAuthorId
  portal_id              TEXT,                   -- HubID für die Editor-URL
  initial_import_done_at TEXT,                   -- NULL = noch nie importiert
  last_import_at         TEXT,
  last_push_at           TEXT,
  default_cta            TEXT,                   -- Standard-CTA neuer Posts (NULL = keine)
  last_pull_at           TEXT,                   -- letzter Delta-Pull
  last_stats_at          TEXT,                   -- letzte Aufrufzahlen
  created_at, updated_at TEXT …
);

CREATE TABLE hubspot_page_links (
  page_id            INTEGER PRIMARY KEY REFERENCES pages(page_id) ON DELETE CASCADE,
  hub_id             INTEGER NOT NULL REFERENCES hubspot_connections(id) ON DELETE CASCADE,
  hubspot_post_id    TEXT NOT NULL,
  hubspot_state      TEXT,                       -- DRAFT | PUBLISHED | …
  hubspot_created_at TEXT,
  hubspot_updated_at TEXT,                       -- zuletzt gesehener Draft-`updated` (Vorab-Prüfung)
  last_pushed_at     TEXT,                       -- Sync-Punkt (Push; Import = Anlage der Seite)
  last_pulled_at     TEXT,                       -- Sync-Punkt nach „HubSpot übernehmen"
  hubspot_url        TEXT,
  conflict_state     TEXT CHECK(conflict_state IS NULL OR conflict_state IN ('detected','resolved-app','resolved-remote')),
  locked_blocks      TEXT,                       -- Push-Sperre (Migration 371), NULL = pushbar
  content_hash       TEXT,                       -- Fingerabdruck des zuletzt gesehenen Entwurfs (Delta-Pull)
  preview_key        TEXT,                       -- Vorschau ohne Login («Ansehen» bei Entwürfen)
  views              INTEGER,                    -- Aufrufe laut Reporting
  views_at           TEXT,
  UNIQUE(hub_id, hubspot_post_id)
);
```

**Zielwechsel:** anderer Blog oder anderes Portal (per `me()` beim Connect ermittelt) verwirft Links und Import-Stand ([db/hubspot.js](../db/hubspot.js)#`upsertConnection`, Antwort `targetChanged`); bei einem Blogwechsel fragt das Frontend vorher. Ein anderer Autor ist kein Zielwechsel. Der nächste Import verknüpft die Abschnitte wieder (siehe Import).

## Server-Module

| File | Inhalt |
|---|---|
| [lib/hubspot-client.js](../lib/hubspot-client.js) | REST-Wrapper auf dem geteilten HTTP-Kern ([lib/sync/request.js](../lib/sync/request.js)): Bearer-Auth, Zeitdeckel pro Request (`fetchWithTimeout`, 30 s; Upload 120 s), Token-Bucket je Token (100 req / 10 s; abbrechbar; Schlüssel `sha256(Token)`, nach 10 min ohne Request beim nächsten Zugriff verworfen), nach 429 ohne `Retry-After` ein ganzes Fenster Pause (`rateLimitFallbackMs` — das Limit rollt über 10 s, andere Integrationen des Portals zählen mit). Methoden: `me()` (`/account-info/v3/details`), `listBlogs()` (`/cms/v3/blog-settings/settings`), `listAuthors()`, `iteratePosts({ authorId, blogId, state })` (Filter als Gleichheits-Parameter, Cursor `paging.next.after`), `findPostsByName({ blogId, name, state })` (Filter + lokaler Vergleich, höchstens 20 Seiten), `getPost`, `getPostDraft`, `createPost` (kein Retry bei 5xx), `updatePostDraft`, `publishDraft(id)` (`POST …/draft/push-live`), `setPostState(id, state)` (`PATCH …/posts/{id}`), `schedule(id, publishDate)` (`POST /cms/v3/blogs/posts/schedule`), `patchPost(id, fields)` (zurückziehen, archivieren), `listTags`/`createTag`, `blogPostViews({ start, end })` (Reporting, blättert über `offset`), `uploadFile`; `postStatus(post)` → `{ state, currentState, publishDate, url }`. 401 → `HUBSPOT_AUTH_FAILED`, 403 → `HUBSPOT_FORBIDDEN`. |
| [lib/hubspot-html.js](../lib/hubspot-html.js) | siehe „HTML". |
| [lib/sync/image-mirror.js](../lib/sync/image-mirror.js) | Bild-Spiegel beim Zurücklesen (`mirrorRemoteImages`, `appImageRemoteMap`, `remoteImageKey`), siehe Eckdaten „Bilder beim Zurücklesen". Anbieter-neutral; heute nur HubSpot. |
| [lib/sync/providers/hubspot.js](../lib/sync/providers/hubspot.js) | Adapter (siehe oben) + `createLinkedPageFromHubspotPost` (Import über `lib/blog-pull.js#createLinkedPage`: idempotent, race-fest). |
| [lib/sync/providers/hubspot/meta.js](../lib/sync/providers/hubspot/meta.js) | Blog-Daten ↔ Post-Felder, Tag-Auflösung, Fingerabdruck (siehe «Blog-Daten»). |
| [lib/sync/providers/hubspot/cta-default.js](../lib/sync/providers/hubspot/cta-default.js) | Standard-CTA prüfen und anhängen. |
| [lib/sync/providers/hubspot/shared.js](../lib/sync/providers/hubspot/shared.js) | Hilfen des Adapters (Bild-/CTA-Sperre, Link anlegen, Spiegel). |
| [lib/sync/providers/hubspot/publish.js](../lib/sync/providers/hubspot/publish.js) | `publish` des Adapters: Verzweigung push-live / `PATCH state=PUBLISHED`, Nachprüfung am Post, Fehler-Codes (siehe Eckdaten). |
| [db/hubspot.js](../db/hubspot.js) | Connections + Links. `getConnection` entschlüsselt das Token, `getConnectionPublic` nie. Link-Operationen wie bei WordPress: `upsertLink` (Push = Sync-Punkt, setzt `conflict_state` zurück), `setConflictState`, `markConflictResolvedApp`, `markLinkPulled`, `markRemoteSeen`, `refreshLinkMeta`, `setRemoteStamp`, `setViews`; Verbindung: `touchPull`, `touchStats`, `setDefaultCta`. |
| [routes/hubspot.js](../routes/hubspot.js) | `POST /:book_id/test`, `POST /:book_id/blogs`, `POST /:book_id/authors`, `PUT /:book_id/default-cta` (siehe «Standard-CTA»), `POST /:book_id/connect` (`409 HUBSPOT_SYNC_RUNNING`, solange ein Sync des Buchs läuft — vor und nach dem `me()`-Test, `syncBusy`) — Token **immer im Body** (`__keep__` = gespeichertes), nie in der URL. Rest aus [routes/sync-router.js](../routes/sync-router.js). `/links` holt eine fehlende `portalId` (Verbindungen vor Migration 150) per `me()` nach — höchstens alle 10 Minuten pro Verbindung. |
| [routes/jobs/hubspot-sync.js](../routes/jobs/hubspot-sync.js) | Import, Delta-Pull und Bilder-Nachzug; Push und Abgleich über den geteilten Kern. Job-Typen `hubspot-import`, `hubspot-images` und `hubspot-pull` (pro Buch gegenseitig exklusiv, `409 HUBSPOT_SYNC_RUNNING`), `hubspot-push`, `hubspot-reconcile`. Fehler von Import und Bilder-Nachzug enden über `failSyncJob` (geteilter Kern) als `hubspot.error.<CODE>`, Rückfall `HUBSPOT_IMPORT_FAILED`. |
| [routes/jobs/hubspot-extras.js](../routes/jobs/hubspot-extras.js) | Jobs `hubspot-state` (zurückziehen/archivieren, Body `action`) und `hubspot-stats` (Aufrufzahlen), beide in der Sync-Kette. |
| [scripts/import-hubspot.js](../scripts/import-hubspot.js) | Ops-CLI: Import per Seitenname-Abgleich (mit `--update`, `--dry-run`). Nutzt Client, Titel-/Datumsregel und Jahres-Kapitel des Import-Jobs; legt keine Links an. |

## Import (`runHubspotImportJob`)

Wiederholbar: der erste Lauf übernimmt den Blog, jeder weitere („Neue Posts importieren") holt Posts nach, die noch keinen Abschnitt haben. `initial_import_done_at` bleibt der erste Lauf, `last_import_at` ist der jüngste.

1. Alle Posts des Blogs puffern (Vorauswahl `contentGroupId` + `state=PUBLISHED`); der Job prüft Status (`PUBLISHED`) und Autor (`blogAuthorId` = konfigurierter Autor) selbst und zählt Posts anderer Autoren (`otherAuthor` im Ergebnis). Aufsteigend nach `publishDate` (sonst `created`/`updated`) sortieren — HubSpot liefert newest-first, ungesteuert lägen Kapitel und Seiten rückwärts.
2. Pro Post `createLinkedPageFromHubspotPost`:
   - schon verlinkt → übersprungen (`skipped`);
   - **unverknüpfter Abschnitt gleichen Namens** (Import-Regel `YYYY-MM-DD: Titel`, sonst Titel ohne Datum bei genau einem Treffer; `buildRelinkIndex`) → wieder verknüpft (`relinked`). Gleicher Text → synchron; abweichender Text → `conflict_state = 'detected'`, der User entscheidet im Diff. So legt ein Import nach Trennen oder Zielwechsel keine Dubletten an;
   - sonst Seite `YYYY-MM-DD: Titel` im Jahres-Kapitel + Link, der Post-Titel zusätzlich als Titel der Titel-Werkstatt (`page_headline.titel`); trägt der Post Bilder, wird die Seite erst ohne Bilder angelegt (das Abschnittsbild braucht die `page_id`) und dann gespiegelt gespeichert. Die Push-Sperre steht gleich am Link. `last_pushed_at` = jüngster eigener Write (Seite oder Titel-Werkstatt; sonst zählte die Anlage selbst als lokaler Edit), `hubspot_updated_at` = `post.updated`.
3. Fortschritt `job.hubspot.import.progress` mit `{ done, total }`.
4. `markInitialImportDone`; bei `imported > 0` die Vortags-Baseline (`seedImportBaseline`).

## Frontend

- **Buchorganizer:** [hubspot-sync-card.js](../public/js/cards/hubspot-sync-card.js) ist ein dünner Wrapper über `sync-core.js` (Spec: `endpointBase`, `jobTypes`, `viewUrl`, `remoteState`, `pushNote`, `publishNote`, `liveUpdate: false`, `methods`). CSS-Accent `.sync-provider--hubspot`.
- **Abschnittskopf** (Notebook-Editor, Fragment [editor-sync-status.html](../public/partials/editor-sync-status.html)): Aufrufzahl, Aktionsmenü «Zurückziehen»/«Archivieren» ([sync/hubspot-actions.js](../public/js/cards/sync/hubspot-actions.js)) und «Blog-Daten» (anbieterneutral, [sync/blog-meta-dialog.js](../public/js/cards/sync/blog-meta-dialog.js)).
- **Bucheinstellungen** ([book-settings/hubspot.js](../public/js/book/book-settings/hubspot.js), Fragment [book-settings-hubspot.html](../public/partials/book-settings-hubspot.html)): Token (write-only), Blog- und Autor-Combobox (`POST /blogs|/authors`), Test, Verbinden (Rückfrage bei Blogwechsel), Import bzw. „Neue Posts importieren", Verbindung prüfen, «Bilder nachholen» (Job `hubspot-images`, mit Rückfrage), «Änderungen holen» (`hubspot-pull`), «Aufrufzahlen laden» (`hubspot-stats`), Standard-CTA, Trennen (Rückfrage nennt die Folgen). Gemeinsames mit WordPress in [sync-shared.js](../public/js/book/book-settings/sync-shared.js).

## i18n

`hubspot.connect.*`, `hubspot.status.*` (Panel), `hubspot.action.*`, `hubspot.repush.*`, `hubspot.conflict.title|remote|takeRemote`, `hubspot.cta.*`, `hubspot.views.*`, `hubspot.pull.*`, `blogMeta.*` (Blog-Daten-Dialog, anbieterneutral), `hubspot.error.<Server-Code>` (1:1 der `error_code`), `job.label.hubspot*`, `job.hubspot.*`. Badges und Konflikt-Knöpfe: `sync.status.*`, `sync.conflict.*` (geteilt).

## Tests

- **Unit:** [hubspot-html.test.mjs](../tests/unit/hubspot-html.test.mjs) (Allowlist, Jinja nur im Textstück, Links, Überschriften, Tabellen beidseitig, Unterlisten, Blöcke in `li`/`td`, `pre` mit `<br>`, Block-Läufe, Bilder nur im Push, Quellen als Klartext, Push-Zusätze raus beim Zurücklesen, Bildnachweis über drei Rundwege, geschützte Leerzeichen, `mailto:`/`tel:`/`#`-Links, Überschrift-`id`, Figur ohne Bild, `dl`; eigener Push-Output sperrt nie) · [hubspot-provider.test.js](../tests/unit/hubspot-provider.test.js) („übernehmen" mit Lead/Verzeichnis/Block-IDs, Stempel-Rückfall, Wiederverknüpfen, Draft-Suche vor dem Create, Import-Fehler-Keys, `/hubfs/`, `publishDraft`/`schedule`/`postStatus`) · [hubspot-db.test.js](../tests/unit/hubspot-db.test.js) · [sync-target-change.test.js](../tests/unit/sync-target-change.test.js) (Zielwechsel, Konflikt-/Pull-Stempel) · [sync-image-resolver.test.mjs](../tests/unit/sync-image-resolver.test.mjs).
- **Unit:** [hubspot-lossy.test.mjs](../tests/unit/hubspot-lossy.test.mjs) (Sperr-Kennungen inkl. `link-relative`/`table-span`/Meta-Feld/`format:anchor`, jede mit Text in de+en, Entity-Klammer kein Modul, Rand am Ende: sperrt nicht, wird wörtlich geliefert, Bild nach CTA macht ihn zur Mitte; CTA-Text nie im Abschnitt, `images`-Option, `remoteImageKey`).
- **Integration:** [hubspot-images.test.js](../tests/integration/hubspot-images.test.js) (Import spiegelt, Re-Push setzt die Original-Adresse ohne Upload ein; CTA/Modul sperren; altes Import-Abbild: Bildsperre, Nachzug für unveränderte, bearbeitete bleiben gesperrt — mutationsgeprüft: ohne Sperre bzw. ohne Cache-Eintrag rot) · [hubspot-sync.test.js](../tests/integration/hubspot-sync.test.js) gegen [mock-hubspot.js](../tests/integration/_helpers/mock-hubspot.js): Import (Jahres-Kapitel, Reihenfolge, Titel aus `name`, Baseline), Push (Draft + Link, Re-Push als `PATCH …/draft`, Titel-Werkstatt, Lead/Teaser), **Konflikt** bei geändertem Draft (mutationsgeprüft: ohne Stempelvergleich rot), **gelöschter Post** → `HUBSPOT_REMOTE_GONE` ohne stillen Neuanlage-Post, Abgleich (Status/URL nachziehen, Löschung), Bilder in den File-Manager + Tabelle, **verworfenes Bild** (HEIC) → fehlt im Post, `toastWarnings` (mutationsgeprüft), **paralleler Import** ohne verwaiste Seite (mutationsgeprüft), **Veröffentlichen**: neuer Entwurf per `PATCH state=PUBLISHED`, schon live per `push-live` (mutationsgeprüft), bleibt Entwurf / abgelehnt / Nachlesen scheitert → Warnung, `published` 0, Status am Link bleibt. · [hubspot-sync-guards.test.js](../tests/integration/hubspot-sync-guards.test.js): Sperre am Entwurf im Abgleich (Bildsperre fällt, CTA nur live sperrt nicht, CTA nur im Entwurf mitten im Text sperrt), CTA am Ende sperrt nicht und steht nach dem Push wieder im Entwurf (mutationsgeprüft: ohne Anhängen rot), CTA mitten im Text sperrt weiter, Nachzug hebt alte Bildsperre auf, fremder Entwurf gleichen Titels → Konflikt ohne PATCH (textgleicher wird aktualisiert), kein Schein-Konflikt nach «veröffentlichen»/«planen» (das Mock setzt `updated` dabei neu), toter Spiegel-Eintrag im Bild-Cache fällt, Nachzug wartet auf den Push (mutationsgeprüft: ohne Sync-Kette rot), leere 404 (Pfad weg) entfernt im Abgleich und in der Vorab-Prüfung keinen Link, eine `NOT_FOUND`-404 des Entwurfs schon (mutationsgeprüft: ohne `isGoneError` rot).
- **Unit:** [blog-meta.test.js](../tests/unit/blog-meta.test.js) (Normalisierung, Teil-Update ohne Schein-Stempel, Bild nur vom Abschnitt, Fingerabdruck, `metaFields`, Tag-Auflösung, Standard-CTA, WordPress-Felder).
- **Integration:** [hubspot-extras.test.js](../tests/integration/hubspot-extras.test.js): Delta-Pull übernimmt / Konflikt / nur Stempel; Push mit Blog-Daten und Standard-CTA; zurückziehen + archivieren (Link gelöst, Abschnitt bleibt); bleibt live → Job-Fehler; Aufrufzahlen + 403. [book-import.test.js](../tests/integration/book-import.test.js): Beitragsbild reist im `.swbook` (mutationsgeprüft).
- **Unit:** [hubspot-rate-limit.test.js](../tests/unit/hubspot-rate-limit.test.js) (Bucket je Token, Schlüssel gehasht + Aufräumen, Abbruch beim Warten, ein Fenster Pause nach 429).
