'use strict';
// Nachrichtenverlauf (Walker-Block `messages`, aus div.msg-thread) → Word-
// Absätze. Ausgelagert aus lib/export-builders/docx.js, die auf ihrer
// LOC-Obergrenze steht. Pendant zu lib/pdf-render/block-messages.js:
//
//   plain   — eingehend linksbündig mit Einzug rechts, ausgehend rechtsbündig mit
//             Einzug links; Absender klein und fett auf der Seite seiner Nachricht, Zeitangaben zentriert und
//             kursiv. Absender und Zeit halten mit der Folgezeile zusammen
//             (`keepNext`).
//   bubbles — jede Nachricht eine einzelne Tabellenzelle mit leichter grauer
//             Hinterlegung, so breit wie ihr Text (höchstens 78 %), ausgehend
//             rechts. Warum keine Absatzschattierung: Word fasst aufeinander-
//             folgende Absätze mit gleicher Schattierung zu EINEM Kasten
//             zusammen, und der Kasten füllt den ganzen eingezogenen Bereich —
//             das sah aus wie ein Tabellenstreifen, nicht wie Blasen. Runde
//             Ecken kann Word nicht.
//
// Profil: `config.messages.style` (lib/docx-export-defaults.js, Validator geteilt
// mit dem PDF-Profil).

const {
  Paragraph, TextRun, AlignmentType, ShadingType, BorderStyle, LineRuleType,
  Table, TableRow, TableCell, WidthType, TableLayoutType,
} = require('docx');
const { contentWidthTwip } = require('../docx-export-defaults');

// Anteil der Satzbreite, den eine Nachricht höchstens einnimmt — derselbe Wert
// wie im PDF (lib/pdf-render/block-messages.js#MSG_MAX_WIDTH), hier als Einzug
// der Gegenseite ausgedrückt.
const MSG_SIDE_INDENT_PCT = 0.22;
const LABEL_SIZE_SCALE = 0.82;
// Absender kleiner als der Hinweis, eng an seiner Nachricht — wie im PDF
// (lib/pdf-render/block-messages.js#NAME_SIZE_SCALE) und am Bildschirm.
const NAME_SIZE_SCALE = 0.75;
const LABEL_COLOR = '555555';
const META_COLOR = '777777';
const BUBBLE_FILL = { in: 'EFEFEF', out: 'E0E0E0' };
// Abstände in Twips (1/20 pt).
const GAP_AFTER = 80;
const GAP_BEFORE_NAME = 60;
const GAP_AFTER_NAME = 0;
const GAP_AROUND_BLOCK = 200;

// Sprechblase: Innenabstand der Zelle (Twips) und geschätzte mittlere
// Zeichenbreite als Anteil des Schriftgrads. Word misst nicht für uns — die
// Zellbreite wird aus der längsten Zeile geschätzt; zu knapp geschätzt bricht
// Word die Zeile einfach um, darum lieber etwas grosszügig.
const BUBBLE_PAD_X = 140;
const BUBBLE_PAD_Y = 60;
const CHAR_WIDTH_EM = 0.52;
const NO_BORDER = { style: BorderStyle.NONE, size: 0, color: 'auto' };
const NO_BORDERS = {
  top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER,
  insideHorizontal: NO_BORDER, insideVertical: NO_BORDER,
};

// Breite je Schriftzeichen (Graphem, also ein Emoji samt Verbindern als EIN
// Zeichen) in em: ostasiatische Voll-/Breitzeichen und Emoji sind etwa
// geviertbreit, alles andere im Mittel CHAR_WIDTH_EM; fett etwas breiter.
const WIDE_EM = 1;
const BOLD_SCALE = 1.06;
const WIDE_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uff60\uffe0-\uffe6\p{Extended_Pictographic}]/u;
const _segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function _textEm(text) {
  let em = 0;
  for (const { segment } of _segmenter.segment(text)) em += WIDE_RE.test(segment) ? WIDE_EM : CHAR_WIDTH_EM;
  return em;
}

function _bubbleWidthTwip(runs, sizePt, maxTwip) {
  let longest = CHAR_WIDTH_EM;
  let cur = 0;
  for (const r of runs || []) {
    if (r.text === '\n') { cur = 0; continue; }
    cur += _textEm(r.text || '') * (r.bold ? BOLD_SCALE : 1);
    longest = Math.max(longest, cur);
  }
  const est = Math.round(longest * sizePt * 20) + 2 * BUBBLE_PAD_X;
  return Math.min(maxTwip, est);
}

const _gap = (twip) => new Paragraph({
  spacing: { before: 0, after: 0, line: twip, lineRule: LineRuleType.EXACT },
  children: [],
});

// Eine Nachricht als 1×1-Tabelle. Danach ein Abstandsabsatz: zwei unmittelbar
// aufeinanderfolgende Tabellen verschmilzt Word zu einer. Beginnt der Verlauf
// mit ihr, steht auch davor einer — eine Tabelle trägt keinen Absatzabstand.
function _bubble(line, cfg, runsToChildren, maxTwip, gapAfter, first, review) {
  const out = line.kind === 'out';
  const width = _bubbleWidthTwip(line.runs, cfg.font.sizePt, maxTwip);
  const table = new Table({
    width: { size: width, type: WidthType.DXA },
    columnWidths: [width],
    layout: TableLayoutType.FIXED,
    alignment: out ? AlignmentType.RIGHT : AlignmentType.LEFT,
    borders: NO_BORDERS,
    rows: [new TableRow({
      cantSplit: true,
      children: [new TableCell({
        width: { size: width, type: WidthType.DXA },
        shading: { type: ShadingType.CLEAR, color: 'auto', fill: BUBBLE_FILL[out ? 'out' : 'in'] },
        margins: { top: BUBBLE_PAD_Y, bottom: BUBBLE_PAD_Y, left: BUBBLE_PAD_X, right: BUBBLE_PAD_X },
        children: [new Paragraph({
          indent: { firstLine: 0 },
          spacing: { before: 0, after: 0, line: 240 },
          children: _lineChildren(line, runsToChildren, review),
        })],
      })],
    })],
  });
  return first ? [_gap(GAP_AROUND_BLOCK), table, _gap(gapAfter)] : [table, _gap(gapAfter)];
}

/**
 * @param {{ lines: { kind: string, runs: object[] }[] }} block
 * @param {object} cfg  validiertes DOCX-Profil
 * @param {{ runsToChildren: Function }} helpers  Run-Mapper aus docx.js (Links,
 *   Fussnotenmarker, Auszeichnung) für die Nachrichten selbst
 */
function messagesToDocx(block, cfg, { runsToChildren, review = null }) {
  const bubbles = cfg.messages?.style === 'bubbles';
  const sizeHalfPt = Math.round(cfg.font.sizePt * 2);
  const labelSize = Math.round(sizeHalfPt * LABEL_SIZE_SCALE);
  const nameSize = Math.round(sizeHalfPt * NAME_SIZE_SCALE);
  const side = Math.round(contentWidthTwip(cfg) * MSG_SIDE_INDENT_PCT);
  const lines = block.lines || [];
  const maxBubble = Math.round(contentWidthTwip(cfg) * (1 - MSG_SIDE_INDENT_PCT));
  return lines.flatMap((line, i) => {
    const first = i === 0;
    const last = i === lines.length - 1;
    const spacing = {
      before: first ? GAP_AROUND_BLOCK : (line.kind === 'name' ? GAP_BEFORE_NAME : 0),
      after: last ? GAP_AROUND_BLOCK : (line.kind === 'name' ? GAP_AFTER_NAME : GAP_AFTER),
      line: 240,
    };
    if (line.kind === 'name' || line.kind === 'meta') {
      const meta = line.kind === 'meta';
      return new Paragraph({
        alignment: meta ? AlignmentType.CENTER : (line.side === 'out' ? AlignmentType.RIGHT : AlignmentType.LEFT),
        spacing,
        keepNext: true,
        children: _labelRuns(line.runs, { size: meta ? labelSize : nameSize, meta }),
      });
    }
    if (bubbles) return _bubble(line, cfg, runsToChildren, maxBubble, last ? GAP_AROUND_BLOCK : GAP_AFTER, first, review);
    const out = line.kind === 'out';
    return new Paragraph({
      alignment: out ? AlignmentType.RIGHT : AlignmentType.LEFT,
      indent: out ? { left: side, firstLine: 0 } : { right: side, firstLine: 0 },
      spacing,
      children: _lineChildren(line, runsToChildren, review),
    });
  });
}

// Nachricht mit eigener Block-ID (`<p class="msg-in" data-bid>`): Lesezeichen
// und Word-Änderungen wie im Fliesstext (./docx-review.js, docs/word-review.md).
// Absender- und Zeitzeilen bleiben ohne: sie setzen eigene Runs.
function _lineChildren(line, runsToChildren, review) {
  return review ? review.children(line, runsToChildren) : runsToChildren(line.runs);
}

// Absender/Zeitangabe: kleiner, grau, fett bzw. kursiv. Eigene TextRuns statt
// des allgemeinen Run-Mappers, weil der weder Grösse noch Farbe kennt; Links
// und Notenmarker in einer Absenderzeile werden zu Text.
function _labelRuns(runs, { size, meta }) {
  const color = meta ? META_COLOR : LABEL_COLOR;
  return (runs || []).map((r) => (r.text === '\n'
    ? new TextRun({ break: 1 })
    : new TextRun({ text: r.text, size, color, bold: !meta || !!r.bold || undefined, italics: meta || !!r.italic || undefined })));
}

module.exports = { messagesToDocx, MSG_SIDE_INDENT_PCT, _bubbleWidthTwip };
