// Ablehnungen auf beiden Claude-Pfaden (lib/ai/claude.js#_callClaude und
// #_callClaudeWithTools), gegen einen gemockten SSE-Stream. Jeder Fall der Tabelle
// läuft für BEIDE Pfade — Fallback-Request und Ablehnungs-Antwort sind ein Vertrag:
//   • Request: serverseitiger Refusal-Fallback (Feld + Beta) nur auf freigegebenen
//     Modellen, abschaltbar; lehnt die API ihn ab, läuft der Call einmal ohne und
//     danach bis zum Neustart ohne.
//   • Antwort: stop_reason 'refusal' mit stop_details; das bedienende Modell kommt zurück.
// Nur Text-Pfad:
//   • Modellwechsel mitten in der Antwort verwirft den Text davor (sonst stünde ein Satz
//     des ablehnenden Modells vor dem JSON). Der Werkzeug-Pfad behält Text für das Echo
//     — seine Regeln prüft claude-tool-path.test.mjs.
//   • aiCall: stop_reason 'refusal' wird `job.error.aiRefusal` statt eines Parse-Fehlers,
//     leerer Text bei regulärem Ende `job.error.aiEmpty` (mit stop_reason).
//
// Lauf: `node --test tests/unit/claude-refusal.test.mjs`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';
import { sse, start, stop, blockStart, textDelta, blockStop, endTurn, runClaudeSse } from './_helpers/claude-sse.js';

const require = createRequire(import.meta.url);
useTmpDb('claude-refusal');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test';
require('../../db/migrations');
const appSettings = require('../../lib/app-settings');
const { runWithContext } = require('../../lib/log-context');
const { _callClaude, _callClaudeWithTools, _resetFallbackRejected } = require('../../lib/ai/claude');

const realFetch = globalThis.fetch;
const MSG = [{ role: 'user', content: 'Gib JSON' }];
const TOOLS = [
  { name: 'lookup', description: 'x', input_schema: { type: 'object', properties: {} } },
  { name: 'final_answer', description: 'y', input_schema: { type: 'object', properties: {} } },
];
const END = endTurn('{"a":1}');

const PATHS = [
  {
    name: 'Text-Pfad',
    call: () => _callClaude(MSG, 'sys', null, null, null),
    assertNothingDelivered: (r) => assert.equal(r.text, ''),
  },
  {
    name: 'Werkzeug-Pfad',
    call: () => _callClaudeWithTools(MSG, 'sys', TOOLS, null, null, null),
    assertNothingDelivered: (r) => assert.deepEqual(r.toolUses, []),
  },
];

for (const p of PATHS) {
  const run = (events, model) => runClaudeSse(events, p.call, model ? { model } : undefined);

  test(`${p.name} — Request: Refusal-Fallback mit Beta auf Opus 5.5; abgeschaltet oder Opus 4.8 → weder Feld noch Beta`, async () => {
    const { req } = await run(END);
    assert.equal(req.body.fallbacks, 'default');
    assert.match(req.beta, /server-side-fallback-2026-07-01/);
    appSettings.set('ai.claude.refusal_fallback', false);
    try {
      const { req: off } = await run(END);
      assert.equal('fallbacks' in off.body, false, 'abgeschaltet');
      assert.doesNotMatch(off.beta, /server-side-fallback/);
    } finally {
      appSettings.set('ai.claude.refusal_fallback', true);
    }
    const { req: older } = await run(END, 'claude-opus-4-8');
    assert.equal('fallbacks' in older.body, false, 'Opus 4.8');
    assert.doesNotMatch(older.beta, /server-side-fallback/);
  });

  test(`${p.name} — Request: API lehnt den Fallback ab (400) → einmal ohne, danach bis zum Neustart ohne`, async () => {
    const bodies = [];
    globalThis.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      bodies.push(body);
      if ('fallbacks' in body) {
        return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'fallbacks: not enabled for this organization' } }), { status: 400 });
      }
      return sse(END);
    };
    try {
      const ctx = { aiJob: { provider: 'claude', model: 'claude-opus-5-5' } };
      const r = await runWithContext(ctx, p.call);
      assert.equal(r.text, '{"a":1}');
      await runWithContext(ctx, p.call);
      assert.deepEqual(bodies.map(b => 'fallbacks' in b), [true, false, false]);
    } finally {
      globalThis.fetch = realFetch;
      _resetFallbackRejected();
    }
  });

  test(`${p.name} — Antwort: Ablehnung liefert stopReason + stopDetails, nichts Verwertbares`, async () => {
    const { result } = await run([start(), stop('refusal', { type: 'refusal', category: 'violence', explanation: 'x' })]);
    assert.equal(result.stopReason, 'refusal');
    assert.equal(result.stopDetails.category, 'violence');
    p.assertNothingDelivered(result);
  });

  test(`${p.name} — Antwort: bedienendes Modell aus message_start (Fallback vor dem ersten Output)`, async () => {
    const { result } = await run([start('claude-opus-5'), ...END.slice(1)]);
    assert.equal(result.model, 'claude-opus-5');
  });
}

test('Text-Pfad — Antwort: Modellwechsel mitten in der Antwort verwirft den Text davor', async () => {
  const { result } = await runClaudeSse([
    start('claude-opus-5-5'),
    blockStart(0, { type: 'text', text: '' }), textDelta(0, 'Ich kann das nicht'), blockStop(0),
    blockStart(1, { type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-5' } }), blockStop(1),
    blockStart(2, { type: 'text', text: '' }), textDelta(2, '{"a":1}'), blockStop(2),
    stop('end_turn'),
  ], PATHS[0].call);
  assert.equal(result.text, '{"a":1}');
});

test('aiCall: stop_reason refusal → job.error.aiRefusal', async () => {
  appSettings.set('ai.provider', 'claude');
  const { aiCall } = require('../../routes/jobs/shared/ai');
  globalThis.fetch = async () => sse([start(), stop('refusal', { category: 'violence' })]);
  try {
    await assert.rejects(
      runWithContext({ aiJob: { provider: 'claude', model: 'claude-opus-5-5' } },
        () => aiCall('job-x', { in: 0, out: 0, ms: 0 }, 'Gib JSON', 'sys', 0, 1, null, 0.2, 1000, 'claude')),
      (e) => e.message === 'job.error.aiRefusal',
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});

// Opus/Sonnet 5.6: mit Schema kann die Antwort ohne passendes JSON enden. Der Teil-Text
// darf nicht durch das tolerante parseJSON (jsonrepair) als Ergebnis durchrutschen.
test('aiCall: stop_reason schema_enforcement_failed → job.error.aiSchemaFailed statt Teil-JSON', async () => {
  appSettings.set('ai.provider', 'claude');
  const { aiCall } = require('../../routes/jobs/shared/ai');
  globalThis.fetch = async () => sse([
    start('claude-opus-5-6'), blockStart(0, { type: 'text', text: '' }), textDelta(0, '{"fehler": [{"original": "x"'),
    blockStop(0), stop('schema_enforcement_failed'),
  ]);
  try {
    await assert.rejects(
      runWithContext({ aiJob: { provider: 'claude', model: 'claude-opus-5-6' } },
        () => aiCall('job-x', { in: 0, out: 0, ms: 0 }, 'Gib JSON', 'sys', 0, 1, null, 0.2, 1000, 'claude')),
      (e) => e.message === 'job.error.aiSchemaFailed',
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('aiCall: leere Antwort mit end_turn → job.error.aiEmpty mit stop_reason', async () => {
  appSettings.set('ai.provider', 'claude');
  const { aiCall } = require('../../routes/jobs/shared/ai');
  globalThis.fetch = async () => sse(endTurn('  \n'));
  try {
    await assert.rejects(
      runWithContext({ aiJob: { provider: 'claude', model: 'claude-opus-5-5' } },
        () => aiCall('job-x', { in: 0, out: 0, ms: 0 }, 'Gib JSON', 'sys', 0, 1, null, 0.2, 1000, 'claude')),
      (e) => e.message === 'job.error.aiEmpty' && e.i18nParams?.stop === 'end_turn',
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});
