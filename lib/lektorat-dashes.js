'use strict';
// Befunde, die nur einen Bindestrich durch den Gedankenstrich ersetzen, entfallen:
// die Übernahme setzt diese Striche im ganzen Abschnitt selbst (normalizeTypoInHtml
// in public/js/editor/shared/quote-normalize/api.js), ebenso der Knopf im Notebook.
// **Why:** auf Prod kamen in 78 Läufen 223 solche Befunde, 215 wurden übernommen —
// Klickarbeit ohne Entscheidung, und trotzdem unvollständig (3 von 10 Stellen).
// Verworfen wird nur, was dieselbe Regel beim Übernehmen auch umsetzt; Zweifelsfälle
// («Olten - Aarau») und US-Englisch («word—word», ändert die Textlänge) meldet das
// Lektorat weiter.

const { esmSync } = require('./esm-bridge');

const { resolveDashStyle, detectDashStyle, applyDashes } = esmSync('public/js/shared/dash-rule.js');

/** @returns { fehler, dropped } */
function dropDashFindings(fehler, { text, language, region }) {
  if (!Array.isArray(fehler)) return { fehler, dropped: 0 };
  const style = detectDashStyle(text, resolveDashStyle(language, region));
  const kept = fehler.filter(f => {
    const o = f?.original;
    if (!o || !f.korrektur || o === f.korrektur) return true;
    return applyDashes(o, style, { sameLength: true }) !== f.korrektur;
  });
  return { fehler: kept, dropped: fehler.length - kept.length };
}

module.exports = { dropDashFindings };
