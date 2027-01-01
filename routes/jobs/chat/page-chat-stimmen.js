'use strict';
// Abschnitts-Chat: wie die Figuren dieses Abschnitts im Buch WIRKLICH sprechen. Ergänzt
// die erfasste Sprechweise (lib/lektorat-weltfakten.js, `soziolekte`) um zwei Belege:
//   woerter — die dort zitierten typischen Wörter mit der Zahl der Abschnitte, in denen
//             sie stehen (Suchindex)
//   saetze  — wörtliche Rede aus anderen Abschnitten
// Why: das Profil nennt auffällige Wörter («Obgleich»), aber nicht, dass sie im ganzen
// Buch ein paarmal vorkommen. Auf «mach die Stimme mehr nach ihm» setzte das Modell sie
// in fast jeden Satz, die Figur wurde zur Karikatur.
//
// Sprecherzuordnung strenger als im Idiolekt (lib/lexicon/idiolect.js): nur wenn der
// Begleitsatz direkt hinter der Rede genau diese Figur nennt und kein «ich» enthält —
// «…», fragte ich Tom gehört nicht Tom. Lieber kein Beispiel als ein fremdes.

const searchIndex = require('../../../lib/search');
const { figurePatterns, nameMatcher } = require('../../../lib/figure-name-patterns');
const { quoteSpans } = require('../../../public/js/shared/dialog-ranges.js');
const { pagesNamingFigure } = require('../../../db/figures');
const { readSections } = require('../shared');
const { createPacer } = require('../../../lib/yield-loop');

const MAX_FIGUREN = 3;
const MAX_WOERTER = 8;
const MAX_SAETZE = 5;
const PAGES_PER_FIGUR = 3;
const SATZ_MIN = 20;
const SATZ_MAX = 220;
const TAG_MAX = 60; // Begleitsatz: so weit hinter der Rede zählt ein Name
const ICH_RE = /(?<!\p{L})(?:ich|mir|mich|I|me)(?!\p{L})/u;

/** Einzelne zitierte Wörter einer Sprechweise («Alsdann», «Olleh»); Wortfolgen und
 *  Kurzwörter zählt der Suchindex nicht verlässlich. */
function typischeWoerter(fakt) {
  const out = new Map();
  for (const { quote } of quoteSpans(fakt)) {
    const w = quote.replace(/[\s.,!?…]{1,10}$/, '');
    if (/^[\p{L}-]{3,30}$/u.test(w) && !out.has(w.toLowerCase())) out.set(w.toLowerCase(), w);
  }
  return [...out.values()].slice(0, MAX_WOERTER);
}

/** Rede in `text`, deren Begleitsatz genau `isFigur` nennt. */
function redeVon(text, isFigur, others) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const spans = quoteSpans(line);
    spans.forEach((s, i) => {
      if (s.quote.length < SATZ_MIN || s.quote.length > SATZ_MAX) return;
      const tail = line.slice(s.end, Math.min(s.end + TAG_MAX, spans[i + 1]?.start ?? line.length));
      const tag = tail.split(/[.!?;:]/)[0];
      if (!/^\s*,?\s*\p{Ll}/u.test(tag) || ICH_RE.test(tag) || !isFigur(tag)) return;
      if (others.some(o => o(tag))) return;
      out.push(s.quote);
    });
  }
  return out;
}

/**
 * @param {object} args  soziolekte: [{ subjekt, fakt }] in Reihenfolge der Redeanteile,
 *   figuren: listFigureVoices, outline: Gliederung, pageId: aktueller Abschnitt
 * @returns {Promise<{ abschnitte: number, figuren: Array<{ name, woerter: Array<{wort, n}>, saetze: string[] }> }>}
 */
async function loadStimmenBelege({ bookId, userEmail, pageId, soziolekte, figuren, outline, signal = null }) {
  const byName = new Map((figuren || []).map(f => [f.name, f]));
  const wanted = (soziolekte || []).filter(s => byName.has(s.subjekt)).slice(0, MAX_FIGUREN);
  const abschnitte = (outline || []).filter(n => n.type === 'page').length;
  if (!wanted.length) return { abschnitte, figuren: [] };

  const matchers = new Map(figuren.map(f => [f.id, nameMatcher(figurePatterns(f).filter(p => !p.nurAbsender))]));
  const pace = createPacer();
  const out = [];
  for (const { subjekt, fakt } of wanted) {
    const fig = byName.get(subjekt);
    const woerter = [];
    for (const wort of typischeWoerter(fakt)) {
      const { rows, fallback } = searchIndex.matchAll(`"${wort}"`, { bookId, kinds: ['page'], cap: 1000 });
      // Kein Treffer heisst auch «Index unvollständig» — dann keine Zahl statt einer falschen.
      if (!fallback && rows.length) woerter.push({ wort, n: rows.length });
      await pace();
    }
    const pageIds = pagesNamingFigure(fig.id, { excludePageId: pageId, limit: PAGES_PER_FIGUR });
    const others = [...matchers].filter(([id]) => id !== fig.id).map(([, m]) => m);
    const saetze = [];
    if (pageIds.length) {
      const { sections } = await readSections(bookId, { pageIds, userEmail, outline, signal });
      const je = [];
      for (const s of sections) { je.push(redeVon(s.text, matchers.get(fig.id), others)); await pace(); }
      // Reihum aus jedem Abschnitt, damit nicht eine einzige Szene die Stimme prägt.
      for (let i = 0; saetze.length < MAX_SAETZE && je.some(l => i < l.length); i++) {
        for (const l of je) if (i < l.length && saetze.length < MAX_SAETZE && !saetze.includes(l[i])) saetze.push(l[i]);
      }
    }
    if (woerter.length || saetze.length) out.push({ name: subjekt, woerter, saetze });
  }
  return { abschnitte, figuren: out };
}

module.exports = { loadStimmenBelege, typischeWoerter, redeVon };
