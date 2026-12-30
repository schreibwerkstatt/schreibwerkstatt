'use strict';
// Listen (Walker-Block `list`) → echte Word-Listen. Ausgelagert aus
// lib/export-builders/docx.js (LOC-Obergrenze).
//
// Word-Nummerierung statt Text-Praefix: das Manuskript geht ins Lektorat, und
// dort formatiert man eine Liste in Word um (Zeichen, Einzug, Zaehlweise) — mit
// «• » im Text ginge das nur Absatz fuer Absatz. Verschachtelte Listen bekommen
// die Ebene ihrer Tiefe, der Einzug kommt aus der Listendefinition (haengend).
//
// Jede Liste ist eine eigene `instance` ihrer Definition: so zaehlt eine zweite
// nummerierte Liste wieder ab ihrem Startwert, statt die erste fortzusetzen. Der
// Startwert (`<ol start>`) steckt in der Definition — je Startwert eine eigene.

const { LevelFormat, AlignmentType, convertMillimetersToTwip } = require('docx');

const LEVELS = 9;
const STEP_MM = 8;
const HANG_MM = 6;
const BULLETS = ['•', '◦', '▪'];
const ORDERED = [
  [LevelFormat.DECIMAL, n => `%${n}.`],
  [LevelFormat.LOWER_LETTER, n => `%${n})`],
  [LevelFormat.LOWER_ROMAN, n => `%${n}.`],
];

function _levels(ordered, start) {
  return Array.from({ length: LEVELS }, (_, level) => {
    const [format, text] = ORDERED[level % ORDERED.length];
    return {
      level,
      format: ordered ? format : LevelFormat.BULLET,
      text: ordered ? text(level + 1) : BULLETS[level % BULLETS.length],
      alignment: AlignmentType.LEFT,
      ...(ordered ? { start: level === 0 ? start : 1 } : {}),
      style: { paragraph: { indent: {
        left: convertMillimetersToTwip(STEP_MM * (level + 1)),
        hanging: convertMillimetersToTwip(HANG_MM),
      } } },
    };
  });
}

// Definitionen werden beim Schreiben des Absatzes in die numbering.xml
// uebernommen (docx-Lib: `reference` als Definition) — kein Vorab-Register im
// Document noetig. Gleiche Referenz = gleiche Definition, darum je Startwert eine.
const _defs = new Map();
function _definition(ordered, start) {
  const key = ordered ? `sw-ol-${start}` : 'sw-ul';
  if (!_defs.has(key)) _defs.set(key, { reference: key, levels: _levels(ordered, start) });
  return _defs.get(key);
}

/** Liste in Word-Absaetze.
 *  @param {object} block   Walker-Block `{ kind:'list', ordered, start, items }`
 *  @param {object} ctx     Builder-Kontext (`brk`, `listInstance`, `listDepth`)
 *  @param {{ runsToChildren: Function, blockToParagraphs: Function, Paragraph: Function }} h
 */
function listToDocx(block, ctx, { runsToChildren, blockToParagraphs, Paragraph }) {
  const depth = Math.min(LEVELS - 1, ctx.listDepth || 0);
  const start = Math.max(1, parseInt(block.start, 10) || 1);
  const reference = _definition(!!block.ordered, block.ordered ? start : 1);
  ctx.listInstance = (ctx.listInstance || 0) + 1;
  const instance = ctx.listInstance;
  // Legende einer Abbildung im Listenpunkt: Lesezeichen fuer das Verzeichnis.
  const mark = ctx.anchors?.mark || ((_bid, children) => children);
  const out = [];
  for (const item of block.items || []) {
    item.forEach((sub, si) => {
      if (sub.kind === 'paragraph') {
        out.push(new Paragraph({
          pageBreakBefore: ctx.brk.take() || undefined,
          // Erster Absatz des Punkts traegt die Nummer; weitere Absaetze desselben
          // Punkts stehen eingerueckt ohne eigene Nummer.
          ...(si === 0
            ? { numbering: { reference, level: depth, instance } }
            : { indent: { left: convertMillimetersToTwip(STEP_MM * (depth + 1)) } }),
          // Absatz mit eigener Block-ID (`<li><p data-bid>`): Lesezeichen und
          // Word-Änderungen wie im Fliesstext (./docx-review.js).
          children: mark(sub.anchorBid, ctx.review ? ctx.review.children(sub, runsToChildren) : runsToChildren(sub.runs)),
        }), ...(ctx.review ? ctx.review.after(sub) : []));
      } else if (sub.kind === 'list') {
        ctx.listDepth = depth + 1;
        out.push(...listToDocx(sub, ctx, { runsToChildren, blockToParagraphs, Paragraph }));
        ctx.listDepth = depth;
      } else {
        out.push(...blockToParagraphs(sub));
      }
    });
  }
  ctx.suppressIndent = true;
  return out;
}

module.exports = { listToDocx };
