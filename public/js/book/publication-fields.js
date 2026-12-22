// Felder von book_publication, die nur die PDF-Export-Karte schreibt
// (Umschlag-Reiter) bzw. der PDF-Export-Job nach einem Ganzbuch-Innenteil
// (interior_page_count). Andere Formulare, die die volle geladene Meta
// zurückschreiben (Publikation-Reiter, EPUB-Karte), lassen sie weg — der
// Server behält bei fehlenden Keys den gespeicherten Stand (Teil-PUT). Sonst
// setzte ein Formular, das vor dem Export geladen wurde, die vom Job gezählte
// Seitenzahl zurück.
export const PDF_COVER_PUB_FIELDS = ['interior_page_count', 'spine_text'];

/** Kopie der Meta ohne die Felder der PDF-Export-Karte. */
export function withoutPdfCoverFields(meta) {
  const out = { ...(meta || {}) };
  for (const k of PDF_COVER_PUB_FIELDS) delete out[k];
  return out;
}
