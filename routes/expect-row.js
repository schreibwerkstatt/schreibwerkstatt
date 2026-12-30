'use strict';
// Vorbedingung «noch dieselbe Zeile» der Katalog-Schreibrouten (Figuren, Schauplätze).
//
// Nach aussen adressieren sie einen Eintrag über seine Katalog-Kennung (`fig_id`,
// `loc_id`); die vergibt jede Komplettanalyse neu, die Zeilen-ID bleibt. Der Client
// schickt darum die `row_id` mit, die er beim Öffnen sah.

/** Rohwert → Zeilen-ID. null = nicht gesendet, NaN = ungültig. */
function parseRowId(raw) {
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : NaN;
}

/** `expect_id` aus Body oder Query (DELETE/POST ohne Body). null / NaN wie oben. */
function expectedRowId(req) {
  return parseRowId(req.body?.expect_id ?? req.query?.expect_id);
}

module.exports = { parseRowId, expectedRowId };
