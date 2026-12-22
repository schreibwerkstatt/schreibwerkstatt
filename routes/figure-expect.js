'use strict';
// Vorbedingung «noch dieselbe Figur» für die Schreibrouten der Figurenkarte
// (PATCH Steckbrief, Schulweg, Berufsweg/Hobbys).
//
// Nach aussen adressieren diese Routen eine Figur über ihre Katalog-Kennung
// `fig_id`. Die vergibt jede Komplettanalyse neu (db/figures/save.js, Identitäts-
// Abgleich); die Zeile `figures.id` bleibt. Ein Formular, das vor dem Lauf geöffnet
// wurde, schickt danach eine fig_id, die jetzt eine ANDERE Figur bezeichnen kann.
// Darum sendet der Client die Zeilen-ID, die er beim Öffnen sah (`row_id` aus
// GET /figures/:book_id), als `expect_id` mit — im JSON-Body oder als Query-
// Parameter (DELETE/POST ohne Body). Zeigt die fig_id inzwischen auf eine andere
// Zeile: 409 FIGURE_CHANGED, nichts geschrieben. Ohne `expect_id` gilt die
// fig_id wie bisher (additiv, ältere Clients).

/** `expect_id` aus Body oder Query. null = nicht gesendet, NaN = ungültig. */
function expectedFigureRowId(req) {
  const raw = req.body?.expect_id ?? req.query?.expect_id;
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : NaN;
}

/** Prüft die Vorbedingung gegen die aufgelöste Figurenzeile `rowId` (figures.id).
 *  Antwortet selbst (400 bzw. 409) und liefert false; true = weiter. */
function checkExpectedFigure(req, res, rowId) {
  const expect = expectedFigureRowId(req);
  if (expect === null) return true;
  if (Number.isNaN(expect)) {
    res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'expect_id' } });
    return false;
  }
  if (expect !== Number(rowId)) {
    res.status(409).json({ error_code: 'FIGURE_CHANGED' });
    return false;
  }
  return true;
}

module.exports = { expectedFigureRowId, checkExpectedFigure };
