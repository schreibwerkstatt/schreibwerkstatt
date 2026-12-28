// Grundformen (Lemmata) für die Wortschatz-Analyse — ohne KI, über das
// Formenlexikon von LanguageTool (public/vendor/german-pos-dict-*.dict,
// docs/wortschatz.md#grundformen). Pure — eine Quelle für Wortschatz-Analyse,
// Wiederholungs-Metrik der Stil-Heatmap und Stilmarkierungen im Browser.
//
// Eingabe ist das Token der Analyse (klein, ß→ss, Bindestrich gefaltet) plus ein
// Hinweis auf die Schreibweise im Text: 'cap' (mitten im Satz gross → Nomen-
// Lesart), 'lower' (mitten im Satz klein) oder null (nur am Satzanfang gesehen).
// Das Lexikon ist schreibweisen-genau („Sucht" → Sucht, „sucht" → suchen), darum
// zählt der Hinweis.
//
// Reihenfolge der Versuche:
//   1. das Wort selbst (in den Schreibweisen des Hinweises, „ss" auch als „ß")
//   2. Bindestrich-Kompositum: letztes Glied („Scrum-Teams" → Scrum-Team)
//   3. Zusammensetzung: längstes bekanntes Schlussglied ab 4 Zeichen
//      („Kaffeetassen" → Kaffeetasse) — im Deutschen der häufigste Grund, warum
//      ein Wort im Lexikon fehlt
//   4. sonst bleibt die Wortform selbst die Grundform
//
// Mehrere Lesarten (Partizip und Verb, „dachte" = denken/dachen) liefert
// `candidates` als Liste; welche gilt, entscheidet der Aufrufer über die
// Häufigkeit im Buch (analyze.js#_lemmatize) — das Lexikon kennt keine.

import { foldSharpS } from './fold-sharp-s.js';

/** Lexikon-Datei, relativ zu public/ (Server liest sie von dort, Browser lädt sie
 *  über den Vendor-Cache des Service Workers). Neuer Stand = neuer Dateiname,
 *  Update-Weg: public/vendor/LICENSES/german-pos-dict-README.md. */
export const LEXICON_DICT = 'vendor/german-pos-dict-1.2.4.dict';

const MIN_COMPOUND_HEAD = 4;
const MIN_COMPOUND_PREFIX = 3;
// Längere Zeichenfolgen sind kein Wort (Buchstabensalat, eingefügte Kodierung).
// Die Zusammensetzungs-Suche schlägt jedes Wortende einzeln nach; ohne Deckel
// wächst ihr Speicher mit dem Quadrat der Länge und reisst den Server um.
const MAX_WORD_CHARS = 100;
// Gemerkte Lesarten: der Lemmatisierer lebt so lange wie der Prozess bzw. der Tab.
const MAX_READINGS = 200000;
const NO_READINGS = new Map();
// „ss" kann im Text für „ß" stehen (Schweizer Norm, ß→ss im Tokenizer); das
// Lexikon führt die ß-Schreibung. Mehr als drei „ss" in einem Wort sind selten,
// die Varianten wachsen mit 2^n.
const MAX_SS_VARIANTS = 3;

const _cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// Jedes Bindestrich-Glied gross („scrum-team" → „Scrum-Team"), wie Nomen-Komposita
// im Lexikon stehen.
const _capParts = (s) => s.split('-').map(_cap).join('-');
const _pos = (tag) => tag.slice(0, tag.indexOf(':') < 0 ? tag.length : tag.indexOf(':'));

export function _ssVariants(w) {
  const at = [];
  for (let i = w.indexOf('ss'); i >= 0 && at.length < MAX_SS_VARIANTS; i = w.indexOf('ss', i + 2)) at.push(i);
  const out = [w];
  for (let mask = 1; mask < (1 << at.length); mask++) {
    let s = '';
    let last = 0;
    for (let k = 0; k < at.length; k++) {
      if (!(mask & (1 << k))) continue;
      s += w.slice(last, at[k]) + 'ß';
      last = at[k] + 2;
    }
    out.push(s + w.slice(last));
  }
  return out;
}

// lookup: (form) → [{ lemma, tag }] — Server: lib/lexicon/lemma.js liest das
// Lexikon von der Platte, Browser: ./lemma-load.js lädt es nach. Rückgabe null
// ohne Lexikon (dann rechnet der Aufrufer ohne Grundformen).
export function createLemmatizer(lookup) {
  if (!lookup) return null;
  const readingsCache = new Map();

  // Lesarten einer Schreibweise inkl. ß-Varianten → Map(lemmaKey → { display, pos:Set }).
  // Partizipien zählen zum Verb: steht neben der Partizip-Lesart eine Verb-Lesart,
  // gilt nur diese; sonst wird das Partizip-Lemma („gegangen") über seine eigene
  // Verb-Lesart auf den Infinitiv geführt.
  function readings(surface) {
    let r = readingsCache.get(surface);
    if (r) return r;
    r = new Map();
    const all = [];
    for (const v of _ssVariants(surface)) all.push(...lookup(v));
    const hasVer = all.some(x => _pos(x.tag) === 'VER');
    for (const x of all) {
      const pos = _pos(x.tag);
      let lemma = x.lemma;
      if (pos === 'PA1' || pos === 'PA2') {
        if (hasVer) continue;
        const ver = lookup(lemma).find(y => _pos(y.tag) === 'VER');
        if (ver) lemma = ver.lemma;
      }
      // Schlüssel ist die Grundform in der Schreibweise des Lexikons: das Nomen
      // „Leben" und das Verb „leben" sind zwei Wörter, „Sucht" und „suchen" auch.
      const key = foldSharpS(lemma);
      let e = r.get(key);
      if (!e) { e = { display: key, pos: new Set() }; r.set(key, e); }
      e.pos.add(pos);
    }
    if (!r.size) r = NO_READINGS;
    if (readingsCache.size >= MAX_READINGS) readingsCache.clear();
    readingsCache.set(surface, r);
    return r;
  }

  function _surfaces(t, hint) {
    const cap = t.includes('-') ? [_capParts(t), _cap(t)] : [_cap(t)];
    if (hint === 'cap') return cap;
    if (hint === 'lower') return [t];
    return [...cap, t];
  }

  function _direct(t, hint) {
    const out = new Map();
    for (const s of _surfaces(t, hint)) {
      for (const [k, e] of readings(s)) if (!out.has(k)) out.set(k, e);
    }
    return out;
  }

  // Grundform-Kandidaten eines Tokens: { lemmas: [{ key, display }], how }.
  // how: 'dict' | 'hyphen' | 'compound' | 'unknown' (dann lemmas = [das Token]).
  // `shown`: Schreibweise im Text (optional) — Vorderglieder eines Bindestrich-
  // Kompositums behalten sie („Ende-zu-Ende-verschlüsselt").
  // Mehrere Lesarten bleiben stehen, auch wenn das Wort selbst eine davon ist:
  // „weiss" ist meist „wissen", nicht die Farbe — das entscheidet der Aufrufer
  // über die Häufigkeit im Buch.
  function candidates(t, hint, shown) {
    if (t.length > MAX_WORD_CHARS && !t.includes('-')) return { lemmas: [{ key: t, display: null }], how: 'unknown' };
    let direct = _direct(t, hint);
    // Klein geschriebenes Nomen („frau", „liebe grüsse" im Chat-Stil): hat die
    // kleine Schreibung keine Lesart, gilt die grosse.
    if (!direct.size && hint === 'lower') direct = _direct(t, 'cap');
    if (direct.size) {
      return { lemmas: [...direct].map(([key, e]) => ({ key, display: e.display })), how: 'dict' };
    }
    const dash = t.lastIndexOf('-');
    if (dash > 0 && dash < t.length - 1) {
      const head = candidates(t.slice(dash + 1), hint);
      if (head.how !== 'unknown') {
        const prefixKey = t.slice(0, dash + 1);
        const prefixShown = shown && shown.toLowerCase() === t
          ? shown.slice(0, dash + 1)
          : (hint === 'lower' ? prefixKey : _capParts(prefixKey.slice(0, -1)) + '-');
        return {
          lemmas: head.lemmas.map(l => ({ key: prefixShown + l.display, display: prefixShown + l.display })),
          how: 'hyphen',
        };
      }
    }
    if (!t.includes('-') && t.length >= MIN_COMPOUND_PREFIX + MIN_COMPOUND_HEAD) {
      // Längstes Schlussglied zuerst — „Haustürschlüssel" findet „Türschlüssel"
      // vor „Schlüssel". Nur in der Wortart des Hinweises: ein grossgeschriebenes
      // Kompositum ist ein Nomen, sein Schlussglied auch.
      for (let i = MIN_COMPOUND_PREFIX; i <= t.length - MIN_COMPOUND_HEAD; i++) {
        const tail = t.slice(i);
        const r = _direct(tail, hint);
        const hits = [...r].filter(([, e]) => hint !== 'cap' || e.pos.has('SUB'));
        if (!hits.length) continue;
        const prefix = t.slice(0, i);
        const nounLike = hits.some(([, e]) => e.pos.has('SUB'));
        const head = nounLike ? _cap(prefix) : prefix;
        return {
          lemmas: hits.map(([key]) => ({ key: head + key.toLowerCase(), display: head + key.toLowerCase() })),
          how: 'compound',
        };
      }
    }
    return { lemmas: [{ key: t, display: null }], how: 'unknown' };
  }

  return { candidates };
}


// Grundformen für eine ganze Token-Folge (Leserichtung).
//   tokens  string[] — Vergleichsformen
//   cases   number[] — Schreibweisen-Code je Token (tokenize.js#makeSurfaceCounter)
//   hintFor (t) → 'cap' | 'lower' | null — Schreibweise im Buch, wo das Vorkommen
//           selbst nichts sagt
//   keep    (t) → true: Wortform bleibt (Funktionswörter, Eigennamen). Funktions-
//           wörter haben im Lexikon eigenwillige Grundformen („Sie" → ich) und
//           tragen als Formen die Stilsignatur; Namen sind keine Flexionsformen.
//   surfaceOf (t) → Schreibweise im Text (makeSurfaceCounter#display)
//   onYield async Hook alle YIELD_EVERY Token — die Schleife läuft im Nacht-Cron
//           im App-Prozess, beim grössten Prod-Buch (1,7 Mio Token) sonst ~3 s am Stück.
// Rückgabe:
//   seq     string[] parallel zu `tokens` — Schlüssel der Grundform: die Grundform
//           in der Schreibweise des Lexikons („Leben", „leben"); unbekannte Wörter
//           und Funktionswörter behalten die Vergleichsform
//   display Map(key → Anzeigeform) — die häufigste Schreibweise aus dem Lexikon
//   forms   Map(key → Map(form → Anzahl)) — welche Wortformen gezählt wurden
//   counts  { dict, hyphen, compound, unknown, ambiguous } in Token (ohne keep)
//
// Mehrdeutig („dachte" → denken | dachen, „weiss" → wissen | weiss): es gilt die
// Grundform, die im Buch über die EINDEUTIGEN Vorkommen häufiger belegt ist —
// „denkt", „denken", „gedacht" entscheiden für „denken". Gleichstand: das Wort
// selbst, wenn es eine der Grundformen ist („mal"), sonst alphabetisch, damit
// derselbe Text immer dieselbe Liste ergibt.
//
// Anzeigeform: die Schreibweise des Lexikons — ausser die Grundform ist das Wort
// selbst und steht im Text mit Grossbuchstaben im Wortinneren („SAFe", „iPhone").
const YIELD_EVERY = 50000;
export async function lemmatizeSequence(lemmatizer, tokens, cases, { hintFor, keep, surfaceOf = (t) => t, onYield = null }) {
  const seq = new Array(tokens.length);
  const counts = { dict: 0, hyphen: 0, compound: 0, unknown: 0, ambiguous: 0 };
  const cache = new Map();
  const res = new Array(tokens.length);
  const evidence = new Map();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (keep(t)) { res[i] = null; continue; }
    const code = cases[i];
    const hint = code === 2 ? 'cap' : code === 1 ? 'lower' : hintFor(t);
    const ck = t + '\u0000' + (hint || '');
    let r = cache.get(ck);
    if (!r) { r = lemmatizer.candidates(t, hint, surfaceOf(t)); cache.set(ck, r); }
    if (onYield && i % YIELD_EVERY === YIELD_EVERY - 1) await onYield();
    res[i] = r;
    counts[r.how]++;
    if (r.lemmas.length === 1) {
      const k = r.lemmas[0].key;
      evidence.set(k, (evidence.get(k) || 0) + 1);
    } else {
      counts.ambiguous++;
    }
  }
  const better = (a, b, t) => {
    const na = evidence.get(a.key) || 0;
    const nb = evidence.get(b.key) || 0;
    if (na !== nb) return na > nb;
    const sa = a.key.toLowerCase() === t;
    const sb = b.key.toLowerCase() === t;
    if (sa !== sb) return sa;
    return a.key < b.key;
  };
  const pick = (lemmas, t) => {
    let best = lemmas[0];
    for (let j = 1; j < lemmas.length; j++) if (better(lemmas[j], best, t)) best = lemmas[j];
    return best;
  };
  const innerCaps = (s) => /.\p{Lu}/u.test(s);
  const shown = new Map(); // key → Map(display → n)
  const forms = new Map();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const r = res[i];
    if (!r) { seq[i] = t; continue; }
    const l = r.lemmas.length === 1 ? r.lemmas[0] : pick(r.lemmas, t);
    seq[i] = l.key;
    let disp = l.display;
    if (l.key.toLowerCase() === t) {
      const s = surfaceOf(t);
      if (innerCaps(s)) disp = s;
    }
    if (disp) {
      let d = shown.get(l.key);
      if (!d) { d = new Map(); shown.set(l.key, d); }
      d.set(disp, (d.get(disp) || 0) + 1);
    }
    if (onYield && i % YIELD_EVERY === YIELD_EVERY - 1) await onYield();
    let f = forms.get(l.key);
    if (!f) { f = new Map(); forms.set(l.key, f); }
    f.set(t, (f.get(t) || 0) + 1);
  }
  const display = new Map();
  for (const [k, d] of shown) {
    let best = null;
    let bestN = 0;
    for (const [s, n] of d) if (n > bestN || (n === bestN && s < best)) { best = s; bestN = n; }
    display.set(k, best);
  }
  return { seq, display, forms, counts };
}

