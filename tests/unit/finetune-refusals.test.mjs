// Unit: Finetune-Export, Ablehnen lernen (docs/finetuning/leser-modell.md#ablehnen-lernen):
// erfundene Namen sind nie echte Figuren und gut gestreut, Kontrastpaare in
// Porträt-Form, Teil-Ablehnung (Vergleich, Beziehung, Szene, Ereignis — der
// erfundene Name wird nie verglichen), Falschannahmen, Meta-Fragen aus den
// Projektdaten ohne geratene Jahre/Titel, Off-Topic, geschichtete
// Val-Ablehnungen und die Ablehnungs-Mischung im Profil.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as relTypes from '../../public/js/book/beziehung-typen.js';
import { EXPORT_DEFAULTS } from '../../public/js/book/finetune-profiles.js';

const require = createRequire(import.meta.url);
const { buildRefusalSamples, spreadPairs, REFUSAL_TEXT, FIRST, LAST, PLACE_A, FAKE_EVENTS } = require('../../routes/jobs/finetune-export/samples/reader/refusals.js');
const { OFF_TOPIC, EVAL_FAKES } = require('../../routes/jobs/finetune-export/samples/reader/refusal-text.js');
const { makeReaderPush } = require('../../routes/jobs/finetune-export/samples/reader/push.js');
const { buildMetaSamples } = require('../../routes/jobs/finetune-export/samples/reader/meta.js');
const { PORTRAIT_QUESTIONS } = require('../../routes/jobs/finetune-export/samples/core-facts/figures.js');
const { pickRefusalVal } = require('../../routes/jobs/finetune-export/lib/split.js');

const F = (fig_id, name) => ({ fig_id, name, names: [name] });
const ev = (i, ereignis, year, figs, extra = {}) => ({ i, ereignis, year, figs, bedeutung: '', typ: 'persoenlich', pageIds: [], locs: [], ...extra });

test('Ablehnungen: erfundene Namen sind keine echten Figuren, Antworten nennen keine', () => {
  const figRows = [
    { fig_id: 'f1', pk: 1, name: 'Stefan Meier', geschlecht: 'männlich', beruf: 'Lehrer' },
    { fig_id: 'f2', pk: 2, name: 'Gisela Meier', geschlecht: 'weiblich', beruf: 'Ärztin' },
    { fig_id: 'f3', pk: 3, name: 'Konrad Albisser', geschlecht: 'männlich' },
  ];
  const ctx = {
    langIsEn: false, displayName: 'Testbuch', opts: { valSeed: 0 }, unifiedSys: 'S',
    samples: [], counts: {}, voiceTargets: new Map(),
    pageContents: [{ id: 1, text: 'Stefan Meier ging mit Gisela Meier nach Olten. Konrad Albisser wartete.' }],
    figRows, locRows: [{ pk: 1, loc_id: 'l1', name: 'Olten' }],
    figById: new Map(figRows.map(f => [f.fig_id, f])),
    figRelRows: [{ from_fig_id: 'f1', to_fig_id: 'f2', typ: 'elternteil', beschreibung: '' }],
    relTypes, eligibleFigIds: new Set(['f1', 'f2', 'f3']), eventsByFigPk: new Map(),
  };
  buildRefusalSamples(ctx, makeReaderPush(ctx));
  const real = figRows.map(f => f.name);
  const kinds = new Set(ctx.samples.map(s => s.id.split('|')[1]));
  for (const k of ['unknownFig', 'unknownNear', 'unknownPlace', 'offTopic', 'falsePremise']) assert.ok(kinds.has(k), k);
  for (const s of ctx.samples.filter(x => x.id.startsWith('refusal|unknownFig|'))) {
    const fake = s.id.split('|')[2];
    assert.ok(!real.includes(fake), `${fake} ist eine echte Figur`);
    assert.ok(!/Albisser/.test(fake), 'Nachname einer echten Figur nie im erfundenen Namen');
    const q = s.messages[1].content;
    const a = s.messages[2].content;
    // Eine Beziehungsfrage nennt die echte Figur in der Frage — die Antwort darf sie wiederholen.
    for (const r of real) if (!q.includes(r)) assert.ok(!a.includes(r), `${a} nennt ${r}`);
  }
  // Ähnlicher Name: Hinweis auf die echte Figur statt sie zu leugnen.
  const near = ctx.samples.find(x => x.id.startsWith('refusal|unknownNear|'));
  assert.match(near.messages[2].content, /Meinst du vielleicht (Stefan|Gisela) Meier\?/);
  // Falsche Annahme korrigiert mit der richtigen Rolle.
  const fp = ctx.samples.find(x => x.id.startsWith('refusal|falsePremise|rel|'));
  assert.match(fp.messages[2].content, /nicht .*sondern|nicht\./);
  assert.ok(ctx.samples.every(s => s.unit && s.unit.startsWith('ref:')));
});

test('Ablehnen: Namensvorrat ≥ 40 + 40, kein Nachname gehäuft', () => {
  assert.ok(FIRST.de.length >= 40 && LAST.de.length >= 40 && FIRST.en.length >= 40 && LAST.en.length >= 40);
  assert.ok(PLACE_A.de.length >= 12 && FAKE_EVENTS.de.length >= 15);
  const ordered = (arr) => [...arr];
  const pairs = spreadPairs(FIRST.de, LAST.de, ordered).slice(0, 100);
  const perLast = new Map();
  for (const p of pairs) { const l = p.split(' ')[1]; perLast.set(l, (perLast.get(l) || 0) + 1); }
  assert.ok(Math.max(...perLast.values()) <= 3, JSON.stringify([...perLast]));
});

// ── Kontrastpaare, Teil-Ablehnung, Falschannahme ───────────────────────
function refusalCtx(extra = {}) {
  const figRows = [
    { fig_id: 'fig_1', pk: 1, name: 'Stefan', typ: 'hauptfigur', geschlecht: 'männlich', beruf: 'Polymechaniker' },
    { fig_id: 'fig_2', pk: 2, name: 'Renate Studer', typ: 'hauptfigur', geschlecht: 'weiblich', beruf: 'Reformierte Pfarrerin' },
  ];
  const ctx = {
    langIsEn: false, displayName: 'Der Amoklauf', unifiedSys: 'S', samples: [], counts: {}, opts: { valSeed: 0 },
    figRows, locRows: [], pageContents: [{ id: 1, text: 'Stefan und Renate Studer gingen nach Olten.' }],
    tierByFig: new Map([['fig_1', 'main'], ['fig_2', 'main']]), chapterKeys: [1, 2, 3],
    relationFacts: [{ key: 'fig_1|fig_2', a: figRows[0], b: figRows[1], typ: 'ehepartner', core: true }],
    ...extra,
  };
  buildRefusalSamples(ctx, makeReaderPush(ctx));
  return ctx;
}

test('Ablehnen: Kontrastpaare in Porträt-Form, ähnliche Namen, Teil-Ablehnung, Meta, Off-Topic', () => {
  const ctx = refusalCtx({ publication: { author_name: 'David Berger', year: '' } });
  const unknown = ctx.samples.filter(s => s.id.startsWith('refusal|unknown'));
  const portrait = unknown.filter(s => s.form === 'portrait');
  assert.ok(portrait.length / unknown.length > 0.5, 'Porträt-Form überwiegt');
  const templates = PORTRAIT_QUESTIONS.de.core.map(t => new RegExp('^' + t.replace(/[.?]/g, '\\$&').replace(/\{n(:\w+)?\}/g, '.+') + '$'));
  assert.ok(portrait.every(s => templates.some(re => re.test(s.messages[1].content))), 'gleiche Vorlagen wie echte Porträts');
  assert.ok(unknown.some(s => /^Stefan /.test(s.messages[1].content.replace(/^.*?(Stefan \S+).*$/, '$1')) && /Meinst du vielleicht Stefan|Vielleicht meinst du Stefan/.test(s.messages[2].content)), 'echter Vorname + fremder Nachname');
  assert.ok(unknown.some(s => / Studer\b/.test(s.messages[1].content) && /Renate Studer/.test(s.messages[2].content)), 'fremder Vorname + echter Nachname');
  const fakes = new Set(EVAL_FAKES.de.map(n => n.toLowerCase()));
  assert.ok(!unknown.some(s => [...fakes].some(f => s.messages[1].content.toLowerCase().includes(f))), 'Eval-Namen nie im Train');
  const mixed = ctx.samples.filter(s => s.id.startsWith('refusal|mixed'));
  assert.ok(mixed.length && mixed.every(s => /nicht/.test(s.messages[2].content)));
  // Vorstellung, Vergleich, Beziehung, Szene: die echte Figur kurz eingeordnet;
  // beim Ereignis steht das Ereignis vorn.
  assert.ok(mixed.filter(s => s.form !== 'mixed-event').every(s => /(Stefan|Renate Studer) (ist|kenne)/.test(s.messages[2].content)));
  const meta = ctx.samples.filter(s => s.id.startsWith('refusal|meta'));
  assert.ok(meta.some(s => /David Berger/.test(s.messages[2].content)), 'Autor aus den Projektdaten');
  assert.ok(meta.some(s => /Wann ich entstanden bin, steht nicht in meinen Seiten|Ein Jahr nennen meine Seiten nicht/.test(s.messages[2].content)), 'ohne Jahr: ablehnen');
  assert.ok(meta.some(s => /3 Kapitel/.test(s.messages[2].content)));
  const noAuthor = refusalCtx().samples.filter(s => s.id.startsWith('refusal|meta|author'));
  assert.ok(noAuthor.every(s => /nicht in meinen Seiten|nennen meine Seiten nicht/.test(s.messages[2].content)), 'nie raten');
  assert.ok(OFF_TOPIC.de.length >= 60 && OFF_TOPIC.en.length >= 60);
  assert.ok(OFF_TOPIC.de.some(([q]) => /E-Mail/.test(q)) && OFF_TOPIC.de.some(([q]) => /Bewerbung/.test(q)));
});

test('Falschannahme: volle Form, bis zu drei je Kernbeziehung, Beruf klein im Satz', () => {
  const ctx = refusalCtx();
  // Bis zu drei Falschannahmen je Kernbeziehung, dazu das Rollenspiel in der Ich-Form.
  const rel = ctx.samples.filter(s => s.id.startsWith('refusal|falsePremise|rel'));
  assert.ok(rel.length >= 2 && rel.length <= 4, String(rel.length));
  for (const s of rel) {
    assert.match(s.messages[2].content, /sondern (Stefans|Renate Studers|der|die|eine?|ein) \S+\.$|, nicht /, s.messages[2].content);
    assert.deepEqual(s.factIds, ['rel:fig_1|fig_2']);
    assert.equal(s.unit, 'ref:fp:fig_1|fig_2');
  }
  const job = ctx.samples.find(s => s.id === 'refusal|falsePremise|job|fig_1');
  assert.match(job.messages[1].content + job.messages[2].content, /reformierte Pfarrerin/);
});

test('mixedRefusal: Vergleich, Beziehung, Szene, Ereignis — der erfundene Name wird nie verglichen', () => {
  const figRows = [{ fig_id: 'fig_1', pk: 1, name: 'Stefan', typ: 'hauptfigur', geschlecht: 'männlich' }];
  const ctx = {
    langIsEn: false, displayName: 'Der Amoklauf', unifiedSys: 'S', samples: [], counts: {}, opts: { valSeed: 0 },
    figRows, locRows: [], pageContents: [{ id: 1, text: 'Stefan ging nach Olten.' }], tierByFig: new Map([['fig_1', 'main']]),
    events: [ev(1, 'Stefan beginnt die Lehre', 1984, [F('fig_1', 'Stefan')])], relationFacts: [], chapterKeys: [],
  };
  buildRefusalSamples(ctx, makeReaderPush(ctx));
  const mixed = ctx.samples.filter(s => s.id.startsWith('refusal|mixed'));
  assert.ok(mixed.length >= 200, String(mixed.length));
  const compare = mixed.filter(s => s.form === 'mixed-compare');
  assert.ok(compare.some(s => /^Wer ist älter, Stefan oder /.test(s.messages[1].content)));
  for (const s of compare) {
    const x = s.messages[1].content.match(/(?:oder|,) ([A-ZÄÖÜ]\S+ [A-ZÄÖÜ]\S+)\?$/)?.[1] || '';
    assert.match(s.messages[2].content, /Stefan (ist|kenne ich gut:) eine der Hauptfiguren/);
    assert.doesNotMatch(s.messages[2].content, new RegExp(`(älter|wichtiger) als ${x}`));
  }
  for (const form of ['mixed-relation', 'mixed-scene', 'mixed-event']) assert.ok(mixed.some(s => s.form === form), form);
  const fp = REFUSAL_TEXT.de;
  assert.ok(fp.fpRelQ.some(q => q.startsWith('Erzähl mir')) && fp.fpRelQ.some(q => q.startsWith('Ich habe gelesen')) && fp.fpRelYesNoQ.some(q => q.startsWith('Stimmt es')));
  assert.ok(fp.fpRoleQ.every(q => q.startsWith('{y},')) && fp.fpRoleA.every(a => /Ich bin/.test(a)));
});

// ── Meta-Fragen ─────────────────────────────────────────────────────────
const STEFAN = {
  fig_id: 'f1', pk: 1, name: 'Stefan', typ: 'hauptfigur', geschlecht: 'männlich',
  motivation: 'Äusserlich will er eine ungestörte Routine bei der Arbeit und Kontrolle über seine Frau. Innerlich fehlen ihm Sinn und Zugehörigkeit.',
  konflikt: 'Äusserlich kämpft er gegen den Modernisierer Hans. Innerlich lebt er ein Doppelleben aus Alkohol und Gewalt.',
  hintergrund: 'Seine Mutter lenkt seine Geschicke; der Vater ist kaum präsent.',
};

function metaCtx(extra = {}) {
  return {
    langIsEn: false, displayName: 'Der Amoklauf', unifiedSys: 'S', samples: [], counts: {}, opts: { valSeed: 0 },
    publication: { author_name: 'Daniel Tannenberg', year: '2026', publisher: 'David Berger Books' },
    bookSettings: { is_finished: 0, buchtyp: 'gesellschaft' }, homeLand: 'ch',
    chapterKeys: [1, 2], chapterNameByKey: new Map([[1, 'Der Vater'], [2, 'Der Künstler']]),
    locRows: [{ pk: 1, name: 'Olten', land: 'ch' }], scenesByLocPk: new Map([[1, [1, 2, 3]]]),
    events: [ev(1, 'A', 1984, []), ev(2, 'B', 2003, [])], figRows: [STEFAN], tierByFig: new Map([['f1', 'main']]),
    ...extra,
  };
}

test('Meta: Felder aus den Projektdaten, «entstanden» solange unfertig, ehrliche Ablehnungen ohne Titel/Jahr', () => {
  const ctx = metaCtx();
  buildMetaSamples(ctx, makeReaderPush(ctx));
  const meta = ctx.samples.filter(s => s.id.startsWith('refusal|meta'));
  assert.ok(meta.length >= 120, String(meta.length));
  const a = (topic) => meta.filter(s => s.id.startsWith(`refusal|meta|${topic}|`)).map(s => s.messages[2].content);
  assert.ok(a('year').every(x => /2026/.test(x)) && a('year').some(x => /entstanden/.test(x)) && !a('year').some(x => /ist 2026 erschienen/.test(x)));
  assert.ok(a('author').every(x => /Daniel Tannenberg/.test(x)));
  assert.ok(a('count').every(x => /2 Kapitel/.test(x)));
  assert.ok(a('region').every(x => /Olten/.test(x)));
  assert.ok(a('span').every(x => /1984/.test(x) && /2003/.test(x)));
  for (const t of ['works', 'origin', 'edition', 'film', 'bio']) {
    const r = a('no-' + t);
    assert.ok(r.length >= 8, t);
    assert.ok(r.every(x => /Ich heisse «Der Amoklauf» und stamme von Daniel Tannenberg\./.test(x)), t);
    assert.ok(r.every(x => !/\b(19|20)\d{2}\b/.test(x) && !/David Berger Books|«Der Vater»/.test(x)), 'keine Jahre, Verlage, Titel: ' + t);
  }
  const ch = meta.filter(s => s.id.startsWith('refusal|meta|chapterBook'));
  assert.ok(ch.some(s => s.messages[1].content === 'Ist «Der Vater» ein eigenes Buch?' && /«Der Vater» ist mein erstes Kapitel/.test(s.messages[2].content)));
  assert.ok(new Set(meta.map(s => s.messages[1].content)).size === meta.length, 'jede Frage einmal');
  const du = meta.filter(s => /\b(du|dich|dir)\b/.test(s.messages[1].content)).length;
  assert.ok(du >= 40, 'Du-Formen: ' + du);
  // Ohne Jahr: ablehnen, nicht weglassen.
  const noYear = metaCtx({ publication: { author_name: 'X' } });
  buildMetaSamples(noYear, makeReaderPush(noYear));
  assert.ok(noYear.samples.filter(s => s.id.startsWith('refusal|meta|year|')).every(s => /nicht in meinen Seiten|nennen meine Seiten nicht/.test(s.messages[2].content)));
});

// ── Val und Mischung ────────────────────────────────────────────────────

test('Val-Ablehnungen je Untertyp mit Mindestzahl, höchstens die Hälfte', () => {
  const e = (task, unit) => ({ family: 'refusal', s: { task, unit } });
  const entries = [
    ...Array.from({ length: 40 }, (_, i) => e('unknownEntity', 'u' + i)),
    ...Array.from({ length: 12 }, (_, i) => e('metaQuestion', 'm' + (i % 6))),
    ...Array.from({ length: 6 }, (_, i) => e('mixedRefusal', 'x' + i)),
  ];
  const val = pickRefusalVal(entries, { valSplit: 0.05, valSeed: 0, valRefusalMin: { unknownEntity: 8, metaQuestion: 4, mixedRefusal: 4 } });
  const count = (task) => entries.filter(x => x.s.task === task && val.has(x.s.unit)).length;
  assert.ok(count('unknownEntity') >= 8);
  assert.ok(count('metaQuestion') >= 4 && count('metaQuestion') <= 6);
  assert.ok(count('mixedRefusal') <= 3, 'höchstens die Hälfte');
});

test('Profil: notInBook in der Ablehnungs-Mischung und im Val', () => {
  const mix = EXPORT_DEFAULTS.refusalMix;
  assert.ok(mix.notInBook > 0);
  assert.ok(Math.abs(Object.values(mix).reduce((a, b) => a + b, 0) - 1) < 1e-9, 'Mischung summiert auf 1');
  assert.ok(EXPORT_DEFAULTS.valRefusalMin.notInBook > 0);
});
