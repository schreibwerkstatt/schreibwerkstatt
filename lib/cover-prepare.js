'use strict';
// Konvertiert Upload-Buffer in PDF/A-2B-taugliches JPEG:
//  - sRGB-Farbraum (CMYK / RGB-mit-Profil → sRGB; ICC im Output)
//  - kein Alpha-Channel (Transparenz auf Weiß flatten)
//  - max. 2400 px Längsseite, Druckcover (`preparePrintCover`) 3600 px
//  - JPEG-Qualität 88
//
// Wirft bei korrupten Eingaben oder unsupported Formaten. Magic-Bytes-Check
// vor sharp, damit nicht beliebige BLOBs an libvips wandern.

const sharp = require('sharp');

const MAX_INPUT_BYTES   = 20 * 1024 * 1024;
const MAX_OUTPUT_PIXELS = 2400;
// Umschlagbilder stehen randabfallend: A4 plus Beschnitt (303 mm) braucht bei
// 300 dpi 3579 px.
const PRINT_OUTPUT_PIXELS = 3600;
// Deckel auf die DEKODIERTE Pixelzahl (Breite × Höhe). Die Byte-Grenze oben
// reicht nicht: ein paar KB PNG koennen sich zu Gigapixeln aufblasen
// (Dekompressionsbombe) und libvips den Speicher fluten. 50 MP deckt jedes
// reale Cover-/Fotomotiv (auch 8K-Kamerabilder) ab.
const MAX_INPUT_PIXELS  = 50_000_000;
const JPEG_QUALITY      = 88;

const MAGIC = [
  { bytes: [0xFF, 0xD8, 0xFF],                          mime: 'image/jpeg' },
  { bytes: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], mime: 'image/png' },
  { bytes: [0x52, 0x49, 0x46, 0x46],                    mime: 'image/webp' }, // RIFF header
];

// sharp-Instanz mit Pixel-Deckel; Metadaten werden vor jeder Verarbeitung
// explizit geprueft, damit der Aufrufer einen sauberen Fehlercode bekommt
// statt der libvips-Meldung.
async function _openChecked(input) {
  const img = sharp(input, { failOn: 'error', limitInputPixels: MAX_INPUT_PIXELS });
  let meta;
  try {
    meta = await img.metadata();
  } catch (e) {
    if (/pixel limit/i.test(e.message)) throw _coverError('cover-too-many-pixels');
    throw e;
  }
  if (!meta.width || !meta.height) throw new Error('cover-no-dimensions');
  if (meta.width * meta.height > MAX_INPUT_PIXELS) throw _coverError('cover-too-many-pixels');
  return { img, meta };
}

function _coverError(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}

function detectMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  for (const m of MAGIC) {
    if (m.bytes.every((b, i) => buf[i] === b)) {
      // WebP zusätzlich auf "WEBP" an Offset 8 prüfen
      if (m.mime === 'image/webp' && buf.slice(8, 12).toString('ascii') !== 'WEBP') continue;
      return m.mime;
    }
  }
  return null;
}

/**
 * @param {Buffer} input  Upload-Buffer
 * @returns {Promise<{ buffer: Buffer, mime: 'image/jpeg', width: number, height: number }>}
 */
async function prepareCover(input, { maxPixels = MAX_OUTPUT_PIXELS } = {}) {
  if (!Buffer.isBuffer(input)) throw new Error('cover-not-buffer');
  if (input.length === 0) throw new Error('cover-empty');
  if (input.length > MAX_INPUT_BYTES) throw new Error('cover-too-large');

  const mime = detectMime(input);
  if (!mime) throw new Error('cover-unsupported-format');

  const { img, meta } = await _openChecked(input);

  const longest = Math.max(meta.width, meta.height);
  const pipeline = img
    .rotate()                      // EXIF-Rotation anwenden
    .flatten({ background: '#ffffff' })  // Alpha auf weiß flatten
    .toColorspace('srgb');

  if (longest > maxPixels) {
    pipeline.resize({
      // Beide Achsen deckeln: `meta` traegt die Masse VOR der EXIF-Drehung.
      width: maxPixels,
      height: maxPixels,
      fit: 'inside',
      withoutEnlargement: true,
    });
  }

  const out = await pipeline
    .jpeg({ quality: JPEG_QUALITY, chromaSubsampling: '4:2:0', mozjpeg: false })
    .withMetadata({ icc: 'srgb' })
    .toBuffer({ resolveWithObject: true });

  return {
    buffer: out.data,
    mime: 'image/jpeg',
    width: out.info.width,
    height: out.info.height,
  };
}

/** Wie prepareCover, mit der Auflösung für den gedruckten Umschlag. */
function preparePrintCover(input) { return prepareCover(input, { maxPixels: PRINT_OUTPUT_PIXELS }); }

// Buch-Hochformat-Ratio (Höhe/Breite). 1:1.6 ist der E-Book-Cover-Standard
// (z.B. 1600×2560) — Reader-Regale rendern Cover in diesem Verhältnis, ein
// quadratisches/Querformat-Bild wirkt dort klein und letterboxed.
const COVER_PORTRAIT_RATIO = 1.6;
const COVER_MAX_HEIGHT      = 2560;

/**
 * Wie prepareCover, aber zusätzlich mittiger Crop auf Buch-Hochformat
 * (~1:1.6) ohne Upscaling — fürs EPUB-Cover, damit der Reader-Regal-Thumbnail
 * ein echtes Buch füllt statt quadratisch zu schrumpfen.
 * @param {Buffer} input  Upload-Buffer (book_publication.cover_image)
 * @returns {Promise<{ buffer: Buffer, mime: 'image/jpeg', width: number, height: number }>}
 */
async function prepareCoverPortrait(input) {
  if (!Buffer.isBuffer(input)) throw new Error('cover-not-buffer');
  if (input.length === 0) throw new Error('cover-empty');
  if (input.length > MAX_INPUT_BYTES) throw new Error('cover-too-large');

  const mime = detectMime(input);
  if (!mime) throw new Error('cover-unsupported-format');

  const { img, meta } = await _openChecked(input);

  // EXIF-Orientierung kann Breite/Höhe vertauschen — rotate() korrigiert das,
  // die Crop-Box rechnen wir auf den orientierten Maßen.
  const swap = meta.orientation && meta.orientation >= 5;
  const srcW = swap ? meta.height : meta.width;
  const srcH = swap ? meta.width  : meta.height;

  // Crop-Box innerhalb der Quelle, die exakt das Hochformat-Verhältnis trifft —
  // nur die zu lange Achse wird beschnitten, nie hochskaliert.
  let cw = srcW, ch = srcH;
  if (ch / cw < COVER_PORTRAIT_RATIO) cw = Math.round(ch / COVER_PORTRAIT_RATIO);
  else if (ch / cw > COVER_PORTRAIT_RATIO) ch = Math.round(cw * COVER_PORTRAIT_RATIO);

  // Längsseite deckeln (Datei-Größe), Verhältnis bleibt erhalten.
  let ow = cw, oh = ch;
  if (oh > COVER_MAX_HEIGHT) { ow = Math.round(ow * COVER_MAX_HEIGHT / oh); oh = COVER_MAX_HEIGHT; }

  const out = await img
    .rotate()
    .resize(ow, oh, { fit: 'cover', position: 'centre', withoutEnlargement: false })
    .flatten({ background: '#ffffff' })
    .toColorspace('srgb')
    .jpeg({ quality: JPEG_QUALITY, chromaSubsampling: '4:2:0', mozjpeg: false })
    .withMetadata({ icc: 'srgb' })
    .toBuffer({ resolveWithObject: true });

  return {
    buffer: out.data,
    mime: 'image/jpeg',
    width: out.info.width,
    height: out.info.height,
  };
}

module.exports = { prepareCover, preparePrintCover, prepareCoverPortrait, detectMime, MAX_INPUT_BYTES, MAX_INPUT_PIXELS };
