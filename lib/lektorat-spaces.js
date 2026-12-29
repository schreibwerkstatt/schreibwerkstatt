'use strict';
// Befunde, die nur ein doppeltes Leerzeichen entfernen, entfallen: die Übernahme
// fasst es im ganzen Abschnitt selbst zusammen (normalizeTypoInHtml in
// public/js/editor/shared/quote-normalize/api.js), ebenso der Knopf im Notebook.
// **Why:** der Ersetzungs-Kern sucht mit zusammengefasstem Leerraum — Original und
// Korrektur sind für ihn gleich, der Befund ist nicht übernehmbar. Auf Prod
// (Läufe seit 2026-10-01) waren 10 von 12 solchen Befunden angehakt, 1 übernommen.

const { esmSync } = require('./esm-bridge');

const { collapseSpaces } = esmSync('public/js/shared/space-rule.js');

const _plain = (s) => s.replace(/ /g, ' ');

/** @returns { fehler, dropped } */
function dropSpaceFindings(fehler) {
  if (!Array.isArray(fehler)) return { fehler, dropped: 0 };
  const kept = fehler.filter(f => {
    if (!f?.original || !f.korrektur) return true;
    const enger = collapseSpaces(f.original, { plain: true });
    return enger === f.original || _plain(enger) !== _plain(f.korrektur);
  });
  return { fehler: kept, dropped: fehler.length - kept.length };
}

module.exports = { dropSpaceFindings };
