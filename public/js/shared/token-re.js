// Wortgrenze der Stil-Metriken und des Wortschatzes — das eine Original für
// Browser und Server. lib/lexicon/tokenize.js (Wortschatz) und
// public/js/shared/sentence-split.js (Stil-Metriken, Live-Stilmarkierungen im
// Notebook-Editor) lesen dieselbe Regel.
//
// Ein Token: Buchstabenfolge, optional mit inneren Apostroph-Gruppen, damit
// Kontraktionen ein Token bleiben („geht's" → ein Type, nicht „geht" + „s").
// \p{L} statt [A-Za-zÄÖÜäöüß], damit Akzentbuchstaben aus Zitaten/Namen (café,
// Œuvre, Łódź) nicht mitten im Wort abschneiden.
//
// \p{M} gehört mit in die Klasse: ein Kombinationsakzent, für den es keine
// vorkomponierte Form gibt, bleibt auch nach NFC ein eigenes Zeichen — ohne \p{M}
// endete das Wort an ihm und der Akzent ginge verloren.
export const TOKEN_RE = /\p{L}[\p{L}\p{M}]*(?:['’ʼ]\p{L}[\p{L}\p{M}]*)*/gu;

// Apostroph-Varianten (typografisch ’, Modifier ʼ) auf den ASCII-Apostroph
// falten: „geht's" und „geht’s" sind ein Wort — Vergleichsform für Wortschatz
// (lib/lexicon/tokenize.js) und Stil-Metriken (./sentence-split.js#styleWordKey).
const _TYPO_APOSTROPHE_RE = /[’ʼ]/g;
export function foldApostrophes(s) {
  return String(s).replace(_TYPO_APOSTROPHE_RE, "'");
}
