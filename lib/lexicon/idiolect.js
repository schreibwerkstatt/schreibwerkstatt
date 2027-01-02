'use strict';
// Figuren-Idiolekt: Wortschatz der wörtlichen Rede je Figur. Pure — die
// Dialog-Erkennung und die Namensmuster kommen injiziert aus lib/page-index.js
// (`findDialogRanges`, `buildFigureNamePatterns`), damit hier dieselbe Regel gilt
// wie in Stil-Metriken und Figuren-Erwähnungen, ohne dass dieses Modul die DB lädt.
// Die Treffer-Regel (nameMatcher/senderMatcher) kommt direkt aus dem DB-freien
// lib/figure-name-patterns.js.
//
// Sprecherzuordnung — bewusst VORSICHTIG:
//   Ein Absatz (Block) mit wörtlicher Rede wird einer Figur nur dann zugeordnet,
//   wenn im ERZÄHLTEXT desselben Absatzes (alles ausserhalb der Rede) genau EINE
//   Figur genannt wird: „»Komm jetzt«, sagte Anna." Steht keine oder mehr als eine
//   Figur im Erzähltext, bleibt die Rede unzugeordnet. Lieber weniger Rede pro
//   Figur als falsch zugeordnete — ein falsch zugeordneter Satz macht aus zwei
//   Stimmen eine. Wie viel Rede insgesamt zugeordnet werden konnte, geht als
//   `coverage` mit hinaus; die Karte zeigt es, sonst liest sich der Ausschnitt als
//   Vollständigkeit.
//   Folge der Regel: ein Ich-Erzähler („sagte ich") und Wechselrede ohne
//   Inquit-Formel bleiben unzugeordnet.
//
// Nachrichtenverlauf (SMS/Chat, docs/nachrichtenverlauf.md): jede Nachricht ist
// eine Äusserung, ihr Sprecher steht nicht im Erzähltext, sondern in der letzten
// Absenderzeile ihrer Seite. Eine Nachricht gehört der Figur, die genau diese
// Absenderzeile nennt — die Zeile gilt bis zur nächsten Absenderzeile derselben
// Seite im selben Verlauf, auch über Nachrichten der anderen Seite hinweg (ein
// Name oben reicht im Zwiegespräch). Das gilt für eingehende wie ausgehende: steht
// ein Name über «→»-Zeilen, gehören sie ihm. Ohne Absenderzeile ihrer Seite
// (meist die ausgehenden — wem das Telefon gehört, steht oft nirgends) bleibt eine
// Nachricht unzugeordnet: Raten macht aus zwei Stimmen eine. Sie zählt als Rede
// und senkt damit ehrlich die Abdeckung. Die Absender-Regel selbst steht in
// lib/html-text.js#msgUtterances (auch für den Alters-Scan, lib/figure-age/scan.js).
//
// Typische Wörter: Keyness (G², vorzeichenbehaftet) der Rede einer Figur gegen die
// Rede ALLER ANDEREN Figuren — nicht gegen das Buch. Gefragt ist „wie spricht
// Anna anders als die anderen", nicht „wie unterscheidet sich Dialog von Erzählung".
// Gezählt nach derselben Einheit wie die Wortlisten (`termOf`: Grundform, wo es
// eine gibt) — sonst stünde unter den typischen Wörtern „ging", „gehe" und
// „gegangen" einzeln, und keine Form erreichte allein die Mindesthäufigkeit.
// Die Masse (Types, MATTR, MTLD) bleiben wie buchweit auf den Wortformen.

const measures = require('./measures');
const { tokenize, frequencies } = require('./tokenize');
const { keynessFor } = require('./keyness');
const { round } = require('./round');
const { nameMatcher, senderMatcher } = require('../figure-name-patterns');
const { nameKey } = require('../../public/js/shared/fold-sharp-s.js');

// Unter dieser Redemenge sind Diversitätswerte Rauschen; die Figur bekommt dann
// keine Zeile.
const IDIOLECT_MIN_TOKENS = 150;
const IDIOLECT_TERM_LIMIT = 12;

// Namensmuster je Figur (Name, Kurzname, Namensteile, weitere Rufnamen, Aliasse).
// Figuren mit gleichem Namen (Kopien desselben Stammeintrags unter verschiedenen
// Konten) bilden EINE Gruppe — sonst hätte jeder Absatz mit „Anna" zwei
// Kandidaten und fiele weg; ihre Muster werden vereinigt.
// Erzähltext prüft die gemeinsame Namensregel (nameMatcher: ganzes Wort, gross
// geschrieben — „ich weiss" nennt nicht Anna Weiss), die Absenderzeile eines
// Verlaufs senderMatcher (ganzes Wort, ohne Gross/Klein: sie enthält nur den Namen).
function _figureGroups(figures, buildPatterns) {
  const byKey = new Map();
  for (const f of figures || []) {
    const key = nameKey(f.name);
    if (!key) continue;
    const pats = buildPatterns(f.name, f.kurzname, f.weitere_namen, f.aliases, f.namenlos ?? null);
    let g = byKey.get(key);
    if (!g) {
      if (!pats.length) continue;
      g = { key, ids: [], pats: [] };
      byKey.set(key, g);
    }
    g.ids.push(f.id);
    g.pats.push(...pats);
  }
  return [...byKey.values()].map(g => ({
    key: g.key, ids: g.ids, inNarr: nameMatcher(g.pats), isSender: senderMatcher(g.pats),
  }));
}

// blocks: string[] (Absatztexte in Leserichtung, wie analyze.js#blockTextsFromHtml,
//         ohne Verläufe)
// figures: [{ id, name, kurzname, weitere_namen?, aliases?, namenlos? }]
// deps: { findDialogRanges(text) → [[start,end]], buildFigureNamePatterns(name, kurz, weitere, aliases, namenlos) }
// isTermCandidate(term) → bool (dieselbe Filterregel wie die Lieblingswörter)
// utterances: [{ sender, text }] aus lib/html-text.js#msgUtterances — Nachrichten mit Absender
// `language`: Buchsprache — wählt die Einbuchstaben-Wörter des Tokenizers.
// `termOf(form)` → Schlüssel der typischen Wörter (Grundform); ohne Angabe die Form.
function analyzeIdiolect(blocks, figures, deps, { isTermCandidate, utterances = [], language, termOf = null } = {}) {
  const groups = _figureGroups(figures, deps.buildFigureNamePatterns);
  const perGroup = new Map(groups.map(g => [g, { tokens: [], utterances: 0 }]));
  let dialogTokens = 0;
  let attributedTokens = 0;

  for (const text of blocks || []) {
    const ranges = deps.findDialogRanges(text);
    if (!ranges.length) continue;
    // Erzähltext = Absatz ohne die Rede (gleiche Länge, Rede durch Leerzeichen
    // ersetzt), damit ein Name IN der Rede („»Anna, komm!«") nicht als Sprecher gilt.
    let narr = '';
    let pos = 0;
    const speech = [];
    for (const [a, b] of ranges) {
      narr += text.slice(pos, a) + ' '.repeat(Math.max(0, b - a));
      speech.push(text.slice(a, b));
      pos = b;
    }
    narr += text.slice(pos);

    const toks = speech.map(s => tokenize(s, language));
    const n = toks.reduce((s, t) => s + t.length, 0);
    dialogTokens += n;
    if (!n) continue;

    const hits = groups.filter(g => g.inNarr(narr));
    if (hits.length !== 1) continue;
    const acc = perGroup.get(hits[0]);
    for (const t of toks) {
      if (!t.length) continue;
      acc.utterances++;
      for (const w of t) acc.tokens.push(w);
    }
    attributedTokens += n;
  }

  for (const u of utterances) {
    const t = tokenize(u.text, language);
    if (!t.length) continue;
    dialogTokens += t.length;
    if (!u.sender) continue;
    const hits = groups.filter(g => g.isSender(u.sender));
    if (hits.length !== 1) continue;
    const acc = perGroup.get(hits[0]);
    acc.utterances++;
    for (const w of t) acc.tokens.push(w);
    attributedTokens += t.length;
  }

  const active = groups.filter(g => perGroup.get(g).tokens.length >= IDIOLECT_MIN_TOKENS);
  // Häufigkeiten in der Einheit der typischen Wörter; die Masse unten zählen Formen.
  const unit = (toks) => (termOf ? toks.map(termOf) : toks);
  const freqs = new Map(active.map(g => [g, frequencies(unit(perGroup.get(g).tokens))]));
  // Gesamtfrequenz der zugeordneten Rede — Referenz für eine Figur ist der Rest.
  const allFreq = new Map();
  let allTotal = 0;
  for (const g of active) {
    for (const [t, c] of freqs.get(g)) allFreq.set(t, (allFreq.get(t) || 0) + c);
    allTotal += perGroup.get(g).tokens.length;
  }

  const rows = [];
  for (const g of active) {
    const acc = perGroup.get(g);
    const freq = freqs.get(g);
    const total = acc.tokens.length;
    const hx = measures.hapaxStats(termOf ? frequencies(acc.tokens) : freq);
    const m = measures.mattr(acc.tokens);

    let terms = [];
    const restTotal = allTotal - total;
    if (restTotal > 0) {
      const restFreq = new Map();
      for (const [t, c] of allFreq) {
        const rest = c - (freq.get(t) || 0);
        if (rest > 0) restFreq.set(t, rest);
      }
      const cands = [...freq.keys()].filter(t => !isTermCandidate || isTermCandidate(t));
      const key = keynessFor(cands, freq, restFreq, total, restTotal);
      terms = cands
        .map(t => ({ term: t, count: freq.get(t), keyness: key.get(t) }))
        .filter(r => r.keyness != null && r.keyness > 0)
        .sort((a, b) => b.keyness - a.keyness || b.count - a.count || (a.term < b.term ? -1 : 1))
        .slice(0, IDIOLECT_TERM_LIMIT);
    }

    const row = {
      utterances: acc.utterances,
      tokens: total,
      types: hx.types,
      mattr: m.value,
      mattr_window: m.window,
      mtld: measures.mtld(acc.tokens),
      avg_utterance_len: acc.utterances ? round(total / acc.utterances, 1) : null,
      terms,
    };
    for (const id of g.ids) rows.push({ figure_id: id, ...row });
  }

  return {
    rows,
    coverage: dialogTokens ? round(attributedTokens / dialogTokens, 3) : null,
    dialogTokens,
  };
}

module.exports = { IDIOLECT_MIN_TOKENS, IDIOLECT_TERM_LIMIT, analyzeIdiolect };
