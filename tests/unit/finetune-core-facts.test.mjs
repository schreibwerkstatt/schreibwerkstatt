// Unit: Finetune-Export, Kernwissen der Figuren (docs/finetuning/kernwissen.md#kernwissen):
// Kurzporträt aus Bausteinen ohne «erlebt:» und ohne Weltgeschehen,
// Rollenfiguren ohne Beziehungsaufgaben, Deklination, Kernfakten der
// Hauptfiguren in vielen Varianten, Beruf und eigene Lebensereignisse,
// Kapitel-Zusammenfassungen ohne «Dann:»-Ketten, nur aus dem eigenen Kapitel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as relTypes from '../../public/js/book/beziehung-typen.js';
import { EXPORT_DEFAULTS } from '../../public/js/book/finetune-profiles.js';

const require = createRequire(import.meta.url);
const { buildCoreFactSamples } = require('../../routes/jobs/finetune-export/samples/core-facts/index.js');
const { declineName, fillCase, isRoleName } = require('../../routes/jobs/finetune-export/samples/core-facts/naming.js');
const { buildChapterCore } = require('../../routes/jobs/finetune-export/samples/core-facts/events.js');
const { makeCoreHelpers } = require('../../routes/jobs/finetune-export/samples/core-facts/variants.js');
const { isOwnLifeEvent, berufHead, jobInSentence, isSingleJob } = require('../../routes/jobs/finetune-export/samples/core-facts/words.js');
const { PORTRAIT_QUESTIONS } = require('../../routes/jobs/finetune-export/samples/core-facts/figures.js');
const { buildRefusalSamples } = require('../../routes/jobs/finetune-export/samples/reader/refusals.js');
const { makeReaderPush } = require('../../routes/jobs/finetune-export/samples/reader/push.js');
const { lintAnswer } = require('../../routes/jobs/finetune-export/lib/answer-lint.js');
const { coreFactVariants } = require('../../routes/jobs/finetune-export/lib/export-stats.js');
// Kleines Buch: drei Hauptfiguren-Erwähnungen genügen mit minMentions 1.
const FIGS = [
  { fig_id: 'fig_1', pk: 1, name: 'Stefan', typ: 'hauptfigur', geschlecht: 'männlich', beruf: 'Polymechaniker', beschreibung: 'Stefan ist als Kind unauffällig.' },
  { fig_id: 'fig_2', pk: 2, name: 'Renate', typ: 'hauptfigur', geschlecht: 'weiblich' },
  { fig_id: 'fig_3', pk: 3, name: 'Peter', typ: 'nebenfigur', geschlecht: 'männlich' },
  { fig_id: 'fig_4', pk: 4, name: 'Mario', typ: 'randfigur', geschlecht: 'männlich' },
  { fig_id: 'fig_5', pk: 5, name: 'Fahrer des Mercedes', kurzname: 'Fahrer', typ: 'randfigur', geschlecht: 'männlich' },
  { fig_id: 'fig_6', pk: 6, name: 'Dieter', typ: 'nebenfigur', geschlecht: 'männlich' },
  { fig_id: 'fig_7', pk: 7, name: 'Herr Koch (Primarlehrer)', kurzname: 'Herr Koch', typ: 'mentor', geschlecht: 'männlich' },
  { fig_id: 'fig_8', pk: 8, name: 'Herr Koch', kurzname: 'Koch', typ: 'randfigur', geschlecht: 'männlich' },
];
const EVENTS = new Map([
  [1, [
    { subtyp: 'geburt', typ: 'persoenlich', ereignis: 'Geburt von Stefan', datum: '1968', datum_year: 1968 },
    { subtyp: 'extern_wirtschaftlich', typ: 'extern', ereignis: 'Erste Ölpreiskrise mit autofreien Sonntagen', datum: '1973', bedeutung: 'Er erinnert sich an den Veloausflug.' },
    { subtyp: 'wendepunkt', typ: 'persoenlich', ereignis: 'Lehrbeginn als Polymechaniker im Stahlwerk Gerlafingen', datum: '1984', datum_year: 1984, bedeutung: 'Er will Wirksamkeit spüren.' },
  ]],
  [2, [{ subtyp: 'geburt', typ: 'persoenlich', ereignis: 'Geburt von Renate', datum: '1969', datum_year: 1969 }]],
  [3, [{ subtyp: 'geburt', typ: 'persoenlich', ereignis: 'Geburt von Peter', datum: '1940', datum_year: 1940 }]],
  [4, [{ subtyp: 'extern_kulturell', typ: 'extern', ereignis: 'Länderspiel Schweiz–Italien im Wankdorf Bern', datum: '17.10.1987' }]],
]);
function coreCtx(rows, opts = {}) {
  const text = FIGS.map(f => `${f.name} ${f.kurzname || ''}`).join(' ');
  const ctx = {
    langIsEn: false, displayName: 'Der Amoklauf', unifiedSys: 'S', samples: [], counts: {}, relTypes,
    opts: { valSeed: 0, factParaphrases: 4, maxVariantsPerFact: 5, minMentions: 1, corePerTier: { main: 5, side: 3, minor: 1 }, ...opts },
    figRows: FIGS, figById: new Map(FIGS.map(f => [f.fig_id, f])), figRelRows: rows,
    pageContents: [{ id: 1, text }], eventsByFigPk: EVENTS,
    appearancesByFigPk: new Map([[1, ['Der Vater']]]), figsByLocPk: new Map(), locRows: [],
    events: [], chapterKeys: [], chapterNameByKey: new Map(),
  };
  buildCoreFactSamples(ctx);
  return ctx;
}
const REL_ROWS = [
  { from_fig_id: 'fig_3', to_fig_id: 'fig_1', typ: 'kind', beschreibung: 'Der Sohn enttäuscht ihn.' },
  { from_fig_id: 'fig_1', to_fig_id: 'fig_2', typ: 'ehepartner', beschreibung: '' },
  { from_fig_id: 'fig_6', to_fig_id: 'fig_5', typ: 'untergebener', beschreibung: 'Er fährt Dieter durch die Stadt.' },
  { from_fig_id: 'fig_7', to_fig_id: 'fig_1', typ: 'schuetzling', beschreibung: 'Er bringt ihm das Lesen bei.' },
  { from_fig_id: 'fig_4', to_fig_id: 'fig_1', typ: 'bekannt', beschreibung: '' },
];

// ── Kurzporträt ───────────────────────────────────────────────────────

test('Kurzporträt: Bausteine statt «erlebt:», nur persönliche Wendepunkte, Varianten nach Bedeutung', () => {
  const ctx = coreCtx(REL_ROWS);
  const core = (id) => ctx.samples.filter(s => s.factId === `fig:${id}:core`);
  const stefan = core('fig_1').map(s => s.messages[2].content);
  assert.equal(stefan.length, 5, 'Hauptfigur: corePerTier.main');
  assert.equal(new Set(stefan).size, 5, 'verschiedene Antworten');
  assert.equal(core('fig_3').length, 3, 'Nebenfigur: corePerTier.side');
  assert.equal(core('fig_4').length, 1, 'Randfigur: corePerTier.minor');
  for (const s of ctx.samples.filter(x => x.task === 'figureCore')) {
    const a = s.messages[2].content;
    assert.doesNotMatch(a, /\berlebt:/, a);
    assert.doesNotMatch(a, /Ölpreiskrise|Länderspiel/, 'nie Weltgeschehen: ' + a);
    const sentences = a.split(/(?<=[.!?»])\s+(?=[A-ZÄÖÜ«])/).length;
    assert.ok(sentences >= 1 && sentences <= 4, `${sentences} Sätze: ${a}`);
  }
  assert.ok(stefan.every(a => /eine der Hauptfiguren/.test(a)), 'Rolle im Buch zuerst');
  assert.ok(stefan.some(a => /Gerlafingen/.test(a)), 'persönlicher Wendepunkt');
  assert.ok(stefan.some(a => /Renate/.test(a)), 'engste Beziehung');
  // Mario hat nur Weltgeschehen: kein Ereignis im Porträt.
  assert.doesNotMatch(core('fig_4')[0].messages[2].content, /Wankdorf/);
});

// ── Rollenfiguren ─────────────────────────────────────────────────────

test('Rollenfiguren: keine Beziehungs-, Attribut- oder Falschannahme-Aufgaben, mehrdeutige Namen ohne Kernwissen', () => {
  assert.ok(isRoleName('Fahrer des Mercedes'));
  assert.ok(isRoleName('Alfreds Vater', new Set(['alfred'])));
  assert.ok(isRoleName('madame_phantasma'));
  assert.ok(!isRoleName('Herr Koch (Primarlehrer)'));
  assert.ok(!isRoleName('Daniel Tannenberg'));
  const ctx = coreCtx(REL_ROWS);
  const touches = (s, re) => s.messages.some(m => re.test(m.content));
  const rel = ctx.samples.filter(s => s.task === 'relationCore' || s.task === 'figureAttr');
  assert.ok(!rel.some(s => touches(s, /Fahrer|Mercedes/)), 'Rollenfigur ohne Beziehung/Attribut');
  assert.ok(!rel.some(s => touches(s, /Koch/)), 'mehrdeutiger Name ohne Beziehung');
  assert.ok(!ctx.samples.some(s => /fig_7|fig_8/.test(s.factId || '')), '«Herr Koch» zweimal → kein Kernwissen');
  // Bekanntschaft ohne Beschreibung ist kein Fakt.
  assert.ok(!rel.some(s => touches(s, /Mario/)));
  // Rollenfigur im Porträt mit Artikel und Fall.
  const fahrer = ctx.samples.filter(s => s.factId === 'fig:fig_5:core');
  assert.ok(fahrer.length >= 1);
  assert.match(fahrer[0].messages[1].content, /(der|den|vom|dem) Fahrer des Mercedes/);
  assert.doesNotMatch(fahrer[0].messages[2].content, /^Fahrer des Mercedes/);
  // Falschannahmen nur zwischen benannten Figuren, generationsplausibel.
  const rctx = { ...ctx, samples: [], counts: { reader: 0 } };
  buildRefusalSamples(rctx, makeReaderPush(rctx));
  const fp = rctx.samples.filter(s => s.id.startsWith('refusal|falsePremise|rel|'));
  assert.ok(!fp.some(s => touches(s, /Fahrer|Koch/)), JSON.stringify(fp.map(s => s.messages[1].content)));
  // Peter (1940) ist Stefans Vater (1968): «Schwester/Bruder» wäre eine andere Generation.
  assert.ok(!fp.some(s => touches(s, /Peter ist nicht Stefans Bruder|Stefan ist nicht Peters Bruder/)));
  assert.ok(!fp.some(s => /(Bruder|Schwester)/.test(s.messages[1].content) && touches(s, /Peter/)));
});

test('Deklination: «Herr Koch» → «Herrn Koch», Rollen mit Artikel und Fall', () => {
  assert.equal(declineName('Herr Koch', 'dat'), 'Herrn Koch');
  assert.equal(declineName('Herr Koch', 'akk'), 'Herrn Koch');
  assert.equal(declineName('Herr Koch', 'nom'), 'Herr Koch');
  assert.equal(declineName('Herr Koch (Primarlehrer)', 'dat'), 'Herrn Koch', 'Klammerzusatz nie im Fliesstext');
  const m = { gender: 'm', role: true };
  assert.equal(declineName('Fahrer des Mercedes', 'nom', m), 'der Fahrer des Mercedes');
  assert.equal(declineName('Fahrer des Mercedes', 'dat', m), 'dem Fahrer des Mercedes');
  assert.equal(declineName('Rektor der Kantonsschule Olten', 'akk', m), 'den Rektor der Kantonsschule Olten');
  assert.equal(declineName('Knigge-Experte', 'dat', m), 'dem Knigge-Experten');
  assert.equal(declineName('Alte Frau an der Ziegelfeldstrasse', 'dat', { gender: 'f', role: true }), 'der alten Frau an der Ziegelfeldstrasse');
  assert.equal(fillCase('Erzähl mir kurz von {n:dat}.', 'Fahrer des Mercedes', m), 'Erzähl mir kurz vom Fahrer des Mercedes.');
  assert.equal(fillCase('Was weisst du über {n:akk}?', 'Herr Koch'), 'Was weisst du über Herrn Koch?');
  assert.equal(declineName('Fahrer des Mercedes', 'dat', { gender: 'n', role: true }), null, 'ohne Geschlecht keine Form');
});

// ── Kernfakten ──────────────────────────────────────────────────────────
function mainCtx() {
  const figs = [
    { fig_id: 'fig_1', pk: 1, name: 'Stefan', typ: 'hauptfigur', geschlecht: 'männlich', beruf: 'Polymechaniker, zuerst im Stahlwerk Gerlafingen', motivation: 'Er sucht Halt in festen Abläufen.' },
    { fig_id: 'fig_2', pk: 2, name: 'Renate', typ: 'hauptfigur', geschlecht: 'weiblich' },
    { fig_id: 'fig_3', pk: 3, name: 'Gisela', typ: 'nebenfigur', geschlecht: 'weiblich' },
  ];
  const ctx = {
    langIsEn: false, displayName: 'Der Amoklauf', unifiedSys: 'S', samples: [], counts: {}, relTypes,
    opts: { valSeed: 0, factParaphrases: 4, maxVariantsPerFact: 5, minMentions: 1, corePerTier: EXPORT_DEFAULTS.corePerTier, coreFactRepeat: 2 },
    figRows: figs, figById: new Map(figs.map(f => [f.fig_id, f])),
    figRelRows: [
      { from_fig_id: 'fig_1', to_fig_id: 'fig_2', typ: 'ehepartner', beschreibung: '' },
      { from_fig_id: 'fig_1', to_fig_id: 'fig_3', typ: 'elternteil', beschreibung: '' },
    ],
    pageContents: [{ id: 1, text: 'Stefan Renate Gisela' }],
    eventsByFigPk: new Map([[1, [
      { subtyp: 'geburt', ereignis: 'Geburt von Stefan', datum: '1968', datum_year: 1968 },
      { subtyp: 'wendepunkt', typ: 'persoenlich', ereignis: 'Lehrbeginn im Stahlwerk', datum: '1984', datum_year: 1984 },
      { subtyp: 'wendepunkt', typ: 'persoenlich', ereignis: 'Erster Kuss', datum: '1983', datum_year: 1983, datum_unsicher: 1 },
    ]]]),
    appearancesByFigPk: new Map([[1, ['Der Vater']]]), figsByLocPk: new Map(), locRows: [],
    events: [], chapterKeys: [], chapterNameByKey: new Map(),
  };
  buildCoreFactSamples(ctx);
  return ctx;
}

test('Kernfakten: ≥ 12 Porträt-Vorlagen, jeder Fakt in ≥ 8 Paaren, gleiche Rollenwörter', () => {
  assert.ok(PORTRAIT_QUESTIONS.de.core.length >= 12 && PORTRAIT_QUESTIONS.en.core.length >= 12);
  const ctx = mainCtx();
  const facts = ctx.coreFactsByFig.get('fig_1');
  const ids = facts.map(f => f.id);
  for (const id of ['rel:fig_1|fig_2', 'rel:fig_1|fig_3', 'fig:fig_1:beruf', 'fig:fig_1:geburt', 'fig:fig_1:kapitel', 'fig:fig_1:motiv']) assert.ok(ids.includes(id), id);
  assert.ok(ids.some(id => id.includes(':tp:')), 'Wendepunkt mit sicherem Jahr');
  assert.ok(!facts.some(f => /Erster Kuss/.test(f.label)), 'erschlossenes Jahr ist kein Kernfakt');
  const v = coreFactVariants(ctx.samples, ctx.coreFactsByFig, (id) => id);
  assert.ok(v.figures.fig_1.min >= 6 && v.figures.fig_1.median >= 8, JSON.stringify(v.figures.fig_1));
  const spouse = ctx.samples.filter(s => (s.factIds || [s.factId]).includes('rel:fig_1|fig_2'));
  const qs = spouse.map(s => s.messages.filter(m => m.role === 'user').map(m => m.content).join(' / '));
  assert.ok(qs.some(q => q === 'Wer ist Stefans Ehefrau?'), 'direkt');
  assert.ok(qs.some(q => /^Wessen Ehefrau ist Renate\?$/.test(q)), 'umgekehrt');
  assert.ok(qs.some(q => /^Ist Renate Stefans Ehefrau\?$/.test(q)), 'Ja/Nein');
  assert.ok(qs.some(q => /Familie/.test(q)), 'eingebettet');
  assert.ok(spouse.some(s => s.messages.length === 5), 'Mehrturn');
  assert.ok(spouse.filter(s => s.task === 'coreFact').every(s => /Ehefrau|Ehemann|verheiratet/.test(s.messages.at(-1).content)), 'gleiches Rollenwort');
  assert.ok(spouse.filter(s => s.messages.length === 3 && /^Ist /.test(s.messages[1].content)).every(s => /^Ja/.test(s.messages[2].content)));
  // Beruf: Kopf des freien Feldes, Werdegang als Variante.
  assert.equal(berufHead('Polymechaniker, zuerst im Stahlwerk Gerlafingen'), 'Polymechaniker');
  assert.ok(ctx.samples.some(s => /Stefan ist Polymechaniker – zuerst im Stahlwerk/.test(s.messages.at(-1).content)));
  // Geschützt und vom Antwort-Budget ausgenommen.
  assert.ok(ctx.samples.filter(s => s.task === 'coreFact').every(s => s.core && s.coreFact && s.tier === 'main'));
});

test('Beruf in der Falschannahme: nur Einzelbegriff, Adjektiv klein', () => {
  assert.equal(jobInSentence('Reformierter Pfarrer'), 'reformierter Pfarrer');
  assert.equal(isSingleJob('Bezirksschüler, Hockeyspieler, Mitgründer'), false);
  assert.equal(isSingleJob('Polymechaniker'), true);
});

test('Geburt/Tod: nur die eigene zählt', () => {
  assert.equal(isOwnLifeEvent({ name: 'Gisela' }, { ereignis: 'Geburt von Stefan' }), false);
  assert.equal(isOwnLifeEvent({ name: 'Sandra' }, { ereignis: 'Tod von Sandras Vater' }), false);
  assert.equal(isOwnLifeEvent({ name: 'Stefan' }, { ereignis: 'Geburt von Stefan' }), true);
  assert.equal(isOwnLifeEvent({ name: 'Anna' }, { ereignis: 'Geburt' }), true);
});

// ── Kapitel ─────────────────────────────────────────────────────────────

test('Kapitel: drei Fassungen, Fliesstext, nur Ereignisse dieses Kapitels, Kapitelliste', () => {
  const S = { fig_id: 'fig_1', name: 'Stefan' }, R = { fig_id: 'fig_2', name: 'Renate' }, F = { fig_id: 'fig_9', name: 'Fabio' };
  const ev = (i, t, y, figs, pages, kap) => ({ i, ereignis: t, datum: String(y), year: y, figs, pageIds: pages, kapitel: kap, bedeutung: i === 0 ? 'Er will etwas bewirken.' : '' });
  const events = [ev(0, 'Lehrbeginn im Stahlwerk', 1984, [S], [1], ['Der Vater']), ev(1, 'Erster Kuss mit Renate', 1985, [S, R], [1], ['Der Vater']),
    ev(2, 'Militärdienst', 1987, [S], [2], ['Der Vater']), ev(3, 'Hochzeit', 1990, [S, R], [2], ['Der Vater']),
    ev(4, 'Geburt von Fabio', 1995, [F], [3], ['Der Vater', 'Fabio']), ev(5, 'Umzug nach Rickenbach', 1991, [S, R], [2], ['Der Vater'])];
  const ctx = {
    langIsEn: false, displayName: 'Der Amoklauf', unifiedSys: 'S', samples: [], counts: {}, opts: { valSeed: 0, factParaphrases: 4, maxVariantsPerFact: 5 },
    events, chapterKeys: [1, 2], chapterNameByKey: new Map([[1, 'Der Vater'], [2, 'Fabio']]),
    pageChapterById: new Map([[1, 'Der Vater'], [2, 'Der Vater'], [3, 'Fabio']]), tierByFig: new Map([['fig_1', 'main'], ['fig_2', 'main']]),
  };
  buildChapterCore(ctx, makeCoreHelpers(ctx).emitCard);
  const vater = ctx.samples.filter(s => s.factId?.startsWith('chap:Der Vater'));
  const forms = new Set(vater.map(s => s.factId));
  assert.ok(forms.has('chap:Der Vater:short') && forms.has('chap:Der Vater') && forms.has('chap:Der Vater:fig:fig_1'));
  assert.ok(new Set(vater.filter(s => s.factId === 'chap:Der Vater').map(s => s.messages[1].content)).size >= 8, '≥ 8 Fragen');
  for (const s of vater) {
    const a = s.messages[2].content;
    assert.doesNotMatch(a, /Fabio|Dann:|Zuerst:/, a);
    assert.equal(lintAnswer(a), null, a);
  }
  const medium = vater.find(s => s.factId === 'chap:Der Vater').messages[2].content;
  assert.ok(medium.indexOf('1984') < medium.indexOf('1990'), 'chronologisch mit Jahreszahlen');
  assert.equal(ctx.chapterMismatches.length, 1, 'Geburt von Fabio: Kapitel-Zuordnung ≠ Kapitel des Abschnitts');
  assert.ok(ctx.samples.some(s => s.factId === 'book:chapters' && /«Der Vater» und «Fabio»/.test(s.messages[2].content)));
});
