'use strict';
// Satzspiegel-Mindestmass + Ueberschriften-Kette der PDF-Export-Profile.
//
// Beides sind Querbeziehungen zwischen Feldern, die einzeln korrekt geclampt
// sein koennen und zusammen trotzdem kein brauchbares Layout ergeben: vier
// Raender à 80 mm auf einem A6-Blatt lassen eine negative Satzbreite uebrig,
// und ein h3 groesser als h2 dreht die Gliederung um. Der Validator laeuft
// darum nach dem Feld-Clamping noch einmal ueber diese Beziehungen.
//
// Frontend-Pendant (Warnung VOR dem Speichern, gleiche Masse):
// public/js/cards/pdf-export-geometry.js — Drift-Test in
// tests/unit/pdf-export-defaults.test.js.

// Endformate in mm (Breite, Hoehe). Gleiche Werte wie lib/pdf-render/layout.js
// (dort in pt).
const PAGE_DIMS_MM = {
  A4:     [210, 297],
  A5:     [148, 210],
  A6:     [105, 148],
  Letter: [215.9, 279.4],
};

// Kleinster Satzspiegel, den der Renderer noch sinnvoll fuellen kann: 30 mm
// sind gut ein Dutzend Zeichen in 10 pt, 40 mm eine Handvoll Zeilen.
const MIN_TEXT_WIDTH_MM  = 30;
const MIN_TEXT_HEIGHT_MM = 40;
const MARGIN_MIN_MM = 5;
// Zweispaltensatz: jede Spalte mindestens so breit. Der Spaltenabstand gehoert
// nicht zur Spalte — ohne diese Grenze liesse ein 30-mm-Satzspiegel mit 30 mm
// Abstand zwei Spalten der Breite 0 uebrig.
const MIN_COLUMN_WIDTH_MM = 25;

function pageDimsMm(layout) {
  if (layout?.pageSize === 'custom') return [Number(layout.customWidthMm) || 0, Number(layout.customHeightMm) || 0];
  return PAGE_DIMS_MM[layout?.pageSize] || PAGE_DIMS_MM.A4;
}

/** Netto-Satzspiegel (mm) nach Raendern und Body-Inset. */
function textBlockMm(layout) {
  const [w, h] = pageDimsMm(layout);
  const m = layout.marginsMm || {};
  const i = layout.bodyInsetMm || {};
  return {
    width:  w - (m.left || 0) - (m.right || 0) - (i.left || 0) - (i.right || 0),
    height: h - (m.top || 0) - (m.bottom || 0) - (i.top || 0) - (i.bottom || 0),
  };
}

// Eine Achse (horizontal oder vertikal) proportional einkuerzen, bis
// `available` reicht. Raender behalten ihr Minimum von 5 mm; was danach noch
// fehlt, geben die Body-Insets her (Minimum 0).
function _fitAxis(margins, insets, keys, available) {
  const total = keys.reduce((s, k) => s + margins[k] + insets[k], 0);
  if (total <= available + 1e-9) return;
  const f = Math.max(0, available) / total;
  for (const k of keys) {
    margins[k] = Math.max(MARGIN_MIN_MM, margins[k] * f);
    insets[k] = insets[k] * f;
  }
  let over = keys.reduce((s, k) => s + margins[k] + insets[k], 0) - available;
  if (over <= 1e-9) return;
  const insetSum = keys.reduce((s, k) => s + insets[k], 0);
  if (insetSum > 0) {
    const g = Math.max(0, insetSum - over) / insetSum;
    for (const k of keys) insets[k] = insets[k] * g;
  }
  // Zweiter Durchgang: hat das 5-mm-Minimum einen Rand wieder angehoben (A6,
  // links 5 / rechts 80), fehlt der Rest noch. Ihn geben die Raender her, die
  // ueber dem Minimum liegen — anteilig zu ihrem Spielraum.
  over = keys.reduce((s, k) => s + margins[k] + insets[k], 0) - available;
  if (over <= 1e-9) return;
  const room = keys.reduce((s, k) => s + Math.max(0, margins[k] - MARGIN_MIN_MM), 0);
  if (room <= 0) return;
  const h = Math.min(1, over / room);
  for (const k of keys) margins[k] -= Math.max(0, margins[k] - MARGIN_MIN_MM) * h;
}

const _r2 = (n) => Math.round(n * 100) / 100;

/** Raender + Insets so kuerzen, dass der Satzspiegel das Mindestmass haelt.
 *  Mutiert und liefert `layout` (bereits feld-validiert). */
function enforceMinTextBlock(layout) {
  const [w, h] = pageDimsMm(layout);
  const m = { ...layout.marginsMm };
  const i = { ...layout.bodyInsetMm };
  _fitAxis(m, i, ['left', 'right'], w - MIN_TEXT_WIDTH_MM);
  _fitAxis(m, i, ['top', 'bottom'], h - MIN_TEXT_HEIGHT_MM);
  if (Number(layout.columns) === 2) {
    // Erst den Spaltenabstand kuerzen, dann die Raender.
    const width = w - m.left - m.right - i.left - i.right;
    const gap = Math.max(0, Number(layout.columnGapMm) || 0);
    if ((width - gap) / 2 < MIN_COLUMN_WIDTH_MM - 1e-9) {
      const newGap = Math.max(0, width - 2 * MIN_COLUMN_WIDTH_MM);
      if (newGap !== gap) layout.columnGapMm = _r2(newGap);
      _fitAxis(m, i, ['left', 'right'], w - 2 * MIN_COLUMN_WIDTH_MM - newGap);
    }
  }
  for (const k of ['top', 'right', 'bottom', 'left']) {
    if (m[k] !== layout.marginsMm[k]) layout.marginsMm[k] = _r2(m[k]);
    if (i[k] !== layout.bodyInsetMm[k]) layout.bodyInsetMm[k] = _r2(i[k]);
  }
  return layout;
}

const HEADING_LEVELS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
// Feldgrenzen [min, max] je Ebene in pt — eine Quelle fuer den Validator
// (lib/pdf-export-defaults.js) und die Kette. Das Formular
// (public/partials/pdf-export-font.html) nennt dieselben Zahlen, Drift-Test in
// tests/unit/pdf-export-defaults.test.js. Die Maxima steigen nach oben an,
// darum bleibt die Kette auch mit Deckel je Ebene absteigend.
const HEADING_SIZE_RANGE = {
  h1: [10, 60], h2: [9, 48], h3: [8, 36], h4: [7, 30], h5: [7, 28], h6: [7, 26],
};

/** Ueberschriften-Kette absteigend halten: h1 ≥ h2 ≥ … ≥ h6 ≥ body. Von unten
 *  nach oben angehoben — wer den Fliesstext groesser stellt, will ihn nicht
 *  zurueckgestutzt sehen, sondern die Ueberschriften mitwachsen lassen.
 *  Keine Ebene waechst ueber ihr Feld-Maximum (HEADING_SIZE_RANGE): sonst
 *  zeigte das Formular einen Wert, den es selbst nicht annimmt, und der
 *  naechste Speichervorgang aenderte ihn erneut. Ein Fliesstext ueber 26 pt
 *  laesst h6 darum unter dem Fliesstext — die Karte warnt davor.
 *  Mutiert und liefert `sizes`. */
function enforceHeadingChain(sizes, bodySizePt) {
  // `want` traegt die ungedeckelte Untergrenze weiter: eine gedeckelte h6
  // soll h5 nicht auf 26 pt festhalten, wenn h5 bis 28 pt darf.
  let want = Number(bodySizePt) || 0;
  for (let idx = HEADING_LEVELS.length - 1; idx >= 0; idx--) {
    const k = HEADING_LEVELS[idx];
    const max = HEADING_SIZE_RANGE[k][1];
    if (sizes[k] < want) sizes[k] = Math.min(max, want);
    want = Math.max(want, sizes[k]);
  }
  return sizes;
}

module.exports = {
  PAGE_DIMS_MM, MIN_TEXT_WIDTH_MM, MIN_TEXT_HEIGHT_MM, MIN_COLUMN_WIDTH_MM, HEADING_LEVELS, HEADING_SIZE_RANGE,
  pageDimsMm, textBlockMm, enforceMinTextBlock, enforceHeadingChain,
};
