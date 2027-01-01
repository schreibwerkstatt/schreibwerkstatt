# LanguageTool-Integration

Self-hosted Rechtschreib-/Grammatik-/Stilprüfung über LanguageTool-Docker. Aktiv in allen drei Editoren ([docs/notebook-editor.md](notebook-editor.md), [docs/focus-editor.md](focus-editor.md), [docs/book-editor.md](book-editor.md)) und in Form-Feldern mit `data-spellcheck="spelling"`. Regelbasiert — **kein KI-Call**, daher als synchroner Proxy ausserhalb der Job-Queue erlaubt (Ausnahme von der „KI-Calls nur via Job-Queue"-Regel).

Browser-Spellcheck wird in allen drei Editoren deaktiviert, wenn LT aktiv ist: `:spellcheck="$store.config.languagetoolEnabled ? 'false' : 'true'"` — **als String**, nicht als Boolean. Alpine entfernt ein mit `false` gebundenes Attribut, und ohne `spellcheck` prüft der Browser am contenteditable trotzdem; dann trägt ein Wort zwei Linien (LT-Welle + Browser-Markierung). Test: [tests/e2e-app/editor-spellcheck-native.spec.js](../tests/e2e-app/editor-spellcheck-native.spec.js).

## Datenfluss

```
contenteditable ─ MutationObserver/input ─ debounce 1500ms ─┐
                                                            ▼
                                                  buildOffsetTable(root)
                                                            │
                                  text + positions[]        │
                                                            ▼
                                  POST /languagetool/check { text, language, bookId, pageId }
                                                            │
        ┌─────────────────── routes/languagetool.js ────────┴───────────────┐
        │  guardBook(bookId) ─► splitSegments (ein Segment pro Absatz)      │
        │  languagetool_para_cache: Treffer pro Segment-Hash                │
        │  Misses ─► packSegments(50KB) ─► Pool=4 fetch ${url}/v2/check     │
        │         ─► assignMatches ─► Cache (UNGEFILTERT)                   │
        │  alle Segmente ─► absolute Offsets ─► filterMatches               │
        │                   (Woerterbuch + Buchnamen + abgeschaltete Regeln)│
        └──────────────────────────────────────────────────────────────────┘
                                                            │
                                                            ▼
                            rangeFromOffset(table, m.offset, m.length)
                                                            │
                                  ┌─ Range pro Match ───────┴───────┐
                                  ▼                                 ▼
                       CSS.highlights.add(range)              squiggles.set(id, …)
                       (native wavy underline)                (Click-Hit-Test)
```

## Backend

### Settings & Routes

| Key | Default | Wo |
|---|---|---|
| `languagetool.enabled` | `false` | [lib/app-settings.js#DEFAULTS](../lib/app-settings.js) |
| `languagetool.url` | `''` | dito (z.B. `http://localhost:8010`) |
| `languagetool.picky` | `false` | dito |

Admin-UI: [public/partials/admin-settings.html](../public/partials/admin-settings.html) Tab `languagetool`. Test-Endpoint [routes/admin-settings.js#POST /admin/settings/test-languagetool](../routes/admin-settings.js) pingt `${url}/v2/languages`.

`/config` exposed nur Existenz-Flag, niemals URL: [routes/proxies.js#languagetool](../routes/proxies.js). Frontend liest in [app-state.js#languagetoolEnabled](../public/js/app/app-state.js) + [app.js](../public/js/app.js) via `cfg.languagetool?.enabled`.

### Proxy [routes/languagetool.js](../routes/languagetool.js)

`POST /languagetool/check` `{ text, language?, bookId?, pageId?, picky? }`:

- **Disabled-Fall:** `!enabled || !url` → `404 { error_code: 'LANGUAGETOOL_DISABLED', error: 'languagetool_disabled' }` (jede Fehlerantwort trägt `error_code` in Grossschreibung, `error` bleibt für ausgelieferte Clients daneben). Frontend behandelt als „Feature aus", kein Retry.
- **Buch-ACL:** `bookId` steuert Sprache, Buch-Wörterbuch und die Eigennamen des Buchs → `guardBook(req, res, bookId, 'viewer')`; fremdes Buch = `403`, kein Upstream-Call. `pageId` wird angenommen (ausgelieferte Clients senden es), aber nicht mehr verwendet — der Cache ist seitenunabhängig.
- **Sprache:** Buch-Locale (`getBookLocale`) > explizite Client-Sprache (≠ `'auto'`, nur als gültiger Locale-Tag `LANG_RE`, sonst ignoriert — sie ginge sonst als LT-Parameter und Cache-Key durch) > Profil-Default (`default_language`/`default_region`) > `'auto'`. `'auto'` bleibt nur ohne Buch und ohne Profil-Sprache übrig; dann geht `preferredVariants=de-CH,en-US` mit (die Buch-Defaults) — ohne sie prüft LanguageTool erkanntes Deutsch nach de-DE. Das SPA schickt immer `'auto'`: die Buchliste trägt keine Locale, der Server löst auf.
- **Body-Cap:** `TEXT_MAX = 500_000` Zeichen, JSON-Body 600 KB. Übergross → `413 { error: 'text_too_large' }`. Das Frontend teilt nicht; ein Abschnitt dieser Grösse zeigt die Plakette `too_large` und schickt keine Anfrage mehr, bis sein Text kürzer ist als der abgelehnte (sonst ginge bei jeder Tipp-Pause der ganze Text erneut an den Server).
- **Absatz-Cache:** `splitSegments(text)` ([lib/languagetool-chunk.js](../lib/languagetool-chunk.js)) zerlegt an `\n{2,}` (die Block-Grenzen aus `buildOffsetTable`) in Segmente; ein Absatz > 50 000 Zeichen wird an Satz-, notfalls an Wortgrenzen geteilt. Pro Segment `sha1` → `ltCache.getMany`. Nur Misses gehen an LT. **Why:** bei jeder Tipp-Pause geht der ganze Seitentext an den Proxy; geändert hat sich meist ein Absatz. Ein unveränderter Absatz kostet so keinen LT-Call, egal in welcher Seite, welchem Editor oder bei welchem Mitarbeiter er steht.
- **Packen + Pool:** `packSegments(misses, packTarget(missChars, PARALLEL))` verbindet Misses mit `\n\n` zu Upstream-Anfragen; `PARALLEL = 4` Worker. `packTarget` verteilt die offenen Zeichen auf die Worker (Zielgrösse zwischen `PACK_MIN = 4 000` und `CHUNK_MAX = 50 000`): eine geänderte Absatz-Handvoll bleibt eine Anfrage, eine ungecachte 30K-Seite geht als ~4 parallele Anfragen. **Why:** LT rechnet eine Anfrage auf einem Thread; in einem Stück dauert die 30K-Seite auf Prod ~3,6 s, auf vier Anfragen ~1,9 s. `assignMatches` verteilt die Treffer zurück auf die Segmente (Offsets relativ zum Segment); ein Treffer, der über eine Segmentgrenze reicht, fällt weg — er gehört keinem Absatz allein. Grenze bewusst: absatzübergreifende Stil-Regeln (z.B. gleiche Satzanfänge über Absätze hinweg) bleiben am Absatz kleben, in dem sie beim ersten Check standen, bis dieser sich ändert.
- **Cache-Write:** **ungefilterte** Treffer pro Segment, `ltCache.setMany` in einer Transaktion. TTL 30 Tage über [lib/cache-cleanup.js](../lib/cache-cleanup.js).
- **Filter beim Ausliefern** ([lib/languagetool-filter.js](../lib/languagetool-filter.js)#`filterMatches`), nach dem Zusammensetzen mit absoluten Offsets: Wörterbuch des Users (`dict.getCheckDict`, Buch + global; grossgeschriebene Einträge decken den Genitiv mit, s.u.), Eigennamen des Buchs (`ltNames.listBookNames` → `buildNameSet`: Figurenname, Kurzname, Schauplatz; Einzelwörter, Genitiv „Annas"/„Hans'") und abgeschaltete Regeln (`ltRules.getCheckSet`). Wörterbuch und Buchnamen greifen **nur gegen Rechtschreib-Treffer** (`SPELL` in der Regel-ID oder Kategorie `TYPOS`): eine Grammatik- oder Gross-/Kleinschreibungs-Meldung an einem Wörterbuch-Wort bleibt stehen — wie im Lektorat (`dropDictionaryFindings`). In Schweizer Text (`de-CH`/`de-LI`, auch bei `auto`) fällt zusätzlich jeder Treffer weg, dessen Vorschläge alle das beanstandete Wort selbst sind. **Why:** LanguageTool schreibt dort ß in Vorschlägen auf ss um; `FUSS_FUESSEN` («Füssen» → «Füßen») schlägt so das Wort vor, das schon dasteht.
- **Bindestrich-Zusammensetzungen:** LT meldet «Chilbi-Zelt» als Ganzes, wenn ein Teil unbekannt ist, und ebenso «Chilbi-Zeltt». `compoundRests` liefert für Rechtschreib-Treffer mit Bindestrich, von denen mindestens ein Teil im Wörterbuch oder unter den Buchnamen steht, die übrigen Teile; `_verifyParts` ([routes/languagetool.js](../routes/languagetool.js)) prüft sie in **einer** zusätzlichen LT-Anfrage einzeln (Teile durch `\n\n` getrennt, Sprache der Prüfung bzw. bei `auto` die erkannte, sonst Profil-Sprache). Die Zusammensetzung fällt, wenn LT jeden Rest-Teil allein ohne Rechtschreib-Treffer lässt. Urteile je `Sprache|picky|Teil` im Speicher (`PART_CACHE_MAX = 5000`, ältestes fällt zuerst) — sie hängen nicht am User. Scheitert die Nachprüfung, bleibt die Zusammensetzung markiert. **Why:** auf Prod standen 31 von 194 Einträgen als einzelne Zusammensetzungen im Wörterbuch («Chilbi-Zelt», «Chilbi-Besuch», «Chilbi-Abend» …); ohne Nachprüfung ginge jeder Tippfehler im zweiten Teil durch. **Why:** der Cache wird zwischen Usern geteilt — würde gefiltert gecacht, verschwände das Wörterbuch eines Mitarbeiters auch beim anderen. Und ein Wörterbuch-Add/-Remove wirkt ohne Cache-Invalidierung sofort.
- **Timeout + Abbruch:** `UPSTREAM_TIMEOUT_MS = 15_000` **pro Upstream-Anfrage** (`AbortSignal.any` aus Request-Signal und `AbortSignal.timeout`). Wirft ein Worker (Upstream-Fehler, Timeout), bricht der Request-Signal die übrigen ab; trennt der Client die Verbindung (`res.on('close')` vor dem Antworten — neuer Check nach Weitertippen), ebenso. Upstream-Fehler → `502 { error: 'languagetool_upstream', upstream_status }`, Timeout → `408 { error: 'languagetool_timeout' }`. Was bis zum Fehler schon beantwortet ist, landet trotzdem im Absatz-Cache: der Retry des Clients schickt nur noch den Rest.
- **Antwort:** `{ matches, language, chunks, cached, segments }` — `chunks` = Upstream-Anfragen, `cached` = Segmente aus dem Cache.
- **Latenz-Log:** jeder beantwortete Check schreibt eine INFO-Zeile `[lt|user|book] check <ms>ms chars= segmente= cached= offen= offenChars= anfragen= ltMax=<ms>ms treffer=<gefiltert>/<roh> lang=`. `ltMax` ist die längste Upstream-Antwort, die Differenz zur Gesamtzeit ist Proxy-Arbeit (Cache, Filter). Das Request-Log meldet erst ab 5 s (`langsam`). Gibt es Bindestrich-Rest-Teile, schreibt `_verifyParts` davor eine eigene INFO-Zeile `teile <ms>ms anzahl= cache= geprueft= ok=` (Dauer der synchronen Teile-Prüfung, Teile gesamt, davon aus dem Speicher, davon an LT geschickt, davon gültig); scheitert sie, eine WARN-Zeile mit Dauer und Teilzahl.
- **Logging-Context:** `guardBook` setzt den `book`-Slot. Schliesst sich die Verbindung ohne Antwort, schreibt die Route eine INFO-Zeile `Verbindung ohne Antwort geschlossen nach …ms` mit `readableAborted`/`socketDestroyed`/`socketError` — beim Weitertippen normal, zusammen mit einem 502 im Proxy-Log der Hinweis, welche Seite geschlossen hat. Verbindungsfehler vor jedem Handler (Parser, Timeout, Reset) protokolliert [lib/http-client-error.js](../lib/http-client-error.js) als `HTTP clientError <code>`.
- **Auth-Vertrag:** Abgelaufene Session bzw. ungültiges Device-Token (`swd_…`) liefert `401 { error_code: 'NOT_LOGGED_IN' }` ([lib/auth-guard.js](../lib/auth-guard.js): Redirect nur für Browser-Navigationen). Nötig, damit der Android-Client den Auth-Fehler erkennt (Token verwerfen → Pairing) statt nur ein generisches Fehler-Badge zu zeigen.

### LT-Server: Betrieb

Der Proxy kann nur parallelisieren, was der LT-Server parallel rechnet. Gemessen am Prod-Server (`meyay/languagetool`, ngrams de+en, `JAVA_XMX=2560m`): mit dem Image-Default **ShenandoahGC** lief der GC-Thread unter Last bei ~90 % CPU, die Prüf-Threads bei 10–20 % — vier parallele 7,5K-Anfragen brauchten 7–10 s, langsamer als seriell. Mit `JAVA_GC: G1GC` 1,9 s. **Why:** Shenandoah braucht freien Heap für die nebenläufige Evakuierung; ist der Heap durch die Pipeline-Pools fast voll, bremst es die allozierenden Threads (Pacing). Empfehlung: `JAVA_GC: G1GC` setzen; mehr Heap nur, wenn der Host RAM dafür hat (kein Swap → OOM-Risiko für Nachbar-Container).

### Abgeschaltete Regeln [routes/languagetool.js](../routes/languagetool.js) `/rules` + [db/languagetool-rules.js](../db/languagetool-rules.js)

`GET/POST/DELETE /languagetool/rules` mit `{ ruleId, bookId?, label? }`. `book_id` NULL = in allen Büchern aus, sonst nur in diesem Buch (Anlegen: `guardBook` viewer; Löschen **ohne** Buch-Guard, weil es nur eigene Zeilen trifft — sonst blieben Regeln eines Buchs, aus dem der User entfernt wurde, im Profil unlöschbar stehen). `label` ist die LT-Regelbeschreibung für die Liste im Profil (Reiter «Ausgeschaltete Regeln», `#profil/rules`, dort wieder einschaltbar). Gefiltert wird im Proxy, **nicht** über LTs `disabledRules`-Parameter — sonst hinge der geteilte Absatz-Cache an der Regelmenge eines Users.

### Dictionary [routes/dictionary.js](../routes/dictionary.js) + [db/user-dictionary.js](../db/user-dictionary.js)

`GET/POST/DELETE /dictionary` mit `{ word, bookId?, lang? }`. Mit `bookId` prüft `POST` die Buch-ACL (`guardBook` viewer); `DELETE` trifft nur eigene Zeilen und läuft deshalb ohne Buch-Guard (Einträge eines entzogenen Buchs bleiben im Profil löschbar). Client-Vertrag ist nur `POST`; die Pflege-Wege nutzt nur die Web-App:

- **`PUT /dictionary`** `{ word, bookId?, lang?, newWord, newBookId? }`: Schreibweise und/oder Geltungsbereich ändern; das Anlegedatum bleibt. Gibt es das Ziel schon, gehen beide in einem auf (`merged: true`). Buch-ACL nur am **Ziel**-Buch (die Quelle ist eine eigene Zeile, wie bei `DELETE`); unbekannter Eintrag → `404 DICT_ENTRY_NOT_FOUND`.
- **`POST /dictionary/import`** `{ words[], bookId? }`: eine Wortliste in einen Geltungsbereich (`lang = '*'`), eine Transaktion, max. 5000 Wörter (`400 DICT_IMPORT_TOO_LARGE`). Antwort `{ added, skipped, invalid }` (schon vorhanden bzw. über 80 Zeichen).
- **`GET`** liefert je Eintrag `covered_by`: den Eintrag, der ihn schon abdeckt — Genitiv neben dem grossgeschriebenen Nomen («Gislers» neben «Gisler») oder Buch-Eintrag neben demselben Wort für alle Bücher. Das Profil bietet dafür «Aufräumen» an.
- **NFC:** gespeichert wird `normWord` ([lib/dictionary-forms.js](../lib/dictionary-forms.js)), `buildDictionary`/`dictionaryHas` normalisieren beide Seiten — ein zerlegtes «ä» (NFD, z.B. aus einem nativen Client) trifft sonst den Text nie.
- **Profil** (Reiter «Wörterbuch», `#profil/dict`, [user-settings-dict.html](../public/partials/user-settings-dict.html) + [user-settings-dict.js](../public/js/user-settings-dict.js)): Wort anlegen mit Geltungsbereich, Bearbeiten als Picker-Popover, Import einer Textdatei (ein Wort je Zeile, `#` = Kommentar, Hunspell-`.dic` mit Wortzahl-Zeile und `/FLAGS`), Export als `.txt`. Der Reiter steht **auch ohne LanguageTool** (das KI-Lektorat liest das Wörterbuch ebenfalls).
- **Kopplung mit den Stilmarkierungen:** ist eine Kategorie der [Stilmarkierungen](notebook-editor.md#stilmarkierungen) einzeln ausgeschaltet (`cats[k] === false`, wirksamer Stand aus global + Buch, [db/book-shelf.js](../db/book-shelf.js)#`effectiveStyleMarks`), fallen die LT-Regeln weg, die dasselbe bemängeln ([lib/languagetool-filter.js](../lib/languagetool-filter.js)#`STYLE_KIND_RULES`): «Langer Satz» → `TOO_LONG_SENTENCE*`, «Wortwiederholung» → `*_REPEATEDWORDS_*`. Das gilt in allen Editoren und Formularfeldern. Der Hauptschalter der Stilmarkierungen zählt nicht (**Why:** aus ist die Vorgabe, sonst verlöre jeder ohne Stilmarkierungen diese Hinweise). [Je Abschnitt Ausgeblendetes](notebook-editor.md#je-abschnitt-ausblenden) wirkt nur auf die Prüfung dieses Abschnitts (`pageId` der Anfrage, [db/page-style-hidden.js](../db/page-style-hidden.js)#`hiddenForPage`); dort zählt auch «alles ausblenden», weil es eigens gewählt ist. `GERMAN_WORD_REPEAT_RULE` («als als») ist ein Tippfehler und bleibt. Umgekehrt wirkt «Regel ausschalten» nur auf LanguageTool. Nach dem Speichern prüft der offene Editor neu (`recheckSpelling` in [writing-aids.js](../public/js/writing-aids.js)). Die Formulare nennen die Kopplung je Kategorie (`styleKindLtHintKey`).
- **Profil, Reiter «Ausgeschaltete Regeln»** (`#profil/rules`, [user-settings-rules.html](../public/partials/user-settings-rules.html) + [user-settings-rules.js](../public/js/user-settings-rules.js)): eine Liste für alles, was der Notebook-Editor nicht mehr markiert — ausgeschaltete LanguageTool-Regeln (nur mit `languagetoolEnabled` geladen) ausgeblendete Kategorien der Stilmarkierungen (`cats[k] === false`, global und je Buch aus `book_shelf.writing_aids`) und je Buch ignorierte Wörter der Wortwiederholung (`writing_aids.repeatIgnore`). «Wieder einschalten» wirkt genau im Geltungsbereich der Zeile. Der Hauptschalter der Stilmarkierungen erscheint nicht: aus ist die Vorgabe. Eigener Reiter, weil die Liste über viele Bücher lang werden kann; er steht auch ohne LanguageTool.

- **Sprache:** `lang = '*'` → alle Sprachen, sonst LT-Locale-Tag (`de-CH`, `en-US`, …). `'auto'` ist **kein** gültiger Wert (Migration 142 normalisiert auf `'*'`).
- **Genitiv nur für Nomen** ([lib/dictionary-forms.js](../lib/dictionary-forms.js)): ein **grossgeschrieben** gespeicherter Eintrag gilt als Nomen und deckt `-s`, `-es` und (nach s/x/z/ß) `'`/`’` mit — «Riggenbach» → «Riggenbachs», «Säliwald» → «Säliwaldes», «Niklaus» → «Niklaus'». Kleingeschriebene Einträge gelten nur exakt. **Why:** ohne Wortarten-Tagger ist die Grossschreibung das einzige Nomen-Signal; blind auf alle Einträge angewandt ginge «schnachtes» zu «schnachte» als richtig durch. Dieselbe Stammbildung (`genitiveStems`) nutzen die Buchnamen und das Lektorat.
- **Scope:** `book_id` NULL → User-global, `> 0` → nur dieses Buch (Popover: „Ins Buch-Wörterbuch" / „Ins Wörterbuch (alle Bücher)"). `lang` ist faktisch immer `'*'` (das SPA kennt die Buch-Locale nicht und schickt `'auto'` → `'*'`).
- **Lookup im Proxy:** `getCheckDict(userEmail, bookId, lang)` matched `(book_id IS NULL OR book_id = ?) AND (lang = '*' OR lang = ?)` und liefert `{ words, nouns }` (beide lower-cased; `nouns` = grossgeschrieben gespeicherte Einträge).
- **Auth-Vertrag:** `401 JSON` statt Redirect über denselben Auth-Guard, gleiche Begründung wie beim Proxy.
- **Zweiter Konsument: das KI-Lektorat** ([routes/jobs/lektorat-dictionary.js](../routes/jobs/lektorat-dictionary.js), eingehängt in `lektorat-page.js#checkOnePage`, gilt damit für Abschnitts- und Buch-Lektorat). Dieselbe `getCheckDict`-Menge mit der Buch-Locale; davon nur die Wörter, die auf der Seite vorkommen — bei Nomen auch die Genitivformen, jede vorkommende Form einzeln (max. 200 im Prompt). Zwei Schichten: Block „KEINE Rechtschreibfehler“ in Einzel-/Stil- **und** Objektiv-Prompt (`blocks.js#_buildWoerterbuchBlock`) plus Backstop `dropDictionaryFindings`, der `rechtschreibung`-Findings auf Wörterbuch-Wörtern verwirft (andere Typen bleiben). Die Wörter der Seite stehen als `wb` in der Lektorat-`ctxSig` — nur wenn nicht leer, damit bestehende Cache-Zeilen ohne Wörterbuch-Treffer gültig bleiben. **Why:** sonst meldet das Lektorat, was LanguageTool still akzeptiert.
- **Keine Cache-Invalidierung beim Add/Remove:** der Absatz-Cache hält ungefilterte Treffer, der Proxy filtert beim Ausliefern.
- **Word-Cap:** 80 Zeichen.

### DB-Schema

```
languagetool_para_cache                       (Migration 305)
  PK (content_hash, lang, picky)
  matches_json TEXT  → UNGEFILTERTE Treffer, Offsets relativ zum Segment
  → kein Seiten-/User-Bezug; content_hash = sha1 über den Segment-Text.

languagetool_disabled_rules                   (Migration 305)
  user_email FK → app_users(email) ON DELETE CASCADE
  book_id    FK → books(book_id)   ON DELETE CASCADE, NULL = alle Bücher
  rule_id, rule_label
  UNIQUE (user_email, rule_id) WHERE book_id IS NULL
  UNIQUE (user_email, book_id, rule_id) WHERE book_id IS NOT NULL

user_dictionary
  user_email FK → app_users(email) ON DELETE CASCADE
  book_id    FK → books(book_id)   ON DELETE CASCADE, NULL = global
  UNIQUE analog languagetool_disabled_rules (+ lang)
```

## Frontend

### Dispatcher [public/js/cards/editor-spellcheck/dispatch.js](../public/js/cards/editor-spellcheck/dispatch.js)

Eine Instanz pro App, gestartet in [app.js#setupSpellcheckDispatch](../public/js/app.js). Beobachtet `editMode`, `focusActive`, `showBookEditorCard`, `languagetoolEnabled`, `selectedBookId` und hält **genau einen** Controller auf dem aktiven contenteditable. Prioritätskette: Focus > Notebook > Bucheditor.

| Editor | Selector | Scroll-Container |
|---|---|---|
| Notebook | `.page-content-view--editing` | gleich (overflow-y:auto + max-height:70vh) |
| Focus | `.focus-editor__content` | gleich (Scroll-Events bubblen nicht) |
| Bucheditor | `.book-editor-page-body[contenteditable="true"]` | window |

Bucheditor-Block-Wechsel via dedizierter MutationObserver auf `.card--bookeditor` mit `attributeFilter: ['contenteditable']` — bei jedem Block-Activate wird detach+attach getriggert.

Form-Felder (`input/textarea[data-spellcheck="spelling"]`) laufen parallel: focusin-getrieben, eine Controller-Instanz pro Feld (WeakMap-Cache), Cleanup via MutationObserver auf DOM-Removal. Kein Single-Active-Constraint.

### Controller [public/js/cards/editor-spellcheck/controller.js](../public/js/cards/editor-spellcheck/controller.js)

`createSpellcheckController({ root, scrollContainer, getHtml, onApplyReplacement, editorKind, getBookLocale, getBookId, getPageId, isEnabled, i18n })` → `{ attach, detach, refresh }`. Einziger externer Einstieg — die Bestandteile daneben werden nicht direkt konsumiert:

| Modul | Inhalt |
|---|---|
| `controller.js` | Pruef-Pipeline (debounce → fetch → render), Hit-Test, attach/detach |
| [typing-block.js](../public/js/cards/editor-spellcheck/typing-block.js) | Tipp-Absatz: verbirgt Treffer mit `ignoreForIncompleteSentence`, bis der Cursor den Absatz verlässt |
| [retry.js](../public/js/cards/editor-spellcheck/retry.js) | Wiederholung nach Netz-/Serverfehler mit wachsendem Abstand |
| [categories.js](../public/js/cards/editor-spellcheck/categories.js) | Klassifikation eines Matches (`categoryKey`, `matchId`, `isSpellingMatch`) + die drei Highlight-Toepfe (`createHighlightBuckets`) |
| [popover-mutations.js](../public/js/cards/editor-spellcheck/popover-mutations.js) | Filter: Mutationen nur am Wort-Popover lösen keinen Check aus |
| [badge.js](../public/js/cards/editor-spellcheck/badge.js) | Status-Plakette am Editor-Eck |
| [popover.js](../public/js/cards/editor-spellcheck/popover.js) | Befund-Popover: Inhalt (Kategorie, Meldung, Vorschläge, Aktionen) für den Wort-Popover-Kern [word-popover/](../public/js/word-popover/) (Rahmen, Mount, Position, Schliesswege, Tastatur-Modus — geteilt mit dem Popover der Stilmarkierungen, DESIGN.md «Wort-Popover») |
| [popover-parts.js](../public/js/cards/editor-spellcheck/popover-parts.js) | LanguageTool-Knöpfe (Vorschläge, Ignorieren, Wörterbuch, Regel, Info) — geteilt mit dem Formularfeld-Popover; ×-Knopf und Esc/Klick daneben aus [word-popover/parts.js](../public/js/word-popover/parts.js) |
| [requests.js](../public/js/cards/editor-spellcheck/requests.js) | Die drei Server-Anfragen (Prüfen, Wörterbuch, Regel) als Standard beider Controller |
| [extension-guard.js](../public/js/cards/editor-spellcheck/extension-guard.js) | Erkennung der LT-Browser-Erweiterung |
| [mapping.js](../public/js/cards/editor-spellcheck/mapping.js) | Text-Offsets ↔ DOM-Ranges, Schutzzonen |

**Squiggles ohne Overlay-DOM:** Native CSS Custom Highlight API (`CSS.highlights` + `Highlight`). Pro Kategorie ein globaler Highlight-Bucket (`lt-typo`, `lt-grammar`, `lt-style`), DOM-Ranges werden direkt hinzugefügt. Browser zeichnet wavy-Underline am Text-Lauf, scrollt nativ mit. Kein JS-Reposition bei Scroll, keine Span-Inseln im contenteditable. In Notebook- und Focus-Editor registriert der Dispatcher nur die Ranges im sichtbaren Band ([visible-buckets.js](../public/js/cards/editor-spellcheck/visible-buckets.js), Begründung in [notebook-editor.md](notebook-editor.md)); ohne Vorgabe entscheidet der Controller nach der Engine (`createDefaultBuckets`): Android-WebView nur das Band, Mac-Client (WebKit, nicht gemessen) alle. Der Bucheditor registriert alle. Gegated: [spellcheck-native-band.spec.js](../tests/e2e/spellcheck-native-band.spec.js), [focus-visible-marks.spec.js](../tests/e2e-app/focus-visible-marks.spec.js), [notebook-visible-marks.spec.js](../tests/e2e-app/notebook-visible-marks.spec.js).

Fallback bei fehlendem API-Support: `badge.update('disabled')`, sonst läuft die App ohne LT-Markierungen weiter.

**Kategorie-Mapping** ([categories.js](../public/js/cards/editor-spellcheck/categories.js)#`categoryKey`):
- `rule.id` enthält `SPELL` oder `category.id === 'TYPOS'` → `lt-typo` (rot).
- `category.id ∈ {STYLE, REDUNDANCY, TYPOGRAPHY}` → `lt-style` (gelb).
- Sonst → `lt-grammar` (blau).

**Staleness-Schutz:**
- `seq`-Counter pro Request; Late-Response mit `myReq !== seq` wird verworfen.
- `lastHtmlSnapshot = getHtml()` vor Fetch; nach Response Vergleich mit aktuellem `getHtml()`. Bei Mismatch entscheidet der **Text**: frische `buildOffsetTable` — Text gleich → mit der frischen Tabelle rendern, Text anders → `_scheduleCheck()`. **Nie still verwerfen:** ein reiner Attribut-Wechsel (Notebook-Autosave setzt `data-bid` an neuen Absätzen) ändert das Markup, weckt aber den MutationObserver nicht (er beobachtet keine Attribute) — eine verworfene Antwort liesse die Markierungen des vorigen Checks auf dem korrigierten Wort stehen. Gegated: [notebook-lt-stale-mark.spec.js](../tests/e2e-app/notebook-lt-stale-mark.spec.js).
- `AbortController` bricht ältere Requests bei neuem `_runCheck`.
- **Fehlerantwort** (Netz, 5xx): Markierungen, unter denen sich der Text seit ihrem Check geändert hat, fallen weg; unveränderte bleiben stehen, die Plakette zeigt `error`. **`404`** (Dienst serverseitig aus) stoppt weitere Anfragen bis zum nächsten Attach, **`413`** bis der Text kürzer ist (Plakette `too_large`, ohne Übersetzung beim Client Rückfall auf den Fehlertext). Gegated: [spellcheck-overlay.spec.js](../tests/e2e/spellcheck-overlay.spec.js).
- **Rückkehr auf den zuletzt geprüften Text** (tippen und wieder löschen, Inhalt neu gemountet): kein neuer Request. `_restoreLast` bricht eine laufende Anfrage ab und zeichnet Markierungen und Plakette aus dem letzten Ergebnis; fehlt es, wird normal geprüft. **Why:** die Plakette bliebe sonst auf «prüft» oder «Fehler» stehen. Gegated: [spellcheck-return.spec.js](../tests/e2e/spellcheck-return.spec.js).
- **Wiederholung ohne Tippen** ([retry.js](../public/js/cards/editor-spellcheck/retry.js)): nach Netzfehler, 5xx, `408` oder `429` prüft der Controller nach 3 s, 10 s, 30 s, danach alle 60 s erneut (`force`), bis eine Antwort kommt; jede Antwort setzt den Abstand zurück, jeder neue Check (Tippen) ersetzt den wartenden Versuch. Übrige 4xx kommen bei unverändertem Zustand wieder und werden nicht wiederholt (`401` meldet der fetch-Wrapper als abgelaufene Sitzung). **Why:** ein kurzer LT-Ausfall (Neustart, Netz) liesse die Plakette sonst auf «Fehler» stehen, bis der User den Text ändert. Gegated: [spellcheck-overlay.spec.js](../tests/e2e/spellcheck-overlay.spec.js).

**Tipp-Absatz** ([typing-block.js](../public/js/cards/editor-spellcheck/typing-block.js)): LanguageTool markiert manche Treffer mit `ignoreForIncompleteSentence` — „nicht melden, solange der Satz noch geschrieben wird“ (u.a. `PUNCTUATION_PARAGRAPH_END`, `DE_UNPAIRED_QUOTES`). Solche Treffer rendert der Controller im Block-Element, in dem zuletzt getippt wurde (`input` am Root → Block unter dem Cursor), nicht. Verlässt der Cursor den Absatz (`selectionchange`: anderer Absatz oder ausserhalb des Editors), erscheinen sie aus den zuletzt gerenderten Treffern ohne neue Anfrage; hat sich der Text inzwischen geändert, rendert der ohnehin laufende Check. Die Plakette zählt nur sichtbare Markierungen. Wörterbuch-Add und Regel-Abschalten verwerfen die gemerkten Treffer, damit ein Aufdecken den erlaubten Treffer nicht vor dem erzwungenen Check zurückbringt. **Why:** auf Prod trugen ~63 % der gecachten Treffer das Flag; ohne Rücksicht darauf markiert jede Tipp-Pause das Ende des halben Satzes. Gegated: [spellcheck-actions.spec.js](../tests/e2e/spellcheck-actions.spec.js).

**Plakette zählt die Markierungen** (`squiggles.size`, `_updateCount`) und wird nach Ignorieren/Wörterbuch/Regel sofort nachgezogen, nicht erst beim nächsten Check.

**Ersetzen prüft den Text unter der Range:** beim Rendern merkt sich jeder Squiggle `range.toString()`. Weicht der Text beim Klick auf einen Vorschlag ab (User hat ins markierte Wort getippt, Re-Check läuft noch im Debounce) oder ist die Range kollabiert, wird **nicht** ersetzt — Squiggle weg, Force-Re-Check. Die Range lebt mit dem DOM mit; ohne den Vergleich schriebe der Vorschlag über den veränderten Text.

**Popover-Aktionen halten den Befund, nicht die ID:** Ersetzen, Ignorieren und Wörterbuch arbeiten auf dem Squiggle-Eintrag vom Öffnen. Kommt bei offenem Popover ein Check zurück (Tippen kurz vor dem Klick), baut `_renderMatches` das Register neu — und hat sich davor Text verschoben, trägt derselbe Befund eine neue `matchId` (der Offset ist Teil davon). `_currentId(entry)` findet den aktuellen Eintrag über die DOM-Position der lebenden Range. Ein Nachschlagen über die alte ID liefe ins Leere: Klick auf den Vorschlag ohne Wirkung, Popover bleibt offen. Test: [tests/e2e/spellcheck-notebook.spec.js](../tests/e2e/spellcheck-notebook.spec.js) («…Treffer neu aufbaut»).

**Click-Hit-Test:** Kein DOM-Element pro Match — `mousedown` auf root → `_findMatchAtPoint(x, y)` prüft den Klickpunkt **geometrisch** gegen die `getClientRects()` der gespeicherten Squiggle-Ranges. Bewusst **nicht** über `caretPositionFromPoint`/`caretRangeFromPoint`: die liefern in einem gescrollten overflow-Container (`.page-content-view--editing`, `max-height: 70vh`) eine falsche oder leere Caret-Position, sodass der Treffer beim Scrollen zunehmend danebenliegt. ClientRects sind scroll- und engine-unabhängig korrekt. Vorgefiltert wird über `range.intersectsNode(ev.target)` (ohne Layout): gemessen werden nur die Markierungen im angeklickten Element, nicht jede des Abschnitts.

**Tastatur:** **Alt+Enter** mit dem Caret in einer Markierung öffnet deren Popover im Tastatur-Modus (Root-`keydown` in Capture, vor den Editor-Handlern). Der Fokus bleibt im Editor — ein fokussierter Knopf in der contenteditable-Insel nähme Caret und Fokus (Focus-Editor: Spotlight, Cursor-Ausblendung). Der Popover führt stattdessen eine aktive Wahl (`.is-active`, `aria-current`): Pfeile/Tab wechseln, Enter/Leertaste lösen aus, Esc schliesst, jede andere Taste schliesst und geht in den Text. Ausserhalb einer Markierung bleibt Alt+Enter dem Editor (Notebook: Tabellen-Dialog). Eintrag im Kürzel-Overlay: `shortcuts.item.spellcheckFix`.

`mousedown` und `click` teilen die Vorprüfung `_hitAt(ev)`: linke Taste, nicht im Popover, `ev.detail < 2` (Doppel-/Dreifachklick gewinnt — sonst liesse sich ein Wort unter einem Squiggle nicht mehr per Doppelklick markieren), Squiggles vorhanden. `mousedown` öffnet den Popover **ohne** `preventDefault` (die native Caret-Platzierung soll laufen); der Folge-`click` wird am selben Punkt unterdrückt, sonst folgte ein `<a href>` unter dem Squiggle dem Link.

**Der Popover steht dem Editieren im Wort nicht im Weg** (alle drei Editoren, ein Controller):
- **Zweiter Klick ins selbe Wort öffnet nicht neu.** Steht der Cursor beim `mousedown` schon im getroffenen Befund (Selection kollabiert, `entry.range.isPointInRange`, gelesen in der Capture-Phase **vor** der nativen Caret-Platzierung), schliesst der Controller einen offenen Popover und setzt nur den Cursor (`_caretInSquiggle`). Vorschläge zeigt erst wieder ein Klick von ausserhalb des Wortes, auch nach Escape/×. **Why:** sonst öffnet jeder Klick, mit dem der User eine Stelle im Wort ansteuert, den Popover erneut, und das Wort lässt sich kaum von Hand korrigieren.
- **Tippen schliesst den Popover** (`_onRootInput` am `input` des Roots). Wer selbst korrigiert, will keinen Vorschlag mehr; nach dem Neuumbruch läge ein offener Popover womöglich über der Cursor-Zeile. Popover-Knöpfe feuern kein `input` am Root, `_applyReplacement` schliesst vor seinem eigenen `input`.
Test: [tests/e2e-app/notebook-lt-popover-edit.spec.js](../tests/e2e-app/notebook-lt-popover-edit.spec.js).

**Popover-Mounting** (Host-Wahl + Geometrie im Wort-Popover-Kern, [word-popover/position.js](../public/js/word-popover/position.js), pure DOM-Mathematik ohne Controller-State — `resolvePopoverHost(scrollEl)` + `positionPopover(el, anchorRect, host)`):
- Interner Scroll-Container (Notebook/Focus): Popover als Kind des Scroll-Containers, `position: absolute` in Scroll-Content-Koordinaten. Popover ist `contenteditable="false"` (nicht-editbare Insel), MutationObserver filtert popover-eigene Mutationen (sonst trigger das Anhängen einen Re-Check, der Squiggles vor dem User-Klick verwirft).
- Window-Scroll (Bucheditor): Popover an `document.body`, position absolute in Document-Koordinaten.
- **Top-Layer:** liegt der Anker in einem offenen `<dialog>` oder im Element-Vollbild (Bucheditor-Vollbild), wählt `resolvePopoverHost(scrollEl, anchorNode)` über [fullscreen.js](../public/js/fullscreen.js)#`topLayerHost` das Top-Layer-Element als Host — ein `<body>`-Kind läge dahinter, sichtbar, aber inert. Im Dialog `position: fixed` (dessen `overflow: auto` schnitte ein absolutes Kind auf die Dialoghöhe ab), im Vollbild absolut wie im Scroll-Container. Die Scroll-Box wird beim **Öffnen** bestimmt, nicht beim Attach.
- Koordinaten im Scroll-Container rechnen ab der Innenkante (`clientLeft`/`clientTop`): der Notebook-Scroller hat 5 px Rahmen links. Ist der Host `position: static`, setzt `ensurePositioned` kurz `relative` und nimmt es beim Schliessen zurück.
- Vertikal (`placeVertical`): unter dem Wort, sonst darüber; passt der Popover auf keiner Seite, kommt er auf die geräumigere und wird per `max-height` gekappt (scrollt intern). **Nie auf das Wort geklemmt** — ein Popover über dem Wort verhindert Klick und Selektion darin. Horizontal: Clamp gegen Viewport bzw. Host-Sichtbereich. Test: [tests/unit/spellcheck-popover-position.test.mjs](../tests/unit/spellcheck-popover-position.test.mjs).

**MutationObserver-Filter `_isPopoverOnlyMutation`** — Mutationen, deren betroffene Knoten ausschliesslich in einem Wort-Popover liegen (`WORD_POPOVER_SEL`: der eigene Befund-Popover und der Popover einer Stilmarkierung im Notebook), triggern keinen Re-Check. Aus demselben Grund überspringt der Textstrom ([mapping.js](../public/js/cards/editor-spellcheck/mapping.js)#`_isSkippedIsland`) jedes `.word-popover`.

**Drei Schliesswege** — Outside-`mousedown` (document-Listener in Capture), **Escape** und der **Close-Button** im Header (`.word-popover__close`, Glyph `×` + `aria-label`/`data-tip` aus `spellcheck.popover.close`); dazu die Aktionen Vorschlag-Anwenden / Ignorieren / Zum-Wörterbuch. Escape und Outside-`mousedown` hängen als document-**Capture**-Listener am selben `AbortController` und enden mit dem Popover ([word-popover/parts.js](../public/js/word-popover/parts.js)#`installDismiss`) und ruft `stopPropagation()`: der Focus-Editor hört Escape an `window` in der Bubble-Phase ([editor/focus/card.js](../public/js/editor/focus/card.js)), würde also gleichzeitig den Fokus-Modus verlassen. Erstes Escape schliesst nur den Popover, zweites wirkt wieder normal. Bewusst nicht über ein `app`-Flag (wie Synonym-/Figur-Overlay) — der Controller ist host-agnostisch.

**Waisen-Knoten-Schutz `_purgeStrayUi()`** (im Controller, nicht im Popover-Modul — er raeumt fremde Kopien, nicht die eigene Referenz) — bei Notebook/Focus hängt der Popover IM contenteditable. Jede Operation, die den Root-Inhalt aus HTML neu aufbaut oder Blöcke teilt (Enter-Split, Undo, `content.innerHTML = …`, Laden von HTML mit mitgespeichertem UI-Markup), kann eine Kopie erzeugen, die die `popover`-Closure nicht kennt — ein Knoten ohne jeden Handler, den `popover.close()` nie abträgt: unschliessbar bis zum Reload. Darum entfernen `_openPopover`, `attach()` und `detach()` **jedes** `.word-popover`/`.lt-popover`/`.lt-badge` im Root, nicht nur die eigene Referenz. Das echte Badge ist Sibling von `root` und damit nicht betroffen.

**Apply-Replacement** läuft über editor-spezifischen Callback (`onApplyReplacement(range, text)`), zentral in [dispatch.js#_onApply](../public/js/cards/editor-spellcheck/dispatch.js): `range.deleteContents()` + `insertNode(textNode)` + Selection hinter Insertion + `input`-Event-Dispatch (Editor-Save-Pipeline triggert).

**Ignore (Session-only):** eine `Set` je Sitzung, gehalten im Dispatcher und als Option `ignored` an jeden Controller (Editoren und Formularfelder) gereicht — der Dispatcher baut bei jedem Edit-Modus-Eintritt und jedem Blockwechsel im Bucheditor einen neuen Controller, eine Liste im Controller verlöre das Ignorierte dabei (gegated: [lt-ignore-session.spec.js](../tests/e2e-app/lt-ignore-session.spec.js)). Schlüssel aus [categories.js](../public/js/cards/editor-spellcheck/categories.js): „Ignorieren" = `ignoreKey` (Regel + beanstandetes Wort + Satz), „Alle ignorieren" = `ignoreAllKey` (Regel + Wort, jede Stelle). **Nicht** über `matchId` (`offset:length:rule`) — der verschiebt sich mit jedem Zeichen davor, und der ignorierte Befund käme zurück. Kein DB-Persist.

**Add-to-Dictionary:** nur bei Spelling-Matches. Mit Buch zwei Knöpfe (Buch / alle Bücher), ohne Buch einer. POST `/dictionary` mit `{ word, bookId, lang }` (lang `'auto'` wird zu `'*'` gemappt). Bei Erfolg: Squiggle weg + Force-Check (der Server filtert neu, gleiche Wörter an anderen Stellen fallen mit).

**Regel abschalten:** mit Buch „in diesem Buch", sonst global; POST `/languagetool/rules` über die Controller-Dep `disableRule`. Alle Squiggles derselben Regel fallen sofort weg, dann Force-Check.

**Optionale Knöpfe nur mit Übersetzung:** „Alle ignorieren", „Ins Buch-Wörterbuch" und „Regel abschalten" rendert der Popover nur, wenn `i18n(key) !== key`. Der macOS-Client zieht den Controller per OTA-Bundle, löst Strings aber über seine eigene i18n-Bridge auf, die für unbekannte Keys den rohen Key liefert — dort erscheinen die Knöpfe erst, wenn die gebündelten Kataloge des Clients die Keys kennen und die Requests verdrahtet sind — beides entscheidet die Client-Seite (`getBookId`, `/languagetool/rules`).

**Badge** (`.lt-badge`): floating oben-rechts vom Editor (`offsetTop+6`, `offsetLeft+offsetWidth-8`), States `loading|matches|clean|extension|error|disabled|idle` mit Lucide-Icons + Tooltip via `data-tip`.

### Mapping [public/js/cards/editor-spellcheck/mapping.js](../public/js/cards/editor-spellcheck/mapping.js)

Pure Funktionen, testbar ohne Browser (läuft in linkedom — `SHOW_ELEMENT_AND_TEXT = 1 | 4` als rohe Bitmask, kein `NodeFilter.*`-Constructor):

- `buildOffsetTable(root)` → `{ text, positions: [{node, start, end}] }`. TreeWalker, Text-Node-Werte verketten. Block-Tags (P/DIV/LI/UL/OL/BLOCKQUOTE/H1-6/PRE/SECTION/…) fügen `\n\n` ein (LT-Paragraph-Break), `<br>` fügt `\n` ein. **Whitespace innerhalb von Text-Nodes bleibt unangetastet** — LT handhabt Tokenisierung selbst.
- `locateOffset(table, offset, length)` → `{ startNode, startOffset, endNode, endOffset }` oder `null`. Match darf über mehrere Text-Nodes spannen.
- `rangeFromOffset(table, offset, length)` → DOM-`Range` oder `null` (falls Offsets ausserhalb der Tabelle, z.B. nach DOM-Mutation).

UTF-16 Code Units = JS `String.length` = LT-Offset-Semantik. Keine Konvertierung nötig.

### Form-Controller [public/js/cards/editor-spellcheck/form-controller.js](../public/js/cards/editor-spellcheck/form-controller.js)

Eine Instanz pro `<input>`/`<textarea>` mit `data-spellcheck="spelling"`. Unterschiede zum contenteditable-Controller:

- Quelle: `el.value`, kein DOM-Walk.
- **Kein Inline-Squiggle** — Form-Felder rendern Text intern, kein `CSS.highlights`-Support. Stattdessen `.lt-badge.lt-badge--form` absolut rechts **im** Feld; Klick öffnet Popover mit Liste aller Tippfehler. Je Befund dieselben Knöpfe wie im Editor-Popover (aus `popover-parts.js`), Host-Wahl über `resolvePopoverHost(null, feld)`: im Tabellen-/Bild-Dialog liegt der Popover im Dialog. Ersetzen nur, wenn an der Stelle exakt der geprüfte Text steht.
- **Wrap-Pattern:** Beim ersten attach wickelt `_insertBadge` das Feld in `<span class="lt-field-wrap">` und hängt den Badge als zweites Kind ein. Beim detach unwrap (Feld zurück an Grandparent, Wrap entfernt). Alpine-Bindings bleiben intakt — das Element-Objekt wird nur verschoben, nicht ersetzt. Idempotent: wenn Feld bei Re-Attach schon gewrappt ist, wird nicht doppelt gewrappt.
- **Position:** in jedem Feld gleich, 6 px vom rechten Feldrand und senkrecht mittig auf der Textzeile, in einer mehrzeiligen Textarea auf der letzten. `badgePlace` misst am Feld (nicht am Wrap: der Abschnittstitel hat im Fokus negative Aussenabstände) und setzt `--lt-badge-y`/`--lt-field-end`; nachgeführt bei Fokus, Blur und Grössenänderung (`ResizeObserver`). Gate: wie unter «Layout-neutral».
- **Padding-Reservation:** CSS-Regel `.lt-field-wrap > input[data-spellcheck], .lt-field-wrap > textarea[data-spellcheck] { padding-inline-end: 32px !important }` reserviert rechts Platz. `!important` ist Pflicht, weil Karten wie `.card-title--input:focus` per `padding`-Shorthand alle 4 Seiten neu setzen — sonst überschreibt der Focus-Shorthand das `padding-inline-end` zurück und Text klebt am Badge.
- **Layout-neutral:** Das Einwickeln darf weder Feld noch Nachbarn verschieben. Der Wrap ist ein Grid (keine Unterlängen-Lücke unter Textareas, ein gestreckter Wrap streckt das Feld mit) und übernimmt `flex` und `align-self` des Feldes: `wrapLayout` liest die berechneten Werte vor dem Einwickeln und setzt sie als `--lt-field-flex`/`--lt-field-align`. Was der Wrap nicht übernehmen kann, ist eine Breite über `width` in einem Flex-Elternteil und die automatische Mindestbreite: solche Felder tragen `flex-basis` bzw. `align-self: stretch` und `min-width: 0`. Gate über alle geprüften Felder: [spellcheck-field-geometry.spec.js](../tests/e2e-app/spellcheck-field-geometry.spec.js).
- **Schliesswege** — Close-Button im Kopf, Escape (document-Capture + `stopPropagation`, per `AbortController` abgemeldet), Outside-Click.
- **Ignorieren/Wörterbuch** wie im Editor-Popover (`ignoreKey`, Buch-/Global-Knopf); Plakette und Liste werden sofort nachgezogen.
- **Lifecycle:** `_detachAllForms` (LT aus) leert auch die WeakMap `el → ctl` — sonst fände `_ensureFormCtl` nach dem Wiedereinschalten den abgehängten Controller und hinge ihn nie neu an.
- **Spelling-only Filter** — Grammar/Style/Punctuation wegfiltern. Titel/Notizen sind kurz, Grammar/Style bringen keinen Mehrwert und nerven.
- Apply via `el.setRangeText(text, off, off+len, 'end')` + `input`/`change`-Event (Alpine `x-model` bekommt mit, Undo-Stack bleibt intakt).
- Drift-Check vor Apply: steht an `offset/length` nicht mehr derselbe Text wie in `matchesText` (der Text, **zu dem die Treffer gehören** — nicht der der zuletzt gesendeten Prüfung, die gescheitert sein oder noch laufen kann), abbrechen + Re-Check. Das beanstandete Wort kommt ebenfalls aus `matchesText`.
- Debounce: `500ms` für `<input>`, `1000ms` für `<textarea>`.

### Locale [dispatch.js#_locale](../public/js/cards/editor-spellcheck/dispatch.js)

Liefert `'auto'`: die Buchliste (`/content/books`) trägt keine Sprache. Der Server löst über `bookId` bzw. den Profil-Default auf (siehe Proxy).

### Seiten-ID im Bucheditor

`getPageId` liest beim Bucheditor `data-book-editor-page` des aktiven Blocks, nicht `app.currentPage` (die Baum-Auswahl, die der Bucheditor nicht nachführt).

### Extension-Konflikt

LT-Browser-Extension injiziert eigene Squiggles → doppelte Underline. Detection in [extension-guard.js](../public/js/cards/editor-spellcheck/extension-guard.js): MutationObserver auf `document.body` (Trailing-Throttle 300 ms — ungedrosselt waere der Dokument-Scan Tipp-Latenz pro Tastendruck) prüft Selektoren `lt-div`, `lt-highlighter`, `[class*="lt-toolbar"]`, `[class*="languagetool"]`. Hit → Highlights leeren, Badge `'extension'`, Event `languagetool:extension-detected` dispatched.

Banner-Card [public/js/cards/editor-spellcheck-card.js](../public/js/cards/editor-spellcheck-card.js) (`editorSpellcheckCard`, Markup in [public/index.html](../public/index.html)) hört auf das Event und zeigt Hinweis. Per-Session dismissable via `sessionStorage['lt:extension-banner-dismissed']`. Marker verschwinden → `languagetool:extension-cleared`, Banner aus.

## CSS [public/css/editor/spellcheck.css](../public/css/editor/spellcheck.css)

Shared für alle Editoren + Form-Felder. Pflicht-Token: `--z-overlay-spellcheck` (Squiggle-Layer). Rahmen, Kopf, Vorschlags-Chips und Aktionszeile des Popovers stehen in [components/word-popover.css](../public/css/components/word-popover.css) (DESIGN.md «Wort-Popover», `--z-popover`); hier nur die Akzentfarbe je Kategorie (`.lt-popover.lt-squiggle--*` → `--word-popover-accent`/`-text`) und die Befund-Zeilen des Formularfeld-Popovers. Die `lt-popover__*`-Klassen an den Knöpfen sind reine Haken (Tests, Clients).

`::highlight(lt-typo|lt-grammar|lt-style)` setzen `text-decoration: underline wavy …` mit `text-decoration-skip-ink: none` (sonst Lücken unter `g`/`p`/`y`). Farben via `--color-err-border`/`--color-running`/`--color-style-border`.

Pro-Editor-Tweaks via `[data-editor="focus"]`/`[data-editor="book"]` auf Popover/Badge.

`.word-popover__close` sitzt in der rechten Spalte der ersten Kopfzeile, 24×24 Trefferfläche (Mobile 32×32).

## Tests

| Layer | Datei | Scope |
|---|---|---|
| Unit | [tests/unit/languagetool-mapping.test.mjs](../tests/unit/languagetool-mapping.test.mjs) | `buildOffsetTable`/`rangeFromOffset`: Block-Boundaries, Cross-Node-Matches, Whitespace |
| Unit | [tests/unit/languagetool-chunk.test.mjs](../tests/unit/languagetool-chunk.test.mjs) | `splitSegments`/`packSegments`/`assignMatches`: Absatz-Segmente, Satz-/Hard-Split, grenzüberschreitende Treffer |
| Unit | [tests/unit/languagetool-filter.test.mjs](../tests/unit/languagetool-filter.test.mjs) | Wörterbuch und Buchnamen (Genitiv, NFC, nur Rechtschreibung), Bindestrich-Rest-Teile, abgeschaltete Regeln |
| Unit | [tests/unit/dict-word-list.test.mjs](../tests/unit/dict-word-list.test.mjs) | Wortliste für den Profil-Import (Kommentare, Hunspell-`.dic`) |
| Integration | [tests/integration/dictionary-routes.test.js](../tests/integration/dictionary-routes.test.js) | Bearbeiten (Zusammenführen, Ziel-Buch-403, 404), Import, `covered_by`, NFC beim Anlegen |
| Integration | [tests/integration/languagetool-proxy.test.js](../tests/integration/languagetool-proxy.test.js) | Mock-LT: Forward, Disabled-404, Upstream-502, Timeout-408, Absatz-Cache, Wörterbuch pro User trotz geteiltem Cache, Buchnamen, Regeln, Buch-403, Worker-Abbruch bei Fehler, Cache der beantworteten Anfragen trotz Fehler, ungültige Client-Sprache, Bindestrich-Nachprüfung der Rest-Teile |
| E2E | [tests/e2e/spellcheck-actions.spec.js](../tests/e2e/spellcheck-actions.spec.js) | Ignorieren überlebt Text davor, Alle ignorieren, Plakette nach Ignorieren, kein Ersetzen über veränderten Text, optionale Knöpfe nur mit Übersetzung, Tipp-Absatz |
| E2E | [tests/e2e/spellcheck-return.spec.js](../tests/e2e/spellcheck-return.spec.js) | Rückkehr auf den geprüften Text: Plakette und Markierungen stimmen ohne neuen Request |
| E2E | [tests/e2e/spellcheck-overlay.spec.js](../tests/e2e/spellcheck-overlay.spec.js) | Top-Layer-Popover, Fehlerantworten (Markierungen, Wiederholung ohne Tippen, 404/413), Formularfeld-Drift (auch nach Fehlerantwort), Alt+Enter |
| Unit | [tests/unit/spellcheck-retry.test.mjs](../tests/unit/spellcheck-retry.test.mjs) | Welche Fehler wiederholt werden, Abstände, `reset`/`cancel` |
| Unit | [tests/unit/editor-shared-save.test.mjs](../tests/unit/editor-shared-save.test.mjs) | `stripLektoratMarks`: `.lt-popover`/`.lt-badge` raus (inkl. Fast-Path-Regression), `normalizeForCompare` bleibt stabil |
| Unit | [tests/unit/html-clean.test.js](../tests/unit/html-clean.test.js) | `stripEditorUiArtefacts` + `cleanPageHtml`: UI-Markup eines alten Clients landet nicht im Content |
| E2E | [tests/e2e/spellcheck-notebook.spec.js](../tests/e2e/spellcheck-notebook.spec.js) | Tippen → Debounce → Squiggle → Popover → Replace → Save; Escape, Close-Button (Maus + Tab/Enter), kein UI-Markup im Save |
| E2E | [tests/e2e/spellcheck-focus.spec.js](../tests/e2e/spellcheck-focus.spec.js) | Focus-Enter/Exit-Lifecycle, internes Scrollen (Container-Scroll, nicht Window); Escape-Priorität gegen den Editor-Handler, Waisen-Popover-Purge bei Open + Mount |
| E2E (App) | [tests/e2e-app/notebook-lt-popover-edit.spec.js](../tests/e2e-app/notebook-lt-popover-edit.spec.js) | Tippen schliesst den Popover; zweiter Klick ins selbe Wort setzt nur den Cursor; Klick in ein anderes Wort zeigt dessen Vorschläge |
| E2E | [tests/e2e/spellcheck-book.spec.js](../tests/e2e/spellcheck-book.spec.js) | Block-Activate-Switch: Squiggle wandert mit aktivem Block; Escape/Close am `<body>`-gemounteten Popover |

## Pflicht-Invarianten

- **`data-spellcheck="spelling"` auf jedem Prosa-Feld.** Buch-/Seiten-/Kapiteltitel, Notizen, Beschreibungen, Einleitungen, Ideen, Freitext-Kontext — alles bekommt das Attribut (siehe CLAUDE.md „LanguageTool auf Prosatextfeldern Pflicht"). Ausnahmen: Suchfelder, `numInput`, Admin-Settings, Find/Replace, Readonly-Felder. Wer ein neues Prosa-Feld baut, ohne das Attribut zu setzen, bricht die Regel.
- **Wrap-Pattern via Form-Controller, nicht im Markup.** Der `.lt-field-wrap`-Span entsteht beim attach automatisch, das Partial enthält nur das Attribut. Hand-Markup-Wrap ist Anti-Pattern und führt zu Drift mit dem Controller-Unwrap.
- **Locale-SSoT Server.** Wenn der Proxy eine `bookId` bekommt, gewinnt `getBookLocale(bookId)` über alles, was das Frontend mitschickt. Frontend liefert Locale nur als Fallback (Form-Felder ohne Buchscope).
- **`'auto'` ist kein Dictionary-Lang.** Wert `'auto'` wird in `/dictionary` zu `'*'` gemappt, sonst matched `getCheckDict` nie (Migration 142 hat tote Daten gelöscht). Frontend-Add muss das mappen.
- **Cache-Key enthält `picky` + `lang`.** Sprachwechsel oder Picky-Toggle dürfen alten Cache **nicht** wiederverwenden. PRIMARY KEY `(content_hash, lang, picky)`.
- **Cache ungefiltert, Filter beim Ausliefern.** Nichts Benutzerbezogenes (Wörterbuch, Buchnamen, Regeln) darf vor `ltCache.setMany` greifen und nichts davon als LT-Parameter (`disabledRules`) mitgehen — der Cache ist zwischen Usern und Seiten geteilt.
- **Buch-ACL vor allem anderen.** `bookId` entscheidet über Sprache, Buch-Wörterbuch und Eigennamen; `guardBook` läuft vor jedem Lookup.
- **Fehler und Client-Abbruch stoppen alle Worker.** Neue Upstream-Pfade hängen am Request-`AbortController`, Timeouts pro Anfrage.
- **Popover ist `contenteditable="false"`.** MutationObserver filtert Popover-Mutationen (`_isPopoverOnlyMutation`), sonst verschwinden Squiggles vor dem Klick. Gilt für jede neue UI, die der Controller in den Editor-Subtree einhängt.
- **Nie nur die eigene Popover-Referenz entfernen.** Wer den Popover-Lifecycle anfasst, räumt beim Öffnen/Mount/Unmount **alle** `.lt-popover`/`.lt-badge` im Root weg (`_purgeStrayUi`). Eine Kopie, die kein Controller mehr kennt, ist per Definition unschliessbar — sie hat keinen einzigen Handler.
- **Mindestens ein Schliessweg ohne Maus und einer ohne Tastatur.** Escape **und** sichtbarer Close-Button sind Pflicht, nicht nur Outside-Click: der Popover sitzt im contenteditable, auf Touch ist „daneben tippen" ein Klick in den Text.
- **Escape-Handler in Capture + `stopPropagation`.** Nicht in der Bubble-Phase registrieren — der Focus-Editor-Handler an `window` würde sonst zusätzlich feuern und den Fokus-Modus verlassen. Listener beim Schliessen abmelden (`AbortController`), sonst frisst ein toter Handler das nächste Escape.
- **UI-Markup nie persistieren.** `.lt-popover`/`.lt-badge` fliegen client-seitig in `stripLektoratMarks` ([editor/shared/html-clean.js](../public/js/editor/shared/html-clean.js)) und server-seitig in `stripEditorUiArtefacts` (Teil von `cleanPageHtml`, [lib/html-clean.js](../lib/html-clean.js)) raus. Der Client-Filter hat einen Fast-Path — ein neuer UI-Klassenname muss **auch in die `hasLtUi`-Trigger-Bedingung**, sonst greift der Early-Return und der Filter läuft nie.
- **Quellennachweise sind geschützte Bereiche, kein Text-Schnitt.** Quellen-Chips (`span.cite[data-src]`, [sources/cite-html.js](../public/js/sources/cite-html.js)) bleiben IM LT-Eingabe-Stream; `buildOffsetTable` liefert stattdessen `protectedRanges`, und `filterProtectedMatches` verwirft jeden Treffer, der ein Intervall **berührt** (nicht erst, wenn er ganz darin liegt — ein angewandter Vorschlag würde sonst Chip-Zeichen ersetzen und den Zeiger auf die Quelle zerstören). **Nicht** herausschneiden: die beiden Nachbar-Textknoten ergäben ein doppeltes Leerzeichen, und darauf hat LanguageTool eine eigene Regel — die Quellenangabe erzeugte den Fehler, den sie vermeiden soll. Gefiltert wird **genau einmal** (im Controller vor `_renderMatches`), damit Squiggles und Badge-Zahl dieselbe Menge sehen. `CITE_SKIP_SEL` in [mapping.js](../public/js/cards/editor-spellcheck/mapping.js) ist eine bewusste Kopie von `CITE_SEL` (das Modul hält sich frei von App-Bundle-Kanten), gegated durch [tests/unit/cite-guard-drift.test.mjs](../tests/unit/cite-guard-drift.test.mjs).
- **`seq` + `htmlSnapshot` doppelte Staleness.** Beide Checks sind Pflicht: Race „User tippt während Fetch" + Race „mehrere Checks parallel". AbortController allein reicht nicht (Response kann durch sein, bevor abort durchläuft).
- **Apply geht über `input`-Event, nicht direkt an Editor-State.** Save-Pipeline muss triggern (Notebook-Autosave/Focus-Save/Bucheditor-`_markDirty`). Direkter State-Write umgeht Stale-Write-Schutz und Draft-Storage.
- **CSS-Highlights sind global.** `CSS.highlights.set(name, …)` ist Document-scoped. Bei mehreren parallelen Editoren (theoretisch — Dispatcher verbietet's) würden Buckets kollidieren. Single-Active-Constraint ist die Garantie.
- **LT-URL niemals ans Frontend.** Nur Existenz-Flag in `/config`. Bei neuen Routes/Endpoints, die LT-Config zurückgeben, das wahren.
- **Body-Cap 500 KB im Proxy.** Das Frontend teilt nicht; > Limit antwortet der Proxy `413` ohne Retry.
