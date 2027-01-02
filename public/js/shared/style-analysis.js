// Live-Stilmarkierungen (Notebook-Editor): deterministische Erkennung ohne DOM
// und ohne KI. Die App markiert nur, sie schreibt nicht.
//
// Eine Quelle mit der Stil-Heatmap (lib/page-index.js#computeStyleStats):
// Füllwörter, Adverb-Heuristik und Passiv aus dem Sprachprofil
// (./style-lang.js), Satz- und Wortgrenzen aus ./sentence-split.js, Stoppwörter
// der Wiederholung aus ./repetition-stopwords.js. Füllwort-, Adverb-
// und Passiv-Treffer zählen deshalb genau so viele Stellen wie die Heatmap —
// gegated durch tests/unit/style-analysis.test.mjs.
//
// Zwei Regeln sind eigene Markierungs-Regeln und keine Heatmap-Kennzahl:
//   - «langer Satz»: Wortzahl des Satzes über `sentenceMax` (die Heatmap zeigt
//     nur Verteilung/P90 je Kapitel).
//   - «Wortwiederholung»: dasselbe Wort innerhalb von `repWindow` Wörtern
//     erneut. Die Heatmap zählt die Top-10 eines ganzen Abschnitts ohne Fenster;
//     geteilt sind Mindestlänge, Stoppwörter, Namensformen und der
//     Grundform-Schlüssel (./repetition-key.js).
//
// `text` ist Block-Text wie lib/html-text.js#htmlToBlockLines: ein Block je
// Zeile, `\n` beendet einen Satz. Treffer-Offsets beziehen sich auf `text`.

import { styleProfile, styleLanguage } from './style-lang.js';
import { sentenceRanges, STYLE_WORD_RE, styleWordKey } from './sentence-split.js';
import { repetitionStopwords, isRepetitionStopword } from './repetition-stopwords.js';
import { nameForms } from './dictionary-forms.js';
import { foldSharpS } from './fold-sharp-s.js';
import { isNameParticle } from './figure-name-parts.js';
import { STOPWORDS_DE_BASE } from './stopwords-de.js';
import { sentenceStartOffsets } from './repetition-key.js';
import { findDialogRanges } from './dialog-ranges.js';

/** Markierungs-Kategorien in Anzeige-Reihenfolge. `weak` = Adverb und Passiv
 *  in einer Kategorie mit einem Schalter; der Treffer trägt die Regel in
 *  `rule` ('adverb' | 'passive'), damit Tooltip und Heatmap-Abgleich sie
 *  unterscheiden. */
export const STYLE_KINDS = Object.freeze(['filler', 'weak', 'long', 'repeat']);

// Frühere Einzelschalter, die in `weak` aufgegangen sind (gespeicherte
// Einstellungen tragen sie noch).
const LEGACY_WEAK_KEYS = ['adverb', 'passive'];

// Grenzen der Benutzereinstellung (Server validiert dieselben Werte über
// diese Konstanten, routes/usersettings.js).
export const SENTENCE_MAX = Object.freeze({ min: 20, max: 50, def: 30 });
export const REP_WINDOW = Object.freeze({ min: 20, max: 150, def: 30 });

// Wiederholung: Wörter unter dieser Länge zählen nicht («und», «sie», «war») —
// gleiche Schwelle wie die Wiederholungs-Metrik der Heatmap.
export const REP_MIN_LEN = 4;

// Wiederholung im Abstand bis hier ist Figur, kein Versehen: «Zeile um Zeile»,
// «Schritt für Schritt», «rannte und rannte», «lief, lief». Das Paar bleibt
// unmarkiert — nur innerhalb eines Satzes («Licht. Licht.» ist keine Figur) und
// mit Wort dazwischen nur ohne Satzzeichen («die Treppe, die Treppe» ist Befund).
export const REP_FIGURE_MAX_DISTANCE = 2;

// Satzzeichen zwischen zwei Gliedern: «Treppe, die Treppe» ist ein neuer Anlauf,
// keine Figur. Direkt nebeneinander bleibt die Reihung Figur («lief, lief, lief»).
const _FIGURE_PUNCT = /[^\p{L}\p{N}\s'’-]/u;

/** Wiederholung als Stilfigur? `distance` in Wörtern, `between` = Text zwischen
 *  den Gliedern. Nie über ein Satzende. */
function _isRepetitionFigure(distance, between) {
  if (distance > REP_FIGURE_MAX_DISTANCE || /[.!?\n]/.test(between)) return false;
  return distance === 1 || !_FIGURE_PUNCT.test(between);
}

// Nahe Wiederholung: bis hier (Wörter) fällt sie beim Lesen auf und wird
// deutlich markiert, darüber bis zum Fenster nur blass (`near: false`).
// Gemessen auf Prod (10 Abschnitte, Fenster 30): 120 von 305 Paaren liegen
// innerhalb von 10 Wörtern.
export const REP_NEAR = 10;

function _clampInt(v, { min, max, def }) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

/** Benutzereinstellung normalisieren: fehlende/ungültige Werte → Default.
 *  Unbekannte Keys bleiben erhalten (andere Optionen derselben Einstellung). */
export function normalizeStyleMarkPrefs(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const cats = {};
  for (const k of STYLE_KINDS) cats[k] = src.cats?.[k] !== false;
  // Alte Schalter adverb/passive: `weak` an, wenn einer davon an war (fehlend
  // = an). Ein gesetztes `weak` gewinnt.
  if (typeof src.cats?.weak !== 'boolean' && LEGACY_WEAK_KEYS.some(k => k in (src.cats || {}))) {
    cats.weak = LEGACY_WEAK_KEYS.some(k => src.cats[k] !== false);
  }
  return {
    ...src,
    enabled: src.enabled === true,
    cats,
    sentenceMax: _clampInt(src.sentenceMax ?? SENTENCE_MAX.def, SENTENCE_MAX),
    repWindow: _clampInt(src.repWindow ?? REP_WINDOW.def, REP_WINDOW),
    skipDialog: src.skipDialog === true,
  };
}

const _NAME_BASE_STOP = new Set(STOPWORDS_DE_BASE);

/** Eigennamen → kleingeschriebene Wort-Schlüssel, die aus der Wiederholung
 *  fallen (Figuren, Orte: «Anna» fünfmal ist kein Stilbefund), samt Genitiv
 *  («Annas», «Anna's» — ./dictionary-forms.js#nameForms). EIN Baustein für
 *  Stil-Heatmap (lib/page-style-index.js#styleIndexContext) und Stilmarkierungen.
 *  Eingabe sind Eigennamen (./proper-names.js#properNames), keine Katalogzeilen:
 *  «Stefanies Mutter» ist eine Beschreibung, «Mutter» bleibt ein Wort.
 *  Zerlegt wie der Text (STYLE_WORD_RE + styleWordKey: «Anna-Lena» → «anna»,
 *  «lena»); Anreden/Titel/Partikel (./figure-name-parts.js#isNameParticle) und
 *  Basis-Stoppwörter («von der Leyen») sind keine Namensteile. */
export function nameStopwords(names) {
  const out = new Set();
  const add = (k) => {
    if (!k || isNameParticle(k) || _NAME_BASE_STOP.has(k)) return;
    // ß und ss sind dieselbe Schreibung: der Text kann die andere tragen als der Katalog.
    for (const v of new Set([k, foldSharpS(k), k.replace(/ss/g, 'ß')])) {
      out.add(v);
      for (const g of nameForms(v)) out.add(g);
    }
  };
  for (const n of names || []) {
    if (!n) continue;
    const re = new RegExp(STYLE_WORD_RE.source, 'gu');
    let m;
    while ((m = re.exec(String(n))) !== null) {
      add(styleWordKey(m[0]));
    }
  }
  return out;
}

// Anreden in gebeugter Form, die die Partikel-Liste (Grundform) nicht kennt.
const _TITLE_FORMS = new Set(['herrn']);
const _TITLE_GAP = /^[^\S\n]+$/;

/** Anrede/Titel direkt vor einem Namen («Herr Gisler», «Herrn Gislers»,
 *  «Dr. Meier»): Teil der Nennung, keine Wortwiederholung — «seine Frau» bleibt
 *  ein Wort. `key` = Wort-Schlüssel an `end` (Offset hinter dem Wort), `names`
 *  = Namens-Stoppwörter (nameStopwords). EINE Regel für Stilmarkierungen und
 *  Wiederholungs-Metrik der Heatmap (lib/page-index.js#computeStyleStats). */
export function isTitleBeforeName(text, key, end, names) {
  if (!names || !names.size || !(isNameParticle(key) || _TITLE_FORMS.has(key))) return false;
  const re = new RegExp(STYLE_WORD_RE.source, 'gu');
  re.lastIndex = end;
  const next = re.exec(text);
  if (!next) return false;
  const gap = text.slice(end, next.index).replace(/^\./, '');
  return _TITLE_GAP.test(gap) && names.has(styleWordKey(next[0]));
}

/** Schlüssel in der Grossschreibung des Textes («sofa» → «Sofa») oder null, wenn
 *  die Stelle keine zeigt: klein geschrieben oder Satzanfang. */
function _capLabel(rk, raw, atSentenceStart) {
  if (atSentenceStart || raw[0] === raw[0].toLowerCase()) return null;
  return raw.toLowerCase() === rk ? raw : rk[0].toUpperCase() + rk.slice(1);
}

/**
 * Stilbefunde eines Textes.
 * @param {string} text  Block-Text (`\n` zwischen Blöcken).
 * @param {object} [opts]
 * @param {string} [opts.language]  Buchsprache ('en' → Englisch, sonst Deutsch).
 * @param {object} [opts.cats]  Kategorie → bool (fehlend = an).
 * @param {number} [opts.sentenceMax]  Wörter, ab denen ein Satz lang ist (exklusiv).
 * @param {number} [opts.repWindow]  Fenster der Wiederholung in Wörtern.
 * @param {boolean} [opts.skipDialog]  Füllwörter und Wiederholungen in direkter Rede auslassen
 *   (dort meist gewollt); ein Wort in der Rede ist dann auch kein Gegenstück für den Erzähltext.
 * @param {Set<string>} [opts.extraStopwords]  zusätzliche Wort-Schlüssel ohne Wiederholungs-Markierung.
 * @param {Set<string>} [opts.ignoreKeys]  Grundform-Schlüssel, die nie als Wiederholung gelten
 *   (vom User je Buch ignoriert, shared/writing-aids.js#repeatIgnore) — verglichen mit `token`.
 * @param {Function} [opts.repetitionKey]  Grundform-Schlüssel (./repetition-key.js#makeRepetitionKey);
 *   ohne ihn vergleicht die Wiederholung Wortformen. `token` eines Wiederholungs-
 *   Treffers ist dann die Grundform.
 * @param {Array<{at:number,words:number}>} [opts.gaps]  im Text ausgelassene Blöcke (Verlauf, Tabelle), nach `at` sortiert:
 *   ihre Wörter zählen beim Abstand einer Wiederholung mit.
 * @returns {Array<{kind:string,rule?:string,start:number,end:number,token?:string,words?:number,distance?:number,after?:boolean,near?:boolean,other?:string,otherStart?:number,otherEnd?:number,label?:string}>}
 *   nach `start` sortiert; `after` = Wiederholungs-Gegenstück steht danach statt davor;
 *   `other` (nur Wiederholung) = das Gegenstück, wie es im Text steht (Anzeige; `token` ist der Vergleichsschlüssel), `otherStart`/`otherEnd` sein Ort; in einer Kette das nähere;
 *   `label` (nur Wiederholung) = `token` in lesbarer Schreibweise: gross, wenn eine der beiden Stellen mitten im Satz gross steht;
 *   `near` (nur Wiederholung) = Abstand höchstens REP_NEAR Wörter; ein Wort kann in mehreren Kategorien stehen
 *   (Füllwort und Adverb) — die Darstellung wählt. `rule` nur bei `weak`.
 */
export function analyzeStyleText(text, opts = {}) {
  const hits = [];
  if (!text) return hits;
  const on = (k) => opts.cats?.[k] !== false;
  const lang = styleProfile(opts.language);
  const sentenceMax = _clampInt(opts.sentenceMax ?? SENTENCE_MAX.def, SENTENCE_MAX);
  const repWindow = _clampInt(opts.repWindow ?? REP_WINDOW.def, REP_WINDOW);
  const stop = repetitionStopwords(styleLanguage(opts.language));
  const extra = opts.extraStopwords instanceof Set ? opts.extraStopwords : null;
  const repKey = on('repeat') && typeof opts.repetitionKey === 'function' ? opts.repetitionKey : null;
  const ignore = opts.ignoreKeys instanceof Set && opts.ignoreKeys.size ? opts.ignoreKeys : null;
  const sentStarts = on('repeat') ? sentenceStartOffsets(text) : null;

  // Ein Wort-Scan für Füllwort, Adverb und Wiederholung — dieselbe Schleife
  // wie computeStyleStats.
  const lastSeen = new Map();   // Schlüssel → { wordIdx, start, end, cap, hit|null, marked }
  const re = new RegExp(STYLE_WORD_RE.source, 'gu');
  const speech = opts.skipDialog === true ? findDialogRanges(text) : [];
  let speechIdx = 0;
  const gaps = opts.gaps || [];
  let gapIdx = 0;
  let wordIdx = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    const raw = m[0];
    const w = styleWordKey(raw);
    const start = m.index;
    const end = start + raw.length;
    while (gapIdx < gaps.length && gaps[gapIdx].at <= start) wordIdx += gaps[gapIdx++].words;
    while (speechIdx < speech.length && speech[speechIdx][1] <= start) speechIdx++;
    const spoken = speechIdx < speech.length && speech[speechIdx][0] <= start;
    if (on('filler') && !spoken && lang.isFiller(w, text, start, end)) hits.push({ kind: 'filler', start, end, token: w });
    if (on('weak') && lang.isAdverb(w, raw)) hits.push({ kind: 'weak', rule: 'adverb', start, end, token: w });
    if (on('repeat') && !spoken && w.length >= REP_MIN_LEN && !isRepetitionStopword(stop, w) && !(extra && extra.has(w))
      && !isTitleBeforeName(text, w, end, extra)) {
      const rk = repKey ? repKey(w, raw, sentStarts.has(start)) : w;
      if (ignore && ignore.has(rk)) { wordIdx++; continue; }   // vom User ignoriert
      const prev = lastSeen.get(rk);
      const cap = _capLabel(rk, raw, sentStarts.has(start));
      if (prev && _isRepetitionFigure(wordIdx - prev.wordIdx, text.slice(prev.end, start))) {
        // Figur: keine Marke; eine spätere Wiederholung zählt ab dem zweiten Glied.
        lastSeen.set(rk, { wordIdx, start, end, cap, hit: null, marked: true });
      } else if (prev && wordIdx - prev.wordIdx <= repWindow) {
        const distance = wordIdx - prev.wordIdx;
        const near = distance <= REP_NEAR;
        const label = cap || prev.cap || rk;
        if (!prev.marked) {
          // Die frühere Stelle zeigt nach vorn: ihr Gegenstück steht danach.
          hits.push({ kind: 'repeat', start: prev.start, end: prev.end, token: rk, distance, after: true, near, other: raw, otherStart: start, otherEnd: end, label });
        } else if (prev.hit && distance < prev.hit.distance) {
          // Mitten in einer Kette zählt das nähere Gegenstück.
          Object.assign(prev.hit, { distance, after: true, near, other: raw, otherStart: start, otherEnd: end });
        }
        const hit = { kind: 'repeat', start, end, token: rk, distance, near, other: text.slice(prev.start, prev.end), otherStart: prev.start, otherEnd: prev.end, label };
        hits.push(hit);
        lastSeen.set(rk, { wordIdx, start, end, cap, hit, marked: true });
      } else {
        lastSeen.set(rk, { wordIdx, start, end, cap, hit: null, marked: false });
      }
    }
    wordIdx++;
  }

  if (on('weak')) {
    for (const p of lang.findPassives(text)) {
      // `end` aus dem Sprachprofil: DE Ende der werden-Form, EN Ende des Partizips.
      hits.push({ kind: 'weak', rule: 'passive', start: p.index, end: p.end, token: p.token });
    }
  }

  if (on('long')) {
    for (const [a, b] of sentenceRanges(text)) {
      const words = text.slice(a, b).match(re);
      const n = words ? words.length : 0;
      if (n <= sentenceMax) continue;
      // Leerraum am Satzrand nicht mitmarkieren.
      let s = a, e = b;
      while (s < e && /\s/.test(text[s])) s++;
      while (e > s && /\s/.test(text[e - 1])) e--;
      hits.push({ kind: 'long', start: s, end: e, words: n });
    }
  }

  hits.sort((x, y) => x.start - y.start || x.end - y.end);
  return hits;
}
