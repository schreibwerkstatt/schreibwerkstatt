// Unit: Finetune-Export, Sampler-Korrekturen (docs/finetuning.md):
// Wendepunkte nach Ereignisdatum sortiert, Porträt-Satz in Buchsprache,
// Erwähnungen ohne Gross-/Kleinschreibung, «Sonstige Abschnitte» (Schlüssel 0)
// nie als Kapitel, gleichnamige Kapitel per ID getrennt, Tabellen als Zeilentext,
// KI-Fragevarianten behalten Rolle und Jahr, Genitiv «Herrn Kochs»,
// Abschnittsanfang als Abschnitt erfragt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { turningPoints } = require('../../routes/jobs/finetune-export/samples/core-facts/core-set.js');
const { buildCoreFactSamples } = require('../../routes/jobs/finetune-export/samples/core-facts/index.js');
const { countMentions } = require('../../routes/jobs/finetune-export/samples/core-facts/figures.js');
const { buildChapterCore } = require('../../routes/jobs/finetune-export/samples/core-facts/events.js');
const { makeCoreHelpers } = require('../../routes/jobs/finetune-export/samples/core-facts/variants.js');
const { buildTimelineReverse } = require('../../routes/jobs/finetune-export/samples/core-facts/timeline.js');
const { keepsQuestion } = require('../../routes/jobs/finetune-export/samples/core-facts/ai-paraphrase.js');
const { buildStyleSamples } = require('../../routes/jobs/finetune-export/samples/style.js');
const { buildSceneSamples } = require('../../routes/jobs/finetune-export/samples/scene.js');
const { buildVerbatimSamples } = require('../../routes/jobs/finetune-export/samples/verbatim.js');
const { buildOpeningSamples } = require('../../routes/jobs/finetune-export/samples/openings.js');
const { summarizeTableBlocks } = require('../../lib/html-text.js');

// ── Wendepunkte ─────────────────────────────────────────────────────────

test('Wendepunkte: chronologisch nach Jahr/Monat/Tag des Ereignisses, nicht nach dem formatierten Datum', () => {
  const f = { pk: 1, fig_id: 'f1', name: 'Stefan' };
  const evs = new Map([[1, [
    { subtyp: 'wendepunkt', typ: 'persoenlich', ereignis: 'Umzug nach Bern', datum: '12. März 1999', datum_year: 1999, datum_month: 3, datum_day: 12, bedeutung: 'Er beginnt neu.' },
    { subtyp: 'wendepunkt', typ: 'persoenlich', ereignis: 'Lehrabschluss', datum: 'August 1998', datum_year: 1998, datum_month: 8, bedeutung: 'Er ist frei.' },
    { subtyp: 'wendepunkt', typ: 'persoenlich', ereignis: 'Erste Stelle', datum: '1999', datum_year: 1999 },
  ]]]);
  const tps = turningPoints(f, ['Stefan'], evs, false);
  assert.deepEqual(tps.map(t => t.text), ['Lehrabschluss', 'Erste Stelle', 'Umzug nach Bern']);
});

// ── Porträt und Erwähnungen ─────────────────────────────────────────────

test('Porträt ohne Rolle: Einleitungssatz in der Buchsprache', () => {
  const figs = [{ fig_id: 'f1', pk: 1, name: 'Anna', geschlecht: 'weiblich', beruf: 'Teacher' }];
  const ctx = {
    langIsEn: true, displayName: 'The Book', unifiedSys: 'S', samples: [], counts: {},
    opts: { valSeed: 0, factParaphrases: 4, maxVariantsPerFact: 5, minMentions: 1, corePerTier: { main: 5, side: 3, minor: 3 } },
    figRows: figs, figById: new Map(figs.map(f => [f.fig_id, f])), figRelRows: [],
    pageContents: [{ id: 1, text: 'Anna was there. Anna left.' }], eventsByFigPk: new Map(),
    appearancesByFigPk: new Map(), figsByLocPk: new Map(), locRows: [],
    events: [], chapterKeys: [], chapterNameByKey: new Map(),
  };
  buildCoreFactSamples(ctx);
  const answers = ctx.samples.filter(s => s.task === 'figureCore').map(s => s.messages[2].content);
  assert.ok(answers.length, 'Porträt entsteht');
  for (const a of answers) assert.doesNotMatch(a, /gehört zu den Figuren/, a);
  assert.ok(answers.some(a => a.includes('Anna is one of the characters in «The Book».')), answers.join('\n'));
});

test('Erwähnungen: Namen ohne Gross-/Kleinschreibung wie nameRegex', () => {
  const m = countMentions([{ fig_id: 'a', name: 'Anna' }], [{ text: 'ANNA rief. Dann kam Anna.' }]);
  assert.equal(m.get('a'), 2);
});

// ── «Sonstige Abschnitte» ist kein Kapitel ──────────────────────────────

const para = (tag, n) => Array.from({ length: n }, (_, i) => `${tag} geht durch die Strasse Nummer ${i} und denkt an den langen Winter.`).join(' ');
const pageText = (tag) => [para(tag + ' A', 5), para(tag + ' B', 5), para(tag + ' C', 5), para(tag + ' D', 5)].join('\n\n');

function streamCtx() {
  const pages = [
    { id: 1, chapter_id: null, chapter: null, title: 'Vorwort', text: pageText('Vorwort eins') },
    { id: 2, chapter_id: null, chapter: null, title: 'Nachwort', text: pageText('Nachwort zwei') },
    { id: 3, chapter_id: 10, chapter: 'Ankunft', title: 'S3', text: pageText('Anna drei') },
    { id: 4, chapter_id: 10, chapter: 'Ankunft', title: 'S4', text: pageText('Anna vier') },
    { id: 5, chapter_id: 20, chapter: 'Abschied', title: 'S5', text: pageText('Ben fünf') },
  ];
  const pagesByChapter = new Map();
  for (const p of pages) {
    const k = p.chapter_id ?? 0;
    if (!pagesByChapter.has(k)) pagesByChapter.set(k, []);
    pagesByChapter.get(k).push(p);
  }
  const chapterKeys = [0, 10, 20];
  return {
    langIsEn: false, unifiedSys: 'S', samples: [], counts: { style: 0, scene: 0, verbatim: 0 }, bookName: 'Buch',
    opts: { valSeed: 0, minChars: 100, maxChars: 2000, maxFullChars: 8000, fulltext: true, maxAnswerChars: {}, biasBoost: 1 },
    pageContents: pages, pagesByChapter, chapterKeys,
    chapterNameByKey: new Map([[0, 'Sonstige Abschnitte'], [10, 'Ankunft'], [20, 'Abschied']]),
    chapterFullTextByKey: new Map(chapterKeys.map(k => [k, pagesByChapter.get(k).map(p => p.text).join('\n\n')])),
    pageTextById: new Map(pages.map(p => [p.id, p.text])), pageChapterById: new Map(pages.map(p => [p.id, p.chapter || ''])),
    sceneRows: [], figsByScene: new Map(), locsByScene: new Map(), figById: new Map(), locById: new Map(),
    figRows: [], locRows: [], appearancesByFigPk: new Map(), chaptersByLocPk: new Map(), summaryById: new Map(),
  };
}

test('Schlüssel 0: kein Kapitel-Sample in Stil, Szene und Verbatim, Abschnitte bleiben', () => {
  const ctx = streamCtx();
  buildStyleSamples(ctx);
  buildSceneSamples(ctx);
  buildVerbatimSamples(ctx);
  const ids = ctx.samples.map(s => s.id);
  const bad = ids.filter(id => /^(chapTrans\|0\||chapTrans\|\d+\|0$|chapWin\|0\||chapOpen\|0$|chapFull\|0$|chapFullChunk\|0\||chapCont\|0\||chapBridge\|0$|verbChap\|0)/.test(id));
  assert.deepEqual(bad, []);
  assert.ok(!ctx.samples.some(s => s.messages.some(m => /Sonstige Abschnitte/.test(m.content))), 'Pseudo-Kapitel nie im Text');
  assert.ok(!ids.includes('pageMulti|2'), 'keine Folge Vorwort → Nachwort');
  assert.ok(!ids.includes('chapBridge|10'), 'erstes echtes Kapitel ohne Vorgänger');
  assert.ok(ids.includes('chapBridge|20') && ids.includes('chapTrans|10|20'), 'echte Kapitel bleiben');
  assert.ok(ids.some(id => id.startsWith('verbPage|1')) && ids.some(id => id.startsWith('page|2')), 'Abschnitte ohne Kapitel bleiben Abschnitts-Samples');
});

// ── Gleichnamige Kapitel ────────────────────────────────────────────────

test('Kapitelinhalt: gleichnamige Kapitel per ID getrennt, nur das erste bekommt die Karte', () => {
  const S = { fig_id: 'f1', name: 'Stefan' };
  const pages = [{ id: 1, chapter_id: 1, chapter: 'Prolog' }, { id: 2, chapter_id: 2, chapter: 'Prolog' }];
  const ev = (i, t, y, pid) => ({ i, ereignis: t, datum: String(y), year: y, figs: [S], pageIds: [pid], kapitel: ['Prolog'], bedeutung: '' });
  const ctx = {
    langIsEn: false, displayName: 'Buch', unifiedSys: 'S', samples: [], counts: {}, opts: { valSeed: 0, factParaphrases: 4, maxVariantsPerFact: 5 },
    events: [ev(0, 'Abreise aus Olten', 1980, 1), ev(1, 'Ankunft in Genua', 1981, 1), ev(2, 'Brand im Hafen', 2001, 2), ev(3, 'Rückkehr nach Olten', 2002, 2)],
    chapterKeys: [1, 2], chapterNameByKey: new Map([[1, 'Prolog'], [2, 'Prolog']]),
    pageContents: pages, pagesByChapter: new Map([[1, [pages[0]]], [2, [pages[1]]]]),
    pageChapterById: new Map([[1, 'Prolog'], [2, 'Prolog']]), tierByFig: new Map([['f1', 'main']]),
  };
  buildChapterCore(ctx, makeCoreHelpers(ctx).emitCard);
  const all = ctx.samples.filter(s => s.factId?.startsWith('chap:Prolog')).map(s => s.messages[2].content).join(' ');
  assert.match(all, /Abreise aus Olten/);
  assert.doesNotMatch(all, /Brand im Hafen|Rückkehr nach Olten/, 'Ereignisse des zweiten «Prolog» nie in der Karte des ersten');
  assert.equal(ctx.chapterMismatches.length, 0);
});

test('Kapitelanfang: Besetzung per Kapitel-ID, gleichnamige Kapitel ohne vermischte Besetzung', () => {
  const ctx = streamCtx();
  ctx.chapterNameByKey = new Map([[0, 'Sonstige Abschnitte'], [10, 'Prolog'], [20, 'Prolog']]);
  ctx.figRows = [{ pk: 1, fig_id: 'f1', name: 'Anna' }, { pk: 2, fig_id: 'f2', name: 'Ben' }];
  ctx.appearancesByFigPk = new Map([[1, ['Prolog']], [2, ['Prolog']]]);
  buildSceneSamples(ctx);
  const open = (k) => ctx.samples.find(s => s.id === 'chapOpen|' + k).messages[1].content;
  assert.doesNotMatch(open(10), /Figuren:/, 'Name trägt zwei Kapitel: keine Besetzung über den Namen');
  const ctx2 = streamCtx();
  ctx2.chapterNameByKey = ctx.chapterNameByKey;
  ctx2.figNamesByChapterId = new Map([[10, ['Anna']], [20, ['Ben']]]);
  buildSceneSamples(ctx2);
  const open2 = (k) => ctx2.samples.find(s => s.id === 'chapOpen|' + k).messages[1].content;
  assert.match(open2(10), /Figuren: Anna$/m);
  assert.match(open2(20), /Figuren: Ben$/m);
});

// ── Tabellen als Zeilentext ─────────────────────────────────────────────

test('Tabellen: `rows` gibt Zeilentext ohne Marke, Standard bleibt die Kurzform', () => {
  const t = '<p>Vor</p><table><caption>Preise</caption><tr><th>Name</th><th>Alter</th></tr><tr><td>Anna</td><td>12</td></tr></table><p>Nach</p>';
  assert.match(summarizeTableBlocks(t), /\[Tabelle 2×2: Preise — Kopf: Name \| Alter\]/);
  const rows = summarizeTableBlocks(t, { rows: true });
  assert.doesNotMatch(rows, /\[Tabelle|Kopf:/);
  assert.match(rows, /Preise\nName \| Alter\nAnna \| 12/);
});

// ── KI-Fragevarianten ───────────────────────────────────────────────────

test('KI-Fragevarianten: Rolle, Geschlecht der Rolle und Jahr bleiben', () => {
  const names = ['Stefan', 'Renate', 'Gisela'];
  assert.ok(!keepsQuestion('Wer ist Stefans Vater?', 'Wer ist Stefans Mutter?', names), 'Mutter → Vater');
  assert.ok(!keepsQuestion('Wer ist Stefans Schwiegermutter?', 'Wer ist Stefans Mutter?', names), 'entfernte Verwandtschaft neu');
  assert.ok(!keepsQuestion('Wer ist Stefans Vater?', 'Wer sind Stefans Eltern?', names), 'Eltern → Vater');
  assert.ok(!keepsQuestion('Wer ist eigentlich Stefans Bruder?', 'Wer ist Stefan?', names), 'neue Rolle');
  assert.ok(!keepsQuestion('Was erlebt Stefan 1985?', 'Was erlebt Stefan 1984?', names), 'anderes Jahr');
  assert.ok(!keepsQuestion('Was erlebt Stefan?', 'Was erlebt Stefan 1984?', names), 'Jahr fehlt');
  assert.ok(keepsQuestion('Was passiert 1984 mit Stefan?', 'Was erlebt Stefan 1984?', names));
  assert.ok(keepsQuestion('Wie heisst Stefans Mutter?', 'Wer ist Stefans Mutter?', names));
  assert.ok(keepsQuestion('Wer ist Stefans Frau?', 'Wer ist Stefans Ehefrau?', names));
  assert.ok(keepsQuestion('Wie heissen die Eltern von Stefan?', 'Wer sind Stefans Eltern?', names));
  assert.ok(keepsQuestion("What is the name of Stefan's mother?", "Who is Stefan's mother?", names));
  assert.ok(!keepsQuestion("Who is Stefan's father?", "Who is Stefan's mother?", names));
  assert.ok(keepsQuestion('What kind of person is Stefan?', 'Who is Stefan?', names), '«kind» ist im Englischen keine Rolle');
  // Warum-Fragen: Vorlage ist ein Ereignistitel, geprüft werden nur Namen.
  assert.ok(keepsQuestion('Warum heiratet Stefan Renate?', 'Hochzeit von Stefan und Renate Stefan', names, { facts: false }));
});

// ── Genitiv ─────────────────────────────────────────────────────────────

test('Zeitstrahl: Genitiv aus words.js («Herrn Kochs Leben»)', () => {
  const F = { fig_id: 'f7', name: 'Herr Koch', names: ['Herr Koch'] };
  const ctx = {
    langIsEn: false, figRows: [{ fig_id: 'f7', name: 'Herr Koch' }], samples: [], counts: {}, unifiedSys: 'S',
    opts: { valSeed: 1, factParaphrases: 8, maxVariantsPerFact: 8 }, tierByFig: new Map([['f7', 'side']]), figNameInfo: new Map(),
    events: [{ i: 1, ereignis: 'Herr Koch zieht nach Olten', year: 1975, figs: [F] }],
  };
  buildTimelineReverse(ctx, makeCoreHelpers(ctx).emitCard);
  const qs = ctx.samples.filter(s => s.factId === 'fig:f7:year:1975').map(s => s.messages[1].content);
  assert.ok(qs.length, 'Figur-Jahr-Fragen entstehen');
  assert.ok(!qs.some(q => /Herr Kochs/.test(q)), qs.join(' | '));
  assert.ok(qs.some(q => q === 'Was geschieht im Jahr 1975 in Herrn Kochs Leben?'), qs.join(' | '));
});

// ── Abschnittsanfang ────────────────────────────────────────────────────

test('Anfänge: die Jahr-Bitte nennt einen Abschnitt, nie ein Kapitel', () => {
  for (const langIsEn of [false, true]) {
    const text = 'Anna stand am Fenster und sah hinaus auf den Hof, wo der Regen in Pfützen lief. '.repeat(6);
    const ctx = {
      samples: [], counts: { scene: 0 }, unifiedSys: 'S', langIsEn,
      pageContents: [{ id: 1, chapter_id: 10, chapter: 'Ankunft', title: 'S1', text }],
      figRows: [{ fig_id: 'f1', name: 'Anna' }], sceneRows: [], opts: { valSeed: 0, maxChars: 2000, maxAnswerChars: {} },
      figNameInfo: new Map(), tierByFig: new Map([['f1', 'main']]),
      events: [{ year: 1996, pageIds: [1], figs: [{ fig_id: 'f1' }], ereignis: 'Umzug' }],
    };
    buildOpeningSamples(ctx);
    const prompts = ctx.samples.map(s => s.messages[1].content);
    assert.ok(prompts.some(q => /1996/.test(q)), prompts.join(' | '));
    assert.ok(!prompts.some(q => /Kapitel über|chapter about/.test(q)), prompts.join(' | '));
  }
});
