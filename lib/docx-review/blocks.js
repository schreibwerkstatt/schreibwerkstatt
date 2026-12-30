'use strict';
// Blöcke des Buchs für den Abgleich eines Word-Rücklaufs (./derive.js):
// jedes Element mit `data-bid` samt Klartext. Der Klartext ist `textContent`
// — dieselbe Grundlage, auf der die Owner-Leisten im Browser die Stelle eines
// Vorschlags wiederfinden (public/js/share-anchor.js) und die Übernahme sie
// ersetzt (public/js/editor/comment-suggestion.js).

const { parseHTML } = require('linkedom');
const { esmSync } = require('../esm-bridge');

// Marker, deren sichtbaren Text der Export frisch setzt (Kapitelnummer, Kurzbeleg
// oder Fussnote): im Word-Dokument steht dort anderes als im gespeicherten HTML.
const CHIP_SEL = [esmSync('public/js/xrefs/xref-html.js').XREF_SEL, esmSync('public/js/sources/cite-html.js').CITE_SEL].join(', ');

/** Blocktext, an den Markern geteilt — nur, wo es welche gibt. */
function piecesOf(el) {
  if (!el.querySelector(CHIP_SEL)) return undefined;
  const parts = [''];
  const walk = (node) => {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) parts[parts.length - 1] += c.textContent;
      else if (c.nodeType !== 1) continue;
      else if (c.matches(CHIP_SEL)) parts.push('');
      else walk(c);
    }
  };
  walk(el);
  return parts;
}

function outerListBid(el) {
  let list = null;
  for (let li = el.parentElement?.closest('li'); li; li = li.parentElement?.closest('li')) list = li.parentElement?.closest('ul, ol');
  return String(list?.getAttribute('data-bid') || '').trim().toLowerCase() || undefined;
}

/**
 * @param {{ id: number, html: string }[]} pages  in Lesereihenfolge
 * @returns {{ bid: string, pageId: number, text: string, leaf: boolean, list: boolean, item: boolean, listBid?: string, pieces?: string[] }[]}
 *   list: Liste oder Block in einem Listenpunkt — ein neuer Absatz dort wäre keiner.
 *   item: Block in einem Listenpunkt — «dahinter» hiesse noch im Punkt.
 *   listBid: Block-ID der äussersten Liste um den Punkt.
 */
function blocksFromPages(pages) {
  const out = [];
  for (const pg of pages || []) {
    const { document } = parseHTML(`<!doctype html><html><body>${pg.html || ''}</body></html>`);
    for (const el of document.body.querySelectorAll('[data-bid]')) {
      const bid = String(el.getAttribute('data-bid') || '').trim().toLowerCase();
      if (!bid) continue;
      out.push({ bid, pageId: pg.id, text: el.textContent || '', leaf: !el.querySelector('[data-bid]'),
        list: !!el.closest('ul, ol'), item: !!el.parentElement?.closest('li'), listBid: outerListBid(el), pieces: piecesOf(el) });
    }
  }
  return out;
}

module.exports = { blocksFromPages };
