'use strict';
// Tokenisierung für die Wortschatz-Analyse. Pure, ohne DB/Netz — SSoT für die
// Frage „was ist ein Token" in allen lexikalischen Massen (measures.js, ngrams.js,
// keyness.js).
//
// Bewusst NICHT deckungsgleich mit `page_stats.words`: dort zählt jede whitespace-
// getrennte Einheit (Zahlen, Kapitelnummern, Einzelbuchstaben-Reste), hier zählen
// nur Wörter. `tokens` liegt darum systematisch unter `words` — das ist Absicht und
// kein Drift. Zahlen sind kein Wortschatz, und ein Einzelbuchstabe (aus „geht's")
// bläht die Type-Zahl auf, ohne ein Wort zu sein.

// Ein Token: Buchstabenfolge mit inneren Apostroph-Gruppen. Die Regel steht
// einmal in public/js/shared/token-re.js (auch Stil-Metriken und Live-
// Stilmarkierungen im Browser).
const { TOKEN_RE } = require('../../public/js/shared/token-re.js');

// Wort-Token der Wortschatz-Analyse: wie TOKEN_RE, zusätzlich mit inneren
// Bindestrichen („E-Mail", „Max-Planck-Institut", „Anna-Lena" sind EIN Wort).
// Ohne sie zerfiel das Kompositum in seine Glieder, und das einbuchstabige
// Vorderglied fiel ganz weg („E-Mail" → „mail"). Auf Prod sind das im grössten
// Buch rund 10 000 Vorkommen. Ein Ergänzungsstrich („Ein- und Ausgang") hat kein
// Folgezeichen und bleibt ein Wortende; der Gedankenstrich (–, —) trennt immer.
// TOKEN_RE bleibt ohne Bindestrich: public/js/shared/sentence-split.js zählt damit Wörter für
// die Satzlänge, und dort ist „Max-Planck-Institut" weiterhin drei.
const WORD_RE = /\p{L}[\p{L}\p{M}]*(?:(?:['’ʼ]|[-\u2010\u2011])\p{L}[\p{L}\p{M}]*)*/gu;
const HYPHEN_RE = /[\u2010\u2011]/g;

// Kein Fliesstext: Web-Adressen, E-Mail-Adressen, Dateinamen, Auszeichnung, die
// als Text im Abschnitt steht (maskiertes HTML aus Blog-/Tagebuch-Importen), und
// Anhangsmarken importierter Chat-Verläufe.
// Sie werden vor dem Match durch ein Leerzeichen ersetzt. Ohne das standen auf
// Prod „http" (3019×), „href" (2626×), „https" und „html" unter den
// Lieblingswörtern eines Tagebuchs, „jpg" (3277×) unter den Token.
// Domains nur mit bekannter Endung, damit ein fehlendes Leerzeichen nach dem
// Punkt („ging.Dann") kein Wort verschluckt.
const NON_PROSE_RE = new RegExp([
  // Nur echte HTML-Tags — ein „<grins>" im Chat-Stil ist Text.
  String.raw`<\/?(?:a|abbr|b|blockquote|br|center|code|div|em|embed|font|h[1-6]|hr|i|iframe|img|li|object|ol|p|param|pre|s|script|small|span|strike|strong|style|sub|sup|table|tbody|td|th|thead|tr|u|ul)(?![\p{L}\p{N}])[^<>]*>`,
  // Anhangsmarken aus Chat-Exporten (WhatsApp): „<Anhang: …-PHOTO-….jpg>".
  String.raw`<(?:Anhang|attached|Medien ausgeschlossen|Media omitted)[^<>]*>`,
  String.raw`(?:https?:\/\/|www\.)[^\s<>"]+`,
  String.raw`[^\s<>"@]+@[^\s<>"@]+\.\p{L}{2,}`,
  String.raw`[^\s<>"]+\.(?:jpe?g|png|gif|webp|svg|heic|pdf|docx?|xlsx?|pptx?|html?|php|zip|mp[34])(?![\p{L}\p{N}])`,
  String.raw`(?<![\p{L}\p{N}.-])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:ch|de|at|li|com|org|net|io|eu|info|fr|it|uk|us|app|dev)(?![\p{L}\p{N}])`,
].join('|'), 'giu');

// Unsichtbare Zeichen, die MITTEN im Wort stehen dürfen, ohne es zu teilen:
// weiches Trennzeichen (U+00AD, auch aus `&shy;`), Zero-Width Space/Non-Joiner/
// Joiner, Word Joiner, BOM. Sie kommen aus Importen (Silbentrennung aus Word/
// WordPress) und sind im gerenderten Text unsichtbar — ohne Entfernen wäre
// „Silben\u00ADtrennung" zwei Token.
const INVISIBLE_RE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;

// Apostroph-Varianten (typografisch, Modifier) auf den ASCII-Apostroph falten.
// Dieselbe Begründung wie ß→ss: „geht's" und „geht’s" sind ein Wort.
const APOSTROPHE_RE = /[’ʼ]/g;

// Einzelbuchstaben werden verworfen: im Deutschen gibt es praktisch kein
// einbuchstabiges Wort, in der Praxis sind es Reste aus Abkürzungen und
// Auszeichnungs-Artefakten.
const MIN_TOKEN_LEN = 2;

// Ausnahme davon: echte einbuchstabige Wörter der Buchsprache. Im Englischen sind
// „I" und „a" unter den häufigsten Wörtern überhaupt — ohne sie fehlt einer
// Ich-Erzählung ihr häufigstes Wort, die lexikalische Dichte steigt (zwei
// Funktionswörter weniger im Nenner), das Kapitel-Delta verliert seine stärksten
// Merkmale und „I don't want to" wird zu „don't want to". Schlüssel wie
// function-words.js#normalizeLanguage; unbekannte Sprache = keine Ausnahme.
const SINGLE_LETTER_WORDS = {
  de: new Set(),
  en: new Set(['i', 'a']),
};
const _NO_SINGLE = new Set();
function _singleLetterWords(language) {
  return SINGLE_LETTER_WORDS[language] || _NO_SINGLE;
}

// Segmentgrenzen für n-Gramme: satzfinale Zeichen und Zeilenumbrüche (die der
// Aufrufer aus den Blockgrenzen des HTML setzt). Eigene Implementierung statt
// `_sentenceRanges` aus lib/page-index.js — die liefert Zeichen-Ranges für die
// Beispielsatz-Suche und verwirft unpunktierte Enden; hier darf kein Token
// verloren gehen, und gebraucht werden die Token-Gruppen, nicht die Offsets.
// Punkt und Auslassung beenden den Satz NICHT, wenn Leerraum und ein Kleinbuch-
// stabe folgen: das ist ein Abkürzungspunkt („ca. drei", „Dr. med.", „usw. und")
// oder eine Auslassung mitten im Satz („und dann … ging er"). Vor einem
// Grossbuchstaben bleibt es Satzende — ein Nomen nach „z. B." wird dann
// getrennt, eine Wendung über einen echten Satzwechsel aber nie gebildet. Der
// Lookbehind verhindert, dass „..." vor Kleinschreibung auf „.." zurückweicht und
// doch trennt.
const SEGMENT_SPLIT_RE = /(?<![.…])[.…]+(?![.…]|\s+\p{Ll})|[!?]+[.!?…]*|\n+/u;
// Ziffern zwischen zwei Token: die Zahl ist kein Token, ihre Lücke trennt die
// Wendung („um 8 Uhr" ist nicht „um Uhr").
const DIGIT_RE = /\p{N}/u;

// ß → ss. Nötig, weil die App auf Schweizer Schreibnorm läuft (siehe baseRules in
// prompt-config.json), importiertes Material aber beide Formen mitbringt: ohne
// Faltung sind „Strasse" und „Straße" zwei Types und jedes Diversitätsmass ist
// nach oben verzerrt. In der Schweizer Norm sind die gefalteten Paare ohnehin
// Homographen (Masse/Maße → Masse).
function foldSharpS(s) {
  return s.replace(/ß/g, 'ss');
}

// Ein Roh-Treffer → Vergleichsform: NFC-normalisiert (Kombinations-Akzente aus
// Importen zusammenziehen), lowercased, ß gefaltet.
function normalizeToken(raw) {
  return foldSharpS(String(raw).normalize('NFC').toLowerCase()).replace(APOSTROPHE_RE, "'").replace(HYPHEN_RE, '-');
}

// Schreibweise eines Treffers, wie sie im Text steht (Gross/Klein erhalten), aber
// mit derselben Faltung wie der Schlüssel — Anzeigeform, nie Vergleichsform.
function surfaceForm(raw) {
  return foldSharpS(String(raw).normalize('NFC')).replace(APOSTROPHE_RE, "'").replace(HYPHEN_RE, '-');
}

// Rohtext vor dem Match: NFC ZUERST, sonst sieht der Regex zerlegte Akzente
// (e + U+0301) statt „é", und unsichtbare Zeichen raus, damit sie kein Wort
// zerreissen.
function prepareText(text) {
  return String(text == null ? '' : text).normalize('NFC').replace(INVISIBLE_RE, '')
    .replace(NON_PROSE_RE, ' ');
}

// Flache Token-Sequenz in Leserichtung. Die Reihenfolge ist für MATTR/MTLD/Heaps
// bedeutungstragend — nie sortieren, nie deduplizieren.
// `language`: Buchsprache ('de' | 'en'); bestimmt nur, welche Einbuchstaben-Wörter
// bleiben (SINGLE_LETTER_WORDS). Ohne Angabe: keine.
function tokenize(text, language) {
  const out = [];
  _scan(prepareText(text), language, (t) => { out.push(t); });
  return out;
}

// Ein vorbereiteter Text → Token. `onToken(t, raw, sentenceInternal)`:
//   t                Vergleichsform (normalizeToken)
//   raw              der Treffer, wie er im Text steht
//   sentenceInternal true, wenn die Gross-/Kleinschreibung des Treffers etwas über
//                    das Wort sagt: nicht das erste Wort des Textes und nicht
//                    direkt nach einem öffnenden Anführungszeichen, einer Klammer,
//                    einem Doppelpunkt oder Gedankenstrich (dort wird gross
//                    geschrieben, weil ein Satz beginnt). Der Aufrufer übergibt
//                    einen Satz bzw. Block, dessen erstes Wort ist also Satzanfang.
const _OPENER_RE = /[„“"»«‚‘‹›(\[:–—]/u;
// `onGap()` (optional): zwischen dem vorigen und diesem Token fehlt etwas, das im
// Text steht — ein verworfener Treffer (Einzelbuchstabe: „Plan B ist") oder eine
// Zahl („um 8 Uhr"). Die Token-Folge bleibt davon unberührt; nur die Segmente der
// Wendungen trennen dort.
function _scan(src, language, onToken, onGap) {
  const single = _singleLetterWords(language);
  WORD_RE.lastIndex = 0;
  let m;
  let prevEnd = -1;
  let dropped = false;
  while ((m = WORD_RE.exec(src)) !== null) {
    const raw = m[0];
    const t = normalizeToken(raw);
    if (t.length < MIN_TOKEN_LEN && !single.has(t)) { dropped = true; continue; }
    const gap = prevEnd >= 0 ? src.slice(prevEnd, m.index) : '';
    if (onGap && prevEnd >= 0 && (dropped || DIGIT_RE.test(gap))) onGap();
    dropped = false;
    const internal = prevEnd >= 0 && !_OPENER_RE.test(gap);
    prevEnd = m.index + raw.length;
    onToken(t, raw, internal);
  }
}

// Token-Sequenz, gruppiert nach Segment (Satz bzw. Block). Nur für n-Gramme:
// Phrasen dürfen keine Satzgrenze überspannen, sonst entstehen Geister-Wendungen
// („…die Tür. Er stand…" → „tür er stand"). Ebenso wenig eine Lücke, in der ein
// verworfener Einzelbuchstabe oder eine Zahl steht (`_scan`, onGap). Leere
// Segmente fallen weg; aneinandergehängt ergeben die Segmente die Token-Folge.
function tokenizeSegments(text, language, onSurface) {
  const out = [];
  for (const part of prepareText(text).split(SEGMENT_SPLIT_RE)) {
    let toks = [];
    _scan(part, language, (t, raw, internal) => {
      toks.push(t);
      if (onSurface) onSurface(t, raw, internal);
    }, () => {
      if (toks.length) out.push(toks);
      toks = [];
    });
    if (toks.length) out.push(toks);
  }
  return out;
}

// Anzeigeform je Vergleichsform. Die Token sind kleingeschrieben (ein Wort am
// Satzanfang ist dasselbe Wort wie mitten im Satz); gezeigt wird aber, wie das
// Wort im Text steht: „Haus", „E-Mail", „Liebe", englisch „I". Gezählt werden nur
// Vorkommen MITTEN im Satz — am Satzanfang sagt die Grossschreibung nichts.
// Gewinnt die häufigste Schreibweise; schlägt sie die kleingeschriebene nicht,
// bleibt das Wort klein. ALLCAPS („NEIN") zählt nicht mit, es ist Betonung.
// Die Vergleichsform bleibt der Schlüssel aller Masse und Tabellen — die
// Anzeigeform ändert keine Zahl. Ein Wort, das gross und klein vorkommt
// („Liebe"/„liebe", „Blog"/„blog"), bleibt EIN Type: auf Prod hätte die Trennung
// die Wortformen eines Buchs um bis zu 12 % erhöht, überwiegend durch
// Substantivierungen und uneinheitliche Schreibung, nicht durch echte Homographen.
function makeSurfaceCounter() {
  const variants = new Map(); // t -> Map(surface -> count), nur Schreibweisen ≠ t
  const lower = new Map();    // t -> Anzahl kleingeschriebener Vorkommen im Satz
  const ALLCAPS_RE = /^[\p{Lu}\p{M}'-]+$/u;
  // Rückgabe von `add`: Schreibweisen-Code des Vorkommens — 0 = sagt nichts
  // (Satzanfang, ALLCAPS), 1 = klein, 2 = gross. Die Grundformen brauchen ihn je
  // Vorkommen („Sucht" vs. „sucht"), `hint` gilt für die übrigen.
  return {
    add(t, raw, internal) {
      if (!internal) return 0;
      const s = surfaceForm(raw);
      if (s === t) { lower.set(t, (lower.get(t) || 0) + 1); return 1; }
      if (s.length > 1 && ALLCAPS_RE.test(s)) return 0;
      let v = variants.get(t);
      if (!v) { v = new Map(); variants.set(t, v); }
      v.set(s, (v.get(s) || 0) + 1);
      return 2;
    },
    // Schreibweise im Buch, wenn das Vorkommen selbst nichts sagt: 'cap' / 'lower'
    // nach der Mehrheit mitten im Satz, null bei Gleichstand oder ohne Beleg.
    hint(t) {
      let c = 0;
      for (const n of (variants.get(t) || new Map()).values()) c += n;
      const l = lower.get(t) || 0;
      if (c > l) return 'cap';
      if (l > c) return 'lower';
      return null;
    },
    display(t) {
      const v = variants.get(t);
      if (!v) return t;
      let best = null;
      let bestN = 0;
      for (const [s, n] of v) if (n > bestN || (n === bestN && s < best)) { best = s; bestN = n; }
      return bestN > (lower.get(t) || 0) ? best : t;
    },
  };
}

// Häufigkeitstabelle einer Token-Sequenz.
function frequencies(tokens) {
  const f = new Map();
  for (const t of tokens || []) f.set(t, (f.get(t) || 0) + 1);
  return f;
}

module.exports = {
  TOKEN_RE, WORD_RE, NON_PROSE_RE, MIN_TOKEN_LEN, SINGLE_LETTER_WORDS, SEGMENT_SPLIT_RE,
  foldSharpS, normalizeToken, surfaceForm, prepareText, tokenize, tokenizeSegments,
  makeSurfaceCounter, frequencies,
};
