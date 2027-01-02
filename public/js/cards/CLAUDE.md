# Karten-Regeln (`public/js/cards/`)

Gilt zusaetzlich zur Root-[CLAUDE.md](../../../CLAUDE.md). Volltext zu Memo, Katalog-Store, Reitern mit URL, Scroll und Palette: [docs/karten.md](../../../docs/karten.md) — vor einer Änderung am Mechanismus selbst lesen.

- **Frontend-State: zuerst [docs/state-modell.md](../../../docs/state-modell.md)** — verbindliche SSoT. Vor jeder State-Änderung dort die Ebene wählen: Root (`Alpine.data('lektorat')`, Slice in [app-state.js](../app/app-state.js)) · Karte (`Alpine.data('xxxCard')`) · Store (`Alpine.store(...)`). Berührt die Änderung das Modell (Slice-Tabelle, Editor-Modi und ihre Invarianten), zieht die Doku im selben Commit mit; eine Editor-Modus-Erweiterung folgt dem Schritt-Rezept an deren Ende.
- **Globale Listener nur mit `{ signal: this._abortCtrl.signal }`.**
- **Mehrfach pro Render gerufene Aggregate sind memoisiert** — nur über `...memoMethods` aus [card-memo.js](card-memo.js): `_memo(key, deps[], fn)`, `_memos` im Initial-State, `loadXxx`/`resetXxx` setzen `this._memos = {}`, Rechenkern als `_computeXxx`. `_memos` bleibt reaktiv (nie `Alpine.raw`). Gate: [dedup-tripwire.test.mjs](../../../tests/unit/dedup-tripwire.test.mjs).
- **State explizit deklariert** — im `Alpine.data`-Objekt oder in `app-state.js`, keine `this._privates`, die erst in Methoden auftauchen. Ausnahme: dokumentierte Re-Entry-Guards (`_loadingBookId`).

## Neue Karte anlegen

**Root** (`x-data="lektorat"` am `<body>`) hält Navigation, Session, i18n, die `showXxxCard`-Flags (SSoT für Hash-Router + Exklusivität; die drei der Editor-Leiste sind Sicht auf `asideSlot`), Job-Queue-Footer, Auto-Save, Selection und Querschnitts-Methoden (`t`, `selectPage`, `gotoStelle` …). **Jede Karte** ist eine Sub-Komponente mit eigenem Fach-State und Lifecycle; Inventar: [register-cards.js](../app/register-cards.js).

1. Fachmodul in `public/js/` → `export const xxxMethods = { … }`.
2. `public/js/cards/xxx-card.js` → `Alpine.data('xxxCard', () => ({ ...state, init(), destroy(), ...xxxMethods }))`, Lifecycle über `setupCardLifecycle` ([card-lifecycle.js](card-lifecycle.js)), exportiert als `registerXxxCard()`, aufgerufen in `register-cards.js`.
3. Partial `public/partials/xxx.html`, `x-data="xxxCard"` am Wurzel-`<div class="card">`.
4. **Eintrag in `EXCLUSIVE_CARDS`** ([feature-registry.js](feature-registry.js)), minimal `{ key, flag, toggle, hash, partial }`. Daraus entstehen Show-Flag, Toggle-Methode, Exklusivität, Adresse `#book/<id>/<hash>` (ohne Buch: `topHash`), Lazy-Partial und Scroll; ohne Eintrag gibt es die Karte nicht. Gate: [registry-sync.test.mjs](../../../tests/unit/registry-sync.test.mjs). Optionale Felder (`onReclick`, `requiresBook`, `loadDeps` …) stehen im Kommentar darüber. Kein handgeschriebenes `toggleXxxCard()`; nur bei echter Sonderlogik `bespoke: true` ([app-view/cards.js](../app/app-view/cards.js)).
5. **Eintrag in `FEATURES`** (gleiche Datei: Quick-Pills, Palette, Nutzung samt Server-Allowlist). Karten ausserhalb der Palette (`kapitelReview`, `userSettings`) nur in `EXCLUSIVE_CARDS`.
6. Hash-Router ([app-hash-router.js](../app/app-hash-router.js)) **nur bei Eigenlogik** (Einzel-Permalink): Zweig in `_computeHash()` und `_applyHash()`; weitere Nicht-Karten-Quellen ins `watchers`-Array, Store-Felder in `storeWatched`. **Admin-Karte:** stattdessen das Feld `admin: { slug, label, title, desc }` im `EXCLUSIVE_CARDS`-Eintrag (liefert Adresse, Kachel, Gate); Lade-Rahmen [admin-loader.js](../admin/admin-loader.js).
7. **`npm run test:spec -- smoke`** — öffnet jede Karte in der echten App; nur das zeigt verschluckte Alpine-Fehler und fehlende Registrierung.
8. **Hilfetext:** `help.feat.<key>` in beiden Locales; Funktion ohne Karte → `HELP_EXTRAS` ([help-catalog.js](help-catalog.js)) + `help.extra.<key>.title`/`.desc`. DESIGN.md „Hilfetext (Hilfe-Katalog)"; Gate: [help-catalog.test.mjs](../../../tests/unit/help-catalog.test.mjs). Landing zusätzlich nach DESIGN.md „Feature-Text (Landing)".

### Root-Zugriff aus Sub-Komponenten

`$root` zeigt auf das nächste `x-data`-Element, nicht auf die App. Darum:
- **Template:** `$app.xxx` (nur Root-Felder und -Methoden).
- **JS-Methode/Getter:** `window.__app.xxx`; Magics sind dort nicht zuverlässig.
- **Store-Felder nie über den Root** (`selectedBookId`, `uiLocale`, `currentUser`, `figuren` …): `$app.selectedBookId` liefert still `undefined`. `$store.<name>.<feld>` bzw. `Alpine.store('<name>').<feld>`. Gate: [store-proxy-tripwire.test.mjs](../../../tests/unit/store-proxy-tripwire.test.mjs).

### Geteilter Fach-State: `Alpine.store('catalog')`

`figuren`, `orte`, `songs`, `szenen`, `globalZeitstrahl` in [catalog-store.js](catalog-store.js). Listen neu zuweisen, nie pushen; Server-Antworten nur über `assignCatalogList(key, bookId, list, build?)` (überspringt identische Antworten). `$watch` nur auf `catalogListToken(key)`, nie auf die Liste. **Why:** jede neue Array-Identität rechnet alle Zeilen neu, bei grossen Büchern Sekunden. Gate: [catalog-list-token.test.mjs](../../../tests/unit/catalog-list-token.test.mjs).

### Events zwischen Root und Subs

Root sendet, Karten hören:
- **`book:changed`** — State zurücksetzen, bei offener Karte neu laden.
- **`view:reset`** — lokalen State ganz nullen.
- **`card:refresh` `{ name, source? }`** — erneuter Klick auf die offene Karte; `source: 'wake'` (Tab-Rückkehr) still abgleichen über `cfg.wake`. Standard ist lokaler Re-Render, **kein** Server-Fetch (leert Listen sichtbar).
- **`job:reconnect` `{ type, jobId, job, extra? }`** — Loading-State übernehmen, Polling starten.
- **`chat:reset` / `book-chat:reset`** — Session leeren.
- **`card:request` `{ key }`** — Karte auf einem Reiter/einer Session öffnen: `openCardWith` ([card-request.js](card-request.js)). Reiter-Wünsche heissen `*_TAB` und laufen nur über `tabRequest` in `setupCardLifecycle`; übrige holt die Karte in `onShow` **und** im Listener ab. Gate: [card-tab-request-single-place.test.mjs](../../../tests/unit/card-tab-request-single-place.test.mjs).
- **Reiter mit URL:** jede Reihe, die den Inhalt einer Karte wechselt, steht in der Adresse — `URL_TABS`/`URL_SUB_TABS` + `current` in `tabRequest` + `_urlTabPart`/`_openCardOnUrlTab` im Hash-Router; die Karte ruft nie `history.*`. Filterreihen, Dialoge und Leisten nicht. Gate: [url-tabs.test.mjs](../../../tests/unit/url-tabs.test.mjs).
- **Kapitelbewertung** ohne Event: `kapitelReviewChapterId` am Root vor dem Öffnen setzen; geöffnete Bewertung in `$store.nav.bookReviewOpen`/`kapitelReviewOpen` ([review-permalink.js](../book/review-permalink.js)).

### Job-Polling

`startPoll(ctx, config)` und `runningJobStatus(…)` aus [job-helpers.js](job-helpers.js); fertige Karten-Variante: `createCardJobFeature(cfg)` ([job-feature-card.js](job-feature-card.js)). Eigene Lauf-Felder (`xRunning`, `xProgress`, Timer) als `jobRuns` in `setupCardLifecycle` anmelden ([card-job-runs.js](card-job-runs.js)), Räumen und Wiederanhängen macht der Helper. Nach dem Start-POST den Buch-Guard nutzen ([book-guard.js](book-guard.js)): Poller nur, wenn das Buch des Klicks noch gewählt ist.

### Exklusivität

Immer nur eine Hauptansicht. `_closeOtherMainCards(keep)` schliesst alles andere und ist SSoT, auch in `selectPage()`; **Show-Flags nie von Hand pflegen**. Karten haben keine eigenen `showXxxCard`-Flags und reagieren über `setupCardLifecycle({ showFlag, onShow | load, onHide })`, nicht per `$watch`. Ausnahme Abschnitts-Chat: läuft neben dem Editor.

### Scroll und Sprünge

- **Jeder Sprung-Scroll über `scrollToWhenReady`** ([scroll-when-ready.js](../utils/scroll-when-ready.js)), Karten über `_scrollToCardByKey(key)` ([app-view/scroll.js](../app/app-view/scroll.js)), Zeile anspringen und aufleuchten lassen über `jumpToRow` aus einem `$nextTick`. Kein eigenes `scrollIntoView()`.
- **Weiches Mitscrollen** (Hover, «nearest») nur mit `behavior: scrollMotion()` ([glide.js](../utils/glide.js)), nie `'smooth'`: das übergeht «Bewegung reduzieren». [Gate](../../../tests/unit/scroll-when-ready.test.mjs).
- Erst `await _ensurePartial`, dann scrollen; `_closeOtherMainCards` scrollt nie.
- Hash-Apply auf eine bereits offene Karte ruft `_scrollToCardByKey(key)` ausdrücklich.
- **Sprung mit bekanntem Wortlaut immer mit `snippet`:** `gotoPageById(id, { snippet })` bzw. `x-entity-ref="{ type: 'seite', id, snippet }"`, nie nacktes `selectPage`.
- Wer direkt danach eine Zeile anspringt, unterdrückt den Karten-Scroll mit `{ skipCardScroll: true }` — nur mit genauerem Ziel.
- Fokus-Rückgabe neben einem Sprung immer `{ preventScroll: true }`.

## Command-Palette + Feature-Registry

**SSoT für UI-Features ist [feature-registry.js](feature-registry.js)**; Quick-Pills, Palette ([palette-card.js](palette-card.js)) und Nutzungs-Tracking lesen nur daraus. Eine Auswahl schliesst mit `closePalette({ jump: true })`; Volltext-Treffer springen nur über `activateSearchHit` ([search-hit.js](search-hit.js)); Reiter-Aktionen heissen `action.<karte>.<reiter>`. Sektionen und Rangfolge entstehen rein in [palette-sections.js](palette-sections.js) ([Test](../../../tests/unit/palette-sections.test.mjs)). Rangregeln, Prefix-Modi, Volltext und Tastatur: [docs/karten.md](../../../docs/karten.md#command-palette).

**Nutzung** zählt der `$watch` auf die Show-Flags ([features-usage.js](../features-usage.js)), Quelle aus der letzten Geste ([usage-source.js](../usage-source.js)); eine neue Einstiegsstelle braucht nichts, die Palette trackt nicht selbst.
