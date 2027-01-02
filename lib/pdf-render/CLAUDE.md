# PDF-Export (`lib/pdf-render/`)

Gilt zusaetzlich zur Root-[CLAUDE.md](../../CLAUDE.md) und [lib/CLAUDE.md](../CLAUDE.md). Volltext (Modul-für-Modul, Validator, Frontend, Begründungen): [docs/pdf-render.md](../../docs/pdf-render.md) — vor einer Änderung am Renderer lesen. Publikations-Metadaten: [docs/publikation-export.md](../../docs/publikation-export.md); Word-Pendant: [docs/word-export.md](../../docs/word-export.md).

**Eigener Renderer** (pdfkit) mit PDF/A-2B-Konformität und User-konfigurierbarem Layout, Fonts, Cover, Kapitelgliederung.

**Pipeline:**
```
/jobs/pdf-export (POST, Job-Queue) → loadBookContents → render (pdfkit, subset='PDF/A-2b')
   → Norm-Branch (config.pdfa.standard): 'pdfa' → optional veraPDF-Validate │ 'pdfx' → Ghostscript-Post-Step (PDF/X-3) │ 'none' → durchreichen
                                                          ↓
                                          /jobs/pdf-export/:id/file (Stream)
```

**Module** (Details je Modul im Volltext):
- [routes/jobs/pdf-export.js](../../routes/jobs/pdf-export.js) — Job-Wrapper. Reihenfolge im POST: Buch-ID auflösen → `guardBook(viewer)` → **erst danach** Profil-/Fassungs-Existenz (sonst ist eine 404 ein Existenz-Orakel); fremdes Profil = `404 PROFILE_NOT_FOUND`. Höchstens **ein Satz gleichzeitig** (`withRenderSlot`, [lib/pdf-render-slot.js](../pdf-render-slot.js)), Aufgabe `renderPdf` im Worker ([lib/worker-task.js](../worker-task.js)); der Slot umfasst den veraPDF-/Ghostscript-Nachschritt. Job-Fehler nur als i18n-Key (`job.error.contentGone`, `job.error.pdfRenderFailed`). `signal` geht an Renderer, veraPDF und Ghostscript.
- [routes/jobs/pdf-export-results.js](../../routes/jobs/pdf-export-results.js) — Ablage fertiger PDFs (2 h TTL, 512 MB LRU-Deckel, danach `410`). Das Job-Result trägt Metadaten, **nie** den Buffer.
- [index.js](index.js) — pdfkit-Lifecycle, Cover, Titelseite, TOC, Kapitel-Loop, Header/Footer-Pass ([lib/pdf-render.js](../pdf-render.js) ist nur die Facade). `signal` (Body-Loop wirft `AbortError`, gibt den Event-Loop frei) und `sample` (Probeseiten).
- [lib/pdf-cover-render.js](../pdf-cover-render.js) — Umschlag-PDF (`target='cover'`), Rückenbreite aus `config.coverSpec`; `pageCount`/`spineText`/Klappentext kommen aus `book_publication`, kein Profilfeld.
- [html-walker.js](html-walker.js) + `html-walker/` — HTML→Blöcke, **geteilt mit DOCX, Markdown und Substack**; Block-Satz in `blocks.js` + `block-*.js`, `keep.js`, `heading-deco.js` (Mass-SSoT [lib/heading-style.js](../heading-style.js), geteilt mit EPUB).
- [justify.js](justify.js) — der eine Layouter; `linebreak.js`, `measure.js` (Breitencache).
- [images.js](images.js) (Prefetch, nur eigene `page-image`, fremde URLs über `safeFetch`), [fonts.js](fonts.js) (Ersatzkette, `meta.fontFallbacks`, `missingGlyphs`), [lib/font-fetch.js](../font-fetch.js) (Whitelist `FONT_LIST`, `font_cache`), [lib/cover-prepare.js](../cover-prepare.js) (sharp, kein Alpha/CMYK).
- [lib/pdf-export-defaults.js](../pdf-export-defaults.js) — `defaultConfig()` + `validateConfig(src)`, strict: unbekannte Keys verworfen, Numerik geclampt, Enums whitelisted.
- PDF/A-2B macht pdfkit nativ (`subset: 'PDF/A-2b'`): **nie** `doc._root.data.Metadata` patchen (`endMetadata()` überschreibt), **kein** `tagged: true` (es gibt keinen Strukturbaum).
- [lib/pdfa-validate.js](../pdfa-validate.js) — veraPDF-Wrapper; Binary fehlt → `{ available: false }`, Timeout/Absturz → `{ available: true, checkFailed: true }`. [lib/pdfx-convert.js](../pdfx-convert.js) — Ghostscript-Post-Step PDF/X-3 (`convertToPdfX`), **RGB bleibt**, läuft unter `-dSAFER`, PDFX-Texte als UTF-16BE-Hex. Beides **non-fatal**: PDF wird mit Warnung geliefert.
- [db/pdf-export.js](../../db/pdf-export.js) + `db/fonts.js` — Profile gehören dem User (`user_email`), Cover/Autorfoto liegen buchweit in `book_publication`.

**Frontend:** `pdfExportCard` ([pdf-export-card.js](../../public/js/cards/pdf-export-card.js)), 8 Tabs (Format, Schrift, Kapitel, Kopf & Seitenzahlen, Titelei & Verzeichnis, Apparat, Cover, Druck), Einfach-/Expertenmodus; Tab-Panels sind Partials `public/partials/pdf-export-<id>.html`. Fortschritt, Fehler und Befundliste stehen **ausserhalb** des Formular-`x-if`. Aufbau, Logik-Slices, Probeseiten, Run-Token: Volltext.

**Validator:** fehlender String-Key → Default (explizites `''` bleibt), leere Zahlenfelder → Default, Satzspiegel-Mindestmass, Mindestspaltenbreite (`MIN_COLUMN_WIDTH_MM`), absteigende Überschriften-Kette gedeckelt an `HEADING_SIZE_RANGE` (dieselben Maxima wie die Formularfelder). Titelei-Texte sind keine Profilfelder; der Job spiegelt sie nach `validateConfig` aus `book_publication`. Details: [lib/pdf-export-defaults/geometry.js](../pdf-export-defaults/geometry.js), [cover.js](../pdf-export-defaults/cover.js).

**Wichtige Invarianten** (Begründungen, Ausnahmen, Zahlen im [Volltext](../../docs/pdf-render.md)):
- **Schrift-Whitelist auf jedem Persistier-Weg** (`findDisallowedFont`): nur eine **Familie** ausserhalb `FONT_LIST` wird abgewiesen (`400 FONT_NOT_ALLOWED`), ein fehlendes Gewicht/Kursiv nicht.
- **`lineHeight` ist kein Vielfaches des Schriftgrads.** Durchschuss nur über `lineHeightFor`/`leadingEm` ([pdf-font-metrics.js](../../public/js/cards/pdf-font-metrics.js)); neue Schrift in `FONT_LIST` ⇒ dort messen und eintragen (Drift-Test). **Why:** an der Schätzung hängen Rückenbreite und KDP-Bundsteg.
- **Ränder pro Seite nur über `geo.marginsFor(pageIdx)`, Einzüge nur über `geo.pushIndent`/`popIndent`** ([page-geometry.js](page-geometry.js)); nie den linken Rand der Startseite merken (`mirrorMargins`).
- **Einspaltensatz: ein Textpfad durch `justify.js`**, keine Vormessung mit pdfkit `heightOfString`. Ausnahmen: Zweispaltensatz sowie Kapitel-/Seitentitel (`body.js`, `heading-deco.js`) setzt pdfkit selbst.
- **Ungerade Zahlen stehen rechts**; Leerseiten verbrauchen eine Zahl, zeigen sie aber nicht (`computePageNumbers`, `stampFrontMatterNumbering`).
- **Kapitelanfang im Seitenbild nur als Eintrag mit `opensPage`; eine Seite gehört dem Eintrag oben auf ihr.** Zähler-Skip, `{chapter}`, `{pageTitle}`, Kapitel-Endseite und Kolumnentitel-Unterdrückung lesen ausschliesslich den einen Iterator `bodyPageStates` ([page-numbers.js](page-numbers.js)). Manuelle Umbrüche werden nur vorgemerkt (`ctx.pendingBreak`).
- **Recto/Verso und Auffüllen zählen ab dem Innenteil** (`geo.setInteriorOffset`, `geo.isVerso`, `padToEvenPages`); nie `pageIdx % 2` direkt.
- **Schnittmarken liegen ausserhalb des Anschnitts** (`CROP_SLUG_PT` in [chrome.js](chrome.js), geteilt mit dem Umschlag).
- **Renderer-Befunde gehen bis zum User**: jeder `meta.*`-Befund → Job-Result `renderWarnings` → bleibende Warnliste in der Karte (Liste im Volltext). Ein neuer Befund ohne diesen Weg ist ein stiller Befund.
- **Seite = Strukturelement.** `pageStructure: 'nested'|'flatten'`; die Heading-Skala ist **eine absteigende Kette** (`h1`–`h3` Kapitelebenen, `h4` Seitentitel, `h5`/`h6` Autoren-Überschriften im Seitentext, kontextabhängig über `subHeadings` in `blocks.js`/`body.js`). Eine Seitenüberschrift entfällt, wenn sie die einzige ihres Kapitels ist oder als erste wie das Kapitel heisst (`sectionTitleRedundant`, [lib/export-builders/shared.js](../export-builders/shared.js), SSoT mit Word, Bucheditor, Share-Reader).
- **Verzeichnis: zwei Achsen** — `toc.depth` (Kapitelebenen) und `toc.includePages` (Seiten) nie zusammenlegen; Prädikat `tocEntryVisible` ([pages.js](pages.js)). PDF-Lesezeichen spiegeln dieselbe Gliederung (`outlineStack` in [body.js](body.js)).
- **Word-Export hält dieselben drei Regeln** ([lib/export-builders/docx.js](../export-builders/docx.js): `PAGE_HEADING_LEVEL`, `pageBreakBetweenPages`, `toc.includePages`; Autoren-Überschriften auf Heading 5/6).
- **Normwahl:** `config.pdfa.standard` (`pdfa`/`pdfx`/`none`) ist SSoT, `pdfa.enabled` leitet sich ab. Cover-Bilder laufen beim Upload durch sharp.

**Ops:** veraPDF (`VERAPDF_BIN`, App-Settings `pdfa.flavour`/`pdfa.disabled`) und Ghostscript (`GS_BIN`, `GS_DISABLED`, `PDFX_ICC_PATH`) sind optional, fehlen sie → Warnung statt Crash; sharp ist Pflicht-Dep. Code: [routes/jobs/pdf-export.js](../../routes/jobs/pdf-export.js), [routes/pdf-export.js](../../routes/pdf-export.js), [index.js](index.js).
