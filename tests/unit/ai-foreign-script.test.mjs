// Fremde Schriftzeichen in der Antwort lokaler Modelle (lib/ai/foreign-script.js,
// eingehängt in lib/ai/core.js für openai-compat und ollama). Qwen-Modelle driften
// gelegentlich mitten in der Antwort ins Chinesische (im Modellvergleich bei Qwen4
// regelmässig). Taucht in der Antwort eine Schrift auf, die im Prompt nicht vorkommt,
// wird der Call einmal wiederholt; bleibt sie, kommt die Antwort mit `foreignScript`
// markiert zurück. Eine Schrift, die schon im Input steht (russische Namen im Buch),
// zählt nicht.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeEndpoint, sse, bootstrap } from './_helpers/openai-compat-fake.mjs';

const require = createRequire(import.meta.url);
const { foreignScripts } = require('../../lib/ai/foreign-script.js');

const answer = (content) => [
  { choices: [{ index: 0, delta: { content } }] },
  { choices: [{ index: 0, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 10 } },
];

test('foreignScripts: nur Schriften, die im Input fehlen; Einzelzeichen zählt nicht', () => {
  assert.deepEqual(foreignScripts('{"a":"Er ging 回家 nach Hause"}', 'Er ging nach Hause.'), ['Han']);
  assert.deepEqual(foreignScripts('{"a":"Iwan sagte: Привет"}', 'Iwan sagte: «Привет, Anna»'), []);
  assert.deepEqual(foreignScripts('{"a":"Привет"}', 'Hallo'), ['Cyrillic']);
  assert.deepEqual(foreignScripts('{"a":"ein 字"}', 'ein'), [], 'ein einzelnes Zeichen ist kein Drift');
  assert.deepEqual(foreignScripts('{"a":"5 µm, α-Wert, Café, naïve"}', 'x'), []);
});

test('openai-compat: chinesische Drift → einmal wiederholt, zweite Antwort zählt, Tokens beider Versuche', async () => {
  let n = 0;
  const ep = await fakeEndpoint((body, res) => { n++; sse(res, answer(n === 1 ? '{"antwort":"Er ging 回家了 nach Hause"}' : '{"antwort":"Er ging nach Hause"}')); });
  const ctx = bootstrap(ep.url);
  try {
    const r = await ctx.ai.callAIChat([{ role: 'user', content: 'Frage' }], 'System', null, null, null, 'openai-compat');
    assert.equal(n, 2);
    assert.equal(r.text, '{"antwort":"Er ging nach Hause"}');
    assert.equal(r.foreignScript, undefined);
    assert.equal(r.tokensIn, 200);
    assert.equal(r.tokensOut, 20);
  } finally { ctx.teardown(); ep.close(); }
});

test('openai-compat: Drift bleibt → kein dritter Versuch, Antwort markiert', async () => {
  let n = 0;
  const ep = await fakeEndpoint((body, res) => { n++; sse(res, answer('{"antwort":"他走回家了"}')); });
  const ctx = bootstrap(ep.url);
  try {
    const r = await ctx.ai.callAIChat([{ role: 'user', content: 'Frage' }], 'System', null, null, null, 'openai-compat');
    assert.equal(n, 2);
    assert.deepEqual(r.foreignScript, ['Han']);
  } finally { ctx.teardown(); ep.close(); }
});

test('openai-compat: Schrift steht im Prompt → kein Retry', async () => {
  let n = 0;
  const ep = await fakeEndpoint((body, res) => { n++; sse(res, answer('{"antwort":"Iwan sagte Привет"}')); });
  const ctx = bootstrap(ep.url);
  try {
    await ctx.ai.callAIChat([{ role: 'user', content: 'Was sagt Iwan? «Привет»' }], 'System', null, null, null, 'openai-compat');
    assert.equal(n, 1);
  } finally { ctx.teardown(); ep.close(); }
});
