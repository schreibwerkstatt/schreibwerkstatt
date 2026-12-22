'use strict';
// Bild-Loader fuer PDF-Render. Loest Manuskript-Bilder (/content/page-image/:id)
// aus der DB, data:-URIs und absolute http(s)-URLs auf und normalisiert alle via
// sharp zu einem PDF/A-tauglichen Buffer (sRGB, kein Alpha). imageCache
// verhindert Doppel-Fetch + Doppel-Decode bei mehrfach referenzierten Bildern.
//
// Drei Regeln, die hier gelten und nirgends sonst:
//   • BUCH-SCOPE. Ein /content/page-image/:id gehoert zu genau einem Buch. Die ID
//     steht im Manuskript-HTML und ist damit user-kontrolliert — ohne Abgleich
//     koennte jeder, der eine Seite schreiben darf, die Bilder fremder Buecher
//     per PDF-Export auslesen. Fremdes Bild ⇒ wie fehlend behandeln + Warnung.
//   • DECKEL VOR DEM DECODE. sharp bekommt `limitInputPixels` (Dekompressions-
//     bombe), eine data:-URI wird vor dem base64-Decode an ihrer Laenge gemessen.
//   • ZIELAUFLOESUNG. Mehr als ~300 dpi bezogen auf die groesste druckbare
//     Breite (Satzspiegel) sieht niemand, kostet aber PDF-Groesse und Speicher —
//     darum wird heruntergerechnet, nie hochgerechnet. Strichzeichnungen und
//     Grafiken (PNG/GIF/SVG-Quelle mit wenigen Farben, z. B. Mermaid-Diagramme)
//     bleiben verlustfrei PNG — JPEG verschmiert Kanten und Schrift; Fotos
//     werden JPEG q88.

const sharp = require('sharp');
const logger = require('../../logger');
const { safeFetch } = require('../ssrf-guard');

const PAGE_IMAGE_RE = /^\/content\/page-image\/(\d+)/;

// Absolute Adresse eines eigenen Manuskript-Bilds (`https://<eigene Instanz>/
// content/page-image/N`, z. B. aus einem kopierten Link oder Import) → der
// relative Pfad, damit es wie jedes Manuskript-Bild aus der DB kommt — mit
// derselben Buch-Pruefung. Massgeblich ist `app.public_url` (lib/public-url.js);
// ohne konfigurierte Basis-URL bleibt die Adresse ein Fremd-Link.
function _ownPageImagePath(src) {
  if (!/^https?:\/\//i.test(src || '')) return null;
  let base = '';
  try { base = require('../public-url').publicUrl(); } catch { return null; }
  if (!base) return null;
  try {
    const u = new URL(src);
    const b = new URL(base);
    if (u.origin !== b.origin) return null;
    const basePath = b.pathname.replace(/\/$/, '');
    const path = basePath && u.pathname.startsWith(basePath + '/') ? u.pathname.slice(basePath.length) : u.pathname;
    return PAGE_IMAGE_RE.test(path) ? path : null;
  } catch { return null; }
}

// Grenzen des Remote-Zweigs. Die URL stammt aus dem `src` eines <img> im
// Manuskript-HTML und ist damit vollstaendig user-kontrolliert:
//   • assertPublicUrl pro Hop  → kein Zugriff auf loopback/private/link-local
//   • Timeout                  → ein haengendes Ziel blockiert den Job nicht
//   • Byte-Deckel              → keine Antwort beliebiger Groesse im Heap
const FETCH_TIMEOUT_MS  = 10_000;
const MAX_REMOTE_BYTES  = 20 * 1024 * 1024;
const MAX_REDIRECTS     = 3;
// Decode-Deckel: 50 Megapixel reichen fuer jedes Druckbild (A4 bei 600 dpi
// sind ~35 MP) und halten eine Dekompressionsbombe vom Speicher fern.
const MAX_INPUT_PIXELS  = 50e6;
// data:-URIs: dekodierte Groesse, ab der das Bild verworfen wird.
const MAX_DATA_URI_BYTES = 20 * 1024 * 1024;

// Zielaufloesung und Mindestaufloesung fuer die natuerliche Groesse (siehe
// blocks: ein Bild ohne/mit niedriger dpi-Angabe wird nie groesser gedruckt als
// bei 150 dpi — darunter wird es sichtbar pixelig).
const TARGET_DPI = 300;
const MIN_PRINT_DPI = 150;
const JPEG_QUALITY = 88;
// Entropie (bit/Pixel, sharp stats) unter der ein PNG/GIF-Bild als Grafik gilt.
// Fotos liegen typisch bei 6.5–7.8, Diagramme/Screenshots mit Flaechen unter 5.
const LINE_ART_ENTROPY = 5.5;

const SHARP_OPTS = { limitInputPixels: MAX_INPUT_PIXELS };

/** Raster-Dichte einer SVG: Druckbreite × Zielaufloesung, gedeckelt auf die
 *  Zielmasse (Satzspiegel bei 300 dpi) und den Decode-Deckel. 72 = 1:1. */
function _svgDensity(w72, h72, naturalWidthPt, opts = {}) {
  let scale = (naturalWidthPt / 72 * TARGET_DPI) / w72;
  const maxW = Number.isFinite(opts.maxWidthPx) && opts.maxWidthPx > 0 ? opts.maxWidthPx : Infinity;
  const maxH = Number.isFinite(opts.maxHeightPx) && opts.maxHeightPx > 0 ? opts.maxHeightPx : Infinity;
  scale = Math.min(scale, maxW / w72, maxH / h72, Math.sqrt(MAX_INPUT_PIXELS / (w72 * h72)));
  return Math.max(72, Math.floor(72 * Math.max(1, scale)));
}

/** Normalisieren: drehen, Alpha auf Weiss, sRGB, auf Zielaufloesung begrenzen,
 *  PNG (Grafik) oder JPEG (Foto). Liefert neben dem Buffer die Masse des
 *  ERGEBNISSES (`width`/`height`), die der Quelle (`srcWidth`/`srcHeight`, fuer
 *  die dpi-Warnung) und die natuerliche Druckbreite in pt. */
async function _normalize(input, opts = {}) {
  let sharpOpts = SHARP_OPTS;
  let meta = await sharp(input, sharpOpts).metadata();
  // EXIF-Drehung: bei 5–8 sind Breite/Hoehe vertauscht.
  const swap = (meta.orientation || 1) >= 5;
  const baseWidth = swap ? meta.height : meta.width;
  const baseHeight = swap ? meta.width : meta.height;
  if (!baseWidth || !baseHeight) throw new Error('image without dimensions');
  const declaredDpi = Number.isFinite(meta.density) && meta.density > 0 ? meta.density : 0;
  // Druckgroesse aus der Pixelgroesse der Quelle (bei SVG: 72-dpi-Raster).
  const naturalWidthPt = baseWidth * 72 / Math.max(MIN_PRINT_DPI, declaredDpi);

  const fmt = String(meta.format || '').toLowerCase();
  // Vektorgrafik: mit der Dichte rastern, die die Druckgroesse auf die
  // Zielaufloesung bringt — sonst entstuende sie in ihrer 72-dpi-Pixelgroesse
  // und waere im Druck pixelig.
  if (fmt === 'svg') {
    const density = _svgDensity(baseWidth, baseHeight, naturalWidthPt, opts);
    if (density > 72) {
      sharpOpts = { ...SHARP_OPTS, density };
      meta = await sharp(input, sharpOpts).metadata();
    }
  }
  const srcWidth = fmt === 'svg' ? meta.width : baseWidth;
  const srcHeight = fmt === 'svg' ? meta.height : baseHeight;

  let lossless = false;
  if (fmt === 'png' || fmt === 'gif' || fmt === 'svg') {
    try {
      const st = await sharp(input, sharpOpts).stats();
      lossless = !(Number.isFinite(st.entropy) && st.entropy >= LINE_ART_ENTROPY);
    } catch { lossless = true; }
  }

  let pipe = sharp(input, sharpOpts).rotate();
  const maxW = Number.isFinite(opts.maxWidthPx) && opts.maxWidthPx > 0 ? Math.round(opts.maxWidthPx) : null;
  const maxH = Number.isFinite(opts.maxHeightPx) && opts.maxHeightPx > 0 ? Math.round(opts.maxHeightPx) : null;
  if ((maxW && srcWidth > maxW) || (maxH && srcHeight > maxH)) {
    pipe = pipe.resize({ width: maxW || undefined, height: maxH || undefined, fit: 'inside', withoutEnlargement: true });
  }
  pipe = pipe.flatten({ background: '#ffffff' }).toColorspace('srgb');
  pipe = lossless
    ? pipe.png({ compressionLevel: 9, adaptiveFiltering: true })
    : pipe.jpeg({ quality: JPEG_QUALITY });
  const out = await pipe.withMetadata({ icc: 'srgb' }).toBuffer({ resolveWithObject: true });
  return {
    buffer: out.data,
    width: out.info.width,
    height: out.info.height,
    format: lossless ? 'png' : 'jpeg',
    srcWidth, srcHeight, naturalWidthPt,
  };
}

/**
 * Remote-Bild holen: SSRF-geprueft pro Redirect-Hop, mit Timeout und
 * Byte-Deckel (lib/ssrf-guard.js#safeFetch).
 *
 * Rueckgabe: Buffer, oder null bei nicht-OK-Antwort / Redirect ohne Ziel /
 * Redirect-Kette zu lang. Wirft bei geblocktem Ziel, Timeout und Ueberlaenge.
 */
async function _fetchRemote(src, signal = null) {
  let out;
  try {
    out = await safeFetch(src, {
      signal: signal || undefined,
      timeoutMs: FETCH_TIMEOUT_MS,
      maxBytes: MAX_REMOTE_BYTES,
      maxRedirects: MAX_REDIRECTS,
      tooLargeCode: 'IMAGE_TOO_LARGE',
    });
  } catch (e) {
    if (e.code === 'FETCH_REDIRECT_LIMIT' || e.code === 'FETCH_REDIRECT_INVALID') return null;
    throw e;
  }
  return out.response.ok ? out.buffer : null;
}

/** Dekodierte Groesse einer base64-data:-URI, ohne sie zu dekodieren. */
function _dataUriBytes(src) {
  const comma = src.indexOf(',');
  if (comma < 0) return 0;
  const len = src.length - comma - 1;
  return Math.floor(len * 3 / 4);
}

/**
 * @param {string} src
 * @param {Map}    [imageCache]
 * @param {object} [opts]
 * @param {number} [opts.bookId]      Buch des Exports — Manuskript-Bilder anderer
 *                                    Buecher werden wie fehlende behandelt.
 * @param {number} [opts.maxWidthPx]  Zielbreite (300 dpi auf die Satzspiegelbreite)
 * @param {number} [opts.maxHeightPx] Zielhoehe (300 dpi auf die Satzspiegelhoehe)
 * @param {AbortSignal} [opts.signal] Abbruch: ein laufender Remote-Abruf endet
 *                                    sofort mit AbortError, nichts wird gecacht.
 *
 * Waehrend des Abrufs haelt der Cache dessen Versprechen, danach das Ergebnis
 * (null = fehlt): ein zweiter Aufrufer (Body nach dem Vorabruf, keep.js vor
 * block-image.js) wartet auf denselben Abruf statt ihn zu wiederholen.
 */
async function _fetchImage(src, imageCache, opts = {}) {
  if (imageCache?.has(src)) return imageCache.get(src);
  const p = _loadImage(src, opts);
  imageCache?.set(src, p);
  try {
    const v = await p;
    if (imageCache?.get(src) === p) imageCache.set(src, v);
    return v;
  } catch (e) {
    // Nur ein Abbruch wirft — dann bleibt der Eintrag nicht als «fehlt» stehen.
    if (imageCache?.get(src) === p) imageCache.delete(src);
    throw e;
  }
}

function _abortError(signal) {
  const r = signal?.reason;
  if (r && r.name === 'AbortError') return r;
  const e = new Error('PDF render aborted');
  e.name = 'AbortError';
  return e;
}

async function _loadImage(src, opts) {
  if (opts.signal?.aborted) throw _abortError(opts.signal);

  // Manuskript-Bild aus der lokalen DB (kein HTTP-Roundtrip, kein Token noetig).
  const m = PAGE_IMAGE_RE.exec(_ownPageImagePath(src) || src || '');
  if (m) {
    try {
      const { getPageImage } = require('../../db/page-images');
      const row = getPageImage(parseInt(m[1], 10));
      if (!row || !row.image) return null;
      const bookId = Number(opts.bookId);
      if (!Number.isInteger(bookId) || bookId <= 0 || Number(row.book_id) !== bookId) {
        logger.warn(`pdf-render: page-image ${m[1]} gehoert nicht zum exportierten Buch (book=${opts.bookId ?? '-'}) — uebersprungen`);
        return null;
      }
      return await _normalize(row.image, opts);
    } catch (e) {
      logger.warn(`pdf-render: page-image lookup failed for ${src} (${e.message})`);
      return null;
    }
  }

  // data:-URI (Diagramme, Fassungs-Export mit eingebetteten Snapshot-Bildern).
  // Gecacht wie jedes andere Bild: der Map-Schluessel ist eine Referenz auf den
  // ohnehin vorhandenen String, keine Kopie.
  if (/^data:image\//i.test(src)) {
    if (_dataUriBytes(src) > MAX_DATA_URI_BYTES) {
      logger.warn(`pdf-render: data-URI zu gross (>${MAX_DATA_URI_BYTES} Bytes) — uebersprungen`);
      return null;
    }
    try {
      const buf = Buffer.from(src.slice(src.indexOf(',') + 1), 'base64');
      return await _normalize(buf, opts);
    } catch (e) {
      logger.warn(`pdf-render: data-URI decode failed (${e.message})`);
      return null;
    }
  }

  if (!/^https?:\/\//i.test(src)) return null;
  try {
    const buf = await _fetchRemote(src, opts.signal);
    if (!buf) return null;
    return await _normalize(buf, opts);
  } catch (e) {
    if (opts.signal?.aborted) throw _abortError(opts.signal);
    // SSRF_BLOCKED_HOST / SSRF_DNS_FAILED landen hier wie jeder Netzfehler:
    // ein unerreichbares Bild darf den Export nicht abbrechen. `e.code` mitloggen,
    // sonst ist ein geblockter Host nicht von einem echten Ausfall zu trennen.
    const code = e.code ? ` [${e.code}]` : '';
    logger.warn(`pdf-render: image fetch failed for ${src}${code} (${e.message})`);
    return null;
  }
}

// ── Vorabruf ────────────────────────────────────────────────────────────────
// Vor dem Satz werden alle Remote- und Manuskript-Bilder des Buchs in den Cache
// geholt — mit begrenzter Parallelitaet, in Dokumentreihenfolge. Der Body
// wartet dann nur noch auf das jeweilige Bild statt jedes nacheinander zu
// holen. data:-URIs bleiben dem Body (lokal, und ein aus dem HTML geschnittener
// Schluessel waere eine Kopie des oft grossen Strings).
const PREFETCH_CONCURRENCY = 4;
const IMG_SRC_RE = /<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const _decodeAttr = (v) => v
  .replace(/&quot;/g, '"').replace(/&#0*39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** `src` aller Bilder der Bloecke, die einen Abruf brauchen (http(s), eigene
 *  Manuskript-Bilder), ohne Dubletten. */
function collectImageSrcs(blocks) {
  const seen = new Set();
  for (const b of blocks || []) {
    for (const it of b.items || []) {
      if (typeof it.html !== 'string' || !it.html.includes('<img')) continue;
      for (const m of it.html.matchAll(IMG_SRC_RE)) {
        const src = _decodeAttr(m[1] ?? m[2] ?? '').trim();
        if (/^https?:\/\//i.test(src) || PAGE_IMAGE_RE.test(src)) seen.add(src);
      }
    }
  }
  return [...seen];
}

/**
 * Startet den Vorabruf (ohne darauf zu warten). `signal` ist das eigene Signal
 * des Vorabrufs — der Aufrufer reicht es in `imageOpts.signal` an den Body
 * weiter; es folgt dem Abbruch des Exports und wird mit `stop()` gesetzt,
 * sobald der Body fertig oder gescheitert ist (kein Abruf laeuft ins Leere).
 * `done` erfuellt sich, wenn alle Arbeiter fertig sind (wirft nie).
 */
function startImagePrefetch(blocks, imageCache, imageOpts = {}, outerSignal = null, concurrency = PREFETCH_CONCURRENCY) {
  const ctl = new AbortController();
  const onAbort = () => ctl.abort(outerSignal.reason);
  if (outerSignal?.aborted) ctl.abort(outerSignal.reason);
  else outerSignal?.addEventListener('abort', onAbort, { once: true });
  const opts = { ...imageOpts, signal: ctl.signal };
  const queue = collectImageSrcs(blocks);
  let next = 0;
  const worker = async () => {
    while (next < queue.length && !ctl.signal.aborted) {
      const src = queue[next++];
      await _fetchImage(src, imageCache, opts).catch(() => {});
    }
  };
  const done = Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker)).then(() => {});
  const stop = () => {
    outerSignal?.removeEventListener('abort', onAbort);
    if (!ctl.signal.aborted) ctl.abort();
  };
  return { signal: ctl.signal, done, stop, count: queue.length };
}

module.exports = {
  startImagePrefetch, collectImageSrcs,
  _fetchImage, _normalize, _ownPageImagePath, MAX_REMOTE_BYTES, FETCH_TIMEOUT_MS, MAX_REDIRECTS,
  MAX_INPUT_PIXELS, MAX_DATA_URI_BYTES, TARGET_DPI, MIN_PRINT_DPI,
};
