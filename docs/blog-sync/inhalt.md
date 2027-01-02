# Blog-Sync: Was übertragen wird: Blöcke, Titel, Blog-Daten, Quellen

Teil von [Blog-Sync](../blog-sync.md).

## Gutenberg-Block-Mapping (Push)

App-HTML → WP-Block-HTML:

| App-Tag | Gutenberg-Wrap |
|---|---|
| `<p>` | `<!-- wp:paragraph -->\n<p>…</p>\n<!-- /wp:paragraph -->` |
| `<h1>`…`<h6>` | `<!-- wp:heading {"level":N} -->\n<hN class="wp-block-heading">…</hN>\n<!-- /wp:heading -->` (Ebene 2 ohne `level`, Gutenbergs Vorgabe) |
| `<ul>` / `<ol>` | `<!-- wp:list -->` bzw. `{"ordered":true}`, je Punkt `wp:list-item`; eine **verschachtelte** Liste als eigener `wp:list`-Block im Listenpunkt (als rohes `<ul>` im `<li>` meldete der Block-Editor „unerwarteter Inhalt") |
| App-Klassen an `p`/`hN`/`ul`/`ol`/`li` | als Gutenberg-`className` + `class` (z.B. Todo-Liste `ul.todo`/`li.todo-item`) — der Pull behält genau diese (`_isAppClass`), die Blockart kommt zurück |
| `div.poem`, `div.msg-thread` | `wp:group {"className":"poem"}` bzw. `msg-thread`, je Zeile ein `wp:paragraph` (dieselbe Klassenliste wie `html-clean.js#_STRUCTURAL_DIV_CLASSES`) |
| loser Wrapper mit Blöcken (`<div>`, `<section>`…) | seine Kinder als Blöcke — nie `<p><p>…</p></p>` |
| `<blockquote>` | `<!-- wp:quote -->\n<blockquote class="wp-block-quote">…</blockquote>\n<!-- /wp:quote -->` |
| `<pre>` | `<!-- wp:code -->\n<pre class="wp-block-code"><code>…</code></pre>\n<!-- /wp:code -->` — der Text steht in `<code>`, weil Gutenbergs `core/code` ihn dort liest (ohne: „unerwarteter Inhalt"); App-Klassen (Diagramm `mermaid`) als `className`. Der Pull packt `<pre><code>` wieder zu `<pre>` aus. |
| `<hr>` | `<!-- wp:separator -->\n<hr class="wp-block-separator"/>\n<!-- /wp:separator -->` |
| Inline (`strong`, `em`, `a`, `u`) | unverändert innerhalb des Blocks |
| `<figure>`/`<img>` | `<!-- wp:image {"id":N,"sizeSlug":"full"} -->\n<figure class="wp-block-image size-full"><img src="…" alt="…" class="wp-image-N"/>…figcaption…</figure>\n<!-- /wp:image -->` (Attachment-ID `N` nur wenn bekannt; `figcaption` und ein Link ums Bild erhalten). Der **Bildnachweis** (`p.figure-credit`) folgt als eigener `wp:paragraph {"className":"figure-credit"}` — ein `<p>` in der Figur machte den Bildblock ungültig; der Pull hängt ihn wieder ein. Verschachtelte Figuren (früher importierte Galerie) → ein Bildblock je Bild. **Grösse/Ausrichtung** (`figure--large|medium|small`, `figure--left|right`, [notebook-editor.md](../notebook-editor/toolbar.md#abbildung-legende-ersatztext-bildnachweis)): Ausrichtung als `align` im Block-JSON + `alignleft|right` an der Figur, die App-Klassen als `className` — der Pull liest sie wieder zurück. |
| `<video>`, `<audio>`, `<iframe>`, `<embed>`, `<object>` | strip (nicht round-trip-fähig) |
| `<table>` | `wp:table` in `<figure class="wp-block-table">`; Kopf-, Rumpf- und Fusszeilen, `<th scope>` im Rumpf, `colspan`/`rowspan` und die Ausrichtung (`data-align` ↔ `has-text-align-*`) bleiben, `<caption>` ↔ `<figcaption>` |
| `id` (HTML-Anker) an `p`/`hN`/`ul`/`ol`/`blockquote`/`pre`/Tabelle/Bildfigur | bleibt als `id`-Attribut am Block-Element (Tabelle: an der `<figure>`, der Pull hebt ihn auf die `<table>`). Gutenberg liest den Anker (`supports.anchor`) aus dem `id` des gespeicherten HTML, nicht aus dem Kommentar. Anker an Listenpunkt, Gruppe/`div`, Zelle/Zeile, Legende oder `<img>` schreibt der Push nicht → Sperre `format:anchor` |
| `<ol type="a">` (auch `A`, `i`, `I`) | `wp:list {"ordered":true,"type":"lower-alpha"}` + `style="list-style-type:lower-alpha"` (so speichert Gutenberg die Nummerierungsart); der Pull hebt `list-style-type` wieder auf `type`. Eine andere Art (`lower-greek` …) sperrt als `format:style-list-style-type` |
| loser Wrapper ohne Text, nur mit Bild (`<div><figure>…`) | das Bild als `wp:image`, nicht verworfen |

Unit-Tests: Grund-Mapping in `tests/unit/wp-html.test.mjs`, App-Blöcke + Round-Trip + Sperre in `tests/unit/wp-html-blocks.test.mjs`.

## Titel

SSoT [lib/blog-title.js](../../lib/blog-title.js), gilt für WordPress **und** HubSpot.

**Raus (Push, Create und Update):** Titel-Werkstatt-Titel (`page_headline.titel`), sonst der Seitenname **ohne** den app-internen Datums-Präfix `YYYY-MM-DD: `. Beim Update geht der Titel immer mit (leer → nicht), damit eine Umbenennung in der App in WordPress ankommt — bei einem Abschnitt mit Werkstatt-Titel (jeder importierte) ist das eine Änderung des Titels im Kopf bzw. in der Titel-Werkstatt, nicht des Seitennamens — der Push-Pre-Check fängt vorher ab, dass drüben jemand den Titel geändert hat.

**Rein (Pull-Update, „WP gewinnt"):** `title.raw` (context=edit, unkodiert); nur ohne `raw` wird `title.rendered` gelesen und **entity-dekodiert** — wptexturize schreibt dort `&#8217;`/`&#8211;`/`&amp;`. Ziel ist dieselbe Stelle, aus der der Push liest: hat die Seite einen Werkstatt-Titel, landet ein geänderter WP-Titel **dort** (sonst überschriebe der nächste Push ihn mit dem alten); sonst im Seitennamen, und dessen **lokaler Datums-Präfix bleibt stehen** (er ist Ordnung im Buchorganizer und soll nicht auf das UTC-Datum des Posts springen). Umbenennungen landen in `job.result.renamed`; `sync-core.js#_applyPushRenames` zieht Tree und offenen Editor-Titel nach.

**Neu angelegt (Import, Pull-Create):** der Post-Titel geht in die Titel-Werkstatt (`page_headline.titel`) — dort pflegt ein Blog seinen Titel, und Push wie Pull lesen ihn von dort. Der Seitenname wird `YYYY-MM-DD: Titel` mit dem Datum des Posts in Ortszeit der Website (`date`, sonst `date_gmt`/`modified_gmt`) — dasselbe Datum, das der Blog zeigt; `date_gmt` schob Posts kurz nach Mitternacht auf den Vortag und am Neujahrsmorgen ins Vorjahres-Kapitel.

**Titel-Werkstatt, übrige Felder:**

- **Lead** → erster Block des Posts, in einem `wp:group` mit Marker-Klasse `sw-headline` (`HEADLINE_MARKER_CLASS` in `lib/wp-html.js`). Der Pull schneidet ihn heraus und meldet den Text (`stats.lead`) → `page_headline.lead`. Derselbe Akkumulations-Schutz wie beim Quellenverzeichnis: im Manuskript darf er nie ankommen. Fehlt der Block im Post, bleibt der Werkstatt-Lead unangetastet (keine Aussage).
- **Teaser** → `excerpt`. Zurück nur, wenn die Seite einen Teaser führt — ein in WordPress gepflegter Auszug gehört WordPress. Wird der Teaser in der App geleert, leert der Push den Auszug (`excerpt: ''`) **nur**, wenn der letzte Push ihn aus dem Teaser gesetzt hatte (`blog_page_links.excerpt_from_app`, schreibt `linkAfterPush`); sonst geht kein `excerpt` mit.
- **Dachzeile** → geht nicht mit: WordPress setzt den Post-Titel über den Inhalt, eine Dachzeile im Inhalt stünde **unter** der Schlagzeile.

## Blog-Daten

Was ein Beitrag ausser Text und Titel-Werkstatt trägt, je Abschnitt in **`page_blog_meta`** ([db/blog-meta.js](../../db/blog-meta.js), Migration 401): Beitragsbild (`featured_image_id` → ein Bild **dieses** Abschnitts, `page_images`, SET NULL) + Alt-Text + «ohne Beitragsbild», Schlagworte (JSON-Liste von Namen, höchstens 30), SEO-Titel, Meta-Description, Slug. **Anbieterneutral:** WordPress und HubSpot lesen dieselbe Zeile beim Push (`provider.prepareMeta` → `create`/`update`, Vertrag im Kopf von [routes/jobs/sync/push.js](../../routes/jobs/sync/push.js)).

- **Leer heisst «drüben stehen lassen»**, nicht «leeren». Der Server normalisiert nur (Leerraum, Tag-Dubletten ohne Rücksicht auf Gross/Klein, Slug-Zeichen, Längendeckel); was ein Anbieter ablehnt, meldet der Push.
- **Sync-Status:** `updated_at` der Zeile zählt wie die Titel-Werkstatt als lokale Änderung (`push-needed`; Server [lib/sync/local-stamp.js](../../lib/sync/local-stamp.js), Frontend `sync-core.js#computeSyncStatus`, beide `/links` liefern `blog_meta_updated_at`). Ein Patch ohne Änderung schreibt keinen Stempel.
- **Meta-Description:** Blog-Daten, sonst Teaser (der Push löst das auf, bevor der Adapter sie sieht). **Slug:** Blog-Daten; ohne beim Anlegen aus dem Titel, beim Update keiner.
- **WordPress:** Schlagworte → `tags` (Namen über `GET /tags?search=` aufgelöst, fehlende angelegt, `term_exists` übernommen, [lib/wp-client.js](../../lib/wp-client.js)#`resolveTags`), Beitragsbild → `featured_media` (Upload über den Bild-Resolver, braucht eine Mediathek-ID; «ohne» → `0`), Slug → `slug`. SEO-Titel und Meta-Description kennt WordPress ohne SEO-Plugin nicht — sie gehen nicht mit. Zurückgelesen werden die Blog-Daten bei WordPress nicht.
- **HubSpot:** Abbildung und Rückweg in [hubspot-sync.md → „Blog-Daten"](../hubspot-sync.md#blog-daten).
- **UI:** Dialog «Blog-Daten» ([partials/blog-meta-dialog.html](../../public/partials/blog-meta-dialog.html), [cards/sync/blog-meta-dialog.js](../../public/js/cards/sync/blog-meta-dialog.js), Magic `$blogMeta(pageId)`), geöffnet aus dem Abschnittskopf des Notebook-Editors und aus dem Push-Dialog. Beitragsbild aus den Bildern des Abschnitts oder neu hochgeladen (`POST /content/pages/:id/images`, steht dann nicht im Text); Schlagworte über `tagInput` mit Vorschlägen (im Buch benutzt + Tags des verbundenen Blogs, HubSpot und WordPress, je Verbindung 10 min gecacht; ein nicht erreichbarer Blog fällt still weg, Log-Warnung). Routen [routes/blog-meta.js](../../routes/blog-meta.js): `GET|PUT /blog-meta/pages/:page_id`, `GET /blog-meta/books/:book_id/tags`, nur Buchtyp «Blog».
- **`.swbook`:** die Zeile reist im Werk-Block; das Beitragsbild reist mit den Bild-BLOBs des Abschnitts (Export nimmt es mit, obwohl es nicht im Text steht) und wird beim Import über die Bild-Map des Text-Imports umgeschlüsselt.

## Quellenverzeichnis im Post

Bei `bibliography_enabled && bibliography_in_blog` (Bucheinstellungen → Quellen) hängt der Push das Quellenverzeichnis an den Post. **Einheit ist die Seite** — ein Post ist genau eine Seite, also läuft `buildBibliography({ bookId, pageIds: [pageId], userEmail })`; die Nummern des numerischen Stils folgen den Fundstellen dieses einen Posts ab 1. Davor läuft `resolveCitesInHtml` über das Seiten-HTML, damit der Kurzbeleg im Chip den aktuellen Zitierstil zeigt (der gespeicherte Text ist nur ein Cache — siehe [publikation-export.md](../publikation-export.md) und `lib/bibliography.js`).

Markup: ein `wp:group` mit der Marker-Klasse, darin `wp:heading` + `wp:list` (Autor-Jahr-Stile) bzw. `wp:paragraph` je Eintrag (numerischer Stil — sein `[n]`-Präfix ist selbst das Label, und eine auto-numerierte `<ol>` würde bei `bibliography_scope='all'` falsch zählen, weil unzitierte Quellen ohne Nummer hinten anhängen).

```
<!-- wp:group {"className":"sw-bibliography"} -->
<div class="wp-block-group sw-bibliography">
<!-- wp:heading --><h2 class="wp-block-heading">Quellenverzeichnis</h2><!-- /wp:heading -->
<!-- wp:list --><ul><!-- wp:list-item --><li>Kafka, F. (1915). <em>Die Verwandlung</em>.</li><!-- /wp:list-item --></ul><!-- /wp:list -->
</div>
<!-- /wp:group -->
```

### Pflicht-Invariante: der Pull entfernt es wieder

**Das angehängte Verzeichnis MUSS beim Pull verschwinden.** Der Sync ist bidirektional mit LWW: bleibt es stehen, liest der nächste Pull es als Seitentext ins Manuskript, der Push danach hängt ein zweites an — und es wächst pro Zyklus weiter. Das Verzeichnis ist ein **Render-Artefakt** und darf nie in `pages.content` landen (Invariante A in `lib/bibliography.js`).

Umsetzung: `appToWpHtml` schreibt den Marker (`BIBLIOGRAPHY_MARKER_CLASS`), `wpToAppHtml` entfernt `div.sw-bibliography` wie die `_DROP_EMBEDS`. Beide Richtungen stehen **bewusst in derselben Datei** — auf zwei Module verteilt hält die Invariante nicht. Gutenberg schreibt `className` in die Klassenliste des gerenderten `<div>`, der Marker ist also in `content.raw` **und** `content.rendered` zu finden; der Klassenfilter von `wpToAppHtml` behält ihn (Theme-Klassen fliegen raus, siehe `_isAppClass`).

Gegated durch `tests/unit/wp-html.test.mjs`: `appToWpHtml → wpToAppHtml` mit Verzeichnis muss buchstabengleich dasselbe liefern wie ohne, über drei Zyklen hinweg, mit erhaltenem `data-src`/`data-loc` am Chip. Der Pull-Strip ist mutationsgeprüft (Strip deaktivieren ⇒ drei Tests rot).

### KSES: Chip ohne Zeiger

WordPress' KSES entfernt `data-*`-Attribute, wenn dem verbundenen Benutzer die Capability `unfiltered_html` fehlt (bei Multisite fehlt sie auch Admins). Dann kommt vom Pull ein `<span class="cite">(Kafka, 1915, S. 44)</span>` **ohne Zeiger** zurück — eine Quellenangabe, die auf nichts zeigt.

> **Nicht empirisch verifiziert.** Ob eine konkrete Instanz die `data-*`-Attribute durchlässt, hängt an Rolle und Multisite-Setup des verbundenen Benutzers und ist gegen eine echte Instanz noch nicht gemessen. Der Code ist deshalb defensiv gebaut und funktioniert in **beiden** Fällen: überlebt der Zeiger, passiert nichts; fällt er weg, greift die Degradierung unten. Wer es prüft: eine Seite mit Quellenangabe pushen, pullen, im Seiten-HTML nach `data-src` sehen — bzw. auf den Hinweis im Blog-Tab achten. Ergebnis dann hier eintragen und diesen Kasten entfernen.

`wpToAppHtml` degradiert solche Chips zu reinem Text: der lesbare Kurzbeleg bleibt im Satz (er ist das einzige, was noch da ist), das Chip-Markup fällt weg. **Es wird nie auf eine Quelle geraten** — nicht über den Chip-Text (der ist explizit nur ein Cache und unterscheidet zwei Quellen desselben Autors im selben Jahr nicht) und nicht über die Quellenliste des Buchs; ein falscher Zeiger wäre schlimmer als keiner, weil er unbemerkt ins Verzeichnis wanderte. Der Fall wird gezählt (`stats.citesDegraded`), landet in `job.result.citesDegraded` von Import und Pull, geht als Warnung ins Log und erscheint im Blog-Tab als `.card-form-warn`-Hinweis (`blog.status.citesDegraded`).

Ein `span.cite` mit unbrauchbarem `data-src` (`"0"`, `"abc"`) ist laut SSoT kein Nachweis, sondern Fremdmarkup — es wird ebenfalls entpackt, aber **nicht** als KSES-Verlust gezählt.
