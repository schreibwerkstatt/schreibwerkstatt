'use strict';
// Profil-Option `layout.breaksAsParagraphs`: einfache Umbrüche (`<br>`,
// Shift+Enter) im Fliesstext gelten als Absatzende. Aus einem Absatz mit
// Umbrüchen werden mehrere Absätze — mit Erstzeilen-Einzug, Absatzabstand,
// Keep-with-next und Witwen/Waisen wie jeder andere.
//
// Nur Absätze auf OBERSTER Ebene: Zitat, Liste, Gedicht, Nachrichtenverlauf
// und Bildlegende behalten ihre Zeilen. Hier und nicht im HTML-Walker, weil ihn
// Word-, Markdown- und Substack-Export mitbenutzen.

const { _trimVerse, _splitLines } = require('./html-walker/inline');

function splitBreakParagraphs(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.kind !== 'paragraph' || b.figCaption || !b.runs.some(r => r.text === '\n')) { out.push(b); continue; }
    let first = true;
    for (const line of _splitLines(b.runs)) {
      const runs = _trimVerse(line);
      // Doppelter Umbruch = Leerzeile (Szenentrenner), wie ein leerer Absatz.
      if (!runs.length) { if (out[out.length - 1]?.kind !== 'blankline') out.push({ kind: 'blankline' }); continue; }
      // Block-ID (Anker) bleibt am ersten Teil.
      if (first) { out.push({ ...b, runs }); first = false; } else out.push({ kind: 'paragraph', runs });
    }
  }
  return out;
}

module.exports = { splitBreakParagraphs };
