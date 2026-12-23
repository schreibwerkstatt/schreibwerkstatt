// Genitiv und Wortformen fuer den Abgleich gegen Benutzer-Woerterbuch und
// Namen — EINE Regel fuer LanguageTool-Filter (lib/languagetool-filter.js),
// KI-Lektorat (routes/jobs/lektorat-dictionary.js), Wortschatz-Analyse
// (lib/lexicon/names.js), Wiederholungs-Metrik der Stil-Heatmap
// (lib/page-style-index.js#styleIndexContext) und Live-Stilmarkierungen
// (./style-analysis.js#nameStopwords). lib/dictionary-forms.js laedt diese
// Datei per require().
//
// Genitiv nur fuer Nomen: ein Woerterbuch-Eintrag gilt als Nomen, wenn er
// grossgeschrieben gespeichert ist (im Deutschen tragen Nomen und Namen die
// Grossschreibung). «Riggenbach» deckt damit «Riggenbachs», «Säliwald» auch
// «Säliwaldes», «Niklaus» auch «Niklaus'». Kleingeschriebene Eintraege
// (Adjektive, Verben) gelten nur exakt — sonst ginge «schnachtes» als richtig
// durch. Ohne Wortarten-Tagger ist die Grossschreibung das einzige Signal.

const MIN_STEM = 2;

/** Einheitliche Zeichenfolge: «ä» als ein Zeichen (NFC), Rand ohne Leerraum.
 *  Ein Eintrag aus einem nativen Client oder eingefuegtem Text kann zerlegt
 *  (NFD) ankommen und traefe den Text sonst nie. */
export function normWord(raw) {
  return String(raw ?? '').normalize('NFC').trim();
}

/** Moegliche Grundformen eines (lower-cased) Genitivs: -s, -es, ' / ’ nach s/x/z/ß. */
export function genitiveStems(lower) {
  const out = [];
  if (/['’]$/u.test(lower)) {
    const s = lower.slice(0, -1);
    if (/[sxzß]$/u.test(s)) out.push(s);
  } else if (lower.endsWith('s')) {
    out.push(lower.slice(0, -1));
    if (lower.endsWith('es')) out.push(lower.slice(0, -2));
  }
  return out.filter(s => s.length >= MIN_STEM);
}

/**
 * Woerterbuch-Eintraege (Original-Schreibweise) → Abgleich-Struktur.
 * @param {Iterable<string>} entries
 * @returns {{ words: Set<string>, nouns: Set<string> }} beide lower-cased
 */
export function buildDictionary(entries) {
  const words = new Set();
  const nouns = new Set();
  for (const raw of entries || []) {
    const w = normWord(raw);
    if (!w) continue;
    const lower = w.toLowerCase();
    words.add(lower);
    if (/^\p{Lu}/u.test(w)) nouns.add(lower);
  }
  return { words, nouns };
}

/** Steht das Wort (beliebige Schreibung) im Woerterbuch — exakt oder als Genitiv eines Nomens? */
export function dictionaryHas(dict, word) {
  if (!dict || !word) return false;
  const lower = normWord(word).toLowerCase();
  if (dict.words.has(lower)) return true;
  if (!dict.nouns.size) return false;
  return genitiveStems(lower).some(s => dict.nouns.has(s));
}

/** Regex-Quelle fuer die optionalen Genitiv-Endungen hinter einem Nomen. */
export function genitiveSuffixSource(lower) {
  return /[sxzß]$/u.test(lower) ? "(?:es|s|['’])?" : '(?:es|s)?';
}

/** Genitivformen eines (lower-cased) Nomens — jede davon fuehrt ueber
 *  genitiveStems zurueck auf `lower`: «stefan» → stefans, stefanes; «glas» →
 *  glases, glas' (kein «glass»: auf s/x/z/ß kein blosses -s). Fuer Konsumenten,
 *  die eine Wortmenge brauchen statt eines Nachschlags (Stoppwort-Mengen). */
export function genitiveForms(lower) {
  return /[sxzß]$/u.test(lower) ? [lower + 'es', lower + "'"] : [lower + 's', lower + 'es'];
}

/** Formen eines Namens-Tokens fuer Stoppwort-Mengen: Genitiv wie oben plus der
 *  englische Genitiv («anna's») — Tokenizer und Stil-Schluessel halten ihn als
 *  EIN Token. Nur fuer Namen: LanguageTool und Lektorat pruefen Woerterbuch-
 *  Eintraege weiter ohne «'s». */
export function nameForms(lower) {
  return [...genitiveForms(lower), lower + "'s"];
}

/** Mögliche Grundformen eines (lower-cased) Namens im Genitiv — die Umkehrung
 *  von nameForms: genitiveStems plus englisch «anna's» → anna. */
export function nameStems(lower) {
  const w = lower.replace(/’/g, "'");
  const out = genitiveStems(w);
  if (w.endsWith("'s") && w.length - 2 >= MIN_STEM) out.push(w.slice(0, -2));
  return out;
}

/** Neue Menge: Namens-Tokens plus nameForms je Token. */
export function withNameForms(tokens) {
  const out = new Set();
  for (const t of tokens || []) {
    out.add(t);
    for (const f of nameForms(t)) out.add(f);
  }
  return out;
}
