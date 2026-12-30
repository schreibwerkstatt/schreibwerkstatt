'use strict';
// Wörtliche Zitate der Analyse (Schlüsselzitate einer Figur, Belege im Erzählprofil) im
// heutigen Text verorten. Zur Lesezeit statt gespeichert: nach einer Überarbeitung zeigt
// der Link auf den Abschnitt, in dem der Satz jetzt steht, oder es gibt keinen.

const { normalizeForQuoteMatch, quoteFoundIn } = require('./quote-verify');
const { htmlToPlainText } = require('./html-text');
const { createPacer } = require('./yield-loop');

// Ein Abschnitt kann über eine Million Zeichen haben: in Stücken vergleichen, die
// sich um mehr als eine Zitatlänge überlappen.
const CHUNK = 100_000;
const OVERLAP = 2_000;
const BATCH = 20;

const _WORD = /[\p{L}\p{N}]/u;
/** Steht `needle` (Vergleichsform ohne Leerraum) in `hay`, nicht mitten in einem Wort? Ohne
 *  Leerraum, weil der Klartext jedes Tag zu einem macht, der Absatz-Anker (textContent) nicht.
 *  Die Wortgrenze prüft der Text mit Leerraum; `hay.at` entsteht erst beim ersten Treffer. */
function _standsIn(needle, hay) {
  if (!needle) return false;
  for (let i = hay.dense.indexOf(needle); i >= 0; i = hay.dense.indexOf(needle, i + 1)) {
    hay.at ??= _positions(hay.text);
    const before = hay.text[hay.at[i] - 1] || '', after = hay.text[hay.at[i + needle.length - 1] + 1] || '';
    if (!(_WORD.test(before) && _WORD.test(needle[0])) && !(_WORD.test(after) && _WORD.test(needle.at(-1)))) return true;
  }
  return false;
}
const _dense = (norm) => norm.replaceAll(' ', '');
/** Stelle jedes Zeichens von `_dense(text)` in `text`. */
function _positions(text) {
  const at = new Uint32Array(text.length);
  for (let i = 0, n = 0; i < text.length; i++) if (text[i] !== ' ') at[n++] = i;
  return at;
}

/** `quotes`: [{ zitat, chapter_id? }] → je Zitat die page_id oder null. Ein Treffer im
 *  genannten Kapitel geht vor, sonst gilt der erste in Leseordnung.
 *  `exact`: die Zitate sind ganze Absätze des Buchs, keine Modell-Antworten — auch ganz
 *  kurze und sehr lange zählen, «…» ist Text statt Auslassung. */
async function locateQuotes(bookId, quotes, { exact = false } = {}) {
  const contentStore = require('./content-store');
  const pages = await contentStore.listPages(bookId, null);
  const elsewhere = quotes.map(() => null);
  const found = quotes.map(() => null);
  const pace = createPacer();
  const needles = exact ? quotes.map(q => _dense(normalizeForQuoteMatch(q.zitat))) : null;
  const stands = (n, hay) => (exact ? _standsIn(needles[n], hay) : quoteFoundIn(quotes[n].zitat, hay.text, { strict: true }));
  const overlap = exact ? Math.max(OVERLAP, ...quotes.map(q => (q.zitat || '').length * 2)) : OVERLAP;
  const chunk = Math.max(CHUNK, overlap * 2);
  const offen = () => quotes.some((q, i) => found[i] == null && q.zitat);
  for (let i = 0; i < pages.length && offen(); i += BATCH) {
    const batch = pages.slice(i, i + BATCH);
    const loaded = new Map((await contentStore.loadPagesBatch(
      batch.map(p => ({ id: p.id })), null, { onError: () => null })).filter(Boolean).map(p => [p.id, p]));
    for (const p of batch) {
      await pace();
      const text = htmlToPlainText(loaded.get(p.id)?.html || '');
      for (let from = 0; from < text.length; from += chunk - overlap) {
        await pace();
        const norm = normalizeForQuoteMatch(text.slice(from, from + chunk));
        const hay = { text: norm, dense: exact ? _dense(norm) : '', at: null };
        for (const [n, q] of quotes.entries()) {
          if (found[n] != null || !q.zitat) continue;
          await pace();
          if (!stands(n, hay)) continue;
          if (q.chapter_id == null || q.chapter_id === p.chapter_id) found[n] = p.id;
          else elsewhere[n] ??= p.id;
        }
        if (from + chunk >= text.length) break;
      }
    }
  }
  return found.map((id, n) => id ?? elsewhere[n]);
}

module.exports = { locateQuotes };
