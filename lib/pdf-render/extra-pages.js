'use strict';
// Seiten ausserhalb des Body-Flusses, die als Leerseiten zählen: Impressum
// (vorne oder hinten), "Über den Autor" und die Auffüllseite auf gerade
// Gesamtseitenzahl. Alle bekommen weder Kopf-/Fusszeile noch Seitenzahl und
// gehen darum — JEDE ihrer Seiten, auch wenn ein langer Text überläuft — in
// `blankPageIdxs`. Gesetzt werden sie, solange der Geometrie-Hook hängt: sonst
// fehlen ihnen gespiegelte Ränder und TrimBox/BleedBox.

const { _currentPageIdx, _nextPageIdx } = require('./layout');
const { _renderAuthorPage, _renderImprintPage, _imprintHasContent } = require('./pages');

// Rendert über `render` und markiert jede dabei entstandene Seite als leer.
async function _asBlankPages(doc, blankPageIdxs, render) {
  const from = _nextPageIdx(doc);
  const rendered = await render();
  if (!rendered) return false;
  for (let i = from; i <= _currentPageIdx(doc); i++) blankPageIdxs.add(i);
  return true;
}

/** Impressum als Leerseite(n), optional auf Verso (Titelseiten-Rückseite bzw. Buchende). */
async function renderImprintPages(doc, { config, geo, blankPageIdxs }) {
  if (!_imprintHasContent(config)) return false;
  if (config.extras.imprintOnVerso) geo.padToSide(false); // Impressum links (Verso)
  return _asBlankPages(doc, blankPageIdxs, () => _renderImprintPage(doc, config));
}

/** Backmatter: "Über den Autor" (optional), Impressum hinten (imprintPosition
 *  'back'), dann Auffüllen auf gerade Gesamtseitenzahl (Druckbogen; von Print-
 *  on-Demand-Diensten wie KDP verlangt). Das Auffüllen muss NACH allen
 *  Backmatter-Seiten und VOR dem Nummerierungs-Pass laufen. */
async function renderBackMatter(doc, { config, lang, authorImageBuf, geo, blankPageIdxs, backMatterAllowed, frontMatterAllowed, imprintPos }) {
  if (backMatterAllowed) {
    await _asBlankPages(doc, blankPageIdxs, () => _renderAuthorPage(doc, config, lang, authorImageBuf));
    if (imprintPos === 'back') await renderImprintPages(doc, { config, geo, blankPageIdxs });
  }
  // Gerade wird der INNENTEIL (ohne Cover-Seite) — das zählt die Druckerei.
  if (frontMatterAllowed && config.print?.padToEvenPages && geo.interiorPageCount() % 2 === 1) {
    doc.addPage();
    blankPageIdxs.add(_currentPageIdx(doc));
  }
}

module.exports = { renderImprintPages, renderBackMatter };
