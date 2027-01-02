// Unit: Finetune-Export Warum-Familie und Zeitstrahl rückwärts
// (docs/finetuning/kernwissen.md#warum-familie, #zeitstrahl-rückwärts): Warum-Fragen zu
// DIESEM Ereignis (Bedeutung, Lage, frühere Vorgeschichte, höchstens ein
// passender Profil-Teilsatz), nichts erfunden; Warum in einer Szene; Innenleben
// je Facette (Psyche); Jahr → Ereignisse, Figur + Jahr, gemeinsame Ereignisse,
// Reihenfolge — nur sichere Jahre, keine doppelten Karten.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { makeCoreHelpers } = require('../../routes/jobs/finetune-export/samples/core-facts/variants.js');
const { buildEventWhy, actorOf } = require('../../routes/jobs/finetune-export/samples/core-facts/why.js');
const { profileClause, isBefore } = require('../../routes/jobs/finetune-export/samples/core-facts/why-parts.js');
const { buildTimelineReverse } = require('../../routes/jobs/finetune-export/samples/core-facts/timeline.js');
const { buildSceneWhy } = require('../../routes/jobs/finetune-export/samples/core-facts/scene-why.js');
const { buildPsycheFacets, nameFirst } = require('../../routes/jobs/finetune-export/samples/core-facts/psyche.js');
const { precedingAfterTarget } = require('../../routes/jobs/finetune-export/lib/consistency-check.js');

const F = (fig_id, name) => ({ fig_id, name, names: [name] });
const figRows = [
  { fig_id: 'f1', name: 'Stefan', typ: 'hauptfigur', geschlecht: 'm',
    motivation: 'Äusserlich will er Kontrolle über seine Frau. Innerlich fehlt ihm Zugehörigkeit.',
    konflikt: 'Er lebt ein Doppelleben aus Alkohol und Gewalt.' },
  { fig_id: 'f2', name: 'Renate', typ: 'hauptfigur', geschlecht: 'f', motivation: '', konflikt: '' },
  { fig_id: 'f3', name: 'Fahrer des Mercedes', typ: 'randfigur', geschlecht: 'm', motivation: 'Er will schnell nach Hause.', konflikt: '' },
];
const events = [
  { i: 1, ereignis: 'Hochzeit von Stefan und Renate', year: 1990, figs: [F('f1', 'Stefan'), F('f2', 'Renate')], bedeutung: 'Er fühlt sich am Ziel.' },
  { i: 2, ereignis: 'Renate tritt der Damenriege bei', year: 1992, figs: [F('f2', 'Renate')], bedeutung: 'Erste Selbstbehauptung.' },
  { i: 3, ereignis: 'Stefan vergewaltigt Renate am Chilbi-Abend', year: 1994, figs: [F('f1', 'Stefan'), F('f2', 'Renate')], bedeutung: 'Er überschreitet die Grenze zur offenen Gewalt.' },
  { i: 4, ereignis: 'Stefan schlägt Renate', year: 1996, unsure: true, figs: [F('f1', 'Stefan'), F('f2', 'Renate')], bedeutung: 'Die Gewalt wird Routine.' },
  { i: 5, ereignis: 'Fahrer des Mercedes rast davon', year: 1996, figs: [F('f3', 'Fahrer des Mercedes')], bedeutung: 'Fahrerflucht.' },
];
const makeCtx = () => ({
  langIsEn: false, events, figRows, samples: [], counts: {}, unifiedSys: 'S',
  opts: { valSeed: 1, factParaphrases: 4 },
  tierByFig: new Map([['f1', 'main'], ['f2', 'main'], ['f3', 'minor']]), figNameInfo: new Map(),
});
const qa = (s) => [s.messages[1].content, s.messages[2].content];

test('Warum: Verbfrage aus dem Titel, Antwort zu DIESEM Ereignis, nur frühere Vorgeschichte, je Frage eine Fassung', () => {
  const ctx = makeCtx();
  const { emitCard } = makeCoreHelpers(ctx);
  buildEventWhy(ctx, emitCard);
  const why = ctx.samples.filter(s => s.factId === 'evt:3:motive');
  assert.ok(why.length >= 3, 'mehrere Frageformen je Ereignis');
  assert.ok(why.every(s => s.task === 'eventWhy' && s.unit === 'evt:3' && s.core && s.tier === 'main'));
  const qs = why.map(s => qa(s)[0]);
  assert.ok(qs.some(q => /^(Warum|Wieso) vergewaltigt Stefan Renate am Chilbi-Abend\?$/.test(q)), qs.join(' / '));
  assert.equal(new Set(qs).size, qs.length, 'jede Frage einmal');
  assert.equal(new Set(why.map(s => qa(s)[1])).size, why.length, 'je Frage eine eigene Antwort');
  for (const s of why) {
    const a = qa(s)[1];
    assert.match(a, /Stefan überschreitet die Grenze zur offenen Gewalt/, 'Bedeutung des Ereignisses, «Er» → Name');
    assert.doesNotMatch(a, /Stefan schlägt Renate/, 'kein späteres Ereignis als Vorgeschichte');
    assert.doesNotMatch(a, /Renate tritt der Damenriege bei/, 'nur Ereignisse mit Bezug (gemeinsame Figur, Strang, Abschnitt)');
    assert.doesNotMatch(a, /Äusserlich will er/, 'kein Profilsatz wörtlich');
    assert.ok((a.match(/Doppelleben/g) || []).length <= 1, 'höchstens ein Teilsatz aus dem Profil');
  }
  assert.ok(why.some(s => /«Hochzeit von Stefan und Renate» \(1990\)/.test(qa(s)[1])), 'frühere Vorgeschichte mit Jahr');
});

test('Warum: ohne handelnde Figur, ohne Motivation oder bei Rollenfigur keine Karte', () => {
  const ctx = makeCtx();
  const { emitCard } = makeCoreHelpers(ctx);
  buildEventWhy(ctx, emitCard);
  const ids = new Set(ctx.samples.map(s => s.factId));
  assert.ok(!ids.has('evt:1:motive'), 'Titel beginnt nicht mit einem Namen');
  assert.ok(!ids.has('evt:2:motive'), 'Renate hat weder Motivation noch Konflikt');
  assert.ok(!ids.has('evt:5:motive'), 'Rollenfigur');
  assert.equal(actorOf(events[2], new Map()).verb, 'vergewaltigt');
});

test('Warum: Profil-Teilsatz nur mit Bezug zum Ereignis, umgestellt; Vorgeschichte nur mit sicherer Reihenfolge', () => {
  const f = figRows[0];
  assert.equal(profileClause(f, { ereignis: 'Stefan trinkt und wird gewalttätig', bedeutung: 'Alkohol und Gewalt', figs: [] }, 'Stefan', false),
    'Stefan lebt ein Doppelleben aus Alkohol und Gewalt');
  assert.equal(profileClause(f, { ereignis: 'Stefan geht wandern', bedeutung: 'Ein ruhiger Tag', figs: [] }, 'Stefan', false), '',
    'kein Lückenfüller aus dem ersten Motivationssatz');
  assert.ok(isBefore({ year: 1990, i: 9 }, { year: 1994, i: 1 }));
  assert.ok(!isBefore({ year: 1999, i: 1 }, { year: 1999, month: 8, i: 5 }), 'gleiches Jahr ohne Monat: nicht entscheidbar');
  assert.ok(isBefore({ year: 1999, month: 3, i: 9 }, { year: 1999, month: 8, i: 5 }), 'gleiches Jahr: Monat entscheidet, nicht die Reihenfolge im Zeitstrahl');
});

test('Zeitstrahl: Jahr, Figur + Jahr, Paare, Reihenfolge — nur sichere Jahre, keine Dubletten', () => {
  const ctx = makeCtx();
  const { emitCard } = makeCoreHelpers(ctx);
  buildTimelineReverse(ctx, emitCard);
  const ids = ctx.samples.map(s => s.id);
  assert.equal(new Set(ids).size, ids.length, 'keine doppelten Sample-IDs');
  assert.ok(ctx.samples.every(s => s.task === 'eventTimeline'));

  const y94 = ctx.samples.filter(s => s.factId === 'year:1994').map(qa);
  assert.ok(y94.some(([q, a]) => q === 'Was passiert 1994 in der Geschichte?' && a.includes('«Stefan vergewaltigt Renate am Chilbi-Abend»')));
  const y96 = ctx.samples.filter(s => s.factId === 'year:1996').map(s => qa(s)[1]).join(' ');
  assert.doesNotMatch(y96, /Stefan schlägt Renate/, 'unsicheres Jahr zählt nicht');

  assert.ok(ctx.samples.some(s => s.factId === 'fig:f2:year:1992' && qa(s)[0] === 'Was erlebt Renate 1992?'));
  assert.ok(!ctx.samples.some(s => String(s.factId).startsWith('fig:f3:')), 'Rollenfigur ohne Figur-Jahr-Fragen');

  const pair = ctx.samples.filter(s => s.factId === 'pairEvt:f1|f2');
  assert.ok(pair.some(s => qa(s)[0] === 'Was erleben Renate und Stefan gemeinsam?'), 'beide Namensreihenfolgen');
  assert.match(qa(pair[0])[1], /«Hochzeit von Stefan und Renate».*«Stefan vergewaltigt Renate am Chilbi-Abend»/);

  const order = ctx.samples.filter(s => String(s.factId).startsWith('order:'));
  assert.ok(order.length > 0);
  for (const s of order) {
    const [, a] = qa(s);
    const m = a.match(/\((\d{4})\).*\((\d{4})\)/);
    assert.ok(m && Number(m[1]) < Number(m[2]), 'früheres Ereignis zuerst: ' + a);
  }
});

test('Weltgeschehen: nie Vorgeschichte einer Tat, nie «Was erlebt X im Jahr …?»', () => {
  const world = { i: 2.5, ereignis: 'Massenselbstmord der Sonnentempler', year: 1994, typ: 'extern', figs: [F('f1', 'Stefan')], bedeutung: 'Schlagzeile.' };
  const ctx = { ...makeCtx(), events: [...events.slice(0, 2), world, ...events.slice(2)] };
  const { emitCard } = makeCoreHelpers(ctx);
  buildEventWhy(ctx, emitCard);
  buildTimelineReverse(ctx, emitCard);
  const why = ctx.samples.filter(s => s.factId === 'evt:3:motive').map(s => s.messages[2].content).join(' ');
  assert.doesNotMatch(why, /Sonnentempler/);
  const figYear = ctx.samples.filter(s => s.factId === 'fig:f1:year:1994').map(s => s.messages[2].content).join(' ');
  assert.doesNotMatch(figYear, /Sonnentempler/);
  assert.match(ctx.samples.filter(s => s.factId === 'year:1994').map(s => s.messages[2].content).join(' '), /Sonnentempler/);
});

test('Warum: weitere Figuren aus eigener Sicht, nur mit passendem Motivsatz', () => {
  const rows = figRows.map(f => (f.fig_id === 'f2'
    ? { ...f, konflikt: 'Sie leidet unter Stefans Kontrolle und sexueller Gewalt. Sie liebt das Turnen über alles.' }
    : f));
  const ctx = { ...makeCtx(), figRows: rows };
  const { emitCard } = makeCoreHelpers(ctx);
  buildEventWhy(ctx, emitCard);
  const renate = ctx.samples.filter(s => s.factId === 'evt:3:motive:f2');
  assert.ok(renate.length > 0);
  const qs = renate.map(s => s.messages[1].content);
  assert.ok(qs.includes('Wie erlebt Renate «Stefan vergewaltigt Renate am Chilbi-Abend»?'));
  assert.ok(!qs.some(q => q.startsWith('Warum') || q.startsWith('Wie kommt es')), 'Ereignisfragen nur bei der handelnden Figur');
  for (const s of renate) {
    const a = s.messages[2].content;
    assert.match(a, /Renate leidet unter Stefans Kontrolle und sexueller Gewalt/, 'Teilsatz mit der Figur vorn');
    assert.doesNotMatch(a, /Turnen/, 'nur der passende Satz');
    assert.doesNotMatch(a, /Renate überschreitet/, 'Bedeutung mit «Er» gehört der handelnden Figur');
  }
  // Stefan bei der Hochzeit: kein Satz seiner Motivation passt → keine Karte aus seiner Sicht.
  assert.ok(!ctx.samples.some(s => s.factId === 'evt:1:motive:f1'), 'ohne passenden Satz keine Karte');
});

// ── Profil-Figuren: Vorgeschichte, Szene, Innenleben ─────────────────────
const STEFAN = {
  fig_id: 'f1', pk: 1, name: 'Stefan', typ: 'hauptfigur', geschlecht: 'männlich',
  motivation: 'Äusserlich will er eine ungestörte Routine bei der Arbeit und Kontrolle über seine Frau. Innerlich fehlen ihm Sinn und Zugehörigkeit.',
  konflikt: 'Äusserlich kämpft er gegen den Modernisierer Hans. Innerlich lebt er ein Doppelleben aus Alkohol und Gewalt.',
  hintergrund: 'Seine Mutter lenkt seine Geschicke; der Vater ist kaum präsent.',
};
const SAMUEL = {
  fig_id: 'f5', pk: 5, name: 'Samuel', typ: 'hauptfigur', geschlecht: 'männlich',
  motivation: 'Want: Er will Kontrolle, Einfluss auf Menschen und Spektakel; er erfindet sich in Chaträumen neu.',
  konflikt: 'Innerlich schwankt er zwischen Selbststilisierung und der Angst, nie aus der Isolation herauszufinden.',
};
const RENATE = { fig_id: 'f2', pk: 2, name: 'Renate', typ: 'hauptfigur', geschlecht: 'weiblich', motivation: '', konflikt: '' };
const ev = (i, ereignis, year, figs, extra = {}) => ({ i, ereignis, year, figs, bedeutung: '', typ: 'persoenlich', pageIds: [], locs: [], ...extra });
const PROFILE_EVENTS = [
  ev(1, 'Geburt von Stefan', 1968, [F('f1', 'Stefan')], { subtyp: 'geburt', bedeutung: 'Anfang.' }),
  ev(2, 'Erster Kuss zwischen Stefan und Renate an der Dünnern', 1983, [F('f1', 'Stefan'), F('f2', 'Renate')], { bedeutung: 'Beginn einer heimlichen, prägenden Beziehung.', pageIds: [10] }),
  ev(3, 'Stefan bezieht das Miethaus in Rickenbach', 1988, [F('f1', 'Stefan'), F('f2', 'Renate')], { bedeutung: 'Er gründet einen eigenen Haushalt fern der Eltern.' }),
  ev(4, 'Schliessung der Werkstatt im Stahlwerk', 1988, [F('f1', 'Stefan')], { bedeutung: 'Er verliert seine Arbeit.' }),
];
const profileCtx = (extra = {}) => ({
  langIsEn: false, samples: [], counts: { core: 0 }, unifiedSys: 'S', opts: { valSeed: 0, factParaphrases: 4, aiWhyQuestions: false },
  figRows: [STEFAN, RENATE, SAMUEL], events: PROFILE_EVENTS,
  tierByFig: new Map([['f1', 'main'], ['f2', 'main'], ['f5', 'main']]), eligibleFigIds: new Set(['f1', 'f2', 'f5']), figNameInfo: new Map(),
  eventsByFigPk: new Map([[1, [{ subtyp: 'geburt', datum_year: 1968, ereignis: 'Geburt von Stefan' }]]]),
  ...extra,
});

test('eventWhy: nie ein späteres Ereignis als Vorgeschichte, höchstens ein Profil-Teilsatz, Lage zum Zeitpunkt', () => {
  const ctx = profileCtx();
  buildEventWhy(ctx, makeCoreHelpers(ctx).emitCard);
  const kuss = ctx.samples.filter(s => s.factId === 'evt:2:motive:f1' || s.factId === 'evt:2:motive');
  for (const s of ctx.samples.filter(x => x.task === 'eventWhy')) {
    const a = s.messages[2].content;
    assert.doesNotMatch(a, /Äusserlich will er/, 'kein Profilsatz wörtlich');
    assert.ok((a.match(/Dahinter steht|Das passt zu einem Zug/g) || []).length <= 1, 'höchstens ein Profil-Teilsatz');
  }
  for (const s of kuss) assert.doesNotMatch(s.messages[2].content, /Miethaus|Werkstatt/, 'Kuss 1983: Haus und Werkstatt liegen später');
  assert.equal(precedingAfterTarget(ctx.samples, PROFILE_EVENTS).length, 0);
  const haus = ctx.samples.filter(s => s.factId === 'evt:3:motive').map(s => s.messages[2].content).join(' ');
  assert.match(haus, /20 Jahre alt/, 'Alter zum Zeitpunkt aus dem sicheren Geburtsjahr');
  // Die Prüfung im Export erkennt eine falsche Vorgeschichte.
  const bad = [{ task: 'eventWhy', factId: 'evt:2:motive', messages: [{ role: 'assistant', content: 'Vorausgegangen ist «Stefan bezieht das Miethaus in Rickenbach» (1988). Rest.' }] }];
  assert.equal(precedingAfterTarget(bad, PROFILE_EVENTS).length, 1);
});

test('sceneWhy: Szene × Hauptfigur × Ereignis mit Bezug zum Titel, je Frage eine Fassung', () => {
  const ctx = profileCtx({
    sceneRows: [{ id: 7, titel: 'Erster Kuss an der Dünnern', page_id: 10 }],
    figsByScene: new Map([[7, ['f1']]]), eventsBySceneId: new Map([[7, [PROFILE_EVENTS[1]]]]),
  });
  buildSceneWhy(ctx, makeCoreHelpers(ctx).emitCard);
  const s = ctx.samples.filter(x => x.task === 'sceneWhy');
  assert.ok(s.length >= 2);
  assert.ok(s.some(x => x.messages[1].content === 'Warum handelt Stefan in der Szene «Erster Kuss an der Dünnern» so?'));
  assert.equal(new Set(s.map(x => x.messages[2].content)).size, s.length);
  assert.ok(s.every(x => /Erster Kuss an der Dünnern/.test(x.messages[2].content) && /heimlichen, prägenden Beziehung/.test(x.messages[2].content)));
});

// ── Psyche ──────────────────────────────────────────────────────────────
test('Psyche: eine Antwort je Facette, Figur im ersten Satz, Kontrast, keine Facette ohne Feld', () => {
  const ctx = profileCtx({ relationFacts: [] });
  buildPsycheFacets(ctx, makeCoreHelpers(ctx).emitCard);
  const psy = ctx.samples.filter(s => s.task === 'psyche');
  const ids = new Set(psy.map(s => s.factId));
  assert.ok(ids.has('fig:f1:psy:ziel') && ids.has('fig:f1:psy:sehnsucht') && ids.has('fig:f1:psy:aussen') && ids.has('fig:f1:psy:innen'));
  assert.ok(ids.has('fig:f5:psy:angst'), 'Angst nur, wo der Text sie nennt');
  assert.ok(!ids.has('fig:f1:psy:angst') && !ids.has('fig:f2:psy:ziel'), 'ohne Feld keine Frage');
  for (const s of psy.filter(x => !x.factId.startsWith('psy:contrast'))) {
    const fig = s.factId.includes('f5') ? 'Samuel' : 'Stefan';
    assert.match(s.messages[2].content.split(/[.!?]/)[0], new RegExp(fig), 'Figur im ersten Satz');
  }
  const profile = psy.filter(s => s.factId === 'fig:f1:psy:profil');
  assert.equal(new Set(profile.map(s => s.messages[2].content)).size, profile.length, 'jede Profil-Frage eigene Fassung');
  const contrast = psy.find(s => s.factId.startsWith('psy:contrast'));
  assert.match(contrast.messages[1].content, /unterscheide/);
  assert.match(contrast.messages[2].content, /Stefan.*Samuel dagegen|Samuel.*Stefan dagegen/);
  assert.equal(nameFirst('Äusserlich will er Ruhe.', 'Stefan', false), 'Stefan will Ruhe.');
  assert.equal(nameFirst('Want: Er will Kontrolle.', 'Samuel', false), 'Samuel will Kontrolle.');
});
