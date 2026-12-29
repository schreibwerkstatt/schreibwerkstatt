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

/** `quotes`: [{ zitat, chapter_id? }] → je Zitat die page_id oder null. Ein Treffer im
 *  genannten Kapitel geht vor, sonst gilt der erste in Leseordnung. */
async function locateQuotes(bookId, quotes) {
  const contentStore = require('./content-store');
  const pages = await contentStore.listPages(bookId, null);
  const elsewhere = quotes.map(() => null);
  const found = quotes.map(() => null);
  const pace = createPacer();
  const offen = () => quotes.some((q, i) => found[i] == null && q.zitat);
  for (let i = 0; i < pages.length && offen(); i += BATCH) {
    const batch = pages.slice(i, i + BATCH);
    const loaded = new Map((await contentStore.loadPagesBatch(
      batch.map(p => ({ id: p.id })), null, { onError: () => null })).filter(Boolean).map(p => [p.id, p]));
    for (const p of batch) {
      await pace();
      const text = htmlToPlainText(loaded.get(p.id)?.html || '');
      for (let from = 0; from < text.length; from += CHUNK - OVERLAP) {
        await pace();
        const hay = normalizeForQuoteMatch(text.slice(from, from + CHUNK));
        quotes.forEach((q, n) => {
          if (found[n] != null || !q.zitat || !quoteFoundIn(q.zitat, hay, { strict: true })) return;
          if (q.chapter_id == null || q.chapter_id === p.chapter_id) found[n] = p.id;
          else elsewhere[n] ??= p.id;
        });
        if (from + CHUNK >= text.length) break;
      }
    }
  }
  return found.map((id, n) => id ?? elsewhere[n]);
}

module.exports = { locateQuotes };
