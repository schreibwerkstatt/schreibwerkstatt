// Unit: Inhaltsangaben je Abschnitt im Finetune-Export (docs/finetuning.md):
// Kapitelinhalt nur für Kapitel ohne Ereignis-Karte und nur bei voller, frischer
// Abdeckung; Szenen ohne Ereignis aus der Angabe ihres Abschnitts (nur bei einer
// Szene je Abschnitt, nie verbatim); «Bisher»-Rückblick vor dem Kapitelanfang.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildChapterCore } = require('../../routes/jobs/finetune-export/samples/core-facts/events.js');
const { buildChapterSummaryCore } = require('../../routes/jobs/finetune-export/samples/core-facts/chapter-summaries.js');
const { makeCoreHelpers } = require('../../routes/jobs/finetune-export/samples/core-facts/variants.js');
const { chapterSummaryText, previousChapterRecap } = require('../../routes/jobs/finetune-export/samples/author-chat/summaries.js');
const { buildSceneQASamples } = require('../../routes/jobs/finetune-export/samples/author-chat/scenes.js');
const { buildSceneSamples } = require('../../routes/jobs/finetune-export/samples/scene.js');

const page = (id, k, chapter, text = 'Ein Satz. '.repeat(60)) => ({ id, chapter_id: k, chapter, title: 'S' + id, text });

function baseCtx(summaries) {
  const pages = [page(1, 10, 'Ankunft'), page(2, 10, 'Ankunft'), page(3, 20, 'Abschied'), page(4, 30, 'Nachspiel')];
  const pagesByChapter = new Map();
  for (const p of pages) { if (!pagesByChapter.has(p.chapter_id)) pagesByChapter.set(p.chapter_id, []); pagesByChapter.get(p.chapter_id).push(p); }
  return {
    langIsEn: false, displayName: 'Buch', unifiedSys: 'S', samples: [], counts: { scene: 0, authorChat: 0 },
    opts: { valSeed: 0, factParaphrases: 4, maxVariantsPerFact: 5, maxChars: 2000, minChars: 200, maxFullChars: 8000, fulltext: false },
    pageContents: pages, pagesByChapter, chapterKeys: [10, 20, 30],
    chapterNameByKey: new Map([[10, 'Ankunft'], [20, 'Abschied'], [30, 'Nachspiel']]),
    chapterFullTextByKey: new Map([[10, pages[0].text + pages[1].text], [20, pages[2].text], [30, pages[3].text]]),
    pageChapterById: new Map(pages.map(p => [p.id, p.chapter])), pageTextById: new Map(pages.map(p => [p.id, p.text])),
    summaryById: new Map(Object.entries(summaries).map(([k, v]) => [Number(k), v])),
    events: [], tierByFig: new Map(),
  };
}

test('Kapitelinhalt: nur volle frische Abdeckung, nie neben einer Ereignis-Karte', () => {
  const ctx = baseCtx({
    1: { inhalt: 'Anna kommt am Bahnhof an.', stale: false },
    2: { inhalt: 'Sie sucht ihren Bruder im Dorf.', stale: false },
    3: { inhalt: 'Anna verlässt das Dorf.', stale: true },
    4: { inhalt: 'Ben schreibt einen Brief an Anna.', stale: false },
  });
  assert.equal(chapterSummaryText(ctx, 10), 'Anna kommt am Bahnhof an. Sie sucht ihren Bruder im Dorf.');
  assert.equal(chapterSummaryText(ctx, 20), '', 'veraltete Angabe → keine');
  ctx.chaptersWithCore = new Set(['Nachspiel']); // hätte eine Ereignis-Karte
  buildChapterSummaryCore(ctx, makeCoreHelpers(ctx).emitCard);
  const ids = new Set(ctx.samples.map(s => s.factId));
  assert.deepEqual([...ids], ['chapSum:Ankunft']);
  const s = ctx.samples[0];
  assert.equal(s.task, 'chapterCore');
  assert.equal(s.unit, 'chap:Ankunft');
  assert.ok(s.core);
  assert.match(s.messages[1].content, /«Ankunft»/);
  assert.match(s.messages[2].content, /Anna kommt am Bahnhof an\. Sie sucht ihren Bruder im Dorf\./);
});

test('Kapitelinhalt: buildChapterCore meldet seine Kapitel, die Angaben füllen nur den Rest', () => {
  const ctx = baseCtx({ 1: { inhalt: 'Anna kommt an.', stale: false }, 2: { inhalt: 'Sie sucht Ben.', stale: false } });
  const ev = (i, t) => ({ i, ereignis: t, datum: '1990', year: 1990, figs: [], pageIds: [1], kapitel: ['Ankunft'], bedeutung: '' });
  ctx.events = [ev(0, 'Ankunft am Bahnhof'), ev(1, 'Suche im Dorf')];
  const { emitCard } = makeCoreHelpers(ctx);
  buildChapterCore(ctx, emitCard);
  assert.ok(ctx.chaptersWithCore.has('Ankunft'));
  const before = ctx.samples.length;
  buildChapterSummaryCore(ctx, emitCard);
  assert.ok(!ctx.samples.slice(before).some(s => s.factId === 'chapSum:Ankunft'));
});

test('Szene ohne Ereignis: Angabe des Abschnitts, nur bei einer Szene, nie verbatim', () => {
  const ctx = baseCtx({
    1: { inhalt: 'Anna kommt am Bahnhof an und sucht Ben.', stale: false },
    3: { inhalt: 'Abschied am Bahnhof von Ben und Anna.', stale: false },
    4: { inhalt: 'Kurzer Text.', stale: false, verbatim: true },
  });
  Object.assign(ctx, {
    sceneRows: [
      { id: 1, titel: 'Ankunft', page_id: 1 },
      { id: 3, titel: 'Abschied A', page_id: 3 }, { id: 4, titel: 'Abschied B', page_id: 3 },
      { id: 5, titel: 'Brief', page_id: 4 },
    ],
    figsByScene: new Map(), locsByScene: new Map(), figById: new Map(), locById: new Map(), eventsBySceneId: new Map(),
    sceneQuestions: ['Was passiert in «{titel}»?'], PARAPHRASES: 1,
    pickVariants: () => [0],
    pushQA: (id, q, a) => ctx.samples.push({ id, q, a }),
  });
  buildSceneQASamples(ctx);
  const qa = ctx.samples.filter(s => s.id.startsWith('authorChat|scene|'));
  assert.deepEqual(qa.map(s => s.id), ['authorChat|scene|1|0']);
  assert.match(qa[0].a, /^In «Ankunft»: Anna kommt am Bahnhof an und sucht Ben\./);
});

test('Kapitelanfang: «Bisher» aus den letzten Angaben des Vorgängerkapitels', () => {
  const ctx = baseCtx({
    1: { inhalt: 'Anna kommt an.', stale: false },
    2: { inhalt: 'Sie findet Bens Zimmer leer.', stale: false },
  });
  assert.equal(previousChapterRecap(ctx, 10), 'Anna kommt an. Sie findet Bens Zimmer leer.');
  assert.equal(previousChapterRecap(ctx, 10, 30), 'Sie findet Bens Zimmer leer.', 'das Ende zählt mehr');
  Object.assign(ctx, {
    bookName: 'Buch', bookIdInt: 1, userEmail: 'x@test.dev', sceneRows: [], figsByScene: new Map(), locsByScene: new Map(),
    figById: new Map(), locById: new Map(), figRows: [], locRows: [], appearancesByFigPk: new Map(), chaptersByLocPk: new Map(),
  });
  buildSceneSamples(ctx);
  const open = ctx.samples.find(s => s.id === 'chapOpen|20');
  assert.ok(open, 'Kapitelanfang «Abschied»');
  assert.match(open.messages[1].content, /Bisher: Anna kommt an\. Sie findet Bens Zimmer leer\./);
  assert.doesNotMatch(ctx.samples.find(s => s.id === 'chapOpen|10').messages[1].content, /Bisher:/);
});

test('Kapitelinhalt: gleichnamige Kapitel → keine zweite Karte mit widersprechender Antwort', () => {
  const ctx = baseCtx({
    1: { inhalt: 'Anna kommt am Bahnhof an.', stale: false },
    2: { inhalt: 'Sie sucht ihren Bruder im Dorf.', stale: false },
    3: { inhalt: 'Anna verlässt das Dorf.', stale: false },
    4: { inhalt: 'Ben schreibt einen Brief an Anna.', stale: false },
  });
  ctx.chapterNameByKey.set(20, 'Ankunft'); // zweites Kapitel «Ankunft»
  buildChapterSummaryCore(ctx, makeCoreHelpers(ctx).emitCard);
  const ankunft = ctx.samples.filter(s => s.factId === 'chapSum:Ankunft');
  const answers = new Set(ankunft.map(s => s.messages[2].content.replace(/^Im Kapitel «Ankunft»: /, '')));
  assert.equal(answers.size, 1, `eine Antwort je Kapitelname, nicht ${[...answers].join(' | ')}`);
});
