// Bucheditor: Aktivierung eines Abschnitts abwarten.
//
// Inaktive Abschnitte tragen `tabindex=0` (Tastatur-Navigation). Ein Klick
// fokussiert den Block darum sofort — BEVOR `activateBlock` in seinem
// `$nextTick` Undo-Historie (`_historyOnActivate`) und Caret (`_placeCaret`)
// setzt. «Block ist activeElement» ist deshalb kein Bereitschaftssignal: auf
// einem langsamen Runner liefen Tasten vor dem nextTick ins Leere bzw. an die
// Klickstelle. Alpines nextTick-Queue läuft in Reihenfolge ab — ein hier
// angehängter Callback kommt sicher nach dem der Aktivierung.
async function settleActivation(page) {
  await page.evaluate(() => new Promise((resolve) => window.Alpine.nextTick(resolve)));
}

module.exports = { settleActivation };
