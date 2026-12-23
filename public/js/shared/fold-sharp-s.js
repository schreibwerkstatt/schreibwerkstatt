// ß → ss. Nötig, weil die App auf Schweizer Schreibnorm läuft (siehe baseRules in
// prompt-config.json), importiertes Material aber beide Formen mitbringt: ohne
// Faltung sind „Strasse" und „Straße" zwei Types und jedes Diversitätsmass ist
// nach oben verzerrt. In der Schweizer Norm sind die gefalteten Paare ohnehin
// Homographen (Masse/Maße → Masse). Konsumenten: lib/lexicon/tokenize.js,
// ./lemma.js.
export function foldSharpS(s) {
  return s.replace(/ß/g, 'ss');
}
