'use strict';
// Breitenmessung mit Cache pro Render-Lauf.
//
// Fliesstext-Layouter (justify.js), Fussnotenapparat (footnotes.js) und
// Tabellensatz (table.js) messen dieselben Woerter immer wieder in denselben
// Schriften — bei einem Buch mit 1,5 Mio. Zeichen sind das Millionen
// `widthOfString`-Aufrufe fuer wenige zehntausend verschiedene Woerter. Der
// Cache haengt am Dokument (WeakMap), lebt also genau einen Render-Lauf und
// faellt mit dem Dokument weg; kein Modul muss ihn durchreichen.
//
// Schluessel: Font-Key + Groesse + OpenType-Features + Text. Die Features
// gehoeren hinein, weil Kerning/Ligaturen die Breite aendern — die globale
// Liste (fonts.js#_patchOpenTypeFeatures) ist pro Lauf konstant, darum wird sie
// einmal zu einem String gefaltet.

const { _sanitizeAgainstFont } = require('./fonts');

const _caches = new WeakMap();

// Texte ab dieser Laenge werden nicht gecacht: ein Wort dieser Laenge kommt im
// Buch kaum zweimal vor, und der Notbruch eines ueberlangen Tokens (linebreak.js)
// erzeugt pro Zeile einen neuen Rest-String — gecacht wuechse der Cache
// quadratisch mit der Tokenlaenge.
const MAX_CACHED_LEN = 128;

function _cacheOf(doc) {
  let c = _caches.get(doc);
  if (!c) {
    const features = doc._otFeatures;
    c = { map: new Map(), features, featKey: Array.isArray(features) ? features.join(',') : '' };
    _caches.set(doc, c);
  }
  return c;
}

/** Breite von `text` in `fontKey`/`sizePt` (pt), gecacht pro Dokument.
 *  Setzt Font und Groesse am Dokument nur bei einem Cache-Miss — Aufrufer
 *  duerfen sich also NICHT darauf verlassen, dass danach diese Schrift aktiv ist. */
function measureText(doc, text, fontKey, sizePt) {
  if (typeof text === 'string' && text.length > MAX_CACHED_LEN) return measureTextRaw(doc, text, fontKey, sizePt);
  const c = _cacheOf(doc);
  const key = fontKey + '\u0000' + sizePt + '\u0000' + c.featKey + '\u0000' + text;
  let w = c.map.get(key);
  if (w === undefined) {
    w = _measure(doc, c, text, fontKey, sizePt);
    c.map.set(key, w);
  }
  return w;
}

// Gemessen wird, was gezeichnet wird: der Glyph-Sanitizer (fonts.js) filtert
// vor jedem doc.text Zeichen ohne Glyphe heraus bzw. ersetzt sie. Ohne denselben
// Filter hier mass der Layouter die Breite des .notdef-Glyphen, gezeichnet wurde
// aber der Ersatz — die Zeile lief zu kurz oder ueber den Rand.
function _measure(doc, c, text, fontKey, sizePt) {
  doc.font(fontKey).fontSize(sizePt);
  const drawn = _sanitizeAgainstFont(doc, text);
  return doc.widthOfString(drawn, c.features ? { features: c.features } : undefined);
}

/** Wie measureText, aber ohne Cache — fuer Probe-Praefixe (Notbruch) und
 *  ueberlange Tokens, die nie wieder gemessen werden. */
function measureTextRaw(doc, text, fontKey, sizePt) {
  return _measure(doc, _cacheOf(doc), text, fontKey, sizePt);
}

/** Zeilenvorschub einer Schrift: Font-eigene Zeilenhoehe + Zusatzabstand aus
 *  dem Zeilenabstands-Faktor. Dieselbe Formel wie der Layouter in justify.js. */
function lineAdvance(doc, fontKey, sizePt, lineHeight) {
  doc.font(fontKey).fontSize(sizePt);
  return doc.currentLineHeight(true) + ((lineHeight || 1) - 1) * sizePt;
}

/** Nur fuer Tests/Diagnose: Zahl der Cache-Eintraege. */
function measureCacheSize(doc) {
  const c = _caches.get(doc);
  return c ? c.map.size : 0;
}

/** Breite des Textflusses auf der aktuellen Seite: im Mehrspaltensatz
 *  (`ctx.columns`/`columnGap`) die einer Spalte — dieselbe Teilung wie pdfkit
 *  `columns`, in dem der Fliesstext dort läuft. Bild, Tabelle und
 *  Nachrichtenverlauf messen sich daran, sonst ragten sie in die Nachbarspalte. */
function flowWidth(doc, ctx) {
  const full = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const cols = Math.max(1, Math.floor((ctx && ctx.columns) || 1));
  if (cols === 1) return full;
  const gap = Math.max(0, (ctx && ctx.columnGap) || 0);
  return Math.max(1, (full - gap * (cols - 1)) / cols);
}

module.exports = { measureText, measureTextRaw, lineAdvance, flowWidth, measureCacheSize, MAX_CACHED_LEN };
