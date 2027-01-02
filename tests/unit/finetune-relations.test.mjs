// Unit: Finetune-Export, Beziehungen (docs/finetuning/qualitaet.md#qualität-des-sets,
// #kernwissen): Beziehungsprüfung mit jeder Regel (Fall Adrian/Peter/Gisela/
// Stefan), betroffene Paare fallen aus allen Fakten-Aufgaben; Beziehungen in
// beiden Richtungen mit ausgeschriebener Rolle, widersprüchliche Paare fallen
// weg; natürliche Beziehungssätze.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as relTypes from '../../public/js/book/beziehung-typen.js';

const require = createRequire(import.meta.url);
const { checkRelations } = require('../../routes/jobs/finetune-export/lib/relation-check.js');
const { buildCoreFactSamples } = require('../../routes/jobs/finetune-export/samples/core-facts/index.js');
const { makeCoreHelpers } = require('../../routes/jobs/finetune-export/samples/core-facts/variants.js');
const { buildRelationCore, relationAnswers } = require('../../routes/jobs/finetune-export/samples/core-facts/relations.js');
const { buildRefusalSamples } = require('../../routes/jobs/finetune-export/samples/reader/refusals.js');
const { makeReaderPush } = require('../../routes/jobs/finetune-export/samples/reader/push.js');

// ── Fixture: der Fall aus dem Export «Der Amoklauf» ──────────────────────
// Stefan hat laut Daten zwei Väter (Adrian und Peter, gleiche Beschreibung),
// Gisela ist mit beiden verheiratet, Renate nennt Adrian «Schwager», und
// Adrians Ereignis spricht vom «grossen Bruder». Adrian ist jünger als Stefan.
const FIGS = [
  { fig_id: 'fig_1', pk: 1, name: 'Stefan', typ: 'hauptfigur', geschlecht: 'männlich', beruf: 'Polymechaniker, zuerst im Stahlwerk Gerlafingen, ab 1988 Facharbeiter in Olten' },
  { fig_id: 'fig_2', pk: 2, name: 'Renate', typ: 'hauptfigur', geschlecht: 'weiblich' },
  { fig_id: 'fig_7', pk: 7, name: 'Gisela', typ: 'nebenfigur', geschlecht: 'weiblich' },
  { fig_id: 'fig_32', pk: 32, name: 'Peter', typ: 'randfigur', geschlecht: 'männlich' },
  { fig_id: 'fig_33', pk: 33, name: 'Adrian', typ: 'nebenfigur', geschlecht: 'männlich' },
];
const VATER = 'Ein distanzierter, lesender Vater, der ihm bei der Stellensuche sachlich hilft.';
const EHE = 'Eine Zweckgemeinschaft, in der Gisela führt und Peter sich fügt.';
const RELS = [
  { rel_id: 5077, from_fig_id: 'fig_1', to_fig_id: 'fig_2', typ: 'ehepartner', beschreibung: '' },
  { rel_id: 5078, from_fig_id: 'fig_1', to_fig_id: 'fig_7', typ: 'elternteil', beschreibung: 'Die Mutter lenkt seine Kindheit.' },
  { rel_id: 5079, from_fig_id: 'fig_1', to_fig_id: 'fig_33', typ: 'elternteil', beschreibung: VATER },
  { rel_id: 5090, from_fig_id: 'fig_1', to_fig_id: 'fig_32', typ: 'elternteil', beschreibung: VATER },
  { rel_id: 5097, from_fig_id: 'fig_2', to_fig_id: 'fig_33', typ: 'andere', beschreibung: 'Schwager und Vertrauter, bei dem sie Trost sucht.' },
  { rel_id: 5170, from_fig_id: 'fig_7', to_fig_id: 'fig_33', typ: 'ehepartner', beschreibung: EHE },
  { rel_id: 5174, from_fig_id: 'fig_7', to_fig_id: 'fig_32', typ: 'ehepartner', beschreibung: EHE },
];
const EVENTS = new Map([
  [1, [{ id: 1, subtyp: 'geburt', ereignis: 'Geburt von Stefan', datum_year: 1968 }]],
  [7, [{ id: 7, subtyp: 'geburt', ereignis: 'Geburt von Stefan', datum_year: 1968 }]],
  [33, [
    { id: 2243, ereignis: 'Stefan beichtet Adrian die Beziehung zu Renate', bedeutung: 'Emanzipation vom grossen Bruder.' },
    { id: 33, subtyp: 'geburt', ereignis: 'Geburt von Adrian', datum_year: 1970 },
  ]],
]);
const TIERS = new Map(FIGS.map(f => [f.fig_id, f.typ === 'hauptfigur' ? 'main' : f.typ === 'nebenfigur' ? 'side' : 'minor']));
const relCtx = (figs = FIGS, rels = RELS, events = EVENTS) => ({
  figRows: figs, figById: new Map(figs.map(f => [f.fig_id, f])), figRelRows: rels, eventsByFigPk: events, relTypes, tierByFig: TIERS,
});
const rulesOf = (r) => new Set(r.conflicts.map(c => c.rule));

test('Beziehungsprüfung: Fall Adrian/Peter/Gisela/Stefan', () => {
  const r = checkRelations(relCtx());
  const rules = rulesOf(r);
  for (const rule of ['maxParents', 'duplicateDescription', 'textContradiction', 'generationGap']) assert.ok(rules.has(rule), rule);
  const two = r.conflicts.find(c => c.rule === 'maxParents');
  assert.deepEqual([...two.figures].sort(), ['Adrian', 'Gisela', 'Peter', 'Stefan']);
  assert.ok(two.sources.includes('relation:5079') && two.sources.includes('relation:5170'), 'Quellen mit Beziehungs-ID');
  // Lesbare Quellen für die Konfliktliste: Namen und Typ statt IDs.
  assert.ok(two.refs.some(x => x.kind === 'relation' && x.from === 'Stefan' && x.to === 'Adrian' && x.typ === 'elternteil'));
  assert.ok(two.refs.some(x => x.kind === 'relation' && x.from === 'Gisela' && x.to === 'Adrian' && x.typ === 'ehepartner'));
  assert.equal(two.refs.length, two.sources.length);
  const ev = r.conflicts.find(c => c.sources.includes('event:2243'));
  assert.deepEqual(ev.refs.find(x => x.kind === 'event'), { kind: 'event', fig: 'Adrian', title: 'Stefan beichtet Adrian die Beziehung zu Renate' });
  assert.ok(two.main, 'Stefan ist Hauptfigur');
  assert.ok(r.conflicts.some(c => c.rule === 'textContradiction' && c.sources.includes('event:2243')), 'Ereignis nennt den Bruder');
  assert.ok(r.conflicts.some(c => c.rule === 'textContradiction' && c.sources.includes('relation:5097')), 'Schwager ≠ Schwiegervater');
  // Gisela ist Stefans einzige Mutter, ihr Geburtsereignis «Geburt von Stefan» ist nicht ihres.
  assert.ok(!r.pairs.has('fig_1|fig_7'));
  assert.ok(!r.conflicts.some(c => c.rule === 'generationGap' && c.figures.includes('Gisela')));
  // Feiner sperren: der Text widerspricht nur Adrians Kanten (Bruder, «… Peter sich
  // fügt»), Peters Vater- und Ehe-Kante bleiben im Set und stehen in `kept`.
  for (const k of ['fig_1|fig_33', 'fig_33|fig_7']) assert.ok(r.pairs.has(k), k);
  for (const k of ['fig_1|fig_32', 'fig_32|fig_7']) assert.ok(!r.pairs.has(k), k);
  assert.deepEqual(two.kept, [['Stefan', 'Peter'], ['Peter', 'Gisela']]);
  assert.ok(r.conflicts.some(c => c.rule === 'foreignName' && c.sources.includes('relation:5170')), 'Ehe-Kante zu Adrian nennt Peter');
  assert.ok(r.mainCount > 0);
});

test('Beziehungsprüfung: ohne unabhängigen Beleg bleiben beide Alternativen gesperrt', () => {
  // Ohne Ereignis und ohne Ehe-Kanten weiss niemand, welcher der beiden Väter falsch ist.
  const rels = RELS.filter(r => [5079, 5090].includes(r.rel_id));
  const r = checkRelations(relCtx(FIGS, rels, new Map()));
  for (const k of ['fig_1|fig_33', 'fig_1|fig_32']) assert.ok(r.pairs.has(k), k);
  assert.ok(r.conflicts.every(c => !c.kept));
});

test('Beziehungsprüfung: Geschlecht des Rollenworts gegen die Zielfigur', () => {
  const F = (id, name, g) => ({ fig_id: id, pk: Number(id.slice(2)), name, geschlecht: g });
  const reto = F('f_1', 'Reto', 'männlich'), mutter = F('f_2', 'Stefanies Mutter', 'weiblich'), manfred = F('f_3', 'Manfred', 'männlich');
  const R = (from, to, typ, beschreibung) => ({ from_fig_id: from, to_fig_id: to, typ, beschreibung });
  const rules = (rels) => rulesOf(checkRelations(relCtx([reto, mutter, manfred], rels, new Map())));
  // Prod-Fall: «Der Vater …» auf der Elternteil-Kante zu einer Frau.
  assert.ok(rules([R('f_1', 'f_2', 'elternteil', 'Der Vater baut ihm mit Manfred die Mini-Pipe.')]).has('genderMismatch'));
  assert.ok(!rules([R('f_1', 'f_2', 'elternteil', 'Die Mutter schlägt ihn, als er Koch werden will.')]).has('genderMismatch'));
  // Das Wort direkt bei einer dritten Figur meint deren Verwandten.
  assert.ok(!rules([R('f_1', 'f_2', 'elternteil', 'Sie streitet mit Manfreds Vater um das Haus.')]).has('genderMismatch'));
  // Ein Wort, das eine andere Rolle als die Kante nennt, zählt nicht.
  assert.ok(!rules([R('f_1', 'f_2', 'elternteil', 'Sie zieht den Sohn allein gross.')]).has('genderMismatch'));
});

test('Beziehungsprüfung: Ereigniswort belastet nur Figuren mit passendem Geschlecht', () => {
  // «zwischen den Brüdern» meint nicht Renate, die im selben Ereignis steht.
  const events = new Map([[1, [{ id: 2196, ereignis: 'Stefan beichtet Adrian die Beziehung zu Renate',
    bedeutung: 'Seine Lüge bricht das Vertrauen zwischen den Brüdern.' }]]]);
  const rels = RELS.filter(r => [5077, 5079].includes(r.rel_id));
  const r = checkRelations(relCtx(FIGS, rels, events));
  const tc = r.conflicts.find(c => c.rule === 'textContradiction' && c.sources.includes('event:2196'));
  assert.ok(tc, 'Widerspruch zu Adrian gemeldet');
  assert.ok(!r.pairs.has('fig_1|fig_2'), 'Ehe Stefan–Renate bleibt');
  assert.ok(r.pairs.has('fig_1|fig_33'));
});

test('Beziehungsprüfung: Schulfreunde mit weit auseinanderliegenden Jahrgängen (peerAgeGap)', () => {
  const F = (id, name, geburtstag) => ({ fig_id: id, pk: Number(id.slice(2)), name, geschlecht: 'männlich', geburtstag });
  const figs = [F('f_1', 'Fabio', '1986'), F('f_2', 'Thomas', '1964'), F('f_3', 'Reto', '1985'), F('f_4', 'Ernst', '1950')];
  const R = (from, to, beschreibung) => ({ from_fig_id: from, to_fig_id: to, typ: 'freund', beschreibung });
  const r = checkRelations(relCtx(figs, [
    R('f_1', 'f_2', 'Schulwegfreund seit der ersten Klasse, der sich später der Metal-Szene zuwendet.'),
    R('f_1', 'f_3', 'Freund aus der Dreier-Clique.'),
    R('f_1', 'f_4', 'Väterlicher Freund, der ihm Ratschläge gibt.'),
  ], new Map()));
  const hits = r.conflicts.filter(c => c.rule === 'peerAgeGap');
  assert.equal(hits.length, 1, 'nur Thomas: Reto ist gleich alt, Ernst ohne Gleichaltrigen-Wort');
  assert.deepEqual([...hits[0].figures].sort(), ['Fabio', 'Thomas']);
  assert.ok(r.pairs.has('f_1|f_2'), 'Paar fällt aus den Fakten-Aufgaben');
});

test('Beziehungsprüfung: fremder Name nur als ganzer Name, nicht als Namensteil einer Rollenfigur', () => {
  const F = (id, name, g) => ({ fig_id: id, pk: Number(id.slice(2)), name, geschlecht: g });
  const figs = [F('f_1', 'Dennis', 'männlich'), F('f_2', 'Herr Ruprecht', 'männlich'), F('f_3', 'Deutschlehrerin am Bifang', 'weiblich')];
  const R = (from, to, typ, beschreibung) => ({ from_fig_id: from, to_fig_id: to, typ, beschreibung });
  const r = checkRelations(relCtx(figs, [
    R('f_1', 'f_2', 'mentor', 'Klassenlehrer im Bifang, dessen Satz zur Selbstorganisation Dennis prägt.'),
    R('f_1', 'f_3', 'mentor', 'Sie fördert sein Schreiben.'),
  ], new Map()));
  assert.ok(!rulesOf(r).has('foreignName'));
});

test('Beziehungsprüfung: übrige Regeln einzeln', () => {
  const F = (id, name, g, extra = {}) => ({ fig_id: id, pk: Number(id.slice(2)), name, geschlecht: g, ...extra });
  const a = F('f_1', 'Anna', 'weiblich'), b = F('f_2', 'Bruno', 'männlich'), c = F('f_3', 'Clara', 'weiblich'), d = F('f_4', 'Dora', 'weiblich');
  const run = (rels, figs = [a, b, c, d], events = new Map()) => rulesOf(checkRelations(relCtx(figs, rels, events)));
  const R = (from, to, typ, beschreibung = '') => ({ from_fig_id: from, to_fig_id: to, typ, beschreibung });
  assert.ok(run([R('f_1', 'f_2', 'elternteil'), R('f_1', 'f_2', 'geschwister')]).has('parentIsKin'));
  assert.ok(run([R('f_1', 'f_2', 'ehepartner'), R('f_2', 'f_1', 'kollege')]).has('spouseAsymmetric'));
  assert.ok(run([R('f_1', 'f_2', 'kollege'), R('f_1', 'f_2', 'feind')]).has('pairConflict'));
  assert.ok(run([R('f_1', 'f_2', 'geschwister'), R('f_1', 'f_2', 'freund')]).has('familyAndFriend'));
  // Geschwister mit erfassten, aber verschiedenen Eltern.
  assert.ok(run([R('f_1', 'f_3', 'geschwister'), R('f_1', 'f_2', 'elternteil'), R('f_3', 'f_4', 'elternteil')]).has('siblingsNoParent'));
  assert.ok(!run([R('f_1', 'f_3', 'geschwister'), R('f_1', 'f_2', 'elternteil'), R('f_3', 'f_2', 'elternteil')]).has('siblingsNoParent'));
  // Elternteil nur 10 Jahre älter.
  const ev = new Map([[1, [{ subtyp: 'geburt', ereignis: 'Geburt', datum_year: 1980 }]], [2, [{ subtyp: 'geburt', ereignis: 'Geburt', datum_year: 1970 }]]]);
  assert.ok(run([R('f_1', 'f_2', 'elternteil')], [a, b, c, d], ev).has('generationGap'));
  // Zwei Mütter.
  assert.ok(run([R('f_1', 'f_3', 'elternteil'), R('f_1', 'f_4', 'elternteil')]).has('maxParents'));
  // Ohne Widerspruch: nichts.
  assert.equal(checkRelations(relCtx([a, b, c], [R('f_1', 'f_2', 'elternteil', 'Der Vater ist streng.'), R('f_1', 'f_3', 'geschwister')], new Map())).conflicts.length, 0);
});

test('Konflikt-Paare fehlen in Kernwissen, Porträt, Falschannahme und Familienlisten', () => {
  const r = checkRelations(relCtx());
  const ctx = {
    langIsEn: false, displayName: 'Der Amoklauf', unifiedSys: 'S', samples: [], counts: {}, relTypes,
    opts: { valSeed: 0, factParaphrases: 4, maxVariantsPerFact: 5, minMentions: 1, coreFactRepeat: 2 },
    ...relCtx(), relationExcluded: r.pairs,
    pageContents: [{ id: 1, text: FIGS.map(f => f.name).join(' ') }],
    appearancesByFigPk: new Map(), figsByLocPk: new Map(), locRows: [], events: [], chapterKeys: [], chapterNameByKey: new Map(),
  };
  buildCoreFactSamples(ctx);
  assert.ok(ctx.conflictDropped >= 3);
  assert.ok(!ctx.relationFacts.some(f => f.a.fig_id === 'fig_33' || f.b.fig_id === 'fig_33'));
  const text = ctx.samples.map(s => s.messages.map(m => m.content).join(' ')).join('\n');
  assert.doesNotMatch(text, /Adrian ist Stefans Vater|Adrian ist Giselas/);
  assert.match(text, /Gisela ist Stefans Mutter/, 'unbestrittene Beziehung bleibt');
  assert.match(text, /Peter ist Stefans Vater/, 'die belegte Alternative bleibt (feiner sperren)');
  const push = makeReaderPush(ctx);
  buildRefusalSamples({ ...ctx, figMentions: new Map() }, push);
  const fp = ctx.samples.filter(s => s.id.startsWith('refusal|falsePremise|rel'));
  assert.ok(fp.length && fp.every(s => !/Adrian/.test(s.messages[2].content)));
});

test('Beziehungsprüfung: foreignTarget — Text nennt eine Figur ohne Kante zur Ausgangsfigur', () => {
  const F = (id, name, g, kurzname) => ({ fig_id: id, pk: Number(id.slice(2)), name, kurzname, geschlecht: g });
  const R = (from, to, typ, beschreibung) => ({ from_fig_id: from, to_fig_id: to, typ, beschreibung });
  const figs = [
    F('f_1', 'Ernst', 'männlich'), F('f_2', 'Peter', 'männlich'), F('f_3', 'Sarahs Mutter', 'weiblich'),
    F('f_4', 'Samuel', 'männlich'), F('f_5', 'Alte Frau an der Ziegelfeldstrasse', 'weiblich'),
    F('f_6', 'Nervenarzt an der Musterung in Brugg', 'männlich'),
    F('f_7', 'Judith', 'weiblich'), F('f_8', 'Frank', 'männlich'),
    F('f_9', 'Stefan', 'männlich'), F('f_10', 'Oliver', 'männlich'),
    F('f_11', 'Prostituierte von der Haslistrasse', 'weiblich', 'Prostituierte'),
    F('f_12', 'Sandra', 'weiblich'), F('f_13', 'Renate', 'weiblich'), F('f_14', 'Manuel', 'männlich'),
  ];
  const run = (rels) => checkRelations(relCtx(figs, rels, new Map())).conflicts.filter(c => c.rule === 'foreignTarget');
  // Prod-Fälle: ganzer Name einer Figur ohne Kante, Kopfwort einer Rollenfigur mit Artikel.
  assert.equal(run([R('f_1', 'f_2', 'bekannt', 'Er kennt Sarahs Mutter aus dem Wahlbüro.')]).length, 1);
  assert.equal(run([R('f_4', 'f_5', 'andere', 'Der Nervenarzt erklärt ihn für militäruntauglich.')]).length, 1);
  // Kleingeschriebenes Wort ist kein Name, Gattungswort ohne Artikel keine Rollenfigur,
  // Genitiv nennt das Ziel.
  assert.equal(run([R('f_7', 'f_8', 'liebesbeziehung', 'Ihr Liebhaber, den sie nicht ernst nimmt.'),
    R('f_7', 'f_1', 'bekannt', 'Ein Nachbar.')]).length, 0);
  assert.equal(run([R('f_9', 'f_10', 'freund', 'Gemeinsam saufen sie und besuchen Prostituierte.')]).length, 0);
  assert.equal(run([R('f_12', 'f_13', 'bekannt', 'Sie begleitet die Geburt von Renates Sohn Manuel.')]).length, 0);
  // Besteht eine Kante zur genannten Figur, ist das kein verrutschtes Ziel.
  assert.equal(run([R('f_1', 'f_2', 'bekannt', 'Er kennt Sarahs Mutter aus dem Wahlbüro.'),
    R('f_1', 'f_3', 'bekannt', 'Aus dem Wahlbüro.')]).length, 0);
});

// ── Kernwissen: Beziehung in beide Richtungen ──────────────────────────
function coreRelCtx(rows, figs, opts = {}) {
  const figRows = figs;
  const ctx = {
    langIsEn: false, opts: { valSeed: 0, factParaphrases: 4, maxVariantsPerFact: 5, ...opts },
    samples: [], counts: {}, unifiedSys: 'S', relTypes,
    figRows, figById: new Map(figRows.map(f => [f.fig_id, f])), figRelRows: rows,
    eligibleFigIds: new Set(figRows.map(f => f.fig_id)),
  };
  const { emitCard, variantCount } = makeCoreHelpers(ctx);
  const res = buildRelationCore(ctx, emitCard, variantCount);
  return { ctx, ...res };
}
const STEFAN = { fig_id: 'f_stefan', name: 'Stefan', geschlecht: 'männlich' };
const GISELA = { fig_id: 'f_gisela', name: 'Gisela', geschlecht: 'weiblich' };

test('Beziehung: beide Richtungen, Rolle ausgeschrieben, kein Präfix «Elternteil:»', () => {
  // Stefan –elternteil→ Gisela: Gisela ist der Elternteil von Stefan.
  const { ctx, facts } = coreRelCtx([{ from_fig_id: 'f_stefan', to_fig_id: 'f_gisela', typ: 'elternteil', beschreibung: 'Sie zieht ihn allein gross.' }], [STEFAN, GISELA]);
  assert.equal(facts.length, 1);
  const qa = ctx.samples.map(s => [s.dir, s.messages[1].content, s.messages[2].content]);
  // Je Richtung nennt jede Antwort zuerst die Rolle des Gegenübers: aus
  // Stefans Sicht «Mutter», aus Giselas Sicht «Sohn».
  const firstRole = (a) => (/(Mutter|Sohn)/.exec(a) || [])[1];
  const roles = (dir) => new Set(qa.filter(x => x[0] === dir).map(x => firstRole(x[2])));
  assert.equal(roles('ab').size, 1, JSON.stringify(qa));
  assert.equal(roles('ba').size, 1, JSON.stringify(qa));
  assert.notDeepEqual(roles('ab'), roles('ba'));
  for (const [, q, a] of qa) {
    if (/^Wie steht Stefan zu Gisela\?$|^Was ist Gisela für Stefan\?$/.test(q)) assert.equal(firstRole(a), 'Mutter', `${q} → ${a}`);
    if (/^Wie steht Gisela zu Stefan\?$|^Was ist Stefan für Gisela\?$/.test(q)) assert.equal(firstRole(a), 'Sohn', `${q} → ${a}`);
  }
  assert.ok(qa.filter(x => x[0] === 'ab').length >= 2 && qa.filter(x => x[0] === 'ba').length >= 2);
  assert.ok(qa.some(([, , a]) => a.startsWith('Gisela ist Stefans Mutter')));
  assert.ok(qa.some(([, , a]) => a.startsWith('Stefan ist Giselas Sohn')));
  assert.ok(qa.every(([, , a]) => !/^(Elternteil|Kind):/.test(a)));
  // Alle Varianten tragen dieselbe Fakt-ID, beide Richtungen sind markiert.
  assert.equal(new Set(ctx.samples.map(s => s.factId)).size, 1);
  assert.deepEqual(new Set(ctx.samples.map(s => s.dir)), new Set(['ab', 'ba']));
  // Paraphrasen: verschiedene Antworttexte, nicht nur andere Fragen.
  assert.ok(new Set(ctx.samples.map(s => s.messages[2].content)).size >= 3);
});

test('Beziehung: widersprüchliche Paare fallen weg und werden gezählt', () => {
  const { facts, conflicts } = coreRelCtx([
    { from_fig_id: 'f_stefan', to_fig_id: 'f_gisela', typ: 'elternteil', beschreibung: 'Mutter' },
    { from_fig_id: 'f_gisela', to_fig_id: 'f_stefan', typ: 'geschwister', beschreibung: '' },
  ], [STEFAN, GISELA]);
  assert.equal(facts.length, 0);
  assert.equal(conflicts, 1);
  const kin = coreRelCtx([{ from_fig_id: 'f_stefan', to_fig_id: 'f_gisela', typ: 'kind', beschreibung: 'Enkelin Gisela' }], [STEFAN, GISELA]);
  assert.equal(kin.facts.length, 0, '«Enkelin» passt nicht zu «kind»');
});

// ── Beziehungssätze ───────────────────────────────────────────────────

test('Beziehungssatz: «Stefan ist Peters Sohn.», nie «Für X ist Y ein …», Beschreibung als zweiter Satz', () => {
  const P = { name: 'Peter', geschlecht: 'männlich' }, S = { name: 'Stefan', geschlecht: 'männlich' };
  const a = relationAnswers({ X: P, Y: S, typY: 'kind', desc: 'Der Sohn enttäuscht ihn.' }, false);
  assert.equal(a[0], 'Stefan ist Peters Sohn. Der Sohn enttäuscht ihn.');
  assert.ok(a.every(x => !/^Für /.test(x)), JSON.stringify(a));
  assert.ok(a.every(x => /^\p{Lu}/u.test(x) && !/^\p{L}+:/u.test(x)));
  const k = relationAnswers({ X: { name: 'Robert', geschlecht: 'männlich' }, Y: { name: 'Herr Koch', geschlecht: 'männlich' }, typY: 'mentor', desc: '' }, false);
  assert.ok(k.some(x => x.startsWith('Herr Koch ist Roberts Mentor; Robert ist sein Schützling.')), JSON.stringify(k));
});

test('Beziehungsprüfung: foreignTarget — ein Rollenwort, das der Beruf des Ziels trägt, meint das Ziel', () => {
  // Prod (Buch 1): neben «Doktor Gruber» gibt es eine namenlose Figur «Hausarzt».
  const figs = [
    { fig_id: 'f_1', pk: 1, name: 'Samuel', geschlecht: 'männlich' },
    { fig_id: 'f_2', pk: 2, name: 'Doktor Gruber', geschlecht: 'männlich', beruf: 'Allgemeinmediziner und ehemaliger Hausarzt der Familie' },
    { fig_id: 'f_3', pk: 3, name: 'Hausarzt', geschlecht: 'männlich', beruf: 'Hausarzt' },
    { fig_id: 'f_4', pk: 4, name: 'Nervenarzt an der Musterung in Brugg', geschlecht: 'männlich' },
    { fig_id: 'f_5', pk: 5, name: 'Peter', geschlecht: 'männlich', beruf: 'Schreiner' },
    { fig_id: 'f_6', pk: 6, name: 'Doktor Wirz', geschlecht: 'männlich', beruf: 'Nervenarzt' },
  ];
  const run = (to, beschreibung) => checkRelations(relCtx(figs, [{ from_fig_id: 'f_1', to_fig_id: to, typ: 'bekannt', beschreibung }], new Map()))
    .conflicts.filter(c => c.rule === 'foreignTarget').length;
  assert.equal(run('f_2', 'Den Hausarzt der Familie manipuliert er beim Hausbesuch mit einer improvisierten Rede.'), 0);
  assert.equal(run('f_6', 'Der Nervenarzt erklärt ihn für militäruntauglich.'), 0, 'Kopfwort einer Rollenfigur');
  // Trägt das Ziel den Beruf nicht, bleibt der Hinweis.
  assert.equal(run('f_5', 'Den Hausarzt der Familie manipuliert er beim Hausbesuch.'), 1);
  assert.equal(run('f_5', 'Der Nervenarzt erklärt ihn für militäruntauglich.'), 1);
  // Mit ganzem Namen genannt, meint die Beschreibung die andere Figur, auch wenn der Beruf passt.
  figs.push({ fig_id: 'f_7', pk: 7, name: 'Lehrer Meier', geschlecht: 'männlich' }, { fig_id: 'f_8', pk: 8, name: 'Beat', geschlecht: 'männlich', beruf: 'Lehrer' });
  assert.equal(run('f_8', 'Lehrer Meier lobt seine Aufsätze.'), 1);
  // Nur der Kurzname: das Rollenwort steht gar nicht da.
  figs.find(f => f.fig_id === 'f_7').kurzname = 'Meier';
  assert.equal(run('f_8', 'Meier lobt seine Aufsätze.'), 1);
});
