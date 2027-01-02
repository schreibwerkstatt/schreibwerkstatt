// ß → ss. Nötig, weil die App auf Schweizer Schreibnorm läuft (siehe baseRules in
// prompt-config.json), importiertes Material aber beide Formen mitbringt: ohne
// Faltung sind „Strasse" und „Straße" zwei Types und jedes Diversitätsmass ist
// nach oben verzerrt. In der Schweizer Norm sind die gefalteten Paare ohnehin
// Homographen (Masse/Maße → Masse). Konsumenten: lib/lexicon/tokenize.js,
// ./lemma.js.
export function foldSharpS(s) {
  return s.replace(/ß/g, 'ss');
}

// Vergleichsschlüssel eines Namens (Figur, Schauplatz, Abschnitt, Person): NFC, kleingeschrieben,
// ß → ss, getrimmt, Leerraum zusammengezogen. Anreden und Titel bleiben stehen —
// «Herr Brunner» und «Frau Brunner» sind zwei Figuren. Gleiche Grundform wie der
// Abgleich der Analyse (lib/name-normalize.js, der zusätzlich Titel abschneidet).
// Jeder Vergleich «gleicher Name?» läuft darüber, auf Server und im Browser
// (Gate: tests/unit/dedup-tripwire.test.mjs).
export function nameKey(s) {
  return foldSharpS(String(s || '').normalize('NFC').toLowerCase()).trim().replace(/\s+/g, ' ');
}
