'use strict';
// Abbildungs- und Tabellenverzeichnis im Word-Export — mit Seitenzahlen.
//
// Die Seitenzahl kennt nur Word: sie entsteht beim Umbruch dort. Der Export
// setzt darum um jede nummerierte Legende ein Lesezeichen (`_Abb_<bid>`, durch
// den Unterstrich in Word versteckt) und im Verzeichnis ein PAGEREF-Feld
// darauf. Word fuellt es beim Oeffnen und fragt dabei nach, ob Felder
// aktualisiert werden sollen — wie beim Inhaltsverzeichnis.
//
// Die Nummern selbst bleiben Text aus lib/xref-render.js (kein SEQ-Feld): ein
// zweiter Zaehler in Word koennte von den Querverweisen im Text abweichen.
//
// Ein Eintrag, dessen Legende kein Lesezeichen bekommen hat, steht ohne
// Seitenzahl da. Ein Feld ins Leere zeigte „Fehler! Textmarke nicht definiert".

const {
  Bookmark, PageReference, Paragraph, TextRun, TabStopType, LeaderType, Tab,
} = require('docx');
const { directoryEntries, directoryTitle } = require('../anchor-directory');
const { contentWidthTwip } = require('../docx-export-defaults');

// Nummern-Spalte: so breit wie das laengste Label (fett, ~0,62 Geviert je
// Zeichen). Ist sie zu schmal, springt der Tabulator bis zur Seitenzahl.
const MIN_HANG_TWIP = 900;
const hangTwip = (entries, cfg) => Math.max(MIN_HANG_TWIP,
  Math.ceil(Math.max(...entries.map(e => e.label.length)) * cfg.font.sizePt * 0.62 * 20) + 120);
// Rechter Einzug: lange Legenden brechen vor der Seitenzahl-Spalte um.
const PAGENUM_TWIP = 700;

const bookmarkName = bid => `_Abb_${bid}`;

/** Merker fuer die gesetzten Lesezeichen EINES Dokuments. */
function createAnchorMarks() {
  const placed = new Set();
  return {
    has: bid => placed.has(bid),
    mark(bid, children) {
      if (!bid || placed.has(bid) || !children.length) return children;
      placed.add(bid);
      return [new Bookmark({ id: bookmarkName(bid), children })];
    },
  };
}

function _entryParagraph(e, cfg, marks, hang) {
  const width = contentWidthTwip(cfg);
  const children = [new TextRun({ text: e.label, bold: true }), new TextRun({ children: [new Tab(), e.title] })];
  if (marks.has(e.bid)) {
    children.push(new TextRun({ children: [new Tab()] }), new PageReference(bookmarkName(e.bid), { hyperlink: true }));
  }
  return new Paragraph({
    // Haengender Einzug: die Nummern bilden eine Spalte (Verzeichniskonvention).
    // Ohne `firstLine`: neben `hanging` gesetzt, nimmt LibreOffice das falsche.
    indent: { left: hang, hanging: hang, right: PAGENUM_TWIP },
    tabStops: [
      { type: TabStopType.LEFT, position: hang },
      { type: TabStopType.RIGHT, position: width, leader: LeaderType.DOT },
    ],
    spacing: { after: 40 },
    children,
  });
}

/** Beide Verzeichnisse. Die Ueberschrift baut der Aufrufer
 *  (docx.js#_chapterHeading): sie traegt den Seitenumbruch und die
 *  Heading-Stufe des Kapitels — beides weiss nur er. */
function anchorDirectoryParagraphs(xrefCtx, cfg, marks, headingFor) {
  const out = [];
  for (const kind of ['figure', 'table']) {
    const entries = directoryEntries(xrefCtx, kind, { lang: xrefCtx.lang });
    if (!entries.length) continue;
    const hang = hangTwip(entries, cfg);
    out.push(headingFor(directoryTitle(kind, xrefCtx.lang)), ...entries.map(e => _entryParagraph(e, cfg, marks, hang)));
  }
  return out;
}

module.exports = { createAnchorMarks, anchorDirectoryParagraphs };
