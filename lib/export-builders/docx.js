'use strict';
// DOCX-Export via die programmatische `docx`-Lib (dolanmiu). Pendant zum
// Custom-PDF-Renderer: volle Kontrolle über laufende Kopfzeile mit Seitenzahl
// (Standard-Manuskript-/Shunn-Format), echtes Word-Inhaltsverzeichnis-Feld
// (aktualisiert sich in Word), benannte Heading-Styles und Titelei.
//
// Eingabe ist der Export-`bundle` (lib/load-contents) + ein validiertes Profil
// (lib/docx-export-defaults). Die Titelei-Texte (Titel/Untertitel/Autor/Widmung/
// Impressum/Copyright/Frontmatter/Bio/Jahr/ISBN) kommen buch-weit aus
// book_publication (opts.meta), geteilt mit PDF + EPUB.
//
// Seiten-HTML läuft durch denselben Walker wie der PDF-Renderer (lib/pdf-render/
// html-walker) und wird block-weise in docx-Paragraphen gemappt. Tabellen →
// echte Word-Tabellen (./docx-table.js), Nachrichtenverläufe → ./docx-messages.js.
// Manuskript-Bilder (<img src="/content/page-image/:id">) werden als ImageRun
// eingebettet (BLOBs vorab async in ctx.pageImages; fremde src übersprungen).

const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType,
  Header, Footer, TableOfContents, ExternalHyperlink,
  BorderStyle, LineRuleType, convertMillimetersToTwip, FootnoteReferenceRun,
} = require('docx');
const { parseHtmlToBlocks } = require('../pdf-render/html-walker');
const { tableBlockToDocx, directoryParagraphs } = require('./docx-table');
const { messagesToDocx } = require('./docx-messages');
const { listToDocx } = require('./docx-lists');
const { resolvePageImages, imageParagraph } = require('./docx-images');
const {
  buildStyles, BIB_STYLE_ID, NOTES_STYLE_ID, KICKER_STYLE_ID, LEAD_STYLE_ID, TOC_HEADING_STYLE_ID,
} = require('./docx-styles');
const {
  labelsFor, createBreakState, approxExtent,
  titlePageParagraphs, frontmatterParagraphs, backmatterParagraphs, headerFooter,
} = require('./docx-matter');
const { directoryEntries, directoryTitle } = require('../anchor-directory');
const { bibliographyItemHtml, bibliographyVisible } = require('../bibliography');
const { endnoteItemHtml, buildEndnotes } = require('../endnotes');
const { buildXrefContext, applyXrefsInGroups } = require('../xref-render');
const { resolveTitle, chapterDepth, buildChaptersById, ancestorInSet, sectionTitleRedundant, prepareCitations, notesTitleFor, bookIdOf } = require('./shared');
const { resolveDiagramsInGroups } = require('../diagram-export');
const headline = require('../headline-render');
const { _chapterLabelNested } = require('../pdf-render/layout');
const { validateConfig, defaultConfig, pageDims } = require('../docx-export-defaults');
const { createReviewMarks, originProperties } = require('./docx-review');

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// ── Inline-Runs → docx TextRuns ──────────────────────────────────────────────
function _runsToChildren(runs, base = {}) {
  const out = [];
  for (const r of runs || []) {
    if (r.text === '\n') { out.push(new TextRun({ break: 1 })); continue; }
    // Notenmarker im Fussnotenmodus: echte Word-Fussnote statt hochgestellter
    // Ziffer. Word setzt sie selbst an den Seitenfuss, bricht sie bei Bedarf um
    // und nummeriert sie nach seinen eigenen Regeln — darum braucht der Builder
    // hier keinerlei Layout-Rechnung. Folge: die angezeigte Nummer ist Words
    // fortlaufende, nicht unsere kapitelweise; im Manuskript fuer Lektorat und
    // Verlag ist genau das die Erwartung.
    if (Number.isInteger(r.noteId)) { out.push(new FootnoteReferenceRun(r.noteId)); continue; }
    const props = {
      text: r.text,
      bold: r.bold || base.bold || undefined,
      italics: r.italic || base.italic || undefined,
      underline: r.underline ? {} : undefined,
      strike: r.strike || undefined,
      // Code im Fliesstext in derselben Schrift wie der Codeblock (`<pre>`).
      font: (r.code ? 'Courier New' : base.font) || undefined,
      // Notenziffer des Anmerkungsapparats (lib/endnotes.js). Word setzt
      // Hochstellung selbst — Groesse und Grundlinie kommen aus der
      // Zeichenformatierung, nicht aus einer eigenen Berechnung wie im PDF.
      superScript: r.sup || undefined,
      subScript: r.sub || undefined,
    };
    if (r.link && /^(https?:|mailto:)/i.test(r.link)) {
      out.push(new ExternalHyperlink({ link: r.link, children: [new TextRun({ ...props, style: 'Hyperlink' })] }));
    } else {
      out.push(new TextRun(props));
    }
  }
  return out;
}

// Szenentrenner-Paragraph für klassenlose <hr> / leere Autor-Absätze.
function _sceneSeparator(kind) {
  if (kind === 'blank') return new Paragraph({ spacing: { before: 240, after: 240 }, children: [] });
  if (kind === 'line') {
    return new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 240, after: 240 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, space: 4, color: 'aaaaaa' } },
      children: [],
    });
  }
  const text = kind === 'asterism' ? '⁂' : '* * *';
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 240, after: 240 },
    children: [new TextRun(text)],
  });
}

// ── Block → Paragraph[] ──────────────────────────────────────────────────────
function _blockToParagraphs(block, cfg, ctx) {
  const f = cfg.font;
  const indentActive = f.paragraphStyle === 'indent';
  const bodyParaProps = {
    alignment: f.justify ? AlignmentType.JUSTIFIED : AlignmentType.LEFT,
    ...(f.paragraphStyle === 'spaced' ? { spacing: { after: 200 } } : {}),
  };

  switch (block.kind) {
    case 'paragraph': {
      // Erstzeilen-Einzug nur bei Belletristik-Stil; nicht direkt nach einem
      // Szenentrenner/Heading (ctx.suppressIndent).
      const indent = indentActive && !ctx.suppressIndent
        ? { firstLine: convertMillimetersToTwip(f.indentMm) } : undefined;
      ctx.suppressIndent = false;
      // Lesezeichen + Word-Änderungen (davor/im/hinter dem Absatz): ./docx-review.js (docs/word-review.md).
      return [...ctx.review.before(block, bodyParaProps, ctx.brk), new Paragraph({ ...bodyParaProps, indent, pageBreakBefore: ctx.brk.take() || undefined, children: ctx.review.children(block, _runsToChildren) }), ...ctx.review.after(block, bodyParaProps)];
    }
    case 'blankline':
      // Autor-Leerzeile (leerer Absatz, Enter auf leerer Zeile) = echter
      // Leerabsatz, kein Szenentrenner. Der Folgeabsatz behält seinen
      // Erstzeilen-Einzug — es ist ein normaler Absatzwechsel, kein Szenenbruch.
      return [new Paragraph({ children: [] })];
    case 'table':
      // Word setzt Tabellen selbst (Spaltenbreiten, Zeilenhöhen, Umbruch über
      // Seiten) — der Builder liefert nur Struktur. Details + die zwei
      // Absichtserklärungen an Word: lib/export-builders/docx-table.js.
      // Der Folgeabsatz beginnt ohne Erstzeilen-Einzug: eine Tabelle ist eine
      // Zäsur wie ein Szenentrenner, kein fortlaufender Absatz.
      ctx.suppressIndent = true;
      return tableBlockToDocx(block, cfg, { runsToChildren: _runsToChildren });
    case 'hr':
      // Explizite Trennlinie (Editor-Toolbar) = konfigurierbarer Szenentrenner;
      // der Folgeabsatz wird nach Manuskript-Konvention nicht eingerückt.
      ctx.suppressIndent = true;
      return [_sceneSeparator(cfg.chapter.sceneSeparator)];
    case 'pagebreak':
      // Der Umbruch haengt am naechsten Absatz (ctx.brk), nicht an einem
      // Leerabsatz, der oben auf der neuen Seite stuende.
      ctx.suppressIndent = true;
      ctx.brk.request();
      return [];
    case 'blankpage':
      // Bewusst leere Seite: der einzige Fall, in dem ein leerer Absatz einen
      // Umbruch traegt — er IST die Leerseite. Der Folgeinhalt beginnt per
      // angefordertem Umbruch auf der Seite danach. (Ein harter Umbruch im
      // Absatz statt `pageBreakBefore` setzt LibreOffice nicht als eigene Seite.)
      ctx.suppressIndent = true;
      ctx.brk.take();
      ctx.brk.request();
      return [new Paragraph({ pageBreakBefore: true, children: [] })];
    case 'heading': {
      ctx.suppressIndent = true;
      // Zwei Skalen fuer dasselbe Markup (Pendant zu lib/pdf-render/blocks.js):
      //
      //   ctx.subHeadings = true  → ueber diesem Text steht schon der Seitentitel
      //     (Heading 4). Die Ueberschriften des Autors liegen darunter und laufen
      //     auf Heading 5/6. Das ist hier nicht bloss eine Groessenfrage: Heading
      //     2/3 stehen im `\o "1-4"`-Bereich des Word-TOC-Felds und wuerden im
      //     Inhaltsverzeichnis UEBER der Seite auftauchen, in der sie stehen.
      //   ctx.subHeadings = false → kein Seitentitel davor (flatten, kapitellose
      //     Seite); dann bleibt die Autoren-Ueberschrift die oberste Marke im
      //     Fluss und behaelt Heading 2/3.
      const lvl = ctx.subHeadings
        ? (block.level === 1 ? HeadingLevel.HEADING_5 : HeadingLevel.HEADING_6)
        : (block.level === 1 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3);
      return [...ctx.review.before(block, bodyParaProps, ctx.brk), new Paragraph({ heading: lvl, pageBreakBefore: ctx.brk.take() || undefined, children: ctx.review.children({ ...block, runs: [{ text: block.text }] }, _runsToChildren, { bold: true }) }), ...ctx.review.after(block)];
    }
    case 'list':
      return listToDocx(block, ctx, {
        runsToChildren: _runsToChildren, Paragraph,
        blockToParagraphs: (sub) => _blockToParagraphs(sub, cfg, ctx),
      });
    case 'poem':
    case 'pre': {
      // Gedicht eingerückt wie das Blockzitat (8 mm); die leere Strophen-Zeile
      // aus dem Walker (lib/pdf-render/html-walker.js) wird ein Leerabsatz.
      ctx.suppressIndent = true;
      const poem = block.kind === 'poem';
      return block.lines.map((line, i) => new Paragraph({
        ...(poem ? { indent: { left: convertMillimetersToTwip(8) } } : {}),
        pageBreakBefore: (i === 0 && ctx.brk.take()) || undefined,
        spacing: { line: 240, lineRule: LineRuleType.AUTO },
        children: poem ? (line.length ? _runsToChildren(line, { italic: true }) : []) : _runsToChildren(line, { font: 'Courier New' }),
      }));
    }
    case 'messages':
      ctx.suppressIndent = true;
      return messagesToDocx(block, cfg, { runsToChildren: _runsToChildren, review: ctx.review });
    case 'image': {
      const para = imageParagraph(block, ctx, cfg);
      if (para) ctx.suppressIndent = true;
      return para ? [para] : [];
    }
    default:
      return [];
  }
}

// Blockquote braucht echte Einrückung — eigenständig gebaut, weil ein
// docx-Paragraph nach Konstruktion nicht mehr eingerückt werden kann.
//
// `block.cited` (aus `<blockquote data-src>`, siehe html-walker) unterscheidet das
// wörtliche Blockzitat vom stilistischen Zitat: das Zitat steht AUFRECHT — die
// Einrückung ist seine Auszeichnung, Kursive wäre eine zweite und im Manuskript
// für Lektorat/Verlag schlicht falsch. Das stilistische Zitat/Motto bleibt kursiv.
function _blockquoteParagraphs(block, cfg, ctx) {
  const out = [];
  const italic = !block.cited;
  for (const sub of block.blocks) {
    if (sub.kind === 'paragraph') {
      const props = { indent: { left: convertMillimetersToTwip(10) }, spacing: { after: 120 } };
      out.push(...ctx.review.before(sub, props, ctx.brk), new Paragraph({ ...props, pageBreakBefore: ctx.brk.take() || undefined, children: ctx.review.children(sub, _runsToChildren, { italic }) }), ...ctx.review.after(sub, props));
    } else {
      out.push(..._blockToParagraphs(sub, cfg, ctx));
    }
  }
  ctx.suppressIndent = true;
  return out;
}

// Bloecke, deren erster Absatz einen angeforderten Seitenumbruch selbst traegt.
// Tabelle, Nachrichtenverlauf, Szenentrenner und Leerzeile koennen es nicht —
// vor ihnen steht dann ausnahmsweise ein leerer Umbruch-Absatz.
const BREAK_TAKERS = new Set(['paragraph', 'heading', 'list', 'poem', 'pre', 'image', 'blockquote', 'pagebreak', 'blankpage']);

function _htmlToParagraphs(html, cfg, ctx) {
  const blocks = parseHtmlToBlocks(html);
  const out = [];
  for (const b of blocks) {
    if (ctx.brk.pending && !BREAK_TAKERS.has(b.kind)) {
      out.push(new Paragraph({ pageBreakBefore: ctx.brk.take() || undefined, children: [] }));
    }
    if (b.kind === 'blockquote') out.push(..._blockquoteParagraphs(b, cfg, ctx));
    else out.push(..._blockToParagraphs(b, cfg, ctx));
  }
  return out;
}

// ── Kapitel-Body ─────────────────────────────────────────────────────────────
// Vier Ueberschriftenstufen: level 0..2 sind die drei Kapitelebenen (Word-
// Heading 1..3), level 3 ist der SEITENTITEL (Heading 4). Eine Seite sitzt
// immer unter der tiefstmoeglichen Kapitelebene — mit Heading 2 waere sie in
// einem Sub-Kapitel so gross wie dessen eigene Ueberschrift und in einem
// Sub-Sub-Kapitel groesser als dieses. `forceBreak` traegt den Seitenumbruch
// zwischen den Seiten eines Kapitels; er sitzt am Ueberschriften-Absatz selbst,
// damit kein Leerabsatz oben auf der neuen Seite stehen bleibt.
const PAGE_HEADING_LEVEL = 3;

function _chapterHeading(label, name, level, cfg, ctx, isFirst, forceBreak = false) {
  ctx.suppressIndent = true;
  const text = label ? `${label}.  ${name}` : name;
  const lvl = level === 0 ? HeadingLevel.HEADING_1
    : level === 1 ? HeadingLevel.HEADING_2
      : level === 2 ? HeadingLevel.HEADING_3
        : HeadingLevel.HEADING_4;
  // level 0..2 sind Kapitel; level 3 (Seitentitel) bekommt seinen Umbruch
  // ausschliesslich ueber `forceBreak` (pageBreakBetweenPages).
  const chapterBreak = level === 0
    ? cfg.chapter.pageBreakBefore
    : cfg.chapter.pageBreakBefore && cfg.chapter.breakBeforeSubchapter;
  // `ctx.brk.take()` immer aufrufen: es loest einen angeforderten Umbruch ein
  // (nach Titelseite, Verzeichnis, Leerseite) und markiert den Dokumentbeginn.
  // Vor dem allerersten Absatz bricht nichts um (sonst Leerseite vorne).
  const started = ctx.brk.started;
  const pending = ctx.brk.take();
  const pageBreak = (level <= 2 && chapterBreak && !isFirst && started) || forceBreak || pending;
  return new Paragraph({
    heading: lvl,
    pageBreakBefore: pageBreak,
    alignment: level === PAGE_HEADING_LEVEL ? AlignmentType.LEFT : AlignmentType.CENTER,
    spacing: { before: level === 0 ? 480 : 240, after: 240 },
    children: [new TextRun({ text, bold: true })],
  });
}

// ── Titel-Kopf eines Beitrags ────────────────────────────────────────────────
// Dachzeile und Lead als BENANNTE Absatzformate statt als handformatierte
// Absaetze — dieselbe Entscheidung wie beim Verzeichnis und beim
// Anmerkungsapparat: das Manuskript geht ins Lektorat bzw. an einen Verlag, und
// dort formatiert man Formate um, keine Einzelabsaetze.
//
// `titleLevel: null` laesst die Ueberschrift weg (der Aufrufer hat schon eine
// gesetzt, etwa den Kapitelnamen).
function _headParagraphs(p, cfg, ctx, { titleLevel = null, pageBreak = false } = {}) {
  const out = [];
  const kicker = headline.kickerText(p);
  // Der Umbruch gehoert an den ERSTEN Absatz, den dieser Kopf beisteuert —
  // sonst beginnt die neue Seite mit der Dachzeile auf der alten.
  let breakPending = pageBreak;
  if (kicker) {
    out.push(new Paragraph({
      style: KICKER_STYLE_ID,
      alignment: AlignmentType.CENTER,
      pageBreakBefore: breakPending,
      children: [new TextRun({ text: kicker })],
    }));
    breakPending = false;
  }
  if (titleLevel != null) {
    out.push(_chapterHeading(null, headline.pageTitle(p), titleLevel, cfg, ctx, true, breakPending));
    breakPending = false;
  }
  const lead = headline.leadText(p);
  if (lead) {
    out.push(new Paragraph({ style: LEAD_STYLE_ID, children: [new TextRun({ text: lead })] }));
    // Der erste Absatz des Beitrags folgt auf den Lead, nicht auf die
    // Ueberschrift — er bleibt trotzdem ohne Erstzeilen-Einzug.
    ctx.suppressIndent = true;
  }
  return out;
}

// ── Quellenverzeichnis ───────────────────────────────────────────────────────
// Läuft durch denselben HTML-Walker wie der Buchtext (geteilte SSoT für das
// Eintrags-Markup: lib/bibliography.js#bibliographyItemHtml), bekommt aber den
// benannten Style. Die Überschrift ist ein Heading-1 wie ein Kapiteltitel, damit
// sie im echten Word-TOC-Feld erscheint. Render-Artefakt — nie im Buchtext.
function _bibliographyParagraphs(bib, cfg, ctx) {
  const out = [_chapterHeading(null, bib.title, 0, cfg, ctx, false)];
  for (const b of parseHtmlToBlocks(bibliographyItemHtml(bib))) {
    if (b.kind !== 'paragraph') continue;
    out.push(new Paragraph({ style: BIB_STYLE_ID, children: _runsToChildren(b.runs) }));
  }
  ctx.suppressIndent = true;
  return out;
}

// ── Anmerkungsapparat pro Kapitel ────────────────────────────────────────────
// Dieselbe Datenbasis und dasselbe Eintrags-Markup wie in den uebrigen
// Ausgabewegen (lib/endnotes.js#endnoteItemHtml) — nur der Style ist docx-eigen.
// Ueberschrift bewusst als gewoehnlicher fetter Absatz, nicht als Heading: der
// Apparat soll nicht im Word-TOC-Feld zwischen den Kapiteln auftauchen.
function _endnoteParagraphs(notes, bib, cfg, ctx) {
  if (!notes || !notes.length) return [];
  const out = [new Paragraph({
    spacing: { before: 360, after: 120 },
    children: [new TextRun({ text: notesTitleFor(bib), bold: true })],
  })];
  for (const b of parseHtmlToBlocks(endnoteItemHtml(notes))) {
    if (b.kind !== 'paragraph') continue;
    out.push(new Paragraph({ style: NOTES_STYLE_ID, children: _runsToChildren(b.runs) }));
  }
  ctx.suppressIndent = true;
  return out;
}

function _buildBodyParagraphs(bundle, cfg, ctx) {
  const { groups } = bundle;
  const lang = ctx.lang;
  const out = [];

  const byId = buildChaptersById(groups);
  const numbering = cfg.chapter.numbering;
  const numberingMode = cfg.chapter.numberingMode;
  const excludedIds = new Set(cfg.chapter.unnumberedChapterIds || []);
  const numCounters = [0, 0, 0];
  const chapterLabel = (depth, unnumbered) => {
    if (numbering === 'none') return null;
    const dd = Math.max(1, Math.min(3, depth));
    if (!unnumbered) numCounters[dd - 1] += 1;
    for (let k = dd; k < 3; k++) numCounters[k] = 0;
    return unnumbered ? null : _chapterLabelNested(numbering, numCounters, dd, numberingMode, lang, ctx.region);
  };

  const nested = cfg.chapter.pageStructure === 'nested';

  groups.forEach((g, gi) => {
    const ch = g.chapter;
    const d = ch ? chapterDepth(ch, byId) : 1;
    const level = ch ? Math.min(2, d - 1) : 0;
    const unnumbered = ch ? ancestorInSet(ch, byId, excludedIds) : false;
    const label = ch ? chapterLabel(d, unnumbered) : null;

    if (ch) {
      out.push(_chapterHeading(label, ch.name, level, cfg, ctx, gi === 0));
      (g.pages || []).forEach((x, pi) => {
        // Einzige Seite des Kapitels oder erste, die wie das Kapitel heisst:
        // ihre Ueberschrift stuende als zweiter Titel direkt darunter (Regel
        // wie PDF, shared.js#sectionTitleRedundant). Journalistische Beitraege
        // behalten ihren Kopf in jedem Fall (die Schlagzeile ist nicht der
        // Ordnungsname).
        const ownHead = headline.needsOwnHead(x.p);
        const dupOfChapter = !ownHead && sectionTitleRedundant({
          index: pi, count: g.pages.length, pageName: headline.pageTitle(x.p), chapterName: ch.name,
        });
        // Seitenueberschrift traegt den Beitragstitel. Sie erscheint auch ohne
        // `nested`, sobald der Beitrag eine eigene Schlagzeile hat — sonst
        // stuende ueber dem Artikel nur das Ressort.
        const wantHead = (nested && !dupOfChapter) || ownHead;
        const wantBreak = pi > 0 && nested && cfg.chapter.pageBreakBetweenPages;
        const heads = wantHead
          ? _headParagraphs(x.p, cfg, ctx, { titleLevel: PAGE_HEADING_LEVEL, pageBreak: wantBreak })
          : [];
        // Ohne eigenen Kopf holt sich der erste Absatz des Texts den Umbruch.
        if (wantBreak && !heads.length) ctx.brk.request();
        out.push(...heads);
        // Autoren-Ueberschriften eine Stufe tiefer, wenn dieser Beitrag seinen
        // eigenen Titel bekommen hat (siehe case 'heading').
        ctx.subHeadings = wantHead;
        out.push(..._htmlToParagraphs(x.pd.html, cfg, ctx));
        ctx.subHeadings = false;
      });
    } else {
      // Kapitellose Seite: die Ueberschrift oben IST schon der Beitragstitel —
      // dann nur Dachzeile und Lead, und die Dachzeile steht hier notgedrungen
      // darunter statt darueber.
      const x = g.pages[0];
      if (x) {
        // Ohne Titel keine leere Ueberschrift; ihr Umbruch geht an den ersten Absatz.
        if (headline.pageTitle(x.p)) out.push(_chapterHeading(label, headline.pageTitle(x.p), level, cfg, ctx, gi === 0));
        else if (gi > 0 && cfg.chapter.pageBreakBefore && ctx.brk.started) ctx.brk.request();
        if (headline.needsOwnHead(x.p)) {
          out.push(..._headParagraphs(x.p, cfg, ctx, { titleLevel: null }));
        }
        out.push(..._htmlToParagraphs(x.pd.html, cfg, ctx));
      }
    }
    // Im Word-Fussnotenmodus stehen die Noten am Seitenfuss — dann darf hinten
    // am Kapitel nicht dieselbe Liste ein zweites Mal auftauchen.
    if (!ctx.wordFootnotes && g.notes && g.notes.length) out.push(..._endnoteParagraphs(g.notes, ctx.bib, cfg, ctx));
  });
  return out;
}

// ── TOC ──────────────────────────────────────────────────────────────────────
function _tocParagraphs(cfg, opts, bundle, ctx) {
  const L = labelsFor(opts.lang);
  // Eigener Style ohne Gliederungsebene: als Heading 1 stuende der Titel des
  // Verzeichnisses als erster Eintrag in seinem eigenen TOC-Feld.
  ctx.brk.request();
  const out = [new Paragraph({ style: TOC_HEADING_STYLE_ID, pageBreakBefore: ctx.brk.take() || undefined, children: [new TextRun({ text: L.toc })] })];
  const nested = cfg.chapter.pageStructure === 'nested';
  const withPages = nested && cfg.toc.includePages !== false;
  if (cfg.toc.mode === 'field') {
    // Word-Feld: `\o "1-N"` kann nur einen zusammenhaengenden Bereich. Seiten
    // sitzen auf Heading 4, also muss der Bereich bis 4 reichen, sobald sie
    // mitkommen — dann sind die Kapitelebenen dazwischen zwangslaeufig drin.
    // Nur die statische Liste kann exakt schneiden.
    const upTo = withPages ? PAGE_HEADING_LEVEL + 1 : cfg.toc.depth;
    out.push(new TableOfContents(L.toc, { hyperlink: true, headingStyleRange: `1-${upTo}` }));
  } else {
    // Statische Liste: nur Titel (Seitenzahlen sind im Reflow-Layout unbekannt).
    const byId = buildChaptersById(bundle.groups);
    const line = (text, level) => new Paragraph({
      indent: { left: convertMillimetersToTwip(level * 6) },
      children: [new TextRun(text)],
    });
    for (const g of bundle.groups) {
      const ch = g.chapter;
      const d = ch ? chapterDepth(ch, byId) : 1;
      if (d > cfg.toc.depth) continue;
      const name = ch ? ch.name : (g.pages[0]?.p && headline.pageTitle(g.pages[0].p));
      if (name) out.push(line(name, d - 1));
      // Seiten als eigene Ebene unter ihrem Kapitel. Ohne Kapitel ist der
      // Eintrag oben schon die Seite selbst.
      if (!ch || !withPages) continue;
      (g.pages || []).forEach((x, pi) => {
        const pageName = headline.pageTitle(x.p);
        if (!pageName) return;
        if (!headline.needsOwnHead(x.p) && sectionTitleRedundant({
          index: pi, count: g.pages.length, pageName, chapterName: ch.name,
        })) return;
        out.push(line(pageName, d));
      });
    }
  }
  ctx.brk.request();
  return out;
}

// ── Hauptbuilder ─────────────────────────────────────────────────────────────
async function buildDocxProfile(bundle, opts = {}) {
  const cfg = opts.config ? validateConfig(opts.config) : defaultConfig();
  const title = resolveTitle(bundle);
  const lang = (opts.lang || 'de').slice(0, 2);
  const surname = (opts.author || '').trim().split(/\s+/).pop() || (opts.author || '');
  const titleKeyword = title.split(/\s+/).find(w => w.length > 3) || title.split(/\s+/)[0] || title;

  // Quellen: Kurzbeleg-Text frisch setzen bzw. — bei `citation_notes='endnotes'` —
  // den Anmerkungsapparat aufbauen. Beides BEVOR der Walker läuft (der
  // gespeicherte Chip-Text ist nur ein Cache). Läuft über dieselbe Weiche wie
  // HTML/MD/TXT/EPUB (./shared#prepareCitations), damit Word nicht als einziger
  // Ausgabeweg die Buch-Einstellung ignoriert. Ohne `bibliography` bleibt das
  // Bundle unverändert — der Schnellpfad ohne Profil (Normseite) braucht nichts
  // davon.
  //
  // AUSNAHME `citation_notes='footnotes'`: Word kann echte Fussnoten. Statt des
  // Kapitelapparats, auf den prepareCitations seitenlose Formate zurueckfallen
  // laesst, laeuft hier der Notenpass direkt — mit `markerAttr`, damit jeder
  // Marker seine Noten-ID traegt. Word bekommt die Noten dann als eigenes
  // Dokument-Feature und setzt sie selbst an den Seitenfuss.
  const bib = opts.bibliography || null;
  const wordFootnotes = bib?.notesMode === 'footnotes';
  // Diagramme VOR beiden Zweigen aufloesen. Word ist der einzige Builder, der
  // `prepareCitations` unter Umstaenden umgeht (eigener Fussnoten-Mechanismus) —
  // laege die Aufloesung nur dort, haette ausgerechnet der Manuskript-Export
  // fuer Lektorat und Verlag keine Abbildungen.
  //
  // PNG, weil die docx-Lib nur Rasterbilder kennt (ImageRun). Das eingebettete
  // `data:image/png` laeuft anschliessend durch resolvePageImages, also durch
  // denselben Bildpfad wie ein Manuskript-Bild — kein zweiter Bildmechanismus.
  const dgGroups = await resolveDiagramsInGroups(bundle.groups, { mode: 'png' });
  const dgBundle = dgGroups === bundle.groups ? bundle : { ...bundle, groups: dgGroups };

  const bookId = bookIdOf(bundle.book);
  const wholeBook = (opts.scope || bundle.scope || 'book') === 'book';
  let prepared;
  let footnoteMap = null;
  if (wordFootnotes) {
    const r = await buildEndnotes(dgBundle.groups, bib, { markerAttr: true });
    prepared = { groups: r.groups, bib, notes: true, showBibliography: bibliographyVisible(bib) && wholeBook };
    footnoteMap = r.notesById;
  } else {
    prepared = await prepareCitations(dgBundle, {
      ...opts, bibliography: bib, scope: opts.scope || bundle.scope,
    });
  }
  // Immer `prepared.groups` uebernehmen, auch ohne Quellenverzeichnis: dort
  // stecken die aufgeloesten Diagramme drin.
  const citeResolved = { ...dgBundle, groups: prepared.groups };

  // Querverweise auflösen — ebenfalls vor dem Walker, aus demselben Grund.
  // Ohne `chapterLabels`: Word nummeriert seine Überschriften über die
  // Heading-Styles, es gibt hier also keine Renderer-eigene Kapitelnummer, an
  // die sich der Verweis binden müsste. Damit gilt die nested-arabische Vorgabe
  // aus public/js/xrefs/xref-number.js.
  const xrefCtx = await buildXrefContext({
    bookId,
    groups: citeResolved.groups,
  });
  const xrefApplied = await applyXrefsInGroups(citeResolved.groups, xrefCtx);
  const wb = xrefApplied.groups === citeResolved.groups
    ? citeResolved
    : { ...citeResolved, groups: xrefApplied.groups };
  // Verzeichnis nur beim ganzen Buch; bei Kapitel-/Seiten-Export werden die Chips
  // aufgelöst, aber kein Verzeichnis angehängt. Die Regel dazu lebt in
  // prepareCitations — hier bewusst keine zweite Kopie.
  const bibVisible = prepared.showBibliography;

  const ctx = {
    lang, region: opts.region || null, surname, titleKeyword, title, suppressIndent: true, bib, wordFootnotes,
    brk: createBreakState(), review: createReviewMarks({ threads: opts.reviewThreads || [], labels: labelsFor(lang) }),
  };
  ctx.pageImages = await resolvePageImages(wb, cfg, bookId);
  const mOpts = { ...opts, lang };
  const rtc = _runsToChildren;

  const children = [];
  if (cfg.title.mode === 'generated') {
    const extent = cfg.title.wordCount ? approxExtent(wb.groups) : null;
    children.push(...titlePageParagraphs(title, { ...mOpts, extent }, cfg, ctx));
  }
  children.push(...frontmatterParagraphs(mOpts, cfg, ctx, rtc));
  if (cfg.toc.mode !== 'none') children.push(..._tocParagraphs(cfg, mOpts, wb, ctx));
  children.push(..._buildBodyParagraphs(wb, cfg, ctx));
  if (opts.reviewThreads) opts.reviewStats = ctx.review.finish(wb.groups); // exportiert vs. übersprungen (Job-Log)
  // Abbildungs-/Tabellenverzeichnis vor dem Quellenverzeichnis — Reihenfolge der
  // Buchkonvention: erst die Verzeichnisse des Inhalts, dann der Apparat. Wie im
  // PDF nur beim ganzen Buch, unabhaengig vom Quellenverzeichnis; je auf eigener
  // Seite und als Heading 1, damit es im Word-TOC-Feld steht wie das Verzeichnis.
  if (wholeBook) {
    for (const kind of ['figure', 'table']) {
      const entries = directoryEntries(xrefCtx, kind, { lang: xrefCtx.lang });
      if (!entries.length) continue;
      const head = _chapterHeading(null, directoryTitle(kind, xrefCtx.lang), 0, cfg, ctx, false, true);
      children.push(...directoryParagraphs(entries, head));
    }
  }
  if (bibVisible) children.push(..._bibliographyParagraphs(bib, cfg, ctx));
  children.push(...backmatterParagraphs(mOpts, cfg, ctx, rtc));

  const { header, footer } = headerFooter(cfg, ctx);
  const dims = pageDims(cfg);

  // Word-Fussnoten: `{ '<id>': { children: [Paragraph] } }`. Die IDs sind
  // dieselben, die FootnoteReferenceRun im Fliesstext referenziert
  // (lib/endnotes.js vergibt sie buchweit fortlaufend). Word uebernimmt ab hier
  // Platzierung, Umbruch und Anzeige-Nummerierung.
  const footnotes = footnoteMap && footnoteMap.size
    ? Object.fromEntries([...footnoteMap.entries()].map(([id, note]) => [
      String(id),
      { children: [new Paragraph({ style: NOTES_STYLE_ID, children: _runsToChildren(note.runs) })] },
    ]))
    : undefined;

  const doc = new Document({
    creator: opts.author || undefined,
    title,
    ...(footnotes ? { footnotes } : {}),
    comments: ctx.review.documentComments(), customProperties: originProperties(bookId),
    ...(cfg.toc.mode === 'field' ? { features: { updateFields: true } } : {}),
    styles: buildStyles(cfg),
    sections: [{
      properties: {
        titlePage: cfg.header.skipFirstPage,
        page: {
          size: { width: dims.width, height: dims.height },
          margin: {
            top:    convertMillimetersToTwip(cfg.page.marginsMm.top),
            right:  convertMillimetersToTwip(cfg.page.marginsMm.right),
            bottom: convertMillimetersToTwip(cfg.page.marginsMm.bottom),
            left:   convertMillimetersToTwip(cfg.page.marginsMm.left),
          },
        },
      },
      headers: header ? { default: header, ...(cfg.header.skipFirstPage ? { first: new Header({ children: [new Paragraph({ children: [] })] }) } : {}) } : undefined,
      footers: footer ? { default: footer, ...(cfg.header.skipFirstPage ? { first: new Footer({ children: [new Paragraph({ children: [] })] }) } : {}) } : undefined,
      children,
    }],
  });

  const buf = await Packer.toBuffer(doc);
  return Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
}

// Built-in-Presets für die Sync-/Snapshot-Pfade (kein Profil aus der DB).
// 'reading' = Lesefassung; 'manuscript' = Normseite/Einreich-Manuskript (Times
// 12pt, doppelter Abstand, Shunn-Kopfzeile, generierte Titelseite).
const PRESET_READING = {
  font: { family: 'Georgia', sizePt: 11, lineSpacing: 'oneAndHalf', paragraphStyle: 'indent', justify: true },
  header: { mode: 'title', pageNumber: 'footer', skipFirstPage: true },
  title: { mode: 'generated', wordCount: false, contact: false },
  chapter: { numbering: 'none', pageBreakBefore: true },
};
const PRESET_MANUSCRIPT = {
  font: { family: 'Times New Roman', sizePt: 12, lineSpacing: 'double', paragraphStyle: 'indent', justify: false },
  header: { mode: 'manuscript', pageNumber: 'headerRight', skipFirstPage: true },
  title: { mode: 'generated', wordCount: true },
  chapter: { numbering: 'none', pageBreakBefore: true },
};

async function buildDocx(bundle, opts = {}) {
  return buildDocxProfile(bundle, { ...opts, config: validateConfig(PRESET_READING) });
}
async function buildDocxNormseite(bundle, opts = {}) {
  return buildDocxProfile(bundle, { ...opts, config: validateConfig(PRESET_MANUSCRIPT) });
}

module.exports = { buildDocx, buildDocxNormseite, buildDocxProfile, DOCX_MIME };
