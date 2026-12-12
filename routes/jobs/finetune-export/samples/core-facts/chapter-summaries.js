'use strict';
// Kapitelinhalt für Kapitel ohne Ereignis-Karte (events.js#buildChapterCore setzt
// `ctx.chaptersWithCore`): die Inhaltsangaben seiner Abschnitte in Lesereihenfolge
// (page_summaries, docs/inhaltsangaben.md). Ein Kapitel mit Ereignissen behält
// seine Karte — zwei Antworten auf «Was passiert im Kapitel X?» widersprächen sich
// im Wortlaut. Nur bei voller, frischer Abdeckung und wenn die Antwort in
// `maxChars` passt; sonst keine Karte (die Lücke wäre fehlende Handlung).

const { chapterSummaryText } = require('../author-chat/summaries');
const { CHAPTER_QUESTIONS: CQ } = require('./events');

function buildChapterSummaryCore(ctx, emitCard) {
  const { langIsEn, chapterKeys = [], chapterNameByKey, summaryById, opts } = ctx;
  if (!summaryById?.size) return;
  const q = CQ[langIsEn ? 'en' : 'de'];
  const maxChars = opts?.maxChars || 4000;
  const done = ctx.chaptersWithCore || new Set();
  // Karte und Frage hängen am Kapitelnamen: tragen zwei Kapitel denselben Namen,
  // bekommt nur das erste eine Karte — zwei Antworten auf dieselbe Frage widersprächen sich.
  const emitted = new Set();
  for (const k of chapterKeys) {
    if (k === 0) continue;
    const name = chapterNameByKey.get(k);
    if (!name || done.has(name) || emitted.has(name)) continue;
    const text = chapterSummaryText(ctx, k);
    if (!text || text.length > maxChars) continue;
    emitted.add(name);
    const answers = langIsEn
      ? [text, `In the chapter «${name}»: ${text}`]
      : [text, `Im Kapitel «${name}»: ${text}`];
    emitCard({ id: 'chapSum:' + name, kind: 'chapter', unit: 'chap:' + name, core: true, subject: name, fields: { kapitel: name } }, {
      task: 'chapterCore', questions: q.medium.map(t => t.replace('{k}', name)), answers, count: q.medium.length,
    });
  }
}

module.exports = { buildChapterSummaryCore };
