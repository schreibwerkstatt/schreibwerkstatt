'use strict';
// Blöcke des Buchs für den Abgleich eines Word-Rücklaufs (./derive.js):
// jedes Element mit `data-bid` samt Klartext. Der Klartext ist `textContent`
// — dieselbe Grundlage, auf der die Owner-Leisten im Browser die Stelle eines
// Vorschlags wiederfinden (public/js/share-anchor.js) und die Übernahme sie
// ersetzt (public/js/editor/comment-suggestion.js).

const { parseHTML } = require('linkedom');

/**
 * @param {{ id: number, html: string }[]} pages  in Lesereihenfolge
 * @returns {{ bid: string, pageId: number, text: string, leaf: boolean }[]}
 */
function blocksFromPages(pages) {
  const out = [];
  for (const pg of pages || []) {
    const { document } = parseHTML(`<!doctype html><html><body>${pg.html || ''}</body></html>`);
    for (const el of document.body.querySelectorAll('[data-bid]')) {
      const bid = String(el.getAttribute('data-bid') || '').trim().toLowerCase();
      if (!bid) continue;
      out.push({ bid, pageId: pg.id, text: el.textContent || '', leaf: !el.querySelector('[data-bid]') });
    }
  }
  return out;
}

module.exports = { blocksFromPages };
