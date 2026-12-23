'use strict';

const { hashSplit } = require('./names');
const { splitParagraphs, chunkAtSentence } = require('./text');
const { familyOf } = require('./tasks');
const { words, makeVocab, forEachShingle, hashWindow } = require('./shingles');

// Derselbe Absatz soll nicht in vielen Aufgaben das Ziel sein (Fortsetzen,
// Szene schreiben, Lückentext, Wörtlich, Buchstelle …): jede weitere Kopie
// desselben Ziels belohnt Auswendiglernen statt Schreiben. Ein Sample «zielt»
// auf einen Absatz, wenn eine seiner Antworten eine 12-Wort-Folge mit ihm
// teilt. Höchstens `maxTargets` Samples pro Absatz bleiben (`maxTargetsPerParagraph`).
//
// Absatz = Absatz des Buchtexts; ein Block über PARA_MAX Zeichen (ganze
// Abschnitte ohne Leerzeile) zählt in Satzgrenzen-Stücken, sonst wäre ein
// ganzer Abschnitt ein einziger «Absatz» und trüge nur zwei Samples.

const SHINGLE = 12;
const PARA_MAX = 900;
const PARA_CHUNK = 800;

// Folgen als Zahlen (lib/shingles.js). Je Absatz-Stück die Wörter und je
// Position, ob die Folge dort auf dieses Stück zeigt (erstes Vorkommen) —
// dann folgt die Suche einem Treffer Wort für Wort, statt jede weitere Folge
// zu hashen.
const POS = 2 ** 24;

function buildParagraphIndex(pageContents) {
  const vocab = makeVocab();
  const shingles = new Map();
  const unitWords = [], unitIds = [];
  for (const p of pageContents || []) {
    if (!p.text) continue;
    for (const para of splitParagraphs(p.text)) {
      const units = para.length > PARA_MAX ? chunkAtSentence(para, PARA_CHUNK) : [para];
      for (const u of units) {
        const id = unitWords.length;
        const w = words(u);
        const ids = vocab.ids(w, true);
        unitWords.push(w);
        unitIds.push(ids);
        forEachShingle(ids, SHINGLE, (h, pos) => { if (!shingles.has(h)) shingles.set(h, id * POS + pos); });
      }
    }
  }
  const own = unitIds.map((ids, id) => {
    const o = new Uint8Array(ids.length);
    forEachShingle(ids, SHINGLE, (h, pos) => { o[pos] = Math.floor(shingles.get(h) / POS) === id ? 1 : 0; });
    return o;
  });
  return { vocab, shingles, words: unitWords, own };
}

function targetsOf(index, sample) {
  const out = new Set();
  for (const m of sample.messages) {
    if (m.role !== 'assistant') continue;
    const w = words(m.content);
    if (w.length < SHINGLE) continue;
    const sid = new Int32Array(w.length).fill(-2);
    const idAt = (k) => (sid[k] === -2 ? (sid[k] = index.vocab.lookup(w[k])) : sid[k]);
    let start = 0;
    while (start + SHINGLE <= w.length) {
      let unknown = -1;
      for (let k = start + SHINGLE - 1; k >= start; k--) if (idAt(k) < 0) { unknown = k; break; }
      if (unknown >= 0) { start = unknown + 1; continue; }
      const hit = index.shingles.get(hashWindow(sid, start, SHINGLE));
      if (hit !== undefined) {
        const id = Math.floor(hit / POS);
        out.add(id);
        const uw = index.words[id], own = index.own[id];
        let pos = hit % POS;
        while (start + SHINGLE < w.length && pos + SHINGLE < uw.length && w[start + SHINGLE] === uw[pos + SHINGLE] && own[pos + 1]) {
          start++; pos++;
        }
      }
      start++;
    }
  }
  return out;
}

// Reihenfolge, in der Absätze vergeben werden: Fakten- und Leser-Samples mit
// Buchzitat zuerst (wenige, tragen Wissen), dann die Schreibaufgaben reihum —
// das k-te Sample jedes Typs vor dem (k+1)-ten, damit kein volumenstarker Typ
// (Fortsetzen) alle Absätze belegt. Verbatim zuletzt.
// Anfänge und Szenen aus Figurensicht vor allen anderen Schreibaufgaben (nicht
// nur reihum): sie üben genau die Bitten, die Leser stellen («Schreibe den
// Anfang …»), und sind wenige.
const FIRST_TASKS = new Set(['chapterOpening', 'sceneBrief']);
const WRITING_PRIORITY = ['chapterOpening', 'sceneBrief', 'sceneWrite', 'continue', 'passage', 'povPassage', 'dialogLine', 'transition', 'cloze', 'reversePrompt', 'verbatim'];

function applyParagraphBudget(entries, { pageContents, maxTargets, seed = 0, index = null }) {
  if (!(maxTargets > 0)) return { kept: entries, dropped: 0 };
  index = index || buildParagraphIndex(pageContents);
  const withT = entries.map(e => ({ e, t: targetsOf(index, e.s) }));
  const rankInTask = new Map();
  const byTask = new Map();
  for (const x of withT) {
    if (!x.t.size) continue;
    if (!byTask.has(x.e.s.task)) byTask.set(x.e.s.task, []);
    byTask.get(x.e.s.task).push(x);
  }
  for (const arr of byTask.values()) {
    const h = new Map(arr.map(x => [x, hashSplit('par|' + x.e.s.id, seed)]));
    arr.sort((a, b) => h.get(a) - h.get(b));
    arr.forEach((x, i) => rankInTask.set(x, i));
  }
  const prio = (task) => {
    if (familyOf(task) !== 'writing') return -1;
    const i = WRITING_PRIORITY.indexOf(task);
    return i < 0 ? WRITING_PRIORITY.length : i;
  };
  const first = (task) => (FIRST_TASKS.has(task) ? 0 : 1);
  const ordered = withT.filter(x => x.t.size).sort((a, b) =>
    (prio(a.e.s.task) < 0 ? -1 : 0) - (prio(b.e.s.task) < 0 ? -1 : 0)
    || first(a.e.s.task) - first(b.e.s.task)
    || (a.e.s.task === 'verbatim') - (b.e.s.task === 'verbatim')
    || rankInTask.get(a) - rankInTask.get(b)
    || prio(a.e.s.task) - prio(b.e.s.task));
  const used = new Map();
  const keep = new Set(withT.filter(x => !x.t.size).map(x => x.e));
  for (const x of ordered) {
    if ([...x.t].some(id => (used.get(id) || 0) >= maxTargets)) continue;
    for (const id of x.t) used.set(id, (used.get(id) || 0) + 1);
    keep.add(x.e);
  }
  const kept = entries.filter(e => keep.has(e));
  return { kept, dropped: entries.length - kept.length };
}

// Grösste Zahl von Samples, die denselben Absatz als Ziel haben (Statistik).
function paragraphTargetMax(samples, pageContents, index = buildParagraphIndex(pageContents)) {
  const used = new Map();
  let max = 0;
  for (const s of samples) {
    for (const id of targetsOf(index, s)) {
      const n = (used.get(id) || 0) + 1;
      used.set(id, n);
      if (n > max) max = n;
    }
  }
  return max;
}

module.exports = { applyParagraphBudget, paragraphTargetMax, buildParagraphIndex, targetsOf };
