// Draht-Ebene des Tool-Modus von lib/ai/openai-compat.js: Request-Form,
// Akkumulation der `delta.tool_calls`, stopReason, Text-Rettung und die Erkennung
// „Endpunkt kann kein Function-Calling". Gegen einen lokalen Fake-Endpunkt — die
// SSE-Akkumulation ist genau die Stelle, an der ein Formatdetail die ganze
// agentische Runde still verschluckt.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeEndpoint, sse, bootstrap as _bootstrap } from './_helpers/openai-compat-fake.mjs';

const require_ = createRequire(import.meta.url);

const TOOLS = [
  { name: 'list_chapters', description: 'Kapitelliste', input_schema: { type: 'object', properties: {}, required: [] } },
  { name: 'final_answer', description: 'Endpunkt', input_schema: { type: 'object', properties: { antwort: { type: 'string' } }, required: ['antwort'] } },
];

// Prompt bewusst lang: der Sicherheitsabbruch von openai-compat greift, wenn der
// geschätzte Output 4× den geschätzten Input übersteigt — bei Mini-Prompts löst das
// im Test aus und hätte nichts mit dem Testgegenstand zu tun.
const SYSTEM = 'Systemanweisung. '.repeat(60);

test('Tool-Modus: Request trägt tools + tool_choice und KEIN response_format', async () => {
  const ep = await fakeEndpoint((body, res) => sse(res, [
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'abcdefghi', type: 'function', function: { name: 'list_chapters', arguments: '' } }] } }] },
    { choices: [{ index: 0, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 120, completion_tokens: 12 } },
  ]));
  const ctx = _bootstrap(ep.url);
  try {
    const r = await ctx.ai.callAIWithTools([{ role: 'user', content: 'Welche Kapitel gibt es?' }], SYSTEM, TOOLS, null, null, null, 'openai-compat');
    const body = ep.state.last;
    assert.equal(body.tools.length, 2);
    assert.deepEqual(body.tools[0], { type: 'function', function: { name: 'list_chapters', description: 'Kapitelliste', parameters: { type: 'object', properties: {}, required: [] } } });
    assert.equal(body.tool_choice, 'auto');
    // response_format:json_object würde das Modell in eine JSON-Antwort drängen,
    // statt ein Werkzeug zu rufen.
    assert.equal('response_format' in body, false);
    assert.equal(body.messages[0].role, 'system');
    assert.equal(r.stopReason, 'tool_use');
    assert.deepEqual(r.toolUses, [{ id: 'abcdefghi', name: 'list_chapters', input: {} }]);
    assert.equal(r.provider, 'openai-compat');
    assert.equal(r.tokensIn, 120);
  } finally { ctx.teardown(); ep.close(); }
});

test('Tool-Modus: Argumente werden über mehrere Deltas akkumuliert, zwei parallele Calls bleiben getrennt', async () => {
  const ep = await fakeEndpoint((body, res) => sse(res, [
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'aaaaaaaaa', function: { name: 'list_chapters', arguments: '{"li' } }] } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: 'mit":3}' } }] } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 1, id: 'bbbbbbbbb', function: { name: 'final_answer', arguments: '{"antwort":"ok"}' } }] } }] },
    { choices: [{ index: 0, finish_reason: 'stop' }] },
  ]));
  const ctx = _bootstrap(ep.url);
  try {
    const r = await ctx.ai.callAIWithTools([{ role: 'user', content: 'x' }], SYSTEM, TOOLS, null, null, null, 'openai-compat');
    assert.deepEqual(r.toolUses.map(t => [t.name, t.input]), [
      ['list_chapters', { limit: 3 }],
      ['final_answer', { antwort: 'ok' }],
    ]);
    // finish_reason='stop' trotz tool_calls ist verbreitet — der stopReason folgt
    // dem Inhalt, sonst bricht der Loop die Recherche nach Runde 1 ab.
    assert.equal(r.stopReason, 'tool_use');
  } finally { ctx.teardown(); ep.close(); }
});

test('Tool-Modus: ohne usage-Chunk schätzt tokensOut die Werkzeug-Argumente mit', async () => {
  // Plot-/Ideen-Chat antworten fast ganz über final_answer — eine Schätzung nur über
  // den (leeren) Text ergäbe ~0 Output-Tokens, tok/s und Kosten liefen ins Leere.
  const antwort = 'Der Beat passt, aber die Wendung kommt zu früh. '.repeat(4);
  const args = JSON.stringify({ antwort });
  const ep = await fakeEndpoint((body, res) => sse(res, [
    { choices: [{ index: 0, delta: { reasoning_content: 'abcd'.repeat(10) } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'ccccccccc', function: { name: 'final_answer', arguments: args.slice(0, 30) } }] } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(30) } }] } }] },
    { choices: [{ index: 0, finish_reason: 'tool_calls' }] },
  ]));
  const ctx = _bootstrap(ep.url);
  const seen = [];
  try {
    const r = await ctx.ai.callAIWithTools([{ role: 'user', content: 'x' }], SYSTEM, TOOLS, p => seen.push(p.chars), null, null, 'openai-compat');
    assert.equal(r.toolUses[0].input.antwort, antwort);
    assert.equal(r.text, '');
    const cpt = ctx.ai.getContextConfigFor('openai-compat').charsPerToken || 4;
    assert.equal(r.tokensOut, Math.ceil((args.length + 40) / cpt));
    // Live-Fortschritt wächst mit den Argumenten, nicht erst am Ende.
    assert.deepEqual(seen.slice(-2), [30, args.length]);
  } finally { ctx.teardown(); ep.close(); }
});

test('Tool-Modus: usage-Chunk schlägt die Schätzung', async () => {
  const ep = await fakeEndpoint((body, res) => sse(res, [
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'ddddddddd', function: { name: 'final_answer', arguments: '{"antwort":"ok"}' } }] } }] },
    { choices: [{ index: 0, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 500, completion_tokens: 77 } },
  ]));
  const ctx = _bootstrap(ep.url);
  try {
    const r = await ctx.ai.callAIWithTools([{ role: 'user', content: 'x' }], SYSTEM, TOOLS, null, null, null, 'openai-compat');
    assert.equal(r.tokensOut, 77);
    assert.equal(r.tokensIn, 500);
  } finally { ctx.teardown(); ep.close(); }
});

test('Tool-Modus: Prosa-Abschluss bleibt Prosa (stopReason end_turn)', async () => {
  const ep = await fakeEndpoint((body, res) => sse(res, [
    { choices: [{ index: 0, delta: { content: 'Anna ist 34 Jahre alt.' } }] },
    { choices: [{ index: 0, finish_reason: 'stop' }] },
  ]));
  const ctx = _bootstrap(ep.url);
  try {
    const r = await ctx.ai.callAIWithTools([{ role: 'user', content: 'x' }], SYSTEM, TOOLS, null, null, null, 'openai-compat');
    assert.equal(r.stopReason, 'end_turn');
    assert.equal(r.toolUses.length, 0);
    assert.equal(r.text, 'Anna ist 34 Jahre alt.');
  } finally { ctx.teardown(); ep.close(); }
});

test('Tool-Modus: als Text geschriebener Aufruf wird zum Tool-Use gerettet', async () => {
  const ep = await fakeEndpoint((body, res) => sse(res, [
    { choices: [{ index: 0, delta: { content: '[TOOL_CALLS] [{"name": "list_chapters", "arguments": {}}]' } }] },
    { choices: [{ index: 0, finish_reason: 'stop' }] },
  ]));
  const ctx = _bootstrap(ep.url);
  try {
    const r = await ctx.ai.callAIWithTools([{ role: 'user', content: 'x' }], SYSTEM, TOOLS, null, null, null, 'openai-compat');
    assert.equal(r.stopReason, 'tool_use');
    assert.equal(r.toolUses[0].name, 'list_chapters');
    // Der gerettete Aufruf darf nicht zusätzlich als Antworttext stehenbleiben.
    assert.equal(r.text, '');
  } finally { ctx.teardown(); ep.close(); }
});

test('Tool-Modus: Endpunkt ohne Function-Calling meldet AI_TOOLS_UNSUPPORTED', async () => {
  const ep = await fakeEndpoint((body, res) => {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'tools are not supported for this model' } }));
  });
  const ctx = _bootstrap(ep.url);
  try {
    await assert.rejects(
      () => ctx.ai.callAIWithTools([{ role: 'user', content: 'x' }], SYSTEM, TOOLS, null, null, null, 'openai-compat'),
      (e) => e.code === 'AI_TOOLS_UNSUPPORTED',
    );
  } finally { ctx.teardown(); ep.close(); }
});

test('Tool-Modus: anderer 400er bleibt ein normaler Fehler (kein falscher Rückfall)', async () => {
  const ep = await fakeEndpoint((body, res) => {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'context length exceeded' } }));
  });
  const ctx = _bootstrap(ep.url);
  try {
    await assert.rejects(
      () => ctx.ai.callAIWithTools([{ role: 'user', content: 'x' }], SYSTEM, TOOLS, null, null, null, 'openai-compat'),
      (e) => e.code !== 'AI_TOOLS_UNSUPPORTED' && e.message === 'job.error.aiHttpError' && e.i18nParams?.status === 400,
    );
  } finally { ctx.teardown(); ep.close(); }
});

test('Tool-Modus: Folge-Runde schickt tool_result als role:tool zurück', async () => {
  const ep = await fakeEndpoint((body, res) => sse(res, [
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'ccccccccc', function: { name: 'final_answer', arguments: '{"antwort":"fertig"}' } }] } }] },
    { choices: [{ index: 0, finish_reason: 'tool_calls' }] },
  ]));
  const ctx = _bootstrap(ep.url);
  try {
    const messages = [
      { role: 'user', content: 'Welche Kapitel?' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'aaaaaaaaa', name: 'list_chapters', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'aaaaaaaaa', content: '{"chapters":[]}' }] },
    ];
    await ctx.ai.callAIWithTools(messages, SYSTEM, TOOLS, null, null, null, 'openai-compat');
    const sent = ep.state.last.messages;
    assert.equal(sent[2].role, 'assistant');
    assert.equal(sent[2].tool_calls[0].id, 'aaaaaaaaa');
    assert.deepEqual(sent[3], { role: 'tool', tool_call_id: 'aaaaaaaaa', content: '{"chapters":[]}' });
  } finally { ctx.teardown(); ep.close(); }
});

test('Tool-Ablehnung vs. Kontext-Überlauf: nur eindeutige Werkzeug-Meldungen schalten zurück', () => {
  const ep = { url: 'http://127.0.0.1:9' };
  const ctx = _bootstrap(ep.url);
  try {
    const { _isToolsUnsupportedDetail } = require_('../../lib/ai/openai-compat');
    for (const d of [
      'tools are not supported for this model',
      '{"error":{"message":"tool_choice is not supported"}}',
      'This model does not support tools',
      'Function calling is not enabled / not supported by this backend',
      'Unrecognized request argument supplied: tools',
      'unknown field `tools`',
    ]) assert.equal(_isToolsUnsupportedDetail(d), true, d);
    for (const d of [
      "This model's maximum context length is 32768 tokens. However, you requested 40000 tokens (38000 in the messages, 2000 in the functions).",
      'the request exceeds the available context size, try increasing it',
      'context length exceeded',
      'Invalid value for tool_call_id: missing',
      '',
    ]) assert.equal(_isToolsUnsupportedDetail(d), false, d);
  } finally { ctx.teardown(); }
});

// Ein Endpunkt, der die Deltas eines Aufrufs ohne `index` und ohne `id` streamt: die
// Fortsetzung (nur `arguments`) gehört zum laufenden Aufruf, erst ein neuer `name`
// eröffnet den nächsten. Sonst zerfiele ein Aufruf in Phantom-Aufrufe mit kaputtem JSON.
test('Tool-Modus: Deltas ohne index/id — Fortsetzung hängt am laufenden Aufruf, neuer name eröffnet den nächsten', async () => {
  const ep = await fakeEndpoint((body, res) => sse(res, [
    { choices: [{ index: 0, delta: { tool_calls: [{ function: { name: 'list_chapters', arguments: '{"li' } }] } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ function: { arguments: 'mit":3}' } }] } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ function: { name: 'final_answer', arguments: '{"antwort":' } }] } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ function: { arguments: '"ok"}' } }] } }] },
    { choices: [{ index: 0, finish_reason: 'tool_calls' }] },
  ]));
  const ctx = _bootstrap(ep.url);
  try {
    const r = await ctx.ai.callAIWithTools([{ role: 'user', content: 'x' }], SYSTEM, TOOLS, null, null, null, 'openai-compat');
    assert.deepEqual(r.toolUses.map(t => [t.name, t.input, !!t.parseError]), [
      ['list_chapters', { limit: 3 }, false],
      ['final_answer', { antwort: 'ok' }, false],
    ]);
  } finally { ctx.teardown(); ep.close(); }
});

// Synthese-Turn: der Loop verlangt `final_answer` — openai-compat-Server (vLLM,
// LiteLLM, LocalAI) erzwingen das als benanntes tool_choice. Die Werkzeugliste bleibt
// dieselbe (Präfix-Cache des Servers).
test('Tool-Modus: forceTool → benanntes tool_choice, Werkzeugliste unverändert', async () => {
  const ep = await fakeEndpoint((body, res) => sse(res, [
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'fffffffff', function: { name: 'final_answer', arguments: '{"antwort":"ok"}' } }] } }] },
    { choices: [{ index: 0, finish_reason: 'tool_calls' }] },
  ]));
  const ctx = _bootstrap(ep.url);
  try {
    const r = await ctx.ai.callAIWithTools([{ role: 'user', content: 'x' }], SYSTEM, TOOLS, null, null, null, 'openai-compat', { forceTool: 'final_answer' });
    const body = ep.state.last;
    assert.deepEqual(body.tool_choice, { type: 'function', function: { name: 'final_answer' } });
    assert.equal(body.tools.length, 2);
    assert.equal(r.toolUses[0].name, 'final_answer');
  } finally { ctx.teardown(); ep.close(); }
});

test('Tool-Modus: lehnt der Endpunkt das benannte tool_choice ab, folgt derselbe Call mit auto', async () => {
  const ep = await fakeEndpoint((body, res) => {
    if (typeof body.tool_choice === 'object') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'tool_choice is not supported' } }));
      return;
    }
    sse(res, [
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'ggggggggg', function: { name: 'final_answer', arguments: '{"antwort":"ok"}' } }] } }] },
      { choices: [{ index: 0, finish_reason: 'tool_calls' }] },
    ]);
  });
  const ctx = _bootstrap(ep.url);
  try {
    const r = await ctx.ai.callAIWithTools([{ role: 'user', content: 'x' }], SYSTEM, TOOLS, null, null, null, 'openai-compat', { forceTool: 'final_answer' });
    assert.equal(ep.state.bodies.length, 2);
    assert.equal(ep.state.bodies[1].tool_choice, 'auto');
    assert.equal(r.toolUses[0].name, 'final_answer');
  } finally { ctx.teardown(); ep.close(); }
});
