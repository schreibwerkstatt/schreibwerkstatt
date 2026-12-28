// Zeile «… sinngemäss suchen» der Command-Palette: öffnet die Suchkarte im Modus
// «Sinngemäss» mit der getippten Anfrage. Die Palette sucht hier NICHT selbst —
// jede Anfrage kostet Embedding und Reranker (~1 s), das lohnt erst auf Enter/Klick.
//
// Angeboten nur, wo die Bedeutungssuche mehr kann als Volltext und Karten-Fuzzy:
// ab zwei Wörtern oder mit Fragezeichen. Eine Frage stellt die Zeile an den Anfang
// (dort findet der Volltext fast nie etwas), sonst steht sie hinter allen Treffern.

const QUESTION_WORDS = new Set([
  'wer', 'wen', 'wem', 'wessen', 'was', 'wann', 'wo', 'wohin', 'woher', 'wie', 'warum', 'wieso', 'weshalb', 'womit',
  'welche', 'welcher', 'welches', 'welchen', 'welchem',
  'who', 'whom', 'whose', 'what', 'when', 'where', 'how', 'why', 'which',
]);
const QUESTION_MIN_WORDS = 3;

const wordsOf = (q) => String(q || '').split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w));

export function isQuestion(q) {
  const words = wordsOf(q);
  if (words.length < 2) return false;
  return /\?\s*$/.test(q)
    || (words.length >= QUESTION_MIN_WORDS && QUESTION_WORDS.has(words[0].toLowerCase()));
}

/** Sektion mit der einen Zeile, oder null. `q` ohne Präfix. */
export function semanticSection(q, ctx, t) {
  const query = String(q || '').trim();
  if (!ctx?.config?.semanticSearchEnabled || !ctx.selectedBookId) return null;
  if (wordsOf(query).length < 2) return null;
  return {
    key: 'semantic',
    labelKey: 'palette.section.semantic',
    items: [{
      key: 'semantic:query',
      providerKey: 'semantic',
      label: t('palette.semanticRow', { q: query }),
      sub: t('palette.semanticRow.desc'),
      score: 0,
      indices: [],
      available: true,
      run: (r) => r.openSearchWithQuery(query, null, 'semantic'),
    }],
  };
}

/** Sektion an ihren Platz: Frage zuerst, sonst zuletzt. */
export function withSemantic(sections, q, ctx, t) {
  const sec = semanticSection(q, ctx, t);
  if (!sec) return sections;
  return isQuestion(q) ? [sec, ...sections] : [...sections, sec];
}
