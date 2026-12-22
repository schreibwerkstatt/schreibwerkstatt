'use strict';
// Manuskript-Bilder fuer den Word-Export vorab aufloesen. Ausgelagert aus
// lib/export-builders/docx.js (LOC-Obergrenze).
//
// Sammelt alle /content/page-image/:id und data:image/… aus dem Bundle-HTML und
// laedt die Bytes in eine Map, skaliert in den Satzspiegel (Breite UND Hoehe).
// Muss vor dem synchronen HTML-Walk laufen — der Builder liest dort nur die Map.
//
// Word kennt im ImageRun nur Rasterformate, und das Etikett (`png`/`jpg`) muss zu
// den Bytes passen, sonst zeigt Word ein kaputtes Bild. Alles ausser PNG/JPEG
// (WebP, GIF, SVG aus importiertem HTML) wird darum ueber sharp nach PNG gewandelt.

const { contentWidthTwip, contentHeightTwip } = require('../docx-export-defaults');

const TWIP_PER_PX = 15; // 96 dpi
const SRC_RE = /<img\b[^>]*\bsrc\s*=\s*"([^"]+)"/gi;

function _collectSrcs(bundle) {
  const srcs = new Set();
  for (const g of bundle.groups || []) {
    for (const x of g.pages || []) {
      const html = x.pd?.html || '';
      SRC_RE.lastIndex = 0;
      let m;
      while ((m = SRC_RE.exec(html))) {
        const s = m[1];
        if (/^\/content\/page-image\/\d+/.test(s) || /^data:image\//i.test(s)) srcs.add(s);
      }
    }
  }
  return srcs;
}

// Bytes + MIME einer src. Seitenbilder nur aus dem eigenen Buch
// (db/page-images#getBookPageImage prueft die Buch-ID).
function _load(s, bookId) {
  const pm = /^\/content\/page-image\/(\d+)/.exec(s);
  if (pm) {
    const { getBookPageImage } = require('../../db/page-images');
    const row = getBookPageImage(parseInt(pm[1], 10), bookId);
    if (!row || !row.image) return null;
    return { buf: row.image, mime: row.mime, iw: row.width, ih: row.height };
  }
  const comma = s.indexOf(',');
  const semi = s.indexOf(';');
  const mime = s.slice(5, semi === -1 || semi > comma ? comma : semi).toLowerCase();
  return { buf: Buffer.from(s.slice(comma + 1), 'base64'), mime };
}

/** Breite/Hoehe in Pixeln, eingepasst in maxW × maxH (Seitenverhaeltnis bleibt). */
function fitBox(iw, ih, maxW, maxH) {
  const w0 = iw || maxW;
  const h0 = ih || w0;
  const scale = Math.min(1, maxW / w0, maxH / h0);
  return { width: Math.max(1, Math.round(w0 * scale)), height: Math.max(1, Math.round(h0 * scale)) };
}

async function resolvePageImages(bundle, cfg, bookId) {
  const map = new Map(); // src-String → { data, type, width, height }
  const srcs = _collectSrcs(bundle);
  if (!srcs.size) return map;
  const maxW = Math.max(64, Math.floor(contentWidthTwip(cfg) / TWIP_PER_PX));
  const maxH = Math.max(64, Math.floor(contentHeightTwip(cfg) / TWIP_PER_PX));
  const sharp = require('sharp');
  for (const s of srcs) {
    try {
      const src = _load(s, bookId);
      if (!src) continue;
      let { buf, mime, iw, ih } = src;
      let type = mime === 'image/png' ? 'png' : (mime === 'image/jpeg' || mime === 'image/jpg') ? 'jpg' : null;
      if (!type) {
        buf = await sharp(buf).png().toBuffer();
        type = 'png';
        iw = ih = null;
      }
      if (!iw || !ih) { const meta = await sharp(buf).metadata(); iw = meta.width; ih = meta.height; }
      map.set(s, { data: buf, type, ...fitBox(iw, ih, maxW, maxH) });
    } catch { /* Bild non-fatal ueberspringen */ }
  }
  return map;
}

// Ausrichtung je Darstellung (html-walker#_figureLayout). Word kennt fuer ein
// Inline-Bild keinen Umfluss: links/rechts rueckt den Absatz nur an den Rand.
const _ALIGN = { left: 'LEFT', right: 'RIGHT', center: 'CENTER' };

/** Absatz mit dem Manuskript-Bild eines `image`-Blocks, oder null (Bild nicht
 *  aufgeloest: fremde/unlesbare src). Bytes/Masse kommen aus `ctx.pageImages`
 *  (resolvePageImages, vor dem synchronen Walk), keyed nach src-String. Eine
 *  verkleinerte Abbildung (`widthFrac`) nimmt ihren Anteil der Satzbreite. */
function imageParagraph(block, ctx, cfg) {
  const img = ctx.pageImages ? ctx.pageImages.get(block.src) : null;
  if (!img) return null;
  const { Paragraph, ImageRun, AlignmentType } = require('docx');
  let { width, height } = img;
  const frac = Number.isFinite(block.widthFrac) && block.widthFrac > 0 ? Math.min(1, block.widthFrac) : 1;
  if (frac < 1) {
    const maxW = Math.max(16, Math.floor(contentWidthTwip(cfg) / TWIP_PER_PX * frac));
    if (width > maxW) { height = Math.max(1, Math.round(height * maxW / width)); width = maxW; }
  }
  return new Paragraph({
    alignment: AlignmentType[_ALIGN[block.align] || 'CENTER'],
    spacing: { before: 120, after: 120 },
    pageBreakBefore: ctx.brk.take() || undefined,
    children: [new ImageRun({ type: img.type, data: img.data, transformation: { width, height } })],
  });
}

module.exports = { resolvePageImages, fitBox, imageParagraph };
