'use strict';
// Separates Umschlag-PDF (Phase 4 druckfertiger PDF-Export). Rendert einen
// einzelnen Bogen: Rueckseite | Buchruecken | Vorderseite, mit Beschnitt,
// Schnitt- + Falzmarken, Klappentext und EAN-13 aus der ISBN. Pure Funktion
// (kein DB-/Routen-Zugriff) — Buffers werden vom Aufrufer geladen.
//
// Geometrie (von links nach rechts, gefaltet liegt die Vorderseite rechts):
//   [Markenrand] | Bleed | Rueckseite(trimW) | Ruecken(spine) | Vorderseite(trimW) | Bleed | [Markenrand]
// Der Markenrand (MARK_SLUG_PT je Seite) existiert nur mit Schnittmarken und
// liegt ausserhalb der BleedBox; ohne Marken ist MediaBox = BleedBox.
// Rueckenbreite = coverSpec.paperBulkMmPer1000 × pageCount / 1000 (mm).
//
// Front-Bild = das hochgeladene Titelbild (cover_image), Rueckseite optional
// als eigenes Bild + Klappentext, Buchruecken optional als eigenes Bild (fuer
// durchgehende Motive). Randabfallende Bilder laufen in den Anschnitt.

const PDFDocument = require('pdfkit');
const sharp = require('sharp');
const { MM_TO_PT, _pageSize } = require('./pdf-render/layout');
const { pushDpiFinding } = require('./pdf-render/image-dpi');
const { _registerFonts, _patchDocTextSanitizer, _patchSoftHyphenStripper } = require('./pdf-render/fonts');
const { _patchBlackToK } = require('./pdf-render/color');
const { drawEan13, measureEan13, isbnToEan13, isbnBarcodeFinding } = require('./pdf-barcode');
const { tServerParams } = require('./i18n-server');

// Kleinste Schrift fuer den Klappentext: darunter wird gekuerzt statt weiter
// verkleinert (8 pt ist die untere Lesegrenze eines Umschlagtexts).
const BLURB_MIN_PT = 8;
const BLURB_STEP_PT = 0.5;
// Abstand Klappentext → weisse Barcode-Flaeche.
const BLURB_BARCODE_GAP_PT = 4 * MM_TO_PT;
// Rueckentitel: Abstand zu Kopf- und Fusskante, kleinste Schrift.
const SPINE_END_MARGIN_PT = 10 * MM_TO_PT;
const SPINE_MIN_PT = 5;
// Schnittmarken sitzen im Markenrand AUSSERHALB des Anschnitts (sonst laegen
// sie ueber dem randabfallenden Bild und wuerden mitgedruckt): Abstand zur
// Bleed-Kante + Markenlaenge. Der Markenrand vergroessert nur die MediaBox.
// Masse geteilt mit dem Innenteil (lib/pdf-render/chrome.js).
const { CROP_MARK_GAP_PT: MARK_GAP_PT, CROP_SLUG_PT: MARK_SLUG_PT } = require('./pdf-render/chrome');
const { throwIfAborted } = require('./abort.js');
const ELLIPSIS = '…';

const _checkAbort = (signal) => throwIfAborted(signal, 'Abgebrochen');

// Klappentext in die Box [width × maxH] einpassen: erst die Schrift
// schrittweise bis BLURB_MIN_PT verkleinern, dann am Wortende kuerzen und «…»
// anhaengen. Gemessen mit pdfkit heightOfString — gesetzt wird mit
// doc.text und denselben Optionen, also bricht die Messung gleich um.
function _fitBlurb(doc, text, { width, maxH, startPt, lineHeight }) {
  const opts = (pt) => ({ width, align: 'left', lineGap: (lineHeight - 1) * pt });
  const fits = (str, pt) => { doc.fontSize(pt); return doc.heightOfString(str, opts(pt)) <= maxH + 0.01; };
  let pt = startPt;
  while (!fits(text, pt) && pt - BLURB_STEP_PT >= BLURB_MIN_PT - 1e-9) pt = Math.round((pt - BLURB_STEP_PT) * 100) / 100;
  if (fits(text, pt)) return { text, pt, opts: opts(pt), truncated: false };
  // Kuerzen: groesste Wortzahl, die samt Ellipse passt (binaere Suche).
  const words = text.split(/(\s+)/);
  let lo = 0, hi = words.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(words.slice(0, mid).join('').trimEnd() + ELLIPSIS, pt)) lo = mid; else hi = mid - 1;
  }
  const cut = lo > 0 ? words.slice(0, lo).join('').trimEnd() + ELLIPSIS : '';
  return { text: cut, pt, opts: opts(pt), truncated: true };
}

// Ruecken-Zeile (gedreht): Titel und optional Autorname auf die Laenge `len`
// einpassen. Schrift erst proportional verkleinern (nicht unter SPINE_MIN_PT),
// dann den Titel mit «…» kuerzen. Liefert Groesse + Texte.
function _fitSpine(doc, { title, author, len, startPt }) {
  const measure = (pt, t) => {
    doc.font('title').fontSize(pt);
    const tw = doc.widthOfString(t);
    let aw = 0;
    if (author) { doc.font('byline').fontSize(pt); aw = doc.widthOfString(author) + 2 * pt; }
    return tw + aw;
  };
  let pt = startPt;
  const w = measure(pt, title);
  if (w > len) pt = Math.max(SPINE_MIN_PT, pt * (len / w));
  let t = title;
  while (t.length > 1 && measure(pt, t + (t === title ? '' : ELLIPSIS)) > len) t = t.slice(0, -1).trimEnd();
  if (t !== title) t += ELLIPSIS;
  return { pt, title: t };
}

function computeSpineMm(coverSpec) {
  const pages = Math.max(0, coverSpec?.pageCount || 0);
  const bulk  = Math.max(0, coverSpec?.paperBulkMmPer1000 || 0);
  return (pages * bulk) / 1000;
}

// Bild deckt die Box [x,y,w,h] vollstaendig (center-crop) via Clip — fuer
// randabfallende Panels, die in den Anschnitt laufen sollen.
async function _placeImageCover(doc, buf, x, y, w, h, onDrawn = null) {
  let meta;
  try { meta = await sharp(buf).metadata(); } catch { return; }
  if (!meta.width || !meta.height) return;
  const ratio = meta.width / meta.height;
  const boxRatio = w / h;
  let drawW, drawH;
  if (ratio > boxRatio) { drawH = h; drawW = h * ratio; }
  else                  { drawW = w; drawH = w / ratio; }
  onDrawn?.(meta.width, drawW);
  const drawX = x + (w - drawW) / 2;
  const drawY = y + (h - drawH) / 2;
  doc.save();
  doc.rect(x, y, w, h).clip();
  doc.image(buf, drawX, drawY, { width: drawW, height: drawH });
  doc.restore();
}

// Schnittmarken an den 4 Trim-Ecken + Falzmarken an Ruecken-Kanten, im
// Markenrand ausserhalb des Bogens (Koordinaten relativ zum Bogen: 0..sheetW;
// der Markenrand liegt bei negativen bzw. > sheetW/sheetH Werten). Jede Marke
// verlaengert die Trim- bzw. Falzlinie, beginnt MARK_GAP_PT hinter der
// Bleed-Kante und laeuft die Markenlaenge nach aussen.
function _drawCoverMarks(doc, { bleedPt, sheetW, sheetH, spineX, frontX }) {
  const L = bleedPt, T = bleedPt, R = sheetW - bleedPt, B = sheetH - bleedPt;
  const near = MARK_GAP_PT, far = MARK_SLUG_PT;
  doc.save();
  doc.lineWidth(0.25).strokeColor('#000000').undash();
  const seg = (x1, y1, x2, y2) => doc.moveTo(x1, y1).lineTo(x2, y2).stroke();
  // Senkrechte Marken (Trim links/rechts + Falzkanten) oben und unten.
  for (const x of [L, R, spineX, frontX]) {
    seg(x, -far, x, -near);
    seg(x, sheetH + near, x, sheetH + far);
  }
  // Waagrechte Marken (Trim oben/unten) links und rechts.
  for (const y of [T, B]) {
    seg(-far, y, -near, y);
    seg(sheetW + near, y, sheetW + far, y);
  }
  doc.restore();
}

/**
 * @param {object} args
 * @param {object} args.book          - Book-Metadata (Domain-Shape)
 * @param {object} args.profile       - Validiertes Profil { config }
 * @param {Buffer|null} args.frontImageBuf - Front-/Titelbild (sharp-prepared)
 * @param {Buffer|null} args.backImageBuf  - Rueckseiten-Bild (optional)
 * @param {Buffer|null} args.spineImageBuf - Buchruecken-Bild (optional)
 * @param {string|null} args.lang     - 'de' | 'en'
 * @param {object} [args.meta]        - Befunde fuer den Job: `blurbShrunkPt`
 *                                      (Klappentext verkleinert auf … pt),
 *                                      `blurbTruncated` (gekuerzt),
 *                                      `isbnInvalid` (Barcode an, ISBN
 *                                      ungueltig/leer → Rohwert, kein Barcode),
 *                                      `dpiWarnings` ({ role, dpi, px } je Bild
 *                                      unter der dpi-Schwelle)
 * @param {AbortSignal} [args.signal] - Abbruch → AbortError
 * @returns {Promise<Buffer>} Umschlag-PDF-Buffer
 */
async function renderCoverBuffer({ book, profile, frontImageBuf, backImageBuf, spineImageBuf, lang, meta, signal }) {
  _checkAbort(signal);
  const config = profile.config;
  const cs = config.coverSpec || {};
  const docLang = (lang === 'en' || lang === 'de') ? lang : 'de';

  const [trimW, trimH] = _pageSize(config.layout);
  const bleedPt = Math.max(0, config.print?.bleedMm || 0) * MM_TO_PT;
  const spinePt = computeSpineMm(cs) * MM_TO_PT;
  const sheetW = bleedPt + trimW + spinePt + trimW + bleedPt;
  const sheetH = bleedPt + trimH + bleedPt;
  // Markenrand nur mit Schnittmarken (und nur mit Beschnitt — ohne Anschnitt
  // gibt es keine randabfallende Flaeche, die Marken bezeichnen koennten).
  const slugPt = (bleedPt > 0 && config.print?.cropMarks) ? MARK_SLUG_PT : 0;
  const mediaW = sheetW + 2 * slugPt;
  const mediaH = sheetH + 2 * slugPt;

  const backX  = bleedPt;                     // Rueckseite (links)
  const spineX = bleedPt + trimW;             // Buchruecken
  const frontX = bleedPt + trimW + spinePt;   // Vorderseite (rechts)
  const trimTop = bleedPt;

  const pdfaConf = String(config.pdfa?.conformance || 'B').toLowerCase();
  // Autor wie im Innenteil: buch-weiter Publikationsname aus config.extras.
  const author = String(config.extras?.authorName || '').trim();
  // Norm-SSoT ist pdfa.standard; das Legacy-Feld enabled leitet sich daraus ab.
  const usePdfa = config.pdfa?.standard === 'pdfa';
  const docOpts = {
    size: [mediaW, mediaH],
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
    autoFirstPage: false,
    bufferPages: true,
    pdfVersion: '1.7',
    // Kein tagged: es gibt keinen Strukturbaum (Invariante lib/pdf-render/CLAUDE.md).
    displayTitle: true,
    lang: docLang,
    info: {
      Title:    tServerParams('pdfExport.cover.docTitle', { title: book.name || '' }, docLang),
      Author:   author,
      Creator:  'schreibwerkstatt',
      Producer: 'pdfkit',
    },
  };
  if (usePdfa) docOpts.subset = `PDF/A-2${pdfaConf}`;
  const doc = new PDFDocument(docOpts);

  await _registerFonts(doc, config.font, { signal });
  if (usePdfa) _patchDocTextSanitizer(doc);
  _patchSoftHyphenStripper(doc);
  // K-only-Schwarz auch auf dem Umschlag (Klappentext, Rückentitel, EAN-Ziffern)
  // — nur ausserhalb von PDF/A (dort sRGB-OutputIntent, kein DeviceCMYK erlaubt).
  if (config.print?.blackTextKOnly && !usePdfa) _patchBlackToK(doc);

  const chunks = [];
  doc.on('data', c => chunks.push(c));
  const done = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc.addPage({ size: [mediaW, mediaH], margins: { top: 0, right: 0, bottom: 0, left: 0 } });
  // Alles Weitere in Bogen-Koordinaten (0,0 = linke obere Bleed-Ecke).
  doc.save();
  doc.translate(slugPt, slugPt);

  // Hintergrundfarbe ueber das ganze Blatt (inkl. Anschnitt).
  const bg = /^#[0-9a-fA-F]{6}$/.test(cs.backgroundColor || '') ? cs.backgroundColor : '#ffffff';
  doc.save(); doc.rect(0, 0, sheetW, sheetH).fill(bg); doc.restore();

  // Vorderseite: Front-Bild fuellt die Vorderseite + laeuft rechts/oben/unten
  // in den Anschnitt. Linke Kante = Ruecken-Falz (kein Bleed).
  const dpiWarnings = [];
  const checkDpi = (role) => (px, widthPt) => pushDpiFinding(dpiWarnings, { role }, px, widthPt, config.print?.dpiWarnThreshold || 0);
  if (frontImageBuf) {
    await _placeImageCover(doc, frontImageBuf, frontX, 0, trimW + bleedPt, sheetH, checkDpi('front'));
  }
  // Rueckseite: Back-Bild fuellt links/oben/unten in den Anschnitt.
  if (backImageBuf) {
    await _placeImageCover(doc, backImageBuf, 0, 0, trimW + bleedPt, sheetH, checkDpi('back'));
  }
  // Buchruecken: eigenes Bild fuellt die Ruecken-Saeule (oben/unten in den
  // Anschnitt). Der Ruecken-Titeltext wird spaeter darueber gezeichnet.
  if (spineImageBuf && spinePt > 0) {
    await _placeImageCover(doc, spineImageBuf, spineX, 0, spinePt, sheetH, checkDpi('spine'));
  }
  if (meta && dpiWarnings.length) meta.dpiWarnings = dpiWarnings;

  const f = config.font;
  const innerMargin = 15 * MM_TO_PT;

  // EAN-13-Flaeche unten rechts auf der Rueckseite. Branchenstandard (BISG):
  // eine weisse Barcode-Flaeche von 2" × 1.2" (50.8 × 30.48 mm) mit 0.25"
  // (6.35 mm) Sicherheitsabstand zu den Trim-Kanten (rechts = Ruecken-Falz
  // spineX, unten = Trim-Unterkante). Die weisse Flaeche sichert Scanbarkeit
  // ueber Bild/Farbe und reserviert Platz fuer ein optionales Preis-Add-on.
  // Schalter ist coverSpec.barcode (vom Impressum-Barcode getrennt; der
  // Validator erbt extras.barcode, solange das Profil ihn nicht setzt).
  const e = config.extras || {};
  const barcodeOn = cs.barcode !== undefined ? !!cs.barcode : !!e.barcode;
  const ean = barcodeOn ? isbnToEan13(e.isbn) : null;
  // Barcode verlangt, ISBN ungueltig/leer: kein Barcode, Befund an den Job.
  const isbnFinding = isbnBarcodeFinding(barcodeOn, e.isbn);
  if (meta && isbnFinding != null) meta.isbnInvalid = isbnFinding;
  const SAFE = 6.35 * MM_TO_PT;
  const fieldW = 50.8 * MM_TO_PT;
  const fieldH = 30.48 * MM_TO_PT;
  const fieldX = spineX - SAFE - fieldW;
  const fieldY = trimTop + trimH - SAFE - fieldH;

  // Klappentext (Rueckseite, oben links im Trim). Quelle ist der buch-weite
  // Klappentext (book_publication.description), vom Export-Job nach
  // config.extras gespiegelt — kein eigenes Profilfeld. Er endet ueber der
  // Barcode-Flaeche bzw. am Innenrand; passt er nicht, wird erst die Schrift
  // verkleinert, dann gekuerzt (meta.blurbShrunkPt / meta.blurbTruncated).
  const blurb = String(config.extras?.description || '').trim();
  if (blurb) {
    const ab = f.authorBio || f.body;
    const startPt = ab.sizePt || 11;
    const top = trimTop + innerMargin;
    const bottom = ean ? fieldY - BLURB_BARCODE_GAP_PT : trimTop + trimH - innerMargin;
    const width = trimW - 2 * innerMargin;
    doc.save();
    doc.font('authorBio').fillColor(ab.color || '#1a1a1a');
    const fit = _fitBlurb(doc, blurb, { width, maxH: Math.max(0, bottom - top), startPt, lineHeight: f.body.lineHeight || 1.45 });
    if (meta && fit.pt < startPt) meta.blurbShrunkPt = fit.pt;
    if (meta && fit.truncated) meta.blurbTruncated = true;
    if (fit.text) {
      doc.fontSize(fit.pt);
      // height deckelt pdfkit zusaetzlich: kein Ueberlauf auf eine zweite Seite.
      doc.text(fit.text, backX + innerMargin, top, { ...fit.opts, height: Math.max(0, bottom - top) + 1 });
    }
    doc.restore();
  }

  if (ean) {
    doc.save();
    doc.rect(fieldX, fieldY, fieldW, fieldH).fill('#ffffff');
    doc.restore();
    const bc = measureEan13({ font: 'imprint' });
    const bcX = fieldX + (fieldW - bc.width) / 2;
    const bcY = fieldY + (fieldH - bc.height) / 2;
    drawEan13(doc, bcX, bcY, ean, { font: 'imprint', color: '#000000' });
  }
  _checkAbort(signal);

  // Buchruecken: Titel gedreht, vertikal + horizontal zentriert. Nur ab ~6 mm
  // Ruecken (sonst unleserlich). Laufrichtung coverSpec.spineDirection:
  // 'top-to-bottom' (Drehung +90°, angloamerikanische Konvention, Default) oder
  // 'bottom-to-top' (−90°, traditionelle deutsche Konvention). Zu langer Text
  // wird auf die Rueckenlaenge eingepasst; optional steht der Autorname am
  // Leseanfang (coverSpec.spineAuthor).
  const spineText = cs.spineText || book.name || '';
  if (spinePt >= 6 * MM_TO_PT && spineText) {
    const startPt = Math.min(f.title.sizePt || 14, Math.max(8, (spinePt / MM_TO_PT) * 0.6));
    const spineAuthor = cs.spineAuthor && author ? author : '';
    const len = Math.max(0, trimH - 2 * SPINE_END_MARGIN_PT);
    const fit = _fitSpine(doc, { title: spineText, author: spineAuthor, len, startPt });
    const cx = spineX + spinePt / 2;
    const cy = trimTop + trimH / 2;
    const x0 = cx - len / 2;
    const y = cy - fit.pt / 2;
    doc.save();
    doc.rotate(cs.spineDirection === 'bottom-to-top' ? -90 : 90, { origin: [cx, cy] });
    let titleX = x0;
    doc.font('title').fontSize(fit.pt);
    const titleW = doc.widthOfString(fit.title);
    if (spineAuthor) {
      doc.font('byline').fontSize(fit.pt).fillColor(f.byline?.color || f.title.color || '#1a1a1a');
      const aw = doc.widthOfString(spineAuthor);
      doc.text(spineAuthor, x0, y, { lineBreak: false });
      titleX = Math.max(x0 + aw + 2 * fit.pt, x0 + (len - titleW) / 2);
    } else {
      titleX = x0 + (len - titleW) / 2;
    }
    doc.font('title').fontSize(fit.pt).fillColor(f.title.color || '#1a1a1a');
    doc.text(fit.title, titleX, y, { lineBreak: false });
    doc.restore();
  }

  // Schnitt-/Falzmarken im Markenrand, dann TrimBox/BleedBox (Seiten-
  // Koordinaten: um den Markenrand versetzt; symmetrisch, darum gleich in
  // PDF-Koordinaten von unten).
  if (slugPt > 0) _drawCoverMarks(doc, { bleedPt, sheetW, sheetH, spineX, frontX });
  doc.restore();
  if (bleedPt > 0) {
    const o = slugPt;
    doc.page.dictionary.data.TrimBox  = [o + bleedPt, o + bleedPt, o + sheetW - bleedPt, o + sheetH - bleedPt];
    doc.page.dictionary.data.BleedBox = [o, o, o + sheetW, o + sheetH];
  }

  doc.flushPages();
  doc.end();
  return done;
}

module.exports = { renderCoverBuffer, computeSpineMm, isbnToEan13 };
