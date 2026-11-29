// Komplettanalyse: die Ich-Erzählstimme wird in jedem Pass mit Namen genannt.
//
// Prod-Lauf «Ohne Geld» (29.11.2026, Autobiografie in Ich-Form, Erzähler «David»): A1 erkannte
// David als `ist_erzaehler`, aber nur A1 wusste das. Die übrigen Pässe sahen den Namen nicht
// und schrieben «der Erzähler» — 67 von 68 Orten, 60 von 115 Fakten, 14 Figuren-Beschreibungen
// und die Ereignisse des zweiten E-Batches (dort stand David nicht in der Figurenliste).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';
import * as msg from '../../public/js/prompts/komplett/extraktion/messages.js';
import { buildFigurenBeziehungenExtraktionPrompt } from '../../public/js/prompts/komplett/figuren.js';

const require = createRequire(import.meta.url);
useTmpDb('komplett-erzaehlstimme');
const { _extractSinglePassSplit, erzaehlerNamen } = require('../../routes/jobs/komplett/phases/extraktion.js');

const E = { erzaehler: ['David'] };
const BUILDERS = {
  orte: (o) => msg.buildExtraktionOrtePassPrompt('Gesamtbuch', 'B', 3, null, null, o),
  fakten: (o) => msg.buildExtraktionFaktenPassPrompt('Gesamtbuch', 'B', 3, null, o),
  events: (o) => msg.buildExtraktionEventsPassPrompt('B', [{ name: 'Arameh' }], null, o),
  figurenGap: (o) => msg.buildFigurenStammGapPrompt('B', ['David'], o),
  orteGap: (o) => msg.buildOrteGapPrompt('B', ['Berlin'], o),
  faktenGap: (o) => msg.buildFaktenGapPrompt('B', ['David: pleite'], o),
  szenenGap: (o) => msg.buildSzenenGapPrompt('B', ['Ankunft (K › S)'], [], o),
  szenenBackfill: (o) => msg.buildTargetedSzenenPrompt('B', ['K'], [], o),
  beziehungen: (o) => buildFigurenBeziehungenExtraktionPrompt('B', [{ id: 'fig_1', name: 'David', ist_erzaehler: true }, { id: 'fig_2', name: 'Arameh' }], null, null, o),
};

for (const [name, build] of Object.entries(BUILDERS)) {
  test(`${name}: Erzählstimme mit Namen, Verbot von «der Erzähler»`, () => {
    const p = build(E);
    assert.match(p, /<erzaehlstimme>[\s\S]*«David»[\s\S]*<\/erzaehlstimme>/);
    assert.match(p, /nicht als «der Erzähler»/);
  });
  test(`${name}: ohne Ich-Erzähler kein Block`, () => {
    assert.doesNotMatch(build({}), /<erzaehlstimme>/);
    assert.doesNotMatch(build(undefined), /<erzaehlstimme>/);
  });
}

test('erzaehlerNamen: nur ist_erzaehler mit Namen, ohne Dubletten', () => {
  assert.deepEqual(erzaehlerNamen([
    { name: 'David', ist_erzaehler: true }, { name: 'Arameh', ist_erzaehler: false },
    { name: '', ist_erzaehler: true }, { name: 'David', ist_erzaehler: true },
  ]), ['David']);
  assert.deepEqual(erzaehlerNamen(null), []);
});

test('Single-Pass: B, C, E und A2 bekommen den Erzähler aus A1 — auch E-Batches ohne ihn', async () => {
  const prompts = [];
  const figuren = [{ id: 'fig_1', name: 'David', ist_erzaehler: true, praesenz: 'zentral' },
    ...Array.from({ length: 4 }, (_, i) => ({ id: `fig_${i + 2}`, name: `Neben ${i}`, praesenz: 'randfigur' }))];
  const isA1 = (p) => p.includes('AUSSCHLIESSLICH: alle Figuren-Stammdaten');
  const call = async (_j, _t, prompt) => {
    prompts.push(prompt);
    if (isA1(prompt)) return { figuren };
    if (prompt.includes('Schauplätze')) return { orte: [], szenen: [], songs: [] };
    if (prompt.includes('Welt-Fakten')) return { fakten: [] };
    if (prompt.includes('Lebensereignisse')) return { assignments: [] };
    if (prompt.includes('Beziehungen')) return { beziehungen: [] };
    throw new Error('unerwarteter Prompt');
  };
  const ctx = {
    jobId: 'j', bookName: 'B', call, tok: {}, log: { info() {}, warn() {} },
    prompts: { ...msg, buildFigurenBeziehungenExtraktionPrompt },
    sys: {}, pageContents: [{}], fullBookText: 'x', extractTier: null, gapTier: null,
    completenessPasses: 0, figureBatchSize: 2, groups: new Map(), groupOrder: [], warnings: [],
  };
  await _extractSinglePassSplit(ctx, { claudeExtractCap: 1000 });
  assert.ok(isA1(prompts[0]), 'A1 läuft zuerst');
  const nachA1 = prompts.slice(1);
  assert.ok(nachA1.length >= 5, `erwartet B, C, ≥2 E-Batches, A2 — waren ${nachA1.length}`);
  for (const p of nachA1) assert.match(p, /<erzaehlstimme>[\s\S]*«David»/, p.slice(0, 120));
});
