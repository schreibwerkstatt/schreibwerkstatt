'use strict';
// Effektive Druckauflösung eines Bilds (Quell-Pixelbreite / Druckbreite,
// pt = 1/72 Zoll) als Befund für `meta.dpiWarnings`, wenn sie unter der Schwelle
// des Profils liegt. `ident` benennt das Bild: `{ src }` im Text, `{ role }`
// (front/back/spine) am Umschlag und beim Innen-Cover.
function pushDpiFinding(list, ident, px, widthPt, threshold) {
  if (!list || !(threshold > 0) || !(widthPt > 0) || !(px > 0)) return;
  const dpi = px * 72 / widthPt;
  if (dpi < threshold) list.push({ ...ident, dpi: Math.round(dpi), px });
}

module.exports = { pushDpiFinding };
