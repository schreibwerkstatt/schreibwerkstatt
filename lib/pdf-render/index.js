'use strict';
// PDF-Renderer auf pdfkit. Nimmt geladene Buch-Inhalte (Output von
// loadBookContents) + validiertes Profil-Config und liefert ein finales
// PDF-Buffer (PDF/A-Subset via `subset: 'PDF/A-2b'`, wenn pdfa.standard='pdfa').
//
// Dieser Orchestrator setzt Doc + Fonts + Patches auf, rendert Cover/Titelei,
// baut TOC-Plan + Body und läuft dann die Nach-Body-Pässe (Seitenzahlen,
// TOC-Stempel, Titelei-Nummerierung, Header/Footer, Schnittmarken). Die
// eigentliche Arbeit steckt in den Sub-Modulen:
//   layout        – Geometrie + Kapitel-Label-Formatierung (pure)
//   numbering     – Kapitel-Labels (SSoT für TOC-Plan + Body)
//   page-geometry – Recto/Verso-Margins, Body-Inset, Bleed-Boxes, Paritäts-Pad
//   pages         – Cover/Titel/Widmung/Impressum/TOC-Spezialseiten
//   body          – Kapitel-/Item-Render-Loop
//   page-numbers  – Seitenzahl-Zuordnung + Kapitel-Endseiten (pure)
//   stamp         – TOC-/Titelei-/Header-Footer-/Schnittmarken-Pässe
//   chrome        – Header/Footer-Zeichner + Schnittmarken/Titel-Regel-Primitive

const PDFDocument = require('pdfkit');
const logger = require('../../logger');

const { MM_TO_PT, _pageSize } = require('./layout');
const { _registerFonts, _patchDocTextSanitizer, _patchSoftHyphenStripper, _patchOpenTypeFeatures, _buildFeatureList } = require('./fonts');
const { _patchBlackToK } = require('./color');
const { createHyphenator } = require('./hyphenate');
const {
  _renderCover,
  _renderTitlePage,
  _renderDedicationPage,
  _renderFrontMatterPage,
  _renderToc,
} = require('./pages');
const { renderImprintPages, renderBackMatter } = require('./extra-pages');
const { _coalesceGroups } = require('./coalesce');
const headlineRender = require('../headline-render');
const { resolveCitesInGroups, bibliographyItemHtml } = require('../bibliography');
const { buildEndnotes, endnoteItemHtml } = require('../endnotes');
const { resolveDiagramsInGroups } = require('../diagram-export');
const { flattenHeadingBreaksInGroups } = require('../heading-breaks');
const { stripBlogEmbedsInGroups } = require('../blog-embed');
const { createFootnoteState, stampFootnotes } = require('./footnotes');
const { buildXrefContext, applyXrefsInHtml } = require('../xref-render');
const { computeChapterLabels } = require('./numbering');
const { chapterFindings } = require('./chapter-findings');
const { createPageGeometry } = require('./page-geometry');
const { renderBody } = require('./body');
const { computePageNumbers, computeChapterEndSet } = require('./page-numbers');
const { stampTocPageNumbers, linkDirectoryRows, tocLinkRows, stampFrontMatterNumbering, stampHeaderFooter, stampCropMarks } = require('./stamp');
const { CROP_SLUG_PT } = require('./chrome');
const { buildAnchorDirPlan, renderAnchorDirectories, stampAnchorDirPageNumbers, anchorDirLinkRows } = require('./anchor-dir');
const { TARGET_DPI, startImagePrefetch } = require('./images');
const { throwIfAborted: throwIfSignalAborted } = require('../abort.js');
const { setImmediate: yieldToLoop } = require('timers/promises');

/**
 * @param {object} args
 * @param {object} args.book        - Book-Metadata (Domain-Shape via content-mapper)
 * @param {object} args.groups      - Output von lib/load-contents.js#loadContents
 * @param {object} args.profile     - Validiertes Profil { config, ... }
 * @param {Buffer|null} args.coverBuf - Vorbereitetes Cover-Image (sharp-prepared) oder null
 * @param {string|null} args.lang   - 'de' | 'en'
 * @param {string} [args.scope]     - 'book' | 'chapter' | 'page' (Default 'book')
 * @param {object} [args.chapter]   - Bei scope='chapter'/'page' (falls Page in Kapitel)
 * @param {object} [args.page]      - Bei scope='page'
 * @param {object} [args.bibliography] - Output von lib/bibliography.js#buildBibliography
 * @param {AbortSignal} [args.signal] - Abbruch: der Body-Loop wirft dann einen
 *                                       Error mit name 'AbortError'.
 * @param {boolean} [args.sample]     - Probedruck: ohne Cover, Verzeichnisse
 *                                       (Inhalt, Abbildungen/Tabellen, Quellen) und
 *                                       Backmatter (Autorenseite, Impressum hinten).
 *                                       Kürzen der Gruppen macht der Aufrufer.
 * @returns {Promise<Buffer>} PDF-Buffer (vor PDF/A-Postprocess)
 */
async function renderPdfBuffer({ book, groups, profile, coverBuf, authorImageBuf, lang, region = null, scope = 'book', chapter, page, meta, bibliography = null, signal = null, sample = false }) {
  const throwIfAborted = () => {
    throwIfSignalAborted(signal, 'PDF render aborted');
  };
  throwIfAborted();
  const bookId = book?.id ?? book?.book_id ?? null;
  const config = profile.config;
  const layout = config.layout;
  const docLang = (lang === 'en' || lang === 'de') ? lang : 'de';
  // standard ist SSoT (pdfa/pdfx/none); nie neu gespeicherte Alt-Profile ohne
  // den Key fallen auf das abgeleitete Legacy-`enabled` zurück.
  const isPdfA = config.pdfa.standard ? config.pdfa.standard === 'pdfa' : !!config.pdfa.enabled;

  // Beschnitt: Medienseite = Endformat (Trim) + 2×Bleed. Inhalt + Ränder messen
  // ab dem Endformat, deshalb wird der Bleed auf jeden Rand aufaddiert — der Text
  // bleibt so im selben Abstand zur Schnittkante wie ohne Beschnitt.
  // Mit Schnittmarken kommt ausserhalb der BleedBox ein Markenrand dazu
  // (CROP_SLUG_PT je Seite, chrome.js) — die Marken liegen nie im Anschnitt.
  // `edgePt` = Abstand Medienkante → Endformat; alles Satzbezogene misst ab dort.
  const [trimW, trimH] = _pageSize(layout);
  const bleedPt = Math.max(0, config.print?.bleedMm || 0) * MM_TO_PT;
  const cropMarks = bleedPt > 0 && !!config.print?.cropMarks;
  const slugPt = cropMarks ? CROP_SLUG_PT : 0;
  const edgePt = bleedPt + slugPt;
  const pageW = trimW + 2 * edgePt;
  const pageH = trimH + 2 * edgePt;
  const margins = {
    top:    layout.marginsMm.top    * MM_TO_PT + edgePt,
    right:  layout.marginsMm.right  * MM_TO_PT + edgePt,
    bottom: layout.marginsMm.bottom * MM_TO_PT + edgePt,
    left:   layout.marginsMm.left   * MM_TO_PT + edgePt,
  };

  // Author: buch-weiter Publikationsname (book_publication.author_name, bei
  // scope='book' in config.extras gespiegelt); ohne ihn kein Autor.
  const author = String(config.extras?.authorName || '').trim();
  // Subject/Keywords aus den buch-weiten Publikations-Metadaten. Title bleibt SSoT books.name.
  const pubSubject  = String(config.extras?.description || '').trim();
  const pubKeywords = String(config.extras?.keywords || '').trim();

  const pdfaConf = String(config.pdfa.conformance || 'B').toLowerCase();
  const docOpts = {
    size: [pageW, pageH],
    margins,
    autoFirstPage: false,
    bufferPages: true,
    pdfVersion: '1.7',
    // Kein `tagged`: pdfkit schriebe /MarkInfo Marked=true, ohne dass ein
    // Strukturbaum existiert — die Behauptung „getaggt" wäre falsch. PDF/A-2b
    // verlangt kein Tagging (erst die Stufe a).
    tagged: false,
    displayTitle: true,
    lang: docLang,
    info: {
      Title:    book.name || '',
      Author:   author,
      ...(pubSubject  ? { Subject:  pubSubject }  : {}),
      ...(pubKeywords ? { Keywords: pubKeywords } : {}),
      Creator:  'schreibwerkstatt',
      Producer: 'pdfkit',
    },
  };
  if (isPdfA) {
    // pdfkit-Subset triggert intern endSubset(): hängt pdfaid-XMP an + schreibt
    // OutputIntent mit eingebettetem sRGB-ICC-Profil. Manuelles Anhängen via
    // doc._root.data.Metadata wird sonst von endMetadata() ueberschrieben.
    docOpts.subset = `PDF/A-2${pdfaConf}`;
  }
  const doc = new PDFDocument(docOpts);

  const fontReg = await _registerFonts(doc, config.font, { signal });
  if (isPdfA) _patchDocTextSanitizer(doc);
  // Soft-Hyphen-Stripper läuft unabhängig von Silbentrennung — SHY ist immer
  // unsichtbar, harmlos zu strippen. Schützt PDF/A gegen .notdef-Verstösse bei
  // Fonts ohne SHY-Glyph (alle gängigen Google-Fonts haben keinen).
  _patchSoftHyphenStripper(doc);
  // OpenType-Features (liga/clig/kern + ggf. onum/lnum) global injizieren.
  _patchOpenTypeFeatures(doc, _buildFeatureList(config.font));
  // K-only-Schwarz: schwarze/graue Textfarben als reines DeviceCMYK-K ausgeben
  // (kein Rich-Black im Druck). Nur ausserhalb von PDF/A — dort bräuchte
  // DeviceCMYK ein CMYK-OutputIntent (der PDF/A-Pfad nutzt sRGB).
  if (config.print?.blackTextKOnly && !isPdfA) _patchBlackToK(doc);
  // Silbentrennung faellt in einer Textrolle aus, deren Schrift Soft-Hyphen und
  // Bindestrich auf denselben Glyph legt — dort zerschnitte sie Woerter still,
  // statt sie zu trennen (Begruendung in fonts.js#_sharesHyphenGlyph). Fliesstext
  // und Verzeichnisse entscheiden getrennt.
  const wantHyphens = config.layout.hyphenate !== false;
  const hyphenUnsafe = fontReg?.hyphenationUnsafe || { body: [], bibliography: [] };
  const hyphenator = wantHyphens ? createHyphenator(docLang) : null;
  const mirror = !!config.layout.mirrorMargins;

  const chunks = [];
  doc.on('data', c => chunks.push(c));
  const done = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  // Scope-Adjustments: Cover bei chapter/page weglassen (Buch-Identitaet ist
  // nicht das Subjekt). TOC bei page komplett weg; bei chapter gilt die
  // Profiltiefe ab diesem Kapitel (Jahresband: Jahr > Monate).
  const coverAllowed = scope === 'book' && !sample;
  const frontMatterAllowed = scope === 'book';
  // Backmatter (Autorenseite, Impressum hinten) — im Probedruck nicht.
  const backMatterAllowed = frontMatterAllowed && !sample;
  const tocEnabled = config.toc.enabled && scope !== 'page' && !sample;
  const tocEffective = { ...config.toc, enabled: tocEnabled };

  // blankPageIdxs sammelt Indizes ohne Header/Footer (leere Verso-Seiten,
  // Impressum, Recto/Verso-Padding). Vor der Geometrie deklariert, weil padToSide
  // Leerseiten dort registriert.
  const blankPageIdxs = new Set();
  const geo = createPageGeometry(doc, { layout, margins, bleedPt, slugPt, mirror, frontMatterAllowed, blankPageIdxs });
  // Der pageAdded-Hook MUSS vor jedem addPage hängen, damit auch die Titelei
  // (Cover, Title, Widmung, TOC) die korrekte Recto/Verso-Spiegelung + Bleed-
  // Boxes bekommt. Body-Inset schaltet der Body-Loop separat scharf.
  geo.attach();

  // Cover (eigene Page ohne Margins) — kriegt nie einen Footer (Full-Bleed).
  const dpiWarnings = [];
  const dpiWarnThreshold = config.print?.dpiWarnThreshold || 0;
  let coverPageCount = 0;
  if (coverAllowed && config.cover.enabled && coverBuf) {
    doc.addPage({ size: [pageW, pageH], margins: { top: 0, right: 0, bottom: 0, left: 0 } });
    await _renderCover(doc, config.cover, coverBuf, slugPt, { dpiWarnings, dpiWarnThreshold });
    coverPageCount = 1;
  }
  // Recto/Verso zählt ab dem Innenteil: die Titelseite ist recto.
  geo.setInteriorOffset(coverPageCount);

  // Title-Page: bei chapter/page Kapitel-/Seitentitel als Haupttitel, Buchname
  // als Untertitel-Kontext.
  const titleOverrides = {};
  if (scope === 'chapter' && chapter) {
    titleOverrides.title = chapter.name || book.name || '';
    titleOverrides.subtitle = book.name || '';
  } else if (scope === 'page' && page) {
    // Beim Einzel-Beitrag traegt die Titelseite die Schlagzeile, nicht den
    // Ordnungsnamen der Seite (lib/headline-render.js#pageTitle).
    titleOverrides.title = headlineRender.pageTitle(page) || book.name || '';
    titleOverrides.subtitle = book.name || '';
  }
  _renderTitlePage(doc, book, config, titleOverrides);

  // Frontmatter-Reihenfolge (Buchkonvention): Impressum/Copyright auf der
  // Titelseiten-Rückseite (wenn imprintPosition='front'), dann Widmung, dann
  // Motto/Vorwort, dann TOC. Nur bei scope='book' (analog Cover/TOC).
  // Default 'front' — deckt auch ältere Profile ohne den Key ab.
  const imprintPos = config.extras.imprintPosition === 'back' ? 'back' : 'front';
  // Leerseite wie das hintere Impressum: ohne Kopf-/Fusszeile, ohne Titelei-Nummer.
  if (frontMatterAllowed && imprintPos === 'front') await renderImprintPages(doc, { config, geo, blankPageIdxs });
  // Widmung (optional, vor TOC + Body) — optional auf rechte (Recto) Seite.
  if (config.extras.dedication) {
    if (config.extras.dedicationOnRecto) geo.padToSide(true);
    _renderDedicationPage(doc, config);
  }
  // Motto / Epigraph / kurzes Vorwort (optional, vor TOC)
  if (frontMatterAllowed) _renderFrontMatterPage(doc, config);

  // Quellen-Chips: den Kurzbeleg-Text frisch setzen, BEVOR der HTML-Walker läuft
  // (der gespeicherte Text ist nur ein Cache; im numerischen Stil steht dort noch
  // die Autor-Jahr-Form). Siehe lib/bibliography.js.
  //
  // Im Anmerkungsmodus (`citation_notes='endnotes'`) tritt an die Stelle dieses
  // Passes der Notenpass: der Chip trägt dann keine Klammerform, sondern die
  // Notenziffer, und pro Kapitel entsteht eine Notenliste. Nie beide — der zweite
  // Pass würde das Ergebnis des ersten überschreiben.
  //
  // `footnotes` ist derselbe Apparat, nur anders platziert: die Noten stehen am
  // FUSS DER SEITE ihres Markers statt am Kapitelende. Datenseitig identisch —
  // darum derselbe Pass, nur mit `markerAttr`, damit der Renderer vom Marker aus
  // seine Note findet (siehe lib/endnotes.js#_markerHtml).
  //
  // Zweispaltensatz kann keinen Seitenfuss-Apparat: pdfkit paginiert die Spalten
  // selbst, es gibt keinen Per-Zeilen-Hook für die Reserve. Dort fällt der Modus
  // auf den Kapitelapparat zurück (siehe meta.footnoteFallback).
  const notesMode = bibliography?.notesMode;
  const columnsBlockFootnotes = (config.layout.columns || 1) > 1;
  const wantFootnotes = notesMode === 'footnotes' && !columnsBlockFootnotes;
  const useNotes = notesMode === 'endnotes' || (notesMode === 'footnotes' && !wantFootnotes);
  const notePass = !!bibliography && (useNotes || wantFootnotes);
  let notesById = null;
  // Diagramme VOR den Quellen und vor dem Walker: der Walker kennt kein
  // `pre.mermaid`, wohl aber `<img src="data:image/png;base64,…">` — damit
  // greifen Groessenrechnung und Seitenumbruch des vorhandenen Bildpfads. PNG
  // statt SVG, weil pdfkit kein SVG einbetten kann. Nicht renderbar ⇒ der
  // Quelltext bleibt als Codeblock stehen (lib/diagram-export.js, Invariante B).
  // Überschriften einzeilig (lib/heading-breaks.js), Blog-Platzhalter raus
  // (lib/blog-embed.js) — wie in allen anderen Exporten.
  let srcGroups = await resolveDiagramsInGroups(stripBlogEmbedsInGroups(flattenHeadingBreaksInGroups(groups)), { mode: 'png' });
  if (notePass) {
    const r = await buildEndnotes(srcGroups, bibliography, { markerAttr: wantFootnotes });
    srcGroups = r.groups;
    notesById = r.notesById;
  } else if (bibliography) {
    srcGroups = await resolveCitesInGroups(srcGroups, bibliography);
  }
  if (meta && columnsBlockFootnotes && notesMode === 'footnotes') meta.footnoteFallback = true;

  // Koaleszierte Blöcke + Kapitel-Labels (SSoT für TOC-Plan und Body-Loop).
  const blocks = _coalesceGroups(
    srcGroups,
    config.chapter.pageStructure,
    config.chapter.pageBreakBetweenPages,
    config.chapter.unnumberedChapterIds,
    config.chapter.skipPageCounterChapterIds,
  );

  // Anmerkungsapparat: pro Kapitel ein zusätzliches Item AM ENDE des jeweiligen
  // Kapitel-Blocks. Bewusst kein eigener Block — sonst bekäme der Apparat einen
  // Kolumnentitel und einen TOC-Eintrag und stünde als Pseudo-Kapitel im
  // Verzeichnis. Als Item läuft er im Fluss hinter dem Kapiteltext und erbt
  // dessen Kolumnentitel, bekommt über `isEndnotes` aber den Verzeichnis-Satz
  // (kleinere Schrift, hängender Einzug — siehe body.js).
  //
  // Index-Zuordnung ist zulässig, weil `_coalesceGroups` je Gruppe genau einen
  // Block in derselben Reihenfolge liefert.
  if (useNotes) {
    srcGroups.forEach((g, gi) => {
      const block = blocks[gi];
      if (!block || !g.notes?.length) return;
      // `notesTitle` ist ein Label-Konstante aus der Format-SSoT, keine
      // User-Eingabe — die Einträge selbst sind über runsToHtml bereits escapet.
      block.items.push({
        html: `<h3>${bibliography.notesTitle}</h3>\n${endnoteItemHtml(g.notes)}`,
        isEndnotes: true,
      });
    });
  }

  // Leerer Body (leeres Buch/Kapitel, leere Probe): sauberer Leer-Scope-Fehler
  // (routes/jobs/shared/jobs.js#emptyScopeError) statt eines PDFs mit einer
  // nummerierten Leerseite. Geprüft VOR dem Quellenverzeichnis: ein Buch ohne
  // Text ist leer, auch wenn es Quellen kennt — sonst entstünde ein PDF aus
  // Titelseite und Verzeichnis.
  if (!blocks.length) {
    const e = new Error('PDF render: kein Inhalt');
    e.code = scope === 'page' ? 'PAGE_EMPTY' : scope === 'chapter' ? 'CHAPTER_EMPTY' : 'BOOK_EMPTY';
    throw e;
  }

  // Quellenverzeichnis als synthetische Kapitel-Gruppe hinter den Buchkapiteln:
  // Ab hier ist es ein Block wie jeder andere und bekommt Kolumnentitel,
  // Seitenzahlen und TOC-Eintrag durch dieselben Pässe. Immer unnummeriert (ein
  // Verzeichnis trägt keine Kapitelnummer) und nur beim ganzen Buch — bei
  // Kapitel-/Seiten-Scope werden die Chips zwar aufgelöst, aber kein Verzeichnis
  // angehängt. Das Verzeichnis ist ein Render-Artefakt und wird nie persistiert.
  const bibVisible = !!(bibliography?.enabled && scope === 'book' && !sample && bibliography.entries?.length);
  if (bibVisible) {
    blocks.push({
      title: bibliography.title, level: 0, isChapter: true, isBibliography: true,
      chapterId: null, depth: 1, unnumbered: true, skipPageCounter: false,
      items: [{ html: bibliographyItemHtml(bibliography) }],
    });
  }

  // Region: nur fuer die Rechtschreibung der ausgeschriebenen Kapitelnummer.
  const labels = computeChapterLabels(blocks, config, docLang, region);

  // Querverweise aufloesen, NACHDEM die Kapitel-Labels feststehen und BEVOR der
  // HTML-Walker laeuft. Beide Bedingungen sind zwingend:
  //
  //   nach den Labels — der Verweis muss exakt die Nummer nennen, die die
  //   Ueberschrift traegt. Bei roemischem Profil heisst dasselbe Kapitel „III",
  //   bei `numbering: 'none'` gar nicht (dann faellt der Verweis auf den
  //   Kapiteltitel zurueck). Darum bekommt buildXrefContext genau diese Map
  //   herein, statt selbst zu zaehlen (SSoT bleibt ./numbering.js).
  //
  //   vor dem Walker — der gespeicherte Verweistext ist nur ein Cache vom
  //   Einfuege-Zeitpunkt. Dieselbe Reihenfolge wie bei den Quellen-Chips.
  if (meta) Object.assign(meta, chapterFindings(blocks, labels));
  const xrefLabels = new Map();
  for (let bi = 0; bi < blocks.length; bi++) {
    if (blocks[bi].chapterId != null && labels[bi].label) {
      xrefLabels.set(String(blocks[bi].chapterId), labels[bi].label);
    }
  }
  const xrefCtx = await buildXrefContext({
    bookId,
    groups: srcGroups,
    chapterLabels: xrefLabels,
  });
  // Verwaiste Verweise sind non-fatal (Invariante C): der Text des Autors bleibt
  // stehen, das PDF entsteht. Gemeldet werden sie ueber `meta` — denselben Weg,
  // den die DPI-Warnungen nehmen, damit der Job sie dem User zeigen kann statt
  // sie im Serverlog zu begraben.
  const xrefUnresolved = [];
  for (const b of blocks) {
    throwIfAborted();
    // Synchrones Ersetzen über das ganze Buch: Event-Loop je Block freigeben.
    await yieldToLoop();
    for (const item of b.items || []) {
      if (typeof item.html !== 'string') continue;
      const res = await applyXrefsInHtml(item.html, xrefCtx);
      if (res.html !== item.html) item.html = res.html;
      xrefUnresolved.push(...res.unresolved);
    }
  }

  // TOC-Plan: stabile Zuordnung Plan → Body-Heading via blockIdx/itemIdx. Der
  // Body-Loop schreibt pageIdx zurück; der TOC-Stempel-Pass setzt danach die
  // Seitenzahl an der gespeicherten Position (Two-Pass-TOC). `num` bleibt vom
  // Titel getrennt, damit _renderToc die Nummern in eigener Spalte ausrichtet.
  const tocPlan = [];
  for (let bi = 0; bi < blocks.length; bi++) {
    const b = blocks[bi];
    const { label, depth } = labels[bi];
    tocPlan.push({ title: b.title, num: label || '', level: depth - 1, blockIdx: bi, itemIdx: -1, pageIdx: -1 });
    if (b.isChapter && config.chapter.pageStructure === 'nested') {
      for (let i = 0; i < b.items.length; i++) {
        if (b.items[i].heading) {
          // `isPage` trennt die Seiten-Achse von der Kapiteltiefe: `toc.depth`
          // schneidet Kapitelebenen, `toc.includePages` die Seiten. Ohne die
          // Trennung faellt eine Seite in einem Sub-Sub-Kapitel (Ebene 4) durch
          // jede erlaubte Tiefe. `parentLevel` haelt die Ebene ihres Kapitels,
          // damit eine Seite nie sichtbar bleibt, wenn ihr Kapitel weggeschnitten
          // wurde.
          tocPlan.push({
            title: b.items[i].heading, num: '', level: depth,
            isPage: true, parentLevel: depth - 1,
            blockIdx: bi, itemIdx: i, pageIdx: -1,
          });
        }
      }
    }
  }
  // Inhaltsverzeichnis auf rechte (Recto) Seite (optional).
  if (tocEffective.enabled && config.toc.startOnRecto) geo.padToSide(true);
  const tocPositions = tocEffective.enabled ? _renderToc(doc, tocEffective, tocPlan, docLang, config.font) : [];

  // Abbildungs- und Tabellenverzeichnis, direkt hinter dem Inhaltsverzeichnis.
  //
  // Sichtbarkeitsregel wie beim Quellenverzeichnis: nur beim ganzen Buch — ein
  // Kapitel-PDF ist keine Publikation mit eigenem Apparat. Der zweite Schalter
  // ist die Nummerierung des Buchs selbst: ohne sie traegt `xrefCtx` keine
  // Nummern, und `buildAnchorDirPlan` liefert leer. Einen eigenen Profil-Schalter
  // gibt es bewusst nicht (Begruendung im Modulkopf von ./anchor-dir.js).
  //
  // Zweipass wie bei der TOC: hier stehen die Zeilen, die Seitenzahl traegt der
  // Stempel-Pass nach — sie steht erst fest, wenn der Body umbrochen ist.
  const anchorDirPlan = (scope === 'book' && !sample) ? buildAnchorDirPlan(xrefCtx, docLang) : [];
  const anchorDirPositions = anchorDirPlan.length
    ? renderAnchorDirectories(doc, anchorDirPlan, tocEffective, config.font)
    : [];
  const anchorPages = new Map();

  // Erstes Kapitel (= erste Body-Seite) auf rechte (Recto) Seite (optional). Vor
  // der bodyStartPageIdx-Erfassung padden, damit die eingeschobene Leerseite noch
  // zur Titelei zählt und die erste Body-Seite selbst auf Recto beginnt.
  if (config.chapter.firstChapterOnRecto) geo.padToSide(true);

  // Body rendern
  const imageCache = new Map(); // src → { buffer, width, height } | null
  const dropCapHint = { pending: false };
  const firstParaHint = { pending: false };
  const renderStats = { oversizeImages: 0 };
  // Zielauflösung der Bilder: 300 dpi auf Satzspiegelbreite/-höhe (images.js).
  const textWpt = pageW - margins.left - margins.right;
  const textHpt = pageH - margins.top - margins.bottom;
  // Fussnoten-Zustand: haelt pro Seite, welche Noten dort haengen, und zieht
  // `margins.bottom` nach. Nur im Fussnotenmodus — sonst bleibt er null und der
  // Layouter laeuft unveraendert.
  const footnotes = wantFootnotes && notesById && notesById.size
    ? createFootnoteState({
      doc,
      notesById,
      cfg: config.footnotes,
      fontCfg: config.font.footnote || config.font.body,
      outerMargins: margins,
      pageWidth: doc.page.width,
      pageHeight: doc.page.height,
    })
    : null;

  const renderCtx = {
    font: config.font, imageCache, dropCapHint, firstParaHint,
    footnotes,
    columns: layout.columns || 1,
    columnGap: (layout.columnGapMm || 0) * MM_TO_PT,
    bodyFirstLineIndentPt: (config.font.body.firstLineIndentMm || 0) * MM_TO_PT,
    // Hängender Einzug der Verzeichniseinträge (Verzeichniskonvention: erste
    // Zeile am Rand, Folgezeilen eingerückt; im numerischen Stil steht die
    // Nummer damit in eigener Spalte). Fester Wert — schmaler als der
    // klassische halbe Zoll, weil Buchformate ein engeres Satzmass haben als
    // ein A4-Manuskript.
    bibliographyHangPt: 5 * MM_TO_PT,
    hyphenate: hyphenUnsafe.body.length ? null : hyphenator,
    hyphenateBibliography: hyphenUnsafe.bibliography.length ? null : hyphenator,
    justify: layout.justify !== false,
    widowOrphanControl: layout.widowOrphanControl !== false,
    dpiWarnThreshold,
    dpiWarnings,
    // Tabellensatz (lib/pdf-render/table.js). Der Block laeuft nicht durch die
    // Fliesstext-Optionen: er misst und paginiert selbst.
    table: config.table,
    // Nachrichtenverlauf (lib/pdf-render/block-messages.js): typografisch oder
    // mit Sprechblasen.
    messages: config.messages,
    stats: renderStats,
    imageOpts: {
      bookId,
      maxWidthPx: Math.ceil(textWpt / 72 * TARGET_DPI),
      maxHeightPx: Math.ceil(textHpt / 72 * TARGET_DPI),
    },
  };
  // Bilder vorab holen (4 parallel), während der Body schon setzt; der Body
  // wartet je Bild nur auf dessen Abruf. Das Vorabruf-Signal folgt `signal`
  // und endet mit dem Body — Abbruch greift damit auch mitten im Abruf.
  const prefetch = startImagePrefetch(blocks, imageCache, renderCtx.imageOpts, signal);
  renderCtx.imageOpts.signal = prefetch.signal;
  let body;
  try {
    body = await renderBody(doc, {
      blocks, config, labels, tocPlan, renderCtx, geo, blankPageIdxs, dropCapHint, firstParaHint,
      anchorPages: anchorDirPlan.length ? anchorPages : null,
      signal,
      lang: docLang,
      // Beim Einzel-Export trägt schon die Titelseite den Titel des Abschnitts.
      sectionTitles: scope !== 'page',
    });
  } finally {
    prefetch.stop();
  }
  const { bodyStartPageIdx, chapterFirstPage, pageTitleFirstPage } = body;
  throwIfAborted();

  // Fussnotenapparat auf die Seiten malen. Der Platz ist waehrend des Bodys
  // reserviert worden; hier wird nur noch gezeichnet. Laeuft VOR den uebrigen
  // Stamp-Paessen, ist aber von deren Reihenfolge unabhaengig — der Pass liest
  // keine Seitenraender, sondern nur sein eigenes Register (siehe footnotes.js).
  if (footnotes) {
    stampFootnotes(doc, footnotes, {
      outerMargins: margins,
      marginsFor: geo.marginsFor,
      color: (config.font.footnote || config.font.body).color || '#000000',
      separator: config.footnotes.separator !== false,
      separatorWidthMm: config.footnotes.separatorWidthMm,
    });
    if (meta) meta.footnoteOverflowPages = footnotes.overflowCount();
  }

  // Backmatter + Auffüllseite (extra-pages.js) — noch mit hängendem
  // Geometrie-Hook, damit sie gespiegelte Ränder und TrimBox/BleedBox bekommen.
  // Nach dem Fussnoten-Pass: der zeichnet nur auf Body-Seiten seines Registers.
  await renderBackMatter(doc, {
    config, lang: docLang, authorImageBuf, geo, blankPageIdxs, backMatterAllowed, frontMatterAllowed, imprintPos,
  });
  geo.detach();

  // Nach-Body-Pässe: Seitenzahl-Zuordnung, TOC-/Titelei-/Header-Footer-Stempel,
  // Schnittmarken.
  const range = doc.bufferedPageRange();
  const skipPageIdSet = new Set(Array.isArray(config.chapter.skipPageCounterPageIds) ? config.chapter.skipPageCounterPageIds : []);
  const { pageNumByIdx, totalBodyPages } = computePageNumbers({
    layout, range, bodyStartPageIdx, chapterFirstPage, pageTitleFirstPage, blankPageIdxs, skipPageIdSet,
  });

  stampTocPageNumbers(doc, { tocEffective, tocPlan, tocPositions, pageNumByIdx, config });
  const linkRows = tocLinkRows(tocPlan, tocPositions);

  if (anchorDirPlan.length) {
    stampAnchorDirPageNumbers(doc, {
      plan: anchorDirPlan, positions: anchorDirPositions, anchorPages, pageNumByIdx,
      toc: tocEffective, config,
    });
    const { rows, stats: anchorDir } = anchorDirLinkRows({ plan: anchorDirPlan, positions: anchorDirPositions, anchorPages });
    linkRows.push(...rows);
    if (anchorDir.withoutPage) logger.warn(`pdf-render: ${anchorDir.withoutPage} von ${anchorDir.entries} Verzeichniseintraegen ohne Seitenzahl`);
    if (meta) meta.anchorDir = anchorDir;
  }
  if (config.pdfa.standard !== 'pdfx') linkDirectoryRows(doc, linkRows);

  // Schriftbild der laufenden Kopf-/Fusszeile (Familie/Grösse/Farbe pro Zeile).
  // Font-Keys 'header'/'footer' sind in _registerFonts registriert; ältere
  // Profile ohne die Rollen fallen dort auf die Body-Familie zurück.
  const hdrF = config.font.header || config.font.body;
  const ftrF = config.font.footer || config.font.body;
  const chromeFonts = {
    header: { key: 'header', size: hdrF.sizePt, color: hdrF.color },
    footer: { key: 'footer', size: ftrF.sizePt, color: ftrF.color },
  };

  const hfTruncated = new Map(); // ungekürzte Texte, die nicht auf die Zeile passten (chrome.js)
  const fmClamped = stampFrontMatterNumbering(doc, {
    layout, range, coverPageCount, bodyStartPageIdx, blankPageIdxs, book, author, margins, marginsFor: geo.marginsFor, isVerso: geo.isVerso, trimOffsetPt: edgePt, chromeFonts, truncated: hfTruncated,
  });

  const chapterEndSet = computeChapterEndSet({ chapterFirstPage, pageTitleFirstPage, range, bodyStartPageIdx, blankPageIdxs });
  const hfClamped = stampHeaderFooter(doc, {
    range, bodyStartPageIdx, layout, blankPageIdxs, chapterFirstPage, pageTitleFirstPage,
    chapterEndSet, pageNumByIdx, totalBodyPages, book, author, margins, marginsFor: geo.marginsFor, isVerso: geo.isVerso, trimOffsetPt: edgePt, chromeFonts, truncated: hfTruncated,
  });
  // Kopf-/Fusszeile passte nicht in den Rand (geklemmt bzw. im Satzspiegel).
  if (meta && (fmClamped || hfClamped)) meta.headerFooterClamped = true;
  if (meta) meta.headerFooterTruncated = [...hfTruncated.values()];

  if (cropMarks) stampCropMarks(doc, { trimOffsetPt: edgePt });

  if (meta) meta.dpiWarnings = dpiWarnings;
  if (meta) meta.fontFallbacks = fontReg?.fallbacks || [];
  if (meta) meta.oversizeImages = renderStats.oversizeImages || 0;
  // Nicht-fataler Hinweis: fuer diese Familien wurde nicht getrennt.
  const hasBibliographyText = bibVisible || (useNotes && notesById?.size > 0);
  const hyphenOff = wantHyphens
    ? [...new Set([...hyphenUnsafe.body, ...(hasBibliographyText ? hyphenUnsafe.bibliography : [])])]
    : [];
  if (hyphenOff.length) logger.warn(`pdf-render: Silbentrennung deaktiviert — ${hyphenOff.join(', ')} teilt sich Soft-Hyphen und Bindestrich denselben Glyph`);
  if (meta) meta.hyphenationDisabled = hyphenOff;
  if (meta) meta.xrefUnresolved = xrefUnresolved;
  // Physische Gesamtseitenzahl des PDFs (inkl. manueller Umbrüche, Leerseiten,
  // padToEvenPages-Auffüllseite und einer etwaigen Cover-Seite).
  if (meta) meta.totalPages = doc.bufferedPageRange().count;
  // Innenteil ohne die Cover-Seite — die Zahl, die eine Druckerei/KDP für
  // Rückenbreite und Bundsteg zählt (coverSpec.pageCount).
  if (meta) meta.interiorPageCount = meta.totalPages - coverPageCount;
  if (meta) meta.missingImages = renderStats.missingImages || 0;
  if (meta) meta.missingGlyphs = Array.from(fontReg?.missingGlyphs || []).slice(0, 20);

  doc.flushPages();
  doc.end();
  return done;
}

module.exports = { renderPdfBuffer, MM_TO_PT };
