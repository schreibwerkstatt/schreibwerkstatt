'use strict';
// Umschlag, Druckvorstufe und Norm der PDF-Export-Profile: Defaults +
// Validatoren der Bloecke `cover`, `coverSpec`, `print` und `pdfa`.
// Ausgelagert aus lib/pdf-export-defaults.js (600-LOC-Limit); die Facade
// setzt die Defaults in DEFAULT_CONFIG ein und ruft die Validatoren.

const { isObj, num, int, enumOf, bool, hex } = require('../coerce');

const COVER_FIT = ['cover', 'contain'];
const PDFA_CONF = ['B'];
// Druck-/Archiv-Norm: 'pdfa' = PDF/A-2B (Archiv, sRGB, pdfkit-Subset),
// 'pdfx' = PDF/X-3 (Druckvorstufe, RGB + Output-Intent via Ghostscript-Post-Step),
// 'none' = unmarkiertes PDF.
const NORM_STD = ['pdfa', 'pdfx', 'none'];
// Laufrichtung des Rueckentitels. 'top-to-bottom' ist die angloamerikanische
// Konvention (liegt das Buch mit der Vorderseite nach oben, ist der Titel
// lesbar) und bleibt Vorgabe, damit bestehende Umschlaege unveraendert bleiben;
// 'bottom-to-top' ist die traditionelle deutsche/kontinentaleuropaeische
// Konvention.
const SPINE_DIRECTIONS = ['top-to-bottom', 'bottom-to-top'];

// Das Titelbild kommt buch-weit aus book_publication (geteilt mit EPUB) und ist
// ein fertig gestaltetes Cover (Titel im Bild). Darum kein Text-Overlay.
const DEFAULT_COVER = {
  enabled: false,
  fit: 'cover',
};

// Druckvorstufe (klassische Druckerei). bleedMm > 0 vergrössert die Seite um
// 2×Beschnitt; Inhalt bleibt im Endformat (TrimBox), randabfallende Elemente
// (Cover) laufen in den Anschnitt. cropMarks zeichnet Schnittmarken; ohne
// Beschnitt (bleedMm 0) ist der Schalter bedeutungslos und wird auf false
// normalisiert. blackTextKOnly gibt schwarze/graue
// Textfarben als reines DeviceCMYK-K aus (kein 4-farbiges Rich-Black im Druck);
// greift nur ausserhalb von PDF/A (dort sRGB-OutputIntent). dpiWarnThreshold:
// Bilder unter dieser effektiven Auflösung erzeugen einen nicht-fatalen
// Warnhinweis im Job-Result.
// padToEvenPages: hängt am Buchende eine echte Leerseite an, falls die
// Gesamtseitenzahl ungerade ist — Print-Konvention (Druckbogen), von
// Print-on-Demand-Diensten wie Amazon KDP zwingend verlangt. Die Leerseite
// trägt weder Header/Footer noch Seitenzahl. Default an (Buchkonvention).
const DEFAULT_PRINT = {
  bleedMm: 0,
  cropMarks: false,
  blackTextKOnly: false,
  dpiWarnThreshold: 300,
  padToEvenPages: true,
};

// Separates Umschlag-PDF. Nur fuer den Render-Target 'cover' relevant.
// Rueckenbreite = paperBulkMmPer1000 × pageCount / 1000 (mm). Papierdicke ist
// Profil-Sache (papierabhaengig, kein sinnvoller Default); Seitenzahl des
// Innenteils und Rueckentext gehoeren dem Buch (book_publication) — der Job
// spiegelt sie zur Laufzeit nach coverSpec.pageCount/spineText, im Profil
// stehen sie nicht.
// Front-Bild = das hochgeladene Titelbild (cover_image), Rueckseite optional
// als eigenes Bild + Klappentext (extras.description = book_publication) +
// EAN-13 aus extras.isbn. Beschnitt/Schnittmarken erbt der Umschlag aus dem
// print-Block.
//   spineDirection — Laufrichtung des Rueckentitels (SPINE_DIRECTIONS).
//   spineAuthor    — Autorname (extras.authorName) zusaetzlich auf den Ruecken.
//   barcode        — EAN-13 auf der Umschlag-Rueckseite. Getrennt vom
//                    Impressum-Schalter extras.barcode; fehlt der Key (Profil
//                    von vor der Trennung), erbt er dessen Wert.
const DEFAULT_COVER_SPEC = {
  paperBulkMmPer1000: 0,
  spineDirection: 'top-to-bottom',
  spineAuthor: false,
  barcode: true,
  backgroundColor: '#ffffff',
};

// standard ist SSoT (pdfa/pdfx/none); enabled (legacy) leitet sich ab und
// bedeutet "PDF/A-Subset rendern" — nur bei standard='pdfa' true.
const DEFAULT_PDFA = { standard: 'pdfa', enabled: true, conformance: 'B' };

function validateCover(src) {
  const d = DEFAULT_COVER;
  if (!isObj(src)) return { ...d };
  return {
    enabled: bool(src.enabled, d.enabled),
    fit:     enumOf(src.fit, COVER_FIT, d.fit),
  };
}

function validatePrint(src) {
  const d = DEFAULT_PRINT;
  if (!isObj(src)) return { ...d };
  const bleedMm = num(src.bleedMm, 0, 10, d.bleedMm);
  return {
    bleedMm,
    cropMarks:        bleedMm > 0 && bool(src.cropMarks, d.cropMarks),
    blackTextKOnly:   bool(src.blackTextKOnly, d.blackTextKOnly),
    dpiWarnThreshold: int(src.dpiWarnThreshold, 72, 1200, d.dpiWarnThreshold),
    padToEvenPages:   bool(src.padToEvenPages, d.padToEvenPages),
  };
}

/** @param {boolean} imprintBarcode — validierter extras.barcode (Erbwert, wenn
 *  coverSpec.barcode fehlt). */
function validateCoverSpec(src, imprintBarcode = DEFAULT_COVER_SPEC.barcode) {
  const d = { ...DEFAULT_COVER_SPEC, barcode: !!imprintBarcode };
  if (!isObj(src)) return d;
  return {
    paperBulkMmPer1000: num(src.paperBulkMmPer1000, 0, 300, d.paperBulkMmPer1000),
    spineDirection:     enumOf(src.spineDirection, SPINE_DIRECTIONS, d.spineDirection),
    spineAuthor:        bool(src.spineAuthor, d.spineAuthor),
    barcode:            bool(src.barcode, d.barcode),
    backgroundColor:    hex(src.backgroundColor, d.backgroundColor),
  };
}

function validatePdfa(src) {
  const d = DEFAULT_PDFA;
  if (!isObj(src)) return { ...d };
  // standard ist SSoT; Legacy-Profile ohne `standard` leiten ihn aus `enabled` ab.
  const standard = NORM_STD.includes(src.standard)
    ? src.standard
    : (bool(src.enabled, true) ? 'pdfa' : 'none');
  return {
    standard,
    enabled:     standard === 'pdfa',
    conformance: enumOf(src.conformance, PDFA_CONF, d.conformance),
  };
}

module.exports = {
  DEFAULT_COVER, DEFAULT_PRINT, DEFAULT_COVER_SPEC, DEFAULT_PDFA, SPINE_DIRECTIONS,
  validateCover, validatePrint, validateCoverSpec, validatePdfa,
};
