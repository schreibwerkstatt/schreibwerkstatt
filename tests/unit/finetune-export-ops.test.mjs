// Unit: Finetune-Export — Split nach Einheiten ohne Leck, Val-Ablehnungen bei
// grosser erster Einheit, Kappen langer Antworten hält `maxSeqTokens`,
// Kritik-Muster als wörtliche Wendungen, `text`-Feld ohne literales BOS.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { finalizeFinetuneSamples } = require('../../routes/jobs/finetune-export/finalize.js');
const { splitByUnits, pickRefusalVal } = require('../../routes/jobs/finetune-export/lib/split.js');
const { hashSplit } = require('../../routes/jobs/finetune-export/lib/names.js');
const { makeCritiqueRegex, isCritique, normalizeCritiquePatterns } = require('../../routes/jobs/finetune-export/lib/critique.js');
const { renderMistralChat } = require('../../routes/jobs/finetune-export/lib/tokens.js');

const VOCAB = ('haus wald licht regen brief tür stimme feld hund kirche zug brücke fenster abend '
  + 'mutter lehrer garten strasse uhr spiegel messer dorf schnee wind hafen stein tisch lampe '
  + 'fluss wolke schule markt turm mantel karte schritt glocke vogel acker keller').split(' ');
const pageText = (seed, n = 80) => {
  let x = seed * 7919 + 17;
  const w = [];
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) % 2147483648;
    w.push(VOCAB[(x >>> 16) % VOCAB.length]);
    if (i % 10 === 9) w[w.length - 1] += '.';
  }
  return w.join(' ');
};
const sample = (id, user, answer, extra = {}) => ({
  id, type: extra.type || 'authorChat', ...extra,
  messages: [{ role: 'system', content: 'S' }, { role: 'user', content: user }, { role: 'assistant', content: answer }],
});

test('Split: eine Einheit landet nie in Train und Val zugleich (Buchtext + Faktenfragen derselben Szene)', () => {
  const pageContents = Array.from({ length: 40 }, (_, i) => ({ id: 500 + i, text: pageText(i + 1) }));
  const entries = [];
  pageContents.forEach((p, i) => {
    // Szene aus Figurensicht: Buchtext als Ziel, Einheit der Szene.
    entries.push({ family: 'writing', s: sample(`authorChat|scenePov|${i}`, `Erzähle Szene ${i} aus Sicht von Anna.`, p.text, { unit: 'scene:' + i }) });
    // Faktenfragen zur Szene: kein Buchtext, gleiche Einheit.
    entries.push({ family: 'facts', s: sample(`authorChat|scene|${i}|0`, `Was passiert in Szene ${i}?`, `In Szene ${i} streiten Anna und Rolf um das Erbe Nummer ${i}.`, { unit: 'scene:' + i }) });
    entries.push({ family: 'facts', s: sample(`authorChat|scene|${i}|1`, `Wo spielt Szene ${i}?`, `Szene ${i} spielt im Haus am Fluss, Zimmer ${i}.`, { unit: 'scene:' + i }) });
  });
  for (const seed of [0, 1, 2, 3]) {
    const parts = splitByUnits(entries, { pageContents, opts: { valSplit: 0.1, valSeed: seed } });
    const side = new Map();
    for (const e of parts.train) side.set(e.s.unit, (side.get(e.s.unit) || '') + 'T');
    for (const e of parts.val) side.set(e.s.unit, (side.get(e.s.unit) || '') + 'V');
    assert.ok(parts.val.length > 0, 'Val nicht leer');
    for (const [u, s] of side) assert.ok(/^T+$|^V+$/.test(s), `Seed ${seed}: Einheit ${u} auf beiden Seiten: ${s}`);
    // Val-Einheiten = die Einheiten, die tatsächlich im Val stehen.
    for (const e of parts.val) assert.ok(parts.valUnits.has(e.s.unit));
    for (const e of parts.train) assert.ok(!parts.valUnits.has(e.s.unit));
  }
});

test('Val-Ablehnungen: grosse erste Einheit lässt den Untertyp nicht ohne Val', () => {
  const units = ['big', ...Array.from({ length: 20 }, (_, i) => 'r' + i)];
  let seed = 0;
  while (units.reduce((m, u) => (hashSplit('val|' + u, seed) < hashSplit('val|' + m, seed) ? u : m)) !== 'big') seed++;
  const e = (unit) => ({ family: 'refusal', s: { task: 'unknownEntity', unit } });
  const entries = [...Array.from({ length: 30 }, () => e('big')), ...units.slice(1).map(e)];
  const val = pickRefusalVal(entries, { valSplit: 0.1, valSeed: seed, valRefusalMin: { unknownEntity: 4 } });
  assert.ok(!val.has('big'), 'mehr als die Hälfte → nicht in Val');
  assert.ok(val.size >= 4, `Val hat ${val.size} Einheiten`);
});

test('truncateLong: gekapptes Sample hält maxSeqTokens, sonst fällt es weg', () => {
  const longSentence = Array.from({ length: 600 }, (_, i) => VOCAB[i % VOCAB.length]).join(' ');
  const samples = [
    sample('style|long|1', 'Setze fort.', longSentence + '. Kurz danach ging sie.'),
    sample('style|long|2', 'Schreibe weiter.', 'Ein Satz. ' + longSentence + '.'),
  ];
  const r = finalizeFinetuneSamples({
    samples, langIsEn: false, pageContents: [],
    opts: { valSplit: 0, valSeed: 0, maxSeqTokens: 300, emitText: false, truncateLong: true, maxPerAnswer: 0 },
  });
  assert.ok(r.stats.tokensMax <= 300, `tokensMax ${r.stats.tokensMax}`);
  assert.equal(r.stats.total + r.stats.dropped, 2);
});

test('Kritik-Muster: wörtliche Wendungen zusätzlich zu den Standardmustern, keine Regex', () => {
  const re = makeCritiqueRegex(['(a+)+$', 'zu glatt erzählt']);
  assert.ok(isCritique('Das ist zu glatt erzählt.', re));
  assert.ok(isCritique('Bleibt reines Telling.', re), 'Standardmuster gelten weiter');
  assert.ok(isCritique('Muster (a+)+$ wörtlich', re));
  const t0 = Date.now();
  assert.ok(!isCritique('a'.repeat(40) + '!', re));
  assert.ok(Date.now() - t0 < 200, 'kein Backtracking');
  assert.doesNotThrow(() => makeCritiqueRegex(['[', '(?<']));
});

test('Kritik-Muster: Prüfung der Eingabe', () => {
  assert.deepEqual(normalizeCritiquePatterns(undefined), { ok: true, patterns: undefined });
  assert.deepEqual(normalizeCritiquePatterns([' zu glatt ', '']), { ok: true, patterns: ['zu glatt'] });
  for (const bad of ['x', [1], ['a'.repeat(600)], Array.from({ length: 101 }, (_, i) => 'w' + i)]) {
    assert.equal(normalizeCritiquePatterns(bad).ok, false);
  }
});

test('text-Feld (Mistral): kein literales <s>, der Tokenizer setzt BOS selbst', () => {
  const text = renderMistralChat([{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }, { role: 'assistant', content: 'A' }]);
  assert.equal(text, '[SYSTEM_PROMPT]S[/SYSTEM_PROMPT][INST]U[/INST]A</s>');
});
