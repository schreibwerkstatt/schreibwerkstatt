'use strict';
// Buchtext und Buchblock der Komplettanalyse-Familie — ein Bau für alle Leser.
//
// Komplettanalyse (P1 Single-Pass, P3b, Coverage-Audit), Erzählprofil und Kontinuität
// schicken den Buchtext als denselben 1h-System-Block (geteilter Präfix, kein Schema).
// Nur ein byte-identischer Block wird aus dem Cache gelesen; jede Abweichung, auch ein
// anders bereinigtes Leerzeichen, schreibt das ganze Buch neu (~500K Tokens zum doppelten
// Input-Preis). Darum gibt es die Aufbereitung genau einmal, hier.
// Gegated: tests/unit/komplett-book-block.test.mjs.

const { groupByChapter, buildSinglePassBookText, cleanPageTextForAi, bookTextOpts } = require('../shared');

// Text-Optionen fuer jeden Seitenlader der Komplettanalyse (loader.js#loadPageContents)
// und den Delta-Vergleich: Nachrichtenverlaeufe mit Zeilenart, Marken in der
// Buchsprache (docs/nachrichtenverlauf.md). Ein Ort, damit Lauf und Delta denselben
// Text sehen — sonst zaehlte jede Seite mit Verlauf als geaendert.
function komplettTextOpts(bookId, userEmail) {
  return { msgRows: true, ...bookTextOpts(bookId, userEmail || null) };
}

/**
 * Baut den System-Block mit dem Buchtext, der über mehrere Claude-Calls gecached wird.
 * Byte-identische Formatierung in Phase 1 Pass A/B und Phase 8 Kontinuität,
 * damit der Cache-Prefix-Match greift (erster cache_control-Breakpoint).
 */
function buildBookSystemBlockText(bookName, pageCount, fullBookText) {
  return `Buch: «${bookName}»\n\nBuchtext (${pageCount} Abschnitte):\n\n${fullBookText}`;
}

/** Multi-Pass-Pendant zu buildBookSystemBlockText: der Kapiteltext eines Chunks als
 *  vorderster System-Block, damit Basis- und Gap-Pass desselben Chunks ihn aus dem
 *  Cache lesen statt ihn im User-Turn je Pass neu zu bezahlen. */
function buildChapterSystemBlockText(bookName, chapterName, pageCount, chText) {
  return `Buch: «${bookName}»\n\nKapitel «${chapterName}» (${pageCount} Abschnitte):\n\n${chText}`;
}

/**
 * Bereitet geladene Abschnitte für die Calls auf. Bei Cloud-Modellen werden Entities,
 * Zero-Width-Zeichen, weiche Trennstriche und doppelte Leerzeichen entfernt; das mutiert
 * `pageContents` absichtlich, damit Multi-Pass-Chunks und Belegprüfungen denselben
 * Text sehen wie der Buchblock.
 * @returns {{ totalChars: number, groupOrder: string[], groups: Map, fullBookText: string }}
 */
function prepareBookText(pageContents, { cloud, log } = {}) {
  if (cloud) {
    let savedChars = 0;
    for (const p of pageContents) {
      const before = p.text.length;
      p.text = cleanPageTextForAi(p.text);
      savedChars += before - p.text.length;
    }
    if (savedChars > 0) log?.info(`Buchtext-Preprocessing ${savedChars} Zeichen entfernt (Entities/Whitespace/ZWS).`);
  }
  const totalChars = pageContents.reduce((s, p) => s + p.text.length, 0);
  const { groupOrder, groups } = groupByChapter(pageContents);
  return { totalChars, groupOrder, groups, fullBookText: buildSinglePassBookText(groups, groupOrder) };
}

/** Der geteilte 1h-Buchblock — vorderster System-Block jedes Calls, der das Buch liest. */
function bookSystemBlock(bookName, pageCount, fullBookText) {
  return { text: buildBookSystemBlockText(bookName, pageCount, fullBookText), ttl: '1h', sharedPrefix: true };
}

module.exports = { komplettTextOpts, prepareBookText, bookSystemBlock, buildChapterSystemBlockText };
