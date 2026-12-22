// Vergleichsschlüssel für Freitext: klein, Leerraum zu einem Leerzeichen, getrimmt.
// Für Abgleiche «gleicher Titel/Name?» zwischen KI-Antwort und Katalog — keine
// Unicode-Faltung, keine Anführungszeichen-Angleichung (dafür text-match.js).
// Pure, ohne DOM — der Server lädt es über lib/esm-bridge.js#textKeyUtil.
//
// Konsumenten: lib/welt-summary.js, routes/jobs/motif-consistency.js,
// routes/jobs/plot/beat-refs.js, routes/jobs/source-detect.js, routes/jobs/source-pdf-draft.js.

export function textKey(s) {
  return String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}
