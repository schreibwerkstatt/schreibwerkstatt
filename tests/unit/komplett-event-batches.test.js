'use strict';
// Komplettanalyse, Single-Pass E (Lebensereignisse): Pakete nach Gewicht statt Listenreihenfolge.
//
// Prod-Lauf «Ohne Geld» (29.11.2026, 37 Figuren, Paketgrösse 20): die Liste ist nach Wichtigkeit
// sortiert, Paket 1 trug darum David (78 Ereignisse) samt allen wichtigen Figuren — 176 s und
// 25.6K Output-Token gegen 52 s / 7.2K in Paket 2. Der ganze Lauf wartete auf Paket 1, und bei
// einem grossen Buch reisst eine Hauptfigur allein das Output-Limit (ganzes Paket verloren).

const test = require('node:test');
const assert = require('node:assert/strict');
const { planEventBatches } = require('../../routes/jobs/komplett/phases/extraktion/figuren-passes');

const fig = (name, praesenz, extra = {}) => ({ name, praesenz, ...extra });
const names = (b) => b.figuren.map(f => f.name);

test('kleiner Cast, kleines Buch: ein Paket wie bisher', () => {
  const f = [fig('A', 'zentral'), fig('B', 'punktuell')];
  const plan = planEventBatches(f, { batchSize: 20, kapitel: [{ name: 'K1', chars: 50000 }] });
  assert.equal(plan.length, 1);
  assert.deepEqual(names(plan[0]), ['A', 'B']);
  assert.equal(plan[0].nurKapitel, null);
});

test('grosser Cast: Hauptfigur allein, Rest nach Gewicht ausgeglichen, Reihenfolge je Paket erhalten', () => {
  const f = [
    fig('David', 'zentral', { ist_erzaehler: true }), fig('Arameh', 'regelmaessig'),
    ...Array.from({ length: 6 }, (_, i) => fig(`P${i}`, 'punktuell')),
    ...Array.from({ length: 10 }, (_, i) => fig(`R${i}`, 'randfigur')),
  ];
  const plan = planEventBatches(f, { batchSize: 8, kapitel: [{ name: 'K', chars: 150000 }] });
  assert.deepEqual(names(plan[0]), ['David']);
  const rest = plan.slice(1);
  assert.equal(rest.length, 3, 'ceil(17 / 8) Pakete für den Rest');
  assert.deepEqual(rest.flatMap(names).sort(), f.slice(1).map(x => x.name).sort(), 'jede Figur genau einmal');
  for (const b of rest) {
    assert.ok(b.figuren.length <= 8);
    const idx = b.figuren.map(x => f.indexOf(x));
    assert.deepEqual(idx, [...idx].sort((a, c) => a - c));
  }
  const w = { regelmaessig: 3, punktuell: 1.5, randfigur: 1 };
  const loads = rest.map(b => b.figuren.reduce((s, x) => s + w[x.praesenz], 0));
  assert.ok(Math.max(...loads) - Math.min(...loads) <= 3, `ausgeglichen: ${loads}`);
});

test('grosses Buch: Hauptfigur in Kapitelabschnitte geteilt, Rest unberührt', () => {
  const kapitel = ['K1', 'K2', 'K3', 'K4'].map(name => ({ name, chars: 250000 }));
  const f = [fig('Anna', 'zentral'), fig('Bert', 'regelmaessig'), fig('Cleo', 'randfigur')];
  const plan = planEventBatches(f, { batchSize: 20, kapitel });
  const anna = plan.filter(b => names(b).includes('Anna'));
  assert.equal(anna.length, 3, 'ceil(1 Mio / 400K) Teile');
  assert.ok(anna.every(b => b.figuren.length === 1 && Array.isArray(b.nurKapitel)));
  assert.deepEqual(anna.flatMap(b => b.nurKapitel), ['K1', 'K2', 'K3', 'K4'], 'jedes Kapitel genau einmal, in Reihenfolge');
  const rest = plan.filter(b => !names(b).includes('Anna'));
  assert.equal(rest.length, 1);
  assert.deepEqual(names(rest[0]), ['Bert', 'Cleo']);
  assert.equal(rest[0].nurKapitel, null);
});

test('höchstens drei Hauptfiguren bekommen ein eigenes Paket', () => {
  const f = Array.from({ length: 6 }, (_, i) => fig(`Z${i}`, 'zentral'));
  const plan = planEventBatches(f, { batchSize: 4, kapitel: [{ name: 'K', chars: 1000 }] });
  assert.deepEqual(plan.slice(0, 3).map(names), [['Z0'], ['Z1'], ['Z2']]);
  assert.deepEqual(plan.slice(3).flatMap(names), ['Z3', 'Z4', 'Z5']);
});

test('leere Liste: keine Pakete', () => {
  assert.deepEqual(planEventBatches([], { batchSize: 20, kapitel: [] }), []);
});

test('runEventsPassBatched folgt dem Plan: Kapitel-Teil steht im Prompt, Ergebnisse vereinigt', async () => {
  const { runEventsPassBatched } = require('../../routes/jobs/komplett/phases/extraktion/figuren-passes');
  const groups = new Map([
    ['1', { name: 'K1', pages: [{ text: 'a'.repeat(500000) }] }],
    ['2', { name: 'K2', pages: [{ text: 'b'.repeat(500000) }] }],
  ]);
  const seen = [];
  const ctx = {
    jobId: 'j', bookName: 'B', tok: {}, log: { info() {}, warn() {} }, sys: {}, extractTier: null,
    figureBatchSize: 20, groups, groupOrder: ['1', '2'],
    prompts: {
      buildExtraktionEventsPassPrompt: (_b, figs, _t, opts) => JSON.stringify({ figs: figs.map(f => f.name), nur: opts?.nurKapitel || null }),
      SCHEMA_KOMPLETT_EVENTS: {},
    },
    call: async (_j, _t, prompt) => {
      const p = JSON.parse(prompt);
      seen.push(p);
      return { assignments: p.figs.map(n => ({ figur_name: n, lebensereignisse: [{ ereignis: `${n}@${p.nur || 'alle'}` }] })) };
    },
  };
  const figuren = [{ name: 'Anna', praesenz: 'zentral' }, { name: 'Bert', praesenz: 'randfigur' }];
  const out = await runEventsPassBatched(ctx, { bookSystemBlock: {}, claudeExtractCap: 1000, stammFiguren: figuren });
  assert.equal(out.failed, false);
  assert.equal(out.batches, 3);
  assert.deepEqual(seen.filter(p => p.figs[0] === 'Anna').map(p => p.nur), [['K1'], ['K2']]);
  assert.deepEqual(seen.find(p => p.figs[0] === 'Bert').nur, null);
  assert.equal(out.assignments.filter(a => a.figur_name === 'Anna').length, 2);
});

test('E-Prompt: Kapitel-Einschränkung nur bei geteilter Figur', async () => {
  const { buildExtraktionEventsPassPrompt } = await import('../../public/js/prompts/komplett/extraktion/messages.js');
  const teil = buildExtraktionEventsPassPrompt('B', [{ name: 'Anna' }], null, { nurKapitel: ['K1', 'K2'] });
  assert.match(teil, /<nur_kapitel>\n- K1\n- K2\n<\/nur_kapitel>/);
  assert.match(teil, /nur Ereignisse, die in den Kapiteln aus <nur_kapitel> erzählt werden/);
  assert.doesNotMatch(buildExtraktionEventsPassPrompt('B', [{ name: 'Anna' }], null, {}), /nur_kapitel/);
});
