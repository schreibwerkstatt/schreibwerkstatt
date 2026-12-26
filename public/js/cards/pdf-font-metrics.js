// Schriftmasse der PDF-Whitelist (lib/font-fetch.js#FONT_LIST) in em.
//
// `line` = natürliche Zeilenhöhe (Oberlänge − Unterlänge + Lücke laut Schrift),
// `char` = mittlere Zeichenbreite in deutschem Fliesstext samt Leerzeichen.
// Gemessen am Regular-Schnitt mit pdfkit (`currentLineHeight(true)`,
// `widthOfString`).
//
// Warum es die Tabelle braucht: `lineHeight` im Profil ist KEIN Vielfaches des
// Schriftgrads. Der Layouter (lib/pdf-render/justify.js) setzt den Zeilenvorschub
// auf natürliche Zeilenhöhe + (lineHeight − 1) × Grad. Dieselbe Zahl ergibt darum
// je nach Schrift einen anderen Durchschuss: 1.4 sind bei Crimson Pro 151 % des
// Schriftgrads, bei Spectral 192 %.
//
// Reine Daten + pure Funktionen (kein Alpine-/`this`-Bezug).

export const FONT_METRICS = {
  'EB Garamond':        { line: 1.305, char: 0.399 },
  'Lora':               { line: 1.280, char: 0.491 },
  'Crimson Pro':        { line: 1.111, char: 0.420 },
  'Source Serif 4':     { line: 1.371, char: 0.500 },
  'Merriweather':       { line: 1.257, char: 0.506 },
  'Playfair Display':   { line: 1.333, char: 0.474 },
  'PT Serif':           { line: 1.325, char: 0.466 },
  'Cormorant Garamond': { line: 1.211, char: 0.409 },
  'Libre Baskerville':  { line: 1.240, char: 0.538 },
  'Bitter':             { line: 1.200, char: 0.486 },
  'Spectral':           { line: 1.522, char: 0.465 },
  'Inter':              { line: 1.210, char: 0.501 },
  'Source Sans 3':      { line: 1.424, char: 0.437 },
  'Roboto':             { line: 1.172, char: 0.467 },
  'Open Sans':          { line: 1.362, char: 0.494 },
  'Lato':               { line: 1.200, char: 0.453 },
  'Nunito':             { line: 1.364, char: 0.476 },
  'Work Sans':          { line: 1.173, char: 0.522 },
  'Noto Sans':          { line: 1.362, char: 0.499 },
  'Noto Serif':         { line: 1.362, char: 0.504 },
  'Cormorant':          { line: 1.211, char: 0.408 },
  'Cinzel':             { line: 1.348, char: 0.571 },
  'Great Vibes':        { line: 1.252, char: 0.314 },
  'JetBrains Mono':     { line: 1.320, char: 0.600 },
};
const FALLBACK = { line: 1.3, char: 0.48 };

export function fontMetrics(family) {
  return FONT_METRICS[family] || FALLBACK;
}

/** Tatsächlicher Durchschuss (Zeilenvorschub ÷ Schriftgrad) eines Profilwerts. */
export function leadingEm(family, lineHeight) {
  return fontMetrics(family).line + (Number(lineHeight) || 1) - 1;
}

/** Profilwert `lineHeight`, der bei dieser Schrift den Durchschuss `leading`
 *  ergibt (auf 0.01 gerundet, nie unter der Untergrenze 0.8 des Validators). */
export function lineHeightFor(family, leading) {
  return Math.max(0.8, Math.round((leading - fontMetrics(family).line + 1) * 100) / 100);
}
