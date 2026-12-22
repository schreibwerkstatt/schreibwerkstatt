'use strict';
// Titelei, Anhang, Kopf-/Fusszeile und Seitenumbruch-Zustand des Word-Exports.
// Ausgelagert aus lib/export-builders/docx.js (LOC-Obergrenze). Die Texte kommen
// buch-weit aus book_publication (opts.meta); das Profil sagt nur, WELCHE
// Bausteine eingebunden werden.

const {
  Paragraph, TextRun, HeadingLevel, AlignmentType, PageNumber, Header, Footer,
} = require('docx');
const { htmlToPlainText } = require('../html-text');

const LABELS = {
  de: { toc: 'Inhalt', aboutAuthor: 'Über die Autorin / den Autor', words: 'ca. {n} Wörter', by: 'von' },
  en: { toc: 'Contents', aboutAuthor: 'About the Author', words: 'approx. {n} words', by: 'by' },
};
function labelsFor(lang) { return LABELS[lang] || LABELS.de; }

// ── Seitenumbruch ────────────────────────────────────────────────────────────
// Ein Umbruch haengt IMMER am ersten Absatz der neuen Seite (`pageBreakBefore`),
// nie an einem leeren Absatz davor: der stuende sonst als Leerzeile oben auf der
// neuen Seite, zwei hintereinander ergaeben eine leere Seite. Wer eine neue Seite
// will, ruft `request()`; der naechste Absatz, der eine Seite beginnen kann,
// holt sich den Umbruch mit `take()`. Vor dem ersten Absatz des Dokuments wird
// nie umgebrochen — sonst begaenne das Dokument mit einer Leerseite.
function createBreakState() {
  return {
    pending: false,
    started: false,
    request() { this.pending = true; },
    take() {
      const v = this.pending && this.started;
      this.pending = false;
      this.started = true;
      return v;
    },
  };
}

// Zahlformat der Buchsprache (Wortzahl der Titelseite). Deutsch mit Region CH
// gruppiert mit Hochkomma, sonst gilt das Format der Sprache.
function numberLocale(lang, region) {
  const r = String(region || '').toUpperCase();
  const tag = r && /^[A-Z]{2}$/.test(r) ? `${lang}-${r}` : lang;
  try { return Intl.NumberFormat.supportedLocalesOf([tag]).length ? tag : 'de'; } catch { return 'de'; }
}

// ── Titelei ──────────────────────────────────────────────────────────────────
function proseParagraphs(text, rtc, { alignment, run = {}, before, brk } = {}) {
  return String(text || '').split(/\n{2,}/).map(p => p.trim()).filter(Boolean).map((p, i) => {
    const runs = [];
    p.split(/\n/).forEach((line, j) => {
      if (j > 0) runs.push({ text: '\n' });
      runs.push({ text: line });
    });
    return new Paragraph({
      spacing: { after: 160, ...(i === 0 && before ? { before } : {}) },
      pageBreakBefore: i === 0 && brk ? brk.take() : undefined,
      alignment,
      children: rtc(runs, run),
    });
  });
}

// Wortzahl auf 100 gerundet. htmlToPlainText = dieselbe Normalisierung wie
// page_stats.words: Diagramme fallen raus, Entities werden dekodiert.
function approxWordCount(groups) {
  let words = 0;
  for (const g of groups || []) {
    for (const x of g.pages || []) {
      const m = htmlToPlainText(x.pd?.html || '').match(/\S+/g);
      words += m ? m.length : 0;
    }
  }
  return Math.round(words / 100) * 100;
}

function titlePageParagraphs(title, opts, cfg, ctx) {
  const meta = opts.meta || {};
  const L = labelsFor(opts.lang);
  const center = (props, children) => new Paragraph({ alignment: AlignmentType.CENTER, ...props, children });
  const out = [center({
    heading: HeadingLevel.TITLE, spacing: { before: 2400 }, pageBreakBefore: ctx.brk.take(),
  }, [new TextRun({ text: title })])];
  if (meta.subtitle) {
    out.push(center({ spacing: { before: 120, after: 240 } },
      [new TextRun({ text: meta.subtitle, italics: true, size: (cfg.font.sizePt + 2) * 2 })]));
  }
  if (opts.author) out.push(center({ spacing: { before: 480 } }, [new TextRun({ text: `${L.by} ${opts.author}` })]));
  if (meta.year) out.push(center({ spacing: { before: 120 } }, [new TextRun({ text: String(meta.year) })]));
  if (cfg.title.wordCount && opts.wordCount) {
    const n = opts.wordCount.toLocaleString(numberLocale(opts.lang, opts.region));
    out.push(center({ spacing: { before: 480 } }, [new TextRun({ text: L.words.replace('{n}', n), italics: true })]));
  }
  ctx.brk.request();
  return out;
}

function _imprintPage(opts, cfg, ctx, rtc) {
  const meta = opts.meta || {};
  const fm = cfg.frontmatter;
  const has = (fm.copyright && meta.copyright) || (fm.imprint && (meta.imprint || meta.isbn));
  if (!has) return [];
  const lines = [];
  ctx.brk.request();
  if (fm.copyright && meta.copyright) lines.push(...proseParagraphs(meta.copyright, rtc, { brk: ctx.brk }));
  if (fm.imprint && meta.imprint) lines.push(...proseParagraphs(meta.imprint, rtc, { brk: ctx.brk }));
  if (fm.imprint && meta.isbn) {
    lines.push(new Paragraph({ spacing: { before: 160 }, pageBreakBefore: ctx.brk.take(), children: [new TextRun(`ISBN ${meta.isbn}`)] }));
  }
  return lines;
}

function frontmatterParagraphs(opts, cfg, ctx, rtc) {
  const meta = opts.meta || {};
  const fm = cfg.frontmatter;
  const out = [];
  const centeredItalic = { alignment: AlignmentType.CENTER, run: { italic: true }, brk: ctx.brk };
  if (fm.dedication && meta.dedication) {
    ctx.brk.request();
    out.push(...proseParagraphs(meta.dedication, rtc, { ...centeredItalic, before: 2400 }));
  }
  if (fm.frontMatter && meta.frontmatter) {
    ctx.brk.request();
    out.push(...proseParagraphs(meta.frontmatter, rtc, centeredItalic));
  }
  if (fm.imprintPosition === 'front') out.push(..._imprintPage(opts, cfg, ctx, rtc));
  return out;
}

function backmatterParagraphs(opts, cfg, ctx, rtc) {
  const meta = opts.meta || {};
  const fm = cfg.frontmatter;
  const out = [];
  if (fm.imprintPosition === 'back') out.push(..._imprintPage(opts, cfg, ctx, rtc));
  if (fm.authorBio && meta.author_bio) {
    ctx.brk.request();
    out.push(new Paragraph({
      heading: HeadingLevel.HEADING_1, pageBreakBefore: ctx.brk.take(),
      children: [new TextRun({ text: labelsFor(opts.lang).aboutAuthor, bold: true })],
    }));
    out.push(...proseParagraphs(meta.author_bio, rtc));
  }
  return out;
}

// ── Kopf-/Fusszeile ──────────────────────────────────────────────────────────
function _pageNumberRun() { return new TextRun({ children: [PageNumber.CURRENT] }); }

function headerFooter(cfg, { surname, titleKeyword, title }) {
  const { mode, pageNumber } = cfg.header;
  // Ohne Autor kein « / Titel»: leere Teile fallen weg.
  const running = mode === 'manuscript' ? [surname, titleKeyword].filter(Boolean).join(' / ')
    : mode === 'title' ? title : '';
  let header, footer;
  if (pageNumber === 'headerRight') {
    const kids = [];
    if (running) kids.push(new TextRun(`${running} / `));
    kids.push(_pageNumberRun());
    header = new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: kids })] });
  } else if (running) {
    header = new Header({ children: [new Paragraph({
      alignment: mode === 'manuscript' ? AlignmentType.RIGHT : AlignmentType.CENTER,
      children: [new TextRun(running)] })] });
  }
  if (pageNumber === 'footer') {
    footer = new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [_pageNumberRun()] })] });
  }
  return { header, footer };
}

module.exports = {
  labelsFor, createBreakState, numberLocale, approxWordCount,
  titlePageParagraphs, frontmatterParagraphs, backmatterParagraphs, headerFooter,
};
