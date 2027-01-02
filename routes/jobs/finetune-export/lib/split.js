'use strict';

const { hashSplit } = require('./names');
const { outerQuotes } = require('../../../../lib/dialog-quotes');
const { words, makeVocab, forEachShingle, hashWindow } = require('./shingles');

// Train/Val-Split nach Einheiten (docs/finetuning/qualitaet.md#qualität-des-sets):
//   - Buchtext: Einheit ist der Abschnitt. Welche Abschnitte ein Sample
//     berührt, steht nicht im Sampler, sondern wird am Text erkannt (8-Wort-
//     Folgen aus Prompt und Antwort gegen den Abschnittstext; kurze Zitate per
//     Teilstring). So gilt die Regel auch für Sampler, die keinen Quellschlüssel
//     setzen, und für Kontext im Prompt. Berührt ein Sample Abschnitte aus
//     beiden Splits, fällt es weg.
//   - Fakten: Einheit ist die Entität bzw. Faktenkarte (`sample.unit`, z.B.
//     `evt:12`, `rel:fig_3|fig_7`), mit allen Fragen und Varianten dazu. Ohne
//     Einheit (Sammellisten, Kreuzfragen) nur Train.
//   - Kernwissen (`sample.core`: Grundfakten der Figuren) bleibt immer im
//     Train — Val hält nur übrige Fakten zurück.
//   - Ablehnungen (Familie `refusal`) werden je Untertyp gezogen, mit
//     Mindestzahl (`valRefusalMin`, Profil): `val-refusal` misst jede Art von
//     Ablehnung, nicht nur die häufigste. Höchstens die Hälfte eines
//     Untertyps geht in Val.
// Val-Einheiten werden per Hash gereiht und als fester Anteil gezogen, nicht
// pro Einheit gewürfelt: bei 66 Abschnitten schwankte ein Münzwurf zu stark.

const NGRAM = 8;
const ANSWER_NGRAM = 12;

const normText = (s) => words(s).join(' ');

function pickValUnits(keys, share, seed) {
  const uniq = [...new Set(keys)];
  if (!(share > 0) || !uniq.length) return new Set();
  const n = Math.max(1, Math.round(uniq.length * share));
  if (n >= uniq.length) return new Set();
  return new Set(uniq
    .map(k => [hashSplit('val|' + k, seed), k])
    .sort((a, b) => a[0] - b[0])
    .slice(0, n)
    .map(([, k]) => k));
}

// Val-Abschnitte. Auch die Testprompts (lib/eval-prompts.js) fragen hiermit,
// welcher Text Holdout ist.
function valPageKeys(pageContents, opts) {
  return pickValUnits(pageContents.filter(p => p.text).map(p => 'p:' + p.id), opts.valSplit, opts.valSeed);
}

// 8-Wort-Folgen der Abschnitte (lib/shingles.js) → Abschnitte, in denen sie
// stehen. Eine Folge aus genau einem Abschnitt trägt dessen Position
// (`pi * POS + pos`), damit die Suche einem Treffer Wort für Wort folgen kann
// statt jede weitere Folge zu hashen; Folgen aus mehreren Abschnitten tragen
// die Menge der Schlüssel.
const POS = 2 ** 24;

function buildPageIndex(pageContents) {
  const vocab = makeVocab();
  const shingles = new Map();
  const normPages = [];
  const keys = [], ids = [], pageWords = [];
  for (const p of pageContents) {
    if (!p.text) continue;
    const key = 'p:' + p.id;
    const pi = keys.length;
    const w = words(p.text);
    normPages.push([key, ' ' + w.join(' ') + ' ']);
    const pid = vocab.ids(w, true);
    keys.push(key);
    ids.push(pid);
    pageWords.push(w);
    forEachShingle(pid, NGRAM, (h, pos) => {
      const cur = shingles.get(h);
      if (cur === undefined) shingles.set(h, pi * POS + pos);
      else if (typeof cur === 'number') {
        const other = keys[Math.floor(cur / POS)];
        shingles.set(h, other === key ? cur : new Set([other, key]));
      } else cur.add(key);
    });
  }
  // Je Abschnitt und Position: steht die Folge dort nur in diesem Abschnitt?
  const unique = ids.map((pid, pi) => {
    const u = new Uint8Array(pid.length);
    forEachShingle(pid, NGRAM, (h, pos) => { const cur = shingles.get(h); u[pos] = typeof cur === 'number' && Math.floor(cur / POS) === pi ? 1 : 0; });
    return u;
  });
  return { vocab, shingles, normPages, keys, words: pageWords, unique };
}

// Kurze Zitate im Prompt («Wer sagt das: ‹…›?») erreichen die 8 Wörter nicht.
const QUOTE_MIN = 20, QUOTE_MAX = 400;

function pagesOfText(index, text, out) {
  const w = words(text);
  if (w.length >= NGRAM) {
    // Wort-Kennungen erst bei Bedarf: beim Folgen eines Treffers genügt der
    // Wortvergleich mit dem Abschnitt.
    const sid = new Int32Array(w.length).fill(-2);
    const idAt = (k) => (sid[k] === -2 ? (sid[k] = index.vocab.lookup(w[k])) : sid[k]);
    let start = 0;
    while (start + NGRAM <= w.length) {
      let unknown = -1;
      for (let k = start + NGRAM - 1; k >= start; k--) if (idAt(k) < 0) { unknown = k; break; }
      if (unknown >= 0) { start = unknown + 1; continue; }
      const hit = index.shingles.get(hashWindow(sid, start, NGRAM));
      if (hit !== undefined && typeof hit !== 'number') for (const k of hit) out.add(k);
      else if (hit !== undefined) {
        const pi = Math.floor(hit / POS);
        out.add(index.keys[pi]);
        // Dem Abschnitt folgen, solange der Text dort weiterläuft und jede
        // Folge nur dort steht — jede dieser Folgen träfe denselben Abschnitt.
        const pw = index.words[pi], uniq = index.unique[pi];
        let pos = hit % POS;
        while (start + NGRAM < w.length && pos + NGRAM < pw.length && w[start + NGRAM] === pw[pos + NGRAM] && uniq[pos + 1]) {
          start++; pos++;
        }
      }
      start++;
    }
    return;
  }
  const needle = w.join(' ');
  if (needle.length < 20) return;
  for (const [key, page] of index.normPages) if (page.includes(' ' + needle + ' ')) out.add(key);
}

function pagesOfSample(index, sample) {
  const out = new Set();
  for (const m of sample.messages) {
    if (m.role === 'system') continue;
    pagesOfText(index, m.content, out);
    if (m.role === 'user') {
      for (const q of outerQuotes(m.content)) if (q.length >= QUOTE_MIN && q.length <= QUOTE_MAX) pagesOfText(index, q, out);
    }
  }
  return out;
}

// Val-Einheiten der Ablehnungen, je Untertyp (`e.s.task`) geschichtet. Eine
// Einheit, die das Val über die Hälfte des Untertyps höbe, wird übersprungen,
// nicht als Ende genommen — sonst bliebe der Untertyp ohne Val, sobald die
// erste Einheit in der Hash-Reihenfolge gross ist.
function pickRefusalVal(entries, opts) {
  const byTask = new Map();
  for (const e of entries) {
    if (!byTask.has(e.s.task)) byTask.set(e.s.task, new Map());
    const units = byTask.get(e.s.task);
    units.set(e.s.unit, (units.get(e.s.unit) || 0) + 1);
  }
  const out = new Set();
  for (const [task, units] of byTask) {
    const total = [...units.values()].reduce((a, n) => a + n, 0);
    const target = Math.max(Number(opts.valRefusalMin?.[task]) || 0, Math.round(total * opts.valSplit));
    const ordered = [...units].sort((a, b) => hashSplit('val|' + a[0], opts.valSeed) - hashSplit('val|' + b[0], opts.valSeed));
    let n = 0;
    for (const [unit, c] of ordered) {
      if (n >= target) break;
      if (n + c > total / 2) continue;
      out.add(unit);
      n += c;
    }
  }
  return out;
}

// → { train, val, mixed, valUnits } (Arrays der übergebenen Einträge `{ s, … }`).
//
// Eine Einheit liegt ganz auf einer Seite: trägt eines ihrer Samples Buchtext,
// entscheidet der Abschnitt für die ganze Einheit (Val nur, wenn alle ihre
// Buchtext-Samples auf Val-Abschnitten stehen), sonst die Ziehung der
// Einheiten. Ein Buchtext-Sample, dessen Abschnitt der Entscheidung seiner
// Einheit widerspricht, fällt weg (wie ein Sample über beide Splits) — sonst
// stünde die Szene als Volltext im Train und ihre Faktenfragen im Val.
// Kernwissen (`core`) bleibt davon unberührt immer im Train.
function splitByUnits(entries, { pageContents, opts }) {
  const train = [], val = [], mixed = [];
  if (!(opts.valSplit > 0)) return { train: entries.slice(), val, mixed, valUnits: new Set() };
  const index = buildPageIndex(pageContents || []);
  const valPages = valPageKeys(pageContents || [], opts);
  const isRefusal = (e) => e.family === 'refusal' && e.s.unit;
  const valEntities = pickValUnits(entries.filter(e => !e.s.core && !isRefusal(e)).map(e => e.s.unit).filter(Boolean), opts.valSplit, opts.valSeed);
  for (const u of pickRefusalVal(entries.filter(e => !e.s.core && isRefusal(e)), opts)) valEntities.add(u);

  // Seite je Sample nach seinen Abschnitten: 'train' | 'val' | 'mixed' | null (kein Buchtext).
  const pageSide = entries.map(e => {
    if (e.s.core) return null;
    const pages = pagesOfSample(index, e.s);
    if (!pages.size) return null;
    let inVal = 0;
    for (const k of pages) if (valPages.has(k)) inVal++;
    return inVal === pages.size ? 'val' : inVal === 0 ? 'train' : 'mixed';
  });
  // Seite je Einheit aus ihren Buchtext-Samples.
  const unitSide = new Map();
  entries.forEach((e, i) => {
    const side = pageSide[i];
    if (!e.s.unit || e.s.core || (side !== 'train' && side !== 'val')) return;
    if (unitSide.get(e.s.unit) !== 'train') unitSide.set(e.s.unit, side);
  });
  const sideOfUnit = (u) => unitSide.get(u) || (valEntities.has(u) ? 'val' : 'train');

  const valUnits = new Set();
  entries.forEach((e, i) => {
    if (e.s.core) { train.push(e); return; }
    const side = pageSide[i];
    const want = e.s.unit ? sideOfUnit(e.s.unit) : null;
    let to;
    if (side === 'mixed') to = 'mixed';
    else if (side) to = want && want !== side ? 'mixed' : side;
    else to = want || 'train';
    if (to === 'val') { val.push(e); if (e.s.unit) valUnits.add(e.s.unit); }
    else if (to === 'train') train.push(e);
    else mixed.push(e);
  });
  // Einheiten ohne verbleibendes Sample (nur Kernwissen o. ä.) behalten die
  // Ziehung — die Testprompts markieren damit Holdout-Fragen.
  for (const u of valEntities) if (!unitSide.has(u)) valUnits.add(u);
  return { train, val, mixed, valUnits };
}

const userText = (s) => s.messages.filter(m => m.role === 'user').map(m => normText(m.content)).join('\n');

// Überlappung Val ↔ Train: Prompt wörtlich, Antwort wörtlich, gemeinsame
// 12-Wort-Folge zwischen Antworten. Liefert die betroffenen Val-Samples
// (Indizes) je Art. Die Folgen werden nur für Val indiziert, Train wird
// dagegen gestreamt.
function valOverlap(trainSamples, valSamples) {
  const prompt = new Set(), answer = new Set(), shingle = new Set();
  if (!valSamples.length) return { prompt, answer, shingle };
  const valPrompts = new Map();
  const valAnswers = new Map();
  const vocab = makeVocab();
  const shOwner = new Map();
  const push = (map, k, i) => { const a = map.get(k); if (a) a.push(i); else map.set(k, [i]); };
  valSamples.forEach((s, i) => {
    push(valPrompts, userText(s), i);
    for (const m of s.messages) {
      if (m.role !== 'assistant') continue;
      const w = words(m.content);
      push(valAnswers, w.join(' '), i);
      forEachShingle(vocab.ids(w, true), ANSWER_NGRAM, (h) => push(shOwner, h, i));
    }
  });
  const mark = (set, owners) => { if (owners) for (const i of owners) set.add(i); };
  for (const s of trainSamples) {
    mark(prompt, valPrompts.get(userText(s)));
    for (const m of s.messages) {
      if (m.role !== 'assistant') continue;
      const w = words(m.content);
      mark(answer, valAnswers.get(w.join(' ')));
      if (w.length >= ANSWER_NGRAM) forEachShingle(vocab.ids(w, false), ANSWER_NGRAM, (h) => mark(shingle, shOwner.get(h)));
    }
  }
  return { prompt, answer, shingle };
}

module.exports = { splitByUnits, valOverlap, valPageKeys, pickValUnits, pickRefusalVal, normText, pagesOfSample, buildPageIndex };
