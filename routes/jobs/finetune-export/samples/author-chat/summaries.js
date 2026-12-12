'use strict';
// Inhaltsangaben je Abschnitt (page_summaries, docs/inhaltsangaben.md) als
// Inhaltsquelle des Finetune-Exports. Die Angabe ist eine neutrale Verdichtung des
// Texts, keine Bewertung — sie füllt Lücken, wo die Analyse nichts liefert:
// Kapitel ohne Ereignisse (core-facts/chapter-summaries.js), Szenen ohne
// verknüpftes Ereignis (scenes.js), Rückblick vor einem Kapitelanfang (scene.js).
// Nie als Frage nach einem Abschnitt: die Gliederung ist Werkstattwissen, kein
// Leserwissen (routes/jobs/CLAUDE.md, Finetune-Export).
//
// Nur frische Angaben: eine veraltete beschreibt einen Text, den es so nicht mehr gibt.

/** Frische Angabe eines Abschnitts oder null. */
function freshSummary(summaryById, pageId) {
  const s = summaryById?.get(pageId);
  return s && !s.stale && s.inhalt ? s : null;
}

/** Inhalt eines Kapitels aus den Angaben seiner Abschnitte — nur wenn jeder
 *  Abschnitt eine frische Angabe hat (eine Lücke wäre fehlende Handlung). '' sonst. */
function chapterSummaryText(ctx, chapterKey) {
  const pages = ctx.pagesByChapter?.get(chapterKey) || [];
  const parts = pages.map(p => freshSummary(ctx.summaryById, p.id)?.inhalt);
  if (!parts.length || parts.some(x => !x)) return '';
  return parts.join(' ');
}

/** «Bisher»-Rückblick fürs Kapitel nach `prevKey`: die letzten frischen Angaben des
 *  Vorgängerkapitels bis `maxChars` (das Ende zählt mehr als der Anfang). '' = keine. */
function previousChapterRecap(ctx, prevKey, maxChars = 600) {
  const pages = ctx.pagesByChapter?.get(prevKey) || [];
  const out = [];
  let used = 0;
  for (let i = pages.length - 1; i >= 0; i--) {
    const s = freshSummary(ctx.summaryById, pages[i].id);
    if (!s) continue;
    if (used + s.inhalt.length + 1 > maxChars) break;
    out.unshift(s.inhalt);
    used += s.inhalt.length + 1;
  }
  return out.join(' ');
}

module.exports = { freshSummary, chapterSummaryText, previousChapterRecap };
